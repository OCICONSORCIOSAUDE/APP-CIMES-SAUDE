export type PersonaType = 'operador' | 'municipio' | 'credenciado' | 'edital' | 'paciente';

export type OperatorTabId =
  | 'sla'
  | 'captacao'
  | 'juridico'
  | 'cnes'
  | 'sigtap'
  | 'apac'
  | 'financeiro'
  | 'lgpd';

export interface OciCatalogItem {
  code: string;
  area: string;
  name: string;
  prazo: number;
  cbo: string;
  valorSigtap: number;
  valorComplemento: number;
}

export type PrestadorStatus = 'CREDENCIADO' | 'AGUARDANDO_JURIDICO' | 'BLOQUEADO_ANTI_GLOSA';

export interface PrestadorCNES {
  cnes: string;
  coUnidade?: string;
  nome: string;
  municipio: string;
  tipoCodigo: string;
  tipoNome: string;
  horarioInicio: string;
  horarioFim: string;
  situacaoCnes: string;
  status: PrestadorStatus;
  capacidade: number;
  slotsLivres: number;
  whatsapp?: string;
  email?: string;
  cnpj?: string;
  endereco?: string;
  responsavelLegal?: string;
  numeroContrato?: string;
  dataVencimentoContrato?: string;
  contratoAssinadoPdf?: string;
  contratoDriveUrl?: string;
  jurCnesOk?: boolean;
  jurGovBrOk?: boolean;
  jurFiscalOk?: boolean;
  dataHomologacaoJuridica?: string;
}

export interface PrestadorUpdatePayload {
  nome: string;
  municipio: string;
  cnpj: string;
  whatsapp: string;
  email: string;
  capacidade: number;
  slotsLivres: number;
  endereco: string;
  responsavelLegal: string;
  numeroContrato: string;
  dataVencimentoContrato?: string;
  horarioInicio: string;
  horarioFim: string;
  tipoNome: string;
  status: PrestadorStatus;
}

export interface NewPrestadorPayload extends PrestadorUpdatePayload {
  cnes: string;
}

export interface FilaMunicipalItem {
  id: string;
  paciente: string;
  nomeMae: string;
  dataNascimento?: string;
  cns: string;
  cpf?: string;
  whatsapp: string;
  telefoneRecado?: string;
  municipio: string;
  enderecoTfd?: string;
  ociCode: string;
  dataSolicitacao: string;
  prioridadeClinica: 'ALTA' | 'MEDIA' | 'ROTINA';
  apsValidado: boolean;
  observacaoAps?: string;
}

export interface ReagendamentoLog {
  ts: string;
  detalhe: string;
}

export type SchedulingMessageAuthor = 'CIMES' | 'CLINICA';
export type SchedulingMessageType =
  | 'AGENDAMENTO'
  | 'CONFIRMACAO'
  | 'PROPOSTA_CLINICA'
  | 'CONTRAPROPOSTA_CIMES'
  | 'APROVACAO_CIMES'
  | 'MENSAGEM';

export interface SchedulingProposal {
  autor: SchedulingMessageAuthor;
  novaData: string;
  novaHora: string;
  motivo: string;
  criadaEm: string;
}

export interface SchedulingMessage {
  id: string;
  ts: string;
  autor: SchedulingMessageAuthor;
  tipo: SchedulingMessageType;
  mensagem: string;
  dataSugerida?: string;
  horaSugerida?: string;
}

export type ClinicConfirmStatus = 'PENDENTE' | 'ACEITO' | 'REAGENDAMENTO_SOLICITADO';
export type PatientConfirmStatus = 'PENDENTE' | 'CONFIRMADO' | 'REAGENDAMENTO_SOLICITADO';
export type ApacStage = 'A_FATURAR' | 'AGUARDANDO_ENVIO_SIA' | 'ENVIADA_SIA' | 'FATURADA_FNS';
export type GlosaWorkflowStatus = 'NENHUMA' | 'EM_RECURSO' | 'REAPRESENTADA' | 'RESOLVIDA';

export interface ReminderConfig {
  // Trilha A — Anti-Perda do Paciente (Absenteísmo / TFD)
  pacienteD7Ativo: boolean;
  pacienteD7Dias: number;
  pacienteD3Ativo: boolean;
  pacienteD3Dias: number;
  pacienteD1Ativo: boolean;
  pacienteD1Dias: number;
  escalonarRecadoApsHorasAntes: number;
  notificarTfdMunicipalD7: boolean;

  // Trilha B — Anti-Perda da OCI (Prazo Fatal 30d/60d & Glosa)
  clinicaAceitePrazoDias: number;
  laudoPosExameAlertaDias: number;
  laudoPosExameCriticoDias: number;
  slaOncologiaAlertaDias: number;
  slaGeralAlertaDias: number;
  slaZonaVermelhaDias: number;
  atrasoCriticoHorasAntesVencimento: number;

  // Governança & LGPD de Disparo
  horarioInicioDisparo: string;
  horarioFimDisparo: string;
  maxLembretesSemResposta: number;
}

export type ReminderAlertCode =
  | 'ATRASO_CRITICO_48H'
  | 'BUSCA_ATIVA_APS'
  | 'REAGENDAMENTO_ABERTO'
  | 'PACIENTE_D1'
  | 'PACIENTE_D3'
  | 'PACIENTE_D7_TFD'
  | 'SALVAMENTO_OCI'
  | 'LAUDO_CRITICO'
  | 'LAUDO_COBRANCA'
  | 'ACEITE_CLINICA_ATRASADO'
  | 'SLA_PREVENTIVO';

export interface ReminderAlert {
  journeyId: string;
  track: 'PACIENTE' | 'OCI';
  severity: 'CRITICO' | 'ATENCAO' | 'PREVENTIVO';
  code: ReminderAlertCode;
  badgeLabel: string;
  title: string;
  description: string;
  recommendedChannel:
    | 'WHATSAPP_PACIENTE'
    | 'TELEFONE_RECADO_APS'
    | 'WHATSAPP_CLINICA'
    | 'REMANEJAMENTO';
}

export interface JornadaOCI {
  id: string;
  paciente: string;
  nomeMae: string;
  dataNascimento?: string;
  cns: string;
  cpf?: string;
  whatsapp: string;
  telefoneRecado?: string;
  municipio: string;
  enderecoTfd?: string;
  ociCode: string;
  valorBrutoSnapshot?: number;
  cnes: string;
  cboExecutante?: string;
  dataSolicitacaoOrigem?: string;
  dataInicio: string;
  dataAgendada: string;
  horaAgendada: string;
  prazoTotal: number;
  diasRestantes: number;
  horasRestantes?: number;
  dataVencimentoOci?: string;
  diasPosExame?: number;
  statusClinica: ClinicConfirmStatus;
  statusConfirmacao: PatientConfirmStatus;
  propostaReagendamento?: string;
  propostaPendente?: SchedulingProposal | null;
  comunicacaoAgendamento?: SchedulingMessage[];
  ultimaInteracaoAutor?: SchedulingMessageAuthor;
  ultimaInteracaoEm?: string;
  ultimaRespostaPacienteEm?: string;
  ultimaRespostaClinicaEm?: string;
  lembretesPacienteCount?: number;
  lembretesClinicaCount?: number;
  ultimoLembretePaciente?: string;
  ultimoLembreteClinica?: string;
  buscaAtivaApsAcionada?: boolean;
  laudoEntregue: boolean;
  laudoData?: string;
  laudoFileName?: string;
  laudoDriveUrl?: string;
  pago70: boolean;
  comp70FileName?: string;
  comp70Data?: string;
  comp70DriveUrl?: string;
  pago30: boolean;
  comp30FileName?: string;
  comp30Data?: string;
  comp30DriveUrl?: string;
  comprovantePgtoDriveUrl?: string;
  apacNumero: string;
  apacCompetencia?: string;
  apacStage: ApacStage;
  dataEnvioSia?: string;
  caixaFaecRecebido?: boolean;
  ordemBancariaFns?: string;
  dataCreditoFaec?: string;
  siaGlosada?: boolean;
  glosaMotivo?: string;
  glosaStatus?: GlosaWorkflowStatus;
  glosaCompetenciaReapresentacao?: string;
  historicoReagendamentos: ReagendamentoLog[];
}

export interface AuditLogEntry {
  ts: string;
  evento: string;
  detalhe: string;
  usuario?: string;
}

export interface CloudConfig {
  url: string;
  token: string;
}

export type DriveFolderKey =
  | 'LAUDOS'
  | 'CONTRATOS'
  | 'COMPROVANTES'
  | 'DOSSIES_LEAN_TCU'
  | 'LOTES_SIA';

export interface DriveFolderSpec {
  key: DriveFolderKey;
  folderName: string;
  label: string;
  description: string;
  subPathPattern: string;
  exampleFileName: string;
  allowedExtensions: string[];
}

export interface WorkspaceFolderRef {
  id: string;
  url: string;
  name: string;
}

export interface PendingDriveUpload {
  id: string;
  category: DriveFolderKey;
  targetId: string;
  cnes: string;
  competencia: string;
  originalFileName: string;
  standardizedFileName: string;
  folderPath: string;
  mimeType: string;
  sizeBytes: number;
  parcela?: '70' | '30';
  bulkCnes?: string;
  createdAt: string;
  status: 'PENDENTE_NUVEM' | 'ERRO';
  lastError?: string;
}

export interface WorkspaceMetadata {
  mode: 'GOOGLE_WORKSPACE' | 'APPS_SCRIPT';
  spreadsheetId?: string;
  spreadsheetUrl?: string;
  spreadsheetTitle?: string;
  rootFolderId?: string;
  rootFolderUrl?: string;
  folders: Partial<Record<DriveFolderKey, WorkspaceFolderRef>>;
  lastSyncAt?: string;
  lastSyncHash?: string;
  lastSyncSummary?: string;
  pendingUploads: PendingDriveUpload[];
}

export interface WorkspaceConfirmAction {
  title: string;
  subtitle: string;
  description: string;
  targetLabel: string;
  details: string[];
  confirmLabel: string;
  tone?: 'primary' | 'amber';
  onConfirm: () => Promise<void> | void;
}

export interface CimesState {
  ociCatalog: OciCatalogItem[];
  prestadores: PrestadorCNES[];
  filaMunicipal: FilaMunicipalItem[];
  jornadas: JornadaOCI[];
  auditLogs: AuditLogEntry[];
  reminderConfig: ReminderConfig;
  lgpdLastReviewDateIso?: string;
}

export interface ToastMessage {
  id: string;
  text: string;
  type: 'success' | 'error' | 'info';
  linkUrl?: string;
  linkLabel?: string;
  actionLabel?: string;
  onAction?: () => void;
}

export type AbsenceRiskLevel = 'ALTO' | 'MODERADO' | 'BAIXO';

export interface SmartReminderSlotOption {
  date: string;
  time: string;
  dayLabel: string;
  periodLabel: 'Manhã' | 'Tarde';
  clinicOccupancyCount: number;
}

export interface PatientAbsenceAnalysis {
  riskLevel: AbsenceRiskLevel;
  riskScore: number;
  detectedPatterns: string[];
  municipalityNoShowRatePct: number;
  remindersSentCount: number;
  priorReschedulesCount: number;
  clinicWindowLabel: string;
  candidateSlots: SmartReminderSlotOption[];
}

export interface SmartReminderAiResult {
  absenceAnalysis: string;
  suggestedDate: string;
  suggestedTime: string;
  slotRationale: string;
  whatsappMessage: string;
}

export interface PatientSmartReminderContext {
  journeyId: string;
  protocolId: string;
  firstName: string;
  municipio: string;
  clinicName: string;
  clinicAddress: string;
  clinicHours: string;
  slotsLivres: number;
  currentDate: string;
  currentTime: string;
  daysRemainingSla: number;
  magicLink: string;
  analysis: PatientAbsenceAnalysis;
}

export interface WhatsAppPreviewPayload {
  title: string;
  recipientName: string;
  phone: string;
  message: string;
  magicLink?: string;
  magicLinkLabel?: string;
  onOpenMagicLink?: () => void;
  patientSmartReminderContext?: PatientSmartReminderContext;
  onApplyAiReschedule?: (
    journeyId: string,
    novaData: string,
    novaHora: string,
    motivo: string
  ) => void;
}

export interface PatientPortalView {
  id: string;
  primeiroNome: string;
  municipio: string;
  dataAgendada: string;
  horaAgendada: string;
  statusConfirmacao: PatientConfirmStatus;
  propostaReagendamento?: string;
  updatedAt?: string;
  prestador?: {
    cnes: string;
    nome: string;
    endereco?: string;
    municipio: string;
  };
}

