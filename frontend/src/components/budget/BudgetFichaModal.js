import React, { useState, useEffect, useMemo } from 'react';
import { budgetAPI } from '../../services/api';
import { X, Loader2, LayoutGrid, AlertTriangle, Printer, FileSpreadsheet } from 'lucide-react';

// Ficha comparativa del presupuesto (estilo ficha de comité): una columna por línea base / versión / presupuesto
// actual / ejecutado, con la misma estructura de cuentas. Las celdas que cambian respecto a la columna anterior se
// resaltan con borde, de modo que un control de cambios se valida de un vistazo.

const fm0 = v => { const n = parseFloat(v) || 0; return Math.abs(n) < 1 ? '–' : new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 }).format(n); };
const fmPct = v => `${(parseFloat(v) || 0).toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
const fmSigned = v => { const n = parseFloat(v) || 0; return (n > 0 ? '+' : n < 0 ? '−' : '') + fm0(Math.abs(n)); };
const fd = x => x ? new Date(x).toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' }) : '';

const KIND_CLS = {
  version: 'bg-surface-50 text-brand-900',
  live:    'bg-amber-50 text-amber-900',
  exec:    'bg-emerald-50 text-emerald-900',
};

// En egresos subir es desfavorable; en ingresos y resultados subir es favorable.
const favorable = (row, delta) => (row.group === 'gastos' || ['retenciones', 'activos_fijos', 'gnc'].includes(row.key)) ? delta < 0 : delta > 0;

export default function BudgetFichaModal({ projectId, projectName, onClose }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [hidden, setHidden] = useState({}); // columnas ocultas por el usuario
  const [showDelta, setShowDelta] = useState(true);
  const [exporting, setExporting] = useState(false);

  const exportExcel = async () => {
    setExporting(true);
    try {
      const r = await budgetAPI.fichaExcel(projectId);
      const m = /filename="?([^";]+)"?/.exec(r.headers?.['content-disposition'] || '');
      const url = URL.createObjectURL(new Blob([r.data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const a = document.createElement('a'); a.href = url; a.download = m ? m[1] : `Ficha_Comite_Presupuesto_${projectId}.xlsx`; a.click();
      URL.revokeObjectURL(url);
    } catch (e) { setErr('No se pudo exportar la ficha a Excel'); }
    finally { setExporting(false); }
  };

  useEffect(() => {
    let alive = true;
    budgetAPI.ficha(projectId)
      .then(r => { if (alive) setData(r.data.data); })
      .catch(e => { if (alive) setErr(e?.response?.data?.error || 'No se pudo cargar la ficha'); });
    return () => { alive = false; };
  }, [projectId]);

  const columns = useMemo(() => (data?.columns || []).filter(c => !hidden[c.key]), [data, hidden]);
  const rows = useMemo(() => {
    if (!data) return [];
    const allZero = key => (data.columns || []).every(c => Math.abs(parseFloat(c.values[key]) || 0) < 1);
    return data.rows.filter(r => !((r.hideIfZero || r.onlyExec) && allZero(r.key)));
  }, [data]);
  const mainRows = rows.filter(r => !r.pct);
  const pctRows = rows.filter(r => r.pct);

  // Para cada columna, la columna visible anterior contra la que se compara
  const prevOf = i => (i > 0 ? columns[i - 1] : null);

  const cell = (row, col, i) => {
    const v = parseFloat(col.values[row.key]) || 0;
    const prev = prevOf(i);
    const pv = prev ? (parseFloat(prev.values[row.key]) || 0) : null;
    const delta = pv == null ? 0 : v - pv;
    const changed = pv != null && Math.abs(delta) >= (row.pct ? 0.005 : 1);
    const isExec = col.kind === 'exec';
    // Ejecutado: se compara contra el presupuesto vigente como % de ejecución, no como cambio
    const execPct = isExec && pv ? (v / pv) * 100 : null;
    const outline = changed && !isExec ? 'ring-2 ring-inset ring-blue-500 bg-blue-50/40' : '';
    const strong = row.bold ? 'font-bold' : 'italic';
    const hl = row.highlight ? 'bg-lime-200' : '';
    return (
      <td key={col.key} className={`px-3 py-1 text-right font-mono whitespace-nowrap align-top ${hl} ${outline}`}
        title={changed && !isExec ? `${prev.label}: ${row.pct ? fmPct(pv) : fm0(pv)} → ${col.label}: ${row.pct ? fmPct(v) : fm0(v)} (${fmSigned(delta)})` : (execPct != null ? `${execPct.toFixed(1)}% de ${prev.label}` : '')}>
        <span className={`${strong} ${row.pct ? 'text-xs' : 'text-[13px]'} ${v < 0 ? 'text-red-700' : 'text-surface-900'}`}>{row.pct ? fmPct(v) : fm0(v)}</span>
        {showDelta && changed && !isExec && (
          <span className={`block text-[10px] font-sans not-italic ${favorable(row, delta) ? 'text-emerald-600' : 'text-red-600'}`}>{row.pct ? (delta > 0 ? '+' : '') + delta.toFixed(2) + ' pp' : fmSigned(delta)}</span>
        )}
        {showDelta && isExec && execPct != null && !row.pct && (
          <span className="block text-[10px] font-sans not-italic text-emerald-700/70">{execPct.toFixed(0)}% ejec.</span>
        )}
      </td>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-[96vw] xl:max-w-7xl mx-4 max-h-[92vh] flex flex-col overflow-hidden animate-slide-up print:max-h-none print:shadow-none" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-surface-100 print:hidden">
          <div>
            <h3 className="text-sm font-bold text-brand-900 flex items-center gap-2"><LayoutGrid className="w-4 h-4 text-brand-600" /> Ficha comité · Presupuesto{projectName ? ` · ${projectName}` : ''}</h3>
            <p className="text-[11px] text-surface-500 mt-0.5">Línea base, versiones aprobadas y ejecución con la misma estructura. Las celdas con borde azul cambiaron respecto a la columna anterior.</p>
          </div>
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1.5 text-[11px] text-surface-600 cursor-pointer select-none">
              <input type="checkbox" checked={showDelta} onChange={e => setShowDelta(e.target.checked)} className="rounded" /> Mostrar diferencias
            </label>
            <button onClick={exportExcel} disabled={exporting || !data} className="btn-ghost text-xs flex items-center gap-1.5 disabled:opacity-50" title="Descargar en Excel">
              {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />} Excel
            </button>
            <button onClick={() => window.print()} className="w-8 h-8 rounded-lg hover:bg-surface-100 flex items-center justify-center" title="Imprimir"><Printer className="w-4 h-4 text-surface-500" /></button>
            <button onClick={onClose} className="w-8 h-8 rounded-lg hover:bg-surface-100 flex items-center justify-center"><X className="w-4 h-4 text-surface-400" /></button>
          </div>
        </div>

        {data && data.columns.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5 px-5 py-2 border-b border-surface-100 bg-surface-50/60 print:hidden">
            <span className="text-[10px] uppercase tracking-wide text-surface-400 mr-1">Columnas</span>
            {data.columns.map(c => (
              <button key={c.key} type="button" onClick={() => setHidden(h => ({ ...h, [c.key]: !h[c.key] }))}
                className={`px-2 py-0.5 rounded-full text-[11px] border transition-colors ${hidden[c.key] ? 'bg-white text-surface-400 border-surface-200 line-through' : 'bg-brand-600 text-white border-brand-600'}`}>
                {c.label}
              </button>
            ))}
          </div>
        )}

        <div className="overflow-auto p-5">
          {err && <p className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2 flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" /> {err}</p>}
          {!data && !err && <div className="flex justify-center py-10"><Loader2 className="w-5 h-5 animate-spin text-brand-500" /></div>}
          {data && columns.length === 0 && <p className="text-sm text-surface-400 text-center py-8">Seleccione al menos una columna.</p>}
          {data && columns.length > 0 && (
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr>
                  <th className="px-3 py-2 text-left text-[10px] uppercase tracking-wide text-surface-400 border-b-2 border-surface-800 w-16">N° cuenta</th>
                  <th className="px-3 py-2 text-left text-[10px] uppercase tracking-wide text-surface-400 border-b-2 border-surface-800">Nombre</th>
                  {columns.map(c => (
                    <th key={c.key} className={`px-3 py-2 text-right border-b-2 border-surface-800 min-w-[170px] ${KIND_CLS[c.kind]}`}>
                      <span className="block text-[12px] font-bold uppercase">{c.label}</span>
                      <span className="block text-[10px] font-normal opacity-80 truncate max-w-[220px] ml-auto" title={c.sublabel}>{c.sublabel}</span>
                      {c.date && <span className="block text-[10px] font-normal opacity-60">{fd(c.date)}</span>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {mainRows.map((r, idx) => {
                  const sep = r.key === 'gastos' || r.key === 'uc';
                  return (
                    <tr key={r.key} className={`${sep ? 'border-t border-surface-300' : ''} ${r.highlight ? '' : 'hover:bg-surface-50/60'}`}>
                      <td className="px-3 py-1 text-[11px] font-mono text-surface-500 align-top">{r.code}</td>
                      <td className={`px-3 py-1 align-top ${r.bold ? 'font-bold text-surface-900' : 'text-surface-700'} ${r.group === 'gastos' && !r.bold ? 'pl-6' : ''} ${r.group === 'ingresos' && !r.bold ? 'pl-6' : ''}`}>{r.label}</td>
                      {columns.map((c, i) => cell(r, c, i))}
                    </tr>
                  );
                })}
              </tbody>
              {pctRows.length > 0 && (
                <tbody>
                  <tr><td colSpan={2 + columns.length} className="h-4" /></tr>
                  {pctRows.map(r => (
                    <tr key={r.key} className="border border-surface-800">
                      <td className="px-3 py-1" />
                      <td className="px-3 py-1 font-bold text-surface-900 text-[11px] border-r border-surface-800">{r.label}</td>
                      {columns.map((c, i) => cell(r, c, i))}
                    </tr>
                  ))}
                </tbody>
              )}
            </table>
          )}
          {data && (
            <div className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-[10px] text-surface-500">
              <span><span className="inline-block w-3 h-3 align-middle rounded-sm ring-2 ring-inset ring-blue-500 bg-blue-50 mr-1" /> Cambió respecto a la columna anterior</span>
              <span><span className="inline-block w-3 h-3 align-middle rounded-sm bg-lime-200 mr-1" /> Resultado (UC, UD, UR)</span>
              <span><span className="inline-block w-3 h-3 align-middle rounded-sm bg-emerald-50 border border-emerald-200 mr-1" /> Ejecutado: ingresos facturados y egresos registrados en seguimiento; % sobre el presupuesto vigente</span>
              <span>Ingresos sin IVA · UD = UC − R · UR = UC − GNC · R = retefuente del flujo o deducción "Retenciones" · AF informativo · Financieros = GMF del flujo</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
