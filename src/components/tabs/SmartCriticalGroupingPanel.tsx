import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  Layers,
  MessageSquare,
  PhoneCall,
  User,
} from 'lucide-react';
import { CimesState, JornadaOCI, PrestadorCNES, ReminderAlert, ReminderAlertCode } from '../../types/cimes';
import {
  CriticalJourneyCluster,
  formatBRL,
  getJourneyBrutoValue,
  maskCNS,
  SmartGroupingDimension,
  SmartGroupingResult,
} from '../../utils/cimesUtils';

export interface EnrichedSlaItem {
  journey: JornadaOCI;
  prest?: PrestadorCNES;
  alerts: ReminderAlert[];
  topPatientAlert?: ReminderAlert;
  topOciAlert?: ReminderAlert;
}

interface SmartCriticalGroupingPanelProps {
  state: CimesState;
  grouping: SmartGroupingResult;
  enrichedLookup: Map<string, EnrichedSlaItem>;
  dimension: SmartGroupingDimension;
  onChangeDimension: (dim: SmartGroupingDimension) => void;
  renderSlaStatus: (j: JornadaOCI) => React.ReactNode;
  onWhatsAppPatient: (id: string, stageCode?: ReminderAlertCode, useBackupPhone?: boolean) => void;
  onWhatsAppClinic: (id: string, stageCode?: ReminderAlertCode) => void;
  onManualConfirm: (id: string) => void;
  onOpenFull360: (id: string) => void;
  onPreviewPatientPortal: (id: string) => void;
  onOpenClinicPortal: (cnes: string, journeyId?: string) => void;
  onApproveClinicProposal: (id: string) => void;
  onOpenCimesCounterProposal: (id: string) => void;
}

export const SmartCriticalGroupingPanel: React.FC<SmartCriticalGroupingPanelProps> = ({
  state,
  grouping,
  enrichedLookup,
  dimension,
  onChangeDimension,
  renderSlaStatus,
  onWhatsAppPatient,
  onWhatsAppClinic,
  onManualConfirm,
  onOpenFull360,
  onPreviewPatientPortal,
  onOpenClinicPortal,
  onApproveClinicProposal,
  onOpenCimesCounterProposal,
}) => {
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});

  // Ao trocar dimensão, recolhe os cards para preservar a redução de poluição visual
  useEffect(() => {
    setExpandedKeys({});
  }, [dimension]);

  const toggleGroup = (key: string) => {
    setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const allExpanded =
    grouping.criticalClusters.length > 0 &&
    grouping.criticalClusters.every((c) => Boolean(expandedKeys[c.groupKey]));

  const handleToggleAll = () => {
    if (allExpanded) {
      setExpandedKeys({});
    } else {
      const next: Record<string, boolean> = {};
      grouping.criticalClusters.forEach((c) => {
        next[c.groupKey] = true;
      });
      setExpandedKeys(next);
    }
  };

  const renderClusterHeaderSummary = (cluster: CriticalJourneyCluster) => {
    const parts: string[] = [];
    if (cluster.atrasoCritico48hCount > 0) {
      parts.push(`${cluster.atrasoCritico48hCount} em atraso crítico ≤48h`);
    }
    if (cluster.slaRedZoneCount > 0 && cluster.slaRedZoneCount > cluster.atrasoCritico48hCount) {
      parts.push(`${cluster.slaRedZoneCount} na zona vermelha`);
    }
    if (cluster.laudoAtrasadoCount > 0) {
      parts.push(`${cluster.laudoAtrasadoCount} laudo(s) atrasado(s)`);
    }
    if (cluster.reagendamentoCount > 0) {
      parts.push(`${cluster.reagendamentoCount} em reagendamento`);
    }
    return parts.length > 0 ? parts.join(' · ') : cluster.topReason;
  };

  return (
    <div className="p-4 border-b border-slate-200 bg-slate-50/60 space-y-3">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2 text-xs font-bold text-navy-900">
            <Layers className="w-4 h-4 text-rose-700 shrink-0" />
            <span>
              Agrupamento Inteligente de Jornadas Críticas ({grouping.groupedCriticalCount} jornada(s)
              consolidada(s) em {grouping.criticalClusters.length} card(s))
            </span>
          </div>
          <p className="text-[11px] text-slate-600 tabular-nums">
            {grouping.collapsedVisualReduction > 0
              ? `Redução visual imediata de ${grouping.collapsedVisualReduction} linha(s) redundante(s) na esteira — clique em um card para expandir os protocolos críticos.`
              : 'Jornadas críticas agrupadas automaticamente por entidade para priorização limpa e sem ruído visual.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0 text-xs">
          <div className="inline-flex items-center p-0.5 bg-slate-200/70 rounded-lg">
            <button
              type="button"
              onClick={() => onChangeDimension('PRESTADOR')}
              className={`px-2.5 py-1 rounded-md font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                dimension === 'PRESTADOR'
                  ? 'bg-white text-navy-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Building2 className="w-3.5 h-3.5" />
              Por Prestador
            </button>
            <button
              type="button"
              onClick={() => onChangeDimension('PACIENTE')}
              className={`px-2.5 py-1 rounded-md font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                dimension === 'PACIENTE'
                  ? 'bg-white text-navy-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <User className="w-3.5 h-3.5" />
              Por Paciente
            </button>
          </div>

          {grouping.criticalClusters.length > 0 && (
            <button
              type="button"
              onClick={handleToggleAll}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              {allExpanded ? 'Recolher Todos' : 'Expandir Todos'}
            </button>
          )}
        </div>
      </div>

      {/* Expandable Critical Cluster Cards */}
      {grouping.criticalClusters.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-5 text-center text-xs text-slate-500">
          Nenhuma jornada em status crítico para o filtro atual. Todas as jornadas visíveis estão em
          fluxo regular abaixo.
        </div>
      ) : (
        <div className="space-y-2.5">
          {grouping.criticalClusters.map((cluster) => {
            const isOpen = Boolean(expandedKeys[cluster.groupKey]);
            const isCriticalSeverity = cluster.highestSeverity === 'CRITICO';
            const borderTone = isCriticalSeverity ? 'border-rose-200' : 'border-amber-200';
            const headerBg = isOpen
              ? isCriticalSeverity
                ? 'bg-rose-50/70'
                : 'bg-amber-50/70'
              : 'bg-white hover:bg-slate-50/70';

            return (
              <div
                key={cluster.groupKey}
                className={`bg-white border ${borderTone} rounded-xl overflow-hidden`}
              >
                {/* Collapsible Header Row */}
                <div
                  className={`px-4 py-3 flex flex-wrap items-center justify-between gap-3 transition-colors ${headerBg}`}
                >
                  <button
                    type="button"
                    onClick={() => toggleGroup(cluster.groupKey)}
                    aria-expanded={isOpen}
                    className="flex items-start gap-2.5 text-left flex-1 min-w-0 cursor-pointer"
                  >
                    <span className="mt-0.5 text-slate-500 shrink-0">
                      {isOpen ? (
                        <ChevronDown className="w-4 h-4 text-navy-900" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-slate-500" />
                      )}
                    </span>
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="text-xs font-bold text-navy-900 truncate">
                          {cluster.title}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                          {cluster.subtitle}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] tabular-nums">
                        <span
                          className={`font-bold inline-flex items-center gap-1 ${
                            isCriticalSeverity ? 'text-rose-700' : 'text-amber-800'
                          }`}
                        >
                          {isCriticalSeverity ? (
                            <AlertTriangle className="w-3 h-3 shrink-0" />
                          ) : (
                            <Clock className="w-3 h-3 shrink-0" />
                          )}
                          {cluster.criticalCount}{' '}
                          {cluster.criticalCount === 1 ? 'jornada crítica' : 'jornadas críticas'}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span className="text-slate-700">{renderClusterHeaderSummary(cluster)}</span>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span className="font-mono font-semibold text-slate-700">
                          Menor prazo:{' '}
                          {cluster.minHorasRestantes <= 48
                            ? `${cluster.minHorasRestantes}h`
                            : `${cluster.minDiasRestantes}d`}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span className="font-mono text-slate-600">
                          Volume: {formatBRL(cluster.totalValorBruto)}
                        </span>
                      </div>
                    </div>
                  </button>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {dimension === 'PRESTADOR' && cluster.cnes && (
                      <button
                        type="button"
                        onClick={() => onOpenClinicPortal(cluster.cnes!, cluster.journeys[0]?.id)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Portal Clínica
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => toggleGroup(cluster.groupKey)}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                        isOpen
                          ? 'bg-navy-900 text-white hover:bg-navy-800'
                          : 'border border-slate-300 bg-white text-navy-900 hover:bg-slate-100'
                      }`}
                    >
                      {isOpen ? 'Recolher' : `Expandir (${cluster.criticalCount})`}
                    </button>
                  </div>
                </div>

                {/* Expanded Critical Journeys */}
                {isOpen && (
                  <div className="border-t border-slate-200 divide-y divide-slate-100">
                    {cluster.journeys.map((j) => {
                      const enriched = enrichedLookup.get(j.id);
                      const prest =
                        enriched?.prest || state.prestadores.find((p) => p.cnes === j.cnes);
                      const topPatientAlert = enriched?.topPatientAlert;
                      const topOciAlert = enriched?.topOciAlert;
                      const reasons = cluster.reasonsByJourneyId[j.id] || [];
                      const liquido = getJourneyBrutoValue(j, state.ociCatalog) * 0.92;

                      return (
                        <div
                          key={j.id}
                          className="px-4 py-3 flex flex-wrap items-start justify-between gap-3 hover:bg-slate-50/80 text-xs"
                        >
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span className="font-mono font-bold text-navy-900 tabular-nums">
                                {j.id}
                              </span>
                              <span aria-hidden="true" className="text-slate-300">
                                ·
                              </span>
                              {renderSlaStatus(j)}
                              <span aria-hidden="true" className="text-slate-300">
                                ·
                              </span>
                              <span className="font-semibold text-slate-900">{j.paciente}</span>
                              <span className="text-[11px] text-slate-500 font-mono tabular-nums">
                                ({j.municipio}/MG · CNS {maskCNS(j.cns)})
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-600 tabular-nums">
                              <span className="font-mono font-semibold text-slate-800">
                                {j.ociCode}
                              </span>
                              <span aria-hidden="true" className="text-slate-300">
                                ·
                              </span>
                              <span>{prest ? prest.nome : `CNES ${j.cnes}`}</span>
                              <span aria-hidden="true" className="text-slate-300">
                                ·
                              </span>
                              <span className="font-mono">
                                Agenda: {j.dataAgendada || '-'} às {j.horaAgendada || '08:00'}
                              </span>
                              <span aria-hidden="true" className="text-slate-300">
                                ·
                              </span>
                              <span className="font-mono">Líquido: {formatBRL(liquido)}</span>
                            </div>

                            {reasons.length > 0 && (
                              <div className="text-[11px] font-medium text-rose-800">
                                Motivos críticos: {reasons.join(' · ')}
                              </div>
                            )}

                            {j.propostaPendente?.autor === 'CLINICA' && (
                              <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] text-amber-900">
                                <span>
                                  Proposta clínica:{' '}
                                  <strong className="font-mono tabular-nums">
                                    {j.propostaPendente.novaData} às {j.propostaPendente.novaHora}
                                  </strong>{' '}
                                  ({j.propostaPendente.motivo})
                                </span>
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

                          <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
                            {topPatientAlert?.code === 'BUSCA_ATIVA_APS' && j.telefoneRecado ? (
                              <button
                                type="button"
                                onClick={() => onWhatsAppPatient(j.id, 'BUSCA_ATIVA_APS', true)}
                                className="px-2.5 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-semibold text-[11px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                <PhoneCall className="w-3 h-3" />
                                Busca Ativa
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => onWhatsAppPatient(j.id, topPatientAlert?.code)}
                                className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-[11px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                <MessageSquare className="w-3 h-3" />
                                Paciente
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onWhatsAppClinic(j.id, topOciAlert?.code)}
                              className="px-2.5 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold text-[11px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              <Building2 className="w-3 h-3" />
                              Clínica
                            </button>
                            <button
                              type="button"
                              onClick={() => onManualConfirm(j.id)}
                              title="Registrar Dupla Confirmação"
                              className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-sky-700 cursor-pointer"
                            >
                              <CheckCheck className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onPreviewPatientPortal(j.id)}
                              title="Abrir Portal do Paciente"
                              className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700 cursor-pointer"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenFull360(j.id)}
                              className="px-2.5 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-semibold text-[11px] whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              360° / Reag.
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
