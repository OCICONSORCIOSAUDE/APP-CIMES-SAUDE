import { OperatorTabId } from '../types/cimes';

export type OperatorRole =
  | 'ADMIN_GESTOR'
  | 'REGULADOR_SLA'
  | 'FINANCEIRO_APAC'
  | 'JURIDICO_CNES'
  | 'AUDITOR_LGPD';

export interface OperatorSessionUser {
  username: string;
  displayName: string;
  role: OperatorRole;
}

export interface ManagedOperatorItem extends OperatorSessionUser {
  createdAt: string;
  isMasterAdmin?: boolean;
}

export interface AuthStatusResponse {
  ok: boolean;
  configured: boolean;
  envPasscodeActive: boolean;
  bootstrapRequired: boolean;
  authenticated: boolean;
  user: OperatorSessionUser | null;
  backendUnavailable?: boolean;
}

export const ROLE_LABELS: Record<OperatorRole, string> = {
  ADMIN_GESTOR: 'Administrador / Gestor CIMES',
  REGULADOR_SLA: 'Regulador Assistencial (SLA & CNES)',
  FINANCEIRO_APAC: 'Faturamento APAC & Caixa FNS',
  JURIDICO_CNES: 'Credenciamento Legal & CNES',
  AUDITOR_LGPD: 'Auditoria & Governança LGPD',
};

export const ROLE_ALLOWED_TABS: Record<OperatorRole, OperatorTabId[]> = {
  ADMIN_GESTOR: ['sla', 'captacao', 'juridico', 'cnes', 'sigtap', 'apac', 'financeiro', 'lgpd'],
  REGULADOR_SLA: ['sla', 'captacao', 'cnes', 'sigtap'],
  FINANCEIRO_APAC: ['apac', 'financeiro', 'sigtap', 'sla'],
  JURIDICO_CNES: ['juridico', 'cnes', 'lgpd'],
  AUDITOR_LGPD: ['lgpd', 'sla', 'financeiro', 'apac'],
};

// STRICTLY IN-MEMORY Bearer token & signed clinic keys (never persisted in localStorage or sessionStorage)
let memoryBearerToken: string | null = null;
let memoryOperatorUser: OperatorSessionUser | null = null;
const clinicPortalKeys = new Map<string, string>();
const authListeners = new Set<() => void>();

function normalizeCnesKey(cnes: string): string {
  const digits = String(cnes || '').replace(/\D/g, '').slice(0, 7);
  return digits ? digits.padStart(7, '0') : '';
}

export function setClinicPortalKey(cnes: string, key: string): void {
  const clean = normalizeCnesKey(cnes);
  const trimmed = String(key || '').trim();
  if (clean && trimmed) {
    clinicPortalKeys.set(clean, trimmed);
  }
}

export function getClinicPortalKey(cnes: string): string | null {
  const clean = normalizeCnesKey(cnes);
  if (!clean) return null;
  return clinicPortalKeys.get(clean) || null;
}

export function appendClinicKeyToUrl(url: string, cnes: string): string {
  const key = getClinicPortalKey(cnes);
  if (!key || url.includes('&k=') || url.includes('?k=')) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}k=${encodeURIComponent(key)}`;
}

function notifyAuthListeners(): void {
  authListeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // ignore listener error
    }
  });
}

export function subscribeAuthSession(listener: () => void): () => void {
  authListeners.add(listener);
  return () => {
    authListeners.delete(listener);
  };
}

export function getAuthToken(): string | null {
  return memoryBearerToken;
}

export function getCurrentOperatorUser(): OperatorSessionUser | null {
  return memoryOperatorUser;
}

export function setAuthSession(token: string, user: OperatorSessionUser): void {
  memoryBearerToken = token;
  memoryOperatorUser = user;
  notifyAuthListeners();
}

export function clearAuthSession(): void {
  memoryBearerToken = null;
  memoryOperatorUser = null;
  clinicPortalKeys.clear();
  notifyAuthListeners();
}

export function getAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra || {}) };
  if (memoryBearerToken) {
    headers.Authorization = `Bearer ${memoryBearerToken}`;
  }
  return headers;
}

export async function fetchSignedClinicKeys(extraCnesList?: string[]): Promise<void> {
  if (!memoryBearerToken) return;
  try {
    const cleanList = (extraCnesList || [])
      .map((c) => normalizeCnesKey(c))
      .filter(Boolean);
    const query = cleanList.length > 0 ? `?cnes=${encodeURIComponent(cleanList.join(','))}` : '';
    const res = await fetch(`/api/portal/clinica-links${query}`, {
      method: 'GET',
      cache: 'no-store',
      headers: getAuthHeaders({ Accept: 'application/json' }),
    });
    if (!res.ok) return;
    const data = (await res.json()) as { ok?: boolean; keys?: Record<string, string> };
    if (data?.ok && data.keys && typeof data.keys === 'object') {
      Object.entries(data.keys).forEach(([cnes, key]) => {
        setClinicPortalKey(cnes, key);
      });
    }
  } catch {
    // non-fatal; clinic links still work in operator preview
  }
}

function isJsonResponse(res: Response): boolean {
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  return ct.includes('application/json');
}

export async function fetchAuthStatus(): Promise<AuthStatusResponse> {
  try {
    const res = await fetch('/api/auth/status', {
      method: 'GET',
      cache: 'no-store',
      headers: getAuthHeaders({ Accept: 'application/json' }),
    });
    if (!isJsonResponse(res)) {
      return {
        ok: false,
        configured: false,
        envPasscodeActive: false,
        bootstrapRequired: false,
        authenticated: false,
        user: null,
        backendUnavailable: true,
      };
    }
    const data = (await res.json()) as AuthStatusResponse;
    if (!data.authenticated && memoryBearerToken) {
      clearAuthSession();
    }
    return data;
  } catch {
    return {
      ok: false,
      configured: false,
      envPasscodeActive: false,
      bootstrapRequired: false,
      authenticated: false,
      user: null,
      backendUnavailable: true,
    };
  }
}

export async function bootstrapAdminAccount(
  displayName: string,
  password: string
): Promise<{ ok: boolean; user?: OperatorSessionUser; error?: string }> {
  try {
    const res = await fetch('/api/auth/bootstrap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ displayName, password }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      token?: string;
      user?: OperatorSessionUser;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.token || !data.user) {
      return { ok: false, error: data.error || 'Falha ao configurar a senha inicial do administrador.' };
    }
    setAuthSession(data.token, data.user);
    return { ok: true, user: data.user };
  } catch {
    return { ok: false, error: 'Erro de conexão com o servidor CIMES.' };
  }
}

export async function loginOperator(
  username: string,
  password: string
): Promise<{ ok: boolean; user?: OperatorSessionUser; bootstrapRequired?: boolean; error?: string }> {
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      token?: string;
      user?: OperatorSessionUser;
      bootstrapRequired?: boolean;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.token || !data.user) {
      return {
        ok: false,
        bootstrapRequired: Boolean(data.bootstrapRequired),
        error: data.error || 'Credenciais inválidas.',
      };
    }
    setAuthSession(data.token, data.user);
    return { ok: true, user: data.user };
  } catch {
    return { ok: false, error: 'Erro de conexão ao autenticar no servidor CIMES.' };
  }
}

export async function logoutOperator(): Promise<void> {
  try {
    if (memoryBearerToken) {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: getAuthHeaders({ Accept: 'application/json' }),
      });
    }
  } catch {
    // always clear local session even on network errors
  } finally {
    clearAuthSession();
  }
}

export async function listManagedOperators(): Promise<{
  ok: boolean;
  users?: ManagedOperatorItem[];
  envPasscodeActive?: boolean;
  error?: string;
}> {
  try {
    const res = await fetch('/api/auth/users', {
      method: 'GET',
      cache: 'no-store',
      headers: getAuthHeaders({ Accept: 'application/json' }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      users?: ManagedOperatorItem[];
      envPasscodeActive?: boolean;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || 'Não foi possível carregar os operadores.' };
    }
    return {
      ok: true,
      users: data.users || [],
      envPasscodeActive: Boolean(data.envPasscodeActive),
    };
  } catch {
    return { ok: false, error: 'Erro de rede ao consultar operadores.' };
  }
}

export async function createManagedOperator(payload: {
  username: string;
  displayName: string;
  role: OperatorRole;
  password: string;
}): Promise<{ ok: boolean; user?: ManagedOperatorItem; error?: string }> {
  try {
    const res = await fetch('/api/auth/users', {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json', Accept: 'application/json' }),
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      user?: ManagedOperatorItem;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || 'Falha ao cadastrar operador.' };
    }
    return { ok: true, user: data.user };
  } catch {
    return { ok: false, error: 'Erro de rede ao cadastrar operador.' };
  }
}

export async function deleteManagedOperator(
  username: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`/api/auth/users/${encodeURIComponent(username)}`, {
      method: 'DELETE',
      headers: getAuthHeaders({ Accept: 'application/json' }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || 'Falha ao remover operador.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Erro de rede ao remover operador.' };
  }
}
