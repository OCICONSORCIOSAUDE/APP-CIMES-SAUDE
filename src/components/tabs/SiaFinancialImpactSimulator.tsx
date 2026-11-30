import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  MessageSquareWarning,
  RotateCcw,
} from 'lucide-react';
import { CimesState, ReminderAlertCode } from '../../types/cimes';
import {
  formatBRL,
  getDefaultSiaClosingDate,
  simulateSiaClosingFinancialImpact,
} from '../../utils/cimesUtils';

interface SiaFinancialImpactSimulatorProps {
  state: CimesState;
  competencia: string;
  taxaAdm: number;
  onWhatsAppClinic?: (journeyId: string, stageCode?: ReminderAlertCode) => void;
  onOpenRaioX?: (journeyId: string) => void;
}

function addDaysFromToday(days: number): string {
  const now = new Date();
  const ms = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) + days * 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}

function formatDateBR(iso?: string): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return '-';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

export const SiaFinancialImpactSimulator: React.FC<SiaFinancialImpactSimulatorProps> = ({
  state,
  competencia,
  taxaAdm,
  onWhatsAppClinic,
  onOpenRaioX,
}) => {
  const [expanded, setExpanded] = useState(true);
  const [closingDateIso, setClosingDateIso] = useState<string>(() =>
    getDefaultSiaClosingDate(competencia)
  );
  const [resolvedIds, setResolvedIds] = useState<string[]>([]);
  const [selectedCnesFilter, setSelectedCnesFilter] = useState<string>('ALL');

  // Atualiza data de fechamento sugerida quando a competência AAAAMM muda
  useEffect(() => {
    setClosingDateIso(getDefaultSiaClosingDate(competencia));
  }, [competencia]);

  // Limpa IDs simulados que eventualmente já tiveram o laudo entregue de verdade
  useEffect(() => {
    const stillPending = new Set(
      state.jornadas.filter((j) => !j.laudoEntregue).map((j) => j.id)
    );
    setResolvedIds((prev) => {
      const next = prev.filter((id) => stillPending.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [state.jornadas]);

  const sim = useMemo(
    () =>
      simulateSiaClosingFinancialImpact(state, {
        closingDateIso,
        taxaAdmPct: taxaAdm,
        resolvedIds,
      }),
    [state, closingDateIso, taxaAdm, resolvedIds]
  );

  const resolutionRatePct =
    sim.totalPendentesLaudoCount > 0
      ? Math.round((sim.resolvedSimulatedCount / sim.totalPendentesLaudoCount) * 100)
      : 100;

  const applyResolutionRate = (targetPct: number) => {
    const clamped = Math.max(0, Math.min(100, targetPct));
    const countToResolve = Math.round((sim.items.length * clamped) / 100);
    // Prioriza os itens mais críticos (Perda Definitiva + maior valor bruto — já ordenados em sim.items)
    const nextResolved = sim.items.slice(0, countToResolve).map((item) => item.journeyId);
    setResolvedIds(nextResolved);
  };

  const toggleItemSimulatedResolved = (journeyId: string) => {
    setResolvedIds((prev) =>
      prev.includes(journeyId) ? prev.filter((id) => id !== journeyId) : [...prev, journeyId]
    );
  };

  const filteredItems =
    selectedCnesFilter === 'ALL'
      ? sim.items
      : sim.items.filter((item) => item.cnes === selectedCnesFilter);

  const totalBase = Math.max(sim.totalCompetenciaBruto, 1);
  const pctApto = Math.min(100, (sim.totalJaFaturadoOuAptoBruto / totalBase) * 100);
  const pctRecuperado = Math.min(100 - pctApto, (sim.recoveredBruto / totalBase) * 100);
  const pctRetencao = Math.min(
    100 - pctApto - pctRecuperado,
    (sim.projectedDeferredCashBruto / totalBase) * 100
  );
  const pctPerdaDef = Math.max(0, 100 - pctApto - pctRecuperado - pctRetencao);

  const countdownLabel =
    sim.daysUntilClosing > 0
      ? `Faltam ${sim.daysUntilClosing} dia(s) para o fechamento SIA`
      : sim.daysUntilClosing === 0
      ? 'Fechamento do arquivo magnético SIA é hoje'
      : `Data de fechamento encerrada há ${Math.abs(sim.daysUntilClosing)} dia(s)`;

  return (
    <section
      aria-label="Simulador de Impacto Financeiro do Fechamento SIA"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      {/* Header Bar */}
      <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-4 border-b border-slate-200">
        <div className="space-y-0.5 min-w-0">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
            <Calculator className="w-3.5 h-3.5 text-navy-900 shrink-0" />
            <span>Simulador de Impacto Financeiro</span>
            <span aria-hidden="true">·</span>
            <span>Competência {competencia || '—'}</span>
            <span aria-hidden="true">·</span>
            <span
              className={
                sim.daysUntilClosing <= 2
                  ? 'text-rose-700 font-semibold'
                  : 'text-slate-600'
              }
            >
              {countdownLabel}
            </span>
          </div>
          <h2 className="text-base font-bold text-navy-900 tracking-tight">
            Projeção de Prejuízo por Pendência de Laudos no Fechamento SIA (.TXT)
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-2 text-xs text-slate-600 font-medium">
            <CalendarClock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            <span className="whitespace-nowrap">Fechamento SIA:</span>
            <input
              type="date"
              value={closingDateIso}
              onChange={(e) => {
                if (e.target.value) setClosingDateIso(e.target.value);
              }}
              aria-label="Data de fechamento do arquivo magnético SIA"
              className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-mono font-semibold text-navy-900 tabular-nums bg-white"
            />
          </label>
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {expanded ? (
              <>
                <ChevronUp className="w-3.5 h-3.5" />
                Recolher
              </>
            ) : (
              <>
                <ChevronDown className="w-3.5 h-3.5" />
                Expandir Simulador
              </>
            )}
          </button>
        </div>
      </div>

      {/* Empty State: Zero Pending Laudos */}
      {sim.totalPendentesLaudoCount === 0 ? (
        <div className="px-5 py-6 flex flex-wrap items-center justify-between gap-4 bg-emerald-50/40">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-bold text-emerald-900">
                R$ 0,00 em risco por pendência de laudo para o fechamento SIA ({formatDateBR(sim.closingDateIso)})
              </div>
              <p className="text-xs text-emerald-800 mt-0.5">
                Todas as {sim.totalJaFaturadoOuAptoCount} jornada(s) OCI da base ({formatBRL(sim.totalCompetenciaBruto)})
                já possuem laudo clínico PDF protocolado e estão aptas à geração do arquivo magnético SIA (.TXT).
              </p>
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* 4-Column Financial Impact KPI Strip (Always visible even when collapsed) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 border-b border-slate-200">
            {/* KPI 1: Prejuízo Projetado Total */}
            <div className="p-4 space-y-1">
              <div className="text-xs font-medium text-slate-500">
                Prejuízo Projetado no Fechamento
              </div>
              <div
                className={`text-2xl font-bold font-mono tabular-nums tracking-tight ${
                  sim.projectedTotalLossBruto > 0 ? 'text-rose-700' : 'text-emerald-700'
                }`}
              >
                {formatBRL(sim.projectedTotalLossBruto)}
              </div>
              <div className="text-[11px] text-slate-600 tabular-nums">
                {sim.unresolvedCount} de {sim.totalPendentesLaudoCount} laudo(s) sem entrega ·{' '}
                <span className="font-semibold text-navy-900">{sim.riskShareOfBillingPct}%</span> do
                faturamento
              </div>
            </div>

            {/* KPI 2: Perda Definitiva vs Retenção de Caixa */}
            <div className="p-4 space-y-1">
              <div className="text-xs font-medium text-slate-500">
                Perda Definitiva (Venc. 30d/60d)
              </div>
              <div
                className={`text-2xl font-bold font-mono tabular-nums tracking-tight ${
                  sim.projectedDefinitiveLossBruto > 0 ? 'text-rose-700' : 'text-slate-900'
                }`}
              >
                {formatBRL(sim.projectedDefinitiveLossBruto)}
              </div>
              <div className="text-[11px] text-slate-600 tabular-nums">
                {sim.projectedDefinitiveLossCount} glosa(s) irreversível(is) · Retenção:{' '}
                <span className="font-mono font-semibold text-amber-700">
                  {formatBRL(sim.projectedDeferredCashBruto)}
                </span>{' '}
                ({sim.projectedDeferredCashCount})
              </div>
            </div>

            {/* KPI 3: Impacto na Taxa Adm & Repasse Federal */}
            <div className="p-4 space-y-1">
              <div className="text-xs font-medium text-slate-500">
                Perda de Taxa Adm. CIMES ({sim.taxaAdmPct}%)
              </div>
              <div className="text-2xl font-bold font-mono tabular-nums tracking-tight text-amber-700">
                {formatBRL(sim.projectedTaxaAdmLoss)}
              </div>
              <div className="text-[11px] text-slate-600 tabular-nums">
                FNS SIGTAP:{' '}
                <span className="font-mono font-semibold text-slate-800">
                  {formatBRL(sim.projectedSigtapFederalLoss)}
                </span>{' '}
                · Compl.:{' '}
                <span className="font-mono font-semibold text-slate-800">
                  {formatBRL(sim.projectedComplementoLoss)}
                </span>
              </div>
            </div>

            {/* KPI 4: Receita Recuperada na Simulação */}
            <div className="p-4 space-y-1">
              <div className="text-xs font-medium text-slate-500">
                Receita Salva na Simulação ({resolutionRatePct}%)
              </div>
              <div className="text-2xl font-bold font-mono tabular-nums tracking-tight text-emerald-700">
                {formatBRL(sim.recoveredBruto)}
              </div>
              <div className="text-[11px] text-slate-600 tabular-nums">
                {sim.resolvedSimulatedCount} laudo(s) resolvido(s) · Parcela 70% bloqueada:{' '}
                <span className="font-mono font-semibold text-slate-800">
                  {formatBRL(sim.projectedParcela70Blocked)}
                </span>
              </div>
            </div>
          </div>

          {expanded && (
            <div className="divide-y divide-slate-200">
              {/* Interactive Scenario Controls + Stacked Bar */}
              <div className="p-5 bg-slate-50/60 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  {/* Date Quick Presets */}
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-slate-700">Atalhos de Fechamento:</span>
                    <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                      {[
                        { label: 'Hoje + 3d', date: addDaysFromToday(3) },
                        { label: 'Hoje + 5d', date: addDaysFromToday(5) },
                        { label: 'Dia 05 SIA', date: getDefaultSiaClosingDate(competencia) },
                        { label: 'Hoje + 15d', date: addDaysFromToday(15) },
                      ].map((preset) => {
                        const active = closingDateIso === preset.date;
                        return (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() => setClosingDateIso(preset.date)}
                            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                              active
                                ? 'bg-white text-navy-900 shadow-sm font-semibold'
                                : 'text-slate-600 hover:text-navy-900'
                            }`}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Resolution Rate Quick Scenarios */}
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-slate-700">Cenário de Resolução:</span>
                    <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                      {[
                        { label: '0% (Pior Caso)', pct: 0 },
                        { label: '50% Parcial', pct: 50 },
                        { label: '80% Meta', pct: 80 },
                        { label: '100% Salvo', pct: 100 },
                      ].map((sc) => {
                        const active = resolutionRatePct === sc.pct;
                        return (
                          <button
                            key={sc.label}
                            type="button"
                            onClick={() => applyResolutionRate(sc.pct)}
                            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                              active
                                ? 'bg-white text-navy-900 shadow-sm font-semibold'
                                : 'text-slate-600 hover:text-navy-900'
                            }`}
                          >
                            {sc.label}
                          </button>
                        );
                      })}
                    </div>
                    {resolvedIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setResolvedIds([])}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Zerar
                      </button>
                    )}
                  </div>
                </div>

                {/* Slider + Composição do Faturamento da Competência */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-center">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <label htmlFor="sia-resolution-slider" className="font-semibold text-navy-900">
                        Taxa simulada de laudos entregues até {formatDateBR(sim.closingDateIso)}
                      </label>
                      <span className="font-mono font-bold text-teal-800 tabular-nums">
                        {resolutionRatePct}% ({sim.resolvedSimulatedCount}/{sim.totalPendentesLaudoCount}{' '}
                        protocolos)
                      </span>
                    </div>
                    <input
                      id="sia-resolution-slider"
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={resolutionRatePct}
                      onChange={(e) => applyResolutionRate(Number(e.target.value))}
                      className="w-full accent-teal-700 cursor-pointer"
                    />
                    <div className="text-[11px] text-slate-500">
                      Arraste o controle ou marque protocolos específicos abaixo para simular o resgate
                      prioritário de receitas antes do corte magnético SIA.
                    </div>
                  </div>

                  {/* Proportional Billing Composition Bar */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-navy-900">
                        Composição da Carteira OCI ({formatBRL(sim.totalCompetenciaBruto)})
                      </span>
                      <span className="text-[11px] text-slate-500 font-mono tabular-nums">
                        Aptas: {sim.totalJaFaturadoOuAptoCount} · Pendentes: {sim.totalPendentesLaudoCount}
                      </span>
                    </div>
                    <div
                      className="h-3 w-full rounded-md bg-slate-200 overflow-hidden flex"
                      role="img"
                      aria-label="Distribuição financeira entre faturamento apto, recuperado na simulação, retenção de caixa e perda definitiva"
                    >
                      {pctApto > 0 && (
                        <div
                          style={{ width: `${pctApto}%` }}
                          className="bg-emerald-600 h-full transition-opacity"
                          title={`Apto / Faturado: ${formatBRL(sim.totalJaFaturadoOuAptoBruto)}`}
                        />
                      )}
                      {pctRecuperado > 0 && (
                        <div
                          style={{ width: `${pctRecuperado}%` }}
                          className="bg-teal-500 h-full transition-opacity"
                          title={`Salvo na Simulação: ${formatBRL(sim.recoveredBruto)}`}
                        />
                      )}
                      {pctRetencao > 0 && (
                        <div
                          style={{ width: `${pctRetencao}%` }}
                          className="bg-amber-500 h-full transition-opacity"
                          title={`Retenção de Caixa (Próx. Comp.): ${formatBRL(sim.projectedDeferredCashBruto)}`}
                        />
                      )}
                      {pctPerdaDef > 0 && (
                        <div
                          style={{ width: `${pctPerdaDef}%` }}
                          className="bg-rose-600 h-full transition-opacity"
                          title={`Perda Definitiva (Vencimento 30d/60d): ${formatBRL(sim.projectedDefinitiveLossBruto)}`}
                        />
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600 font-mono tabular-nums">
                      <span>
                        <strong className="text-emerald-700">Apto:</strong>{' '}
                        {formatBRL(sim.totalJaFaturadoOuAptoBruto)}
                      </span>
                      <span>
                        <strong className="text-teal-700">Salvo:</strong>{' '}
                        {formatBRL(sim.recoveredBruto)}
                      </span>
                      <span>
                        <strong className="text-amber-700">Retenção:</strong>{' '}
                        {formatBRL(sim.projectedDeferredCashBruto)}
                      </span>
                      <span>
                        <strong className="text-rose-700">Perda Def.:</strong>{' '}
                        {formatBRL(sim.projectedDefinitiveLossBruto)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Provider Risk Filter Bar */}
              {sim.byProvider.length > 0 && (
                <div className="px-5 py-3.5 bg-white flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs font-semibold text-navy-900">
                    Concentração de Risco por Credenciado CNES
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSelectedCnesFilter('ALL')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        selectedCnesFilter === 'ALL'
                          ? 'bg-navy-900 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      Todos ({sim.totalPendentesLaudoCount})
                    </button>
                    {sim.byProvider.map((prov) => {
                      const active = selectedCnesFilter === prov.cnes;
                      return (
                        <button
                          key={prov.cnes}
                          type="button"
                          onClick={() => setSelectedCnesFilter(prov.cnes)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                            active
                              ? 'bg-navy-900 text-white'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                          }`}
                        >
                          {prov.prestadorNome.slice(0, 26)} · {formatBRL(prov.valorBrutoEmRisco)} (
                          {prov.pendentesNaoResolvidos}/{prov.totalPendentes})
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Pending Laudos Risk Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                      <th className="py-2.5 px-4 w-10">Simular</th>
                      <th className="py-2.5 px-4">Protocolo & Beneficiário</th>
                      <th className="py-2.5 px-4">Credenciado & Oferta OCI</th>
                      <th className="py-2.5 px-4">Vencimento OCI vs. Corte SIA</th>
                      <th className="py-2.5 px-4 text-right">Impacto Financeiro (Bruto / Taxa)</th>
                      <th className="py-2.5 px-4 text-right">Ação Anti-Perda</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredItems.map((item) => {
                      const isDefinitive = item.classification === 'PERDA_DEFINITIVA';
                      return (
                        <tr
                          key={item.journeyId}
                          className={
                            item.simulatedResolved
                              ? 'bg-emerald-50/40 text-slate-500'
                              : isDefinitive
                              ? 'bg-rose-50/30 hover:bg-rose-50/50'
                              : 'hover:bg-slate-50/80'
                          }
                        >
                          <td className="py-3 px-4 align-middle">
                            <input
                              type="checkbox"
                              checked={item.simulatedResolved}
                              onChange={() => toggleItemSimulatedResolved(item.journeyId)}
                              aria-label={`Simular entrega do laudo do protocolo ${item.journeyId}`}
                              className="w-4 h-4 accent-emerald-700 cursor-pointer"
                            />
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-mono font-bold text-navy-900">
                              {item.journeyId}
                            </div>
                            <div className="font-semibold text-slate-800 mt-0.5">
                              {item.paciente}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {item.municipio}/MG · Agendado {formatDateBR(item.dataAgendada)}
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-semibold text-slate-900">{item.prestadorNome}</div>
                            <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                              CNES {item.cnes} · {item.ociCode} ({item.prazoTotal}d)
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <div
                              className={`text-[11px] font-semibold inline-flex items-center gap-1 ${
                                item.simulatedResolved
                                  ? 'text-emerald-700'
                                  : isDefinitive
                                  ? 'text-rose-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              {item.simulatedResolved ? (
                                <>
                                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                  Simulado como Resolvido (Receita Salva)
                                </>
                              ) : isDefinitive ? (
                                <>
                                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                  Perda Definitiva · Vence em {formatDateBR(item.dataVencimentoOci)}
                                </>
                              ) : (
                                <>
                                  <CalendarClock className="w-3.5 h-3.5 shrink-0" />
                                  Retenção de Caixa · Vence em {formatDateBR(item.dataVencimentoOci)}
                                </>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                              {item.diasAteVencimentoAposFechamento <= 0
                                ? `Excede prazo fatal em ${Math.abs(item.diasAteVencimentoAposFechamento)} dia(s) na data de corte`
                                : `Restarão ${item.diasAteVencimentoAposFechamento} dia(s) após fechamento SIA`}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums">
                            <div
                              className={`font-bold ${
                                item.simulatedResolved
                                  ? 'line-through text-emerald-700'
                                  : isDefinitive
                                  ? 'text-rose-700'
                                  : 'text-amber-800'
                              }`}
                            >
                              {formatBRL(item.valorBruto)}
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              Taxa {sim.taxaAdmPct}%: {formatBRL(item.valorTaxaAdm)} · 70%:{' '}
                              {formatBRL(item.valorParcela70Bloqueada)}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {onWhatsAppClinic && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onWhatsAppClinic(item.journeyId, 'LAUDO_CRITICO')
                                  }
                                  className="px-2.5 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                                >
                                  <MessageSquareWarning className="w-3 h-3" />
                                  Cobrar Laudo
                                </button>
                              )}
                              {onOpenRaioX && (
                                <button
                                  type="button"
                                  onClick={() => onOpenRaioX(item.journeyId)}
                                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                                >
                                  <Eye className="w-3 h-3" />
                                  Raio-X
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
};
