import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellRing,
  CalendarClock,
  CheckCircle2,
  Download,
  FileSignature,
  FileText,
  RefreshCw,
  Search,
  Upload,
} from 'lucide-react';
import { CimesState } from '../../types/cimes';
import {
  evaluateExpiringContracts,
  formatBRL,
  formatIsoDateBR,
  getJourneyBrutoValue,
  LocalPushDeliveryChannel,
  LocalPushPermissionState,
  normalizeCnes7,
} from '../../utils/cimesUtils';

interface TabJuridicoProps {
  state: CimesState;
  onExportCSV: () => void;
  onOpenEdital: () => void;
  onToggleChecklist: (
    cnes: string,
    field: 'jurCnesOk' | 'jurGovBrOk' | 'jurFiscalOk',
    val: boolean
  ) => void;
  onUploadContrato: (file: File, cnes: string) => void;
  onHomologar: (cnes: string) => void;
  onRenewContract: (cnes: string, months?: number) => void;
  onUpdateContractDate: (cnes: string, isoDate: string) => void;
  onEnableBrowserPush: () => Promise<void>;
  onDispatchLocalPush: () => void;
  pushPermission: LocalPushPermissionState;
  lastLocalPushAt: string | null;
  lastLocalPushChannel: LocalPushDeliveryChannel | null;
}

export const TabJuridico: React.FC<TabJuridicoProps> = ({
  state,
  onExportCSV,
  onOpenEdital,
  onToggleChecklist,
  onUploadContrato,
  onHomologar,
  onRenewContract,
  onUpdateContractDate,
  onEnableBrowserPush,
  onDispatchLocalPush,
  pushPermission,
  lastLocalPushAt,
  lastLocalPushChannel,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('TODOS');
  const [municipioFilter, setMunicipioFilter] = useState('TODOS');

  const municipios = useMemo(
    () => [...new Set(state.prestadores.map((p) => p.municipio).filter(Boolean))].sort(),
    [state.prestadores]
  );

  const allCred = useMemo(
    () =>
      state.prestadores.filter(
        (p) =>
          p.status === 'CREDENCIADO' ||
          p.status === 'AGUARDANDO_JURIDICO' ||
          Boolean(p.contratoAssinadoPdf)
      ),
    [state.prestadores]
  );

  const expirySummary = useMemo(
    () => evaluateExpiringContracts(state.prestadores, { warningDays: 30 }),
    [state.prestadores]
  );

  const expiryByCnes = useMemo(() => {
    const map = new Map<string, (typeof expirySummary.allEvaluated)[number]>();
    for (const item of expirySummary.allEvaluated) {
      map.set(normalizeCnes7(item.cnes), item);
    }
    return map;
  }, [expirySummary]);

  const kpis = useMemo(
    () => ({
      total: allCred.length,
      pend: allCred.filter((p) => p.status !== 'CREDENCIADO').length,
      aptos: allCred.filter((p) => p.status === 'CREDENCIADO').length,
      semPdf: allCred.filter((p) => !p.contratoAssinadoPdf).length,
      vencendo30d: expirySummary.alertCount,
    }),
    [allCred, expirySummary.alertCount]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allCred.filter((p) => {
      if (statusFilter === 'VENCENDO_30D') {
        const exp = expiryByCnes.get(normalizeCnes7(p.cnes));
        if (!exp || (exp.expiryStatus !== 'VENCIDO' && exp.expiryStatus !== 'VENCENDO_30D')) {
          return false;
        }
      } else if (statusFilter !== 'TODOS' && p.status !== statusFilter) {
        return false;
      }
      if (municipioFilter !== 'TODOS' && p.municipio !== municipioFilter) return false;
      if (
        q &&
        !`${p.cnes} ${p.nome} ${p.cnpj || ''} ${p.numeroContrato || ''}`.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [allCred, expiryByCnes, search, statusFilter, municipioFilter]);

  const pushStatusLabel =
    pushPermission === 'granted'
      ? 'Push do Navegador ativo'
      : pushPermission === 'denied'
      ? 'Push bloqueado no navegador · Modo Alerta Local In-App'
      : pushPermission === 'unsupported'
      ? 'Modo Alerta Local In-App ativo'
      : 'Push do Navegador aguardando permissão (Alerta Local In-App ativo)';

  const hasExpired = expirySummary.expiredCount > 0;
  const hasAlerts = expirySummary.alertCount > 0;

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold text-navy-900 tracking-tight">
            Validação Jurídica & Controle de Produção Contratual (Lei nº 14.133/2021)
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            Esteira de credenciamento permanente, checklist obrigatório de conformidade (Arts. 72 e
            79), vigilância de vencimento contratual (≤ 30 dias) e relatório gerencial.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={onExportCSV}
            className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-emerald-700" />
            Exportar Relatório CSV
          </button>
          <button
            onClick={onOpenEdital}
            className="px-3.5 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileSignature className="w-3.5 h-3.5 text-amber-400" />
            Novo Contrato Gov.br
          </button>
        </div>
      </div>

      {/* Card de Alerta — Notificação Push Local & Vencimento Contratual <= 30 dias */}
      <section
        role="alert"
        aria-live="polite"
        className={`rounded-xl border p-5 space-y-4 ${
          hasExpired
            ? 'bg-rose-50/70 border-rose-300'
            : hasAlerts
            ? 'bg-amber-50/70 border-amber-300'
            : 'bg-emerald-50/60 border-emerald-200'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div
              className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                hasExpired
                  ? 'bg-rose-100 text-rose-700'
                  : hasAlerts
                  ? 'bg-amber-100 text-amber-800'
                  : 'bg-emerald-100 text-emerald-700'
              }`}
            >
              {hasAlerts ? (
                <BellRing className="w-5 h-5" />
              ) : (
                <CheckCircle2 className="w-5 h-5" />
              )}
            </div>
            <div>
              <h2
                className={`text-sm font-bold tracking-tight ${
                  hasExpired
                    ? 'text-rose-900'
                    : hasAlerts
                    ? 'text-amber-950'
                    : 'text-emerald-900'
                }`}
              >
                {hasAlerts
                  ? `Alerta de Vencimento Contratual (≤ 30 dias) — ${expirySummary.alertCount} prestador(es) exigem renovação`
                  : 'Vigência Contratual Regular — Nenhum contrato vencendo nos próximos 30 dias'}
              </h2>
              <p className="text-xs text-slate-700 mt-0.5">
                Notificação Push Local para o operador: monitora automaticamente contratos com
                vencimento nos próximos 30 dias ({pushStatusLabel}).
              </p>
              {lastLocalPushAt && (
                <p className="text-[11px] text-slate-600 mt-1 font-mono tabular-nums">
                  Último Push Local disparado às {lastLocalPushAt} (
                  {lastLocalPushChannel === 'BROWSER_PUSH'
                    ? 'Notificação Nativa do Navegador + Alerta Operador'
                    : 'Alerta Push Local In-App'}
                  )
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {pushPermission === 'default' && (
              <button
                type="button"
                onClick={() => void onEnableBrowserPush()}
                className="px-3.5 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Bell className="w-3.5 h-3.5 text-amber-400" />
                Ativar Push do Navegador
              </button>
            )}
            <button
              type="button"
              onClick={onDispatchLocalPush}
              className={`px-3.5 py-2 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                hasAlerts
                  ? 'bg-white border-amber-300 text-amber-950 hover:bg-amber-100/60'
                  : 'bg-white border-emerald-300 text-emerald-900 hover:bg-emerald-100/60'
              }`}
            >
              <BellRing className="w-3.5 h-3.5" />
              Disparar Push Local Agora
            </button>
          </div>
        </div>

        {hasAlerts && (
          <div className="bg-white border border-amber-200 rounded-lg divide-y divide-slate-100">
            {expirySummary.alerts.map((alert) => {
              const isExpired = alert.expiryStatus === 'VENCIDO';
              const countdownText = isExpired
                ? `Vencido há ${Math.abs(alert.daysRemaining)} dia(s)`
                : alert.daysRemaining === 0
                ? 'Vence hoje'
                : `Vence em ${alert.daysRemaining} dia(s)`;

              return (
                <div
                  key={alert.cnes}
                  className="px-4 py-3 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                          isExpired ? 'text-rose-700' : 'text-amber-800'
                        }`}
                      >
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span className="font-mono tabular-nums">{countdownText}</span>
                      </span>
                      <span className="text-slate-300">·</span>
                      <span className="text-xs font-bold text-navy-900 truncate">
                        {alert.nome}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-0.5 font-mono tabular-nums">
                      CNES {alert.cnes} · Contrato {alert.numeroContrato} · {alert.municipio}/MG ·
                      Vigência até {formatIsoDateBR(alert.dataVencimentoIso)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRenewContract(alert.cnes, 12)}
                    className="px-3 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-emerald-400" />
                    Renovar Vigência (+12 meses)
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Total na Esteira</div>
          <div className="text-2xl font-bold text-navy-900 mt-1 font-mono tabular-nums">
            {kpis.total}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Estabelecimentos protocolados</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-amber-700">Aguardando Parecer</div>
          <div className="text-2xl font-bold text-amber-700 mt-1 font-mono tabular-nums">
            {kpis.pend}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Análise jurídica / Contrato PDF</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-emerald-700">Homologados Aptos</div>
          <div className="text-2xl font-bold text-emerald-700 mt-1 font-mono tabular-nums">
            {kpis.aptos}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Credenciados ativos na rede</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div
            className={`text-xs font-medium ${
              kpis.vencendo30d > 0 ? 'text-rose-700' : 'text-emerald-700'
            }`}
          >
            Vencendo em ≤ 30 Dias
          </div>
          <div
            className={`text-2xl font-bold mt-1 font-mono tabular-nums ${
              kpis.vencendo30d > 0 ? 'text-rose-700' : 'text-emerald-700'
            }`}
          >
            {kpis.vencendo30d}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
            {kpis.semPdf} sem contrato PDF assinado
          </div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-3 text-xs">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por nome, CNES, CNPJ ou nº de contrato..."
            className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-lg focus:outline-none focus:border-sky-600"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 border border-slate-200 rounded-lg font-medium text-slate-700 bg-white"
        >
          <option value="TODOS">Todos os Status Jurídicos</option>
          <option value="VENCENDO_30D">
            Contratos Vencendo ≤ 30 dias ({expirySummary.alertCount})
          </option>
          <option value="CREDENCIADO">Homologados Aptos</option>
          <option value="AGUARDANDO_JURIDICO">Aguardando Parecer Jurídico</option>
        </select>
        <select
          value={municipioFilter}
          onChange={(e) => setMunicipioFilter(e.target.value)}
          className="px-3 py-2 border border-slate-200 rounded-lg font-medium text-slate-700 bg-white"
        >
          <option value="TODOS">Todos os Municípios</option>
          {municipios.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
      </div>

      {/* Contract Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {filtered.length === 0 ? (
          <div className="col-span-full bg-white border border-slate-200 rounded-xl py-10 text-center text-xs text-slate-500">
            Nenhum estabelecimento encontrado com os filtros jurídicos selecionados.
          </div>
        ) : (
          filtered.map((p) => {
            const isApto = p.status === 'CREDENCIADO';
            const c1 = Boolean(p.jurCnesOk);
            const c2 = Boolean(p.jurGovBrOk && p.contratoAssinadoPdf);
            const c3 = Boolean(p.jurFiscalOk);
            const todosOk = c1 && c2 && c3;

            const expInfo = expiryByCnes.get(normalizeCnes7(p.cnes));
            const isExpiringSoon = expInfo?.expiryStatus === 'VENCENDO_30D';
            const isContractExpired = expInfo?.expiryStatus === 'VENCIDO';

            const jornadasPrest = state.jornadas.filter((j) => j.cnes === p.cnes);
            const laudosPrest = jornadasPrest.filter((j) => j.laudoEntregue).length;
            const brutoExecutado = jornadasPrest.reduce(
              (sum, j) => sum + getJourneyBrutoValue(j, state.ociCatalog),
              0
            );

            return (
              <div
                key={p.cnes}
                className={`bg-white border rounded-xl p-5 space-y-4 ${
                  isContractExpired
                    ? 'border-rose-300'
                    : isExpiringSoon
                    ? 'border-amber-300'
                    : 'border-slate-200'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div
                      className={`text-[11px] font-semibold ${
                        isApto ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {isApto
                        ? 'Homologado · Apto a prestar serviços'
                        : 'Bloqueado · Aguardando validação jurídica'}
                    </div>
                    <h3 className="font-bold text-navy-900 text-sm mt-1">{p.nome}</h3>
                    <p className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
                      CNES {p.cnes} · CNPJ {p.cnpj || 'Não informado'} · {p.municipio}/MG
                    </p>
                  </div>
                  <span className="font-mono text-xs font-semibold text-slate-600 shrink-0">
                    {p.numeroContrato || `CT-OCI-2026/${p.cnes.slice(-4)}`}
                  </span>
                </div>

                {/* Vigência Contratual Row */}
                <div
                  className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs ${
                    isContractExpired
                      ? 'bg-rose-50/70 border-rose-200 text-rose-900'
                      : isExpiringSoon
                      ? 'bg-amber-50/70 border-amber-200 text-amber-950'
                      : 'bg-slate-50 border-slate-200 text-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <CalendarClock className="w-3.5 h-3.5 shrink-0" />
                    <span className="font-semibold whitespace-nowrap">Vigência:</span>
                    <input
                      type="date"
                      aria-label={`Data de vencimento do contrato de ${p.nome}`}
                      value={p.dataVencimentoContrato || ''}
                      onChange={(e) => {
                        if (e.target.value) {
                          onUpdateContractDate(p.cnes, e.target.value);
                        }
                      }}
                      className="px-2 py-0.5 rounded border border-slate-300 bg-white text-slate-800 font-mono text-[11px] tabular-nums"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    {expInfo ? (
                      <span
                        className={`text-[11px] font-semibold font-mono tabular-nums ${
                          isContractExpired
                            ? 'text-rose-700'
                            : isExpiringSoon
                            ? 'text-amber-800'
                            : 'text-emerald-700'
                        }`}
                      >
                        {isContractExpired
                          ? `Vencido há ${Math.abs(expInfo.daysRemaining)}d`
                          : isExpiringSoon
                          ? expInfo.daysRemaining === 0
                            ? 'Vence hoje'
                            : `Vence em ${expInfo.daysRemaining}d`
                          : `Regular (${expInfo.daysRemaining}d)`}
                      </span>
                    ) : (
                      <span className="text-[11px] text-slate-500">Sem vigência</span>
                    )}
                    {(isContractExpired || isExpiringSoon) && (
                      <button
                        type="button"
                        onClick={() => onRenewContract(p.cnes, 12)}
                        className="px-2.5 py-1 rounded bg-navy-900 hover:bg-navy-800 text-white text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Renovar +12m
                      </button>
                    )}
                  </div>
                </div>

                {/* Production Summary Row */}
                <div className="grid grid-cols-3 divide-x divide-slate-200 border-y border-slate-100 py-2.5 text-center">
                  <div>
                    <div className="text-[11px] text-slate-500">Atendimentos</div>
                    <div className="font-mono font-bold text-navy-900 text-xs mt-0.5 tabular-nums">
                      {jornadasPrest.length} / {p.capacidade || 30}v
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Laudos PDF</div>
                    <div className="font-mono font-bold text-emerald-700 text-xs mt-0.5 tabular-nums">
                      {laudosPrest} entregues
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Valor Bruto OCI</div>
                    <div className="font-mono font-bold text-sky-800 text-xs mt-0.5 tabular-nums">
                      {formatBRL(brutoExecutado)}
                    </div>
                  </div>
                </div>

                {/* Contract PDF Line */}
                <div className="flex items-center justify-between text-xs text-slate-700 bg-slate-50 px-3 py-2 rounded-lg">
                  <span className="inline-flex items-center gap-2 truncate">
                    <FileText className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                    <span className="truncate">
                      {p.contratoAssinadoPdf || 'Aguardando PDF assinado Gov.br'}
                    </span>
                  </span>
                  {p.contratoDriveUrl && (
                    <a
                      href={p.contratoDriveUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sky-700 font-semibold underline ml-2 shrink-0"
                    >
                      Drive
                    </a>
                  )}
                </div>

                {/* Legal Checklist */}
                <div className="space-y-2 text-xs">
                  <div className="text-[11px] font-semibold text-slate-700">
                    Checklist Jurídico Obrigatório (Lei nº 14.133/2021, Arts. 72 e 79)
                  </div>
                  <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={c1}
                      onChange={(e) => onToggleChecklist(p.cnes, 'jurCnesOk', e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    1. CNES Ativo no DATASUS & Compatibilidade Ambulatorial
                  </label>
                  <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={c2}
                      onChange={(e) => onToggleChecklist(p.cnes, 'jurGovBrOk', e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    2. Contrato Administrativo Assinado Digitalmente (Gov.br / ICP-Brasil)
                  </label>
                  <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={c3}
                      onChange={(e) => onToggleChecklist(p.cnes, 'jurFiscalOk', e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    3. Certidões Fiscais/Trabalhistas & Extrato PNCP Conferidos
                  </label>
                </div>

                {/* Actions */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
                  <label className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    Anexar PDF Gov.br
                    <input
                      type="file"
                      accept=".pdf"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) onUploadContrato(f, p.cnes);
                        e.target.value = '';
                      }}
                      className="hidden"
                    />
                  </label>
                  <button
                    onClick={() => onHomologar(p.cnes)}
                    className={`px-4 py-1.5 rounded-lg font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isApto
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                        : todosOk
                        ? 'bg-navy-900 hover:bg-navy-800 text-white'
                        : 'bg-slate-200 text-slate-600 hover:bg-slate-300'
                    }`}
                  >
                    {isApto ? 'Homologado (Suspender)' : 'Homologar & Liberar Vagas'}
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
