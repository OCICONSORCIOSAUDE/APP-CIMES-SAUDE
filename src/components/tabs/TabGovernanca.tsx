import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BadgeCheck,
  BellRing,
  Calendar,
  CalendarClock,
  CheckCircle2,
  Database,
  Download,
  FileCheck2,
  FileKey2,
  FileSignature,
  Filter,
  FlaskConical,
  FolderOpen,
  HardDrive,
  Lock,
  RotateCcw,
  Search,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { CimesState, WorkspaceMetadata } from '../../types/cimes';
import {
  exportFullQaAuditPDF,
  FullAppAuditReport,
  runFullAppAuditSuite,
} from '../../utils/appAuditSuite';
import {
  AUDIT_ACTION_TYPE_OPTIONS,
  AuditActionCategory,
  AuditLogFilterOptions,
  buildSimulatedDigitalSignature,
  evaluateLgpdComplianceReview,
  exportFilteredAuditLogsPDF,
  exportLgpdComplianceReportPDF,
  filterAuditLogs,
  resolveAuditLogs,
  SimulatedDigitalSignatureMetadata,
} from '../../utils/cimesUtils';
import { DRIVE_FOLDER_TAXONOMY } from '../../services/googleWorkspaceService';
import { getAuthToken, OperatorRole } from '../../services/authSessionService';
import { OperatorAccessManager } from '../auth/OperatorAccessManager';

interface TabGovernancaProps {
  state: CimesState;
  taxaAdm?: number;
  workspaceMeta?: WorkspaceMetadata;
  operatorName?: string;
  operatorRole?: OperatorRole;
  onOpenCloudModal?: () => void;
  onExportDbStrategy?: () => void;
  onExportLgpdComplianceReport?: () => void;
  onUpdateLgpdReviewDate?: (isoDate: string) => void;
  onNotifyLgpdReviewOverdue?: () => void;
  onAuditCompleted?: (report: FullAppAuditReport) => void;
  onAuditLogsExported?: (result: {
    fileName: string;
    exportedCount: number;
    filters: AuditLogFilterOptions;
    signature: SimulatedDigitalSignatureMetadata;
  }) => void;
}

const ACTION_CATEGORY_TONE: Record<AuditActionCategory, string> = {
  HOMOLOGACAO: 'text-emerald-700 bg-emerald-50 border-emerald-200',
  SYNC: 'text-sky-700 bg-sky-50 border-sky-200',
  CONTRATO: 'text-amber-800 bg-amber-50 border-amber-200',
  APAC_SIA: 'text-indigo-700 bg-indigo-50 border-indigo-200',
  FINANCEIRO: 'text-teal-700 bg-teal-50 border-teal-200',
  LGPD: 'text-navy-900 bg-slate-100 border-slate-200',
  OPERACIONAL: 'text-slate-700 bg-slate-50 border-slate-200',
};

export const TabGovernanca: React.FC<TabGovernancaProps> = ({
  state,
  taxaAdm = 8,
  workspaceMeta,
  operatorName = 'Operador Central CIMES',
  operatorRole,
  onOpenCloudModal,
  onExportDbStrategy,
  onExportLgpdComplianceReport,
  onUpdateLgpdReviewDate,
  onNotifyLgpdReviewOverdue,
  onAuditCompleted,
  onAuditLogsExported,
}) => {
  const [subTab, setSubTab] = useState<'db_lgpd' | 'politica_qa' | 'auditoria' | 'acesso'>(
    'politica_qa'
  );
  const [auditReport, setAuditReport] = useState<FullAppAuditReport | null>(null);
  const [runningAudit, setRunningAudit] = useState(false);

  const lgpdReview = useMemo(
    () => evaluateLgpdComplianceReview(state, { maxIntervalDays: 90 }),
    [state.lgpdLastReviewDateIso, state.auditLogs]
  );

  const handleGenerateComplianceReport = () => {
    if (onExportLgpdComplianceReport) {
      onExportLgpdComplianceReport();
    } else {
      exportLgpdComplianceReportPDF(state, workspaceMeta);
    }
  };

  // Advanced Audit Log Export Filters & Simulated Digital Signature state
  const [logUserFilter, setLogUserFilter] = useState<string>('TODOS');
  const [logActionFilter, setLogActionFilter] = useState<string>('TODOS');
  const [logDateFrom, setLogDateFrom] = useState<string>('');
  const [logDateTo, setLogDateTo] = useState<string>('');
  const [logSearchText, setLogSearchText] = useState<string>('');
  const [signerName, setSignerName] = useState<string>(operatorName);
  const [signerRole, setSignerRole] = useState<string>(
    'Gestão & Governança LGPD — Consórcio CIMES (Salinas/MG)'
  );
  const [lastExportReceipt, setLastExportReceipt] = useState<{
    fileName: string;
    exportedCount: number;
    signature: SimulatedDigitalSignatureMetadata;
  } | null>(null);

  const resolvedAllLogs = useMemo(() => resolveAuditLogs(state.auditLogs), [state.auditLogs]);

  const availableUsers = useMemo(
    () => [...new Set(resolvedAllLogs.map((l) => l.usuarioResolvido))].sort(),
    [resolvedAllLogs]
  );

  const activeFilters: AuditLogFilterOptions = useMemo(
    () => ({
      usuario: logUserFilter,
      actionType: logActionFilter,
      dateFrom: logDateFrom,
      dateTo: logDateTo,
      searchText: logSearchText,
    }),
    [logUserFilter, logActionFilter, logDateFrom, logDateTo, logSearchText]
  );

  const filteredLogs = useMemo(
    () => filterAuditLogs(state.auditLogs, activeFilters),
    [state.auditLogs, activeFilters]
  );

  const signaturePreview = useMemo(
    () =>
      buildSimulatedDigitalSignature(filteredLogs, activeFilters, {
        name: signerName || operatorName,
        role: signerRole,
      }),
    [filteredLogs, activeFilters, signerName, operatorName, signerRole]
  );

  const hasActiveLogFilters =
    logUserFilter !== 'TODOS' ||
    logActionFilter !== 'TODOS' ||
    Boolean(logDateFrom) ||
    Boolean(logDateTo) ||
    Boolean(logSearchText.trim());

  const handleResetLogFilters = () => {
    setLogUserFilter('TODOS');
    setLogActionFilter('TODOS');
    setLogDateFrom('');
    setLogDateTo('');
    setLogSearchText('');
  };

  const handleExportSignedAuditPDF = () => {
    const result = exportFilteredAuditLogsPDF(state.auditLogs, activeFilters, {
      name: signerName || operatorName,
      role: signerRole,
    });
    setLastExportReceipt(result);
    if (onAuditLogsExported) {
      onAuditLogsExported({
        fileName: result.fileName,
        exportedCount: result.exportedCount,
        filters: activeFilters,
        signature: result.signature,
      });
    }
  };

  const handleRunFullAudit = async () => {
    setRunningAudit(true);
    setSubTab('politica_qa');
    try {
      const report = await runFullAppAuditSuite(state, {
        taxaAdm,
        authToken: getAuthToken() || undefined,
      });
      setAuditReport(report);
      if (onAuditCompleted) onAuditCompleted(report);
    } finally {
      setRunningAudit(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold text-navy-900 tracking-tight">
            Governança LGPD, Cofre Drive/Sheets & Auditoria QA 100%
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            Estratégia segura de persistência, mapa de pastas Google Drive (Zero CID), validação
            ponta a ponta dos 6 domínios do aplicativo e trilha auditável.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onOpenCloudModal && (
            <button
              type="button"
              onClick={onOpenCloudModal}
              className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-navy-900 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5 text-amber-600" />
              Planilha & Pastas Drive
            </button>
          )}
          {onExportDbStrategy && (
            <button
              type="button"
              onClick={onExportDbStrategy}
              className="px-3.5 py-2 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-900 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-sky-700" />
              Plano DB & LGPD (PDF)
            </button>
          )}
          <button
            type="button"
            onClick={handleGenerateComplianceReport}
            className="px-3.5 py-2 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileCheck2 className="w-3.5 h-3.5 text-emerald-700" />
            Exportar Relatório de Conformidade LGPD
          </button>
          <button
            type="button"
            disabled={runningAudit}
            onClick={handleRunFullAudit}
            className="px-4 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            <FlaskConical className="w-3.5 h-3.5 text-amber-400" />
            {runningAudit ? 'Executando Auditoria 100%...' : 'Executar Auditoria & Testes 100%'}
          </button>
        </div>
      </div>

      {/* Indicador Visual: Data de Revisão de Conformidade LGPD & Alerta > 90 dias */}
      <section
        role={lgpdReview.isOverdue ? 'alert' : 'region'}
        aria-label="Indicador de Data de Revisão de Conformidade LGPD"
        className={`rounded-xl border p-5 space-y-4 ${
          lgpdReview.isOverdue
            ? 'bg-rose-50/75 border-rose-300'
            : lgpdReview.status === 'PROXIMO_VENCIMENTO'
            ? 'bg-amber-50/75 border-amber-300'
            : 'bg-emerald-50/60 border-emerald-200'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div
              className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                lgpdReview.isOverdue
                  ? 'bg-rose-100 text-rose-700'
                  : lgpdReview.status === 'PROXIMO_VENCIMENTO'
                  ? 'bg-amber-100 text-amber-800'
                  : 'bg-emerald-100 text-emerald-700'
              }`}
            >
              {lgpdReview.isOverdue ? (
                <AlertTriangle className="w-5 h-5" />
              ) : lgpdReview.status === 'PROXIMO_VENCIMENTO' ? (
                <CalendarClock className="w-5 h-5" />
              ) : (
                <CheckCircle2 className="w-5 h-5" />
              )}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wide text-slate-600">
                  Data de Revisão de Conformidade LGPD (Ciclo de 90 dias)
                </span>
                <span
                  className={`text-[11px] font-bold font-mono tabular-nums ${
                    lgpdReview.isOverdue
                      ? 'text-rose-700'
                      : lgpdReview.status === 'PROXIMO_VENCIMENTO'
                      ? 'text-amber-800'
                      : 'text-emerald-700'
                  }`}
                >
                  {lgpdReview.status === 'SEM_REVISAO'
                    ? '· Nenhum relatório gerado'
                    : lgpdReview.isOverdue
                    ? `· Revisão vencida há ${lgpdReview.overdueDays} dia(s)`
                    : lgpdReview.status === 'PROXIMO_VENCIMENTO'
                    ? `· Revisão próxima (${lgpdReview.daysUntilDue} dia(s) restantes)`
                    : `· Conformidade em dia (${lgpdReview.daysUntilDue} dia(s) restantes)`}
                </span>
              </div>

              <h2
                className={`text-sm font-bold mt-0.5 ${
                  lgpdReview.isOverdue
                    ? 'text-rose-950'
                    : lgpdReview.status === 'PROXIMO_VENCIMENTO'
                    ? 'text-amber-950'
                    : 'text-emerald-950'
                }`}
              >
                {lgpdReview.isOverdue
                  ? lgpdReview.daysSinceLastReview !== null
                    ? `Alerta à Gestão: o último Relatório de Conformidade tem ${lgpdReview.daysSinceLastReview} dias (> 90 dias)`
                    : 'Alerta à Gestão: nenhum Relatório de Conformidade LGPD foi emitido ainda'
                  : `Última Revisão de Conformidade realizada em ${lgpdReview.lastReviewDateBr}`}
              </h2>

              <p className="text-xs text-slate-700 mt-0.5">
                {lgpdReview.isOverdue
                  ? 'Recomendamos gerar imediatamente um novo Relatório de Conformidade LGPD (ROPA Art. 37) para manter a governança de dados pessoais atualizada perante auditorias.'
                  : `Ciclo trimestral regularizado. A próxima revisão obrigatória está prevista para ${lgpdReview.nextReviewDueBr}.`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {lgpdReview.isOverdue && onNotifyLgpdReviewOverdue && (
              <button
                type="button"
                onClick={onNotifyLgpdReviewOverdue}
                className="px-3.5 py-2 rounded-lg border border-rose-300 bg-white hover:bg-rose-100/60 text-rose-900 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <BellRing className="w-3.5 h-3.5 text-rose-700" />
                Notificar Equipe de Gestão
              </button>
            )}
            <button
              type="button"
              onClick={handleGenerateComplianceReport}
              className={`px-4 py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                lgpdReview.isOverdue
                  ? 'bg-rose-700 hover:bg-rose-800 text-white'
                  : 'bg-navy-900 hover:bg-navy-800 text-white'
              }`}
            >
              <FileCheck2 className="w-3.5 h-3.5 text-amber-300" />
              {lgpdReview.isOverdue
                ? 'Gerar Novo Relatório de Conformidade Agora'
                : 'Emitir Nova Revisão LGPD (PDF)'}
            </button>
          </div>
        </div>

        {/* Metrics Row & 90-Day Cycle Progress Indicator */}
        <div className="bg-white border border-slate-200/90 rounded-lg p-3.5 grid grid-cols-1 md:grid-cols-4 gap-4 items-center text-xs">
          <div>
            <div className="text-[11px] font-medium text-slate-500">Última Revisão</div>
            <div className="font-mono font-bold text-navy-900 text-sm mt-0.5 tabular-nums">
              {lgpdReview.lastReviewDateBr}
            </div>
          </div>
          <div>
            <div className="text-[11px] font-medium text-slate-500">Idade do Relatório</div>
            <div
              className={`font-mono font-bold text-sm mt-0.5 tabular-nums ${
                lgpdReview.isOverdue
                  ? 'text-rose-700'
                  : lgpdReview.status === 'PROXIMO_VENCIMENTO'
                  ? 'text-amber-800'
                  : 'text-emerald-700'
              }`}
            >
              {lgpdReview.daysSinceLastReview !== null
                ? `${lgpdReview.daysSinceLastReview} / 90 dias`
                : 'Pendente'}
            </div>
          </div>
          <div>
            <div className="text-[11px] font-medium text-slate-500">Próxima Revisão (90d)</div>
            <div className="font-mono font-bold text-navy-900 text-sm mt-0.5 tabular-nums">
              {lgpdReview.nextReviewDueBr}
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">
              Ajustar Data de Revisão
            </label>
            <input
              type="date"
              aria-label="Data de Revisão de Conformidade LGPD"
              value={lgpdReview.lastReviewDateIso || ''}
              onChange={(e) => {
                if (e.target.value && onUpdateLgpdReviewDate) {
                  onUpdateLgpdReviewDate(e.target.value);
                }
              }}
              className="w-full px-2.5 py-1 border border-slate-300 rounded-md bg-white text-slate-800 font-mono text-[11px] tabular-nums focus:outline-none focus:border-sky-600"
            />
          </div>

          <div className="md:col-span-4 space-y-1.5 pt-1 border-t border-slate-100">
            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-600">
              <span>Ciclo de Revisão Trimestral (Política LGPD CIMES)</span>
              <span>
                {lgpdReview.isOverdue
                  ? `Limite de 90 dias excedido (+${lgpdReview.overdueDays}d)`
                  : `${lgpdReview.progressPct}% do ciclo de 90 dias`}
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  lgpdReview.isOverdue
                    ? 'bg-rose-600'
                    : lgpdReview.status === 'PROXIMO_VENCIMENTO'
                    ? 'bg-amber-500'
                    : 'bg-emerald-600'
                }`}
                style={{ width: `${Math.max(4, lgpdReview.progressPct)}%` }}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Sub-tab Switcher */}
      <div className="flex flex-wrap gap-1.5 p-1 bg-slate-200/70 rounded-lg text-xs w-fit">
        <button
          type="button"
          onClick={() => setSubTab('politica_qa')}
          className={`px-3.5 py-1.5 rounded-md font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
            subTab === 'politica_qa'
              ? 'bg-white text-navy-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          1. Auditoria & Testes 100% do App
        </button>
        <button
          type="button"
          onClick={() => setSubTab('db_lgpd')}
          className={`px-3.5 py-1.5 rounded-md font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
            subTab === 'db_lgpd'
              ? 'bg-white text-navy-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Database className="w-3.5 h-3.5" />
          2. Estratégia de Banco de Dados & LGPD
        </button>
        <button
          type="button"
          onClick={() => setSubTab('auditoria')}
          className={`px-3.5 py-1.5 rounded-md font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
            subTab === 'auditoria'
              ? 'bg-white text-navy-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Lock className="w-3.5 h-3.5" />
          3. Trilha de Auditoria & Exportação PDF ({state.auditLogs.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('acesso')}
          className={`px-3.5 py-1.5 rounded-md font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
            subTab === 'acesso'
              ? 'bg-white text-navy-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Users className="w-3.5 h-3.5" />
          4. Controle de Acesso & Perfis (Custo Zero)
        </button>
      </div>

      {/* TAB 4: ZERO-COST RBAC OPERATOR ACCESS MANAGER */}
      {subTab === 'acesso' && <OperatorAccessManager currentUserRole={operatorRole} />}

      {/* TAB 1: FULL 100% APP AUDIT & QA CONSOLE */}
      {subTab === 'politica_qa' && (
        <div className="space-y-4">
          {/* Governance & Drive Folder Pillars */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div className="space-y-1">
              <div className="font-semibold text-navy-900 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-700" />
                Política Zero CID & LGPD
              </div>
              <p className="text-slate-600 leading-relaxed">
                Mensagens ao paciente (<code className="font-mono">?confirmar=</code>), nomes de
                arquivos no Google Drive e abas gerenciais do Sheets nunca expõem diagnósticos ou
                CID-10.
              </p>
            </div>
            <div className="space-y-1">
              <div className="font-semibold text-navy-900 flex items-center gap-1.5">
                <FolderOpen className="w-4 h-4 text-amber-700" />
                Cofre Drive em 5 Pastas Auditáveis
              </div>
              <p className="text-slate-600 leading-relaxed">
                Estrutura <code className="font-mono">Categoria / AAAAMM / CNES</code> para Laudos
                PDF, Contratos Gov.br, Comprovantes 70/30, Dossiês TCU/Lean e Lotes SIA{' '}
                <code className="font-mono">.TXT</code>.{' '}
                {workspaceMeta?.pendingUploads && workspaceMeta.pendingUploads.length > 0 && (
                  <strong className="text-amber-800">
                    ({workspaceMeta.pendingUploads.length} pendência(s) na fila)
                  </strong>
                )}
              </p>
            </div>
            <div className="space-y-1">
              <div className="font-semibold text-navy-900 flex items-center gap-1.5">
                <Lock className="w-4 h-4 text-sky-700" />
                Confirmação Explícita & Token em Memória
              </div>
              <p className="text-slate-600 leading-relaxed">
                Nenhuma escrita na Planilha Google ou upload no Drive ocorre silenciosamente; o
                token de sessão Google nunca é salvo em <code className="font-mono">localStorage</code>.
              </p>
            </div>
          </div>

          {/* QA Audit Results */}
          {auditReport ? (
            <div className="space-y-4">
              {/* KPI Summary Strip */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-6">
                  <div>
                    <div className="text-[11px] font-semibold text-slate-500">Conformidade QA</div>
                    <div
                      className={`text-2xl font-mono font-bold tabular-nums ${
                        auditReport.failedTests === 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {auditReport.passRatePct}%
                    </div>
                  </div>
                  <div className="h-9 w-px bg-slate-200 hidden sm:block" />
                  <div>
                    <div className="text-[11px] font-semibold text-slate-500">Testes Aprovados</div>
                    <div className="text-lg font-mono font-bold text-navy-900 tabular-nums">
                      {auditReport.passedTests} / {auditReport.totalTests}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold text-slate-500">Falhas</div>
                    <div
                      className={`text-lg font-mono font-bold tabular-nums ${
                        auditReport.failedTests === 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {auditReport.failedTests}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold text-slate-500">
                      Execução & Selo SHA-256
                    </div>
                    <div className="text-xs font-mono text-slate-700 tabular-nums">
                      {auditReport.durationMs}ms · {auditReport.executedAt} ·{' '}
                      {auditReport.certificateHash64.slice(0, 14)}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => exportFullQaAuditPDF(auditReport)}
                  className="px-3.5 py-2 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-emerald-700" />
                  Exportar Certificado QA (PDF)
                </button>
              </div>

              {/* 6 Domain Suites */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {auditReport.suites.map((suite) => {
                  const allPassed = suite.passedCount === suite.totalCount;
                  return (
                    <div
                      key={suite.id}
                      className="bg-white border border-slate-200 rounded-xl overflow-hidden text-xs"
                    >
                      <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-bold text-navy-900">{suite.title}</div>
                          <div className="text-[11px] text-slate-500">{suite.subtitle}</div>
                        </div>
                        <span
                          className={`font-mono font-bold tabular-nums whitespace-nowrap ${
                            allPassed ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {suite.passedCount}/{suite.totalCount} OK
                        </span>
                      </div>
                      <div className="divide-y divide-slate-100">
                        {suite.tests.map((test) => (
                          <div key={test.id} className="p-3 flex items-start gap-2.5">
                            {test.passed ? (
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                            ) : (
                              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                            )}
                            <div className="min-w-0">
                              <div className="font-semibold text-navy-900">
                                <span className="font-mono text-[11px] text-slate-400 mr-1.5">
                                  {test.id}
                                </span>
                                {test.label}
                              </div>
                              <div className="text-[11px] text-slate-600 mt-0.5 break-words">
                                {test.detail}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-bold text-navy-900 text-sm">
                    Console de Certificação 100% do App (6 Suítes · 26 Verificações Reais)
                  </div>
                  <p className="text-slate-600 mt-1">
                    Valida Captação APS & Score Clínico, Esteira Lean & Atraso Crítico 48h, APAC
                    Série 7 Módulo 11, Financeiro 70/30, Política Zero CID / LGPD, Taxonomia das 5
                    Pastas no Drive, 6 Abas do Sheets e saúde das APIs do servidor.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={runningAudit}
                  onClick={handleRunFullAudit}
                  className="px-4 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-semibold inline-flex items-center gap-2 cursor-pointer"
                >
                  <FlaskConical className="w-3.5 h-3.5 text-amber-400" />
                  Iniciar Bateria Completa Agora
                </button>
              </div>

              {/* Compact preview of the 5 Drive Folders */}
              <div className="border-t border-slate-200 pt-3 grid grid-cols-1 md:grid-cols-5 gap-2.5 text-[11px]">
                {DRIVE_FOLDER_TAXONOMY.map((spec) => (
                  <div
                    key={spec.key}
                    className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1"
                  >
                    <div className="font-semibold text-navy-900">{spec.label}</div>
                    <div className="font-mono text-[10px] text-slate-500 break-all">
                      {spec.folderName}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: DATABASE STRATEGY & LGPD SECURITY ARCHITECTURE */}
      {subTab === 'db_lgpd' && (
        <div className="space-y-5">
          {/* Architectural Choice Cards */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <div className="bg-white border-2 border-navy-900/20 rounded-xl p-5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[11px] font-bold text-emerald-700">
                    RECOMENDADO PARA PRODUÇÃO CONSORCIAL (SUS / TCU)
                  </div>
                  <h2 className="text-sm font-bold text-navy-900 mt-0.5">
                    PostgreSQL Gerenciado (Cloud SQL) em Região Brasil (southamerica-east1)
                  </h2>
                </div>
                <Database className="w-5 h-5 text-navy-900 shrink-0" />
              </div>
              <p className="text-slate-600 leading-relaxed">
                Para dados assistenciais e financeiros do PMAE/SUS (repasse 70/30, APAC Série 7,
                conciliação OB/FNS e prestação de contas TCU/TCE-MG), um banco relacional ACID
                gerenciado no Brasil é a escolha mais sólida e auditável.
              </p>
              <ul className="space-y-1.5 text-slate-700 list-disc pl-4">
                <li>
                  <strong>Row-Level Security (RLS) nativo:</strong> isola automaticamente cada
                  Município (<code className="font-mono">municipio_id</code>) e cada Clínica (
                  <code className="font-mono">cnes_id</code>) no próprio motor do banco.
                </li>
                <li>
                  <strong>Integridade transacional ACID:</strong> impede pagamento duplicado de
                  parcelas 70/30, estouro de vagas CNES ou emissão de APAC sem Laudo PDF.
                </li>
                <li>
                  <strong>Relatórios analíticos e Lean:</strong> consultas agregadas rápidas de
                  Lead Time médio por OCI × Prestador sem duplicação de dados.
                </li>
                <li>
                  <strong>Residência & Retenção Legal:</strong> dados hospedados em São Paulo
                  (<code className="font-mono">southamerica-east1</code>) com backup imutável e
                  guarda de 20 anos (Lei nº 13.787/2018).
                </li>
              </ul>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[11px] font-bold text-sky-700">
                    CAMADA OPERACIONAL ATIVA (SHEETS + DRIVE COFRE)
                  </div>
                  <h2 className="text-sm font-bold text-navy-900 mt-0.5">
                    Google Workspace Nativo (Sheets Multiabas + 5 Pastas Drive)
                  </h2>
                </div>
                <HardDrive className="w-5 h-5 text-sky-700 shrink-0" />
              </div>
              <p className="text-slate-600 leading-relaxed">
                Atende imediatamente a operação do consórcio com custo zero de servidor, controle de
                escopo mínimo (<code className="font-mono">drive.file</code> +{' '}
                <code className="font-mono">spreadsheets</code>), token apenas em memória e
                confirmação explícita em cada gravação.
              </p>
              <ul className="space-y-1.5 text-slate-700 list-disc pl-4">
                <li>
                  <strong>Cofre organizado em 5 pastas:</strong> Laudos PDF, Contratos Gov.br,
                  Comprovantes 70/30, Dossiês TCU/Lean e Lotes SIA{' '}
                  <code className="font-mono">.TXT</code> separados por competência e CNES.
                </li>
                <li>
                  <strong>Mascaramento LGPD na planilha:</strong> beneficiários e CNS vão mascarados
                  para as abas gerenciais do Google Sheets.
                </li>
                <li>
                  <strong>Evolução natural:</strong> quando o volume ultrapassar 10 operadores
                  simultâneos, o PostgreSQL (Cloud SQL) assume a escrita transacional mantendo o
                  Drive/Sheets como espelho gerencial e documental.
                </li>
              </ul>
            </div>
          </div>

          {/* 4-Layer LGPD & Security Architecture */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 text-xs">
            <div className="border-b border-slate-200 pb-3">
              <h2 className="text-sm font-bold text-navy-900 inline-flex items-center gap-1.5">
                <FileKey2 className="w-4 h-4 text-emerald-700" />
                Arquitetura de 4 Camadas para Segurança & Conformidade LGPD (Lei nº 13.709/2018)
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Dados de saúde são classificados como <strong>dados pessoais sensíveis</strong> (Art.
                5º, II e Art. 11 da LGPD), exigindo proteção técnica reforçada desde a concepção
                (Privacy by Design).
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
                <div className="font-bold text-navy-900">1. Cofre de PII & Pseudonimização</div>
                <p className="text-slate-600 leading-relaxed">
                  Isolar <code className="font-mono">CPF</code>, <code className="font-mono">CNS</code>,
                  nome da mãe e telefone em schema/coleção separada (
                  <code className="font-mono">pii_vault</code>) com criptografia por coluna
                  (AES-256 + Cloud KMS) e referência via UUID na esteira operacional.
                </p>
              </div>
              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
                <div className="font-bold text-navy-900">2. Armazenamento Privado de Laudos</div>
                <p className="text-slate-600 leading-relaxed">
                  Laudos PDF e Contratos Gov.br ficam em pastas restritas com acesso apenas pela
                  conta institucional ou <strong>Cloud Storage privado</strong> com Signed URLs
                  temporárias (5 min).
                </p>
              </div>
              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
                <div className="font-bold text-navy-900">3. Tokens Efêmeros & Zero CID</div>
                <p className="text-slate-600 leading-relaxed">
                  Links externos de confirmação exibem apenas data, local e horário, sem diagnóstico
                  ou CID-10; sessão Google Workspace retida exclusivamente em memória.
                </p>
              </div>
              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
                <div className="font-bold text-navy-900">4. Trilha Imutável & Retenção</div>
                <p className="text-slate-600 leading-relaxed">
                  Tabela <code className="font-mono">audit_logs</code> em modo{' '}
                  <strong>append-only</strong> com hash SHA-256 encadeado, atendendo Arts. 7º, 11 e
                  46 da LGPD e guarda de 20 anos (Lei nº 13.787/2018).
                </p>
              </div>
            </div>
          </div>

          {/* RBAC + RLS Matrix */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="text-xs font-bold text-navy-900 inline-flex items-center gap-1.5">
                <Users className="w-4 h-4 text-sky-700" />
                Matriz de Controle de Acesso (RBAC + Row-Level Security por Ator)
              </div>
              <span className="text-[11px] text-slate-500">
                Princípio do Menor Privilégio (Art. 46 LGPD)
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                    <th className="py-2.5 px-4">Perfil / Ator</th>
                    <th className="py-2.5 px-4">Autenticação</th>
                    <th className="py-2.5 px-4">Escopo de Dados (RLS / Rules)</th>
                    <th className="py-2.5 px-4">Proteção de Dados Sensíveis</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  <tr>
                    <td className="py-2.5 px-4 font-semibold text-navy-900">Operador Central CIMES</td>
                    <td className="py-2.5 px-4 font-mono text-[11px]">OIDC / Google + MFA</td>
                    <td className="py-2.5 px-4">14 municípios consorciados (Regulação, APAC, 70/30)</td>
                    <td className="py-2.5 px-4">Acesso integral sob log imutável por CPF/CNS visualizado</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-semibold text-navy-900">Município Solicitante (APS)</td>
                    <td className="py-2.5 px-4 font-mono text-[11px]">Conta Institucional + RBAC</td>
                    <td className="py-2.5 px-4">Restrito a <code className="font-mono">municipio_id</code> próprio</td>
                    <td className="py-2.5 px-4">Vê apenas munícipes e rotas TFD da sua cidade</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-semibold text-navy-900">Prestador Credenciado (CNES)</td>
                    <td className="py-2.5 px-4 font-mono text-[11px]">Conta CNES / Gov.br</td>
                    <td className="py-2.5 px-4">Restrito a <code className="font-mono">cnes_id</code> próprio</td>
                    <td className="py-2.5 px-4">Apenas agendas alocadas + upload direto de Laudo PDF</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-semibold text-navy-900">Paciente (Portal Confirmação)</td>
                    <td className="py-2.5 px-4 font-mono text-[11px]">Token Opaco Efêmero</td>
                    <td className="py-2.5 px-4">Somente o agendamento vinculado ao token</td>
                    <td className="py-2.5 px-4"><strong>Política Zero CID</strong> (sem diagnóstico/procedimento sensível)</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-semibold text-navy-900">Auditoria / TCU / TCE-MG</td>
                    <td className="py-2.5 px-4 font-mono text-[11px]">Read-Only + MFA</td>
                    <td className="py-2.5 px-4">Views consolidadas de faturamento e performance Lean</td>
                    <td className="py-2.5 px-4">Nome e CNS mascarados automaticamente + selo SHA-256</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: ADVANCED AUDIT LOG FILTERING & SIGNED PDF EXPORT */}
      {subTab === 'auditoria' && (
        <div className="space-y-4">
          {/* Advanced Filter & Export Panel */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3.5">
              <div>
                <h2 className="text-sm font-bold text-navy-900 inline-flex items-center gap-1.5">
                  <FileSignature className="w-4 h-4 text-emerald-700" />
                  Exportação Avançada de Logs de Auditoria (PDF com Assinatura Digital Simulada)
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Filtre eventos da trilha imutável por usuário/ator, período e tipo de ação (ex.:
                  HOMOLOGACAO, SYNC) e gere um extrato oficial PDF com selo criptográfico e
                  assinatura digital simulada.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {hasActiveLogFilters && (
                  <button
                    type="button"
                    onClick={handleResetLogFilters}
                    className="px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Limpar Filtros
                  </button>
                )}
                <button
                  type="button"
                  disabled={filteredLogs.length === 0}
                  onClick={handleExportSignedAuditPDF}
                  className="px-4 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5 text-amber-400" />
                  Exportar PDF Assinado ({filteredLogs.length})
                </button>
              </div>
            </div>

            {/* Filter Inputs Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Usuário / Ator
                </label>
                <select
                  aria-label="Filtrar logs por usuário"
                  value={logUserFilter}
                  onChange={(e) => setLogUserFilter(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white text-slate-800 font-medium focus:outline-none focus:border-sky-600"
                >
                  <option value="TODOS">Todos os usuários ({availableUsers.length})</option>
                  {availableUsers.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Tipo de Ação
                </label>
                <select
                  aria-label="Filtrar logs por tipo de ação"
                  value={logActionFilter}
                  onChange={(e) => setLogActionFilter(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white text-slate-800 font-medium focus:outline-none focus:border-sky-600"
                >
                  <option value="TODOS">Todos os tipos de ação</option>
                  {AUDIT_ACTION_TYPE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Data Inicial
                </label>
                <div className="relative">
                  <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5 pointer-events-none" />
                  <input
                    type="date"
                    aria-label="Data inicial dos logs"
                    value={logDateFrom}
                    onChange={(e) => setLogDateFrom(e.target.value)}
                    className="w-full pl-8 pr-2.5 py-2 border border-slate-200 rounded-lg bg-white text-slate-800 font-mono tabular-nums focus:outline-none focus:border-sky-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Data Final
                </label>
                <div className="relative">
                  <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5 pointer-events-none" />
                  <input
                    type="date"
                    aria-label="Data final dos logs"
                    value={logDateTo}
                    onChange={(e) => setLogDateTo(e.target.value)}
                    className="w-full pl-8 pr-2.5 py-2 border border-slate-200 rounded-lg bg-white text-slate-800 font-mono tabular-nums focus:outline-none focus:border-sky-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Busca Livre (Evento / Detalhe)
                </label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5 pointer-events-none" />
                  <input
                    type="text"
                    value={logSearchText}
                    onChange={(e) => setLogSearchText(e.target.value)}
                    placeholder="Ex.: CNES, APAC, SYNC..."
                    className="w-full pl-8 pr-3 py-2 border border-slate-200 rounded-lg bg-white text-slate-800 focus:outline-none focus:border-sky-600"
                  />
                </div>
              </div>
            </div>

            {/* Quick Action Type Filter Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-slate-500 font-semibold inline-flex items-center gap-1 mr-1">
                  <Filter className="w-3 h-3" />
                  Atalhos de Ação:
                </span>
                {(['TODOS', 'HOMOLOGACAO', 'SYNC', 'CONTRATO', 'APAC_SIA', 'FINANCEIRO', 'LGPD'] as const).map(
                  (cat) => {
                    const active = logActionFilter === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setLogActionFilter(cat)}
                        className={`px-2.5 py-1 rounded-md border font-mono font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                          active
                            ? 'bg-navy-900 text-white border-navy-900'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {cat === 'TODOS' ? 'TODOS' : cat}
                      </button>
                    );
                  }
                )}
              </div>
              <span className="font-mono text-slate-600 tabular-nums">
                Exibindo <strong>{filteredLogs.length}</strong> de{' '}
                <strong>{state.auditLogs.length}</strong> evento(s)
              </span>
            </div>

            {/* Simulated Digital Signature Configuration & Verification Preview */}
            <div className="bg-emerald-50/60 border border-emerald-200 rounded-lg p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-bold text-emerald-950 inline-flex items-center gap-1.5">
                  <BadgeCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                  Configuração da Assinatura Digital Simulada (PAdES-BES · Lei nº 14.063/2020)
                </div>
                <span className="font-mono text-[11px] font-bold text-emerald-800 tabular-nums">
                  Cód. Verificação: {signaturePreview.verificationCode}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-emerald-900 mb-1">
                    Nome do Signatário no Certificado Simulado
                  </label>
                  <input
                    type="text"
                    value={signerName}
                    onChange={(e) => setSignerName(e.target.value)}
                    placeholder="Nome do operador ou gestor responsável"
                    className="w-full px-3 py-1.5 border border-emerald-200 rounded-lg bg-white text-slate-800 focus:outline-none focus:border-emerald-600"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-emerald-900 mb-1">
                    Cargo / Setor Institucional
                  </label>
                  <input
                    type="text"
                    value={signerRole}
                    onChange={(e) => setSignerRole(e.target.value)}
                    placeholder="Ex.: Encarregado LGPD / Diretoria Executiva CIMES"
                    className="w-full px-3 py-1.5 border border-emerald-200 rounded-lg bg-white text-slate-800 focus:outline-none focus:border-emerald-600"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-emerald-900/90 pt-1 border-t border-emerald-200/70 font-mono tabular-nums">
                <span>Certificado Nº: {signaturePreview.certificateSerial}</span>
                <span>Hash SHA-256: {signaturePreview.documentHash64.slice(0, 24)}...</span>
              </div>

              {lastExportReceipt && (
                <div className="bg-white border border-emerald-200 rounded-lg px-3 py-2 text-[11px] text-emerald-900 flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    Último PDF assinado exportado:{' '}
                    <strong className="font-mono">{lastExportReceipt.fileName}</strong> (
                    {lastExportReceipt.exportedCount} evento(s))
                  </span>
                  <span className="font-mono text-emerald-800 font-bold tabular-nums">
                    {lastExportReceipt.signature.verificationCode}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Filtered Audit Log Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                  <th className="py-3 px-4">Data / Hora</th>
                  <th className="py-3 px-4">Usuário / Ator</th>
                  <th className="py-3 px-4">Tipo de Ação</th>
                  <th className="py-3 px-4">Evento</th>
                  <th className="py-3 px-4">Detalhamento Auditado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredLogs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-500">
                      Nenhum evento auditado encontrado para os filtros selecionados.
                    </td>
                  </tr>
                ) : (
                  filteredLogs.slice(0, 120).map((l, idx) => (
                    <tr key={`${l.ts}-${l.evento}-${idx}`} className="hover:bg-slate-50/80">
                      <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500 whitespace-nowrap tabular-nums">
                        {l.ts}
                      </td>
                      <td className="py-2.5 px-4 font-semibold text-navy-900 whitespace-nowrap">
                        {l.usuarioResolvido}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span
                          className={`inline-block px-2 py-0.5 rounded border font-mono text-[10px] font-bold ${
                            ACTION_CATEGORY_TONE[l.categoriaAcao]
                          }`}
                        >
                          {l.categoriaAcao}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 font-mono font-semibold text-navy-900 whitespace-nowrap">
                        {l.evento}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700">{l.detalhe}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
