import React, { useState } from 'react';
import { Plus, Save } from 'lucide-react';
import { CimesState, OciCatalogItem } from '../../types/cimes';
import { formatBRL, getOCIPriceTotal } from '../../utils/cimesUtils';

interface TabSIGTAPProps {
  state: CimesState;
  onUpdateItem: (idx: number, field: keyof OciCatalogItem, value: string | number) => void;
  onAddItem: (code: string, name: string, prazo: number, valorSigtap: number) => void;
  onSaveAndSync: () => void;
}

export const TabSIGTAP: React.FC<TabSIGTAPProps> = ({
  state,
  onUpdateItem,
  onAddItem,
  onSaveAndSync,
}) => {
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newPrazo, setNewPrazo] = useState(60);
  const [newSigtap, setNewSigtap] = useState('');

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    onAddItem(newCode.trim(), newName.trim(), newPrazo, Number(newSigtap || 0));
    setNewCode('');
    setNewName('');
    setNewSigtap('');
  };

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold text-navy-900 tracking-tight">
            Tabela Oficial SIGTAP Grupo 09 & Precificação Consorcial
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            Edite os valores federais (SIGTAP/FAEC) e o complemento consorcial CIMES. Agendamentos
            já emitidos mantêm o preço congelado (Snapshot).
          </p>
        </div>
        <button
          onClick={onSaveAndSync}
          className="px-4 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Save className="w-3.5 h-3.5 text-amber-400" />
          Salvar Tabela & Sincronizar
        </button>
      </div>

      {/* Add new OCI */}
      <form
        onSubmit={handleAdd}
        className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-6 gap-3 items-end text-xs"
      >
        <div>
          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
            Código SIGTAP
          </label>
          <input
            type="text"
            value={newCode}
            onChange={(e) => setNewCode(e.target.value)}
            placeholder="09.01.01.005-0"
            className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono focus:outline-none focus:border-sky-600"
          />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
            Descrição da Oferta OCI
          </label>
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Ex: OCI Investigação Diagnóstica..."
            className="w-full px-3 py-2 border border-slate-200 rounded-lg focus:outline-none focus:border-sky-600"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
            Prazo (Dias)
          </label>
          <select
            value={newPrazo}
            onChange={(e) => setNewPrazo(Number(e.target.value))}
            className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white font-medium"
          >
            <option value={60}>60 dias (Geral)</option>
            <option value={30}>30 dias (Oncologia)</option>
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
            SIGTAP (R$)
          </label>
          <input
            type="number"
            step="0.01"
            value={newSigtap}
            onChange={(e) => setNewSigtap(e.target.value)}
            placeholder="200.00"
            className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono tabular-nums"
          />
        </div>
        <button
          type="submit"
          className="px-3.5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          Incluir OCI
        </button>
      </form>

      {/* SIGTAP Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
              <th className="py-3 px-4">Código SIGTAP</th>
              <th className="py-3 px-4">Descrição da Oferta Integrada</th>
              <th className="py-3 px-4">Prazo / CBO</th>
              <th className="py-3 px-4 text-right">Valor SIGTAP/FAEC (R$)</th>
              <th className="py-3 px-4 text-right">Compl. CIMES (R$)</th>
              <th className="py-3 px-4 text-right">Total Vigente (R$)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {state.ociCatalog.map((o, idx) => (
              <tr key={`${o.code}-${idx}`} className="hover:bg-slate-50/80">
                <td className="py-3 px-4 font-mono font-bold text-navy-900 whitespace-nowrap">
                  {o.code}
                </td>
                <td className="py-3 px-4">
                  <input
                    type="text"
                    value={o.name}
                    onChange={(e) => onUpdateItem(idx, 'name', e.target.value)}
                    className="w-full min-w-[260px] px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:border-sky-600"
                  />
                </td>
                <td className="py-3 px-4 whitespace-nowrap font-mono tabular-nums text-[11px] text-slate-600">
                  {o.prazo || 60}d · CBO {o.cbo || '225125'}
                </td>
                <td className="py-3 px-4 text-right">
                  <input
                    type="number"
                    step="0.01"
                    value={o.valorSigtap}
                    onChange={(e) => onUpdateItem(idx, 'valorSigtap', Number(e.target.value || 0))}
                    className="w-24 px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs font-mono tabular-nums text-right"
                  />
                </td>
                <td className="py-3 px-4 text-right">
                  <input
                    type="number"
                    step="0.01"
                    value={o.valorComplemento}
                    onChange={(e) =>
                      onUpdateItem(idx, 'valorComplemento', Number(e.target.value || 0))
                    }
                    className="w-24 px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs font-mono tabular-nums font-semibold text-emerald-700 text-right"
                  />
                </td>
                <td className="py-3 px-4 text-right font-mono font-bold text-navy-900 tabular-nums whitespace-nowrap">
                  {formatBRL(getOCIPriceTotal(o))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
