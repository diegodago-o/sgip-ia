// Hojas Excel de la matriz mensual (horizontal: una columna por mes agrupada por año, columna Total primero).
// Totales, subtotales y la cascada UC/UD/UR van como fórmulas para que la hoja se pueda auditar.
const ExcelJS = require('exceljs');
const pool = require('../config/database');
const { buildMatrix } = require('./budgetMatrix');

const num = v => (v == null || v === '' ? 0 : parseFloat(v) || 0);
const colLetter = n => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
const FONT = 'Arial';
const CUR = '"$"#,##0;("$"#,##0);"-"';
const PCT = '0.00%;(0.00%);"-"';
const C = {
  navy: 'FF1B3A5C', navyL: 'FFE8EFF8', blue: 'FF2563EB', blueL: 'FFDBEAFE', green: 'FF065F46', greenL: 'FFD1FAE5', amber: 'FF92400E', amberL: 'FFFEF3C7',
  lime: 'FFD9F99D', gray: 'FF6B7280', grayL: 'FFF3F4F6', grayM: 'FFE5E7EB', black: 'FF111827', white: 'FFFFFFFF', red: 'FFB91C1C', redL: 'FFFEE2E2', purple: 'FF5B21B6',
};
const fill = argb => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const thin = (argb = 'FFD1D5DB') => { const s = { style: 'thin', color: { argb } }; return { top: s, bottom: s, left: s, right: s }; };

const MODES = {
  planned:  { title: 'PRESUPUESTO MENSUAL (PLANEADO)', sheet: 'Planeado', accent: C.navy, accentL: C.navyL, note: 'Presupuesto vigente distribuido por mes del proyecto.' },
  executed: { title: 'EJECUCIÓN MENSUAL', sheet: 'Ejecutado', accent: C.green, accentL: C.greenL, note: 'Ingresos facturados (pagos) y egresos registrados en seguimiento presupuestal, por mes.' },
  variance: { title: 'DESVIACIÓN MENSUAL (EJECUTADO − PLANEADO)', sheet: 'Desviación', accent: C.purple, accentL: 'FFEDE9FE', note: 'Positivo = se ejecutó más de lo planeado (desfavorable en gastos, favorable en ingresos y resultados).' },
};

// Agrega una hoja con la matriz en el modo indicado. project: { code, name, client_name }.
function addMatrixSheet(wb, matrix, mode, project, opts = {}) {
  const M = MODES[mode] || MODES.planned;
  const N = matrix.project_months;
  const ws = wb.addWorksheet(opts.sheetName || M.sheet, {
    views: [{ state: 'frozen', xSplit: 3, ySplit: 7 }],
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 },
  });
  const valueOf = (row, i) => mode === 'planned' ? num(row.planned[i]) : mode === 'executed' ? num(row.executed[i]) : num(row.executed[i]) - num(row.planned[i]);
  const totalOf = row => mode === 'planned' ? num(row.planned_total) : mode === 'executed' ? num(row.executed_total) : num(row.executed_total) - num(row.planned_total);

  const FIRST = 4; // D = mes 1 ; C = Total
  const lastCol = FIRST + N - 1, L = colLetter(lastCol);
  const mcol = i => colLetter(FIRST + i);

  // Encabezado del documento
  ws.mergeCells(`A1:${L}1`); ws.getCell('A1').value = `${M.title} · ${project.code || ''}`.trim();
  ws.getCell('A1').font = { name: FONT, bold: true, size: 14, color: { argb: M.accent } };
  ws.mergeCells(`A2:${L}2`); ws.getCell('A2').value = `${project.name || ''}${project.client_name ? ' · ' + project.client_name : ''}`;
  ws.getCell('A2').font = { name: FONT, size: 10, color: { argb: C.gray } };
  ws.mergeCells(`A3:${L}3`); ws.getCell('A3').value = `${M.note} Mes 1 = ${matrix.months[0]?.label || 'inicio del proyecto'}. Generado por SGIP-IA el ${new Date().toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' })}.`;
  ws.getCell('A3').font = { name: FONT, size: 9, italic: true, color: { argb: C.gray } };

  // Filas 5-7: año (agrupado), nombre del mes, número de mes
  const H_YEAR = 5, H_NAME = 6, H_NUM = 7;
  const hdr = (cell, text, { bold = true, size = 9, bg = M.accentL, fg = M.accent } = {}) => { cell.value = text; cell.font = { name: FONT, bold, size, color: { argb: fg } }; cell.fill = fill(bg); cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; cell.border = thin(); };
  for (const [col, text, w] of [['A', 'N° cuenta', 10], ['B', 'Nombre', 40], ['C', 'TOTAL', 20]]) {
    ws.mergeCells(`${col}${H_YEAR}:${col}${H_NUM}`); hdr(ws.getCell(`${col}${H_YEAR}`), text, { bg: M.accent, fg: C.white, size: 10 }); ws.getColumn(col).width = w;
  }
  // Año: celdas combinadas por bloques de meses del mismo año
  let i = 0;
  while (i < N) {
    const y = matrix.months[i].year; let j = i;
    while (j + 1 < N && matrix.months[j + 1].year === y) j++;
    if (j > i) ws.mergeCells(`${mcol(i)}${H_YEAR}:${mcol(j)}${H_YEAR}`);
    hdr(ws.getCell(`${mcol(i)}${H_YEAR}`), y ? `Año ${y}` : 'Meses del proyecto', { bg: M.accent, fg: C.white, size: 10 });
    i = j + 1;
  }
  matrix.months.forEach((m, k) => {
    const isCur = m.is_current, isFut = m.is_future;
    hdr(ws.getCell(`${mcol(k)}${H_NAME}`), m.label, { bg: isCur ? C.amberL : M.accentL, fg: isCur ? C.amber : M.accent });
    hdr(ws.getCell(`${mcol(k)}${H_NUM}`), `Mes ${m.mes}${isCur ? ' · actual' : (isFut && mode !== 'planned' ? ' · futuro' : '')}`, { bold: false, size: 8, bg: isCur ? C.amberL : M.accentL, fg: isCur ? C.amber : C.gray });
    ws.getColumn(FIRST + k).width = 17;
  });
  ws.getRow(H_YEAR).height = 18; ws.getRow(H_NAME).height = 18; ws.getRow(H_NUM).height = 16;

  // Filas de datos
  const rows = matrix.rows.filter(r => !(r.onlyExec && mode === 'planned'));
  const rowNum = {}; let rn = H_NUM + 1, gap = false;
  for (const r of rows) { if (r.pct && !gap) { gap = true; rn++; } rowNum[r.key] = rn++; }
  const childrenOf = key => rows.filter(r => r.parent === key).map(r => rowNum[r.key]);
  const catKeys = rows.filter(r => r.group === 'gastos' && r.level === 1).map(r => r.key);

  const formulaFor = (row, col) => {
    const ref = k => `${col}${rowNum[k]}`;
    switch (row.key) {
      case 'ingresos': return `${ref('ingresos_op')}`;
      case 'gastos': return catKeys.length ? catKeys.map(ref).join('+') : null;
      case 'uc': return `${ref('ingresos')}-${ref('gastos')}`;
      case 'ud': return `${ref('uc')}-${ref('retenciones')}`;
      case 'ur': return `${ref('uc')}-${ref('gnc')}`;
      case 'uc_pct': return `IF(${ref('ingresos')}=0,0,${ref('uc')}/${ref('ingresos')})`;
      case 'ud_pct': return `IF(${ref('ingresos')}=0,0,${ref('ud')}/${ref('ingresos')})`;
      case 'ur_pct': return `IF(${ref('ingresos')}=0,0,${ref('ur')}/${ref('ingresos')})`;
      default: {
        if (row.level === 1 && row.children) { const ch = childrenOf(row.key); if (ch.length) return `SUM(${col}${ch[0]}:${col}${ch[ch.length - 1]})`; }
        return null;
      }
    }
  };

  for (const row of rows) {
    const r = rowNum[row.key]; const sr = ws.getRow(r);
    const isItem = row.level === 2, isCat = row.level === 1, bold = !!row.bold;
    const base = row.highlight ? fill(C.lime) : row.pct ? fill(C.grayL) : isCat ? fill('FFF8FAFC') : null;
    const a = sr.getCell(1), b = sr.getCell(2), t = sr.getCell(3);
    a.value = row.code || ''; b.value = `${'  '.repeat(row.level || 0)}${row.label}`;
    a.font = { name: FONT, size: 9, color: { argb: C.gray } }; a.alignment = { horizontal: 'center', vertical: 'middle' };
    b.font = { name: FONT, size: isItem ? 9 : 10, bold: bold || isCat, italic: isItem, color: { argb: isItem ? 'FF374151' : C.black } };
    for (const c of [a, b]) { c.border = thin(); if (base) c.fill = base; }
    // Total (columna C): suma de los meses (o fórmula de porcentaje sobre totales)
    const tv = totalOf(row);
    if (row.pct) {
      const f = formulaFor(row, 'C'); t.value = { formula: f, result: tv / 100 };
    } else t.value = { formula: `SUM(D${r}:${L}${r})`, result: tv };
    t.numFmt = row.pct ? PCT : CUR;
    t.font = { name: FONT, size: 10, bold: true, color: { argb: (row.pct ? tv : tv) < 0 ? C.red : C.black } };
    t.alignment = { horizontal: 'right', vertical: 'middle' }; t.border = thin(); t.fill = base || fill(M.accentL);
    for (let k = 0; k < N; k++) {
      const cell = sr.getCell(FIRST + k);
      const v = row.pct ? valueOf(row, k) / 100 : valueOf(row, k);
      const f = formulaFor(row, mcol(k));
      cell.value = f ? { formula: f, result: v } : v;
      cell.numFmt = row.pct ? PCT : CUR;
      cell.font = { name: FONT, size: isItem ? 9 : 10, bold, italic: isItem, color: { argb: v < 0 ? C.red : C.black } };
      cell.alignment = { horizontal: 'right', vertical: 'middle' }; cell.border = thin();
      if (base) cell.fill = base;
      else if (mode !== 'planned' && matrix.months[k].is_future) cell.fill = fill(C.grayM);
      else if (matrix.months[k].is_current) cell.fill = fill('FFFFFBEB');
      if (mode === 'variance' && !row.pct && Math.abs(v) >= 1 && !base) {
        const unfavorable = (row.group === 'gastos' || ['retenciones', 'activos_fijos', 'gnc'].includes(row.key)) ? v > 0 : v < 0;
        cell.font = { ...cell.font, color: { argb: unfavorable ? C.red : C.green } };
      }
    }
    if (row.key === 'gastos' || row.key === 'uc') sr.eachCell({ includeEmpty: true }, x => { x.border = { ...(x.border || {}), top: { style: 'medium', color: { argb: C.navy } } }; });
    sr.height = isItem ? 15 : bold ? 20 : 17;
    if (isItem) sr.outlineLevel = 1;
  }
  ws.properties.outlineProperties = { summaryBelow: false };

  // Leyenda
  let lr = rn + 1;
  const legend = [
    'Filas de ítem (cursiva) agrupadas bajo su categoría: use el botón de esquema (+/−) de Excel para contraerlas. Totales, subtotales, UC/UD/UR y % son fórmulas.',
    'Ingresos sin IVA. UC = 4 − 5; UD = UC − R; UR = UC − GNC (AF es informativo). R = retefuente del flujo de ingresos (o deducción "Retenciones" prorrateada por ingreso del mes); AF y GNC = deducciones prorrateadas por ingreso del mes; Financieros = GMF del flujo; cuentas PUC directas prorrateadas por igual entre los meses.',
  ];
  if (mode !== 'planned') legend.push('Meses futuros sombreados en gris; mes actual en amarillo. Ejecutado: pagos no borrador/rechazados (mes del flujo vinculado o de la factura) y seguimiento presupuestal por ítem.');
  for (const text of legend) { ws.mergeCells(`A${lr}:${L}${lr}`); const c = ws.getCell(`A${lr}`); c.value = text; c.font = { name: FONT, size: 8, italic: true, color: { argb: C.gray } }; c.alignment = { wrapText: true, vertical: 'top' }; ws.getRow(lr).height = 14; lr++; }
  return ws;
}

async function buildMatrixWorkbook(pid, modes = ['planned', 'executed', 'variance']) {
  const [[project]] = await pool.execute('SELECT code, name, client_name FROM projects WHERE id = ?', [pid]);
  if (!project) { const e = new Error('Proyecto no encontrado'); e.status = 404; throw e; }
  const matrix = await buildMatrix(pid);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SGIP-IA'; wb.created = new Date(); wb.calcProperties.fullCalcOnLoad = true;
  for (const m of modes) addMatrixSheet(wb, matrix, m, project);
  const buffer = await wb.xlsx.writeBuffer();
  const safe = (project.code || `proyecto_${pid}`).replace(/[^\w.-]+/g, '_');
  return { buffer: Buffer.from(buffer), filename: `Flujo_Mensual_${safe}_${new Date().toISOString().slice(0, 10)}.xlsx` };
}

module.exports = { addMatrixSheet, buildMatrixWorkbook };
