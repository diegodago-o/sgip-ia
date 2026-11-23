// Línea base y versiones del presupuesto: /api/budget/:projectId/versions
// Aprobación en dos pasos: 1) Gerente de Programa (director_pmo), 2) Director General (ceo). admin puede actuar en ambos.
const express = require('express');
const { param, body, validationResult } = require('express-validator');
const pool = require('../config/database');
const { authMiddleware, roleMiddleware, projectAccessMiddleware } = require('../middleware/auth');
const V = require('../services/budgetVersions');

const router = express.Router();
router.use(authMiddleware);
router.param('projectId', async (req, res, next) => { try { await projectAccessMiddleware()(req, res, next); } catch (e) { next(e); } });

const validate = (req, res) => { const e = validationResult(req); if (!e.isEmpty()) { res.status(400).json({ errors: e.array() }); return false; } return true; };
const fail = (res, e) => { console.error('[budgetVersions]', e); res.status(e.status || 500).json({ error: e.message || 'Error', code: e.code }); };
const audit = (userId, action, id, details) => pool.execute('INSERT INTO audit_log (user_id, action, entity_type, entity_id, details) VALUES (?,?,?,?,?)', [userId, action, 'budget_version', id, JSON.stringify(details)]).catch(() => {});

// Estado del presupuesto + versiones
router.get('/:projectId/versions', [param('projectId').isInt()], async (req, res) => {
  if (!validate(req, res)) return;
  try {
    const pid = parseInt(req.params.projectId);
    const [state, versions] = await Promise.all([V.budgetState(pid), V.listVersions(pid)]);
    res.json({ data: { ...state, versions } });
  } catch (e) { fail(res, e); }
});

// Ficha comparativa: línea base, versiones, presupuesto actual y ejecutado, misma estructura de cuentas
router.get('/:projectId/ficha', [param('projectId').isInt()], async (req, res) => {
  if (!validate(req, res)) return;
  try { res.json({ data: await require('../services/budgetFicha').buildFicha(parseInt(req.params.projectId)) }); }
  catch (e) { fail(res, e); }
});

// Ficha comité en Excel (misma estructura, celdas cambiadas resaltadas, hoja de diferencias)
router.get('/:projectId/ficha/export-excel', [param('projectId').isInt()], async (req, res) => {
  if (!validate(req, res)) return;
  try {
    const { buffer, filename } = await require('../services/budgetFichaExcel').buildFichaWorkbook(parseInt(req.params.projectId));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch (e) { fail(res, e); }
});

router.get('/:projectId/versions/:id', [param('projectId').isInt(), param('id').isInt()], async (req, res) => {
  if (!validate(req, res)) return;
  try {
    const v = await V.getVersion(req.params.id, req.params.projectId);
    if (!v) return res.status(404).json({ error: 'Versión no encontrada' });
    res.json({ data: v });
  } catch (e) { fail(res, e); }
});

// Diferencias entre dos versiones (o entre una versión y el presupuesto vivo con other=live)
router.get('/:projectId/versions/:id/compare/:other', [param('projectId').isInt(), param('id').isInt()], async (req, res) => {
  if (!validate(req, res)) return;
  try {
    const pid = parseInt(req.params.projectId);
    const a = await V.getVersion(req.params.id, pid);
    if (!a) return res.status(404).json({ error: 'Versión no encontrada' });
    let bSnap, bMeta;
    if (req.params.other === 'live') { bSnap = await V.snapshot(pid); bMeta = { id: null, version_number: null, label: 'Presupuesto actual' }; }
    else {
      const b = await V.getVersion(req.params.other, pid);
      if (!b) return res.status(404).json({ error: 'Versión a comparar no encontrada' });
      bSnap = b.snapshot; bMeta = { id: b.id, version_number: b.version_number, label: `Versión ${b.version_number}` };
    }
    res.json({ data: { from: { id: a.id, version_number: a.version_number, label: `Versión ${a.version_number}` }, to: bMeta, ...V.diffSnapshots(a.snapshot, bSnap) } });
  } catch (e) { fail(res, e); }
});

// Enviar la línea base a aprobación (gerente de proyecto / admin)
router.post('/:projectId/versions/submit', roleMiddleware('admin', 'gerente_proyecto'), [param('projectId').isInt()], async (req, res) => {
  if (!validate(req, res)) return;
  try {
    const pid = parseInt(req.params.projectId);
    const st = await V.budgetState(pid);
    if (st.state !== 'libre') return res.status(409).json({ error: st.state === 'en_aprobacion' ? 'Ya hay una línea base en aprobación' : 'El proyecto ya tiene línea base aprobada', code: 'BUDGET_LOCKED' });
    const snap = await V.snapshot(pid);
    if (!snap.payroll.length && !snap.contractors.length && !snap.expenses.length) return res.status(400).json({ error: 'El presupuesto no tiene egresos registrados; complete el presupuesto antes de enviarlo a aprobación' });
    if (!snap.income_schedule.length) return res.status(400).json({ error: 'Genere el flujo de ingresos antes de enviar la línea base a aprobación' });
    const v = await V.createVersion(pool, { projectId: pid, kind: 'linea_base', status: 'en_aprobacion', requestedBy: req.user.id, notes: req.body?.notes || null, snap });
    await audit(req.user.id, 'submit_baseline', v.id, { version_number: v.version_number, totals: snap.totals });
    res.status(201).json({ data: { id: v.id, version_number: v.version_number, status: 'en_aprobacion' }, message: `Línea base V${v.version_number} enviada a aprobación` });
  } catch (e) { fail(res, e); }
});

// Adoptar el presupuesto actual como línea base ya aprobada (proyectos en curso). Solo Director General o admin.
router.post('/:projectId/versions/adopt', roleMiddleware('admin', 'ceo'), [param('projectId').isInt()], async (req, res) => {
  if (!validate(req, res)) return;
  try {
    const pid = parseInt(req.params.projectId);
    const st = await V.budgetState(pid);
    if (st.state !== 'libre') return res.status(409).json({ error: 'El proyecto ya tiene línea base', code: 'BUDGET_LOCKED' });
    const v = await V.createVersion(pool, { projectId: pid, kind: 'linea_base', status: 'aprobada', requestedBy: req.user.id, approvedPm: req.user.id, approvedDg: req.user.id, notes: `Adoptada como línea base retroactiva. ${req.body?.notes || ''}`.trim() });
    await audit(req.user.id, 'adopt_baseline', v.id, { version_number: v.version_number, totals: v.snapshot.totals });
    res.status(201).json({ data: { id: v.id, version_number: v.version_number, status: 'aprobada' }, message: `Presupuesto adoptado como línea base V${v.version_number}` });
  } catch (e) { fail(res, e); }
});

// Aprobar: paso 1 Gerente de Programa, paso 2 Director General
router.post('/:projectId/versions/:id/approve', roleMiddleware('admin', 'director_pmo', 'ceo'), [param('projectId').isInt(), param('id').isInt()], async (req, res) => {
  if (!validate(req, res)) return;
  try {
    const pid = parseInt(req.params.projectId);
    const v = await V.getVersion(req.params.id, pid);
    if (!v) return res.status(404).json({ error: 'Versión no encontrada' });
    if (v.status !== 'en_aprobacion') return res.status(409).json({ error: 'La versión no está en aprobación' });
    const role = req.user.role;
    if (!v.approved_pm_by) {
      if (!['director_pmo', 'admin'].includes(role)) return res.status(403).json({ error: 'Primero debe aprobar el Gerente de Programa' });
      await pool.execute('UPDATE budget_versions SET approved_pm_by = ?, approved_pm_at = NOW() WHERE id = ?', [req.user.id, v.id]);
      await audit(req.user.id, 'approve_baseline_pm', v.id, { version_number: v.version_number, comment: req.body?.comment || null });
      return res.json({ data: { status: 'en_aprobacion', step: 'director_general' }, message: 'Aprobación del Gerente de Programa registrada. Pendiente el Director General.' });
    }
    if (!['ceo', 'admin'].includes(role)) return res.status(403).json({ error: 'La segunda aprobación corresponde al Director General' });
    if (v.approved_pm_by === req.user.id && role !== 'admin') return res.status(403).json({ error: 'La misma persona no puede registrar las dos aprobaciones' });
    await pool.execute("UPDATE budget_versions SET approved_dg_by = ?, approved_dg_at = NOW(), status = 'aprobada', implemented_at = NOW() WHERE id = ?", [req.user.id, v.id]);
    await audit(req.user.id, 'approve_baseline_dg', v.id, { version_number: v.version_number, comment: req.body?.comment || null });
    res.json({ data: { status: 'aprobada' }, message: `Línea base V${v.version_number} aprobada. El presupuesto queda bloqueado; los ajustes se hacen por control de cambios.` });
  } catch (e) { fail(res, e); }
});

router.post('/:projectId/versions/:id/reject', roleMiddleware('admin', 'director_pmo', 'ceo'), [param('projectId').isInt(), param('id').isInt(), body('reason').trim().notEmpty().withMessage('Indique el motivo del rechazo')], async (req, res) => {
  if (!validate(req, res)) return;
  try {
    const pid = parseInt(req.params.projectId);
    const v = await V.getVersion(req.params.id, pid);
    if (!v) return res.status(404).json({ error: 'Versión no encontrada' });
    if (v.status !== 'en_aprobacion') return res.status(409).json({ error: 'La versión no está en aprobación' });
    await pool.execute("UPDATE budget_versions SET status = 'rechazada', rejected_by = ?, rejected_at = NOW(), rejection_reason = ? WHERE id = ?", [req.user.id, req.body.reason.trim(), v.id]);
    await audit(req.user.id, 'reject_baseline', v.id, { version_number: v.version_number, reason: req.body.reason });
    res.json({ data: { status: 'rechazada' }, message: 'Línea base rechazada. El presupuesto vuelve a estar editable.' });
  } catch (e) { fail(res, e); }
});

module.exports = router;
