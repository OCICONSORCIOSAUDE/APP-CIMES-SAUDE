import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  Calculator,
  CheckCircle2,
  CloudUpload,
  FileCheck2,
  FileSignature,
  Landmark,
  LogOut,
  Mail,
  Network,
  Search,
  Settings,
  Shield,
  Sparkles,
  AlertTriangle,
  Info,
  X,
} from 'lucide-react';
import {
  CimesState,
  CloudConfig,
  DriveFolderKey,
  GlosaWorkflowStatus,
  JornadaOCI,
  NewPrestadorPayload,
  OciCatalogItem,
  OperatorTabId,
  PatientPortalView,
  PendingDriveUpload,
  PersonaType,
  PrestadorCNES,
  PrestadorUpdatePayload,
  ReminderAlertCode,
  ReminderConfig,
  ToastMessage,
  WhatsAppPreviewPayload,
  WorkspaceConfirmAction,
  WorkspaceMetadata,
} from './types/cimes';
import {
  fetchClinicPortalView,
  fetchPatientPortalView,
  fetchServerState,
  normalizeProtocolId,
  pushServerState,
  submitClinicPortalResponse,
  submitPatientPortalResponse,
} from './services/portalSyncService';
import {
  appendClinicKeyToUrl,
  fetchAuthStatus,
  fetchSignedClinicKeys,
  logoutOperator,
  OperatorSessionUser,
  ROLE_ALLOWED_TABS,
  ROLE_LABELS,
  setClinicPortalKey,
} from './services/authSessionService';
import { OperatorAuthGate } from './components/auth/OperatorAuthGate';
import { createInitialState, DEFAULT_REMINDER_CONFIG, STORAGE_KEY } from './data/initialState';
import {
  analyzePatientAbsenceAndClinicSlots,
  applyPrestadorUpdate,
  buildWhatsAppCimesReplyMessage,
  buildWhatsAppClinicMessage,
  buildWhatsAppFinanceMessage,
  buildWhatsAppPatientMessage,
  computeRenewedContractDateIso,
  createPrestadorEntry,
  dispatchLgpdReviewOverduePush,
  dispatchLocalContractPushNotification,
  evaluateAllReminders,
  evaluateExpiringContracts,
  evaluateLgpdComplianceReview,
  exportControleJuridicoCSV,
  exportDatabaseLgpdArchitecturePDF,
  exportLgpdComplianceReportPDF,
  exportLeanPerformanceAnalysisPDF,
  exportMagneticAPACFile,
  exportRelatorioGerencial7030CSV,
  formatBRL,
  formatIsoDateBR,
  formatWhatsAppBR,
  generateOfficialAPACSerie7,
  generateOfficialTCUAuditPDF,
  getJourneyBrutoValue,
  getLocalPushPermissionStatus,
  getOCIPriceTotal,
  getOfficialCNESFichaUrl,
  getPublicPortalBaseUrl,
  getStoredCloudConfig,
  hydrateMissingContractExpiryDates,
  LocalPushDeliveryChannel,
  LocalPushPermissionState,
  maskNameLGPD,
  normalizeCnes7,
  normalizeJourneyCommunication,
  parseLegacyProposalText,
  recalculateSLAForJourneys,
  requestLocalPushPermission,
  resolveAuditLogUser,
  saveStoredCloudConfig,
  uploadFileToGoogleDriveApi,
  validateWhatsAppNumber,
} from './utils/cimesUtils';
import {
  buildStandardizedDriveFileName,
  cachePendingFileBlob,
  clearPendingFileBlob,
  DRIVE_FOLDER_TAXONOMY,
  getPendingFileBlob,
  getWorkspaceAccessToken,
  initWorkspaceAuth,
  loadWorkspaceMetadata,
  logoutWorkspace,
  provisionCimesWorkspaceStructure,
  resolveDriveFolderSegments,
  saveWorkspaceMetadata,
  SHEETS_TAB_NAMES,
  signInWithGoogleWorkspace,
  syncStateToGoogleSheets,
  uploadFileToWorkspaceDrive,
  validateUploadFile,
} from './services/googleWorkspaceService';

import { TabSLA } from './components/tabs/TabSLA';
import { TabCaptacao } from './components/tabs/TabCaptacao';
import { TabJuridico } from './components/tabs/TabJuridico';
import { TabCNES } from './components/tabs/TabCNES';
import { TabSIGTAP } from './components/tabs/TabSIGTAP';
import { TabAPAC } from './components/tabs/TabAPAC';
import { TabCaixaFNS } from './components/tabs/TabCaixaFNS';
import { TabGovernanca } from './components/tabs/TabGovernanca';

import { PortalMunicipio, MunicipalRequestPayload } from './components/portals/PortalMunicipio';
import { PortalCredenciado } from './components/portals/PortalCredenciado';
import { PortalEdital, EditalSubmissionPayload } from './components/portals/PortalEdital';
import { PortalPaciente } from './components/portals/PortalPaciente';

import {
  BulkRemindersModal,
  CimesCounterProposalModal,
  ClinicRescheduleModal,
  CloudConfigModal,
  CNESFichaModal,
  InviteCNESModal,
  PatientFull360Modal,
  PatientFull360SavePayload,
  RaioXModal,
  WhatsAppPreviewModal,
  WorkspaceConfirmModal,
} from './components/modals/SystemModals';

function loadInitialState(): CimesState {
  // LGPD Zero-PII-in-Browser-Storage: purge any legacy patient cache from localStorage
  try {
    if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
      localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // ignore storage access errors
  }
  const fallback = createInitialState();
  return {
    ...fallback,
    jornadas: recalculateSLAForJourneys(fallback.jornadas).map(normalizeJourneyCommunication),
  };
}

export function App() {
  const [state, setState] = useState<CimesState>(loadInitialState);
  const [cloudConfig, setCloudConfig] = useState<CloudConfig>(getStoredCloudConfig);
  const [workspaceMeta, setWorkspaceMeta] = useState<WorkspaceMetadata>(loadWorkspaceMetadata);
  const [workspaceUser, setWorkspaceUser] = useState<{
    displayName: string | null;
    email: string | null;
  } | null>(null);
  const [hasWorkspaceToken, setHasWorkspaceToken] = useState(false);
  const [isLoggingInGoogle, setIsLoggingInGoogle] = useState(false);
  const [isWorkspaceBusy, setIsWorkspaceBusy] = useState(false);
  const [hasUnsyncedChanges, setHasUnsyncedChanges] = useState(false);
  const [confirmAction, setConfirmAction] = useState<WorkspaceConfirmAction | null>(null);
  const [cloudStatusText, setCloudStatusText] = useState(
    'Modo local seguro (custo zero) · Conecte sua conta Google em Planilha & Drive para sincronizar com confirmação.'
  );

  // Zero-Cost Server-Side Operator Auth & RBAC State (Bearer token held strictly in memory)
  const [authChecked, setAuthChecked] = useState(false);
  const [authBootstrapRequired, setAuthBootstrapRequired] = useState(false);
  const [authEnvPasscodeActive, setAuthEnvPasscodeActive] = useState(false);
  const [authBackendUnavailable, setAuthBackendUnavailable] = useState(false);
  const [operatorSession, setOperatorSession] = useState<OperatorSessionUser | null>(null);

  // Navigation & External Lock State
  const [persona, setPersona] = useState<PersonaType>('operador');
  const [activeTab, setActiveTab] = useState<OperatorTabId>('sla');
  const [lockedExternalMode, setLockedExternalMode] = useState<
    null | 'clinica' | 'paciente' | 'edital'
  >(null);
  const [lockedClinicCnes, setLockedClinicCnes] = useState<string | null>(null);
  const [selectedClinicCnes, setSelectedClinicCnes] = useState<string | null>(null);
  const [highlightedClinicJourneyId, setHighlightedClinicJourneyId] = useState<string | null>(null);
  const [activePatientProtocol, setActivePatientProtocol] = useState<string | null>(null);
  const [editalInitialCnes, setEditalInitialCnes] = useState<string | null>(null);

  // Global inputs
  const [globalSearch, setGlobalSearch] = useState('');
  const [siaCompetencia, setSiaCompetencia] = useState(() =>
    new Date().toISOString().slice(0, 7).replace('-', '')
  );
  const [taxaAdm, setTaxaAdm] = useState(8);

  // Modals state
  const [cloudModalOpen, setCloudModalOpen] = useState(false);
  const [inviteModalCnes, setInviteModalCnes] = useState<string | null>(null);
  const [full360Id, setFull360Id] = useState<string | null>(null);
  const [raioXId, setRaioXId] = useState<string | null>(null);
  const [cnesFichaCode, setCnesFichaCode] = useState<string | null>(null);
  const [cnesNewMode, setCnesNewMode] = useState(false);
  const [bulkRemindersOpen, setBulkRemindersOpen] = useState(false);
  const [bulkRemindersInitialTab, setBulkRemindersInitialTab] = useState<
    'pacientes' | 'oci' | 'config'
  >('pacientes');
  const [clinicRescheduleState, setClinicRescheduleState] = useState<{
    mode: 'single' | 'batch' | null;
    journeyId?: string;
    cnes?: string;
  }>({ mode: null });
  const [cimesCounterProposalId, setCimesCounterProposalId] = useState<string | null>(null);
  const [whatsAppPreview, setWhatsAppPreview] = useState<WhatsAppPreviewPayload | null>(null);

  // Google Maps Demo Key Client-Side Quota Defense
  const [quotaExceeded, setQuotaExceeded] = useState(false);

  // Toasts & Local Push State
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const lastCriticalDelayKeyRef = useRef<string>('');
  const lastContractPushKeyRef = useRef<string>('');
  const lastLgpdReviewAlertKeyRef = useRef<string>('');
  const [pushPermission, setPushPermission] = useState<LocalPushPermissionState>(
    getLocalPushPermissionStatus
  );
  const [lastLocalPushAt, setLastLocalPushAt] = useState<string | null>(null);
  const [lastLocalPushChannel, setLastLocalPushChannel] = useState<LocalPushDeliveryChannel | null>(
    null
  );

  // Cross-Device Real-Time Server Sync State
  const serverVersionRef = useRef<number>(0);
  const staticHostDetectedRef = useRef<boolean>(
    typeof window !== 'undefined' && /\.github\.io$/i.test(window.location.hostname || '')
  );
  const syncChannelRef = useRef<BroadcastChannel | null>(null);
  const lockedExternalModeRef = useRef<null | 'clinica' | 'paciente' | 'edital'>(null);
  const stateRef = useRef<CimesState>(state);
  const currentAuditActorRef = useRef<string>('Operador Central CIMES');
  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  useEffect(() => {
    lockedExternalModeRef.current = lockedExternalMode;
  }, [lockedExternalMode]);
  useEffect(() => {
    if (persona === 'credenciado') {
      currentAuditActorRef.current = 'Prestador Credenciado (CNES)';
    } else if (persona === 'municipio') {
      currentAuditActorRef.current = 'Município Solicitante (APS)';
    } else if (persona === 'paciente') {
      currentAuditActorRef.current = 'Portal do Beneficiário SUS';
    } else if (persona === 'edital') {
      currentAuditActorRef.current = 'Portal de Edital (Proponente)';
    } else {
      currentAuditActorRef.current =
        operatorSession?.displayName ||
        workspaceUser?.displayName ||
        workspaceUser?.email ||
        'Operador Central CIMES';
    }
  }, [persona, workspaceUser, operatorSession]);

  const [patientPortalView, setPatientPortalView] = useState<PatientPortalView | null>(null);
  const [patientPortalLoading, setPatientPortalLoading] = useState(false);
  const [patientPortalSubmitting, setPatientPortalSubmitting] = useState(false);
  const [patientPortalError, setPatientPortalError] = useState<string | null>(null);
  const [clinicPortalAuthError, setClinicPortalAuthError] = useState<string | null>(null);

  const updateWorkspaceMeta = useCallback(
    (updater: (prev: WorkspaceMetadata) => WorkspaceMetadata) => {
      setWorkspaceMeta((prev) => {
        const next = updater(prev);
        saveWorkspaceMetadata(next);
        return next;
      });
    },
    []
  );

  const notify = useCallback(
    (
      text: string,
      type: 'success' | 'error' | 'info' = 'success',
      linkUrl?: string,
      linkLabel?: string,
      actionLabel?: string,
      onAction?: () => void
    ) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev, { id, text, type, linkUrl, linkLabel, actionLabel, onAction }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 6500);
    },
    []
  );

  const syncWithLegacyAppsScript = useCallback(
    async (nextState: CimesState, cfg: CloudConfig, showFeedback = true) => {
      if (!cfg.url) {
        if (showFeedback) setCloudModalOpen(true);
        return;
      }
      try {
        const res = await fetch(cfg.url, {
          method: 'POST',
          body: JSON.stringify({ token: cfg.token, state: nextState }),
        });
        const data = await res.json();
        if (data && data.ok) {
          const hora = new Date().toLocaleTimeString('pt-BR');
          setHasUnsyncedChanges(false);
          setCloudStatusText(`Sincronizado via Apps Script às ${hora}.`);
          if (showFeedback) notify(`Sincronizado via Apps Script às ${hora}.`, 'success');
        } else if (showFeedback) {
          notify(`Aviso Nuvem: ${data.erro || 'verifique o token institucional.'}`, 'error');
        }
      } catch {
        if (showFeedback) {
          notify('Não foi possível conectar ao Apps Script. Verifique a URL /exec.', 'error');
        }
      }
    },
    [notify]
  );

  const notifyIncomingPortalDiffs = useCallback(
    (prevState: CimesState, nextNormalized: CimesState) => {
      if (lockedExternalModeRef.current !== null) return;
      for (const nj of nextNormalized.jornadas) {
        const pj = prevState.jornadas.find((x) => x.id === nj.id);
        if (!pj) continue;
        if (nj.statusConfirmacao !== pj.statusConfirmacao) {
          if (nj.statusConfirmacao === 'CONFIRMADO') {
            notify(
              `Resposta do Paciente recebida: ${nj.paciente} (${nj.id}) confirmou presença!`,
              'success'
            );
          } else if (nj.statusConfirmacao === 'REAGENDAMENTO_SOLICITADO') {
            notify(
              `Retorno do Paciente (${nj.id}): ${nj.propostaReagendamento || 'solicitou nova data / TFD'}.`,
              'info'
            );
          }
        }
        if (
          nj.statusClinica !== pj.statusClinica ||
          (nj.comunicacaoAgendamento?.length || 0) > (pj.comunicacaoAgendamento?.length || 0)
        ) {
          if (nj.ultimaInteracaoAutor === 'CLINICA') {
            if (nj.statusClinica === 'ACEITO') {
              notify(
                `Retorno da Clínica recebido: agendamento ${nj.id} (${nj.paciente}) confirmado!`,
                'success'
              );
            } else if (nj.statusClinica === 'REAGENDAMENTO_SOLICITADO') {
              notify(
                `Nova proposta da Clínica recebida (${nj.id}): ${nj.propostaReagendamento || 'verifique na Esteira Lean'}.`,
                'info'
              );
            } else {
              notify(`Nova mensagem da Clínica recebida no protocolo ${nj.id}.`, 'info');
            }
          }
        }
      }
    },
    [notify]
  );

  const syncStateToServer = useCallback((nextState: CimesState) => {
    // On static hosts (e.g. GitHub Pages) push silently to Apps Script if configured
    if (staticHostDetectedRef.current) {
      const cfg = getStoredCloudConfig();
      if (cfg.url) {
        void fetch(cfg.url, {
          method: 'POST',
          body: JSON.stringify({ token: cfg.token, state: nextState }),
        }).catch(() => {
          // silent fallback
        });
      }
      return;
    }
    if (lockedExternalModeRef.current !== null) return;
    void pushServerState(nextState, serverVersionRef.current).then((res) => {
      if (!res) {
        return;
      }
      if (res.ok) {
        serverVersionRef.current = res.version;
        if (res.state && Array.isArray(res.state.jornadas)) {
          const normalizedMerged: CimesState = {
            ...res.state,
            reminderConfig: {
              ...DEFAULT_REMINDER_CONFIG,
              ...(res.state.reminderConfig || {}),
            },
            jornadas: recalculateSLAForJourneys(res.state.jornadas).map(
              normalizeJourneyCommunication
            ),
          };
          const serverHadNewerResponse = normalizedMerged.jornadas.some((sj) => {
            const localJ = nextState.jornadas.find((lj) => lj.id === sj.id);
            if (!localJ) return false;
            return (
              sj.statusConfirmacao !== localJ.statusConfirmacao ||
              sj.statusClinica !== localJ.statusClinica ||
              (sj.comunicacaoAgendamento?.length || 0) > (localJ.comunicacaoAgendamento?.length || 0)
            );
          });
          if (serverHadNewerResponse) {
            setState(normalizedMerged);
          }
        }
      }
    });
  }, []);

  const commitState = useCallback(
    (
      updater: (prev: CimesState) => CimesState,
      audit?: { evento: string; detalhe: string; usuario?: string }
    ) => {
      let committedSnapshot: CimesState | null = null;
      setState((prev) => {
        const updatedRaw = updater(prev);
        const withSla: CimesState = {
          ...updatedRaw,
          jornadas: recalculateSLAForJourneys(updatedRaw.jornadas).map(
            normalizeJourneyCommunication
          ),
          auditLogs: audit
            ? [
                {
                  ts: new Date().toLocaleString('pt-BR'),
                  evento: audit.evento,
                  detalhe: audit.detalhe,
                  usuario:
                    audit.usuario ||
                    (currentAuditActorRef.current !== 'Operador Central CIMES'
                      ? currentAuditActorRef.current
                      : resolveAuditLogUser({
                          ts: '',
                          evento: audit.evento,
                          detalhe: audit.detalhe,
                        })),
                },
                ...updatedRaw.auditLogs,
              ].slice(0, 200)
            : updatedRaw.auditLogs,
        };
        committedSnapshot = withSla;
        try {
          syncChannelRef.current?.postMessage({ type: 'STATE_UPDATE', state: withSla });
        } catch {
          // ignore BroadcastChannel unavailable
        }
        return withSla;
      });
      // Push to shared server state or Apps Script immediately
      setTimeout(() => {
        if (committedSnapshot) {
          syncStateToServer(committedSnapshot);
        }
      }, 0);
      setHasUnsyncedChanges(true);
    },
    [syncStateToServer]
  );

  /* ------------------------------------------------------------------------ */
  /* GOOGLE WORKSPACE AUTH, PROVISIONING, CONFIRMED SYNC & AUDITED UPLOADS    */
  /* ------------------------------------------------------------------------ */
  const handleGoogleSignIn = async () => {
    setIsLoggingInGoogle(true);
    try {
      const { user } = await signInWithGoogleWorkspace();
      setWorkspaceUser({ displayName: user.displayName, email: user.email });
      setHasWorkspaceToken(true);
      setCloudStatusText(
        `Google conectado (${user.email || user.displayName}) · Pronto para sincronizar com confirmação.`
      );
      notify(
        `Conta Google conectada (${user.email || user.displayName}). Token mantido apenas em memória.`,
        'success'
      );
    } catch (err) {
      notify(`Falha ao entrar com Google: ${(err as Error).message}`, 'error');
    } finally {
      setIsLoggingInGoogle(false);
    }
  };

  const handleGoogleLogout = async () => {
    await logoutWorkspace();
    setWorkspaceUser(null);
    setHasWorkspaceToken(false);
    setCloudStatusText('Desconectado do Google Workspace · Modo local ativo.');
    notify('Sessão Google encerrada e token removido da memória.', 'info');
  };

  const runConfirmedAction = async () => {
    if (!confirmAction) return;
    setIsWorkspaceBusy(true);
    try {
      await confirmAction.onConfirm();
      setConfirmAction(null);
    } catch (err) {
      notify((err as Error).message || 'Erro ao executar operação no Google Workspace.', 'error');
    } finally {
      setIsWorkspaceBusy(false);
    }
  };

  const requestProvisionWorkspace = () => {
    const token = getWorkspaceAccessToken();
    if (!token) {
      setCloudModalOpen(true);
      notify('Faça login com o botão "Entrar com Google" antes de provisionar as pastas.', 'info');
      return;
    }
    setConfirmAction({
      subtitle: 'Confirmação Obrigatória · Google Drive & Google Sheets',
      title: 'Criar / Verificar Estrutura Oficial CIMES_Conecta_360?',
      description:
        'Com a sua permissão, o aplicativo criará (ou vinculará, caso já existam) a pasta raiz, as 5 subpastas documentais e a planilha oficial multiabas na sua conta Google.',
      targetLabel: 'Itens que serão provisionados na conta Google conectada:',
      details: [
        'Pasta Raiz: CIMES_Conecta_360/',
        ...DRIVE_FOLDER_TAXONOMY.map((f) => `Subpasta: ${f.folderName}/`),
        `Planilha Mestra: CIMES_Conecta_360_Base_Oficial (${SHEETS_TAB_NAMES.length} abas)`,
      ],
      confirmLabel: 'Confirmar & Provisionar no Google',
      onConfirm: async () => {
        const activeToken = getWorkspaceAccessToken();
        if (!activeToken) throw new Error('Sessão Google expirada. Entre novamente.');
        const provisioned = await provisionCimesWorkspaceStructure(activeToken, workspaceMeta);
        updateWorkspaceMeta(() => provisioned);
        commitState((prev) => prev, {
          evento: 'WORKSPACE_ESTRUTURA_PROVISIONADA',
          detalhe: `Pasta raiz CIMES_Conecta_360, 5 subpastas e planilha ${provisioned.spreadsheetTitle} vinculadas`,
        });
        setCloudStatusText(
          `Estrutura Drive (5 pastas) & Planilha vinculada · Pronto para sincronizar.`
        );
        notify(
          'Estrutura de 5 pastas no Google Drive e Planilha Mestra provisionadas com sucesso!',
          'success',
          provisioned.spreadsheetUrl,
          'Abrir Planilha'
        );
      },
    });
  };

  const requestSyncWorkspaceSheets = () => {
    const token = getWorkspaceAccessToken();
    if (token) {
      setConfirmAction({
        subtitle: 'Confirmação Obrigatória · Atualização Google Sheets',
        title: 'Atualizar Planilha Oficial no Google Sheets?',
        description:
          'Esta ação atualizará as 6 abas gerenciais da planilha CIMES_Conecta_360_Base_Oficial com o estado atual (aplicando mascaramento LGPD de nome e CNS). Nenhuma alteração ocorre sem a sua confirmação.',
        targetLabel: `Resumo dos dados que serão gravados (${SHEETS_TAB_NAMES.length} abas):`,
        details: [
          `Jornadas_OCI: ${state.jornadas.length} registro(s)`,
          `Fila_Municipal_APS: ${state.filaMunicipal.length} solicitação(ões)`,
          `Rede_Prestadores_CNES: ${state.prestadores.length} estabelecimento(s)`,
          `Financeiro_APAC_70_30: ${state.jornadas.length} lançamento(s) (Taxa ${taxaAdm}%)`,
          `Catalogo_SIGTAP: ${state.ociCatalog.length} oferta(s) · Auditoria: ${Math.min(state.auditLogs.length, 150)} log(s)`,
        ],
        confirmLabel: 'Confirmar Sincronização da Planilha',
        onConfirm: async () => {
          const activeToken = getWorkspaceAccessToken();
          if (!activeToken) throw new Error('Sessão Google expirada. Entre novamente.');
          let metaToUse = workspaceMeta;
          if (!metaToUse.spreadsheetId || !metaToUse.rootFolderId) {
            metaToUse = await provisionCimesWorkspaceStructure(activeToken, metaToUse);
          }
          const result = await syncStateToGoogleSheets(
            activeToken,
            metaToUse.spreadsheetId!,
            state,
            taxaAdm
          );
          updateWorkspaceMeta(() => ({
            ...metaToUse,
            lastSyncAt: result.syncedAt,
            lastSyncHash: result.hash64,
            lastSyncSummary: `${result.updatedTabs} abas · ${result.totalRows} linhas`,
          }));
          setHasUnsyncedChanges(false);
          setCloudStatusText(
            `Google Sheets sincronizado em ${result.syncedAt} (${result.updatedTabs} abas · ${result.totalRows} linhas).`
          );
          commitState((prev) => prev, {
            evento: 'SYNC_GOOGLE_SHEETS_OFICIAL',
            detalhe: `6 abas atualizadas (${result.totalRows} linhas) · Selo ${result.hash64.slice(0, 14)}`,
          });
          // Re-reset unsynced flag since the audit log entry itself records the completed sync
          setHasUnsyncedChanges(false);
          notify(
            `Planilha Google sincronizada (${result.updatedTabs} abas · ${result.totalRows} registros).`,
            'success',
            result.spreadsheetUrl,
            'Abrir no Sheets'
          );
        },
      });
      return;
    }

    if (cloudConfig.url) {
      setConfirmAction({
        subtitle: 'Confirmação Obrigatória · Webhook Apps Script (/exec)',
        title: 'Enviar Snapshot para o Google Apps Script?',
        description:
          'Os dados atuais serão enviados ao webhook Apps Script configurado. Confirme para atualizar a planilha vinculada.',
        targetLabel: 'Destino configurado (Modo Legado):',
        details: [
          `Endpoint: ${cloudConfig.url.slice(0, 62)}${cloudConfig.url.length > 62 ? '...' : ''}`,
          `Registros: ${state.jornadas.length} jornadas · ${state.prestadores.length} CNES · ${state.filaMunicipal.length} fila APS`,
        ],
        confirmLabel: 'Confirmar Envio Apps Script',
        tone: 'amber',
        onConfirm: async () => {
          await syncWithLegacyAppsScript(state, cloudConfig, true);
        },
      });
      return;
    }

    setCloudModalOpen(true);
    notify(
      'Conecte sua conta Google em "Planilha & Drive" para criar as 5 pastas e sincronizar a planilha.',
      'info'
    );
  };

  const handleTestLegacyAppsScript = async (cfg: CloudConfig) => {
    const cleanUrl = (cfg.url || '').trim();
    const cleanToken = (cfg.token || '').trim();
    if (!cleanUrl) {
      notify('Informe a URL /exec do Apps Script antes de testar a conexão.', 'error');
      return;
    }
    try {
      // Leitura segura (GET) evita acionar trava anti-sobrescrita de estado vazio em webhooks antigos
      const getUrl = `${cleanUrl}${cleanUrl.includes('?') ? '&' : '?'}token=${encodeURIComponent(cleanToken)}`;
      const resGet = await fetch(getUrl, { method: 'GET' });
      const dataGet = await resGet.json().catch(() => null);
      if (dataGet && !dataGet.erro) {
        const qtdPrest = Array.isArray(dataGet.prestadores) ? dataGet.prestadores.length : 0;
        const qtdJorn = Array.isArray(dataGet.jornadas) ? dataGet.jornadas.length : 0;
        const msg =
          qtdPrest > 0 || qtdJorn > 0
            ? `Conexão Apps Script (/exec) validada! Base na nuvem com ${qtdPrest} prestador(es) e ${qtdJorn} jornada(s).`
            : 'Conexão Apps Script (/exec) validada com sucesso via leitura segura!';
        setCloudStatusText(`Webhook Apps Script validado às ${new Date().toLocaleTimeString('pt-BR')}.`);
        notify(msg, 'success');
        return;
      }
      if (dataGet?.erro && /token/i.test(String(dataGet.erro))) {
        notify(`Apps Script recusou o token: ${dataGet.erro}`, 'error');
        return;
      }
    } catch {
      // fallback para POST ping se o GET não estiver disponível
    }

    try {
      const res = await fetch(cleanUrl, {
        method: 'POST',
        body: JSON.stringify({ token: cleanToken, action: 'ping' }),
      });
      const data = await res.json();
      if (data && data.ok) {
        notify('Conexão com Apps Script (/exec) validada com sucesso!', 'success');
      } else if (data?.erro && /sobrescrever.*estado vazio/i.test(String(data.erro))) {
        notify(
          'Webhook Apps Script está online e com token autenticado (trava anti-sobrescrita ativa). Atualize o Code.gs para habilitar ping direto.',
          'info'
        );
      } else {
        notify(`Apps Script respondeu erro: ${data?.erro || 'verifique o token.'}`, 'error');
      }
    } catch {
      notify('Não foi possível alcançar a URL /exec do Apps Script.', 'error');
    }
  };

  const queuePendingDocumentUpload = (params: {
    file: File;
    category: DriveFolderKey;
    targetId: string;
    cnes: string;
    competencia: string;
    standardizedFileName: string;
    folderPath: string;
    parcela?: '70' | '30';
    bulkCnes?: string;
    lastError?: string;
  }) => {
    const uploadId = `UP-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    cachePendingFileBlob(uploadId, params.file);
    const entry: PendingDriveUpload = {
      id: uploadId,
      category: params.category,
      targetId: params.targetId,
      cnes: params.cnes,
      competencia: params.competencia,
      originalFileName: params.file.name,
      standardizedFileName: params.standardizedFileName,
      folderPath: params.folderPath,
      mimeType: params.file.type || 'application/pdf',
      sizeBytes: params.file.size,
      parcela: params.parcela,
      bulkCnes: params.bulkCnes,
      createdAt: new Date().toLocaleString('pt-BR'),
      status: params.lastError ? 'ERRO' : 'PENDENTE_NUVEM',
      lastError: params.lastError,
    };
    updateWorkspaceMeta((prev) => ({
      ...prev,
      pendingUploads: [entry, ...prev.pendingUploads].slice(0, 50),
    }));
  };

  const executeAuditedDocumentUpload = (params: {
    file: File;
    category: DriveFolderKey;
    targetId: string;
    cnes: string;
    competencia?: string;
    parcela?: '70' | '30';
    bulkCnes?: string;
    onLocalCommit: (driveUrl: string | undefined, standardizedName: string) => void;
  }) => {
    const validation = validateUploadFile(params.file, params.category);
    if (!validation.ok) {
      notify(validation.error || 'Arquivo inválido para upload.', 'error');
      return;
    }

    const comp = params.competencia || siaCompetencia || new Date().toISOString().slice(0, 7).replace('-', '');
    const standardizedFileName = buildStandardizedDriveFileName({
      category: params.category,
      targetId: params.targetId,
      cnes: params.cnes,
      competencia: comp,
      originalName: params.file.name,
      parcela: params.parcela,
    });
    const folderPath = resolveDriveFolderSegments(params.category, comp, params.cnes).join(' / ');
    const accessToken = getWorkspaceAccessToken();

    if (accessToken) {
      setConfirmAction({
        subtitle: 'Confirmação Obrigatória · Upload Auditado Google Drive',
        title: `Salvar documento na pasta oficial do Google Drive?`,
        description:
          'O arquivo será enviado com nomenclatura padronizada Zero CID para a hierarquia oficial de auditoria do CIMES Conecta 360.',
        targetLabel: 'Destino exato no Google Drive:',
        details: [
          `Pasta: ${folderPath}`,
          `Arquivo (Zero CID): ${standardizedFileName}`,
          `Tamanho: ${(params.file.size / 1024).toFixed(1)} KB · Origem: ${params.file.name}`,
        ],
        confirmLabel: 'Confirmar Upload no Drive',
        onConfirm: async () => {
          const tokenNow = getWorkspaceAccessToken();
          if (!tokenNow) throw new Error('Sessão Google expirada. Entre novamente.');
          const uploaded = await uploadFileToWorkspaceDrive(tokenNow, params.file, {
            category: params.category,
            targetId: params.targetId,
            cnes: params.cnes,
            competencia: comp,
            originalName: params.file.name,
            parcela: params.parcela,
          });
          params.onLocalCommit(uploaded.fileUrl, uploaded.fileName);
          notify(
            `Arquivo salvo no Drive: ${uploaded.fileName}`,
            'success',
            uploaded.fileUrl,
            'Abrir no Drive'
          );
        },
      });
      return;
    }

    if (cloudConfig.url) {
      setConfirmAction({
        subtitle: 'Confirmação Obrigatória · Upload via Apps Script (/exec)',
        title: 'Enviar documento ao Google Drive via Apps Script?',
        description:
          'O arquivo será encaminhado ao webhook Apps Script com a estrutura de pastas padronizada.',
        targetLabel: 'Destino previsto:',
        details: [
          `Pasta: ${folderPath}`,
          `Arquivo (Zero CID): ${standardizedFileName}`,
        ],
        confirmLabel: 'Confirmar Envio via Apps Script',
        tone: 'amber',
        onConfirm: async () => {
          const up = await uploadFileToGoogleDriveApi(params.file, params.category, cloudConfig, {
            competencia: comp,
            cnes: params.cnes,
            standardizedFileName,
          });
          if (!up?.fileUrl) {
            queuePendingDocumentUpload({
              ...params,
              competencia: comp,
              standardizedFileName,
              folderPath,
              lastError: 'Falha no envio Apps Script — mantido na fila de pendências.',
            });
            params.onLocalCommit(undefined, standardizedFileName);
            notify(
              'Apps Script não retornou link do Drive. Documento registrado localmente e adicionado à Fila de Pendências.',
              'info'
            );
            return;
          }
          params.onLocalCommit(up.fileUrl, standardizedFileName);
          notify(`Arquivo salvo no Drive: ${standardizedFileName}`, 'success', up.fileUrl, 'Abrir');
        },
      });
      return;
    }

    // Sem Google conectado: grava localmente com transparência e coloca na Fila de Pendências
    queuePendingDocumentUpload({
      ...params,
      competencia: comp,
      standardizedFileName,
      folderPath,
    });
    params.onLocalCommit(undefined, standardizedFileName);
    notify(
      `Registro salvo localmente (${standardizedFileName}). Como o Google Drive não está conectado, o arquivo entrou na Fila de Pendências de Upload.`,
      'info'
    );
  };

  const requestRetryPendingUpload = (item: PendingDriveUpload) => {
    const token = getWorkspaceAccessToken();
    if (!token) {
      notify('Faça login com o botão "Entrar com Google" para enviar arquivos pendentes.', 'error');
      return;
    }
    const blob = getPendingFileBlob(item.id);
    if (!blob) {
      notify(
        `O binário de ${item.originalFileName} expirou após recarregar a página. Reanexe o arquivo na aba correspondente.`,
        'error'
      );
      return;
    }
    setConfirmAction({
      subtitle: 'Confirmação Obrigatória · Reenvio da Fila de Pendências',
      title: `Enviar arquivo pendente para o Google Drive?`,
      description:
        'O documento pendente será gravado na subpasta oficial do Google Drive e vinculado automaticamente ao processo.',
      targetLabel: 'Destino exato no Google Drive:',
      details: [
        `Pasta: ${item.folderPath}`,
        `Arquivo (Zero CID): ${item.standardizedFileName}`,
        `Vínculo: ${item.targetId} (CNES ${item.cnes})`,
      ],
      confirmLabel: 'Confirmar Envio ao Drive',
      onConfirm: async () => {
        const activeToken = getWorkspaceAccessToken();
        if (!activeToken) throw new Error('Sessão Google expirada.');
        const uploaded = await uploadFileToWorkspaceDrive(activeToken, blob, {
          category: item.category,
          targetId: item.targetId,
          cnes: item.cnes,
          competencia: item.competencia,
          originalName: item.originalFileName,
          parcela: item.parcela,
        });
        commitState(
          (prev) => {
            if (item.category === 'CONTRATOS') {
              return {
                ...prev,
                prestadores: prev.prestadores.map((p) =>
                  p.cnes === item.cnes
                    ? { ...p, contratoDriveUrl: uploaded.fileUrl, contratoAssinadoPdf: uploaded.fileName }
                    : p
                ),
              };
            }
            if (item.category === 'LAUDOS') {
              return {
                ...prev,
                jornadas: prev.jornadas.map((j) =>
                  j.id === item.targetId
                    ? { ...j, laudoDriveUrl: uploaded.fileUrl, laudoFileName: uploaded.fileName }
                    : j
                ),
              };
            }
            if (item.category === 'COMPROVANTES') {
              return {
                ...prev,
                jornadas: prev.jornadas.map((j) => {
                  const match = item.bulkCnes ? j.cnes === item.bulkCnes : j.id === item.targetId;
                  if (!match) return j;
                  return item.parcela === '30'
                    ? { ...j, comp30DriveUrl: uploaded.fileUrl, comp30FileName: uploaded.fileName }
                    : { ...j, comp70DriveUrl: uploaded.fileUrl, comp70FileName: uploaded.fileName };
                }),
              };
            }
            return prev;
          },
          {
            evento: 'UPLOAD_PENDENTE_CONCLUIDO',
            detalhe: `${uploaded.fileName} gravado em ${uploaded.folderPath}`,
          }
        );
        clearPendingFileBlob(item.id);
        updateWorkspaceMeta((prev) => ({
          ...prev,
          pendingUploads: prev.pendingUploads.filter((u) => u.id !== item.id),
        }));
        notify(
          `Pendência concluída no Google Drive: ${uploaded.fileName}`,
          'success',
          uploaded.fileUrl,
          'Abrir no Drive'
        );
      },
    });
  };

  const loadExternalPatientView = useCallback(async (protocolo: string, showSpinner = false) => {
    const cleanId = normalizeProtocolId(protocolo);
    if (!cleanId) return;
    if (staticHostDetectedRef.current) {
      setPatientPortalError(null);
      setPatientPortalLoading(false);
      return;
    }
    if (showSpinner) setPatientPortalLoading(true);
    const res = await fetchPatientPortalView(cleanId);
    if (res.ok && res.portalView) {
      serverVersionRef.current = res.version;
      setPatientPortalView(res.portalView);
      setPatientPortalError(null);
    } else if (res.backendUnavailable) {
      staticHostDetectedRef.current = true;
      setPatientPortalView(null);
      setPatientPortalError(null);
    } else {
      setPatientPortalError(res.error || 'Agendamento não localizado na central do Consórcio CIMES.');
    }
    if (showSpinner) setPatientPortalLoading(false);
  }, []);

  const loadExternalClinicView = useCallback(async (cnes: string) => {
    const cleanCnes = normalizeCnes7(cnes);
    if (!cleanCnes || staticHostDetectedRef.current) return;
    const res = await fetchClinicPortalView(cleanCnes);
    if (res.backendUnavailable) {
      staticHostDetectedRef.current = true;
      return;
    }
    if (res.unauthorized) {
      setClinicPortalAuthError(
        res.error ||
          'Link de acesso da clínica ausente ou expirado. Solicite o link atualizado pelo WhatsApp da Central CIMES.'
      );
      return;
    }
    if (res.ok && res.prestador && Array.isArray(res.jornadas)) {
      setClinicPortalAuthError(null);
      serverVersionRef.current = res.version;
      setState((prev) => {
        const otherPrestadores = prev.prestadores.filter(
          (p) => normalizeCnes7(p.cnes) !== cleanCnes
        );
        const otherJornadas = prev.jornadas.filter(
          (j) => normalizeCnes7(j.cnes) !== cleanCnes
        );
        return {
          ...prev,
          prestadores: [res.prestador!, ...otherPrestadores],
          jornadas: recalculateSLAForJourneys([...res.jornadas!, ...otherJornadas]).map(
            normalizeJourneyCommunication
          ),
        };
      });
    }
  }, []);

  // Initial URL magic-link routing & optional Google Cloud pull
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const conviteCnes = params.get('convite');
    const loteCnes = params.get('lote_cnes');
    const clinicKeyParam = params.get('k');
    const confirmarId = params.get('confirmar');
    const protocoloParam = params.get('protocolo');

    let detectedExternalMode: null | 'clinica' | 'paciente' | 'edital' = null;

    if (conviteCnes) {
      const clean = conviteCnes.replace(/\D/g, '').padStart(7, '0');
      detectedExternalMode = 'edital';
      lockedExternalModeRef.current = 'edital';
      setLockedExternalMode('edital');
      setEditalInitialCnes(clean);
      setPersona('edital');
    } else if (loteCnes) {
      const clean = loteCnes.replace(/\D/g, '').padStart(7, '0');
      if (clinicKeyParam) {
        setClinicPortalKey(clean, clinicKeyParam);
      }
      detectedExternalMode = 'clinica';
      lockedExternalModeRef.current = 'clinica';
      setLockedExternalMode('clinica');
      setLockedClinicCnes(clean);
      setSelectedClinicCnes(clean);
      if (protocoloParam) {
        setHighlightedClinicJourneyId(normalizeProtocolId(protocoloParam));
      }
      setPersona('credenciado');
      void loadExternalClinicView(clean);
    } else if (confirmarId) {
      const cleanProtocol = normalizeProtocolId(confirmarId);
      detectedExternalMode = 'paciente';
      lockedExternalModeRef.current = 'paciente';
      setLockedExternalMode('paciente');
      setActivePatientProtocol(cleanProtocol);
      setPersona('paciente');
      void loadExternalPatientView(cleanProtocol, true);
    }

    // Check zero-cost server-side operator authentication status on boot
    if (detectedExternalMode === null && !staticHostDetectedRef.current) {
      void fetchAuthStatus().then((status) => {
        if (status.backendUnavailable) {
          staticHostDetectedRef.current = true;
          setAuthBackendUnavailable(true);
          setAuthChecked(true);
          return;
        }
        setAuthBootstrapRequired(Boolean(status.bootstrapRequired));
        setAuthEnvPasscodeActive(Boolean(status.envPasscodeActive));
        if (status.authenticated && status.user) {
          setOperatorSession(status.user);
        } else {
          setOperatorSession(null);
        }
        setAuthChecked(true);
      });
    } else {
      setAuthChecked(true);
    }

    // Optional Apps Script pull (works on static GitHub Pages & Cloud Run when configured)
    const cfg = getStoredCloudConfig();
    if (cfg.url && (detectedExternalMode === null || staticHostDetectedRef.current)) {
      fetch(`${cfg.url}?token=${encodeURIComponent(cfg.token)}`)
        .then((r) => r.json())
        .then((data) => {
          if (data && !data.empty && !data.erro && Array.isArray(data.prestadores)) {
            setState((prev) => {
              const merged: CimesState = {
                ...prev,
                ...data,
                reminderConfig: {
                  ...DEFAULT_REMINDER_CONFIG,
                  ...(data.reminderConfig || prev.reminderConfig || {}),
                },
                jornadas: recalculateSLAForJourneys(data.jornadas || prev.jornadas).map(
                  normalizeJourneyCommunication
                ),
              };
              return merged;
            });
            setCloudStatusText(
              `Base carregada da Planilha Google às ${new Date().toLocaleTimeString('pt-BR')}.`
            );
          }
        })
        .catch(() => {
          // stay on local data silently
        });
    }

    const unsubscribeAuth = initWorkspaceAuth(
      (user) => {
        setWorkspaceUser({ displayName: user.displayName, email: user.email });
        setHasWorkspaceToken(true);
      },
      () => {
        setWorkspaceUser(null);
        setHasWorkspaceToken(false);
      }
    );

    const onQuotaExceeded = () => setQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);

    const applyCrossTabState = (parsed: CimesState) => {
      if (!parsed || !Array.isArray(parsed.jornadas)) return;
      const prevState = stateRef.current;
      const nextNormalized: CimesState = {
        ...prevState,
        ...parsed,
        reminderConfig: {
          ...DEFAULT_REMINDER_CONFIG,
          ...(parsed.reminderConfig || prevState.reminderConfig || {}),
        },
        jornadas: recalculateSLAForJourneys(parsed.jornadas).map(normalizeJourneyCommunication),
      };
      notifyIncomingPortalDiffs(prevState, nextNormalized);
      setState(nextNormalized);
    };

    let bc: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        bc = new BroadcastChannel('CIMES_CONECTA_360_SYNC');
        syncChannelRef.current = bc;
        bc.onmessage = (evt: MessageEvent) => {
          if (evt.data?.type === 'STATE_UPDATE' && evt.data?.state) {
            applyCrossTabState(evt.data.state as CimesState);
          }
        };
      } catch {
        bc = null;
      }
    }

    return () => {
      unsubscribeAuth();
      window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
      if (bc) {
        bc.close();
        syncChannelRef.current = null;
      }
    };
  }, [loadExternalClinicView, loadExternalPatientView, notifyIncomingPortalDiffs]);

  // Hydrate full consortium state from Express server ONLY after operator authenticates
  useEffect(() => {
    if (lockedExternalMode !== null || staticHostDetectedRef.current || !operatorSession) {
      return;
    }
    const allowedTabs = ROLE_ALLOWED_TABS[operatorSession.role];
    if (!allowedTabs.includes(activeTab)) {
      setActiveTab(allowedTabs[0]);
    }
    void fetchSignedClinicKeys();
    void fetchServerState().then((remote) => {
      if (!remote || !remote.state || !Array.isArray(remote.state.jornadas)) {
        return;
      }
      serverVersionRef.current = remote.version;
      const defaultPrestadores = createInitialState().prestadores;
      const mergedInitial: CimesState = {
        ...remote.state,
        prestadores: hydrateMissingContractExpiryDates(remote.state.prestadores, defaultPrestadores),
        jornadas: recalculateSLAForJourneys(remote.state.jornadas).map(normalizeJourneyCommunication),
        reminderConfig: {
          ...DEFAULT_REMINDER_CONFIG,
          ...(remote.state.reminderConfig || {}),
        },
      };
      setState(mergedInitial);
    });
  }, [lockedExternalMode, operatorSession]);

  // Continuous Cross-Device Live Polling (Central CIMES <-> Patient Phone <-> Clinic Portal)
  useEffect(() => {
    if (lockedExternalMode === 'paciente' && activePatientProtocol) {
      const timer = window.setInterval(() => {
        if (staticHostDetectedRef.current) return;
        void loadExternalPatientView(activePatientProtocol, false);
      }, 5000);
      return () => window.clearInterval(timer);
    }

    if (lockedExternalMode === 'clinica' && lockedClinicCnes) {
      const timer = window.setInterval(() => {
        if (staticHostDetectedRef.current) return;
        void loadExternalClinicView(lockedClinicCnes);
      }, 3000);
      return () => window.clearInterval(timer);
    }

    if (lockedExternalMode === null) {
      const timer = window.setInterval(() => {
        if (staticHostDetectedRef.current) {
          // Static host (e.g. GitHub Pages): poll Apps Script if configured
          const cfg = getStoredCloudConfig();
          if (!cfg.url) return;
          void fetch(`${cfg.url}?token=${encodeURIComponent(cfg.token)}`)
            .then((r) => r.json())
            .then((data) => {
              if (!data || data.empty || data.erro || !Array.isArray(data.jornadas)) return;
              const prevState = stateRef.current;
              const nextNormalized: CimesState = {
                ...prevState,
                ...data,
                reminderConfig: {
                  ...DEFAULT_REMINDER_CONFIG,
                  ...(data.reminderConfig || prevState.reminderConfig || {}),
                },
                jornadas: recalculateSLAForJourneys(data.jornadas).map(
                  normalizeJourneyCommunication
                ),
              };
              notifyIncomingPortalDiffs(prevState, nextNormalized);
              setState(nextNormalized);
            })
            .catch(() => {
              // ignore transient network error
            });
          return;
        }

        if (!operatorSession) return;

        void fetchServerState(serverVersionRef.current).then((remote) => {
          if (!remote) return;
          if (!remote.changed || !remote.state || !Array.isArray(remote.state.jornadas)) {
            return;
          }
          if (remote.version <= serverVersionRef.current) return;
          serverVersionRef.current = remote.version;

          const prevState = stateRef.current;
          const defaultPrestadores = createInitialState().prestadores;
          const nextNormalized: CimesState = {
            ...remote.state,
            prestadores: Array.isArray(remote.state.prestadores)
              ? hydrateMissingContractExpiryDates(remote.state.prestadores, defaultPrestadores)
              : prevState.prestadores,
            reminderConfig: {
              ...DEFAULT_REMINDER_CONFIG,
              ...(remote.state.reminderConfig || {}),
            },
            jornadas: recalculateSLAForJourneys(remote.state.jornadas).map(
              normalizeJourneyCommunication
            ),
          };

          notifyIncomingPortalDiffs(prevState, nextNormalized);
          setState(nextNormalized);
        });
      }, 2500);
      return () => window.clearInterval(timer);
    }
    return undefined;
  }, [
    lockedExternalMode,
    activePatientProtocol,
    lockedClinicCnes,
    operatorSession,
    loadExternalPatientView,
    loadExternalClinicView,
    notifyIncomingPortalDiffs,
  ]);

  // Automatic urgent notification when any patient hits the Critical Delay (<=48h) threshold
  // Strictly suppressed on external Patient / Clinic / Edital portals
  useEffect(() => {
    if (lockedExternalMode !== null || persona !== 'operador') return;
    const criticalAlerts = evaluateAllReminders(state).filter(
      (a) => a.code === 'ATRASO_CRITICO_48H'
    );
    const key = criticalAlerts.map((a) => a.journeyId).sort().join(',');
    if (criticalAlerts.length > 0 && key !== lastCriticalDelayKeyRef.current) {
      lastCriticalDelayKeyRef.current = key;
      const threshold = state.reminderConfig.atrasoCriticoHorasAntesVencimento ?? 48;
      notify(
        `URGENTE (Esteira Lean): ${criticalAlerts.length} OCI(s) em Atraso Crítico (≤${threshold}h do vencimento). Ação imediata necessária!`,
        'error'
      );
    } else if (criticalAlerts.length === 0) {
      lastCriticalDelayKeyRef.current = '';
    }
  }, [state, notify, lockedExternalMode, persona]);

  const contractExpirySummary = useMemo(
    () => evaluateExpiringContracts(state.prestadores, { warningDays: 30 }),
    [state.prestadores]
  );

  // Automatic Local Push Notification when any provider contract expires within 30 days
  // Strictly suppressed on external Patient / Clinic / Edital portals
  useEffect(() => {
    if (lockedExternalMode !== null || persona !== 'operador') return;
    const key = contractExpirySummary.alerts
      .map((a) => `${a.cnes}:${a.dataVencimentoIso}`)
      .sort()
      .join(',');
    if (contractExpirySummary.alertCount > 0 && key !== lastContractPushKeyRef.current) {
      lastContractPushKeyRef.current = key;
      const result = dispatchLocalContractPushNotification(contractExpirySummary, {
        onClickFocus: () => {
          setPersona('operador');
          setActiveTab('juridico');
        },
      });
      setPushPermission(result.permission);
      setLastLocalPushAt(result.timestamp);
      setLastLocalPushChannel(result.channel);
      notify(
        `Push Local (Contratos ≤ 30 dias): ${result.body}`,
        contractExpirySummary.expiredCount > 0 ? 'error' : 'info',
        undefined,
        undefined,
        'Abrir Credenciamento Legal',
        () => {
          setPersona('operador');
          setActiveTab('juridico');
        }
      );
    } else if (contractExpirySummary.alertCount === 0) {
      lastContractPushKeyRef.current = '';
    }
  }, [contractExpirySummary, notify, lockedExternalMode, persona]);

  const lgpdReviewStatus = useMemo(
    () => evaluateLgpdComplianceReview(state, { maxIntervalDays: 90 }),
    [state.lgpdLastReviewDateIso, state.auditLogs]
  );

  // Automatic management alert when the last LGPD Compliance Report is older than 90 days
  useEffect(() => {
    if (lockedExternalMode !== null || persona !== 'operador') return;
    const key = lgpdReviewStatus.isOverdue
      ? `${lgpdReviewStatus.lastReviewDateIso || 'NEVER'}:${lgpdReviewStatus.overdueDays}`
      : '';
    if (lgpdReviewStatus.isOverdue && key !== lastLgpdReviewAlertKeyRef.current) {
      lastLgpdReviewAlertKeyRef.current = key;
      const result = dispatchLgpdReviewOverduePush(lgpdReviewStatus, {
        onClickFocus: () => {
          setPersona('operador');
          setActiveTab('lgpd');
        },
      });
      notify(
        `Alerta Gestão LGPD (> 90 dias): ${result.body}`,
        'error',
        undefined,
        undefined,
        'Abrir Governança LGPD',
        () => {
          setPersona('operador');
          setActiveTab('lgpd');
        }
      );
    } else if (!lgpdReviewStatus.isOverdue) {
      lastLgpdReviewAlertKeyRef.current = '';
    }
  }, [lgpdReviewStatus, notify, lockedExternalMode, persona]);

  // Badges counts
  const badges = useMemo(() => {
    const allAlerts = evaluateAllReminders(state);
    const criticosAntiPerda = allAlerts.filter((a) => a.severity !== 'PREVENTIVO').length;
    const glosasAbertas = state.jornadas.filter(
      (j) => j.siaGlosada && j.glosaStatus !== 'RESOLVIDA'
    ).length;
    return {
      slaCriticos: criticosAntiPerda,
      filaCount: state.filaMunicipal.length,
      cnesCount: state.prestadores.length,
      glosasAbertas,
      contratosVencendo30d: contractExpirySummary.alertCount,
      lgpdRevisaoVencida: lgpdReviewStatus.isOverdue ? 1 : 0,
    };
  }, [state, contractExpirySummary.alertCount, lgpdReviewStatus.isOverdue]);

  /* ------------------------------------------------------------------------ */
  /* HANDLERS: GLOBAL SEARCH & WHATSAPP                                       */
  /* ------------------------------------------------------------------------ */
  const handleGlobalSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = globalSearch.trim().toLowerCase();
    if (!q) return;
    const found = state.jornadas.find(
      (x) =>
        x.id.toLowerCase() === q ||
        `${x.id} ${x.paciente} ${x.cns} ${x.cpf || ''}`.toLowerCase().includes(q)
    );
    if (!found) {
      notify('Nenhum paciente encontrado na busca Full 360°.', 'error');
      return;
    }
    setFull360Id(found.id);
  };

  const handleApplyAiPatientReschedule = (
    journeyId: string,
    novaData: string,
    novaHora: string,
    motivo: string
  ) => {
    const agora = new Date().toLocaleString('pt-BR');
    commitState(
      (prev) => {
        const updatedJornadas = prev.jornadas.map((item) =>
          item.id === journeyId
            ? {
                ...item,
                dataAgendada: novaData,
                horaAgendada: novaHora,
                statusConfirmacao: 'PENDENTE' as const,
                propostaReagendamento: undefined,
                historicoReagendamentos: [
                  {
                    ts: agora,
                    detalhe: `Reagendamento Inteligente via IA: ${novaData} às ${novaHora} (${motivo.slice(0, 140)})`,
                  },
                  ...(item.historicoReagendamentos || []),
                ],
              }
            : item
        );
        return {
          ...prev,
          jornadas: recalculateSLAForJourneys(updatedJornadas),
        };
      },
      {
        evento: 'REAGENDAMENTO_INTELIGENTE_IA',
        detalhe: `Protocolo ${journeyId} reagendado via Lembrete Inteligente IA para ${novaData} às ${novaHora}`,
      }
    );
    notify(
      `Reagendamento sugerido pela IA aplicado ao protocolo ${journeyId}: ${novaData} às ${novaHora}.`,
      'success'
    );
  };

  const handleWhatsAppPatient = (
    id: string,
    stageCode?: ReminderAlertCode,
    useBackupPhone = false
  ) => {
    const j = state.jornadas.find((x) => x.id === id);
    if (!j) return;
    const rawTargetPhone = useBackupPhone && j.telefoneRecado ? j.telefoneRecado : j.whatsapp;
    const phone = String(rawTargetPhone || '').replace(/\D/g, '');
    if (phone.length < 10) {
      notify(`Paciente ${j.paciente} sem WhatsApp válido. Edite na Ficha 360°.`, 'error');
      return;
    }
    const prest = state.prestadores.find((p) => normalizeCnes7(p.cnes) === normalizeCnes7(j.cnes));
    const { message, magicLink } = buildWhatsAppPatientMessage(j, prest, stageCode);
    const agora = new Date().toLocaleString('pt-BR');
    const absenceAnalysis = analyzePatientAbsenceAndClinicSlots(j, state);
    const firstNameOnly = (j.paciente || 'Paciente').trim().split(/\s+/)[0] || 'Paciente';

    commitState(
      (prev) => ({
        ...prev,
        jornadas: prev.jornadas.map((item) =>
          item.id === id
            ? {
                ...item,
                lembretesPacienteCount: (item.lembretesPacienteCount || 0) + 1,
                ultimoLembretePaciente: agora,
                buscaAtivaApsAcionada:
                  stageCode === 'BUSCA_ATIVA_APS' ? true : item.buscaAtivaApsAcionada,
              }
            : item
        ),
      }),
      {
        evento:
          stageCode === 'BUSCA_ATIVA_APS'
            ? 'BUSCA_ATIVA_RECADO_APS'
            : 'WHATSAPP_HUMANIZADO_PACIENTE',
        detalhe: `Mensagem Zero CID (${stageCode || 'PADRAO'}) preparada para ${j.paciente} (${j.id})`,
      }
    );

    setWhatsAppPreview({
      title:
        stageCode === 'BUSCA_ATIVA_APS'
          ? 'Busca Ativa · Telefone de Recado / Familiar (Zero CID)'
          : 'Mensagem Humanizada ao Paciente (Política Zero CID)',
      recipientName:
        useBackupPhone && j.telefoneRecado ? `Recado/Familiar de ${j.paciente}` : j.paciente,
      phone,
      message,
      magicLink,
      magicLinkLabel: 'Abrir Portal do Paciente',
      onOpenMagicLink: () => {
        setActivePatientProtocol(j.id);
        setPersona('paciente');
      },
      patientSmartReminderContext: {
        journeyId: j.id,
        protocolId: j.id,
        firstName: firstNameOnly,
        municipio: j.municipio,
        clinicName: prest?.nome || `Clínica Credenciada CNES ${normalizeCnes7(j.cnes)}`,
        clinicAddress: prest?.endereco || `${prest?.municipio || j.municipio}/MG`,
        clinicHours: absenceAnalysis.clinicWindowLabel,
        slotsLivres: prest?.slotsLivres ?? 0,
        currentDate: j.dataAgendada,
        currentTime: j.horaAgendada,
        daysRemainingSla: j.diasRestantes,
        magicLink,
        analysis: absenceAnalysis,
      },
      onApplyAiReschedule: handleApplyAiPatientReschedule,
    });
  };

  const openClinicPortal = useCallback((cnes?: string | null, journeyId?: string | null) => {
    const normalized = normalizeCnes7(cnes);
    setWhatsAppPreview(null);
    setBulkRemindersOpen(false);
    setFull360Id(null);
    setRaioXId(null);
    setCnesFichaCode(null);
    setCloudModalOpen(false);
    setInviteModalCnes(null);
    setCimesCounterProposalId(null);
    if (normalized) {
      setSelectedClinicCnes(normalized);
    }
    setHighlightedClinicJourneyId(journeyId || null);
    setPersona('credenciado');
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, []);

  const handleWhatsAppClinic = (id: string, stageCode?: ReminderAlertCode) => {
    const j = state.jornadas.find((x) => x.id === id);
    if (!j) return;
    const targetCnes = normalizeCnes7(j.cnes);
    const prest = state.prestadores.find((p) => normalizeCnes7(p.cnes) === targetCnes);
    const phone = String(prest?.whatsapp || '').replace(/\D/g, '');
    if (phone.length < 10) {
      notify(
        `Estabelecimento ${prest ? prest.nome : targetCnes} sem WhatsApp cadastrado na Ficha CNES 360°.`,
        'error'
      );
      return;
    }
    const { message, magicLink } = buildWhatsAppClinicMessage(j, prest, stageCode);
    const agora = new Date().toLocaleString('pt-BR');

    commitState(
      (prev) => ({
        ...prev,
        jornadas: prev.jornadas.map((item) =>
          item.id === id
            ? {
                ...item,
                lembretesClinicaCount: (item.lembretesClinicaCount || 0) + 1,
                ultimoLembreteClinica: agora,
              }
            : item
        ),
      }),
      {
        evento: 'WHATSAPP_CLINICA',
        detalhe: `Alerta (${stageCode || 'AGENDA'}) preparado para ${prest?.nome || targetCnes} (${j.id})`,
      }
    );

    setWhatsAppPreview({
      title:
        stageCode === 'ATRASO_CRITICO_48H'
          ? 'Alerta Máximo — Atraso Crítico OCI (≤48h do Vencimento)'
          : stageCode === 'LAUDO_CRITICO' || stageCode === 'LAUDO_COBRANCA'
          ? 'Cobrança de Laudo PDF Pós-Exame (Anti-Glosa)'
          : stageCode === 'SALVAMENTO_OCI'
          ? 'Alerta Urgente de Salvamento de Prazo OCI'
          : 'Comunicação com Clínica Executora (Link Restrito CNES)',
      recipientName: prest?.nome || `CNES ${targetCnes}`,
      phone,
      message,
      magicLink,
      magicLinkLabel: 'Abrir Portal da Clínica',
      onOpenMagicLink: () => {
        openClinicPortal(targetCnes, j.id);
      },
    });
  };

  const handleMarkBuscaAtivaAps = (id: string) => {
    const j = state.jornadas.find((x) => x.id === id);
    if (!j) return;
    commitState(
      (prev) => ({
        ...prev,
        jornadas: prev.jornadas.map((item) =>
          item.id === id ? { ...item, buscaAtivaApsAcionada: true } : item
        ),
      }),
      {
        evento: 'BUSCA_ATIVA_APS_ACIONADA',
        detalhe: `Equipe APS/TFD de ${j.municipio} acionada para busca ativa de ${j.paciente} (${j.id})`,
      }
    );
    notify(`Busca Ativa APS/TFD registrada para ${j.paciente} (${j.municipio}).`, 'success');
  };

  const handleSaveReminderConfig = (cfg: ReminderConfig) => {
    commitState(
      (prev) => ({
        ...prev,
        reminderConfig: cfg,
      }),
      {
        evento: 'CONFIG_REGUA_ANTI_PERDA',
        detalhe: `Régua Anti-Perda atualizada (Paciente D-${cfg.pacienteD7Dias}/D-${cfg.pacienteD3Dias}/D-${cfg.pacienteD1Dias} · Busca Ativa ${cfg.escalonarRecadoApsHorasAntes}h · Laudo D+${cfg.laudoPosExameAlertaDias}/D+${cfg.laudoPosExameCriticoDias} · Zona Vermelha ${cfg.slaZonaVermelhaDias}d · Atraso Crítico ≤${cfg.atrasoCriticoHorasAntesVencimento}h)`,
      }
    );
    notify('Regras da Régua Anti-Perda salvas e aplicadas em tempo real.', 'success');
  };

  const handleUpdateGlosaWorkflow = (
    id: string,
    payload: {
      siaGlosada: boolean;
      glosaMotivo?: string;
      glosaStatus?: GlosaWorkflowStatus;
      glosaCompetenciaReapresentacao?: string;
    }
  ) => {
    const j = state.jornadas.find((x) => x.id === id);
    if (!j) return;
    commitState(
      (prev) => ({
        ...prev,
        jornadas: prev.jornadas.map((item) =>
          item.id === id
            ? {
                ...item,
                siaGlosada: payload.siaGlosada,
                glosaMotivo: payload.glosaMotivo,
                glosaStatus: payload.glosaStatus,
                glosaCompetenciaReapresentacao: payload.glosaCompetenciaReapresentacao,
              }
            : item
        ),
      }),
      {
        evento: 'TRATAMENTO_GLOSA_SIA',
        detalhe: `Protocolo ${j.id}: status glosa ${payload.glosaStatus || 'EM_RECURSO'} (${
          payload.glosaMotivo || '-'
        })`,
      }
    );
    notify(`Tratamento de glosa atualizado para ${j.id} (${payload.glosaStatus}).`, 'success');
  };

  const handleWhatsAppFinance = (id: string) => {
    const j = state.jornadas.find((x) => x.id === id);
    if (!j) return;
    const normCnes = normalizeCnes7(j.cnes);
    const prest = state.prestadores.find((p) => normalizeCnes7(p.cnes) === normCnes);
    const phone = String(prest?.whatsapp || '').replace(/\D/g, '');
    if (phone.length < 10) {
      notify(
        `Estabelecimento ${prest ? prest.nome : normCnes} sem WhatsApp cadastrado na Ficha CNES 360°.`,
        'error'
      );
      return;
    }
    setWhatsAppPreview({
      title: 'Aviso Financeiro Tesouraria CIMES (70/30)',
      recipientName: prest?.nome || `CNES ${j.cnes}`,
      phone,
      message: buildWhatsAppFinanceMessage(j, prest),
    });
  };

  /* ------------------------------------------------------------------------ */
  /* HANDLERS: SLA, QUEUE ALLOCATION & MUNICIPAL REQUEST                      */
  /* ------------------------------------------------------------------------ */
  const handleManualConfirm = (id: string) => {
    const j = state.jornadas.find((x) => x.id === id);
    if (!j) return;
    commitState(
      (prev) => ({
        ...prev,
        jornadas: prev.jornadas.map((item) =>
          item.id === id
            ? {
                ...item,
                statusConfirmacao: 'CONFIRMADO',
                statusClinica: 'ACEITO',
                propostaReagendamento: '',
              }
            : item
        ),
      }),
      {
        evento: 'DUPLA_CONFIRMACAO',
        detalhe: `Confirmado aceite clínica e presença do paciente ${j.paciente} (${j.id})`,
      }
    );
    notify(`Dupla confirmação registrada para ${j.paciente}.`, 'success');
  };

  const handleAllocateQueueItem = (
    itemId: string,
    cnes: string,
    dataAgendada: string,
    horaAgendada: string
  ) => {
    const item = state.filaMunicipal.find((f) => f.id === itemId);
    const clinic = state.prestadores.find((p) => p.cnes === cnes);
    if (!item || !clinic) return;

    const oci = state.ociCatalog.find((o) => o.code === item.ociCode) || state.ociCatalog[0];
    const id = 'OCI-' + Math.floor(100000 + Math.random() * 900000);
    const hojeIso = new Date().toISOString().slice(0, 10);

    const novaJornada: JornadaOCI = {
      id,
      paciente: item.paciente,
      nomeMae: item.nomeMae,
      dataNascimento: item.dataNascimento,
      cns: item.cns,
      cpf: item.cpf,
      whatsapp: item.whatsapp,
      telefoneRecado: item.telefoneRecado,
      municipio: item.municipio,
      enderecoTfd: item.enderecoTfd,
      ociCode: oci.code,
      valorBrutoSnapshot: getOCIPriceTotal(oci),
      cnes: clinic.cnes,
      cboExecutante: oci.cbo,
      dataSolicitacaoOrigem: item.dataSolicitacao,
      dataInicio: hojeIso,
      dataAgendada,
      horaAgendada,
      prazoTotal: oci.prazo || 60,
      diasRestantes: oci.prazo || 60,
      statusClinica: 'PENDENTE',
      statusConfirmacao: 'PENDENTE',
      laudoEntregue: false,
      pago70: false,
      pago30: false,
      apacNumero: '',
      apacStage: 'A_FATURAR',
      historicoReagendamentos: [],
    };

    commitState(
      (prev) => ({
        ...prev,
        filaMunicipal: prev.filaMunicipal.filter((f) => f.id !== itemId),
        prestadores: prev.prestadores.map((p) =>
          p.cnes === clinic.cnes ? { ...p, slotsLivres: Math.max(0, (p.slotsLivres || 0) - 1) } : p
        ),
        jornadas: [novaJornada, ...prev.jornadas],
      }),
      {
        evento: 'ALOCACAO_FILA_IA',
        detalhe: `Solicitação ${item.id} (${item.paciente}) convertida em ${id} e alocada para ${clinic.nome}`,
      }
    );

    setActiveTab('sla');
    notify(`Paciente ${item.paciente} alocado no protocolo ${id} (${clinic.nome}).`, 'success');
  };

  const handleReallocateJourneyProvider = (journeyId: string, targetCnes: string) => {
    const journey = state.jornadas.find((j) => j.id === journeyId);
    const nextClinic = state.prestadores.find(
      (p) => normalizeCnes7(p.cnes) === normalizeCnes7(targetCnes)
    );
    if (!journey || !nextClinic) return;

    const prevCnesKey = normalizeCnes7(journey.cnes);
    const nextCnesKey = normalizeCnes7(nextClinic.cnes);
    if (prevCnesKey === nextCnesKey) {
      notify(`A jornada ${journey.id} já está alocada em ${nextClinic.nome}.`, 'info');
      return;
    }

    commitState(
      (prev) => ({
        ...prev,
        prestadores: prev.prestadores.map((p) => {
          const pKey = normalizeCnes7(p.cnes);
          if (pKey === prevCnesKey) {
            const cap = Math.max(1, Number(p.capacidade || 30));
            return { ...p, slotsLivres: Math.min(cap, Number(p.slotsLivres || 0) + 1) };
          }
          if (pKey === nextCnesKey) {
            return { ...p, slotsLivres: Math.max(0, Number(p.slotsLivres || 0) - 1) };
          }
          return p;
        }),
        jornadas: prev.jornadas.map((j) =>
          j.id === journeyId
            ? {
                ...j,
                cnes: nextClinic.cnes,
                statusClinica: 'PENDENTE',
              }
            : j
        ),
      }),
      {
        evento: 'REALOCACAO_JORNADA_IA_CNES',
        detalhe: `Jornada ${journey.id} realocada do CNES ${journey.cnes} para ${nextClinic.nome} (CNES ${nextClinic.cnes}) via recomendação IA CNES`,
      }
    );

    notify(
      `Jornada ${journey.id} realocada para ${nextClinic.nome} (CNES ${nextClinic.cnes}).`,
      'success'
    );
  };

  const handleSubmitMunicipalRequest = (payload: MunicipalRequestPayload) => {
    const cleanCns = payload.cns.replace(/\D/g, '');
    const cleanWhats = payload.whatsapp.replace(/\D/g, '');
    const nome = payload.paciente.trim().toUpperCase();

    if (!nome || cleanCns.length !== 15 || cleanWhats.length < 10) {
      notify('Preencha o Nome do Paciente, um CNS válido (15 dígitos) e o WhatsApp.', 'error');
      return;
    }
    if (!payload.apsOk) {
      notify('O encaminhamento validado pela Atenção Primária (APS) é obrigatório.', 'error');
      return;
    }

    const oci = state.ociCatalog.find((o) => o.code === payload.ociCode) || state.ociCatalog[0];
    const hojeIso = new Date().toISOString().slice(0, 10);
    const solId = 'SOL-' + Math.floor(10000 + Math.random() * 89999);

    commitState(
      (prev) => ({
        ...prev,
        filaMunicipal: [
          {
            id: solId,
            paciente: nome,
            nomeMae: payload.nomeMae.trim().toUpperCase(),
            cns: cleanCns,
            cpf: payload.cpf.trim(),
            whatsapp: cleanWhats,
            telefoneRecado: payload.telefoneRecado.replace(/\D/g, ''),
            municipio: payload.municipio,
            enderecoTfd: payload.enderecoTfd.trim(),
            ociCode: oci.code,
            dataSolicitacao: hojeIso,
            prioridadeClinica: payload.prioridadeClinica,
            apsValidado: true,
            observacaoAps: payload.observacaoAps.trim(),
          },
          ...prev.filaMunicipal,
        ],
      }),
      {
        evento: 'CAPTACAO_MUNICIPAL_APS',
        detalhe: `Solicitação ${solId} (${nome} - ${payload.municipio}) inserida na Fila Única de Priorização`,
      }
    );
    setPersona('operador');
    setActiveTab('captacao');
    notify(`Solicitação ${solId} inserida na Fila Puxada de Captação & Score Clínico.`, 'success');
  };

  /* ------------------------------------------------------------------------ */
  /* HANDLERS: LEGAL, EDITAL & CNES                                           */
  /* ------------------------------------------------------------------------ */
  const handleToggleJuridicoChecklist = (
    cnes: string,
    field: 'jurCnesOk' | 'jurGovBrOk' | 'jurFiscalOk',
    val: boolean
  ) => {
    commitState((prev) => ({
      ...prev,
      prestadores: prev.prestadores.map((p) => {
        if (p.cnes !== cnes) return p;
        const next: PrestadorCNES = { ...p, [field]: val };
        if (!val && next.status === 'CREDENCIADO') {
          next.status = 'AGUARDANDO_JURIDICO';
          next.slotsLivres = 0;
        }
        return next;
      }),
    }));
  };

  const handleUploadContratoDrive = async (file: File, cnes: string) => {
    executeAuditedDocumentUpload({
      file,
      category: 'CONTRATOS',
      targetId: `CNES-${cnes}`,
      cnes,
      onLocalCommit: (driveUrl, standardizedName) => {
        commitState(
          (prev) => ({
            ...prev,
            prestadores: prev.prestadores.map((p) =>
              p.cnes === cnes
                ? {
                    ...p,
                    contratoAssinadoPdf: standardizedName,
                    jurGovBrOk: true,
                    contratoDriveUrl: driveUrl || p.contratoDriveUrl,
                  }
                : p
            ),
          }),
          {
            evento: 'CONTRATO_ANEXADO',
            detalhe: `Contrato ${standardizedName} vinculado ao CNES ${cnes}${
              driveUrl ? ' (salvo no Google Drive)' : ' (pendente de envio ao Drive)'
            }`,
          }
        );
      },
    });
  };

  const handleHomologarCNES = (cnes: string) => {
    const p = state.prestadores.find((x) => x.cnes === cnes);
    if (!p) return;

    if (p.status !== 'CREDENCIADO') {
      if (!p.jurCnesOk || !p.jurGovBrOk || !p.contratoAssinadoPdf || !p.jurFiscalOk) {
        notify(
          'Bloqueado: marque os 3 requisitos obrigatórios do Checklist Jurídico (incluindo o Contrato PDF Gov.br) antes de homologar.',
          'error'
        );
        return;
      }
      const cap = p.capacidade && p.capacidade > 0 ? p.capacidade : 30;
      commitState(
        (prev) => ({
          ...prev,
          prestadores: prev.prestadores.map((item) =>
            item.cnes === cnes
              ? {
                  ...item,
                  status: 'CREDENCIADO',
                  capacidade: cap,
                  slotsLivres: cap,
                  dataHomologacaoJuridica: new Date().toLocaleString('pt-BR'),
                }
              : item
          ),
        }),
        {
          evento: 'HOMOLOGACAO_JURIDICA_CONCLUIDA',
          detalhe: `${p.nome} (${cnes}) homologado pelo Setor Jurídico (${cap} vagas liberadas)`,
        }
      );
      notify(`Parceiro ${p.nome} homologado e apto (${cap} vagas liberadas).`, 'success');
    } else {
      commitState(
        (prev) => ({
          ...prev,
          prestadores: prev.prestadores.map((item) =>
            item.cnes === cnes ? { ...item, status: 'AGUARDANDO_JURIDICO', slotsLivres: 0 } : item
          ),
        }),
        {
          evento: 'SUSPENSAO_CREDENCIAMENTO',
          detalhe: `${p.nome} (${cnes}) suspenso para revisão jurídica`,
        }
      );
      notify(`Atendimentos de ${p.nome} suspensos para revisão jurídica.`, 'info');
    }
  };

  const handleEnableBrowserPush = async () => {
    const perm = await requestLocalPushPermission();
    setPushPermission(perm);
    if (perm === 'granted') {
      const result = dispatchLocalContractPushNotification(contractExpirySummary, {
        onClickFocus: () => {
          setPersona('operador');
          setActiveTab('juridico');
        },
      });
      setLastLocalPushAt(result.timestamp);
      setLastLocalPushChannel(result.channel);
      notify(
        contractExpirySummary.alertCount > 0
          ? `Push do Navegador ativado e alerta enviado (${contractExpirySummary.alertCount} contrato(s) ≤ 30 dias).`
          : 'Push do Navegador ativado. Você será avisado automaticamente quando um contrato estiver a ≤ 30 dias do vencimento.',
        'success'
      );
    } else {
      notify(
        'Notificações nativas indisponíveis ou recusadas neste navegador; o alerta Push Local In-App permanece ativo.',
        'info'
      );
    }
  };

  const handleDispatchLocalContractPush = () => {
    const result = dispatchLocalContractPushNotification(contractExpirySummary, {
      onClickFocus: () => {
        setPersona('operador');
        setActiveTab('juridico');
      },
    });
    setPushPermission(result.permission);
    setLastLocalPushAt(result.timestamp);
    setLastLocalPushChannel(result.channel);
    if (contractExpirySummary.alertCount === 0) {
      notify(result.body, 'success');
      return;
    }
    commitState((prev) => prev, {
      evento: 'NOTIFICACAO_PUSH_CONTRATO_30D',
      detalhe: `Push Local disparado (${result.channel}): ${contractExpirySummary.alertCount} contrato(s) vencendo em ≤ 30 dias`,
    });
    notify(
      `${result.title} — ${result.body}`,
      contractExpirySummary.expiredCount > 0 ? 'error' : 'info'
    );
  };

  const handleRenewContract = (cnes: string, months = 12) => {
    const target = state.prestadores.find((x) => normalizeCnes7(x.cnes) === normalizeCnes7(cnes));
    if (!target) return;
    const novaData = computeRenewedContractDateIso(target.dataVencimentoContrato, months);
    commitState(
      (prev) => ({
        ...prev,
        prestadores: prev.prestadores.map((item) =>
          normalizeCnes7(item.cnes) === normalizeCnes7(cnes)
            ? { ...item, dataVencimentoContrato: novaData }
            : item
        ),
      }),
      {
        evento: 'RENOVACAO_VIGENCIA_CONTRATO',
        detalhe: `Contrato ${target.numeroContrato || target.cnes} (${target.nome}) renovado por +${months} meses até ${formatIsoDateBR(novaData)}`,
      }
    );
    notify(
      `Vigência de ${target.nome} renovada (+${months} meses) até ${formatIsoDateBR(novaData)}.`,
      'success'
    );
  };

  const handleUpdateContractDate = (cnes: string, isoDate: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return;
    const target = state.prestadores.find((x) => normalizeCnes7(x.cnes) === normalizeCnes7(cnes));
    if (!target) return;
    commitState(
      (prev) => ({
        ...prev,
        prestadores: prev.prestadores.map((item) =>
          normalizeCnes7(item.cnes) === normalizeCnes7(cnes)
            ? { ...item, dataVencimentoContrato: isoDate }
            : item
        ),
      }),
      {
        evento: 'ATUALIZACAO_VIGENCIA_CONTRATO',
        detalhe: `Vigência do contrato ${target.numeroContrato || target.cnes} (${target.nome}) ajustada para ${formatIsoDateBR(isoDate)}`,
      }
    );
    notify(
      `Data de vencimento contratual de ${target.nome} atualizada para ${formatIsoDateBR(isoDate)}.`,
      'info'
    );
  };

  const handleSubmitEdital = async (payload: EditalSubmissionPayload) => {
    const cnes = payload.cnes.replace(/\D/g, '').padStart(7, '0');
    const nome = payload.nome.trim().toUpperCase();
    if (!nome || cnes.length !== 7 || cnes === '0000000') {
      notify('Informe o CNES (7 dígitos) e a Razão Social.', 'error');
      return;
    }
    const existing = state.prestadores.find((x) => x.cnes === cnes);
    if (!payload.file && !existing?.contratoAssinadoPdf) {
      notify(
        'Anexe o Contrato Administrativo assinado digitalmente via Gov.br / ICP-Brasil (PDF).',
        'error'
      );
      return;
    }

    const numContrato = `CT-OCI-2026/${cnes.slice(-4)}`;
    const finalizeEdital = (driveUrl: string | undefined, contratoName: string | undefined) => {
      commitState(
        (prev) => {
          const exists = prev.prestadores.some((x) => x.cnes === cnes);
          const updatedRecord: PrestadorCNES = {
            ...(existing || {
              cnes,
              tipoCodigo: '036',
              tipoNome: '036 - Clínica / Centro de Especialidade',
              horarioInicio: '07:00',
              horarioFim: '18:00',
              situacaoCnes: 'ATIVO',
            }),
            nome,
            cnpj: payload.cnpj.trim(),
            endereco: payload.endereco.trim(),
            responsavelLegal: payload.responsavelLegal.trim(),
            municipio: payload.municipio.trim(),
            whatsapp: payload.whatsapp.replace(/\D/g, ''),
            email: payload.email.trim(),
            capacidade: payload.capacidade || 30,
            slotsLivres: 0,
            status: 'AGUARDANDO_JURIDICO',
            jurCnesOk: true,
            jurGovBrOk: Boolean(contratoName || existing?.contratoAssinadoPdf),
            jurFiscalOk: false,
            numeroContrato: numContrato,
            contratoAssinadoPdf: contratoName || existing?.contratoAssinadoPdf,
            contratoDriveUrl: driveUrl || existing?.contratoDriveUrl || '',
          };
          return {
            ...prev,
            prestadores: exists
              ? prev.prestadores.map((x) => (x.cnes === cnes ? updatedRecord : x))
              : [updatedRecord, ...prev.prestadores],
          };
        },
        {
          evento: 'CREDENCIAMENTO_PROTOCOLADO',
          detalhe: `Contrato ${numContrato} protocolado por ${nome} (CNES ${cnes}) — Aguardando Validação Jurídica`,
        }
      );

      notify(
        `Adesão de ${nome} protocolada e encaminhada para Validação Jurídica.`,
        'success'
      );
      if (!lockedExternalMode) {
        setPersona('operador');
        setActiveTab('juridico');
      }
    };

    if (payload.file) {
      executeAuditedDocumentUpload({
        file: payload.file,
        category: 'CONTRATOS',
        targetId: `CNES-${cnes}`,
        cnes,
        onLocalCommit: (driveUrl, standardizedName) => finalizeEdital(driveUrl, standardizedName),
      });
    } else {
      finalizeEdital(existing?.contratoDriveUrl, existing?.contratoAssinadoPdf);
    }
  };

  const handleImportCNESCSV = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const lines = String(reader.result || '').split(/\r?\n/);
      let imported = 0;
      commitState(
        (prev) => {
          const nextList = [...prev.prestadores];
          lines.slice(1, 1000).forEach((line) => {
            const cols = line.split(/[;,\t]/).map((c) => c.replace(/^"|"$/g, '').trim());
            if (cols.length >= 2) {
              const cnes = String(cols[0] || '')
                .replace(/\D/g, '')
                .padStart(7, '0');
              const nome = String(cols[1] || '').toUpperCase();
              if (cnes.length === 7 && cnes !== '0000000' && nome) {
                const idx = nextList.findIndex((p) => p.cnes === cnes);
                if (idx === -1) {
                  nextList.push({
                    cnes,
                    nome,
                    municipio: cols[2] || 'Salinas',
                    tipoCodigo: '036',
                    tipoNome: '036 - Clínica / Centro de Especialidade',
                    horarioInicio: '07:00',
                    horarioFim: '18:00',
                    situacaoCnes: 'ATIVO',
                    status: 'BLOQUEADO_ANTI_GLOSA',
                    capacidade: 30,
                    slotsLivres: 0,
                  });
                  imported++;
                } else {
                  nextList[idx] = { ...nextList[idx], nome };
                }
              }
            }
          });
          return { ...prev, prestadores: nextList };
        },
        {
          evento: 'IMPORTACAO_CSV_CNES',
          detalhe: `Arquivo ${file.name} processado com ${imported} novo(s) estabelecimento(s)`,
        }
      );
      notify(
        `Importação CSV CNES concluída: ${imported} novo(s) estabelecimento(s) incorporados.`,
        'success'
      );
    };
    reader.readAsText(file, 'ISO-8859-1');
  };

  const handleSaveCNESFicha = async (cnes: string, updates: PrestadorUpdatePayload) => {
    const waCheck = validateWhatsAppNumber(updates.whatsapp);
    if (!waCheck.valid) {
      notify(waCheck.error || 'WhatsApp inválido.', 'error');
      return;
    }
    const cleanCnes = normalizeCnes7(cnes);
    if (lockedExternalMode === 'clinica' && !staticHostDetectedRef.current) {
      const res = await submitClinicPortalResponse(cleanCnes, {
        action: 'UPDATE_PROFILE',
        updates,
      });
      if (res.ok && res.prestador) {
        serverVersionRef.current = res.version;
        setState((prev) => ({
          ...prev,
          prestadores: applyPrestadorUpdate(prev.prestadores, cleanCnes, updates),
        }));
        setCnesFichaCode(null);
        setCnesNewMode(false);
        notify(
          `Cadastro sincronizado com a Central CIMES (WhatsApp ${
            formatWhatsAppBR(waCheck.digits) || 'não informado'
          }).`,
          'success'
        );
        return;
      }
      if (!res.backendUnavailable) {
        notify(res.error || 'Falha ao salvar cadastro na Central CIMES.', 'error');
        return;
      }
      staticHostDetectedRef.current = true;
    }
    commitState(
      (prev) => ({
        ...prev,
        prestadores: applyPrestadorUpdate(prev.prestadores, cleanCnes, updates),
      }),
      {
        evento: 'CADASTRO_CNES_ATUALIZADO',
        detalhe: `CNES ${cleanCnes} (${updates.nome}) atualizado · WhatsApp: ${
          formatWhatsAppBR(waCheck.digits) || 'não informado'
        } · Vagas: ${updates.slotsLivres}/${updates.capacidade} · Status: ${updates.status}`,
      }
    );
    setCnesFichaCode(null);
    setCnesNewMode(false);
    notify(
      `Cadastro do credenciado ${updates.nome} atualizado (WhatsApp ${
        formatWhatsAppBR(waCheck.digits) || 'não informado'
      }).`,
      'success'
    );
  };

  const handleCreateNewPrestador = (payload: NewPrestadorPayload) => {
    const res = createPrestadorEntry(state.prestadores, payload);
    if (!res.ok || !res.created) {
      notify(res.error || 'Não foi possível cadastrar o estabelecimento.', 'error');
      return;
    }
    const created = res.created;
    commitState(
      (prev) => ({
        ...prev,
        prestadores: [created, ...prev.prestadores],
      }),
      {
        evento: 'NOVO_CREDENCIADO_CNES',
        detalhe: `Novo estabelecimento CNES ${created.cnes} (${created.nome} · ${created.municipio}/MG) cadastrado`,
      }
    );
    void fetchSignedClinicKeys([created.cnes]);
    setCnesFichaCode(null);
    setCnesNewMode(false);
    notify(
      `Credenciado ${created.nome} (CNES ${created.cnes}) cadastrado com sucesso!`,
      'success'
    );
  };

  const handleTestClinicWhatsApp = (cnes: string, phone: string, nome: string) => {
    const wa = validateWhatsAppNumber(phone);
    if (!wa.valid || wa.digits.length < 10) {
      notify('Informe um WhatsApp válido com DDD (10 ou 11 dígitos) para testar.', 'error');
      return;
    }
    const cleanCnes = normalizeCnes7(cnes);
    const magicLink = appendClinicKeyToUrl(
      `${getPublicPortalBaseUrl()}?lote_cnes=${encodeURIComponent(cleanCnes)}`,
      cleanCnes
    );
    setWhatsAppPreview({
      title: 'Teste de Canal WhatsApp · Clínica Credenciada CNES',
      recipientName: `${nome} (CNES ${cleanCnes})`,
      phone: wa.digits,
      message:
        `Olá, equipe *${nome}*!\n\n` +
        `Esta é uma mensagem de validação do canal oficial de comunicação do *Consórcio de Saúde CIMES (Salinas/MG)*.\n` +
        `- CNES Vinculado: ${cleanCnes}\n` +
        `- Portal Exclusivo de Agendamento & Laudos:\n${magicLink}\n\n` +
        `Confirmamos que os alertas de agenda e reagendamento estão ativos para este número.`,
      magicLink,
      magicLinkLabel: 'Abrir Portal da Clínica',
      onOpenMagicLink: () => {
        openClinicPortal(cleanCnes, null);
      },
    });
  };

  /* ------------------------------------------------------------------------ */
  /* HANDLERS: SIGTAP & APAC                                                  */
  /* ------------------------------------------------------------------------ */
  const handleUpdateSIGTAPItem = (
    idx: number,
    field: keyof OciCatalogItem,
    value: string | number
  ) => {
    commitState((prev) => ({
      ...prev,
      ociCatalog: prev.ociCatalog.map((item, i) =>
        i === idx ? { ...item, [field]: value } : item
      ),
    }));
  };

  const handleAddSIGTAPItem = (
    code: string,
    name: string,
    prazo: number,
    valorSigtap: number
  ) => {
    if (!code || !name) {
      notify('Informe o Código SIGTAP e a Descrição da Oferta OCI.', 'error');
      return;
    }
    commitState(
      (prev) => ({
        ...prev,
        ociCatalog: [
          ...prev.ociCatalog,
          {
            code,
            area: prazo === 30 ? 'Oncologia' : 'Especializada',
            name,
            prazo,
            cbo: '225125',
            valorSigtap,
            valorComplemento: Number((valorSigtap * 0.6).toFixed(2)),
          },
        ],
      }),
      {
        evento: 'SIGTAP_INCLUSAO_OCI',
        detalhe: `Nova oferta ${code} — ${name} incluída no catálogo`,
      }
    );
    notify(`Oferta OCI ${code} incluída na tabela vigente.`, 'success');
  };

  const handleIssueSingleAPAC = (id: string, seq: number) => {
    const j = state.jornadas.find((x) => x.id === id);
    if (!j) return;
    if (!j.laudoEntregue) {
      notify(
        'Bloqueio Portaria SAES/MS nº 1.821/2024: a APAC só pode ser emitida após o protocolo do Laudo Clínico PDF.',
        'error'
      );
      return;
    }
    const comp = (siaCompetencia || '202611').replace(/\D/g, '').padStart(6, '0');
    const apacNumero = generateOfficialAPACSerie7(comp, 1000 + seq);
    commitState(
      (prev) => ({
        ...prev,
        jornadas: prev.jornadas.map((item) =>
          item.id === id
            ? {
                ...item,
                apacCompetencia: comp,
                apacNumero,
                apacStage: 'AGUARDANDO_ENVIO_SIA',
              }
            : item
        ),
      }),
      {
        evento: 'APAC_SERIE7_EMITIDA',
        detalhe: `APAC ${apacNumero} emitida para ${j.paciente} (${j.id})`,
      }
    );
    notify(`APAC Série 7 ${apacNumero} emitida com sucesso.`, 'success');
  };

  const handleIssueAllAPACBatch = () => {
    const comp = (siaCompetencia || '202611').replace(/\D/g, '').padStart(6, '0');
    let count = 0;
    commitState(
      (prev) => ({
        ...prev,
        jornadas: prev.jornadas.map((j) => {
          if (!j.apacNumero && j.laudoEntregue && j.cns && j.cns.length === 15) {
            const apacNumero = generateOfficialAPACSerie7(comp, 2000 + count);
            count++;
            return {
              ...j,
              apacCompetencia: comp,
              apacNumero,
              apacStage: 'AGUARDANDO_ENVIO_SIA',
            };
          }
          return j;
        }),
      }),
      {
        evento: 'APAC_LOTE_EMITIDO',
        detalhe: `Emissão em lote de APACs Série 7 para competência ${comp}`,
      }
    );
    notify(
      count > 0
        ? `${count} APAC(s) apta(s) emitida(s) em lote para competência ${comp}.`
        : 'Nenhuma jornada elegível (com Laudo PDF e CNS 15d) pendente de emissão.',
      count > 0 ? 'success' : 'info'
    );
  };

  const handleAdvanceAllToSIA = () => {
    let count = 0;
    const hojeBr = new Date().toLocaleDateString('pt-BR');
    commitState(
      (prev) => ({
        ...prev,
        jornadas: prev.jornadas.map((j) => {
          if (j.apacNumero && j.apacStage === 'AGUARDANDO_ENVIO_SIA') {
            count++;
            return { ...j, apacStage: 'ENVIADA_SIA', dataEnvioSia: hojeBr };
          }
          return j;
        }),
      }),
      {
        evento: 'LOTE_ENVIADO_SIA',
        detalhe: `Lote de APACs avançado para estágio ENVIADA_SIA`,
      }
    );
    notify(
      count > 0
        ? `${count} APAC(s) avançada(s) para ENVIADA_SIA.`
        : 'Nenhuma APAC no estágio AGUARDANDO_ENVIO_SIA.',
      count > 0 ? 'success' : 'info'
    );
  };

  const handleAdvanceAPACStage = (id: string) => {
    const order: JornadaOCI['apacStage'][] = [
      'A_FATURAR',
      'AGUARDANDO_ENVIO_SIA',
      'ENVIADA_SIA',
      'FATURADA_FNS',
    ];
    commitState((prev) => ({
      ...prev,
      jornadas: prev.jornadas.map((j) => {
        if (j.id !== id) return j;
        const next = order[(order.indexOf(j.apacStage) + 1) % order.length];
        return {
          ...j,
          apacStage: next,
          dataEnvioSia: next === 'ENVIADA_SIA' ? new Date().toLocaleDateString('pt-BR') : j.dataEnvioSia,
          caixaFaecRecebido: next === 'FATURADA_FNS' ? true : j.caixaFaecRecebido,
          ordemBancariaFns:
            next === 'FATURADA_FNS'
              ? j.ordemBancariaFns || `OB-FNS-${Math.floor(100000 + Math.random() * 900000)}`
              : j.ordemBancariaFns,
        };
      }),
    }));
  };

  const handleExportSiaTxt = () => {
    const res = exportMagneticAPACFile(state.jornadas, siaCompetencia);
    if (!res.ok) {
      notify(`Nenhuma APAC emitida para a competência ${siaCompetencia}.`, 'error');
      return;
    }
    commitState((prev) => prev, {
      evento: 'ARQUIVO_MAGNETICO_SIA',
      detalhe: `Arquivo ${res.fileName} exportado com ${res.count} APAC(s)`,
    });
    notify(`Arquivo magnético ${res.fileName} gerado com ${res.count} APAC(s).`, 'success');
  };

  const handleSendFaturamentoEmail = async (email: string) => {
    const comp = (siaCompetencia || '202611').replace(/\D/g, '').padStart(6, '0');
    const aptas = state.jornadas.filter((j) => j.apacNumero && (j.apacCompetencia || comp) === comp);
    if (!email || !email.includes('@')) {
      notify('Informe um e-mail válido para o setor de faturamento.', 'error');
      return;
    }
    if (aptas.length === 0) {
      notify(`Nenhuma APAC emitida para a competência ${comp}.`, 'error');
      return;
    }
    if (!cloudConfig.url) {
      notify('Vincule a URL do Apps Script na engrenagem para disparar e-mails.', 'error');
      return;
    }
    const totalBrutoVal = aptas.reduce(
      (s, j) => s + getJourneyBrutoValue(j, state.ociCatalog),
      0
    );
    const relacaoNominal = aptas
      .map(
        (j) =>
          `- Prot. ${j.id} | Paciente: ${maskNameLGPD(j.paciente)} | APAC: ${j.apacNumero} | OCI: ${
            j.ociCode
          } | Bruto: ${formatBRL(getJourneyBrutoValue(j, state.ociCatalog))}`
      )
      .join('\n');

    try {
      const res = await fetch(cloudConfig.url, {
        method: 'POST',
        body: JSON.stringify({
          token: cloudConfig.token,
          action: 'send_faturamento_lote',
          email,
          quantidade: aptas.length,
          valorBruto: formatBRL(totalBrutoVal),
          relacaoNominal,
          portalUrl: getPublicPortalBaseUrl(),
        }),
      });
      const data = await res.json();
      if (data && data.ok) {
        notify(`Relação nominal de ${aptas.length} APAC(s) enviada para ${email}.`, 'success');
      } else {
        notify(`Aviso no envio: ${data.erro || 'verifique o Apps Script.'}`, 'error');
      }
    } catch {
      notify('Erro de rede ao enviar e-mail ao faturamento.', 'error');
    }
  };

  /* ------------------------------------------------------------------------ */
  /* HANDLERS: CAIXA FNS 70/30 & TCU                                          */
  /* ------------------------------------------------------------------------ */
  const handleQuickReconcileOB = (id: string) => {
    const ob = 'OB-FNS-' + Math.floor(100000 + Math.random() * 900000);
    commitState(
      (prev) => ({
        ...prev,
        jornadas: prev.jornadas.map((j) =>
          j.id === id
            ? {
                ...j,
                caixaFaecRecebido: true,
                ordemBancariaFns: ob,
                dataCreditoFaec: new Date().toLocaleDateString('pt-BR'),
                apacStage: 'FATURADA_FNS',
              }
            : j
        ),
      }),
      {
        evento: 'CONCILIACAO_OB_FNS',
        detalhe: `Ordem Bancária ${ob} conciliada para protocolo ${id}`,
      }
    );
    notify(`Ordem Bancária ${ob} conciliada com sucesso.`, 'success');
  };

  const handleUploadComprovante = async (file: File, id: string, parcela: '70' | '30') => {
    const journey = state.jornadas.find((x) => x.id === id);
    const cnes = journey?.cnes || '0000000';
    const hoje = new Date().toLocaleDateString('pt-BR');
    executeAuditedDocumentUpload({
      file,
      category: 'COMPROVANTES',
      targetId: id,
      cnes,
      competencia: journey?.apacCompetencia || siaCompetencia,
      parcela,
      onLocalCommit: (driveUrl, standardizedName) => {
        commitState(
          (prev) => ({
            ...prev,
            jornadas: prev.jornadas.map((j) => {
              if (j.id !== id) return j;
              if (parcela === '70') {
                return {
                  ...j,
                  pago70: true,
                  comp70FileName: standardizedName,
                  comp70Data: hoje,
                  comp70DriveUrl: driveUrl || j.comp70DriveUrl,
                };
              }
              return {
                ...j,
                pago30: true,
                comp30FileName: standardizedName,
                comp30Data: hoje,
                comp30DriveUrl: driveUrl || j.comp30DriveUrl,
              };
            }),
          }),
          {
            evento: `COMPROVANTE_${parcela}_ANEXADO`,
            detalhe: `Comprovante ${standardizedName} anexado à parcela ${parcela}% (${id})${
              driveUrl ? ' (Drive)' : ' (Fila pendente)'
            }`,
          }
        );
      },
    });
  };

  const handleUploadBulkComprovante = async (
    file: File,
    cnesFilter: string,
    parcela: '70' | '30'
  ) => {
    if (!cnesFilter || cnesFilter === 'TODOS') {
      notify(
        'Selecione primeiro um Estabelecimento específico no filtro para anexar em lote.',
        'error'
      );
      return;
    }
    const hoje = new Date().toLocaleDateString('pt-BR');
    executeAuditedDocumentUpload({
      file,
      category: 'COMPROVANTES',
      targetId: `LOTE-CNES-${cnesFilter}`,
      cnes: cnesFilter,
      competencia: siaCompetencia,
      parcela,
      bulkCnes: cnesFilter,
      onLocalCommit: (driveUrl, standardizedName) => {
        let count = 0;
        commitState(
          (prev) => ({
            ...prev,
            jornadas: prev.jornadas.map((j) => {
              if (j.cnes !== cnesFilter) return j;
              if (parcela === '70' && !j.pago70) {
                count++;
                return {
                  ...j,
                  pago70: true,
                  comp70FileName: standardizedName,
                  comp70Data: hoje,
                  comp70DriveUrl: driveUrl || j.comp70DriveUrl,
                };
              }
              if (parcela === '30' && j.pago70 && !j.pago30) {
                count++;
                return {
                  ...j,
                  pago30: true,
                  comp30FileName: standardizedName,
                  comp30Data: hoje,
                  comp30DriveUrl: driveUrl || j.comp30DriveUrl,
                };
              }
              return j;
            }),
          }),
          {
            evento: `COMPROVANTE_LOTE_${parcela}`,
            detalhe: `Comprovante ${standardizedName} aplicado em lote à parcela ${parcela}% do CNES ${cnesFilter}`,
          }
        );
        notify(`Comprovante ${parcela}% aplicado em lote a ${count} registro(s).`, 'success');
      },
    });
  };

  const handleImportFnsExtract = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const txt = String(reader.result || '');
      let matched = 0;
      commitState(
        (prev) => ({
          ...prev,
          jornadas: prev.jornadas.map((j) => {
            if (j.apacNumero && txt.includes(j.apacNumero)) {
              matched++;
              return {
                ...j,
                caixaFaecRecebido: true,
                apacStage: 'FATURADA_FNS',
                ordemBancariaFns:
                  j.ordemBancariaFns || `OB-CSV-${Math.floor(10000 + Math.random() * 90000)}`,
              };
            }
            return j;
          }),
        }),
        {
          evento: 'CONCILIACAO_EXTRATO_FNS',
          detalhe: `Extrato ${file.name} conciliado com ${matched} APAC(s)`,
        }
      );
      notify(`Extrato FNS conciliado: ${matched} APAC(s) baixada(s).`, 'success');
    };
    reader.readAsText(file);
  };

  const handleGenerateTCUPDF = (compFilter: string) => {
    try {
      const { fileName, blobUrl, hash64 } = generateOfficialTCUAuditPDF(state, taxaAdm, compFilter);
      commitState((prev) => prev, {
        evento: 'DOSSIE_TCU_PDF_GERADO',
        detalhe: `Dossiê ${fileName} emitido com selo SHA-256 ${hash64.slice(0, 16)}...`,
      });
      notify(`Dossiê Oficial TCU (${fileName}) baixado.`, 'success', blobUrl, 'Abrir PDF em nova aba');
    } catch (err) {
      notify(`Erro ao gerar PDF TCU: ${(err as Error).message}`, 'error');
    }
  };

  /* ------------------------------------------------------------------------ */
  /* HANDLERS: CREDENCIADO, PATIENT MAGIC PORTAL & FULL 360 SAVE              */
  /* ------------------------------------------------------------------------ */
  const applyExternalClinicPayload = useCallback(
    (cleanCnes: string, res: { version: number; prestador?: PrestadorCNES; jornadas?: JornadaOCI[] }) => {
      serverVersionRef.current = res.version;
      setState((prev) => {
        const otherPrest = prev.prestadores.filter((p) => normalizeCnes7(p.cnes) !== cleanCnes);
        const otherJ = prev.jornadas.filter((j) => normalizeCnes7(j.cnes) !== cleanCnes);
        return {
          ...prev,
          prestadores: res.prestador ? [res.prestador, ...otherPrest] : prev.prestadores,
          jornadas: res.jornadas
            ? recalculateSLAForJourneys([...res.jornadas, ...otherJ]).map(
                normalizeJourneyCommunication
              )
            : prev.jornadas,
        };
      });
    },
    []
  );

  const handleClinicConfirmSingle = async (id: string) => {
    const j = state.jornadas.find((x) => x.id === id);
    if (!j) return;
    const normCnes = normalizeCnes7(lockedClinicCnes || j.cnes);
    if (lockedExternalMode === 'clinica' && normCnes && !staticHostDetectedRef.current) {
      const res = await submitClinicPortalResponse(normCnes, {
        action: 'CONFIRM_SINGLE',
        journeyId: id,
      });
      if (res.ok) {
        applyExternalClinicPayload(normCnes, res);
        notify(`Agenda de ${j.paciente} confirmada e sincronizada com a Central CIMES.`, 'success');
        return;
      }
      if (!res.backendUnavailable) {
        notify(res.error || 'Erro ao enviar confirmação à Central CIMES.', 'error');
        return;
      }
      staticHostDetectedRef.current = true;
    }
    const ts = new Date().toLocaleString('pt-BR');
    const nowIso = new Date().toISOString();
    commitState(
      (prev) => ({
        ...prev,
        jornadas: prev.jornadas.map((item) =>
          item.id === id
            ? {
                ...item,
                statusClinica: 'ACEITO',
                propostaReagendamento: '',
                propostaPendente: null,
                ultimaInteracaoAutor: 'CLINICA',
                ultimaInteracaoEm: ts,
                ultimaRespostaClinicaEm: nowIso,
                comunicacaoAgendamento: [
                  ...(item.comunicacaoAgendamento || []),
                  {
                    id: `MSG-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                    ts,
                    autor: 'CLINICA',
                    tipo: 'CONFIRMACAO',
                    mensagem: `Clínica confirmou o agendamento para ${item.dataAgendada || '-'} às ${item.horaAgendada || '08:00'}.`,
                    dataSugerida: item.dataAgendada,
                    horaSugerida: item.horaAgendada,
                  },
                ],
              }
            : item
        ),
      }),
      {
        evento: 'CLINICA_CONFIRMOU_AGENDA',
        detalhe: `Clínica CNES ${j.cnes} confirmou agenda de ${j.paciente} (${j.id})`,
      }
    );
    notify(`Agenda de ${j.paciente} confirmada pela clínica.`, 'success');
  };

  const handleClinicConfirmAllBatch = async (cnes: string) => {
    const normCnes = normalizeCnes7(cnes);
    if (lockedExternalMode === 'clinica' && normCnes && !staticHostDetectedRef.current) {
      const res = await submitClinicPortalResponse(normCnes, { action: 'CONFIRM_BATCH' });
      if (res.ok) {
        applyExternalClinicPayload(normCnes, res);
        const n = res.affectedCount || 0;
        notify(
          n > 0
            ? `${n} agendamento(s) confirmados em massa e sincronizados com a Central CIMES.`
            : 'Todos os agendamentos desta clínica já estão confirmados.',
          n > 0 ? 'success' : 'info'
        );
        return;
      }
      if (!res.backendUnavailable) {
        notify(res.error || 'Erro ao confirmar agendamentos em massa na Central CIMES.', 'error');
        return;
      }
      staticHostDetectedRef.current = true;
    }
    const ts = new Date().toLocaleString('pt-BR');
    const nowIso = new Date().toISOString();
    let count = 0;
    commitState(
      (prev) => ({
        ...prev,
        jornadas: prev.jornadas.map((j) => {
          if (normalizeCnes7(j.cnes) === normCnes && (j.statusClinica !== 'ACEITO' || j.propostaPendente)) {
            count++;
            return {
              ...j,
              statusClinica: 'ACEITO',
              propostaReagendamento: '',
              propostaPendente: null,
              ultimaInteracaoAutor: 'CLINICA',
              ultimaInteracaoEm: ts,
              ultimaRespostaClinicaEm: nowIso,
              comunicacaoAgendamento: [
                ...(j.comunicacaoAgendamento || []),
                {
                  id: `MSG-${Date.now()}-${count}`,
                  ts,
                  autor: 'CLINICA',
                  tipo: 'CONFIRMACAO',
                  mensagem: `Confirmação em lote pela clínica para ${j.dataAgendada || '-'} às ${j.horaAgendada || '08:00'}.`,
                  dataSugerida: j.dataAgendada,
                  horaSugerida: j.horaAgendada,
                },
              ],
            };
          }
          return j;
        }),
      }),
      {
        evento: 'CLINICA_CONFIRMACAO_LOTE',
        detalhe: `Clínica CNES ${normCnes} confirmou agendamentos em massa`,
      }
    );
    notify(
      count > 0
        ? `${count} agendamento(s) confirmados em massa.`
        : 'Todos os agendamentos desta clínica já estão confirmados.',
      count > 0 ? 'success' : 'info'
    );
  };

  const handleClinicSubmitSingleReschedule = async (
    id: string,
    novaData: string,
    novaHora: string,
    motivo: string
  ) => {
    if (!novaData || !motivo) {
      notify('Informe a nova data e a justificativa operacional.', 'error');
      return;
    }
    const targetJ = state.jornadas.find((x) => x.id === id);
    const normCnes = normalizeCnes7(lockedClinicCnes || targetJ?.cnes);
    if (lockedExternalMode === 'clinica' && normCnes && !staticHostDetectedRef.current) {
      const res = await submitClinicPortalResponse(normCnes, {
        action: 'PROPOSE_SINGLE',
        journeyId: id,
        novaData,
        novaHora,
        motivo,
      });
      if (res.ok) {
        applyExternalClinicPayload(normCnes, res);
        setClinicRescheduleState({ mode: null });
        notify('Proposta de nova data/horário enviada em tempo real à Central CIMES.', 'success');
        return;
      }
      if (!res.backendUnavailable) {
        notify(res.error || 'Erro ao enviar proposta à Central CIMES.', 'error');
        return;
      }
      staticHostDetectedRef.current = true;
    }
    const ts = new Date().toLocaleString('pt-BR');
    const nowIso = new Date().toISOString();
    const texto = `Clínica propôs ${novaData} às ${novaHora} (${motivo})`;
    commitState(
      (prev) => ({
        ...prev,
        jornadas: prev.jornadas.map((j) =>
          j.id === id
            ? {
                ...j,
                statusClinica: 'REAGENDAMENTO_SOLICITADO',
                propostaReagendamento: texto,
                propostaPendente: {
                  autor: 'CLINICA',
                  novaData,
                  novaHora,
                  motivo,
                  criadaEm: ts,
                },
                ultimaInteracaoAutor: 'CLINICA',
                ultimaInteracaoEm: ts,
                ultimaRespostaClinicaEm: nowIso,
                comunicacaoAgendamento: [
                  ...(j.comunicacaoAgendamento || []),
                  {
                    id: `MSG-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                    ts,
                    autor: 'CLINICA',
                    tipo: 'PROPOSTA_CLINICA',
                    mensagem: motivo,
                    dataSugerida: novaData,
                    horaSugerida: novaHora,
                  },
                ],
              }
            : j
        ),
      }),
      {
        evento: 'PROPOSTA_REAGENDAMENTO_CLINICA',
        detalhe: `Protocolo ${id}: ${texto}`,
      }
    );
    setClinicRescheduleState({ mode: null });
    notify('Proposta de nova data/horário enviada à Central de Regulação CIMES.', 'success');
  };

  const handleClinicSubmitBatchReschedule = async (
    cnes: string,
    oldDate: string,
    newDate: string,
    newHora: string,
    motivo: string
  ) => {
    if (!newDate || !motivo) {
      notify('Informe a nova data sugerida e o motivo do lote.', 'error');
      return;
    }
    const normCnes = normalizeCnes7(cnes);
    if (lockedExternalMode === 'clinica' && normCnes && !staticHostDetectedRef.current) {
      const res = await submitClinicPortalResponse(normCnes, {
        action: 'PROPOSE_BATCH',
        oldDate,
        novaData: newDate,
        novaHora: newHora,
        motivo,
      });
      if (res.ok) {
        applyExternalClinicPayload(normCnes, res);
        setClinicRescheduleState({ mode: null });
        notify(
          `Proposta de reagendamento em lote enviada à Central CIMES para ${res.affectedCount || 0} paciente(s).`,
          'success'
        );
        return;
      }
      if (!res.backendUnavailable) {
        notify(res.error || 'Erro ao enviar proposta em lote à Central CIMES.', 'error');
        return;
      }
      staticHostDetectedRef.current = true;
    }
    const ts = new Date().toLocaleString('pt-BR');
    const nowIso = new Date().toISOString();
    let count = 0;
    const texto = `Lote Clínica: ${newDate} às ${newHora} (${motivo})`;
    commitState(
      (prev) => ({
        ...prev,
        jornadas: prev.jornadas.map((j) => {
          if (
            normalizeCnes7(j.cnes) === normCnes &&
            !j.laudoEntregue &&
            (!oldDate || j.dataAgendada === oldDate)
          ) {
            count++;
            return {
              ...j,
              statusClinica: 'REAGENDAMENTO_SOLICITADO',
              propostaReagendamento: texto,
              propostaPendente: {
                autor: 'CLINICA',
                novaData: newDate,
                novaHora: newHora,
                motivo,
                criadaEm: ts,
              },
              ultimaInteracaoAutor: 'CLINICA',
              ultimaInteracaoEm: ts,
              ultimaRespostaClinicaEm: nowIso,
              comunicacaoAgendamento: [
                ...(j.comunicacaoAgendamento || []),
                {
                  id: `MSG-${Date.now()}-${count}`,
                  ts,
                  autor: 'CLINICA',
                  tipo: 'PROPOSTA_CLINICA',
                  mensagem: `Proposta em lote: ${motivo}`,
                  dataSugerida: newDate,
                  horaSugerida: newHora,
                },
              ],
            };
          }
          return j;
        }),
      }),
      {
        evento: 'PROPOSTA_LOTE_CLINICA',
        detalhe: `CNES ${normCnes} propôs nova data (${newDate}) em lote`,
      }
    );
    setClinicRescheduleState({ mode: null });
    notify(`Proposta de reagendamento em lote enviada para ${count} paciente(s).`, 'success');
  };

  const handleApproveClinicProposal = (id: string) => {
    const j = state.jornadas.find((x) => x.id === id);
    if (!j) return;
    const prop = j.propostaPendente || parseLegacyProposalText(j.propostaReagendamento, 'CLINICA');
    if (!prop) {
      notify('Nenhuma proposta de data/horário estruturada localizada para aprovação.', 'error');
      return;
    }
    const ts = new Date().toLocaleString('pt-BR');
    commitState(
      (prev) => ({
        ...prev,
        jornadas: recalculateSLAForJourneys(
          prev.jornadas.map((item) =>
            item.id === id
              ? {
                  ...item,
                  dataAgendada: prop.novaData,
                  horaAgendada: prop.novaHora,
                  statusClinica: 'ACEITO',
                  propostaReagendamento: '',
                  propostaPendente: null,
                  ultimaInteracaoAutor: 'CIMES',
                  ultimaInteracaoEm: ts,
                  historicoReagendamentos: [
                    ...(item.historicoReagendamentos || []),
                    {
                      ts,
                      detalhe: `Central CIMES aprovou proposta da clínica: ${item.dataAgendada} ${item.horaAgendada} -> ${prop.novaData} ${prop.novaHora} (${prop.motivo})`,
                    },
                  ],
                  comunicacaoAgendamento: [
                    ...(item.comunicacaoAgendamento || []),
                    {
                      id: `MSG-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                      ts,
                      autor: 'CIMES',
                      tipo: 'APROVACAO_CIMES',
                      mensagem: `Central CIMES aprovou a nova data proposta pela clínica (${prop.novaData} às ${prop.novaHora}).`,
                      dataSugerida: prop.novaData,
                      horaSugerida: prop.novaHora,
                    },
                  ],
                }
              : item
          )
        ),
      }),
      {
        evento: 'CIMES_APROVOU_PROPOSTA_CLINICA',
        detalhe: `Protocolo ${id} atualizado para ${prop.novaData} às ${prop.novaHora} após aprovação CIMES`,
      }
    );
    notify(
      `Nova data aprovada para ${j.paciente}: ${prop.novaData} às ${prop.novaHora}. Você já pode avisar o paciente no WhatsApp.`,
      'success'
    );
  };

  const handleCimesCounterProposal = (
    id: string,
    novaData: string,
    novaHora: string,
    motivo: string,
    openWhatsAppAfter: boolean
  ) => {
    if (!novaData || !motivo) {
      notify('Informe a data da contraproposta e a orientação da Regulação CIMES.', 'error');
      return;
    }
    const j = state.jornadas.find((x) => x.id === id);
    if (!j) return;
    const ts = new Date().toLocaleString('pt-BR');
    const texto = `CIMES contrapropôs ${novaData} às ${novaHora} (${motivo})`;
    commitState(
      (prev) => ({
        ...prev,
        jornadas: prev.jornadas.map((item) =>
          item.id === id
            ? {
                ...item,
                statusClinica: 'REAGENDAMENTO_SOLICITADO',
                propostaReagendamento: texto,
                propostaPendente: {
                  autor: 'CIMES',
                  novaData,
                  novaHora,
                  motivo,
                  criadaEm: ts,
                },
                ultimaInteracaoAutor: 'CIMES',
                ultimaInteracaoEm: ts,
                comunicacaoAgendamento: [
                  ...(item.comunicacaoAgendamento || []),
                  {
                    id: `MSG-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                    ts,
                    autor: 'CIMES',
                    tipo: 'CONTRAPROPOSTA_CIMES',
                    mensagem: motivo,
                    dataSugerida: novaData,
                    horaSugerida: novaHora,
                  },
                ],
              }
            : item
        ),
      }),
      {
        evento: 'CIMES_ENVIOU_CONTRAPROPOSTA_CLINICA',
        detalhe: `Protocolo ${id}: ${texto}`,
      }
    );
    setCimesCounterProposalId(null);
    notify(`Contraproposta enviada ao Portal da Clínica (${novaData} às ${novaHora}).`, 'success');
    if (openWhatsAppAfter) {
      setTimeout(() => handleWhatsAppClinic(id), 80);
    }
  };

  const handleClinicAcceptCimesCounterProposal = async (id: string) => {
    const j = state.jornadas.find((x) => x.id === id);
    if (!j || !j.propostaPendente) return;
    const prop = j.propostaPendente;
    const normCnes = normalizeCnes7(lockedClinicCnes || j.cnes);
    if (lockedExternalMode === 'clinica' && normCnes && !staticHostDetectedRef.current) {
      const res = await submitClinicPortalResponse(normCnes, {
        action: 'ACCEPT_COUNTER',
        journeyId: id,
      });
      if (res.ok) {
        applyExternalClinicPayload(normCnes, res);
        notify(
          `Contraproposta CIMES aceita e sincronizada! Agenda confirmada para ${prop.novaData} às ${prop.novaHora}.`,
          'success'
        );
        return;
      }
      if (!res.backendUnavailable) {
        notify(res.error || 'Erro ao confirmar contraproposta na Central CIMES.', 'error');
        return;
      }
      staticHostDetectedRef.current = true;
    }
    const ts = new Date().toLocaleString('pt-BR');
    const nowIso = new Date().toISOString();
    commitState(
      (prev) => ({
        ...prev,
        jornadas: recalculateSLAForJourneys(
          prev.jornadas.map((item) =>
            item.id === id
              ? {
                  ...item,
                  dataAgendada: prop.novaData,
                  horaAgendada: prop.novaHora,
                  statusClinica: 'ACEITO',
                  propostaReagendamento: '',
                  propostaPendente: null,
                  ultimaInteracaoAutor: 'CLINICA',
                  ultimaInteracaoEm: ts,
                  ultimaRespostaClinicaEm: nowIso,
                  historicoReagendamentos: [
                    ...(item.historicoReagendamentos || []),
                    {
                      ts,
                      detalhe: `Clínica aceitou contraproposta da Central CIMES: ${prop.novaData} às ${prop.novaHora}`,
                    },
                  ],
                  comunicacaoAgendamento: [
                    ...(item.comunicacaoAgendamento || []),
                    {
                      id: `MSG-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                      ts,
                      autor: 'CLINICA',
                      tipo: 'CONFIRMACAO',
                      mensagem: `Clínica aceitou a contraproposta CIMES para ${prop.novaData} às ${prop.novaHora}.`,
                      dataSugerida: prop.novaData,
                      horaSugerida: prop.novaHora,
                    },
                  ],
                }
              : item
          )
        ),
      }),
      {
        evento: 'CLINICA_ACEITOU_CONTRAPROPOSTA_CIMES',
        detalhe: `Protocolo ${id} confirmado pela clínica para ${prop.novaData} às ${prop.novaHora}`,
      }
    );
    notify(
      `Contraproposta CIMES aceita! Agenda confirmada para ${prop.novaData} às ${prop.novaHora}.`,
      'success'
    );
  };

  const handleSendClinicMessage = async (id: string, message: string) => {
    const clean = message.trim();
    if (!clean) return;
    const j = state.jornadas.find((x) => x.id === id);
    if (!j) return;
    const normCnes = normalizeCnes7(lockedClinicCnes || j.cnes);
    if (lockedExternalMode === 'clinica' && normCnes && !staticHostDetectedRef.current) {
      const res = await submitClinicPortalResponse(normCnes, {
        action: 'SEND_MESSAGE',
        journeyId: id,
        message: clean,
      });
      if (res.ok) {
        applyExternalClinicPayload(normCnes, res);
        notify('Mensagem enviada em tempo real à Central de Regulação CIMES.', 'success');
        return;
      }
      if (!res.backendUnavailable) {
        notify(res.error || 'Erro ao enviar mensagem à Central CIMES.', 'error');
        return;
      }
      staticHostDetectedRef.current = true;
    }
    const ts = new Date().toLocaleString('pt-BR');
    const nowIso = new Date().toISOString();
    commitState(
      (prev) => ({
        ...prev,
        jornadas: prev.jornadas.map((item) =>
          item.id === id
            ? {
                ...item,
                ultimaInteracaoAutor: 'CLINICA',
                ultimaInteracaoEm: ts,
                ultimaRespostaClinicaEm: nowIso,
                comunicacaoAgendamento: [
                  ...(item.comunicacaoAgendamento || []),
                  {
                    id: `MSG-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                    ts,
                    autor: 'CLINICA',
                    tipo: 'MENSAGEM',
                    mensagem: clean,
                  },
                ],
              }
            : item
        ),
      }),
      {
        evento: 'MENSAGEM_CLINICA_PARA_CIMES',
        detalhe: `Protocolo ${id} (CNES ${j.cnes}): ${clean}`,
      }
    );
    notify('Mensagem enviada à Central de Regulação CIMES.', 'success');
  };

  const handleClinicWhatsAppCimes = (id: string, customNote?: string) => {
    const j = state.jornadas.find((x) => x.id === id);
    if (!j) return;
    const prest = state.prestadores.find((p) => normalizeCnes7(p.cnes) === normalizeCnes7(j.cnes));
    const { message, phone } = buildWhatsAppCimesReplyMessage(j, prest, customNote);
    setWhatsAppPreview({
      title: 'Retorno Institucional da Clínica → Central CIMES',
      recipientName: 'Central de Regulação CIMES (Salinas/MG)',
      phone,
      message,
    });
  };

  const handleUploadLaudo = async (file: File, id: string) => {
    const journey = state.jornadas.find((x) => x.id === id);
    const cnes = normalizeCnes7(lockedClinicCnes || journey?.cnes) || '0000000';
    if (lockedExternalMode === 'clinica' && !staticHostDetectedRef.current) {
      const standardizedName = buildStandardizedDriveFileName({
        category: 'LAUDOS',
        targetId: id,
        cnes,
        competencia: journey?.apacCompetencia || siaCompetencia,
        originalName: file.name,
      });
      const res = await submitClinicPortalResponse(cnes, {
        action: 'LAUDO_UPLOADED',
        journeyId: id,
        fileName: standardizedName,
      });
      if (res.ok) {
        applyExternalClinicPayload(cnes, res);
        notify(`Laudo ${standardizedName} protocolado e enviado à Central CIMES!`, 'success');
        return;
      }
      if (!res.backendUnavailable) {
        notify(res.error || 'Erro ao protocolar laudo na Central CIMES.', 'error');
        return;
      }
      staticHostDetectedRef.current = true;
    }
    executeAuditedDocumentUpload({
      file,
      category: 'LAUDOS',
      targetId: id,
      cnes,
      competencia: journey?.apacCompetencia || siaCompetencia,
      onLocalCommit: (driveUrl, standardizedName) => {
        const nowIso = new Date().toISOString();
        commitState(
          (prev) => ({
            ...prev,
            jornadas: prev.jornadas.map((j) =>
              j.id === id
                ? {
                    ...j,
                    laudoEntregue: true,
                    laudoData: new Date().toISOString().slice(0, 10),
                    laudoFileName: standardizedName,
                    laudoDriveUrl: driveUrl || j.laudoDriveUrl,
                    ultimaRespostaClinicaEm: nowIso,
                  }
                : j
            ),
          }),
          {
            evento: 'LAUDO_CLINICO_PROTOCOLADO',
            detalhe: `Laudo ${standardizedName} protocolado para protocolo ${id}${
              driveUrl ? ' (Drive)' : ' (Fila pendente)'
            }`,
          }
        );
      },
    });
  };

  const handlePatientConfirmPresence = async (id: string) => {
    if (lockedExternalMode === 'paciente' && !staticHostDetectedRef.current) {
      setPatientPortalSubmitting(true);
      const res = await submitPatientPortalResponse(id, { action: 'CONFIRM' });
      setPatientPortalSubmitting(false);
      if (res.ok && res.portalView) {
        serverVersionRef.current = res.version;
        setPatientPortalView(res.portalView);
        setPatientPortalError(null);
        notify('Presença confirmada e registrada na Central CIMES!', 'success');
        return;
      }
      if (!res.backendUnavailable) {
        notify(res.error || 'Não foi possível confirmar sua presença agora. Tente novamente.', 'error');
        return;
      }
      staticHostDetectedRef.current = true;
    }
    const nowIso = new Date().toISOString();
    setPatientPortalView(null);
    setPatientPortalError(null);
    commitState(
      (prev) => ({
        ...prev,
        jornadas: prev.jornadas.map((j) =>
          normalizeProtocolId(j.id) === normalizeProtocolId(id)
            ? {
                ...j,
                statusConfirmacao: 'CONFIRMADO',
                propostaReagendamento: '',
                ultimaRespostaPacienteEm: nowIso,
              }
            : j
        ),
      }),
      {
        evento: 'PACIENTE_CONFIRMOU_PRESENCA',
        detalhe: `Beneficiário confirmou presença via Portal Zero CID (${id})`,
      }
    );
    notify('Presença confirmada com sucesso!', 'success');
  };

  const handlePatientRequestReschedule = async (
    id: string,
    novaData: string,
    novoPeriodo: string,
    motivo: string
  ) => {
    if (lockedExternalMode === 'paciente' && !staticHostDetectedRef.current) {
      setPatientPortalSubmitting(true);
      const res = await submitPatientPortalResponse(id, {
        action: 'RESCHEDULE',
        novaData,
        novoPeriodo,
        motivo,
      });
      setPatientPortalSubmitting(false);
      if (res.ok && res.portalView) {
        serverVersionRef.current = res.version;
        setPatientPortalView(res.portalView);
        setPatientPortalError(null);
        notify('Pedido de nova data enviado em tempo real à equipe do CIMES!', 'success');
        return;
      }
      if (!res.backendUnavailable) {
        notify(res.error || 'Não foi possível enviar o pedido agora. Tente novamente.', 'error');
        return;
      }
      staticHostDetectedRef.current = true;
    }
    const nowIso = new Date().toISOString();
    const proposta = `Paciente solicitou ${novaData} · ${novoPeriodo} (${motivo})`;
    setPatientPortalView(null);
    setPatientPortalError(null);
    commitState(
      (prev) => ({
        ...prev,
        jornadas: prev.jornadas.map((j) =>
          normalizeProtocolId(j.id) === normalizeProtocolId(id)
            ? {
                ...j,
                statusConfirmacao: 'REAGENDAMENTO_SOLICITADO',
                propostaReagendamento: proposta,
                ultimaRespostaPacienteEm: nowIso,
              }
            : j
        ),
      }),
      {
        evento: 'PACIENTE_SOLICITOU_REAGENDAMENTO',
        detalhe: `${id}: ${proposta}`,
      }
    );
    notify('Pedido de nova data enviado à equipe de acolhimento do CIMES.', 'success');
  };

  const handleSavePatientFull360 = (p: PatientFull360SavePayload) => {
    const j = state.jornadas.find((x) => x.id === p.id);
    if (!j) return;

    const oldDate = j.dataAgendada;
    const oldHora = j.horaAgendada || '08:00';
    const oldCnes = j.cnes;
    const houveMudanca = oldDate !== p.dataAgendada || oldHora !== p.horaAgendada || oldCnes !== p.cnes;
    const targetPrest = state.prestadores.find((x) => x.cnes === p.cnes);

    if (houveMudanca) {
      if (!p.motivo) {
        notify('Informe o Motivo / Justificativa do reagendamento ou troca de estabelecimento.', 'error');
        return;
      }
      if (!targetPrest || targetPrest.status !== 'CREDENCIADO') {
        notify('O estabelecimento de destino não está homologado como CREDENCIADO.', 'error');
        return;
      }
      const todayIso = new Date().toISOString().slice(0, 10);
      if (p.dataAgendada < todayIso) {
        notify('A nova data de agendamento não pode ser anterior à data de hoje.', 'error');
        return;
      }
      const hIni = targetPrest.horarioInicio || '07:00';
      const hFim = targetPrest.horarioFim || '18:00';
      if (p.horaAgendada < hIni || p.horaAgendada > hFim) {
        notify(
          `Horário ${p.horaAgendada} fora do expediente cadastrado de ${targetPrest.nome} (${hIni} às ${hFim}).`,
          'error'
        );
        return;
      }
      if (j.dataInicio) {
        const dtIni = new Date(`${j.dataInicio}T00:00:00`);
        const dtFimSla = new Date(dtIni.getTime() + Number(j.prazoTotal || 60) * 86400000);
        const dtNova = new Date(`${p.dataAgendada}T00:00:00`);
        if (dtNova > dtFimSla) {
          notify(
            `Auditoria SLA: a data ${p.dataAgendada} ultrapassa o prazo fatal de ${
              j.prazoTotal
            }d (${dtFimSla.toLocaleDateString('pt-BR')}).`,
            'error'
          );
          return;
        }
      }
    }

    const resumo = `${oldDate} ${oldHora} (CNES ${oldCnes}) -> ${p.dataAgendada} ${p.horaAgendada} (CNES ${p.cnes}) · Motivo: ${p.motivo}`;

    commitState(
      (prev) => {
        let nextPrest = prev.prestadores;
        if (houveMudanca && oldCnes !== p.cnes) {
          nextPrest = prev.prestadores.map((item) => {
            if (item.cnes === oldCnes) {
              return {
                ...item,
                slotsLivres: Math.min(item.capacidade || 30, (item.slotsLivres || 0) + 1),
              };
            }
            if (item.cnes === p.cnes) {
              return { ...item, slotsLivres: Math.max(0, (item.slotsLivres || 0) - 1) };
            }
            return item;
          });
        }
        return {
          ...prev,
          prestadores: nextPrest,
          jornadas: prev.jornadas.map((item) => {
            if (item.id !== p.id) return item;
            return {
              ...item,
              paciente: p.paciente.trim().toUpperCase() || item.paciente,
              nomeMae: p.nomeMae.trim().toUpperCase(),
              dataNascimento: p.dataNascimento,
              cns: p.cns.replace(/\D/g, '') || item.cns,
              cpf: p.cpf.trim(),
              whatsapp: p.whatsapp.replace(/\D/g, ''),
              telefoneRecado: p.telefoneRecado.replace(/\D/g, ''),
              municipio: p.municipio.trim() || item.municipio,
              enderecoTfd: p.enderecoTfd.trim(),
              cnes: p.cnes,
              dataAgendada: p.dataAgendada,
              horaAgendada: p.horaAgendada,
              statusConfirmacao: houveMudanca ? 'PENDENTE' : item.statusConfirmacao,
              statusClinica: houveMudanca ? 'PENDENTE' : item.statusClinica,
              propostaReagendamento: houveMudanca ? '' : item.propostaReagendamento,
              historicoReagendamentos: houveMudanca
                ? [{ ts: new Date().toLocaleString('pt-BR'), detalhe: resumo }, ...(item.historicoReagendamentos || [])]
                : item.historicoReagendamentos,
            };
          }),
        };
      },
      {
        evento: houveMudanca ? 'REAGENDAMENTO_360' : 'CADASTRO_360_ATUALIZADO',
        detalhe: houveMudanca ? `${j.paciente} (${j.id}): ${resumo}` : `Cadastro atualizado (${j.id})`,
      }
    );

    setFull360Id(null);
    notify(
      houveMudanca
        ? `Reagendamento de ${j.paciente} registrado. Reenvie o WhatsApp humanizado.`
        : `Cadastro Full 360° de ${j.paciente} salvo.`,
      'success'
    );
  };

  const handleToggleRaioXFlag = (
    id: string,
    field: 'pago70' | 'pago30' | 'siaGlosada',
    val: boolean
  ) => {
    commitState((prev) => ({
      ...prev,
      jornadas: prev.jornadas.map((j) => (j.id === id ? { ...j, [field]: val } : j)),
    }));
  };

  const handleSendInviteEmail = async (cnes: string, email: string) => {
    const p = state.prestadores.find((x) => x.cnes === cnes);
    if (!p || !email) {
      notify('Selecione o estabelecimento e informe um e-mail válido.', 'error');
      return;
    }
    commitState((prev) => ({
      ...prev,
      prestadores: prev.prestadores.map((item) => (item.cnes === cnes ? { ...item, email } : item)),
    }));
    if (!cloudConfig.url) {
      notify('Configure a URL do Apps Script na engrenagem para disparar e-mails.', 'error');
      return;
    }
    try {
      const res = await fetch(cloudConfig.url, {
        method: 'POST',
        body: JSON.stringify({
          token: cloudConfig.token,
          action: 'send_invite_email',
          email,
          nome: p.nome,
          cnes: p.cnes,
          municipio: p.municipio,
          fichaUrl: getOfficialCNESFichaUrl(p),
          portalUrl: `${getPublicPortalBaseUrl()}?convite=${encodeURIComponent(p.cnes)}`,
        }),
      });
      const data = await res.json();
      setInviteModalCnes(null);
      if (data && data.ok) {
        notify(`Convite oficial enviado para ${email} com link mágico.`, 'success');
      } else {
        notify(`Falha no envio: ${data.erro || 'verifique permissões do Apps Script.'}`, 'error');
      }
    } catch {
      notify('Erro de rede ao acionar envio de e-mail.', 'error');
    }
  };

  const handleSendClinicReminderEmail = async (cnes: string) => {
    const p = state.prestadores.find((x) => x.cnes === cnes);
    const itens = state.jornadas.filter((j) => j.cnes === cnes && !j.laudoEntregue);
    if (!p || !p.email) {
      notify(`Estabelecimento ${p ? p.nome : cnes} sem e-mail cadastrado na Ficha CNES 360°.`, 'error');
      return;
    }
    if (!cloudConfig.url) {
      notify('Vincule a URL do Apps Script na engrenagem para disparar e-mails.', 'error');
      return;
    }
    const listaPacientes = itens
      .map(
        (j) =>
          `- Prot. ${j.id} | ${maskNameLGPD(j.paciente)} | Data: ${j.dataAgendada || '-'} | SLA: ${
            j.diasRestantes
          }d`
      )
      .join('\n');
    try {
      const res = await fetch(cloudConfig.url, {
        method: 'POST',
        body: JSON.stringify({
          token: cloudConfig.token,
          action: 'send_clinic_reminder_email',
          email: p.email,
          nome: p.nome,
          cnes: p.cnes,
          quantidade: itens.length,
          listaPacientes,
          portalUrl: appendClinicKeyToUrl(
            `${getPublicPortalBaseUrl()}?lote_cnes=${encodeURIComponent(p.cnes)}`,
            p.cnes
          ),
        }),
      });
      const data = await res.json();
      if (data && data.ok) notify(`Cobrança preventiva enviada para ${p.email}.`, 'success');
      else notify(`Aviso no envio: ${data.erro || 'verifique o Apps Script.'}`, 'error');
    } catch {
      notify('Erro de rede ao enviar cobrança por e-mail.', 'error');
    }
  };

  const dailyNavItems: {
    id: OperatorTabId;
    label: string;
    icon: React.ReactNode;
    badge?: number;
    badgeTone?: 'danger' | 'info' | 'neutral';
  }[] = [
    {
      id: 'sla',
      label: '1. Esteira Lean & SLA',
      icon: <Activity className="w-4 h-4 shrink-0" />,
      badge: badges.slaCriticos,
      badgeTone: 'danger',
    },
    {
      id: 'captacao',
      label: '2. Captação & Fila Puxada',
      icon: <Sparkles className="w-4 h-4 shrink-0" />,
      badge: badges.filaCount,
      badgeTone: 'info',
    },
    {
      id: 'apac',
      label: '3. APAC Série 7 & Glosas',
      icon: <FileCheck2 className="w-4 h-4 shrink-0" />,
      badge: badges.glosasAbertas > 0 ? badges.glosasAbertas : undefined,
      badgeTone: 'danger',
    },
    {
      id: 'financeiro',
      label: '4. Caixa FNS & 70/30',
      icon: <Landmark className="w-4 h-4 shrink-0" />,
    },
  ];

  const backofficeNavItems: {
    id: OperatorTabId;
    label: string;
    icon: React.ReactNode;
    badge?: number;
    badgeTone?: 'danger' | 'info' | 'neutral';
  }[] = [
    {
      id: 'juridico',
      label: 'Credenciamento Legal',
      icon: <FileSignature className="w-4 h-4 shrink-0" />,
      badge: badges.contratosVencendo30d > 0 ? badges.contratosVencendo30d : undefined,
      badgeTone: 'danger',
    },
    {
      id: 'cnes',
      label: 'Mapa da Rede & CNES',
      icon: <Network className="w-4 h-4 shrink-0" />,
      badge: badges.cnesCount,
      badgeTone: 'neutral',
    },
    {
      id: 'sigtap',
      label: 'SIGTAP & Precificação',
      icon: <Calculator className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'lgpd',
      label: 'Governança LGPD & QA',
      icon: <Shield className="w-4 h-4 shrink-0" />,
      badge: badges.lgpdRevisaoVencida > 0 ? badges.lgpdRevisaoVencida : undefined,
      badgeTone: 'danger',
    },
  ];

  const activePatientJourney = activePatientProtocol
    ? state.jornadas.find(
        (j) => normalizeProtocolId(j.id) === normalizeProtocolId(activePatientProtocol)
      )
    : undefined;
  const activePatientPrestador = activePatientJourney
    ? state.prestadores.find(
        (p) => normalizeCnes7(p.cnes) === normalizeCnes7(activePatientJourney.cnes)
      )
    : undefined;

  const full360Journey = full360Id ? state.jornadas.find((j) => j.id === full360Id) || null : null;
  const raioXJourney = raioXId ? state.jornadas.find((j) => j.id === raioXId) || null : null;
  const cnesFichaPrestador = cnesFichaCode
    ? state.prestadores.find((p) => normalizeCnes7(p.cnes) === normalizeCnes7(cnesFichaCode)) ||
      null
    : null;
  const clinicRescheduleJourney = clinicRescheduleState.journeyId
    ? state.jornadas.find((j) => j.id === clinicRescheduleState.journeyId) || null
    : null;
  const clinicBatchOpenCount = clinicRescheduleState.cnes
    ? state.jornadas.filter(
        (j) => normalizeCnes7(j.cnes) === normalizeCnes7(clinicRescheduleState.cnes) && !j.laudoEntregue
      ).length
    : 0;
  const cimesCounterProposalJourney = cimesCounterProposalId
    ? state.jornadas.find((j) => j.id === cimesCounterProposalId) || null
    : null;
  const cimesCounterProposalPrestador = cimesCounterProposalJourney
    ? state.prestadores.find(
        (p) => normalizeCnes7(p.cnes) === normalizeCnes7(cimesCounterProposalJourney.cnes)
      )
    : undefined;

  return (
    <div className="min-h-screen flex flex-col">
      {quotaExceeded && (
        <div
          role="alert"
          className="sticky top-0 z-50 bg-amber-100 border-b border-amber-300 text-amber-950 px-4 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2"
        >
          <span>
            <strong>Google Maps Platform:</strong> A cota da chave de demonstração foi excedida
            temporariamente. Para continuar sem interrupções, configure sua própria chave faturável.{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-bold text-amber-950"
            >
              Saiba como resolver erros de cota
            </a>
          </span>
          <button
            type="button"
            onClick={() => setQuotaExceeded(false)}
            className="text-amber-900 hover:text-amber-950 font-semibold cursor-pointer"
          >
            Fechar
          </button>
        </div>
      )}

      {/* Institutional Top Header */}
      <header className="bg-navy-900 text-white border-b border-navy-800 sticky top-0 z-40">
        <div className="max-w-[1600px] mx-auto px-4 py-3 flex items-center justify-between gap-6">
          {/* Brand Zone */}
          <div className="flex items-center gap-3 shrink-0">
            <div className="w-8 h-8 rounded-lg bg-sky-500 text-navy-950 font-mono font-bold text-xs flex items-center justify-center shrink-0">
              360
            </div>
            <span className="font-display font-bold text-base tracking-tight whitespace-nowrap">
              CIMES Conecta 360
            </span>
          </div>

          {/* Persona Navigation Links (hidden in isolated external link mode) */}
          {!lockedExternalMode && (
            <nav className="hidden md:flex items-center gap-6 text-xs font-medium text-slate-300">
              {(
                [
                  ['operador', 'Operador CIMES'],
                  ['municipio', 'Município APS'],
                  ['credenciado', 'Credenciado'],
                  ['edital', 'Futuro Credenciado'],
                ] as [PersonaType, string][]
              ).map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => setPersona(key)}
                  className={`py-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer border-b-2 ${
                    persona === key
                      ? 'text-white border-amber-400 font-semibold'
                      : 'border-transparent hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </nav>
          )}

          {/* Right Primary Action */}
          {!lockedExternalMode ? (
            <div className="flex items-center gap-2 shrink-0">
              {operatorSession && (
                <div className="hidden sm:flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-navy-800 border border-navy-700 text-[11px]">
                  <span className="font-semibold text-white truncate max-w-[140px]">
                    {operatorSession.displayName}
                  </span>
                  <span className="text-sky-300 font-mono text-[10px]">
                    {ROLE_LABELS[operatorSession.role].split(' ')[0]}
                    {operatorSession.role === 'AUDITOR_LGPD' ? ' · Leitura' : ''}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      await logoutOperator();
                      setOperatorSession(null);
                      serverVersionRef.current = 0;
                      setState(loadInitialState());
                      notify('Sessão de operador encerrada com segurança.', 'info');
                    }}
                    title="Encerrar sessão do operador"
                    className="ml-1 text-slate-300 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span className="sr-only">Sair</span>
                  </button>
                </div>
              )}
              <button
                onClick={requestSyncWorkspaceSheets}
                className="px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <CloudUpload className="w-3.5 h-3.5" />
                {hasWorkspaceToken
                  ? hasUnsyncedChanges
                    ? 'Sincronizar Sheets (Pendente)'
                    : 'Sincronizar Sheets'
                  : 'Conectar Sheets & Drive'}
              </button>
            </div>
          ) : (
            <div className="text-xs text-slate-300 font-medium whitespace-nowrap">
              {lockedExternalMode === 'clinica' && `Portal Restrito · CNES ${lockedClinicCnes}`}
              {lockedExternalMode === 'paciente' && 'Portal do Beneficiário SUS'}
              {lockedExternalMode === 'edital' && 'Credenciamento Lei nº 14.133/2021'}
            </div>
          )}
        </div>
      </header>

      {/* Mobile Persona Bar */}
      {!lockedExternalMode && (
        <div className="md:hidden bg-navy-950 text-white px-4 py-2 flex items-center gap-2 overflow-x-auto text-xs border-b border-navy-800">
          {(
            [
              ['operador', 'Operador'],
              ['municipio', 'Município'],
              ['credenciado', 'Credenciado'],
              ['edital', 'Edital'],
            ] as [PersonaType, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setPersona(key)}
              className={`px-3 py-1.5 rounded-md whitespace-nowrap shrink-0 font-semibold ${
                persona === key ? 'bg-amber-400 text-navy-950' : 'text-slate-300'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {/* =================================================================== */}
      {/* PORTAL 1: OPERADOR CENTRAL CIMES                                    */}
      {/* =================================================================== */}
      {persona === 'operador' && !lockedExternalMode && !authBackendUnavailable && !operatorSession && (
        authChecked ? (
          <OperatorAuthGate
            bootstrapRequired={authBootstrapRequired}
            envPasscodeActive={authEnvPasscodeActive}
            onAuthenticated={(user) => {
              setOperatorSession(user);
              setAuthBootstrapRequired(false);
              notify(`Bem-vindo(a), ${user.displayName} (${ROLE_LABELS[user.role]}).`, 'success');
            }}
          />
        ) : (
          <div className="flex-1 flex items-center justify-center p-10 text-xs text-slate-500">
            Verificando segurança da sessão CIMES...
          </div>
        )
      )}

      {persona === 'operador' &&
        !lockedExternalMode &&
        (authBackendUnavailable || Boolean(operatorSession)) && (
        <div className="flex-1 max-w-[1600px] w-full mx-auto px-4 py-5 flex flex-col lg:flex-row gap-6">
          {/* Sidebar Navigation */}
          <aside className="w-full lg:w-64 shrink-0 space-y-4">
            {/* Global 360 Search & Workspace Tools */}
            <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2.5">
              <form onSubmit={handleGlobalSearchSubmit} className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                <input
                  type="text"
                  value={globalSearch}
                  onChange={(e) => setGlobalSearch(e.target.value)}
                  placeholder="Busca 360°: Nome, CPF, CNS..."
                  className="w-full pl-8 pr-2.5 py-2 rounded-lg border border-slate-200 text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:border-sky-600"
                />
              </form>
              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                <button
                  onClick={() => {
                    setBulkRemindersInitialTab('config');
                    setBulkRemindersOpen(true);
                  }}
                  className="col-span-2 px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 hover:bg-amber-100 text-amber-950 font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Bell className="w-3 h-3 text-amber-700" />
                  Régua Anti-Perda ({badges.slaCriticos})
                </button>
                <button
                  onClick={() => setCloudModalOpen(true)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Settings className="w-3 h-3" />
                  Drive & Sheets
                </button>
                <button
                  onClick={() => setInviteModalCnes(state.prestadores[0]?.cnes || '')}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Mail className="w-3 h-3 text-amber-600" />
                  Convite
                </button>
              </div>
            </div>

            {/* Lean Grouped Navigation List */}
            <div className="space-y-4">
              <div className="space-y-1">
                <div className="px-3 py-1 text-[11px] font-semibold text-slate-500">
                  Operação Diária · Fluxo OCI
                </div>
                {dailyNavItems
                  .filter(
                    (item) =>
                      !operatorSession || ROLE_ALLOWED_TABS[operatorSession.role].includes(item.id)
                  )
                  .map((item) => {
                  const isActive = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      onClick={() => setActiveTab(item.id)}
                      className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-xs transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-navy-900 text-white font-semibold'
                          : 'text-slate-700 hover:bg-white font-medium'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 truncate">
                        <span className={isActive ? 'text-amber-400' : 'text-slate-400'}>
                          {item.icon}
                        </span>
                        <span className="truncate">{item.label}</span>
                      </span>
                      {item.badge !== undefined && (
                        <span
                          className={`font-mono text-[11px] font-bold tabular-nums ml-2 ${
                            isActive
                              ? 'text-amber-300'
                              : item.badgeTone === 'danger' && item.badge > 0
                              ? 'text-rose-700'
                              : item.badgeTone === 'info' && item.badge > 0
                              ? 'text-sky-700'
                              : 'text-slate-500'
                          }`}
                        >
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="space-y-1 pt-2 border-t border-slate-200">
                <div className="px-3 py-1 text-[11px] font-semibold text-slate-500">
                  Gestão da Rede & Backoffice
                </div>
                {backofficeNavItems
                  .filter(
                    (item) =>
                      !operatorSession || ROLE_ALLOWED_TABS[operatorSession.role].includes(item.id)
                  )
                  .map((item) => {
                  const isActive = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      onClick={() => setActiveTab(item.id)}
                      className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-navy-900 text-white font-semibold'
                          : 'text-slate-600 hover:bg-white font-medium'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 truncate">
                        <span className={isActive ? 'text-amber-400' : 'text-slate-400'}>
                          {item.icon}
                        </span>
                        <span className="truncate">{item.label}</span>
                      </span>
                      {item.badge !== undefined && (
                        <span
                          className={`font-mono text-[11px] font-bold tabular-nums ml-2 ${
                            isActive ? 'text-amber-300' : 'text-slate-500'
                          }`}
                        >
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Cloud Sync Note */}
            <div className="p-3.5 rounded-xl bg-white border border-slate-200 text-[11px] text-slate-600 space-y-1.5">
              <div className="flex items-center justify-between gap-1">
                <span className="font-semibold text-navy-900">Cofre Drive & Sheets</span>
                <span
                  className={`font-mono text-[10px] font-bold ${
                    hasWorkspaceToken ? 'text-emerald-700' : 'text-slate-500'
                  }`}
                >
                  {hasWorkspaceToken ? 'Google OK' : 'Local'}
                </span>
              </div>
              <p className="leading-relaxed">{cloudStatusText}</p>
              {workspaceMeta.pendingUploads.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCloudModalOpen(true)}
                  className="text-[11px] font-semibold text-amber-800 hover:underline cursor-pointer"
                >
                  {workspaceMeta.pendingUploads.length} upload(s) pendente(s) na fila
                </button>
              )}
            </div>
          </aside>

          {/* Main Tab Content */}
          <main className="flex-1 min-w-0">
            {activeTab === 'sla' && (
              <TabSLA
                state={state}
                onOpenBulkReminders={(tab = 'pacientes') => {
                  setBulkRemindersInitialTab(tab);
                  setBulkRemindersOpen(true);
                }}
                onWhatsAppPatient={handleWhatsAppPatient}
                onWhatsAppClinic={handleWhatsAppClinic}
                onManualConfirm={handleManualConfirm}
                onOpenFull360={(id) => setFull360Id(id)}
                onPreviewPatientPortal={(id) => {
                  setActivePatientProtocol(id);
                  setPersona('paciente');
                }}
                onOpenClinicPortal={(cnes, journeyId) => openClinicPortal(cnes, journeyId)}
                onApproveClinicProposal={handleApproveClinicProposal}
                onOpenCimesCounterProposal={(id) => setCimesCounterProposalId(id)}
                onOpenNetworkMap={() => setActiveTab('cnes')}
                onExportLeanPerformance={() => {
                  const res = exportLeanPerformanceAnalysisPDF(state);
                  commitState((prev) => prev, {
                    evento: 'EXPORTACAO_PERFORMANCE_LEAN',
                    detalhe: `Relatório ${res.fileName} gerado (${res.totalPairs} combinações Prestador×OCI · ${res.exceededCount} acima da média histórica)`,
                  });
                  notify(
                    `Relatório ${res.fileName} baixado: ${res.exceededCount} de ${res.totalPairs} combinação(ões) Prestador × OCI excederam a média histórica.`,
                    res.exceededCount > 0 ? 'info' : 'success'
                  );
                }}
              />
            )}

            {activeTab === 'captacao' && (
              <TabCaptacao
                state={state}
                onAllocateQueueItem={handleAllocateQueueItem}
                onOpenMunicipioPortal={() => setPersona('municipio')}
              />
            )}

            {activeTab === 'juridico' && (
              <TabJuridico
                state={state}
                onExportCSV={() => {
                  exportControleJuridicoCSV(state);
                  notify('Relatório de Controle Contratual (CSV) exportado.', 'success');
                }}
                onOpenEdital={() => setPersona('edital')}
                onToggleChecklist={handleToggleJuridicoChecklist}
                onUploadContrato={handleUploadContratoDrive}
                onHomologar={handleHomologarCNES}
                onRenewContract={handleRenewContract}
                onUpdateContractDate={handleUpdateContractDate}
                onEnableBrowserPush={handleEnableBrowserPush}
                onDispatchLocalPush={handleDispatchLocalContractPush}
                pushPermission={pushPermission}
                lastLocalPushAt={lastLocalPushAt}
                lastLocalPushChannel={lastLocalPushChannel}
              />
            )}

            {activeTab === 'cnes' && (
              <TabCNES
                state={state}
                onImportCSV={handleImportCNESCSV}
                onOpenFichaCNES={(cnes) => {
                  setCnesNewMode(false);
                  setCnesFichaCode(cnes);
                }}
                onOpenNewCNES={() => {
                  setCnesFichaCode(null);
                  setCnesNewMode(true);
                }}
                onTestWhatsAppClinic={handleTestClinicWhatsApp}
                onOpenInviteModal={(cnes) => setInviteModalCnes(cnes)}
                onHomologar={handleHomologarCNES}
                onAllocateQueueItem={handleAllocateQueueItem}
                onReallocateJourneyProvider={handleReallocateJourneyProvider}
                onAiRecommendationLogged={(targetId, recommendedCnes, providerName, waitReductionDays) => {
                  commitState((prev) => prev, {
                    evento: 'SUGESTAO_ALOCACAO_IA_CNES',
                    detalhe: `IA CNES recomendou ${providerName} (CNES ${recommendedCnes}) para ${targetId} (redução est. ${waitReductionDays}d)`,
                  });
                }}
              />
            )}

            {activeTab === 'sigtap' && (
              <TabSIGTAP
                state={state}
                onUpdateItem={handleUpdateSIGTAPItem}
                onAddItem={handleAddSIGTAPItem}
                onSaveAndSync={() => {
                  notify('Tabela SIGTAP & Precificação salva localmente.', 'success');
                  requestSyncWorkspaceSheets();
                }}
              />
            )}

            {activeTab === 'apac' && (
              <TabAPAC
                state={state}
                competencia={siaCompetencia}
                taxaAdm={taxaAdm}
                onChangeCompetencia={setSiaCompetencia}
                onExportSiaTxt={handleExportSiaTxt}
                onIssueSingle={handleIssueSingleAPAC}
                onIssueAllBatch={handleIssueAllAPACBatch}
                onAdvanceAllToSia={handleAdvanceAllToSIA}
                onAdvanceStage={handleAdvanceAPACStage}
                onSendFaturamentoEmail={handleSendFaturamentoEmail}
                onWhatsAppClinic={handleWhatsAppClinic}
                onOpenRaioX={(id) => setRaioXId(id)}
                onUpdateGlosaWorkflow={handleUpdateGlosaWorkflow}
              />
            )}

            {activeTab === 'financeiro' && (
              <TabCaixaFNS
                state={state}
                taxaAdm={taxaAdm}
                onChangeTaxaAdm={setTaxaAdm}
                onImportFnsExtract={handleImportFnsExtract}
                onExport7030CSV={() => {
                  exportRelatorioGerencial7030CSV(state, taxaAdm);
                  notify('Relatório Gerencial 70/30 (CSV) exportado.', 'success');
                }}
                onGenerateTCUPDF={handleGenerateTCUPDF}
                onUploadComprovante={handleUploadComprovante}
                onUploadBulkComprovante={handleUploadBulkComprovante}
                onQuickReconcileOB={handleQuickReconcileOB}
                onOpenRaioX={(id) => setRaioXId(id)}
                onNotifyWhatsAppFinance={handleWhatsAppFinance}
              />
            )}

            {activeTab === 'lgpd' && (
              <TabGovernanca
                state={state}
                taxaAdm={taxaAdm}
                workspaceMeta={workspaceMeta}
                operatorName={
                  operatorSession?.displayName ||
                  workspaceUser?.displayName ||
                  workspaceUser?.email ||
                  'Operador Central CIMES'
                }
                operatorRole={operatorSession?.role}
                onOpenCloudModal={() => setCloudModalOpen(true)}
                onExportDbStrategy={() => {
                  const res = exportDatabaseLgpdArchitecturePDF();
                  commitState((prev) => prev, {
                    evento: 'EXPORTACAO_PLANO_DB_LGPD',
                    detalhe: `Plano técnico ${res.fileName} exportado com arquitetura RBAC/RLS e conformidade LGPD`,
                  });
                  notify(`Plano de Banco de Dados & LGPD (${res.fileName}) baixado.`, 'success');
                }}
                onExportLgpdComplianceReport={() => {
                  const res = exportLgpdComplianceReportPDF(state, workspaceMeta);
                  const todayIso = new Date().toISOString().slice(0, 10);
                  commitState(
                    (prev) => ({
                      ...prev,
                      lgpdLastReviewDateIso: todayIso,
                    }),
                    {
                      evento: 'EXPORTACAO_RELATORIO_CONFORMIDADE_LGPD',
                      detalhe: `Relatório ROPA/LGPD ${res.fileName} gerado (${res.uniqueSubjectsCount} titular(es), ${res.zeroCidViolations} violação(ões) Zero CID, Selo ${res.hash64.slice(0, 14)}) — Data de Revisão atualizada para ${formatIsoDateBR(todayIso)}`,
                    }
                  );
                  notify(
                    `Relatório de Conformidade LGPD (${res.fileName}) gerado! Data de Revisão atualizada para ${formatIsoDateBR(todayIso)}.`,
                    'success'
                  );
                }}
                onUpdateLgpdReviewDate={(isoDate) => {
                  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return;
                  commitState(
                    (prev) => ({
                      ...prev,
                      lgpdLastReviewDateIso: isoDate,
                    }),
                    {
                      evento: 'ATUALIZACAO_DATA_REVISAO_LGPD',
                      detalhe: `Data de Revisão de Conformidade LGPD ajustada manualmente para ${formatIsoDateBR(isoDate)}`,
                    }
                  );
                  notify(
                    `Data de Revisão de Conformidade LGPD atualizada para ${formatIsoDateBR(isoDate)}.`,
                    'info'
                  );
                }}
                onNotifyLgpdReviewOverdue={() => {
                  const result = dispatchLgpdReviewOverduePush(lgpdReviewStatus, {
                    onClickFocus: () => {
                      setPersona('operador');
                      setActiveTab('lgpd');
                    },
                  });
                  commitState((prev) => prev, {
                    evento: 'ALERTA_GESTAO_REVISAO_LGPD_90D',
                    detalhe: `Equipe de gestão notificada (${result.channel}): último relatório de conformidade LGPD há ${lgpdReviewStatus.daysSinceLastReview ?? '>90'} dias`,
                  });
                  notify(`Notificação à Gestão enviada: ${result.body}`, 'error');
                }}
                onAuditCompleted={(report) => {
                  commitState((prev) => prev, {
                    evento: 'AUDITORIA_QA_100_EXECUTADA',
                    detalhe: `Bateria completa QA: ${report.passedTests}/${report.totalTests} aprovados (${report.passRatePct}%) em ${report.durationMs}ms · Selo ${report.certificateHash64.slice(0, 14)}`,
                  });
                  notify(
                    `Auditoria 100% concluída: ${report.passedTests}/${report.totalTests} verificações aprovadas (${report.passRatePct}%).`,
                    report.failedTests === 0 ? 'success' : 'error'
                  );
                }}
                onAuditLogsExported={(result) => {
                  commitState((prev) => prev, {
                    evento: 'EXPORTACAO_AUDITORIA_PDF_ASSINADO',
                    detalhe: `Extrato ${result.fileName} gerado com ${result.exportedCount} evento(s) e assinatura digital simulada (${result.signature.verificationCode}) por ${result.signature.signerName}`,
                  });
                  notify(
                    `PDF de Auditoria (${result.fileName}) gerado com assinatura digital simulada (${result.signature.verificationCode}).`,
                    'success'
                  );
                }}
              />
            )}
          </main>
        </div>
      )}

      {/* =================================================================== */}
      {/* PORTAL 2: MUNICÍPIO SOLICITANTE (APS)                               */}
      {/* =================================================================== */}
      {persona === 'municipio' && !lockedExternalMode && (
        <PortalMunicipio
          state={state}
          onSubmit={handleSubmitMunicipalRequest}
          onBack={() => setPersona('operador')}
        />
      )}

      {/* =================================================================== */}
      {/* PORTAL 3: PRESTADOR CREDENCIADO                                     */}
      {/* =================================================================== */}
      {persona === 'credenciado' && lockedExternalMode === 'clinica' && clinicPortalAuthError ? (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4 sm:p-6">
          <div className="max-w-lg w-full bg-white border border-slate-200 rounded-2xl shadow-sm p-6 sm:p-8 space-y-5">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-700 shrink-0">
                <Shield className="w-5 h-5" />
              </div>
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-amber-700">
                  Portal do Prestador Credenciado · Proteção LGPD
                </p>
                <h1 className="text-lg font-extrabold text-slate-900">
                  Link de acesso não autorizado ou incompleto
                </h1>
              </div>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">{clinicPortalAuthError}</p>
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-xs text-slate-600 space-y-1">
              <p className="font-semibold text-slate-800">Como acessar sua fila de agendamentos:</p>
              <p>
                Abra diretamente o link oficial enviado no WhatsApp da Central de Regulação CIMES — ele já inclui a chave segura da sua clínica, sem precisar digitar senha.
              </p>
            </div>
            <div className="flex flex-wrap gap-2.5 pt-1">
              <a
                href={`https://wa.me/5538999003600?text=${encodeURIComponent(
                  `Olá Central CIMES! Precisamos do link atualizado de acesso ao Portal do Prestador${lockedClinicCnes ? ` (CNES ${lockedClinicCnes})` : ''}.`
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold transition-colors"
              >
                Solicitar Link no WhatsApp CIMES
              </a>
              <button
                type="button"
                onClick={() => {
                  if (lockedClinicCnes) void loadExternalClinicView(lockedClinicCnes);
                }}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-sm font-semibold transition-colors"
              >
                Tentar novamente
              </button>
            </div>
          </div>
        </div>
      ) : persona === 'credenciado' && (
        <PortalCredenciado
          state={state}
          lockedClinicCnes={lockedClinicCnes}
          initialSelectedCnes={selectedClinicCnes}
          highlightedJourneyId={highlightedClinicJourneyId}
          onClearHighlight={() => setHighlightedClinicJourneyId(null)}
          onBack={() => {
            setHighlightedClinicJourneyId(null);
            setPersona('operador');
            if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'auto' });
          }}
          onConfirmSingle={handleClinicConfirmSingle}
          onConfirmAllBatch={handleClinicConfirmAllBatch}
          onOpenSingleReschedule={(id) =>
            setClinicRescheduleState({ mode: 'single', journeyId: id })
          }
          onOpenBatchReschedule={(cnes) =>
            setClinicRescheduleState({ mode: 'batch', cnes })
          }
          onAcceptCimesCounterProposal={handleClinicAcceptCimesCounterProposal}
          onSendClinicMessage={handleSendClinicMessage}
          onWhatsAppCimes={handleClinicWhatsAppCimes}
          onEditClinicProfile={(cnes) => {
            setCnesNewMode(false);
            setCnesFichaCode(cnes);
          }}
          onUploadLaudo={handleUploadLaudo}
        />
      )}

      {/* =================================================================== */}
      {/* PORTAL 4: FUTURO CREDENCIADO (EDITAL PERMANENTE)                    */}
      {/* =================================================================== */}
      {persona === 'edital' && (
        <PortalEdital
          state={state}
          cloudConfig={cloudConfig}
          initialCnes={editalInitialCnes}
          isLockedExternal={lockedExternalMode === 'edital'}
          onBack={() => setPersona('operador')}
          onSubmit={handleSubmitEdital}
          onNotify={notify}
          onLogAudit={(evento, detalhe) => commitState((prev) => prev, { evento, detalhe })}
        />
      )}

      {/* =================================================================== */}
      {/* PORTAL 5: PACIENTE (?confirmar=PROTOCOLO • ZERO CID)                */}
      {/* =================================================================== */}
      {persona === 'paciente' && (
        <PortalPaciente
          journey={
            lockedExternalMode === 'paciente' && patientPortalView
              ? undefined
              : activePatientJourney
          }
          prestador={
            lockedExternalMode === 'paciente' && patientPortalView
              ? undefined
              : activePatientPrestador
          }
          portalView={lockedExternalMode === 'paciente' ? patientPortalView : null}
          protocolId={activePatientProtocol}
          isLoading={lockedExternalMode === 'paciente' ? patientPortalLoading : false}
          isSubmitting={patientPortalSubmitting}
          syncError={lockedExternalMode === 'paciente' ? patientPortalError : null}
          isLockedExternal={lockedExternalMode === 'paciente'}
          onConfirmPresence={handlePatientConfirmPresence}
          onRequestReschedule={handlePatientRequestReschedule}
          onRetryFetch={
            activePatientProtocol
              ? () => {
                  void loadExternalPatientView(activePatientProtocol, true);
                }
              : undefined
          }
          onBack={() => setPersona('operador')}
        />
      )}

      {/* =================================================================== */}
      {/* MODALS                                                              */}
      {/* =================================================================== */}
      <CloudConfigModal
        open={cloudModalOpen}
        config={cloudConfig}
        workspaceMeta={workspaceMeta}
        workspaceUser={workspaceUser}
        hasWorkspaceToken={hasWorkspaceToken}
        isLoggingIn={isLoggingInGoogle}
        isBusy={isWorkspaceBusy}
        hasUnsyncedChanges={hasUnsyncedChanges}
        onClose={() => setCloudModalOpen(false)}
        onGoogleSignIn={handleGoogleSignIn}
        onGoogleLogout={handleGoogleLogout}
        onProvisionWorkspace={requestProvisionWorkspace}
        onSyncWorkspaceSheets={requestSyncWorkspaceSheets}
        onRetryPendingUpload={requestRetryPendingUpload}
        onRemovePendingUpload={(uploadId) => {
          clearPendingFileBlob(uploadId);
          updateWorkspaceMeta((prev) => ({
            ...prev,
            pendingUploads: prev.pendingUploads.filter((u) => u.id !== uploadId),
          }));
          notify('Item removido da fila de pendências.', 'info');
        }}
        onSaveLegacyAppsScript={(cfg) => {
          setCloudConfig(cfg);
          saveStoredCloudConfig(cfg);
          notify('Configuração Apps Script salva.', 'success');
        }}
        onTestLegacyAppsScript={handleTestLegacyAppsScript}
      />

      <WorkspaceConfirmModal
        action={confirmAction}
        busy={isWorkspaceBusy}
        onCancel={() => setConfirmAction(null)}
        onConfirm={runConfirmedAction}
      />

      <InviteCNESModal
        open={inviteModalCnes !== null}
        prestadores={state.prestadores}
        preselectedCnes={inviteModalCnes || ''}
        onClose={() => setInviteModalCnes(null)}
        onSend={handleSendInviteEmail}
      />

      <PatientFull360Modal
        journey={full360Journey}
        prestadores={state.prestadores}
        onClose={() => setFull360Id(null)}
        onSave={handleSavePatientFull360}
        onOpenRaioX={(id) => setRaioXId(id)}
        onWhatsAppPatient={handleWhatsAppPatient}
        onWhatsAppClinic={handleWhatsAppClinic}
      />

      <RaioXModal
        journey={raioXJourney}
        onClose={() => setRaioXId(null)}
        onToggleFlag={handleToggleRaioXFlag}
        onOpenFull360={(id) => setFull360Id(id)}
      />

      <CNESFichaModal
        prestador={cnesFichaPrestador}
        isNew={cnesNewMode}
        cloudConfig={cloudConfig}
        onClose={() => {
          setCnesFichaCode(null);
          setCnesNewMode(false);
        }}
        onSave={handleSaveCNESFicha}
        onCreateNew={handleCreateNewPrestador}
        onTestWhatsApp={handleTestClinicWhatsApp}
        onNotify={notify}
      />

      <BulkRemindersModal
        open={bulkRemindersOpen}
        initialTab={bulkRemindersInitialTab}
        state={state}
        onClose={() => setBulkRemindersOpen(false)}
        onWhatsAppPatient={handleWhatsAppPatient}
        onWhatsAppClinic={handleWhatsAppClinic}
        onSendClinicEmail={handleSendClinicReminderEmail}
        onOpenFull360={(id) => setFull360Id(id)}
        onMarkBuscaAtivaAps={handleMarkBuscaAtivaAps}
        onSaveReminderConfig={handleSaveReminderConfig}
      />

      <ClinicRescheduleModal
        mode={clinicRescheduleState.mode}
        journey={clinicRescheduleJourney}
        cnes={clinicRescheduleState.cnes}
        openCount={clinicBatchOpenCount}
        onClose={() => setClinicRescheduleState({ mode: null })}
        onSubmitSingle={handleClinicSubmitSingleReschedule}
        onSubmitBatch={handleClinicSubmitBatchReschedule}
      />

      <CimesCounterProposalModal
        journey={cimesCounterProposalJourney}
        prestador={cimesCounterProposalPrestador}
        onClose={() => setCimesCounterProposalId(null)}
        onSubmit={handleCimesCounterProposal}
      />

      <WhatsAppPreviewModal
        payload={whatsAppPreview}
        onClose={() => setWhatsAppPreview(null)}
      />

      {/* Toast Notifications */}
      <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-md w-[calc(100%-2rem)] pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto bg-navy-900 text-white border rounded-xl px-4 py-3 text-xs shadow-lg flex items-start gap-2.5 ${
              t.type === 'error'
                ? 'border-rose-500/70'
                : t.type === 'info'
                ? 'border-sky-400/70'
                : 'border-emerald-400/70'
            }`}
          >
            {t.type === 'error' ? (
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            ) : t.type === 'info' ? (
              <Info className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            )}
            <div className="flex-1 leading-relaxed">
              <span>{t.text}</span>
              {t.linkUrl && (
                <a
                  href={t.linkUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ml-2 underline font-semibold text-amber-300"
                >
                  {t.linkLabel || 'Abrir'}
                </a>
              )}
              {t.onAction && (
                <button
                  type="button"
                  onClick={() => {
                    t.onAction?.();
                    setToasts((prev) => prev.filter((item) => item.id !== t.id));
                  }}
                  className="ml-2 underline font-semibold text-amber-300 hover:text-amber-200 cursor-pointer"
                >
                  {t.actionLabel || 'Ver detalhes'}
                </button>
              )}
            </div>
            <button
              onClick={() => setToasts((prev) => prev.filter((item) => item.id !== t.id))}
              className="text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

export default App;
