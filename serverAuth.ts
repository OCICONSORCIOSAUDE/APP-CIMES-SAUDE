import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Express, NextFunction, Request, Response } from 'express';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export type OperatorRole =
  | 'ADMIN_GESTOR'
  | 'REGULADOR_SLA'
  | 'FINANCEIRO_APAC'
  | 'JURIDICO_CNES'
  | 'AUDITOR_LGPD';

export const VALID_OPERATOR_ROLES: OperatorRole[] = [
  'ADMIN_GESTOR',
  'REGULADOR_SLA',
  'FINANCEIRO_APAC',
  'JURIDICO_CNES',
  'AUDITOR_LGPD',
];

export interface PublicOperatorUser {
  username: string;
  displayName: string;
  role: OperatorRole;
  createdAt: string;
  isMasterAdmin?: boolean;
}

interface StoredOperatorRecord extends PublicOperatorUser {
  salt: string;
  hash: string;
}

interface AuthStoreDisk {
  adminClaimed: StoredOperatorRecord | null;
  operators: StoredOperatorRecord[];
}

export interface SessionTokenPayload {
  sub: string;
  username: string;
  displayName: string;
  role: OperatorRole;
  jti: string;
  iat: number;
  exp: number;
}

export interface AuthenticatedRequest extends Request {
  operator?: SessionTokenPayload;
}

const AUTH_STORE_FILE = path.resolve(__dirname, '.cimes-auth-store.json');
const SESSION_TTL_SECONDS = 8 * 60 * 60; // 8 hours
const USERNAME_RE = /^[a-z0-9._-]{3,40}$/;

// Ephemeral in-memory fallback secret if CIMES_SESSION_SECRET is unset
const SESSION_SIGNING_SECRET =
  (process.env.CIMES_SESSION_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');

function getClinicSigningSecret(): string {
  return (
    (process.env.CIMES_SESSION_SECRET || '').trim() ||
    (process.env.CIMES_ADMIN_PASSCODE || '').trim() ||
    SESSION_SIGNING_SECRET
  );
}

export function signClinicPortalKey(cnes: string): string {
  const cleanCnes = String(cnes || '').replace(/\D/g, '').slice(0, 7).padStart(7, '0');
  return crypto
    .createHmac('sha256', getClinicSigningSecret())
    .update(`clinic-portal-v1:${cleanCnes}`)
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '')
    .slice(0, 24);
}

export function verifyClinicPortalAccess(req: Request, cleanCnes: string): boolean {
  // 1. Authenticated central operator always has access (zero friction when switching views)
  const operatorToken = extractBearerToken(req);
  if (verifySessionToken(operatorToken)) return true;

  // 2. Clinic magic-link signed key via header (X-Clinic-Key) or query param (?k=)
  const headerKey =
    typeof req.headers['x-clinic-key'] === 'string' ? req.headers['x-clinic-key'].trim() : '';
  const queryKey = typeof req.query.k === 'string' ? req.query.k.trim() : '';
  const provided = headerKey || queryKey;
  if (!provided || provided.length > 64) return false;

  const expected = signClinicPortalKey(cleanCnes);
  return constantTimeStringEqual(provided, expected);
}

const revokedJtis = new Set<string>();
const authAttemptsByIp = new Map<string, { count: number; resetAt: number }>();

function hashPasswordScrypt(password: string, saltHex?: string): { salt: string; hash: string } {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash: derived };
}

function verifyPasswordScrypt(password: string, salt: string, expectedHashHex: string): boolean {
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHashHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function constantTimeStringEqual(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const digestB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

function getEnvAdminPasscode(): string {
  return (process.env.CIMES_ADMIN_PASSCODE || '').trim();
}

function loadAuthStore(): AuthStoreDisk {
  try {
    if (fs.existsSync(AUTH_STORE_FILE)) {
      const raw = fs.readFileSync(AUTH_STORE_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<AuthStoreDisk>;
      return {
        adminClaimed: parsed?.adminClaimed && parsed.adminClaimed.hash ? parsed.adminClaimed : null,
        operators: Array.isArray(parsed?.operators)
          ? parsed.operators.filter((u) => Boolean(u && u.username && u.hash && u.salt))
          : [],
      };
    }
  } catch {
    // Clean initial auth store if file does not exist or is unreadable
  }
  return { adminClaimed: null, operators: [] };
}

function persistAuthStore(store: AuthStoreDisk): void {
  try {
    const tmpFile = `${AUTH_STORE_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(store), { encoding: 'utf-8', mode: 0o600 });
    fs.renameSync(tmpFile, AUTH_STORE_FILE);
  } catch {
    // Non-fatal in read-only filesystems; in-memory store stays authoritative
  }
}

const authStore: AuthStoreDisk = loadAuthStore();

function toBase64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function fromBase64Url(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

function signSessionToken(user: {
  username: string;
  displayName: string;
  role: OperatorRole;
}): { token: string; expiresAt: string; payload: SessionTokenPayload } {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload: SessionTokenPayload = {
    sub: user.username,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    jti: crypto.randomBytes(12).toString('hex'),
    iat: nowSec,
    exp: nowSec + SESSION_TTL_SECONDS,
  };
  const payloadB64 = toBase64Url(JSON.stringify(payload));
  const sig = crypto
    .createHmac('sha256', SESSION_SIGNING_SECRET)
    .update(payloadB64)
    .digest();
  const sigB64 = toBase64Url(sig);
  return {
    token: `${payloadB64}.${sigB64}`,
    expiresAt: new Date(payload.exp * 1000).toISOString(),
    payload,
  };
}

export function verifySessionToken(token: string | undefined | null): SessionTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.trim().split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  try {
    const expectedSig = crypto
      .createHmac('sha256', SESSION_SIGNING_SECRET)
      .update(payloadB64)
      .digest();
    const providedSig = fromBase64Url(sigB64);
    if (expectedSig.length !== providedSig.length) return null;
    if (!crypto.timingSafeEqual(expectedSig, providedSig)) return null;

    const parsed = JSON.parse(fromBase64Url(payloadB64).toString('utf-8')) as SessionTokenPayload;
    if (!parsed || !parsed.username || !parsed.role || !parsed.exp || !parsed.jti) return null;
    if (!VALID_OPERATOR_ROLES.includes(parsed.role)) return null;
    if (revokedJtis.has(parsed.jti)) return null;

    const nowSec = Math.floor(Date.now() / 1000);
    if (parsed.exp <= nowSec) return null;
    return parsed;
  } catch {
    return null;
  }
}

function extractBearerToken(req: Request): string | null {
  const raw = req.headers.authorization;
  if (!raw || typeof raw !== 'string') return null;
  const match = raw.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

function checkAuthRateLimit(req: Request, res: Response): boolean {
  const ip =
    (typeof req.headers['x-forwarded-for'] === 'string'
      ? req.headers['x-forwarded-for'].split(',')[0]?.trim()
      : req.ip) || 'local';
  const now = Date.now();
  const entry = authAttemptsByIp.get(ip);
  if (!entry || entry.resetAt <= now) {
    authAttemptsByIp.set(ip, { count: 1, resetAt: now + 15 * 60 * 1000 });
    return true;
  }
  if (entry.count >= 25) {
    res.status(429).json({
      ok: false,
      error: 'Muitas tentativas de autenticação. Aguarde alguns minutos antes de tentar novamente.',
    });
    return false;
  }
  entry.count += 1;
  return true;
}

function sanitizeDisplayName(raw: unknown): string {
  return String(raw || '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .trim()
    .slice(0, 80);
}

function sanitizeUsername(raw: unknown): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .slice(0, 40);
}

export function requireOperatorAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({
      ok: false,
      error: 'Sessão de operador necessária. Faça login no CIMES Conecta 360 para continuar.',
    });
    return;
  }
  (req as AuthenticatedRequest).operator = payload;
  next();
}

export function requireAdminRole(req: Request, res: Response, next: NextFunction): void {
  const operator = (req as AuthenticatedRequest).operator;
  if (!operator || operator.role !== 'ADMIN_GESTOR') {
    res.status(403).json({
      ok: false,
      error: 'Ação restrita ao perfil Administrador / Gestor CIMES.',
    });
    return;
  }
  next();
}

export function requireWriteRole(req: Request, res: Response, next: NextFunction): void {
  const operator = (req as AuthenticatedRequest).operator;
  if (!operator) {
    res.status(401).json({
      ok: false,
      error: 'Sessão de operador necessária.',
    });
    return;
  }
  if (operator.role === 'AUDITOR_LGPD') {
    res.status(403).json({
      ok: false,
      error: 'Perfil Auditoria LGPD possui acesso somente leitura à base operacional.',
    });
    return;
  }
  next();
}

export function registerAuthRoutes(
  app: Express,
  onAudit?: (evento: string, detalhe: string) => void
): void {
  app.get('/api/auth/status', (req: Request, res: Response) => {
    const envPasscodeActive = Boolean(getEnvAdminPasscode());
    const bootstrapRequired = !envPasscodeActive && !authStore.adminClaimed;
    const token = extractBearerToken(req);
    const session = verifySessionToken(token);

    return res.json({
      ok: true,
      configured: !bootstrapRequired,
      envPasscodeActive,
      bootstrapRequired,
      authenticated: Boolean(session),
      user: session
        ? {
            username: session.username,
            displayName: session.displayName,
            role: session.role,
          }
        : null,
    });
  });

  // One-time first-run admin setup/claim route (locks automatically once claimed or when env passcode is set)
  app.post('/api/auth/bootstrap', (req: Request, res: Response) => {
    if (!checkAuthRateLimit(req, res)) return;

    if (getEnvAdminPasscode() || authStore.adminClaimed) {
      return res.status(409).json({
        ok: false,
        error: 'O administrador principal já está configurado neste servidor.',
      });
    }

    const displayName = sanitizeDisplayName(req.body?.displayName) || 'Gestor CIMES (Admin)';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (password.length < 8 || password.length > 128) {
      return res.status(400).json({
        ok: false,
        error: 'Defina uma senha de administrador entre 8 e 128 caracteres.',
      });
    }

    const { salt, hash } = hashPasswordScrypt(password);
    authStore.adminClaimed = {
      username: 'admin',
      displayName,
      role: 'ADMIN_GESTOR',
      createdAt: new Date().toISOString(),
      isMasterAdmin: true,
      salt,
      hash,
    };
    persistAuthStore(authStore);

    const signed = signSessionToken({
      username: 'admin',
      displayName,
      role: 'ADMIN_GESTOR',
    });

    onAudit?.(
      'AUTH_ADMIN_BOOTSTRAP',
      `Acesso administrativo inicial configurado para "${displayName}" (autenticação local custo zero).`
    );

    return res.status(201).json({
      ok: true,
      token: signed.token,
      expiresAt: signed.expiresAt,
      user: {
        username: 'admin',
        displayName,
        role: 'ADMIN_GESTOR' as OperatorRole,
      },
    });
  });

  app.post('/api/auth/login', (req: Request, res: Response) => {
    if (!checkAuthRateLimit(req, res)) return;

    const envPasscode = getEnvAdminPasscode();
    if (!envPasscode && !authStore.adminClaimed) {
      return res.status(412).json({
        ok: false,
        bootstrapRequired: true,
        error: 'Configure primeiro a senha do Administrador CIMES antes de iniciar sessão.',
      });
    }

    const username = sanitizeUsername(req.body?.username) || 'admin';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!password || password.length > 128) {
      return res.status(400).json({
        ok: false,
        error: 'Informe usuário e senha válidos.',
      });
    }

    // 1. Master admin check (process.env.CIMES_ADMIN_PASSCODE always overrides claimed fallback hash)
    if (username === 'admin') {
      if (envPasscode) {
        if (!constantTimeStringEqual(password, envPasscode)) {
          return res.status(401).json({ ok: false, error: 'Usuário ou senha inválidos.' });
        }
        const displayName = authStore.adminClaimed?.displayName || 'Gestor CIMES (Admin)';
        const signed = signSessionToken({
          username: 'admin',
          displayName,
          role: 'ADMIN_GESTOR',
        });
        onAudit?.('AUTH_LOGIN', `Login realizado: admin (${displayName} · ADMIN_GESTOR)`);
        return res.json({
          ok: true,
          token: signed.token,
          expiresAt: signed.expiresAt,
          user: { username: 'admin', displayName, role: 'ADMIN_GESTOR' as OperatorRole },
        });
      }

      if (
        authStore.adminClaimed &&
        verifyPasswordScrypt(password, authStore.adminClaimed.salt, authStore.adminClaimed.hash)
      ) {
        const signed = signSessionToken({
          username: 'admin',
          displayName: authStore.adminClaimed.displayName,
          role: 'ADMIN_GESTOR',
        });
        onAudit?.(
          'AUTH_LOGIN',
          `Login realizado: admin (${authStore.adminClaimed.displayName} · ADMIN_GESTOR)`
        );
        return res.json({
          ok: true,
          token: signed.token,
          expiresAt: signed.expiresAt,
          user: {
            username: 'admin',
            displayName: authStore.adminClaimed.displayName,
            role: 'ADMIN_GESTOR' as OperatorRole,
          },
        });
      }

      return res.status(401).json({ ok: false, error: 'Usuário ou senha inválidos.' });
    }

    // 2. Role-based operator accounts created by the Admin
    const operator = authStore.operators.find((o) => o.username === username);
    if (!operator || !verifyPasswordScrypt(password, operator.salt, operator.hash)) {
      return res.status(401).json({ ok: false, error: 'Usuário ou senha inválidos.' });
    }

    const signed = signSessionToken({
      username: operator.username,
      displayName: operator.displayName,
      role: operator.role,
    });
    onAudit?.('AUTH_LOGIN', `Login realizado: ${operator.username} (${operator.role})`);
    return res.json({
      ok: true,
      token: signed.token,
      expiresAt: signed.expiresAt,
      user: {
        username: operator.username,
        displayName: operator.displayName,
        role: operator.role,
      },
    });
  });

  app.post('/api/auth/logout', requireOperatorAuth, (req: Request, res: Response) => {
    const operator = (req as AuthenticatedRequest).operator;
    if (operator?.jti) {
      revokedJtis.add(operator.jti);
    }
    return res.json({ ok: true });
  });

  app.get('/api/auth/users', requireOperatorAuth, requireAdminRole, (_req: Request, res: Response) => {
    const envPasscodeActive = Boolean(getEnvAdminPasscode());
    const users: PublicOperatorUser[] = [
      {
        username: 'admin',
        displayName: authStore.adminClaimed?.displayName || 'Gestor CIMES (Admin)',
        role: 'ADMIN_GESTOR',
        createdAt: authStore.adminClaimed?.createdAt || new Date().toISOString(),
        isMasterAdmin: true,
      },
      ...authStore.operators.map((o) => ({
        username: o.username,
        displayName: o.displayName,
        role: o.role,
        createdAt: o.createdAt,
      })),
    ];
    return res.json({ ok: true, envPasscodeActive, users });
  });

  app.post('/api/auth/users', requireOperatorAuth, requireAdminRole, (req: Request, res: Response) => {
    const username = sanitizeUsername(req.body?.username);
    const displayName = sanitizeDisplayName(req.body?.displayName);
    const role = String(req.body?.role || '') as OperatorRole;
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!USERNAME_RE.test(username) || username === 'admin') {
      return res.status(400).json({
        ok: false,
        error:
          'Informe um login válido (3–40 caracteres: letras minúsculas, números, ponto, hífen ou sublinhado; diferente de "admin").',
      });
    }
    if (!displayName || displayName.length < 3) {
      return res.status(400).json({
        ok: false,
        error: 'Informe o nome completo ou função do operador.',
      });
    }
    if (!VALID_OPERATOR_ROLES.includes(role)) {
      return res.status(400).json({ ok: false, error: 'Perfil de acesso (role) inválido.' });
    }
    if (password.length < 8 || password.length > 128) {
      return res.status(400).json({
        ok: false,
        error: 'A senha do operador deve ter entre 8 e 128 caracteres.',
      });
    }
    if (authStore.operators.some((o) => o.username === username)) {
      return res.status(409).json({
        ok: false,
        error: `O usuário "${username}" já está cadastrado.`,
      });
    }
    if (authStore.operators.length >= 50) {
      return res.status(400).json({
        ok: false,
        error: 'Limite máximo de 50 operadores locais atingido.',
      });
    }

    const { salt, hash } = hashPasswordScrypt(password);
    const record: StoredOperatorRecord = {
      username,
      displayName,
      role,
      createdAt: new Date().toISOString(),
      salt,
      hash,
    };
    authStore.operators.push(record);
    persistAuthStore(authStore);

    onAudit?.('AUTH_USER_CREATED', `Operador "${username}" (${role}) criado pelo Administrador.`);

    return res.status(201).json({
      ok: true,
      user: {
        username: record.username,
        displayName: record.displayName,
        role: record.role,
        createdAt: record.createdAt,
      },
    });
  });

  app.delete(
    '/api/auth/users/:username',
    requireOperatorAuth,
    requireAdminRole,
    (req: Request, res: Response) => {
      const target = sanitizeUsername(req.params.username);
      if (!target || target === 'admin') {
        return res.status(400).json({
          ok: false,
          error: 'O administrador principal não pode ser removido.',
        });
      }
      const before = authStore.operators.length;
      authStore.operators = authStore.operators.filter((o) => o.username !== target);
      if (authStore.operators.length === before) {
        return res.status(404).json({ ok: false, error: 'Operador não encontrado.' });
      }
      persistAuthStore(authStore);
      onAudit?.('AUTH_USER_REMOVED', `Operador "${target}" removido pelo Administrador.`);
      return res.json({ ok: true });
    }
  );
}
