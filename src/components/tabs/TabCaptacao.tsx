import React, { useMemo, useState } from 'react';
import { CalendarCheck, PlusCircle, Search, SlidersHorizontal } from 'lucide-react';
import { CimesState, FilaMunicipalItem } from '../../types/cimes';
import {
  calculateClinicalPriorityScore,
  formatBRL,
  getOCIPriceTotal,
  maskCNS,
} from '../../utils/cimesUtils';

interface TabCaptacaoProps {
  state: CimesState;
  onAllocateQueueItem: (
    itemId: string,
    cnes: string,
    dataAgendada: string,
    horaAgendada: string
  ) => void;
  onOpenMunicipioPortal: () => void;
}

export const TabCaptacao: React.FC<TabCaptacaoProps> = ({
  state,
  onAllocateQueueItem,
  onOpenMunicipioPortal,
}) => {
  const [search, setSearch] = useState('');
  const [prioFilter, setPrioFilter] = useState('TODOS');
  const [selectedItem, setSelectedItem] = useState<FilaMunicipalItem | null>(null);

  const activeClinics = useMemo(
    () => state.prestadores.filter((p) => p.status === 'CREDENCIADO'),
    [state.prestadores]
  );

  const [allocCnes, setAllocCnes] = useState(activeClinics[0]?.cnes || '');
  const [allocDate, setAllocDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 3);
    return d.toISOString().slice(0, 10);
  });
  const [allocTime, setAllocTime] = useState('08:30');

  const rankedQueue = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.filaMunicipal
      .map((item) => ({
        item,
        score: calculateClinicalPriorityScore(item, state.ociCatalog),
        oci: state.ociCatalog.find((o) => o.code === item.ociCode),
      }))
      .filter(({ item }) => {
        if (prioFilter !== 'TODOS' && item.prioridadeClinica !== prioFilter) return false;
        if (q) {
          const txt = `${item.id} ${item.paciente} ${item.municipio} ${item.ociCode}`.toLowerCase();
          if (!txt.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => b.score.total - a.score.total);
  }, [state.filaMunicipal, state.ociCatalog, search, prioFilter]);

  const stats = useMemo(() => {
    const total = state.filaMunicipal.length;
    const criticas = state.filaMunicipal.filter((f) => {
      const s = calculateClinicalPriorityScore(f, state.ociCatalog);
      return s.total >= 75;
    }).length;
    const vagasDisponiveis = activeClinics.reduce((acc, p) => acc + Number(p.slotsLivres || 0), 0);
    return { total, criticas, vagasDisponiveis };
  }, [state.filaMunicipal, state.ociCatalog, activeClinics]);

  const openAllocDialog = (item: FilaMunicipalItem) => {
    setSelectedItem(item);
    const bestClinic =
      activeClinics.find((c) => c.slotsLivres > 0) || activeClinics[0];
    setAllocCnes(bestClinic?.cnes || '');
  };

  const handleConfirmAllocation = () => {
    if (!selectedItem || !allocCnes || !allocDate) return;
    onAllocateQueueItem(selectedItem.id, allocCnes, allocDate, allocTime);
    setSelectedItem(null);
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold text-navy-900 tracking-tight">
            Captação Regional & Score Clínico de Priorização (APS / e-SUS)
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            Fila regulada dos 14 municípios consorciados ordenada por critérios objetivos do PMAE
            (janela oncológica 30d, tempo de espera, risco clínico e logística TFD rural).
          </p>
        </div>
        <button
          onClick={onOpenMunicipioPortal}
          className="px-4 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <PlusCircle className="w-3.5 h-3.5" />
          Nova Solicitação Municipal (APS)
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Solicitações na Fila APS</div>
          <div className="text-2xl font-bold text-navy-900 mt-1 font-mono tabular-nums">
            {stats.total}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Aguardando alocação em clínica credenciada</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-rose-700">Prioridade Crítica (&ge; 75 pts)</div>
          <div className="text-2xl font-bold text-rose-700 mt-1 font-mono tabular-nums">
            {stats.criticas}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Oncologia 30d e alta urgência clínica</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-emerald-700">Vagas Livres na Rede Credenciada</div>
          <div className="text-2xl font-bold text-emerald-700 mt-1 font-mono tabular-nums">
            {stats.vagasDisponiveis}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {activeClinics.length} estabelecimento(s) homologado(s)
          </div>
        </div>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full sm:w-80">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar paciente, município ou código OCI..."
              className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-lg text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:border-sky-600"
            />
          </div>
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-3.5 h-3.5 text-slate-400" />
            <select
              value={prioFilter}
              onChange={(e) => setPrioFilter(e.target.value)}
              className="px-3 py-2 border border-slate-200 rounded-lg text-xs font-medium text-slate-700 bg-white focus:outline-none focus:border-sky-600"
            >
              <option value="TODOS">Todas as Prioridades</option>
              <option value="ALTA">Prioridade Clínica Alta</option>
              <option value="MEDIA">Prioridade Clínica Média</option>
              <option value="ROTINA">Rotina Eletiva</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                <th className="py-3 px-4">Score & Classificação</th>
                <th className="py-3 px-4">Paciente & Origem APS</th>
                <th className="py-3 px-4">Oferta OCI & Valor Snapshot</th>
                <th className="py-3 px-4">Critérios Auditáveis</th>
                <th className="py-3 px-4 text-right">Regulação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rankedQueue.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-slate-500">
                    <p>Nenhuma solicitação pendente na fila municipal.</p>
                    <button
                      onClick={onOpenMunicipioPortal}
                      className="mt-3 px-3.5 py-2 rounded-lg bg-navy-900 text-white text-xs font-semibold cursor-pointer"
                    >
                      Registrar Nova Solicitação Municipal
                    </button>
                  </td>
                </tr>
              ) : (
                rankedQueue.map(({ item, score, oci }) => (
                  <tr key={item.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 px-4 align-top">
                      <div className="flex items-baseline gap-2">
                        <span
                          className={`font-mono text-base font-bold tabular-nums ${
                            score.total >= 75
                              ? 'text-rose-700'
                              : score.total >= 50
                              ? 'text-amber-700'
                              : 'text-slate-700'
                          }`}
                        >
                          {score.total}
                        </span>
                        <span className="text-[11px] text-slate-400 font-mono">/ 100</span>
                      </div>
                      <div className="text-[11px] font-medium text-slate-600 mt-0.5">
                        {score.label}
                      </div>
                    </td>
                    <td className="py-3 px-4 align-top">
                      <div className="font-semibold text-slate-900">{item.paciente}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
                        {item.id} · {item.municipio}/MG · CNS {maskCNS(item.cns)}
                      </div>
                      {item.observacaoAps && (
                        <div className="text-[11px] text-slate-600 mt-1 max-w-md">
                          {item.observacaoAps}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 align-top">
                      <div className="font-mono font-semibold text-slate-800">{item.ociCode}</div>
                      <div className="text-[11px] text-slate-600 mt-0.5">
                        {oci ? oci.name : 'Oferta OCI'}
                      </div>
                      <div className="text-[11px] text-emerald-700 font-mono font-semibold tabular-nums mt-0.5">
                        {formatBRL(getOCIPriceTotal(oci))} · SLA {oci?.prazo || 60}d
                      </div>
                    </td>
                    <td className="py-3 px-4 align-top">
                      <div className="text-[11px] text-slate-600 space-y-0.5">
                        {score.factors.map((f) => (
                          <div key={f}>{f}</div>
                        ))}
                      </div>
                    </td>
                    <td className="py-3 px-4 align-top text-right">
                      <button
                        onClick={() => openAllocDialog(item)}
                        disabled={activeClinics.length === 0}
                        className="px-3 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 disabled:bg-slate-300 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <CalendarCheck className="w-3.5 h-3.5 text-amber-400" />
                        Alocar & Agendar
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Allocation Modal */}
      {selectedItem && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-4">
            <div className="border-b border-slate-200 pb-3 flex items-center justify-between">
              <div>
                <div className="text-[11px] font-semibold text-sky-700">
                  Alocação Regulada · {selectedItem.id}
                </div>
                <h3 className="text-base font-bold text-navy-900 mt-0.5">
                  {selectedItem.paciente}
                </h3>
              </div>
              <button
                onClick={() => setSelectedItem(null)}
                className="text-slate-400 hover:text-slate-700 text-sm font-bold px-2 py-1 cursor-pointer"
              >
                Fechar
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Estabelecimento Credenciado Executor (CNES)
                </label>
                <select
                  value={allocCnes}
                  onChange={(e) => setAllocCnes(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-medium"
                >
                  {activeClinics.map((p) => (
                    <option key={p.cnes} value={p.cnes}>
                      {p.nome} — CNES {p.cnes} ({p.municipio}/MG · {p.slotsLivres} vagas livres)
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Data do Atendimento
                  </label>
                  <input
                    type="date"
                    value={allocDate}
                    min={new Date().toISOString().slice(0, 10)}
                    onChange={(e) => setAllocDate(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Horário</label>
                  <input
                    type="time"
                    value={allocTime}
                    onChange={(e) => setAllocTime(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                onClick={() => setSelectedItem(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                onClick={handleConfirmAllocation}
                className="px-4 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-xs font-semibold cursor-pointer"
              >
                Confirmar Alocação na Torre SLA
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
