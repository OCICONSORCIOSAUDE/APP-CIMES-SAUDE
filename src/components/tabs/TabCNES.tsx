import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  FileSpreadsheet,
  Mail,
  MessageSquare,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import { CimesState } from '../../types/cimes';
import {
  formatWhatsAppBR,
  getOfficialCNESFichaUrl,
  getZeroSlotCapacityBottlenecks,
  isProviderZeroSlots,
} from '../../utils/cimesUtils';
import { RedeMapaGrounding } from '../maps/RedeMapaGrounding';
import { CnesAiAllocationPanel } from './CnesAiAllocationPanel';

interface TabCNESProps {
  state: CimesState;
  onImportCSV: (file: File) => void;
  onOpenFichaCNES: (cnes: string) => void;
  onOpenNewCNES: () => void;
  onTestWhatsAppClinic: (cnes: string, phone: string, nome: string) => void;
  onOpenInviteModal: (cnes: string) => void;
  onHomologar: (cnes: string) => void;
  onAllocateQueueItem?: (
    itemId: string,
    cnes: string,
    dataAgendada: string,
    horaAgendada: string
  ) => void;
  onReallocateJourneyProvider?: (journeyId: string, newCnes: string) => void;
  onAiRecommendationLogged?: (
    targetId: string,
    recommendedCnes: string,
    providerName: string,
    waitReductionDays: number
  ) => void;
}

export const TabCNES: React.FC<TabCNESProps> = ({
  state,
  onImportCSV,
  onOpenFichaCNES,
  onOpenNewCNES,
  onTestWhatsAppClinic,
  onOpenInviteModal,
  onHomologar,
  onAllocateQueueItem,
  onReallocateJourneyProvider,
  onAiRecommendationLogged,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('TODOS');

  const bottleneckSummary = useMemo(
    () => getZeroSlotCapacityBottlenecks(state.prestadores),
    [state.prestadores]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.prestadores.filter((p) => {
      if (statusFilter === 'SEM_VAGAS') {
        if (!isProviderZeroSlots(p)) return false;
      } else if (statusFilter !== 'TODOS' && p.status !== statusFilter) {
        return false;
      }
      if (
        q &&
        !`${p.cnes} ${p.nome} ${p.municipio} ${p.whatsapp || ''} ${p.email || ''} ${p.cnpj || ''}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [state.prestadores, search, statusFilter]);

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold text-navy-900 tracking-tight">
            Rede Regional, Cadastro de Credenciados & Mapa Google Maps
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            Edite WhatsApp, e-mail, vagas, horários, responsável legal e status dos credenciados,
            cadastre novas clínicas ou importe{' '}
            <code className="bg-slate-100 px-1.5 py-0.5 rounded font-mono text-[11px]">
              tbEstabelecimento*.csv
            </code>
            .
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenNewCNES}
            className="px-4 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Novo Credenciado
          </button>
          <label className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0">
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Importar CSV CNES
            <input
              type="file"
              accept=".csv,.txt"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onImportCSV(f);
                e.target.value = '';
              }}
              className="hidden"
            />
          </label>
        </div>
      </div>

      {/* AI-Powered Provider Allocation Panel (Occupancy + Report Turnaround + Proximity) */}
      <CnesAiAllocationPanel
        state={state}
        onAllocateQueueItem={onAllocateQueueItem}
        onReallocateJourneyProvider={onReallocateJourneyProvider}
        onAiRecommendationLogged={onAiRecommendationLogged}
      />

      {/* Interactive Google Map + Google Maps Grounding (TFD & Network Support) */}
      <RedeMapaGrounding prestadores={state.prestadores} onOpenFichaCNES={onOpenFichaCNES} />

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full sm:w-80">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filtrar nome, CNES, WhatsApp, e-mail..."
              className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-lg text-xs focus:outline-none focus:border-sky-600"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {bottleneckSummary.totalBottlenecks > 0 && (
              <button
                type="button"
                onClick={() =>
                  setStatusFilter((prev) => (prev === 'SEM_VAGAS' ? 'TODOS' : 'SEM_VAGAS'))
                }
                aria-pressed={statusFilter === 'SEM_VAGAS'}
                className={`px-3 py-2 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer tabular-nums transition-colors ${
                  statusFilter === 'SEM_VAGAS'
                    ? 'border-rose-700 bg-rose-700 text-white'
                    : 'border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-900'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                Gargalo: {bottleneckSummary.totalBottlenecks} com 0 vagas livres
              </button>
            )}
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="w-3.5 h-3.5 text-slate-400" />
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-3 py-2 border border-slate-200 rounded-lg text-xs font-medium text-slate-700 bg-white"
              >
                <option value="TODOS">Todos os Status</option>
                <option value="SEM_VAGAS">
                  Gargalo de Capacidade (0 vagas livres · {bottleneckSummary.totalBottlenecks})
                </option>
                <option value="CREDENCIADO">Credenciados Ativos</option>
                <option value="AGUARDANDO_JURIDICO">Aguardando Parecer Jurídico</option>
                <option value="BLOQUEADO_ANTI_GLOSA">Bloqueados Anti-Glosa</option>
              </select>
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                <th className="py-3 px-4">CNES / Ficha Oficial</th>
                <th className="py-3 px-4">Estabelecimento & Município</th>
                <th className="py-3 px-4">WhatsApp & Contatos</th>
                <th className="py-3 px-4">Status, Expediente & Vagas</th>
                <th className="py-3 px-4 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-slate-500">
                    Nenhum estabelecimento encontrado na base CNES.
                  </td>
                </tr>
              ) : (
                filtered.map((p) => {
                  const formattedWa = formatWhatsAppBR(p.whatsapp);
                  const zeroSlots = isProviderZeroSlots(p);
                  return (
                    <tr
                      key={p.cnes}
                      className={`transition-colors ${
                        zeroSlots
                          ? 'bg-rose-50/45 hover:bg-rose-50/85'
                          : 'hover:bg-slate-50/80'
                      }`}
                    >
                      <td className="py-3 px-4 align-top">
                        <div className="font-mono font-bold text-navy-900 tabular-nums">
                          {p.cnes}
                        </div>
                        <div className="flex items-center gap-2 mt-1 text-[11px]">
                          <a
                            href={getOfficialCNESFichaUrl(p)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-emerald-700 hover:underline font-semibold inline-flex items-center gap-0.5"
                          >
                            CNESWeb
                            <ExternalLink className="w-2.5 h-2.5" />
                          </a>
                        </div>
                      </td>
                      <td className="py-3 px-4 align-top">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-900">{p.nome}</span>
                          {zeroSlots && (
                            <span
                              role="status"
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-rose-300 bg-rose-100 text-rose-900 text-[10px] font-bold whitespace-nowrap shrink-0"
                            >
                              <AlertTriangle className="w-3 h-3 text-rose-700 shrink-0" />
                              0 vagas livres · Gargalo
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
                          {p.municipio}/MG {p.cnpj ? `· CNPJ ${p.cnpj}` : ''}
                        </div>
                        {p.responsavelLegal && (
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            Resp.: {p.responsavelLegal}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 align-top space-y-0.5">
                        <div className="font-mono text-[11px] tabular-nums">
                          {formattedWa ? (
                            <span className="font-semibold text-emerald-700">
                              WhatsApp: {formattedWa}
                            </span>
                          ) : (
                            <span className="font-semibold text-amber-700">
                              Sem WhatsApp cadastrado
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-600 truncate max-w-[230px]">
                          {p.email || 'Sem e-mail institucional'}
                        </div>
                      </td>
                      <td className="py-3 px-4 align-top">
                        <div
                          className={`text-[11px] font-semibold ${
                            p.status === 'CREDENCIADO'
                              ? 'text-emerald-700'
                              : p.status === 'AGUARDANDO_JURIDICO'
                              ? 'text-amber-700'
                              : 'text-rose-700'
                          }`}
                        >
                          {p.status === 'CREDENCIADO'
                            ? 'Credenciado Ativo'
                            : p.status === 'AGUARDANDO_JURIDICO'
                            ? 'Aguardando Parecer Jurídico'
                            : 'Bloqueado Anti-Glosa'}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                          {p.horarioInicio || '07:00'}–{p.horarioFim || '18:00'} ·{' '}
                          <span className={zeroSlots ? 'font-bold text-rose-700' : ''}>
                            Vagas: {p.slotsLivres || 0}/{p.capacidade || 30}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-4 align-top text-right">
                        <div className="inline-flex flex-wrap justify-end items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenFichaCNES(p.cnes)}
                            className="px-2.5 py-1.5 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-900 text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                            Editar Cadastro
                          </button>
                          {formattedWa && p.whatsapp && (
                            <button
                              type="button"
                              onClick={() => onTestWhatsAppClinic(p.cnes, p.whatsapp || '', p.nome)}
                              title="Abrir prévia WhatsApp desta clínica"
                              className="p-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 cursor-pointer"
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onOpenInviteModal(p.cnes)}
                            title="Enviar Convite por E-mail"
                            className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-sky-700 cursor-pointer"
                          >
                            <Mail className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onHomologar(p.cnes)}
                            className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                              p.status === 'CREDENCIADO'
                                ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                : 'bg-navy-900 hover:bg-navy-800 text-white'
                            }`}
                          >
                            {p.status === 'CREDENCIADO' ? 'Ativo' : 'Homologar'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
