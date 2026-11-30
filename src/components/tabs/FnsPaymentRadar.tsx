import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  MessageSquare,
  Radar,
  Stamp,
} from 'lucide-react';
import {
  FnsPaymentRadarSummary,
  FnsRadarItem,
  formatBRL,
} from '../../utils/cimesUtils';

interface FnsPaymentRadarProps {
  radar: FnsPaymentRadarSummary;
  prazoRegulamentarDias: number;
  onChangePrazoRegulamentarDias: (days: number) => void;
  onQuickReconcileOB: (id: string) => void;
  onOpenRaioX: (id: string) => void;
  onNotifyWhatsAppFinance: (id: string) => void;
  onGenerateTCUPDF: () => void;
}

type RadarFilterTab = 'PENDENTES' | 'AMARELO' | 'TODAS';

function formatIsoToBr(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

export const FnsPaymentRadar: React.FC<FnsPaymentRadarProps> = ({
  radar,
  prazoRegulamentarDias,
  onChangePrazoRegulamentarDias,
  onQuickReconcileOB,
  onOpenRaioX,
  onNotifyWhatsAppFinance,
  onGenerateTCUPDF,
}) => {
  const [filterTab, setFilterTab] = useState<RadarFilterTab>('PENDENTES');

  const visibleItems = useMemo(() => {
    if (filterTab === 'AMARELO') {
      return radar.items.filter(
        (i) => i.radarStatus === 'ALERTA_AMARELO' || i.radarStatus === 'VENCIDO_TCU'
      );
    }
    if (filterTab === 'PENDENTES') {
      return radar.items.filter((i) => i.radarStatus !== 'QUITADA_TCU');
    }
    return radar.items;
  }, [radar.items, filterTab]);

  const renderStatusText = (item: FnsRadarItem) => {
    if (item.radarStatus === 'VENCIDO_TCU') {
      return (
        <span className="text-[11px] font-bold text-rose-700 inline-flex items-center gap-1 tabular-nums">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          Vencido TCU ({Math.abs(item.diasRestantesTcu)}d atraso)
        </span>
      );
    }
    if (item.radarStatus === 'ALERTA_AMARELO') {
      return (
        <span className="text-[11px] font-bold text-amber-900 inline-flex items-center gap-1 tabular-nums">
          <Clock className="w-3.5 h-3.5 text-amber-700 shrink-0" />
          {item.diasRestantesTcu === 0
            ? 'Vence hoje (TCU)'
            : `Alerta Amarelo · ${item.diasRestantesTcu}d p/ TCU`}
        </span>
      );
    }
    if (item.radarStatus === 'QUITADA_TCU') {
      return (
        <span className="text-[11px] font-semibold text-emerald-700 inline-flex items-center gap-1">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          Apta p/ Prestação TCU
        </span>
      );
    }
    return (
      <span className="text-[11px] font-semibold text-slate-600 tabular-nums">
        No prazo · {item.diasRestantesTcu}d restantes
      </span>
    );
  };

  return (
    <section
      aria-label="Radar de Pagamento FNS e Prazos TCU"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      {/* Header */}
      <div className="p-5 border-b border-slate-200 flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Radar className="w-4 h-4 text-amber-600 shrink-0" />
            <h2 className="text-sm font-bold text-navy-900 tracking-tight">
              Radar de Pagamento FNS · Prazos Regulamentares TCU (&lt; {radar.alertaAmareloDias} dias)
            </h2>
          </div>
          <p className="text-xs text-slate-600 max-w-3xl">
            Monitoramento automático das APACs emitidas em relação à janela regulamentar de prestação de
            contas ({prazoRegulamentarDias} dias). APACs a menos de {radar.alertaAmareloDias} dias do prazo
            TCU ficam destacadas em amarelo para liquidação 70/30 e conciliação de Ordem Bancária FNS.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="flex items-center gap-1.5 text-xs text-slate-600">
            <label htmlFor="fns-radar-prazo" className="font-medium whitespace-nowrap">
              Janela TCU:
            </label>
            <select
              id="fns-radar-prazo"
              value={prazoRegulamentarDias}
              onChange={(e) => onChangePrazoRegulamentarDias(Number(e.target.value))}
              className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs font-mono font-semibold text-slate-800 bg-white tabular-nums focus:outline-none focus:border-amber-500"
            >
              <option value={10}>10 dias</option>
              <option value={14}>14 dias</option>
              <option value={15}>15 dias</option>
              <option value={20}>20 dias</option>
              <option value={30}>30 dias</option>
            </select>
          </div>
          <button
            type="button"
            onClick={onGenerateTCUPDF}
            className="px-3 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Stamp className="w-3.5 h-3.5 text-amber-400" />
            Dossiê TCU
          </button>
        </div>
      </div>

      {/* Inline KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 border-b border-slate-200 text-xs">
        <div className={`p-4 ${radar.amareloCount > 0 ? 'bg-amber-50' : 'bg-white'}`}>
          <div className="font-semibold text-amber-900">
            Alerta Amarelo (&lt; {radar.alertaAmareloDias}d p/ TCU)
          </div>
          <div className="mt-1 flex items-baseline gap-2 font-mono tabular-nums">
            <span className="text-xl font-bold text-amber-900">{radar.amareloCount}</span>
            <span className="text-xs font-semibold text-amber-800">
              {formatBRL(radar.amareloValorLiquido)}
            </span>
          </div>
          <div className="text-[11px] text-amber-900/80 mt-0.5">
            Prioridade imediata de baixa 30% / OB FNS
          </div>
        </div>

        <div className={`p-4 ${radar.vencidoCount > 0 ? 'bg-rose-50/70' : 'bg-white'}`}>
          <div className="font-semibold text-rose-800">Prazo TCU Ultrapassado</div>
          <div className="mt-1 flex items-baseline gap-2 font-mono tabular-nums">
            <span className="text-xl font-bold text-rose-800">{radar.vencidoCount}</span>
            <span className="text-xs font-semibold text-rose-700">
              {formatBRL(radar.vencidoValorLiquido)}
            </span>
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            Exige regularização documental urgente
          </div>
        </div>

        <div className="p-4 bg-white">
          <div className="font-semibold text-slate-700">No Prazo (&ge; {radar.alertaAmareloDias}d)</div>
          <div className="mt-1 text-xl font-bold text-navy-900 font-mono tabular-nums">
            {radar.noPrazoCount}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            Em acompanhamento regular no Caixa FNS
          </div>
        </div>

        <div className="p-4 bg-white">
          <div className="font-semibold text-emerald-800">Quitadas &amp; Conciliadas TCU</div>
          <div className="mt-1 text-xl font-bold text-emerald-700 font-mono tabular-nums">
            {radar.quitadaCount}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
            De {radar.totalApacsMonitoradas} APAC(s) monitorada(s)
          </div>
        </div>
      </div>

      {/* Filter Segmented Bar */}
      <div className="px-4 py-2.5 bg-slate-50/70 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="inline-flex items-center p-0.5 bg-slate-200/70 rounded-lg">
          <button
            type="button"
            onClick={() => setFilterTab('PENDENTES')}
            className={`px-3 py-1 rounded-md font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              filterTab === 'PENDENTES'
                ? 'bg-white text-navy-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Pendentes TCU ({radar.amareloCount + radar.vencidoCount + radar.noPrazoCount})
          </button>
          <button
            type="button"
            onClick={() => setFilterTab('AMARELO')}
            className={`px-3 py-1 rounded-md font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              filterTab === 'AMARELO'
                ? 'bg-amber-400 text-amber-950 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Zona Amarela / Crítica ({radar.amareloCount + radar.vencidoCount})
          </button>
          <button
            type="button"
            onClick={() => setFilterTab('TODAS')}
            className={`px-3 py-1 rounded-md font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              filterTab === 'TODAS'
                ? 'bg-white text-navy-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Todas APACs ({radar.totalApacsMonitoradas})
          </button>
        </div>

        <div className="text-[11px] text-slate-500 tabular-nums">
          Critério: destaque amarelo automático quando faltam menos de {radar.alertaAmareloDias} dias para
          encerrar a prestação de contas TCU.
        </div>
      </div>

      {/* Monitored APACs Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
              <th className="py-2.5 px-4">Situação Radar TCU</th>
              <th className="py-2.5 px-4">APAC Série 7 &amp; Beneficiário</th>
              <th className="py-2.5 px-4">Prazo Regulamentar</th>
              <th className="py-2.5 px-4">Pendências de Prestação de Contas</th>
              <th className="py-2.5 px-4 text-right">Saldo Líquido</th>
              <th className="py-2.5 px-4 text-right">Ação Imediata</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200/80">
            {visibleItems.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-8 text-center text-slate-500">
                  {filterTab === 'AMARELO'
                    ? 'Nenhuma APAC na zona amarela (< 5 dias) ou vencida para prestação de contas TCU.'
                    : 'Nenhuma APAC pendente nesta visualização do Radar FNS.'}
                </td>
              </tr>
            ) : (
              visibleItems.map((item) => {
                const rowBg =
                  item.radarStatus === 'ALERTA_AMARELO'
                    ? 'bg-amber-50 hover:bg-amber-100/80'
                    : item.radarStatus === 'VENCIDO_TCU'
                    ? 'bg-rose-50/75 hover:bg-rose-50'
                    : 'bg-white hover:bg-slate-50/80';

                return (
                  <tr key={item.journeyId} className={`transition-colors ${rowBg}`}>
                    <td className="py-3 px-4 align-top">
                      <div>{renderStatusText(item)}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
                        Base: {formatIsoToBr(item.dataBaseIso)}
                      </div>
                    </td>
                    <td className="py-3 px-4 align-top">
                      <div className="font-mono font-bold text-navy-900 tabular-nums">
                        {item.apacNumero}
                      </div>
                      <div className="text-slate-800 font-medium mt-0.5">
                        {item.paciente}{' '}
                        <span className="text-slate-500 font-mono text-[11px]">
                          ({item.journeyId})
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {item.prestadorNome} · {item.municipio}/MG
                      </div>
                    </td>
                    <td className="py-3 px-4 align-top font-mono tabular-nums">
                      <div
                        className={`font-bold ${
                          item.radarStatus === 'ALERTA_AMARELO'
                            ? 'text-amber-900'
                            : item.radarStatus === 'VENCIDO_TCU'
                            ? 'text-rose-700'
                            : 'text-slate-800'
                        }`}
                      >
                        {formatIsoToBr(item.prazoTcuIso)}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Comp. {item.apacCompetencia || '-'}
                      </div>
                    </td>
                    <td className="py-3 px-4 align-top">
                      {item.pendenciasTcu.length === 0 ? (
                        <span className="text-[11px] font-medium text-emerald-700">
                          70% + 30% quitados · OB {item.ordemBancariaFns}
                        </span>
                      ) : (
                        <div className="text-[11px] text-slate-800 leading-relaxed">
                          {item.pendenciasTcu.join(' · ')}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 align-top text-right font-mono tabular-nums">
                      <div className="font-bold text-navy-900">{formatBRL(item.valorLiquido)}</div>
                      {item.valorPendente > 0 && (
                        <div className="text-[11px] font-semibold text-amber-800 mt-0.5">
                          Pendente: {formatBRL(item.valorPendente)}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 align-top text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        {!item.ordemBancariaFns && (
                          <button
                            type="button"
                            onClick={() => onQuickReconcileOB(item.journeyId)}
                            className="px-2.5 py-1.5 rounded-lg border border-amber-400 bg-amber-100 hover:bg-amber-200 text-amber-950 font-semibold text-[11px] whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            Baixar OB FNS
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onOpenRaioX(item.journeyId)}
                          className="px-2.5 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-semibold text-[11px] whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Quitar 70/30
                        </button>
                        <button
                          type="button"
                          onClick={() => onNotifyWhatsAppFinance(item.journeyId)}
                          title="Enviar posição financeira via WhatsApp"
                          className="p-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white shrink-0 cursor-pointer"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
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
    </section>
  );
};
