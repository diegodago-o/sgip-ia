// Exporta la ficha comité del presupuesto a Excel con la misma estructura que la pantalla:
// una columna por línea base / versión / presupuesto actual / ejecutado, celdas que cambiaron con borde azul,
// cascada UC/UD/UR y porcentajes como fórmulas (para que el comité pueda auditar la cuenta) y una hoja de diferencias.
const ExcelJS = require('exceljs');
const pool = require('../config/database');
const { buildFicha } = require('./budgetFicha');

const num = v => (v == null || v === '' ? 0 : parseFloat(v) || 0);
const colLetter = n => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
const fd = x => (x ? new Date(x).toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' }) : '');

const C = {
  navy: 'FF1B3A5C', navyL: 'FFE8EFF8', amber: 'FF92400E', amberL: 'FFFEF3C7', green: 'FF065F46', greenL: 'FFD1FAE5',
  lime: 'FFD9F99D', blue: 'FF2563EB', blueL: 'FFDBEAFE', gray: 'FF6B7280', grayL: 'FFF3F4F6', black: 'FF111827', white: 'FFFFFFFF', red: 'FFB91C1C',
};
const FONT = 'Arial';
const CUR = '"$"#,##0;("$"#,##0);"-"';
const PCT = '0.00%;(0.00%);"-"';
const PCT0 = '0%;(0%);"-"';
const fill = argb => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const thin = (argb = 'FFD1D5DB') => { const s = { style: 'thin', color: { argb } }; return { top: s, bottom: s, left: s, right: s }; };
const KIND_FILL = { version: [C.navyL, C.navy], live: [C.amberL, C.amber], exec: [C.greenL, C.green] };

async function buildFichaWorkbook(pid) {
  const [[project]] = await pool.execute('SELECT code, name, client_name FROM projects WHERE id = ?', [pid]);
  if (!project) { const e = new Error('Proyecto no encontrado'); e.status = 404; throw e; }
  const ficha = await buildFicha(pid);
  const cols = ficha.columns;
  const allZero = key => cols.every(c => Math.abs(num(c.values[key])) < 1);
  const rows = ficha.rows.filter(r => !(r.key === 'puc' && allZero('puc')) && !(r.onlyExec && allZero(r.key)));
  const mainRows = rows.filter(r => !r.pct);
  const pctRows = rows.filter(r => r.pct);
  const execIdx = cols.findIndex(c => c.kind === 'exec');

  const wb = new ExcelJS.Workbook();
  wb.creator = 'SGIP-IA'; wb.created = new Date();
  wb.calcProperties.fullCalcOnLoad = true; // Excel recalcula las fórmulas al abrir
  const ws = wb.addWorksheet('Ficha comité', { views: [{ state: 'frozen', xSplit: 2, ySplit: 7 }], pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 } });

  const firstDataCol = 3; // C
  const colOf = i => colLetter(firstDataCol + i);
  const pctColIdx = execIdx >= 0 ? firstDataCol + cols.length : null; // columna "% ejecución"
  const lastColIdx = pctColIdx || (firstDataCol + cols.length - 1);
  const lastLetter = colLetter(lastColIdx);

  // ── Encabezado del documento ──
  ws.mergeCells(`A1:${lastLetter}1`);
  ws.getCell('A1').value = 'FICHA COMITÉ SEGUIMIENTO · PRESUPUESTO';
  ws.getCell('A1').font = { name: FONT, bold: true, size: 14, color: { argb: C.navy } };
  ws.mergeCells(`A2:${lastLetter}2`);
  ws.getCell('A2').value = `${project.code ? project.code + ' · ' : ''}${project.name}${project.client_name ? ' · ' + project.client_name : ''}`;
  ws.getCell('A2').font = { name: FONT, size: 10, color: { argb: C.gray } };
  ws.mergeCells(`A3:${lastLetter}3`);
  ws.getCell('A3').value = `Generado por SGIP-IA el ${fd(new Date())}. Las celdas con borde azul cambiaron respecto a la columna anterior.`;
  ws.getCell('A3').font = { name: FONT, size: 9, italic: true, color: { argb: C.gray } };

  // ── Encabezados de columnas (filas 5-7: etiqueta, detalle, fecha) ──
  const H1 = 5, H2 = 6, H3 = 7;
  ws.getCell(`A${H1}`).value = 'N° cuenta'; ws.getCell(`B${H1}`).value = 'Nombre';
  for (const [k, c] of [['A', 1], ['B', 2]]) {
    ws.mergeCells(`${k}${H1}:${k}${H3}`);
    const cell = ws.getCell(`${k}${H1}`);
    cell.font = { name: FONT, bold: true, size: 9, color: { argb: C.white } }; cell.fill = fill(C.navy);
    cell.alignment = { horizontal: c === 1 ? 'center' : 'left', vertical: 'middle' }; cell.border = thin(C.white);
  }
  cols.forEach((c, i) => {
    const L = colOf(i); const [bg, fg] = KIND_FILL[c.kind] || KIND_FILL.version;
    const a = ws.getCell(`${L}${H1}`), b = ws.getCell(`${L}${H2}`), d = ws.getCell(`${L}${H3}`);
    a.value = c.label.toUpperCase(); b.value = c.sublabel || ''; d.value = c.date ? fd(c.date) : '';
    a.font = { name: FONT, bold: true, size: 10, color: { argb: fg } };
    b.font = { name: FONT, size: 8, color: { argb: fg } };
    d.font = { name: FONT, size: 8, italic: true, color: { argb: fg } };
    for (const x of [a, b, d]) { x.fill = fill(bg); x.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; x.border = thin(); }
  });
  if (pctColIdx) {
    const L = colLetter(pctColIdx);
    ws.mergeCells(`${L}${H1}:${L}${H3}`);
    const cell = ws.getCell(`${L}${H1}`);
    cell.value = '% ejecución\n(sobre el presupuesto vigente)';
    cell.font = { name: FONT, bold: true, size: 9, color: { argb: C.green } }; cell.fill = fill(C.greenL);
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; cell.border = thin();
  }
  ws.getRow(H1).height = 20; ws.getRow(H2).height = 28; ws.getRow(H3).height = 16;

  // ── Filas de datos ──
  const rowNum = {}; // key -> número de fila en la hoja
  let r = H3 + 1;
  for (const row of mainRows) { rowNum[row.key] = r++; }
  const pctStart = r + 1;
  pctRows.forEach((row, i) => { rowNum[row.key] = pctStart + i; });

  const catKeys = mainRows.filter(x => x.group === 'gastos' && !x.bold).map(x => x.key);
  const formulaFor = (row, L) => {
    switch (row.key) {
      case 'ingresos': return `${L}${rowNum.ingresos_op}+${L}${rowNum.iva}`;
      case 'gastos': return `SUM(${L}${rowNum[catKeys[0]]}:${L}${rowNum[catKeys[catKeys.length - 1]]})`;
      case 'uc': return `${L}${rowNum.ingresos}-${L}${rowNum.gastos}`;
      case 'ud': return `${L}${rowNum.uc}-${L}${rowNum.retenciones}-${L}${rowNum.activos_fijos}`;
      case 'ur': return `${L}${rowNum.ud}-${L}${rowNum.gnc}`;
      case 'uc_pct': return `IF(${L}${rowNum.ingresos}=0,0,${L}${rowNum.uc}/${L}${rowNum.ingresos})`;
      case 'ud_pct': return `IF(${L}${rowNum.ingresos}=0,0,${L}${rowNum.ud}/${L}${rowNum.ingresos})`;
      case 'ur_pct': return `IF(${L}${rowNum.ingresos}=0,0,${L}${rowNum.ur}/${L}${rowNum.ingresos})`;
      default: return null;
    }
  };

  const writeRow = (row) => {
    const rn = rowNum[row.key];
    const sheetRow = ws.getRow(rn);
    const codeCell = sheetRow.getCell(1), nameCell = sheetRow.getCell(2);
    codeCell.value = row.code || ''; nameCell.value = (row.group === 'gastos' || row.group === 'ingresos') && !row.bold ? `   ${row.label}` : row.label;
    codeCell.font = { name: FONT, size: 9, color: { argb: C.gray } }; codeCell.alignment = { horizontal: 'center', vertical: 'middle' };
    nameCell.font = { name: FONT, size: 10, bold: !!row.bold, color: { argb: C.black } }; nameCell.alignment = { vertical: 'middle' };
    const base = row.highlight ? fill(C.lime) : (row.pct ? fill(C.grayL) : null);
    if (base) { codeCell.fill = base; nameCell.fill = base; }
    codeCell.border = thin(); nameCell.border = thin();
    cols.forEach((c, i) => {
      const L = colOf(i);
      const v = row.pct ? num(c.values[row.key]) / 100 : num(c.values[row.key]);
      const cell = sheetRow.getCell(firstDataCol + i);
      const f = formulaFor(row, L);
      cell.value = f ? { formula: f, result: v } : v;
      cell.numFmt = row.pct ? PCT : CUR;
      cell.font = { name: FONT, size: 10, bold: !!row.bold, italic: !row.bold && !row.pct, color: { argb: v < 0 ? C.red : C.black } };
      cell.alignment = { horizontal: 'right', vertical: 'middle' };
      cell.border = thin();
      if (base) cell.fill = base;
      // Cambio respecto a la columna anterior (no aplica a la columna de ejecución)
      if (i > 0 && c.kind !== 'exec') {
        const pv = row.pct ? num(cols[i - 1].values[row.key]) / 100 : num(cols[i - 1].values[row.key]);
        if (Math.abs(v - pv) >= (row.pct ? 0.00005 : 1)) {
          const s = { style: 'medium', color: { argb: C.blue } };
          cell.border = { top: s, bottom: s, left: s, right: s };
          if (!base) cell.fill = fill(C.blueL);
        }
      }
    });
    if (pctColIdx && !row.pct && execIdx > 0) {
      const E = colOf(execIdx), P = colOf(execIdx - 1);
      const ev = num(cols[execIdx].values[row.key]), pv = num(cols[execIdx - 1].values[row.key]);
      const cell = sheetRow.getCell(pctColIdx);
      cell.value = { formula: `IF(${P}${rn}=0,"",${E}${rn}/${P}${rn})`, result: pv ? ev / pv : '' };
      cell.numFmt = PCT0; cell.font = { name: FONT, size: 9, color: { argb: C.green } };
      cell.alignment = { horizontal: 'right', vertical: 'middle' }; cell.border = thin();
      if (base) cell.fill = base;
    }
    if (row.key === 'gastos' || row.key === 'uc') sheetRow.eachCell({ includeEmpty: true }, x => { x.border = { ...(x.border || {}), top: { style: 'medium', color: { argb: C.navy } } }; });
    sheetRow.height = row.bold ? 20 : 17;
  };
  mainRows.forEach(writeRow);
  pctRows.forEach(writeRow);

  // ── Leyenda ──
  let lr = pctStart + pctRows.length + 1;
  const legend = [
    'Leyenda: borde azul = la celda cambió respecto a la columna anterior · verde lima = resultados (UC, UD, UR) · columna verde = ejecutado a la fecha.',
    'Ejecutado: ingresos facturados (pagos no borrador ni rechazados) y egresos registrados en seguimiento presupuestal; % de ejecución sobre el presupuesto vigente.',
    'R = retefuente presupuestada (flujo de ingresos) o deducción "Retenciones"; AF y GNC desde Deducciones. UC = 4 − 5; UD = UC − R − AF; UR = UD − GNC.',
  ];
  for (const t of legend) {
    ws.mergeCells(`A${lr}:${lastLetter}${lr}`);
    ws.getCell(`A${lr}`).value = t; ws.getCell(`A${lr}`).font = { name: FONT, size: 8, italic: true, color: { argb: C.gray } };
    ws.getCell(`A${lr}`).alignment = { wrapText: true, vertical: 'top' }; ws.getRow(lr).height = 14; lr++;
  }

  ws.getColumn(1).width = 10; ws.getColumn(2).width = 42;
  cols.forEach((_, i) => { ws.getColumn(firstDataCol + i).width = 24; });
  if (pctColIdx) ws.getColumn(pctColIdx).width = 16;

  // ── Hoja de diferencias: una columna por transición entre columnas presupuestales (fórmulas sobre la ficha) ──
  const budgetCols = cols.map((c, i) => ({ ...c, i })).filter(c => c.kind !== 'exec');
  if (budgetCols.length >= 2) {
    const wd = wb.addWorksheet('Diferencias', { views: [{ state: 'frozen', xSplit: 2, ySplit: 5 }], pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 } });
    const trans = budgetCols.slice(1).map((c, k) => ({ from: budgetCols[k], to: c }));
    const dLast = colLetter(2 + trans.length);
    wd.mergeCells(`A1:${dLast}1`); wd.getCell('A1').value = 'DIFERENCIAS ENTRE VERSIONES DEL PRESUPUESTO';
    wd.getCell('A1').font = { name: FONT, bold: true, size: 13, color: { argb: C.navy } };
    wd.mergeCells(`A2:${dLast}2`); wd.getCell('A2').value = `${project.code ? project.code + ' · ' : ''}${project.name}. Valores calculados sobre la hoja "Ficha comité": positivo = la cuenta subió en la versión nueva.`;
    wd.getCell('A2').font = { name: FONT, size: 9, italic: true, color: { argb: C.gray } };
    const DH = 4;
    wd.getCell(`A${DH}`).value = 'N° cuenta'; wd.getCell(`B${DH}`).value = 'Nombre';
    for (const k of ['A', 'B']) { wd.mergeCells(`${k}${DH}:${k}${DH + 1}`); const x = wd.getCell(`${k}${DH}`); x.font = { name: FONT, bold: true, size: 9, color: { argb: C.white } }; x.fill = fill(C.navy); x.alignment = { vertical: 'middle', horizontal: k === 'A' ? 'center' : 'left' }; x.border = thin(C.white); }
    trans.forEach((t, k) => {
      const L = colLetter(3 + k);
      const a = wd.getCell(`${L}${DH}`), b = wd.getCell(`${L}${DH + 1}`);
      a.value = `${t.from.label} → ${t.to.label}`; b.value = t.to.sublabel || '';
      a.font = { name: FONT, bold: true, size: 9, color: { argb: C.navy } }; b.font = { name: FONT, size: 8, color: { argb: C.navy } };
      for (const x of [a, b]) { x.fill = fill(C.navyL); x.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; x.border = thin(); }
    });
    wd.getRow(DH).height = 22; wd.getRow(DH + 1).height = 26;
    let dr = DH + 2, pctGap = false;
    for (const row of rows) {
      if (row.onlyExec) continue;
      if (row.pct && !pctGap) { dr++; pctGap = true; } // fila en blanco antes de los porcentajes
      const sr = wd.getRow(dr);
      sr.getCell(1).value = row.code || ''; sr.getCell(2).value = row.label;
      sr.getCell(1).font = { name: FONT, size: 9, color: { argb: C.gray } }; sr.getCell(1).alignment = { horizontal: 'center' };
      sr.getCell(2).font = { name: FONT, size: 10, bold: !!row.bold, color: { argb: C.black } };
      const base = row.highlight ? fill(C.lime) : (row.pct ? fill(C.grayL) : null);
      if (base) { sr.getCell(1).fill = base; sr.getCell(2).fill = base; }
      sr.getCell(1).border = thin(); sr.getCell(2).border = thin();
      trans.forEach((t, k) => {
        const cell = sr.getCell(3 + k);
        const rn = rowNum[row.key];
        const a = `'Ficha comité'!${colOf(t.to.i)}${rn}`, b = `'Ficha comité'!${colOf(t.from.i)}${rn}`;
        const dv = (row.pct ? num(t.to.values[row.key]) / 100 : num(t.to.values[row.key])) - (row.pct ? num(t.from.values[row.key]) / 100 : num(t.from.values[row.key]));
        cell.value = { formula: `${a}-${b}`, result: dv };
        cell.numFmt = row.pct ? '+0.00%;-0.00%;"-"' : '+"$"#,##0;-"$"#,##0;"-"';
        const changed = Math.abs(dv) >= (row.pct ? 0.00005 : 1);
        const unfavorable = (row.group === 'gastos' || ['retenciones', 'activos_fijos', 'gnc'].includes(row.key)) ? dv > 0 : dv < 0;
        cell.font = { name: FONT, size: 10, bold: !!row.bold, color: { argb: !changed ? C.gray : (unfavorable ? C.red : C.green) } };
        cell.alignment = { horizontal: 'right', vertical: 'middle' }; cell.border = thin();
        if (base) cell.fill = base; else if (changed) cell.fill = fill(C.blueL);
      });
      dr++;
    }
    wd.getColumn(1).width = 10; wd.getColumn(2).width = 42;
    trans.forEach((_, k) => { wd.getColumn(3 + k).width = 30; });
  }

  const buffer = await wb.xlsx.writeBuffer();
  const safe = (project.code || `proyecto_${pid}`).replace(/[^\w.-]+/g, '_');
  return { buffer: Buffer.from(buffer), filename: `Ficha_Comite_Presupuesto_${safe}_${new Date().toISOString().slice(0, 10)}.xlsx` };
}

module.exports = { buildFichaWorkbook };
