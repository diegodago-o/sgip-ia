// Línea base y versiones del presupuesto.
// Una versión es una "foto" completa (JSON) del presupuesto en el momento de aprobarse. La V1 es la
// línea base; las siguientes nacen de un control de cambios implementado. Con una versión aprobada
// (o en aprobación) las tablas vivas del presupuesto solo cambian a través de control de cambios.
const pool = require('../config/database');
const { calcPayroll, calcContractor, calcExpense, arlPctFor, getProjectMonths } = require('./budgetCalc');

const FUENTES = ['income', 'income_schedule', 'payroll', 'contractors', 'expenses'];
const TABLE = { income: 'budget_income', income_schedule: 'budget_income_schedule', payroll: 'budget_payroll', contractors: 'budget_contractors', expenses: 'budget_expenses' };
const FUENTE_LABEL = { income: 'Ingresos', income_schedule: 'Flujo de ingresos', payroll: 'Nómina', contractors: 'Honorarios', expenses: 'Gastos' };
// Campos editables por fuente en un control de cambios (el resto se recalcula).
const EDITABLE = {
  income: ['label', 'value', 'notes'],
  income_schedule: ['tipo_pago', 'mes', 'descripcion', 'valor_sin_iva', 'valor_iva', 'valor_con_iva', 'fecha_estimada', 'notas', 'retefuente_pct', 'gmf_pct', 'estampillas_pct'],
  payroll: ['cargo', 'cantidad', 'salario_base', 'aux_transporte', 'mes_inicio', 'mes_fin', 'pct_prima', 'pct_vacaciones', 'pct_cesantias', 'pct_int_cesantias', 'pct_arl', 'pct_pension', 'pct_ccf', 'pct_icbf', 'pct_sena', 'pct_salud', 'notes'],
  contractors: ['cargo', 'cantidad', 'tipo_contrato', 'valor_mensual', 'valor_hora', 'horas_mes', 'valor_producto', 'cantidad_productos', 'arl_nivel', 'mes_inicio', 'mes_fin', 'notes'],
  expenses: ['category', 'label', 'cantidad', 'valor_unitario', 'mes_inicio', 'mes_fin', 'notes'],
};
const num = v => (v == null || v === '' ? 0 : parseFloat(v) || 0);

// Valor total que representa un ítem en el presupuesto (lo que se compara entre versiones).
function itemTotal(fuente, row) {
  if (!row) return 0;
  if (fuente === 'income') return num(row.value);
  if (fuente === 'income_schedule') return num(row.valor_sin_iva); // ingreso del proyecto = sin IVA
  if (fuente === 'payroll' || fuente === 'contractors') return num(row.costo_total);
  return num(row.valor_total);
}
const itemLabel = (fuente, row) => !row ? '' : row.cargo || row.label || row.descripcion || `${FUENTE_LABEL[fuente]} #${row.id}`;

async function snapshot(projectId, db = pool) {
  const pid = parseInt(projectId);
  const [[project]] = await db.execute('SELECT contract_value, estimated_end_date, execution_term, execution_term_unit FROM projects WHERE id = ?', [pid]);
  const data = { project_months: await getProjectMonths(pid), contract_value: num(project?.contract_value), estimated_end_date: project?.estimated_end_date || null, taken_at: new Date().toISOString() };
  for (const f of FUENTES) {
    const [rows] = await db.execute(`SELECT * FROM ${TABLE[f]} WHERE project_id = ? ORDER BY ${f === 'income_schedule' ? 'mes, sort_order, id' : 'sort_order, id'}`, [pid]);
    data[f] = rows;
  }
  try { const [ded] = await db.execute('SELECT * FROM budget_deductions WHERE project_id = ? ORDER BY id', [pid]); data.deductions = ded; } catch { data.deductions = []; }
  // Cuentas PUC directas: no entran en el control de cambios por ítem, pero sí en la ficha comparativa (gastos)
  try { const [puc] = await db.execute('SELECT * FROM budget_puc_accounts WHERE project_id = ? ORDER BY sort_order, cuenta', [pid]); data.puc_accounts = puc; } catch { data.puc_accounts = []; }
  data.totals = totalsOf(data);
  return data;
}

// Totales de una foto con las mismas reglas de la ficha comité / formato FO02: ingresos sin IVA y egresos = cuenta 5
// completa (nómina, honorarios, gastos, estampillas, financieros/GMF y cuentas PUC directas). Margen = UC.
function totalsOf(s) {
  const sum = (arr, f) => (arr || []).reduce((t, r) => t + itemTotal(f, r), 0);
  const v = require('./budgetFicha').valuesFromSnapshot(s || {});
  const payroll = sum(s.payroll, 'payroll'), contractors = sum(s.contractors, 'contractors'), expenses = sum(s.expenses, 'expenses');
  return { ingresos: v.ingresos, payroll, contractors, expenses, financieros: v.financieros, estampillas: v.estampillas, puc: v.puc, egresos: v.gastos, margen: v.uc, margen_pct: v.uc_pct };
}

// Recalcula los totales guardados de todas las versiones con las reglas vigentes (se usa una vez al cambiar las reglas).
async function recomputeStoredTotals() {
  const [rows] = await pool.execute('SELECT id, snapshot FROM budget_versions');
  let n = 0;
  for (const r of rows) {
    let snap = r.snapshot; if (typeof snap === 'string') { try { snap = JSON.parse(snap); } catch { continue; } }
    if (!snap) continue;
    const t = totalsOf(snap);
    await pool.execute('UPDATE budget_versions SET total_ingresos = ?, total_egresos = ?, margen = ? WHERE id = ?', [t.ingresos, t.egresos, t.margen, r.id]);
    n++;
  }
  return n;
}

// Planeado mensual (egresos) a partir de una foto, igual que lo calcula el seguimiento sobre las tablas vivas.
function plannedByMonth(s, pm) {
  const months = [];
  for (let m = 1; m <= pm; m++) {
    const inRange = r => (parseInt(r.mes_inicio) || 1) <= m && (r.mes_fin == null || parseInt(r.mes_fin) >= m);
    const payroll = (s.payroll || []).filter(inRange).reduce((t, r) => t + num(r.costo_mensual) * (parseInt(r.cantidad) || 1), 0);
    const contractors = (s.contractors || []).filter(inRange).reduce((t, r) => t + num(r.costo_mensual) * (parseInt(r.cantidad) || 1), 0);
    const expenses = (s.expenses || []).filter(inRange).reduce((t, r) => t + num(r.valor_mensual), 0);
    months.push({ mes: m, payroll, contractors, expenses, total: payroll + contractors + expenses });
  }
  return months;
}

// Diferencias ítem a ítem entre dos fotos (a = anterior, b = posterior).
function diffSnapshots(a, b) {
  const changes = [];
  for (const f of FUENTES) {
    const A = new Map((a?.[f] || []).map(r => [r.id, r]));
    const B = new Map((b?.[f] || []).map(r => [r.id, r]));
    for (const [id, rb] of B) {
      const ra = A.get(id);
      if (!ra) { changes.push({ fuente: f, item_id: id, action: 'agregar', label: itemLabel(f, rb), before: 0, after: itemTotal(f, rb), delta: itemTotal(f, rb), before_row: null, after_row: rb }); continue; }
      const fields = EDITABLE[f].filter(k => String(ra[k] ?? '') !== String(rb[k] ?? ''));
      if (fields.length || itemTotal(f, ra) !== itemTotal(f, rb)) {
        changes.push({ fuente: f, item_id: id, action: 'modificar', label: itemLabel(f, rb), fields, before: itemTotal(f, ra), after: itemTotal(f, rb), delta: itemTotal(f, rb) - itemTotal(f, ra), before_row: ra, after_row: rb });
      }
    }
    for (const [id, ra] of A) if (!B.has(id)) changes.push({ fuente: f, item_id: id, action: 'retirar', label: itemLabel(f, ra), before: itemTotal(f, ra), after: 0, delta: -itemTotal(f, ra), before_row: ra, after_row: null });
  }
  const ta = totalsOf(a || {}), tb = totalsOf(b || {}); // siempre con las reglas vigentes (las fotos antiguas guardaban ingresos con IVA)
  return { changes, totals_before: ta, totals_after: tb, delta: { ingresos: tb.ingresos - ta.ingresos, egresos: tb.egresos - ta.egresos, margen: tb.margen - ta.margen } };
}

async function listVersions(projectId) {
  const [rows] = await pool.execute(
    `SELECT v.id, v.project_id, v.version_number, v.kind, v.status, v.change_order_id, v.total_ingresos, v.total_egresos, v.margen,
            v.requested_by, v.requested_at, v.approved_pm_by, v.approved_pm_at, v.approved_dg_by, v.approved_dg_at,
            v.rejected_by, v.rejected_at, v.rejection_reason, v.implemented_at, v.notes, v.created_at,
            ur.full_name AS requested_by_name, u1.full_name AS approved_pm_name, u2.full_name AS approved_dg_name, u3.full_name AS rejected_by_name,
            co.change_number, co.title AS change_title
     FROM budget_versions v
     LEFT JOIN users ur ON ur.id = v.requested_by LEFT JOIN users u1 ON u1.id = v.approved_pm_by
     LEFT JOIN users u2 ON u2.id = v.approved_dg_by LEFT JOIN users u3 ON u3.id = v.rejected_by
     LEFT JOIN change_orders co ON co.id = v.change_order_id
     WHERE v.project_id = ? ORDER BY v.version_number DESC, v.id DESC`, [projectId]
  );
  return rows;
}

async function getVersion(id, projectId) {
  const [[v]] = await pool.execute('SELECT * FROM budget_versions WHERE id = ? AND project_id = ?', [id, projectId]);
  if (!v) return null;
  v.snapshot = typeof v.snapshot === 'string' ? JSON.parse(v.snapshot) : v.snapshot;
  return v;
}

async function getBaseline(projectId) {
  const [[v]] = await pool.execute("SELECT * FROM budget_versions WHERE project_id = ? AND kind = 'linea_base' AND status = 'aprobada' ORDER BY id DESC LIMIT 1", [projectId]);
  if (v) v.snapshot = typeof v.snapshot === 'string' ? JSON.parse(v.snapshot) : v.snapshot;
  return v || null;
}

async function getCurrentVersion(projectId) {
  const [[v]] = await pool.execute("SELECT * FROM budget_versions WHERE project_id = ? AND status = 'aprobada' ORDER BY version_number DESC, id DESC LIMIT 1", [projectId]);
  if (v) v.snapshot = typeof v.snapshot === 'string' ? JSON.parse(v.snapshot) : v.snapshot;
  return v || null;
}

// Estado del presupuesto frente a la línea base: libre | en_aprobacion | bloqueado.
async function budgetState(projectId) {
  const [[pending]] = await pool.execute("SELECT id, version_number FROM budget_versions WHERE project_id = ? AND status = 'en_aprobacion' ORDER BY id DESC LIMIT 1", [projectId]);
  const current = await getCurrentVersion(projectId);
  const baseline = current ? await getBaseline(projectId) : null;
  const [[openChange]] = await pool.execute("SELECT id, change_number, status FROM change_orders WHERE project_id = ? AND status IN ('solicitado','en_revision','aprobado') ORDER BY id DESC LIMIT 1", [projectId]);
  return {
    state: pending ? 'en_aprobacion' : current ? 'bloqueado' : 'libre',
    pending_version_id: pending?.id || null,
    current_version: current ? { id: current.id, version_number: current.version_number, kind: current.kind, implemented_at: current.implemented_at } : null,
    baseline_version: baseline ? { id: baseline.id, version_number: baseline.version_number, implemented_at: baseline.implemented_at } : null,
    open_change: openChange || null,
  };
}

async function assertBudgetEditable(projectId) {
  const st = await budgetState(projectId);
  if (st.state === 'libre') return st;
  const err = new Error(st.state === 'en_aprobacion'
    ? 'El presupuesto está en aprobación y no se puede modificar hasta que se apruebe o rechace la línea base.'
    : `El presupuesto tiene línea base aprobada (versión ${st.current_version.version_number}). Los ajustes se hacen mediante un control de cambios.`);
  err.status = 409; err.code = 'BUDGET_LOCKED';
  throw err;
}

async function nextVersionNumber(db, projectId) {
  const [[r]] = await db.execute('SELECT COALESCE(MAX(version_number), 0) + 1 AS n FROM budget_versions WHERE project_id = ?', [projectId]);
  return r.n;
}

async function createVersion(db, { projectId, kind, status, changeOrderId = null, requestedBy = null, notes = null, approvedPm = null, approvedDg = null, snap = null }) {
  const s = snap || await snapshot(projectId, db);
  const n = await nextVersionNumber(db, projectId);
  const [r] = await db.execute(
    `INSERT INTO budget_versions (project_id, version_number, kind, status, change_order_id, snapshot, total_ingresos, total_egresos, margen, requested_by, requested_at,
       approved_pm_by, approved_pm_at, approved_dg_by, approved_dg_at, implemented_at, notes)
     VALUES (?,?,?,?,?,?,?,?,?,?,NOW(),?,?,?,?,?,?)`,
    [projectId, n, kind, status, changeOrderId, JSON.stringify(s), s.totals.ingresos, s.totals.egresos, s.totals.margen, requestedBy,
      approvedPm, approvedPm ? new Date() : null, approvedDg, approvedDg ? new Date() : null, status === 'aprobada' ? new Date() : null, notes]
  );
  return { id: r.insertId, version_number: n, snapshot: s };
}

// ── Ítems de un control de cambios ──────────────────────────────────────────
// item: { fuente, item_id|null, action: 'agregar'|'modificar'|'retirar', values: {...campos editables} }
async function previewChangeItems(projectId, items, db = pool) {
  const pm = await getProjectMonths(projectId);
  const out = [];
  for (const it of items) {
    const f = it.fuente;
    if (!FUENTES.includes(f)) throw Object.assign(new Error(`Fuente inválida: ${f}`), { status: 400 });
    if (!['agregar', 'modificar', 'retirar'].includes(it.action)) throw Object.assign(new Error('Acción inválida'), { status: 400 });
    let before = null;
    if (it.action !== 'agregar') {
      const [[row]] = await db.execute(`SELECT * FROM ${TABLE[f]} WHERE id = ? AND project_id = ?`, [it.item_id, projectId]);
      if (!row) throw Object.assign(new Error(`El ítem ${f} #${it.item_id} no existe en el presupuesto`), { status: 400 });
      before = row;
    }
    const values = {};
    for (const k of EDITABLE[f]) if (it.values && it.values[k] !== undefined) values[k] = it.values[k] === '' ? null : it.values[k];
    let after = null;
    if (it.action !== 'retirar') {
      after = { ...(before || {}), ...values };
      if (f === 'payroll') {
        // Cargo nuevo: prestaciones por defecto, con ICBF/SENA/salud según la exoneración (salario < 10 SMMLV → 0)
        if (it.action === 'agregar') {
          const PP = require('./payrollParams');
          const def = { pct_prima: 8.333333, pct_vacaciones: 4.166667, pct_cesantias: 8.333333, pct_int_cesantias: 1.0, pct_arl: 0.522, pct_pension: 12.0, pct_ccf: 4.0, ...PP.parafiscalesFor(after.salario_base, await PP.getParams()) };
          for (const [k, v] of Object.entries(def)) if (after[k] === undefined || after[k] === null) after[k] = v;
        }
        Object.assign(after, calcPayroll(after, pm));
      }
      else if (f === 'contractors') { if (values.arl_nivel) after.arl_pct = arlPctFor(values.arl_nivel); Object.assign(after, calcContractor(after, pm)); }
      else if (f === 'expenses') Object.assign(after, calcExpense(after, pm));
      else if (f === 'income_schedule') { if (values.valor_sin_iva !== undefined && values.valor_con_iva === undefined) { after.valor_iva = Math.round(num(after.valor_sin_iva) * 0.19 * 100) / 100; after.valor_con_iva = num(after.valor_sin_iva) + after.valor_iva; } }
      if (it.action === 'agregar' && !(after.cargo || after.label || after.descripcion)) throw Object.assign(new Error(`El ítem nuevo de ${FUENTE_LABEL[f]} necesita nombre`), { status: 400 });
    }
    out.push({ fuente: f, item_id: it.item_id || null, action: it.action, label: itemLabel(f, after || before), values, before_row: before, after_row: after, before: itemTotal(f, before), after: itemTotal(f, after), delta: itemTotal(f, after) - itemTotal(f, before) });
  }
  return out;
}

// Aplica los ítems a las tablas vivas (se usa al implementar el cambio, con transacción abierta).
async function applyChangeItems(conn, projectId, items) {
  const pm = await getProjectMonths(projectId);
  const applied = [];
  for (const it of items) {
    const f = it.fuente, t = TABLE[f];
    if (it.action === 'retirar') {
      await conn.execute(`DELETE FROM ${t} WHERE id = ? AND project_id = ?`, [it.item_id, projectId]);
      applied.push({ ...it, applied_id: it.item_id }); continue;
    }
    const [prev] = await previewChangeItems(projectId, [{ fuente: f, item_id: it.item_id, action: it.action, values: it.values }], conn);
    const row = prev.after_row;
    const cols = [...EDITABLE[f]];
    if (f === 'payroll') cols.push('costo_mensual', 'meses_vinculacion', 'costo_total');
    if (f === 'contractors') cols.push('arl_pct', 'arl_valor_mensual', 'costo_mensual', 'meses_vinculacion', 'costo_total');
    if (f === 'expenses') cols.push('meses', 'valor_mensual', 'valor_total');
    const present = cols.filter(c => row[c] !== undefined);
    if (it.action === 'agregar') {
      const [r] = await conn.execute(`INSERT INTO ${t} (project_id, ${present.join(', ')}, sort_order) VALUES (?, ${present.map(() => '?').join(', ')}, 99)`, [projectId, ...present.map(c => row[c] ?? null)]);
      applied.push({ ...prev, applied_id: r.insertId });
    } else {
      await conn.execute(`UPDATE ${t} SET ${present.map(c => `${c} = ?`).join(', ')} WHERE id = ? AND project_id = ?`, [...present.map(c => row[c] ?? null), it.item_id, projectId]);
      applied.push({ ...prev, applied_id: it.item_id });
    }
  }
  return applied;
}

module.exports = { recomputeStoredTotals, FUENTES, FUENTE_LABEL, EDITABLE, snapshot, totalsOf, plannedByMonth, diffSnapshots, listVersions, getVersion, getBaseline, getCurrentVersion, budgetState, assertBudgetEditable, createVersion, previewChangeItems, applyChangeItems, itemTotal };
