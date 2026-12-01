// Ficha comparativa del presupuesto (estilo "ficha de comité"): una columna por versión aprobada
// (línea base y cada control de cambios), el presupuesto actual si difiere de la última versión y la
// ejecución a la fecha. Todas las columnas usan la misma estructura de cuentas y la misma cascada
// UC / UD / UR que el Estado de Resultados (financial-summary), para que los números cuadren entre sí.
const pool = require('../config/database');
const V = require('./budgetVersions');

const num = v => (v == null || v === '' ? 0 : parseFloat(v) || 0);
const sum = (arr, fn) => (arr || []).reduce((t, r) => t + num(fn(r)), 0);

// Filas de la ficha. group: 'ingresos' | 'gastos' | 'resultado' | 'pct'. Las de gastos por categoría
// se mapean desde budget_expenses.category; el código imita el PUC para que sea familiar al comité.
const ROWS = [
  { key: 'ingresos',        code: '4',    label: 'INGRESOS (sin IVA)',             group: 'ingresos', bold: true },
  { key: 'ingresos_op',     code: '41',   label: 'Operacionales',                  group: 'ingresos' },
  { key: 'gastos',          code: '5',    label: 'GASTOS',                         group: 'gastos', bold: true },
  { key: 'payroll',         code: '5105', label: 'Gastos de personal (nómina)',    group: 'gastos' },
  { key: 'contractors',     code: '5110', label: 'Honorarios',                     group: 'gastos' },
  { key: 'arriendo_equipos',code: '5120', label: 'Arrendamientos y equipos',       group: 'gastos' },
  { key: 'gastos_legales',  code: '5130', label: 'Seguros',                        group: 'gastos' },
  { key: 'servicios_publicos', code: '5135', label: 'Servicios públicos',          group: 'gastos' },
  { key: 'legales',         code: '5140', label: 'Gastos legales',                 group: 'gastos', hideIfZero: true },
  { key: 'mantenimiento',   code: '5145', label: 'Mantenimiento y reparaciones',   group: 'gastos', hideIfZero: true },
  { key: 'adecuacion',      code: '5150', label: 'Adecuación e instalación',       group: 'gastos', hideIfZero: true },
  { key: 'gastos_viaje',    code: '5155', label: 'Gastos de viaje',                group: 'gastos' },
  { key: 'activos_fijos_g', code: '5160', label: 'Activos fijos (gasto)',          group: 'gastos', hideIfZero: true },
  { key: 'otros',           code: '5195', label: 'Diversos',                       group: 'gastos' },
  { key: 'estampillas',     code: '5195', label: 'Estampillas',                    group: 'gastos', hideIfZero: true },
  { key: 'financieros',     code: '5305', label: 'Financieros (GMF)',              group: 'gastos' },
  { key: 'puc',             code: '5xxx', label: 'Cuentas PUC directas',           group: 'gastos', hideIfZero: true },
  { key: 'extra',           code: '',     label: 'No presupuestados (ejecución)',  group: 'gastos', onlyExec: true, hideIfZero: true },
  { key: 'uc',              code: 'UC',   label: 'UTILIDAD CONTABLE (4-5)',        group: 'resultado', bold: true, highlight: true },
  { key: 'retenciones',     code: 'R',    label: 'Retenciones (retefuente)',       group: 'resultado' },
  { key: 'activos_fijos',   code: 'AF',   label: 'Activos fijos (informativo)',    group: 'resultado' },
  { key: 'ud',              code: 'UD',   label: 'UTILIDAD DISTRIBUIBLE (4-5-R)',  group: 'resultado', bold: true, highlight: true },
  { key: 'gnc',             code: 'GNC',  label: 'Gastos no contabilizados',       group: 'resultado' },
  { key: 'ur',              code: 'UR',   label: 'UTILIDAD REAL (4-5-GNC)',        group: 'resultado', bold: true, highlight: true },
  { key: 'uc_pct',          code: '',     label: 'UTILIDAD CONTABLE (4-5)',        group: 'pct', pct: true },
  { key: 'ud_pct',          code: '',     label: 'UTILIDAD DISTRIBUIBLE (4-5-R)',  group: 'pct', pct: true },
  { key: 'ur_pct',          code: '',     label: 'UTILIDAD REAL (4-5-GNC)',        group: 'pct', pct: true },
];
// Categorías de budget_expenses y su fila en la ficha
const EXPENSE_CATS = ['arriendo_equipos', 'gastos_legales', 'servicios_publicos', 'legales', 'mantenimiento', 'adecuacion', 'gastos_viaje', 'activos_fijos', 'otros'];
const catKey = c => (c === 'activos_fijos' ? 'activos_fijos_g' : (EXPENSE_CATS.includes(c) ? c : 'otros'));
const CAT_ROW_KEYS = EXPENSE_CATS.map(catKey);
// Filas que suman en GASTOS (cuenta 5)
const GASTO_KEYS = ['payroll', 'contractors', ...CAT_ROW_KEYS, 'estampillas', 'financieros', 'puc', 'extra'];

// Gastos financieros (5305): GMF presupuestado = ingresos sin IVA x % GMF de cada pago del flujo (igual que el formato FO02).
// Si el proyecto ya registra la cuenta 5305 en Cuentas PUC, no se calcula para no duplicar.
const hasPuc5305 = s => (s.puc_accounts || []).some(a => String(a.cuenta || '').startsWith('5305') && !a.es_subtotal && num(a.valor) > 0);
const gmfOf = r => num(r.valor_sin_iva) * num(r.gmf_pct) / 100;
const estampillasOf = r => num(r.valor_sin_iva) * num(r.estampillas_pct) / 100;

// Deducciones (R / AF / GNC) con la misma regla que financial-summary: valor manual si hay, si no el sugerido por porcentaje.
function deductionsOf(deductions, ingresos, uc) {
  const out = { retencion: 0, activo_fijo: 0, gnc: 0 };
  for (const d of deductions || []) {
    let sugerido = num(d.valor);
    if (d.porcentaje && d.base_calculo === 'ingresos') sugerido = ingresos * num(d.porcentaje) / 100;
    else if (d.porcentaje && d.base_calculo === 'ganancia_contable') sugerido = uc * num(d.porcentaje) / 100;
    const final = num(d.valor) > 0 ? num(d.valor) : sugerido;
    if (out[d.tipo] !== undefined) out[d.tipo] += final;
  }
  return out;
}

// Cascada del formato FO02: UC = 4 - 5; UD = UC - R; UR = UC - GNC. AF es informativo (no se resta).
function cascade(v, retefuente, af, gnc) {
  v.uc = v.ingresos - v.gastos;
  v.retenciones = retefuente; v.activos_fijos = af; v.gnc = gnc;
  v.ud = v.uc - v.retenciones;
  v.ur = v.uc - v.gnc;
  const pct = x => (v.ingresos > 0 ? (x / v.ingresos) * 100 : 0);
  v.uc_pct = pct(v.uc); v.ud_pct = pct(v.ud); v.ur_pct = pct(v.ur);
  return v;
}

// Valores de la ficha para una foto del presupuesto (versión o presupuesto vivo).
function valuesFromSnapshot(s) {
  const v = {};
  const sched = s.income_schedule || [];
  // Ingresos (cuenta 4) = valor sin IVA: el IVA no es ingreso del proyecto
  v.ingresos_op = sum(sched, r => r.valor_sin_iva);
  v.iva = sum(sched, r => r.valor_iva);
  v.ingresos = v.ingresos_op;
  v.payroll = sum(s.payroll, r => r.costo_total);
  v.contractors = sum(s.contractors, r => r.costo_total);
  for (const k of CAT_ROW_KEYS) v[k] = 0;
  for (const e of s.expenses || []) v[catKey(e.category)] += num(e.valor_total);
  v.puc = sum((s.puc_accounts || []).filter(a => String(a.cuenta || '').startsWith('5') && !a.es_subtotal), a => a.valor);
  v.estampillas = Math.round(sum(sched, estampillasOf));
  v.financieros = hasPuc5305(s) ? 0 : Math.round(sum(sched, gmfOf));
  v.extra = 0;
  v.gastos = GASTO_KEYS.reduce((t, k) => t + num(v[k]), 0);
  // R: retefuente presupuestada por hito (si el flujo tiene %), si no la deducción tipo retención
  const rfSched = sum(sched, r => num(r.valor_sin_iva) * num(r.retefuente_pct) / 100);
  const ded = deductionsOf(s.deductions, v.ingresos, v.ingresos - v.gastos);
  return cascade(v, rfSched > 0 ? Math.round(rfSched) : ded.retencion, ded.activo_fijo, ded.gnc);
}

// Columna de ejecución a la fecha: ingresos facturados (pagos), egresos registrados en seguimiento por fuente
// y categoría, retefuente real de los pagos; AF y GNC se toman del presupuesto vigente (igual que financial-summary).
async function valuesExecuted(pid, liveSnap) {
  const v = {};
  for (const r of ROWS) if (!r.pct) v[r.key] = 0;
  const [pays] = await pool.execute(
    `SELECT COALESCE(SUM(CASE WHEN status NOT IN ('borrador','rechazado') THEN gross_value END),0) AS facturado,
            COALESCE(SUM(CASE WHEN status NOT IN ('borrador','rechazado') THEN base_value END),0) AS base,
            COALESCE(SUM(CASE WHEN status NOT IN ('borrador','rechazado') THEN retefuente_value END),0) AS retefuente,
            COALESCE(SUM(CASE WHEN status = 'pagado' THEN base_value END),0) AS cobrado,
            COALESCE(SUM(CASE WHEN status NOT IN ('borrador','rechazado') THEN IFNULL(gmf_value,0) END),0) AS gmf,
            MAX(CASE WHEN status NOT IN ('borrador','rechazado') THEN updated_at END) AS last_at
     FROM payments WHERE project_id = ?`, [pid]).catch(() => [[{}]]);
  const p = pays[0] || {};
  v.ingresos_op = num(p.base); v.ingresos = v.ingresos_op; v.iva = num(p.facturado) - v.ingresos_op; v.ingresos_cobrados = num(p.cobrado);
  v.financieros = Math.round(num(p.gmf));
  const [bt] = await pool.execute(
    `SELECT bt.fuente, be.category, COALESCE(SUM(bt.valor_ejecutado),0) AS total, MAX(bt.updated_at) AS last_at, MAX(bt.mes) AS last_mes
     FROM budget_tracking bt
     LEFT JOIN budget_expenses be ON bt.fuente = 'expenses' AND be.id = bt.item_id AND be.project_id = bt.project_id
     WHERE bt.project_id = ? AND bt.valor_ejecutado <> 0 AND (
       (bt.fuente = 'payroll' AND EXISTS (SELECT 1 FROM budget_payroll bp WHERE bp.id = bt.item_id AND bp.project_id = bt.project_id))
       OR (bt.fuente = 'contractors' AND EXISTS (SELECT 1 FROM budget_contractors bc WHERE bc.id = bt.item_id AND bc.project_id = bt.project_id))
       OR (bt.fuente = 'expenses' AND be.id IS NOT NULL)
       OR bt.fuente = 'extra')
     GROUP BY bt.fuente, be.category`, [pid]).catch(() => [[]]);
  let lastAt = p.last_at || null, lastMes = 0;
  for (const r of bt) {
    const k = r.fuente === 'expenses' ? catKey(r.category) : r.fuente;
    v[k] = (v[k] || 0) + num(r.total);
    if (r.last_at && (!lastAt || new Date(r.last_at) > new Date(lastAt))) lastAt = r.last_at;
    lastMes = Math.max(lastMes, parseInt(r.last_mes) || 0);
  }
  v.gastos = GASTO_KEYS.reduce((t, k) => t + num(v[k]), 0);
  const budget = valuesFromSnapshot(liveSnap);
  cascade(v, Math.round(num(p.retefuente)), budget.activos_fijos, budget.gnc);
  return { values: v, last_at: lastAt, last_mes: lastMes };
}

async function buildFicha(pid) {
  const [versions, state, live] = await Promise.all([V.listVersions(pid), V.budgetState(pid), V.snapshot(pid)]);
  const approved = versions.filter(x => x.status === 'aprobada').sort((a, b) => a.version_number - b.version_number);
  const columns = [];
  for (const meta of approved) {
    const full = await V.getVersion(meta.id, pid);
    columns.push({
      key: `v${meta.version_number}`, kind: 'version', version_id: meta.id, version_number: meta.version_number,
      label: meta.kind === 'linea_base' ? `Línea base V${meta.version_number}` : `Versión V${meta.version_number}`,
      sublabel: meta.kind === 'linea_base' ? 'Presupuesto aprobado inicial' : (meta.change_number ? `Cambio #${meta.change_number}${meta.change_title ? ' · ' + meta.change_title : ''}` : 'Control de cambios'),
      date: meta.implemented_at || meta.approved_dg_at || meta.created_at,
      change_number: meta.change_number || null, change_title: meta.change_title || null,
      approved_pm_name: meta.approved_pm_name, approved_dg_name: meta.approved_dg_name,
      values: valuesFromSnapshot(full.snapshot || {}),
    });
  }
  // Presupuesto actual: solo si no hay versiones o si difiere de la última aprobada (p. ej. sin línea base o cambio implementado sin versión)
  const liveVals = valuesFromSnapshot(live);
  const lastCol = columns[columns.length - 1];
  const differs = !lastCol || ROWS.some(r => !r.pct && !r.onlyExec && Math.abs(num(lastCol.values[r.key]) - num(liveVals[r.key])) >= 1);
  if (differs) {
    columns.push({ key: 'live', kind: 'live', label: 'Presupuesto actual', sublabel: lastCol ? 'Difiere de la última versión aprobada' : (state.state === 'en_aprobacion' ? 'Línea base en aprobación' : 'Sin línea base aprobada'), date: live.taken_at, values: liveVals });
  }
  const exec = await valuesExecuted(pid, live);
  columns.push({ key: 'exec', kind: 'exec', label: 'Ejecutado a la fecha', sublabel: exec.last_mes ? `Seguimiento hasta el mes ${exec.last_mes}` : 'Sin seguimiento registrado', date: exec.last_at, values: exec.values });
  return { rows: ROWS, columns, state: state.state, baseline_version: state.baseline_version ? { id: state.baseline_version.id, version_number: state.baseline_version.version_number } : null, current_version: state.current_version ? { id: state.current_version.id, version_number: state.current_version.version_number } : null };
}

module.exports = { buildFicha, valuesFromSnapshot, deductionsOf, hasPuc5305, gmfOf, estampillasOf, catKey, ROWS, EXPENSE_CATS, GASTO_KEYS };
