// Cálculos del presupuesto compartidos por las rutas de presupuesto, control de cambios y versiones.

// ARL rates by risk level. 'NA' = contratista sin ARL a cargo del proyecto: el valor pactado es neto.
const ARL_RATES = { I: 0.522, II: 1.044, III: 2.436, IV: 4.350, V: 6.960, NA: 0 };
const arlPctFor = (nivel, fallback = 0.522) => ARL_RATES[nivel] ?? fallback;

// Porcentaje exacto: 8,333333 se trata como 1/12 (prima, cesantías) y 4,166667 como 15/360 (vacaciones), igual que el
// formato FO02 en Excel, para que el costo cuadre al peso. Cualquier otro valor se usa tal cual.
// El frontend replica esta función en PayrollModal (BudgetPanel.js).
const exactPct = v => { const n = parseFloat(v) || 0; if (Math.abs(n - 100 / 12) < 0.000002) return 100 / 12; if (Math.abs(n - 1500 / 360) < 0.000002) return 1500 / 360; return n; };

function calcPayroll(p, projectMonths) {
  const base = parseFloat(p.salario_base) || 0;
  const aux = parseFloat(p.aux_transporte) || 0;
  const qty = parseInt(p.cantidad) || 1;
  const mesInicio = parseInt(p.mes_inicio) || 1;
  const mesFin = p.mes_fin ? parseInt(p.mes_fin) : projectMonths;
  const meses = Math.max(1, mesFin - mesInicio + 1);
  const prestaciones = (
    exactPct(p.pct_prima) + exactPct(p.pct_vacaciones) +
    exactPct(p.pct_cesantias) + (parseFloat(p.pct_int_cesantias) || 0) +
    (parseFloat(p.pct_arl) || 0) + (parseFloat(p.pct_pension) || 0) +
    (parseFloat(p.pct_ccf) || 0) + (parseFloat(p.pct_icbf) || 0) +
    (parseFloat(p.pct_sena) || 0) + (parseFloat(p.pct_salud) || 0)
  ) / 100;
  const costoMensual = base + aux + (base * prestaciones);
  const costoTotal = costoMensual * qty * meses;
  return { costo_mensual: Math.round(costoMensual * 100) / 100, meses_vinculacion: meses, costo_total: Math.round(costoTotal * 100) / 100 };
}

function calcContractor(c, projectMonths) {
  const qty = parseInt(c.cantidad) || 1;
  const mesInicio = parseInt(c.mes_inicio) || 1;
  const mesFin = c.mes_fin ? parseInt(c.mes_fin) : projectMonths;
  const meses = Math.max(1, mesFin - mesInicio + 1);
  let costoMensual = 0;
  if (c.tipo_contrato === 'mensual') costoMensual = parseFloat(c.valor_mensual) || 0;
  else if (c.tipo_contrato === 'por_horas') costoMensual = (parseFloat(c.valor_hora) || 0) * (parseFloat(c.horas_mes) || 0);
  else if (c.tipo_contrato === 'por_productos') costoMensual = ((parseFloat(c.valor_producto) || 0) * (parseInt(c.cantidad_productos) || 0)) / Math.max(1, meses);
  const arlValor = costoMensual * ((parseFloat(c.arl_pct) || 0) / 100);
  costoMensual += arlValor;
  const costoTotal = costoMensual * qty * meses;
  return {
    arl_valor_mensual: Math.round(arlValor * 100) / 100,
    costo_mensual: Math.round(costoMensual * 100) / 100,
    meses_vinculacion: meses,
    costo_total: Math.round(costoTotal * 100) / 100,
  };
}

function calcExpense(e, projectMonths) {
  const mesInicio = parseInt(e.mes_inicio) || 1;
  const mesFin = e.mes_fin ? parseInt(e.mes_fin) : projectMonths;
  const meses = Math.max(1, mesFin - mesInicio + 1);
  const qty = parseFloat(e.cantidad) || 1;
  const uv = parseFloat(e.valor_unitario) || 0;
  const valorMensual = qty * uv;
  const valorTotal = valorMensual * meses;
  return { meses, valor_mensual: Math.round(valorMensual * 100) / 100, valor_total: Math.round(valorTotal * 100) / 100 };
}

// Plazo en meses: definido una sola vez en services/projectMonths.js
const { getProjectMonths } = require('./projectMonths');

module.exports = { ARL_RATES, arlPctFor, calcPayroll, calcContractor, calcExpense, getProjectMonths };
