// Matriz mensual del presupuesto (estilo hoja "Gestión financiera"): filas con la estructura de cuentas de la
// ficha comité (4 Ingresos, 5 Gastos por categoría e ítem, UC, R, AF, UD, GNC, UR y %), una columna por mes del
// proyecto. Cada fila trae el planeado (presupuesto vigente) y el ejecutado (pagos y seguimiento presupuestal).
//
// Reglas:
// - Planeado: ingresos del flujo por mes; nómina/honorarios/gastos por su rango mes_inicio..mes_fin; cuentas PUC
//   directas (sin mes) prorrateadas por igual entre los meses del plazo.
// - Ejecutado: ingresos por pagos (mes del flujo vinculado o, si no, el del periodo facturado / fecha de factura);
//   egresos por seguimiento presupuestal (ítem y mes); extras no presupuestados del seguimiento.
// - R: retefuente del flujo (% por pago) o, si no hay, la deducción "Retenciones" prorrateada por el ingreso del mes.
//   AF y GNC: deducciones prorrateadas en proporción al ingreso de cada mes (planeado e ingreso facturado).
const pool = require('../config/database');
const V = require('./budgetVersions');
const { getProjectCalendar, monthOfDate } = require('./projectMonths');
const F = require('./budgetFicha');

const num = v => (v == null || v === '' ? 0 : parseFloat(v) || 0);
const r2 = v => Math.round(v * 100) / 100;

const EXP_CATS = [
  { key: 'arriendo_equipos', code: '5120', label: 'Arrendamientos y equipos' },
  { key: 'gastos_legales', code: '5130', label: 'Seguros' },
  { key: 'servicios_publicos', code: '5135', label: 'Servicios públicos' },
  { key: 'legales', code: '5140', label: 'Gastos legales' },
  { key: 'mantenimiento', code: '5145', label: 'Mantenimiento y reparaciones' },
  { key: 'adecuacion', code: '5150', label: 'Adecuación e instalación' },
  { key: 'gastos_viaje', code: '5155', label: 'Gastos de viaje' },
  { key: 'activos_fijos', code: '5160', label: 'Activos fijos (gasto)' },
  { key: 'otros', code: '5195', label: 'Diversos' },
];
const catOf = c => (EXP_CATS.some(x => x.key === c) ? c : 'otros');

// Deducción final (valor manual o sugerido por porcentaje), igual que financial-summary / ficha.
function deductionTotals(deductions, ingresos, uc) {
  const out = { retencion: 0, activo_fijo: 0, gnc: 0 };
  for (const d of deductions || []) {
    let sug = num(d.valor);
    if (d.porcentaje && d.base_calculo === 'ingresos') sug = ingresos * num(d.porcentaje) / 100;
    else if (d.porcentaje && d.base_calculo === 'ganancia_contable') sug = uc * num(d.porcentaje) / 100;
    const fin = num(d.valor) > 0 ? num(d.valor) : sug;
    if (out[d.tipo] !== undefined) out[d.tipo] += fin;
  }
  return out;
}

// Reparte un total en proporción a los pesos (o por igual si todos son cero).
function prorate(total, weights) {
  const n = weights.length, sum = weights.reduce((t, w) => t + Math.max(0, w), 0);
  if (!total) return new Array(n).fill(0);
  if (sum <= 0) return new Array(n).fill(total / n);
  return weights.map(w => total * Math.max(0, w) / sum);
}

async function buildMatrix(pid) {
  const cal = await getProjectCalendar(pid);
  const N = cal.project_months;
  const clamp = m => Math.min(N, Math.max(1, parseInt(m) || N));
  const zero = () => new Array(N).fill(0);
  const addTo = (arr, m, v) => { arr[clamp(m) - 1] += num(v); };
  const sumArr = arrs => arrs.reduce((acc, a) => acc.map((x, i) => x + a[i]), zero());

  const snap = await V.snapshot(pid);
  const rows = [];
  const push = (row) => { rows.push({ planned: zero(), executed: zero(), level: 0, ...row }); return rows[rows.length - 1]; };

  // ── Ingresos ──
  // Ingresos (cuenta 4) = valor sin IVA, como el formato FO02
  const ingresos = push({ key: 'ingresos', code: '4', label: 'INGRESOS (sin IVA)', group: 'ingresos', bold: true, level: 0 });
  const ingOp = push({ key: 'ingresos_op', code: '41', label: 'Operacionales', group: 'ingresos', level: 1 });
  const rfPlan = zero(), gmfPlan = zero(), estPlan = zero(), gmfExec = zero();
  const skipGmf = F.hasPuc5305(snap); // la cuenta 5305 ya está en Cuentas PUC: no duplicar
  for (const s of snap.income_schedule || []) {
    addTo(ingOp.planned, s.mes, s.valor_sin_iva);
    addTo(rfPlan, s.mes, num(s.valor_sin_iva) * num(s.retefuente_pct) / 100);
    if (!skipGmf) addTo(gmfPlan, s.mes, F.gmfOf(s));
    addTo(estPlan, s.mes, F.estampillasOf(s));
  }

  // Ejecutado de ingresos: pagos (no borrador / rechazado). Mes = flujo vinculado o fecha del pago.
  const rfExec = zero();
  let pays = [];
  try {
    [pays] = await pool.execute(
      `SELECT p.id, p.status, p.base_value, p.iva_value, p.gross_value, p.retefuente_value, IFNULL(p.gmf_value,0) AS gmf_value, p.invoice_date, p.period_to, p.period_from, p.paid_date, p.created_at,
              s.mes AS sched_mes
       FROM payments p LEFT JOIN budget_income_schedule s ON s.id = p.schedule_id AND s.project_id = p.project_id
       WHERE p.project_id = ? AND p.status NOT IN ('borrador','rechazado')`, [pid]);
  } catch {
    [pays] = await pool.execute(`SELECT id, status, base_value, iva_value, gross_value, retefuente_value, 0 AS gmf_value, invoice_date, period_to, period_from, paid_date, created_at, NULL AS sched_mes FROM payments WHERE project_id = ? AND status NOT IN ('borrador','rechazado')`, [pid]).catch(() => [[]]);
  }
  const incomeMonths = []; // para prorratear AF/GNC ejecutados
  for (const p of pays) {
    let m = p.sched_mes ? parseInt(p.sched_mes) : null;
    // Sin vínculo al flujo: el mes del periodo facturado; si no hay periodo, la fecha de factura, pago o registro
    if (!m) m = monthOfDate(cal.start_date, p.period_from || p.period_to || p.invoice_date || p.paid_date || p.created_at);
    if (!m) m = cal.current_month || 1;
    addTo(ingOp.executed, m, p.base_value);
    addTo(rfExec, m, p.retefuente_value);
    addTo(gmfExec, m, p.gmf_value);
    incomeMonths.push(clamp(m));
  }
  ingresos.planned = [...ingOp.planned];
  ingresos.executed = [...ingOp.executed];

  // ── Gastos ──
  const gastos = push({ key: 'gastos', code: '5', label: 'GASTOS', group: 'gastos', bold: true, level: 0 });
  const inRange = (r, m) => (parseInt(r.mes_inicio) || 1) <= m && (r.mes_fin == null || r.mes_fin === '' || parseInt(r.mes_fin) >= m);
  const spread = (r, monthly) => { const a = zero(); for (let m = 1; m <= N; m++) if (inRange(r, m)) a[m - 1] = monthly; return a; };

  // Ejecutado de egresos: seguimiento por ítem y mes (solo ítems reales del presupuesto, como el seguimiento)
  const [bt] = await pool.execute(
    `SELECT bt.fuente, bt.item_id, bt.item_label, bt.mes, COALESCE(SUM(bt.valor_ejecutado),0) AS total
     FROM budget_tracking bt
     WHERE bt.project_id = ? AND bt.valor_ejecutado <> 0 AND (
       (bt.fuente = 'payroll' AND EXISTS (SELECT 1 FROM budget_payroll bp WHERE bp.id = bt.item_id AND bp.project_id = bt.project_id))
       OR (bt.fuente = 'contractors' AND EXISTS (SELECT 1 FROM budget_contractors bc WHERE bc.id = bt.item_id AND bc.project_id = bt.project_id))
       OR (bt.fuente = 'expenses' AND EXISTS (SELECT 1 FROM budget_expenses be WHERE be.id = bt.item_id AND be.project_id = bt.project_id))
       OR bt.fuente = 'extra')
     GROUP BY bt.fuente, bt.item_id, bt.item_label, bt.mes`, [pid]).catch(() => [[]]);
  const execOf = (fuente, id) => { const a = zero(); for (const r of bt) if (r.fuente === fuente && String(r.item_id) === String(id)) addTo(a, r.mes, r.total); return a; };

  const catRows = [];
  const addCategory = (meta, items) => {
    const cat = push({ ...meta, group: 'gastos', level: 1 });
    const itemRows = items.map(it => push({ ...it, group: 'gastos', level: 2, parent: cat.key }));
    cat.planned = sumArr(itemRows.map(r => r.planned));
    cat.executed = sumArr(itemRows.map(r => r.executed));
    cat.children = itemRows.length;
    catRows.push(cat);
    return cat;
  };

  addCategory({ key: 'payroll', code: '5105', label: 'Gastos de personal (nómina)' },
    (snap.payroll || []).map(p => ({ key: `payroll-${p.id}`, code: '', label: `${p.cargo}${(parseInt(p.cantidad) || 1) > 1 ? ` ×${p.cantidad}` : ''}`, fuente: 'payroll', item_id: p.id,
      planned: spread(p, num(p.costo_mensual) * (parseInt(p.cantidad) || 1)), executed: execOf('payroll', p.id) })));
  addCategory({ key: 'contractors', code: '5110', label: 'Honorarios' },
    (snap.contractors || []).map(c => ({ key: `contractors-${c.id}`, code: '', label: `${c.cargo}${(parseInt(c.cantidad) || 1) > 1 ? ` ×${c.cantidad}` : ''}`, fuente: 'contractors', item_id: c.id,
      planned: spread(c, num(c.costo_mensual) * (parseInt(c.cantidad) || 1)), executed: execOf('contractors', c.id) })));
  for (const cat of EXP_CATS) {
    const items = (snap.expenses || []).filter(e => catOf(e.category) === cat.key);
    if (!items.length) continue;
    addCategory({ key: cat.key, code: cat.code, label: cat.label },
      items.map(e => ({ key: `expenses-${e.id}`, code: '', label: e.label, fuente: 'expenses', item_id: e.id, planned: spread(e, num(e.valor_mensual)), executed: execOf('expenses', e.id) })));
  }
  // Estampillas y gastos financieros (GMF) salen del flujo de ingresos: filas sin ítems
  const flat = (meta, planned, executed) => { const row = push({ ...meta, group: 'gastos', level: 1, children: 0 }); row.planned = planned; row.executed = executed; catRows.push(row); };
  if (estPlan.some(x => Math.abs(x) >= 1)) flat({ key: 'estampillas', code: '5195', label: 'Estampillas' }, estPlan.map(Math.round), zero());
  flat({ key: 'financieros', code: '5305', label: 'Financieros (GMF)' }, gmfPlan.map(Math.round), gmfExec);
  const puc = (snap.puc_accounts || []).filter(a => String(a.cuenta || '').startsWith('5') && !a.es_subtotal && num(a.valor) !== 0);
  if (puc.length) {
    addCategory({ key: 'puc', code: '5xxx', label: 'Cuentas PUC directas (prorrateadas)' },
      puc.map(a => ({ key: `puc-${a.id}`, code: String(a.cuenta), label: a.nombre || `Cuenta ${a.cuenta}`, fuente: 'puc', item_id: a.id, planned: new Array(N).fill(num(a.valor) / N), executed: zero() })));
  }
  const extras = bt.filter(r => r.fuente === 'extra');
  if (extras.length) {
    const byLabel = {};
    for (const r of extras) { const k = (r.item_label || 'Gasto adicional').trim(); if (!byLabel[k]) byLabel[k] = zero(); addTo(byLabel[k], r.mes, r.total); }
    addCategory({ key: 'extra', code: '', label: 'No presupuestados (ejecución)', onlyExec: true },
      Object.entries(byLabel).map(([label, arr], i) => ({ key: `extra-${i}`, code: '', label, fuente: 'extra', onlyExec: true, planned: zero(), executed: arr })));
  }
  gastos.planned = sumArr(catRows.map(r => r.planned));
  gastos.executed = sumArr(catRows.map(r => r.executed));

  // ── Resultado ──
  const sub = (a, b) => a.map((x, i) => x - b[i]);
  const tot = a => a.reduce((t, x) => t + x, 0);
  const uc = push({ key: 'uc', code: 'UC', label: 'UTILIDAD CONTABLE (4-5)', group: 'resultado', bold: true, highlight: true });
  uc.planned = sub(ingresos.planned, gastos.planned); uc.executed = sub(ingresos.executed, gastos.executed);

  const dedPlan = deductionTotals(snap.deductions, tot(ingresos.planned), tot(uc.planned));
  const R = push({ key: 'retenciones', code: 'R', label: 'Retenciones (retefuente)', group: 'resultado', level: 1 });
  R.planned = tot(rfPlan) > 0 ? rfPlan.map(Math.round) : prorate(dedPlan.retencion, ingresos.planned);
  R.executed = rfExec;
  const AF = push({ key: 'activos_fijos', code: 'AF', label: 'Activos fijos (informativo)', group: 'resultado', level: 1 });
  AF.planned = prorate(dedPlan.activo_fijo, ingresos.planned);
  AF.executed = prorate(dedPlan.activo_fijo, ingresos.executed).map((v, i) => (ingresos.executed[i] ? v : 0));
  const ud = push({ key: 'ud', code: 'UD', label: 'UTILIDAD DISTRIBUIBLE (4-5-R)', group: 'resultado', bold: true, highlight: true });
  ud.planned = sub(uc.planned, R.planned); ud.executed = sub(uc.executed, R.executed);
  const GNC = push({ key: 'gnc', code: 'GNC', label: 'Gastos no contabilizados', group: 'resultado', level: 1 });
  GNC.planned = prorate(dedPlan.gnc, ingresos.planned);
  GNC.executed = prorate(dedPlan.gnc, ingresos.executed).map((v, i) => (ingresos.executed[i] ? v : 0));
  const ur = push({ key: 'ur', code: 'UR', label: 'UTILIDAD REAL (4-5-GNC)', group: 'resultado', bold: true, highlight: true });
  ur.planned = sub(uc.planned, GNC.planned); ur.executed = sub(uc.executed, GNC.executed);

  const pctRow = (key, label, src) => {
    const row = push({ key, code: '', label, group: 'pct', pct: true });
    const f = (x, ing) => (ing > 0 ? (x / ing) * 100 : 0);
    row.planned = src.planned.map((x, i) => f(x, ingresos.planned[i]));
    row.executed = src.executed.map((x, i) => f(x, ingresos.executed[i]));
    row.planned_total = f(tot(src.planned), tot(ingresos.planned));
    row.executed_total = f(tot(src.executed), tot(ingresos.executed));
    return row;
  };
  pctRow('uc_pct', 'UTILIDAD CONTABLE (4-5)', uc);
  pctRow('ud_pct', 'UTILIDAD DISTRIBUIBLE (4-5-R)', ud);
  pctRow('ur_pct', 'UTILIDAD REAL (4-5-GNC)', ur);

  for (const row of rows) {
    row.planned = row.planned.map(r2); row.executed = row.executed.map(r2);
    if (!row.pct) { row.planned_total = r2(tot(row.planned)); row.executed_total = r2(tot(row.executed)); }
    else { row.planned_total = r2(row.planned_total); row.executed_total = r2(row.executed_total); }
  }

  // Último mes con ejecución registrada (ingresos o egresos)
  let lastExecMonth = 0;
  for (let i = N - 1; i >= 0; i--) { if (Math.abs(ingresos.executed[i]) >= 1 || Math.abs(gastos.executed[i]) >= 1) { lastExecMonth = i + 1; break; } }

  return {
    start_date: cal.start_date, project_months: N, current_month: cal.current_month, last_exec_month: lastExecMonth,
    months: cal.months, rows,
    totals: { ingresos_plan: ingresos.planned_total, ingresos_exec: ingresos.executed_total, gastos_plan: gastos.planned_total, gastos_exec: gastos.executed_total, uc_plan: uc.planned_total, uc_exec: uc.executed_total },
  };
}

module.exports = { buildMatrix, EXP_CATS };
