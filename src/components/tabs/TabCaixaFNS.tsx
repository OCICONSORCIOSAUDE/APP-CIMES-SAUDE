import React, { useMemo, useState } from 'react';
import {
  Clock,
  Download,
  FileCheck2,
  Layers,
  MessageSquare,
  Scale,
  Search,
  Stamp,
  Upload,
} from 'lucide-react';
import { CimesState, JornadaOCI } from '../../types/cimes';
import {
  computeFnsAccountabilityRadar,
  FnsRadarItem,
  formatBRL,
  getJourneyBrutoValue,
} from '../../utils/cimesUtils';
import { FnsPaymentRadar } from './FnsPaymentRadar';

interface TabCaixaFNSProps {
  state: CimesState;
  taxaAdm: number;
  onChangeTaxaAdm: (val: number) => void;
  onImportFnsExtract: (file: File) => void;
  onExport7030CSV: () => void;
  onGenerateTCUPDF: (compFilter: string) => void;
  onUploadComprovante: (file: File, id: string, parcela: '70' | '30') => void;
  onUploadBulkComprovante: (file: File, cnes: string, parcela: '70' | '30') => void;
  onQuickReconcileOB: (id: string) => void;
  onOpenRaioX: (id: string) => void;
  onNotifyWhatsAppFinance: (id: string) => void;
}

type FarolStatus = 'FAROL_70' | 'FAROL_30' | 'FAROL_100' | 'SEM_COMP';

interface EnrichedFinanceRow {
  j: JornadaOCI;
  bruto: number;
  liq: number;
  p70: number;
  p30: number;
  statusFarol: FarolStatus;
}

export const TabCaixaFNS: React.FC<TabCaixaFNSProps> = ({
  state,
  taxaAdm,
  onChangeTaxaAdm,
  onImportFnsExtract,
  onExport7030CSV,
  onGenerateTCUPDF,
  onUploadComprovante,
  onUploadBulkComprovante,
  onQuickReconcileOB,
  onOpenRaioX,
  onNotifyWhatsAppFinance,
}) => {
  const [search, setSearch] = useState('');
  const [farolFilter, setFarolFilter] = useState('TODOS');
  const [cnesFilter, setCnesFilter] = useState('TODOS');
  const [compFilter, setCompFilter] = useState('');
  const [prazoRegulamentarDias, setPrazoRegulamentarDias] = useState(15);

  const fnsRadar = useMemo(
    () =>
      computeFnsAccountabilityRadar(state, {
        taxaAdmPct: taxaAdm,
        prazoRegulamentarDias,
        alertaAmareloDias: 5,
      }),
    [state, taxaAdm, prazoRegulamentarDias]
  );

  const radarByJourneyId = useMemo(() => {
    const map = new Map<string, FnsRadarItem>();
    fnsRadar.items.forEach((item) => map.set(item.journeyId, item));
    return map;
  }, [fnsRadar.items]);

  const usedCnesList = useMemo(() => {
    const ids = [...new Set(state.jornadas.map((j) => j.cnes))];
    return ids.map((c) => {
      const p = state.prestadores.find((x) => x.cnes === c);
      return { cnes: c, label: p ? `${p.nome} (${c})` : `CNES ${c}` };
    });
  }, [state.jornadas, state.prestadores]);

  const { enriched, summary } = useMemo(() => {
    const taxa = taxaAdm / 100;
    let q70 = 0,
      v70 = 0,
      q30 = 0,
      v30 = 0,
      q100 = 0,
      v100 = 0,
      qGlosa = 0,
      vGlosa = 0;

    const list: EnrichedFinanceRow[] = state.jornadas.map((j) => {
      const bruto = getJourneyBrutoValue(j, state.ociCatalog);
      const liq = Number((bruto * (1 - taxa)).toFixed(2));
      const p70 = Number((liq * 0.7).toFixed(2));
      const p30 = Number((liq - p70).toFixed(2));
      const hasComp70 = Boolean(j.comp70DriveUrl || j.comp70FileName || j.comprovantePgtoDriveUrl);
      const hasComp30 = Boolean(j.comp30DriveUrl || j.comp30FileName);

      let statusFarol: FarolStatus = 'FAROL_70';
      if (j.siaGlosada || (j.pago70 && !hasComp70) || (j.pago30 && !hasComp30)) {
        statusFarol = 'SEM_COMP';
        qGlosa++;
        vGlosa += liq;
      } else if (j.pago70 && j.pago30) {
        statusFarol = 'FAROL_100';
        q100++;
        v100 += liq;
      } else if (j.pago70 && !j.pago30) {
        statusFarol = 'FAROL_30';
        q30++;
        v30 += p30;
      } else {
        statusFarol = 'FAROL_70';
        q70++;
        v70 += p70;
      }

      return { j, bruto, liq, p70, p30, statusFarol };
    });

    return {
      enriched: list,
      summary: { q70, v70, q30, v30, q100, v100, qGlosa, vGlosa },
    };
  }, [state.jornadas, state.ociCatalog, taxaAdm]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const comp = compFilter.replace(/\D/g, '');
    return enriched.filter((item) => {
      if (farolFilter === 'RADAR_AMARELO_TCU') {
        const r = radarByJourneyId.get(item.j.id);
        if (!r || (r.radarStatus !== 'ALERTA_AMARELO' && r.radarStatus !== 'VENCIDO_TCU')) {
          return false;
        }
      } else if (farolFilter !== 'TODOS' && item.statusFarol !== farolFilter) {
        return false;
      }
      if (cnesFilter !== 'TODOS' && item.j.cnes !== cnesFilter) return false;
      if (comp && (item.j.apacCompetencia || '') !== comp) return false;
      if (
        q &&
        !`${item.j.id} ${item.j.paciente} ${item.j.cnes} ${item.j.ordemBancariaFns || ''}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [enriched, farolFilter, cnesFilter, compFilter, search, radarByJourneyId]);

  const farolLabel = (st: FarolStatus) => {
    switch (st) {
      case 'FAROL_70':
        return <span className="text-[11px] font-semibold text-amber-700">Farol Amarelo · Falta 70%</span>;
      case 'FAROL_30':
        return <span className="text-[11px] font-semibold text-sky-700">Farol Azul · Falta 30%</span>;
      case 'FAROL_100':
        return <span className="text-[11px] font-semibold text-emerald-700">Farol Verde · 100% Quitado</span>;
      case 'SEM_COMP':
        return <span className="text-[11px] font-semibold text-rose-700">Alerta Auditoria / Glosa</span>;
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div>
          <h1 className="text-lg font-bold text-navy-900 tracking-tight">
            Caixa FNS, Controle Dual de Comprovantes (70% + 30%) & Prestação de Contas TCU
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            Controle separado de Comprovante Parcial (70%) + Comprovante Final (30%) = 100%,
            conciliação direta com demonstrativo FNS e Dossiê Oficial SHA-256.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0">
            <Scale className="w-3.5 h-3.5 text-sky-700" />
            Conciliar Extrato FNS (CSV)
            <input
              type="file"
              accept=".csv,.txt"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onImportFnsExtract(f);
                e.target.value = '';
              }}
              className="hidden"
            />
          </label>
          <button
            onClick={onExport7030CSV}
            className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5 text-emerald-700" />
            Relatório Gerencial 70/30 (CSV)
          </button>
          <button
            onClick={() => onGenerateTCUPDF(compFilter)}
            className="px-3.5 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Stamp className="w-3.5 h-3.5 text-amber-400" />
            Dossiê Oficial TCU (PDF SHA-256)
          </button>
        </div>
      </div>

      {/* 4 Farol Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-amber-300 rounded-xl p-4">
          <div className="text-xs font-semibold text-amber-800">Farol Amarelo · 70%</div>
          <div className="text-xl font-bold text-navy-900 mt-1 font-mono tabular-nums">
            {summary.q70} pac.
          </div>
          <div className="text-sm font-bold text-amber-700 font-mono tabular-nums">
            {formatBRL(summary.v70)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Falta pagar 1ª parcela (70%)</div>
        </div>

        <div className="bg-white border border-sky-300 rounded-xl p-4">
          <div className="text-xs font-semibold text-sky-800">Farol Azul · 30%</div>
          <div className="text-xl font-bold text-navy-900 mt-1 font-mono tabular-nums">
            {summary.q30} pac.
          </div>
          <div className="text-sm font-bold text-sky-700 font-mono tabular-nums">
            {formatBRL(summary.v30)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">70% pago · Falta pagar 30%</div>
        </div>

        <div className="bg-white border border-emerald-300 rounded-xl p-4">
          <div className="text-xs font-semibold text-emerald-800">Farol Verde · 100%</div>
          <div className="text-xl font-bold text-navy-900 mt-1 font-mono tabular-nums">
            {summary.q100} pac.
          </div>
          <div className="text-sm font-bold text-emerald-700 font-mono tabular-nums">
            {formatBRL(summary.v100)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">100% quitado (Comp. 70% + 30%)</div>
        </div>

        <div className="bg-white border border-rose-300 rounded-xl p-4">
          <div className="text-xs font-semibold text-rose-800">Alerta Auditoria</div>
          <div className="text-xl font-bold text-navy-900 mt-1 font-mono tabular-nums">
            {summary.qGlosa} pac.
          </div>
          <div className="text-sm font-bold text-rose-700 font-mono tabular-nums">
            {formatBRL(summary.vGlosa)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Sem comprovante / Glosa SIA</div>
        </div>
      </div>

      {/* Radar de Pagamento FNS — Prazos Regulamentares TCU (< 5 dias em Amarelo) */}
      <FnsPaymentRadar
        radar={fnsRadar}
        prazoRegulamentarDias={prazoRegulamentarDias}
        onChangePrazoRegulamentarDias={setPrazoRegulamentarDias}
        onQuickReconcileOB={onQuickReconcileOB}
        onOpenRaioX={onOpenRaioX}
        onNotifyWhatsAppFinance={onNotifyWhatsAppFinance}
        onGenerateTCUPDF={() => onGenerateTCUPDF(compFilter)}
      />

      {/* Filters & Bulk Upload */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-2.5 text-xs">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar paciente, protocolo, CNES ou OB FNS..."
            className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-lg focus:outline-none focus:border-sky-600"
          />
        </div>
        <select
          value={farolFilter}
          onChange={(e) => setFarolFilter(e.target.value)}
          className="px-3 py-2 border border-slate-200 rounded-lg font-medium text-slate-700 bg-white"
        >
          <option value="TODOS">Todos os Faróis</option>
          <option value="RADAR_AMARELO_TCU">
            Radar Amarelo TCU (&lt; 5 dias prestação de contas)
          </option>
          <option value="FAROL_70">Farol Amarelo (Falta 70%)</option>
          <option value="FAROL_30">Farol Azul (Falta 30%)</option>
          <option value="FAROL_100">Farol Verde (100% Quitado)</option>
          <option value="SEM_COMP">Alerta Auditoria / Glosa</option>
        </select>
        <select
          value={cnesFilter}
          onChange={(e) => setCnesFilter(e.target.value)}
          className="px-3 py-2 border border-slate-200 rounded-lg font-medium text-slate-700 bg-white"
        >
          <option value="TODOS">Todos os Estabelecimentos</option>
          {usedCnesList.map((c) => (
            <option key={c.cnes} value={c.cnes}>
              {c.label}
            </option>
          ))}
        </select>
        <input
          type="text"
          maxLength={6}
          value={compFilter}
          onChange={(e) => setCompFilter(e.target.value.replace(/\D/g, ''))}
          placeholder="Comp. AAAAMM"
          className="w-28 px-3 py-2 border border-slate-200 rounded-lg font-mono text-center tabular-nums"
        />
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] font-medium text-slate-600">Taxa %:</span>
          <input
            type="number"
            min={0}
            max={50}
            value={taxaAdm}
            onChange={(e) => onChangeTaxaAdm(Number(e.target.value || 0))}
            className="w-16 px-2 py-2 border border-slate-200 rounded-lg font-mono font-semibold text-center tabular-nums"
          />
        </div>
        <label className="px-3 py-2 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0">
          <Layers className="w-3.5 h-3.5" />
          Comp. 70% Lote
          <input
            type="file"
            accept=".pdf,.png,.jpg,.jpeg"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onUploadBulkComprovante(f, cnesFilter, '70');
              e.target.value = '';
            }}
            className="hidden"
          />
        </label>
        <label className="px-3 py-2 rounded-lg border border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-900 font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0">
          <Layers className="w-3.5 h-3.5" />
          Comp. 30% Lote
          <input
            type="file"
            accept=".pdf,.png,.jpg,.jpeg"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onUploadBulkComprovante(f, cnesFilter, '30');
              e.target.value = '';
            }}
            className="hidden"
          />
        </label>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
              <th className="py-3 px-4">Farol & APAC Série 7</th>
              <th className="py-3 px-4">Paciente / OCI / Cidade</th>
              <th className="py-3 px-4">Estabelecimento</th>
              <th className="py-3 px-4">Extrato 70% / 30% & Saldo</th>
              <th className="py-3 px-4">Comprovantes (70% + 30%)</th>
              <th className="py-3 px-4 text-right">Baixa & Comunicar</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredRows.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-10 text-center text-slate-500">
                  Nenhum registro financeiro encontrado.
                </td>
              </tr>
            ) : (
              filteredRows.map(({ j, liq, p70, p30, statusFarol }) => {
                const prest = state.prestadores.find((p) => p.cnes === j.cnes);
                const somaPaga = (j.pago70 ? p70 : 0) + (j.pago30 ? p30 : 0);
                const radarItem = radarByJourneyId.get(j.id);
                const isYellowRadar = radarItem?.radarStatus === 'ALERTA_AMARELO';
                const isOverdueRadar = radarItem?.radarStatus === 'VENCIDO_TCU';
                return (
                  <tr
                    key={j.id}
                    className={
                      isYellowRadar
                        ? 'bg-amber-50/80 hover:bg-amber-100/70 transition-colors'
                        : isOverdueRadar
                        ? 'bg-rose-50/60 hover:bg-rose-50 transition-colors'
                        : 'hover:bg-slate-50/80 transition-colors'
                    }
                  >
                    <td className="py-3 px-4 align-top">
                      <div>{farolLabel(statusFarol)}</div>
                      <div className="text-[11px] font-mono text-slate-500 mt-1 tabular-nums">
                        APAC: {j.apacNumero || 'Pendente'}
                      </div>
                      {isYellowRadar && radarItem && (
                        <div className="text-[11px] font-bold text-amber-900 mt-1 inline-flex items-center gap-1 tabular-nums">
                          <Clock className="w-3 h-3 text-amber-700 shrink-0" />
                          Radar TCU: {radarItem.diasRestantesTcu}d p/ prestação
                        </div>
                      )}
                      {isOverdueRadar && radarItem && (
                        <div className="text-[11px] font-bold text-rose-700 mt-1 tabular-nums">
                          Radar TCU: vencido há {Math.abs(radarItem.diasRestantesTcu)}d
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 align-top">
                      <div className="font-semibold text-slate-900">{j.paciente}</div>
                      <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                        {j.id} · {j.municipio}
                      </div>
                    </td>
                    <td className="py-3 px-4 align-top">
                      <div className="font-medium text-slate-800">
                        {prest ? prest.nome : `CNES ${j.cnes}`}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                        CNES {j.cnes}
                      </div>
                    </td>
                    <td className="py-3 px-4 align-top font-mono tabular-nums">
                      <div className="font-bold text-slate-900">Líq: {formatBRL(liq)}</div>
                      <div className="text-[11px] text-slate-600">
                        70%: {formatBRL(p70)} ({j.pago70 ? 'Pago' : 'Falta'})
                      </div>
                      <div className="text-[11px] text-slate-600">
                        30%: {formatBRL(p30)} ({j.pago30 ? 'Pago' : 'Falta'})
                      </div>
                    </td>
                    <td className="py-3 px-4 align-top space-y-1.5">
                      <div className="flex flex-wrap gap-1.5">
                        <label
                          className={`px-2.5 py-1 rounded-lg border font-semibold text-[11px] inline-flex items-center gap-1 cursor-pointer ${
                            j.pago70
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                              : 'border-amber-300 bg-amber-50 text-amber-900'
                          }`}
                        >
                          {j.pago70 ? (
                            <FileCheck2 className="w-3 h-3" />
                          ) : (
                            <Upload className="w-3 h-3" />
                          )}
                          {j.pago70 ? 'Comp. 70% OK' : 'Comp. 70%'}
                          <input
                            type="file"
                            accept=".pdf,.png,.jpg,.jpeg"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) onUploadComprovante(f, j.id, '70');
                              e.target.value = '';
                            }}
                            className="hidden"
                          />
                        </label>
                        <label
                          className={`px-2.5 py-1 rounded-lg border font-semibold text-[11px] inline-flex items-center gap-1 cursor-pointer ${
                            j.pago30
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                              : 'border-sky-300 bg-sky-50 text-sky-900'
                          }`}
                        >
                          {j.pago30 ? (
                            <FileCheck2 className="w-3 h-3" />
                          ) : (
                            <Upload className="w-3 h-3" />
                          )}
                          {j.pago30 ? 'Comp. 30% OK' : 'Comp. 30%'}
                          <input
                            type="file"
                            accept=".pdf,.png,.jpg,.jpeg"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) onUploadComprovante(f, j.id, '30');
                              e.target.value = '';
                            }}
                            className="hidden"
                          />
                        </label>
                      </div>
                      <div className="text-[11px] font-mono text-slate-600 tabular-nums">
                        Pago: {formatBRL(somaPaga)} / {formatBRL(liq)}
                      </div>
                    </td>
                    <td className="py-3 px-4 align-top text-right space-y-1">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          onClick={() => onOpenRaioX(j.id)}
                          className="px-2.5 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-semibold text-[11px] cursor-pointer"
                        >
                          70/30
                        </button>
                        <button
                          onClick={() => onNotifyWhatsAppFinance(j.id)}
                          title="Enviar comprovante/posição financeira via WhatsApp"
                          className="p-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="text-[11px] font-mono text-emerald-700">
                        {j.ordemBancariaFns ? (
                          `OB: ${j.ordemBancariaFns}`
                        ) : (
                          <button
                            onClick={() => onQuickReconcileOB(j.id)}
                            className="underline text-sky-700 font-sans font-semibold cursor-pointer"
                          >
                            Baixar OB FNS
                          </button>
                        )}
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
  );
};
