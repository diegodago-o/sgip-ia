// Calendario del proyecto: convierte el "mes N" del presupuesto (entero 1..plazo) en un mes calendario
// a partir de la fecha de inicio del proyecto. Regla: Mes 1 = mes calendario de la fecha de inicio
// (inicio 16-ago-2025 → Mes 1 = Ago 2025, Mes 2 = Sep 2025...). Es el único sitio donde se define esta regla;
// el frontend tiene el equivalente en src/utils/months.js.
const pool = require('../config/database');

const MONTHS_SHORT = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const MONTHS_LONG = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

// Plazo en meses a partir del término de ejecución y su unidad.
function monthsFromTerm(term, unit) {
  const t = parseInt(term) || 0;
  if (unit === 'meses') return t || 12;
  if (unit === 'anos') return (t || 1) * 12;
  return Math.ceil((t || 360) / 30);
}

// Fecha de inicio como { y, m } (m 0-11). Acepta Date, 'YYYY-MM-DD' o 'YYYY-MM-DDTHH:mm:ss'.
function parseStart(startDate) {
  if (!startDate) return null;
  if (startDate instanceof Date) return isNaN(startDate) ? null : { y: startDate.getFullYear(), m: startDate.getMonth() };
  const s = String(startDate);
  const mt = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (mt) return { y: parseInt(mt[1]), m: parseInt(mt[2]) - 1 };
  const d = new Date(s);
  return isNaN(d) ? null : { y: d.getFullYear(), m: d.getMonth() };
}

// { y, m, key:'2025-08', name:'Ago 2025', long:'Agosto 2025' } del mes N del proyecto, o null sin fecha de inicio.
function monthInfo(startDate, n) {
  const st = parseStart(startDate);
  if (!st) return null;
  const idx = st.m + (parseInt(n) || 1) - 1;
  const y = st.y + Math.floor(idx / 12), m = ((idx % 12) + 12) % 12;
  return { y, m, key: `${y}-${String(m + 1).padStart(2, '0')}`, name: `${MONTHS_SHORT[m]} ${y}`, long: `${MONTHS_LONG[m]} ${y}`, short: MONTHS_SHORT[m] };
}

// 'Ago 2025' (sin fecha de inicio devuelve 'Mes N'). Compatible con el antiguo monthLabel de seguimiento/avance.
function monthLabel(startDate, n) { const i = monthInfo(startDate, n); return i ? i.name : `Mes ${n}`; }
// 'Mes 1 · Ago 2025' (o 'Mes 1').
function monthFull(startDate, n) { const i = monthInfo(startDate, n); return i ? `Mes ${n} · ${i.name}` : `Mes ${n}`; }
// 'Ago 2025 – Jul 2026' (o 'Mes 1 a Mes 12').
function monthRange(startDate, a, b) {
  const ia = monthInfo(startDate, a), ib = monthInfo(startDate, b);
  return ia && ib ? `${ia.name} – ${ib.name}` : `Mes ${a} a Mes ${b}`;
}

// Mes del proyecto (1-based, puede ser <1 o >plazo) al que pertenece una fecha calendario. null sin fecha de inicio.
function monthOfDate(startDate, date) {
  const st = parseStart(startDate), d = parseStart(date);
  if (!st || !d) return null;
  return (d.y - st.y) * 12 + (d.m - st.m) + 1;
}

// Lista de meses del proyecto con etiqueta, año y marca de pasado/actual/futuro.
function buildMonths(startDate, pm, today = new Date()) {
  const cur = monthOfDate(startDate, today);
  const out = [];
  for (let n = 1; n <= pm; n++) {
    const i = monthInfo(startDate, n);
    out.push({
      mes: n, label: i ? i.name : `Mes ${n}`, full: i ? `Mes ${n} · ${i.name}` : `Mes ${n}`,
      year: i ? i.y : null, month: i ? i.m + 1 : null, key: i ? i.key : null,
      is_current: cur != null && cur === n, is_future: cur != null && n > cur, is_past: cur != null && n < cur,
    });
  }
  return out;
}

async function getProjectMonths(projectId) {
  const [rows] = await pool.execute('SELECT execution_term, execution_term_unit FROM projects WHERE id = ?', [projectId]);
  if (rows.length === 0) return 12;
  return monthsFromTerm(rows[0].execution_term, rows[0].execution_term_unit);
}

// { start_date, project_months, current_month, months[] } para un proyecto.
async function getProjectCalendar(projectId) {
  const [rows] = await pool.execute('SELECT start_date, execution_term, execution_term_unit FROM projects WHERE id = ?', [projectId]);
  const p = rows[0] || {};
  const pm = rows.length ? monthsFromTerm(p.execution_term, p.execution_term_unit) : 12;
  const cur = monthOfDate(p.start_date, new Date());
  return {
    start_date: p.start_date || null, project_months: pm,
    current_month: cur == null ? null : Math.min(Math.max(cur, 0), pm + 1),
    months: buildMonths(p.start_date, pm),
  };
}

module.exports = { MONTHS_SHORT, MONTHS_LONG, monthsFromTerm, parseStart, monthInfo, monthLabel, monthFull, monthRange, monthOfDate, buildMonths, getProjectMonths, getProjectCalendar };
