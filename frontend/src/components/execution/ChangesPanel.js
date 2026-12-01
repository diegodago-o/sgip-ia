import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { changesAPI, budgetAPI, documentsAPI } from '../../services/api';
import {
  Plus, Edit2, Trash2, X, Save, Loader2, ArrowUpRight, ArrowDownRight, Clock, AlertTriangle,
  CheckCircle2, Zap, ChevronDown, ChevronUp, ThumbsUp, ThumbsDown, PlayCircle, Calculator, Layers, Lock, Unlock, Hourglass, FileText, Link2, LayoutGrid,
} from 'lucide-react';
import BudgetFichaModal from '../budget/BudgetFichaModal';
import { monthOptions, monthName } from '../../utils/months';

// ─── Catálogos ───────────────────────────────────────────────────────────────
// Dos clases de cambio, cada una con su propio formulario: contractual (valor, plazo, alcance del contrato) y
// ajuste presupuestal (ítems del presupuesto; genera versión; puede vincularse a un cambio contractual).
const BUDGET_TYPE = 'ajuste_presupuestal';
const CT = { adicion_presupuestal:'Adición presupuestal', adicion_plazo:'Adición de plazo', modificacion_alcance:'Modificación alcance', otro_si:'Otrosí', suspension:'Suspensión', reinicio:'Reinicio' };
const CT_ALL = { ...CT, [BUDGET_TYPE]:'Ajuste presupuestal' };
const kindOf = c => c?.change_type === BUDGET_TYPE ? 'presupuestal' : 'contractual';
const KIND = {
  contractual:  { l:'Cambio contractual',  short:'Contractual',  I: FileText, bg:'bg-purple-100', t:'text-purple-700' },
  presupuestal: { l:'Ajuste presupuestal', short:'Presupuestal', I: Layers,   bg:'bg-brand-50',   t:'text-brand-700' },
};
const CS = {
  solicitado:   { l:'Solicitado',                         bg:'bg-blue-100',    t:'text-blue-700' },
  en_revision:  { l:'Aprobado por Gerente de Programa',   bg:'bg-amber-100',   t:'text-amber-700' },
  aprobado:     { l:'Aprobado',                           bg:'bg-emerald-100', t:'text-emerald-700' },
  rechazado:    { l:'Rechazado',                          bg:'bg-red-100',     t:'text-red-700' },
  implementado: { l:'Implementado',                       bg:'bg-green-100',   t:'text-green-700' },
};
const SCOPE = {
  interno:     { l:'Interno',     bg:'bg-surface-100', t:'text-surface-600' },
  contractual: { l:'Contractual', bg:'bg-purple-100',  t:'text-purple-700' },
};
const BUDGET_STATE = {
  libre:         { l:'Libre',          t:'text-emerald-600', I: Unlock },
  en_aprobacion: { l:'En aprobación',  t:'text-amber-600',   I: Hourglass },
  bloqueado:     { l:'Bloqueado',      t:'text-red-600',     I: Lock },
};
const ACTIONS = { agregar:'Agregar', modificar:'Modificar', retirar:'Retirar' };
const ACTION_STYLE = { agregar:'bg-emerald-100 text-emerald-700', modificar:'bg-blue-100 text-blue-700', retirar:'bg-red-100 text-red-700' };

const ARL_OPTS = [['I','I - 0.522%'],['II','II - 1.044%'],['III','III - 2.436%'],['IV','IV - 4.350%'],['V','V - 6.960%'],['NA','N/A - sin ARL (valor neto)']];
const EXP_CAT_OPTS = [['arriendo_equipos','Arriendo y Equipos'],['gastos_legales','Seguros (5130)'],['servicios_publicos','Servicios Públicos'],['legales','Gastos Legales (5140)'],['mantenimiento','Mantenimiento y Reparaciones (5145)'],['adecuacion','Adecuación e Instalación (5150)'],['gastos_viaje','Gastos de Viaje'],['activos_fijos','Activos Fijos'],['otros','Otros Gastos']];
const TC_OPTS = [['mensual','Mensual'],['por_horas','Por horas'],['por_productos','Por productos']];
const TP_OPTS = [['mensual','Mensual'],['hito','Hito'],['unico','Único']];

// Definición de fuentes del presupuesto: etiqueta, método de lista, campo de referencia y campos editables.
// t: text | money | int | date | select | month (mes del proyecto, lista "1 · Ago 2025"). showIf: (values) => boolean.
const FUENTES = {
  income: {
    l:'Ingresos', list:'incomeList', refKey:'value',
    defaults:{},
    fields:[
      { k:'label', l:'Concepto', t:'text', full:true },
      { k:'value', l:'Valor', t:'money' },
      { k:'notes', l:'Notas', t:'text', full:true },
    ],
  },
  income_schedule: {
    l:'Flujo de ingresos', list:'incomeScheduleList', refKey:'valor_con_iva',
    defaults:{ tipo_pago:'hito' },
    fields:[
      { k:'tipo_pago', l:'Tipo de pago', t:'select', opts:TP_OPTS },
      { k:'mes', l:'Mes', t:'month' },
      { k:'descripcion', l:'Descripción', t:'text' },
      { k:'valor_sin_iva', l:'Valor sin IVA', t:'money' },
      { k:'valor_iva', l:'IVA', t:'money' },
      { k:'valor_con_iva', l:'Valor con IVA', t:'money' },
      { k:'fecha_estimada', l:'Fecha estimada', t:'date' },
      { k:'notas', l:'Notas', t:'text', full:true },
    ],
  },
  payroll: {
    l:'Nómina', list:'payrollList', refKey:'costo_total',
    defaults:{ cantidad:1, mes_inicio:1 },
    fields:[
      { k:'cargo', l:'Cargo', t:'text' },
      { k:'cantidad', l:'Cantidad', t:'int' },
      { k:'salario_base', l:'Salario base', t:'money' },
      { k:'aux_transporte', l:'Aux. transporte', t:'money' },
      { k:'mes_inicio', l:'Mes inicio', t:'month' },
      { k:'mes_fin', l:'Mes fin', t:'month' },
      // Exoneración art. 114-1 E.T.: 0 si el salario es menor a 10 SMMLV
      { k:'pct_icbf', l:'ICBF %', t:'pct' },
      { k:'pct_sena', l:'SENA %', t:'pct' },
      { k:'pct_salud', l:'Salud %', t:'pct' },
      { k:'notes', l:'Notas', t:'text', full:true },
    ],
  },
  contractors: {
    l:'Honorarios', list:'contractorsList', refKey:'costo_total',
    defaults:{ cantidad:1, tipo_contrato:'mensual', arl_nivel:'I', mes_inicio:1 },
    fields:[
      { k:'cargo', l:'Cargo', t:'text' },
      { k:'cantidad', l:'Cantidad', t:'int' },
      { k:'tipo_contrato', l:'Tipo de contrato', t:'select', opts:TC_OPTS },
      { k:'valor_mensual', l:'Valor mensual', t:'money', showIf: v => (v.tipo_contrato || 'mensual') === 'mensual' },
      { k:'valor_hora', l:'Valor hora', t:'money', showIf: v => v.tipo_contrato === 'por_horas' },
      { k:'horas_mes', l:'Horas / mes', t:'int', showIf: v => v.tipo_contrato === 'por_horas' },
      { k:'valor_producto', l:'Valor producto', t:'money', showIf: v => v.tipo_contrato === 'por_productos' },
      { k:'cantidad_productos', l:'Cant. productos', t:'int', showIf: v => v.tipo_contrato === 'por_productos' },
      { k:'arl_nivel', l:'Nivel ARL', t:'select', opts:ARL_OPTS },
      { k:'mes_inicio', l:'Mes inicio', t:'month' },
      { k:'mes_fin', l:'Mes fin', t:'month' },
      { k:'notes', l:'Notas', t:'text', full:true },
    ],
  },
  expenses: {
    l:'Gastos', list:'expensesList', refKey:'valor_total',
    defaults:{ category:'otros', cantidad:1, mes_inicio:1 },
    fields:[
      { k:'category', l:'Categoría', t:'select', opts:EXP_CAT_OPTS },
      { k:'label', l:'Concepto', t:'text' },
      { k:'cantidad', l:'Cantidad', t:'int' },
      { k:'valor_unitario', l:'Valor unitario', t:'money' },
      { k:'mes_inicio', l:'Mes inicio', t:'month' },
      { k:'mes_fin', l:'Mes fin', t:'month' },
      { k:'notes', l:'Notas', t:'text', full:true },
    ],
  },
};

// ─── Helpers ─────────────────────────────────────────────────────────────────
function fmtM(v) { return v ? new Intl.NumberFormat('es-CO',{style:'currency',currency:'COP',maximumFractionDigits:0}).format(v) : '$0'; }
function fmtSigned(v) { const n = parseFloat(v) || 0; return (n > 0 ? '+' : n < 0 ? '-' : '') + fmtM(Math.abs(n)); }
function fmtDate(d, withTime = false) {
  if (!d) return '';
  let dt;
  if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)) { const [y, m, day] = d.split('-').map(Number); dt = new Date(y, m - 1, day); }
  else dt = new Date(d);
  if (isNaN(dt)) return '';
  const opts = { day:'2-digit', month:'short', year:'numeric' };
  if (withTime) { opts.hour = '2-digit'; opts.minute = '2-digit'; return dt.toLocaleString('es-CO', opts); }
  return dt.toLocaleDateString('es-CO', opts);
}
function itemLabel(row, fuente, startDate = null) {
  if (!row) return '';
  const base = row.cargo || row.label || row.descripcion;
  if (base) return base;
  if (fuente === 'income_schedule') return `Pago ${row.tipo_pago || ''}${row.mes ? ' ' + (monthName(startDate, row.mes) || 'mes ' + row.mes) : ''}`.trim();
  return `Ítem #${row.id}`;
}
function unwrap(r) { const d = r?.data; return Array.isArray(d) ? d : (Array.isArray(d?.data) ? d.data : []); }
function pickFields(fuente, row) {
  const out = {};
  if (!row) return out;
  FUENTES[fuente].fields.forEach(f => {
    let v = row[f.k];
    if (v == null) v = '';
    if (f.t === 'date' && typeof v === 'string') v = v.slice(0, 10);
    out[f.k] = v;
  });
  return out;
}
function norm(f, v) {
  if (v == null || v === '') return '';
  if (f.t === 'money' || f.t === 'int' || f.t === 'month' || f.t === 'pct') { const n = Number(v); return isNaN(n) ? '' : String(n); }
  if (f.t === 'date') return String(v).slice(0, 10);
  return String(v).trim();
}
function cast(f, v) {
  if (v == null || v === '') return null;
  if (f.t === 'money' || f.t === 'int' || f.t === 'month' || f.t === 'pct') { const n = Number(v); return isNaN(n) ? null : n; }
  return v;
}
function findRow(lists, fuente, itemId) { return (lists[fuente] || []).find(r => String(r.id) === String(itemId)) || null; }

// Construye el arreglo `items` que espera el backend. Para `modificar` envía solo los campos que cambiaron.
function buildItemsPayload(rows, lists) {
  const out = []; let invalid = 0;
  rows.forEach(r => {
    const def = FUENTES[r.fuente]; if (!def) { invalid++; return; }
    if (r.action === 'retirar') {
      if (!r.item_id) { invalid++; return; }
      out.push({ fuente:r.fuente, item_id:r.item_id, action:'retirar', values:{} }); return;
    }
    if (r.action === 'agregar') {
      const values = {};
      def.fields.forEach(f => { const v = cast(f, r.values[f.k]); if (v !== null && v !== '') values[f.k] = v; });
      if (Object.keys(values).length === 0) { invalid++; return; }
      out.push({ fuente:r.fuente, item_id:null, action:'agregar', values }); return;
    }
    if (!r.item_id) { invalid++; return; }
    const orig = findRow(lists, r.fuente, r.item_id);
    const values = {};
    def.fields.forEach(f => {
      const cur = r.values[f.k];
      if (orig) { if (norm(f, cur) !== norm(f, orig[f.k])) values[f.k] = cast(f, cur); }
      else { const v = cast(f, cur); if (v !== null) values[f.k] = v; }
    });
    if (Object.keys(values).length === 0) { invalid++; return; }
    out.push({ fuente:r.fuente, item_id:r.item_id, action:'modificar', values });
  });
  return { items: out, invalid };
}

let rowSeq = 0;
const newRow = (fuente = 'expenses', action = 'agregar') => ({ key: ++rowSeq, fuente, action, item_id:'', values:{ ...FUENTES[fuente].defaults }, merged:false });

// ─── Tabla de ítems (vista previa y detalle) ─────────────────────────────────
function ItemsTable({ items, budgetDelta, compact }) {
  if (!items || items.length === 0) return <p className="text-xs text-surface-400 py-2">Sin ítems del presupuesto</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="text-left text-[10px] uppercase tracking-wide text-surface-400 border-b border-surface-100">
            <th className="py-1.5 pr-2">Fuente</th><th className="py-1.5 pr-2">Ítem</th><th className="py-1.5 pr-2">Acción</th>
            <th className="py-1.5 pr-2 text-right">Antes</th><th className="py-1.5 pr-2 text-right">Después</th><th className="py-1.5 text-right">Diferencia</th>
          </tr>
        </thead>
        <tbody>
          {items.map((it, i) => {
            const d = parseFloat(it.delta) || 0;
            const changed = it.values && typeof it.values === 'object' ? Object.keys(it.values) : [];
            return (
              <tr key={it.id || i} className="border-b border-surface-50 last:border-0">
                <td className="py-1.5 pr-2 text-surface-500 whitespace-nowrap">{FUENTES[it.fuente]?.l || it.fuente}</td>
                <td className="py-1.5 pr-2 text-brand-900">
                  {it.label || (it.item_id ? `Ítem #${it.item_id}` : 'Nuevo ítem')}
                  {!compact && it.action === 'modificar' && changed.length > 0 && <span className="block text-[10px] text-surface-400">Campos: {changed.join(', ')}</span>}
                </td>
                <td className="py-1.5 pr-2"><span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${ACTION_STYLE[it.action] || ''}`}>{ACTIONS[it.action] || it.action}</span></td>
                <td className="py-1.5 pr-2 text-right text-surface-500 whitespace-nowrap">{it.before != null ? fmtM(it.before) : '—'}</td>
                <td className="py-1.5 pr-2 text-right text-surface-700 whitespace-nowrap">{it.after != null ? fmtM(it.after) : '—'}</td>
                <td className={`py-1.5 text-right font-semibold whitespace-nowrap ${d > 0 ? 'text-red-600' : d < 0 ? 'text-emerald-600' : 'text-surface-400'}`}>{fmtSigned(d)}</td>
              </tr>
            );
          })}
        </tbody>
        {budgetDelta != null && (
          <tfoot>
            <tr className="border-t border-surface-200">
              <td colSpan={5} className="py-2 pr-2 text-right font-medium text-brand-800">Total impacto en presupuesto</td>
              <td className={`py-2 text-right font-bold whitespace-nowrap ${parseFloat(budgetDelta) > 0 ? 'text-red-600' : parseFloat(budgetDelta) < 0 ? 'text-emerald-600' : 'text-surface-400'}`}>{fmtSigned(budgetDelta)}</td>
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

// ─── Fila de ítem en el modal ────────────────────────────────────────────────
function ItemRow({ row, lists, loadingLists, onChange, onRemove, calendar = {} }) {
  const def = FUENTES[row.fuente];
  const monthOpts = monthOptions(calendar.start_date, calendar.project_months || 12);
  const monthText = v => { const o = monthOpts.find(x => String(x.value) === String(v)); return o ? o.label : (v ?? '—') || '—'; };
  const list = lists[row.fuente];
  const orig = row.action !== 'agregar' && row.item_id ? findRow(lists, row.fuente, row.item_id) : null;

  const setFuente = fuente => onChange({ ...row, fuente, item_id:'', values:{ ...FUENTES[fuente].defaults }, merged:false });
  const setAction = action => {
    if (action === 'agregar') onChange({ ...row, action, item_id:'', values:{ ...def.defaults } });
    else onChange({ ...row, action, values: orig ? pickFields(row.fuente, orig) : {} });
  };
  const setItem = id => {
    const r = findRow(lists, row.fuente, id);
    onChange({ ...row, item_id:id, values: r ? pickFields(row.fuente, r) : {}, merged:true });
  };
  const setVal = k => e => onChange({ ...row, values:{ ...row.values, [k]: e.target.value } });

  return (
    <div className="border border-surface-200 rounded-lg p-3 bg-surface-50/50 space-y-2">
      <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_2fr_auto] gap-2 items-end">
        <div>
          <label className="block text-[10px] font-medium text-surface-500 mb-0.5">Fuente</label>
          <select value={row.fuente} onChange={e => setFuente(e.target.value)} className="input-field text-xs">
            {Object.entries(FUENTES).map(([k, v]) => <option key={k} value={k}>{v.l}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-[10px] font-medium text-surface-500 mb-0.5">Acción</label>
          <select value={row.action} onChange={e => setAction(e.target.value)} className="input-field text-xs">
            {Object.entries(ACTIONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>
        <div>
          {row.action !== 'agregar' ? (
            <>
              <label className="block text-[10px] font-medium text-surface-500 mb-0.5">Ítem existente *</label>
              {loadingLists && !list ? (
                <div className="input-field text-xs text-surface-400 flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> Cargando...</div>
              ) : (
                <select value={row.item_id} onChange={e => setItem(e.target.value)} className="input-field text-xs">
                  <option value="">Seleccione...</option>
                  {row.item_id && !orig && <option value={row.item_id}>Ítem #{row.item_id} (no encontrado)</option>}
                  {(list || []).map(r => <option key={r.id} value={r.id}>{itemLabel(r, row.fuente, calendar.start_date)} — {fmtM(r[def.refKey])}</option>)}
                </select>
              )}
            </>
          ) : <p className="text-[10px] text-surface-400 pb-2">Nuevo ítem en {def.l}</p>}
        </div>
        <button type="button" onClick={onRemove} className="w-7 h-7 rounded hover:bg-red-50 flex items-center justify-center" title="Quitar ítem"><X className="w-3.5 h-3.5 text-red-400" /></button>
      </div>

      {row.action === 'retirar' && row.item_id && (
        <p className="text-xs text-red-700 flex items-center gap-1"><AlertTriangle className="w-3 h-3" /> Se retirará del presupuesto: <span className="font-medium">{orig ? itemLabel(orig, row.fuente, calendar.start_date) : `Ítem #${row.item_id}`}</span>{orig && <span className="text-surface-500">({fmtM(orig[def.refKey])})</span>}</p>
      )}

      {row.action !== 'retirar' && (row.action === 'agregar' || row.item_id) && (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {def.fields.filter(f => !f.showIf || f.showIf(row.values)).map(f => {
            const cur = row.values[f.k] ?? '';
            const changed = orig && norm(f, cur) !== norm(f, orig[f.k]);
            return (
              <div key={f.k} className={f.full ? 'col-span-2 sm:col-span-3' : ''}>
                <label className="block text-[10px] font-medium text-surface-500 mb-0.5">{f.l}{changed && <span className="ml-1 text-blue-600">(modificado)</span>}</label>
                {f.t === 'select' ? (
                  <select value={cur} onChange={setVal(f.k)} className={`input-field text-xs ${changed ? 'border-blue-300' : ''}`}>
                    <option value="">—</option>
                    {f.opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                ) : f.t === 'month' ? (
                  <select value={cur} onChange={setVal(f.k)} className={`input-field text-xs ${changed ? 'border-blue-300' : ''}`}>
                    <option value="">{f.k === 'mes_fin' ? 'Hasta el último mes' : '—'}</option>
                    {monthOpts.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                ) : (
                  <input
                    type={f.t === 'date' ? 'date' : (f.t === 'money' || f.t === 'int' || f.t === 'pct') ? 'number' : 'text'}
                    step={f.t === 'money' ? '1000' : f.t === 'int' ? '1' : f.t === 'pct' ? 'any' : undefined}
                    value={cur} onChange={setVal(f.k)}
                    className={`input-field text-xs ${changed ? 'border-blue-300' : ''}`}
                  />
                )}
                {changed && <p className="text-[10px] text-surface-400 mt-0.5 truncate">Actual: {f.t === 'money' ? fmtM(orig[f.k]) : f.t === 'month' ? monthText(orig[f.k]) : (orig[f.k] ?? '—') || '—'}</p>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─── Modal de motivo / comentario ────────────────────────────────────────────
function ReasonModal({ title, label, required, confirmLabel, confirmClass, hint, onClose, onConfirm }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const submit = async e => {
    e.preventDefault();
    if (required && !text.trim()) { setErr('Este campo es obligatorio'); return; }
    setBusy(true); setErr(null);
    try { await onConfirm(text.trim()); }
    catch (ex) { setErr(ex.response?.data?.error || 'Error al procesar la solicitud'); setBusy(false); }
  };
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 backdrop-blur-sm" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-md m-4 animate-slide-up" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between p-5 border-b border-surface-100">
          <h3 className="font-display font-bold text-brand-900">{title}</h3>
          <button type="button" onClick={onClose}><X className="w-4 h-4 text-surface-400" /></button>
        </div>
        <form onSubmit={submit} className="p-5 space-y-3">
          {hint && <p className="text-xs text-surface-500">{hint}</p>}
          <div>
            <label className="block text-xs font-medium text-brand-800 mb-1">{label}{required ? ' *' : ''}</label>
            <textarea value={text} onChange={e => setText(e.target.value)} className="input-field text-sm min-h-[70px] resize-y" autoFocus />
          </div>
          {err && <p className="text-xs text-red-600 flex items-center gap-1"><AlertTriangle className="w-3 h-3" /> {err}</p>}
          <div className="flex justify-end gap-3 pt-1">
            <button type="button" onClick={onClose} className="btn-ghost text-sm">Cancelar</button>
            <button type="submit" disabled={busy} className={`${confirmClass || 'btn-primary'} text-sm flex items-center gap-2`}>
              {busy && <Loader2 className="w-4 h-4 animate-spin" />}{confirmLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ─── Modal de cambio (crear / editar) ────────────────────────────────────────
// kind: 'contractual' | 'presupuestal'. Cada clase muestra solo sus secciones.
function ChangeModal({ item, kind, projectId, hasBaseline, contractualChanges = [], onClose, onSaved }) {
  const isEdit = Boolean(item?.id);
  const isBudget = kind === 'presupuestal';
  const K = KIND[kind] || KIND.contractual;
  const [form, setForm] = useState({
    title: item?.title || '', change_type: isBudget ? BUDGET_TYPE : (item?.change_type || 'otro_si'),
    justification: item?.justification || '',
    requested_date: item?.requested_date?.split('T')[0] || new Date().toISOString().split('T')[0],
    impact_cost: item?.impact_cost ?? 0, impact_days: item?.impact_days ?? 0,
    new_contract_value: item?.new_contract_value ?? '', new_end_date: item?.new_end_date?.split('T')[0] || '',
    document_id: item?.document_id || '', notes: item?.notes || '',
    related_change_id: item?.related_change_id || '',
  });
  const [rows, setRows] = useState(() => (item?.items || []).map(it => ({
    key: ++rowSeq, fuente: it.fuente, action: it.action, item_id: it.item_id || '',
    values: { ...(it.values || {}) }, merged: it.action !== 'modificar',
  })));
  const [lists, setLists] = useState({});
  const [loadingLists, setLoadingLists] = useState(false);
  const [calendar, setCalendar] = useState({}); // { start_date, project_months } para nombrar los meses
  const [documents, setDocuments] = useState([]);
  const [preview, setPreview] = useState(null);
  const [previewing, setPreviewing] = useState(false);
  const [previewErr, setPreviewErr] = useState(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState(null);
  const set = f => e => setForm(d => ({ ...d, [f]: e.target.value }));

  // Documentos del proyecto para el selector
  useEffect(() => {
    documentsAPI.list(projectId).then(r => setDocuments(unwrap(r))).catch(() => {});
  }, [projectId]);

  // Ítems actuales del presupuesto por fuente (todas las fuentes, en paralelo); solo para el ajuste presupuestal
  useEffect(() => {
    if (!isBudget) return undefined;
    let alive = true;
    setLoadingLists(true);
    budgetAPI.summary(projectId).then(r => { if (alive) setCalendar({ start_date: r.data?.data?.start_date || null, project_months: r.data?.data?.project_months || 12 }); }).catch(() => {});
    const keys = Object.keys(FUENTES);
    Promise.allSettled(keys.map(k => budgetAPI[FUENTES[k].list](projectId))).then(results => {
      if (!alive) return;
      const next = {};
      results.forEach((res, i) => { next[keys[i]] = res.status === 'fulfilled' ? unwrap(res.value) : []; });
      setLists(next);
    }).finally(() => { if (alive) setLoadingLists(false); });
    return () => { alive = false; };
  }, [projectId, isBudget]);

  // Al cargar las listas, completa los valores de las filas "modificar" precargadas con los valores actuales del ítem
  useEffect(() => {
    if (Object.keys(lists).length === 0) return;
    setRows(rs => rs.map(r => {
      if (r.merged || r.action !== 'modificar' || !r.item_id) return r;
      const orig = findRow(lists, r.fuente, r.item_id);
      return { ...r, merged:true, values: orig ? { ...pickFields(r.fuente, orig), ...r.values } : r.values };
    }));
  }, [lists]);

  const payload = useMemo(() => buildItemsPayload(rows, lists), [rows, lists]);
  const payloadJson = JSON.stringify(payload.items);

  const runPreview = useCallback(async (itemsJson) => {
    const items = JSON.parse(itemsJson);
    if (items.length === 0) { setPreview(null); setPreviewErr(null); return; }
    setPreviewing(true); setPreviewErr(null);
    try { const r = await changesAPI.previewItems(projectId, items); setPreview(r.data.data || r.data); }
    catch (ex) { setPreview(null); setPreviewErr(ex.response?.data?.error || 'No fue posible calcular la vista previa'); }
    finally { setPreviewing(false); }
  }, [projectId]);

  // Vista previa con debounce mientras el usuario arma el cambio
  useEffect(() => {
    if (!isBudget || loadingLists) return undefined;
    const t = setTimeout(() => runPreview(payloadJson), 700);
    return () => clearTimeout(t);
  }, [payloadJson, loadingLists, runPreview, isBudget]);

  const isContractual = !isBudget && Boolean((parseFloat(form.impact_cost) || 0) !== 0 || (parseInt(form.impact_days) || 0) !== 0 || form.new_contract_value !== '' || form.new_end_date !== '');

  const handle = async e => {
    e.preventDefault();
    setErr(null);
    if (isBudget) {
      if (payload.invalid > 0) { setErr(`Hay ${payload.invalid} ítem(s) incompletos: seleccione el ítem o diligencie al menos un campo.`); return; }
      if (payload.items.length === 0) { setErr('Agregue al menos un ítem del presupuesto.'); return; }
      if (!hasBaseline) { setErr('El proyecto no tiene línea base aprobada. Los ajustes presupuestales requieren línea base (Planeación → Presupuesto).'); return; }
    }
    const body = isBudget ? {
      title: form.title, change_type: BUDGET_TYPE, justification: form.justification, requested_date: form.requested_date,
      impact_cost: 0, impact_days: 0, new_contract_value: null, new_end_date: null,
      document_id: form.document_id || null, notes: form.notes,
      related_change_id: form.related_change_id ? parseInt(form.related_change_id) : null,
      items: payload.items,
    } : {
      title: form.title, change_type: form.change_type, justification: form.justification, requested_date: form.requested_date,
      impact_cost: parseFloat(form.impact_cost) || 0, impact_days: parseInt(form.impact_days) || 0,
      new_contract_value: form.new_contract_value === '' ? null : parseFloat(form.new_contract_value),
      new_end_date: form.new_end_date || null,
      document_id: form.document_id || null, notes: form.notes,
    };
    setSaving(true);
    try {
      if (isEdit) await changesAPI.update(projectId, item.id, body);
      else await changesAPI.create(projectId, body);
      onSaved();
    } catch (ex) { setErr(ex.response?.data?.error || 'Error al guardar el cambio'); } finally { setSaving(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-3xl max-h-[92vh] overflow-y-auto m-4 animate-slide-up" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between p-5 border-b border-surface-100 sticky top-0 bg-white z-10">
          <div className="flex items-center gap-2">
            <K.I className={`w-4 h-4 ${K.t}`} />
            <h3 className="font-display font-bold text-brand-900">{isEdit ? `Editar ${K.l} #${item.change_number}` : `Nuevo ${K.l}`}</h3>
            {!isBudget && <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${isContractual ? SCOPE.contractual.bg + ' ' + SCOPE.contractual.t : SCOPE.interno.bg + ' ' + SCOPE.interno.t}`}>{isContractual ? 'Contractual' : 'Interno'}</span>}
          </div>
          <button type="button" onClick={onClose}><X className="w-4 h-4 text-surface-400" /></button>
        </div>
        <form onSubmit={handle} className="p-5 space-y-4">
          {isEdit && item.status === 'rechazado' && (
            <div className="flex items-start gap-2 px-3 py-2 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800">
              <AlertTriangle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
              <span>Este cambio fue rechazado{item.rejection_reason ? `: "${item.rejection_reason}"` : ''}. Al guardar volverá al estado Solicitado y reiniciará su aprobación.</span>
            </div>
          )}
          {isEdit && item.status === 'en_revision' && (
            <div className="flex items-start gap-2 px-3 py-2 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800">
              <AlertTriangle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
              <span>Este cambio ya tiene la aprobación del Gerente de Programa. Al editarlo puede requerir nueva revisión.</span>
            </div>
          )}

          <div><label className="block text-xs font-medium text-brand-800 mb-1">Título *</label><input value={form.title} onChange={set('title')} required className="input-field text-sm" /></div>
          <div className="grid grid-cols-2 gap-3">
            {isBudget ? (
              <div>
                <label className="block text-xs font-medium text-brand-800 mb-1 flex items-center gap-1"><Link2 className="w-3 h-3" /> Cambio contractual vinculado</label>
                <select value={form.related_change_id} onChange={set('related_change_id')} className="input-field text-sm">
                  <option value="">Ninguno (ajuste interno)</option>
                  {contractualChanges.map(c => <option key={c.id} value={c.id}>#{c.change_number} · {c.title}</option>)}
                </select>
                <p className="text-[10px] text-surface-400 mt-0.5">Opcional: si este ajuste desarrolla en el presupuesto un otrosí o adición ya registrado.</p>
              </div>
            ) : (
              <div><label className="block text-xs font-medium text-brand-800 mb-1">Tipo</label><select value={form.change_type} onChange={set('change_type')} className="input-field text-sm">{Object.entries(CT).map(([k,v]) => <option key={k} value={k}>{v}</option>)}</select></div>
            )}
            <div><label className="block text-xs font-medium text-brand-800 mb-1">Fecha solicitud</label><input type="date" value={form.requested_date} onChange={set('requested_date')} className="input-field text-sm" /></div>
          </div>
          <div><label className="block text-xs font-medium text-brand-800 mb-1">Justificación *</label><textarea value={form.justification} onChange={set('justification')} required className="input-field text-sm min-h-[60px] resize-y" /></div>

          {!isBudget && (
          <fieldset className="border border-surface-200 rounded-lg p-3">
            <legend className="text-xs font-semibold text-brand-800 px-1">Impacto contractual</legend>
            <p className="text-[10px] text-surface-400 mb-2">Si diligencia alguno de estos campos el cambio será de alcance Contractual y al implementarse actualizará valor y/o fecha fin del proyecto. Los ajustes a las partidas del presupuesto se registran aparte, con "Ajuste presupuestal".</p>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="block text-xs font-medium text-brand-800 mb-1">Impacto en costo ($)</label><input type="number" step="1000" value={form.impact_cost} onChange={set('impact_cost')} className="input-field text-sm" /></div>
              <div><label className="block text-xs font-medium text-brand-800 mb-1">Impacto en plazo (días)</label><input type="number" step="1" value={form.impact_days} onChange={set('impact_days')} className="input-field text-sm" /></div>
              <div><label className="block text-xs font-medium text-brand-800 mb-1">Nuevo valor del contrato ($)</label><input type="number" step="1000" value={form.new_contract_value} onChange={set('new_contract_value')} className="input-field text-sm" placeholder="Opcional" /></div>
              <div><label className="block text-xs font-medium text-brand-800 mb-1">Nueva fecha de fin</label><input type="date" value={form.new_end_date} onChange={set('new_end_date')} className="input-field text-sm" /></div>
            </div>
          </fieldset>
          )}

          {isBudget && (
          <fieldset className="border border-surface-200 rounded-lg p-3">
            <legend className="text-xs font-semibold text-brand-800 px-1 flex items-center gap-1"><Layers className="w-3 h-3" /> Ítems del presupuesto ({rows.length})</legend>
            <p className="text-[10px] text-surface-400 mb-2">Agregue, modifique o retire partidas de cualquier fuente. Solo lo aquí indicado pasa a aprobación; al implementarse se aplica al presupuesto y genera la versión siguiente.</p>
            {!hasBaseline && (
              <div className="flex items-start gap-2 px-3 py-2 mb-2 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800">
                <AlertTriangle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
                <span>Sin línea base aprobada: los ajustes presupuestales requieren línea base (Planeación → Presupuesto).</span>
              </div>
            )}
            <div className="space-y-2">
              {rows.map(r => (
                <ItemRow key={r.key} row={r} lists={lists} loadingLists={loadingLists} calendar={calendar}
                  onChange={nr => setRows(rs => rs.map(x => x.key === r.key ? nr : x))}
                  onRemove={() => setRows(rs => rs.filter(x => x.key !== r.key))} />
              ))}
            </div>
            <div className="flex items-center justify-between mt-2">
              <button type="button" onClick={() => setRows(rs => [...rs, newRow()])} className="btn-ghost text-xs flex items-center gap-1"><Plus className="w-3.5 h-3.5" /> Agregar ítem</button>
              {rows.length > 0 && (
                <button type="button" onClick={() => runPreview(payloadJson)} disabled={previewing || loadingLists} className="btn-ghost text-xs flex items-center gap-1">
                  {previewing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Calculator className="w-3.5 h-3.5" />} Calcular
                </button>
              )}
            </div>
            {rows.length > 0 && (
              <div className="mt-3 pt-3 border-t border-surface-100">
                <p className="text-[10px] uppercase tracking-wide text-surface-400 mb-1">Vista previa</p>
                {payload.invalid > 0 && <p className="text-xs text-amber-700 mb-1">{payload.invalid} ítem(s) incompletos no se incluyen en la vista previa.</p>}
                {previewErr && <p className="text-xs text-red-600 flex items-center gap-1 mb-1"><AlertTriangle className="w-3 h-3" /> {previewErr}</p>}
                {preview ? <ItemsTable items={preview.items} budgetDelta={preview.budget_delta} compact />
                  : !previewErr && <p className="text-xs text-surface-400">{previewing ? 'Calculando...' : 'Complete los ítems para ver el antes / después.'}</p>}
              </div>
            )}
          </fieldset>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-brand-800 mb-1">Documento soporte</label>
              <select value={form.document_id} onChange={set('document_id')} className="input-field text-sm">
                <option value="">Ninguno</option>
                {documents.map(d => <option key={d.id} value={d.id}>{d.file_name || d.name || `Documento #${d.id}`}</option>)}
              </select>
            </div>
            <div><label className="block text-xs font-medium text-brand-800 mb-1">Notas</label><textarea value={form.notes} onChange={set('notes')} className="input-field text-sm min-h-[40px] resize-y" /></div>
          </div>

          {err && <div className="flex items-start gap-2 px-3 py-2 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700"><AlertTriangle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" /><span>{err}</span></div>}

          <div className="flex justify-end gap-3 pt-2">
            <button type="button" onClick={onClose} className="btn-ghost text-sm">Cancelar</button>
            <button type="submit" disabled={saving} className="btn-primary text-sm flex items-center gap-2">
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              {isEdit ? 'Guardar' : 'Registrar'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ─── Panel principal ─────────────────────────────────────────────────────────
export default function ChangesPanel({ projectId, perms = {}, onProjectChanged }) {
  const [items, setItems] = useState([]);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState(null); // { kind:'contractual'|'presupuestal', item|null }
  const [filter, setFilter] = useState('todos'); // todos | contractual | presupuestal
  const [showFicha, setShowFicha] = useState(false);
  const [reason, setReason] = useState(null); // { mode:'approve'|'reject', change }
  const [toast, setToast] = useState(null);
  const [error, setError] = useState(null);
  const [propagation, setPropagation] = useState(null); // { title, lines }
  const [expanded, setExpanded] = useState({});
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    try {
      const [lr, sr] = await Promise.all([changesAPI.list(projectId), changesAPI.summary(projectId)]);
      setItems(lr.data.data || []); setSummary(sr.data.data || null);
    } catch (e) { setError(e.response?.data?.error || 'No fue posible cargar los cambios'); } finally { setLoading(false); }
  }, [projectId]);

  useEffect(() => { setLoading(true); load(); }, [load]);
  const showToast = m => { setToast(m); setTimeout(() => setToast(null), 3500); };
  const apiError = (e, fallback) => setError(e.response?.data?.error || fallback);

  const isAdmin = Boolean(perms.isAdmin);
  const isGP = Boolean(perms.isGP);
  const isPMO = Boolean(perms.isPMO);
  const isCEO = Boolean(perms.isCEO);
  const canCreate = Boolean(perms.canCreate) || isAdmin;
  const hasBaseline = Boolean(summary?.budget?.baseline_version);

  const canEditChange = c => (isGP || isAdmin) && ['solicitado', 'en_revision', 'rechazado'].includes(c.status);
  const approveStep = c => c.status === 'solicitado' ? 1 : c.status === 'en_revision' ? 2 : 0;
  const canApproveChange = c => { const s = approveStep(c); return s === 1 ? (isPMO || isAdmin) : s === 2 ? (isCEO || isAdmin) : false; };
  const canRejectChange = c => (isPMO || isCEO || isAdmin) && ['solicitado', 'en_revision'].includes(c.status);
  const canImplementChange = c => (isGP || isAdmin) && c.status === 'aprobado';
  const canDeleteChange = c => (perms.canDelete || isAdmin) && !(c.status === 'implementado' && c.version_number);

  const del = async c => {
    const msg = c.status === 'implementado'
      ? `¿Eliminar "${c.title}"?\n\nEste cambio está implementado. Al eliminarlo se REVERTIRÁN los valores del contrato y presupuesto.`
      : `¿Eliminar "${c.title}"?`;
    if (!window.confirm(msg)) return;
    setBusyId(c.id); setError(null);
    try {
      await changesAPI.delete(projectId, c.id);
      showToast('Cambio eliminado' + (c.status === 'implementado' ? ' (valores revertidos)' : ''));
      await load();
      if (c.status === 'implementado' && onProjectChanged) onProjectChanged();
    } catch (e) { apiError(e, 'No fue posible eliminar el cambio'); } finally { setBusyId(null); }
  };

  const approve = async (c, comment) => {
    setError(null);
    await changesAPI.approve(projectId, c.id, comment || undefined);
    setReason(null);
    showToast(approveStep(c) === 1 ? 'Aprobado por Gerente de Programa (paso 1 de 2)' : 'Cambio aprobado (paso 2 de 2)');
    load();
  };

  const reject = async (c, reasonText) => {
    setError(null);
    await changesAPI.reject(projectId, c.id, reasonText);
    setReason(null);
    showToast('Cambio rechazado');
    load();
  };

  const implement = async c => {
    const cost = parseFloat(c.impact_cost) || 0;
    const days = parseInt(c.impact_days) || 0;
    const nItems = (c.items || []).length;
    let msg = `¿Implementar el cambio #${c.change_number} "${c.title}"?\n\nEsto aplicará:`;
    if (nItems) msg += `\n• ${nItems} ítem(s) al presupuesto (${fmtSigned(c.budget_delta)}) y creará una nueva versión`;
    if (cost) msg += '\n• Valor del contrato (' + fmtSigned(cost) + ')';
    if (days) msg += '\n• Fecha fin del proyecto (' + (days > 0 ? '+' : '') + days + ' días)';
    if (c.new_contract_value) msg += '\n• Nuevo valor del contrato: ' + fmtM(c.new_contract_value);
    if (c.new_end_date) msg += '\n• Nueva fecha de fin: ' + fmtDate(c.new_end_date);
    if (!nItems && !cost && !days && !c.new_contract_value && !c.new_end_date) msg += '\n• Solo el cambio de estado (sin impacto en presupuesto ni contrato)';
    if (!window.confirm(msg)) return;
    setBusyId(c.id); setError(null);
    try {
      const r = await changesAPI.implement(projectId, c.id);
      const lines = r.data?.propagation || [];
      showToast(r.data?.message || 'Cambio implementado');
      if (lines.length) setPropagation({ title: `Cambio #${c.change_number} implementado`, lines });
      await load();
      if (onProjectChanged) onProjectChanged();
    } catch (e) { apiError(e, 'No fue posible implementar el cambio'); } finally { setBusyId(null); }
  };

  const handleSaved = () => {
    const wasEdit = Boolean(modal?.item?.id);
    const label = KIND[modal?.kind]?.l || 'Cambio';
    setModal(null);
    showToast(wasEdit ? `${label} actualizado` : `${label} registrado`);
    load();
    if (onProjectChanged) onProjectChanged();
  };

  if (loading) return <div className="flex justify-center py-12"><div className="w-5 h-5 border-2 border-brand-200 border-t-brand-600 rounded-full animate-spin" /></div>;

  const hasImpact = summary && (parseFloat(summary.total_cost_impact) !== 0 || parseInt(summary.total_days_impact) !== 0);
  const bState = BUDGET_STATE[summary?.budget?.state] || null;
  const BIcon = bState?.I || Unlock;
  const totalDelta = parseFloat(summary?.total_budget_delta) || 0;
  const contractualChanges = items.filter(c => kindOf(c) === 'contractual');
  const visible = filter === 'todos' ? items : items.filter(c => kindOf(c) === filter);
  const counts = { todos: items.length, contractual: contractualChanges.length, presupuestal: items.length - contractualChanges.length };

  return (
    <div className="space-y-4">
      {toast && <div className="fixed top-4 right-4 z-[70] px-4 py-3 rounded-lg shadow-lg text-sm font-medium animate-slide-up bg-emerald-600 text-white">{toast}</div>}

      {error && (
        <div className="flex items-start gap-2 px-4 py-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
          <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" />
          <span className="flex-1">{error}</span>
          <button type="button" onClick={() => setError(null)}><X className="w-3.5 h-3.5 text-red-400" /></button>
        </div>
      )}

      {propagation && (
        <div className="px-4 py-3 bg-green-50 border border-green-200 rounded-lg text-xs text-green-800">
          <div className="flex items-start justify-between gap-2">
            <p className="font-semibold flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4 text-green-600" /> {propagation.title}</p>
            <button type="button" onClick={() => setPropagation(null)}><X className="w-3.5 h-3.5 text-green-500" /></button>
          </div>
          <ul className="mt-1.5 ml-5 list-disc space-y-0.5">{propagation.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
        </div>
      )}

      {/* Resumen */}
      {summary && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="p-3 bg-surface-50 rounded-lg"><p className="text-xs text-surface-400">Total cambios</p><p className="text-sm font-bold text-brand-700">{summary.total || 0}</p><p className="text-[10px] text-surface-400">{summary.contractual_changes || 0} contractuales · {summary.budget_adjustments || 0} presupuestales</p><p className="text-[10px] text-surface-400">{summary.pending || 0} pendientes · {summary.rejected || 0} rechazados</p></div>
          <div className="p-3 bg-surface-50 rounded-lg"><p className="text-xs text-surface-400">Aprobados</p><p className="text-sm font-bold text-emerald-600">{summary.approved || 0}</p></div>
          <div className="p-3 bg-surface-50 rounded-lg"><p className="text-xs text-surface-400">Impacto en costo</p><p className={`text-sm font-bold ${parseFloat(summary.total_cost_impact) > 0 ? 'text-amber-600' : 'text-surface-400'}`}>{fmtM(summary.total_cost_impact)}</p></div>
          <div className="p-3 bg-surface-50 rounded-lg"><p className="text-xs text-surface-400">Impacto en plazo</p><p className={`text-sm font-bold ${parseInt(summary.total_days_impact) > 0 ? 'text-amber-600' : 'text-surface-400'}`}>{summary.total_days_impact || 0} días</p></div>
          <div className="p-3 bg-surface-50 rounded-lg"><p className="text-xs text-surface-400">Presupuesto (implementados)</p><p className={`text-sm font-bold ${totalDelta > 0 ? 'text-red-600' : totalDelta < 0 ? 'text-emerald-600' : 'text-surface-400'}`}>{fmtSigned(totalDelta)}</p></div>
          <div className="p-3 bg-surface-50 rounded-lg">
            <p className="text-xs text-surface-400">Estado presupuesto</p>
            <p className={`text-sm font-bold flex items-center gap-1 ${bState?.t || 'text-surface-400'}`}><BIcon className="w-3.5 h-3.5" /> {bState?.l || 'Sin información'}</p>
            <p className="text-[10px] text-surface-400">{summary.budget?.current_version?.version_number ? `Versión vigente V${summary.budget.current_version.version_number}` : 'Sin versión vigente'}</p>
          </div>
        </div>
      )}

      {summary && !hasBaseline && (
        <div className="flex items-center gap-3 px-4 py-3 bg-amber-50 border border-amber-200 rounded-lg">
          <AlertTriangle className="w-4 h-4 text-amber-500 flex-shrink-0" />
          <p className="text-xs text-amber-800">Sin línea base aprobada: los ajustes presupuestales requieren línea base (Planeación → Presupuesto). Los cambios contractuales sí pueden registrarse.</p>
        </div>
      )}

      {/* Impacto en valor del contrato */}
      {hasImpact && summary.original_contract_value > 0 && (
        <div className="flex items-center gap-3 px-4 py-3 bg-amber-50 border border-amber-200 rounded-lg">
          <Zap className="w-4 h-4 text-amber-500 flex-shrink-0" />
          <div className="text-xs text-amber-800">
            <span className="font-medium">Valor original:</span> {fmtM(summary.original_contract_value)}
            <span className="mx-2">→</span>
            <span className="font-bold">Valor actual:</span> {fmtM(summary.current_contract_value)}
            <span className="ml-2 text-amber-600">({fmtSigned(summary.total_cost_impact)})</span>
          </div>
        </div>
      )}

      <div className="flex justify-between items-center gap-3 flex-wrap">
        <div className="flex items-center gap-1 bg-surface-50 rounded-lg p-0.5">
          {[['todos', 'Todos'], ['contractual', 'Contractuales'], ['presupuestal', 'Presupuestales']].map(([k, l]) => (
            <button key={k} type="button" onClick={() => setFilter(k)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${filter === k ? 'bg-white shadow-sm text-brand-800' : 'text-surface-500 hover:text-brand-700'}`}>
              {l} <span className="text-surface-400">({counts[k]})</span>
            </button>
          ))}
        </div>
        <div className="flex gap-2 flex-wrap">
          <button type="button" onClick={() => setShowFicha(true)} className="btn-ghost text-sm flex items-center gap-1.5" title="Línea base, versiones y ejecutado en columnas, con la misma estructura de cuentas">
            <LayoutGrid className="w-4 h-4" /> Ficha comité
          </button>
          {canCreate && (
          <>
            <button onClick={() => setModal({ kind:'contractual', item:null })} className="btn-primary text-sm flex items-center gap-1.5" title="Otrosí, adición, suspensión, reinicio o modificación de alcance">
              <FileText className="w-4 h-4" /> Cambio contractual
            </button>
            <button onClick={() => setModal({ kind:'presupuestal', item:null })} className="btn-ghost text-sm flex items-center gap-1.5" title="Agregar, modificar o retirar partidas del presupuesto">
              <Layers className="w-4 h-4" /> Ajuste presupuestal
            </button>
          </>
          )}
        </div>
      </div>

      {showFicha && <BudgetFichaModal projectId={projectId} onClose={() => setShowFicha(false)} />}

      {visible.length === 0 ? <p className="text-center py-8 text-surface-400 text-sm">{items.length === 0 ? 'Sin cambios registrados' : 'Sin cambios de esta clase'}</p> :
        <div className="space-y-2">{visible.map(c => {
          const s = CS[c.status] || CS.solicitado;
          const kind = kindOf(c);
          const K = KIND[kind];
          const sc = SCOPE[c.scope] || SCOPE.interno;
          const cost = parseFloat(c.impact_cost) || 0;
          const days = parseInt(c.impact_days) || 0;
          const bDelta = parseFloat(c.budget_delta) || 0;
          const nItems = (c.items || []).length;
          const open = Boolean(expanded[c.id]);
          const busy = busyId === c.id;
          const step = approveStep(c);
          return (
            <div key={c.id} className="bg-white border border-surface-100 rounded-lg p-4 hover:border-surface-200 transition-colors">
              <div className="flex items-start justify-between gap-3">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-1 flex-wrap">
                    <span className="font-mono text-xs text-brand-500 font-semibold">#{c.change_number}</span>
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium flex items-center gap-1 ${K.bg} ${K.t}`}><K.I className="w-3 h-3" /> {K.l}</span>
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${s.bg} ${s.t}`}>{s.l}</span>
                    {kind === 'contractual' && <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${sc.bg} ${sc.t}`}>{sc.l}</span>}
                    {kind === 'contractual' && <span className="text-[10px] text-surface-400">{CT_ALL[c.change_type] || c.change_type}</span>}
                    {kind === 'presupuestal' && c.related_change_number && (
                      <span className="text-[10px] text-surface-500 flex items-center gap-0.5" title={c.related_change_title || ''}><Link2 className="w-3 h-3" /> Vinculado al cambio #{c.related_change_number}</span>
                    )}
                    {c.status === 'implementado' && <CheckCircle2 className="w-3 h-3 text-green-500" />}
                    {c.status === 'implementado' && c.version_number && <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-brand-50 text-brand-700">Versión V{c.version_number}</span>}
                  </div>
                  <p className="text-sm font-medium text-brand-900">{c.title}</p>
                  <p className="text-xs text-surface-400 mt-0.5 line-clamp-2">{c.justification}</p>
                </div>
                <div className="flex flex-col items-end gap-1 flex-shrink-0">
                  {cost !== 0 && <span className={`flex items-center gap-0.5 text-xs font-semibold ${cost > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>{cost > 0 ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownRight className="w-3 h-3" />}{fmtM(Math.abs(cost))}</span>}
                  {days !== 0 && <span className="flex items-center gap-0.5 text-xs text-surface-400"><Clock className="w-3 h-3" />{days > 0 ? '+' : ''}{days} días</span>}
                  {c.new_contract_value && <span className="text-[10px] text-surface-400">Nuevo valor: {fmtM(c.new_contract_value)}</span>}
                  {c.new_end_date && <span className="text-[10px] text-surface-400">Nueva fecha fin: {fmtDate(c.new_end_date)}</span>}
                  {nItems > 0 && (
                    <span className={`text-xs font-semibold ${bDelta > 0 ? 'text-red-600' : bDelta < 0 ? 'text-emerald-600' : 'text-surface-400'}`} title="Impacto en presupuesto">
                      {fmtSigned(bDelta)} <span className="text-[10px] font-normal text-surface-400">· {nItems} ítem{nItems !== 1 ? 's' : ''}</span>
                    </span>
                  )}
                </div>
              </div>

              {/* Trazabilidad de aprobaciones */}
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-0.5 text-[10px] text-surface-500">
                <span>Solicitado {fmtDate(c.requested_date)}{c.created_by_name ? ` por ${c.created_by_name}` : ''}</span>
                {c.approved_pm_at && <span className="flex items-center gap-1"><CheckCircle2 className="w-3 h-3 text-amber-500" /> Gerente de Programa: {c.approved_pm_name || '—'} · {fmtDate(c.approved_pm_at, true)}</span>}
                {c.approved_dg_at && <span className="flex items-center gap-1"><CheckCircle2 className="w-3 h-3 text-emerald-500" /> Director General: {c.approved_dg_name || '—'} · {fmtDate(c.approved_dg_at, true)}</span>}
                {c.status === 'rechazado' && c.rejected_at && <span className="flex items-center gap-1 text-red-600"><ThumbsDown className="w-3 h-3" /> Rechazado por {c.rejected_by_name || '—'} · {fmtDate(c.rejected_at, true)}</span>}
              </div>
              {c.status === 'rechazado' && c.rejection_reason && (
                <p className="mt-1 text-xs text-red-700 bg-red-50 border border-red-100 rounded px-2 py-1"><span className="font-medium">Motivo:</span> {c.rejection_reason}</p>
              )}

              {/* Acciones */}
              <div className="flex items-center justify-between mt-2 pt-2 border-t border-surface-50 gap-2 flex-wrap">
                <button type="button" onClick={() => setExpanded(x => ({ ...x, [c.id]: !open }))} className="text-xs text-brand-600 hover:text-brand-800 flex items-center gap-1">
                  {open ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />} {open ? 'Ocultar detalle' : 'Ver detalle'}
                </button>
                <div className="flex gap-1 flex-wrap">
                  {canApproveChange(c) && (
                    <button type="button" disabled={busy} onClick={() => setReason({ mode:'approve', change:c })} className="px-2 py-1 rounded text-xs font-medium bg-emerald-50 text-emerald-700 hover:bg-emerald-100 flex items-center gap-1">
                      <ThumbsUp className="w-3 h-3" /> Aprobar {step === 1 ? '(Gerente de Programa)' : '(Director General)'}
                    </button>
                  )}
                  {canRejectChange(c) && (
                    <button type="button" disabled={busy} onClick={() => setReason({ mode:'reject', change:c })} className="px-2 py-1 rounded text-xs font-medium bg-red-50 text-red-700 hover:bg-red-100 flex items-center gap-1">
                      <ThumbsDown className="w-3 h-3" /> Rechazar
                    </button>
                  )}
                  {canImplementChange(c) && (
                    <button type="button" disabled={busy} onClick={() => implement(c)} className="px-2 py-1 rounded text-xs font-medium bg-brand-600 text-white hover:bg-brand-700 flex items-center gap-1">
                      {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <PlayCircle className="w-3 h-3" />} Implementar
                    </button>
                  )}
                  {canEditChange(c) && (
                    <button type="button" disabled={busy} onClick={() => setModal({ kind, item:c })} className="w-7 h-7 rounded hover:bg-surface-100 flex items-center justify-center" title="Editar"><Edit2 className="w-3.5 h-3.5 text-surface-500" /></button>
                  )}
                  {canDeleteChange(c) && (
                    <button type="button" disabled={busy} onClick={() => del(c)} className="w-7 h-7 rounded hover:bg-red-50 flex items-center justify-center" title="Eliminar">
                      {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin text-red-400" /> : <Trash2 className="w-3.5 h-3.5 text-red-400" />}
                    </button>
                  )}
                </div>
              </div>

              {open && (
                <div className="mt-3 pt-3 border-t border-surface-100 space-y-2">
                  {c.notes && <p className="text-xs text-surface-500"><span className="font-medium text-surface-600">Notas:</span> {c.notes}</p>}
                  <ItemsTable items={c.items} budgetDelta={nItems > 0 ? c.budget_delta : null} />
                </div>
              )}
            </div>
          );
        })}</div>}

      {modal && (
        <ChangeModal key={`${modal.kind}-${modal.item?.id || 'new'}`} item={modal.item} kind={modal.kind} projectId={projectId} hasBaseline={hasBaseline}
          contractualChanges={contractualChanges.filter(c => c.status !== 'rechazado')}
          onClose={() => setModal(null)} onSaved={handleSaved} />
      )}

      {reason?.mode === 'approve' && (
        <ReasonModal
          title={`Aprobar cambio #${reason.change.change_number}`}
          hint={approveStep(reason.change) === 1 ? 'Paso 1 de 2: aprobación del Gerente de Programa. Después requerirá la aprobación del Director General.' : 'Paso 2 de 2: aprobación del Director General. El cambio quedará aprobado y listo para implementar.'}
          label="Comentario (opcional)" required={false} confirmLabel="Aprobar"
          onClose={() => setReason(null)} onConfirm={text => approve(reason.change, text)} />
      )}
      {reason?.mode === 'reject' && (
        <ReasonModal
          title={`Rechazar cambio #${reason.change.change_number}`}
          hint="El solicitante podrá editar el cambio y volver a enviarlo a aprobación."
          label="Motivo del rechazo" required confirmLabel="Rechazar" confirmClass="btn-primary bg-red-600 hover:bg-red-700 border-red-600"
          onClose={() => setReason(null)} onConfirm={text => reject(reason.change, text)} />
      )}
    </div>
  );
}
