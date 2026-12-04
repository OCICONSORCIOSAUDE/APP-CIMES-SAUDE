import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  Layers,
  Loader2,
  MapPin,
  Sparkles,
} from 'lucide-react';
import { CimesState } from '../../types/cimes';
import {
  AiAllocationTargetSource,
  AiProviderAllocationRecommendation,
  buildAiProviderAllocationContext,
  listAllocatableTargets,
} from '../../utils/cimesUtils';
import { getAuthHeaders } from '../../services/authSessionService';

interface CnesAiAllocationPanelProps {
  state: CimesState;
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

export const CnesAiAllocationPanel: React.FC<CnesAiAllocationPanelProps> = ({
  state,
  onAllocateQueueItem,
  onReallocateJourneyProvider,
  onAiRecommendationLogged,
}) => {
  const targets = useMemo(() => listAllocatableTargets(state), [state]);
  const [selectedCompositeKey, setSelectedCompositeKey] = useState<string>(() =>
    targets[0] ? `${targets[0].source}::${targets[0].id}` : ''
  );
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [recommendation, setRecommendation] = useState<AiProviderAllocationRecommendation | null>(
    null
  );

  useEffect(() => {
    if (targets.length === 0) {
      setSelectedCompositeKey('');
      setRecommendation(null);
      return;
    }
    const exists = targets.some((t) => `${t.source}::${t.id}` === selectedCompositeKey);
    if (!exists) {
      setSelectedCompositeKey(`${targets[0].source}::${targets[0].id}`);
      setRecommendation(null);
      setErrorMsg(null);
    }
  }, [targets, selectedCompositeKey]);

  const parsedSelection = useMemo(() => {
    if (!selectedCompositeKey) return null;
    const [source, id] = selectedCompositeKey.split('::');
    if (!id || (source !== 'FILA_MUNICIPAL' && source !== 'JORNADA_ABERTA')) return null;
    return { source: source as AiAllocationTargetSource, id };
  }, [selectedCompositeKey]);

  const context = useMemo(() => {
    if (!parsedSelection) return null;
    return buildAiProviderAllocationContext(state, parsedSelection.id, parsedSelection.source);
  }, [state, parsedSelection]);

  const handleRequestAiSuggestion = async () => {
    if (!context || context.candidates.length === 0) return;
    setLoading(true);
    setErrorMsg(null);
    setRecommendation(null);

    try {
      const response = await fetch('/api/ai/cnes-allocation', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          target: {
            id: context.target.id,
            source: context.target.source,
            municipio: context.target.municipio,
            ociArea: context.target.ociArea,
            prioridade: context.target.prioridade,
            currentCnes: context.target.currentCnes || '',
            diasEsperaOuRestantes: context.target.diasEsperaOuRestantes,
          },
          candidates: context.candidates,
        }),
      });

      const data = (await response.json()) as {
        ok?: boolean;
        recommendation?: AiProviderAllocationRecommendation;
        error?: string;
      };

      if (!response.ok || !data.recommendation) {
        setErrorMsg(
          data.error ||
            'Não foi possível obter a sugestão de alocação via IA. Verifique a conexão com o servidor.'
        );
        return;
      }

      setRecommendation(data.recommendation);
      onAiRecommendationLogged?.(
        context.target.id,
        data.recommendation.recommendedCnes,
        data.recommendation.recommendedProviderName,
        data.recommendation.estimatedWaitReductionDays
      );
    } catch {
      setErrorMsg('Falha de rede ao consultar o motor de recomendação IA CNES.');
    } finally {
      setLoading(false);
    }
  };

  const handleApplyRecommendation = () => {
    if (!context || !recommendation) return;
    if (context.target.source === 'FILA_MUNICIPAL') {
      onAllocateQueueItem?.(
        context.target.id,
        recommendation.recommendedCnes,
        context.suggestedScheduleDate,
        context.suggestedScheduleTime
      );
      setRecommendation(null);
      return;
    }
    if (
      context.target.source === 'JORNADA_ABERTA' &&
      context.target.currentCnes !== recommendation.recommendedCnes
    ) {
      onReallocateJourneyProvider?.(context.target.id, recommendation.recommendedCnes);
      setRecommendation(null);
    }
  };

  const alreadyAtBestProvider =
    Boolean(context && recommendation) &&
    context?.target.source === 'JORNADA_ABERTA' &&
    context?.target.currentCnes === recommendation?.recommendedCnes;

  return (
    <section
      aria-label="Alocação Inteligente de Jornadas CNES via IA"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      {/* Header & Controls */}
      <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-navy-900 text-white shrink-0">
              <Sparkles className="w-4 h-4" />
            </span>
            <h2 className="text-sm font-bold text-navy-900 tracking-tight">
              Alocação Inteligente de Jornadas CNES (IA)
            </h2>
            <span className="px-2 py-0.5 rounded-md border border-slate-200 bg-slate-50 text-[10px] font-semibold text-slate-600">
              LGPD Minimizado · Zero CID
            </span>
          </div>
          <p className="text-xs text-slate-600 mt-1">
            Cruza histórico de ocupação (slots livres), tempo médio de entrega de laudos e
            proximidade geográfica do paciente para reduzir o tempo total de espera.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
          <select
            aria-label="Selecionar demanda ou jornada para análise de alocação"
            value={selectedCompositeKey}
            onChange={(e) => {
              setSelectedCompositeKey(e.target.value);
              setRecommendation(null);
              setErrorMsg(null);
            }}
            disabled={targets.length === 0 || loading}
            className="px-3 py-2 border border-slate-200 rounded-lg text-xs font-medium text-slate-800 bg-white max-w-full sm:max-w-[320px] focus:outline-none focus:border-sky-600"
          >
            {targets.length === 0 ? (
              <option value="">Sem demandas ou jornadas abertas</option>
            ) : (
              targets.map((t) => (
                <option key={`${t.source}::${t.id}`} value={`${t.source}::${t.id}`}>
                  [{t.source === 'FILA_MUNICIPAL' ? 'Fila APS' : 'Jornada'}] {t.id} ·{' '}
                  {t.pacienteMascarado} · {t.municipio}/MG ({t.prioridade})
                </option>
              ))
            )}
          </select>

          <button
            type="button"
            onClick={handleRequestAiSuggestion}
            disabled={loading || !context || context.candidates.length === 0}
            className="px-4 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 disabled:bg-slate-300 disabled:text-slate-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed transition-colors"
          >
            {loading ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                Analisando Rede CNES...
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                Sugerir Melhor Alocação via IA
              </>
            )}
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="p-4 sm:p-5 space-y-4">
        {!context ? (
          <div className="text-xs text-slate-500 py-4 text-center">
            Nenhuma demanda na fila municipal ou jornada aberta disponível para otimização.
          </div>
        ) : (
          <>
            {/* Selected Demand Metadata Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-700">
                <span>
                  <span className="text-slate-500">Demanda:</span>{' '}
                  <strong className="font-mono text-navy-900">{context.target.id}</strong> (
                  {context.target.source === 'FILA_MUNICIPAL'
                    ? 'Aguardando alocação'
                    : `Jornada aberta · CNES atual ${context.target.currentCnes || '—'}`}
                  )
                </span>
                <span>
                  <span className="text-slate-500">Origem do Paciente:</span>{' '}
                  <strong className="text-slate-900">{context.target.municipio}/MG</strong>
                </span>
                <span>
                  <span className="text-slate-500">Área / Prioridade:</span>{' '}
                  <strong className="text-slate-900">
                    {context.target.ociArea} ({context.target.prioridade})
                  </strong>
                </span>
              </div>
              {context.excludedZeroSlotCount > 0 && (
                <span className="text-[11px] font-semibold text-rose-800 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-md tabular-nums">
                  {context.excludedZeroSlotCount} prestador(es) com 0 vagas excluído(s)
                </span>
              )}
            </div>

            {/* Error Banner */}
            {errorMsg && (
              <div
                role="alert"
                className="flex items-start gap-2.5 p-3.5 rounded-lg border border-rose-200 bg-rose-50 text-xs text-rose-900"
              >
                <AlertCircle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold">Erro na consulta à IA</div>
                  <p className="mt-0.5 text-rose-800">{errorMsg}</p>
                </div>
              </div>
            )}

            {/* AI Recommendation Result Card */}
            {recommendation && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 space-y-3.5">
                <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-700 text-white text-[10px] font-bold uppercase tracking-wide">
                        <CheckCircle2 className="w-3 h-3" />
                        Recomendação IA
                      </span>
                      <span className="font-mono text-xs font-bold text-navy-900 tabular-nums">
                        CNES {recommendation.recommendedCnes}
                      </span>
                      <span className="text-xs font-bold text-slate-900">
                        {recommendation.recommendedProviderName}
                      </span>
                      <span className="px-2 py-0.5 rounded-md border border-emerald-300 bg-white text-emerald-800 text-[11px] font-mono font-bold tabular-nums">
                        {recommendation.estimatedWaitReductionDays > 0
                          ? `-${recommendation.estimatedWaitReductionDays} dia(s) de espera est.`
                          : 'Menor espera da rede'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-800 leading-relaxed">
                      {recommendation.executiveSummary}
                    </p>
                  </div>

                  <div className="shrink-0 flex items-center">
                    {alreadyAtBestProvider ? (
                      <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-emerald-300 bg-white text-emerald-800 text-xs font-semibold whitespace-nowrap shrink-0">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Já alocado no melhor prestador
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={handleApplyRecommendation}
                        className="px-3.5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                      >
                        {context.target.source === 'FILA_MUNICIPAL'
                          ? 'Alocar Paciente neste Prestador'
                          : 'Realocar Jornada para este Prestador'}
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* 3 Explicit Justification Pillars */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                  <div className="bg-white border border-emerald-200/80 rounded-lg p-3 space-y-1">
                    <div className="flex items-center gap-1.5 text-[11px] font-bold text-navy-900">
                      <Layers className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      Ocupação & Slots Livres
                    </div>
                    <p className="text-[11px] text-slate-700 leading-relaxed">
                      {recommendation.occupancyFactor}
                    </p>
                  </div>
                  <div className="bg-white border border-emerald-200/80 rounded-lg p-3 space-y-1">
                    <div className="flex items-center gap-1.5 text-[11px] font-bold text-navy-900">
                      <Clock className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                      Tempo Médio de Laudo
                    </div>
                    <p className="text-[11px] text-slate-700 leading-relaxed">
                      {recommendation.laudoSpeedFactor}
                    </p>
                  </div>
                  <div className="bg-white border border-emerald-200/80 rounded-lg p-3 space-y-1">
                    <div className="flex items-center gap-1.5 text-[11px] font-bold text-navy-900">
                      <MapPin className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                      Proximidade Geográfica
                    </div>
                    <p className="text-[11px] text-slate-700 leading-relaxed">
                      {recommendation.proximityFactor}
                    </p>
                  </div>
                </div>

                {recommendation.alternativeNote && (
                  <div className="text-[11px] text-slate-700 bg-white/80 border border-slate-200 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <strong className="text-navy-900">Alternativa de contingência:</strong>{' '}
                      {recommendation.alternativeNote}
                    </span>
                    <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                      Gerado às {recommendation.generatedAt}
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Eligible CNES Comparison Table */}
            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-700 inline-flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-slate-500" />
                  Matriz de Prestadores Elegíveis ({context.candidates.length} credenciado(s) com
                  vagas)
                </span>
                <span className="text-[11px] text-slate-500 font-mono tabular-nums">
                  Agendamento sugerido:{' '}
                  {context.suggestedScheduleDate.split('-').reverse().join('/')} ·{' '}
                  {context.suggestedScheduleTime}
                </span>
              </div>

              {context.candidates.length === 0 ? (
                <div className="p-4 text-xs text-rose-800 bg-rose-50/50 text-center">
                  Todos os prestadores credenciados estão com 0 vagas livres. Libere slots no
                  cadastro CNES antes de solicitar a alocação.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50/70 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                        <th className="py-2.5 px-3.5">Estabelecimento / CNES</th>
                        <th className="py-2.5 px-3.5">Ocupação & Slots Livres</th>
                        <th className="py-2.5 px-3.5">Tempo Médio Laudo</th>
                        <th className="py-2.5 px-3.5">Distância Paciente</th>
                        <th className="py-2.5 px-3.5 text-right">Espera Estimada</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {context.candidates.map((c) => {
                        const isRecommended = recommendation?.recommendedCnes === c.cnes;
                        const isCurrent = context.target.currentCnes === c.cnes;
                        return (
                          <tr
                            key={c.cnes}
                            className={
                              isRecommended
                                ? 'bg-emerald-50/75 font-medium'
                                : 'hover:bg-slate-50/80'
                            }
                          >
                            <td className="py-2.5 px-3.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold text-slate-900">{c.nome}</span>
                                {isRecommended && (
                                  <span className="px-1.5 py-0.5 rounded bg-emerald-700 text-white text-[10px] font-bold">
                                    Melhor Opção IA
                                  </span>
                                )}
                                {isCurrent && (
                                  <span className="px-1.5 py-0.5 rounded border border-sky-200 bg-sky-50 text-sky-800 text-[10px] font-semibold">
                                    Atual
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                                CNES {c.cnes} · {c.municipio}/MG
                              </div>
                            </td>
                            <td className="py-2.5 px-3.5 font-mono tabular-nums">
                              <div className="font-semibold text-slate-800">
                                {c.slotsLivres}/{c.capacidade} livres
                              </div>
                              <div className="text-[11px] text-slate-500">
                                Ocupação {c.ocupacaoPct}% · {c.wipAberto} em curso
                              </div>
                            </td>
                            <td className="py-2.5 px-3.5 font-mono tabular-nums">
                              <span
                                className={`font-semibold ${
                                  c.avgLaudoDays <= 3
                                    ? 'text-emerald-700'
                                    : c.avgLaudoDays <= 5
                                    ? 'text-amber-700'
                                    : 'text-rose-700'
                                }`}
                              >
                                {c.avgLaudoDays.toFixed(1)} dia(s)
                              </span>
                              <div className="text-[11px] text-slate-500">
                                {c.laudoSampleCount > 0
                                  ? `${c.laudoSampleCount} laudo(s) hist.`
                                  : 'Média base rede'}
                              </div>
                            </td>
                            <td className="py-2.5 px-3.5 font-mono tabular-nums">
                              <span className="font-semibold text-slate-800">
                                {c.distanceKm === 0 ? '0 km (Mesmo mun.)' : `${c.distanceKm} km`}
                              </span>
                            </td>
                            <td className="py-2.5 px-3.5 text-right font-mono tabular-nums">
                              <span className="font-bold text-navy-900">
                                ~{c.estimatedWaitDays} dia(s)
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
};
