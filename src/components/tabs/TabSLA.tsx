import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Building2,
  CheckCheck,
  Clock,
  ExternalLink,
  FileBarChart2,
  Kanban,
  Layers,
  List,
  MapPin,
  MessageSquare,
  PhoneCall,
  Search,
  Settings2,
  SlidersHorizontal,
} from 'lucide-react';
import { CimesState, JornadaOCI, ReminderAlertCode } from '../../types/cimes';
import {
  buildSmartCriticalGroups,
  computeLeanFlowMetrics,
  computeLeanPerformanceByProvider,
  evaluateJourneyReminders,
  formatBRL,
  getDaysDiffFromToday,
  getJourneyBrutoValue,
  maskCNS,
  SmartGroupingDimension,
} from '../../utils/cimesUtils';
import { LaudoDeliveryScatterChart } from './LaudoDeliveryScatterChart';
import { EnrichedSlaItem, SmartCriticalGroupingPanel } from './SmartCriticalGroupingPanel';

interface TabSLAProps {
  state: CimesState;
  onOpenBulkReminders: (initialTab?: 'pacientes' | 'oci' | 'config') => void;
  onWhatsAppPatient: (id: string, stageCode?: ReminderAlertCode, useBackupPhone?: boolean) => void;
  onWhatsAppClinic: (id: string, stageCode?: ReminderAlertCode) => void;
  onManualConfirm: (id: string) => void;
  onOpenFull360: (id: string) => void;
  onPreviewPatientPortal: (id: string) => void;
  onOpenClinicPortal: (cnes: string, journeyId?: string) => void;
  onApproveClinicProposal: (id: string) => void;
  onOpenCimesCounterProposal: (id: string) => void;
  onOpenNetworkMap?: () => void;
  onExportLeanPerformance: () => void;
}

export const TabSLA: React.FC<TabSLAProps> = ({
  state,
  onOpenBulkReminders,
  onWhatsAppPatient,
  onWhatsAppClinic,
  onManualConfirm,
  onOpenFull360,
  onPreviewPatientPortal,
  onOpenClinicPortal,
  onApproveClinicProposal,
  onOpenCimesCounterProposal,
  onOpenNetworkMap,
  onExportLeanPerformance,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('TODOS');
  const [viewMode, setViewMode] = useState<'tabela' | 'kanban'>('tabela');
  const [smartGroupingEnabled, setSmartGroupingEnabled] = useState(true);
  const [groupingDimension, setGroupingDimension] = useState<SmartGroupingDimension>('PRESTADOR');

  const lean = useMemo(() => computeLeanFlowMetrics(state), [state]);
  const leanPerf = useMemo(() => computeLeanPerformanceByProvider(state), [state]);

  const journeyWithAlerts = useMemo(() => {
    return state.jornadas.map((j) => {
      const prest = state.prestadores.find((p) => p.cnes === j.cnes);
      const alerts = evaluateJourneyReminders(j, prest, state.reminderConfig);
      return {
        journey: j,
        prest,
        alerts,
        topPatientAlert: alerts.find((a) => a.track === 'PACIENTE'),
        topOciAlert: alerts.find((a) => a.track === 'OCI'),
      };
    });
  }, [state.jornadas, state.prestadores, state.reminderConfig]);

  const criticalDelayThresholdHours = state.reminderConfig.atrasoCriticoHorasAntesVencimento ?? 48;

  const criticalDelayItems = useMemo(() => {
    return journeyWithAlerts.filter(({ alerts }) =>
      alerts.some((a) => a.code === 'ATRASO_CRITICO_48H')
    );
  }, [journeyWithAlerts]);

  const clinicActionItems = useMemo(() => {
    return journeyWithAlerts.filter(({ journey: j }) => {
      if (j.laudoEntregue) return false;
      const hasClinicProposal =
        j.propostaPendente?.autor === 'CLINICA' ||
        (j.statusClinica === 'REAGENDAMENTO_SOLICITADO' && j.propostaPendente?.autor !== 'CIMES');
      const hasUnreadClinicMessage =
        j.ultimaInteracaoAutor === 'CLINICA' &&
        j.statusClinica !== 'ACEITO' &&
        (j.comunicacaoAgendamento?.length || 0) > 0;
      return hasClinicProposal || hasUnreadClinicMessage;
    });
  }, [journeyWithAlerts]);

  const patientActionItems = useMemo(() => {
    return journeyWithAlerts.filter(
      ({ journey: j }) =>
        !j.laudoEntregue && j.statusConfirmacao === 'REAGENDAMENTO_SOLICITADO'
    );
  }, [journeyWithAlerts]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return journeyWithAlerts.filter(({ journey: j, alerts }) => {
      if (
        statusFilter === 'ATRASO_CRITICO_48H' &&
        !alerts.some((a) => a.code === 'ATRASO_CRITICO_48H')
      ) {
        return false;
      }
      if (statusFilter === 'RISCO_OCI' && !alerts.some((a) => a.track === 'OCI' && a.severity !== 'PREVENTIVO')) {
        return false;
      }
      if (
        statusFilter === 'RISCO_PACIENTE' &&
        !alerts.some((a) => a.track === 'PACIENTE' && a.severity !== 'PREVENTIVO')
      ) {
        return false;
      }
      if (
        statusFilter === 'REAGENDAMENTO' &&
        j.statusConfirmacao !== 'REAGENDAMENTO_SOLICITADO' &&
        j.statusClinica !== 'REAGENDAMENTO_SOLICITADO'
      ) {
        return false;
      }
      if (statusFilter === 'LAUDO_OK' && !j.laudoEntregue) return false;
      if (q) {
        const txt = `${j.id} ${j.paciente} ${j.municipio} ${j.cnes} ${j.ociCode}`.toLowerCase();
        if (!txt.includes(q)) return false;
      }
      return true;
    });
  }, [journeyWithAlerts, search, statusFilter]);

  const enrichedLookup = useMemo(() => {
    const map = new Map<string, EnrichedSlaItem>();
    journeyWithAlerts.forEach((item) => map.set(item.journey.id, item));
    return map;
  }, [journeyWithAlerts]);

  const smartGrouping = useMemo(
    () =>
      buildSmartCriticalGroups(
        filteredItems.map((i) => i.journey),
        state,
        groupingDimension
      ),
    [filteredItems, state, groupingDimension]
  );

  const displayedFlatItems = useMemo(() => {
    if (!smartGroupingEnabled) return filteredItems;
    const regularIds = new Set(smartGrouping.regularItems.map((j) => j.id));
    return filteredItems.filter((item) => regularIds.has(item.journey.id));
  }, [smartGroupingEnabled, filteredItems, smartGrouping.regularItems]);

  const kanbanColumns = useMemo(() => {
    const col1 = displayedFlatItems.filter(
      ({ journey: j }) => !j.laudoEntregue && j.statusClinica !== 'ACEITO'
    );
    const col2 = displayedFlatItems.filter(
      ({ journey: j }) =>
        !j.laudoEntregue && j.statusClinica === 'ACEITO' && j.statusConfirmacao !== 'CONFIRMADO'
    );
    const col3 = displayedFlatItems.filter(
      ({ journey: j }) =>
        !j.laudoEntregue && j.statusClinica === 'ACEITO' && j.statusConfirmacao === 'CONFIRMADO'
    );
    const col4 = displayedFlatItems.filter(({ journey: j }) => j.laudoEntregue);
    return [
      {
        id: 'aceite',
        title: '1. Aceite Clínica / Reag.',
        subtitle: 'Aguardando confirmação da unidade',
        items: col1,
      },
      {
        id: 'paciente',
        title: '2. Confirmação Paciente',
        subtitle: 'Régua D-7 / D-3 / Busca Ativa APS',
        items: col2,
      },
      {
        id: 'execucao',
        title: '3. Exame & Laudo PDF',
        subtitle: 'Confirmados aguardando laudo',
        items: col3,
      },
      {
        id: 'concluido',
        title: '4. Laudo OK · Pronto APAC',
        subtitle: 'Fluxo clínico concluído',
        items: col4,
      },
    ];
  }, [displayedFlatItems]);

  const renderSlaStatus = (j: JornadaOCI) => {
    if (j.laudoEntregue) {
      return <span className="text-[11px] font-semibold text-sky-700">Concluído (Laudo OK)</span>;
    }
    const hrs = typeof j.horasRestantes === 'number' ? j.horasRestantes : Math.max(0, j.diasRestantes * 24);
    if (hrs <= criticalDelayThresholdHours) {
      return (
        <span className="text-[11px] font-bold text-rose-700 tabular-nums inline-flex items-center gap-1">
          <Clock className="w-3 h-3 shrink-0" />
          {hrs <= 0 ? 'Atraso Crítico: Vencido' : `Atraso Crítico: ${hrs}h`}
        </span>
      );
    }
    const redZone = state.reminderConfig.slaZonaVermelhaDias || 7;
    if (j.diasRestantes <= redZone) {
      return (
        <span className="text-[11px] font-bold text-rose-700 tabular-nums">
          Crítico: {j.diasRestantes}d fatais
        </span>
      );
    }
    const diffExame = getDaysDiffFromToday(j.dataAgendada);
    if (diffExame !== null && diffExame < 0) {
      return (
        <span className="text-[11px] font-bold text-amber-800 tabular-nums">
          Pós-exame D+{Math.abs(diffExame)} sem laudo
        </span>
      );
    }
    return (
      <span className="text-[11px] font-semibold text-emerald-700 tabular-nums">
        Regular: {j.diasRestantes}d restantes
      </span>
    );
  };

  return (
    <div className="space-y-5">
      {/* Section Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold text-navy-900 tracking-tight">
            Esteira Lean & Torre Preventiva SLA (30d Oncologia / 60d Geral)
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            Controle de fluxo puxado (WIP), régua anti-perda do paciente (D-7 TFD / D-3 / D-1 / Busca
            Ativa APS) e alerta automático de Atraso Crítico (&le;{criticalDelayThresholdHours}h do vencimento OCI).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onExportLeanPerformance}
            className="px-3.5 py-2 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <FileBarChart2 className="w-3.5 h-3.5 text-emerald-700" />
            Exportar Análise de Performance Lean
          </button>
          {onOpenNetworkMap && (
            <button
              onClick={onOpenNetworkMap}
              className="px-3.5 py-2 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-900 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <MapPin className="w-3.5 h-3.5 text-sky-700" />
              Mapa da Rede & TFD
            </button>
          )}
          <button
            onClick={() => onOpenBulkReminders('config')}
            className="px-3.5 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-navy-900 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Settings2 className="w-3.5 h-3.5 text-sky-700" />
            Configurar Régua ({criticalDelayThresholdHours}h)
          </button>
          <button
            onClick={() => onOpenBulkReminders('oci')}
            className="px-4 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Bell className="w-3.5 h-3.5 text-amber-400" />
            Central Anti-Perda ({lean.patientAtRiskCount + lean.ociAtRiskCount})
          </button>
        </div>
      </div>

      {/* AUTOMATIC URGENT NOTIFICATION: CRITICAL DELAY (<= 48h BEFORE OCI EXPIRY) */}
      {criticalDelayItems.length > 0 && (
        <div
          role="alert"
          className="bg-rose-50 border border-rose-300 rounded-xl p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-rose-700 shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-bold text-rose-900">
                  NOTIFICAÇÃO URGENTE — ATRASO CRÍTICO OCI (&le;{criticalDelayThresholdHours}h PARA VENCIMENTO)
                </div>
                <p className="text-xs text-rose-800 mt-0.5">
                  {criticalDelayItems.length} paciente(s) atingiram o limiar de Atraso Crítico antes
                  do encerramento da janela PMAE/SUS. Acione a clínica executora ou remaneje
                  imediatamente para impedir a perda da OCI e glosa integral da APAC.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setStatusFilter('ATRASO_CRITICO_48H')}
                className="px-3 py-1.5 rounded-lg bg-white border border-rose-300 hover:bg-rose-100 text-rose-900 text-xs font-semibold cursor-pointer"
              >
                Filtrar Críticos ({criticalDelayItems.length})
              </button>
              <button
                type="button"
                onClick={() => onOpenBulkReminders('config')}
                className="px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold cursor-pointer"
              >
                Ajustar Limiar ({criticalDelayThresholdHours}h)
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
            {criticalDelayItems.map(({ journey: j, prest }) => {
              const hrs =
                typeof j.horasRestantes === 'number'
                  ? j.horasRestantes
                  : Math.max(0, j.diasRestantes * 24);
              return (
                <div
                  key={j.id}
                  className="bg-white border border-rose-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-rose-700 tabular-nums">
                        {hrs <= 0 ? 'VENCIDO' : `${hrs}h restantes`}
                      </span>
                      <span className="font-semibold text-navy-900 truncate">{j.paciente}</span>
                      <span className="font-mono text-[11px] text-slate-500">({j.id})</span>
                    </div>
                    <div className="text-[11px] text-slate-600 mt-0.5 truncate">
                      {prest ? prest.nome : `CNES ${j.cnes}`} · Vencimento OCI:{' '}
                      <strong className="font-mono text-rose-800">
                        {j.dataVencimentoOci || '-'}
                      </strong>{' '}
                      · {j.municipio}/MG
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onWhatsAppClinic(j.id, 'ATRASO_CRITICO_48H')}
                      className="px-2.5 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-semibold cursor-pointer"
                    >
                      Cobrar Clínica Urgente
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenFull360(j.id)}
                      className="px-2.5 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-[11px] font-semibold cursor-pointer"
                    >
                      Remanejar / 360°
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* INSTANT BIDIRECTIONAL ALERT: PATIENT RESCHEDULE REQUESTS FROM MOBILE PORTAL */}
      {patientActionItems.length > 0 && (
        <div
          role="region"
          aria-label="Retorno instantâneo de pacientes"
          className="bg-sky-50 border border-sky-300 rounded-xl p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <PhoneCall className="w-5 h-5 text-sky-800 shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-bold text-sky-950">
                  Retorno de Pacientes — Portal Zero CID ({patientActionItems.length} pedido(s) de nova data / TFD)
                </div>
                <p className="text-xs text-sky-900 mt-0.5">
                  Beneficiários responderam pelo link WhatsApp solicitando ajuste de data ou
                  transporte TFD. Reagende na Ficha 360° ou confirme novo horário pelo WhatsApp.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setStatusFilter('REAGENDAMENTO')}
              className="px-3 py-1.5 rounded-lg bg-white border border-sky-300 hover:bg-sky-100 text-sky-950 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              Filtrar Pedidos ({patientActionItems.length})
            </button>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
            {patientActionItems.map(({ journey: j, prest }) => (
              <div
                key={j.id}
                className="bg-white border border-sky-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono font-bold text-navy-900">{j.id}</span>
                    <span className="text-slate-400">·</span>
                    <span className="font-semibold text-slate-900 truncate">{j.paciente}</span>
                    <span className="text-[11px] text-slate-500">({j.municipio}/MG)</span>
                  </div>
                  <div className="text-[11px] text-sky-900 mt-0.5">
                    {j.propostaReagendamento || 'Solicitou ajuste de data pelo Portal do Paciente'}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {prest ? prest.nome : `CNES ${j.cnes}`} · Atual: {j.dataAgendada || '-'}{' '}
                    {j.horaAgendada || '08:00'}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenFull360(j.id)}
                    className="px-2.5 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-[11px] font-semibold cursor-pointer"
                  >
                    Reagendar / 360°
                  </button>
                  <button
                    type="button"
                    onClick={() => onWhatsAppPatient(j.id)}
                    className="px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold cursor-pointer"
                  >
                    WhatsApp
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* INSTANT BIDIRECTIONAL ALERT: CLINIC PROPOSALS & MESSAGES AWAITING CIMES DECISION */}
      {clinicActionItems.length > 0 && (
        <div
          role="region"
          aria-label="Retorno instantâneo de clínicas"
          className="bg-amber-50 border border-amber-300 rounded-xl p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Building2 className="w-5 h-5 text-amber-800 shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-bold text-amber-950">
                  Comunicação Ativa Clínica ↔ CIMES ({clinicActionItems.length} retorno(s) aguardando decisão)
                </div>
                <p className="text-xs text-amber-900 mt-0.5">
                  Clínicas credenciadas enviaram propostas de reagendamento ou mensagens operacionais.
                  Aprove a nova data em 1 clique ou envie uma contraproposta diretamente ao portal da clínica.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setStatusFilter('REAGENDAMENTO')}
              className="px-3 py-1.5 rounded-lg bg-white border border-amber-300 hover:bg-amber-100 text-amber-950 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              Filtrar em Negociação ({clinicActionItems.length})
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
            {clinicActionItems.map(({ journey: j, prest }) => {
              const prop = j.propostaPendente;
              const lastClinicMsg = [...(j.comunicacaoAgendamento || [])]
                .reverse()
                .find((m) => m.autor === 'CLINICA');
              return (
                <div
                  key={j.id}
                  className="bg-white border border-amber-200 rounded-lg p-3.5 space-y-2.5 text-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono font-bold text-navy-900 tabular-nums">
                          {j.id}
                        </span>
                        <span aria-hidden="true" className="text-slate-400">
                          ·
                        </span>
                        <span className="font-semibold text-slate-900 truncate">{j.paciente}</span>
                      </div>
                      <div className="text-[11px] text-slate-600 mt-0.5">
                        {prest ? prest.nome : `CNES ${j.cnes}`} · Atual:{' '}
                        <span className="font-mono tabular-nums">
                          {j.dataAgendada || '-'} {j.horaAgendada || '08:00'}
                        </span>
                      </div>
                    </div>
                    <span className="text-[11px] font-mono font-semibold text-amber-800 tabular-nums shrink-0">
                      {j.diasRestantes}d SLA
                    </span>
                  </div>

                  <div className="text-[11px] text-slate-800 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 space-y-0.5">
                    {prop ? (
                      <>
                        <div className="font-semibold text-navy-900">
                          Clínica propôs:{' '}
                          <span className="font-mono tabular-nums text-amber-900">
                            {prop.novaData} às {prop.novaHora}
                          </span>
                        </div>
                        <div className="text-slate-600">Motivo: {prop.motivo}</div>
                      </>
                    ) : (
                      <div className="text-slate-700">
                        <strong>Mensagem da clínica:</strong>{' '}
                        {lastClinicMsg?.mensagem || j.propostaReagendamento}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {prop && (
                      <button
                        type="button"
                        onClick={() => onApproveClinicProposal(j.id)}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Aprovar Nova Data
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenCimesCounterProposal(j.id)}
                      className="px-2.5 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Contrapropor
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenClinicPortal(j.cnes, j.id)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Abrir Portal Clínica
                    </button>
                    <button
                      type="button"
                      onClick={() => onWhatsAppClinic(j.id)}
                      className="px-2.5 py-1.5 rounded-lg border border-teal-200 bg-teal-50 hover:bg-teal-100 text-teal-900 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      WhatsApp
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Lean Flow KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Lead Time Médio OCI</div>
          <div className="text-2xl font-bold text-navy-900 mt-1 font-mono tabular-nums">
            {lean.avgLeadTimeDays}d
          </div>
          <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
            Espera APS: {lean.avgQueueWaitDays}d ·{' '}
            <strong className={leanPerf.totalExcederamMedia > 0 ? 'text-rose-700' : 'text-emerald-700'}>
              {leanPerf.totalExcederamMedia}/{leanPerf.totalCombinacoes} acima da média histórica
            </strong>
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-rose-700">Risco de Perda de OCI</div>
          <div className="text-2xl font-bold text-rose-700 mt-1 font-mono tabular-nums">
            {lean.ociAtRiskCount}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
            <strong className="text-rose-700">
              {lean.criticalDelay48hCount} em Atraso Crítico (&le;{criticalDelayThresholdHours}h)
            </strong>{' '}
            · {lean.laudoPendingPostExamCount} s/ laudo
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-amber-700">Risco de Perda de Paciente</div>
          <div className="text-2xl font-bold text-amber-700 mt-1 font-mono tabular-nums">
            {lean.patientAtRiskCount}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            Sem confirmação / Busca Ativa APS / Reagendamento
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-emerald-700">Taxa de Reagendamento</div>
          <div className="text-2xl font-bold text-navy-900 mt-1 font-mono tabular-nums">
            {lean.rescheduleRatePct}%
          </div>
          <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
            {state.jornadas.filter((j) => j.laudoEntregue).length} de {state.jornadas.length} OCIs
            com laudo concluído
          </div>
        </div>
      </div>

      {/* WIP Bottleneck Bar by Credited Clinic */}
      {lean.wipByClinic.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="text-xs font-bold text-navy-900">
              Controle de WIP (Trabalho em Processo) por Unidade Credenciada
            </div>
            <div className="text-[11px] text-slate-500">
              Detecta gargalos de aceite e atraso de laudo antes de novas alocações
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {lean.wipByClinic.map((c) => (
              <div
                key={c.cnes}
                className="p-3 rounded-lg border border-slate-200 bg-slate-50/70 text-xs space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-navy-900 truncate">{c.nome}</span>
                  <span className="font-mono text-[11px] font-bold text-slate-700 tabular-nums shrink-0">
                    WIP {c.wipAberto}/{c.capacidade}
                  </span>
                </div>
                <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                  <div
                    className={`h-full ${
                      c.ocupacaoPct >= 85
                        ? 'bg-rose-600'
                        : c.ocupacaoPct >= 60
                        ? 'bg-amber-500'
                        : 'bg-sky-600'
                    }`}
                    style={{ width: `${Math.max(4, c.ocupacaoPct)}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-600 tabular-nums">
                  <span>{c.municipio}/MG</span>
                  <span>
                    {c.pendentesAceite > 0 && (
                      <strong className="text-amber-700 mr-2">
                        {c.pendentesAceite} s/ aceite
                      </strong>
                    )}
                    {c.laudosAtrasados > 0 ? (
                      <strong className="text-rose-700">{c.laudosAtrasados} laudo(s) atras.</strong>
                    ) : (
                      <span className="text-emerald-700">Laudos em dia</span>
                    )}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Recharts: Dispersão de Tempo de Entrega de Laudo & Desvio Padrão (σ) */}
      <LaudoDeliveryScatterChart
        state={state}
        onWhatsAppClinic={onWhatsAppClinic}
        onOpenClinicPortal={onOpenClinicPortal}
        onOpenFull360={onOpenFull360}
        onOpenReminderConfig={() => onOpenBulkReminders('config')}
      />

      {/* Filter & View Switcher Container */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
            <div className="relative w-full sm:w-72">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filtrar paciente, protocolo, município ou CNES..."
                className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-lg text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:border-sky-600"
              />
            </div>
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="w-3.5 h-3.5 text-slate-400" />
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-3 py-2 border border-slate-200 rounded-lg text-xs font-medium text-slate-700 bg-white focus:outline-none focus:border-sky-600"
              >
                <option value="TODOS">Todas as Jornadas</option>
                <option value="ATRASO_CRITICO_48H">
                  Atraso Crítico (&le;{criticalDelayThresholdHours}h do Vencimento OCI)
                </option>
                <option value="RISCO_OCI">Risco de Perda de OCI (Prazo / Laudo)</option>
                <option value="RISCO_PACIENTE">Risco de Perda de Paciente (D-3 / Busca Ativa)</option>
                <option value="REAGENDAMENTO">Com Proposta de Reagendamento</option>
                <option value="LAUDO_OK">Laudo Concluído</option>
              </select>
            </div>
          </div>

          {/* Smart Grouping + Lean View Toggle */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSmartGroupingEnabled((prev) => !prev)}
              aria-pressed={smartGroupingEnabled}
              className={`px-3 py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                smartGroupingEnabled
                  ? 'border-rose-300 bg-rose-50 text-rose-900 hover:bg-rose-100'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Agrupamento Inteligente: {smartGroupingEnabled ? 'Ativo' : 'Desativado'}
            </button>

            <div className="flex items-center p-1 bg-slate-100 rounded-lg text-xs shrink-0">
              <button
                onClick={() => setViewMode('tabela')}
                className={`px-3 py-1.5 rounded-md font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                  viewMode === 'tabela'
                    ? 'bg-white text-navy-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <List className="w-3.5 h-3.5" />
                Tabela
              </button>
              <button
                onClick={() => setViewMode('kanban')}
                className={`px-3 py-1.5 rounded-md font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                  viewMode === 'kanban'
                    ? 'bg-white text-navy-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Kanban className="w-3.5 h-3.5" />
                Esteira Kanban
              </button>
            </div>
          </div>
        </div>

        {/* SMART CRITICAL GROUPING EXPANDABLE CARDS */}
        {smartGroupingEnabled && (
          <SmartCriticalGroupingPanel
            state={state}
            grouping={smartGrouping}
            enrichedLookup={enrichedLookup}
            dimension={groupingDimension}
            onChangeDimension={setGroupingDimension}
            renderSlaStatus={renderSlaStatus}
            onWhatsAppPatient={onWhatsAppPatient}
            onWhatsAppClinic={onWhatsAppClinic}
            onManualConfirm={onManualConfirm}
            onOpenFull360={onOpenFull360}
            onPreviewPatientPortal={onPreviewPatientPortal}
            onOpenClinicPortal={onOpenClinicPortal}
            onApproveClinicProposal={onApproveClinicProposal}
            onOpenCimesCounterProposal={onOpenCimesCounterProposal}
          />
        )}

        {smartGroupingEnabled && (
          <div className="px-4 py-2 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
            <span className="font-semibold text-navy-900 tabular-nums">
              Demais Jornadas Regulares na Esteira ({displayedFlatItems.length})
            </span>
            <span>
              Jornadas críticas já consolidadas nos cards expansíveis acima.{' '}
              <button
                type="button"
                onClick={() => setSmartGroupingEnabled(false)}
                className="underline text-sky-700 hover:text-sky-900 font-semibold cursor-pointer"
              >
                Ver todas sem agrupamento ({filteredItems.length})
              </button>
            </span>
          </div>
        )}

        {/* VIEW 1: OPERATIONAL TABLE */}
        {viewMode === 'tabela' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                  <th className="py-3 px-4">Protocolo & SLA</th>
                  <th className="py-3 px-4">Paciente & Município</th>
                  <th className="py-3 px-4">OCI & Prestador</th>
                  <th className="py-3 px-4">Dupla Confirmação & Gatilhos Anti-Perda</th>
                  <th className="py-3 px-4">Laudo & Líquido</th>
                  <th className="py-3 px-4 text-right">Comunicação & Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {displayedFlatItems.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-500">
                      {smartGroupingEnabled && smartGrouping.groupedCriticalCount > 0
                        ? 'Todas as jornadas filtradas estão em status crítico e consolidadas nos cards expansíveis acima.'
                        : 'Nenhuma jornada encontrada para o filtro selecionado.'}
                    </td>
                  </tr>
                ) : (
                  displayedFlatItems.map(({ journey: j, prest, topPatientAlert, topOciAlert }) => {
                    const liquido = getJourneyBrutoValue(j, state.ociCatalog) * 0.92;
                    return (
                      <tr key={j.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3 px-4 align-top">
                          <div className="font-mono font-bold text-navy-900 tabular-nums">{j.id}</div>
                          <div className="mt-0.5">{renderSlaStatus(j)}</div>
                        </td>
                        <td className="py-3 px-4 align-top">
                          <div className="font-semibold text-slate-900">{j.paciente}</div>
                          <div className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
                            {j.municipio}/MG · CNS {maskCNS(j.cns)}
                          </div>
                          {j.telefoneRecado && (
                            <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                              Recado: {j.telefoneRecado}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 align-top">
                          <div className="font-mono font-semibold text-slate-800">{j.ociCode}</div>
                          <div className="text-[11px] text-slate-600 mt-0.5">
                            {prest ? prest.nome : `CNES ${j.cnes}`}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                            {j.dataAgendada || '-'} às {j.horaAgendada || '08:00'}
                          </div>
                        </td>
                        <td className="py-3 px-4 align-top space-y-1">
                          <div className="text-[11px]">
                            <span className="text-slate-500">Clínica: </span>
                            <span
                              className={`font-semibold ${
                                j.statusClinica === 'ACEITO'
                                  ? 'text-emerald-700'
                                  : j.statusClinica === 'REAGENDAMENTO_SOLICITADO'
                                  ? 'text-rose-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              {j.statusClinica}
                            </span>
                            <span className="text-slate-400 mx-1.5">·</span>
                            <span className="text-slate-500">Paciente: </span>
                            <span
                              className={`font-semibold ${
                                j.statusConfirmacao === 'CONFIRMADO'
                                  ? 'text-emerald-700'
                                  : j.statusConfirmacao === 'REAGENDAMENTO_SOLICITADO'
                                  ? 'text-rose-700'
                                  : 'text-slate-700'
                              }`}
                            >
                              {j.statusConfirmacao}
                            </span>
                          </div>
                          {topPatientAlert && (
                            <div
                              className={`text-[11px] font-semibold ${
                                topPatientAlert.severity === 'CRITICO'
                                  ? 'text-rose-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              Paciente: {topPatientAlert.badgeLabel}
                            </div>
                          )}
                          {topOciAlert && (
                            <div
                              className={`text-[11px] font-semibold ${
                                topOciAlert.severity === 'CRITICO'
                                  ? 'text-rose-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              OCI: {topOciAlert.badgeLabel}
                            </div>
                          )}
                          {j.propostaPendente?.autor === 'CIMES' ? (
                            <div className="text-[11px] font-medium text-sky-900 bg-sky-50 border border-sky-200 px-2 py-1 rounded">
                              Contraproposta CIMES ({j.propostaPendente.novaData}{' '}
                              {j.propostaPendente.novaHora}) — aguardando clínica
                            </div>
                          ) : j.propostaReagendamento || j.propostaPendente ? (
                            <div className="text-[11px] font-medium text-rose-800 bg-rose-50 border border-rose-200 px-2 py-1.5 rounded space-y-1">
                              <div>
                                {j.propostaPendente
                                  ? `Clínica propôs ${j.propostaPendente.novaData} às ${j.propostaPendente.novaHora} (${j.propostaPendente.motivo})`
                                  : j.propostaReagendamento}
                              </div>
                              {!j.laudoEntregue && j.propostaPendente?.autor === 'CLINICA' && (
                                <div className="flex flex-wrap gap-1.5 pt-0.5">
                                  <button
                                    type="button"
                                    onClick={() => onApproveClinicProposal(j.id)}
                                    className="px-2 py-0.5 rounded bg-emerald-700 hover:bg-emerald-800 text-white text-[10px] font-semibold cursor-pointer"
                                  >
                                    Aprovar
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onOpenCimesCounterProposal(j.id)}
                                    className="px-2 py-0.5 rounded bg-navy-900 hover:bg-navy-800 text-white text-[10px] font-semibold cursor-pointer"
                                  >
                                    Contrapropor
                                  </button>
                                </div>
                              )}
                            </div>
                          ) : null}
                        </td>
                        <td className="py-3 px-4 align-top">
                          <div
                            className={`font-semibold ${
                              j.laudoEntregue ? 'text-emerald-700' : 'text-slate-600'
                            }`}
                          >
                            {j.laudoEntregue ? 'Laudo PDF Protocolado' : 'Aguardando Laudo PDF'}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
                            Líquido: {formatBRL(liquido)}
                          </div>
                        </td>
                        <td className="py-3 px-4 align-top text-right">
                          <div className="inline-flex flex-wrap justify-end gap-1.5">
                            {topPatientAlert?.code === 'BUSCA_ATIVA_APS' && j.telefoneRecado ? (
                              <button
                                onClick={() =>
                                  onWhatsAppPatient(j.id, 'BUSCA_ATIVA_APS', true)
                                }
                                title="Acionar Telefone de Recado / Busca Ativa APS (Zero CID)"
                                className="px-2.5 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-semibold text-[11px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                <PhoneCall className="w-3 h-3" />
                                Busca Ativa
                              </button>
                            ) : (
                              <button
                                onClick={() => onWhatsAppPatient(j.id, topPatientAlert?.code)}
                                title="Enviar mensagem humanizada Zero CID ao paciente"
                                className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-[11px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                <MessageSquare className="w-3 h-3" />
                                Paciente
                              </button>
                            )}
                            <button
                              onClick={() => onWhatsAppClinic(j.id, topOciAlert?.code)}
                              title="Enviar alerta / link restrito CNES para clínica"
                              className="px-2.5 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold text-[11px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              <Building2 className="w-3 h-3" />
                              Clínica
                            </button>
                            <button
                              onClick={() => onManualConfirm(j.id)}
                              title="Registrar Dupla Confirmação"
                              className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-sky-700 cursor-pointer"
                            >
                              <CheckCheck className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => onPreviewPatientPortal(j.id)}
                              title="Abrir Portal do Paciente (?confirmar=)"
                              className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700 cursor-pointer"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => onOpenFull360(j.id)}
                              className="px-2.5 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-semibold text-[11px] whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              360° / Reag.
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
        ) : (
          /* VIEW 2: LEAN KANBAN FLOW BOARD */
          <div className="p-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 bg-slate-50/70">
            {kanbanColumns.map((col) => (
              <div
                key={col.id}
                className="bg-white border border-slate-200 rounded-xl flex flex-col min-h-[340px]"
              >
                <div className="p-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-navy-900">{col.title}</div>
                    <div className="text-[11px] text-slate-500">{col.subtitle}</div>
                  </div>
                  <span className="font-mono text-xs font-bold text-navy-900 bg-slate-100 px-2 py-0.5 rounded tabular-nums">
                    {col.items.length}
                  </span>
                </div>

                <div className="p-3 space-y-2.5 flex-1">
                  {col.items.length === 0 ? (
                    <div className="text-[11px] text-slate-400 text-center py-8">
                      Sem itens nesta etapa
                    </div>
                  ) : (
                    col.items.map(({ journey: j, prest, topPatientAlert, topOciAlert }) => (
                      <div
                        key={j.id}
                        className="p-3 rounded-lg border border-slate-200 bg-white space-y-2 text-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="font-mono text-[11px] font-bold text-navy-900">
                              {j.id}
                            </div>
                            <div className="font-semibold text-slate-900 leading-snug">
                              {j.paciente}
                            </div>
                          </div>
                          <div className="text-right shrink-0">{renderSlaStatus(j)}</div>
                        </div>

                        <div className="text-[11px] text-slate-600 space-y-0.5">
                          <div>
                            {j.municipio}/MG · <span className="font-mono">{j.ociCode}</span>
                          </div>
                          <div className="truncate">
                            {prest ? prest.nome : `CNES ${j.cnes}`} · {j.dataAgendada} {j.horaAgendada}
                          </div>
                        </div>

                        {(topPatientAlert || topOciAlert) && (
                          <div className="p-2 rounded bg-rose-50/70 border border-rose-200/80 text-[11px] text-rose-900 space-y-0.5">
                            {topOciAlert && (
                              <div className="font-semibold flex items-center gap-1">
                                <AlertTriangle className="w-3 h-3 shrink-0" />
                                {topOciAlert.badgeLabel}
                              </div>
                            )}
                            {topPatientAlert && (
                              <div className="font-semibold">
                                {topPatientAlert.badgeLabel}
                              </div>
                            )}
                          </div>
                        )}

                        <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-100">
                          {!j.laudoEntregue && (
                            <>
                              <button
                                onClick={() => onWhatsAppPatient(j.id, topPatientAlert?.code)}
                                className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer"
                              >
                                Paciente
                              </button>
                              <button
                                onClick={() => onWhatsAppClinic(j.id, topOciAlert?.code)}
                                className="px-2 py-1 rounded bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-semibold cursor-pointer"
                              >
                                Clínica
                              </button>
                            </>
                          )}
                          <button
                            onClick={() => onOpenFull360(j.id)}
                            className="px-2 py-1 rounded border border-slate-200 hover:bg-slate-50 text-navy-900 text-[11px] font-semibold ml-auto cursor-pointer"
                          >
                            360°
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
