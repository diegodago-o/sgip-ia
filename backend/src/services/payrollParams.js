// Parámetros anuales de nómina (salario mínimo y auxilio de transporte) y regla de exoneración de aportes.
// Art. 114-1 E.T.: por trabajadores que devenguen menos de 10 SMMLV el empleador no paga SENA, ICBF ni salud.
// El frontend replica la regla en PayrollModal (BudgetPanel.js) con los parámetros que devuelve este servicio.
const pool = require('../config/database');

const FALLBACK = { 2025: { smmlv: 1423500, aux_transporte: 200000 }, 2026: { smmlv: 1750905, aux_transporte: 249095 } };
const FULL = { pct_icbf: 3.0, pct_sena: 2.0, pct_salud: 8.5 };
const EXEMPT_TOPE_SMMLV = 10; // exonerado si salario < 10 SMMLV
const AUX_TOPE_SMMLV = 2;     // auxilio de transporte hasta 2 SMMLV
const num = v => (v == null || v === '' ? 0 : parseFloat(v) || 0);

async function listParams() {
  try {
    const [rows] = await pool.execute('SELECT year, smmlv, aux_transporte, updated_at FROM payroll_params ORDER BY year DESC');
    if (rows.length) return rows.map(r => ({ year: r.year, smmlv: num(r.smmlv), aux_transporte: num(r.aux_transporte), updated_at: r.updated_at }));
  } catch { /* tabla aún no creada */ }
  return Object.entries(FALLBACK).map(([y, v]) => ({ year: parseInt(y), ...v })).sort((a, b) => b.year - a.year);
}

// Parámetros vigentes: los del año indicado o, si no existen, los del año anterior más reciente.
async function getParams(year = new Date().getFullYear()) {
  const all = await listParams();
  const p = all.find(r => r.year <= year) || all[all.length - 1];
  return { ...p, tope_exoneracion: p.smmlv * EXEMPT_TOPE_SMMLV, tope_aux_transporte: p.smmlv * AUX_TOPE_SMMLV, vigente_para: year };
}

const isExempt = (salario, params) => num(salario) > 0 && num(salario) < params.smmlv * EXEMPT_TOPE_SMMLV;
// ICBF / SENA / salud que corresponden a un salario según la regla.
const parafiscalesFor = (salario, params) => (isExempt(salario, params) ? { pct_icbf: 0, pct_sena: 0, pct_salud: 0 } : { ...FULL });
const auxFor = (salario, params) => (num(salario) > 0 && num(salario) <= params.smmlv * AUX_TOPE_SMMLV ? params.aux_transporte : 0);
// Suma de los tres porcentajes de una fila.
const parafiscalesOf = row => num(row.pct_icbf) + num(row.pct_sena) + num(row.pct_salud);
// Fila que debería estar exonerada pero tiene los aportes cargados.
const needsFix = (row, params) => isExempt(row.salario_base, params) && parafiscalesOf(row) > 0;

// Corrección única (se registra en data_migrations y no se repite). Solo proyectos sin línea base:
// - prima/cesantías 8,333 → 8,333333 y vacaciones 4,167 → 4,166667 (fracciones exactas del formato FO02)
// - ICBF/SENA/salud en 0 para salarios menores a 10 SMMLV
// y recalcula costo mensual y total. Devuelve { projects, rows, diferencia } o null si ya se había aplicado.
async function runOneTimeFix() {
  const NAME = 'payroll_exoneracion_y_decimales_v1';
  await pool.execute('CREATE TABLE IF NOT EXISTS data_migrations (name VARCHAR(100) NOT NULL PRIMARY KEY, details JSON NULL, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)');
  const [[done]] = await pool.execute('SELECT name FROM data_migrations WHERE name = ?', [NAME]);
  if (done) return null;
  const { calcPayroll } = require('./budgetCalc');
  const { monthsFromTerm } = require('./projectMonths');
  const { budgetState } = require('./budgetVersions');
  const params = await getParams();
  const [rows] = await pool.execute('SELECT bp.*, p.execution_term, p.execution_term_unit FROM budget_payroll bp JOIN projects p ON p.id = bp.project_id ORDER BY bp.project_id');
  const states = {}; const detail = []; let diferencia = 0;
  for (const r of rows) {
    if (!(r.project_id in states)) states[r.project_id] = (await budgetState(r.project_id)).state;
    if (states[r.project_id] !== 'libre') continue;
    const next = { ...r };
    if (Math.abs(num(r.pct_prima) - 8.333) < 0.0005) next.pct_prima = 8.333333;
    if (Math.abs(num(r.pct_cesantias) - 8.333) < 0.0005) next.pct_cesantias = 8.333333;
    if (Math.abs(num(r.pct_vacaciones) - 4.167) < 0.0005) next.pct_vacaciones = 4.166667;
    const exo = needsFix(r, params);
    if (exo) { next.pct_icbf = 0; next.pct_sena = 0; next.pct_salud = 0; }
    const calc = calcPayroll(next, monthsFromTerm(r.execution_term, r.execution_term_unit));
    if (Math.abs(calc.costo_total - num(r.costo_total)) < 0.005 && !exo && next.pct_prima === r.pct_prima) continue;
    await pool.execute('UPDATE budget_payroll SET pct_prima=?, pct_cesantias=?, pct_vacaciones=?, pct_icbf=?, pct_sena=?, pct_salud=?, costo_mensual=?, meses_vinculacion=?, costo_total=? WHERE id=?',
      [next.pct_prima, next.pct_cesantias, next.pct_vacaciones, next.pct_icbf, next.pct_sena, next.pct_salud, calc.costo_mensual, calc.meses_vinculacion, calc.costo_total, r.id]);
    diferencia += num(r.costo_total) - calc.costo_total;
    detail.push({ id: r.id, project_id: r.project_id, cargo: r.cargo, exoneracion: exo, antes: num(r.costo_total), despues: calc.costo_total });
  }
  const summary = { projects: new Set(detail.map(d => d.project_id)).size, rows: detail.length, diferencia: Math.round(diferencia * 100) / 100 };
  await pool.execute('INSERT INTO data_migrations (name, details) VALUES (?, ?)', [NAME, JSON.stringify({ ...summary, detail })]);
  console.log(`[migrate] ✓ nómina: ${summary.rows} cargo(s) corregidos en ${summary.projects} proyecto(s) sin línea base (−$${summary.diferencia})`);
  return summary;
}

module.exports = { runOneTimeFix, listParams, getParams, isExempt, parafiscalesFor, auxFor, parafiscalesOf, needsFix, FULL, EXEMPT_TOPE_SMMLV, AUX_TOPE_SMMLV };
