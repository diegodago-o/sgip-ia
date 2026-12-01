import React, { useState, useEffect, useCallback } from 'react';
import { budgetAPI, exportsAPI } from '../../services/api';
import {
  Plus, Trash2, Edit2, Save, Loader2, X, DollarSign, Users, Briefcase,
  Building, Car, Settings, AlertCircle, CheckCircle2, BarChart3, ChevronDown, Download, RefreshCw,
  Lock, History, Send, GitCompare, XCircle, ClipboardCheck, ArrowLeft, LayoutGrid,
} from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import BudgetFichaModal from './BudgetFichaModal';
import MonthlyMatrix from './MonthlyMatrix';
import { monthName, monthRange, monthOptions } from '../../utils/months';

// Lista desplegable de meses del proyecto ("1 · Ago 2025"). allowEmpty: opción vacía (p. ej. mes fin = último mes).
function MonthSelect({ value, onChange, startDate, projectMonths, allowEmpty = false, emptyLabel = '—', className = 'input-field', disabled = false }) {
  return (
    <select value={value ?? ''} onChange={e => onChange(e.target.value)} className={className} disabled={disabled}>
      {allowEmpty && <option value="">{emptyLabel}</option>}
      {monthOptions(startDate, projectMonths).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}
// "Mes 1 a 12 · Ago 2025 – Jul 2026"
const rangeText = (startDate, a, b) => { const na = monthName(startDate, a); return `Mes ${a} a ${b}${na ? ` · ${monthRange(startDate, a, b)}` : ''}`; };

function fm(v) { return v != null ? new Intl.NumberFormat('es-CO',{style:'currency',currency:'COP',maximumFractionDigits:0}).format(v) : '$0'; }
const fd = x => x ? new Date(x).toLocaleDateString('es-CO', { day:'2-digit', month:'short', year:'numeric' }) : '—';
const fdt = x => x ? new Date(x).toLocaleDateString('es-CO', { day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' }) : '—';

// Si el backend rechazó la escritura por línea base (409 BUDGET_LOCKED) devuelve el mensaje; si no, null.
const lockedError = e => (e?.response?.status === 409 && e?.response?.data?.code === 'BUDGET_LOCKED') ? (e.response.data.error || 'El presupuesto tiene línea base y no se puede modificar') : null;

function LockedNote() {
  return (
    <div className="flex items-center gap-2 px-3 py-2 mb-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800">
      <Lock className="w-3.5 h-3.5 flex-shrink-0"/> Presupuesto con línea base: modifíquelo con un Ajuste presupuestal (Ejecución → Cambios).
    </div>
  );
}

const EXP_CATS = [
  { key:'arriendo_equipos', label:'Arriendo y Equipos', icon:'🏢' },
  { key:'gastos_legales', label:'Seguros (5130)', icon:'🛡️' },
  { key:'servicios_publicos', label:'Servicios Públicos', icon:'💡' },
  { key:'legales', label:'Gastos Legales (5140)', icon:'⚖️' },
  { key:'mantenimiento', label:'Mantenimiento y Reparaciones (5145)', icon:'🔧' },
  { key:'adecuacion', label:'Adecuación e Instalación (5150)', icon:'🏗️' },
  { key:'gastos_viaje', label:'Gastos de Viaje', icon:'✈️' },
  { key:'activos_fijos', label:'Activos Fijos', icon:'🖥️' },
  { key:'otros', label:'Otros Gastos', icon:'📦' },
];
const EXP_CAT_MAP = Object.fromEntries(EXP_CATS.map(c=>[c.key,c]));

const ARL_LEVELS = [{v:'I',l:'I - 0.522%',p:0.522},{v:'II',l:'II - 1.044%',p:1.044},{v:'III',l:'III - 2.436%',p:2.436},{v:'IV',l:'IV - 4.350%',p:4.350},{v:'V',l:'V - 6.960%',p:6.960},{v:'NA',l:'N/A - sin ARL (valor neto)',p:0}];
const arlLabel = item => item.arl_nivel === 'NA' ? 'N/A (neto)' : `${item.arl_nivel} (${item.arl_pct}%)`;

const SUB_TABS = [
  { id:'resultado', label:'Estado de Resultados', icon: BarChart3 },
  { id:'ingresos', label:'Ingresos', icon: DollarSign },
  { id:'payroll', label:'Nómina', icon: Users },
  { id:'contractors', label:'Honorarios', icon: Briefcase },
  { id:'expenses', label:'Gastos Oper.', icon: Building },
  { id:'puc', label:'Cuentas PUC', icon: Settings },
  { id:'monthly', label:'Flujo mensual', icon: LayoutGrid },
];

// ═══ Reusable inline editor ═══
function InlineField({ value, onChange, type='text', placeholder='', className='' }) {
  return <input type={type} value={value ?? ''} onChange={e=>onChange(e.target.value)} placeholder={placeholder}
    className={`px-2 py-1 text-sm border border-surface-200 rounded bg-white focus:border-brand-400 focus:ring-1 focus:ring-brand-200 ${className}`} />;
}

// ═══ INCOME TAB ═══
function IncomeTab({ projectId, projectMonths = 12, startDate = null, onUpdate, locked = false }) {
  const [schedule, setSchedule] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showGenerate, setShowGenerate] = useState(false);
  const [genType, setGenType] = useState('mensual');
  const [genVal, setGenVal] = useState('');
  const [genAplicaIva, setGenAplicaIva] = useState(true);
  const [genRetefuente, setGenRetefuente] = useState('');
  const [genReteica, setGenReteica] = useState('');
  const [genReteiva, setGenReteiva] = useState('');
  const [genGmf, setGenGmf] = useState('');
  const [genEstampillas, setGenEstampillas] = useState('');
  const [addingSched, setAddingSched] = useState(false);
  const [newSched, setNewSched] = useState({ tipo_pago:'hito', mes:'', descripcion:'', valor_sin_iva:'', aplica_iva: true, retefuente_pct:'', reteica_pct:'', reteiva_pct:'', gmf_pct:'' });
  const [editSchedId, setEditSchedId] = useState(null);
  const [editSchedData, setEditSchedData] = useState({});

  const load = useCallback(async () => {
    try {
      const [sched] = await Promise.all([budgetAPI.incomeScheduleList(projectId)]);
      setSchedule(sched.data.data || []);
    } catch {} finally { setLoading(false); }
  }, [projectId]);
  useEffect(()=>{load();},[load]);

  const handleGenerate = async () => { if (!genVal) return; try { await budgetAPI.incomeScheduleGenerate(projectId, { tipo_pago: genType, valor_mensual_sin_iva: parseFloat(genVal)||0, aplica_iva: genAplicaIva, retefuente_pct: parseFloat(genRetefuente)||0, reteica_pct: parseFloat(genReteica)||0, reteiva_pct: parseFloat(genReteiva)||0, gmf_pct: parseFloat(genGmf)||0, estampillas_pct: parseFloat(genEstampillas)||0 }); setShowGenerate(false); load(); } catch(e) { alert(e.response?.data?.error||'Error'); } };
  const handleAddSched = async () => { if (!newSched.valor_sin_iva) return; try { await budgetAPI.incomeScheduleAdd(projectId, newSched); setNewSched({ tipo_pago:'hito', mes:'', descripcion:'', valor_sin_iva:'' }); setAddingSched(false); load(); } catch(e) { alert(e.response?.data?.error||'Error'); } };
  const handleSaveSched = async (id) => { try { await budgetAPI.incomeScheduleUpdate(projectId, id, { ...editSchedData, valor_sin_iva: parseFloat(editSchedData.valor_sin_iva)||0, aplica_iva: editSchedData.aplica_iva !== false }); setEditSchedId(null); load(); } catch(e) { alert(e.response?.data?.error||'Error al guardar'); } };
  const handleDeleteSched = async (id) => { try { await budgetAPI.incomeScheduleDelete(projectId, id); load(); } catch(e) { alert(e.response?.data?.error||'Error al eliminar'); } };

  if (loading) return <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-brand-500" /></div>;

  const schedTotal = schedule.reduce((s,r)=>s+parseFloat(r.valor_sin_iva||0),0);
  const schedIva = schedule.reduce((s,r)=>s+parseFloat(r.valor_iva||0),0);

  return (
    <div className="space-y-6">
      {/* Flujo de Ingresos */}
      <div>
        {locked && <LockedNote/>}
        <div className="flex items-center justify-between mb-2">
          <div>
            <h4 className="text-sm font-bold text-brand-900">Flujo de Ingresos (Forma de Pago)</h4>
            <p className="text-xs text-surface-400">Defina cómo se recibirán los pagos durante la ejecución. El IVA (19%) es opcional por pago.</p>
          </div>
          {!locked && (
            <div className="flex gap-2">
              <button onClick={()=>setShowGenerate(!showGenerate)} className="text-xs px-2 py-1 rounded bg-blue-100 text-blue-700 hover:bg-blue-200 flex items-center gap-1"><Settings className="w-3 h-3"/> Generar flujo</button>
              <button onClick={()=>setAddingSched(!addingSched)} className="text-xs px-2 py-1 rounded bg-emerald-100 text-emerald-700 hover:bg-emerald-200 flex items-center gap-1"><Plus className="w-3 h-3"/> Agregar pago</button>
            </div>
          )}
        </div>

        {/* Generate form */}
        {showGenerate && (
          <div className="bg-blue-50 rounded-lg p-4 mb-3 space-y-3 border border-blue-200">
            <p className="text-xs font-bold text-blue-800">Generar flujo de ingresos</p>
            <div className="flex items-end gap-3 flex-wrap">
              <div>
                <label className="text-[10px] text-blue-700 font-semibold block mb-1">Tipo de pago</label>
                <select value={genType} onChange={e=>setGenType(e.target.value)} className="input-field text-xs">
                  <option value="mensual">Mensual (mismo valor cada mes)</option>
                  <option value="unico">Pago único al final</option>
                </select>
              </div>
              <div>
                <label className="text-[10px] text-blue-700 font-semibold block mb-1">{genType==='mensual' ? 'Valor mensual sin IVA' : 'Valor total sin IVA'}</label>
                <input type="number" value={genVal} onChange={e=>setGenVal(e.target.value)} className="input-field text-xs w-40 text-right" placeholder="0"/>
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[10px] text-blue-700 font-semibold">Aplica IVA (19%)</label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={genAplicaIva} onChange={e=>setGenAplicaIva(e.target.checked)} className="w-4 h-4 accent-blue-600 rounded"/>
                  <span className="text-xs text-blue-800">{genAplicaIva ? 'Sí' : 'No'}</span>
                </label>
              </div>
            </div>
            {/* Tax rates */}
            <div className="bg-amber-50 rounded-lg p-3 border border-amber-200">
              <p className="text-[10px] font-bold text-amber-800 mb-2">Tasas de retención (se guardan en cada pago del flujo)</p>
              <div className="grid grid-cols-4 gap-2">
                <div>
                  <label className="text-[10px] text-amber-700 font-semibold block mb-1">RETEFUENTE %</label>
                  <input type="number" min="0" max="100" step="0.01" value={genRetefuente} onChange={e=>setGenRetefuente(e.target.value)} className="input-field text-xs text-right" placeholder="3.5"/>
                </div>
                <div>
                  <label className="text-[10px] text-amber-700 font-semibold block mb-1">RETEICA %</label>
                  <input type="number" min="0" max="100" step="0.001" value={genReteica} onChange={e=>setGenReteica(e.target.value)} className="input-field text-xs text-right" placeholder="0.8"/>
                </div>
                <div>
                  <label className="text-[10px] text-amber-700 font-semibold block mb-1">RETEIVA %</label>
                  <input type="number" min="0" max="100" step="0.01" value={genReteiva} onChange={e=>setGenReteiva(e.target.value)} className="input-field text-xs text-right" placeholder="15"/>
                  <p className="text-[9px] text-amber-500 mt-0.5">% del IVA</p>
                </div>
                <div>
                  <label className="text-[10px] text-amber-700 font-semibold block mb-1">GMF ‰</label>
                  <input type="number" min="0" max="1" step="0.001" value={genGmf} onChange={e=>setGenGmf(e.target.value)} className="input-field text-xs text-right" placeholder="0.4"/>
                  <p className="text-[9px] text-amber-500 mt-0.5">% del ingreso sin IVA · gasto 5305</p>
                </div>
                <div>
                  <label className="text-[10px] text-amber-700 font-semibold block mb-1">ESTAMPILLAS %</label>
                  <input type="number" min="0" max="100" step="0.001" value={genEstampillas} onChange={e=>setGenEstampillas(e.target.value)} className="input-field text-xs text-right" placeholder="0"/>
                  <p className="text-[9px] text-amber-500 mt-0.5">% del ingreso sin IVA · gasto 5195</p>
                </div>
              </div>
            </div>
            {parseFloat(genVal) > 0 && (
              <div className="text-[10px] text-blue-700 font-mono bg-blue-100 rounded px-2 py-1">
                {genAplicaIva
                  ? <>Sin IVA: <b>{(parseFloat(genVal)||0).toLocaleString('es-CO',{style:'currency',currency:'COP',maximumFractionDigits:0})}</b> → Con IVA: <b>{((parseFloat(genVal)||0)*1.19).toLocaleString('es-CO',{style:'currency',currency:'COP',maximumFractionDigits:0})}</b></>
                  : <>Total: <b>{(parseFloat(genVal)||0).toLocaleString('es-CO',{style:'currency',currency:'COP',maximumFractionDigits:0})}</b> (sin IVA)</>
                }
              </div>
            )}
            <div className="flex gap-2">
              <button onClick={handleGenerate} className="btn-primary text-xs">Generar</button>
              <button onClick={()=>setShowGenerate(false)} className="text-xs text-surface-400 hover:text-surface-600">Cancelar</button>
            </div>
          </div>
        )}

        {/* Add payment — modal */}
        {addingSched && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm" onClick={()=>setAddingSched(false)}>
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg mx-4 overflow-hidden" onClick={e=>e.stopPropagation()}>
              {/* Header */}
              <div className="flex items-center justify-between px-6 py-4 border-b border-surface-100 bg-emerald-50">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-emerald-100 flex items-center justify-center">
                    <Plus className="w-4 h-4 text-emerald-600"/>
                  </div>
                  <h3 className="text-sm font-bold text-emerald-900">Agregar pago al flujo</h3>
                </div>
                <button onClick={()=>setAddingSched(false)} className="text-surface-400 hover:text-surface-600 transition-colors"><X className="w-4 h-4"/></button>
              </div>
              {/* Body */}
              <div className="px-6 py-5 space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-brand-800 mb-1.5">Tipo de pago</label>
                    <select value={newSched.tipo_pago} onChange={e=>setNewSched(d=>({...d,tipo_pago:e.target.value}))} className="input-field text-sm w-full">
                      <option value="mensual">Mensual</option>
                      <option value="hito">Hito / Entregable</option>
                      <option value="unico">Pago único</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-brand-800 mb-1.5">Mes</label>
                    <MonthSelect value={newSched.mes} onChange={v=>setNewSched(d=>({...d,mes:v}))} startDate={startDate} projectMonths={projectMonths} allowEmpty emptyLabel="Sin mes" className="input-field text-sm w-full"/>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-brand-800 mb-1.5">Descripción</label>
                  <input value={newSched.descripcion} onChange={e=>setNewSched(d=>({...d,descripcion:e.target.value}))} className="input-field text-sm w-full" placeholder="Ej: Entrega fase 1 — Hito de inicio"/>
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-semibold text-brand-800">Valor sin IVA</label>
                    <label className="flex items-center gap-1.5 cursor-pointer select-none">
                      <input type="checkbox" checked={newSched.aplica_iva} onChange={e=>setNewSched(d=>({...d,aplica_iva:e.target.checked}))} className="w-3.5 h-3.5 accent-emerald-600 rounded"/>
                      <span className="text-[11px] text-surface-500 font-medium">Aplica IVA 19%</span>
                    </label>
                  </div>
                  <input type="number" value={newSched.valor_sin_iva} onChange={e=>setNewSched(d=>({...d,valor_sin_iva:e.target.value}))} className="input-field text-sm w-full text-right font-mono" step="1" placeholder="0"/>
                  {parseFloat(newSched.valor_sin_iva) > 0 && (
                    <div className="mt-2 flex gap-3 text-xs text-surface-500 justify-end font-mono">
                      {newSched.aplica_iva ? (
                        <>
                          <span>IVA 19%: <b className="text-surface-700">{fm((parseFloat(newSched.valor_sin_iva)||0)*0.19)}</b></span>
                          <span className="text-brand-600 font-semibold">Con IVA: {fm((parseFloat(newSched.valor_sin_iva)||0)*1.19)}</span>
                        </>
                      ) : (
                        <span className="text-amber-600 font-medium">Sin IVA — Total: {fm(parseFloat(newSched.valor_sin_iva)||0)}</span>
                      )}
                    </div>
                  )}
                </div>
              </div>
              {/* Tax rates */}
              <div className="bg-amber-50 rounded-lg p-3 border border-amber-200">
                <p className="text-[10px] font-bold text-amber-800 mb-2">Tasas de retención</p>
                <div className="grid grid-cols-4 gap-2">
                  <div><label className="text-[10px] text-amber-700 font-semibold block mb-1">RETEFUENTE %</label><input type="number" min="0" max="100" step="0.01" value={newSched.retefuente_pct} onChange={e=>setNewSched(d=>({...d,retefuente_pct:e.target.value}))} className="input-field text-xs text-right" placeholder="3.5"/></div>
                  <div><label className="text-[10px] text-amber-700 font-semibold block mb-1">RETEICA %</label><input type="number" min="0" max="100" step="0.001" value={newSched.reteica_pct} onChange={e=>setNewSched(d=>({...d,reteica_pct:e.target.value}))} className="input-field text-xs text-right" placeholder="0.8"/></div>
                  <div><label className="text-[10px] text-amber-700 font-semibold block mb-1">RETEIVA %</label><input type="number" min="0" max="100" step="0.01" value={newSched.reteiva_pct} onChange={e=>setNewSched(d=>({...d,reteiva_pct:e.target.value}))} className="input-field text-xs text-right" placeholder="15"/><p className="text-[9px] text-amber-500 mt-0.5">% del IVA</p></div>
                  <div><label className="text-[10px] text-amber-700 font-semibold block mb-1">GMF ‰</label><input type="number" min="0" max="1" step="0.001" value={newSched.gmf_pct} onChange={e=>setNewSched(d=>({...d,gmf_pct:e.target.value}))} className="input-field text-xs text-right" placeholder="0.4"/><p className="text-[9px] text-amber-500 mt-0.5">% sin IVA · 5305</p></div>
                  <div><label className="text-[10px] text-amber-700 font-semibold block mb-1">ESTAMPILLAS %</label><input type="number" min="0" max="100" step="0.001" value={newSched.estampillas_pct||''} onChange={e=>setNewSched(d=>({...d,estampillas_pct:e.target.value}))} className="input-field text-xs text-right" placeholder="0"/><p className="text-[9px] text-amber-500 mt-0.5">% sin IVA · 5195</p></div>
                </div>
              </div>
              {/* Footer */}
              <div className="flex justify-end gap-3 px-6 py-4 border-t border-surface-100 bg-surface-50">
                <button onClick={()=>setAddingSched(false)} className="px-4 py-2 text-sm font-medium text-surface-600 hover:text-surface-800 bg-white hover:bg-surface-100 rounded-lg border border-surface-200 transition-colors">
                  Cancelar
                </button>
                <button onClick={handleAddSched} className="flex items-center gap-1.5 px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-lg shadow-sm transition-colors">
                  <Plus className="w-4 h-4"/> Agregar pago
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Schedule table */}
        {schedule.length > 0 ? (
          <div className="bg-white rounded-xl border border-surface-100 overflow-hidden">
            <table className="w-full text-sm">
              <thead><tr className="bg-surface-50 text-[10px] font-semibold text-surface-400 uppercase">
                <th className="px-3 py-2 text-left">Tipo</th><th className="px-3 py-2 text-center w-24">Mes</th><th className="px-3 py-2 text-left">Descripción</th>
                <th className="px-3 py-2 text-right">Sin IVA</th><th className="px-3 py-2 text-right">IVA</th><th className="px-3 py-2 text-right">Con IVA</th>
                <th className="px-3 py-2 text-right text-amber-500">RF%</th><th className="px-3 py-2 text-right text-amber-500">ICA%</th>
                <th className="px-3 py-2 text-center w-20">Estado</th><th className="w-12"></th>
              </tr></thead>
              <tbody>
                {schedule.map((s, idx) => editSchedId === s.id ? (
                  <tr key={s.id} className="border-y-2 border-brand-200">
                    <td colSpan={8} className="p-0">
                      <div className="bg-brand-50 px-5 py-4 space-y-3">
                        {/* Fila 1: Tipo · Mes · Descripción */}
                        <div className="grid grid-cols-8 gap-3">
                          <div className="col-span-2">
                            <label className="block text-[10px] font-semibold text-brand-600 uppercase tracking-wide mb-1">Tipo de pago</label>
                            <select value={editSchedData.tipo_pago} onChange={e=>setEditSchedData(d=>({...d,tipo_pago:e.target.value}))} className="input-field text-sm w-full">
                              <option value="mensual">Mensual</option>
                              <option value="hito">Hito / Entregable</option>
                              <option value="unico">Pago único</option>
                            </select>
                          </div>
                          <div className="col-span-2">
                            <label className="block text-[10px] font-semibold text-brand-600 uppercase tracking-wide mb-1">Mes</label>
                            <MonthSelect value={editSchedData.mes||''} onChange={v=>setEditSchedData(d=>({...d,mes:v}))} startDate={startDate} projectMonths={projectMonths} allowEmpty emptyLabel="Sin mes" className="input-field text-sm w-full"/>
                          </div>
                          <div className="col-span-4">
                            <label className="block text-[10px] font-semibold text-brand-600 uppercase tracking-wide mb-1">Descripción</label>
                            <input value={editSchedData.descripcion||''} onChange={e=>setEditSchedData(d=>({...d,descripcion:e.target.value}))} className="input-field text-sm w-full" placeholder="Ej: Pago mensual — Mes 1"/>
                          </div>
                        </div>
                        {/* Fila 2: Valores · Estado */}
                        <div className="grid grid-cols-4 gap-3">
                          <div>
                            <label className="block text-[10px] font-semibold text-brand-600 uppercase tracking-wide mb-1">Valor sin IVA</label>
                            <input type="number" value={editSchedData.valor_sin_iva} onChange={e=>setEditSchedData(d=>({...d,valor_sin_iva:e.target.value}))} className="input-field text-sm w-full text-right font-mono" step="1" placeholder="0"/>
                          </div>
                          <div>
                            <div className="flex items-center justify-between mb-1">
                              <label className="text-[10px] font-semibold text-surface-400 uppercase tracking-wide">IVA</label>
                              <label className="flex items-center gap-1 cursor-pointer">
                                <input type="checkbox" checked={editSchedData.aplica_iva !== false} onChange={e=>setEditSchedData(d=>({...d,aplica_iva:e.target.checked}))} className="w-3 h-3 accent-brand-600"/>
                                <span className="text-[10px] text-surface-500">19%</span>
                              </label>
                            </div>
                            <div className="input-field text-sm w-full text-right font-mono bg-surface-50 text-surface-500 cursor-default select-none">
                              {editSchedData.aplica_iva !== false ? fm((parseFloat(editSchedData.valor_sin_iva)||0)*0.19) : fm(0)}
                            </div>
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold text-brand-600 uppercase tracking-wide mb-1">Con IVA</label>
                            <div className="input-field text-sm w-full text-right font-mono font-semibold text-brand-700 bg-brand-50 cursor-default select-none">
                              {editSchedData.aplica_iva !== false ? fm((parseFloat(editSchedData.valor_sin_iva)||0)*1.19) : fm(parseFloat(editSchedData.valor_sin_iva)||0)}
                            </div>
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold text-brand-600 uppercase tracking-wide mb-1">Estado</label>
                            <select value={editSchedData.estado} onChange={e=>setEditSchedData(d=>({...d,estado:e.target.value}))} className="input-field text-sm w-full">
                              <option value="pendiente">Pendiente</option>
                              <option value="facturado">Facturado</option>
                              <option value="pagado">Pagado</option>
                            </select>
                          </div>
                        </div>
                        {/* Fila 3: Tasas de retención */}
                        <div className="bg-amber-50 rounded-lg p-2 border border-amber-200">
                          <p className="text-[9px] font-bold text-amber-700 uppercase tracking-wide mb-2">Tasas de retención</p>
                          <div className="grid grid-cols-4 gap-2">
                            <div><label className="block text-[9px] text-amber-600 mb-0.5">RETEFUENTE %</label><input type="number" min="0" max="100" step="0.01" value={editSchedData.retefuente_pct||''} onChange={e=>setEditSchedData(d=>({...d,retefuente_pct:e.target.value}))} className="input-field text-xs text-right" placeholder="0"/></div>
                            <div><label className="block text-[9px] text-amber-600 mb-0.5">RETEICA %</label><input type="number" min="0" max="100" step="0.001" value={editSchedData.reteica_pct||''} onChange={e=>setEditSchedData(d=>({...d,reteica_pct:e.target.value}))} className="input-field text-xs text-right" placeholder="0"/></div>
                            <div><label className="block text-[9px] text-amber-600 mb-0.5">RETEIVA % <span className="text-amber-400">(del IVA)</span></label><input type="number" min="0" max="100" step="0.01" value={editSchedData.reteiva_pct||''} onChange={e=>setEditSchedData(d=>({...d,reteiva_pct:e.target.value}))} className="input-field text-xs text-right" placeholder="0"/></div>
                            <div><label className="block text-[9px] text-amber-600 mb-0.5">GMF ‰ <span className="text-amber-400">(sin IVA · 5305)</span></label><input type="number" min="0" max="1" step="0.001" value={editSchedData.gmf_pct||''} onChange={e=>setEditSchedData(d=>({...d,gmf_pct:e.target.value}))} className="input-field text-xs text-right" placeholder="0"/></div>
                            <div><label className="block text-[9px] text-amber-600 mb-0.5">ESTAMPILLAS % <span className="text-amber-400">(sin IVA · 5195)</span></label><input type="number" min="0" max="100" step="0.001" value={editSchedData.estampillas_pct||''} onChange={e=>setEditSchedData(d=>({...d,estampillas_pct:e.target.value}))} className="input-field text-xs text-right" placeholder="0"/></div>
                          </div>
                        </div>
                        {/* Fila 4: Botones alineados a la derecha */}
                        <div className="flex justify-end gap-2 pt-1">
                          <button onClick={()=>setEditSchedId(null)} className="px-4 py-2 text-xs font-medium text-surface-600 hover:text-surface-800 bg-white hover:bg-surface-50 rounded-lg border border-surface-200 transition-colors">
                            Cancelar
                          </button>
                          <button onClick={()=>handleSaveSched(s.id)} className="flex items-center gap-1.5 px-5 py-2 bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold rounded-lg shadow-sm transition-colors">
                            <Save className="w-3.5 h-3.5"/> Guardar
                          </button>
                        </div>
                      </div>
                    </td>
                  </tr>
                ) : (
                  <tr key={s.id} className={`group border-b border-surface-50 hover:bg-surface-50 ${locked?'':'cursor-pointer'} ${idx%2===1?'bg-surface-50/30':''}`}
                    onClick={()=>{if(locked)return;setEditSchedId(s.id);setEditSchedData({tipo_pago:s.tipo_pago,mes:s.mes,descripcion:s.descripcion||'',valor_sin_iva:parseFloat(s.valor_sin_iva)||0,estado:s.estado||'pendiente',aplica_iva:parseFloat(s.valor_iva||0)>0,retefuente_pct:s.retefuente_pct||0,reteica_pct:s.reteica_pct||0,reteiva_pct:s.reteiva_pct||0,gmf_pct:s.gmf_pct||0,estampillas_pct:s.estampillas_pct||0});}}>
                    <td className="px-3 py-2"><span className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${s.tipo_pago==='mensual'?'bg-blue-100 text-blue-700':s.tipo_pago==='hito'?'bg-amber-100 text-amber-700':'bg-purple-100 text-purple-700'}`}>{s.tipo_pago==='mensual'?'Mensual':s.tipo_pago==='hito'?'Hito':'Único'}</span></td>
                    <td className="px-3 py-2 text-center whitespace-nowrap">
                      {s.mes ? <><span className="font-mono text-xs text-surface-700">{s.mes}</span>{monthName(startDate, s.mes) && <span className="block text-[10px] text-brand-600 font-medium">{monthName(startDate, s.mes)}</span>}</> : <span className="text-xs text-surface-400">—</span>}
                    </td>
                    <td className="px-3 py-2 text-surface-700 text-xs">{s.descripcion||(s.mes ? `Pago ${monthName(startDate, s.mes) || 'mes ' + s.mes}` : 'Pago')}</td>
                    <td className="px-3 py-2 text-right font-mono text-xs">{fm(s.valor_sin_iva)}</td>
                    <td className="px-3 py-2 text-right font-mono text-xs text-surface-400">{fm(s.valor_iva)}</td>
                    <td className="px-3 py-2 text-right font-mono text-xs font-semibold text-brand-700">{fm(s.valor_con_iva)}</td>
                    <td className="px-3 py-2 text-right font-mono text-[10px] text-amber-600">{parseFloat(s.retefuente_pct||0)>0?`${parseFloat(s.retefuente_pct)}%`:'—'}</td>
                    <td className="px-3 py-2 text-right font-mono text-[10px] text-amber-600">{parseFloat(s.reteica_pct||0)>0?`${parseFloat(s.reteica_pct)}%`:'—'}</td>
                    <td className="px-3 py-2 text-center">
                      <span className={`text-[10px] px-1.5 py-0.5 rounded ${s.estado==='pagado'?'bg-emerald-100 text-emerald-700':s.estado==='facturado'?'bg-blue-100 text-blue-700':'bg-surface-100 text-surface-500'}`}>
                        {s.estado==='pagado'?'✅ Pagado':s.estado==='facturado'?'🔗 Facturado':'Pendiente'}
                      </span>
                    </td>
                    <td className="px-1" onClick={e=>e.stopPropagation()}>{!locked && <button onClick={()=>handleDeleteSched(s.id)} className="w-5 h-5 rounded hover:bg-red-50 flex items-center justify-center opacity-0 group-hover:opacity-100"><Trash2 className="w-3 h-3 text-red-400"/></button>}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr className="bg-surface-100 font-bold text-xs border-t-2 border-surface-200">
                <td colSpan={3} className="px-3 py-2 text-brand-800">TOTAL FLUJO ({schedule.length} pagos)</td>
                <td className="px-3 py-2 text-right font-mono">{fm(schedTotal)}</td>
                <td className="px-3 py-2 text-right font-mono text-surface-500">{fm(schedIva)}</td>
                <td className="px-3 py-2 text-right font-mono text-brand-700">{fm(schedTotal + schedIva)}</td>
                <td colSpan={4}></td>
              </tr></tfoot>
            </table>
          </div>
        ) : (
          <div className="text-center py-6 bg-surface-50 rounded-xl border border-dashed border-surface-200">
            <p className="text-sm text-surface-400 mb-2">No hay flujo de ingresos definido</p>
            {!locked && <p className="text-xs text-surface-300">Use "Generar flujo" para crear pagos mensuales automáticos o "Agregar pago" para hitos individuales</p>}
          </div>
        )}
      </div>
    </div>
  );
}

// ═══ PAYROLL TAB ═══
// Regla de exoneración (art. 114-1 E.T.): salario < 10 SMMLV → la empresa no paga ICBF, SENA ni salud.
// Misma regla que backend/src/services/payrollParams.js; pp = parámetros vigentes { smmlv, aux_transporte, tope_exoneracion, tope_aux_transporte }.
const PARAF_FULL = { pct_icbf: 3.0, pct_sena: 2.0, pct_salud: 8.5 };
// 8,333333 = 1/12 (prima, cesantías) y 4,166667 = 15/360 (vacaciones): fracción exacta, igual que calcPayroll en el backend
const exactPct = v => { const n = parseFloat(v) || 0; if (Math.abs(n - 100 / 12) < 0.000002) return 100 / 12; if (Math.abs(n - 1500 / 360) < 0.000002) return 1500 / 360; return n; };
const isExempt = (salario, pp) => !!pp && (parseFloat(salario) || 0) > 0 && (parseFloat(salario) || 0) < pp.tope_exoneracion;
const parafSum = r => (parseFloat(r.pct_icbf) || 0) + (parseFloat(r.pct_sena) || 0) + (parseFloat(r.pct_salud) || 0);
const auxSuggested = (salario, pp) => (pp && (parseFloat(salario) || 0) > 0 && (parseFloat(salario) || 0) <= pp.tope_aux_transporte ? pp.aux_transporte : 0);

// Parámetros anuales de nómina + reporte global de cargos sin exoneración (admin edita)
function PayrollParamsModal({ canEdit, onClose, onSaved }) {
  const [data, setData] = useState(null);
  const [report, setReport] = useState(null);
  const [form, setForm] = useState({ year: new Date().getFullYear(), smmlv: '', aux_transporte: '' });
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const loadAll = useCallback(() => {
    budgetAPI.payrollParams().then(r => { const d = r.data.data; setData(d); setForm(f => f.smmlv === '' ? { year: d.current.year, smmlv: d.current.smmlv, aux_transporte: d.current.aux_transporte } : f); }).catch(() => setErr('No se pudieron cargar los parámetros'));
    budgetAPI.payrollExonerationReport().then(r => setReport(r.data.data)).catch(() => setReport(false));
  }, []);
  useEffect(() => { loadAll(); }, [loadAll]);
  const pickYear = y => { const row = (data?.years || []).find(r => String(r.year) === String(y)); setForm({ year: y, smmlv: row?.smmlv ?? '', aux_transporte: row?.aux_transporte ?? '' }); };
  const save = async () => {
    setSaving(true); setErr('');
    try { const r = await budgetAPI.payrollParamsSave(form.year, { smmlv: parseFloat(form.smmlv), aux_transporte: parseFloat(form.aux_transporte) || 0 }); setData(r.data.data); onSaved && onSaved(r.data.data.current); loadAll(); }
    catch (e) { setErr(e?.response?.data?.error || e?.response?.data?.errors?.[0]?.msg || 'No se pudo guardar'); }
    finally { setSaving(false); }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-3xl max-h-[90vh] overflow-y-auto m-4 animate-slide-up" onClick={e=>e.stopPropagation()}>
        <div className="flex items-center justify-between p-5 border-b border-surface-100">
          <div>
            <h3 className="font-display font-bold text-brand-900">Parámetros de nómina</h3>
            <p className="text-xs text-surface-400 mt-0.5">Salario mínimo y auxilio de transporte por año. Definen el tope de exoneración de ICBF, SENA y salud (10 SMMLV) y el del auxilio de transporte (2 SMMLV).</p>
          </div>
          <button onClick={onClose} className="w-8 h-8 rounded-lg hover:bg-surface-100 flex items-center justify-center"><X className="w-4 h-4 text-surface-400"/></button>
        </div>
        <div className="p-5 space-y-5">
          {err && <p className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2">{err}</p>}
          {!data ? <div className="flex justify-center py-6"><Loader2 className="w-5 h-5 animate-spin text-brand-500"/></div> : (
            <>
              <table className="w-full text-xs">
                <thead><tr className="bg-surface-50 text-[10px] uppercase text-surface-400"><th className="px-3 py-2 text-left">Año</th><th className="px-3 py-2 text-right">SMMLV</th><th className="px-3 py-2 text-right">Aux. transporte</th><th className="px-3 py-2 text-right">Tope exoneración (10 SMMLV)</th><th className="px-3 py-2 text-right">Tope aux. (2 SMMLV)</th></tr></thead>
                <tbody>{data.years.map(y => (
                  <tr key={y.year} className={`border-b border-surface-50 ${y.year === data.current.year ? 'bg-brand-50/50 font-semibold' : ''}`}>
                    <td className="px-3 py-2">{y.year}{y.year === data.current.year && <span className="ml-2 text-[10px] text-brand-600 font-medium">vigente</span>}</td>
                    <td className="px-3 py-2 text-right font-mono">{fm(y.smmlv)}</td><td className="px-3 py-2 text-right font-mono">{fm(y.aux_transporte)}</td>
                    <td className="px-3 py-2 text-right font-mono">{fm(y.smmlv * 10)}</td><td className="px-3 py-2 text-right font-mono">{fm(y.smmlv * 2)}</td>
                  </tr>
                ))}</tbody>
              </table>
              {canEdit && (
                <div className="flex items-end gap-3 flex-wrap bg-surface-50 rounded-lg p-3">
                  <div><label className="block text-[10px] font-semibold text-surface-500 uppercase mb-1">Año</label><input type="number" min="2020" max="2100" value={form.year} onChange={e=>pickYear(e.target.value)} className="input-field text-sm w-24"/></div>
                  <div><label className="block text-[10px] font-semibold text-surface-500 uppercase mb-1">SMMLV</label><input type="number" value={form.smmlv} onChange={e=>setForm(f=>({...f,smmlv:e.target.value}))} className="input-field text-sm w-40 text-right font-mono"/></div>
                  <div><label className="block text-[10px] font-semibold text-surface-500 uppercase mb-1">Aux. transporte</label><input type="number" value={form.aux_transporte} onChange={e=>setForm(f=>({...f,aux_transporte:e.target.value}))} className="input-field text-sm w-40 text-right font-mono"/></div>
                  <button onClick={save} disabled={saving || !form.smmlv} className="btn-primary text-xs flex items-center gap-1.5 disabled:opacity-50">{saving?<Loader2 className="w-3.5 h-3.5 animate-spin"/>:<Save className="w-3.5 h-3.5"/>} Guardar año</button>
                </div>
              )}
            </>
          )}
          {report && (
            <div>
              <h4 className="text-sm font-bold text-brand-900 mb-1">Cargos sin exoneración en todos los proyectos</h4>
              {report.items.length === 0 ? <p className="text-xs text-emerald-700 bg-emerald-50 rounded-lg px-3 py-2 flex items-center gap-1.5"><CheckCircle2 className="w-3.5 h-3.5"/> Ningún cargo con salario menor a {fm(report.params.tope_exoneracion)} tiene ICBF, SENA o salud cargados.</p> : (
                <>
                  <p className="text-xs text-surface-500 mb-2">{report.items.length} cargo(s) con salario menor a {fm(report.params.tope_exoneracion)} y aportes cargados. Sobrecosto presupuestado: <b className="text-red-600">{fm(report.total_diferencia)}</b>. Se corrigen en la pestaña Nómina de cada proyecto; con línea base, mediante Ajuste presupuestal.</p>
                  <div className="overflow-x-auto border border-surface-100 rounded-lg">
                    <table className="w-full text-xs">
                      <thead><tr className="bg-surface-50 text-[10px] uppercase text-surface-400"><th className="px-3 py-2 text-left">Proyecto</th><th className="px-3 py-2 text-left">Cargo</th><th className="px-3 py-2 text-right">Salario</th><th className="px-3 py-2 text-right">Total actual</th><th className="px-3 py-2 text-right">Total corregido</th><th className="px-3 py-2 text-right">Diferencia</th><th className="px-3 py-2 text-center">Presupuesto</th></tr></thead>
                      <tbody>{report.items.map(i => (
                        <tr key={i.id} className="border-t border-surface-50">
                          <td className="px-3 py-1.5 whitespace-nowrap" title={i.project_name}>{i.project_code}</td><td className="px-3 py-1.5">{i.cargo}</td>
                          <td className="px-3 py-1.5 text-right font-mono">{fm(i.salario_base)}</td><td className="px-3 py-1.5 text-right font-mono">{fm(i.costo_total)}</td>
                          <td className="px-3 py-1.5 text-right font-mono">{fm(i.costo_total_corregido)}</td><td className="px-3 py-1.5 text-right font-mono text-red-600">{fm(i.diferencia)}</td>
                          <td className="px-3 py-1.5 text-center text-[10px]">{i.budget_state === 'libre' ? 'Editable' : i.budget_state === 'en_aprobacion' ? 'En aprobación' : 'Con línea base'}</td>
                        </tr>
                      ))}</tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function PayrollTab({ projectId, projectMonths, startDate = null, onUpdate, locked = false, perms = {} }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState(null);
  const [pp, setPp] = useState(null);            // parámetros de nómina vigentes
  const [check, setCheck] = useState(null);      // cargos que deberían estar exonerados
  const [showParams, setShowParams] = useState(false);
  const [fixing, setFixing] = useState(false);

  const load = useCallback(async () => {
    try { const {data} = await budgetAPI.payrollList(projectId); setItems(data.data); } catch{} finally{setLoading(false);}
    budgetAPI.payrollExonerationCheck(projectId).then(r => { setCheck(r.data.data); setPp(r.data.data.params); }).catch(() => {});
  }, [projectId]);
  useEffect(()=>{load();},[load]);

  const handleDelete = async(id)=>{ if(!window.confirm('¿Eliminar?'))return; try { await budgetAPI.payrollDelete(projectId,id); load(); onUpdate(); } catch(e) { alert(e.response?.data?.error||'Error al eliminar'); } };
  const applyExoneration = async () => {
    if (!window.confirm(`Se pondrán en 0 ICBF, SENA y salud en ${check.items.length} cargo(s) con salario menor a 10 SMMLV. El presupuesto de nómina baja ${fm(check.total_diferencia)}. ¿Continuar?`)) return;
    setFixing(true);
    try { await budgetAPI.payrollApplyExoneration(projectId); load(); onUpdate(); }
    catch (e) { alert(lockedError(e) || e.response?.data?.error || 'No se pudo aplicar la exoneración'); }
    finally { setFixing(false); }
  };

  if (loading) return <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-brand-500" /></div>;
  const needFix = new Set((check?.items || []).map(i => i.id));

  return (
    <div>
      {locked && <LockedNote/>}
      {pp && (
        <div className="flex items-center justify-between gap-3 flex-wrap mb-2 text-[11px] text-surface-500">
          <span>SMMLV {pp.year}: <b className="text-surface-700">{fm(pp.smmlv)}</b> · Aux. transporte: <b className="text-surface-700">{fm(pp.aux_transporte)}</b> · Salarios menores a <b className="text-surface-700">{fm(pp.tope_exoneracion)}</b> (10 SMMLV) no pagan ICBF, SENA ni salud</span>
          <button type="button" onClick={()=>setShowParams(true)} className="flex items-center gap-1 text-brand-600 hover:text-brand-800 font-medium"><Settings className="w-3 h-3"/> Parámetros de nómina</button>
        </div>
      )}
      {check && check.items.length > 0 && (
        <div className="flex items-start gap-3 px-3 py-2.5 mb-3 bg-amber-50 border border-amber-200 rounded-lg">
          <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5"/>
          <div className="flex-1 text-xs text-amber-900">
            <p className="font-semibold">{check.items.length} cargo(s) con salario menor a 10 SMMLV tienen ICBF, SENA o salud cargados</p>
            <p className="text-amber-800">La empresa está exonerada de esos aportes (art. 114-1 E.T.). El presupuesto de nómina está sobreestimado en <b>{fm(check.total_diferencia)}</b>: {check.items.map(i => i.cargo).join(', ')}.{locked ? ' Con línea base se corrige con un Ajuste presupuestal (Ejecución → Cambios), modificando ICBF, SENA y Salud a 0 en cada cargo.' : ''}</p>
          </div>
          {!locked && <button onClick={applyExoneration} disabled={fixing} className="btn-primary text-xs flex items-center gap-1.5 flex-shrink-0 disabled:opacity-50">{fixing?<Loader2 className="w-3.5 h-3.5 animate-spin"/>:<CheckCircle2 className="w-3.5 h-3.5"/>} Aplicar exoneración</button>}
        </div>
      )}
      {showParams && <PayrollParamsModal canEdit={!!perms.isAdmin} onClose={()=>{setShowParams(false);load();}} onSaved={setPp} />}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="bg-surface-50">
            <th className="px-3 py-2 text-left text-xs font-semibold text-surface-400 uppercase">Cargo</th>
            <th className="px-3 py-2 text-center text-xs font-semibold text-surface-400 uppercase w-12">Cant.</th>
            <th className="px-3 py-2 text-right text-xs font-semibold text-surface-400 uppercase">Salario Base</th>
            <th className="px-3 py-2 text-right text-xs font-semibold text-surface-400 uppercase">Aux. Trans.</th>
            <th className="px-3 py-2 text-right text-xs font-semibold text-surface-400 uppercase">Mensual s/Prest.</th>
            <th className="px-3 py-2 text-right text-xs font-semibold text-surface-400 uppercase">Mensual c/Prest.</th>
            <th className="px-3 py-2 text-center text-xs font-semibold text-surface-400 uppercase">Meses</th>
            <th className="px-3 py-2 text-right text-xs font-semibold text-surface-400 uppercase">Total</th>
            <th className="w-16"></th>
          </tr></thead>
          <tbody>
            {items.map(item=>{
              const base = parseFloat(item.salario_base)||0;
              const aux = parseFloat(item.aux_transporte)||0;
              const sinPrest = base + aux;
              const conPrest = parseFloat(item.costo_mensual)||0;
              return (
              <tr key={item.id} className="group border-b border-surface-50 hover:bg-surface-50">
                <td className="px-3 py-2.5">
                  <p className="font-medium text-brand-900">{item.cargo}</p>
                  <p className="text-[10px] text-surface-400">{rangeText(startDate, item.mes_inicio, item.mes_fin||projectMonths)} | Prestaciones: {((parseFloat(item.pct_prima)+parseFloat(item.pct_vacaciones)+parseFloat(item.pct_cesantias)+parseFloat(item.pct_int_cesantias)+parseFloat(item.pct_arl)+parseFloat(item.pct_pension)+parseFloat(item.pct_ccf)+parseFloat(item.pct_icbf)+parseFloat(item.pct_sena)+parseFloat(item.pct_salud))).toFixed(1)}%
                    {needFix.has(item.id) ? <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 font-medium">sin exoneración</span> : (isExempt(item.salario_base, pp) && <span className="ml-1.5 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700">exonerado</span>)}</p>
                </td>
                <td className="px-3 py-2.5 text-center">{item.cantidad}</td>
                <td className="px-3 py-2.5 text-right font-mono text-xs">{fm(base)}</td>
                <td className="px-3 py-2.5 text-right font-mono text-xs">{fm(aux)}</td>
                <td className="px-3 py-2.5 text-right font-mono text-xs text-surface-600">{fm(sinPrest)}</td>
                <td className="px-3 py-2.5 text-right font-mono text-xs font-semibold text-brand-700">{fm(conPrest)}</td>
                <td className="px-3 py-2.5 text-center">{item.meses_vinculacion}</td>
                <td className="px-3 py-2.5 text-right font-mono text-xs font-bold text-brand-900">{fm(item.costo_total)}</td>
                <td className="px-2 flex gap-1">
                  {!locked && <>
                    <button onClick={()=>setModal(item)} className="w-6 h-6 rounded hover:bg-surface-100 flex items-center justify-center opacity-0 group-hover:opacity-100"><Edit2 className="w-3 h-3 text-surface-400"/></button>
                    <button onClick={()=>handleDelete(item.id)} className="w-6 h-6 rounded hover:bg-red-50 flex items-center justify-center opacity-0 group-hover:opacity-100"><Trash2 className="w-3 h-3 text-red-400"/></button>
                  </>}
                </td>
              </tr>
              );})}
            {items.length===0 && <tr><td colSpan={9} className="text-center py-6 text-surface-400 text-sm">Sin personal de nómina</td></tr>}
          </tbody>
          {items.length > 0 && (
          <tfoot><tr className="bg-surface-100 font-bold text-xs border-t-2 border-surface-200">
            <td className="px-3 py-2 text-brand-800">TOTALES ({items.length})</td>
            <td className="px-3 py-2 text-center">{items.reduce((s,i)=>s+(parseInt(i.cantidad)||1),0)}</td>
            <td colSpan={2}></td>
            <td className="px-3 py-2 text-right font-mono text-surface-700">{fm(items.reduce((s,i)=>s+((parseFloat(i.salario_base)||0)+(parseFloat(i.aux_transporte)||0))*(parseInt(i.cantidad)||1),0))}</td>
            <td className="px-3 py-2 text-right font-mono text-brand-700">{fm(items.reduce((s,i)=>s+(parseFloat(i.costo_mensual)||0)*(parseInt(i.cantidad)||1),0))}</td>
            <td></td>
            <td className="px-3 py-2 text-right font-mono text-brand-900">{fm(items.reduce((s,i)=>s+parseFloat(i.costo_total||0),0))}</td>
            <td></td>
          </tr></tfoot>
          )}
        </table>
      </div>
      {!locked && <div className="p-3"><button onClick={()=>setModal('new')} className="btn-primary text-sm flex items-center gap-1.5"><Plus className="w-3.5 h-3.5"/> Agregar empleado</button></div>}

      {modal && <PayrollModal entry={modal==='new'?null:modal} projectId={projectId} projectMonths={projectMonths} startDate={startDate} pp={pp} onClose={()=>setModal(null)} onSaved={()=>{setModal(null);load();onUpdate();}} />}
    </div>
  );
}

function PayrollModal({ entry, projectId, projectMonths, startDate = null, pp = null, onClose, onSaved }) {
  const isEdit = entry?.id;
  const [form, setForm] = useState({
    cargo: entry?.cargo||'', cantidad: entry?.cantidad||1, salario_base: entry?.salario_base||'', aux_transporte: entry?.aux_transporte||0,
    mes_inicio: entry?.mes_inicio||1, mes_fin: entry?.mes_fin||'',
    pct_prima:entry?.pct_prima??8.333333, pct_vacaciones:entry?.pct_vacaciones??4.166667, pct_cesantias:entry?.pct_cesantias??8.333333,
    pct_int_cesantias:entry?.pct_int_cesantias??1.0, pct_arl:entry?.pct_arl??0.522, pct_pension:entry?.pct_pension??12.0,
    pct_ccf:entry?.pct_ccf??4.0, pct_icbf:entry?.pct_icbf??3.0, pct_sena:entry?.pct_sena??2.0, pct_salud:entry?.pct_salud??8.5,
  });
  const [saving, setSaving] = useState(false);
  const [showPrest, setShowPrest] = useState(false);
  // Campos que el usuario tocó a mano: la regla automática no los vuelve a pisar
  const [touched, setTouched] = useState({});
  const AUTO = ['pct_icbf', 'pct_sena', 'pct_salud', 'aux_transporte'];
  const set = f => e => { const v = e.target.value; if (AUTO.includes(f)) setTouched(t => ({ ...t, [f]: true })); setForm(d=>({...d,[f]:v})); };

  // Al digitar el salario: ICBF/SENA/salud según la exoneración (< 10 SMMLV → 0) y auxilio de transporte sugerido (≤ 2 SMMLV).
  // En edición solo se recalcula si el salario cambia; lo que el usuario haya tocado a mano se respeta.
  const setSalary = e => {
    const v = e.target.value;
    setForm(d => {
      const next = { ...d, salario_base: v };
      if (!pp || !(parseFloat(v) > 0)) return next;
      const pf = isExempt(v, pp) ? { pct_icbf: 0, pct_sena: 0, pct_salud: 0 } : PARAF_FULL;
      for (const k of ['pct_icbf', 'pct_sena', 'pct_salud']) if (!touched[k]) next[k] = pf[k];
      if (!touched.aux_transporte && !isEdit) next.aux_transporte = auxSuggested(v, pp);
      return next;
    });
  };
  const applyRule = () => { setForm(d => ({ ...d, pct_icbf: 0, pct_sena: 0, pct_salud: 0 })); setTouched(t => ({ ...t, pct_icbf: false, pct_sena: false, pct_salud: false })); };

  const base = parseFloat(form.salario_base) || 0, aux = parseFloat(form.aux_transporte) || 0;
  const prestPct = ['pct_prima','pct_vacaciones','pct_cesantias','pct_int_cesantias','pct_arl','pct_pension','pct_ccf','pct_icbf','pct_sena','pct_salud'].reduce((t,k)=>t+exactPct(form[k]),0);
  const costoMensual = base + aux + base * prestPct / 100;
  const mesesVinc = Math.max(1, (parseInt(form.mes_fin) || projectMonths) - (parseInt(form.mes_inicio) || 1) + 1);
  const exempt = isExempt(base, pp);
  const mismatch = exempt && parafSum(form) > 0;           // exonerado pero con aportes
  const missing = pp && base >= pp.tope_exoneracion && parafSum(form) === 0; // no exonerado y sin aportes
  const auxHint = auxSuggested(base, pp);

  const handleSubmit = async(e)=>{ e.preventDefault(); setSaving(true);
    try { if(isEdit) await budgetAPI.payrollUpdate(projectId,entry.id,form); else await budgetAPI.payrollAdd(projectId,form); onSaved(); } catch(e) { alert(e.response?.data?.error||'Error al guardar'); } finally{setSaving(false);}
  };

  const prestLabels = [['pct_prima','Prima'],['pct_vacaciones','Vacaciones'],['pct_cesantias','Cesantías'],['pct_int_cesantias','Int. Cesantías'],['pct_arl','ARL'],['pct_pension','Pensión'],['pct_ccf','CCF'],['pct_icbf','ICBF'],['pct_sena','SENA'],['pct_salud','Salud']];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto m-4 animate-slide-up" onClick={e=>e.stopPropagation()}>
        <div className="flex items-center justify-between p-5 border-b border-surface-100">
          <h3 className="font-display font-bold text-brand-900">{isEdit?'Editar':'Agregar'} Empleado Nómina</h3>
          <button onClick={onClose} className="w-8 h-8 rounded-lg hover:bg-surface-100 flex items-center justify-center"><X className="w-4 h-4 text-surface-400"/></button>
        </div>
        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div><label className="block text-sm font-medium text-brand-800 mb-1">Cargo *</label><input value={form.cargo} onChange={set('cargo')} required className="input-field" placeholder="Director, Ingeniero..."/></div>
          <div className="grid grid-cols-3 gap-3">
            <div><label className="block text-sm font-medium text-brand-800 mb-1">Cantidad</label><input type="number" value={form.cantidad} onChange={set('cantidad')} min="1" className="input-field"/></div>
            <div><label className="block text-sm font-medium text-brand-800 mb-1">Salario Base *</label><input type="number" value={form.salario_base} onChange={setSalary} required className="input-field"/></div>
            <div><label className="block text-sm font-medium text-brand-800 mb-1">Aux. Transporte</label><input type="number" value={form.aux_transporte} onChange={set('aux_transporte')} className="input-field"/></div>
          </div>
          {pp && base > 0 && (
            <div className="space-y-1.5 -mt-1">
              {mismatch ? (
                <div className="flex items-center gap-2 px-3 py-2 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
                  <AlertCircle className="w-3.5 h-3.5 flex-shrink-0 text-amber-600"/>
                  <span className="flex-1">Salario menor a 10 SMMLV ({fm(pp.tope_exoneracion)}): la empresa está exonerada de ICBF, SENA y salud, pero este cargo los tiene cargados ({parafSum(form).toFixed(1)}%).</span>
                  <button type="button" onClick={applyRule} className="px-2 py-1 rounded bg-amber-600 text-white font-medium hover:bg-amber-700 flex-shrink-0">Aplicar exoneración</button>
                </div>
              ) : exempt ? (
                <p className="text-[11px] text-emerald-700 flex items-center gap-1.5"><CheckCircle2 className="w-3.5 h-3.5"/> Exonerado de ICBF, SENA y salud (art. 114-1 E.T.): salario menor a 10 SMMLV ({fm(pp.tope_exoneracion)}).</p>
              ) : missing ? (
                <p className="text-[11px] text-amber-700 flex items-center gap-1.5"><AlertCircle className="w-3.5 h-3.5"/> Salario de 10 SMMLV o más: aplican ICBF 3%, SENA 2% y salud 8,5%, y este cargo los tiene en 0.</p>
              ) : (
                <p className="text-[11px] text-surface-500">Salario de 10 SMMLV o más ({fm(pp.tope_exoneracion)}): aplican ICBF, SENA y salud.</p>
              )}
              {auxHint > 0 && aux !== auxHint && (
                <p className="text-[11px] text-surface-500">Salario hasta 2 SMMLV: auxilio de transporte {pp.year} sugerido <b>{fm(auxHint)}</b>. <button type="button" onClick={()=>{setForm(d=>({...d,aux_transporte:auxHint}));}} className="text-brand-600 font-medium hover:underline">Usar</button></p>
              )}
              {auxHint === 0 && aux > 0 && <p className="text-[11px] text-amber-700">El auxilio de transporte solo aplica hasta 2 SMMLV ({fm(pp.tope_aux_transporte)}).</p>}
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div><label className="block text-sm font-medium text-brand-800 mb-1">Mes inicio</label><MonthSelect value={form.mes_inicio} onChange={v=>setForm(f=>({...f,mes_inicio:v}))} startDate={startDate} projectMonths={projectMonths}/></div>
            <div><label className="block text-sm font-medium text-brand-800 mb-1">Mes fin <span className="text-surface-400 text-xs">(vacío = todo)</span></label><MonthSelect value={form.mes_fin} onChange={v=>setForm(f=>({...f,mes_fin:v}))} startDate={startDate} projectMonths={projectMonths} allowEmpty emptyLabel={`Hasta el último mes (${projectMonths})`}/></div>
          </div>

          <div>
            <button type="button" onClick={()=>setShowPrest(!showPrest)} className="flex items-center gap-2 text-sm text-brand-600 font-medium">
              <ChevronDown className={`w-4 h-4 transition-transform ${showPrest?'rotate-180':''}`}/> Prestaciones sociales (%)
            </button>
            {showPrest && (
              <div className="grid grid-cols-2 gap-2 mt-3 p-3 bg-surface-50 rounded-lg animate-slide-up">
                {prestLabels.map(([key,label])=>(
                  <div key={key} className="flex items-center justify-between">
                    <label className="text-xs text-surface-500">{label}</label>
                    <input type="number" step="any" value={form[key]} onChange={set(key)} className="w-20 px-2 py-1 text-xs text-right border border-surface-200 rounded"/>
                  </div>
                ))}
              </div>
            )}
          </div>

          {base > 0 && (
            <div className="bg-brand-50 rounded-xl p-3 grid grid-cols-3 gap-3 text-center">
              <div><p className="text-[10px] text-brand-400 uppercase tracking-wide mb-0.5">Factor prestacional</p><p className="text-sm font-bold font-mono text-brand-700">{(100 + prestPct).toFixed(2)}%</p></div>
              <div><p className="text-[10px] text-brand-400 uppercase tracking-wide mb-0.5">Costo mensual</p><p className="text-sm font-bold font-mono text-brand-700">{fm(costoMensual)}</p></div>
              <div><p className="text-[10px] text-brand-400 uppercase tracking-wide mb-0.5">Total ({mesesVinc} meses × {parseInt(form.cantidad)||1})</p><p className="text-sm font-bold font-mono text-brand-900">{fm(costoMensual * mesesVinc * (parseInt(form.cantidad)||1))}</p></div>
            </div>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <button type="button" onClick={onClose} className="btn-ghost">Cancelar</button>
            <button type="submit" disabled={saving} className="btn-primary flex items-center gap-2">
              {saving?<Loader2 className="w-4 h-4 animate-spin"/>:<Save className="w-4 h-4"/>} {isEdit?'Guardar':'Agregar'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ═══ CONTRACTORS TAB ═══
function ContractorsTab({ projectId, projectMonths, startDate = null, onUpdate, locked = false }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState(null);

  const load = useCallback(async()=>{try{const{data}=await budgetAPI.contractorsList(projectId);setItems(data.data);}catch{}finally{setLoading(false);}}, [projectId]);
  useEffect(()=>{load();},[load]);

  const handleDelete = async(id)=>{if(!window.confirm('¿Eliminar?'))return; try { await budgetAPI.contractorsDelete(projectId,id); load(); onUpdate(); } catch(e) { alert(e.response?.data?.error||'Error al eliminar'); }};
  const TC = {mensual:'Mensual',por_horas:'Por Horas',por_productos:'Por Productos'};

  if(loading) return <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-brand-500"/></div>;

  return (
    <div>
      {locked && <LockedNote/>}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="bg-surface-50">
            <th className="px-3 py-2 text-left text-xs font-semibold text-surface-400 uppercase">Cargo</th>
            <th className="px-3 py-2 text-center text-xs font-semibold text-surface-400 uppercase w-12">Cant.</th>
            <th className="px-3 py-2 text-left text-xs font-semibold text-surface-400 uppercase">Tipo</th>
            <th className="px-3 py-2 text-left text-xs font-semibold text-surface-400 uppercase">ARL</th>
            <th className="px-3 py-2 text-center text-xs font-semibold text-surface-400 uppercase">Meses</th>
            <th className="px-3 py-2 text-right text-xs font-semibold text-surface-400 uppercase">Costo Mensual</th>
            <th className="px-3 py-2 text-right text-xs font-semibold text-surface-400 uppercase">Costo Total</th>
            <th className="w-16"></th>
          </tr></thead>
          <tbody>
            {items.map(item=>(
              <tr key={item.id} className="group border-b border-surface-50 hover:bg-surface-50">
                <td className="px-3 py-2.5"><p className="font-medium text-brand-900">{item.cargo}</p><p className="text-[10px] text-surface-400">{rangeText(startDate, item.mes_inicio, item.mes_fin||projectMonths)}</p></td>
                <td className="px-3 py-2.5 text-center">{item.cantidad}</td>
                <td className="px-3 py-2.5 text-xs text-surface-500">{TC[item.tipo_contrato]||item.tipo_contrato}</td>
                <td className="px-3 py-2.5 text-xs text-surface-500">{arlLabel(item)}</td>
                <td className="px-3 py-2.5 text-center">{item.meses_vinculacion}</td>
                <td className="px-3 py-2.5 text-right font-mono text-xs font-semibold text-brand-700">{fm(item.costo_mensual)}</td>
                <td className="px-3 py-2.5 text-right font-mono text-xs font-bold text-brand-900">{fm(item.costo_total)}</td>
                <td className="px-2 flex gap-1">{!locked && <><button onClick={()=>setModal(item)} className="w-6 h-6 rounded hover:bg-surface-100 flex items-center justify-center opacity-0 group-hover:opacity-100"><Edit2 className="w-3 h-3 text-surface-400"/></button><button onClick={()=>handleDelete(item.id)} className="w-6 h-6 rounded hover:bg-red-50 flex items-center justify-center opacity-0 group-hover:opacity-100"><Trash2 className="w-3 h-3 text-red-400"/></button></>}</td>
              </tr>
            ))}
            {items.length===0 && <tr><td colSpan={8} className="text-center py-6 text-surface-400 text-sm">Sin personal por honorarios</td></tr>}
          </tbody>
          {items.length > 0 && (
          <tfoot><tr className="bg-surface-100 font-bold text-xs border-t-2 border-surface-200">
            <td className="px-3 py-2 text-brand-800">TOTALES ({items.length})</td>
            <td className="px-3 py-2 text-center">{items.reduce((s,i)=>s+(parseInt(i.cantidad)||1),0)}</td>
            <td colSpan={3}></td>
            <td className="px-3 py-2 text-right font-mono text-brand-700">{fm(items.reduce((s,i)=>s+(parseFloat(i.costo_mensual)||0)*(parseInt(i.cantidad)||1),0))}</td>
            <td className="px-3 py-2 text-right font-mono text-brand-900">{fm(items.reduce((s,i)=>s+(parseFloat(i.costo_total)||0),0))}</td>
            <td></td>
          </tr></tfoot>
          )}
        </table>
      </div>
      {!locked && <div className="p-3"><button onClick={()=>setModal('new')} className="btn-primary text-sm flex items-center gap-1.5"><Plus className="w-3.5 h-3.5"/> Agregar contratista</button></div>}

      {modal && <ContractorModal entry={modal==='new'?null:modal} projectId={projectId} projectMonths={projectMonths} startDate={startDate} onClose={()=>setModal(null)} onSaved={()=>{setModal(null);load();onUpdate();}} />}
    </div>
  );
}

function ContractorModal({ entry, projectId, projectMonths, startDate = null, onClose, onSaved }) {
  const isEdit = entry?.id;
  const [form, setForm] = useState({
    cargo: entry?.cargo||'', cantidad: entry?.cantidad||1, tipo_contrato: entry?.tipo_contrato||'mensual',
    valor_mensual: entry?.valor_mensual||'', valor_hora: entry?.valor_hora||'', horas_mes: entry?.horas_mes||'',
    valor_producto: entry?.valor_producto||'', cantidad_productos: entry?.cantidad_productos||'',
    arl_nivel: entry?.arl_nivel||'I', mes_inicio: entry?.mes_inicio||1, mes_fin: entry?.mes_fin||'',
  });
  const [saving, setSaving] = useState(false);
  const set = f => e => setForm(d=>({...d,[f]:e.target.value}));

  const handleSubmit = async(e)=>{ e.preventDefault(); setSaving(true);
    try { if(isEdit) await budgetAPI.contractorsUpdate(projectId,entry.id,form); else await budgetAPI.contractorsAdd(projectId,form); onSaved(); } catch(e) { alert(e.response?.data?.error||'Error al guardar'); } finally{setSaving(false);}
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto m-4 animate-slide-up" onClick={e=>e.stopPropagation()}>
        <div className="flex items-center justify-between p-5 border-b border-surface-100">
          <h3 className="font-display font-bold text-brand-900">{isEdit?'Editar':'Agregar'} Contratista</h3>
          <button onClick={onClose}><X className="w-4 h-4 text-surface-400"/></button>
        </div>
        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2"><label className="block text-sm font-medium text-brand-800 mb-1">Cargo *</label><input value={form.cargo} onChange={set('cargo')} required className="input-field"/></div>
            <div><label className="block text-sm font-medium text-brand-800 mb-1">Cantidad</label><input type="number" value={form.cantidad} onChange={set('cantidad')} min="1" className="input-field"/></div>
            <div><label className="block text-sm font-medium text-brand-800 mb-1">Tipo de Contrato *</label>
              <select value={form.tipo_contrato} onChange={set('tipo_contrato')} className="input-field">
                <option value="mensual">Pago Mensual</option><option value="por_horas">Pago por Horas</option><option value="por_productos">Por Productos</option>
              </select>
            </div>
          </div>
          {form.tipo_contrato==='mensual' && <div><label className="block text-sm font-medium text-brand-800 mb-1">Valor Mensual</label><input type="number" value={form.valor_mensual} onChange={set('valor_mensual')} className="input-field"/></div>}
          {form.tipo_contrato==='por_horas' && <div className="grid grid-cols-2 gap-3"><div><label className="block text-sm font-medium text-brand-800 mb-1">Valor Hora</label><input type="number" value={form.valor_hora} onChange={set('valor_hora')} className="input-field"/></div><div><label className="block text-sm font-medium text-brand-800 mb-1">Horas/Mes</label><input type="number" value={form.horas_mes} onChange={set('horas_mes')} className="input-field"/></div></div>}
          {form.tipo_contrato==='por_productos' && <div className="grid grid-cols-2 gap-3"><div><label className="block text-sm font-medium text-brand-800 mb-1">Valor Producto</label><input type="number" value={form.valor_producto} onChange={set('valor_producto')} className="input-field"/></div><div><label className="block text-sm font-medium text-brand-800 mb-1">Cant. Productos</label><input type="number" value={form.cantidad_productos} onChange={set('cantidad_productos')} className="input-field"/></div></div>}
          <div className="grid grid-cols-3 gap-3">
            <div><label className="block text-sm font-medium text-brand-800 mb-1">ARL Nivel</label><select value={form.arl_nivel} onChange={set('arl_nivel')} className="input-field">{ARL_LEVELS.map(a=><option key={a.v} value={a.v}>{a.l}</option>)}</select></div>
            <div><label className="block text-sm font-medium text-brand-800 mb-1">Mes inicio</label><MonthSelect value={form.mes_inicio} onChange={v=>setForm(f=>({...f,mes_inicio:v}))} startDate={startDate} projectMonths={projectMonths}/></div>
            <div><label className="block text-sm font-medium text-brand-800 mb-1">Mes fin</label><MonthSelect value={form.mes_fin} onChange={v=>setForm(f=>({...f,mes_fin:v}))} startDate={startDate} projectMonths={projectMonths} allowEmpty emptyLabel={`Hasta el último mes (${projectMonths})`}/></div>
          </div>
          <div className="flex justify-end gap-3 pt-2"><button type="button" onClick={onClose} className="btn-ghost">Cancelar</button><button type="submit" disabled={saving} className="btn-primary flex items-center gap-2">{saving?<Loader2 className="w-4 h-4 animate-spin"/>:<Save className="w-4 h-4"/>} {isEdit?'Guardar':'Agregar'}</button></div>
        </form>
      </div>
    </div>
  );
}

// ═══ MODAL DE GASTO ═══
function ExpenseModal({ projectId, projectMonths, startDate = null, category, item, onSave, onClose }) {
  const isEdit = !!item;
  const EMPTY = { label:'', cantidad:1, valor_unitario:'', mes_inicio:1, mes_fin:'' };
  const [form, setForm] = useState(isEdit ? {
    label: item.label, cantidad: item.cantidad,
    valor_unitario: item.valor_unitario, mes_inicio: item.mes_inicio, mes_fin: item.mes_fin||''
  } : EMPTY);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const set = k => v => setForm(f => ({ ...f, [k]: v }));

  // Cálculo en tiempo real
  const cant    = parseFloat(form.cantidad) || 0;
  const vu      = parseFloat(form.valor_unitario) || 0;
  const mIni    = parseInt(form.mes_inicio) || 1;
  const mFin    = parseInt(form.mes_fin)    || projectMonths;
  const meses   = Math.max(0, mFin - mIni + 1);
  const vMensual = cant * vu;
  const vTotal   = vMensual * meses;

  const handleSubmit = async e => {
    e.preventDefault();
    if (!form.label.trim()) { setErr('El concepto es obligatorio'); return; }
    setSaving(true);
    try {
      const payload = { ...form, category, cantidad: cant, valor_unitario: vu };
      if (isEdit) await budgetAPI.expensesUpdate(projectId, item.id, payload);
      else        await budgetAPI.expensesAdd(projectId, payload);
      onSave();
    } catch (e) { setErr(lockedError(e) || e?.response?.data?.error || 'Error al guardar'); }
    finally   { setSaving(false); }
  };

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg" onClick={e => e.stopPropagation()}>
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-surface-100">
          <div>
            <h3 className="text-sm font-semibold text-brand-900">{isEdit ? 'Editar gasto' : 'Agregar gasto'}</h3>
            <p className="text-xs text-surface-400 mt-0.5">{category}</p>
          </div>
          <button onClick={onClose} className="w-8 h-8 rounded-lg hover:bg-surface-100 flex items-center justify-center">
            <X className="w-4 h-4 text-surface-400"/>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {err && <p className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2">{err}</p>}

          {/* Concepto */}
          <div>
            <label className="block text-xs font-semibold text-brand-700 mb-1.5 uppercase tracking-wide">Concepto *</label>
            <input
              autoFocus
              value={form.label}
              onChange={e => set('label')(e.target.value)}
              placeholder="Ej: Licencias Microsoft 365, Arriendo oficina..."
              className="w-full px-3 py-2.5 text-sm border border-surface-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-300 focus:border-brand-400 placeholder-surface-300"
            />
          </div>

          {/* Cantidad + Valor unitario */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-brand-700 mb-1.5 uppercase tracking-wide">Cantidad</label>
              <input
                type="number" min="0" step="any"
                value={form.cantidad}
                onChange={e => set('cantidad')(e.target.value)}
                className="w-full px-3 py-2.5 text-sm border border-surface-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-300 focus:border-brand-400 text-right font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-brand-700 mb-1.5 uppercase tracking-wide">Valor unitario</label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-surface-400 text-xs font-mono">$</span>
                <input
                  type="number" min="0" step="any"
                  value={form.valor_unitario}
                  onChange={e => set('valor_unitario')(e.target.value)}
                  placeholder="0"
                  className="w-full pl-6 pr-3 py-2.5 text-sm border border-surface-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-300 focus:border-brand-400 text-right font-mono"
                />
              </div>
            </div>
          </div>

          {/* Meses */}
          <div>
            <label className="block text-xs font-semibold text-brand-700 mb-1.5 uppercase tracking-wide">
              Período de aplicación
              <span className="ml-2 text-[10px] normal-case font-normal text-surface-400">(proyecto: {projectMonths} meses{monthName(startDate, 1) ? `, ${monthRange(startDate, 1, projectMonths)}` : ''})</span>
            </label>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-[10px] text-surface-400 mb-1">Mes inicio</label>
                <MonthSelect value={form.mes_inicio} onChange={set('mes_inicio')} startDate={startDate} projectMonths={projectMonths}
                  className="w-full px-3 py-2.5 text-sm border border-surface-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-300 focus:border-brand-400 bg-white" />
              </div>
              <div>
                <label className="block text-[10px] text-surface-400 mb-1">Mes fin <span className="text-surface-300">(vacío = último mes)</span></label>
                <MonthSelect value={form.mes_fin} onChange={set('mes_fin')} startDate={startDate} projectMonths={projectMonths} allowEmpty emptyLabel={`Hasta el último mes (${projectMonths})`}
                  className="w-full px-3 py-2.5 text-sm border border-surface-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-300 focus:border-brand-400 bg-white" />
              </div>
            </div>
          </div>

          {/* Preview de cálculo */}
          {(cant > 0 && vu > 0) && (
            <div className="bg-brand-50 rounded-xl p-4 grid grid-cols-3 gap-3 text-center">
              <div>
                <p className="text-[10px] text-brand-400 uppercase tracking-wide mb-1">Meses activo</p>
                <p className="text-base font-bold font-mono text-brand-700">{meses}</p>
              </div>
              <div>
                <p className="text-[10px] text-brand-400 uppercase tracking-wide mb-1">V. Mensual</p>
                <p className="text-base font-bold font-mono text-brand-700">{fm(vMensual)}</p>
              </div>
              <div>
                <p className="text-[10px] text-brand-400 uppercase tracking-wide mb-1">V. Total</p>
                <p className="text-base font-bold font-mono text-brand-900">{fm(vTotal)}</p>
              </div>
            </div>
          )}

          {/* Acciones */}
          <div className="flex justify-end gap-3 pt-2">
            <button type="button" onClick={onClose}
              className="px-4 py-2 text-sm text-surface-600 hover:bg-surface-100 rounded-lg transition-colors">
              Cancelar
            </button>
            <button type="submit" disabled={saving}
              className="flex items-center gap-2 px-5 py-2 bg-brand-600 hover:bg-brand-700 text-white text-sm font-medium rounded-lg transition-colors disabled:opacity-60">
              {saving ? <Loader2 className="w-4 h-4 animate-spin"/> : <Save className="w-4 h-4"/>}
              {isEdit ? 'Guardar cambios' : 'Agregar gasto'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ═══ EXPENSES TAB ═══
function ExpensesTab({ projectId, projectMonths, startDate = null, onUpdate, locked = false }) {
  const [items,   setItems]   = useState([]);
  const [loading, setLoading] = useState(true);
  const [modal,   setModal]   = useState(null); // null | { category, item? }

  const load = useCallback(async () => {
    try { const { data } = await budgetAPI.expensesList(projectId); setItems(data.data); }
    catch {} finally { setLoading(false); }
  }, [projectId]);
  useEffect(() => { load(); }, [load]);

  const handleDelete = async (id, e) => {
    e.stopPropagation();
    if (locked) return;
    if (!window.confirm('¿Eliminar este gasto?')) return;
    try { await budgetAPI.expensesDelete(projectId, id); load(); onUpdate(); }
    catch (err) { alert(err.response?.data?.error || 'Error al eliminar'); }
  };

  const handleSave = () => { setModal(null); load(); onUpdate(); };

  if (loading) return <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-brand-500"/></div>;

  return (
    <>
      {locked && <LockedNote/>}
      <div className="space-y-3">
        {EXP_CATS.map(cat => {
          const catItems = items.filter(i => i.category === cat.key);
          const catTotal = catItems.reduce((s, i) => s + (parseFloat(i.valor_total) || 0), 0);
          return (
            <div key={cat.key} className="border border-surface-100 rounded-xl overflow-hidden">
              {/* Cabecera categoría */}
              <div className="flex items-center justify-between px-4 py-3 bg-surface-50 border-b border-surface-100">
                <span className="flex items-center gap-2 text-sm font-semibold text-brand-900">{cat.icon} {cat.label}</span>
                <div className="flex items-center gap-3">
                  <span className="font-mono text-sm font-bold text-brand-700">{fm(catTotal)}</span>
                  {!locked && (
                    <button
                      onClick={() => setModal({ category: cat.key })}
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-brand-600 hover:bg-brand-700 text-white text-xs font-medium rounded-lg transition-colors">
                      <Plus className="w-3 h-3"/> Agregar
                    </button>
                  )}
                </div>
              </div>

              {/* Tabla de ítems */}
              {catItems.length === 0 ? (
                <p className="text-xs text-surface-300 text-center py-4">Sin gastos registrados</p>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-[10px] text-surface-400 uppercase bg-white border-b border-surface-50">
                      <th className="px-4 py-2 text-left">Concepto</th>
                      <th className="px-3 py-2 text-right w-16">Cant.</th>
                      <th className="px-3 py-2 text-right w-32">Valor Unit.</th>
                      <th className="px-3 py-2 text-center w-28">Período</th>
                      <th className="px-3 py-2 text-right w-28">V. Mensual</th>
                      <th className="px-3 py-2 text-right w-32">V. Total</th>
                      <th className="w-10"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {catItems.map(item => (
                      <tr key={item.id}
                        className={`group border-b border-surface-50 hover:bg-brand-50/30 transition-colors ${locked ? '' : 'cursor-pointer'}`}
                        onClick={() => { if (!locked) setModal({ category: cat.key, item }); }}>
                        <td className="px-4 py-2.5 text-brand-900 text-sm">{item.label}</td>
                        <td className="px-3 py-2.5 text-right font-mono text-xs text-surface-500">{item.cantidad}</td>
                        <td className="px-3 py-2.5 text-right font-mono text-xs text-surface-600">{fm(item.valor_unitario)}</td>
                        <td className="px-3 py-2.5 text-center">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-surface-100 rounded-full text-[10px] text-surface-500 font-mono whitespace-nowrap" title={rangeText(startDate, item.mes_inicio, item.mes_fin || projectMonths)}>
                            {monthName(startDate, 1) ? monthRange(startDate, item.mes_inicio, item.mes_fin || projectMonths) : `M${item.mes_inicio}–M${item.mes_fin || projectMonths}`}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-xs text-brand-600">{fm(item.valor_mensual)}</td>
                        <td className="px-3 py-2.5 text-right font-mono text-xs font-semibold text-brand-900">{fm(item.valor_total)}</td>
                        <td className="px-2" onClick={e => handleDelete(item.id, e)}>
                          {!locked && (
                            <button className="w-7 h-7 rounded-lg hover:bg-red-50 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                              <Trash2 className="w-3.5 h-3.5 text-red-400"/>
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          );
        })}
      </div>

      {/* Modal */}
      {modal && (
        <ExpenseModal
          projectId={projectId}
          projectMonths={projectMonths}
          startDate={startDate}
          category={modal.category}
          item={modal.item || null}
          onSave={handleSave}
          onClose={() => setModal(null)}
        />
      )}
    </>
  );
}

// ═══ FLUJO MENSUAL (matriz horizontal + gráfico de egresos) ═══
function MonthlyTab({ projectId, startDate = null }) {
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState('matrix');

  useEffect(()=>{
    budgetAPI.monthly(projectId).then(({data})=>setData(data.data)).catch(()=>{}).finally(()=>setLoading(false));
  }, [projectId]);

  if(loading) return <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-brand-500"/></div>;
  if(data.length===0) return <p className="text-center py-8 text-surface-400 text-sm">Agregue personal o gastos para ver la proyección mensual</p>;

  const chartData = data.map(m=>({name:m.label || `M${m.month}`, Nómina:m.payroll, Honorarios:m.contractors, Gastos:m.expenses, Total:m.total}));
  const grandTotal = data.reduce((s,m)=>s+m.total,0);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h4 className="text-sm font-bold text-brand-900">Flujo mensual del presupuesto</h4>
          <p className="text-xs text-surface-400">Ingresos, gastos por ítem y resultado (UC, UD, UR) mes a mes, en horizontal. Egresos proyectados: <b className="text-brand-800">{fm(grandTotal)}</b> en {data.length} meses{monthName(startDate, 1) ? ` (${monthRange(startDate, 1, data.length)})` : ''}.</p>
        </div>
        <div className="flex gap-1 bg-surface-100 rounded-lg p-0.5 flex-shrink-0">
          <button onClick={()=>setView('matrix')} className={`px-3 py-1 text-xs rounded-md transition-all ${view==='matrix'?'bg-white shadow text-brand-700 font-medium':'text-surface-500'}`}>Matriz</button>
          <button onClick={()=>setView('chart')} className={`px-3 py-1 text-xs rounded-md transition-all ${view==='chart'?'bg-white shadow text-brand-700 font-medium':'text-surface-500'}`}>Gráfico</button>
        </div>
      </div>

      {view==='matrix' && <MonthlyMatrix projectId={projectId} modes={['planned']} />}

      {view==='chart' && (
        <div className="bg-white rounded-xl border border-surface-100 p-4">
          <ResponsiveContainer width="100%" height={300}>
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0"/>
              <XAxis dataKey="name" tick={{fontSize:11, fill:'#94A3B8'}}/>
              <YAxis tick={{fontSize:11, fill:'#94A3B8'}} tickFormatter={v=>v>=1e6?`${(v/1e6).toFixed(0)}M`:`${(v/1e3).toFixed(0)}K`}/>
              <Tooltip formatter={v=>fm(v)} contentStyle={{backgroundColor:'#0A1F3A',border:'none',borderRadius:'8px',color:'#fff',fontSize:'12px'}}/>
              <Legend wrapperStyle={{fontSize:'12px'}}/>
              <Bar dataKey="Nómina" fill="#3B82F6" stackId="a" radius={[0,0,0,0]}/>
              <Bar dataKey="Honorarios" fill="#8B5CF6" stackId="a"/>
              <Bar dataKey="Gastos" fill="#F59E0B" stackId="a" radius={[4,4,0,0]}/>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}

// ═══ LÍNEA BASE: modal genérico de acción (enviar / aprobar / rechazar) ═══
function ActionModal({ title, description, label, placeholder, required = false, confirmLabel, tone = 'brand', icon: Icon, onConfirm, onClose }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const toneBtn = tone === 'red' ? 'bg-red-600 hover:bg-red-700' : tone === 'emerald' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-brand-600 hover:bg-brand-700';
  const submit = async () => {
    if (required && !text.trim()) { setErr('Este campo es obligatorio'); return; }
    setBusy(true); setErr('');
    try { await onConfirm(text.trim()); }
    catch (e) { setErr(e?.response?.data?.error || 'No se pudo completar la acción'); setBusy(false); }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md mx-4 overflow-hidden animate-slide-up" onClick={e=>e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-surface-100">
          <h3 className="text-sm font-bold text-brand-900 flex items-center gap-2">{Icon && <Icon className="w-4 h-4 text-brand-600"/>}{title}</h3>
          <button onClick={onClose} className="w-8 h-8 rounded-lg hover:bg-surface-100 flex items-center justify-center"><X className="w-4 h-4 text-surface-400"/></button>
        </div>
        <div className="px-5 py-4 space-y-3">
          {description && <p className="text-xs text-surface-500">{description}</p>}
          <div>
            <label className="block text-xs font-semibold text-brand-800 mb-1">{label}{required && ' *'}</label>
            <textarea value={text} onChange={e=>setText(e.target.value)} rows={3} placeholder={placeholder} className="input-field text-sm w-full resize-none"/>
          </div>
          {err && <p className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2">{err}</p>}
        </div>
        <div className="flex justify-end gap-2 px-5 py-3 border-t border-surface-100 bg-surface-50">
          <button onClick={onClose} className="btn-ghost text-sm">Cancelar</button>
          <button onClick={submit} disabled={busy} className={`flex items-center gap-2 px-4 py-2 text-white text-sm font-semibold rounded-lg disabled:opacity-60 ${toneBtn}`}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin"/> : null}{confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

// ═══ LÍNEA BASE: barra de estado ═══
const STEP_LABEL = { gp: 'Gerente de Programa', dg: 'Director General' };

function BaselineBar({ projectId, info, perms, onChanged, onOpenVersions, onOpenFicha }) {
  const [action, setAction] = useState(null); // 'submit' | 'approve' | 'reject'
  const [busy, setBusy] = useState(false);

  if (!info) return null;
  const { state, pending_version_id, baseline_version, current_version, open_change, versions = [] } = info;
  const pending = versions.find(v => v.id === pending_version_id) || versions.find(v => v.status === 'en_aprobacion') || null;
  const step = pending?.approved_pm_at ? 'dg' : 'gp';
  const canSubmit = perms.isGP || perms.isAdmin;
  const canAdopt = perms.isCEO || perms.isAdmin;
  const canDecide = perms.isAdmin || (step === 'gp' && perms.isPMO) || (step === 'dg' && perms.isCEO);

  // Ejecuta la acción y notifica el éxito; el error se propaga para que quien llama lo muestre.
  const run = async (fn, okMsg) => {
    setBusy(true);
    try { const r = await fn(); onChanged(r?.data?.message || okMsg, 'success'); }
    finally { setBusy(false); }
  };

  const adopt = async () => {
    if (!window.confirm('Se registrará el presupuesto actual como línea base APROBADA de forma retroactiva (sin pasar por la aprobación en dos pasos). A partir de ese momento el presupuesto queda bloqueado y los ajustes se hacen con Ajustes presupuestales en Control de cambios.\n\n¿Desea continuar?')) return;
    try { await run(() => budgetAPI.versionAdopt(projectId, ''), 'Presupuesto adoptado como línea base'); }
    catch (e) { onChanged(e?.response?.data?.error || 'No se pudo adoptar la línea base', 'error'); }
  };

  const versionsBtn = (
    <>
      <button onClick={onOpenFicha} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white text-brand-700 text-xs font-medium hover:bg-brand-50 border border-brand-200 transition-colors" title="Línea base, versiones y ejecutado en columnas, con la misma estructura de cuentas">
        <LayoutGrid className="w-3.5 h-3.5"/> Ficha comité
      </button>
      <button onClick={onOpenVersions} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white text-brand-700 text-xs font-medium hover:bg-brand-50 border border-brand-200 transition-colors">
        <History className="w-3.5 h-3.5"/> Versiones{versions.length ? ` (${versions.length})` : ''}
      </button>
    </>
  );

  let body = null;
  if (state === 'libre') {
    body = (
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-surface-50 border border-surface-200 rounded-xl">
        <div className="flex items-center gap-2 text-sm text-surface-600">
          <ClipboardCheck className="w-4 h-4 text-surface-400"/>
          <span>Sin línea base aprobada. El presupuesto es editable.</span>
          {open_change && <span className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-0.5">Control de cambios #{open_change.change_number} en curso</span>}
        </div>
        <div className="flex items-center gap-2">
          {!open_change && canSubmit && (
            <button onClick={()=>setAction('submit')} disabled={busy} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-600 text-white text-xs font-semibold hover:bg-brand-700 disabled:opacity-60 transition-colors">
              <Send className="w-3.5 h-3.5"/> Enviar línea base a aprobación
            </button>
          )}
          {!open_change && canAdopt && (
            <button onClick={adopt} disabled={busy} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white text-surface-700 text-xs font-medium hover:bg-surface-100 border border-surface-300 disabled:opacity-60 transition-colors" title="Para proyectos en curso: registra el presupuesto actual como línea base aprobada retroactivamente">
              <ClipboardCheck className="w-3.5 h-3.5"/> Adoptar como línea base
            </button>
          )}
          {versionsBtn}
        </div>
      </div>
    );
  } else if (state === 'en_aprobacion') {
    body = (
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-amber-50 border border-amber-200 rounded-xl">
        <div className="flex items-start gap-2 text-sm text-amber-900">
          <ClipboardCheck className="w-4 h-4 text-amber-600 mt-0.5"/>
          <div>
            <p className="font-semibold">Línea base V{pending?.version_number ?? '?'} en aprobación — pendiente: {STEP_LABEL[step]}</p>
            <p className="text-xs text-amber-700">
              Enviada por {pending?.requested_by_name || '—'} el {fdt(pending?.requested_at)}.
              {pending?.approved_pm_at && <> Aprobada por {STEP_LABEL.gp} ({pending.approved_pm_name || '—'}) el {fdt(pending.approved_pm_at)}.</>}
              {' '}El presupuesto está bloqueado mientras se decide.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {canDecide && pending && (
            <>
              <button onClick={()=>setAction('approve')} disabled={busy} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-60 transition-colors">
                <CheckCircle2 className="w-3.5 h-3.5"/> Aprobar
              </button>
              <button onClick={()=>setAction('reject')} disabled={busy} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white text-red-700 text-xs font-semibold hover:bg-red-50 border border-red-200 disabled:opacity-60 transition-colors">
                <XCircle className="w-3.5 h-3.5"/> Rechazar
              </button>
            </>
          )}
          {versionsBtn}
        </div>
      </div>
    );
  } else {
    body = (
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-blue-50 border border-blue-200 rounded-xl">
        <div className="flex items-start gap-2 text-sm text-blue-900">
          <Lock className="w-4 h-4 text-blue-600 mt-0.5"/>
          <div>
            <p className="font-semibold">
              Línea base V{baseline_version?.version_number ?? '?'} aprobada el {fd(baseline_version?.implemented_at)}.
              {' '}Versión vigente: V{current_version?.version_number ?? baseline_version?.version_number ?? '?'}.
            </p>
            <p className="text-xs text-blue-700">
              Los ajustes se hacen con un Ajuste presupuestal en Control de cambios (Ejecución → Cambios).
              {open_change && <> Control de cambios #{open_change.change_number} en curso ({open_change.status}).</>}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">{versionsBtn}</div>
      </div>
    );
  }

  return (
    <>
      {body}
      {action === 'submit' && (
        <ActionModal title="Enviar línea base a aprobación" icon={Send}
          description="Se tomará una fotografía del presupuesto actual (ingresos, flujo, nómina, honorarios y gastos) como línea base. Mientras esté en aprobación el presupuesto queda bloqueado. Debe aprobarla primero el Gerente de Programa y luego el Director General."
          label="Notas para los aprobadores" placeholder="Opcional" confirmLabel="Enviar a aprobación"
          onClose={()=>setAction(null)}
          onConfirm={async (notes) => { await run(() => budgetAPI.versionSubmit(projectId, notes), 'Línea base enviada a aprobación'); setAction(null); }}/>
      )}
      {action === 'approve' && pending && (
        <ActionModal title={`Aprobar línea base V${pending.version_number}`} icon={CheckCircle2} tone="emerald"
          description={step === 'gp' ? 'Registra la aprobación del Gerente de Programa. Quedará pendiente la del Director General.' : 'Registra la aprobación del Director General. La línea base quedará aprobada y el presupuesto bloqueado.'}
          label="Comentario" placeholder="Opcional" confirmLabel="Aprobar"
          onClose={()=>setAction(null)}
          onConfirm={async (comment) => { await run(() => budgetAPI.versionApprove(projectId, pending.id, comment), 'Aprobación registrada'); setAction(null); }}/>
      )}
      {action === 'reject' && pending && (
        <ActionModal title={`Rechazar línea base V${pending.version_number}`} icon={XCircle} tone="red"
          description="La versión quedará rechazada y el presupuesto volverá a ser editable para corregirlo y enviarlo de nuevo."
          label="Motivo del rechazo" placeholder="Explique qué debe corregirse" required confirmLabel="Rechazar"
          onClose={()=>setAction(null)}
          onConfirm={async (reason) => { await run(() => budgetAPI.versionReject(projectId, pending.id, reason), 'Línea base rechazada'); setAction(null); }}/>
      )}
    </>
  );
}

// ═══ LÍNEA BASE: modal de versiones y comparación ═══
const FUENTE_LABEL = { income:'Ingresos', income_schedule:'Flujo de ingresos', payroll:'Nómina', contractors:'Honorarios', expenses:'Gastos' };
const INCOME_FUENTES = new Set(['income', 'income_schedule']);
const ACTION_LABEL = { agregar:'Agregar', modificar:'Modificar', retirar:'Retirar' };
const ACTION_CLS = { agregar:'bg-emerald-100 text-emerald-700', modificar:'bg-blue-100 text-blue-700', retirar:'bg-red-100 text-red-700' };
const STATUS_CLS = { aprobada:'bg-emerald-100 text-emerald-700', en_aprobacion:'bg-amber-100 text-amber-700', rechazada:'bg-red-100 text-red-700' };
const STATUS_LABEL = { aprobada:'Aprobada', en_aprobacion:'En aprobación', rechazada:'Rechazada' };

// Color del delta: en egresos, más es rojo; en ingresos (y margen), más es verde.
function deltaCls(delta, isIncome) {
  const d = parseFloat(delta) || 0;
  if (Math.abs(d) < 1) return 'text-surface-400';
  const good = isIncome ? d > 0 : d < 0;
  return good ? 'text-emerald-600' : 'text-red-600';
}
const fmDelta = d => { const v = parseFloat(d) || 0; return (v > 0 ? '+' : '') + fm(v); };

function VersionsModal({ projectId, info, onClose }) {
  const versions = [...(info?.versions || [])].sort((a, b) => b.version_number - a.version_number);
  const [cmp, setCmp] = useState(null);      // { title, data }
  const [cmpLoading, setCmpLoading] = useState(false);
  const [cmpErr, setCmpErr] = useState('');

  const prevApproved = v => versions.filter(x => x.status === 'aprobada' && x.version_number < v.version_number).sort((a, b) => b.version_number - a.version_number)[0] || null;

  const compare = async (fromId, toId, title) => {
    setCmpLoading(true); setCmpErr('');
    try { const r = await budgetAPI.versionCompare(projectId, fromId, toId); setCmp({ title, data: r.data.data }); }
    catch (e) { setCmpErr(e?.response?.data?.error || 'No se pudo cargar la comparación'); }
    finally { setCmpLoading(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-6xl mx-4 max-h-[90vh] flex flex-col overflow-hidden animate-slide-up" onClick={e=>e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-surface-100">
          <div className="flex items-center gap-2">
            {cmp && <button onClick={()=>setCmp(null)} className="w-8 h-8 rounded-lg hover:bg-surface-100 flex items-center justify-center" title="Volver a la lista"><ArrowLeft className="w-4 h-4 text-surface-500"/></button>}
            <h3 className="text-sm font-bold text-brand-900 flex items-center gap-2">
              {cmp ? <><GitCompare className="w-4 h-4 text-brand-600"/> {cmp.title}</> : <><History className="w-4 h-4 text-brand-600"/> Versiones del presupuesto</>}
            </h3>
          </div>
          <button onClick={onClose} className="w-8 h-8 rounded-lg hover:bg-surface-100 flex items-center justify-center"><X className="w-4 h-4 text-surface-400"/></button>
        </div>

        <div className="overflow-auto p-5">
          {cmpLoading && <div className="flex justify-center py-10"><Loader2 className="w-5 h-5 animate-spin text-brand-500"/></div>}
          {cmpErr && <p className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2 mb-3">{cmpErr}</p>}

          {!cmpLoading && !cmp && (
            versions.length === 0 ? (
              <p className="text-sm text-surface-400 text-center py-8">Aún no hay versiones registradas.</p>
            ) : (
              <table className="w-full text-xs">
                <thead><tr className="bg-surface-50 text-[10px] font-semibold text-surface-400 uppercase">
                  <th className="px-3 py-2 text-left">Versión</th>
                  <th className="px-3 py-2 text-left">Tipo</th>
                  <th className="px-3 py-2 text-left">Estado</th>
                  <th className="px-3 py-2 text-left">Cambio</th>
                  <th className="px-3 py-2 text-right">Ingresos</th>
                  <th className="px-3 py-2 text-right">Egresos</th>
                  <th className="px-3 py-2 text-right">Margen</th>
                  <th className="px-3 py-2 text-left">Solicitó</th>
                  <th className="px-3 py-2 text-left">Aprobó GP</th>
                  <th className="px-3 py-2 text-left">Aprobó DG</th>
                  <th className="px-3 py-2 text-left">Fecha</th>
                  <th className="px-3 py-2"></th>
                </tr></thead>
                <tbody>
                  {versions.map(v => {
                    const prev = prevApproved(v);
                    const isCurrent = info?.current_version?.id === v.id;
                    const isBaseline = info?.baseline_version?.id === v.id;
                    return (
                      <tr key={v.id} className="border-b border-surface-50 hover:bg-surface-50/60 align-top">
                        <td className="px-3 py-2 font-mono font-bold text-brand-900">
                          V{v.version_number}
                          {isBaseline && <span className="ml-1 text-[9px] px-1 rounded bg-blue-100 text-blue-700 font-sans font-medium">Línea base</span>}
                          {isCurrent && <span className="ml-1 text-[9px] px-1 rounded bg-brand-100 text-brand-700 font-sans font-medium">Vigente</span>}
                        </td>
                        <td className="px-3 py-2 text-surface-600">{v.kind === 'linea_base' ? 'Línea base' : 'Control de cambios'}</td>
                        <td className="px-3 py-2">
                          <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${STATUS_CLS[v.status] || 'bg-surface-100 text-surface-500'}`}>{STATUS_LABEL[v.status] || v.status}</span>
                          {v.status === 'rechazada' && v.rejection_reason && <p className="text-[10px] text-red-600 mt-1 max-w-[160px]" title={v.rejection_reason}>{v.rejected_by_name ? `${v.rejected_by_name}: ` : ''}{v.rejection_reason}</p>}
                        </td>
                        <td className="px-3 py-2 text-surface-600">{v.change_number ? <span title={v.change_title || ''}>#{v.change_number}{v.change_title ? ` · ${v.change_title}` : ''}</span> : '—'}</td>
                        <td className="px-3 py-2 text-right font-mono text-emerald-700">{fm(v.total_ingresos)}</td>
                        <td className="px-3 py-2 text-right font-mono text-red-700">{fm(v.total_egresos)}</td>
                        <td className={`px-3 py-2 text-right font-mono font-semibold ${(parseFloat(v.margen)||0) >= 0 ? 'text-blue-700' : 'text-red-700'}`}>{fm(v.margen)}</td>
                        <td className="px-3 py-2 text-surface-600">{v.requested_by_name || '—'}<br/><span className="text-[10px] text-surface-400">{fdt(v.requested_at)}</span></td>
                        <td className="px-3 py-2 text-surface-600">{v.approved_pm_name ? <>{v.approved_pm_name}<br/><span className="text-[10px] text-surface-400">{fdt(v.approved_pm_at)}</span></> : '—'}</td>
                        <td className="px-3 py-2 text-surface-600">{v.approved_dg_name ? <>{v.approved_dg_name}<br/><span className="text-[10px] text-surface-400">{fdt(v.approved_dg_at)}</span></> : '—'}</td>
                        <td className="px-3 py-2 text-surface-600 whitespace-nowrap">{fd(v.implemented_at || v.rejected_at || v.requested_at)}</td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <div className="flex flex-col gap-1">
                            <button disabled={!prev} onClick={()=>compare(prev.id, v.id, `V${prev.version_number} → V${v.version_number}`)}
                              className="text-[10px] px-2 py-0.5 rounded border border-surface-200 text-surface-600 hover:bg-surface-100 disabled:opacity-40 disabled:cursor-not-allowed"
                              title={prev ? `Diferencias entre V${prev.version_number} y V${v.version_number}` : 'No hay una versión aprobada anterior'}>Comparar con anterior</button>
                            <button onClick={()=>compare(v.id, 'live', `V${v.version_number} → Presupuesto actual`)}
                              className="text-[10px] px-2 py-0.5 rounded border border-brand-200 text-brand-700 hover:bg-brand-50">Comparar con actual</button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )
          )}

          {!cmpLoading && cmp && <CompareView data={cmp.data}/>}
        </div>
      </div>
    </div>
  );
}

function CompareView({ data }) {
  if (!data) return null;
  const { from, to, changes = [], totals_before = {}, totals_after = {}, delta = {} } = data;
  const rows = [
    { key:'ingresos', label:'Ingresos', income:true },
    { key:'egresos', label:'Egresos', income:false },
    { key:'margen', label:'Margen', income:true },
  ];
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-3">
        {rows.map(r => (
          <div key={r.key} className="p-3 rounded-lg border border-surface-100 bg-surface-50">
            <p className="text-[10px] font-semibold uppercase text-surface-500 mb-1">{r.label}</p>
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="text-surface-500" title={from?.label}>{fm(totals_before[r.key])}</span>
              <span className="text-surface-300">→</span>
              <span className="font-semibold text-brand-900" title={to?.label}>{fm(totals_after[r.key])}</span>
            </div>
            <p className={`text-sm font-mono font-bold mt-1 ${deltaCls(delta[r.key], r.income)}`}>{fmDelta(delta[r.key])}</p>
          </div>
        ))}
      </div>
      <p className="text-xs text-surface-500">Antes: <b>{from?.label}</b> · Después: <b>{to?.label}</b> · {changes.length} {changes.length === 1 ? 'diferencia' : 'diferencias'}</p>
      {changes.length === 0 ? (
        <p className="text-sm text-surface-400 text-center py-6 bg-surface-50 rounded-xl border border-dashed border-surface-200">No hay diferencias entre las dos versiones.</p>
      ) : (
        <table className="w-full text-xs">
          <thead><tr className="bg-surface-50 text-[10px] font-semibold text-surface-400 uppercase">
            <th className="px-3 py-2 text-left">Fuente</th>
            <th className="px-3 py-2 text-left">Ítem</th>
            <th className="px-3 py-2 text-left">Acción</th>
            <th className="px-3 py-2 text-right">Antes</th>
            <th className="px-3 py-2 text-right">Después</th>
            <th className="px-3 py-2 text-right">Diferencia</th>
          </tr></thead>
          <tbody>
            {changes.map((c, i) => {
              const isIncome = INCOME_FUENTES.has(c.fuente);
              return (
                <tr key={`${c.fuente}-${c.item_id}-${i}`} className="border-b border-surface-50">
                  <td className="px-3 py-2 text-surface-600">{FUENTE_LABEL[c.fuente] || c.fuente}</td>
                  <td className="px-3 py-2 text-brand-900">
                    {c.label || `#${c.item_id}`}
                    {c.action === 'modificar' && c.fields?.length > 0 && <p className="text-[10px] text-surface-400">Campos: {c.fields.join(', ')}</p>}
                  </td>
                  <td className="px-3 py-2"><span className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${ACTION_CLS[c.action] || ''}`}>{ACTION_LABEL[c.action] || c.action}</span></td>
                  <td className="px-3 py-2 text-right font-mono text-surface-500">{fm(c.before)}</td>
                  <td className="px-3 py-2 text-right font-mono text-surface-800">{fm(c.after)}</td>
                  <td className={`px-3 py-2 text-right font-mono font-semibold ${deltaCls(c.delta, isIncome)}`}>{fmDelta(c.delta)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

// ═══ MAIN PANEL ═══
export default function BudgetPanel({ projectId, perms = {} }) {
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [subTab, setSubTab] = useState('resultado');
  const [initializing, setInitializing] = useState(false);
  const [toast, setToast] = useState(null);
  const [versionsInfo, setVersionsInfo] = useState(null);
  const [showVersions, setShowVersions] = useState(false);
  const [showFicha, setShowFicha] = useState(false);

  const loadVersions = useCallback(async()=>{try{const{data}=await budgetAPI.versions(projectId);setVersionsInfo(data.data||null);}catch{setVersionsInfo(null);}}, [projectId]);
  const load = useCallback(async()=>{try{const{data}=await budgetAPI.summary(projectId);setSummary(data.data);}catch{}finally{setLoading(false);} loadVersions();}, [projectId, loadVersions]);
  useEffect(()=>{load();},[load]);

  const notify = (msg, type='success') => { setToast({msg, type}); setTimeout(()=>setToast(null), type==='error'?4500:3500); };
  const budgetState = versionsInfo?.state || 'libre';
  const locked = budgetState !== 'libre';

  const handleInit = async()=>{setInitializing(true);try{await budgetAPI.init(projectId);await budgetAPI.pucInit(projectId).catch(()=>{});await budgetAPI.deductionsInit(projectId).catch(()=>{});setToast({msg:'Presupuesto inicializado',type:'success'});setTimeout(()=>setToast(null),3000);load();}catch{}finally{setInitializing(false);}};

  if(loading) return <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-brand-500"/></div>;

  if(!summary?.initialized) {
    return (
      <div className="text-center py-12">
        <DollarSign className="w-10 h-10 text-surface-200 mx-auto mb-3"/>
        <p className="text-sm text-surface-400 mb-6">Inicialice el presupuesto para comenzar</p>
        <button onClick={handleInit} disabled={initializing} className="btn-primary flex items-center gap-2 mx-auto">
          {initializing?<Loader2 className="w-4 h-4 animate-spin"/>:<Settings className="w-4 h-4"/>} Inicializar Presupuesto
        </button>
      </div>
    );
  }

  const s = summary;
  const margenColor = s.margen >= 0 ? 'text-blue-700' : 'text-red-700';
  const pm = s.project_months || 12;
  const startDate = s.start_date || null;

  return (
    <div className="space-y-4">
      {toast && <div className={`fixed top-4 right-4 z-50 flex items-center gap-2 px-4 py-3 rounded-lg shadow-lg text-sm font-medium animate-slide-up ${toast.type==='error'?'bg-red-600 text-white':'bg-emerald-600 text-white'}`}>{toast.msg}</div>}

      {/* Export & Sync */}
      <div className="flex justify-end gap-2">
        <button onClick={async()=>{try{await budgetAPI.syncValue(projectId);setToast({msg:'Valor del contrato sincronizado con presupuesto',type:'success'});setTimeout(()=>setToast(null),3000);load();}catch(e){setToast({msg:e.response?.data?.error||'Error sincronizando',type:'error'});setTimeout(()=>setToast(null),4000);}}}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-50 text-blue-700 text-xs font-medium hover:bg-blue-100 border border-blue-200 transition-colors"
          title="Actualiza las filas base de Ingresos (contrato sin IVA, IVA, total) con el valor actual del contrato. No modifica el flujo de pagos ni los montos ingresados manualmente.">
          <RefreshCw className="w-3.5 h-3.5"/> Sincronizar Valor
        </button>
        <button onClick={async()=>{try{const r=await exportsAPI.budgetToExcel(projectId);const url=URL.createObjectURL(new Blob([r.data]));const a=document.createElement('a');a.href=url;a.download=`Presupuesto_${projectId}.xlsx`;a.click();URL.revokeObjectURL(url);}catch(e){alert('Error: '+e.message)}}}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 text-xs font-medium hover:bg-emerald-100 border border-emerald-200 transition-colors">
          <Download className="w-3.5 h-3.5"/> Exportar Excel
        </button>
      </div>

      {/* Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="p-3 bg-emerald-50 rounded-lg border border-emerald-100"><p className="text-[10px] text-emerald-600 font-semibold uppercase mb-0.5" title="Valor sin IVA del flujo de ingresos">Ingresos (sin IVA)</p><p className="text-lg font-display font-bold text-emerald-700">{fm(s.total_ingresos)}</p></div>
        <div className="p-3 bg-red-50 rounded-lg border border-red-100"><p className="text-[10px] text-red-600 font-semibold uppercase mb-0.5" title="Nómina, honorarios, gastos operativos, estampillas, financieros (GMF) y cuentas PUC directas">Egresos</p><p className="text-lg font-display font-bold text-red-700">{fm(s.total_egresos)}</p></div>
        <div className={`p-3 rounded-lg border ${s.margen>=0?'bg-blue-50 border-blue-100':'bg-red-50 border-red-200'}`}><p className={`text-[10px] font-semibold uppercase mb-0.5 ${margenColor}`}>Margen ({s.margen_pct.toFixed(1)}%)</p><p className={`text-lg font-display font-bold ${margenColor}`}>{fm(s.margen)}</p></div>
        <div className="p-3 bg-surface-50 rounded-lg border border-surface-100" title={startDate ? `Mes 1 = ${monthName(startDate, 1)} (fecha de inicio ${fd(startDate)})` : 'El proyecto no tiene fecha de inicio: los meses se muestran como Mes 1, Mes 2...'}>
          <p className="text-[10px] text-surface-500 font-semibold uppercase mb-0.5">Plazo</p>
          <p className="text-lg font-display font-bold text-brand-900">{pm} meses</p>
          {startDate ? <p className="text-[10px] text-brand-600 font-medium">{monthRange(startDate, 1, pm)}</p> : <p className="text-[10px] text-amber-600 flex items-center gap-1"><AlertCircle className="w-3 h-3"/> Sin fecha de inicio</p>}
        </div>
      </div>

      {/* Línea base: estado y acciones */}
      <BaselineBar projectId={projectId} info={versionsInfo} perms={perms}
        onChanged={(msg, type) => { notify(msg, type); if (type !== 'error') { load(); } }}
        onOpenVersions={() => setShowVersions(true)} onOpenFicha={() => setShowFicha(true)} />
      {showVersions && <VersionsModal projectId={projectId} info={versionsInfo} onClose={() => setShowVersions(false)} />}
      {showFicha && <BudgetFichaModal projectId={projectId} onClose={() => setShowFicha(false)} />}

      {/* Sub-tabs */}
      <div className="flex gap-1 border-b border-surface-100 overflow-x-auto">
        {SUB_TABS.map(t=>{const I=t.icon;return(
          <button key={t.id} onClick={()=>setSubTab(t.id)} className={`flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium border-b-2 transition-all whitespace-nowrap ${subTab===t.id?'border-brand-600 text-brand-700':'border-transparent text-surface-400 hover:text-brand-600'}`}><I className="w-3.5 h-3.5"/>{t.label}</button>
        );})}
      </div>

      {/* Tab content */}
      <div>
        {subTab==='resultado' && <FinancialSummaryTab projectId={projectId} perms={perms}/>}
        {subTab==='ingresos' && <IncomeTab projectId={projectId} projectMonths={pm} startDate={startDate} onUpdate={load} locked={locked}/>}
        {subTab==='payroll' && <PayrollTab projectId={projectId} projectMonths={pm} startDate={startDate} onUpdate={load} locked={locked} perms={perms}/>}
        {subTab==='contractors' && <ContractorsTab projectId={projectId} projectMonths={pm} startDate={startDate} onUpdate={load} locked={locked}/>}
        {subTab==='expenses' && <ExpensesTab projectId={projectId} projectMonths={pm} startDate={startDate} onUpdate={load} locked={locked}/>}
        {subTab==='puc' && <PUCTab projectId={projectId} perms={perms}/>}
        {subTab==='monthly' && <MonthlyTab projectId={projectId} startDate={startDate}/>}
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════
// FINANCIAL SUMMARY TAB (Estado de Resultados)
// ═══════════════════════════════════════════
function DesvBadge({ val }) {
  if (val === 0) return <span className="text-xs text-surface-400">—</span>;
  const pos = val > 0;
  return (
    <span className={`text-xs font-semibold ${pos ? 'text-emerald-600' : 'text-red-600'}`}>
      {pos ? '▲' : '▼'} {fm(Math.abs(val))}
    </span>
  );
}

function FinancialSummaryTab({ projectId, perms }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState('presupuesto'); // 'presupuesto' | 'real' | 'comparacion'
  const [gncEdit, setGncEdit] = useState(null); // {id, valor}
  const [addingGnc, setAddingGnc] = useState(false);
  const [newGnc, setNewGnc] = useState({ nombre: '', valor: '' });

  const load = async () => {
    try { const r = await budgetAPI.financialSummary(projectId); setData(r.data.data); } catch (e) { console.error(e); } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [projectId]);

  if (loading) return <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-brand-500"/></div>;
  if (!data) return <p className="text-sm text-surface-400 text-center py-8">No hay datos. Inicialice el presupuesto primero.</p>;
  const d = data;
  const ej = d.ejecucion || {};
  const tieneEjecucion = (ej.egresos_ejecutados || 0) > 0;
  const rp = d.retenciones_pres || {};
  const rr = ej.retenciones_real || {};

  const saveGnc = async (id, valor) => {
    try { await budgetAPI.deductionsUpdate(projectId, id, { valor: parseFloat(valor)||0 }); setGncEdit(null); load(); } catch {}
  };
  const addGnc = async () => {
    if (!newGnc.nombre) return;
    try {
      await budgetAPI.deductionsAdd(projectId, { codigo:'GNC', nombre: newGnc.nombre, tipo:'gnc', valor: parseFloat(newGnc.valor)||0 });
      setNewGnc({ nombre:'', valor:'' }); setAddingGnc(false); load();
    } catch {}
  };

  return (
    <div className="space-y-4">
      {/* Header + toggle */}
      <div className="bg-brand-50 rounded-xl p-4 border border-brand-100">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-display font-bold text-brand-900 text-sm mb-0.5">Estado de Resultados del Proyecto</h3>
            <p className="text-xs text-brand-600">Cálculo automático basado en ingresos, cuentas PUC, nómina, contratistas, gastos y deducciones</p>
          </div>
          <div className="flex rounded-lg border border-brand-200 overflow-hidden text-xs font-semibold">
            {[['presupuesto','Presupuestado'],['real','Real Ejecutado'],['comparacion','Comparación']].map(([id,label])=>(
              <button key={id} onClick={()=>setView(id)}
                className={`px-3 py-1.5 transition-colors ${view===id ? 'bg-brand-600 text-white' : 'text-brand-700 hover:bg-brand-100'}`}>
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
      {/* ── VISTA: PRESUPUESTADO ─────────────────────────────── */}
      {view === 'presupuesto' && (
        <>
          <div className="bg-white rounded-xl border border-surface-100 overflow-hidden text-sm">
            <div className="flex items-center justify-between px-4 py-2.5 bg-emerald-50 border-b border-emerald-200 font-bold">
              <div className="flex items-center gap-3"><span className="text-xs font-mono text-emerald-600 w-12">4</span><span className="text-emerald-800">INGRESOS <span className="text-[10px] font-normal text-emerald-600">(sin IVA)</span></span></div>
              <span className="text-emerald-800 font-display">{fm(d.ingresos_sin_iva)}</span>
            </div>
            <div className="flex items-center justify-between px-4 py-1.5 bg-emerald-50/50 border-b font-medium">
              <div className="flex items-center gap-3"><span className="text-xs font-mono text-surface-400 w-12">41</span><span className="text-surface-700">Operacionales</span></div>
              <span className="text-surface-700">{fm(d.ingresos_sin_iva)}</span>
            </div>
            <div className="flex items-center justify-between px-4 py-1 pl-12 text-[11px] border-b border-surface-50 text-surface-400">
              <span>IVA facturado (informativo, no es ingreso del proyecto)</span><span>{fm(d.iva)}</span>
            </div>
            {d.income_rows?.filter(r => r.tipo === 'ingreso' && !r.es_iva && !r.es_total_con_iva).map(r => (
              <div key={r.id} className="flex items-center justify-between px-4 py-1 pl-12 text-xs border-b border-surface-50">
                <span className="text-surface-500">{r.label}</span><span className="text-surface-600">{fm(r.value)}</span>
              </div>
            ))}
            <div className="h-2 bg-surface-50"/>
            <div className="flex items-center justify-between px-4 py-2.5 bg-red-50 border-b border-red-200 font-bold">
              <div className="flex items-center gap-3"><span className="text-xs font-mono text-red-600 w-12">5</span><span className="text-red-800">GASTOS</span></div>
              <span className="text-red-800 font-display">{fm(d.total_gastos)}</span>
            </div>
            <div className="flex items-center justify-between px-4 py-1.5 bg-surface-50 font-medium border-b">
              <div className="flex items-center gap-3"><span className="text-xs font-mono text-surface-400 w-14">5105</span><span className="text-surface-700">Gastos de personal</span></div>
              <span className="text-surface-700">{fm((d.total_payroll||0)+(d.total_contractors||0))}</span>
            </div>
            {d.total_payroll > 0 && <div className="flex items-center justify-between px-4 py-1.5 pl-12 text-xs border-b border-surface-50"><span className="text-surface-600">Nómina</span><span className="text-surface-700 font-medium">{fm(d.total_payroll)}</span></div>}
            {d.total_contractors > 0 && <div className="flex items-center justify-between px-4 py-1.5 pl-12 text-xs border-b border-surface-50"><span className="text-surface-600">Contratistas / Honorarios</span><span className="text-surface-700 font-medium">{fm(d.total_contractors)}</span></div>}
            {d.puc_accounts?.filter(a => a.cuenta.startsWith('5') && a.cuenta !== '5' && a.cuenta !== '5105' && parseFloat(a.valor||0) > 0).map(a => (
              <div key={a.id} className="flex items-center justify-between px-4 py-1.5 border-b border-surface-50 pl-8">
                <div className="flex items-center gap-3"><span className="text-xs font-mono text-surface-400 w-14">{a.cuenta}</span><span className="text-surface-600 text-xs">{a.nombre}</span></div>
                <span className="text-surface-700 text-xs">{fm(a.valor)}</span>
              </div>
            ))}
            {d.total_expenses > 0 && <div className="flex items-center justify-between px-4 py-1.5 pl-8 text-xs border-b border-surface-50"><span className="text-surface-600">Gastos operativos</span><span className="text-surface-700 font-medium">{fm(d.total_expenses)}</span></div>}
            {d.estampillas > 0 && <div className="flex items-center justify-between px-4 py-1.5 pl-8 border-b border-surface-50"><div className="flex items-center gap-3"><span className="text-xs font-mono text-surface-400 w-14">5195</span><span className="text-surface-600 text-xs">Estampillas</span></div><span className="text-surface-700 text-xs">{fm(d.estampillas)}</span></div>}
            {d.gastos_financieros > 0 && <div className="flex items-center justify-between px-4 py-1.5 pl-8 border-b border-surface-50"><div className="flex items-center gap-3"><span className="text-xs font-mono text-surface-400 w-14">5305</span><span className="text-surface-600 text-xs">Financieros (GMF sobre ingresos)</span></div><span className="text-surface-700 text-xs">{fm(d.gastos_financieros)}</span></div>}
            {d.puc_accounts?.filter(a => a.cuenta.startsWith('5') && a.cuenta !== '5' && a.cuenta !== '5105' && parseFloat(a.valor||0) === 0).length > 0 && (
              <details className="border-b border-surface-50">
                <summary className="px-4 py-1 pl-8 text-[10px] text-surface-300 cursor-pointer hover:text-surface-500">Cuentas PUC sin valor ({d.puc_accounts.filter(a => a.cuenta.startsWith('5') && a.cuenta !== '5' && a.cuenta !== '5105' && parseFloat(a.valor||0) === 0).length})</summary>
                {d.puc_accounts?.filter(a => a.cuenta.startsWith('5') && a.cuenta !== '5' && a.cuenta !== '5105' && parseFloat(a.valor||0) === 0).map(a => (
                  <div key={a.id} className="flex items-center justify-between px-4 py-1 pl-12 text-xs text-surface-300"><span>{a.cuenta} — {a.nombre}</span><span>-</span></div>
                ))}
              </details>
            )}
            <div className="h-2 bg-surface-50"/>
            {/* UC */}
            <div className={`flex items-center justify-between px-4 py-3 font-bold ${d.ganancia_contable >= 0 ? 'bg-yellow-50 border-y-2 border-yellow-300' : 'bg-red-50 border-y-2 border-red-300'}`}>
              <div className="flex items-center gap-3"><span className="text-xs font-mono w-12">UC</span><span>GANANCIA CONTABLE (4-5)</span></div>
              <span className={`font-display text-lg ${d.ganancia_contable >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>{fm(d.ganancia_contable)}</span>
            </div>
            {/* R = solo RETEFUENTE del flujo de ingresos */}
            {rp.retefuente > 0 && (
              <div className="flex items-center justify-between px-4 py-1.5 border-b border-surface-50 text-xs">
                <div className="flex items-center gap-3"><span className="font-mono text-surface-400 w-12">R</span><span className="text-surface-600">Retención en la Fuente</span></div>
                <span className="text-red-600 font-medium">{fm(rp.retefuente)}</span>
              </div>
            )}
            {/* AF = Activos Fijos de deducciones */}
            {d.deductions?.filter(x => x.tipo === 'activo_fijo').map(x => (
              <div key={x.id} className="flex items-center justify-between px-4 py-1.5 border-b border-surface-50 text-xs">
                <div className="flex items-center gap-3"><span className="font-mono text-surface-400 w-12">AF</span><span className="text-surface-600">{x.nombre} <span className="text-surface-400">(informativo, no se resta)</span></span></div>
                <span className="text-surface-500 font-medium">{fm(x.valor_final)}</span>
              </div>
            ))}
            <div className="h-1 bg-surface-50"/>
            {/* UD */}
            <div className={`flex items-center justify-between px-4 py-3 font-bold ${d.ganancia_distribuible >= 0 ? 'bg-yellow-50 border-y-2 border-yellow-300' : 'bg-red-50 border-y-2 border-red-300'}`}>
              <div className="flex items-center gap-3"><span className="text-xs font-mono w-12">UD</span><span>GANANCIA DISTRIBUIBLE (4-5-R)</span></div>
              <span className={`font-display text-lg ${d.ganancia_distribuible >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>{fm(d.ganancia_distribuible)}</span>
            </div>
            {/* GNC — editable inline */}
            {d.deductions?.filter(x => x.tipo === 'gnc').map(x => (
              <div key={x.id} className="flex items-center justify-between px-4 py-1.5 border-b border-surface-50 text-xs">
                <div className="flex items-center gap-3"><span className="font-mono text-surface-400 w-12">GNC</span><span className="text-surface-600">{x.nombre}</span></div>
                {gncEdit?.id === x.id
                  ? <div className="flex items-center gap-1">
                      <input type="number" value={gncEdit.valor} onChange={e=>setGncEdit({...gncEdit,valor:e.target.value})} className="w-28 px-2 py-0.5 border border-brand-300 rounded text-xs"/>
                      <button onClick={()=>saveGnc(x.id,gncEdit.valor)} className="text-brand-600 hover:text-brand-800 font-semibold px-1">✓</button>
                      <button onClick={()=>setGncEdit(null)} className="text-surface-400 hover:text-surface-600 px-1">✕</button>
                    </div>
                  : <div className="flex items-center gap-2">
                      <span className="text-red-600 font-medium">{fm(x.valor_final)}</span>
                      <button onClick={()=>setGncEdit({id:x.id,valor:x.valor_final})} className="text-surface-300 hover:text-brand-500"><Edit2 className="w-3 h-3"/></button>
                    </div>
                }
              </div>
            ))}
            {addingGnc
              ? <div className="flex items-center gap-2 px-4 py-2 border-b border-surface-50 text-xs">
                  <span className="font-mono text-surface-400 w-12">GNC</span>
                  <input placeholder="Concepto" value={newGnc.nombre} onChange={e=>setNewGnc({...newGnc,nombre:e.target.value})} className="flex-1 px-2 py-0.5 border border-brand-300 rounded text-xs"/>
                  <input type="number" placeholder="Valor" value={newGnc.valor} onChange={e=>setNewGnc({...newGnc,valor:e.target.value})} className="w-28 px-2 py-0.5 border border-brand-300 rounded text-xs"/>
                  <button onClick={addGnc} className="text-brand-600 hover:text-brand-800 font-semibold px-1">✓</button>
                  <button onClick={()=>{setAddingGnc(false);setNewGnc({nombre:'',valor:''}); }} className="text-surface-400 hover:text-surface-600 px-1">✕</button>
                </div>
              : <button onClick={()=>setAddingGnc(true)} className="w-full text-left px-4 py-1.5 text-xs text-surface-400 hover:text-brand-500 hover:bg-brand-50 border-b border-surface-50 flex items-center gap-2">
                  <Plus className="w-3 h-3"/> Agregar gasto no contabilizado (GNC)
                </button>
            }
            {/* Retenciones informativas (RETEICA, GMF, RETEIVA no afectan UD) */}
            {(rp.reteica > 0 || rp.gmf > 0 || rp.reteiva > 0) && (
              <details className="border-b border-surface-50">
                <summary className="px-4 py-1 pl-8 text-[10px] text-surface-300 cursor-pointer hover:text-surface-500">
                  Otras retenciones informativas (no reducen UD): RETEICA {fm(rp.reteica)}{rp.reteiva > 0 ? ` · RETEIVA ${fm(rp.reteiva)}` : ''}
                </summary>
              </details>
            )}
            <div className="h-1 bg-surface-50"/>
            {/* UR */}
            <div className={`flex items-center justify-between px-4 py-3 font-bold ${d.ganancia_real >= 0 ? 'bg-green-100 border-y-2 border-green-400' : 'bg-red-100 border-y-2 border-red-400'}`}>
              <div className="flex items-center gap-3"><span className="text-xs font-mono w-12">UR</span><span>GANANCIA REAL (4-5-GNC)</span></div>
              <span className={`font-display text-lg ${d.ganancia_real >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>{fm(d.ganancia_real)}</span>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            {[
              ['G. Contable (UC)', d.ganancia_contable_pct],
              ['G. Distribuible (UD)', d.ganancia_distribuible_pct],
              ['G. Real (UR)', d.ganancia_real_pct],
            ].map(([label, pct])=>(
              <div key={label} className={`p-3 rounded-lg border text-center ${(pct||0) >= 0 ? 'bg-yellow-50 border-yellow-200' : 'bg-red-50 border-red-200'}`}>
                <p className="text-[10px] font-semibold text-surface-500 uppercase">{label}</p>
                <p className={`text-xl font-display font-bold ${(pct||0) >= 0 ? 'text-yellow-700' : 'text-red-700'}`}>{(pct||0).toFixed(2)}%</p>
              </div>
            ))}
          </div>
        </>
      )}

      {/* ── VISTA: REAL EJECUTADO ────────────────────────────── */}
      {view === 'real' && (
        <>
          {!tieneEjecucion && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-sm text-amber-800">
              ⚠️ Aún no hay datos de ejecución registrados en el seguimiento presupuestal. Los valores mostrados corresponden al presupuesto planeado.
            </div>
          )}
          <div className="bg-white rounded-xl border border-surface-100 overflow-hidden text-sm">
            {/* 4 — INGRESOS REALES (facturado activo) */}
            <div className="flex items-center justify-between px-4 py-2.5 bg-emerald-50 border-b border-emerald-200 font-bold">
              <div className="flex items-center gap-3"><span className="text-xs font-mono text-emerald-600 w-12">4</span><span className="text-emerald-800">INGRESOS REALES (facturado, sin IVA)</span></div>
              <span className="text-emerald-800 font-display">{fm(ej.ingresos_facturados || 0)}</span>
            </div>
            {(ej.ingresos_facturados || 0) > 0 ? (
              <>
                {ej.ingresos_cobrados > 0 && (
                  <div className="flex items-center justify-between px-4 py-1.5 pl-12 text-xs border-b border-surface-50">
                    <span className="text-surface-600 font-medium">✅ Cobrado (pagado)</span>
                    <span className="text-emerald-700 font-semibold">{fm(ej.ingresos_cobrados)}</span>
                  </div>
                )}
                {ej.ingresos_pendientes > 0 && (
                  <div className="flex items-center justify-between px-4 py-1.5 pl-12 text-xs border-b border-surface-50">
                    <span className="text-surface-500">⏳ Pendiente de cobro</span>
                    <span className="text-amber-600 font-medium">{fm(ej.ingresos_pendientes)}</span>
                  </div>
                )}
              </>
            ) : (
              <div className="px-4 py-2 pl-12 text-xs text-surface-400 border-b">Sin pagos facturados activos — los borradores y rechazados no se incluyen</div>
            )}
            <div className="h-2 bg-surface-50"/>
            {/* 5 — EGRESOS EJECUTADOS */}
            <div className="flex items-center justify-between px-4 py-2.5 bg-red-50 border-b border-red-200 font-bold">
              <div className="flex items-center gap-3"><span className="text-xs font-mono text-red-600 w-12">5</span><span className="text-red-800">EGRESOS EJECUTADOS</span></div>
              <span className="text-red-800 font-display">{fm(ej.egresos_ejecutados)}</span>
            </div>
            {ej.egresos_by_fuente?.payroll > 0 && <div className="flex items-center justify-between px-4 py-1.5 pl-12 text-xs border-b border-surface-50"><span className="text-surface-600">Nómina ejecutada</span><span className="text-surface-700 font-medium">{fm(ej.egresos_by_fuente.payroll)}</span></div>}
            {ej.egresos_by_fuente?.contractors > 0 && <div className="flex items-center justify-between px-4 py-1.5 pl-12 text-xs border-b border-surface-50"><span className="text-surface-600">Honorarios ejecutados</span><span className="text-surface-700 font-medium">{fm(ej.egresos_by_fuente.contractors)}</span></div>}
            {ej.egresos_by_fuente?.expenses > 0 && <div className="flex items-center justify-between px-4 py-1.5 pl-12 text-xs border-b border-surface-50"><span className="text-surface-600">Gastos operativos ejecutados</span><span className="text-surface-700 font-medium">{fm(ej.egresos_by_fuente.expenses)}</span></div>}
            {ej.egresos_by_fuente?.extra > 0 && <div className="flex items-center justify-between px-4 py-1.5 pl-12 text-xs border-b border-surface-50"><span className="text-surface-600">Gastos adicionales (extra)</span><span className="text-surface-700 font-medium">{fm(ej.egresos_by_fuente.extra)}</span></div>}
            {ej.egresos_by_fuente?.financieros > 0 && <div className="flex items-center justify-between px-4 py-1.5 pl-12 text-xs border-b border-surface-50"><span className="text-surface-600">Financieros (GMF de los pagos)</span><span className="text-surface-700 font-medium">{fm(ej.egresos_by_fuente.financieros)}</span></div>}
            <div className="h-2 bg-surface-50"/>
            {/* UC real */}
            <div className={`flex items-center justify-between px-4 py-3 font-bold ${(ej.uc_real||0) >= 0 ? 'bg-yellow-50 border-y-2 border-yellow-300' : 'bg-red-50 border-y-2 border-red-300'}`}>
              <div className="flex items-center gap-3"><span className="text-xs font-mono w-12">UC</span><span>GANANCIA CONTABLE (4-5)</span></div>
              <span className={`font-display text-lg ${(ej.uc_real||0) >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>{fm(ej.uc_real||0)}</span>
            </div>
            {/* R real = RETEFUENTE */}
            {rr.retefuente > 0 && (
              <div className="flex items-center justify-between px-4 py-1.5 border-b border-surface-50 text-xs">
                <div className="flex items-center gap-3"><span className="font-mono text-surface-400 w-12">R</span><span className="text-surface-600">Retención en la Fuente</span></div>
                <span className="text-red-600 font-medium">{fm(rr.retefuente)}</span>
              </div>
            )}
            {/* AF — mismo valor del presupuesto */}
            {d.activos_fijos > 0 && (
              <div className="flex items-center justify-between px-4 py-1.5 border-b border-surface-50 text-xs">
                <div className="flex items-center gap-3"><span className="font-mono text-surface-400 w-12">AF</span><span className="text-surface-600">Activos Fijos (presupuestado, informativo)</span></div>
                <span className="text-surface-500 font-medium">{fm(d.activos_fijos)}</span>
              </div>
            )}
            <div className="h-1 bg-surface-50"/>
            {/* UD real */}
            <div className={`flex items-center justify-between px-4 py-3 font-bold ${(ej.ud_real||0) >= 0 ? 'bg-yellow-50 border-y-2 border-yellow-300' : 'bg-red-50 border-y-2 border-red-300'}`}>
              <div className="flex items-center gap-3"><span className="text-xs font-mono w-12">UD</span><span>GANANCIA DISTRIBUIBLE (4-5-R)</span></div>
              <span className={`font-display text-lg ${(ej.ud_real||0) >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>{fm(ej.ud_real||0)}</span>
            </div>
            {/* GNC — mismo del presupuesto */}
            {d.gnc > 0 && (
              <div className="flex items-center justify-between px-4 py-1.5 border-b border-surface-50 text-xs">
                <div className="flex items-center gap-3"><span className="font-mono text-surface-400 w-12">GNC</span><span className="text-surface-600">Gastos No Contabilizados (presupuestado)</span></div>
                <span className="text-red-600 font-medium">{fm(d.gnc)}</span>
              </div>
            )}
            {/* Retenciones informativas */}
            {(rr.reteica > 0 || rr.gmf > 0 || rr.reteiva > 0) && (
              <details className="border-b border-surface-50">
                <summary className="px-4 py-1 pl-8 text-[10px] text-surface-300 cursor-pointer hover:text-surface-500">
                  Otras retenciones informativas: RETEICA {fm(rr.reteica)}{rr.reteiva > 0 ? ` · RETEIVA ${fm(rr.reteiva)}` : ''}
                </summary>
              </details>
            )}
            <div className="h-1 bg-surface-50"/>
            {/* UR real */}
            <div className={`flex items-center justify-between px-4 py-3 font-bold ${(ej.ur_real||0) >= 0 ? 'bg-green-100 border-y-2 border-green-400' : 'bg-red-100 border-y-2 border-red-400'}`}>
              <div className="flex items-center gap-3"><span className="text-xs font-mono w-12">UR</span><span>GANANCIA REAL (4-5-GNC)</span></div>
              <span className={`font-display text-xl ${(ej.ur_real||0) >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>{fm(ej.ur_real||0)}</span>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            {[
              ['G. Contable Real (UC)', ej.margen_uc_real||0],
              ['G. Distribuible Real (UD)', ej.margen_ud_real||0],
              ['Base de cálculo', ej.ingresos_cobrados > 0 ? 100 : 0],
            ].map(([label, pct], i)=>(
              <div key={label} className={`p-3 rounded-xl border text-center ${pct >= 0 ? 'bg-emerald-50 border-emerald-200' : 'bg-red-50 border-red-200'}`}>
                <p className="text-[10px] font-semibold text-surface-500 uppercase mb-1">{label}</p>
                {i < 2
                  ? <p className={`text-xl font-display font-bold ${pct >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>{pct.toFixed(1)}%</p>
                  : <p className="text-xs text-surface-400 mt-1">{fm(ej.ingresos_cobrados||0)}<br/>ingresos cobrados</p>
                }
              </div>
            ))}
          </div>
        </>
      )}

      {/* ── VISTA: COMPARACIÓN ──────────────────────────────── */}
      {view === 'comparacion' && (
        <div className="space-y-3">
          {!tieneEjecucion && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-sm text-amber-800">
              ⚠️ Sin datos de ejecución registrados. Registre valores en el seguimiento presupuestal para ver la comparación real.
            </div>
          )}
          <div className="bg-white rounded-xl border border-surface-100 overflow-hidden">
            {/* Header tabla */}
            <div className="grid grid-cols-4 gap-0 text-[10px] font-bold uppercase text-surface-500 border-b bg-surface-50">
              <div className="px-4 py-2.5">Concepto</div>
              <div className="px-4 py-2.5 text-right">Presupuestado</div>
              <div className="px-4 py-2.5 text-right">Real Ejecutado</div>
              <div className="px-4 py-2.5 text-right">Desviación</div>
            </div>
            {/* Ingresos */}
            {[
              { label:'INGRESOS (sin IVA)', pres: d.ingresos_sin_iva, real: ej.tiene_pagos ? ej.ingresos_facturados : d.ingresos_sin_iva, bold:true, green:true },
              { label:'  Cobrado', pres: d.ingresos_sin_iva, real: ej.ingresos_cobrados||0, indent:true },
            ].map((row, i) => {
              const desv = (row.real||0) - (row.pres||0);
              return (
                <div key={i} className={`grid grid-cols-4 gap-0 border-b text-sm ${row.bold ? 'font-bold bg-emerald-50' : 'text-surface-700'}`}>
                  <div className={`px-4 py-2 ${row.indent ? 'pl-10 text-xs text-surface-500' : 'text-emerald-800'}`}>{row.label}</div>
                  <div className="px-4 py-2 text-right">{fm(row.pres)}</div>
                  <div className={`px-4 py-2 text-right ${row.bold ? 'text-emerald-700' : ''}`}>{fm(row.real)}</div>
                  <div className="px-4 py-2 text-right"><DesvBadge val={desv}/></div>
                </div>
              );
            })}
            {/* Egresos */}
            {[
              { label:'EGRESOS TOTALES', pres: d.total_gastos, real: ej.egresos_ejecutados||0, bold:true, red:true },
              { label:'  Nómina', pres: d.total_payroll||0, real: ej.egresos_by_fuente?.payroll||0, indent:true },
              { label:'  Honorarios', pres: d.total_contractors||0, real: ej.egresos_by_fuente?.contractors||0, indent:true },
              { label:'  Gastos Operativos', pres: d.total_expenses||0, real: ej.egresos_by_fuente?.expenses||0, indent:true },
              ...(ej.egresos_by_fuente?.extra > 0 ? [{ label:'  Gastos adicionales', pres: 0, real: ej.egresos_by_fuente.extra||0, indent:true }] : []),
            ].map((row, i) => {
              // For egresos, positive deviation means over-spent (bad) → invert sign for color
              const desv = (row.real||0) - (row.pres||0);
              return (
                <div key={i} className={`grid grid-cols-4 gap-0 border-b text-sm ${row.bold ? 'font-bold bg-red-50' : 'text-surface-700'}`}>
                  <div className={`px-4 py-2 ${row.indent ? 'pl-10 text-xs text-surface-500' : 'text-red-800'}`}>{row.label}</div>
                  <div className="px-4 py-2 text-right">{fm(row.pres)}</div>
                  <div className={`px-4 py-2 text-right ${row.bold ? 'text-red-700' : ''}`}>{fm(row.real)}</div>
                  <div className="px-4 py-2 text-right"><DesvBadge val={-desv}/></div>
                </div>
              );
            })}
            {/* Resultado — basado en UD (Ganancia Distribuible) */}
            {[
              { label:'GANANCIA CONTABLE PRESUP. (UC)', val: d.ganancia_contable, sub:'4 − 5' },
              { label:'GANANCIA DISTRIBUIBLE PRESUP. (UD)', val: d.ganancia_distribuible, sub:'UC − RETEFUENTE', bold2:true },
              { label:'RESULTADO REAL EJECUCIÓN (UD)', val: ej.ud_real||0, highlight:true, sub:'4real − 5real − RF' },
              { label:'DIFERENCIA (Real − Presup.)', val: (ej.ud_real||0) - (d.ganancia_distribuible||0), diff:true },
            ].map((row, i) => (
              <div key={i} className={`grid grid-cols-4 gap-0 border-b text-sm font-bold ${row.highlight ? ((row.val||0)>=0?'bg-emerald-100':'bg-red-100') : row.diff ? 'bg-blue-50' : row.bold2 ? 'bg-amber-50' : 'bg-surface-50'}`}>
                <div className="px-4 py-2.5 col-span-3">
                  <div>{row.label}</div>
                  {row.sub && <div className="text-[10px] font-normal text-surface-400">{row.sub}</div>}
                </div>
                <div className={`px-4 py-2.5 text-right text-base font-display ${(row.val||0)>=0?'text-emerald-700':'text-red-700'}`}>{fm(row.val||0)}</div>
              </div>
            ))}
          </div>
          {/* Resumen visual márgenes */}
          <div className="grid grid-cols-3 gap-3">
            <div className={`p-3 rounded-xl border text-center ${(d.ganancia_distribuible||0)>=0?'bg-amber-50 border-amber-200':'bg-red-50 border-red-200'}`}>
              <p className="text-[10px] font-semibold text-surface-400 uppercase">Margen Presupuestado (UD)</p>
              <p className={`text-xl font-display font-bold ${(d.ganancia_distribuible||0)>=0?'text-amber-700':'text-red-700'}`}>{(d.ganancia_distribuible_pct||0).toFixed(1)}%</p>
              <p className="text-[10px] text-surface-400 mt-0.5">UD / Ingresos pres.</p>
            </div>
            <div className={`p-3 rounded-xl border text-center ${(ej.margen_ud_real||0)>=0?'bg-emerald-50 border-emerald-200':'bg-red-50 border-red-200'}`}>
              <p className="text-[10px] font-semibold text-surface-400 uppercase">Margen Real (UD)</p>
              <p className={`text-xl font-display font-bold ${(ej.margen_ud_real||0)>=0?'text-emerald-700':'text-red-700'}`}>{(ej.margen_ud_real||0).toFixed(1)}%</p>
              <p className="text-[10px] text-surface-400 mt-0.5">UD real / Cobrado</p>
            </div>
            <div className="p-3 rounded-xl border text-center bg-blue-50 border-blue-200">
              <p className="text-[10px] font-semibold text-surface-400 uppercase">Diferencia Margen</p>
              <p className={`text-xl font-display font-bold ${(ej.margen_ud_real||0)-(d.ganancia_distribuible_pct||0)>=0?'text-emerald-700':'text-red-700'}`}>
                {((ej.margen_ud_real||0) - (d.ganancia_distribuible_pct||0)).toFixed(1)}pp
              </p>
              <p className="text-[10px] text-surface-400 mt-0.5">Real − Presup.</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════
// PUC TAB (Editable accounts + Deductions)
// ═══════════════════════════════════════════
function PUCTab({ projectId, perms }) {
  const [accounts, setAccounts] = useState([]);
  const [deductions, setDeductions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showAddAcct, setShowAddAcct] = useState(false);
  const [showAddDed, setShowAddDed] = useState(false);
  const [newAcct, setNewAcct] = useState({ cuenta:'', nombre:'', parent_cuenta:'5', valor:0 });
  const [newDed, setNewDed] = useState({ codigo:'', nombre:'', tipo:'otro', valor:0 });
  const [editId, setEditId] = useState(null);
  const [editVal, setEditVal] = useState('');

  useEffect(() => { load(); }, [projectId]);
  const load = async () => { try { const [a,d] = await Promise.all([budgetAPI.pucList(projectId),budgetAPI.deductionsList(projectId)]); setAccounts(a.data.data||[]); setDeductions(d.data.data||[]); } catch {} finally { setLoading(false); } };

  const savePuc = async (id, val) => { try { await budgetAPI.pucUpdate(projectId, id, { valor: parseFloat(val)||0 }); setEditId(null); load(); } catch {} };
  const saveDed = async (id, val) => { try { await budgetAPI.deductionsUpdate(projectId, id, { valor: parseFloat(val)||0 }); setEditId(null); load(); } catch {} };

  const addAcct = async () => { if (!newAcct.cuenta||!newAcct.nombre) return; try { await budgetAPI.pucAdd(projectId,newAcct); setNewAcct({cuenta:'',nombre:'',parent_cuenta:'5',valor:0}); setShowAddAcct(false); load(); } catch(e) { alert(e.response?.data?.error||'Error'); } };
  const addDed = async () => { if (!newDed.codigo||!newDed.nombre) return; try { await budgetAPI.deductionsAdd(projectId,newDed); setNewDed({codigo:'',nombre:'',tipo:'otro',valor:0}); setShowAddDed(false); load(); } catch(e) { alert(e.response?.data?.error||'Error'); } };

  if (loading) return <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-brand-500"/></div>;
  if (accounts.length === 0) return (
    <div className="text-center py-8">
      <Settings className="w-8 h-8 text-surface-300 mx-auto mb-2"/>
      <p className="text-sm text-surface-400 mb-4">Cuentas PUC no inicializadas</p>
      <button onClick={async()=>{await budgetAPI.pucInit(projectId);await budgetAPI.deductionsInit(projectId);load();}} className="btn-primary text-sm">Inicializar PUC y Deducciones</button>
    </div>
  );

  const ce = perms.canEdit;
  return (
    <div className="space-y-6">
      {/* PUC */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <h4 className="text-sm font-bold text-brand-900">Cuentas Contables PUC (Gastos)</h4>
          {ce && <button onClick={()=>setShowAddAcct(!showAddAcct)} className="text-xs px-2 py-1 rounded bg-brand-100 text-brand-700 hover:bg-brand-200 flex items-center gap-1"><Plus className="w-3 h-3"/> Agregar</button>}
        </div>
        <p className="text-xs text-surface-400 mb-3">Ingrese valores directos en las cuentas PUC. Los gastos de nómina, contratistas y operativos se suman automáticamente desde sus pestañas.</p>
        {showAddAcct && (
          <div className="bg-brand-50 rounded-lg p-3 mb-3 grid grid-cols-5 gap-2 items-end">
            <div><label className="text-[10px] text-brand-700">Nº Cuenta</label><input value={newAcct.cuenta} onChange={e=>setNewAcct({...newAcct,cuenta:e.target.value})} className="input-field text-xs" placeholder="5160"/></div>
            <div className="col-span-2"><label className="text-[10px] text-brand-700">Nombre</label><input value={newAcct.nombre} onChange={e=>setNewAcct({...newAcct,nombre:e.target.value})} className="input-field text-xs"/></div>
            <div><label className="text-[10px] text-brand-700">Valor</label><input type="number" value={newAcct.valor} onChange={e=>setNewAcct({...newAcct,valor:e.target.value})} className="input-field text-xs"/></div>
            <button onClick={addAcct} className="btn-primary text-xs">Agregar</button>
          </div>
        )}
        <div className="bg-white rounded-xl border border-surface-100 overflow-hidden">
          {accounts.map(a => (
            <div key={a.id} className={`flex items-center justify-between px-4 py-2 border-b border-surface-50 group ${a.es_subtotal?'bg-surface-50 font-medium':''}`}>
              <div className="flex items-center gap-3">
                <span className="text-xs font-mono text-surface-400 w-14">{a.cuenta}</span>
                <span className={`${a.es_subtotal?'text-brand-800 font-semibold':'text-surface-700'} text-sm`}>{a.nombre}</span>
                {!a.es_predefinida && <span className="text-[9px] px-1 rounded bg-brand-100 text-brand-600">Personalizada</span>}
              </div>
              <div className="flex items-center gap-2">
                {!a.es_subtotal && editId===`p${a.id}` ? (
                  <div className="flex gap-1"><input type="number" value={editVal} onChange={e=>setEditVal(e.target.value)} className="input-field text-xs w-32 text-right" autoFocus onKeyDown={e=>e.key==='Enter'&&savePuc(a.id,editVal)}/><button onClick={()=>savePuc(a.id,editVal)} className="text-emerald-500"><CheckCircle2 className="w-4 h-4"/></button><button onClick={()=>setEditId(null)} className="text-surface-400"><X className="w-3 h-3"/></button></div>
                ) : (
                  <><span className={`text-sm ${parseFloat(a.valor)>0?'text-surface-800':'text-surface-300'}`}>{parseFloat(a.valor)>0?fm(a.valor):'-'}</span>
                  {ce&&!a.es_subtotal&&<button onClick={()=>{setEditId(`p${a.id}`);setEditVal(a.valor||'0');}} className="opacity-0 group-hover:opacity-100 text-surface-300 hover:text-brand-500"><Edit2 className="w-3 h-3"/></button>}</>
                )}
                {ce&&!a.es_predefinida&&<button onClick={async()=>{if(window.confirm('¿Eliminar?')){await budgetAPI.pucDelete(projectId,a.id);load();}}} className="opacity-0 group-hover:opacity-100 text-red-300 hover:text-red-500"><Trash2 className="w-3 h-3"/></button>}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Deducciones */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <h4 className="text-sm font-bold text-brand-900">Deducciones (R, AF, GNC)</h4>
          {ce && <button onClick={()=>setShowAddDed(!showAddDed)} className="text-xs px-2 py-1 rounded bg-amber-100 text-amber-700 hover:bg-amber-200 flex items-center gap-1"><Plus className="w-3 h-3"/> Agregar</button>}
        </div>
        <p className="text-xs text-surface-400 mb-3">Retenciones, activos fijos y gastos no contabilizados. Haga clic en el valor para editar.</p>
        {showAddDed && (
          <div className="bg-amber-50 rounded-lg p-3 mb-3 grid grid-cols-5 gap-2 items-end">
            <div><label className="text-[10px]">Código</label><input value={newDed.codigo} onChange={e=>setNewDed({...newDed,codigo:e.target.value})} className="input-field text-xs" placeholder="XX"/></div>
            <div className="col-span-2"><label className="text-[10px]">Nombre</label><input value={newDed.nombre} onChange={e=>setNewDed({...newDed,nombre:e.target.value})} className="input-field text-xs"/></div>
            <div><label className="text-[10px]">Tipo</label><select value={newDed.tipo} onChange={e=>setNewDed({...newDed,tipo:e.target.value})} className="input-field text-xs"><option value="retencion">Retención</option><option value="activo_fijo">Activo Fijo</option><option value="gnc">GNC</option><option value="otro">Otro</option></select></div>
            <button onClick={addDed} className="btn-primary text-xs bg-amber-600 hover:bg-amber-700">Agregar</button>
          </div>
        )}
        <div className="bg-white rounded-xl border border-surface-100 overflow-hidden">
          {deductions.map(d => (
            <div key={d.id} className="flex items-center justify-between px-4 py-2 border-b border-surface-50 text-sm group">
              <div className="flex items-center gap-3 flex-1">
                <span className="text-xs font-mono text-surface-400 w-10">{d.codigo}</span>
                <span className="text-surface-700">{d.nombre}</span>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-surface-100 text-surface-500">{d.tipo}</span>
                {d.porcentaje && <span className="text-[10px] text-amber-600">{d.porcentaje}% s/{d.base_calculo}</span>}
              </div>
              {editId===`d${d.id}` ? (
                <div className="flex gap-1"><input type="number" value={editVal} onChange={e=>setEditVal(e.target.value)} className="input-field text-xs w-32 text-right" autoFocus onKeyDown={e=>e.key==='Enter'&&saveDed(d.id,editVal)}/><button onClick={()=>saveDed(d.id,editVal)} className="text-emerald-500"><CheckCircle2 className="w-4 h-4"/></button></div>
              ) : (
                <span className="text-surface-700 cursor-pointer hover:text-brand-600" onClick={()=>{if(ce){setEditId(`d${d.id}`);setEditVal(d.valor||'0');}}}>
                  {fm(d.valor)}
                </span>
              )}
              {ce&&<button onClick={async()=>{if(window.confirm('¿Eliminar?')){await budgetAPI.deductionsDelete(projectId,d.id);load();}}} className="ml-2 opacity-0 group-hover:opacity-100 text-red-300 hover:text-red-500"><Trash2 className="w-3 h-3"/></button>}
            </div>
          ))}
          {deductions.length === 0 && <div className="text-center py-4 text-xs text-surface-400">Sin deducciones — <button onClick={async()=>{await budgetAPI.deductionsInit(projectId);load();}} className="text-brand-600 underline">Inicializar</button></div>}
        </div>
      </div>
    </div>
  );
}
