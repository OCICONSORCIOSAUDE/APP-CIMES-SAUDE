import { CimesState, JornadaOCI, PatientPortalView, PrestadorCNES, PrestadorUpdatePayload } from '../types/cimes';
import { getAuthHeaders, getClinicPortalKey } from './authSessionService';

export function normalizeProtocolId(raw: string | null | undefined): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[.,;:!?)\]}>'"]+$/g, '')
    .replace(/^['"(<[{]+/g, '')
    .trim();
  return cleaned.toUpperCase();
}

export interface ServerStateSyncResponse {
  changed: boolean;
  version: number;
  updatedAt: string;
  state?: CimesState;
}

export interface ServerStatePushResponse {
  ok: boolean;
  version: number;
  updatedAt: string;
  state: CimesState;
  error?: string;
}

export interface PatientPortalApiResponse {
  ok: boolean;
  version: number;
  portalView?: PatientPortalView;
  backendUnavailable?: boolean;
  error?: string;
}

export interface ClinicPortalApiResponse {
  ok: boolean;
  version: number;
  updatedAt: string;
  prestador?: PrestadorCNES;
  prestadoresResumo?: Array<{ cnes: string; nome: string; municipio: string; status: string }>;
  jornadas?: JornadaOCI[];
  affectedCount?: number;
  backendUnavailable?: boolean;
  unauthorized?: boolean;
  error?: string;
}

function isJsonResponse(res: Response): boolean {
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  return ct.includes('application/json');
}

export async function fetchServerState(sinceVersion?: number): Promise<ServerStateSyncResponse | null> {
  try {
    const query =
      typeof sinceVersion === 'number' && sinceVersion > 0
        ? `?sinceVersion=${encodeURIComponent(String(sinceVersion))}`
        : '';
    const res = await fetch(`/api/sync/state${query}`, {
      method: 'GET',
      cache: 'no-store',
      headers: getAuthHeaders({ Accept: 'application/json' }),
    });
    if (!res.ok || !isJsonResponse(res)) return null;
    return (await res.json()) as ServerStateSyncResponse;
  } catch {
    return null;
  }
}

export async function pushServerState(
  state: CimesState,
  baseVersion?: number
): Promise<ServerStatePushResponse | null> {
  try {
    const res = await fetch('/api/sync/state', {
      method: 'PUT',
      headers: getAuthHeaders({ 'Content-Type': 'application/json', Accept: 'application/json' }),
      body: JSON.stringify({ state, baseVersion }),
    });
    if (!res.ok || !isJsonResponse(res)) return null;
    return (await res.json()) as ServerStatePushResponse;
  } catch {
    return null;
  }
}

export async function fetchPatientPortalView(protocolo: string): Promise<PatientPortalApiResponse> {
  const cleanId = normalizeProtocolId(protocolo);
  if (!cleanId) {
    return { ok: false, version: 0, error: 'Protocolo não informado.' };
  }
  try {
    const res = await fetch(`/api/portal/paciente/${encodeURIComponent(cleanId)}`, {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    if (!isJsonResponse(res)) {
      return { ok: false, version: 0, backendUnavailable: true };
    }
    const data = (await res.json().catch(() => ({}))) as PatientPortalApiResponse;
    if (!res.ok) {
      return {
        ok: false,
        version: data.version || 0,
        error: data.error || 'Agendamento não localizado na Central CIMES.',
      };
    }
    return data;
  } catch {
    return {
      ok: false,
      version: 0,
      backendUnavailable: true,
      error: 'Sem conexão com a Central CIMES. Tente novamente em instantes.',
    };
  }
}

export async function submitPatientPortalResponse(
  protocolo: string,
  payload:
    | { action: 'CONFIRM' }
    | { action: 'RESCHEDULE'; novaData: string; novoPeriodo: string; motivo: string }
): Promise<PatientPortalApiResponse> {
  const cleanId = normalizeProtocolId(protocolo);
  try {
    const res = await fetch(`/api/portal/paciente/${encodeURIComponent(cleanId)}/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!isJsonResponse(res)) {
      return { ok: false, version: 0, backendUnavailable: true };
    }
    const data = (await res.json().catch(() => ({}))) as PatientPortalApiResponse;
    if (!res.ok) {
      return {
        ok: false,
        version: data.version || 0,
        error: data.error || 'Não foi possível registrar sua resposta na Central CIMES.',
      };
    }
    return data;
  } catch {
    return {
      ok: false,
      version: 0,
      backendUnavailable: true,
      error: 'Falha de conexão ao enviar resposta para a Central CIMES.',
    };
  }
}

export async function fetchClinicPortalView(cnes: string): Promise<ClinicPortalApiResponse> {
  const cleanCnes = String(cnes || '').replace(/\D/g, '').padStart(7, '0');
  const clinicKey = getClinicPortalKey(cleanCnes);
  const headers = getAuthHeaders({ Accept: 'application/json' });
  if (clinicKey) headers['X-Clinic-Key'] = clinicKey;
  try {
    const res = await fetch(`/api/portal/clinica/${encodeURIComponent(cleanCnes)}`, {
      method: 'GET',
      cache: 'no-store',
      headers,
    });
    if (!isJsonResponse(res)) {
      return { ok: false, version: 0, updatedAt: '', backendUnavailable: true };
    }
    const data = (await res.json().catch(() => ({}))) as ClinicPortalApiResponse;
    if (!res.ok) {
      return {
        ok: false,
        version: data.version || 0,
        updatedAt: data.updatedAt || '',
        unauthorized: res.status === 401 || res.status === 403,
        error: data.error || 'Estabelecimento CNES não localizado na Central CIMES.',
      };
    }
    return data;
  } catch {
    return {
      ok: false,
      version: 0,
      updatedAt: '',
      backendUnavailable: true,
      error: 'Sem conexão com a Central CIMES.',
    };
  }
}

export type ClinicPortalActionPayload =
  | { action: 'CONFIRM_SINGLE'; journeyId: string }
  | { action: 'CONFIRM_BATCH'; dateFilter?: string }
  | { action: 'PROPOSE_SINGLE'; journeyId: string; novaData: string; novaHora: string; motivo: string }
  | {
      action: 'PROPOSE_BATCH';
      oldDate?: string;
      novaData: string;
      novaHora: string;
      motivo: string;
    }
  | { action: 'ACCEPT_COUNTER'; journeyId: string }
  | { action: 'SEND_MESSAGE'; journeyId: string; message: string }
  | { action: 'LAUDO_UPLOADED'; journeyId: string; fileName: string; driveUrl?: string }
  | { action: 'UPDATE_PROFILE'; updates: PrestadorUpdatePayload };

export async function submitClinicPortalResponse(
  cnes: string,
  payload: ClinicPortalActionPayload
): Promise<ClinicPortalApiResponse> {
  const cleanCnes = String(cnes || '').replace(/\D/g, '').padStart(7, '0');
  const clinicKey = getClinicPortalKey(cleanCnes);
  const headers = getAuthHeaders({ 'Content-Type': 'application/json', Accept: 'application/json' });
  if (clinicKey) headers['X-Clinic-Key'] = clinicKey;
  try {
    const res = await fetch(`/api/portal/clinica/${encodeURIComponent(cleanCnes)}/respond`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    if (!isJsonResponse(res)) {
      return { ok: false, version: 0, updatedAt: '', backendUnavailable: true };
    }
    const data = (await res.json().catch(() => ({}))) as ClinicPortalApiResponse;
    if (!res.ok) {
      return {
        ok: false,
        version: data.version || 0,
        updatedAt: data.updatedAt || '',
        unauthorized: res.status === 401 || res.status === 403,
        error: data.error || 'Não foi possível enviar o retorno da clínica para a Central CIMES.',
      };
    }
    return data;
  } catch {
    return {
      ok: false,
      version: 0,
      updatedAt: '',
      backendUnavailable: true,
      error: 'Falha de conexão ao comunicar com a Central CIMES.',
    };
  }
}
