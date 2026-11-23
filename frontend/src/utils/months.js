// Calendario del proyecto en el frontend: "mes N" del presupuesto → mes calendario según la fecha de inicio.
// Misma regla que backend/src/services/projectMonths.js: Mes 1 = mes calendario de la fecha de inicio.
export const MONTHS_SHORT = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
export const MONTHS_LONG = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

function parseStart(startDate) {
  if (!startDate) return null;
  if (startDate instanceof Date) return isNaN(startDate) ? null : { y: startDate.getFullYear(), m: startDate.getMonth() };
  const mt = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(startDate));
  if (mt) return { y: parseInt(mt[1], 10), m: parseInt(mt[2], 10) - 1 };
  const d = new Date(startDate);
  return isNaN(d) ? null : { y: d.getFullYear(), m: d.getMonth() };
}

// { y, m, name:'Ago 2025', long:'Agosto 2025' } del mes N, o null si el proyecto no tiene fecha de inicio.
export function monthInfo(startDate, n) {
  const st = parseStart(startDate);
  if (!st) return null;
  const idx = st.m + (parseInt(n, 10) || 1) - 1;
  const y = st.y + Math.floor(idx / 12), m = ((idx % 12) + 12) % 12;
  return { y, m, name: `${MONTHS_SHORT[m]} ${y}`, long: `${MONTHS_LONG[m]} ${y}`, short: MONTHS_SHORT[m] };
}

// 'Ago 2025' o null
export const monthName = (startDate, n) => monthInfo(startDate, n)?.name || null;
// 'Ago 2025' o 'Mes N'
export const monthLabel = (startDate, n) => monthName(startDate, n) || `Mes ${n}`;
// 'Mes 1 · Ago 2025' o 'Mes 1'
export const monthFull = (startDate, n) => { const nm = monthName(startDate, n); return nm ? `Mes ${n} · ${nm}` : `Mes ${n}`; };
// '1 · Ago 2025' (para listas desplegables)
export const monthOption = (startDate, n) => { const nm = monthName(startDate, n); return nm ? `${n} · ${nm}` : `Mes ${n}`; };
// 'Ago 2025 – Jul 2026' o 'Mes 1 a Mes 12'
export function monthRange(startDate, a, b) {
  const na = monthName(startDate, a), nb = monthName(startDate, b);
  if (na && nb) return a === b ? na : `${na} – ${nb}`;
  return a === b ? `Mes ${a}` : `Mes ${a} a Mes ${b}`;
}
// [{ value:1, label:'1 · Ago 2025' }, ...]
export const monthOptions = (startDate, pm) => Array.from({ length: Math.max(1, parseInt(pm, 10) || 12) }, (_, i) => ({ value: i + 1, label: monthOption(startDate, i + 1) }));
// Mes del proyecto al que pertenece una fecha (1-based; puede salirse del plazo). null sin fecha de inicio.
export function monthOfDate(startDate, date) {
  const st = parseStart(startDate), d = parseStart(date);
  if (!st || !d) return null;
  return (d.y - st.y) * 12 + (d.m - st.m) + 1;
}
