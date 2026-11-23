// Matriz mensual del presupuesto: /api/budget/:projectId/matrix (JSON) y /matrix/export-excel
const express = require('express');
const { param, validationResult } = require('express-validator');
const { authMiddleware, projectAccessMiddleware } = require('../middleware/auth');

const router = express.Router();
router.use(authMiddleware);
router.param('projectId', async (req, res, next) => { try { await projectAccessMiddleware()(req, res, next); } catch (e) { next(e); } });

const validate = (req, res) => { const e = validationResult(req); if (!e.isEmpty()) { res.status(400).json({ errors: e.array() }); return false; } return true; };
const fail = (res, e) => { console.error('[budgetMatrix]', e); res.status(e.status || 500).json({ error: e.message || 'Error' }); };

router.get('/:projectId/matrix', [param('projectId').isInt()], async (req, res) => {
  if (!validate(req, res)) return;
  try { res.json({ data: await require('../services/budgetMatrix').buildMatrix(parseInt(req.params.projectId)) }); }
  catch (e) { fail(res, e); }
});

router.get('/:projectId/matrix/export-excel', [param('projectId').isInt()], async (req, res) => {
  if (!validate(req, res)) return;
  try {
    const modes = String(req.query.modes || 'planned,executed,variance').split(',').filter(m => ['planned', 'executed', 'variance'].includes(m));
    const { buffer, filename } = await require('../services/budgetMatrixExcel').buildMatrixWorkbook(parseInt(req.params.projectId), modes.length ? modes : undefined);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch (e) { fail(res, e); }
});

module.exports = router;
