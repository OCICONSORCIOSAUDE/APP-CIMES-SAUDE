import React, { useMemo, useState } from 'react';
import {
  CartesianGrid,
  Cell,
  ErrorBar,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import {
  Activity,
  AlertTriangle,
  Building2,
  ChevronDown,
  ChevronUp,
  MessageSquareWarning,
  Settings2,
} from 'lucide-react';
import { CimesState, ReminderAlertCode } from '../../types/cimes';
import {
  computeLaudoDeliveryDispersion,
  LaudoClinicDispersionStat,
  LaudoDispersionPoint,
  LaudoDispersionZone,
} from '../../utils/cimesUtils';

interface LaudoDeliveryScatterChartProps {
  state: CimesState;
  onWhatsAppClinic: (id: string, stageCode?: ReminderAlertCode) => void;
  onOpenClinicPortal: (cnes: string, journeyId?: string) => void;
  onOpenFull360: (id: string) => void;
  onOpenReminderConfig: () => void;
}

const ZONE_COLOR: Record<LaudoDispersionZone, string> = {
  NOMINAL: '#16A34A',
  APROXIMACAO_VERMELHA: '#D97706',
  ZONA_VERMELHA: '#DC2626',
};

const ZONE_LABEL: Record<LaudoDispersionZone, string> = {
  NOMINAL: 'Dentro da meta',
  APROXIMACAO_VERMELHA: 'Aproximação da zona vermelha',
  ZONA_VERMELHA: 'Zona vermelha (crítico)',
};

function formatDateBR(iso?: string): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return '-';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

interface ClinicMeanMarkerDatum {
  isClinicMean: true;
  cnes: string;
  clinicName: string;
  clinicShortName: string;
  xPosition: number;
  deliveryDays: number;
  stdDevDays: number;
  minDays: number;
  maxDays: number;
  sampleSize: number;
  upperSigmaDays: number;
  zone: LaudoDispersionZone;
}

type ScatterTooltipPayloadItem = {
  payload?: LaudoDispersionPoint | ClinicMeanMarkerDatum;
};

interface CustomTooltipProps {
  active?: boolean;
  payload?: ScatterTooltipPayloadItem[];
  redZoneDays: number;
}

const DispersionTooltip: React.FC<CustomTooltipProps> = ({ active, payload, redZoneDays }) => {
  if (!active || !payload || payload.length === 0) return null;
  const raw = payload[0]?.payload;
  if (!raw) return null;

  if ('isClinicMean' in raw && raw.isClinicMean) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg shadow-md p-3 text-xs max-w-xs space-y-1">
        <div className="font-bold text-navy-900">{raw.clinicName}</div>
        <div className="text-[11px] text-slate-500 font-mono tabular-nums">
          CNES {raw.cnes} · {raw.sampleSize} amostra(s)
        </div>
        <div className="pt-1 border-t border-slate-100 space-y-0.5 font-mono tabular-nums text-[11px]">
          <div className="text-slate-800">
            Média (μ): <strong>{raw.deliveryDays.toFixed(1)}d</strong> · Desvio Padrão (σ):{' '}
            <strong>±{raw.stdDevDays.toFixed(2)}d</strong>
          </div>
          <div className="text-slate-700">
            Faixa μ + 1σ: <strong>{raw.upperSigmaDays.toFixed(1)}d</strong> (Limite vermelho:{' '}
            {redZoneDays}d)
          </div>
          <div className="text-slate-600">
            Amplitude: {raw.minDays}d – {raw.maxDays}d
          </div>
        </div>
        <div
          className={`text-[11px] font-semibold pt-0.5 ${
            raw.zone === 'ZONA_VERMELHA'
              ? 'text-rose-700'
              : raw.zone === 'APROXIMACAO_VERMELHA'
              ? 'text-amber-700'
              : 'text-emerald-700'
          }`}
        >
          {ZONE_LABEL[raw.zone]}
        </div>
      </div>
    );
  }

  const pt = raw as LaudoDispersionPoint;
  return (
    <div className="bg-white border border-slate-200 rounded-lg shadow-md p-3 text-xs max-w-xs space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono font-bold text-navy-900">{pt.journeyId}</span>
        <span className="font-mono text-[11px] font-bold tabular-nums text-slate-800">
          {pt.deliveryDays} dia(s)
        </span>
      </div>
      <div className="font-semibold text-slate-900">{pt.paciente}</div>
      <div className="text-[11px] text-slate-600">
        {pt.clinicName} · {pt.municipio}/MG
      </div>
      <div className="pt-1 border-t border-slate-100 text-[11px] text-slate-700 font-mono tabular-nums space-y-0.5">
        <div>
          Atendimento: {formatDateBR(pt.dataAgendada)} →{' '}
          {pt.laudoEntregue ? `PDF em ${formatDateBR(pt.laudoData)}` : 'PDF ainda em aberto'}
        </div>
        <div>
          Desvio da média da clínica:{' '}
          <strong>
            {pt.deviationFromClinicMean >= 0 ? '+' : ''}
            {pt.deviationFromClinicMean.toFixed(1)}d
          </strong>
        </div>
      </div>
      <div
        className={`text-[11px] font-semibold pt-0.5 ${
          pt.zone === 'ZONA_VERMELHA'
            ? 'text-rose-700'
            : pt.zone === 'APROXIMACAO_VERMELHA'
            ? 'text-amber-700'
            : 'text-emerald-700'
        }`}
      >
        {ZONE_LABEL[pt.zone]}
        {!pt.laudoEntregue && ' · Aguardando upload'}
      </div>
    </div>
  );
};

export const LaudoDeliveryScatterChart: React.FC<LaudoDeliveryScatterChartProps> = ({
  state,
  onWhatsAppClinic,
  onOpenClinicPortal,
  onOpenFull360,
  onOpenReminderConfig,
}) => {
  const [expanded, setExpanded] = useState(true);
  const [mode, setMode] = useState<'ALL' | 'DELIVERED' | 'OPEN'>('ALL');
  const [showErrorBars, setShowErrorBars] = useState(true);

  const dispersion = useMemo(
    () => computeLaudoDeliveryDispersion(state, { mode }),
    [state, mode]
  );

  const clinicMeanSeries: ClinicMeanMarkerDatum[] = useMemo(
    () =>
      dispersion.byClinic.map((c) => ({
        isClinicMean: true,
        cnes: c.cnes,
        clinicName: c.clinicName,
        clinicShortName: c.clinicShortName,
        xPosition: c.clinicIndex,
        deliveryDays: c.meanDays,
        stdDevDays: c.stdDevDays,
        minDays: c.minDays,
        maxDays: c.maxDays,
        sampleSize: c.sampleSize,
        upperSigmaDays: c.upperSigmaDays,
        zone: c.zone,
      })),
    [dispersion.byClinic]
  );

  const xTicks = useMemo(
    () => dispersion.byClinic.map((c) => c.clinicIndex),
    [dispersion.byClinic]
  );

  const clinicLabelByIndex = useMemo(() => {
    const map = new Map<number, string>();
    dispersion.byClinic.forEach((c) => map.set(c.clinicIndex, c.clinicShortName));
    return map;
  }, [dispersion.byClinic]);

  const xDomainMax = Math.max(2, dispersion.byClinic.length + 0.6);

  const handlePointClick = (entry: LaudoDispersionPoint) => {
    if (entry?.journeyId) {
      onOpenFull360(entry.journeyId);
    }
  };

  const renderZoneText = (clinic: LaudoClinicDispersionStat) => {
    if (clinic.zone === 'ZONA_VERMELHA') {
      return (
        <span className="text-[11px] font-bold text-rose-700 inline-flex items-center gap-1">
          <AlertTriangle className="w-3 h-3 shrink-0" />
          Zona Vermelha
        </span>
      );
    }
    if (clinic.zone === 'APROXIMACAO_VERMELHA') {
      return (
        <span className="text-[11px] font-bold text-amber-700">
          Próxima da Zona Vermelha
        </span>
      );
    }
    return <span className="text-[11px] font-semibold text-emerald-700">Dentro da Meta</span>;
  };

  return (
    <section
      aria-label="Dispersão de Tempo de Entrega de Laudo por Clínica"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      {/* Header */}
      <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-0.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500">
            <Activity className="w-3.5 h-3.5 text-navy-900 shrink-0" />
            <span>Controle Estatístico Lean (Recharts)</span>
            <span aria-hidden="true">·</span>
            <span>Atendimento → Entrega do Laudo PDF</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-rose-700 font-semibold">
              Zona Vermelha ≥ {dispersion.redZoneDays}d
            </span>
          </div>
          <h2 className="text-base font-bold text-navy-900 tracking-tight">
            Dispersão de Tempo de Entrega de Laudo & Desvio Padrão (σ) por Clínica
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Segmented Mode Filter */}
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs">
            {[
              { id: 'ALL' as const, label: `Todos (${dispersion.deliveredPointsCount + dispersion.openPostExamPointsCount})` },
              { id: 'DELIVERED' as const, label: `PDF Entregue (${dispersion.deliveredPointsCount})` },
              { id: 'OPEN' as const, label: `Pós-Exame Aberto (${dispersion.openPostExamPointsCount})` },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMode(opt.id)}
                className={`px-2.5 py-1 rounded-md font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  mode === opt.id
                    ? 'bg-white text-navy-900 shadow-xs'
                    : 'text-slate-600 hover:text-navy-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowErrorBars((v) => !v)}
            className={`px-3 py-1.5 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
              showErrorBars
                ? 'border-navy-900 bg-navy-900 text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            Barras μ ± σ
          </button>

          <button
            type="button"
            onClick={onOpenReminderConfig}
            title="Ajustar limiares de atenção e zona vermelha na régua SLA"
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Settings2 className="w-3.5 h-3.5 text-sky-700" />
            Limiares
          </button>

          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {expanded ? (
              <>
                <ChevronUp className="w-3.5 h-3.5" />
                Recolher
              </>
            ) : (
              <>
                <ChevronDown className="w-3.5 h-3.5" />
                Expandir
              </>
            )}
          </button>
        </div>
      </div>

      {/* 4-Column Statistical Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 border-b border-slate-200">
        <div className="p-4 space-y-0.5">
          <div className="text-xs font-medium text-slate-500">Média da Rede (μ)</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-navy-900">
            {dispersion.globalMeanDays.toFixed(1)}d
          </div>
          <div className="text-[11px] text-slate-500 font-mono tabular-nums">
            {dispersion.totalPoints} atendimento(s) avaliado(s)
          </div>
        </div>

        <div className="p-4 space-y-0.5">
          <div className="text-xs font-medium text-slate-500">Desvio Padrão Global (σ)</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-navy-900">
            ±{dispersion.globalStdDevDays.toFixed(2)}d
          </div>
          <div className="text-[11px] text-slate-500 font-mono tabular-nums">
            Teto estatístico μ + 1σ: <strong className="text-slate-800">{dispersion.globalUpperSigmaDays.toFixed(1)}d</strong>
          </div>
        </div>

        <div className="p-4 space-y-0.5">
          <div className="text-xs font-medium text-slate-500">
            Clínicas Próximas / na Zona Vermelha
          </div>
          <div
            className={`text-2xl font-bold font-mono tabular-nums ${
              dispersion.clinicsInOrNearRedZoneCount > 0 ? 'text-rose-700' : 'text-emerald-700'
            }`}
          >
            {dispersion.clinicsInOrNearRedZoneCount}/{dispersion.byClinic.length}
          </div>
          <div className="text-[11px] text-slate-500 font-mono tabular-nums">
            Atenção ≥ {dispersion.warningThresholdDays}d · Vermelha ≥ {dispersion.redZoneDays}d
          </div>
        </div>

        <div className="p-4 space-y-0.5">
          <div className="text-xs font-medium text-slate-500">
            Laudos em Zona de Risco
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-amber-700">
            {dispersion.redZonePointsCount + dispersion.approachingRedZonePointsCount}
          </div>
          <div className="text-[11px] text-slate-500 font-mono tabular-nums">
            <strong className="text-rose-700">{dispersion.redZonePointsCount} críticos</strong> ·{' '}
            <strong className="text-amber-700">
              {dispersion.approachingRedZonePointsCount} em aproximação
            </strong>
          </div>
        </div>
      </div>

      {expanded && (
        <div className="divide-y divide-slate-200">
          {dispersion.totalPoints === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 space-y-1">
              <div className="font-semibold text-navy-900">
                Sem amostras de atendimento → entrega de laudo para o filtro selecionado.
              </div>
              <p>
                Altere o filtro acima para &ldquo;Todos&rdquo; ou aguarde o registro de exames realizados e
                laudos protocolados.
              </p>
            </div>
          ) : (
            <>
              {/* Scatter Chart Canvas */}
              <div className="p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-medium">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 inline-block" />
                      Nominal (&lt;{dispersion.warningThresholdDays}d)
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-amber-600 inline-block" />
                      Aproximação Zona Vermelha ({dispersion.warningThresholdDays}d–
                      {dispersion.redZoneDays - 1}d)
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-rose-600 inline-block" />
                      Zona Vermelha (≥{dispersion.redZoneDays}d)
                    </span>
                    {showErrorBars && (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rotate-45 bg-slate-900 inline-block" />
                        Média ± 1 Desvio Padrão (μ ± σ)
                      </span>
                    )}
                  </div>
                  <span className="text-slate-500">
                    Clique em qualquer ponto para abrir a Ficha 360° do protocolo
                  </span>
                </div>

                <div className="w-full h-[330px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <ScatterChart margin={{ top: 18, right: 28, bottom: 24, left: 8 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />

                      {/* Amber Warning Band: Approaching Red Zone */}
                      <ReferenceArea
                        y1={dispersion.warningThresholdDays}
                        y2={dispersion.redZoneDays}
                        fill="#FEF3C7"
                        fillOpacity={0.55}
                      />

                      {/* Crimson Red Zone Band */}
                      <ReferenceArea
                        y1={dispersion.redZoneDays}
                        y2={dispersion.yAxisMaxDays}
                        fill="#FEE2E2"
                        fillOpacity={0.65}
                      />

                      <XAxis
                        type="number"
                        dataKey="xPosition"
                        domain={[0.4, xDomainMax]}
                        ticks={xTicks}
                        tickFormatter={(val: number) => clinicLabelByIndex.get(val) || ''}
                        tick={{ fontSize: 11, fill: '#334155', fontWeight: 600 }}
                        axisLine={{ stroke: '#CBD5E1' }}
                        tickLine={{ stroke: '#CBD5E1' }}
                      />
                      <YAxis
                        type="number"
                        dataKey="deliveryDays"
                        domain={[0, dispersion.yAxisMaxDays]}
                        allowDecimals={false}
                        unit="d"
                        tick={{ fontSize: 11, fill: '#475569' }}
                        axisLine={{ stroke: '#CBD5E1' }}
                        tickLine={{ stroke: '#CBD5E1' }}
                        label={{
                          value: 'Dias (Atendimento → PDF)',
                          angle: -90,
                          position: 'insideLeft',
                          offset: 12,
                          style: { fontSize: 11, fill: '#64748B', fontWeight: 600 },
                        }}
                      />
                      <ZAxis range={[90, 90]} />

                      <Tooltip
                        cursor={{ strokeDasharray: '3 3', stroke: '#94A3B8' }}
                        content={<DispersionTooltip redZoneDays={dispersion.redZoneDays} />}
                      />

                      {/* Network Mean Reference Line */}
                      <ReferenceLine
                        y={dispersion.globalMeanDays}
                        stroke="#0F766E"
                        strokeDasharray="4 4"
                        strokeWidth={1.5}
                        label={{
                          value: `Média μ ${dispersion.globalMeanDays.toFixed(1)}d`,
                          position: 'insideTopRight',
                          fill: '#0F766E',
                          fontSize: 10,
                          fontWeight: 700,
                        }}
                      />

                      {/* Red Zone Cutoff Reference Line */}
                      <ReferenceLine
                        y={dispersion.redZoneDays}
                        stroke="#DC2626"
                        strokeDasharray="6 3"
                        strokeWidth={2}
                        label={{
                          value: `Zona Vermelha (${dispersion.redZoneDays}d)`,
                          position: 'insideTopLeft',
                          fill: '#B91C1C',
                          fontSize: 10,
                          fontWeight: 700,
                        }}
                      />

                      {/* Individual Protocols Scatter */}
                      <Scatter
                        name="Protocolos"
                        data={dispersion.points}
                        onClick={(node) => {
                          if (node && typeof node === 'object' && 'payload' in node) {
                            handlePointClick((node as { payload: LaudoDispersionPoint }).payload);
                          } else {
                            handlePointClick(node as unknown as LaudoDispersionPoint);
                          }
                        }}
                        className="cursor-pointer"
                      >
                        {dispersion.points.map((pt) => (
                          <Cell
                            key={pt.journeyId}
                            fill={ZONE_COLOR[pt.zone]}
                            stroke={pt.laudoEntregue ? '#FFFFFF' : '#0F172A'}
                            strokeWidth={pt.laudoEntregue ? 1.5 : 2.2}
                            fillOpacity={pt.laudoEntregue ? 0.92 : 0.78}
                          />
                        ))}
                      </Scatter>

                      {/* Per-Clinic Mean ± Standard Deviation Error Bars */}
                      {showErrorBars && (
                        <Scatter
                          name="Média ± Desvio Padrão (σ)"
                          data={clinicMeanSeries}
                          fill="#0F172A"
                          shape="diamond"
                        >
                          <ErrorBar
                            dataKey="stdDevDays"
                            width={10}
                            strokeWidth={2}
                            stroke="#0F172A"
                            direction="y"
                          />
                        </Scatter>
                      )}
                    </ScatterChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Per-Clinic Statistical Dispersion Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                      <th className="py-2.5 px-4">Clínica Credenciada (CNES)</th>
                      <th className="py-2.5 px-4 text-right">Amostras</th>
                      <th className="py-2.5 px-4 text-right">Média (μ)</th>
                      <th className="py-2.5 px-4 text-right">Desvio Padrão (σ)</th>
                      <th className="py-2.5 px-4 text-right">Teto μ + 1σ / Máx.</th>
                      <th className="py-2.5 px-4">Proximidade da Zona Vermelha</th>
                      <th className="py-2.5 px-4 text-right">Ação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {dispersion.byClinic.map((clinic) => (
                      <tr
                        key={clinic.cnes}
                        className={
                          clinic.zone === 'ZONA_VERMELHA'
                            ? 'bg-rose-50/40 hover:bg-rose-50/60'
                            : clinic.zone === 'APROXIMACAO_VERMELHA'
                            ? 'bg-amber-50/30 hover:bg-amber-50/50'
                            : 'hover:bg-slate-50/80'
                        }
                      >
                        <td className="py-3 px-4">
                          <div className="font-semibold text-navy-900">{clinic.clinicName}</div>
                          <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                            CNES {clinic.cnes} · {clinic.municipio}/MG
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                          {clinic.sampleSize}
                          <div className="text-[10px] text-slate-500">
                            {clinic.deliveredCount} PDF · {clinic.openCount} aberto(s)
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-bold tabular-nums text-navy-900">
                          {clinic.meanDays.toFixed(1)}d
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums text-slate-800">
                          ±{clinic.stdDevDays.toFixed(2)}d
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums">
                          <span
                            className={`font-bold ${
                              clinic.zone === 'ZONA_VERMELHA'
                                ? 'text-rose-700'
                                : clinic.zone === 'APROXIMACAO_VERMELHA'
                                ? 'text-amber-700'
                                : 'text-emerald-700'
                            }`}
                          >
                            {clinic.upperSigmaDays.toFixed(1)}d
                          </span>
                          <span className="text-slate-400 mx-1">/</span>
                          <span className="text-slate-600">{clinic.maxDays}d</span>
                        </td>
                        <td className="py-3 px-4">
                          <div>{renderZoneText(clinic)}</div>
                          <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                            {clinic.distanceToRedZoneDays <= 0
                              ? `Ultrapassa limite (${dispersion.redZoneDays}d) em ${Math.abs(clinic.distanceToRedZoneDays).toFixed(1)}d`
                              : `Margem de ${clinic.distanceToRedZoneDays.toFixed(1)}d até a zona vermelha`}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {clinic.zone !== 'NOMINAL' && (
                              <button
                                type="button"
                                onClick={() =>
                                  onWhatsAppClinic(clinic.highestRiskJourneyId, 'LAUDO_CRITICO')
                                }
                                className="px-2.5 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                <MessageSquareWarning className="w-3 h-3" />
                                Cobrar Laudo
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                onOpenClinicPortal(clinic.cnes, clinic.highestRiskJourneyId)
                              }
                              className="px-2.5 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              <Building2 className="w-3 h-3" />
                              Portal Clínica
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
};
