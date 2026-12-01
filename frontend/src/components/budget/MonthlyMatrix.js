import React, { useState, useEffect, useMemo } from 'react';
import { budgetAPI } from '../../services/api';
import { Loader2, AlertTriangle, ChevronDown, ChevronRight, FileSpreadsheet, Rows3 } from 'lucide-react';

// Matriz mensual horizontal (estilo hoja "Gestión financiera"): filas = estructura de cuentas (4 Ingresos, 5 Gastos por
// categoría e ítem, UC, R, AF, UD, GNC, UR y %), columnas = Total + un mes del proyecto por columna agrupado por año.
// Modos: planeado (presupuesto vigente), ejecutado (pagos + seguimiento) y desviación (ejecutado − planeado).

const fm0 = v => { const n = parseFloat(v) || 0; return Math.abs(n) < 1 ? '–' : new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 }).format(n); };
const fmPct = v => { const n = parseFloat(v) || 0; return Math.abs(n) < 0.005 ? '–' : `${n.toLocaleString('es-CO', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`; };
const fmSigned = v => { const n = parseFloat(v) || 0; return Math.abs(n) < 1 ? '–' : (n > 0 ? '+' : '−') + fm0(Math.abs(n)); };

export const MODES = {
  planned:  { l: 'Planeado',   hint: 'Presupuesto vigente distribuido por mes',                     chip: 'bg-brand-600 text-white border-brand-600',   head: 'bg-surface-50 text-brand-900' },
  executed: { l: 'Ejecutado',  hint: 'Ingresos facturados y egresos registrados en seguimiento',     chip: 'bg-emerald-600 text-white border-emerald-600', head: 'bg-emerald-50 text-emerald-900' },
  variance: { l: 'Desviación', hint: 'Ejecutado − planeado (rojo = desfavorable, verde = favorable)', chip: 'bg-purple-600 text-white border-purple-600', head: 'bg-purple-50 text-purple-900' },
};
const unfavorable = (row, d) => (row.group === 'gastos' || ['retenciones', 'activos_fijos', 'gnc'].includes(row.key)) ? d > 0 : d < 0;

export default function MonthlyMatrix({ projectId, modes = ['planned', 'executed', 'variance'], defaultMode, onMonthClick, showItems: showItemsDefault = true, reloadKey = 0 }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [mode, setMode] = useState(defaultMode || modes[0]);
  const [showItems, setShowItems] = useState(showItemsDefault);
  const [collapsed, setCollapsed] = useState({});
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    let alive = true; setData(null); setErr('');
    budgetAPI.matrix(projectId)
      .then(r => { if (alive) setData(r.data.data); })
      .catch(e => { if (alive) setErr(e?.response?.data?.error || 'No se pudo cargar la matriz mensual'); });
    return () => { alive = false; };
  }, [projectId, reloadKey]);

  const exportExcel = async () => {
    setExporting(true);
    try {
      const r = await budgetAPI.matrixExcel(projectId, modes);
      const m = /filename="?([^";]+)"?/.exec(r.headers?.['content-disposition'] || '');
      const url = URL.createObjectURL(new Blob([r.data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const a = document.createElement('a'); a.href = url; a.download = m ? m[1] : `Flujo_Mensual_${projectId}.xlsx`; a.click();
      URL.revokeObjectURL(url);
    } catch { setErr('No se pudo exportar a Excel'); }
    finally { setExporting(false); }
  };

  const months = useMemo(() => data?.months || [], [data]);
  const years = useMemo(() => {
    const out = []; let i = 0;
    while (i < months.length) { const y = months[i].year; let j = i; while (j + 1 < months.length && months[j + 1].year === y) j++; out.push({ year: y, span: j - i + 1 }); i = j + 1; }
    return out;
  }, [months]);

  const rows = useMemo(() => {
    if (!data) return [];
    return data.rows.filter(r => {
      if (r.onlyExec && mode === 'planned') return false;
      if (r.level === 2 && (!showItems || collapsed[r.parent])) return false;
      return true;
    });
  }, [data, mode, showItems, collapsed]);

  const val = (row, i) => mode === 'planned' ? row.planned[i] : mode === 'executed' ? row.executed[i] : row.executed[i] - row.planned[i];
  const total = row => mode === 'planned' ? row.planned_total : mode === 'executed' ? row.executed_total : row.executed_total - row.planned_total;
  const fmt = (row, v) => row.pct ? (mode === 'variance' ? ((parseFloat(v) || 0) > 0 ? '+' : '') + (parseFloat(v) || 0).toFixed(1) + ' pp' : fmPct(v)) : (mode === 'variance' ? fmSigned(v) : fm0(v));
  const cellCls = (row, v, m) => {
    const n = parseFloat(v) || 0;
    let color = n < 0 ? 'text-red-700' : 'text-surface-800';
    if (mode === 'variance' && Math.abs(n) >= (row.pct ? 0.05 : 1)) color = unfavorable(row, n) ? 'text-red-600' : 'text-emerald-600';
    if (mode === 'variance' && Math.abs(n) < (row.pct ? 0.05 : 1)) color = 'text-surface-300';
    const shade = m && mode !== 'planned' && m.is_future ? 'bg-surface-100/70' : m && m.is_current ? 'bg-amber-50/70' : '';
    return `${color} ${shade}`;
  };

  if (err) return <p className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2 flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" /> {err}</p>;
  if (!data) return <div className="flex justify-center py-10"><Loader2 className="w-5 h-5 animate-spin text-brand-500" /></div>;

  const M = MODES[mode];
  const lastExec = data.last_exec_month;
  const colW = 'min-w-[118px]';

  return (
    <div className="space-y-2">
      {/* Barra: modo, ítems, exportar */}
      <div className="flex flex-wrap items-center gap-2">
        {modes.length > 1 && (
          <div className="flex gap-1 bg-surface-100 rounded-lg p-0.5">
            {modes.map(k => (
              <button key={k} type="button" onClick={() => setMode(k)} className={`px-3 py-1 text-xs rounded-md transition-all ${mode === k ? 'bg-white shadow text-brand-700 font-medium' : 'text-surface-500 hover:text-surface-700'}`}>{MODES[k].l}</button>
            ))}
          </div>
        )}
        <span className="text-[11px] text-surface-400">{M.hint}{mode !== 'planned' && lastExec ? ` · ejecución registrada hasta ${months[lastExec - 1]?.label || `Mes ${lastExec}`}` : ''}</span>
        <div className="ml-auto flex items-center gap-2">
          <button type="button" onClick={() => setShowItems(s => !s)} className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] border transition-colors ${showItems ? 'bg-brand-50 text-brand-700 border-brand-200' : 'bg-white text-surface-500 border-surface-200'}`} title="Mostrar u ocultar los ítems de cada categoría">
            <Rows3 className="w-3.5 h-3.5" /> Ítems
          </button>
          <button type="button" onClick={exportExcel} disabled={exporting} className="btn-ghost text-xs flex items-center gap-1.5 disabled:opacity-50" title="Descargar la matriz en Excel (una hoja por modo)">
            {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />} Excel
          </button>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-surface-100 overflow-auto max-h-[70vh]">
        <table className="text-xs border-collapse min-w-max">
          <thead className="sticky top-0 z-20">
            <tr className={`${M.head}`}>
              <th rowSpan={3} className={`sticky left-0 z-30 ${M.head} px-2 py-1.5 text-left text-[10px] uppercase tracking-wide w-14 border-b-2 border-r border-surface-300`}>N° cta.</th>
              <th rowSpan={3} className={`sticky left-14 z-30 ${M.head} px-2 py-1.5 text-left text-[10px] uppercase tracking-wide min-w-[220px] border-b-2 border-surface-300`}>Nombre</th>
              <th rowSpan={3} className={`sticky left-[276px] z-30 ${M.head} px-2 py-1.5 text-right text-[11px] font-bold uppercase ${colW} border-b-2 border-r-2 border-surface-300`}>Total</th>
              {years.map((y, i) => (
                <th key={i} colSpan={y.span} className="px-2 py-1 text-center text-[11px] font-bold uppercase border-b border-l border-surface-200">{y.year ? `Año ${y.year}` : 'Meses del proyecto'}</th>
              ))}
            </tr>
            <tr className={M.head}>
              {months.map(m => (
                <th key={m.mes} className={`px-2 py-1 text-right text-[11px] font-semibold ${colW} border-l border-surface-100 ${m.is_current ? 'bg-amber-100 text-amber-900' : ''} ${onMonthClick ? 'cursor-pointer hover:underline' : ''}`}
                  onClick={onMonthClick ? () => onMonthClick(m.mes) : undefined} title={onMonthClick ? `Abrir el detalle de ${m.label}` : m.full}>{m.label}</th>
              ))}
            </tr>
            <tr className={M.head}>
              {months.map(m => (
                <th key={m.mes} className={`px-2 pb-1 text-right text-[9px] font-normal opacity-70 border-b-2 border-l border-surface-100 ${m.is_current ? 'bg-amber-100' : ''}`}>Mes {m.mes}{m.is_current ? ' · actual' : (m.is_future && mode !== 'planned' ? ' · futuro' : '')}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, idx) => {
              const isCat = row.level === 1 && row.children > 0;
              const isItem = row.level === 2;
              const sep = row.key === 'gastos' || row.key === 'uc';
              const firstPct = row.pct && !(rows[idx - 1]?.pct);
              const hl = row.highlight ? 'bg-lime-200' : row.pct ? 'bg-surface-50' : row.level === 1 && row.group === 'gastos' ? 'bg-surface-50/60' : 'bg-white';
              const nameCls = row.bold ? 'font-bold text-surface-900' : isItem ? 'italic text-surface-600 text-[11px]' : 'font-medium text-surface-800';
              return (
                <tr key={row.key} className={`${sep ? 'border-t-2 border-surface-300' : 'border-t border-surface-100'} ${firstPct ? 'border-t-4 border-double border-surface-300' : ''} hover:bg-brand-50/30`}>
                  <td className={`sticky left-0 z-10 ${hl} px-2 py-1 font-mono text-[10px] text-surface-500 border-r border-surface-200`}>{row.code}</td>
                  <td className={`sticky left-14 z-10 ${hl} px-2 py-1 whitespace-nowrap ${nameCls}`} style={{ paddingLeft: `${8 + (row.level || 0) * 14}px` }}>
                    {isCat && showItems ? (
                      <button type="button" onClick={() => setCollapsed(c => ({ ...c, [row.key]: !c[row.key] }))} className="inline-flex items-center gap-1 hover:text-brand-700">
                        {collapsed[row.key] ? <ChevronRight className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}{row.label}
                        <span className="text-[9px] text-surface-400 font-normal">({row.children})</span>
                      </button>
                    ) : row.label}
                  </td>
                  <td className={`sticky left-[276px] z-10 ${hl} px-2 py-1 text-right font-mono font-bold whitespace-nowrap border-r-2 border-surface-300 ${cellCls(row, total(row))}`}>{fmt(row, total(row))}</td>
                  {months.map((m, i) => (
                    <td key={m.mes} className={`px-2 py-1 text-right font-mono whitespace-nowrap border-l border-surface-50 ${row.highlight ? '' : ''} ${cellCls(row, val(row, i), m)} ${isItem ? 'text-[11px]' : ''}`}
                      onClick={onMonthClick ? () => onMonthClick(m.mes) : undefined} title={`${m.full} · ${row.label}`}>{fmt(row, val(row, i))}</td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-surface-400">
        <span><span className="inline-block w-3 h-3 align-middle rounded-sm bg-lime-200 mr-1" /> Resultado (UC, UD, UR)</span>
        <span><span className="inline-block w-3 h-3 align-middle rounded-sm bg-amber-100 mr-1" /> Mes actual</span>
        {mode !== 'planned' && <span><span className="inline-block w-3 h-3 align-middle rounded-sm bg-surface-100 border border-surface-200 mr-1" /> Mes futuro</span>}
        <span>Mes 1 = {months[0]?.label || 'inicio del proyecto'}{!data.start_date ? ' (el proyecto no tiene fecha de inicio: se muestran números de mes)' : ''}</span>
        <span>Ingresos sin IVA · UD = UC − R · UR = UC − GNC · R = retefuente del flujo · AF (informativo) y GNC prorrateados por ingreso del mes · Financieros = GMF del flujo · PUC directas prorrateadas por igual</span>
      </div>
    </div>
  );
}
