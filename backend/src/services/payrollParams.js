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

module.exports = { listParams, getParams, isExempt, parafiscalesFor, auxFor, parafiscalesOf, needsFix, FULL, EXEMPT_TOPE_SMMLV, AUX_TOPE_SMMLV };
