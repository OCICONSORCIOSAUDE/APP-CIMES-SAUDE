import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  CimesState,
  DriveFolderKey,
  DriveFolderSpec,
  WorkspaceFolderRef,
  WorkspaceMetadata,
} from '../types/cimes';
import {
  computeSyncAuditHash64,
  getJourneyBrutoValue,
  getOCIPriceTotal,
  maskCNS,
  maskNameLGPD,
} from '../utils/cimesUtils';

export const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/spreadsheets',
] as const;

export const WORKSPACE_META_STORAGE_KEY = 'CIMES_WORKSPACE_META_V1';
export const DRIVE_ROOT_FOLDER_NAME = 'CIMES_Conecta_360';
export const MASTER_SPREADSHEET_TITLE = 'CIMES_Conecta_360_Base_Oficial';
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

export const SHEETS_TAB_NAMES = [
  'Jornadas_OCI',
  'Fila_Municipal_APS',
  'Rede_Prestadores_CNES',
  'Financeiro_APAC_70_30',
  'Catalogo_SIGTAP',
  'Trilha_Auditoria_LGPD',
] as const;

export const DRIVE_FOLDER_TAXONOMY: DriveFolderSpec[] = [
  {
    key: 'LAUDOS',
    folderName: '01_LAUDOS_CLINICOS_PDF',
    label: 'Laudos Clínicos (PDF)',
    description: 'Laudos conclusivos protocolados pelos prestadores que liberam a 1ª parcela (70%) e a APAC.',
    subPathPattern: 'CIMES_Conecta_360 / 01_LAUDOS_CLINICOS_PDF / <AAAAMM> / CNES_<7dig>',
    exampleFileName: 'LAUDO_OCI-904112_CNES-1234567_202611.pdf',
    allowedExtensions: ['.pdf', '.png', '.jpg', '.jpeg'],
  },
  {
    key: 'CONTRATOS',
    folderName: '02_CONTRATOS_JURIDICOS_GOVBR',
    label: 'Contratos Jurídicos (Gov.br)',
    description: 'Contratos administrativos Lei nº 14.133/2021 assinados digitalmente via Gov.br ou ICP-Brasil.',
    subPathPattern: 'CIMES_Conecta_360 / 02_CONTRATOS_JURIDICOS_GOVBR / <ANO> / CNES_<7dig>',
    exampleFileName: 'CONTRATO_GOVBR_CNES-1234567_2026.pdf',
    allowedExtensions: ['.pdf'],
  },
  {
    key: 'COMPROVANTES',
    folderName: '03_COMPROVANTES_PAGAMENTO_70_30',
    label: 'Comprovantes de Pagamento (70/30)',
    description: 'Comprovantes bancários TED/PIX da 1ª parcela (70%) e 2ª parcela (30%) para auditoria FNS/TCU.',
    subPathPattern: 'CIMES_Conecta_360 / 03_COMPROVANTES_PAGAMENTO_70_30 / <AAAAMM> / CNES_<7dig>',
    exampleFileName: 'COMP-70_OCI-904112_CNES-1234567_202611.pdf',
    allowedExtensions: ['.pdf', '.png', '.jpg', '.jpeg'],
  },
  {
    key: 'DOSSIES_LEAN_TCU',
    folderName: '04_DOSSIES_TCU_E_PERFORMANCE_LEAN',
    label: 'Dossiês TCU & Performance Lean',
    description: 'Prestações de contas TCU/TCE-MG com selo SHA-256, relatórios de Performance Lean e certificados QA.',
    subPathPattern: 'CIMES_Conecta_360 / 04_DOSSIES_TCU_E_PERFORMANCE_LEAN / <AAAAMM>',
    exampleFileName: 'DOSSIE_TCU_202611_A1B2C3.pdf',
    allowedExtensions: ['.pdf', '.csv'],
  },
  {
    key: 'LOTES_SIA',
    folderName: '05_LOTES_APAC_SIA_TXT',
    label: 'Lotes Magnéticos APAC SIA (.TXT)',
    description: 'Arquivos magnéticos mensais de produção ambulatorial APAC Série 7 para importação no SIA/DATASUS.',
    subPathPattern: 'CIMES_Conecta_360 / 05_LOTES_APAC_SIA_TXT / <AAAAMM>',
    exampleFileName: 'LOTE_SIA_APAC_202611.txt',
    allowedExtensions: ['.txt', '.csv'],
  },
];

/* -------------------------------------------------------------------------- */
/* FIREBASE AUTH — STRICT IN-MEMORY OAUTH ACCESS TOKEN CACHE                  */
/* -------------------------------------------------------------------------- */
const isBrowser = typeof window !== 'undefined';

let firebaseAuthInstance: ReturnType<typeof getAuth> | null = null;
let googleProviderInstance: GoogleAuthProvider | null = null;

function getFirebaseAuthAndProvider() {
  if (!isBrowser) return { auth: null, provider: null };
  try {
    if (!firebaseAuthInstance) {
      const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
      firebaseAuthInstance = getAuth(app);
    }
    if (!googleProviderInstance) {
      const provider = new GoogleAuthProvider();
      WORKSPACE_SCOPES.forEach((scope) => provider.addScope(scope));
      googleProviderInstance = provider;
    }
    return { auth: firebaseAuthInstance, provider: googleProviderInstance };
  } catch {
    return { auth: null, provider: null };
  }
}

// Flag to indicate if we are in the middle of a sign-in flow.
let isSigningIn = false;
// STRICTLY IN-MEMORY access token cache — NEVER persisted to localStorage or sessionStorage!
let cachedAccessToken: string | null = null;
// In-memory cache of File blobs waiting in Pending Upload Queue during this browser session.
const pendingFileBlobs = new Map<string, File>();

export function cachePendingFileBlob(uploadId: string, file: File) {
  pendingFileBlobs.set(uploadId, file);
}

export function getPendingFileBlob(uploadId: string): File | undefined {
  return pendingFileBlobs.get(uploadId);
}

export function clearPendingFileBlob(uploadId: string) {
  pendingFileBlobs.delete(uploadId);
}

export const initWorkspaceAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
) => {
  const { auth } = getFirebaseAuthAndProvider();
  if (!auth) {
    if (onAuthFailure) onAuthFailure();
    return () => {};
  }
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        if (onAuthSuccess) onAuthSuccess(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        if (onAuthFailure) onAuthFailure();
      }
    } else {
      cachedAccessToken = null;
      if (onAuthFailure) onAuthFailure();
    }
  });
};

export const signInWithGoogleWorkspace = async (): Promise<{
  user: User;
  accessToken: string;
}> => {
  const { auth, provider } = getFirebaseAuthAndProvider();
  if (!auth || !provider) {
    throw new Error('Autenticação Google disponível apenas no navegador.');
  }
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Não foi possível obter a permissão de acesso do Google Workspace.');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
};

export const getWorkspaceAccessToken = (): string | null => cachedAccessToken;

export const logoutWorkspace = async () => {
  const { auth } = getFirebaseAuthAndProvider();
  cachedAccessToken = null;
  if (auth) {
    await auth.signOut();
  }
};

/* -------------------------------------------------------------------------- */
/* METADATA PERSISTENCE (NON-SENSITIVE IDS & URLS ONLY — ZERO TOKENS!)        */
/* -------------------------------------------------------------------------- */
export function loadWorkspaceMetadata(): WorkspaceMetadata {
  const fallback: WorkspaceMetadata = {
    mode: 'GOOGLE_WORKSPACE',
    folders: {},
    pendingUploads: [],
  };
  if (!isBrowser) return fallback;
  try {
    const raw = localStorage.getItem(WORKSPACE_META_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return {
        mode: parsed.mode === 'APPS_SCRIPT' ? 'APPS_SCRIPT' : 'GOOGLE_WORKSPACE',
        spreadsheetId: typeof parsed.spreadsheetId === 'string' ? parsed.spreadsheetId : undefined,
        spreadsheetUrl: typeof parsed.spreadsheetUrl === 'string' ? parsed.spreadsheetUrl : undefined,
        spreadsheetTitle:
          typeof parsed.spreadsheetTitle === 'string' ? parsed.spreadsheetTitle : undefined,
        rootFolderId: typeof parsed.rootFolderId === 'string' ? parsed.rootFolderId : undefined,
        rootFolderUrl: typeof parsed.rootFolderUrl === 'string' ? parsed.rootFolderUrl : undefined,
        folders: parsed.folders && typeof parsed.folders === 'object' ? parsed.folders : {},
        lastSyncAt: typeof parsed.lastSyncAt === 'string' ? parsed.lastSyncAt : undefined,
        lastSyncHash: typeof parsed.lastSyncHash === 'string' ? parsed.lastSyncHash : undefined,
        lastSyncSummary:
          typeof parsed.lastSyncSummary === 'string' ? parsed.lastSyncSummary : undefined,
        pendingUploads: Array.isArray(parsed.pendingUploads) ? parsed.pendingUploads : [],
      };
    }
  } catch {
    // ignore storage errors
  }
  return fallback;
}

export function saveWorkspaceMetadata(meta: WorkspaceMetadata) {
  if (!isBrowser) return;
  try {
    // Never allow any accidental token property to be persisted
    const safeMeta: WorkspaceMetadata = {
      mode: meta.mode,
      spreadsheetId: meta.spreadsheetId,
      spreadsheetUrl: meta.spreadsheetUrl,
      spreadsheetTitle: meta.spreadsheetTitle,
      rootFolderId: meta.rootFolderId,
      rootFolderUrl: meta.rootFolderUrl,
      folders: meta.folders || {},
      lastSyncAt: meta.lastSyncAt,
      lastSyncHash: meta.lastSyncHash,
      lastSyncSummary: meta.lastSyncSummary,
      pendingUploads: meta.pendingUploads || [],
    };
    localStorage.setItem(WORKSPACE_META_STORAGE_KEY, JSON.stringify(safeMeta));
  } catch {
    // ignore quota error
  }
}

/* -------------------------------------------------------------------------- */
/* PURE VALIDATION, FOLDER TAXONOMY & ZERO-CID FILENAME HELPERS               */
/* -------------------------------------------------------------------------- */
export function getFolderSpec(category: DriveFolderKey): DriveFolderSpec {
  return (
    DRIVE_FOLDER_TAXONOMY.find((s) => s.key === category) || DRIVE_FOLDER_TAXONOMY[0]
  );
}

export function validateUploadFile(
  file: { name: string; size: number; type?: string },
  category: DriveFolderKey
): { ok: boolean; error?: string } {
  if (!file || !file.name) {
    return { ok: false, error: 'Nenhum arquivo selecionado.' };
  }
  if (file.size <= 0) {
    return { ok: false, error: 'O arquivo selecionado está vazio (0 bytes).' };
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    const mb = (file.size / (1024 * 1024)).toFixed(1);
    return {
      ok: false,
      error: `Arquivo excede o limite de 10 MB (${mb} MB). Comprima o PDF antes do envio.`,
    };
  }
  const lower = file.name.toLowerCase();
  const blocked = ['.exe', '.bat', '.cmd', '.sh', '.js', '.mjs', '.html', '.htm', '.svg', '.zip'];
  if (blocked.some((ext) => lower.endsWith(ext))) {
    return {
      ok: false,
      error: `Tipo de arquivo bloqueado por segurança (${file.name}).`,
    };
  }
  const spec = getFolderSpec(category);
  const extMatch = spec.allowedExtensions.some((ext) => lower.endsWith(ext));
  if (!extMatch) {
    return {
      ok: false,
      error: `Formato inválido para ${spec.label}. Aceitos: ${spec.allowedExtensions.join(', ')}.`,
    };
  }
  return { ok: true };
}

export function resolveDriveFolderSegments(
  category: DriveFolderKey,
  competenciaInput?: string,
  cnesInput?: string
): string[] {
  const spec = getFolderSpec(category);
  const compClean = String(
    competenciaInput || new Date().toISOString().slice(0, 7).replace('-', '')
  )
    .replace(/\D/g, '')
    .slice(0, 6)
    .padEnd(6, '0');
  const year = compClean.slice(0, 4) || String(new Date().getFullYear());
  const cnesClean = String(cnesInput || '')
    .replace(/\D/g, '')
    .padStart(7, '0');

  if (category === 'CONTRATOS') {
    return [DRIVE_ROOT_FOLDER_NAME, spec.folderName, year, `CNES_${cnesClean}`];
  }
  if (category === 'LAUDOS' || category === 'COMPROVANTES') {
    return [DRIVE_ROOT_FOLDER_NAME, spec.folderName, compClean, `CNES_${cnesClean}`];
  }
  return [DRIVE_ROOT_FOLDER_NAME, spec.folderName, compClean];
}

export function buildStandardizedDriveFileName(params: {
  category: DriveFolderKey;
  targetId: string;
  cnes?: string;
  competencia?: string;
  originalName: string;
  parcela?: '70' | '30';
}): string {
  const extMatch = params.originalName.toLowerCase().match(/\.[a-z0-9]{2,5}$/);
  const ext = extMatch ? extMatch[0] : params.category === 'LOTES_SIA' ? '.txt' : '.pdf';
  const comp = String(
    params.competencia || new Date().toISOString().slice(0, 7).replace('-', '')
  )
    .replace(/\D/g, '')
    .slice(0, 6);
  const year = comp.slice(0, 4) || String(new Date().getFullYear());
  const cnesClean = String(params.cnes || '0000000')
    .replace(/\D/g, '')
    .padStart(7, '0');

  // Strip any accidental diagnostic / CID-10 patterns (Zero CID enforcement)
  const cleanId = String(params.targetId || 'DOC')
    .replace(/\b[A-Z]\d{2}(?:\.\d)?\b/gi, '')
    .replace(/cid|c[aâ]ncer|neoplasia|carcinoma|tumor|oncologia/gi, '')
    .replace(/[^A-Za-z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .toUpperCase() || 'DOC';

  switch (params.category) {
    case 'LAUDOS':
      return `LAUDO_${cleanId}_CNES-${cnesClean}_${comp}${ext}`;
    case 'CONTRATOS':
      return `CONTRATO_GOVBR_CNES-${cnesClean}_${year}${ext}`;
    case 'COMPROVANTES':
      return `COMP-${params.parcela || '70'}_${cleanId}_CNES-${cnesClean}_${comp}${ext}`;
    case 'DOSSIES_LEAN_TCU':
      return `DOSSIE_${cleanId}_${comp}${ext}`;
    case 'LOTES_SIA':
      return `LOTE_SIA_${cleanId}_${comp}${ext}`;
  }
}

/* -------------------------------------------------------------------------- */
/* GOOGLE SHEETS 6-TAB PAYLOAD BUILDER (LGPD-COMPLIANT)                       */
/* -------------------------------------------------------------------------- */
export interface SheetsTabData {
  title: (typeof SHEETS_TAB_NAMES)[number];
  values: (string | number)[][];
}

export function buildSheetsSyncPayload(state: CimesState, taxaAdmPercent: number): SheetsTabData[] {
  const taxa = taxaAdmPercent / 100;

  const jornadasRows: (string | number)[][] = [
    [
      'Protocolo',
      'Beneficiario_LGPD',
      'CNS_Mascarado',
      'Municipio',
      'OCI_Codigo',
      'CNES_Executor',
      'Data_Inicio',
      'Data_Agendada',
      'Hora',
      'Prazo_Total_d',
      'Dias_Restantes',
      'Horas_Restantes',
      'Status_Clinica',
      'Status_Paciente',
      'Laudo_Entregue',
      'Laudo_Drive_URL',
      'APAC_Serie_7',
      'Estagio_APAC',
      'Glosa_SIA',
    ],
    ...state.jornadas.map((j) => [
      j.id,
      maskNameLGPD(j.paciente),
      maskCNS(j.cns),
      j.municipio,
      j.ociCode,
      j.cnes,
      j.dataInicio || '',
      j.dataAgendada || '',
      j.horaAgendada || '',
      j.prazoTotal,
      j.diasRestantes,
      j.horasRestantes ?? Math.max(0, j.diasRestantes * 24),
      j.statusClinica,
      j.statusConfirmacao,
      j.laudoEntregue ? 'SIM' : 'NAO',
      j.laudoDriveUrl || '',
      j.apacNumero || '',
      j.apacStage,
      j.siaGlosada ? j.glosaStatus || 'EM_RECURSO' : 'NENHUMA',
    ]),
  ];

  const filaRows: (string | number)[][] = [
    [
      'Solicitacao_ID',
      'Beneficiario_LGPD',
      'CNS_Mascarado',
      'Municipio',
      'OCI_Codigo',
      'Data_Solicitacao',
      'Prioridade_Clinica',
      'APS_Validado',
      'Logistica_TFD',
    ],
    ...state.filaMunicipal.map((f) => [
      f.id,
      maskNameLGPD(f.paciente),
      maskCNS(f.cns),
      f.municipio,
      f.ociCode,
      f.dataSolicitacao,
      f.prioridadeClinica,
      f.apsValidado ? 'SIM' : 'NAO',
      f.enderecoTfd || '',
    ]),
  ];

  const prestadoresRows: (string | number)[][] = [
    [
      'CNES',
      'Razao_Social',
      'CNPJ',
      'Municipio',
      'Status_Credenciamento',
      'Capacidade_Mensal',
      'Vagas_Livres',
      'Contrato_Numero',
      'Contrato_PDF',
      'Contrato_Drive_URL',
      'Homologacao_Juridica',
    ],
    ...state.prestadores.map((p) => [
      p.cnes,
      p.nome,
      p.cnpj || '',
      p.municipio,
      p.status,
      p.capacidade,
      p.slotsLivres,
      p.numeroContrato || '',
      p.contratoAssinadoPdf || '',
      p.contratoDriveUrl || '',
      p.dataHomologacaoJuridica || '',
    ]),
  ];

  const financeiroRows: (string | number)[][] = [
    [
      'Protocolo',
      'Beneficiario_LGPD',
      'CNES',
      'OCI_Codigo',
      'APAC_Serie_7',
      'Competencia',
      'OB_FNS',
      'Valor_Bruto_BRL',
      'Taxa_Adm_BRL',
      'Liquido_BRL',
      'Parc_70_BRL',
      'Pago_70',
      'Comp_70_Drive_URL',
      'Parc_30_BRL',
      'Pago_30',
      'Comp_30_Drive_URL',
    ],
    ...state.jornadas.map((j) => {
      const bruto = getJourneyBrutoValue(j, state.ociCatalog);
      const vTaxa = Number((bruto * taxa).toFixed(2));
      const liq = Number((bruto - vTaxa).toFixed(2));
      const p70 = Number((liq * 0.7).toFixed(2));
      const p30 = Number((liq - p70).toFixed(2));
      return [
        j.id,
        maskNameLGPD(j.paciente),
        j.cnes,
        j.ociCode,
        j.apacNumero || '',
        j.apacCompetencia || '',
        j.ordemBancariaFns || '',
        bruto,
        vTaxa,
        liq,
        p70,
        j.pago70 ? 'SIM' : 'NAO',
        j.comp70DriveUrl || '',
        p30,
        j.pago30 ? 'SIM' : 'NAO',
        j.comp30DriveUrl || '',
      ];
    }),
  ];

  const sigtapRows: (string | number)[][] = [
    ['Codigo_SIGTAP', 'Area', 'Nome_Oferta_OCI', 'Prazo_Dias', 'CBO', 'Valor_SIGTAP', 'Complemento', 'Valor_Total'],
    ...state.ociCatalog.map((o) => [
      o.code,
      o.area,
      o.name,
      o.prazo,
      o.cbo,
      o.valorSigtap,
      o.valorComplemento,
      getOCIPriceTotal(o),
    ]),
  ];

  const auditoriaRows: (string | number)[][] = [
    ['Timestamp', 'Evento', 'Detalhamento_Auditado'],
    ...state.auditLogs.slice(0, 150).map((l) => [l.ts, l.evento, l.detalhe]),
  ];

  return [
    { title: 'Jornadas_OCI', values: jornadasRows },
    { title: 'Fila_Municipal_APS', values: filaRows },
    { title: 'Rede_Prestadores_CNES', values: prestadoresRows },
    { title: 'Financeiro_APAC_70_30', values: financeiroRows },
    { title: 'Catalogo_SIGTAP', values: sigtapRows },
    { title: 'Trilha_Auditoria_LGPD', values: auditoriaRows },
  ];
}

/* -------------------------------------------------------------------------- */
/* GOOGLE DRIVE V3 & SHEETS V4 LIVE API OPERATIONS                            */
/* -------------------------------------------------------------------------- */
async function googleApiFetch(url: string, accessToken: string, init?: RequestInit) {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const errJson = await res.json();
      detail = errJson?.error?.message || detail;
    } catch {
      // ignore json parse error
    }
    if (res.status === 401) {
      cachedAccessToken = null;
      throw new Error('Sessão Google expirada. Faça login novamente com o botão Entrar com Google.');
    }
    throw new Error(`Google Workspace API: ${detail}`);
  }
  return res.json();
}

function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export async function ensureDriveFolder(
  accessToken: string,
  folderName: string,
  parentId?: string
): Promise<WorkspaceFolderRef> {
  const escaped = escapeDriveQueryValue(folderName);
  const parentClause = parentId ? ` and '${escapeDriveQueryValue(parentId)}' in parents` : '';
  const query = `mimeType='application/vnd.google-apps.folder' and name='${escaped}' and trashed=false${parentClause}`;
  const searchUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
    query
  )}&fields=files(id,name,webViewLink)&pageSize=5`;

  const found = await googleApiFetch(searchUrl, accessToken);
  if (Array.isArray(found.files) && found.files.length > 0) {
    const f = found.files[0];
    return {
      id: f.id,
      name: f.name,
      url: f.webViewLink || `https://drive.google.com/drive/folders/${f.id}`,
    };
  }

  const created = await googleApiFetch(
    'https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink',
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: folderName,
        mimeType: 'application/vnd.google-apps.folder',
        ...(parentId ? { parents: [parentId] } : {}),
      }),
    }
  );
  return {
    id: created.id,
    name: created.name,
    url: created.webViewLink || `https://drive.google.com/drive/folders/${created.id}`,
  };
}

export async function provisionCimesWorkspaceStructure(
  accessToken: string,
  existingMeta?: WorkspaceMetadata
): Promise<WorkspaceMetadata> {
  // 1. Root folder: CIMES_Conecta_360
  const root = await ensureDriveFolder(accessToken, DRIVE_ROOT_FOLDER_NAME);

  // 2. All 5 official governance folders inside root
  const folders: Partial<Record<DriveFolderKey, WorkspaceFolderRef>> = {};
  for (const spec of DRIVE_FOLDER_TAXONOMY) {
    folders[spec.key] = await ensureDriveFolder(accessToken, spec.folderName, root.id);
  }

  // 3. Locate or create the Master Multi-Tab Spreadsheet inside root
  let spreadsheetId = existingMeta?.spreadsheetId;
  let spreadsheetUrl = existingMeta?.spreadsheetUrl;
  let spreadsheetTitle = existingMeta?.spreadsheetTitle || MASTER_SPREADSHEET_TITLE;

  if (spreadsheetId) {
    try {
      const metaCheck = await googleApiFetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
          spreadsheetId
        )}?fields=spreadsheetId,spreadsheetUrl,properties.title`,
        accessToken
      );
      spreadsheetId = metaCheck.spreadsheetId;
      spreadsheetUrl =
        metaCheck.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${spreadsheetId}`;
      spreadsheetTitle = metaCheck.properties?.title || MASTER_SPREADSHEET_TITLE;
    } catch {
      spreadsheetId = undefined;
    }
  }

  if (!spreadsheetId) {
    const query = `mimeType='application/vnd.google-apps.spreadsheet' and name='${escapeDriveQueryValue(
      MASTER_SPREADSHEET_TITLE
    )}' and '${escapeDriveQueryValue(root.id)}' in parents and trashed=false`;
    const search = await googleApiFetch(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
        query
      )}&fields=files(id,name,webViewLink)&pageSize=5`,
      accessToken
    );
    if (Array.isArray(search.files) && search.files.length > 0) {
      spreadsheetId = search.files[0].id;
      spreadsheetUrl =
        search.files[0].webViewLink || `https://docs.google.com/spreadsheets/d/${spreadsheetId}`;
      spreadsheetTitle = search.files[0].name;
    }
  }

  if (!spreadsheetId) {
    const createdSheet = await googleApiFetch(
      'https://sheets.googleapis.com/v4/spreadsheets',
      accessToken,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          properties: {
            title: MASTER_SPREADSHEET_TITLE,
            locale: 'pt_BR',
            timeZone: 'America/Sao_Paulo',
          },
          sheets: SHEETS_TAB_NAMES.map((title) => ({ properties: { title } })),
        }),
      }
    );
    spreadsheetId = createdSheet.spreadsheetId;
    spreadsheetUrl =
      createdSheet.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${spreadsheetId}`;
    spreadsheetTitle = createdSheet.properties?.title || MASTER_SPREADSHEET_TITLE;

    // Move newly created spreadsheet into the CIMES_Conecta_360 root folder
    if (spreadsheetId) {
      try {
        const fileParents = await googleApiFetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
            spreadsheetId
          )}?fields=parents`,
          accessToken
        );
        const removeParents = Array.isArray(fileParents.parents)
          ? fileParents.parents.join(',')
          : '';
        await googleApiFetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
            spreadsheetId
          )}?addParents=${encodeURIComponent(root.id)}${
            removeParents ? `&removeParents=${encodeURIComponent(removeParents)}` : ''
          }&fields=id,parents`,
          accessToken,
          { method: 'PATCH' }
        );
      } catch {
        // Non-fatal: spreadsheet remains accessible even if move fails
      }
    }
  }

  return {
    ...(existingMeta || { pendingUploads: [] }),
    mode: 'GOOGLE_WORKSPACE',
    rootFolderId: root.id,
    rootFolderUrl: root.url,
    folders,
    spreadsheetId,
    spreadsheetUrl,
    spreadsheetTitle,
    pendingUploads: existingMeta?.pendingUploads || [],
  };
}

export async function syncStateToGoogleSheets(
  accessToken: string,
  spreadsheetId: string,
  state: CimesState,
  taxaAdmPercent: number
): Promise<{
  updatedTabs: number;
  totalRows: number;
  syncedAt: string;
  hash64: string;
  spreadsheetUrl: string;
}> {
  // 1. Inspect existing spreadsheet metadata first (never hardcode "Sheet1")
  const meta = await googleApiFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}?fields=spreadsheetUrl,sheets.properties.title`,
    accessToken
  );

  const existingTitles = new Set<string>(
    (meta.sheets || []).map((s: { properties?: { title?: string } }) => s.properties?.title || '')
  );

  const tabs = buildSheetsSyncPayload(state, taxaAdmPercent);
  const missingTabs = tabs.filter((t) => !existingTitles.has(t.title));

  if (missingTabs.length > 0) {
    await googleApiFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requests: missingTabs.map((t) => ({
            addSheet: { properties: { title: t.title } },
          })),
        }),
      }
    );
  }

  // 2. Clear existing ranges on the 6 official tabs
  await googleApiFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values:batchClear`,
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ranges: tabs.map((t) => `'${t.title}'!A:Z`),
      }),
    }
  );

  // 3. Batch update all 6 tabs
  await googleApiFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: tabs.map((t) => ({
          range: `'${t.title}'!A1`,
          values: t.values,
        })),
      }),
    }
  );

  const totalRows = tabs.reduce((sum, t) => sum + Math.max(0, t.values.length - 1), 0);
  const syncedAt = new Date().toLocaleString('pt-BR');
  const hash64 = computeSyncAuditHash64(JSON.stringify(tabs));

  return {
    updatedTabs: tabs.length,
    totalRows,
    syncedAt,
    hash64,
    spreadsheetUrl:
      meta.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${spreadsheetId}`,
  };
}

export async function uploadFileToWorkspaceDrive(
  accessToken: string,
  file: File | Blob,
  params: {
    category: DriveFolderKey;
    targetId: string;
    cnes?: string;
    competencia?: string;
    originalName: string;
    mimeType?: string;
    parcela?: '70' | '30';
  }
): Promise<{
  fileId: string;
  fileName: string;
  fileUrl: string;
  folderPath: string;
  folderId: string;
}> {
  const segments = resolveDriveFolderSegments(params.category, params.competencia, params.cnes);
  let parentId: string | undefined;
  for (const segment of segments) {
    const folder = await ensureDriveFolder(accessToken, segment, parentId);
    parentId = folder.id;
  }

  const standardizedName = buildStandardizedDriveFileName(params);
  const mimeType = params.mimeType || (file instanceof File && file.type) || 'application/pdf';

  const metadata = {
    name: standardizedName,
    mimeType,
    parents: parentId ? [parentId] : undefined,
  };

  const form = new FormData();
  form.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json; charset=UTF-8' })
  );
  form.append('file', file, standardizedName);

  const uploaded = await googleApiFetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink',
    accessToken,
    {
      method: 'POST',
      body: form,
    }
  );

  return {
    fileId: uploaded.id,
    fileName: uploaded.name || standardizedName,
    fileUrl: uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`,
    folderPath: segments.join(' / '),
    folderId: parentId || '',
  };
}

/* -------------------------------------------------------------------------- */
/* READY-TO-COPY LEGACY APPS SCRIPT TEMPLATE (MATCHING 5-FOLDER TAXONOMY)     */
/* -------------------------------------------------------------------------- */
export function generateAppsScriptCodeTemplate(tokenPlaceholder = 'CIMES-SALINAS-PROD-2026'): string {
  return `/**
 * CIMES Conecta 360 — Web App Fallback (Google Sheets + 5 Pastas Drive)
 * Publique como Aplicativo da Web (Executar como: Você | Acesso: Qualquer pessoa com link)
 */
const TOKEN_INSTITUCIONAL = '${tokenPlaceholder}';
const PASTA_RAIZ = 'CIMES_Conecta_360';
const MAPA_PASTAS = {
  LAUDOS: '01_LAUDOS_CLINICOS_PDF',
  CONTRATOS: '02_CONTRATOS_JURIDICOS_GOVBR',
  COMPROVANTES: '03_COMPROVANTES_PAGAMENTO_70_30',
  DOSSIES_LEAN_TCU: '04_DOSSIES_TCU_E_PERFORMANCE_LEAN',
  LOTES_SIA: '05_LOTES_APAC_SIA_TXT'
};

function garantirSubpasta(pai, nome) {
  const it = pai.getFoldersByName(nome);
  return it.hasNext() ? it.next() : pai.createFolder(nome);
}

function doGet(e) {
  try {
    const token = (e && e.parameter && e.parameter.token) || '';
    if (token !== TOKEN_INSTITUCIONAL) {
      return ContentService.createTextOutput(JSON.stringify({ ok: false, erro: 'Token inválido' }))
        .setMimeType(ContentService.MimeType.JSON);
    }
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName('Snapshot_CIMES');
    const raw = sheet ? String(sheet.getRange('B1').getValue() || '').trim() : '';
    if (!raw) {
      return ContentService.createTextOutput(JSON.stringify({ ok: true, empty: true }))
        .setMimeType(ContentService.MimeType.JSON);
    }
    const parsed = JSON.parse(raw);
    return ContentService.createTextOutput(JSON.stringify(Object.assign({ ok: true }, parsed)))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, erro: String(err) }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents || '{}');
    if (body.token !== TOKEN_INSTITUCIONAL) {
      return ContentService.createTextOutput(JSON.stringify({ ok: false, erro: 'Token inválido' }))
        .setMimeType(ContentService.MimeType.JSON);
    }
    if (body.action === 'ping') {
      return ContentService.createTextOutput(JSON.stringify({ ok: true, msg: 'Conectado' }))
        .setMimeType(ContentService.MimeType.JSON);
    }
    if (body.action === 'upload_drive_file') {
      const root = garantirSubpasta(DriveApp.getRootFolder(), PASTA_RAIZ);
      const cat = garantirSubpasta(root, MAPA_PASTAS[body.category] || '01_LAUDOS_CLINICOS_PDF');
      const comp = garantirSubpasta(cat, body.competencia || Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'yyyyMM'));
      const destino = body.cnes ? garantirSubpasta(comp, 'CNES_' + body.cnes) : comp;
      const bytes = Utilities.base64Decode(body.base64Data || '');
      const blob = Utilities.newBlob(bytes, body.mimeType || 'application/pdf', body.fileName || 'documento.pdf');
      const file = destino.createFile(blob);
      return ContentService.createTextOutput(JSON.stringify({ ok: true, fileUrl: file.getUrl(), fileId: file.getId() }))
        .setMimeType(ContentService.MimeType.JSON);
    }
    if (!body.state || !Array.isArray(body.state.prestadores) || body.state.prestadores.length === 0) {
      return ContentService.createTextOutput(JSON.stringify({ ok: false, erro: 'Bloqueado: tentativa de sobrescrever base existente com estado vazio.' }))
        .setMimeType(ContentService.MimeType.JSON);
    }
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName('Snapshot_CIMES') || ss.insertSheet('Snapshot_CIMES');
    sheet.getRange('A1').setValue(new Date().toISOString());
    sheet.getRange('B1').setValue(JSON.stringify(body.state));
    return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, erro: String(err) }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}`;
}
