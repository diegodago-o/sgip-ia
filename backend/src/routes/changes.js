// Control de cambios. Un cambio lleva los ítems del presupuesto que modifica (agregar / modificar / retirar)
// y, si afecta valor o plazo del contrato, el impacto contractual. Aprobación en dos pasos
// (Gerente de Programa → Director General); al implementarse se aplica al presupuesto y nace una versión.
const express = require('express');
const { param, body, validationResult } = require('express-validator');
const pool = require('../config/database');
const { authMiddleware, roleMiddleware, projectAccessMiddleware } = require('../middleware/auth');
const V = require('../services/budgetVersions');

const router = express.Router();
router.use(authMiddleware);
router.param('projectId', async (req, res, next, val) => {
  try { await projectAccessMiddleware()(req, res, next); } catch(e) { next(e); }
});
function validate(req, res) { const e = validationResult(req); if (!e.isEmpty()) { res.status(400).json({ errors: e.array() }); return false; } return true; }
const fail = (res, err, msg = 'Error') => { console.error(err); res.status(err.status || 500).json({ error: err.status ? err.message : msg, code: err.code }); };

// ══════════════════════════════════════════════════════════
// PROPAGATION: When a change order is implemented,
// cascade the new values to all related modules
// ══════════════════════════════════════════════════════════
async function propagateToProject(db, projectId, changeOrder, userId) {
  const co = changeOrder;
  const pid = projectId;
  const log = [];

  const [projRows] = await db.execute('SELECT contract_value, estimated_end_date FROM projects WHERE id=?', [pid]);
  if (!projRows.length) return log;
  const oldCV = parseFloat(projRows[0].contract_value || 0);
  const oldEnd = projRows[0].estimated_end_date;

  // Recalcula desde el valor original + todos los cambios implementados (consistente aunque haya varios)
  const [allChanges] = await db.execute(
    "SELECT COALESCE(SUM(impact_cost),0) as total_cost FROM change_orders WHERE project_id=? AND status='implementado'", [pid]);
  const [origProj] = await db.execute(
    "SELECT COALESCE(SUM(impact_cost),0) as prev_additions FROM change_orders WHERE project_id=? AND status='implementado' AND id != ?", [pid, co.id]);
  const originalCV = oldCV - parseFloat(origProj[0].prev_additions || 0);
  const newCV = originalCV + parseFloat(allChanges[0].total_cost || 0);

  if (newCV !== oldCV) {
    await db.execute('UPDATE projects SET contract_value=? WHERE id=?', [newCV, pid]);
    log.push('Valor contrato: $' + oldCV.toLocaleString() + ' → $' + newCV.toLocaleString());
  }

  if (co.new_end_date) {
    await db.execute('UPDATE projects SET estimated_end_date=? WHERE id=?', [String(co.new_end_date).slice(0, 10), pid]);
    log.push('Fecha fin: ' + (oldEnd ? String(oldEnd).slice(0, 10) : 'N/A') + ' → ' + String(co.new_end_date).slice(0, 10));
  } else if (parseInt(co.impact_days) > 0 && oldEnd) {
    const d = new Date(oldEnd);
    d.setDate(d.getDate() + parseInt(co.impact_days));
    const newEnd = d.toISOString().split('T')[0];
    await db.execute('UPDATE projects SET estimated_end_date=? WHERE id=?', [newEnd, pid]);
    log.push('Fecha fin: ' + String(oldEnd).slice(0, 10) + ' → ' + newEnd + ' (+' + co.impact_days + ' días)');
  }

  if (newCV !== oldCV && newCV > 0) {
    const newIVA = newCV * 0.19;
    const newTotal = newCV + newIVA;
    try {
      await db.execute("UPDATE budget_income SET value=? WHERE project_id=? AND (label LIKE '%Contrato sin IVA%' OR (sort_order=0 AND es_iva=0 AND es_total_con_iva=0))", [newCV, pid]);
      await db.execute("UPDATE budget_income SET value=? WHERE project_id=? AND (label LIKE '%IVA%' OR es_iva=1)", [newIVA, pid]);
      await db.execute("UPDATE budget_income SET value=? WHERE project_id=? AND (label LIKE '%con IVA%' OR es_total_con_iva=1)", [newTotal, pid]);
      log.push('Presupuesto ingresos actualizado');
    } catch (e) { console.warn('Budget income propagation (non-critical):', e.message); }
    try {
      const [schedRows] = await db.execute('SELECT COUNT(*) as c FROM budget_income_schedule WHERE project_id=?', [pid]);
      if (schedRows[0].c > 0 && oldCV > 0) {
        const ratio = newCV / oldCV;
        await db.execute('UPDATE budget_income_schedule SET valor_sin_iva = ROUND(valor_sin_iva * ?, 2), valor_iva = ROUND(valor_iva * ?, 2), valor_con_iva = ROUND(valor_con_iva * ?, 2) WHERE project_id=?', [ratio, ratio, ratio, pid]);
        log.push('Flujo mensual de ingresos proporcionalizado');
      }
    } catch (e) { console.warn('Income schedule propagation (non-critical):', e.message); }
  }

  await db.execute('INSERT INTO audit_log (user_id,action,entity_type,entity_id,details) VALUES (?,?,?,?,?)',
    [userId, 'implement_change', 'change_order', co.id, JSON.stringify({ change_number: co.change_number, title: co.title, impact_cost: co.impact_cost, impact_days: co.impact_days, propagation: log })]);
  return log;
}

// Reversa solo del impacto contractual (cambios sin ítems ni versión).
async function reversePropagate(projectId, changeOrder, userId) {
  const co = changeOrder;
  const pid = projectId;
  const [projRows] = await pool.execute('SELECT contract_value, estimated_end_date FROM projects WHERE id=?', [pid]);
  if (!projRows.length) return;
  const currentCV = parseFloat(projRows[0].contract_value || 0);
  const impactCost = parseFloat(co.impact_cost || 0);
  if (impactCost !== 0) {
    const revertedCV = currentCV - impactCost;
    await pool.execute('UPDATE projects SET contract_value=? WHERE id=?', [revertedCV, pid]);
    if (revertedCV > 0 && currentCV > 0) {
      const ratio = revertedCV / currentCV;
      const newIVA = revertedCV * 0.19;
      const newTotal = revertedCV + newIVA;
      try {
        await pool.execute("UPDATE budget_income SET value=? WHERE project_id=? AND (label LIKE '%Contrato sin IVA%' OR (sort_order=0 AND es_iva=0 AND es_total_con_iva=0))", [revertedCV, pid]);
        await pool.execute("UPDATE budget_income SET value=? WHERE project_id=? AND (label LIKE '%IVA%' OR es_iva=1)", [newIVA, pid]);
        await pool.execute("UPDATE budget_income SET value=? WHERE project_id=? AND (label LIKE '%con IVA%' OR es_total_con_iva=1)", [newTotal, pid]);
        await pool.execute('UPDATE budget_income_schedule SET valor_sin_iva=ROUND(valor_sin_iva*?,2), valor_iva=ROUND(valor_iva*?,2), valor_con_iva=ROUND(valor_con_iva*?,2) WHERE project_id=?', [ratio, ratio, ratio, pid]);
      } catch (e) { console.warn('Reverse budget propagation:', e.message); }
    }
  }
  if (parseInt(co.impact_days) > 0 && projRows[0].estimated_end_date) {
    const d = new Date(projRows[0].estimated_end_date);
    d.setDate(d.getDate() - parseInt(co.impact_days));
    await pool.execute('UPDATE projects SET estimated_end_date=? WHERE id=?', [d.toISOString().split('T')[0], pid]);
  }
  await pool.execute('INSERT INTO audit_log (user_id,action,entity_type,entity_id,details) VALUES (?,?,?,?,?)',
    [userId, 'reverse_change', 'change_order', co.id, JSON.stringify({ title: co.title, reverted_cost: impactCost, reverted_days: co.impact_days })]);
}

// ── Helpers de ítems ──────────────────────────────────────────────────────
const parseJson = v => { if (v == null) return null; if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return null; } };

async function loadItems(changeIds) {
  if (!changeIds.length) return {};
  const [rows] = await pool.query('SELECT * FROM budget_change_items WHERE change_order_id IN (?) ORDER BY id', [changeIds]);
  const by = {};
  for (const r of rows) {
    (by[r.change_order_id] = by[r.change_order_id] || []).push({
      id: r.id, fuente: r.fuente, item_id: r.item_id, action: r.action, label: r.label,
      values: parseJson(r.values_json), before_row: parseJson(r.before_json), after_row: parseJson(r.after_json),
      before: parseFloat(r.before_total || 0), after: parseFloat(r.after_total || 0), delta: parseFloat(r.delta || 0), applied_id: r.applied_id,
    });
  }
  return by;
}

async function saveItems(db, changeId, preview) {
  await db.execute('DELETE FROM budget_change_items WHERE change_order_id = ?', [changeId]);
  for (const it of preview) {
    await db.execute(
      'INSERT INTO budget_change_items (change_order_id, fuente, item_id, action, label, values_json, before_json, after_json, before_total, after_total, delta) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      [changeId, it.fuente, it.item_id, it.action, it.label, JSON.stringify(it.values || {}), it.before_row ? JSON.stringify(it.before_row) : null, it.after_row ? JSON.stringify(it.after_row) : null, it.before, it.after, it.delta]
    );
  }
}

// Dos clases de cambio: el "ajuste presupuestal" (ítems del presupuesto, alcance interno, opcionalmente vinculado a un
// cambio contractual) y el cambio contractual (valor/plazo/alcance del contrato, sin ítems).
const BUDGET_TYPE = 'ajuste_presupuestal';
const isBudgetAdj = b => b.change_type === BUDGET_TYPE;
const scopeOf = b => isBudgetAdj(b) ? 'interno'
  : (parseFloat(b.impact_cost || 0) !== 0 || parseInt(b.impact_days || 0) !== 0 || b.new_contract_value || b.new_end_date) ? 'contractual' : 'interno';

const SELECT_CHANGES = `SELECT co.*, u.full_name as approved_by_name, u2.full_name as created_by_name,
    upm.full_name as approved_pm_name, udg.full_name as approved_dg_name, urj.full_name as rejected_by_name, bv.version_number,
    rc.change_number as related_change_number, rc.title as related_change_title
  FROM change_orders co
  LEFT JOIN users u ON co.approved_by = u.id LEFT JOIN users u2 ON co.created_by = u2.id
  LEFT JOIN users upm ON co.approved_pm_by = upm.id LEFT JOIN users udg ON co.approved_dg_by = udg.id LEFT JOIN users urj ON co.rejected_by = urj.id
  LEFT JOIN budget_versions bv ON bv.id = co.budget_version_id
  LEFT JOIN change_orders rc ON rc.id = co.related_change_id`;

// El vínculo debe apuntar a un cambio contractual del mismo proyecto (no a otro ajuste presupuestal)
async function checkRelated(pid, relatedId, selfId) {
  if (!relatedId) return null;
  const [r] = await pool.execute('SELECT id, change_type FROM change_orders WHERE id=? AND project_id=?', [relatedId, pid]);
  if (!r.length || r[0].change_type === BUDGET_TYPE || r[0].id === selfId) throw Object.assign(new Error('El cambio contractual vinculado no es válido'), { status: 400 });
  return r[0].id;
}

async function getChange(id, pid) {
  const [rows] = await pool.execute(`${SELECT_CHANGES} WHERE co.id=? AND co.project_id=?`, [id, pid]);
  if (!rows.length) return null;
  const items = await loadItems([rows[0].id]);
  return { ...rows[0], items: items[rows[0].id] || [] };
}

// ═══ List ═══
router.get('/:projectId/changes', [param('projectId').isInt()], async (req, res) => {
  if (!validate(req, res)) return;
  try {
    const [rows] = await pool.execute(`${SELECT_CHANGES} WHERE co.project_id = ? ORDER BY co.change_number ASC`, [req.params.projectId]);
    const items = await loadItems(rows.map(r => r.id));
    res.json({ data: rows.map(r => ({ ...r, items: items[r.id] || [] })) });
  } catch (err) { fail(res, err); }
});

// ═══ Summary ═══
router.get('/:projectId/changes/summary', [param('projectId').isInt()], async (req, res) => {
  if (!validate(req, res)) return;
  try {
    const [rows] = await pool.execute(
      "SELECT COUNT(*) as total, SUM(status='aprobado' OR status='implementado') as approved, SUM(status='solicitado' OR status='en_revision') as pending, SUM(status='rechazado') as rejected, SUM(change_type='ajuste_presupuestal') as budget_adjustments, SUM(change_type<>'ajuste_presupuestal') as contractual_changes, COALESCE(SUM(CASE WHEN status IN ('aprobado','implementado') THEN impact_cost END),0) as total_cost_impact, COALESCE(SUM(CASE WHEN status IN ('aprobado','implementado') THEN impact_days END),0) as total_days_impact, COALESCE(SUM(CASE WHEN status='implementado' THEN budget_delta END),0) as total_budget_delta FROM change_orders WHERE project_id=?",
      [req.params.projectId]);
    const [proj] = await pool.execute('SELECT contract_value FROM projects WHERE id=?', [req.params.projectId]);
    const d = rows[0];
    d.current_contract_value = parseFloat(proj[0]?.contract_value || 0);
    d.original_contract_value = d.current_contract_value - parseFloat(d.total_cost_impact || 0);
    d.budget = await V.budgetState(parseInt(req.params.projectId));
    res.json({ data: d });
  } catch (err) { fail(res, err); }
});

// ═══ Preview de ítems (antes/después/diferencia) sin guardar ═══
router.post('/:projectId/changes/preview-items', roleMiddleware('admin','gerente_proyecto'), [param('projectId').isInt()], async (req, res) => {
  if (!validate(req, res)) return;
  try {
    const items = await V.previewChangeItems(parseInt(req.params.projectId), Array.isArray(req.body.items) ? req.body.items : []);
    res.json({ data: { items, budget_delta: items.reduce((t, i) => t + (['income', 'income_schedule'].includes(i.fuente) ? 0 : i.delta), 0) } });
  } catch (err) { fail(res, err); }
});

// ═══ Get one ═══
router.get('/:projectId/changes/:id', [param('projectId').isInt(), param('id').isInt()], async (req, res) => {
  if (!validate(req, res)) return;
  try {
    const c = await getChange(req.params.id, parseInt(req.params.projectId));
    if (!c) return res.status(404).json({ error: 'No encontrado' });
    res.json({ data: c });
  } catch (err) { fail(res, err); }
});

// ═══ Create ═══
router.post('/:projectId/changes', roleMiddleware('admin','gerente_proyecto'),
  [param('projectId').isInt(), body('title').trim().notEmpty(), body('justification').trim().notEmpty()],
  async (req, res) => {
    if (!validate(req, res)) return;
    try {
      const b = req.body; const pid = parseInt(req.params.projectId);
      const budgetAdj = isBudgetAdj(b);
      const items = Array.isArray(b.items) ? b.items : [];
      if (items.length && !budgetAdj) return res.status(400).json({ error: 'Los ítems del presupuesto se registran en un Ajuste presupuestal, no en un cambio contractual' });
      if (budgetAdj) {
        if (!items.length) return res.status(400).json({ error: 'Un ajuste presupuestal debe incluir al menos un ítem del presupuesto' });
        // Un ajuste presupuestal no toca el contrato
        b.impact_cost = 0; b.impact_days = 0; b.new_contract_value = null; b.new_end_date = null;
      }
      const relatedId = budgetAdj ? await checkRelated(pid, b.related_change_id) : null;
      if (items.length) {
        const st = await V.budgetState(pid);
        if (!st.current_version) return res.status(409).json({ error: 'Para cambiar ítems del presupuesto el proyecto debe tener línea base aprobada; mientras tanto edite el presupuesto directamente.', code: 'NO_BASELINE' });
        if (st.state === 'en_aprobacion') return res.status(409).json({ error: 'Hay una línea base en aprobación' });
      }
      const preview = items.length ? await V.previewChangeItems(pid, items) : [];
      // Un mismo ítem no puede estar en dos cambios pendientes
      if (preview.length) {
        const keys = preview.filter(i => i.item_id).map(i => `${i.fuente}:${i.item_id}`);
        if (keys.length) {
          const [busy] = await pool.query(
            "SELECT bci.fuente, bci.item_id, co.change_number FROM budget_change_items bci JOIN change_orders co ON co.id = bci.change_order_id WHERE co.project_id = ? AND co.status IN ('solicitado','en_revision','aprobado') AND CONCAT(bci.fuente, ':', bci.item_id) IN (?)",
            [pid, keys]);
          if (busy.length) return res.status(409).json({ error: `El ítem ${busy[0].fuente} #${busy[0].item_id} ya está en el cambio #${busy[0].change_number} pendiente` });
        }
      }
      const budgetDelta = preview.reduce((t, i) => t + (['income', 'income_schedule'].includes(i.fuente) ? 0 : i.delta), 0);
      const [mx] = await pool.execute('SELECT COALESCE(MAX(change_number),0)+1 as n FROM change_orders WHERE project_id=?', [pid]);

      let newVal = b.new_contract_value || null;
      let newEnd = b.new_end_date || null;
      if (!newVal && b.impact_cost) {
        const [proj] = await pool.execute('SELECT contract_value, estimated_end_date FROM projects WHERE id=?', [pid]);
        newVal = parseFloat(proj[0]?.contract_value || 0) + parseFloat(b.impact_cost || 0);
        if (b.impact_days && proj[0]?.estimated_end_date) {
          const d = new Date(proj[0].estimated_end_date);
          d.setDate(d.getDate() + parseInt(b.impact_days));
          newEnd = d.toISOString().split('T')[0];
        }
      }

      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        const [r] = await conn.execute(
          'INSERT INTO change_orders (project_id,change_number,change_type,title,justification,requested_date,impact_cost,impact_days,new_contract_value,new_end_date,status,document_id,notes,created_by,scope,budget_delta,related_change_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
          [pid, mx[0].n, b.change_type||'otro_si', b.title, b.justification,
            b.requested_date||new Date().toISOString().split('T')[0],
            b.impact_cost||0, b.impact_days||0, newVal, newEnd,
            'solicitado', b.document_id||null, b.notes||null, req.user.id, scopeOf(b), budgetDelta, relatedId]);
        await saveItems(conn, r.insertId, preview);
        await conn.commit();
        res.status(201).json({ data: await getChange(r.insertId, pid), message: 'Cambio #' + mx[0].n + ' registrado' });
      } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
    } catch (err) { fail(res, err); }
});

// ═══ Update (datos e ítems; solo mientras no esté aprobado) ═══
router.put('/:projectId/changes/:id', roleMiddleware('admin','gerente_proyecto'),
  [param('projectId').isInt(), param('id').isInt()],
  async (req, res) => {
    if (!validate(req, res)) return;
    try {
      const pid = parseInt(req.params.projectId);
      const [ex] = await pool.execute('SELECT * FROM change_orders WHERE id=? AND project_id=?', [req.params.id, pid]);
      if (ex.length === 0) return res.status(404).json({ error: 'No encontrado' });
      const prevStatus = ex[0].status;
      if (req.body.status && ['aprobado', 'implementado', 'rechazado'].includes(req.body.status)) {
        return res.status(400).json({ error: 'Use las acciones de aprobar, rechazar o implementar' });
      }
      if (['aprobado', 'implementado'].includes(prevStatus) && Object.keys(req.body).some(k => k !== 'notes' && k !== 'document_id')) {
        return res.status(409).json({ error: 'Un cambio aprobado o implementado no se edita; cree un cambio nuevo' });
      }

      // La clase del cambio no se convierte: un ajuste presupuestal sigue siéndolo y un contractual no pasa a tener ítems
      const wasBudgetAdj = isBudgetAdj(ex[0]);
      if (req.body.change_type !== undefined && isBudgetAdj(req.body) !== wasBudgetAdj) {
        return res.status(400).json({ error: 'No se puede convertir un ajuste presupuestal en cambio contractual ni al contrario; cree un cambio nuevo' });
      }
      if (Array.isArray(req.body.items)) {
        if (!wasBudgetAdj && req.body.items.length) return res.status(400).json({ error: 'Los ítems del presupuesto se registran en un Ajuste presupuestal, no en un cambio contractual' });
        if (wasBudgetAdj && !req.body.items.length) return res.status(400).json({ error: 'Un ajuste presupuestal debe incluir al menos un ítem del presupuesto' });
      }
      if (wasBudgetAdj) { req.body.impact_cost = 0; req.body.impact_days = 0; req.body.new_contract_value = null; req.body.new_end_date = null; }
      if (req.body.related_change_id !== undefined) {
        req.body.related_change_id = wasBudgetAdj ? await checkRelated(pid, req.body.related_change_id || null, ex[0].id) : null;
      }

      const allowed = ['change_type','title','justification','requested_date','impact_cost','impact_days','new_contract_value','new_end_date','status','document_id','notes','related_change_id'];
      const updates = []; const values = [];
      allowed.forEach(f => { if (req.body[f] !== undefined) { updates.push(f + '=?'); values.push(req.body[f]===''?null:req.body[f]); } });
      // Reabrir un rechazado al editarlo
      if (prevStatus === 'rechazado' && !req.body.status) { updates.push("status='solicitado'", 'rejected_by=NULL', 'rejected_at=NULL', 'rejection_reason=NULL'); }

      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        if (Array.isArray(req.body.items)) {
          const preview = await V.previewChangeItems(pid, req.body.items, conn);
          await saveItems(conn, ex[0].id, preview);
          updates.push('budget_delta=?'); values.push(preview.reduce((t, i) => t + (['income', 'income_schedule'].includes(i.fuente) ? 0 : i.delta), 0));
        }
        const merged = { ...ex[0], ...req.body };
        updates.push('scope=?'); values.push(scopeOf(merged));
        values.push(req.params.id);
        await conn.execute('UPDATE change_orders SET ' + updates.join(',') + ' WHERE id=?', values);
        await conn.commit();
      } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
      res.json({ data: await getChange(req.params.id, pid), message: 'Cambio actualizado' });
    } catch (err) { fail(res, err); }
});

// ═══ Aprobación en dos pasos ═══
router.post('/:projectId/changes/:id/approve', roleMiddleware('admin', 'director_pmo', 'ceo'), [param('projectId').isInt(), param('id').isInt()], async (req, res) => {
  if (!validate(req, res)) return;
  try {
    const pid = parseInt(req.params.projectId);
    const c = await getChange(req.params.id, pid);
    if (!c) return res.status(404).json({ error: 'No encontrado' });
    if (!['solicitado', 'en_revision'].includes(c.status)) return res.status(409).json({ error: 'El cambio no está pendiente de aprobación' });
    const role = req.user.role;
    const comment = req.body?.comment || null;
    if (!c.approved_pm_by) {
      if (!['director_pmo', 'admin'].includes(role)) return res.status(403).json({ error: 'Primero debe aprobar el Gerente de Programa' });
      await pool.execute("UPDATE change_orders SET approved_pm_by=?, approved_pm_at=NOW(), status='en_revision' WHERE id=?", [req.user.id, c.id]);
      await pool.execute('INSERT INTO audit_log (user_id,action,entity_type,entity_id,details) VALUES (?,?,?,?,?)', [req.user.id, 'approve_change_pm', 'change_order', c.id, JSON.stringify({ change_number: c.change_number, comment })]);
      return res.json({ data: await getChange(c.id, pid), message: 'Aprobación del Gerente de Programa registrada. Pendiente el Director General.' });
    }
    if (!['ceo', 'admin'].includes(role)) return res.status(403).json({ error: 'La segunda aprobación corresponde al Director General' });
    if (c.approved_pm_by === req.user.id && role !== 'admin') return res.status(403).json({ error: 'La misma persona no puede registrar las dos aprobaciones' });
    await pool.execute("UPDATE change_orders SET approved_dg_by=?, approved_dg_at=NOW(), approved_by=?, approved_at=NOW(), status='aprobado' WHERE id=?", [req.user.id, req.user.id, c.id]);
    await pool.execute('INSERT INTO audit_log (user_id,action,entity_type,entity_id,details) VALUES (?,?,?,?,?)', [req.user.id, 'approve_change_dg', 'change_order', c.id, JSON.stringify({ change_number: c.change_number, comment })]);
    res.json({ data: await getChange(c.id, pid), message: `Cambio #${c.change_number} aprobado. Ya puede implementarse.` });
  } catch (err) { fail(res, err); }
});

router.post('/:projectId/changes/:id/reject', roleMiddleware('admin', 'director_pmo', 'ceo'), [param('projectId').isInt(), param('id').isInt(), body('reason').trim().notEmpty().withMessage('Indique el motivo')], async (req, res) => {
  if (!validate(req, res)) return;
  try {
    const pid = parseInt(req.params.projectId);
    const c = await getChange(req.params.id, pid);
    if (!c) return res.status(404).json({ error: 'No encontrado' });
    if (!['solicitado', 'en_revision'].includes(c.status)) return res.status(409).json({ error: 'El cambio no está pendiente de aprobación' });
    await pool.execute("UPDATE change_orders SET status='rechazado', rejected_by=?, rejected_at=NOW(), rejection_reason=? WHERE id=?", [req.user.id, req.body.reason.trim(), c.id]);
    await pool.execute('INSERT INTO audit_log (user_id,action,entity_type,entity_id,details) VALUES (?,?,?,?,?)', [req.user.id, 'reject_change', 'change_order', c.id, JSON.stringify({ change_number: c.change_number, reason: req.body.reason })]);
    res.json({ data: await getChange(c.id, pid), message: 'Cambio rechazado' });
  } catch (err) { fail(res, err); }
});

// ═══ Implementar: aplica ítems al presupuesto, propaga impacto contractual y crea la versión ═══
router.post('/:projectId/changes/:id/implement', roleMiddleware('admin', 'gerente_proyecto'), [param('projectId').isInt(), param('id').isInt()], async (req, res) => {
  if (!validate(req, res)) return;
  try {
    const pid = parseInt(req.params.projectId);
    const c = await getChange(req.params.id, pid);
    if (!c) return res.status(404).json({ error: 'No encontrado' });
    if (c.status !== 'aprobado') return res.status(409).json({ error: 'Solo se implementa un cambio aprobado por el Gerente de Programa y el Director General' });
    const st = await V.budgetState(pid);
    if (st.state === 'en_aprobacion') return res.status(409).json({ error: 'Hay una línea base en aprobación' });

    const conn = await pool.getConnection();
    let log = [], applied = [], version = null;
    try {
      await conn.beginTransaction();
      if (c.items.length) {
        applied = await V.applyChangeItems(conn, pid, c.items.map(i => ({ fuente: i.fuente, item_id: i.item_id, action: i.action, values: i.values })));
        for (const a of applied) await conn.execute('UPDATE budget_change_items SET applied_id=?, after_json=?, after_total=?, delta=? WHERE change_order_id=? AND fuente=? AND (item_id <=> ?) AND label=?', [a.applied_id, a.after_row ? JSON.stringify(a.after_row) : null, a.after, a.delta, c.id, a.fuente, a.item_id, a.label]);
        log.push(`${applied.length} ítem(s) del presupuesto aplicados`);
      }
      await conn.execute("UPDATE change_orders SET status='implementado' WHERE id=?", [c.id]);
      if (c.scope === 'contractual') log = log.concat(await propagateToProject(conn, pid, { ...c, status: 'implementado' }, req.user.id));
      if (st.current_version) {
        version = await V.createVersion(conn, { projectId: pid, kind: 'control_cambios', status: 'aprobada', changeOrderId: c.id, requestedBy: c.created_by, approvedPm: c.approved_pm_by, approvedDg: c.approved_dg_by, notes: `Cambio #${c.change_number}: ${c.title}` });
        await conn.execute('UPDATE change_orders SET budget_version_id=? WHERE id=?', [version.id, c.id]);
        log.push(`Versión V${version.version_number} del presupuesto creada`);
      }
      await conn.commit();
    } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
    res.json({ data: await getChange(c.id, pid), propagation: log, message: `Cambio #${c.change_number} implementado` });
  } catch (err) { fail(res, err); }
});

// ═══ Delete ═══
router.delete('/:projectId/changes/:id', roleMiddleware('admin'),
  [param('projectId').isInt(), param('id').isInt()],
  async (req, res) => {
    if (!validate(req, res)) return;
    try {
      const pid = parseInt(req.params.projectId);
      const [ex] = await pool.execute('SELECT * FROM change_orders WHERE id=? AND project_id=?', [req.params.id, pid]);
      if (ex.length === 0) return res.status(404).json({ error: 'No encontrado' });
      if (ex[0].status === 'implementado' && ex[0].budget_version_id) {
        return res.status(409).json({ error: 'Este cambio ya generó una versión del presupuesto y no se puede eliminar; registre un cambio nuevo que lo revierta' });
      }
      if (ex[0].status === 'implementado') await reversePropagate(pid, ex[0], req.user.id);
      await pool.execute('DELETE FROM change_orders WHERE id=?', [req.params.id]);
      res.json({ message: 'Cambio eliminado' + (ex[0].status === 'implementado' ? ' (valores del proyecto revertidos)' : '') });
    } catch (err) { fail(res, err); }
});

module.exports = router;
