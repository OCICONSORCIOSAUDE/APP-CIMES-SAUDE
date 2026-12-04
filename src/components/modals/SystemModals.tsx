import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Cloud,
  CloudDownload,
  CloudUpload,
  Code2,
  Copy,
  ExternalLink,
  FileSpreadsheet,
  FolderOpen,
  Loader2,
  LogOut,
  Mail,
  MessageSquare,
  PhoneCall,
  RefreshCw,
  RotateCcw,
  Settings2,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  CimesState,
  CloudConfig,
  JornadaOCI,
  NewPrestadorPayload,
  PendingDriveUpload,
  PrestadorCNES,
  PrestadorStatus,
  PrestadorUpdatePayload,
  ReminderAlertCode,
  ReminderConfig,
  SmartReminderAiResult,
  WhatsAppPreviewPayload,
  WorkspaceConfirmAction,
  WorkspaceMetadata,
} from '../../types/cimes';
import { DEFAULT_REMINDER_CONFIG, MUNICIPIOS_CIMES } from '../../data/initialState';
import { getAuthHeaders } from '../../services/authSessionService';
import {
  evaluateAllReminders,
  formatWhatsAppBR,
  getCoUnidade13,
  getOfficialCNESFichaUrl,
  isWithinDispatchWindow,
  normalizeCnes7,
  validateWhatsAppNumber,
} from '../../utils/cimesUtils';
import {
  DRIVE_FOLDER_TAXONOMY,
  generateAppsScriptCodeTemplate,
  SHEETS_TAB_NAMES,
} from '../../services/googleWorkspaceService';

/* -------------------------------------------------------------------------- */
/* 1. CLOUD & GOOGLE WORKSPACE VAULT MODAL (SHEETS + 5 PASTAS DRIVE)          */
/* -------------------------------------------------------------------------- */
interface CloudConfigModalProps {
  open: boolean;
  config: CloudConfig;
  workspaceMeta: WorkspaceMetadata;
  workspaceUser: { displayName: string | null; email: string | null } | null;
  hasWorkspaceToken: boolean;
  isLoggingIn: boolean;
  isBusy: boolean;
  hasUnsyncedChanges: boolean;
  onClose: () => void;
  onGoogleSignIn: () => Promise<void>;
  onGoogleLogout: () => Promise<void>;
  onProvisionWorkspace: () => void;
  onSyncWorkspaceSheets: () => void;
  onRetryPendingUpload: (item: PendingDriveUpload) => void;
  onRemovePendingUpload: (uploadId: string) => void;
  onSaveLegacyAppsScript: (cfg: CloudConfig) => void;
  onTestLegacyAppsScript: (cfg: CloudConfig) => Promise<void>;
}

export const CloudConfigModal: React.FC<CloudConfigModalProps> = ({
  open,
  config,
  workspaceMeta,
  workspaceUser,
  hasWorkspaceToken,
  isLoggingIn,
  isBusy,
  hasUnsyncedChanges,
  onClose,
  onGoogleSignIn,
  onGoogleLogout,
  onProvisionWorkspace,
  onSyncWorkspaceSheets,
  onRetryPendingUpload,
  onRemovePendingUpload,
  onSaveLegacyAppsScript,
  onTestLegacyAppsScript,
}) => {
  const [activeTab, setActiveTab] = useState<'workspace' | 'apps_script'>('workspace');
  const [url, setUrl] = useState(config.url);
  const [token, setToken] = useState(config.token);
  const [showScriptCode, setShowScriptCode] = useState(false);
  const [copiedScript, setCopiedScript] = useState(false);
  const [testingLegacy, setTestingLegacy] = useState(false);

  useEffect(() => {
    setUrl(config.url);
    setToken(config.token);
  }, [config, open]);

  const appsScriptTemplate = useMemo(
    () => generateAppsScriptCodeTemplate(token.trim() || 'CIMES-SALINAS-PROD-2026'),
    [token]
  );

  if (!open) return null;

  const isProvisioned = Boolean(workspaceMeta.spreadsheetId && workspaceMeta.rootFolderId);

  const handleCopyScript = async () => {
    try {
      await navigator.clipboard.writeText(appsScriptTemplate);
      setCopiedScript(true);
      setTimeout(() => setCopiedScript(false), 2500);
    } catch {
      // ignore clipboard errors in restricted frames
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-4xl w-full p-6 space-y-4 max-h-[92vh] overflow-y-auto">
        <div className="flex items-start justify-between border-b border-slate-200 pb-3">
          <div>
            <div className="text-[11px] font-semibold text-sky-700 inline-flex items-center gap-1.5">
              <Cloud className="w-3.5 h-3.5" />
              Central de Nuvem & Cofre Documental · LGPD Zero CID
            </div>
            <h3 className="font-bold text-navy-900 text-base mt-0.5">
              Sincronização Google Sheets & Arquitetura de 5 Pastas no Google Drive
            </h3>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="flex flex-wrap gap-1.5 p-1 bg-slate-100 rounded-lg text-xs w-fit">
          <button
            type="button"
            onClick={() => setActiveTab('workspace')}
            className={`px-3.5 py-1.5 rounded-md font-semibold cursor-pointer ${
              activeTab === 'workspace'
                ? 'bg-white text-navy-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            1. Google Sheets & Drive Nativo (Recomendado)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('apps_script')}
            className={`px-3.5 py-1.5 rounded-md font-semibold cursor-pointer ${
              activeTab === 'apps_script'
                ? 'bg-white text-navy-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            2. Apps Script Legado (/exec · Plano B)
          </button>
        </div>

        {/* TAB 1: NATIVE GOOGLE WORKSPACE (DRIVE + SHEETS) */}
        {activeTab === 'workspace' && (
          <div className="space-y-4 text-xs">
            {/* Connection & Auth Bar */}
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-4">
              {hasWorkspaceToken && workspaceUser ? (
                <div className="space-y-1">
                  <div className="inline-flex items-center gap-1.5 font-bold text-emerald-800">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    Conectado à Conta Google: {workspaceUser.displayName || workspaceUser.email}
                  </div>
                  <div className="text-[11px] text-slate-600">
                    {workspaceUser.email} · Acesso restrito somente aos arquivos criados pelo app ·
                    Sessão mantida apenas em memória (nunca salva no navegador)
                  </div>
                </div>
              ) : (
                <div className="space-y-1 max-w-xl">
                  <div className="font-bold text-navy-900">
                    Conecte sua Conta Google Institucional para criar pastas e sincronizar a planilha
                  </div>
                  <div className="text-[11px] text-slate-600 leading-relaxed">
                    Toda criação de pasta, atualização da planilha ou envio de PDF exige confirmação
                    explícita antes da execução. O acesso fica restrito aos arquivos criados pelo
                    CIMES Conecta 360.
                  </div>
                </div>
              )}

              <div className="flex items-center gap-2 shrink-0">
                {hasWorkspaceToken && workspaceUser ? (
                  <button
                    type="button"
                    onClick={onGoogleLogout}
                    className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Desconectar
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isLoggingIn}
                    onClick={onGoogleSignIn}
                    className="inline-flex items-center gap-2.5 px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold shadow-2xs transition-colors cursor-pointer disabled:opacity-60"
                    style={{ fontFamily: 'Roboto, "Public Sans", sans-serif' }}
                  >
                    <svg
                      version="1.1"
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 48 48"
                      className="w-4 h-4 shrink-0 block"
                    >
                      <path
                        fill="#EA4335"
                        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                      />
                      <path
                        fill="#4285F4"
                        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                      />
                      <path
                        fill="#34A853"
                        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                      />
                      <path fill="none" d="M0 0h48v48H0z" />
                    </svg>
                    <span>{isLoggingIn ? 'Conectando...' : 'Entrar com Google'}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Spreadsheet & Root Folder Action Row */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="p-4 rounded-xl border border-slate-200 bg-white space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-navy-900 inline-flex items-center gap-1.5">
                    <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
                    Planilha Oficial Multiabas (6 Abas)
                  </span>
                  {workspaceMeta.spreadsheetUrl && (
                    <a
                      href={workspaceMeta.spreadsheetUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sky-700 hover:underline font-semibold inline-flex items-center gap-1"
                    >
                      Abrir no Sheets
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  Abas sincronizadas:{' '}
                  <span className="font-mono text-slate-800">{SHEETS_TAB_NAMES.join(' · ')}</span>.
                  Beneficiários e CNS são mascarados conforme LGPD nas abas gerenciais.
                </p>
                <div className="text-[11px] font-mono text-slate-500">
                  {workspaceMeta.lastSyncAt
                    ? `Última sincronização: ${workspaceMeta.lastSyncAt}${
                        hasUnsyncedChanges ? ' · Alterações locais pendentes' : ' · Atualizado'
                      }`
                    : 'Nenhuma sincronização executada ainda.'}
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    disabled={!hasWorkspaceToken || isBusy}
                    onClick={onProvisionWorkspace}
                    className="px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-navy-900 font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-sky-700" />
                    {isProvisioned
                      ? 'Verificar / Recriar Estrutura'
                      : 'Provisionar Planilha & 5 Pastas'}
                  </button>
                  <button
                    type="button"
                    disabled={!hasWorkspaceToken || isBusy}
                    onClick={onSyncWorkspaceSheets}
                    className="px-3.5 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <CloudUpload className="w-3.5 h-3.5 text-amber-400" />
                    {isBusy ? 'Processando...' : 'Sincronizar Planilha Agora'}
                  </button>
                </div>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 bg-white space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-navy-900 inline-flex items-center gap-1.5">
                    <FolderOpen className="w-4 h-4 text-amber-600" />
                    Pasta Raiz no Google Drive
                  </span>
                  {workspaceMeta.rootFolderUrl && (
                    <a
                      href={workspaceMeta.rootFolderUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sky-700 hover:underline font-semibold inline-flex items-center gap-1"
                    >
                      Abrir Pasta Raiz
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  Hierarquia auditável por <strong>Categoria / Competência (AAAAMM) / CNES</strong>.
                  Arquivos são renomeados automaticamente sem CID-10 e limitados a 10 MB.
                </p>
                <div className="text-[11px] font-mono text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5">
                  CIMES_Conecta_360 / &lt;Categoria&gt; / &lt;AAAAMM&gt; / CNES_&lt;7dig&gt;
                </div>
                <div className="text-[11px] text-slate-500">
                  {isProvisioned
                    ? 'Estrutura de 5 pastas pronta para receber Laudos, Contratos e Comprovantes.'
                    : 'Clique em "Provisionar Planilha & 5 Pastas" após entrar com o Google.'}
                </div>
              </div>
            </div>

            {/* 5-Folder Official Taxonomy Table */}
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                <span className="font-bold text-navy-900">
                  Mapa Oficial de Pastas do Cofre Documental (Google Drive)
                </span>
                <span className="text-[11px] text-slate-500 font-mono">
                  5 subpastas obrigatórias · Zero CID
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 bg-white">
                      <th className="py-2 px-3 font-semibold">Pasta Oficial</th>
                      <th className="py-2 px-3 font-semibold">Estrutura de Subpastas</th>
                      <th className="py-2 px-3 font-semibold">Exemplo de Arquivo (Zero CID)</th>
                      <th className="py-2 px-3 font-semibold text-right">Status / Link</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {DRIVE_FOLDER_TAXONOMY.map((spec) => {
                      const folderRef = workspaceMeta.folders?.[spec.key];
                      return (
                        <tr key={spec.key} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-navy-900">{spec.label}</div>
                            <div className="font-mono text-[10px] text-slate-500">
                              {spec.folderName}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono text-slate-600">
                            {spec.subPathPattern}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-slate-700">
                            {spec.exampleFileName}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            {folderRef?.url ? (
                              <a
                                href={folderRef.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-emerald-700 hover:underline font-semibold inline-flex items-center gap-1"
                              >
                                Abrir Pasta
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            ) : (
                              <span className="text-slate-400">Aguardando provisionamento</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Pending Offline Uploads Queue */}
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 bg-amber-50/60 border-b border-slate-200 flex items-center justify-between gap-2">
                <span className="font-bold text-navy-900">
                  Fila de Pendências de Upload para o Drive ({workspaceMeta.pendingUploads.length})
                </span>
                <span className="text-[11px] text-slate-600">
                  Arquivos anexados offline ou sem login Google ficam registrados aqui até o envio
                  real.
                </span>
              </div>
              {workspaceMeta.pendingUploads.length === 0 ? (
                <div className="p-4 text-center text-[11px] text-slate-500">
                  Nenhuma pendência de envio documental. Todos os uploads desta sessão estão em dia.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 max-h-48 overflow-y-auto">
                  {workspaceMeta.pendingUploads.map((item) => (
                    <div
                      key={item.id}
                      className="p-3 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                    >
                      <div className="space-y-0.5 min-w-[220px]">
                        <div className="font-semibold text-navy-900 font-mono">
                          {item.standardizedFileName}
                        </div>
                        <div className="text-slate-500 font-mono text-[10px]">
                          Destino: {item.folderPath} · Origem: {item.originalFileName} ·{' '}
                          {item.createdAt}
                        </div>
                        {item.lastError && (
                          <div className="text-rose-700 font-medium">{item.lastError}</div>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={!hasWorkspaceToken || isBusy}
                          onClick={() => onRetryPendingUpload(item)}
                          className="px-2.5 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <RefreshCw className="w-3 h-3" />
                          Enviar ao Drive
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemovePendingUpload(item.id)}
                          className="p-1.5 rounded-lg border border-slate-200 hover:bg-rose-50 text-slate-500 hover:text-rose-700 cursor-pointer"
                          title="Remover da fila"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: LEGACY APPS SCRIPT (/exec) FALLBACK */}
        {activeTab === 'apps_script' && (
          <div className="space-y-4 text-xs">
            <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-950 leading-relaxed">
              <strong>Modo Contingência (Plano B):</strong> utilize apenas se o consórcio já mantiver
              um webhook Google Apps Script (<code className="font-mono">/exec</code>) publicado para
              disparo de e-mails ou proxy CNES. Para planilhas e pastas no Drive, prefira a aba{' '}
              <strong>1. Google Sheets & Drive Nativo</strong>.
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  URL do App da Web Google Apps Script (/exec)
                </label>
                <input
                  type="url"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://script.google.com/macros/s/.../exec"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Token de Segurança Institucional
                </label>
                <input
                  type="text"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setShowScriptCode((v) => !v)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Code2 className="w-3.5 h-3.5" />
                {showScriptCode ? 'Ocultar Código Code.gs' : 'Ver Código Code.gs (5 Pastas)'}
              </button>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!url.trim() || testingLegacy}
                  onClick={async () => {
                    setTestingLegacy(true);
                    try {
                      await onTestLegacyAppsScript({
                        url: url.trim(),
                        token: token.trim() || 'CIMES-SALINAS-PROD-2026',
                      });
                    } finally {
                      setTestingLegacy(false);
                    }
                  }}
                  className="px-3.5 py-2 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-900 font-semibold cursor-pointer disabled:opacity-50"
                >
                  {testingLegacy ? 'Testando...' : 'Testar Conexão (/exec)'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onSaveLegacyAppsScript({
                      url: url.trim(),
                      token: token.trim() || 'CIMES-SALINAS-PROD-2026',
                    })
                  }
                  className="px-4 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-semibold cursor-pointer"
                >
                  Salvar Webhook Apps Script
                </button>
              </div>
            </div>

            {showScriptCode && (
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                  <span className="font-mono font-semibold text-slate-700">
                    Code.gs — Espelho das 5 Pastas CIMES_Conecta_360
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyScript}
                    className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    {copiedScript ? (
                      <Check className="w-3 h-3 text-emerald-700" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    {copiedScript ? 'Copiado' : 'Copiar Code.gs'}
                  </button>
                </div>
                <pre className="p-3 bg-slate-900 text-slate-100 font-mono text-[11px] overflow-x-auto max-h-60">
                  {appsScriptTemplate}
                </pre>
              </div>
            )}
          </div>
        )}

        <div className="flex justify-end pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
          >
            Fechar Central de Nuvem
          </button>
        </div>
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 1B. EXPLICIT CONFIRMATION MODAL FOR ALL GOOGLE WORKSPACE MUTATIONS         */
/* -------------------------------------------------------------------------- */
interface WorkspaceConfirmModalProps {
  action: WorkspaceConfirmAction | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export const WorkspaceConfirmModal: React.FC<WorkspaceConfirmModalProps> = ({
  action,
  busy,
  onCancel,
  onConfirm,
}) => {
  if (!action) return null;

  return (
    <div className="fixed inset-0 bg-slate-900/60 z-[60] flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-4">
        <div className="flex items-start justify-between border-b border-slate-200 pb-3">
          <div>
            <div className="text-[11px] font-semibold text-amber-800 inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5" />
              {action.subtitle}
            </div>
            <h3 className="font-bold text-navy-900 text-base mt-0.5">{action.title}</h3>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="text-slate-400 hover:text-slate-700 cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-slate-700 leading-relaxed">{action.description}</p>

        <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
          <div className="font-semibold text-navy-900">{action.targetLabel}</div>
          <ul className="space-y-1 text-slate-600 list-disc pl-4">
            {action.details.map((line, i) => (
              <li key={i} className="font-mono text-[11px]">
                {line}
              </li>
            ))}
          </ul>
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 text-xs">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="px-4 py-2 rounded-lg border border-slate-300 font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`px-4 py-2 rounded-lg text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 ${
              action.tone === 'amber'
                ? 'bg-amber-700 hover:bg-amber-800'
                : 'bg-navy-900 hover:bg-navy-800'
            }`}
          >
            <CloudUpload className="w-3.5 h-3.5" />
            {busy ? 'Executando no Google...' : action.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 2. INVITE CNES MODAL (COMPLETE WITH ACTIONS)                               */
/* -------------------------------------------------------------------------- */
interface InviteCNESModalProps {
  open: boolean;
  prestadores: PrestadorCNES[];
  preselectedCnes: string;
  onClose: () => void;
  onSend: (cnes: string, email: string) => void;
}

export const InviteCNESModal: React.FC<InviteCNESModalProps> = ({
  open,
  prestadores,
  preselectedCnes,
  onClose,
  onSend,
}) => {
  const [selectedCnes, setSelectedCnes] = useState(preselectedCnes || prestadores[0]?.cnes || '');
  const [email, setEmail] = useState('');

  useEffect(() => {
    const targetCnes = preselectedCnes || prestadores[0]?.cnes || '';
    setSelectedCnes(targetCnes);
    const found = prestadores.find((p) => p.cnes === targetCnes);
    setEmail(found?.email || '');
  }, [open, preselectedCnes, prestadores]);

  if (!open) return null;

  const handleSelectChange = (newCnes: string) => {
    setSelectedCnes(newCnes);
    const found = prestadores.find((p) => p.cnes === newCnes);
    setEmail(found?.email || '');
  };

  return (
    <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <h3 className="font-bold text-navy-900 text-base inline-flex items-center gap-2">
            <Mail className="w-4 h-4 text-amber-600" />
            Convite Oficial de Credenciamento (E-mail)
          </h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-3 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Estabelecimento CNES</label>
            <select
              value={selectedCnes}
              onChange={(e) => handleSelectChange(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-medium bg-white"
            >
              {prestadores.slice(0, 200).map((p) => (
                <option key={p.cnes} value={p.cnes}>
                  {p.nome} (CNES {p.cnes} - {p.municipio})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              E-mail do Estabelecimento
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="contato@clinica.com.br"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
          >
            Cancelar
          </button>
          <button
            onClick={() => onSend(selectedCnes, email.trim())}
            className="px-4 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-xs font-semibold cursor-pointer"
          >
            Enviar Convite com Link Mágico
          </button>
        </div>
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 3. PATIENT FULL 360 & RESCHEDULE MODAL                                     */
/* -------------------------------------------------------------------------- */
export interface PatientFull360SavePayload {
  id: string;
  paciente: string;
  nomeMae: string;
  dataNascimento: string;
  cns: string;
  cpf: string;
  whatsapp: string;
  telefoneRecado: string;
  municipio: string;
  enderecoTfd: string;
  cnes: string;
  dataAgendada: string;
  horaAgendada: string;
  motivo: string;
}

interface PatientFull360ModalProps {
  journey: JornadaOCI | null;
  prestadores: PrestadorCNES[];
  onClose: () => void;
  onSave: (payload: PatientFull360SavePayload) => void;
  onOpenRaioX: (id: string) => void;
  onWhatsAppPatient: (id: string) => void;
  onWhatsAppClinic: (id: string) => void;
}

export const PatientFull360Modal: React.FC<PatientFull360ModalProps> = ({
  journey,
  prestadores,
  onClose,
  onSave,
  onOpenRaioX,
  onWhatsAppPatient,
  onWhatsAppClinic,
}) => {
  const [paciente, setPaciente] = useState('');
  const [nomeMae, setNomeMae] = useState('');
  const [dataNascimento, setDataNascimento] = useState('');
  const [cns, setCns] = useState('');
  const [cpf, setCpf] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [telefoneRecado, setTelefoneRecado] = useState('');
  const [municipio, setMunicipio] = useState('');
  const [enderecoTfd, setEnderecoTfd] = useState('');
  const [cnes, setCnes] = useState('');
  const [dataAgendada, setDataAgendada] = useState('');
  const [horaAgendada, setHoraAgendada] = useState('08:00');
  const [motivo, setMotivo] = useState('');

  useEffect(() => {
    if (!journey) return;
    setPaciente(journey.paciente || '');
    setNomeMae(journey.nomeMae || '');
    setDataNascimento(journey.dataNascimento || '');
    setCns(journey.cns || '');
    setCpf(journey.cpf || '');
    setWhatsapp(journey.whatsapp || '');
    setTelefoneRecado(journey.telefoneRecado || '');
    setMunicipio(journey.municipio || '');
    setEnderecoTfd(journey.enderecoTfd || '');
    setCnes(journey.cnes || '');
    setDataAgendada(journey.dataAgendada || '');
    setHoraAgendada(journey.horaAgendada || '08:00');
    setMotivo('');
  }, [journey]);

  if (!journey) return null;

  const ativos = prestadores.filter((p) => p.status === 'CREDENCIADO');

  return (
    <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between border-b border-slate-200 pb-3">
          <div>
            <div className="text-[11px] font-semibold text-sky-700">
              Ficha Full 360° · Cadastro Completo & Reagendamento
            </div>
            <h3 className="text-base font-bold text-navy-900 mt-0.5">
              {journey.paciente} ({journey.id})
            </h3>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        {journey.propostaReagendamento && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-900 font-semibold">
            Solicitação Recebida: {journey.propostaReagendamento}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="sm:col-span-2">
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Nome Completo do Paciente
            </label>
            <input
              type="text"
              value={paciente}
              onChange={(e) => setPaciente(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-semibold uppercase"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Nome da Mãe
            </label>
            <input
              type="text"
              value={nomeMae}
              onChange={(e) => setNomeMae(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg uppercase"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Data de Nascimento
            </label>
            <input
              type="date"
              value={dataNascimento}
              onChange={(e) => setDataNascimento(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              CNS (15 dígitos)
            </label>
            <input
              type="text"
              maxLength={15}
              value={cns}
              onChange={(e) => setCns(e.target.value.replace(/\D/g, ''))}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">CPF</label>
            <input
              type="text"
              value={cpf}
              onChange={(e) => setCpf(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              WhatsApp Principal
            </label>
            <input
              type="text"
              value={whatsapp}
              onChange={(e) => setWhatsapp(e.target.value.replace(/\D/g, ''))}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Telefone de Recado / Familiar
            </label>
            <input
              type="text"
              value={telefoneRecado}
              onChange={(e) => setTelefoneRecado(e.target.value.replace(/\D/g, ''))}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Município de Origem
            </label>
            <input
              type="text"
              value={municipio}
              onChange={(e) => setMunicipio(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-semibold"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Endereço / Comunidade Rural (TFD)
            </label>
            <input
              type="text"
              value={enderecoTfd}
              onChange={(e) => setEnderecoTfd(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>

          <div className="sm:col-span-2 p-3.5 rounded-lg bg-amber-50 border border-amber-200 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-amber-950">
                Reagendamento & Remanejamento de Estabelecimento Executor
              </span>
              <span className="text-[11px] font-mono text-amber-900">
                Janela SLA: {journey.prazoTotal || 60}d desde {journey.dataInicio || '-'}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Estabelecimento (CNES)
                </label>
                <select
                  value={cnes}
                  onChange={(e) => setCnes(e.target.value)}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-medium"
                >
                  {ativos.map((p) => (
                    <option key={p.cnes} value={p.cnes}>
                      {p.nome} ({p.municipio} · {p.slotsLivres}v)
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Nova Data Agendada
                </label>
                <input
                  type="date"
                  value={dataAgendada}
                  onChange={(e) => setDataAgendada(e.target.value)}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Horário (Expediente)
                </label>
                <input
                  type="time"
                  value={horaAgendada}
                  onChange={(e) => setHoraAgendada(e.target.value)}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-mono"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Motivo / Justificativa (obrigatório ao alterar data, horário ou clínica)
                </label>
                <select
                  value={motivo}
                  onChange={(e) => setMotivo(e.target.value)}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-medium"
                >
                  <option value="">
                    -- Selecione apenas se houver reagendamento/remanejamento --
                  </option>
                  <option value="Atendimento à Proposta de Nova Data do Paciente / TFD">
                    Atendimento à Proposta de Nova Data do Paciente / TFD
                  </option>
                  <option value="Atendimento à Proposta de Agenda da Clínica Executora">
                    Atendimento à Proposta de Agenda da Clínica Executora
                  </option>
                  <option value="Remanejamento Preventivo por Risco de Estouro SLA">
                    Remanejamento Preventivo por Risco de Estouro SLA
                  </option>
                  <option value="Preparo Clínico / Pendência de Exame Prévio">
                    Preparo Clínico / Pendência de Exame Prévio
                  </option>
                </select>
              </div>
            </div>
          </div>

          <div className="sm:col-span-2 p-3 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-[11px] font-semibold text-slate-500">
                Dossiê Documental & Auditoria
              </div>
              <div className="mt-0.5 font-mono text-[11px]">
                APAC Série 7: <strong>{journey.apacNumero || 'Não emitida'}</strong> · OB FNS:{' '}
                <strong>{journey.ordemBancariaFns || 'Pendente'}</strong>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {journey.laudoDriveUrl && (
                <a
                  href={journey.laudoDriveUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2.5 py-1.5 rounded-lg bg-emerald-100 text-emerald-900 font-semibold"
                >
                  Laudo PDF Drive
                </a>
              )}
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenRaioX(journey.id);
                }}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-navy-900 font-semibold cursor-pointer"
              >
                Abrir Raio-X 70/30
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap justify-between items-center gap-2 pt-3 border-t border-slate-200 text-xs">
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => onWhatsAppPatient(journey.id)}
              className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              Notificar Paciente
            </button>
            <button
              type="button"
              onClick={() => onWhatsAppClinic(journey.id)}
              className="px-3 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <Building2 className="w-3.5 h-3.5" />
              Notificar Clínica
            </button>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-300 font-semibold text-slate-700 cursor-pointer"
            >
              Fechar
            </button>
            <button
              type="button"
              onClick={() =>
                onSave({
                  id: journey.id,
                  paciente,
                  nomeMae,
                  dataNascimento,
                  cns,
                  cpf,
                  whatsapp,
                  telefoneRecado,
                  municipio,
                  enderecoTfd,
                  cnes,
                  dataAgendada,
                  horaAgendada,
                  motivo,
                })
              }
              className="px-4 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-semibold cursor-pointer"
            >
              Salvar Cadastro & Reagendamento
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 4. RAIO-X 70/30 MODAL                                                      */
/* -------------------------------------------------------------------------- */
interface RaioXModalProps {
  journey: JornadaOCI | null;
  onClose: () => void;
  onToggleFlag: (id: string, field: 'pago70' | 'pago30' | 'siaGlosada', val: boolean) => void;
  onOpenFull360: (id: string) => void;
}

export const RaioXModal: React.FC<RaioXModalProps> = ({
  journey,
  onClose,
  onToggleFlag,
  onOpenFull360,
}) => {
  if (!journey) return null;

  return (
    <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full p-6 space-y-4">
        <div className="flex items-start justify-between border-b border-slate-200 pb-3">
          <div>
            <div className="text-[11px] font-semibold text-amber-800">
              Raio-X 360° & Controle Dual 70/30
            </div>
            <h3 className="font-bold text-navy-900 text-base mt-0.5">
              {journey.paciente} ({journey.id})
            </h3>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
            <div className="text-[11px] font-semibold text-slate-500">
              Dados Assistenciais & Faturamento
            </div>
            <p>
              <strong>OCI:</strong> <span className="font-mono">{journey.ociCode}</span>
            </p>
            <p>
              <strong>CNES Executor:</strong> <span className="font-mono">{journey.cnes}</span>
            </p>
            <p>
              <strong>Data / Hora:</strong>{' '}
              <span className="font-mono">
                {journey.dataAgendada || '-'} às {journey.horaAgendada || '08:00'}
              </span>
            </p>
            <p>
              <strong>APAC Série 7:</strong>{' '}
              <span className="font-mono">{journey.apacNumero || 'Não emitida'}</span>
            </p>
            <p>
              <strong>Ordem Bancária FNS:</strong>{' '}
              <span className="font-mono">{journey.ordemBancariaFns || 'Não conciliada'}</span>
            </p>
          </div>

          <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
            <div className="text-[11px] font-semibold text-slate-500">
              Controles Financeiros & Glosa SIA
            </div>
            <label className="flex items-center gap-2 font-semibold text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={journey.pago70}
                onChange={(e) => onToggleFlag(journey.id, 'pago70', e.target.checked)}
              />
              1ª Parcela (70%) Paga
            </label>
            <label className="flex items-center gap-2 font-semibold text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={journey.pago30}
                onChange={(e) => onToggleFlag(journey.id, 'pago30', e.target.checked)}
              />
              2ª Parcela (30%) Paga
            </label>
            <label className="flex items-center gap-2 font-semibold text-rose-700 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(journey.siaGlosada)}
                onChange={(e) => onToggleFlag(journey.id, 'siaGlosada', e.target.checked)}
              />
              Marcar / Desmarcar Glosa SIA
            </label>
          </div>
        </div>

        <div className="flex justify-between items-center pt-2 border-t border-slate-100">
          <button
            onClick={() => {
              onClose();
              onOpenFull360(journey.id);
            }}
            className="px-3.5 py-2 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-950 text-xs font-semibold cursor-pointer"
          >
            Editar Cadastro Full / Reagendar
          </button>
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-xs font-semibold cursor-pointer"
          >
            Concluir
          </button>
        </div>
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 5. CNES FICHA 360 & EDITOR COMPLETO DE CREDENCIADO (WHATSAPP & OUTROS)     */
/* -------------------------------------------------------------------------- */
interface CNESFichaModalProps {
  prestador: PrestadorCNES | null;
  isNew?: boolean;
  cloudConfig: CloudConfig;
  onClose: () => void;
  onSave: (cnes: string, updates: PrestadorUpdatePayload) => void;
  onCreateNew?: (payload: NewPrestadorPayload) => void;
  onTestWhatsApp?: (cnes: string, phone: string, nome: string) => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const CNESFichaModal: React.FC<CNESFichaModalProps> = ({
  prestador,
  isNew = false,
  cloudConfig,
  onClose,
  onSave,
  onCreateNew,
  onTestWhatsApp,
  onNotify,
}) => {
  const [cnesInput, setCnesInput] = useState('');
  const [nome, setNome] = useState('');
  const [municipio, setMunicipio] = useState('Salinas');
  const [cnpj, setCnpj] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [email, setEmail] = useState('');
  const [capacidade, setCapacidade] = useState(30);
  const [slotsLivres, setSlotsLivres] = useState(30);
  const [endereco, setEndereco] = useState('');
  const [responsavelLegal, setResponsavelLegal] = useState('');
  const [numeroContrato, setNumeroContrato] = useState('');
  const [horarioInicio, setHorarioInicio] = useState('07:00');
  const [horarioFim, setHorarioFim] = useState('18:00');
  const [tipoNome, setTipoNome] = useState('036 - Clínica Especializada');
  const [status, setStatus] = useState<PrestadorStatus>('CREDENCIADO');
  const [loadingApi, setLoadingApi] = useState(false);

  useEffect(() => {
    if (isNew) {
      setCnesInput('');
      setNome('');
      setMunicipio('Salinas');
      setCnpj('');
      setWhatsapp('');
      setEmail('');
      setCapacidade(30);
      setSlotsLivres(30);
      setEndereco('');
      setResponsavelLegal('');
      setNumeroContrato('');
      setHorarioInicio('07:00');
      setHorarioFim('18:00');
      setTipoNome('036 - Clínica Especializada');
      setStatus('CREDENCIADO');
      return;
    }
    if (!prestador) return;
    setCnesInput(prestador.cnes || '');
    setNome(prestador.nome || '');
    setMunicipio(prestador.municipio || 'Salinas');
    setCnpj(prestador.cnpj || '');
    setWhatsapp(prestador.whatsapp || '');
    setEmail(prestador.email || '');
    setCapacidade(prestador.capacidade || 30);
    setSlotsLivres(prestador.slotsLivres ?? prestador.capacidade ?? 0);
    setEndereco(prestador.endereco || `CO_UNIDADE: ${getCoUnidade13(prestador)}`);
    setResponsavelLegal(prestador.responsavelLegal || '');
    setNumeroContrato(prestador.numeroContrato || '');
    setHorarioInicio(prestador.horarioInicio || '07:00');
    setHorarioFim(prestador.horarioFim || '18:00');
    setTipoNome(prestador.tipoNome || '036 - Clínica Especializada');
    setStatus(prestador.status || 'CREDENCIADO');
  }, [prestador, isNew]);

  if (!prestador && !isNew) return null;

  const activeCnes = isNew ? normalizeCnes7(cnesInput) : prestador?.cnes || '';
  const waValidation = validateWhatsAppNumber(whatsapp);
  const waFormatted = formatWhatsAppBR(whatsapp);
  const fichaDirectUrl = prestador
    ? getOfficialCNESFichaUrl(prestador)
    : activeCnes
    ? getOfficialCNESFichaUrl({
        cnes: activeCnes,
        nome: nome || 'Estabelecimento',
        municipio,
        tipoCodigo: '036',
        tipoNome,
        horarioInicio,
        horarioFim,
        situacaoCnes: 'ATIVO',
        status,
        capacidade,
        slotsLivres,
      })
    : 'https://cnes.datasus.gov.br/';

  const fetchLiveMS = async () => {
    const cleanCnes = normalizeCnes7(isNew ? cnesInput : prestador?.cnes);
    if (!cleanCnes || cleanCnes === '0000000') {
      onNotify('Informe primeiro o número CNES (7 dígitos) para consultar a API do MS.', 'error');
      return;
    }
    setLoadingApi(true);
    const coUnidade = prestador ? getCoUnidade13(prestador) : `315700${cleanCnes}`;
    onNotify(`Consultando CNES ${cleanCnes} nas bases oficiais do Ministério da Saúde...`, 'info');
    try {
      let data: Record<string, string> | null = null;
      if (cloudConfig.url) {
        const resProxy = await fetch(cloudConfig.url, {
          method: 'POST',
          body: JSON.stringify({
            token: cloudConfig.token,
            action: 'fetch_cnes_ms',
            cnes: cleanCnes,
            coUnidade,
            cnpj,
          }),
        });
        const jsonProxy = await resProxy.json();
        if (jsonProxy && jsonProxy.ok && jsonProxy.data) {
          data = jsonProxy.data;
        } else if (jsonProxy && jsonProxy.erro) {
          throw new Error(jsonProxy.erro);
        }
      }
      if (!data) {
        const res = await fetch(
          `https://apidadosabertos.saude.gov.br/cnes/estabelecimentos/${cleanCnes}`
        );
        if (!res.ok) {
          throw new Error(
            'Não foi possível consultar diretamente a API MS neste navegador. Preencha manualmente ou abra a Ficha CNESWeb.'
          );
        }
        data = await res.json();
      }
      if (data) {
        if (data.nome_fantasia || data.nome_razao_social) {
          setNome(data.nome_fantasia || data.nome_razao_social);
        }
        if (data.numero_cnpj || data.numero_cnpj_entidade) {
          setCnpj(data.numero_cnpj || data.numero_cnpj_entidade);
        }
        if (data.numero_telefone_estabelecimento) {
          setWhatsapp(data.numero_telefone_estabelecimento);
        }
        if (data.email_estabelecimento) {
          setEmail(data.email_estabelecimento);
        }
        if (data.endereco_estabelecimento) {
          setEndereco(
            [
              data.endereco_estabelecimento,
              data.numero_estabelecimento,
              data.bairro_estabelecimento,
              data.codigo_cep_estabelecimento ? `CEP ${data.codigo_cep_estabelecimento}` : '',
            ]
              .filter(Boolean)
              .join(', ')
          );
        }
        onNotify(
          `Dados oficiais do CNES ${cleanCnes} carregados. Revise e clique em Salvar.`,
          'success'
        );
      }
    } catch (e) {
      onNotify(
        `${(e as Error).message} Você também pode abrir a Ficha CNESWeb ao lado.`,
        'error'
      );
    } finally {
      setLoadingApi(false);
    }
  };

  const handleSubmit = () => {
    if (!waValidation.valid) {
      onNotify(waValidation.error || 'Número de WhatsApp inválido.', 'error');
      return;
    }
    const payload: PrestadorUpdatePayload = {
      nome: nome.trim() || prestador?.nome || '',
      municipio: municipio.trim() || 'Salinas',
      cnpj: cnpj.trim(),
      whatsapp: waValidation.digits,
      email: email.trim(),
      capacidade: Math.max(1, Number(capacidade || 30)),
      slotsLivres: Math.max(0, Math.min(Math.max(1, Number(capacidade || 30)), Number(slotsLivres || 0))),
      endereco: endereco.trim(),
      responsavelLegal: responsavelLegal.trim(),
      numeroContrato: numeroContrato.trim(),
      horarioInicio: horarioInicio || '07:00',
      horarioFim: horarioFim || '18:00',
      tipoNome: tipoNome.trim() || '036 - Clínica Especializada',
      status,
    };

    if (isNew && onCreateNew) {
      onCreateNew({ cnes: cnesInput, ...payload });
    } else if (prestador) {
      onSave(prestador.cnes, payload);
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full p-6 space-y-5 my-8 max-h-[92vh] overflow-y-auto">
        <div className="flex items-start justify-between border-b border-slate-200 pb-3">
          <div>
            <div className="text-[11px] font-semibold text-sky-700">
              {isNew
                ? 'Cadastro Manual de Estabelecimento Credenciado (CNES)'
                : 'Ficha Oficial CNES 360° · Edição Completa de Credenciado'}
            </div>
            <h3 className="text-base font-bold text-navy-900 mt-0.5">
              {isNew
                ? 'Novo Prestador Credenciado / Unidade Executora'
                : `${prestador?.nome} (CNES ${prestador?.cnes})`}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Seção 1: Identificação & Status */}
        <div className="space-y-3">
          <div className="text-[11px] font-bold text-slate-500">
            1. Identificação Institucional & Situação na Rede
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            {isNew && (
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Código CNES (7 dígitos) *
                </label>
                <input
                  type="text"
                  maxLength={7}
                  value={cnesInput}
                  onChange={(e) => setCnesInput(e.target.value.replace(/\D/g, ''))}
                  placeholder="Ex: 3456789"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono font-semibold"
                />
              </div>
            )}
            <div className={isNew ? 'sm:col-span-2' : 'sm:col-span-3'}>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Nome Fantasia / Razão Social *
              </label>
              <input
                type="text"
                value={nome}
                onChange={(e) => setNome(e.target.value)}
                placeholder="Ex: Clínica Santa Clara Diagnósticos"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-semibold"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">CNPJ</label>
              <input
                type="text"
                value={cnpj}
                onChange={(e) => setCnpj(e.target.value)}
                placeholder="00.000.000/0001-00"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Município Sede (MG)
              </label>
              <input
                type="text"
                list="cimes-municipios-list"
                value={municipio}
                onChange={(e) => setMunicipio(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
              <datalist id="cimes-municipios-list">
                {MUNICIPIOS_CIMES.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Status na Rede CIMES
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as PrestadorStatus)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-semibold"
              >
                <option value="CREDENCIADO">Credenciado Ativo</option>
                <option value="AGUARDANDO_JURIDICO">Aguardando Parecer Jurídico</option>
                <option value="BLOQUEADO_ANTI_GLOSA">Bloqueado Anti-Glosa</option>
              </select>
            </div>
          </div>
        </div>

        {/* Seção 2: Canais de Comunicação (WhatsApp, E-mail, Responsável) */}
        <div className="space-y-3 pt-3 border-t border-slate-100">
          <div className="text-[11px] font-bold text-slate-500">
            2. Canais de Comunicação (WhatsApp, E-mail & Responsável Legal)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                WhatsApp da Clínica (com DDD) *
              </label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={whatsapp}
                  onChange={(e) => setWhatsapp(e.target.value)}
                  placeholder="38999112233"
                  className={`flex-1 px-3 py-2 border rounded-lg font-mono ${
                    waValidation.valid
                      ? 'border-slate-300 focus:border-sky-600'
                      : 'border-rose-400 bg-rose-50'
                  }`}
                />
                {onTestWhatsApp && waValidation.valid && waValidation.digits.length >= 10 && (
                  <button
                    type="button"
                    onClick={() =>
                      onTestWhatsApp(
                        activeCnes || '0000000',
                        waValidation.digits,
                        nome.trim() || prestador?.nome || 'Clínica'
                      )
                    }
                    className="px-2.5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    Testar
                  </button>
                )}
              </div>
              <div className="text-[11px] mt-1 font-mono">
                {!waValidation.valid ? (
                  <span className="text-rose-700">{waValidation.error}</span>
                ) : waFormatted ? (
                  <span className="text-emerald-700">Formato pronto: +55 {waFormatted}</span>
                ) : (
                  <span className="text-amber-700">
                    Sem WhatsApp — necessário para alertas de agenda e reagendamento.
                  </span>
                )}
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                E-mail Institucional / Faturamento
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="faturamento@clinica.com.br"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Responsável Legal / Técnico
              </label>
              <input
                type="text"
                value={responsavelLegal}
                onChange={(e) => setResponsavelLegal(e.target.value)}
                placeholder="Ex: Dr(a). Nome Completo"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Número do Contrato / Edital
              </label>
              <input
                type="text"
                value={numeroContrato}
                onChange={(e) => setNumeroContrato(e.target.value)}
                placeholder="Ex: CONTRATO-CIMES-014/2026"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
              />
            </div>
          </div>
        </div>

        {/* Seção 3: Capacidade, Expediente & Endereço */}
        <div className="space-y-3 pt-3 border-t border-slate-100">
          <div className="text-[11px] font-bold text-slate-500">
            3. Capacidade de Vagas, Expediente & Endereço
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Capacidade Mensal
              </label>
              <input
                type="number"
                min={1}
                value={capacidade}
                onChange={(e) => setCapacidade(Math.max(1, Number(e.target.value || 1)))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono font-semibold"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Vagas Livres Atuais
              </label>
              <input
                type="number"
                min={0}
                max={capacidade}
                value={slotsLivres}
                onChange={(e) =>
                  setSlotsLivres(Math.max(0, Math.min(capacidade, Number(e.target.value || 0))))
                }
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono font-semibold"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Abertura
              </label>
              <input
                type="time"
                value={horarioInicio}
                onChange={(e) => setHorarioInicio(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Fechamento
              </label>
              <input
                type="time"
                value={horarioFim}
                onChange={(e) => setHorarioFim(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Tipo de Estabelecimento CNES
              </label>
              <input
                type="text"
                value={tipoNome}
                onChange={(e) => setTipoNome(e.target.value)}
                placeholder="Ex: 036 - Clínica Especializada"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Endereço Completo / CO_UNIDADE DATASUS
              </label>
              <input
                type="text"
                value={endereco}
                onChange={(e) => setEndereco(e.target.value)}
                placeholder="Rua, Número, Bairro, CEP"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap justify-between items-center gap-2 pt-3 border-t border-slate-200 text-xs">
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={fetchLiveMS}
              disabled={loadingApi}
              className="px-3 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <CloudDownload className="w-3.5 h-3.5" />
              {loadingApi ? 'Consultando...' : 'Puxar Dados Oficiais API MS'}
            </button>
            <a
              href={fichaDirectUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-2 rounded-lg border border-sky-200 bg-sky-50 text-sky-900 font-semibold inline-flex items-center gap-1"
            >
              Ficha CNESWeb
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-300 font-semibold text-slate-700 cursor-pointer"
            >
              Fechar
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              className="px-4 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-semibold cursor-pointer"
            >
              {isNew ? 'Cadastrar Credenciado' : 'Salvar Alterações CNES'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 6. BULK PREVENTIVE ANTI-LOSS REMINDERS & CONFIG MODAL                      */
/* -------------------------------------------------------------------------- */
interface BulkRemindersModalProps {
  open: boolean;
  initialTab?: 'pacientes' | 'oci' | 'config';
  state: CimesState;
  onClose: () => void;
  onWhatsAppPatient: (id: string, stageCode?: ReminderAlertCode, useBackupPhone?: boolean) => void;
  onWhatsAppClinic: (id: string, stageCode?: ReminderAlertCode) => void;
  onSendClinicEmail: (cnes: string) => void;
  onOpenFull360: (id: string) => void;
  onMarkBuscaAtivaAps: (id: string) => void;
  onSaveReminderConfig: (cfg: ReminderConfig) => void;
}

export const BulkRemindersModal: React.FC<BulkRemindersModalProps> = ({
  open,
  initialTab = 'pacientes',
  state,
  onClose,
  onWhatsAppPatient,
  onWhatsAppClinic,
  onSendClinicEmail,
  onOpenFull360,
  onMarkBuscaAtivaAps,
  onSaveReminderConfig,
}) => {
  const [activeTab, setActiveTab] = useState<'pacientes' | 'oci' | 'config'>(initialTab);
  const [draftCfg, setDraftCfg] = useState<ReminderConfig>(state.reminderConfig);

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
      setDraftCfg({ ...DEFAULT_REMINDER_CONFIG, ...state.reminderConfig });
    }
  }, [open, initialTab, state.reminderConfig]);

  const allAlerts = useMemo(() => evaluateAllReminders(state), [state]);
  const patientAlerts = useMemo(
    () => allAlerts.filter((a) => a.track === 'PACIENTE'),
    [allAlerts]
  );
  const ociAlerts = useMemo(() => allAlerts.filter((a) => a.track === 'OCI'), [allAlerts]);
  const withinWindow = isWithinDispatchWindow(state.reminderConfig);

  if (!open) return null;

  const updateNum = (field: keyof ReminderConfig, val: string, min = 1, max = 96) => {
    const parsed = Math.max(min, Math.min(max, Number(val || min)));
    setDraftCfg((prev) => ({ ...prev, [field]: parsed }));
  };

  return (
    <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between border-b border-slate-200 pb-3">
          <div>
            <div className="text-[11px] font-semibold text-amber-800 inline-flex items-center gap-1.5">
              <Bell className="w-3.5 h-3.5" />
              Motor Anti-Perda PMAE · Proteção Dupla (Paciente + Prazo OCI)
            </div>
            <h3 className="font-bold text-navy-900 text-base mt-0.5">
              Central de Lembretes, Escalonamento APS/TFD & Configurações
            </h3>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* LGPD Dispatch Window Banner */}
        <div
          className={`px-3.5 py-2.5 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2 ${
            withinWindow
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-amber-50 border-amber-200 text-amber-900'
          }`}
        >
          <span className="inline-flex items-center gap-1.5 font-medium">
            <Clock className="w-3.5 h-3.5 shrink-0" />
            Janela Comercial LGPD: {state.reminderConfig.horarioInicioDisparo} às{' '}
            {state.reminderConfig.horarioFimDisparo} ·{' '}
            {withinWindow
              ? 'Horário adequado para disparos humanizados.'
              : 'Fora do horário comercial — prefira agendar para o próximo expediente.'}
          </span>
          <span className="inline-flex items-center gap-1 font-semibold text-[11px]">
            <ShieldCheck className="w-3.5 h-3.5" />
            Política Zero CID ativa
          </span>
        </div>

        {/* 3-Tab Switcher */}
        <div className="flex flex-wrap gap-1.5 p-1 bg-slate-100 rounded-lg text-xs w-fit">
          <button
            onClick={() => setActiveTab('pacientes')}
            className={`px-3.5 py-1.5 rounded-md font-semibold cursor-pointer ${
              activeTab === 'pacientes'
                ? 'bg-white text-navy-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            1. Anti-Perda Paciente ({patientAlerts.length})
          </button>
          <button
            onClick={() => setActiveTab('oci')}
            className={`px-3.5 py-1.5 rounded-md font-semibold cursor-pointer ${
              activeTab === 'oci'
                ? 'bg-white text-navy-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            2. Anti-Perda OCI / Clínicas ({ociAlerts.length})
          </button>
          <button
            onClick={() => setActiveTab('config')}
            className={`px-3.5 py-1.5 rounded-md font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'config'
                ? 'bg-white text-navy-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Settings2 className="w-3.5 h-3.5" />
            3. Configurar Régua
          </button>
        </div>

        {/* TAB 1: ANTI-PERDA PACIENTE */}
        {activeTab === 'pacientes' && (
          <div className="space-y-2.5 text-xs max-h-[420px] overflow-y-auto">
            {patientAlerts.length === 0 ? (
              <p className="text-slate-500 py-8 text-center">
                Nenhum paciente em risco de absenteísmo ou pendência na janela configurada.
              </p>
            ) : (
              patientAlerts.map((alert) => {
                const j = state.jornadas.find((x) => x.id === alert.journeyId);
                if (!j) return null;
                return (
                  <div
                    key={`${alert.journeyId}-${alert.code}`}
                    className={`p-3.5 rounded-lg border flex flex-wrap items-start justify-between gap-3 ${
                      alert.severity === 'CRITICO'
                        ? 'border-rose-200 bg-rose-50/40'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="space-y-1 flex-1 min-w-[220px]">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`text-[11px] font-bold ${
                            alert.severity === 'CRITICO'
                              ? 'text-rose-700'
                              : alert.severity === 'ATENCAO'
                              ? 'text-amber-700'
                              : 'text-sky-700'
                          }`}
                        >
                          {alert.badgeLabel}
                        </span>
                        <span className="font-semibold text-navy-900">{j.paciente}</span>
                        <span className="font-mono text-[11px] text-slate-400">({j.id})</span>
                      </div>
                      <div className="text-slate-700">{alert.description}</div>
                      <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                        {j.municipio}/MG · Exame: {j.dataAgendada} {j.horaAgendada} · Envios:{' '}
                        {j.lembretesPacienteCount || 0}x
                        {j.telefoneRecado ? ` · Recado: ${j.telefoneRecado}` : ''}
                        {j.buscaAtivaApsAcionada ? ' · Busca Ativa APS Acionada' : ''}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5 shrink-0">
                      {alert.code === 'BUSCA_ATIVA_APS' && (
                        <>
                          {j.telefoneRecado && (
                            <button
                              onClick={() => onWhatsAppPatient(j.id, 'BUSCA_ATIVA_APS', true)}
                              className="px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <PhoneCall className="w-3 h-3" />
                              WhatsApp Recado
                            </button>
                          )}
                          <button
                            onClick={() => onMarkBuscaAtivaAps(j.id)}
                            className="px-3 py-1.5 rounded-lg border border-rose-300 bg-white hover:bg-rose-50 text-rose-800 font-semibold cursor-pointer"
                          >
                            {j.buscaAtivaApsAcionada ? 'APS Notificada' : 'Acionar APS/TFD'}
                          </button>
                        </>
                      )}
                      {alert.code !== 'REAGENDAMENTO_ABERTO' && (
                        <button
                          onClick={() => onWhatsAppPatient(j.id, alert.code, false)}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer"
                        >
                          WhatsApp Zero CID
                        </button>
                      )}
                      <button
                        onClick={() => {
                          onClose();
                          onOpenFull360(j.id);
                        }}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-navy-900 font-semibold cursor-pointer"
                      >
                        Reagendar
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* TAB 2: ANTI-PERDA OCI / CLÍNICAS */}
        {activeTab === 'oci' && (
          <div className="space-y-2.5 text-xs max-h-[420px] overflow-y-auto">
            {ociAlerts.length === 0 ? (
              <p className="text-slate-500 py-8 text-center">
                Nenhuma OCI em risco de estouro de prazo fatal ou atraso de laudo no momento.
              </p>
            ) : (
              ociAlerts.map((alert) => {
                const j = state.jornadas.find((x) => x.id === alert.journeyId);
                if (!j) return null;
                const prest = state.prestadores.find((p) => p.cnes === j.cnes);
                return (
                  <div
                    key={`${alert.journeyId}-${alert.code}`}
                    className={`p-3.5 rounded-lg border flex flex-wrap items-start justify-between gap-3 ${
                      alert.severity === 'CRITICO'
                        ? 'border-rose-200 bg-rose-50/40'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="space-y-1 flex-1 min-w-[220px]">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`text-[11px] font-bold inline-flex items-center gap-1 ${
                            alert.severity === 'CRITICO'
                              ? 'text-rose-700'
                              : alert.severity === 'ATENCAO'
                              ? 'text-amber-700'
                              : 'text-sky-700'
                          }`}
                        >
                          {alert.severity === 'CRITICO' && <AlertTriangle className="w-3 h-3" />}
                          {alert.badgeLabel}
                        </span>
                        <span className="font-semibold text-navy-900">
                          {prest?.nome || `CNES ${j.cnes}`}
                        </span>
                      </div>
                      <div className="text-slate-700">{alert.description}</div>
                      <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                        Prot. {j.id} · {j.paciente} · OCI {j.ociCode} · Restam {j.diasRestantes}d de{' '}
                        {j.prazoTotal}d
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5 shrink-0">
                      <button
                        onClick={() => onWhatsAppClinic(j.id, alert.code)}
                        className="px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold cursor-pointer"
                      >
                        Cobrar WhatsApp
                      </button>
                      <button
                        onClick={() => onSendClinicEmail(j.cnes)}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-navy-900 font-semibold cursor-pointer"
                      >
                        Cobrar E-mail
                      </button>
                      {(alert.code === 'SALVAMENTO_OCI' || alert.code === 'ATRASO_CRITICO_48H') && (
                        <button
                          onClick={() => {
                            onClose();
                            onOpenFull360(j.id);
                          }}
                          className="px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-semibold cursor-pointer"
                        >
                          Remanejar Clínica
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* TAB 3: CONFIGURAÇÕES DA RÉGUA ANTI-PERDA */}
        {activeTab === 'config' && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Bloco A: Régua Anti-Perda do Paciente */}
              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3">
                <div className="font-bold text-navy-900 border-b border-slate-200 pb-2">
                  Trilha A · Régua Anti-Perda do Paciente (Zero No-Show)
                </div>

                <div className="grid grid-cols-2 gap-2.5 items-center">
                  <label className="flex items-center gap-2 font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draftCfg.pacienteD7Ativo}
                      onChange={(e) =>
                        setDraftCfg((p) => ({ ...p, pacienteD7Ativo: e.target.checked }))
                      }
                    />
                    Pré-Aviso + TFD (D-X)
                  </label>
                  <input
                    type="number"
                    min={4}
                    max={15}
                    value={draftCfg.pacienteD7Dias}
                    onChange={(e) => updateNum('pacienteD7Dias', e.target.value, 4, 15)}
                    className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-mono text-right"
                  />

                  <label className="flex items-center gap-2 font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draftCfg.pacienteD3Ativo}
                      onChange={(e) =>
                        setDraftCfg((p) => ({ ...p, pacienteD3Ativo: e.target.checked }))
                      }
                    />
                    Confirmação Obrig. (D-X)
                  </label>
                  <input
                    type="number"
                    min={2}
                    max={6}
                    value={draftCfg.pacienteD3Dias}
                    onChange={(e) => updateNum('pacienteD3Dias', e.target.value, 2, 6)}
                    className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-mono text-right"
                  />

                  <label className="flex items-center gap-2 font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draftCfg.pacienteD1Ativo}
                      onChange={(e) =>
                        setDraftCfg((p) => ({ ...p, pacienteD1Ativo: e.target.checked }))
                      }
                    />
                    Check Final Docs (D-X)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={2}
                    value={draftCfg.pacienteD1Dias}
                    onChange={(e) => updateNum('pacienteD1Dias', e.target.value, 1, 2)}
                    className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-mono text-right"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Escalonar p/ Recado + Busca Ativa APS (horas antes sem resposta)
                  </label>
                  <input
                    type="number"
                    min={12}
                    max={96}
                    value={draftCfg.escalonarRecadoApsHorasAntes}
                    onChange={(e) =>
                      updateNum('escalonarRecadoApsHorasAntes', e.target.value, 12, 96)
                    }
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white font-mono"
                  />
                </div>

                <label className="flex items-center gap-2 font-medium text-slate-700 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={draftCfg.notificarTfdMunicipalD7}
                    onChange={(e) =>
                      setDraftCfg((p) => ({ ...p, notificarTfdMunicipalD7: e.target.checked }))
                    }
                  />
                  Incluir alerta de reserva TFD Municipal no pré-aviso D-7
                </label>
              </div>

              {/* Bloco B: Régua Anti-Perda da OCI */}
              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3">
                <div className="font-bold text-navy-900 border-b border-slate-200 pb-2">
                  Trilha B · Régua Anti-Perda da OCI (Prazo 30d/60d & Glosa)
                </div>

                <div className="grid grid-cols-2 gap-2.5 items-center">
                  <label className="font-medium text-slate-700">SLA Aceite Clínica (dias)</label>
                  <input
                    type="number"
                    min={1}
                    max={7}
                    value={draftCfg.clinicaAceitePrazoDias}
                    onChange={(e) => updateNum('clinicaAceitePrazoDias', e.target.value, 1, 7)}
                    className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-mono text-right"
                  />

                  <label className="font-medium text-slate-700">Cobrar Laudo Pós-Exame (D+)</label>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={draftCfg.laudoPosExameAlertaDias}
                    onChange={(e) => updateNum('laudoPosExameAlertaDias', e.target.value, 1, 10)}
                    className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-mono text-right"
                  />

                  <label className="font-medium text-slate-700">Laudo Crítico / Bloqueio (D+)</label>
                  <input
                    type="number"
                    min={2}
                    max={15}
                    value={draftCfg.laudoPosExameCriticoDias}
                    onChange={(e) => updateNum('laudoPosExameCriticoDias', e.target.value, 2, 15)}
                    className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-mono text-right"
                  />

                  <label className="font-medium text-slate-700">Alerta Oncologia 30d (&le; dias)</label>
                  <input
                    type="number"
                    min={5}
                    max={20}
                    value={draftCfg.slaOncologiaAlertaDias}
                    onChange={(e) => updateNum('slaOncologiaAlertaDias', e.target.value, 5, 20)}
                    className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-mono text-right"
                  />

                  <label className="font-medium text-slate-700">Alerta Geral 60d (&le; dias)</label>
                  <input
                    type="number"
                    min={8}
                    max={30}
                    value={draftCfg.slaGeralAlertaDias}
                    onChange={(e) => updateNum('slaGeralAlertaDias', e.target.value, 8, 30)}
                    className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-mono text-right"
                  />

                  <label className="font-semibold text-rose-800">Zona Vermelha Salvamento (&le; dias)</label>
                  <input
                    type="number"
                    min={2}
                    max={15}
                    value={draftCfg.slaZonaVermelhaDias}
                    onChange={(e) => updateNum('slaZonaVermelhaDias', e.target.value, 2, 15)}
                    className="px-2.5 py-1.5 border border-rose-300 rounded-lg bg-white font-mono text-right font-bold text-rose-800"
                  />

                  <label className="font-bold text-rose-900">
                    Atraso Crítico Urgente (&le; horas p/ vencer)
                  </label>
                  <input
                    type="number"
                    min={6}
                    max={168}
                    value={draftCfg.atrasoCriticoHorasAntesVencimento ?? 48}
                    onChange={(e) =>
                      updateNum('atrasoCriticoHorasAntesVencimento', e.target.value, 6, 168)
                    }
                    className="px-2.5 py-1.5 border-2 border-rose-400 rounded-lg bg-rose-50 font-mono text-right font-bold text-rose-900"
                  />
                </div>
              </div>
            </div>

            {/* Bloco C: Governança & LGPD */}
            <div className="p-4 rounded-xl border border-slate-200 bg-white grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Início Expediente Disparo
                </label>
                <input
                  type="time"
                  value={draftCfg.horarioInicioDisparo}
                  onChange={(e) =>
                    setDraftCfg((p) => ({ ...p, horarioInicioDisparo: e.target.value }))
                  }
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Fim Expediente Disparo
                </label>
                <input
                  type="time"
                  value={draftCfg.horarioFimDisparo}
                  onChange={(e) =>
                    setDraftCfg((p) => ({ ...p, horarioFimDisparo: e.target.value }))
                  }
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Máx. Tentativas sem Resposta
                </label>
                <input
                  type="number"
                  min={1}
                  max={6}
                  value={draftCfg.maxLembretesSemResposta}
                  onChange={(e) => updateNum('maxLembretesSemResposta', e.target.value, 1, 6)}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDraftCfg({ ...DEFAULT_REMINDER_CONFIG })}
                className="px-3.5 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Restaurar Padrão PMAE
              </button>
              <button
                type="button"
                onClick={() => {
                  onSaveReminderConfig(draftCfg);
                  setActiveTab('pacientes');
                }}
                className="px-4 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-semibold cursor-pointer"
              >
                Salvar Regras Anti-Perda
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 7. CLINIC SINGLE & BATCH RESCHEDULE MODALS                                 */
/* -------------------------------------------------------------------------- */
interface ClinicRescheduleModalProps {
  mode: 'single' | 'batch' | null;
  journey?: JornadaOCI | null;
  cnes?: string;
  openCount?: number;
  onClose: () => void;
  onSubmitSingle: (id: string, novaData: string, novaHora: string, motivo: string) => void;
  onSubmitBatch: (
    cnes: string,
    oldDate: string,
    newDate: string,
    newHora: string,
    motivo: string
  ) => void;
}

export const ClinicRescheduleModal: React.FC<ClinicRescheduleModalProps> = ({
  mode,
  journey,
  cnes,
  openCount,
  onClose,
  onSubmitSingle,
  onSubmitBatch,
}) => {
  const [oldDate, setOldDate] = useState('');
  const [newDate, setNewDate] = useState('');
  const [newHora, setNewHora] = useState('08:00');
  const [motivo, setMotivo] = useState('');

  useEffect(() => {
    setOldDate('');
    setNewDate(journey?.dataAgendada || new Date().toISOString().slice(0, 10));
    setNewHora(journey?.horaAgendada || '08:00');
    setMotivo('');
  }, [mode, journey, cnes]);

  if (!mode) return null;

  return (
    <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-4">
        <div className="flex items-start justify-between border-b border-slate-200 pb-3">
          <div>
            <div className="text-[11px] font-semibold text-amber-800">
              {mode === 'single'
                ? 'Proposta de Nova Data / Horário pela Clínica'
                : 'Proposta de Reagendamento em Massa (Lote)'}
            </div>
            <h3 className="font-bold text-navy-900 text-base mt-0.5">
              {mode === 'single' && journey
                ? `${journey.paciente} (${journey.id})`
                : `Remarcar Agendamentos Pendentes (CNES ${cnes})`}
            </h3>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          {mode === 'batch' && (
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Filtrar Data Atual (Opcional)
              </label>
              <input
                type="date"
                value={oldDate}
                onChange={(e) => setOldDate(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
              />
            </div>
          )}
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Nova Data Sugerida *
            </label>
            <input
              type="date"
              value={newDate}
              min={new Date().toISOString().slice(0, 10)}
              onChange={(e) => setNewDate(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Novo Horário Sugerido *
            </label>
            <input
              type="time"
              value={newHora}
              onChange={(e) => setNewHora(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block font-semibold text-slate-700 mb-1">
              Justificativa Operacional da Clínica *
            </label>
            <input
              type="text"
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder="Ex: Ajuste de escala médica / manutenção preventiva"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        {mode === 'batch' && (
          <p className="text-[11px] text-slate-500">
            Total de agendamentos abertos nesta unidade: <strong>{openCount || 0}</strong>.
          </p>
        )}

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
          >
            Cancelar
          </button>
          <button
            onClick={() => {
              if (mode === 'single' && journey) {
                onSubmitSingle(journey.id, newDate, newHora, motivo.trim());
              } else if (mode === 'batch' && cnes) {
                onSubmitBatch(cnes, oldDate, newDate, newHora, motivo.trim());
              }
            }}
            className="px-4 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-xs font-semibold cursor-pointer"
          >
            Enviar Proposta à Regulação CIMES
          </button>
        </div>
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 8. WHATSAPP HUMANIZED MESSAGE PREVIEW MODAL (IFRAME-SAFE)                  */
/* -------------------------------------------------------------------------- */
interface WhatsAppPreviewModalProps {
  payload: WhatsAppPreviewPayload | null;
  onClose: () => void;
}

export const WhatsAppPreviewModal: React.FC<WhatsAppPreviewModalProps> = ({ payload, onClose }) => {
  const [copied, setCopied] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiResult, setAiResult] = useState<SmartReminderAiResult | null>(null);
  const [useAiMessage, setUseAiMessage] = useState(false);
  const [rescheduleApplied, setRescheduleApplied] = useState(false);

  useEffect(() => {
    setCopied(false);
    setAiLoading(false);
    setAiError(null);
    setAiResult(null);
    setUseAiMessage(false);
    setRescheduleApplied(false);
  }, [payload]);

  if (!payload) return null;

  const smartCtx = payload.patientSmartReminderContext;
  const activeMessage = useAiMessage && aiResult ? aiResult.whatsappMessage : payload.message;
  const waHref = `https://wa.me/55${payload.phone}?text=${encodeURIComponent(activeMessage)}`;

  const formatDateBR = (iso: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
    const [y, m, d] = iso.split('-');
    return `${d}/${m}/${y}`;
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeMessage);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // ignore clipboard errors in restricted frames
    }
  };

  const handleGenerateSmartReminder = async () => {
    if (!smartCtx) return;
    setAiLoading(true);
    setAiError(null);
    setRescheduleApplied(false);
    try {
      const response = await fetch('/api/ai/smart-patient-reminder', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          protocolId: smartCtx.protocolId,
          firstName: smartCtx.firstName,
          municipio: smartCtx.municipio,
          clinicName: smartCtx.clinicName,
          clinicAddress: smartCtx.clinicAddress,
          clinicHours: smartCtx.clinicHours,
          currentDate: smartCtx.currentDate,
          currentTime: smartCtx.currentTime,
          daysRemainingSla: smartCtx.daysRemainingSla,
          absenceRiskLevel: smartCtx.analysis.riskLevel,
          detectedPatterns: smartCtx.analysis.detectedPatterns,
          candidateSlots: smartCtx.analysis.candidateSlots,
          magicLink: smartCtx.magicLink,
        }),
      });

      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error(
          'O endpoint de IA requer o servidor Express CIMES ativo (indisponível em hospedagem estática).'
        );
      }
      const data = await response.json();
      if (!response.ok || !data?.ok || !data?.result) {
        throw new Error(data?.error || `Falha na geração inteligente (HTTP ${response.status}).`);
      }
      setAiResult(data.result as SmartReminderAiResult);
      setUseAiMessage(true);
    } catch (err: unknown) {
      setAiError(
        err instanceof Error
          ? err.message
          : 'Não foi possível gerar o Lembrete Inteligente via IA agora.'
      );
    } finally {
      setAiLoading(false);
    }
  };

  const handleApplySuggestedSlot = () => {
    if (!smartCtx || !aiResult || !payload.onApplyAiReschedule) return;
    payload.onApplyAiReschedule(
      smartCtx.journeyId,
      aiResult.suggestedDate,
      aiResult.suggestedTime,
      `Sugestão IA (Risco ${smartCtx.analysis.riskLevel}): ${aiResult.slotRationale}`
    );
    setRescheduleApplied(true);
  };

  const riskTone =
    smartCtx?.analysis.riskLevel === 'ALTO'
      ? 'text-red-700 bg-red-50 border-red-200'
      : smartCtx?.analysis.riskLevel === 'MODERADO'
      ? 'text-amber-800 bg-amber-50 border-amber-200'
      : 'text-emerald-800 bg-emerald-50 border-emerald-200';

  return (
    <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
      <div
        className={`bg-white border border-slate-200 rounded-xl w-full p-6 space-y-4 max-h-[92vh] overflow-y-auto ${
          smartCtx ? 'max-w-2xl' : 'max-w-lg'
        }`}
      >
        <div className="flex items-start justify-between border-b border-slate-200 pb-3">
          <div>
            <div className="text-[11px] font-semibold text-emerald-700">{payload.title}</div>
            <h3 className="font-bold text-navy-900 text-base mt-0.5">
              {payload.recipientName}{' '}
              <span className="font-mono text-xs text-slate-500 font-normal tabular-nums">
                (+55 {payload.phone})
              </span>
            </h3>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        {smartCtx && (
          <div className="border border-slate-200 rounded-lg bg-slate-50/70 p-4 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-xs font-bold text-navy-900">
                  <Sparkles className="w-4 h-4 text-sky-700 shrink-0" />
                  <span>Lembrete Inteligente via IA · Anti-Absenteísmo (Zero CID)</span>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600 tabular-nums">
                  <span>
                    Risco de ausência:{' '}
                    <strong className={`px-1.5 py-0.5 rounded border text-[10px] ${riskTone}`}>
                      {smartCtx.analysis.riskLevel} ({smartCtx.analysis.riskScore}/100)
                    </strong>
                  </span>
                  <span>
                    Janela da clínica: <strong className="text-slate-800">{smartCtx.clinicHours}</strong>
                  </span>
                  <span>
                    Vagas disponíveis:{' '}
                    <strong className="text-slate-800">{smartCtx.analysis.candidateSlots.length} opções livres</strong>
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={handleGenerateSmartReminder}
                disabled={aiLoading || smartCtx.analysis.candidateSlots.length === 0}
                className="px-3.5 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {aiLoading ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Analisando padrões...
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    {aiResult ? 'Regerar com IA' : 'Gerar Lembrete Inteligente via IA'}
                  </>
                )}
              </button>
            </div>

            <div className="border-t border-slate-200/80 pt-2.5">
              <div className="text-[11px] font-semibold text-slate-600 mb-1">
                Padrões detectados nesta jornada ({smartCtx.municipio}/MG):
              </div>
              <ul className="space-y-1 text-xs text-slate-700">
                {smartCtx.analysis.detectedPatterns.slice(0, 4).map((pattern, idx) => (
                  <li key={idx} className="flex items-start gap-1.5">
                    <span className="text-slate-400 select-none">•</span>
                    <span>{pattern}</span>
                  </li>
                ))}
              </ul>
            </div>

            {aiError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                <span>{aiError}</span>
              </div>
            )}

            {aiResult && (
              <div className="rounded-lg border border-sky-200 bg-white p-3.5 space-y-2.5">
                <div className="text-xs text-slate-700 leading-relaxed">
                  <span className="font-semibold text-navy-900">Diagnóstico de ausência (IA): </span>
                  {aiResult.absenceAnalysis}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-2.5">
                  <div className="space-y-0.5">
                    <div className="text-[11px] font-semibold text-sky-800 inline-flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5" />
                      Reagendamento sugerido dentro da janela ({smartCtx.clinicHours}):
                    </div>
                    <div className="text-sm font-bold text-navy-900 tabular-nums">
                      {formatDateBR(aiResult.suggestedDate)} às {aiResult.suggestedTime}
                    </div>
                    <div className="text-[11px] text-slate-600">{aiResult.slotRationale}</div>
                  </div>

                  {payload.onApplyAiReschedule && (
                    <button
                      type="button"
                      onClick={handleApplySuggestedSlot}
                      disabled={rescheduleApplied}
                      className={`px-3 py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                        rescheduleApplied
                          ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                          : 'bg-sky-700 hover:bg-sky-800 text-white'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {rescheduleApplied ? 'Reagendamento Aplicado' : 'Aplicar Reagendamento Sugerido'}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-slate-600">
              {useAiMessage && aiResult
                ? 'Prévia da Mensagem WhatsApp (Gerada via IA · Zero CID)'
                : 'Prévia da Mensagem WhatsApp (Modelo Padrão · Zero CID)'}
            </span>
            {aiResult && (
              <div className="inline-flex rounded-md border border-slate-200 bg-slate-100 p-0.5 text-[11px] font-semibold">
                <button
                  type="button"
                  onClick={() => setUseAiMessage(true)}
                  className={`px-2 py-0.5 rounded cursor-pointer ${
                    useAiMessage ? 'bg-white text-navy-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Texto IA
                </button>
                <button
                  type="button"
                  onClick={() => setUseAiMessage(false)}
                  className={`px-2 py-0.5 rounded cursor-pointer ${
                    !useAiMessage ? 'bg-white text-navy-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Texto Padrão
                </button>
              </div>
            )}
          </div>
          <pre className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 text-xs text-slate-800 whitespace-pre-wrap font-sans leading-relaxed max-h-60 overflow-y-auto">
            {activeMessage}
          </pre>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
          <div className="flex flex-wrap gap-1.5">
            <button
              onClick={handleCopy}
              className="px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copiado' : 'Copiar Texto'}
            </button>
            {payload.onOpenMagicLink && (
              <button
                onClick={() => {
                  onClose();
                  payload.onOpenMagicLink?.();
                }}
                className="px-3 py-2 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-900 font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                {payload.magicLinkLabel || 'Testar Link Mágico'}
              </button>
            )}
          </div>
          <a
            href={waHref}
            target="_blank"
            rel="noopener noreferrer"
            className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            Abrir no WhatsApp
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 9. CIMES COUNTER-PROPOSAL MODAL (CENTRAL CIMES -> CLÍNICA)                 */
/* -------------------------------------------------------------------------- */
interface CimesCounterProposalModalProps {
  journey: JornadaOCI | null;
  prestador?: PrestadorCNES;
  onClose: () => void;
  onSubmit: (
    journeyId: string,
    novaData: string,
    novaHora: string,
    motivo: string,
    openWhatsAppAfter: boolean
  ) => void;
}

export const CimesCounterProposalModal: React.FC<CimesCounterProposalModalProps> = ({
  journey,
  prestador,
  onClose,
  onSubmit,
}) => {
  const [novaData, setNovaData] = useState('');
  const [novaHora, setNovaHora] = useState('08:30');
  const [motivo, setMotivo] = useState('');
  const [openWhatsAppAfter, setOpenWhatsAppAfter] = useState(true);

  useEffect(() => {
    if (!journey) return;
    setNovaData(journey.propostaPendente?.novaData || journey.dataAgendada || new Date().toISOString().slice(0, 10));
    setNovaHora(journey.propostaPendente?.novaHora || journey.horaAgendada || '08:30');
    setMotivo('');
    setOpenWhatsAppAfter(true);
  }, [journey]);

  if (!journey) return null;

  return (
    <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-4">
        <div className="flex items-start justify-between border-b border-slate-200 pb-3">
          <div>
            <div className="text-[11px] font-semibold text-sky-700">
              Contraproposta da Central de Regulação CIMES → Clínica
            </div>
            <h3 className="font-bold text-navy-900 text-base mt-0.5">
              {journey.paciente}{' '}
              <span className="font-mono text-xs text-slate-500 font-normal">({journey.id})</span>
            </h3>
            <div className="text-[11px] text-slate-500 mt-0.5">
              {prestador ? `${prestador.nome} (CNES ${prestador.cnes})` : `CNES ${journey.cnes}`} ·
              Prazo restante OCI: <strong className="font-mono">{journey.diasRestantes}d</strong>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {journey.propostaPendente && (
          <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-1">
            <div className="font-semibold">
              Proposta atual da clínica:{' '}
              <span className="font-mono tabular-nums">
                {journey.propostaPendente.novaData} às {journey.propostaPendente.novaHora}
              </span>
            </div>
            <div className="text-[11px] text-amber-900">{journey.propostaPendente.motivo}</div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Data da Contraproposta CIMES *
            </label>
            <input
              type="date"
              value={novaData}
              min={new Date().toISOString().slice(0, 10)}
              onChange={(e) => setNovaData(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Horário Sugerido *
            </label>
            <input
              type="time"
              value={novaHora}
              onChange={(e) => setNovaHora(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block font-semibold text-slate-700 mb-1">
              Orientação da Regulação CIMES *
            </label>
            <input
              type="text"
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder="Ex: Transporte TFD municipal sai às 07h; encaixar antes do vencimento da janela PMAE"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={openWhatsAppAfter}
            onChange={(e) => setOpenWhatsAppAfter(e.target.checked)}
          />
          Abrir aviso pronto de WhatsApp para a clínica logo após enviar contraproposta
        </label>

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => onSubmit(journey.id, novaData, novaHora, motivo.trim(), openWhatsAppAfter)}
            className="px-4 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-xs font-semibold cursor-pointer"
          >
            Enviar Contraproposta à Clínica
          </button>
        </div>
      </div>
    </div>
  );
};

