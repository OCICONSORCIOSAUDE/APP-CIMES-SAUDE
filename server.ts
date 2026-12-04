import 'dotenv/config';
import express, { Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { createServer as createViteServer } from 'vite';
import { createInitialState, DEFAULT_REMINDER_CONFIG } from './src/data/initialState.ts';
import type {
  AuditLogEntry,
  CimesState,
  JornadaOCI,
  PatientPortalView,
  PrestadorCNES,
  SchedulingMessage,
} from './src/types/cimes.ts';
import {
  registerAuthRoutes,
  requireOperatorAuth,
  requireWriteRole,
  signClinicPortalKey,
  verifyClinicPortalAccess,
} from './serverAuth.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const STATE_FILE = path.resolve(__dirname, '.cimes-runtime-state.json');
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HHMM_RE = /^\d{2}:\d{2}$/;

interface GroundingSource {
  title: string;
  uri: string;
  placeId?: string;
  snippets: string[];
}

interface RuntimeStore {
  version: number;
  updatedAt: string;
  state: CimesState;
}

function normalizeProtocolServer(raw: unknown): string {
  return String(raw || '')
    .trim()
    .replace(/[.,;:!?)\]}>'"]+$/g, '')
    .replace(/^['"(<[{]+/g, '')
    .trim()
    .slice(0, 64)
    .toUpperCase();
}

function normalizeCnesServer(raw: unknown): string {
  const digits = String(raw || '').replace(/\D/g, '').slice(0, 7);
  if (!digits) return '';
  return digits.padStart(7, '0');
}

function sanitizeText(raw: unknown, maxLen: number): string {
  return String(raw || '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function buildSanitizedPatientView(
  j: JornadaOCI,
  prestadores: PrestadorCNES[],
  updatedAt: string
): PatientPortalView {
  const normCnes = normalizeCnesServer(j.cnes);
  const prest = prestadores.find((p) => normalizeCnesServer(p.cnes) === normCnes);
  const primeiroNome = String(j.paciente || 'Beneficiário').trim().split(/\s+/)[0] || 'Beneficiário';
  return {
    id: j.id,
    primeiroNome,
    municipio: j.municipio || 'Salinas',
    dataAgendada: j.dataAgendada || '',
    horaAgendada: j.horaAgendada || '08:00',
    statusConfirmacao: j.statusConfirmacao || 'PENDENTE',
    propostaReagendamento: j.propostaReagendamento || '',
    updatedAt,
    prestador: prest
      ? {
          cnes: normalizeCnesServer(prest.cnes),
          nome: prest.nome,
          endereco: prest.endereco,
          municipio: prest.municipio,
        }
      : undefined,
  };
}

// LGPD Minimization for Clinic Portal: keeps patient name/schedule/messages for reception,
// strips document & personal contact PII (CPF, CNS, nomeMae, dataNascimento, whatsapp, enderecoTfd)
function sanitizeJourneyForClinicPortal(j: JornadaOCI): JornadaOCI {
  return {
    ...j,
    cpf: '',
    cns: '',
    nomeMae: '',
    dataNascimento: '',
    whatsapp: '',
    telefoneRecado: '',
    enderecoTfd: '',
  };
}

function mergeSchedulingMessages(
  existing: SchedulingMessage[] | undefined,
  incoming: SchedulingMessage[] | undefined
): SchedulingMessage[] {
  const map = new Map<string, SchedulingMessage>();
  for (const m of existing || []) {
    if (m && m.id) map.set(m.id, m);
  }
  for (const m of incoming || []) {
    if (m && m.id && !map.has(m.id)) map.set(m.id, m);
  }
  return Array.from(map.values()).slice(-60);
}

function mergeAuditLogs(existing: AuditLogEntry[], incoming: AuditLogEntry[]): AuditLogEntry[] {
  const seen = new Set<string>();
  const out: AuditLogEntry[] = [];
  for (const entry of [...incoming, ...existing]) {
    if (!entry || !entry.evento) continue;
    const key = `${entry.ts || ''}|${entry.evento}|${entry.detalhe || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
    if (out.length >= 200) break;
  }
  return out;
}

function mergeServerAndOperatorState(current: CimesState, incoming: CimesState): CimesState {
  const currentById = new Map<string, JornadaOCI>();
  for (const j of current.jornadas || []) {
    currentById.set(normalizeProtocolServer(j.id), j);
  }

  const mergedJornadas: JornadaOCI[] = (incoming.jornadas || []).map((incJ) => {
    const prevJ = currentById.get(normalizeProtocolServer(incJ.id));
    if (!prevJ) return incJ;

    const merged: JornadaOCI = {
      ...incJ,
      comunicacaoAgendamento: mergeSchedulingMessages(
        prevJ.comunicacaoAgendamento,
        incJ.comunicacaoAgendamento
      ),
    };

    const prevPatTs = prevJ.ultimaRespostaPacienteEm || '';
    const incPatTs = incJ.ultimaRespostaPacienteEm || '';
    if (prevPatTs && (!incPatTs || prevPatTs > incPatTs)) {
      merged.statusConfirmacao = prevJ.statusConfirmacao;
      if (prevJ.statusConfirmacao === 'REAGENDAMENTO_SOLICITADO' && prevJ.propostaReagendamento) {
        merged.propostaReagendamento = prevJ.propostaReagendamento;
      } else if (prevJ.statusConfirmacao === 'CONFIRMADO') {
        merged.propostaReagendamento = '';
      }
      merged.ultimaRespostaPacienteEm = prevPatTs;
    }

    const prevClinTs = prevJ.ultimaRespostaClinicaEm || '';
    const incClinTs = incJ.ultimaRespostaClinicaEm || '';
    if (prevClinTs && (!incClinTs || prevClinTs > incClinTs)) {
      merged.statusClinica = prevJ.statusClinica;
      merged.propostaPendente = prevJ.propostaPendente;
      merged.ultimaInteracaoAutor = prevJ.ultimaInteracaoAutor;
      merged.ultimaInteracaoEm = prevJ.ultimaInteracaoEm;
      merged.ultimaRespostaClinicaEm = prevClinTs;
      if (prevJ.propostaReagendamento) {
        merged.propostaReagendamento = prevJ.propostaReagendamento;
      }
      if (prevJ.laudoEntregue && !incJ.laudoEntregue) {
        merged.laudoEntregue = true;
        merged.laudoData = prevJ.laudoData;
        merged.laudoFileName = prevJ.laudoFileName;
        merged.laudoDriveUrl = prevJ.laudoDriveUrl;
      }
    }

    return merged;
  });

  return {
    ociCatalog:
      Array.isArray(incoming.ociCatalog) && incoming.ociCatalog.length > 0
        ? incoming.ociCatalog
        : current.ociCatalog,
    prestadores:
      Array.isArray(incoming.prestadores) && incoming.prestadores.length > 0
        ? incoming.prestadores
        : current.prestadores,
    filaMunicipal: Array.isArray(incoming.filaMunicipal)
      ? incoming.filaMunicipal
      : current.filaMunicipal,
    jornadas: mergedJornadas,
    auditLogs: mergeAuditLogs(current.auditLogs || [], incoming.auditLogs || []),
    reminderConfig: {
      ...DEFAULT_REMINDER_CONFIG,
      ...(current.reminderConfig || {}),
      ...(incoming.reminderConfig || {}),
    },
  };
}

function loadRuntimeStore(): RuntimeStore {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<RuntimeStore>;
      if (
        parsed &&
        parsed.state &&
        Array.isArray(parsed.state.prestadores) &&
        parsed.state.prestadores.length > 0
      ) {
        return {
          version: typeof parsed.version === 'number' && parsed.version > 0 ? parsed.version : 1,
          updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
          state: {
            ...createInitialState(),
            ...parsed.state,
            reminderConfig: {
              ...DEFAULT_REMINDER_CONFIG,
              ...(parsed.state.reminderConfig || {}),
            },
          },
        };
      }
    }
  } catch {
    // Fall back to clean initial state if disk file is missing or unreadable
  }
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    state: createInitialState(),
  };
}

function persistRuntimeStore(store: RuntimeStore): void {
  try {
    const tmpFile = `${STATE_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(store), 'utf-8');
    fs.renameSync(tmpFile, STATE_FILE);
  } catch {
    // Non-fatal in read-only environments; in-memory store stays authoritative
  }
}

const runtimeStore: RuntimeStore = loadRuntimeStore();

function commitRuntimeMutation(
  mutator: (prev: CimesState) => CimesState,
  audit?: { evento: string; detalhe: string }
): RuntimeStore {
  const next = mutator(runtimeStore.state);
  const nowIso = new Date().toISOString();
  const auditLogs = audit
    ? [
        {
          ts: new Date().toLocaleString('pt-BR'),
          evento: audit.evento,
          detalhe: audit.detalhe,
        },
        ...(next.auditLogs || []),
      ].slice(0, 200)
    : next.auditLogs || [];
  runtimeStore.state = {
    ...next,
    auditLogs,
  };
  runtimeStore.version += 1;
  runtimeStore.updatedAt = nowIso;
  persistRuntimeStore(runtimeStore);
  return runtimeStore;
}

function getMapsApiKey(): string {
  return (
    process.env.VITE_GOOGLE_MAPS_API_KEY ||
    process.env.GOOGLE_MAPS_API_KEY ||
    ''
  ).trim();
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  // =========================================================================
  // ZERO-COST SERVER-SIDE AUTH & RBAC (/api/auth/*)
  // =========================================================================
  registerAuthRoutes(app, (evento, detalhe) => {
    commitRuntimeMutation((prev) => prev, { evento, detalhe });
  });

  // =========================================================================
  // CROSS-DEVICE SYNC & PORTAL API (Central CIMES <-> Patient Phone <-> Clinic)
  // =========================================================================
  app.get('/api/sync/state', requireOperatorAuth, (req: Request, res: Response) => {
    const sinceParam = Number(req.query.sinceVersion || 0);
    if (Number.isFinite(sinceParam) && sinceParam > 0 && sinceParam === runtimeStore.version) {
      return res.json({
        changed: false,
        version: runtimeStore.version,
        updatedAt: runtimeStore.updatedAt,
      });
    }
    return res.json({
      changed: true,
      version: runtimeStore.version,
      updatedAt: runtimeStore.updatedAt,
      state: runtimeStore.state,
    });
  });

  app.put('/api/sync/state', requireOperatorAuth, requireWriteRole, (req: Request, res: Response) => {
    const incoming = req.body?.state as CimesState | undefined;
    if (
      !incoming ||
      typeof incoming !== 'object' ||
      !Array.isArray(incoming.prestadores) ||
      incoming.prestadores.length === 0 ||
      !Array.isArray(incoming.jornadas)
    ) {
      return res.status(400).json({
        ok: false,
        error: 'Payload de sincronização inválido ou vazio.',
      });
    }

    const merged = mergeServerAndOperatorState(runtimeStore.state, incoming);
    runtimeStore.state = merged;
    runtimeStore.version += 1;
    runtimeStore.updatedAt = new Date().toISOString();
    persistRuntimeStore(runtimeStore);

    return res.json({
      ok: true,
      version: runtimeStore.version,
      updatedAt: runtimeStore.updatedAt,
      state: runtimeStore.state,
    });
  });

  // LGPD Zero-CID Patient Portal lookup (returns ONLY sanitized appointment info, never CNS/CPF/CID)
  app.get('/api/portal/paciente/:protocolo', (req: Request, res: Response) => {
    const targetId = normalizeProtocolServer(req.params.protocolo);
    if (!targetId) {
      return res.status(400).json({ ok: false, version: runtimeStore.version, error: 'Protocolo inválido.' });
    }
    const journey = runtimeStore.state.jornadas.find(
      (j) => normalizeProtocolServer(j.id) === targetId
    );
    if (!journey) {
      return res.status(404).json({
        ok: false,
        version: runtimeStore.version,
        error: 'Protocolo não localizado na central do Consórcio CIMES.',
      });
    }
    return res.json({
      ok: true,
      version: runtimeStore.version,
      portalView: buildSanitizedPatientView(
        journey,
        runtimeStore.state.prestadores,
        runtimeStore.updatedAt
      ),
    });
  });

  // Patient Portal live response (Confirm Presence or Request New Date / TFD adjustment)
  app.post('/api/portal/paciente/:protocolo/respond', (req: Request, res: Response) => {
    const targetId = normalizeProtocolServer(req.params.protocolo);
    if (!targetId) {
      return res.status(400).json({ ok: false, version: runtimeStore.version, error: 'Protocolo inválido.' });
    }
    const existing = runtimeStore.state.jornadas.find(
      (j) => normalizeProtocolServer(j.id) === targetId
    );
    if (!existing) {
      return res.status(404).json({
        ok: false,
        version: runtimeStore.version,
        error: 'Protocolo não localizado na central do Consórcio CIMES.',
      });
    }

    const action = typeof req.body?.action === 'string' ? req.body.action.toUpperCase() : '';
    const nowIso = new Date().toISOString();
    const tsBr = new Date().toLocaleString('pt-BR');

    if (action === 'CONFIRM') {
      commitRuntimeMutation(
        (prev) => ({
          ...prev,
          jornadas: prev.jornadas.map((j) =>
            normalizeProtocolServer(j.id) === targetId
              ? {
                  ...j,
                  statusConfirmacao: 'CONFIRMADO',
                  propostaReagendamento:
                    j.statusClinica === 'REAGENDAMENTO_SOLICITADO' ? j.propostaReagendamento : '',
                  ultimaRespostaPacienteEm: nowIso,
                }
              : j
          ),
        }),
        {
          evento: 'PACIENTE_CONFIRMOU_PRESENCA',
          detalhe: `Beneficiário confirmou presença via Portal Zero CID (${existing.id}) às ${tsBr}`,
        }
      );

      const updated = runtimeStore.state.jornadas.find(
        (j) => normalizeProtocolServer(j.id) === targetId
      )!;
      return res.json({
        ok: true,
        version: runtimeStore.version,
        portalView: buildSanitizedPatientView(
          updated,
          runtimeStore.state.prestadores,
          runtimeStore.updatedAt
        ),
      });
    }

    if (action === 'RESCHEDULE') {
      const novaData = sanitizeText(req.body?.novaData, 20);
      const novoPeriodo = sanitizeText(req.body?.novoPeriodo, 80) || 'Manhã (08:00 - 11:30)';
      const motivo = sanitizeText(req.body?.motivo, 240) || 'Ajuste de transporte TFD municipal';

      if (!ISO_DATE_RE.test(novaData)) {
        return res.status(400).json({
          ok: false,
          version: runtimeStore.version,
          error: 'Informe uma data válida no formato AAAA-MM-DD.',
        });
      }

      const proposta = `Paciente solicitou ${novaData} · ${novoPeriodo} (${motivo})`;
      commitRuntimeMutation(
        (prev) => ({
          ...prev,
          jornadas: prev.jornadas.map((j) =>
            normalizeProtocolServer(j.id) === targetId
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
          detalhe: `${existing.id}: ${proposta}`,
        }
      );

      const updated = runtimeStore.state.jornadas.find(
        (j) => normalizeProtocolServer(j.id) === targetId
      )!;
      return res.json({
        ok: true,
        version: runtimeStore.version,
        portalView: buildSanitizedPatientView(
          updated,
          runtimeStore.state.prestadores,
          runtimeStore.updatedAt
        ),
      });
    }

    return res.status(400).json({
      ok: false,
      version: runtimeStore.version,
      error: 'Ação do paciente não reconhecida.',
    });
  });

  // Operator-only helper returning deterministic signed magic-link keys per CNES (zero friction)
  app.get('/api/portal/clinica-links', requireOperatorAuth, (req: Request, res: Response) => {
    const keys: Record<string, string> = {};
    for (const p of runtimeStore.state.prestadores || []) {
      const clean = normalizeCnesServer(p.cnes);
      if (clean) keys[clean] = signClinicPortalKey(clean);
    }
    if (typeof req.query.cnes === 'string' && req.query.cnes.trim()) {
      req.query.cnes
        .split(',')
        .slice(0, 50)
        .forEach((raw) => {
          const clean = normalizeCnesServer(raw);
          if (clean) keys[clean] = signClinicPortalKey(clean);
        });
    }
    return res.json({ ok: true, keys });
  });

  // Scoped Clinic Portal lookup (requires Operator session OR signed magic-link key; LGPD minimized)
  app.get('/api/portal/clinica/:cnes', (req: Request, res: Response) => {
    const cleanCnes = normalizeCnesServer(req.params.cnes);
    if (!cleanCnes) {
      return res.status(400).json({ ok: false, version: runtimeStore.version, error: 'CNES inválido.' });
    }
    if (!verifyClinicPortalAccess(req, cleanCnes)) {
      return res.status(401).json({
        ok: false,
        version: runtimeStore.version,
        updatedAt: runtimeStore.updatedAt,
        error:
          'Link de acesso da clínica ausente ou inválido. Solicite o link atualizado à Central CIMES.',
      });
    }
    const prestador = runtimeStore.state.prestadores.find(
      (p) => normalizeCnesServer(p.cnes) === cleanCnes
    );
    if (!prestador) {
      return res.status(404).json({
        ok: false,
        version: runtimeStore.version,
        updatedAt: runtimeStore.updatedAt,
        error: `CNES ${cleanCnes} não localizado na Rede Credenciada CIMES.`,
      });
    }
    const jornadas = runtimeStore.state.jornadas
      .filter((j) => normalizeCnesServer(j.cnes) === cleanCnes)
      .map(sanitizeJourneyForClinicPortal);
    return res.json({
      ok: true,
      version: runtimeStore.version,
      updatedAt: runtimeStore.updatedAt,
      prestador,
      jornadas,
    });
  });

  // Scoped Clinic Portal live responses (Confirm, Batch Confirm, Propose, Accept Counter, Chat, Laudo, Profile)
  app.post('/api/portal/clinica/:cnes/respond', (req: Request, res: Response) => {
    const cleanCnes = normalizeCnesServer(req.params.cnes);
    if (!cleanCnes) {
      return res.status(400).json({ ok: false, version: runtimeStore.version, error: 'CNES inválido.' });
    }
    if (!verifyClinicPortalAccess(req, cleanCnes)) {
      return res.status(401).json({
        ok: false,
        version: runtimeStore.version,
        updatedAt: runtimeStore.updatedAt,
        error:
          'Link de acesso da clínica ausente ou inválido. Solicite o link atualizado à Central CIMES.',
      });
    }
    const prestador = runtimeStore.state.prestadores.find(
      (p) => normalizeCnesServer(p.cnes) === cleanCnes
    );
    if (!prestador) {
      return res.status(404).json({
        ok: false,
        version: runtimeStore.version,
        updatedAt: runtimeStore.updatedAt,
        error: `CNES ${cleanCnes} não localizado na Rede Credenciada CIMES.`,
      });
    }

    const action = typeof req.body?.action === 'string' ? req.body.action.toUpperCase() : '';
    const nowIso = new Date().toISOString();
    const tsBr = new Date().toLocaleString('pt-BR');
    let affectedCount = 0;

    if (action === 'CONFIRM_SINGLE') {
      const jId = normalizeProtocolServer(req.body?.journeyId);
      const target = runtimeStore.state.jornadas.find(
        (j) => normalizeProtocolServer(j.id) === jId && normalizeCnesServer(j.cnes) === cleanCnes
      );
      if (!target) {
        return res.status(404).json({ ok: false, error: 'Protocolo não pertence a este CNES.' });
      }
      affectedCount = 1;
      commitRuntimeMutation(
        (prev) => ({
          ...prev,
          jornadas: prev.jornadas.map((j) =>
            normalizeProtocolServer(j.id) === jId
              ? {
                  ...j,
                  statusClinica: 'ACEITO',
                  propostaReagendamento: '',
                  propostaPendente: null,
                  ultimaInteracaoAutor: 'CLINICA',
                  ultimaInteracaoEm: tsBr,
                  ultimaRespostaClinicaEm: nowIso,
                  comunicacaoAgendamento: [
                    ...(j.comunicacaoAgendamento || []),
                    {
                      id: `MSG-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                      ts: tsBr,
                      autor: 'CLINICA',
                      tipo: 'CONFIRMACAO',
                      mensagem: `Clínica confirmou o agendamento para ${j.dataAgendada || '-'} às ${j.horaAgendada || '08:00'}.`,
                      dataSugerida: j.dataAgendada,
                      horaSugerida: j.horaAgendada,
                    },
                  ],
                }
              : j
          ),
        }),
        {
          evento: 'CLINICA_CONFIRMOU_AGENDA',
          detalhe: `CNES ${cleanCnes} confirmou protocolo ${target.id} via Portal da Clínica`,
        }
      );
    } else if (action === 'CONFIRM_BATCH') {
      const dateFilter = sanitizeText(req.body?.dateFilter, 20);
      commitRuntimeMutation(
        (prev) => ({
          ...prev,
          jornadas: prev.jornadas.map((j) => {
            if (
              normalizeCnesServer(j.cnes) === cleanCnes &&
              !j.laudoEntregue &&
              j.statusClinica !== 'ACEITO' &&
              (!dateFilter || j.dataAgendada === dateFilter)
            ) {
              affectedCount += 1;
              return {
                ...j,
                statusClinica: 'ACEITO',
                propostaReagendamento: '',
                propostaPendente: null,
                ultimaInteracaoAutor: 'CLINICA',
                ultimaInteracaoEm: tsBr,
                ultimaRespostaClinicaEm: nowIso,
                comunicacaoAgendamento: [
                  ...(j.comunicacaoAgendamento || []),
                  {
                    id: `MSG-${Date.now()}-${affectedCount}`,
                    ts: tsBr,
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
          detalhe: `Clínica CNES ${cleanCnes} confirmou ${affectedCount} agendamento(s) em massa`,
        }
      );
    } else if (action === 'PROPOSE_SINGLE') {
      const jId = normalizeProtocolServer(req.body?.journeyId);
      const novaData = sanitizeText(req.body?.novaData, 20);
      const novaHora = sanitizeText(req.body?.novaHora, 10) || '08:00';
      const motivo = sanitizeText(req.body?.motivo, 300);

      if (!ISO_DATE_RE.test(novaData) || !HHMM_RE.test(novaHora) || !motivo) {
        return res.status(400).json({
          ok: false,
          error: 'Informe data (AAAA-MM-DD), horário (HH:MM) e justificativa da clínica.',
        });
      }
      const target = runtimeStore.state.jornadas.find(
        (j) => normalizeProtocolServer(j.id) === jId && normalizeCnesServer(j.cnes) === cleanCnes
      );
      if (!target) {
        return res.status(404).json({ ok: false, error: 'Protocolo não pertence a este CNES.' });
      }
      affectedCount = 1;
      const texto = `Clínica propôs ${novaData} às ${novaHora} (${motivo})`;
      commitRuntimeMutation(
        (prev) => ({
          ...prev,
          jornadas: prev.jornadas.map((j) =>
            normalizeProtocolServer(j.id) === jId
              ? {
                  ...j,
                  statusClinica: 'REAGENDAMENTO_SOLICITADO',
                  propostaReagendamento: texto,
                  propostaPendente: {
                    autor: 'CLINICA',
                    novaData,
                    novaHora,
                    motivo,
                    criadaEm: tsBr,
                  },
                  ultimaInteracaoAutor: 'CLINICA',
                  ultimaInteracaoEm: tsBr,
                  ultimaRespostaClinicaEm: nowIso,
                  comunicacaoAgendamento: [
                    ...(j.comunicacaoAgendamento || []),
                    {
                      id: `MSG-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                      ts: tsBr,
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
          detalhe: `Protocolo ${target.id}: ${texto}`,
        }
      );
    } else if (action === 'PROPOSE_BATCH') {
      const oldDate = sanitizeText(req.body?.oldDate, 20);
      const novaData = sanitizeText(req.body?.novaData, 20);
      const novaHora = sanitizeText(req.body?.novaHora, 10) || '08:00';
      const motivo = sanitizeText(req.body?.motivo, 300);

      if (!ISO_DATE_RE.test(novaData) || !HHMM_RE.test(novaHora) || !motivo) {
        return res.status(400).json({
          ok: false,
          error: 'Informe a nova data, horário e motivo do lote.',
        });
      }
      const texto = `Lote Clínica: ${novaData} às ${novaHora} (${motivo})`;
      commitRuntimeMutation(
        (prev) => ({
          ...prev,
          jornadas: prev.jornadas.map((j) => {
            if (
              normalizeCnesServer(j.cnes) === cleanCnes &&
              !j.laudoEntregue &&
              (!oldDate || j.dataAgendada === oldDate)
            ) {
              affectedCount += 1;
              return {
                ...j,
                statusClinica: 'REAGENDAMENTO_SOLICITADO',
                propostaReagendamento: texto,
                propostaPendente: {
                  autor: 'CLINICA',
                  novaData,
                  novaHora,
                  motivo,
                  criadaEm: tsBr,
                },
                ultimaInteracaoAutor: 'CLINICA',
                ultimaInteracaoEm: tsBr,
                ultimaRespostaClinicaEm: nowIso,
                comunicacaoAgendamento: [
                  ...(j.comunicacaoAgendamento || []),
                  {
                    id: `MSG-${Date.now()}-${affectedCount}`,
                    ts: tsBr,
                    autor: 'CLINICA',
                    tipo: 'PROPOSTA_CLINICA',
                    mensagem: `Proposta em lote: ${motivo}`,
                    dataSugerida: novaData,
                    horaSugerida: novaHora,
                  },
                ],
              };
            }
            return j;
          }),
        }),
        {
          evento: 'PROPOSTA_LOTE_CLINICA',
          detalhe: `CNES ${cleanCnes} propôs nova data (${novaData}) para ${affectedCount} paciente(s)`,
        }
      );
    } else if (action === 'ACCEPT_COUNTER') {
      const jId = normalizeProtocolServer(req.body?.journeyId);
      const target = runtimeStore.state.jornadas.find(
        (j) => normalizeProtocolServer(j.id) === jId && normalizeCnesServer(j.cnes) === cleanCnes
      );
      if (!target || !target.propostaPendente) {
        return res.status(404).json({
          ok: false,
          error: 'Contraproposta CIMES não encontrada para este protocolo.',
        });
      }
      const prop = target.propostaPendente;
      affectedCount = 1;
      commitRuntimeMutation(
        (prev) => ({
          ...prev,
          jornadas: prev.jornadas.map((j) =>
            normalizeProtocolServer(j.id) === jId
              ? {
                  ...j,
                  dataAgendada: prop.novaData,
                  horaAgendada: prop.novaHora,
                  statusClinica: 'ACEITO',
                  propostaReagendamento: '',
                  propostaPendente: null,
                  ultimaInteracaoAutor: 'CLINICA',
                  ultimaInteracaoEm: tsBr,
                  ultimaRespostaClinicaEm: nowIso,
                  historicoReagendamentos: [
                    ...(j.historicoReagendamentos || []),
                    {
                      ts: tsBr,
                      detalhe: `Clínica aceitou contraproposta da Central CIMES: ${prop.novaData} às ${prop.novaHora}`,
                    },
                  ],
                  comunicacaoAgendamento: [
                    ...(j.comunicacaoAgendamento || []),
                    {
                      id: `MSG-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                      ts: tsBr,
                      autor: 'CLINICA',
                      tipo: 'CONFIRMACAO',
                      mensagem: `Clínica aceitou a contraproposta CIMES para ${prop.novaData} às ${prop.novaHora}.`,
                      dataSugerida: prop.novaData,
                      horaSugerida: prop.novaHora,
                    },
                  ],
                }
              : j
          ),
        }),
        {
          evento: 'CLINICA_ACEITOU_CONTRAPROPOSTA_CIMES',
          detalhe: `Protocolo ${target.id} confirmado pela clínica para ${prop.novaData} às ${prop.novaHora}`,
        }
      );
    } else if (action === 'SEND_MESSAGE') {
      const jId = normalizeProtocolServer(req.body?.journeyId);
      const message = sanitizeText(req.body?.message, 500);
      if (!message) {
        return res.status(400).json({ ok: false, error: 'Mensagem vazia.' });
      }
      const target = runtimeStore.state.jornadas.find(
        (j) => normalizeProtocolServer(j.id) === jId && normalizeCnesServer(j.cnes) === cleanCnes
      );
      if (!target) {
        return res.status(404).json({ ok: false, error: 'Protocolo não pertence a este CNES.' });
      }
      affectedCount = 1;
      commitRuntimeMutation(
        (prev) => ({
          ...prev,
          jornadas: prev.jornadas.map((j) =>
            normalizeProtocolServer(j.id) === jId
              ? {
                  ...j,
                  ultimaInteracaoAutor: 'CLINICA',
                  ultimaInteracaoEm: tsBr,
                  ultimaRespostaClinicaEm: nowIso,
                  comunicacaoAgendamento: [
                    ...(j.comunicacaoAgendamento || []),
                    {
                      id: `MSG-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                      ts: tsBr,
                      autor: 'CLINICA',
                      tipo: 'MENSAGEM',
                      mensagem: message,
                    },
                  ],
                }
              : j
          ),
        }),
        {
          evento: 'MENSAGEM_CLINICA_PARA_CIMES',
          detalhe: `Protocolo ${target.id} (CNES ${cleanCnes}): ${message}`,
        }
      );
    } else if (action === 'LAUDO_UPLOADED') {
      const jId = normalizeProtocolServer(req.body?.journeyId);
      const fileName = sanitizeText(req.body?.fileName, 200) || `LAUDO_${jId}.pdf`;
      const driveUrl = sanitizeText(req.body?.driveUrl, 400);
      const target = runtimeStore.state.jornadas.find(
        (j) => normalizeProtocolServer(j.id) === jId && normalizeCnesServer(j.cnes) === cleanCnes
      );
      if (!target) {
        return res.status(404).json({ ok: false, error: 'Protocolo não pertence a este CNES.' });
      }
      affectedCount = 1;
      commitRuntimeMutation(
        (prev) => ({
          ...prev,
          jornadas: prev.jornadas.map((j) =>
            normalizeProtocolServer(j.id) === jId
              ? {
                  ...j,
                  laudoEntregue: true,
                  laudoData: new Date().toISOString().slice(0, 10),
                  laudoFileName: fileName,
                  laudoDriveUrl: driveUrl || j.laudoDriveUrl,
                  ultimaRespostaClinicaEm: nowIso,
                }
              : j
          ),
        }),
        {
          evento: 'LAUDO_CLINICO_PROTOCOLADO',
          detalhe: `Laudo ${fileName} protocolado via Portal da Clínica para ${target.id}`,
        }
      );
    } else if (action === 'UPDATE_PROFILE') {
      const updates = req.body?.updates as Record<string, unknown> | undefined;
      if (!updates || typeof updates !== 'object') {
        return res.status(400).json({ ok: false, error: 'Dados de cadastro inválidos.' });
      }
      const nextWhats = sanitizeText(updates.whatsapp, 30).replace(/\D/g, '');
      const nextCap = Math.max(1, Math.min(9999, Number(updates.capacidade) || prestador.capacidade || 30));
      const rawSlots =
        typeof updates.slotsLivres === 'number' && Number.isFinite(updates.slotsLivres)
          ? Math.max(0, Math.min(nextCap, Math.floor(updates.slotsLivres)))
          : Math.min(nextCap, prestador.slotsLivres ?? nextCap);

      affectedCount = 1;
      commitRuntimeMutation(
        (prev) => ({
          ...prev,
          prestadores: prev.prestadores.map((p) =>
            normalizeCnesServer(p.cnes) === cleanCnes
              ? {
                  ...p,
                  nome: sanitizeText(updates.nome, 140) || p.nome,
                  municipio: sanitizeText(updates.municipio, 80) || p.municipio,
                  tipoNome: sanitizeText(updates.tipoNome, 100) || p.tipoNome,
                  cnpj: sanitizeText(updates.cnpj, 30) || p.cnpj,
                  whatsapp: nextWhats || p.whatsapp,
                  email: sanitizeText(updates.email, 120),
                  responsavelLegal: sanitizeText(updates.responsavelLegal, 120),
                  numeroContrato: sanitizeText(updates.numeroContrato, 60),
                  capacidade: nextCap,
                  slotsLivres: rawSlots,
                  horarioInicio: HHMM_RE.test(String(updates.horarioInicio || ''))
                    ? String(updates.horarioInicio)
                    : p.horarioInicio || '07:00',
                  horarioFim: HHMM_RE.test(String(updates.horarioFim || ''))
                    ? String(updates.horarioFim)
                    : p.horarioFim || '18:00',
                  status:
                    updates.status === 'CREDENCIADO' ||
                    updates.status === 'AGUARDANDO_JURIDICO' ||
                    updates.status === 'BLOQUEADO_ANTI_GLOSA'
                      ? updates.status
                      : p.status,
                }
              : p
          ),
        }),
        {
          evento: 'CADASTRO_CNES_ATUALIZADO',
          detalhe: `CNES ${cleanCnes} atualizado via Portal da Clínica (WhatsApp/Dados)`,
        }
      );
    } else {
      return res.status(400).json({ ok: false, error: 'Ação da clínica não reconhecida.' });
    }

    const updatedPrest = runtimeStore.state.prestadores.find(
      (p) => normalizeCnesServer(p.cnes) === cleanCnes
    );
    const updatedJornadas = runtimeStore.state.jornadas
      .filter((j) => normalizeCnesServer(j.cnes) === cleanCnes)
      .map(sanitizeJourneyForClinicPortal);
    return res.json({
      ok: true,
      version: runtimeStore.version,
      updatedAt: runtimeStore.updatedAt,
      affectedCount,
      prestador: updatedPrest,
      jornadas: updatedJornadas,
    });
  });

  // 1. Safe runtime Maps API key config endpoint for @vis.gl/react-google-maps
  app.get('/api/maps-config', (_req: Request, res: Response) => {
    const apiKey = getMapsApiKey();
    res.json({ apiKey });
  });

  // 2. Server-side Geocoding proxy (avoids browser CORS issues with Maps Web Services)
  app.post('/api/maps/geocode', requireOperatorAuth, async (req: Request, res: Response) => {
    try {
      const rawAddress = typeof req.body?.address === 'string' ? req.body.address.trim() : '';
      if (!rawAddress || rawAddress.length > 240) {
        return res.status(400).json({ error: 'Endereço inválido para geocodificação.' });
      }

      const apiKey = getMapsApiKey();
      if (!apiKey) {
        return res.status(503).json({ error: 'Chave do Google Maps não configurada no servidor.' });
      }

      const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
      url.searchParams.set('address', rawAddress);
      url.searchParams.set('region', 'br');
      url.searchParams.set('language', 'pt-BR');
      url.searchParams.set('key', apiKey);

      const upstream = await fetch(url.toString());
      if (upstream.status === 429) {
        return res.status(429).json({ error: 'OVER_QUERY_LIMIT' });
      }

      const data = (await upstream.json()) as {
        status?: string;
        error_message?: string;
        results?: Array<{
          formatted_address?: string;
          geometry?: { location?: { lat: number; lng: number } };
        }>;
      };

      if (
        data.status === 'OVER_QUERY_LIMIT' ||
        data.status === 'OVER_DAILY_LIMIT' ||
        (data.error_message && /quota|limit|exhausted/i.test(data.error_message))
      ) {
        return res.status(429).json({ error: 'OVER_QUERY_LIMIT' });
      }

      if (data.status !== 'OK' || !data.results || data.results.length === 0) {
        return res.status(404).json({
          error: data.error_message || `Geocodificação sem resultado (${data.status || 'UNKNOWN'}).`,
        });
      }

      const first = data.results[0];
      const loc = first.geometry?.location;
      if (!loc || typeof loc.lat !== 'number' || typeof loc.lng !== 'number') {
        return res.status(404).json({ error: 'Coordenadas não retornadas pela API.' });
      }

      return res.json({
        lat: loc.lat,
        lng: loc.lng,
        formattedAddress: first.formatted_address || rawAddress,
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Erro interno ao geocodificar endereço.',
      });
    }
  });

  // 3. Server-side Google Maps Grounding with gemini-4-hydrogen
  app.post('/api/maps/grounding', requireOperatorAuth, async (req: Request, res: Response) => {
    try {
      const rawQuery = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
      const municipio =
        typeof req.body?.municipio === 'string' ? req.body.municipio.trim().slice(0, 80) : 'Salinas';

      if (!rawQuery || rawQuery.length > 400) {
        return res.status(400).json({ error: 'Informe uma consulta geográfica válida (até 400 caracteres).' });
      }

      const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
      if (!geminiKey) {
        return res.status(503).json({
          error: 'GEMINI_API_KEY não configurada no servidor para Grounding com Google Maps.',
        });
      }

      const lat = typeof req.body?.lat === 'number' && Number.isFinite(req.body.lat) ? req.body.lat : null;
      const lng = typeof req.body?.lng === 'number' && Number.isFinite(req.body.lng) ? req.body.lng : null;

      const ai = new GoogleGenAI({
        apiKey: geminiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const prompt =
        `Você apoia a Central de Regulação e Logística TFD do Consórcio Intermunicipal de Saúde CIMES (Norte de Minas Gerais, referência em ${municipio}/MG). ` +
        `Responda em português brasileiro de forma objetiva, prática e verificável usando dados reais do Google Maps. ` +
        `Consulta: ${rawQuery}`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          tools: [{ googleMaps: {} }],
          ...(lat !== null && lng !== null
            ? {
                toolConfig: {
                  retrievalConfig: {
                    latLng: {
                      latitude: lat,
                      longitude: lng,
                    },
                  },
                },
              }
            : {}),
        },
      });

      const text = response.text || '';
      const rawChunks =
        response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];

      const sources: GroundingSource[] = [];
      const seenUris = new Set<string>();

      for (const chunk of rawChunks as Array<{
        maps?: {
          uri?: string;
          title?: string;
          placeId?: string;
          placeAnswerSources?: {
            reviewSnippets?: Array<{
              uri?: string;
              title?: string;
              reviewText?: string;
            }>;
          };
        };
      }>) {
        const m = chunk?.maps;
        if (!m?.uri) continue;
        if (seenUris.has(m.uri)) continue;
        seenUris.add(m.uri);

        const snippets = (m.placeAnswerSources?.reviewSnippets || [])
          .map((s) => s.reviewText || s.title || '')
          .filter(Boolean)
          .slice(0, 2);

        sources.push({
          title: m.title || 'Ver local no Google Maps',
          uri: m.uri,
          placeId: m.placeId,
          snippets,
        });
      }

      return res.json({
        text,
        sources,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Erro ao consultar Google Maps Grounding.';
      if (/429|quota|RESOURCE_EXHAUSTED|OVER_QUERY_LIMIT/i.test(msg)) {
        return res.status(429).json({ error: 'Cota excedida ao consultar o Google Maps Grounding.' });
      }
      return res.status(500).json({ error: msg });
    }
  });

  // 4. Server-side AI Smart Patient Reminder (Zero CID / LGPD Minimized) using gemini-4-hydrogen
  app.post('/api/ai/smart-patient-reminder', requireOperatorAuth, requireWriteRole, async (req: Request, res: Response) => {
    try {
      const body = req.body || {};
      const protocolId = normalizeProtocolServer(body.protocolId);
      const firstName = sanitizeText(body.firstName, 40).split(/\s+/)[0] || '';
      const municipio = sanitizeText(body.municipio, 80) || 'Salinas';
      const clinicName = sanitizeText(body.clinicName, 120) || 'Clínica Credenciada CIMES';
      const clinicAddress = sanitizeText(body.clinicAddress, 160);
      const clinicHours = sanitizeText(body.clinicHours, 40) || '07:00 às 18:00';
      const currentDate =
        typeof body.currentDate === 'string' && ISO_DATE_RE.test(body.currentDate)
          ? body.currentDate
          : '';
      const currentTime =
        typeof body.currentTime === 'string' && HHMM_RE.test(body.currentTime)
          ? body.currentTime
          : '08:00';
      const daysRemainingSla = Number.isFinite(Number(body.daysRemainingSla))
        ? Math.max(0, Math.round(Number(body.daysRemainingSla)))
        : 15;
      const absenceRiskLevel = ['ALTO', 'MODERADO', 'BAIXO'].includes(String(body.absenceRiskLevel))
        ? String(body.absenceRiskLevel)
        : 'MODERADO';
      const detectedPatterns: string[] = Array.isArray(body.detectedPatterns)
        ? body.detectedPatterns
            .map((p: unknown) => sanitizeText(p, 140))
            .filter(Boolean)
            .slice(0, 8)
        : [];
      const magicLink = sanitizeText(body.magicLink, 400);

      interface RawCandidateSlot {
        date?: unknown;
        time?: unknown;
        dayLabel?: unknown;
        periodLabel?: unknown;
        clinicOccupancyCount?: unknown;
      }

      const rawSlots: RawCandidateSlot[] = Array.isArray(body.candidateSlots)
        ? body.candidateSlots
        : [];

      const candidateSlots = rawSlots
        .map((s) => ({
          date: typeof s?.date === 'string' && ISO_DATE_RE.test(s.date) ? s.date : '',
          time: typeof s?.time === 'string' && HHMM_RE.test(s.time) ? s.time : '',
          dayLabel: sanitizeText(s?.dayLabel, 40),
          periodLabel: sanitizeText(s?.periodLabel, 20),
          clinicOccupancyCount: Number.isFinite(Number(s?.clinicOccupancyCount))
            ? Math.max(0, Math.round(Number(s?.clinicOccupancyCount)))
            : 0,
        }))
        .filter((s) => Boolean(s.date && s.time))
        .slice(0, 6);

      if (!protocolId || !firstName || candidateSlots.length === 0) {
        return res.status(400).json({
          error:
            'Parâmetros obrigatórios ausentes: informe protocolId, firstName e ao menos um horário disponível na janela da clínica.',
        });
      }

      const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
      if (!geminiKey) {
        return res.status(503).json({
          error:
            'GEMINI_API_KEY não configurada no servidor para geração do Lembrete Inteligente via IA.',
        });
      }

      const ai = new GoogleGenAI({
        apiKey: geminiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const slotsSummary = candidateSlots
        .map(
          (s, idx) =>
            `${idx + 1}. Data ${s.date} (${s.dayLabel || s.date}) às ${s.time} (${s.periodLabel || 'Horário Comercial'}) — ocupação atual da clínica neste dia: ${s.clinicOccupancyCount} paciente(s)`
        )
        .join('\n');

      const patternsSummary =
        detectedPatterns.length > 0
          ? detectedPatterns.map((p) => `- ${p}`).join('\n')
          : '- Sem faltas anteriores registradas; lembrete preventivo padrão.';

      const userPrompt = [
        `Analise o risco de ausência do paciente e gere um Lembrete Inteligente para WhatsApp (Consórcio CIMES — Salinas/MG).`,
        ``,
        `DADOS MINIMIZADOS (LGPD / ZERO CID):`,
        `- Primeiro nome do paciente: ${firstName}`,
        `- Protocolo: ${protocolId}`,
        `- Município de residência: ${municipio}/MG`,
        `- Unidade de atendimento: ${clinicName}${clinicAddress ? ` (${clinicAddress})` : ''}`,
        `- Janela de funcionamento da clínica: ${clinicHours}`,
        `- Agendamento atual: ${currentDate || 'não definido'} às ${currentTime}`,
        `- Prazo restante da oferta SUS (SLA): ${daysRemainingSla} dia(s)`,
        `- Nível de risco de ausência calculado: ${absenceRiskLevel}`,
        ``,
        `PADRÕES DE AUSÊNCIA / ABSENTEÍSMO IDENTIFICADOS:`,
        patternsSummary,
        ``,
        `HORÁRIOS VERIFICADOS E LIVRES DENTRO DA JANELA DA CLÍNICA (ESCOLHA EXATAMENTE UM):`,
        slotsSummary,
        ``,
        `LINK MÁGICO DE CONFIRMAÇÃO / REAGENDAMENTO:`,
        magicLink || '(portal do beneficiário SUS CIMES)',
        ``,
        `REGRAS OBRIGATÓRIAS:`,
        `1. Escolha EXATAMENTE uma combinação (suggestedDate no formato YYYY-MM-DD e suggestedTime no formato HH:mm) da lista de horários verificados acima, priorizando compatibilidade com transporte municipal/TFD e menor ocupação.`,
        `2. Em absenceAnalysis (máx. 2 frases curtas em português), resuma os sinais de risco de ausência detectados.`,
        `3. Em slotRationale (máx. 2 frases curtas), explique por que a data/hora sugerida dentro da janela ${clinicHours} reduz a chance de falta.`,
        `4. Em whatsappMessage, escreva uma mensagem acolhedora, clara e objetiva em português brasileiro para o paciente ${firstName}, citando o protocolo ${protocolId}, o agendamento atual, oferecendo a opção de reagendamento sugerida (formatada em DD/MM/AAAA às HH:mm) caso tenha dificuldade com o horário ou transporte TFD, e incluindo o link mágico acima.`,
        `5. POLÍTICA ZERO CID ESTRITA: NUNCA mencione CID, CID-10, câncer, neoplasia, tumor, carcinoma, oncologia, diagnóstico, CNS, CPF ou sobrenome completo. Use apenas "atendimento especializado pelo SUS".`,
      ].join('\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: userPrompt,
        config: {
          systemInstruction:
            'Você é um especialista em regulação humanizada do SUS (Consórcio Intermunicipal de Saúde CIMES — Minas Gerais). Cumpra rigorosamente a LGPD e a Política Zero CID: nunca mencione doenças, diagnósticos, CID-10, CNS ou CPF. Retorne exclusivamente JSON válido conforme o schema.',
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.LOW,
          },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              absenceAnalysis: {
                type: Type.STRING,
                description:
                  'Resumo conciso (1-2 frases) dos padrões de risco de ausência identificados.',
              },
              suggestedDate: {
                type: Type.STRING,
                description: 'Data sugerida no formato YYYY-MM-DD pertencente à lista fornecida.',
              },
              suggestedTime: {
                type: Type.STRING,
                description: 'Horário sugerido no formato HH:mm pertencente à lista fornecida.',
              },
              slotRationale: {
                type: Type.STRING,
                description:
                  'Justificativa breve (1-2 frases) do porquê este horário dentro da janela da clínica reduz o risco de ausência.',
              },
              whatsappMessage: {
                type: Type.STRING,
                description:
                  'Mensagem pronta para WhatsApp ao paciente, acolhedora, Zero CID, contendo a sugestão de reagendamento e o link mágico.',
              },
            },
            required: [
              'absenceAnalysis',
              'suggestedDate',
              'suggestedTime',
              'slotRationale',
              'whatsappMessage',
            ],
          },
        },
      });

      const rawText = (response.text || '').trim();
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(rawText);
      } catch {
        return res.status(502).json({
          error: 'A resposta da IA não veio em JSON válido. Tente gerar novamente.',
        });
      }

      const rawDate = sanitizeText(parsed.suggestedDate, 10);
      const rawTime = sanitizeText(parsed.suggestedTime, 5);
      const matchedSlot =
        candidateSlots.find((s) => s.date === rawDate && s.time === rawTime) ||
        candidateSlots.find((s) => s.date === rawDate) ||
        candidateSlots[0];

      const forbiddenCidRe =
        /\bCID(?:-?10)?\b|C[aâ]ncer|Neoplasia|Carcinoma|Tumor|Oncologia|\bC\d{2}\b/gi;

      let cleanWhatsappMessage = String(parsed.whatsappMessage || '').trim();
      if (forbiddenCidRe.test(cleanWhatsappMessage)) {
        cleanWhatsappMessage = cleanWhatsappMessage.replace(
          forbiddenCidRe,
          'atendimento especializado SUS'
        );
      }
      if (!cleanWhatsappMessage) {
        return res.status(502).json({
          error: 'A IA retornou uma mensagem vazia. Tente novamente.',
        });
      }

      const cleanAnalysis = sanitizeText(parsed.absenceAnalysis, 420).replace(
        forbiddenCidRe,
        'atendimento especializado SUS'
      );
      const cleanRationale = sanitizeText(parsed.slotRationale, 420).replace(
        forbiddenCidRe,
        'atendimento especializado SUS'
      );

      return res.json({
        ok: true,
        result: {
          absenceAnalysis:
            cleanAnalysis ||
            'Padrão de ausência avaliado com base no histórico de confirmações e logística municipal.',
          suggestedDate: matchedSlot.date,
          suggestedTime: matchedSlot.time,
          slotRationale:
            cleanRationale ||
            `Horário livre dentro da janela de atendimento da clínica (${clinicHours}) e dentro do prazo da oferta.`,
          whatsappMessage: cleanWhatsappMessage,
        },
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Erro ao gerar Lembrete Inteligente via IA.';
      if (/429|quota|RESOURCE_EXHAUSTED/i.test(msg)) {
        return res.status(429).json({
          error: 'Limite de requisições da IA atingido temporariamente. Aguarde alguns instantes e tente novamente.',
        });
      }
      if (/403|PERMISSION_DENIED|API key/i.test(msg)) {
        return res.status(403).json({
          error: 'Chave da API Gemini sem permissão ou inválida no servidor.',
        });
      }
      return res.status(500).json({ error: msg });
    }
  });

  /**
   * POST /api/ai/cnes-allocation
   * Uses Gemini (gemini-4-hydrogen) server-side to recommend the best CNES provider
   * for a patient journey based on occupancy/free slots, average report delivery time,
   * and geographic proximity (strictly LGPD-minimized, Zero CID).
   */
  app.post('/api/ai/cnes-allocation', requireOperatorAuth, requireWriteRole, async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const rawTarget = (body.target || {}) as Record<string, unknown>;
      const targetId = sanitizeText(rawTarget.id, 40);
      const targetSource = sanitizeText(rawTarget.source, 30);
      const targetMunicipio = sanitizeText(rawTarget.municipio, 80);
      const targetOciArea = sanitizeText(rawTarget.ociArea, 60) || 'Especializada';
      const targetPrioridade = sanitizeText(rawTarget.prioridade, 20) || 'MEDIA';
      const targetCurrentCnes = sanitizeText(rawTarget.currentCnes, 14);
      const targetDays = Number.isFinite(Number(rawTarget.diasEsperaOuRestantes))
        ? Math.max(0, Math.round(Number(rawTarget.diasEsperaOuRestantes)))
        : 0;

      const rawCandidates = Array.isArray(body.candidates) ? body.candidates : [];
      const candidates = rawCandidates
        .map((c: Record<string, unknown>) => ({
          cnes: sanitizeText(c?.cnes, 14),
          nome: sanitizeText(c?.nome, 140),
          municipio: sanitizeText(c?.municipio, 80),
          capacidade: Math.max(1, Math.round(Number(c?.capacidade) || 30)),
          slotsLivres: Math.max(0, Math.round(Number(c?.slotsLivres) || 0)),
          ocupacaoPct: Math.min(100, Math.max(0, Math.round(Number(c?.ocupacaoPct) || 0))),
          wipAberto: Math.max(0, Math.round(Number(c?.wipAberto) || 0)),
          avgLaudoDays: Math.max(0, Number(Number(c?.avgLaudoDays || 0).toFixed(1))),
          laudoSampleCount: Math.max(0, Math.round(Number(c?.laudoSampleCount) || 0)),
          distanceKm: Math.max(0, Math.round(Number(c?.distanceKm) || 0)),
          estimatedWaitDays: Math.max(1, Math.round(Number(c?.estimatedWaitDays) || 1)),
          compositeScore: Math.min(100, Math.max(0, Math.round(Number(c?.compositeScore) || 0))),
        }))
        .filter((c) => Boolean(c.cnes && c.nome && c.slotsLivres > 0))
        .slice(0, 12);

      if (!targetId || !targetMunicipio || candidates.length === 0) {
        return res.status(400).json({
          error:
            'Parâmetros obrigatórios ausentes: informe os dados da jornada/fila e ao menos um prestador CNES credenciado com vagas livres.',
        });
      }

      const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
      if (!geminiKey) {
        return res.status(503).json({
          error:
            'GEMINI_API_KEY não configurada no servidor para a sugestão inteligente de alocação CNES.',
        });
      }

      const ai = new GoogleGenAI({
        apiKey: geminiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const candidatesBlock = candidates
        .map(
          (c, idx) =>
            `${idx + 1}. CNES ${c.cnes} — ${c.nome} (${c.municipio}/MG)\n` +
            `   • Slots livres: ${c.slotsLivres}/${c.capacidade} (Ocupação: ${c.ocupacaoPct}% · WIP aberto: ${c.wipAberto} jornadas)\n` +
            `   • Tempo médio de entrega de laudo: ${c.avgLaudoDays} dia(s) (${c.laudoSampleCount} laudo(s) histórico(s))\n` +
            `   • Distância geográfica do paciente: ${c.distanceKm} km\n` +
            `   • Espera estimada: ${c.estimatedWaitDays} dia(s) · Índice técnico: ${c.compositeScore}/100`
        )
        .join('\n');

      const prompt = [
        `Atue como especialista em regulação assistencial e pesquisa operacional do Consórcio Intermunicipal de Saúde CIMES (Norte de Minas / Alto Rio Pardo).`,
        `Objetivo: recomendar o MELHOR prestador CNES elegível para minimizar o tempo total de espera do paciente (agendamento + entrega do laudo) e otimizar o deslocamento TFD.`,
        ``,
        `DEMANDA DO USUÁRIO (DADOS MINIMIZADOS LGPD):`,
        `- Identificador: ${targetId} (${targetSource === 'FILA_MUNICIPAL' ? 'Fila Municipal APS aguardando alocação' : 'Jornada aberta na esteira'})`,
        `- Município de residência do paciente: ${targetMunicipio}/MG`,
        `- Área / Prioridade clínica: ${targetOciArea} · Prioridade ${targetPrioridade}`,
        `- ${targetSource === 'FILA_MUNICIPAL' ? 'Tempo na fila' : 'Prazo restante SLA'}: ${targetDays} dia(s)`,
        targetCurrentCnes ? `- Prestador atualmente alocado: CNES ${targetCurrentCnes}` : `- Prestador atual: ainda não alocado`,
        ``,
        `PRESTADORES CNES ELEGÍVEIS (CREDENCIADOS COM VAGAS LIVRES):`,
        candidatesBlock,
        ``,
        `INSTRUÇÕES OBRIGATÓRIAS:`,
        `1. Escolha EXATAMENTE UM recommendedCnes presente na lista acima que ofereça o melhor equilíbrio entre slots livres (menor ocupação), menor tempo médio de entrega de laudo e menor distância geográfica para o paciente de ${targetMunicipio}.`,
        `2. Calcule estimatedWaitReductionDays (inteiro >= 0) representando a economia estimada de dias de espera frente à pior alternativa ou ao prestador atual.`,
        `3. Em executiveSummary (máx. 2 frases em português), apresente a recomendação direta explicando o ganho prático para o paciente.`,
        `4. Em occupancyFactor, laudoSpeedFactor e proximityFactor (1 frase objetiva cada), cite os números reais da tabela acima para justificar cada critério.`,
        `5. Se houver mais de 1 candidato, indique o 2º melhor em alternativeCnes e uma nota curta em alternativeNote.`,
      ].join('\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction:
            'Você é um motor de regulação inteligente do SUS (CIMES Minas Gerais). Analise apenas os dados objetivos fornecidos (slots livres, tempo médio de laudo e distância geográfica em km). Retorne exclusivamente JSON válido conforme o schema, em português brasileiro claro e conciso.',
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.LOW,
          },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              recommendedCnes: {
                type: Type.STRING,
                description: 'Código CNES de 7 dígitos do prestador recomendado (da lista fornecida).',
              },
              estimatedWaitReductionDays: {
                type: Type.INTEGER,
                description: 'Redução estimada em dias de espera (>= 0).',
              },
              executiveSummary: {
                type: Type.STRING,
                description: 'Resumo executivo de 1-2 frases explicando a escolha.',
              },
              occupancyFactor: {
                type: Type.STRING,
                description: 'Análise concisa (1 frase) da ocupação e slots livres.',
              },
              laudoSpeedFactor: {
                type: Type.STRING,
                description: 'Análise concisa (1 frase) do tempo médio de entrega de laudo.',
              },
              proximityFactor: {
                type: Type.STRING,
                description: 'Análise concisa (1 frase) da proximidade geográfica / TFD.',
              },
              alternativeCnes: {
                type: Type.STRING,
                description: 'CNES da 2ª melhor opção, se existir.',
              },
              alternativeNote: {
                type: Type.STRING,
                description: 'Breve observação sobre a 2ª opção.',
              },
            },
            required: [
              'recommendedCnes',
              'estimatedWaitReductionDays',
              'executiveSummary',
              'occupancyFactor',
              'laudoSpeedFactor',
              'proximityFactor',
            ],
          },
        },
      });

      const rawText = (response.text || '').trim();
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(rawText);
      } catch {
        return res.status(502).json({
          error: 'A resposta da IA não veio em JSON válido. Tente novamente.',
        });
      }

      const rawRecCnes = sanitizeText(parsed.recommendedCnes, 14).replace(/\D/g, '').padStart(7, '0');
      const matchedRec =
        candidates.find((c) => c.cnes.replace(/\D/g, '').padStart(7, '0') === rawRecCnes) ||
        candidates[0];

      const rawAltCnes = sanitizeText(parsed.alternativeCnes, 14).replace(/\D/g, '').padStart(7, '0');
      const matchedAlt =
        candidates.find(
          (c) =>
            c.cnes.replace(/\D/g, '').padStart(7, '0') === rawAltCnes &&
            c.cnes !== matchedRec.cnes
        ) || candidates.find((c) => c.cnes !== matchedRec.cnes);

      const estReduction = Number.isFinite(Number(parsed.estimatedWaitReductionDays))
        ? Math.max(0, Math.min(45, Math.round(Number(parsed.estimatedWaitReductionDays))))
        : 0;

      return res.json({
        ok: true,
        recommendation: {
          recommendedCnes: matchedRec.cnes,
          recommendedProviderName: matchedRec.nome,
          estimatedWaitReductionDays: estReduction,
          executiveSummary:
            sanitizeText(parsed.executiveSummary, 420) ||
            `${matchedRec.nome} oferece a melhor combinação de vagas livres (${matchedRec.slotsLivres}), agilidade de laudo (${matchedRec.avgLaudoDays}d) e proximidade (${matchedRec.distanceKm} km).`,
          occupancyFactor:
            sanitizeText(parsed.occupancyFactor, 260) ||
            `${matchedRec.slotsLivres}/${matchedRec.capacidade} vagas livres (${matchedRec.ocupacaoPct}% de ocupação).`,
          laudoSpeedFactor:
            sanitizeText(parsed.laudoSpeedFactor, 260) ||
            `Tempo médio de entrega de laudo de ${matchedRec.avgLaudoDays} dia(s).`,
          proximityFactor:
            sanitizeText(parsed.proximityFactor, 260) ||
            `Distância estimada de ${matchedRec.distanceKm} km a partir de ${targetMunicipio}/MG.`,
          alternativeCnes: matchedAlt?.cnes,
          alternativeNote:
            sanitizeText(parsed.alternativeNote, 240) ||
            (matchedAlt
              ? `2ª opção: ${matchedAlt.nome} (${matchedAlt.slotsLivres} vagas · ${matchedAlt.distanceKm} km).`
              : undefined),
          modelUsed: 'gemini-4-hydrogen',
          generatedAt: new Date().toLocaleTimeString('pt-BR'),
        },
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Erro ao gerar sugestão de alocação CNES via IA.';
      if (/429|quota|RESOURCE_EXHAUSTED/i.test(msg)) {
        return res.status(429).json({
          error:
            'Limite de requisições da IA atingido temporariamente. Aguarde alguns instantes e tente novamente.',
        });
      }
      if (/403|PERMISSION_DENIED|API key/i.test(msg)) {
        return res.status(403).json({
          error: 'Chave da API Gemini sem permissão ou inválida no servidor.',
        });
      }
      return res.status(500).json({ error: msg });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CIMES Conecta 360 server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
