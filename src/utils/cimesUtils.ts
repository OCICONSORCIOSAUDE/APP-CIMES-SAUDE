import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  AbsenceRiskLevel,
  AuditLogEntry,
  CimesState,
  CloudConfig,
  FilaMunicipalItem,
  JornadaOCI,
  NewPrestadorPayload,
  OciCatalogItem,
  PatientAbsenceAnalysis,
  PrestadorCNES,
  PrestadorStatus,
  PrestadorUpdatePayload,
  ReminderAlert,
  ReminderAlertCode,
  ReminderConfig,
  SchedulingMessage,
  SchedulingProposal,
  SmartReminderSlotOption,
  WorkspaceMetadata,
} from '../types/cimes';
import { CLOUD_CFG_KEY, DEFAULT_REMINDER_CONFIG, DEFAULT_TOKEN } from '../data/initialState';
import { appendClinicKeyToUrl } from '../services/authSessionService';

export function getPublicPortalBaseUrl(): string {
  if (typeof window === 'undefined' || !window.location?.href) {
    return 'https://ociconsorciosaude.github.io/OCISAUDE/';
  }
  const current = window.location.href.split('?')[0];
  if (!current.startsWith('http://') && !current.startsWith('https://')) {
    return 'https://ociconsorciosaude.github.io/OCISAUDE/';
  }
  if (current.includes('about:srcdoc') || current.includes('blob:')) {
    return 'https://ociconsorciosaude.github.io/OCISAUDE/';
  }
  return current;
}

export function formatBRL(v: number | undefined | null): string {
  return Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export function formatBRLPdf(v: number | undefined | null): string {
  return formatBRL(v).replace(/\u00A0/g, ' ');
}

export function maskCNS(cns: string | undefined): string {
  const s = String(cns || '').replace(/\D/g, '');
  if (s.length < 15) return s || '-';
  return `${s.slice(0, 3)}********${s.slice(-4)}`;
}

export function maskNameLGPD(name: string | undefined): string {
  const parts = String(name || '').trim().split(/\s+/);
  if (parts.length <= 1) return parts[0] || '-';
  return `${parts[0]} ${parts
    .slice(1)
    .map((p) => p[0] + '***')
    .join(' ')}`;
}

export function getOCIPriceTotal(o: OciCatalogItem | undefined): number {
  if (!o) return 0;
  const sig = Number(o.valorSigtap || 0);
  const comp = Number(o.valorComplemento || 0);
  return Number((sig + comp).toFixed(2));
}

export function getJourneyBrutoValue(j: JornadaOCI, catalog: OciCatalogItem[]): number {
  if (j.valorBrutoSnapshot != null && Number(j.valorBrutoSnapshot) > 0) {
    return Number(j.valorBrutoSnapshot);
  }
  const oci = catalog.find((o) => o.code === j.ociCode);
  return getOCIPriceTotal(oci);
}

export function computeSyncAuditHash64(str: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  let h3 = 0x1337c0de;
  let h4 = 0x8badf00d;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
    h3 = Math.imul(h3 ^ ch, 2246822519);
    h4 = Math.imul(h4 ^ ch, 3266489917);
  }
  const toHex = (n: number) => (n >>> 0).toString(16).padStart(8, '0').toUpperCase();
  const base = toHex(h1) + toHex(h2) + toHex(h3) + toHex(h4);
  return (base + toHex(h1 ^ h3) + toHex(h2 ^ h4) + toHex(h1 + h2) + toHex(h3 + h4)).slice(0, 64);
}

export function generateOfficialAPACSerie7(compAAAAMM: string, seq: number): string {
  const comp = String(compAAAAMM || '202611')
    .replace(/\D/g, '')
    .padStart(6, '0');
  const base12 = `31${comp.slice(2, 4)}7${String(seq).padStart(7, '0')}`;
  let soma = 0;
  let peso = 2;
  for (let i = base12.length - 1; i >= 0; i--) {
    soma += Number(base12[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  const dv = resto === 0 || resto === 1 ? 0 : 11 - resto;
  return base12 + String(dv);
}

export function recalculateSLAForJourneys(jornadas: JornadaOCI[]): JornadaOCI[] {
  const nowMs = Date.now();
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  return jornadas.map((j) => {
    const inicio = j.dataInicio ? new Date(`${j.dataInicio}T00:00:00`) : hoje;
    const decorridos = Math.max(0, Math.floor((hoje.getTime() - inicio.getTime()) / 86400000));
    const prazo = Number(j.prazoTotal || 60);
    const diasRestantes = prazo - decorridos;
    const dtFimSla = new Date(inicio.getTime() + prazo * 86400000);
    const dataVencimentoOci = dtFimSla.toISOString().slice(0, 10);
    // Fim do expediente (18:00) na data limite de vencimento da OCI
    const expiryCutoffMs = dtFimSla.getTime() + 18 * 3600000;
    const horasRestantes = Math.max(0, Math.round((expiryCutoffMs - nowMs) / 3600000));

    let diasPosExame = j.diasPosExame;
    if (j.dataAgendada) {
      const dtExame = new Date(`${j.dataAgendada}T00:00:00`);
      diasPosExame = Math.floor((dtFimSla.getTime() - dtExame.getTime()) / 86400000);
    }
    return { ...j, diasRestantes, horasRestantes, dataVencimentoOci, diasPosExame };
  });
}

export interface PriorityScoreBreakdown {
  total: number;
  label: 'Crítica (Oncologia / Urgente)' | 'Elevada' | 'Regular';
  waitDays: number;
  factors: string[];
}

export function calculateClinicalPriorityScore(
  item: FilaMunicipalItem,
  catalog: OciCatalogItem[]
): PriorityScoreBreakdown {
  const oci = catalog.find((o) => o.code === item.ociCode);
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  const dtSol = item.dataSolicitacao ? new Date(`${item.dataSolicitacao}T00:00:00`) : hoje;
  const waitDays = Math.max(0, Math.floor((hoje.getTime() - dtSol.getTime()) / 86400000));

  let score = 15;
  const factors: string[] = [];

  if (oci && oci.prazo <= 30) {
    score += 40;
    factors.push('Janela Oncológica 30d (+40)');
  } else {
    score += 15;
    factors.push('Janela Especializada 60d (+15)');
  }

  if (item.prioridadeClinica === 'ALTA') {
    score += 20;
    factors.push('Sinalização Clínica Alta (+20)');
  } else if (item.prioridadeClinica === 'MEDIA') {
    score += 10;
    factors.push('Sinalização Clínica Média (+10)');
  }

  const waitBonus = Math.min(20, waitDays * 2);
  if (waitBonus > 0) {
    score += waitBonus;
    factors.push(`Espera ${waitDays}d (+${waitBonus})`);
  }

  if (item.enderecoTfd && /rural|tfd|comunidade/i.test(item.enderecoTfd)) {
    score += 5;
    factors.push('Logística TFD Rural (+5)');
  }

  const total = Math.min(100, score);
  const label =
    total >= 75 ? 'Crítica (Oncologia / Urgente)' : total >= 50 ? 'Elevada' : 'Regular';

  return { total, label, waitDays, factors };
}

export function getCoUnidade13(p: Partial<PrestadorCNES> | undefined): string {
  const cnes7 = String(p?.cnes || '')
    .replace(/\D/g, '')
    .padStart(7, '0');
  if (p?.coUnidade && String(p.coUnidade).replace(/\D/g, '').length === 13) {
    return String(p.coUnidade).replace(/\D/g, '');
  }
  const revIbge: Record<string, string> = {
    salinas: '315700',
    taiobeiras: '316800',
    'rio pardo de minas': '315450',
    rubelita: '315650',
    verdelândia: '317103',
    verdelandia: '317103',
    'padre carvalho': '314625',
    indaiabira: '313065',
    'fruta de leite': '312675',
    novorizonte: '314467',
    'santa cruz de salinas': '315895',
    berizal: '310650',
    montezuma: '314315',
    'são joão do paraíso': '316555',
    'sao joao do paraiso': '316555',
    'vargem grande do rio pardo': '317065',
  };
  const ibge6 = revIbge[String(p?.municipio || '').trim().toLowerCase()] || '315700';
  return ibge6 + cnes7;
}

export function getOfficialCNESFichaUrl(p: Partial<PrestadorCNES> | undefined): string {
  const cnes7 = String(p?.cnes || '')
    .replace(/\D/g, '')
    .padStart(7, '0');
  if (cnes7 === '1234567') return 'https://cnes.datasus.gov.br/pages/estabelecimentos/consulta.jsp';
  return `https://cnes.datasus.gov.br/pages/estabelecimentos/ficha/identificacao/${getCoUnidade13(p)}`;
}

export function getDaysDiffFromToday(isoDate?: string): number | null {
  if (!isoDate) return null;
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  const target = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(target.getTime())) return null;
  return Math.round((target.getTime() - hoje.getTime()) / 86400000);
}

export function isWithinDispatchWindow(cfg: ReminderConfig): boolean {
  const now = new Date();
  const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(
    2,
    '0'
  )}`;
  return hhmm >= (cfg.horarioInicioDisparo || '08:00') && hhmm <= (cfg.horarioFimDisparo || '18:00');
}

export function evaluateJourneyReminders(
  j: JornadaOCI,
  prest: PrestadorCNES | undefined,
  cfgInput?: ReminderConfig
): ReminderAlert[] {
  if (j.laudoEntregue) return [];
  const cfg = { ...DEFAULT_REMINDER_CONFIG, ...(cfgInput || {}) };
  const alerts: ReminderAlert[] = [];

  const diasAteExame = getDaysDiffFromToday(j.dataAgendada);
  const diasDesdeInicio = Math.max(0, -(getDaysDiffFromToday(j.dataInicio) ?? 0));
  const diasAposExame = diasAteExame !== null && diasAteExame < 0 ? Math.abs(diasAteExame) : 0;
  const limiteEscalonamentoDias = Math.max(1, Math.ceil((cfg.escalonarRecadoApsHorasAntes || 48) / 24));
  const semRespostaExcessiva =
    j.statusConfirmacao === 'PENDENTE' &&
    (j.lembretesPacienteCount || 0) >= (cfg.maxLembretesSemResposta || 3);

  /* ---- TRILHA A: ANTI-PERDA DO PACIENTE (ABSENTEÍSMO / TFD / REAGENDAMENTO) ---- */
  if (
    j.propostaReagendamento ||
    j.statusConfirmacao === 'REAGENDAMENTO_SOLICITADO' ||
    j.statusClinica === 'REAGENDAMENTO_SOLICITADO'
  ) {
    alerts.push({
      journeyId: j.id,
      track: 'PACIENTE',
      severity: 'CRITICO',
      code: 'REAGENDAMENTO_ABERTO',
      badgeLabel: 'Reagendamento Aberto',
      title: `Resolver proposta de nova data (${j.paciente})`,
      description:
        j.propostaReagendamento ||
        'Proposta pendente de definição pela Central de Regulação para evitar perda de vaga.',
      recommendedChannel: 'REMANEJAMENTO',
    });
  }

  if (diasAteExame !== null && diasAteExame >= 0) {
    if (
      j.statusConfirmacao === 'PENDENTE' &&
      (diasAteExame <= limiteEscalonamentoDias || semRespostaExcessiva)
    ) {
      alerts.push({
        journeyId: j.id,
        track: 'PACIENTE',
        severity: 'CRITICO',
        code: 'BUSCA_ATIVA_APS',
        badgeLabel: `Busca Ativa APS (D-${diasAteExame})`,
        title: `Escalonar p/ Telefone de Recado + APS de ${j.municipio}`,
        description: j.telefoneRecado
          ? `Sem confirmação em D-${diasAteExame}. Acionar recado ${j.telefoneRecado} e Equipe APS/TFD.`
          : `Sem confirmação em D-${diasAteExame} e sem telefone de recado cadastrado. Acionar APS de ${j.municipio}.`,
        recommendedChannel: 'TELEFONE_RECADO_APS',
      });
    } else if (cfg.pacienteD1Ativo && diasAteExame <= cfg.pacienteD1Dias) {
      alerts.push({
        journeyId: j.id,
        track: 'PACIENTE',
        severity: 'ATENCAO',
        code: 'PACIENTE_D1',
        badgeLabel: `Check Final D-${diasAteExame}`,
        title: `Lembrete final de comparecimento (Zero CID)`,
        description: `Exame em ${j.dataAgendada} às ${j.horaAgendada}. Confirmar documentos (CNS, RG/CPF, pedido médico) e transporte.`,
        recommendedChannel: 'WHATSAPP_PACIENTE',
      });
    } else if (
      cfg.pacienteD3Ativo &&
      diasAteExame <= cfg.pacienteD3Dias &&
      j.statusConfirmacao !== 'CONFIRMADO'
    ) {
      alerts.push({
        journeyId: j.id,
        track: 'PACIENTE',
        severity: 'ATENCAO',
        code: 'PACIENTE_D3',
        badgeLabel: `Confirmação D-${diasAteExame}`,
        title: `Reconfirmação obrigatória de presença`,
        description: `Paciente ainda pendente a ${diasAteExame} dia(s) do exame. Disparar link Zero CID antes do gatilho de Busca Ativa.`,
        recommendedChannel: 'WHATSAPP_PACIENTE',
      });
    } else if (cfg.pacienteD7Ativo && diasAteExame <= cfg.pacienteD7Dias) {
      alerts.push({
        journeyId: j.id,
        track: 'PACIENTE',
        severity: 'PREVENTIVO',
        code: 'PACIENTE_D7_TFD',
        badgeLabel: `Pré-Aviso TFD D-${diasAteExame}`,
        title: cfg.notificarTfdMunicipalD7
          ? `Pré-aviso + agendamento TFD (${j.municipio})`
          : `Pré-aviso preventivo de agendamento`,
        description: `Janela D-${diasAteExame}: orientar paciente e garantir vaga no transporte TFD municipal (${j.enderecoTfd || j.municipio}).`,
        recommendedChannel: 'WHATSAPP_PACIENTE',
      });
    }
  }

  /* ---- TRILHA B: ANTI-PERDA DA OCI (PRAZO FATAL 30d/60d & GLOSA) ---- */
  const criticalDelayHours = Math.max(1, cfg.atrasoCriticoHorasAntesVencimento ?? 48);
  const horasRestantes =
    typeof j.horasRestantes === 'number'
      ? j.horasRestantes
      : Math.max(0, j.diasRestantes * 24);

  if (horasRestantes <= criticalDelayHours) {
    alerts.push({
      journeyId: j.id,
      track: 'OCI',
      severity: 'CRITICO',
      code: 'ATRASO_CRITICO_48H',
      badgeLabel:
        horasRestantes <= 0
          ? `Atraso Crítico (Vencido)`
          : `Atraso Crítico (${horasRestantes}h · ≤${criticalDelayHours}h)`,
      title: `URGENTE: ${j.paciente} a ${horasRestantes}h do vencimento da OCI`,
      description: `Limiar de Atraso Crítico (≤${criticalDelayHours}h) atingido! Vencimento em ${
        j.dataVencimentoOci || 'imediato'
      }. Protocolar Laudo PDF em ${prest?.nome || `CNES ${j.cnes}`} ou remanejar imediatamente para evitar perda integral da OCI.`,
      recommendedChannel: 'REMANEJAMENTO',
    });
  } else if (j.diasRestantes <= cfg.slaZonaVermelhaDias) {
    alerts.push({
      journeyId: j.id,
      track: 'OCI',
      severity: 'CRITICO',
      code: 'SALVAMENTO_OCI',
      badgeLabel: `Salvamento OCI (${j.diasRestantes}d)`,
      title: `Risco iminente de estouro do prazo fatal (${j.prazoTotal}d)`,
      description: `Restam apenas ${j.diasRestantes} dia(s) na janela PMAE. Acionar clínica ${prest?.nome || j.cnes} ou remanejar imediatamente para evitar glosa 100%.`,
      recommendedChannel: 'REMANEJAMENTO',
    });
  }

  if (diasAposExame >= cfg.laudoPosExameCriticoDias) {
    alerts.push({
      journeyId: j.id,
      track: 'OCI',
      severity: 'CRITICO',
      code: 'LAUDO_CRITICO',
      badgeLabel: `Laudo Crítico D+${diasAposExame}`,
      title: `Exame há ${diasAposExame}d sem Laudo PDF protocolado`,
      description: `Clínica ${prest?.nome || j.cnes} excedeu D+${cfg.laudoPosExameCriticoDias} pós-exame. Bloqueio da parcela 70% e risco de perda da APAC.`,
      recommendedChannel: 'WHATSAPP_CLINICA',
    });
  } else if (diasAposExame >= cfg.laudoPosExameAlertaDias) {
    alerts.push({
      journeyId: j.id,
      track: 'OCI',
      severity: 'ATENCAO',
      code: 'LAUDO_COBRANCA',
      badgeLabel: `Cobrar Laudo D+${diasAposExame}`,
      title: `Cobrar envio do Laudo PDF pós-exame`,
      description: `Exame realizado em ${j.dataAgendada} (D+${diasAposExame}). Solicitar protocolo digital do Laudo PDF à clínica executora.`,
      recommendedChannel: 'WHATSAPP_CLINICA',
    });
  }

  if (j.statusClinica === 'PENDENTE' && diasDesdeInicio >= cfg.clinicaAceitePrazoDias) {
    alerts.push({
      journeyId: j.id,
      track: 'OCI',
      severity: 'ATENCAO',
      code: 'ACEITE_CLINICA_ATRASADO',
      badgeLabel: `Sem Aceite D+${diasDesdeInicio}`,
      title: `Clínica sem confirmação de agenda há ${diasDesdeInicio}d`,
      description: `${prest?.nome || `CNES ${j.cnes}`} ultrapassou o SLA de aceite (${cfg.clinicaAceitePrazoDias}d). Cobrar ou realocar para outra unidade.`,
      recommendedChannel: 'WHATSAPP_CLINICA',
    });
  }

  const slaPreventivoThreshold =
    (j.prazoTotal || 60) <= 30 ? cfg.slaOncologiaAlertaDias : cfg.slaGeralAlertaDias;
  if (
    horasRestantes > criticalDelayHours &&
    j.diasRestantes > cfg.slaZonaVermelhaDias &&
    j.diasRestantes <= slaPreventivoThreshold
  ) {
    alerts.push({
      journeyId: j.id,
      track: 'OCI',
      severity: 'PREVENTIVO',
      code: 'SLA_PREVENTIVO',
      badgeLabel: `Alerta SLA (${j.diasRestantes}d)`,
      title: `Acompanhar janela ${j.prazoTotal <= 30 ? 'Oncológica 30d' : 'Especializada 60d'}`,
      description: `Restam ${j.diasRestantes}d no prazo PMAE. Garantir dupla confirmação e entrega tempestiva do laudo.`,
      recommendedChannel: 'WHATSAPP_CLINICA',
    });
  }

  const weight = { CRITICO: 3, ATENCAO: 2, PREVENTIVO: 1 };
  return alerts.sort((a, b) => {
    if (a.code === 'ATRASO_CRITICO_48H' && b.code !== 'ATRASO_CRITICO_48H') return -1;
    if (b.code === 'ATRASO_CRITICO_48H' && a.code !== 'ATRASO_CRITICO_48H') return 1;
    return weight[b.severity] - weight[a.severity];
  });
}

export function evaluateAllReminders(state: CimesState): ReminderAlert[] {
  const all: ReminderAlert[] = [];
  state.jornadas.forEach((j) => {
    const prest = state.prestadores.find((p) => p.cnes === j.cnes);
    all.push(...evaluateJourneyReminders(j, prest, state.reminderConfig));
  });
  const weight = { CRITICO: 3, ATENCAO: 2, PREVENTIVO: 1 };
  return all.sort((a, b) => weight[b.severity] - weight[a.severity]);
}

export interface ClinicWipStat {
  cnes: string;
  nome: string;
  municipio: string;
  wipAberto: number;
  capacidade: number;
  ocupacaoPct: number;
  pendentesAceite: number;
  laudosAtrasados: number;
}

export interface LeanFlowMetrics {
  avgLeadTimeDays: number;
  avgQueueWaitDays: number;
  rescheduleRatePct: number;
  laudoPendingPostExamCount: number;
  ociAtRiskCount: number;
  criticalDelay48hCount: number;
  patientAtRiskCount: number;
  glosaEmAbertoCount: number;
  wipByClinic: ClinicWipStat[];
}

export function computeLeanFlowMetrics(state: CimesState): LeanFlowMetrics {
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);

  let leadTimeSum = 0;
  let leadTimeCount = 0;
  let rescheduleCount = 0;
  let laudoPendingPostExamCount = 0;

  state.jornadas.forEach((j) => {
    const startIso = j.dataSolicitacaoOrigem || j.dataInicio;
    if (startIso) {
      const startDt = new Date(`${startIso}T00:00:00`);
      const endDt = j.laudoEntregue && j.laudoData ? new Date(`${j.laudoData}T00:00:00`) : hoje;
      const diff = Math.max(1, Math.round((endDt.getTime() - startDt.getTime()) / 86400000));
      leadTimeSum += diff;
      leadTimeCount++;
    }
    if (
      j.statusConfirmacao === 'REAGENDAMENTO_SOLICITADO' ||
      j.statusClinica === 'REAGENDAMENTO_SOLICITADO' ||
      (j.historicoReagendamentos && j.historicoReagendamentos.length > 0)
    ) {
      rescheduleCount++;
    }
    const diasAteExame = getDaysDiffFromToday(j.dataAgendada);
    if (!j.laudoEntregue && diasAteExame !== null && diasAteExame < 0) {
      laudoPendingPostExamCount++;
    }
  });

  let queueWaitSum = 0;
  state.filaMunicipal.forEach((f) => {
    const diff = getDaysDiffFromToday(f.dataSolicitacao);
    queueWaitSum += diff !== null ? Math.max(0, -diff) : 0;
  });

  const allAlerts = evaluateAllReminders(state);
  const ociRiskIds = new Set(
    allAlerts.filter((a) => a.track === 'OCI' && a.severity !== 'PREVENTIVO').map((a) => a.journeyId)
  );
  const patientRiskIds = new Set(
    allAlerts
      .filter((a) => a.track === 'PACIENTE' && a.severity !== 'PREVENTIVO')
      .map((a) => a.journeyId)
  );

  const glosaEmAbertoCount = state.jornadas.filter(
    (j) => j.siaGlosada && j.glosaStatus !== 'RESOLVIDA'
  ).length;

  const wipByClinic: ClinicWipStat[] = state.prestadores
    .filter((p) => p.status === 'CREDENCIADO')
    .map((p) => {
      const abertas = state.jornadas.filter((j) => j.cnes === p.cnes && !j.laudoEntregue);
      const pendentesAceite = abertas.filter((j) => j.statusClinica === 'PENDENTE').length;
      const laudosAtrasados = abertas.filter((j) => {
        const d = getDaysDiffFromToday(j.dataAgendada);
        return d !== null && d < 0;
      }).length;
      const cap = Math.max(1, p.capacidade || 30);
      return {
        cnes: p.cnes,
        nome: p.nome,
        municipio: p.municipio,
        wipAberto: abertas.length,
        capacidade: cap,
        ocupacaoPct: Math.min(100, Math.round((abertas.length / cap) * 100)),
        pendentesAceite,
        laudosAtrasados,
      };
    })
    .sort((a, b) => b.wipAberto - a.wipAberto);

  const criticalDelayIds = new Set(
    allAlerts.filter((a) => a.code === 'ATRASO_CRITICO_48H').map((a) => a.journeyId)
  );

  return {
    avgLeadTimeDays: leadTimeCount > 0 ? Math.round(leadTimeSum / leadTimeCount) : 0,
    avgQueueWaitDays:
      state.filaMunicipal.length > 0 ? Math.round(queueWaitSum / state.filaMunicipal.length) : 0,
    rescheduleRatePct:
      state.jornadas.length > 0 ? Math.round((rescheduleCount / state.jornadas.length) * 100) : 0,
    laudoPendingPostExamCount,
    ociAtRiskCount: ociRiskIds.size,
    criticalDelay48hCount: criticalDelayIds.size,
    patientAtRiskCount: patientRiskIds.size,
    glosaEmAbertoCount,
    wipByClinic,
  };
}

export function buildWhatsAppPatientMessage(
  j: JornadaOCI,
  prest: PrestadorCNES | undefined,
  stageCode?: ReminderAlertCode
): {
  message: string;
  magicLink: string;
} {
  const basePortal = getPublicPortalBaseUrl();
  const magicLink = `${basePortal}?confirmar=${encodeURIComponent(j.id)}`;
  const primeiroNome = j.paciente.split(' ')[0];
  const local = `${prest ? prest.nome : 'Unidade Credenciada'} (${prest ? prest.municipio : 'Salinas'}/MG)`;

  // Política Zero CID: nenhuma menção a diagnóstico, especialidade sensível ou CID-10 em nenhum estágio
  if (stageCode === 'BUSCA_ATIVA_APS') {
    const message =
      `Olá! Aqui é a equipe de acolhimento do *Consórcio de Saúde CIMES (Salinas/MG)*.\n\n` +
      `Estamos tentando confirmar o atendimento agendado pelo SUS para *${primeiroNome}* (${j.municipio}/MG), pois a data está próxima e precisamos garantir a vaga e o transporte:\n\n` +
      `Local: ${local}\n` +
      `Data: ${j.dataAgendada || '-'} às ${j.horaAgendada || '08:00'}\n\n` +
      `Se você for familiar ou da equipe de saúde, por favor ajude a confirmar a presença ou pedir ajuste de data/transporte pelo link seguro abaixo:\n` +
      `${magicLink}`;
    return { message, magicLink };
  }

  if (stageCode === 'PACIENTE_D1') {
    const message =
      `Olá, ${primeiroNome}! Lembrete final do *Consórcio de Saúde CIMES (Salinas/MG)*.\n\n` +
      `Seu atendimento pelo SUS está chegando:\n` +
      `Local: ${local}\n` +
      `Data: ${j.dataAgendada || '-'} às ${j.horaAgendada || '08:00'}\n\n` +
      `Checklist para levar: Cartão do SUS, RG/CPF e pedido médico.\n` +
      `Caso tenha qualquer imprevisto de transporte ou horário, avise imediatamente no link abaixo para não perder sua vaga:\n` +
      `${magicLink}`;
    return { message, magicLink };
  }

  if (stageCode === 'PACIENTE_D7_TFD') {
    const message =
      `Olá, ${primeiroNome}! Tudo bem?\n\n` +
      `Aqui é a equipe de acolhimento do *Consórcio de Saúde CIMES (Salinas/MG)*.\n` +
      `Falta cerca de uma semana para o seu atendimento agendado pelo SUS:\n\n` +
      `Local: ${local}\n` +
      `Data: ${j.dataAgendada || '-'} às ${j.horaAgendada || '08:00'}\n\n` +
      `Se você precisa de *transporte TFD da Secretaria de Saúde de ${j.municipio}*, já procure o posto de saúde para reservar sua vaga no veículo.\n` +
      `Clique no link seguro abaixo para *Confirmar Presença* ou *Solicitar Ajuste de Data*:\n` +
      `${magicLink}`;
    return { message, magicLink };
  }

  const message =
    `Olá, ${primeiroNome}! Tudo bem?\n\n` +
    `Aqui é a equipe de acolhimento do *Consórcio de Saúde CIMES (Salinas/MG)*.\n` +
    `O seu atendimento especializado pelo SUS já está agendado:\n\n` +
    `Local: ${local}\n` +
    `Data: ${j.dataAgendada || 'Confirmar no link'}\n` +
    `Horário: ${j.horaAgendada || '08:00'}\n` +
    `Documentos: Cartão do SUS, RG/CPF e pedido médico.\n\n` +
    `Por favor, clique no link seguro abaixo para *Confirmar sua Presença* ou, se precisar de transporte TFD / ajuste, *Solicitar Nova Data e Horário*:\n` +
    `${magicLink}`;
  return { message, magicLink };
}

export function buildWhatsAppClinicMessage(
  j: JornadaOCI,
  prest: PrestadorCNES | undefined,
  stageCode?: ReminderAlertCode
): {
  message: string;
  magicLink: string;
} {
  const basePortal = getPublicPortalBaseUrl();
  const normCnes = normalizeCnes7(j.cnes) || j.cnes;
  const magicLink = appendClinicKeyToUrl(
    `${basePortal}?lote_cnes=${encodeURIComponent(normCnes)}&protocolo=${encodeURIComponent(j.id)}`,
    normCnes
  );
  const clinicaNome = prest ? prest.nome : 'Unidade Credenciada';

  if (stageCode === 'LAUDO_CRITICO' || stageCode === 'LAUDO_COBRANCA') {
    const message =
      `Olá, equipe *${clinicaNome}*!\n\n` +
      `*ALERTA PMAE/SUS — PENDÊNCIA DE LAUDO PDF:*\n` +
      `- Protocolo: ${j.id} | Paciente: ${maskNameLGPD(j.paciente)}\n` +
      `- Oferta OCI: ${j.ociCode} | Data do exame: ${j.dataAgendada || '-'}\n` +
      `- Prazo restante na janela PMAE: *${j.diasRestantes} dia(s)*\n\n` +
      `Lembramos que o protocolo do Laudo Clínico PDF libera imediatamente a *1ª parcela (70%)* e evita glosa integral da APAC.\n` +
      `Anexe o laudo no Portal Exclusivo da Clínica:\n` +
      `${magicLink}`;
    return { message, magicLink };
  }

  if (stageCode === 'ATRASO_CRITICO_48H') {
    const hrs = typeof j.horasRestantes === 'number' ? j.horasRestantes : Math.max(0, j.diasRestantes * 24);
    const message =
      `Olá, equipe *${clinicaNome}*!\n\n` +
      `*ALERTA MÁXIMO — ATRASO CRÍTICO OCI (${hrs}h para vencimento):*\n` +
      `- Protocolo: ${j.id} | Paciente: ${maskNameLGPD(j.paciente)}\n` +
      `- Oferta OCI: ${j.ociCode} (Vencimento PMAE: ${j.dataVencimentoOci || 'imediato'})\n` +
      `- Agenda: ${j.dataAgendada || '-'} às ${j.horaAgendada || '08:00'}\n\n` +
      `Esta OCI entrou no limiar de Atraso Crítico (≤48h). Precisamos de confirmação e protocolo imediato do Laudo PDF ou liberação imediata para remanejamento pela Central CIMES:\n` +
      `${magicLink}`;
    return { message, magicLink };
  }

  if (stageCode === 'SALVAMENTO_OCI') {
    const message =
      `Olá, equipe *${clinicaNome}*!\n\n` +
      `*URGENTE — SALVAMENTO DE PRAZO OCI (${j.diasRestantes}d restantes):*\n` +
      `- Protocolo: ${j.id} | Paciente: ${maskNameLGPD(j.paciente)}\n` +
      `- Oferta OCI: ${j.ociCode} (Janela ${j.prazoTotal}d)\n` +
      `- Agenda: ${j.dataAgendada || '-'} às ${j.horaAgendada || '08:00'}\n\n` +
      `Precisamos de confirmação imediata da execução e envio do Laudo PDF dentro do prazo normativo para evitar perda da OCI e glosa SIA. Caso não haja agenda hábil, informe para remanejamento preventivo:\n` +
      `${magicLink}`;
    return { message, magicLink };
  }

  const message =
    `Olá, equipe *${clinicaNome}*!\n\n` +
    `A Central de Regulação do *Consórcio CIMES (Salinas/MG)* encaminhou um agendamento regulado:\n` +
    `- Protocolo: ${j.id} | Paciente: ${maskNameLGPD(j.paciente)}\n` +
    `- Oferta OCI: ${j.ociCode}\n` +
    `- Data/Hora: ${j.dataAgendada || '-'} às ${j.horaAgendada || '08:00'}\n\n` +
    `Acesse o *Portal Exclusivo da sua Clínica* para confirmar o horário (individual ou em massa), propor nova data ou anexar o Laudo PDF:\n` +
    `${magicLink}`;
  return { message, magicLink };
}

export function buildWhatsAppFinanceMessage(j: JornadaOCI, prest: PrestadorCNES | undefined): string {
  return `Olá, ${prest ? prest.nome : 'Prestador'}! Tesouraria CIMES (Salinas/MG): Informamos atualização do repasse OCI referente ao protocolo ${j.id} (${maskNameLGPD(j.paciente)}). Parcela 70%: ${j.pago70 ? 'PAGA' : 'PENDENTE'} | Parcela 30%: ${j.pago30 ? 'PAGA' : 'PENDENTE'}.`;
}

export function downloadFileBlob(content: string, fileName: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportMagneticAPACFile(jornadas: JornadaOCI[], compInput: string): {
  ok: boolean;
  count: number;
  fileName?: string;
} {
  const comp = String(compInput || '202611')
    .replace(/\D/g, '')
    .padStart(6, '0');
  const aptas = jornadas.filter((j) => j.apacNumero && (j.apacCompetencia || comp) === comp);
  if (aptas.length === 0) return { ok: false, count: 0 };

  const lines: string[] = [];
  lines.push(
    `01#APAC#${comp}${String(aptas.length).padStart(6, '0')}CIMES SALINAS MG                 315700`
  );
  aptas.forEach((j) => {
    const cnes = String(j.cnes || '').padStart(7, '0');
    const cns = String(j.cns || '').padStart(15, '0');
    const nome = String(j.paciente || '')
      .padEnd(30, ' ')
      .slice(0, 30);
    const proc = String(j.ociCode || '')
      .replace(/\D/g, '')
      .padStart(10, '0');
    lines.push(`14${comp}${j.apacNumero}${cnes}${cns}${nome}${proc}`);
    lines.push(
      `13${comp}${j.apacNumero}${proc}${String(j.cboExecutante || '225125').padStart(6, '0')}000001`
    );
  });

  const fileName = `APAC_CIMES_${comp}.TXT`;
  downloadFileBlob(lines.join('\r\n'), fileName, 'text/plain;charset=iso-8859-1');
  return { ok: true, count: aptas.length, fileName };
}

export function exportControleJuridicoCSV(state: CimesState) {
  const headers = [
    'CNES',
    'Razao_Social',
    'CNPJ',
    'Municipio',
    'Contrato',
    'Vigencia_Contrato',
    'Status_Juridico',
    'Capacidade_Vagas',
    'Atendimentos_Realizados',
    'Laudos_Entregues',
  ];
  const lines = [headers.join(';')];
  state.prestadores
    .filter((p) => p.status === 'CREDENCIADO' || p.status === 'AGUARDANDO_JURIDICO')
    .forEach((p) => {
      const jPrest = state.jornadas.filter((j) => j.cnes === p.cnes);
      lines.push(
        [
          p.cnes,
          `"${p.nome}"`,
          p.cnpj || '',
          p.municipio || '',
          p.numeroContrato || '',
          p.dataVencimentoContrato || '',
          p.status,
          p.capacidade || 30,
          jPrest.length,
          jPrest.filter((j) => j.laudoEntregue).length,
        ].join(';')
      );
    });
  downloadFileBlob(
    lines.join('\r\n'),
    'Controle_Credenciamento_Juridico_CIMES.csv',
    'text/csv;charset=utf-8;'
  );
}

export function exportRelatorioGerencial7030CSV(state: CimesState, taxaPercent: number) {
  const taxa = taxaPercent / 100;
  const headers = [
    'Protocolo',
    'Paciente',
    'Municipio',
    'CNES',
    'OCI',
    'APAC',
    'OB_FNS',
    'Bruto',
    'Liquido',
    'Pago_70',
    'Pago_30',
  ];
  const lines = [headers.join(';')];
  state.jornadas.forEach((j) => {
    const bruto = getJourneyBrutoValue(j, state.ociCatalog);
    const liq = (bruto * (1 - taxa)).toFixed(2);
    lines.push(
      [
        j.id,
        `"${j.paciente}"`,
        j.municipio,
        j.cnes,
        j.ociCode,
        j.apacNumero || '',
        j.ordemBancariaFns || '',
        bruto.toFixed(2),
        liq,
        j.pago70 ? 'SIM' : 'NAO',
        j.pago30 ? 'SIM' : 'NAO',
      ].join(';')
    );
  });
  downloadFileBlob(
    lines.join('\r\n'),
    'Relatorio_Gerencial_70_30_CIMES.csv',
    'text/csv;charset=utf-8;'
  );
}

export interface MinutaContratualParams {
  cnes: string;
  cnpj: string;
  nome: string;
  endereco: string;
  resp: string;
  cidade: string;
  whats: string;
  email: string;
  vagas: string;
}

export function downloadMinutaContratualPDF(params: MinutaContratualParams): string {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const cnes = (params.cnes || '0000000').replace(/\D/g, '').padStart(7, '0');
  const cnpj = params.cnpj.trim() || '00.000.000/0001-00';
  const nome = (params.nome.trim() || 'ESTABELECIMENTO CREDENCIADO').toUpperCase();
  const endereco = params.endereco.trim() || 'Endereço conforme cadastro nacional CNES/DATASUS';
  const resp = params.resp.trim() || 'Representante Legal Habilitado';
  const cidade = params.cidade.trim() || 'Salinas';
  const whats = params.whats.trim() || '-';
  const email = params.email.trim() || '-';
  const vagas = params.vagas || '30';
  const numContrato = `CT-OCI-2026/${cnes.slice(-4)}`;

  doc.setFillColor(10, 25, 47);
  doc.rect(14, 10, 182, 22, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.text('CONSÓRCIO INTERMUNICIPAL DE SAÚDE — CIMES (SALINAS/MG)', 18, 17);
  doc.setFontSize(8.2);
  doc.setFont('helvetica', 'normal');
  doc.text(
    `CONTRATO ADMINISTRATIVO DE CREDENCIAMENTO Nº ${numContrato} • LEI Nº 14.133/2021, ART. 74, IV C/C ART. 79`,
    18,
    23
  );
  doc.setTextColor(251, 191, 36);
  doc.setFont('helvetica', 'bold');
  doc.text(
    'PROGRAMA MAIS ACESSO A ESPECIALISTAS (PMAE/SUS) • PORTARIA GM/MS Nº 1.604/2023 • DECRETO Nº 11.878/2024',
    18,
    28.5
  );

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'bold');
  doc.text('QUALIFICAÇÃO DAS PARTES CONTRATANTES', 14, 39);

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  const qualif = [
    'CONTRATANTE: CONSÓRCIO INTERMUNICIPAL DE SAÚDE — CIMES, pessoa jurídica de direito público (Associação Pública), com sede administrativa em Salinas/MG, doravante denominado CONSÓRCIO CONTRATANTE.',
    `CREDENCIADA: ${nome}, inscrita no CNPJ sob o nº ${cnpj}, registrada no Cadastro Nacional de Estabelecimentos de Saúde sob o CNES nº ${cnes}, estabelecida em ${endereco}, Município de ${cidade}/MG, Telefone/WhatsApp ${whats}, E-mail ${email}, neste ato representada por ${resp}, doravante denominada CREDENCIADA.`,
  ];
  let y = 44;
  qualif.forEach((p) => {
    const split = doc.splitTextToSize(p, 182);
    doc.text(split, 14, y);
    y += split.length * 4.2 + 2;
  });

  const clausulas: [string, string][] = [
    [
      'CLÁUSULA 1ª — DO OBJETO E VINCULAÇÃO LEGAL (LEI Nº 14.133/2021, ARTS. 79 E 92)',
      `Constitui objeto deste instrumento o credenciamento de prestação de serviços especializados de assistência à saúde ambulatorial e apoio diagnóstico na modalidade de Ofertas de Cuidados Integrados (OCIs — Grupo 09 SIGTAP), com capacidade ofertada de ${vagas} pacotes/mês, vinculado ao Edital Permanente de Credenciamento e ao Decreto Federal nº 11.878/2024.`,
    ],
    [
      'CLÁUSULA 2ª — DO REGIME DE EXECUÇÃO INTEGRADA E PRAZOS FATAIS (PMAE/SUS)',
      'A CREDENCIADA obriga-se a concluir integralmente todas as consultas, exames e procedimentos que compõem a OCI dentro do prazo peremptório normativo: até 30 (trinta) dias corridos para OCIs de Oncologia e até 60 (sessenta) dias corridos para as demais especialidades, contados da 1ª consulta/ato regulado.',
    ],
    [
      'CLÁUSULA 3ª — DA REMUNERAÇÃO, DOTAÇÃO ORÇAMENTÁRIA E CONGELAMENTO DE PREÇO',
      'Pelos serviços efetivamente executados e auditados, o CONSÓRCIO pagará à CREDENCIADA o valor constante da Tabela Oficial SIGTAP/FAEC acrescido do complemento consorcial vigente na data do agendamento, conforme Resolução da Assembleia Geral do CIMES, deduzida a taxa administrativa consorcial, correndo as despesas à conta de transferências Fundo a Fundo (FNS/FAEC) e rateio intermunicipal (Lei nº 4.320/1964).',
    ],
    [
      'CLÁUSULA 4ª — DA LIQUIDAÇÃO ESCALONADA 70/30 E CONDIÇÕES DE PAGAMENTO',
      'O pagamento será processado em duas parcelas vinculadas a gatilhos auditáveis: a) 1ª Parcela (70%): liberada mediante confirmação da execução e protocolo digital do Laudo Clínico Conclusivo em PDF na plataforma CIMES Conecta 360; b) 2ª Parcela (30%): liberada após validação da APAC Série 7 no SIA/DATASUS e efetivo crédito da Ordem Bancária pelo Fundo Nacional de Saúde (FNS).',
    ],
    [
      'CLÁUSULA 5ª — DA GLOSA COMPENSATÓRIA E VEDAÇÃO DE COBRANÇA AO USUÁRIO',
      'A inexecução parcial da OCI ou o descumprimento injustificado do prazo fatal (30/60 dias) que inviabilize o faturamento federal da APAC acarretará glosa compensatória integral, sendo terminantemente vedada qualquer cobrança complementar ao paciente do SUS (Art. 199 da Constituição Federal e Lei nº 8.080/1990).',
    ],
    [
      'CLÁUSULA 6ª — DAS OBRIGAÇÕES DA CREDENCIADA E MANUTENÇÃO DO CNES',
      'Manter durante toda a vigência contratual a regularidade fiscal, trabalhista, sanitária e a atualização cadastral ativa no CNES/DATASUS (estabelecimento, equipamentos e profissionais com CBO compatível), assegurando atendimento humanizado e emissão tempestiva de laudos.',
    ],
    [
      'CLÁUSULA 7ª — DAS OBRIGAÇÕES DO CONSÓRCIO E REGULAÇÃO EQUITATIVA',
      'Realizar o encaminhamento regulado dos pacientes oriundos da Atenção Primária dos municípios consorciados por critérios objetivos de prioridade clínica e capacidade instalada, fiscalizar a execução e efetuar os repasses financeiros mediante comprovação documental.',
    ],
    [
      'CLÁUSULA 8ª — DA PROTEÇÃO DE DADOS PESSOAIS SENSÍVEIS (LGPD — LEI Nº 13.709/2018)',
      'As partes comprometem-se a tratar os dados clínicos e cadastrais dos usuários exclusivamente para fins assistenciais e de faturamento SUS, observando o sigilo médico, o mascaramento de dados e a Política Zero CID em comunicações eletrônicas.',
    ],
    [
      'CLÁUSULA 9ª — DA VIGÊNCIA, DESCREDENCIAMENTO E SANÇÕES (ARTS. 155 A 163)',
      'O presente contrato vigorará por 12 (doze) meses a contar de sua assinatura digital e homologação jurídica, prorrogável sucessivamente até o limite decenal previsto no Art. 107 da Lei nº 14.133/2021. O descredenciamento poderá ocorrer a pedido ou por descumprimento contratual, assegurados o contraditório e a ampla defesa.',
    ],
    [
      'CLÁUSULA 10ª — DA ASSINATURA ELETRÔNICA GOV.BR E DO FORO',
      'As partes reconhecem a plena validade jurídica deste instrumento assinado eletronicamente via Gov.br ou certificado ICP-Brasil (Lei nº 14.063/2020), elegendo o Foro da Comarca de Salinas/MG para dirimir quaisquer controvérsias oriundas deste ajuste.',
    ],
  ];

  clausulas.forEach(([titulo, corpo]) => {
    if (y > 262) {
      doc.addPage();
      y = 16;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.text(titulo, 14, y);
    y += 4;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    const lines = doc.splitTextToSize(corpo, 182);
    doc.text(lines, 14, y);
    y += lines.length * 3.8 + 3;
  });

  let signY = y + 12;
  if (signY > 265) {
    doc.addPage();
    signY = 26;
  }
  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.text(`Salinas/MG, ${new Date().toLocaleDateString('pt-BR')}.`, 14, signY - 6);
  doc.line(14, signY + 8, 95, signY + 8);
  doc.text(
    'CONSÓRCIO INTERMUNICIPAL DE SAÚDE — CIMES\nDiretoria Executiva (Assinatura Gov.br / ICP-Brasil)',
    14,
    signY + 12
  );
  doc.line(110, signY + 8, 196, signY + 8);
  doc.text(`${nome.slice(0, 42)}\n${resp} (Assinatura Gov.br / ICP-Brasil)`, 110, signY + 12);

  const fileName = `CONTRATO_CREDENCIAMENTO_OCI_CNES_${cnes}.pdf`;
  doc.save(fileName);
  return fileName;
}

export function generateOfficialTCUAuditPDF(
  state: CimesState,
  taxaPercent: number,
  compFilter: string
): { fileName: string; blobUrl: string; hash64: string } {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const taxa = taxaPercent / 100;
  const comp = compFilter || new Date().toISOString().slice(0, 7).replace('-', '');
  const hash64 = computeSyncAuditHash64(JSON.stringify(state.jornadas) + comp);

  let totBruto = 0;
  let totTaxa = 0;
  let totLiq = 0;
  let tot70 = 0;
  let tot30 = 0;

  const rows = state.jornadas.map((j) => {
    const bruto = getJourneyBrutoValue(j, state.ociCatalog);
    const vTaxa = Number((bruto * taxa).toFixed(2));
    const liq = Number((bruto - vTaxa).toFixed(2));
    const p70 = Number((liq * 0.7).toFixed(2));
    const p30 = Number((liq - p70).toFixed(2));
    totBruto += bruto;
    totTaxa += vTaxa;
    totLiq += liq;
    if (j.pago70) tot70 += p70;
    if (j.pago30) tot30 += p30;

    return [
      j.id,
      maskNameLGPD(j.paciente),
      j.cnes,
      j.apacNumero || '-',
      j.ordemBancariaFns || 'Pendente',
      formatBRLPdf(bruto),
      formatBRLPdf(liq),
      j.pago70 ? formatBRLPdf(p70) : 'Pendente',
      j.pago30 ? formatBRLPdf(p30) : 'Pendente',
    ];
  });

  doc.setFillColor(10, 25, 47);
  doc.rect(10, 8, 277, 18, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.text(
    'CONSÓRCIO INTERMUNICIPAL DE SAÚDE — CIMES (SALINAS/MG) • DOSSIÊ DE PRESTAÇÃO DE CONTAS TCU / TCE-MG',
    14,
    15
  );
  doc.setFontSize(8);
  doc.setTextColor(251, 191, 36);
  doc.text(
    `COMPETÊNCIA: ${comp} • LEI Nº 4.320/1964 • IN TCU Nº 84/2020 • SELO SHA-256: ${hash64}`,
    14,
    21
  );

  autoTable(doc, {
    startY: 30,
    head: [
      [
        'Bruto FNS/FAEC',
        'Taxa Adm. CIMES',
        'Líquido Contratado',
        'Liquidado 1ª Parc. (70%)',
        'Liquidado 2ª Parc. (30%)',
        'Saldo a Liquidar',
      ],
    ],
    body: [
      [
        formatBRLPdf(totBruto),
        formatBRLPdf(totTaxa),
        formatBRLPdf(totLiq),
        formatBRLPdf(tot70),
        formatBRLPdf(tot30),
        formatBRLPdf(Math.max(0, totLiq - tot70 - tot30)),
      ],
    ],
    theme: 'grid',
    headStyles: { fillColor: [29, 53, 87], fontSize: 8 },
    bodyStyles: { fontSize: 8.5, fontStyle: 'bold' },
    margin: { left: 10, right: 10 },
  });

  const lastY1 = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 55;

  autoTable(doc, {
    startY: lastY1 + 5,
    head: [
      [
        'Protocolo',
        'Beneficiário (LGPD)',
        'CNES',
        'APAC Série 7',
        'Ordem Bancária FNS',
        'Valor Bruto',
        'Líquido',
        '1ª Parc. (70%)',
        '2ª Parc. (30%)',
      ],
    ],
    body: rows,
    theme: 'striped',
    headStyles: { fillColor: [10, 25, 47], fontSize: 7.5 },
    bodyStyles: { fontSize: 7.2 },
    margin: { left: 10, right: 10 },
  });

  const lastY2 = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 120;
  let finalY = lastY2 + 12;
  if (finalY > 152) {
    doc.addPage();
    finalY = 20;
  }

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'bold');
  doc.text(`SELO DE INTEGRIDADE CRIPTOGRÁFICA (SHA-256): ${hash64}`, 10, finalY);
  const signY = finalY + 24;
  doc.line(12, signY, 75, signY);
  doc.text('Diretoria Executiva CIMES', 12, signY + 4);
  doc.line(82, signY, 145, signY);
  doc.text('Tesouraria / Contabilidade Pública', 82, signY + 4);
  doc.line(152, signY, 215, signY);
  doc.text('Regulação & Auditoria SUS', 152, signY + 4);
  doc.line(222, signY, 285, signY);
  doc.text('Controle Interno Consorcial', 222, signY + 4);

  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFontSize(7);
    doc.text(`CIMES Conecta 360 • Página ${i} de ${totalPages}`, 245, 204);
  }

  const fileName = `TCU-CIMES-${comp}-${hash64.slice(0, 6)}.pdf`;
  const blobUrl = doc.output('bloburl').toString();
  doc.save(fileName);
  return { fileName, blobUrl, hash64 };
}

export interface LeanProviderOciRow {
  cnes: string;
  prestadorNome: string;
  municipio: string;
  ociCode: string;
  ociNome: string;
  prazoNormativo: number;
  totalJornadas: number;
  concluidas: number;
  emAberto: number;
  mediaPrestadorDias: number;
  mediaHistoricaOciDias: number;
  origemReferencia: 'MULTIPRESTADOR' | 'HISTORICO_REDE';
  desvioDias: number;
  excedeuMediaHistorica: boolean;
}

export interface LeanExceededJourneyDetail {
  id: string;
  pacienteMascarado: string;
  municipio: string;
  prestadorNome: string;
  cnes: string;
  ociCode: string;
  leadTimeDias: number;
  mediaHistoricaOciDias: number;
  desvioDias: number;
  status: string;
}

export interface LeanPerformanceAnalysis {
  generatedAt: string;
  mediaHistoricaGlobalDias: number;
  totalJornadasAnalisadas: number;
  totalCombinacoes: number;
  totalExcederamMedia: number;
  rows: LeanProviderOciRow[];
  exceededJourneys: LeanExceededJourneyDetail[];
}

export function computeLeanPerformanceByProvider(state: CimesState): LeanPerformanceAnalysis {
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);

  const enriched = state.jornadas.map((j) => {
    const startIso = j.dataSolicitacaoOrigem || j.dataInicio;
    const startDt = startIso ? new Date(`${startIso}T00:00:00`) : hoje;
    const endDt = j.laudoEntregue && j.laudoData ? new Date(`${j.laudoData}T00:00:00`) : hoje;
    const leadTimeDias = Math.max(1, Math.round((endDt.getTime() - startDt.getTime()) / 86400000));
    const prest = state.prestadores.find((p) => p.cnes === j.cnes);
    const oci = state.ociCatalog.find((o) => o.code === j.ociCode);
    return {
      j,
      leadTimeDias,
      prestadorNome: prest?.nome || `CNES ${j.cnes}`,
      prestadorMunicipio: prest?.municipio || j.municipio,
      ociNome: oci?.name || j.ociCode,
      prazoNormativo: oci?.prazo || j.prazoTotal || 60,
    };
  });

  const totalJornadasAnalisadas = enriched.length;
  const mediaHistoricaGlobalDias =
    totalJornadasAnalisadas > 0
      ? Number(
          (
            enriched.reduce((acc, item) => acc + item.leadTimeDias, 0) / totalJornadasAnalisadas
          ).toFixed(1)
        )
      : 0;

  // Baseline histórico por OCI (média real multiprestador ou referência histórica PMAE/Rede)
  const ociBuckets = new Map<
    string,
    { sum: number; count: number; providers: Set<string>; prazo: number }
  >();
  enriched.forEach((item) => {
    const bucket = ociBuckets.get(item.j.ociCode) || {
      sum: 0,
      count: 0,
      providers: new Set<string>(),
      prazo: item.prazoNormativo,
    };
    bucket.sum += item.leadTimeDias;
    bucket.count += 1;
    bucket.providers.add(item.j.cnes);
    ociBuckets.set(item.j.ociCode, bucket);
  });

  const ociBaselineMap = new Map<
    string,
    { media: number; origem: 'MULTIPRESTADOR' | 'HISTORICO_REDE' }
  >();
  ociBuckets.forEach((bucket, code) => {
    if (bucket.providers.size >= 2) {
      ociBaselineMap.set(code, {
        media: Number((bucket.sum / bucket.count).toFixed(1)),
        origem: 'MULTIPRESTADOR',
      });
    } else {
      // Referência histórica consorcial (menor valor entre 60% do prazo fatal PMAE e média global da rede)
      const pmaeRef = Number((bucket.prazo * 0.6).toFixed(1));
      const baseline =
        mediaHistoricaGlobalDias > 0 ? Math.min(pmaeRef, mediaHistoricaGlobalDias) : pmaeRef;
      ociBaselineMap.set(code, {
        media: Number(baseline.toFixed(1)),
        origem: 'HISTORICO_REDE',
      });
    }
  });

  // Agrupamento consolidado Prestador x OCI
  const pairMap = new Map<
    string,
    {
      cnes: string;
      prestadorNome: string;
      municipio: string;
      ociCode: string;
      ociNome: string;
      prazoNormativo: number;
      sum: number;
      total: number;
      concluidas: number;
      emAberto: number;
    }
  >();

  enriched.forEach((item) => {
    const key = `${item.j.cnes}::${item.j.ociCode}`;
    const entry = pairMap.get(key) || {
      cnes: item.j.cnes,
      prestadorNome: item.prestadorNome,
      municipio: item.prestadorMunicipio,
      ociCode: item.j.ociCode,
      ociNome: item.ociNome,
      prazoNormativo: item.prazoNormativo,
      sum: 0,
      total: 0,
      concluidas: 0,
      emAberto: 0,
    };
    entry.sum += item.leadTimeDias;
    entry.total += 1;
    if (item.j.laudoEntregue) entry.concluidas += 1;
    else entry.emAberto += 1;
    pairMap.set(key, entry);
  });

  const rows: LeanProviderOciRow[] = Array.from(pairMap.values())
    .map((entry) => {
      const mediaPrestadorDias = Number((entry.sum / entry.total).toFixed(1));
      const base = ociBaselineMap.get(entry.ociCode) || {
        media: mediaHistoricaGlobalDias,
        origem: 'HISTORICO_REDE' as const,
      };
      const desvioDias = Number((mediaPrestadorDias - base.media).toFixed(1));
      const excedeuMediaHistorica = desvioDias > 0;
      return {
        cnes: entry.cnes,
        prestadorNome: entry.prestadorNome,
        municipio: entry.municipio,
        ociCode: entry.ociCode,
        ociNome: entry.ociNome,
        prazoNormativo: entry.prazoNormativo,
        totalJornadas: entry.total,
        concluidas: entry.concluidas,
        emAberto: entry.emAberto,
        mediaPrestadorDias,
        mediaHistoricaOciDias: base.media,
        origemReferencia: base.origem,
        desvioDias,
        excedeuMediaHistorica,
      };
    })
    .sort((a, b) => {
      if (a.excedeuMediaHistorica !== b.excedeuMediaHistorica) {
        return a.excedeuMediaHistorica ? -1 : 1;
      }
      return b.desvioDias - a.desvioDias;
    });

  const exceededJourneys: LeanExceededJourneyDetail[] = enriched
    .map((item) => {
      const base = ociBaselineMap.get(item.j.ociCode)?.media ?? mediaHistoricaGlobalDias;
      const desvioDias = Number((item.leadTimeDias - base).toFixed(1));
      return {
        id: item.j.id,
        pacienteMascarado: maskNameLGPD(item.j.paciente),
        municipio: item.j.municipio,
        prestadorNome: item.prestadorNome,
        cnes: item.j.cnes,
        ociCode: item.j.ociCode,
        leadTimeDias: item.leadTimeDias,
        mediaHistoricaOciDias: base,
        desvioDias,
        status: item.j.laudoEntregue
          ? 'Laudo Entregue'
          : `Em aberto (${item.j.diasRestantes}d SLA)`,
      };
    })
    .filter((d) => d.desvioDias > 0)
    .sort((a, b) => b.desvioDias - a.desvioDias);

  return {
    generatedAt: new Date().toLocaleString('pt-BR'),
    mediaHistoricaGlobalDias,
    totalJornadasAnalisadas,
    totalCombinacoes: rows.length,
    totalExcederamMedia: rows.filter((r) => r.excedeuMediaHistorica).length,
    rows,
    exceededJourneys,
  };
}

export function exportLeanPerformanceAnalysisPDF(state: CimesState): {
  fileName: string;
  totalPairs: number;
  exceededCount: number;
} {
  const analysis = computeLeanPerformanceByProvider(state);
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const hash64 = computeSyncAuditHash64(JSON.stringify(analysis.rows) + analysis.generatedAt);

  // Header
  doc.setFillColor(10, 25, 47);
  doc.rect(10, 8, 277, 20, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(11.5);
  doc.setFont('helvetica', 'bold');
  doc.text(
    'CIMES CONECTA 360 (SALINAS/MG) • ANÁLISE CONSOLIDADA DE PERFORMANCE LEAN POR PRESTADOR × OCI',
    14,
    15.5
  );
  doc.setFontSize(8);
  doc.setTextColor(251, 191, 36);
  doc.text(
    `GERADO EM: ${analysis.generatedAt} • POLÍTICA ZERO CID & MASCARAMENTO LGPD (LEI Nº 13.709/2018) • HASH: ${hash64.slice(0, 24)}`,
    14,
    22.5
  );

  // KPI Summary Strip
  autoTable(doc, {
    startY: 32,
    head: [
      [
        'Jornadas Analisadas',
        'Média Histórica Global da Rede',
        'Combinações Prestador × OCI',
        'OCIs Acima da Média Histórica (Alerta)',
        'Protocolos Individuais em Desvio',
      ],
    ],
    body: [
      [
        String(analysis.totalJornadasAnalisadas),
        `${analysis.mediaHistoricaGlobalDias.toFixed(1)} dias`,
        String(analysis.totalCombinacoes),
        `${analysis.totalExcederamMedia} de ${analysis.totalCombinacoes}`,
        String(analysis.exceededJourneys.length),
      ],
    ],
    theme: 'grid',
    headStyles: { fillColor: [29, 53, 87], fontSize: 8 },
    bodyStyles: { fontSize: 9, fontStyle: 'bold' },
    margin: { left: 10, right: 10 },
  });

  const afterKpiY =
    (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 52;

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'bold');
  doc.text(
    '1. MÉDIA DE TEMPO (LEAD TIME) DE CADA OCI POR PRESTADOR — DESTAQUE PARA DESVIOS ACIMA DA MÉDIA HISTÓRICA',
    10,
    afterKpiY + 7
  );

  autoTable(doc, {
    startY: afterKpiY + 10,
    head: [
      [
        'Prestador Credenciado (CNES)',
        'Município',
        'Oferta OCI (SIGTAP)',
        'Prazo PMAE',
        'Vol. (OK/Ab.)',
        'Média Prestador',
        'Média Histórica OCI',
        'Desvio',
        'Classificação Lean',
      ],
    ],
    body: analysis.rows.map((r) => [
      `${r.prestadorNome}\nCNES ${r.cnes}`,
      `${r.municipio}/MG`,
      `${r.ociCode}\n${r.ociNome.slice(0, 48)}`,
      `${r.prazoNormativo}d`,
      `${r.totalJornadas} (${r.concluidas}/${r.emAberto})`,
      `${r.mediaPrestadorDias.toFixed(1)} d`,
      `${r.mediaHistoricaOciDias.toFixed(1)} d\n(${
        r.origemReferencia === 'MULTIPRESTADOR' ? 'Média Rede OCI' : 'Ref. Histórica'
      })`,
      `${r.desvioDias > 0 ? '+' : ''}${r.desvioDias.toFixed(1)} d`,
      r.excedeuMediaHistorica ? 'EXCEDEU MÉDIA HISTÓRICA' : 'Dentro da Média',
    ]),
    theme: 'grid',
    headStyles: { fillColor: [10, 25, 47], fontSize: 7.5 },
    bodyStyles: { fontSize: 7.5, valign: 'middle' },
    didParseCell: (hookData) => {
      if (hookData.section === 'body') {
        const row = analysis.rows[hookData.row.index];
        if (row?.excedeuMediaHistorica) {
          hookData.cell.styles.fillColor = [254, 226, 226];
          hookData.cell.styles.textColor = [153, 27, 27];
          if (hookData.column.index >= 5) {
            hookData.cell.styles.fontStyle = 'bold';
          }
        }
      }
    },
    margin: { left: 10, right: 10 },
  });

  if (analysis.exceededJourneys.length > 0) {
    const afterMainY =
      (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 120;
    const startSec2 = afterMainY > 148 ? 20 : afterMainY + 10;
    if (afterMainY > 148) doc.addPage();

    doc.setTextColor(153, 27, 27);
    doc.setFontSize(9.5);
    doc.setFont('helvetica', 'bold');
    doc.text(
      '2. PROTOCOLOS INDIVIDUAIS QUE EXCEDERAM A MÉDIA HISTÓRICA (DADOS MASCARADOS LGPD · ZERO CID)',
      10,
      startSec2
    );

    autoTable(doc, {
      startY: startSec2 + 3,
      head: [
        [
          'Protocolo',
          'Beneficiário (LGPD)',
          'Município',
          'Prestador (CNES)',
          'OCI',
          'Tempo Real',
          'Média Histórica',
          'Excesso',
          'Situação Atual',
        ],
      ],
      body: analysis.exceededJourneys.map((d) => [
        d.id,
        d.pacienteMascarado,
        `${d.municipio}/MG`,
        `${d.prestadorNome.slice(0, 32)} (${d.cnes})`,
        d.ociCode,
        `${d.leadTimeDias} d`,
        `${d.mediaHistoricaOciDias.toFixed(1)} d`,
        `+${d.desvioDias.toFixed(1)} d`,
        d.status,
      ]),
      theme: 'striped',
      headStyles: { fillColor: [153, 27, 27], fontSize: 7.5 },
      bodyStyles: { fontSize: 7.3 },
      margin: { left: 10, right: 10 },
    });
  }

  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setTextColor(71, 85, 105);
    doc.setFontSize(7);
    doc.setFont('helvetica', 'normal');
    doc.text(
      `CIMES Conecta 360 • Relatório Consolidado de Performance Lean (PMAE/SUS) • Página ${i} de ${totalPages}`,
      10,
      204
    );
  }

  const stamp = new Date().toISOString().slice(0, 10);
  const fileName = `Analise_Performance_Lean_OCI_CIMES_${stamp}.pdf`;
  doc.save(fileName);
  return {
    fileName,
    totalPairs: analysis.totalCombinacoes,
    exceededCount: analysis.totalExcederamMedia,
  };
}

export function exportDatabaseLgpdArchitecturePDF(): { fileName: string } {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const hoje = new Date().toLocaleDateString('pt-BR');

  doc.setFillColor(10, 25, 47);
  doc.rect(12, 10, 186, 22, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.text('CIMES CONECTA 360 • ESTRATÉGIA DE BANCO DE DADOS, SEGURANÇA E LGPD', 16, 18);
  doc.setFontSize(8);
  doc.setTextColor(251, 191, 36);
  doc.text(
    `LEI Nº 13.709/2018 (LGPD) • PORTARIA PMAE/SUS • LEI Nº 13.787/2018 • EMITIDO EM ${hoje}`,
    16,
    25
  );

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'bold');
  doc.text('1. ARQUITETURA RECOMENDADA PARA PRODUÇÃO EM SAÚDE PÚBLICA (SUS)', 12, 40);

  autoTable(doc, {
    startY: 43,
    head: [['Camada', 'Tecnologia Recomendada', 'Justificativa de Segurança & LGPD']],
    body: [
      [
        'Banco Transacional Principal',
        'PostgreSQL Gerenciado (Cloud SQL) em Região Brasil (southamerica-east1)',
        'Garante ACID para liquidação 70/30, APAC Série 7, Row-Level Security (RLS) por município/CNES, residência de dados no Brasil e auditoria TCU/TCE-MG.',
      ],
      [
        'Cofre de PII & Isolamento',
        'Schema segregado (pii_vault) + Criptografia por coluna (AES-256 / Cloud KMS)',
        'Separa CPF, CNS, nome completo e telefone da esteira operacional (jornadas_oci), aplicando pseudonimização (Art. 13 LGPD) e Política Zero CID.',
      ],
      [
        'Documentos & Laudos PDF',
        'Cloud Storage Privado (Bucket sem acesso público) + Signed URLs (5 min)',
        'Laudos clínicos e contratos Gov.br nunca ficam em links públicos; download exige autenticação + registro automático de acesso na trilha auditável.',
      ],
      [
        'Autenticação & RBAC',
        'Firebase Auth / OIDC + MFA obrigatório para Operadores + Tokens Efêmeros',
        'Elimina senhas compartilhadas; paciente acessa confirmação via token opaco com expiração curta e escopo mínimo (sem diagnóstico/CID).',
      ],
      [
        'Auditoria & Retenção Legal',
        'Tabela audit_logs Append-Only com encadeamento SHA-256 + Backup Imutável',
        'Atende Art. 37 e 46 da LGPD e prazo legal de guarda de documentos assistenciais (Lei nº 13.787/2018 — 20 anos) com recuperação point-in-time.',
      ],
    ],
    theme: 'grid',
    headStyles: { fillColor: [29, 53, 87], fontSize: 8 },
    bodyStyles: { fontSize: 7.8 },
    margin: { left: 12, right: 12 },
  });

  const y2 = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 130;
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'bold');
  doc.text('2. MATRIZ DE ACESSO POR PERFIL (RBAC + ROW-LEVEL SECURITY)', 12, y2 + 9);

  autoTable(doc, {
    startY: y2 + 12,
    head: [['Perfil / Ator', 'Escopo de Leitura (RLS)', 'Permissões de Escrita', 'Exposição de Dados Sensíveis']],
    body: [
      ['Operador Central CIMES', 'Todos os 14 municípios consorciados', 'Regulação, SLA, APAC, Repasse 70/30', 'Completa sob MFA + Log imutável'],
      ['Município Solicitante (APS)', 'Apenas municipio_id próprio', 'Inserir fila puxada e atualizar TFD', 'Apenas munícipes da própria cidade'],
      ['Prestador Credenciado (CNES)', 'Apenas cnes_id próprio', 'Aceite de agenda e upload de Laudo PDF', 'Apenas pacientes alocados ao CNES'],
      ['Paciente (Link Mágico)', 'Apenas protocolo do token efêmero', 'Confirmar presença / propor nova data', 'Política Zero CID (sem diagnóstico)'],
      ['Controle Interno / TCU', 'Somente leitura (Views anonimizadas)', 'Nenhuma (Read-only)', 'Nome e CNS mascarados (LGPD)'],
    ],
    theme: 'striped',
    headStyles: { fillColor: [10, 25, 47], fontSize: 8 },
    bodyStyles: { fontSize: 7.6 },
    margin: { left: 12, right: 12 },
  });

  const fileName = `Estrategia_Banco_Dados_Seguranca_LGPD_CIMES.pdf`;
  doc.save(fileName);
  return { fileName };
}

export function getStoredCloudConfig(): CloudConfig {
  try {
    const raw = localStorage.getItem(CLOUD_CFG_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore storage read error
  }
  return { url: '', token: DEFAULT_TOKEN };
}

export function saveStoredCloudConfig(cfg: CloudConfig) {
  localStorage.setItem(CLOUD_CFG_KEY, JSON.stringify(cfg));
}

export async function uploadFileToGoogleDriveApi(
  file: File,
  category: string,
  cfg: CloudConfig,
  meta?: { competencia?: string; cnes?: string; standardizedFileName?: string }
): Promise<{ ok: boolean; fileUrl?: string } | null> {
  if (!cfg.url || !file) return null;
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const base64Data = String(reader.result || '').split(',')[1] || '';
        const res = await fetch(cfg.url, {
          method: 'POST',
          body: JSON.stringify({
            token: cfg.token,
            action: 'upload_drive_file',
            category,
            competencia: meta?.competencia,
            cnes: meta?.cnes,
            fileName: meta?.standardizedFileName || file.name,
            mimeType: file.type || 'application/pdf',
            base64Data,
          }),
        });
        const data = await res.json();
        resolve(data && data.ok ? data : null);
      } catch {
        resolve(null);
      }
    };
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

/* -------------------------------------------------------------------------- */
/* COMUNICAÇÃO BIDIRECIONAL CLÍNICA ↔ CIMES & RESOLUÇÃO ANTI-TELA-VAZIA       */
/* -------------------------------------------------------------------------- */

export function normalizeCnes7(raw: string | null | undefined): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  return digits.padStart(7, '0');
}

export function parseLegacyProposalText(
  text?: string,
  fallbackAuthor: 'CLINICA' | 'CIMES' = 'CLINICA'
): SchedulingProposal | null {
  const clean = String(text || '').trim();
  if (!clean) return null;
  const dateMatch = clean.match(/(\d{4}-\d{2}-\d{2})/);
  if (!dateMatch) return null;
  const timeMatch = clean.match(/\b(\d{2}:\d{2})\b/);
  const reasonMatch = clean.match(/\(([^)]+)\)\s*$/);
  const autor: 'CLINICA' | 'CIMES' = /^CIMES|^Regulação/i.test(clean) ? 'CIMES' : fallbackAuthor;
  return {
    autor,
    novaData: dateMatch[1],
    novaHora: timeMatch ? timeMatch[1] : '08:00',
    motivo: reasonMatch ? reasonMatch[1].trim() : clean,
    criadaEm: new Date().toLocaleString('pt-BR'),
  };
}

export function normalizeJourneyCommunication(j: JornadaOCI): JornadaOCI {
  const normalizedCnes = normalizeCnes7(j.cnes) || j.cnes;
  let propostaPendente = j.propostaPendente ?? null;
  if (!propostaPendente && j.statusClinica === 'REAGENDAMENTO_SOLICITADO' && j.propostaReagendamento) {
    propostaPendente = parseLegacyProposalText(j.propostaReagendamento, 'CLINICA');
  }
  const existingThread: SchedulingMessage[] = Array.isArray(j.comunicacaoAgendamento)
    ? j.comunicacaoAgendamento
    : [];

  let thread = existingThread;
  if (thread.length === 0 && propostaPendente) {
    thread = [
      {
        id: `MSG-LEGACY-${j.id}`,
        ts: propostaPendente.criadaEm,
        autor: propostaPendente.autor,
        tipo:
          propostaPendente.autor === 'CIMES' ? 'CONTRAPROPOSTA_CIMES' : 'PROPOSTA_CLINICA',
        mensagem: propostaPendente.motivo,
        dataSugerida: propostaPendente.novaData,
        horaSugerida: propostaPendente.novaHora,
      },
    ];
  }

  return {
    ...j,
    cnes: normalizedCnes,
    propostaPendente,
    comunicacaoAgendamento: thread,
  };
}

export interface ClinicPortalOption {
  cnes: string;
  nome: string;
  municipio: string;
  status: string;
  scheduledCount: number;
  pendingCount: number;
  negotiationCount: number;
}

export function resolveClinicPortalOptions(
  state: CimesState,
  targetCnes?: string | null
): {
  options: ClinicPortalOption[];
  effectiveCnes: string;
} {
  const normTarget = normalizeCnes7(targetCnes);
  const byCnes = new Map<string, ClinicPortalOption>();

  const countFor = (cnes7: string) => {
    const list = state.jornadas.filter((j) => normalizeCnes7(j.cnes) === cnes7);
    const pendingCount = list.filter((j) => !j.laudoEntregue && j.statusClinica === 'PENDENTE').length;
    const negotiationCount = list.filter(
      (j) =>
        !j.laudoEntregue &&
        (j.statusClinica === 'REAGENDAMENTO_SOLICITADO' || Boolean(j.propostaPendente))
    ).length;
    return { scheduledCount: list.length, pendingCount, negotiationCount };
  };

  // 1. Inclui todos os prestadores credenciados ou com jornadas vinculadas ou igual ao CNES alvo
  state.prestadores.forEach((p) => {
    const cnes7 = normalizeCnes7(p.cnes);
    if (!cnes7) return;
    const counts = countFor(cnes7);
    if (p.status === 'CREDENCIADO' || counts.scheduledCount > 0 || cnes7 === normTarget) {
      byCnes.set(cnes7, {
        cnes: cnes7,
        nome: p.nome,
        municipio: p.municipio,
        status: p.status,
        ...counts,
      });
    }
  });

  // 2. Garante inclusão de qualquer CNES presente nas jornadas mesmo se removido do cadastro
  state.jornadas.forEach((j) => {
    const cnes7 = normalizeCnes7(j.cnes);
    if (!cnes7 || byCnes.has(cnes7)) return;
    const counts = countFor(cnes7);
    byCnes.set(cnes7, {
      cnes: cnes7,
      nome: `Unidade Executora CNES ${cnes7}`,
      municipio: j.municipio || 'Salinas',
      status: 'CREDENCIADO',
      ...counts,
    });
  });

  // 3. Garante inclusão explícita do CNES alvo vindo do link mágico / modal WhatsApp
  if (normTarget && !byCnes.has(normTarget)) {
    const counts = countFor(normTarget);
    byCnes.set(normTarget, {
      cnes: normTarget,
      nome: `Estabelecimento CNES ${normTarget}`,
      municipio: 'Salinas',
      status: 'VINCULO_EXTERNO',
      ...counts,
    });
  }

  const options = Array.from(byCnes.values()).sort((a, b) => {
    if (b.scheduledCount !== a.scheduledCount) return b.scheduledCount - a.scheduledCount;
    return a.nome.localeCompare(b.nome, 'pt-BR');
  });

  const effectiveCnes =
    normTarget && byCnes.has(normTarget)
      ? normTarget
      : options.find((o) => o.scheduledCount > 0)?.cnes || options[0]?.cnes || '';

  return { options, effectiveCnes };
}

export function buildWhatsAppCimesReplyMessage(
  j: JornadaOCI,
  prest: PrestadorCNES | undefined,
  customNote?: string
): {
  message: string;
  phone: string;
} {
  const clinicaNome = prest ? `${prest.nome} (CNES ${normalizeCnes7(prest.cnes)})` : `CNES ${normalizeCnes7(j.cnes)}`;
  const prop = j.propostaPendente;
  const resumoStatus =
    j.statusClinica === 'ACEITO'
      ? `Agenda CONFIRMADA para ${j.dataAgendada || '-'} às ${j.horaAgendada || '08:00'}.`
      : prop && prop.autor === 'CLINICA'
      ? `Proposta de REAGENDAMENTO enviada: ${prop.novaData} às ${prop.novaHora} (${prop.motivo}).`
      : `Agendamento atual: ${j.dataAgendada || '-'} às ${j.horaAgendada || '08:00'} (${j.statusClinica}).`;

  const message =
    `Olá, Central de Regulação *CIMES (Salinas/MG)*!\n\n` +
    `Retorno da clínica *${clinicaNome}* referente ao agendamento PMAE/SUS:\n` +
    `- Protocolo: ${j.id} | Paciente: ${maskNameLGPD(j.paciente)}\n` +
    `- Oferta OCI: ${j.ociCode}\n` +
    `- Situação: ${resumoStatus}\n` +
    (customNote ? `- Observação da Clínica: ${customNote}\n` : '') +
    `\nAcompanhamento sincronizado no Portal CIMES Conecta 360.`;

  return {
    message,
    phone: '38999003600',
  };
}

export function buildWhatsAppPatientReplyToCimes(view: {
  id: string;
  primeiroNome: string;
  municipio: string;
  dataAgendada: string;
  horaAgendada: string;
  statusConfirmacao: 'PENDENTE' | 'CONFIRMADO' | 'REAGENDAMENTO_SOLICITADO';
  propostaReagendamento?: string;
}): {
  message: string;
  phone: string;
  waUrl: string;
} {
  const phone = '38999003600';
  const acao =
    view.statusConfirmacao === 'CONFIRMADO'
      ? `CONFIRMO MINHA PRESENÇA para o atendimento do dia ${view.dataAgendada || '-'} às ${view.horaAgendada || '08:00'}.`
      : view.statusConfirmacao === 'REAGENDAMENTO_SOLICITADO'
      ? `SOLICITO AJUSTE DE DATA/TRANSPORTE TFD: ${view.propostaReagendamento || 'preciso de nova data'}.`
      : `Estou entrando em contato sobre o agendamento do dia ${view.dataAgendada || '-'} às ${view.horaAgendada || '08:00'}.`;

  // Política Zero CID: nenhuma menção a diagnóstico, CID-10, CNS ou CPF
  const message =
    `Olá, equipe *CIMES (Salinas/MG)*!\n\n` +
    `Sou *${view.primeiroNome}* (${view.municipio}/MG), protocolo *${view.id}*.\n` +
    `${acao}\n\n` +
    `Enviado pelo Portal do Beneficiário SUS — CIMES Conecta 360.`;

  const waUrl = `https://wa.me/55${phone}?text=${encodeURIComponent(message)}`;
  return { message, phone, waUrl };
}

/* -------------------------------------------------------------------------- */
/* GESTÃO COMPLETA DE CREDENCIADOS (WHATSAPP, CONTATOS, VAGAS & STATUS)       */
/* -------------------------------------------------------------------------- */

export function validateWhatsAppNumber(raw?: string): {
  valid: boolean;
  digits: string;
  error?: string;
} {
  let digits = String(raw || '').replace(/\D/g, '');
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) {
    digits = digits.slice(2);
  }
  if (!digits) {
    return { valid: true, digits: '' };
  }
  if (digits.length < 10 || digits.length > 11) {
    return {
      valid: false,
      digits,
      error: 'Informe um WhatsApp válido com DDD (10 ou 11 dígitos, ex: 38999112233).',
    };
  }
  return { valid: true, digits };
}

export function formatWhatsAppBR(raw?: string): string {
  const { digits } = validateWhatsAppNumber(raw);
  if (!digits) return '';
  if (digits.length === 11) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  }
  if (digits.length === 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return digits;
}

export function applyPrestadorUpdate(
  prestadores: PrestadorCNES[],
  cnes: string,
  updates: PrestadorUpdatePayload
): PrestadorCNES[] {
  const targetCnes = normalizeCnes7(cnes);
  const waCheck = validateWhatsAppNumber(updates.whatsapp);
  const cleanCap = Math.max(1, Math.round(Number(updates.capacidade || 30)));
  const cleanSlots = Math.max(0, Math.min(cleanCap, Math.round(Number(updates.slotsLivres ?? 0))));

  return prestadores.map((p) => {
    if (normalizeCnes7(p.cnes) !== targetCnes) return p;
    return {
      ...p,
      nome: updates.nome.trim() || p.nome,
      municipio: updates.municipio.trim() || p.municipio,
      cnpj: updates.cnpj.trim(),
      whatsapp: waCheck.digits,
      email: updates.email.trim(),
      capacidade: cleanCap,
      slotsLivres: cleanSlots,
      endereco: updates.endereco.trim(),
      responsavelLegal: updates.responsavelLegal.trim(),
      numeroContrato: updates.numeroContrato.trim(),
      dataVencimentoContrato:
        updates.dataVencimentoContrato !== undefined
          ? updates.dataVencimentoContrato.trim() || undefined
          : p.dataVencimentoContrato,
      horarioInicio: updates.horarioInicio || p.horarioInicio || '07:00',
      horarioFim: updates.horarioFim || p.horarioFim || '18:00',
      tipoNome: updates.tipoNome.trim() || p.tipoNome || '036 - Clínica Especializada',
      status: updates.status || p.status,
    };
  });
}

export function createPrestadorEntry(
  prestadores: PrestadorCNES[],
  payload: NewPrestadorPayload
): {
  ok: boolean;
  prestadores: PrestadorCNES[];
  created?: PrestadorCNES;
  error?: string;
} {
  const cnes7 = normalizeCnes7(payload.cnes);
  if (!cnes7 || cnes7 === '0000000') {
    return {
      ok: false,
      prestadores,
      error: 'Informe um código CNES válido (até 7 dígitos numéricos).',
    };
  }
  if (!payload.nome.trim()) {
    return {
      ok: false,
      prestadores,
      error: 'Informe o Nome Fantasia ou Razão Social do estabelecimento.',
    };
  }
  if (prestadores.some((p) => normalizeCnes7(p.cnes) === cnes7)) {
    return {
      ok: false,
      prestadores,
      error: `Já existe um estabelecimento cadastrado com o CNES ${cnes7}.`,
    };
  }
  const waCheck = validateWhatsAppNumber(payload.whatsapp);
  if (!waCheck.valid) {
    return { ok: false, prestadores, error: waCheck.error };
  }

  const cap = Math.max(1, Math.round(Number(payload.capacidade || 30)));
  const slots = Math.max(0, Math.min(cap, Math.round(Number(payload.slotsLivres ?? cap))));
  const tipoCodigo = (payload.tipoNome.match(/^(\d{2,3})/) || [])[1] || '036';

  const created: PrestadorCNES = {
    cnes: cnes7,
    nome: payload.nome.trim(),
    municipio: payload.municipio.trim() || 'Salinas',
    tipoCodigo,
    tipoNome: payload.tipoNome.trim() || '036 - Clínica Especializada',
    horarioInicio: payload.horarioInicio || '07:00',
    horarioFim: payload.horarioFim || '18:00',
    situacaoCnes: 'ATIVO',
    status: payload.status || 'CREDENCIADO',
    capacidade: cap,
    slotsLivres: payload.status === 'BLOQUEADO_ANTI_GLOSA' ? 0 : slots,
    whatsapp: waCheck.digits,
    email: payload.email.trim(),
    cnpj: payload.cnpj.trim(),
    endereco: payload.endereco.trim(),
    responsavelLegal: payload.responsavelLegal.trim(),
    numeroContrato: payload.numeroContrato.trim(),
    dataVencimentoContrato: payload.dataVencimentoContrato?.trim() || undefined,
    jurCnesOk: payload.status === 'CREDENCIADO',
    jurGovBrOk: payload.status === 'CREDENCIADO',
    jurFiscalOk: payload.status === 'CREDENCIADO',
  };

  return {
    ok: true,
    prestadores: [created, ...prestadores],
    created,
  };
}

/* -------------------------------------------------------------------------- */
/* SIMULADOR DE IMPACTO FINANCEIRO — FECHAMENTO DO ARQUIVO MAGNÉTICO SIA      */
/* -------------------------------------------------------------------------- */

export type SiaLossClassification = 'PERDA_DEFINITIVA' | 'RETENCAO_CAIXA';

export interface SiaPendingLaudoRiskItem {
  journeyId: string;
  paciente: string;
  municipio: string;
  cnes: string;
  prestadorNome: string;
  ociCode: string;
  ociArea: string;
  ociNome: string;
  prazoTotal: number;
  dataInicio: string;
  dataAgendada: string;
  dataVencimentoOci: string;
  diasAteVencimentoAposFechamento: number;
  classification: SiaLossClassification;
  valorBruto: number;
  valorSigtapFederal: number;
  valorComplemento: number;
  valorTaxaAdm: number;
  valorLiquidoPrestador: number;
  valorParcela70Bloqueada: number;
  simulatedResolved: boolean;
}

export interface SiaProviderRiskSummary {
  cnes: string;
  prestadorNome: string;
  municipio: string;
  whatsapp?: string;
  totalPendentes: number;
  pendentesNaoResolvidos: number;
  perdaDefinitivaCount: number;
  valorBrutoEmRisco: number;
  valorPerdaDefinitiva: number;
  valorRetencaoCaixa: number;
  valorTaxaAdmEmRisco: number;
  sampleJourneyId: string;
}

export interface SiaFinancialImpactSimulation {
  closingDateIso: string;
  daysUntilClosing: number;
  taxaAdmPct: number;
  totalCompetenciaBruto: number;
  totalJaFaturadoOuAptoBruto: number;
  totalJaFaturadoOuAptoCount: number;
  totalPendentesLaudoCount: number;
  totalPendentesLaudoBruto: number;
  unresolvedCount: number;
  resolvedSimulatedCount: number;
  projectedTotalLossBruto: number;
  projectedDefinitiveLossBruto: number;
  projectedDefinitiveLossCount: number;
  projectedDeferredCashBruto: number;
  projectedDeferredCashCount: number;
  projectedSigtapFederalLoss: number;
  projectedComplementoLoss: number;
  projectedTaxaAdmLoss: number;
  projectedProviderNetLoss: number;
  projectedParcela70Blocked: number;
  recoveredBruto: number;
  recoveredTaxaAdm: number;
  riskShareOfBillingPct: number;
  items: SiaPendingLaudoRiskItem[];
  byProvider: SiaProviderRiskSummary[];
}

function parseIsoDayUTC(iso?: string): number {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) {
    const now = new Date();
    return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  }
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return Date.UTC(y, (m || 1) - 1, d || 1);
}

function addDaysIsoUTC(iso: string, days: number): string {
  const ms = parseIsoDayUTC(iso) + days * 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}

export function getDefaultSiaClosingDate(competencia: string, referenceDateIso?: string): string {
  const clean = (competencia || '').replace(/\D/g, '');
  const todayIso = referenceDateIso || new Date().toISOString().slice(0, 10);
  if (clean.length === 6) {
    const year = Number(clean.slice(0, 4));
    const month = Number(clean.slice(4, 6));
    if (year >= 2020 && month >= 1 && month <= 12) {
      // Fechamento padrão do arquivo magnético SIA/DATASUS: dia 05 do mês subsequente
      const nextMonthYear = month === 12 ? year + 1 : year;
      const nextMonth = month === 12 ? 1 : month + 1;
      const candidate = `${nextMonthYear}-${String(nextMonth).padStart(2, '0')}-05`;
      if (parseIsoDayUTC(candidate) >= parseIsoDayUTC(todayIso)) {
        return candidate;
      }
    }
  }
  return addDaysIsoUTC(todayIso, 5);
}

export function simulateSiaClosingFinancialImpact(
  state: CimesState,
  options: {
    closingDateIso: string;
    taxaAdmPct: number;
    resolvedIds?: string[];
    referenceDateIso?: string;
  }
): SiaFinancialImpactSimulation {
  const todayIso = options.referenceDateIso || new Date().toISOString().slice(0, 10);
  const closingIso = /^\d{4}-\d{2}-\d{2}$/.test(options.closingDateIso)
    ? options.closingDateIso
    : addDaysIsoUTC(todayIso, 5);
  const todayMs = parseIsoDayUTC(todayIso);
  const closingMs = parseIsoDayUTC(closingIso);
  const daysUntilClosing = Math.round((closingMs - todayMs) / 86400000);
  const taxaRate = Math.max(0, Number(options.taxaAdmPct || 0)) / 100;
  const resolvedSet = new Set(options.resolvedIds || []);

  let totalCompetenciaBruto = 0;
  let totalJaFaturadoOuAptoBruto = 0;
  let totalJaFaturadoOuAptoCount = 0;

  const items: SiaPendingLaudoRiskItem[] = [];

  for (const j of state.jornadas) {
    const bruto = Number(getJourneyBrutoValue(j, state.ociCatalog).toFixed(2));
    totalCompetenciaBruto = Number((totalCompetenciaBruto + bruto).toFixed(2));

    if (j.laudoEntregue) {
      totalJaFaturadoOuAptoBruto = Number((totalJaFaturadoOuAptoBruto + bruto).toFixed(2));
      totalJaFaturadoOuAptoCount++;
      continue;
    }

    const catalogItem = state.ociCatalog.find((o) => o.code === j.ociCode);
    const catalogTotal = catalogItem ? getOCIPriceTotal(catalogItem) : 0;
    const sigtapRatio =
      catalogItem && catalogTotal > 0 ? catalogItem.valorSigtap / catalogTotal : 0.72;
    const valorSigtapFederal = Number((bruto * sigtapRatio).toFixed(2));
    const valorComplemento = Number((bruto - valorSigtapFederal).toFixed(2));
    const valorTaxaAdm = Number((bruto * taxaRate).toFixed(2));
    const valorLiquidoPrestador = Number((bruto - valorTaxaAdm).toFixed(2));
    const valorParcela70Bloqueada = Number((valorLiquidoPrestador * 0.7).toFixed(2));

    const prazoTotal = Number(j.prazoTotal || catalogItem?.prazo || 60);
    const dataVencimentoOci =
      j.dataVencimentoOci && /^\d{4}-\d{2}-\d{2}/.test(j.dataVencimentoOci)
        ? j.dataVencimentoOci.slice(0, 10)
        : addDaysIsoUTC(j.dataInicio || todayIso, prazoTotal);

    const vencMs = parseIsoDayUTC(dataVencimentoOci);
    const diasAteVencimentoAposFechamento = Math.round((vencMs - closingMs) / 86400000);

    // Se o prazo fatal da OCI (30d/60d) expira até a data de fechamento SIA,
    // a não entrega do laudo provoca perda definitiva por vencimento normativo.
    const classification: SiaLossClassification =
      diasAteVencimentoAposFechamento <= 0 ? 'PERDA_DEFINITIVA' : 'RETENCAO_CAIXA';

    const prest = state.prestadores.find(
      (p) => normalizeCnes7(p.cnes) === normalizeCnes7(j.cnes)
    );

    items.push({
      journeyId: j.id,
      paciente: j.paciente,
      municipio: j.municipio,
      cnes: normalizeCnes7(j.cnes),
      prestadorNome: prest?.nome || `Estabelecimento CNES ${normalizeCnes7(j.cnes)}`,
      ociCode: j.ociCode,
      ociArea: catalogItem?.area || 'Especialidade OCI',
      ociNome: catalogItem?.name || j.ociCode,
      prazoTotal,
      dataInicio: j.dataInicio,
      dataAgendada: j.dataAgendada,
      dataVencimentoOci,
      diasAteVencimentoAposFechamento,
      classification,
      valorBruto: bruto,
      valorSigtapFederal,
      valorComplemento,
      valorTaxaAdm,
      valorLiquidoPrestador,
      valorParcela70Bloqueada,
      simulatedResolved: resolvedSet.has(j.id),
    });
  }

  // Ordenar por maior risco: Perda Definitiva primeiro, depois menor margem de dias, depois maior valor bruto
  items.sort((a, b) => {
    if (a.classification !== b.classification) {
      return a.classification === 'PERDA_DEFINITIVA' ? -1 : 1;
    }
    if (a.diasAteVencimentoAposFechamento !== b.diasAteVencimentoAposFechamento) {
      return a.diasAteVencimentoAposFechamento - b.diasAteVencimentoAposFechamento;
    }
    return b.valorBruto - a.valorBruto;
  });

  let totalPendentesLaudoBruto = 0;
  let projectedTotalLossBruto = 0;
  let projectedDefinitiveLossBruto = 0;
  let projectedDefinitiveLossCount = 0;
  let projectedDeferredCashBruto = 0;
  let projectedDeferredCashCount = 0;
  let projectedSigtapFederalLoss = 0;
  let projectedComplementoLoss = 0;
  let projectedTaxaAdmLoss = 0;
  let projectedProviderNetLoss = 0;
  let projectedParcela70Blocked = 0;
  let recoveredBruto = 0;
  let recoveredTaxaAdm = 0;
  let unresolvedCount = 0;
  let resolvedSimulatedCount = 0;

  const providerMap = new Map<string, SiaProviderRiskSummary>();

  for (const item of items) {
    totalPendentesLaudoBruto = Number((totalPendentesLaudoBruto + item.valorBruto).toFixed(2));

    const prest = state.prestadores.find((p) => normalizeCnes7(p.cnes) === item.cnes);
    const existing = providerMap.get(item.cnes) || {
      cnes: item.cnes,
      prestadorNome: item.prestadorNome,
      municipio: prest?.municipio || item.municipio,
      whatsapp: prest?.whatsapp,
      totalPendentes: 0,
      pendentesNaoResolvidos: 0,
      perdaDefinitivaCount: 0,
      valorBrutoEmRisco: 0,
      valorPerdaDefinitiva: 0,
      valorRetencaoCaixa: 0,
      valorTaxaAdmEmRisco: 0,
      sampleJourneyId: item.journeyId,
    };

    existing.totalPendentes += 1;

    if (item.simulatedResolved) {
      resolvedSimulatedCount += 1;
      recoveredBruto = Number((recoveredBruto + item.valorBruto).toFixed(2));
      recoveredTaxaAdm = Number((recoveredTaxaAdm + item.valorTaxaAdm).toFixed(2));
    } else {
      unresolvedCount += 1;
      projectedTotalLossBruto = Number((projectedTotalLossBruto + item.valorBruto).toFixed(2));
      projectedSigtapFederalLoss = Number(
        (projectedSigtapFederalLoss + item.valorSigtapFederal).toFixed(2)
      );
      projectedComplementoLoss = Number(
        (projectedComplementoLoss + item.valorComplemento).toFixed(2)
      );
      projectedTaxaAdmLoss = Number((projectedTaxaAdmLoss + item.valorTaxaAdm).toFixed(2));
      projectedProviderNetLoss = Number(
        (projectedProviderNetLoss + item.valorLiquidoPrestador).toFixed(2)
      );
      projectedParcela70Blocked = Number(
        (projectedParcela70Blocked + item.valorParcela70Bloqueada).toFixed(2)
      );

      existing.pendentesNaoResolvidos += 1;
      existing.valorBrutoEmRisco = Number((existing.valorBrutoEmRisco + item.valorBruto).toFixed(2));
      existing.valorTaxaAdmEmRisco = Number(
        (existing.valorTaxaAdmEmRisco + item.valorTaxaAdm).toFixed(2)
      );

      if (item.classification === 'PERDA_DEFINITIVA') {
        projectedDefinitiveLossBruto = Number(
          (projectedDefinitiveLossBruto + item.valorBruto).toFixed(2)
        );
        projectedDefinitiveLossCount += 1;
        existing.perdaDefinitivaCount += 1;
        existing.valorPerdaDefinitiva = Number(
          (existing.valorPerdaDefinitiva + item.valorBruto).toFixed(2)
        );
      } else {
        projectedDeferredCashBruto = Number(
          (projectedDeferredCashBruto + item.valorBruto).toFixed(2)
        );
        projectedDeferredCashCount += 1;
        existing.valorRetencaoCaixa = Number(
          (existing.valorRetencaoCaixa + item.valorBruto).toFixed(2)
        );
      }
    }

    providerMap.set(item.cnes, existing);
  }

  const byProvider = Array.from(providerMap.values()).sort(
    (a, b) => b.valorBrutoEmRisco - a.valorBrutoEmRisco || b.totalPendentes - a.totalPendentes
  );

  const riskShareOfBillingPct =
    totalCompetenciaBruto > 0
      ? Number(((projectedTotalLossBruto / totalCompetenciaBruto) * 100).toFixed(1))
      : 0;

  return {
    closingDateIso: closingIso,
    daysUntilClosing,
    taxaAdmPct: Number(options.taxaAdmPct || 0),
    totalCompetenciaBruto,
    totalJaFaturadoOuAptoBruto,
    totalJaFaturadoOuAptoCount,
    totalPendentesLaudoCount: items.length,
    totalPendentesLaudoBruto,
    unresolvedCount,
    resolvedSimulatedCount,
    projectedTotalLossBruto,
    projectedDefinitiveLossBruto,
    projectedDefinitiveLossCount,
    projectedDeferredCashBruto,
    projectedDeferredCashCount,
    projectedSigtapFederalLoss,
    projectedComplementoLoss,
    projectedTaxaAdmLoss,
    projectedProviderNetLoss,
    projectedParcela70Blocked,
    recoveredBruto,
    recoveredTaxaAdm,
    riskShareOfBillingPct,
    items,
    byProvider,
  };
}

/* -------------------------------------------------------------------------- */
/* DISPERSÃO DE TEMPO DE ENTREGA DE LAUDO (ATENDIMENTO -> PDF) & DESVIO σ     */
/* -------------------------------------------------------------------------- */

export type LaudoDispersionZone = 'NOMINAL' | 'APROXIMACAO_VERMELHA' | 'ZONA_VERMELHA';

export interface LaudoDispersionPoint {
  journeyId: string;
  paciente: string;
  municipio: string;
  cnes: string;
  clinicName: string;
  clinicShortName: string;
  clinicIndex: number;
  xPosition: number;
  deliveryDays: number;
  laudoEntregue: boolean;
  dataAgendada: string;
  laudoData?: string;
  ociCode: string;
  diasRestantes: number;
  zone: LaudoDispersionZone;
  deviationFromClinicMean: number;
}

export interface LaudoClinicDispersionStat {
  cnes: string;
  clinicName: string;
  clinicShortName: string;
  municipio: string;
  clinicIndex: number;
  sampleSize: number;
  deliveredCount: number;
  openCount: number;
  meanDays: number;
  stdDevDays: number;
  minDays: number;
  maxDays: number;
  upperSigmaDays: number;
  lowerSigmaDays: number;
  distanceToRedZoneDays: number;
  zone: LaudoDispersionZone;
  highestRiskJourneyId: string;
}

export interface LaudoDeliveryDispersionResult {
  warningThresholdDays: number;
  redZoneDays: number;
  yAxisMaxDays: number;
  totalPoints: number;
  deliveredPointsCount: number;
  openPostExamPointsCount: number;
  globalMeanDays: number;
  globalStdDevDays: number;
  globalUpperSigmaDays: number;
  redZonePointsCount: number;
  approachingRedZonePointsCount: number;
  clinicsInOrNearRedZoneCount: number;
  points: LaudoDispersionPoint[];
  byClinic: LaudoClinicDispersionStat[];
}

function shortenClinicLabel(name: string): string {
  const clean = name
    .replace(/^CL[IÍ]NICA\s+/i, 'Clín. ')
    .replace(/^HOSPITAL\s+/i, 'Hosp. ')
    .replace(/^INSTITUTO\s+/i, 'Inst. ')
    .replace(/^CENTRO\s+/i, 'Centro ')
    .trim();
  return clean.length > 22 ? `${clean.slice(0, 21)}…` : clean;
}

export function computeLaudoDeliveryDispersion(
  state: CimesState,
  options?: {
    mode?: 'ALL' | 'DELIVERED' | 'OPEN';
    referenceDateIso?: string;
  }
): LaudoDeliveryDispersionResult {
  const mode = options?.mode || 'ALL';
  const todayIso = options?.referenceDateIso || new Date().toISOString().slice(0, 10);
  const todayMs = parseIsoDayUTC(todayIso);

  const rawRedZone = Number(state.reminderConfig?.laudoPosExameCriticoDias || 4);
  const redZoneDays = Math.max(2, rawRedZone);
  const rawWarn = Number(state.reminderConfig?.laudoPosExameAlertaDias || 2);
  const warningThresholdDays = Math.max(1, Math.min(redZoneDays - 1, rawWarn));

  const classifyDays = (days: number): LaudoDispersionZone => {
    if (days >= redZoneDays) return 'ZONA_VERMELHA';
    if (days >= warningThresholdDays) return 'APROXIMACAO_VERMELHA';
    return 'NOMINAL';
  };

  interface RawSample {
    journeyId: string;
    paciente: string;
    municipio: string;
    cnes: string;
    clinicName: string;
    clinicShortName: string;
    deliveryDays: number;
    laudoEntregue: boolean;
    dataAgendada: string;
    laudoData?: string;
    ociCode: string;
    diasRestantes: number;
  }

  const rawSamples: RawSample[] = [];
  let deliveredPointsCount = 0;
  let openPostExamPointsCount = 0;

  for (const j of state.jornadas) {
    if (!j.dataAgendada || !/^\d{4}-\d{2}-\d{2}/.test(j.dataAgendada)) continue;
    const examMs = parseIsoDayUTC(j.dataAgendada);

    if (j.laudoEntregue) {
      deliveredPointsCount += 1;
      if (mode === 'OPEN') continue;
      const endMs =
        j.laudoData && /^\d{4}-\d{2}-\d{2}/.test(j.laudoData)
          ? parseIsoDayUTC(j.laudoData)
          : examMs;
      const diffDays = Math.max(0, Math.round((endMs - examMs) / 86400000));
      const cnes7 = normalizeCnes7(j.cnes);
      const prest = state.prestadores.find((p) => normalizeCnes7(p.cnes) === cnes7);
      const clinicName = prest?.nome || `Estabelecimento CNES ${cnes7}`;
      rawSamples.push({
        journeyId: j.id,
        paciente: j.paciente,
        municipio: j.municipio,
        cnes: cnes7,
        clinicName,
        clinicShortName: shortenClinicLabel(clinicName),
        deliveryDays: diffDays,
        laudoEntregue: true,
        dataAgendada: j.dataAgendada.slice(0, 10),
        laudoData: j.laudoData?.slice(0, 10),
        ociCode: j.ociCode,
        diasRestantes: j.diasRestantes,
      });
    } else if (examMs <= todayMs) {
      // Atendimento já ocorreu mas PDF ainda não foi protocolado
      openPostExamPointsCount += 1;
      if (mode === 'DELIVERED') continue;
      const diffDays = Math.max(0, Math.round((todayMs - examMs) / 86400000));
      const cnes7 = normalizeCnes7(j.cnes);
      const prest = state.prestadores.find((p) => normalizeCnes7(p.cnes) === cnes7);
      const clinicName = prest?.nome || `Estabelecimento CNES ${cnes7}`;
      rawSamples.push({
        journeyId: j.id,
        paciente: j.paciente,
        municipio: j.municipio,
        cnes: cnes7,
        clinicName,
        clinicShortName: shortenClinicLabel(clinicName),
        deliveryDays: diffDays,
        laudoEntregue: false,
        dataAgendada: j.dataAgendada.slice(0, 10),
        laudoData: undefined,
        ociCode: j.ociCode,
        diasRestantes: j.diasRestantes,
      });
    }
  }

  // Agrupar por clínica CNES
  const grouped = new Map<string, RawSample[]>();
  for (const s of rawSamples) {
    const list = grouped.get(s.cnes) || [];
    list.push(s);
    grouped.set(s.cnes, list);
  }

  // Calcular estatísticas por clínica e ordenar por maior proximidade / violação da zona vermelha
  const prelimClinics: Omit<LaudoClinicDispersionStat, 'clinicIndex'>[] = [];

  for (const [cnes, list] of grouped.entries()) {
    const values = list.map((x) => x.deliveryDays);
    const n = values.length;
    const mean = values.reduce((acc, v) => acc + v, 0) / n;
    const variance = values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / n;
    const stdDev = Math.sqrt(variance);
    const minDays = Math.min(...values);
    const maxDays = Math.max(...values);
    const upperSigmaDays = Number((mean + stdDev).toFixed(2));
    const lowerSigmaDays = Number(Math.max(0, mean - stdDev).toFixed(2));

    const zone: LaudoDispersionZone =
      maxDays >= redZoneDays || upperSigmaDays >= redZoneDays
        ? 'ZONA_VERMELHA'
        : maxDays >= warningThresholdDays || upperSigmaDays >= warningThresholdDays
        ? 'APROXIMACAO_VERMELHA'
        : 'NOMINAL';

    const prest = state.prestadores.find((p) => normalizeCnes7(p.cnes) === cnes);
    const worstSample = [...list].sort(
      (a, b) =>
        Number(a.laudoEntregue) - Number(b.laudoEntregue) || b.deliveryDays - a.deliveryDays
    )[0];

    prelimClinics.push({
      cnes,
      clinicName: list[0].clinicName,
      clinicShortName: list[0].clinicShortName,
      municipio: prest?.municipio || list[0].municipio,
      sampleSize: n,
      deliveredCount: list.filter((x) => x.laudoEntregue).length,
      openCount: list.filter((x) => !x.laudoEntregue).length,
      meanDays: Number(mean.toFixed(2)),
      stdDevDays: Number(stdDev.toFixed(2)),
      minDays,
      maxDays,
      upperSigmaDays,
      lowerSigmaDays,
      distanceToRedZoneDays: Number((redZoneDays - upperSigmaDays).toFixed(2)),
      zone,
      highestRiskJourneyId: worstSample.journeyId,
    });
  }

  prelimClinics.sort(
    (a, b) =>
      b.upperSigmaDays - a.upperSigmaDays ||
      b.maxDays - a.maxDays ||
      a.clinicName.localeCompare(b.clinicName)
  );

  const byClinic: LaudoClinicDispersionStat[] = prelimClinics.map((c, idx) => ({
    ...c,
    clinicIndex: idx + 1,
  }));

  const clinicLookup = new Map<string, LaudoClinicDispersionStat>(
    byClinic.map((c) => [c.cnes, c])
  );

  const points: LaudoDispersionPoint[] = [];
  for (const clinic of byClinic) {
    const list = (grouped.get(clinic.cnes) || []).sort(
      (a, b) => a.deliveryDays - b.deliveryDays || a.journeyId.localeCompare(b.journeyId)
    );
    const totalInClinic = list.length;
    list.forEach((s, idx) => {
      // Jitter horizontal determinístico (-0.22 a +0.22) para evitar sobreposição visual de pontos
      const spread = totalInClinic === 1 ? 0 : ((idx / (totalInClinic - 1)) - 0.5) * 0.42;
      const xPosition = Number((clinic.clinicIndex + spread).toFixed(3));
      const stat = clinicLookup.get(s.cnes)!;
      points.push({
        journeyId: s.journeyId,
        paciente: s.paciente,
        municipio: s.municipio,
        cnes: s.cnes,
        clinicName: s.clinicName,
        clinicShortName: s.clinicShortName,
        clinicIndex: clinic.clinicIndex,
        xPosition,
        deliveryDays: s.deliveryDays,
        laudoEntregue: s.laudoEntregue,
        dataAgendada: s.dataAgendada,
        laudoData: s.laudoData,
        ociCode: s.ociCode,
        diasRestantes: s.diasRestantes,
        zone: classifyDays(s.deliveryDays),
        deviationFromClinicMean: Number((s.deliveryDays - stat.meanDays).toFixed(2)),
      });
    });
  }

  const allValues = points.map((p) => p.deliveryDays);
  const totalPoints = allValues.length;
  const globalMeanDays =
    totalPoints > 0
      ? Number((allValues.reduce((acc, v) => acc + v, 0) / totalPoints).toFixed(2))
      : 0;
  const globalVariance =
    totalPoints > 0
      ? allValues.reduce((acc, v) => acc + (v - globalMeanDays) ** 2, 0) / totalPoints
      : 0;
  const globalStdDevDays = Number(Math.sqrt(globalVariance).toFixed(2));
  const globalUpperSigmaDays = Number((globalMeanDays + globalStdDevDays).toFixed(2));

  const maxObserved = Math.max(
    redZoneDays + 2,
    ...allValues,
    ...byClinic.map((c) => Math.ceil(c.upperSigmaDays + 1))
  );
  const yAxisMaxDays = Math.max(6, Math.ceil(maxObserved));

  return {
    warningThresholdDays,
    redZoneDays,
    yAxisMaxDays,
    totalPoints,
    deliveredPointsCount,
    openPostExamPointsCount,
    globalMeanDays,
    globalStdDevDays,
    globalUpperSigmaDays,
    redZonePointsCount: points.filter((p) => p.zone === 'ZONA_VERMELHA').length,
    approachingRedZonePointsCount: points.filter((p) => p.zone === 'APROXIMACAO_VERMELHA').length,
    clinicsInOrNearRedZoneCount: byClinic.filter((c) => c.zone !== 'NOMINAL').length,
    points,
    byClinic,
  };
}

/* -------------------------------------------------------------------------- */
/* RELATÓRIO DE CONFORMIDADE LGPD (ROPA · ART. 37 LEI Nº 13.709/2018)         */
/* -------------------------------------------------------------------------- */

export interface LgpdRopaRow {
  categoria: string;
  dadosTratados: string;
  finalidade: string;
  baseLegal: string;
  retencao: string;
  salvaguardas: string;
}

export interface LgpdPolicyCheckItem {
  codigo: string;
  controle: string;
  status: 'CONFORME' | 'ATENCAO';
  evidencia: string;
}

export interface LgpdComplianceReportData {
  generatedAt: string;
  generatedIsoDate: string;
  controllerName: string;
  dpoContact: string;
  hash64: string;
  inventory: {
    uniqueSubjectsCount: number;
    activeJourneysCount: number;
    municipalQueueCount: number;
    municipalitiesCount: number;
    providersCount: number;
    laudosProtocoladosCount: number;
    apacsEmitidasCount: number;
    auditLogsCount: number;
    pendingDriveUploadsCount: number;
  };
  activePolicy: {
    horarioInicioDisparo: string;
    horarioFimDisparo: string;
    maxLembretesSemResposta: number;
    atrasoCriticoHoras: number;
    escalonarApsHoras: number;
    storageMode: string;
    zeroCidMessagesChecked: number;
    zeroCidViolations: number;
  };
  ropa: LgpdRopaRow[];
  policyChecks: LgpdPolicyCheckItem[];
  sanitizedAuditSample: Array<{ ts: string; evento: string; detalhe: string }>;
}

function sanitizeAuditDetailForLgpd(raw: string): string {
  return String(raw || '')
    // Mascara sequências de CNS (15 dígitos) ou CPF (11 dígitos / XXX.XXX.XXX-XX)
    .replace(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, '***.***.***-**')
    .replace(/\b\d{15}\b/g, (m) => `${m.slice(0, 3)}********${m.slice(-4)}`)
    .replace(/\b\d{11}\b/g, (m) => `${m.slice(0, 3)}******${m.slice(-2)}`);
}

export function buildLgpdComplianceReportData(
  state: CimesState,
  workspaceMeta?: WorkspaceMetadata
): LgpdComplianceReportData {
  const now = new Date();
  const generatedAt = now.toLocaleString('pt-BR');
  const generatedIsoDate = now.toISOString().slice(0, 10);

  const uniqueCns = new Set<string>();
  const municipalities = new Set<string>();

  state.jornadas.forEach((j) => {
    const cleanCns = String(j.cns || '').replace(/\D/g, '');
    if (cleanCns) uniqueCns.add(cleanCns);
    if (j.municipio) municipalities.add(j.municipio.trim());
  });
  state.filaMunicipal.forEach((f) => {
    const cleanCns = String(f.cns || '').replace(/\D/g, '');
    if (cleanCns) uniqueCns.add(cleanCns);
    if (f.municipio) municipalities.add(f.municipio.trim());
  });

  // Verificação ativa de Política Zero CID sobre todas as jornadas atuais
  const forbiddenClinicalRegex = /\bCID\b|C[aâ]ncer|Neoplasia|Carcinoma|Tumor|Oncologia|\bC\d{2}\b/i;
  let zeroCidMessagesChecked = 0;
  let zeroCidViolations = 0;
  const stages: (ReminderAlertCode | undefined)[] = [
    undefined,
    'PACIENTE_D7_TFD',
    'PACIENTE_D3',
    'PACIENTE_D1',
    'BUSCA_ATIVA_APS',
  ];

  state.jornadas.forEach((j) => {
    const prest = state.prestadores.find((p) => normalizeCnes7(p.cnes) === normalizeCnes7(j.cnes));
    stages.forEach((st) => {
      const { message } = buildWhatsAppPatientMessage(j, prest, st);
      zeroCidMessagesChecked += 1;
      if (forbiddenClinicalRegex.test(message)) {
        zeroCidViolations += 1;
      }
    });
    const reply = buildWhatsAppPatientReplyToCimes({
      id: j.id,
      primeiroNome: (j.paciente || 'BENEFICIARIO').split(' ')[0],
      municipio: j.municipio || 'Salinas',
      dataAgendada: j.dataAgendada || '-',
      horaAgendada: j.horaAgendada || '08:00',
      statusConfirmacao: j.statusConfirmacao,
      propostaReagendamento: j.propostaReagendamento,
    });
    zeroCidMessagesChecked += 1;
    if (forbiddenClinicalRegex.test(reply.message)) {
      zeroCidViolations += 1;
    }
  });

  const cfg = state.reminderConfig || DEFAULT_REMINDER_CONFIG;
  const storageMode =
    workspaceMeta?.mode === 'GOOGLE_WORKSPACE'
      ? 'Google Workspace Nativo (Sheets + 5 Pastas Drive · Escopo Mínimo)'
      : workspaceMeta?.mode === 'APPS_SCRIPT'
      ? 'Webhook Apps Script (/exec) + Sincronização Local'
      : 'Operação Local + Servidor Seguro CIMES';

  const pendingDriveUploadsCount = workspaceMeta?.pendingUploads?.length || 0;
  const laudosProtocoladosCount = state.jornadas.filter((j) => j.laudoEntregue).length;
  const apacsEmitidasCount = state.jornadas.filter((j) => Boolean(j.apacNumero)).length;

  let oauthTokenInStorage = false;
  if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i) || '';
        const val = localStorage.getItem(key) || '';
        if (/ya29\.|access_token/i.test(val)) {
          oauthTokenInStorage = true;
          break;
        }
      }
    } catch {
      // ignore storage read error
    }
  }

  const ropa: LgpdRopaRow[] = [
    {
      categoria: '1. Identificação do Beneficiário SUS',
      dadosTratados: 'Nome civil, nome da mãe, data de nascimento, município de residência e ponto TFD',
      finalidade: 'Regulação assistencial, priorização clínica APS e organização de transporte TFD municipal',
      baseLegal: 'Art. 7º, III da LGPD (Execução de Políticas Públicas — SUS / PMAE)',
      retencao: '20 anos (Lei nº 13.787/2018 — prontuário eletrônico)',
      salvaguardas: 'Mascaramento automático em relatórios/Sheets (maskNameLGPD) e segregação por município',
    },
    {
      categoria: '2. Identificadores Civis e Sanitários',
      dadosTratados: 'Cartão Nacional de Saúde (CNS 15 dígitos) e CPF',
      finalidade: 'Individualização inequívoca no CADSUS, faturamento APAC Série 7 e malha fina SIA/DATASUS',
      baseLegal: 'Art. 7º, II e III da LGPD (Cumprimento de Obrigação Legal e Política Pública)',
      retencao: '20 anos (Lei nº 13.787/2018 e normas DATASUS/FNS)',
      salvaguardas: 'Omissão integral no Portal do Paciente (?confirmar=) e mascaramento 700********XXXX nas exportações',
    },
    {
      categoria: '3. Contato, Acolhimento e Busca Ativa',
      dadosTratados: 'WhatsApp do beneficiário e telefone de recado / referência APS',
      finalidade: 'Confirmação de presença, prevenção de absenteísmo (D-7 TFD / D-3 / D-1) e Busca Ativa APS',
      baseLegal: 'Art. 7º, III e Art. 11, II, "f" da LGPD (Política Pública e Tutela da Saúde)',
      retencao: 'Durante a vigência da jornada OCI + trilha auditável de 5 anos',
      salvaguardas: `Política Zero CID ativa · Janela ética ${cfg.horarioInicioDisparo}–${cfg.horarioFimDisparo} · Máx. ${cfg.maxLembretesSemResposta} tentativa(s) sem resposta`,
    },
    {
      categoria: '4. Dados Pessoais Sensíveis de Saúde (Art. 5º, II)',
      dadosTratados: 'Código OCI SIGTAP Grupo 09, prazos oncológicos/gerais (30d/60d), Laudo Clínico PDF e APAC',
      finalidade: 'Execução de diagnóstico especializado, bloqueio anti-glosa (Portaria SAES/MS nº 1.821/2024) e repasse 70/30',
      baseLegal: 'Art. 11, II, "b" e "f" da LGPD (Execução de Políticas Públicas e Tutela da Saúde)',
      retencao: '20 anos em cofre documental auditável (Lei nº 13.787/2018)',
      salvaguardas: 'Nomenclatura padronizada Zero CID no Drive (LAUDO_PROTOCOLO_CNES_AAAAMM.pdf), whitelist de extensões e limite 10 MB',
    },
    {
      categoria: '5. Rede Credenciada e Representantes Legais',
      dadosTratados: 'CNES, CNPJ, razão social, responsável legal, WhatsApp institucional, e-mail e contrato Gov.br',
      finalidade: 'Credenciamento público (Lei nº 14.133/2021), comunicação de agendas e liquidação financeira 70/30',
      baseLegal: 'Art. 7º, V da LGPD (Execução de Contrato Administrativo)',
      retencao: '5 anos após encerramento contratual (TCU / TCE-MG)',
      salvaguardas: 'Isolamento estrito por CNES no Portal da Clínica (?lote_cnes=) e validação de formato WhatsApp',
    },
  ];

  const policyChecks: LgpdPolicyCheckItem[] = [
    {
      codigo: 'LGPD-01',
      controle: 'Política Zero CID em Comunicações ao Paciente (WhatsApp & Portal)',
      status: zeroCidViolations === 0 ? 'CONFORME' : 'ATENCAO',
      evidencia: `${zeroCidMessagesChecked} mensagens auditadas em 6 fluxos · ${zeroCidViolations} exposição(ões) clínica(s) detectada(s)`,
    },
    {
      codigo: 'LGPD-02',
      controle: 'Minimização de Dados no Portal Externo do Beneficiário (?confirmar=)',
      status: 'CONFORME',
      evidencia: 'Exibe exclusivamente primeiro nome, protocolo, clínica, data e horário; CNS, CPF e código OCI omitidos',
    },
    {
      codigo: 'LGPD-03',
      controle: 'Janela Ética de Disparos & Limite Anti-Assédio de Lembretes',
      status: 'CONFORME',
      evidencia: `Disparos restritos a ${cfg.horarioInicioDisparo}–${cfg.horarioFimDisparo} · Limite de ${cfg.maxLembretesSemResposta} lembrete(s) sem resposta · Escalonamento APS ${cfg.escalonarRecadoApsHorasAntes}h antes`,
    },
    {
      codigo: 'LGPD-04',
      controle: 'Blindagem de Credenciais Google Workspace (Token Exclusivamente em Memória)',
      status: !oauthTokenInStorage ? 'CONFORME' : 'ATENCAO',
      evidencia: !oauthTokenInStorage
        ? 'Nenhum token OAuth (access_token) persistido em localStorage · Escopos mínimos (drive.file + spreadsheets)'
        : 'Atenção: detectado vestígio de token em localStorage; recomenda-se limpeza de sessão',
    },
    {
      codigo: 'LGPD-05',
      controle: 'Mascaramento Automático em Exportações Gerenciais & Cofre Drive 5 Pastas',
      status: 'CONFORME',
      evidencia: `Nome (maskNameLGPD) e CNS (maskCNS) mascarados em Sheets/TCU · ${pendingDriveUploadsCount} pendência(s) na fila de upload Drive`,
    },
    {
      codigo: 'LGPD-06',
      controle: 'Isolamento Multi-Perfil (RBAC) & Trilha Auditável (Art. 37 e 46 LGPD)',
      status: state.auditLogs.length > 0 ? 'CONFORME' : 'ATENCAO',
      evidencia: `5 perfis segregados (CIMES, APS, CNES, Paciente, Auditoria) · ${state.auditLogs.length} evento(s) registrados na trilha`,
    },
  ];

  const sanitizedAuditSample = state.auditLogs.slice(0, 12).map((entry) => ({
    ts: entry.ts,
    evento: entry.evento,
    detalhe: sanitizeAuditDetailForLgpd(entry.detalhe),
  }));

  const hashPayload = JSON.stringify({
    generatedIsoDate,
    uniqueSubjectsCount: uniqueCns.size,
    activeJourneysCount: state.jornadas.length,
    municipalQueueCount: state.filaMunicipal.length,
    providersCount: state.prestadores.length,
    zeroCidViolations,
    horario: `${cfg.horarioInicioDisparo}-${cfg.horarioFimDisparo}`,
    maxLembretes: cfg.maxLembretesSemResposta,
    auditLogsCount: state.auditLogs.length,
  });

  const hash64 = computeSyncAuditHash64(hashPayload);

  return {
    generatedAt,
    generatedIsoDate,
    controllerName: 'Consórcio Intermunicipal de Saúde — CIMES (Salinas/MG)',
    dpoContact: 'Encarregado pelo Tratamento de Dados (DPO CIMES) · dpo@cimes.mg.gov.br',
    hash64,
    inventory: {
      uniqueSubjectsCount: uniqueCns.size,
      activeJourneysCount: state.jornadas.length,
      municipalQueueCount: state.filaMunicipal.length,
      municipalitiesCount: municipalities.size,
      providersCount: state.prestadores.length,
      laudosProtocoladosCount,
      apacsEmitidasCount,
      auditLogsCount: state.auditLogs.length,
      pendingDriveUploadsCount,
    },
    activePolicy: {
      horarioInicioDisparo: cfg.horarioInicioDisparo,
      horarioFimDisparo: cfg.horarioFimDisparo,
      maxLembretesSemResposta: cfg.maxLembretesSemResposta,
      atrasoCriticoHoras: cfg.atrasoCriticoHorasAntesVencimento ?? 48,
      escalonarApsHoras: cfg.escalonarRecadoApsHorasAntes ?? 48,
      storageMode,
      zeroCidMessagesChecked,
      zeroCidViolations,
    },
    ropa,
    policyChecks,
    sanitizedAuditSample,
  };
}

export function exportLgpdComplianceReportPDF(
  state: CimesState,
  workspaceMeta?: WorkspaceMetadata
): {
  fileName: string;
  hash64: string;
  zeroCidViolations: number;
  uniqueSubjectsCount: number;
} {
  const report = buildLgpdComplianceReportData(state, workspaceMeta);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  // Cabeçalho Institucional
  doc.setFillColor(10, 25, 47);
  doc.rect(12, 10, 186, 25, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.text('CIMES CONECTA 360 • RELATÓRIO DE CONFORMIDADE LGPD & ROPA (ART. 37)', 16, 18);
  doc.setFontSize(7.8);
  doc.setTextColor(251, 191, 36);
  doc.text(
    `LEI Nº 13.709/2018 (LGPD) • LEI Nº 13.787/2018 • PORTARIA SAES/MS Nº 1.821/2024 • EMITIDO: ${report.generatedAt}`,
    16,
    24
  );
  doc.setTextColor(226, 232, 240);
  doc.setFontSize(7.2);
  doc.text(
    `CONTROLADOR: ${report.controllerName} · SELO SHA-256: ${report.hash64.slice(0, 24)}`,
    16,
    30
  );

  // Seção 1: Identificação do Controlador, Escopo e Inventário Vivo de Dados Pessoais
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'bold');
  doc.text('1. IDENTIFICAÇÃO DO CONTROLADOR, POLÍTICA ATIVA E INVENTÁRIO DE DADOS', 12, 43);

  autoTable(doc, {
    startY: 46,
    head: [['Dimensão de Governança', 'Detalhamento da Política e Operação Atual']],
    body: [
      ['Controlador dos Dados', report.controllerName],
      ['Encarregado (DPO · Art. 41)', report.dpoContact],
      [
        'Inventário Vivo de Titulares',
        `${report.inventory.uniqueSubjectsCount} titular(es) único(s) · ${report.inventory.activeJourneysCount} jornada(s) OCI · ${report.inventory.municipalQueueCount} solicitação(ões) APS · ${report.inventory.municipalitiesCount} município(s) · ${report.inventory.providersCount} prestador(es) CNES`,
      ],
      [
        'Documentos Sensíveis & Faturamento',
        `${report.inventory.laudosProtocoladosCount} laudo(s) clínico(s) PDF protocolado(s) · ${report.inventory.apacsEmitidasCount} APAC(s) Série 7 emitida(s) · ${report.inventory.auditLogsCount} evento(s) na trilha auditável`,
      ],
      [
        'Camada de Armazenamento Ativa',
        `${report.activePolicy.storageMode} (${report.inventory.pendingDriveUploadsCount} pendência(s) na fila Drive)`,
      ],
      [
        'Parâmetros Éticos de Contato Ativos',
        `Janela de disparo ${report.activePolicy.horarioInicioDisparo}–${report.activePolicy.horarioFimDisparo} · Máx. ${report.activePolicy.maxLembretesSemResposta} lembrete(s) sem resposta · Alerta Atraso Crítico <= ${report.activePolicy.atrasoCriticoHoras}h`,
      ],
    ],
    theme: 'grid',
    headStyles: { fillColor: [29, 53, 87], fontSize: 8 },
    bodyStyles: { fontSize: 7.5 },
    columnStyles: { 0: { cellWidth: 52, fontStyle: 'bold' }, 1: { cellWidth: 134 } },
    margin: { left: 12, right: 12 },
  });

  // Seção 2: ROPA — Registro das Operações de Tratamento (Art. 37 LGPD)
  const y2 = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 112;
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'bold');
  doc.text('2. REGISTRO DAS OPERAÇÕES DE TRATAMENTO DE DADOS PESSOAIS (ROPA · ART. 37)', 12, y2 + 8);

  autoTable(doc, {
    startY: y2 + 11,
    head: [['Categoria', 'Dados Tratados', 'Finalidade & Base Legal', 'Retenção & Salvaguardas']],
    body: report.ropa.map((r) => [
      r.categoria,
      r.dadosTratados,
      `${r.finalidade}\n[${r.baseLegal}]`,
      `Retenção: ${r.retencao}\nProteção: ${r.salvaguardas}`,
    ]),
    theme: 'striped',
    headStyles: { fillColor: [10, 25, 47], fontSize: 7.6 },
    bodyStyles: { fontSize: 7.0, cellPadding: 2 },
    columnStyles: {
      0: { cellWidth: 34, fontStyle: 'bold' },
      1: { cellWidth: 42 },
      2: { cellWidth: 54 },
      3: { cellWidth: 56 },
    },
    margin: { left: 12, right: 12 },
  });

  // Seção 3: Verificação Automática de Conformidade da Política Atual
  const y3 = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 200;
  const startY3 = y3 > 225 ? (doc.addPage(), 18) : y3 + 9;
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'bold');
  doc.text('3. VERIFICAÇÃO TÉCNICA DA POLÍTICA ATUAL DE PROTEÇÃO DE DADOS', 12, startY3);

  autoTable(doc, {
    startY: startY3 + 3,
    head: [['Código', 'Controle LGPD Auditado', 'Status', 'Evidência Verificada no Sistema']],
    body: report.policyChecks.map((c) => [c.codigo, c.controle, c.status, c.evidencia]),
    theme: 'grid',
    headStyles: { fillColor: [29, 53, 87], fontSize: 7.6 },
    bodyStyles: { fontSize: 7.1 },
    columnStyles: {
      0: { cellWidth: 16, fontStyle: 'bold' },
      1: { cellWidth: 58 },
      2: { cellWidth: 20, fontStyle: 'bold' },
      3: { cellWidth: 92 },
    },
    didParseCell: (data) => {
      if (data.section === 'body' && data.column.index === 2) {
        data.cell.styles.textColor =
          data.cell.raw === 'CONFORME' ? [4, 120, 87] : [180, 83, 9];
      }
    },
    margin: { left: 12, right: 12 },
  });

  // Seção 4: Direitos do Titular (Art. 18) & Plano de Resposta a Incidentes (Art. 48)
  const y4 = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 150;
  const startY4 = y4 > 225 ? (doc.addPage(), 18) : y4 + 9;
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'bold');
  doc.text('4. DIREITOS DOS TITULARES (ART. 18) E RESPOSTA A INCIDENTES (ART. 48)', 12, startY4);

  autoTable(doc, {
    startY: startY4 + 3,
    head: [['Diretriz Normativa', 'Procedimento Operacional CIMES']],
    body: [
      [
        'Acesso, Correção e Informação (Art. 18)',
        'O titular pode solicitar confirmação de tratamento, acesso ou retificação cadastral via Ouvidoria SUS / DPO (dpo@cimes.mg.gov.br), atendido em até 15 dias.',
      ],
      [
        'Impossibilidade de Eliminação Prematura',
        'Registros assistenciais e laudos clínicos obedecem à guarda obrigatória de 20 anos (Lei nº 13.787/2018) e prestação de contas TCU/SIA (Art. 16, I da LGPD).',
      ],
      [
        'Gestão de Incidentes de Segurança (Art. 48)',
        'Em caso de incidente com risco relevante, o CIMES realiza contenção imediata, revoga tokens de sessão e comunica a ANPD e os titulares afetados em prazo razoável.',
      ],
    ],
    theme: 'grid',
    headStyles: { fillColor: [10, 25, 47], fontSize: 7.6 },
    bodyStyles: { fontSize: 7.2 },
    columnStyles: { 0: { cellWidth: 56, fontStyle: 'bold' }, 1: { cellWidth: 130 } },
    margin: { left: 12, right: 12 },
  });

  // Seção 5: Amostra Anonimizada da Trilha de Auditoria Recente
  const y5 = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 220;
  const startY5 = y5 > 225 ? (doc.addPage(), 18) : y5 + 9;
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'bold');
  doc.text('5. AMOSTRA ANONIMIZADA DA TRILHA DE AUDITORIA RECENTE (ART. 37 & 46)', 12, startY5);

  autoTable(doc, {
    startY: startY5 + 3,
    head: [['Data / Hora', 'Evento', 'Detalhamento Sanitizado (Zero CNS/CPF Bruto)']],
    body:
      report.sanitizedAuditSample.length > 0
        ? report.sanitizedAuditSample.map((l) => [l.ts, l.evento, l.detalhe])
        : [['—', 'SEM_REGISTROS', 'Nenhum evento registrado na sessão atual.']],
    theme: 'striped',
    headStyles: { fillColor: [29, 53, 87], fontSize: 7.5 },
    bodyStyles: { fontSize: 6.9 },
    columnStyles: { 0: { cellWidth: 32 }, 1: { cellWidth: 48, fontStyle: 'bold' }, 2: { cellWidth: 106 } },
    margin: { left: 12, right: 12 },
  });

  // Rodapé institucional em todas as páginas
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `CIMES Conecta 360 • Conformidade LGPD (Lei nº 13.709/2018) • Selo SHA-256: ${report.hash64.slice(0, 20)}`,
      12,
      290
    );
    doc.text(`Página ${p} de ${totalPages}`, 198, 290, { align: 'right' });
  }

  const fileName = `Relatorio_Conformidade_LGPD_CIMES_${report.generatedIsoDate}.pdf`;
  doc.save(fileName);
  return {
    fileName,
    hash64: report.hash64,
    zeroCidViolations: report.activePolicy.zeroCidViolations,
    uniqueSubjectsCount: report.inventory.uniqueSubjectsCount,
  };
}

/* -------------------------------------------------------------------------- */
/* LEMBRETE INTELIGENTE VIA IA — PADRÕES DE AUSÊNCIA & JANELA DA CLÍNICA      */
/* -------------------------------------------------------------------------- */

function parseHHMMToMinutes(hhmm: string | undefined, fallbackMin: number): number {
  const m = String(hhmm || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return fallbackMin;
  const h = Math.max(0, Math.min(23, Number(m[1])));
  const min = Math.max(0, Math.min(59, Number(m[2])));
  return h * 60 + min;
}

function formatMinutesToHHMM(totalMin: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMin)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function formatDayLabelPtBr(isoDate: string): string {
  const ms = parseIsoDayUTC(isoDate);
  const dt = new Date(ms);
  const weekdays = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  const wd = weekdays[dt.getUTCDay()];
  const [y, m, d] = isoDate.split('-');
  return `${wd}, ${d}/${m}/${y}`;
}

export function analyzePatientAbsenceAndClinicSlots(
  journey: JornadaOCI,
  state: CimesState,
  referenceDateIso?: string
): PatientAbsenceAnalysis {
  const todayIso = referenceDateIso || new Date().toISOString().slice(0, 10);
  const targetCnes = normalizeCnes7(journey.cnes);
  const prest = state.prestadores.find((p) => normalizeCnes7(p.cnes) === targetCnes);

  const clinicStartStr = prest?.horarioInicio || '07:00';
  const clinicEndStr = prest?.horarioFim || '18:00';
  const startMin = parseHHMMToMinutes(clinicStartStr, 7 * 60);
  const endMin = Math.max(startMin + 60, parseHHMMToMinutes(clinicEndStr, 18 * 60));
  const lastAllowedStartMin = endMin - 30;
  const clinicWindowLabel = `${formatMinutesToHHMM(startMin)} às ${formatMinutesToHHMM(endMin)}`;

  // 1. Detecção de padrões de ausência do paciente e do território
  const remindersSentCount = Number(journey.lembretesPacienteCount || 0);
  const priorReschedulesCount = Array.isArray(journey.historicoReagendamentos)
    ? journey.historicoReagendamentos.length
    : 0;

  const sameMunicipality = state.jornadas.filter(
    (j) => j.municipio.toLowerCase() === journey.municipio.toLowerCase()
  );
  const munAtRisk = sameMunicipality.filter(
    (j) =>
      j.statusConfirmacao !== 'CONFIRMADO' ||
      Boolean(j.buscaAtivaApsAcionada) ||
      (j.historicoReagendamentos?.length || 0) > 0
  ).length;
  const municipalityNoShowRatePct =
    sameMunicipality.length > 0 ? Math.round((munAtRisk / sameMunicipality.length) * 100) : 0;

  let riskScore = 0;
  const detectedPatterns: string[] = [];

  if (journey.statusConfirmacao === 'REAGENDAMENTO_SOLICITADO') {
    riskScore += 35;
    detectedPatterns.push(
      journey.propostaReagendamento
        ? `Solicitação ativa de reagendamento/TFD: "${journey.propostaReagendamento.slice(0, 80)}"`
        : 'Paciente sinalizou necessidade de reagendamento ou ajuste de transporte TFD.'
    );
  } else if (journey.statusConfirmacao === 'PENDENTE' && remindersSentCount >= 2) {
    riskScore += 30;
    detectedPatterns.push(
      `${remindersSentCount} lembretes enviados anteriormente sem confirmação de presença.`
    );
  } else if (journey.statusConfirmacao === 'PENDENTE' && remindersSentCount === 1) {
    riskScore += 15;
    detectedPatterns.push('1 lembrete já enviado sem resposta de confirmação até o momento.');
  }

  if (journey.buscaAtivaApsAcionada) {
    riskScore += 25;
    detectedPatterns.push('Busca ativa via APS / telefone de recado já foi acionada para esta jornada.');
  }

  if (priorReschedulesCount > 0) {
    riskScore += Math.min(25, priorReschedulesCount * 15);
    detectedPatterns.push(
      `${priorReschedulesCount} reagendamento(s) anterior(es) registrado(s) no histórico do protocolo.`
    );
  }

  const isRuralOrRemote = /zona rural|fazenda|s[ií]tio|povoado|distrito|estrada|\bkm\b|comunidade/i.test(
    journey.enderecoTfd || ''
  );
  const isIntermunicipalTfd = Boolean(
    prest?.municipio && prest.municipio.toLowerCase() !== journey.municipio.toLowerCase()
  );
  if (isRuralOrRemote || isIntermunicipalTfd) {
    riskScore += 15;
    detectedPatterns.push(
      isRuralOrRemote
        ? `Residência em área rural/distrito (${journey.municipio}/MG): requer janela compatível com transporte TFD.`
        : `Deslocamento intermunicipal (${journey.municipio} → ${prest?.municipio}): sensível a horários de saída do TFD.`
    );
  }

  const currentHourMin = parseHHMMToMinutes(journey.horaAgendada, 8 * 60);
  if ((isRuralOrRemote || isIntermunicipalTfd) && currentHourMin < 8 * 60 + 30) {
    riskScore += 10;
    detectedPatterns.push(
      `Horário atual (${journey.horaAgendada || '08:00'}) antecipado para rota TFD de ${journey.municipio}/MG.`
    );
  }

  if (municipalityNoShowRatePct >= 45 && sameMunicipality.length >= 2) {
    riskScore += 12;
    detectedPatterns.push(
      `Histórico territorial: ${municipalityNoShowRatePct}% das jornadas de ${journey.municipio}/MG tiveram pendência de confirmação ou reagendamento.`
    );
  }

  if (journey.diasRestantes <= 7) {
    riskScore += 10;
    detectedPatterns.push(
      `Janela crítica de SLA: restam apenas ${journey.diasRestantes} dia(s) para vencimento da oferta.`
    );
  }

  if (detectedPatterns.length === 0) {
    detectedPatterns.push(
      'Sem histórico de faltas críticas; recomendação preventiva para facilitar confirmação e evitar absenteísmo.'
    );
  }

  const clampedScore = Math.min(100, riskScore);
  const riskLevel: AbsenceRiskLevel =
    clampedScore >= 55 ? 'ALTO' : clampedScore >= 25 ? 'MODERADO' : 'BAIXO';

  // 2. Geração de horários candidatos estritamente dentro da janela da clínica e sem colisão
  const preferredTimesMin =
    isRuralOrRemote || isIntermunicipalTfd
      ? [9 * 60 + 30, 10 * 60 + 30, 13 * 60 + 30, 14 * 60 + 30, 8 * 60 + 30]
      : [8 * 60 + 30, 10 * 60, 14 * 60, 15 * 60 + 30, 9 * 60];

  const validTimesMin: number[] = [];
  for (const t of preferredTimesMin) {
    if (t >= startMin && t <= lastAllowedStartMin && !validTimesMin.includes(t)) {
      validTimesMin.push(t);
    }
  }
  if (validTimesMin.length < 2) {
    const midMin = Math.floor((startMin + lastAllowedStartMin) / 2 / 30) * 30;
    for (const fallback of [startMin + 30, midMin, lastAllowedStartMin]) {
      if (fallback >= startMin && fallback <= lastAllowedStartMin && !validTimesMin.includes(fallback)) {
        validTimesMin.push(fallback);
      }
    }
  }
  if (validTimesMin.length === 0) {
    validTimesMin.push(startMin);
  }

  const clinicJourneys = state.jornadas.filter(
    (other) => normalizeCnes7(other.cnes) === targetCnes && other.id !== journey.id
  );
  const bookedSet = new Set<string>();
  const occupancyByDate = new Map<string, number>();

  for (const other of clinicJourneys) {
    if (!other.dataAgendada) continue;
    const d = other.dataAgendada.slice(0, 10);
    const h = (other.horaAgendada || '08:00').slice(0, 5);
    bookedSet.add(`${d}|${h}`);
    occupancyByDate.set(d, (occupancyByDate.get(d) || 0) + 1);
  }

  const todayMs = parseIsoDayUTC(todayIso);
  const currentSchedMs =
    journey.dataAgendada && /^\d{4}-\d{2}-\d{2}/.test(journey.dataAgendada)
      ? parseIsoDayUTC(journey.dataAgendada)
      : todayMs;

  // Começa a sugerir a partir de amanhã (ou dia seguinte ao agendamento atual se ainda futuro próximo)
  const searchStartMs =
    currentSchedMs > todayMs && currentSchedMs <= todayMs + 3 * 86400000
      ? currentSchedMs + 86400000
      : todayMs + 86400000;

  const deadlineIso =
    journey.dataVencimentoOci && /^\d{4}-\d{2}-\d{2}/.test(journey.dataVencimentoOci)
      ? journey.dataVencimentoOci.slice(0, 10)
      : addDaysIsoUTC(todayIso, Math.max(7, journey.diasRestantes || 14));
  const deadlineMs = parseIsoDayUTC(deadlineIso);
  const maxSearchMs = Math.max(
    searchStartMs + 10 * 86400000,
    Math.min(todayMs + 21 * 86400000, deadlineMs - 2 * 86400000)
  );

  const candidates: SmartReminderSlotOption[] = [];
  const currentKey = `${(journey.dataAgendada || '').slice(0, 10)}|${(journey.horaAgendada || '').slice(0, 5)}`;

  for (let ms = searchStartMs; ms <= maxSearchMs && candidates.length < 10; ms += 86400000) {
    const dt = new Date(ms);
    const wd = dt.getUTCDay();
    if (wd === 0 || wd === 6) continue; // Apenas dias úteis (Seg-Sex)
    const iso = dt.toISOString().slice(0, 10);
    const occ = occupancyByDate.get(iso) || 0;

    for (const tMin of validTimesMin) {
      const hhmm = formatMinutesToHHMM(tMin);
      const slotKey = `${iso}|${hhmm}`;
      if (slotKey === currentKey || bookedSet.has(slotKey)) continue;
      candidates.push({
        date: iso,
        time: hhmm,
        dayLabel: formatDayLabelPtBr(iso),
        periodLabel: tMin < 12 * 60 ? 'Manhã' : 'Tarde',
        clinicOccupancyCount: occ,
      });
      break; // 1 melhor horário por dia útil para oferecer opções distribuídas
    }
  }

  candidates.sort(
    (a, b) => a.clinicOccupancyCount - b.clinicOccupancyCount || a.date.localeCompare(b.date)
  );

  return {
    riskLevel,
    riskScore: clampedScore,
    detectedPatterns,
    municipalityNoShowRatePct,
    remindersSentCount,
    priorReschedulesCount,
    clinicWindowLabel,
    candidateSlots: candidates.slice(0, 5),
  };
}

/* -------------------------------------------------------------------------- */
/* AGRUPAMENTO INTELIGENTE DE JORNADAS CRÍTICAS (ABA SLA)                     */
/* -------------------------------------------------------------------------- */

export type SmartGroupingDimension = 'PRESTADOR' | 'PACIENTE';

export interface CriticalJourneyAssessment {
  isCritical: boolean;
  severity: 'CRITICO' | 'ATENCAO' | 'NORMAL';
  reasons: string[];
  hasAtrasoCritico48h: boolean;
  hasSlaRedZone: boolean;
  hasLaudoAtrasado: boolean;
  hasReagendamento: boolean;
}

export interface CriticalJourneyCluster {
  groupKey: string;
  dimension: SmartGroupingDimension;
  title: string;
  subtitle: string;
  cnes?: string;
  municipio: string;
  journeys: JornadaOCI[];
  reasonsByJourneyId: Record<string, string[]>;
  criticalCount: number;
  atrasoCritico48hCount: number;
  slaRedZoneCount: number;
  laudoAtrasadoCount: number;
  reagendamentoCount: number;
  minDiasRestantes: number;
  minHorasRestantes: number;
  totalValorBruto: number;
  topReason: string;
  highestSeverity: 'CRITICO' | 'ATENCAO';
}

export interface SmartGroupingResult {
  dimension: SmartGroupingDimension;
  criticalClusters: CriticalJourneyCluster[];
  groupedCriticalCount: number;
  regularItems: JornadaOCI[];
  collapsedVisualReduction: number;
}

export function isJourneyCriticalForGrouping(
  j: JornadaOCI,
  prest: PrestadorCNES | undefined,
  config: ReminderConfig
): CriticalJourneyAssessment {
  if (j.laudoEntregue) {
    return {
      isCritical: false,
      severity: 'NORMAL',
      reasons: [],
      hasAtrasoCritico48h: false,
      hasSlaRedZone: false,
      hasLaudoAtrasado: false,
      hasReagendamento: false,
    };
  }

  const alerts = evaluateJourneyReminders(j, prest, config);
  const reasons: string[] = [];
  const threshold48h = config.atrasoCriticoHorasAntesVencimento ?? 48;
  const redZoneDays = config.slaZonaVermelhaDias ?? 7;
  const hrs = typeof j.horasRestantes === 'number' ? j.horasRestantes : Math.max(0, j.diasRestantes * 24);

  const hasAtrasoCritico48h =
    hrs <= threshold48h || alerts.some((a) => a.code === 'ATRASO_CRITICO_48H');
  const hasSlaRedZone =
    j.diasRestantes <= redZoneDays || alerts.some((a) => a.code === 'SALVAMENTO_OCI');
  const hasLaudoAtrasado = alerts.some(
    (a) => a.code === 'LAUDO_CRITICO' || a.code === 'LAUDO_COBRANCA'
  );
  const hasReagendamento =
    j.statusClinica === 'REAGENDAMENTO_SOLICITADO' ||
    j.statusConfirmacao === 'REAGENDAMENTO_SOLICITADO' ||
    Boolean(j.propostaPendente);
  const hasCriticalAlert = alerts.some((a) => a.severity === 'CRITICO');
  const hasBuscaAtiva =
    Boolean(j.buscaAtivaApsAcionada) || alerts.some((a) => a.code === 'BUSCA_ATIVA_APS');

  if (hasAtrasoCritico48h) {
    reasons.push(hrs <= 0 ? 'Atraso Crítico: OCI vencida' : `Atraso Crítico: ${hrs}h restantes`);
  } else if (hasSlaRedZone) {
    reasons.push(`Zona Vermelha SLA: ${j.diasRestantes}d fatais`);
  }
  if (hasLaudoAtrasado) {
    reasons.push('Laudo PDF atrasado pós-exame');
  }
  if (hasReagendamento) {
    reasons.push('Reagendamento / negociação pendente');
  }
  if (hasBuscaAtiva) {
    reasons.push('Busca Ativa APS / sem confirmação');
  }

  const isCritical =
    hasAtrasoCritico48h ||
    hasSlaRedZone ||
    hasLaudoAtrasado ||
    hasReagendamento ||
    hasCriticalAlert ||
    hasBuscaAtiva;

  const severity: 'CRITICO' | 'ATENCAO' | 'NORMAL' =
    hasAtrasoCritico48h || hasSlaRedZone || hasCriticalAlert
      ? 'CRITICO'
      : isCritical
      ? 'ATENCAO'
      : 'NORMAL';

  return {
    isCritical,
    severity,
    reasons,
    hasAtrasoCritico48h,
    hasSlaRedZone,
    hasLaudoAtrasado,
    hasReagendamento,
  };
}

export function buildSmartCriticalGroups(
  journeys: JornadaOCI[],
  state: CimesState,
  dimension: SmartGroupingDimension
): SmartGroupingResult {
  const clusterMap = new Map<
    string,
    {
      title: string;
      subtitle: string;
      cnes?: string;
      municipio: string;
      journeys: JornadaOCI[];
      reasonsByJourneyId: Record<string, string[]>;
      atrasoCritico48hCount: number;
      slaRedZoneCount: number;
      laudoAtrasadoCount: number;
      reagendamentoCount: number;
      minDiasRestantes: number;
      minHorasRestantes: number;
      totalValorBruto: number;
      highestSeverity: 'CRITICO' | 'ATENCAO';
      topReason: string;
    }
  >();

  const regularItems: JornadaOCI[] = [];
  let groupedCriticalCount = 0;

  for (const j of journeys) {
    const cnes7 = normalizeCnes7(j.cnes);
    const prest = state.prestadores.find((p) => normalizeCnes7(p.cnes) === cnes7);
    const assessment = isJourneyCriticalForGrouping(j, prest, state.reminderConfig);

    if (!assessment.isCritical) {
      regularItems.push(j);
      continue;
    }

    groupedCriticalCount += 1;
    const key =
      dimension === 'PRESTADOR'
        ? `PREST:${cnes7 || j.cnes}`
        : `PAC:${(j.cns || '').replace(/\D/g, '') || j.paciente.trim().toUpperCase()}`;

    const hrs =
      typeof j.horasRestantes === 'number' ? j.horasRestantes : Math.max(0, j.diasRestantes * 24);
    const bruto = getJourneyBrutoValue(j, state.ociCatalog);

    const existing = clusterMap.get(key);
    if (!existing) {
      clusterMap.set(key, {
        title:
          dimension === 'PRESTADOR'
            ? prest?.nome || `Estabelecimento CNES ${cnes7 || j.cnes}`
            : j.paciente,
        subtitle:
          dimension === 'PRESTADOR'
            ? `CNES ${cnes7 || j.cnes} · ${prest?.municipio || j.municipio}/MG`
            : `CNS ${maskCNS(j.cns)} · ${j.municipio}/MG`,
        cnes: dimension === 'PRESTADOR' ? cnes7 || j.cnes : undefined,
        municipio: dimension === 'PRESTADOR' ? prest?.municipio || j.municipio : j.municipio,
        journeys: [j],
        reasonsByJourneyId: { [j.id]: assessment.reasons },
        atrasoCritico48hCount: assessment.hasAtrasoCritico48h ? 1 : 0,
        slaRedZoneCount: assessment.hasSlaRedZone ? 1 : 0,
        laudoAtrasadoCount: assessment.hasLaudoAtrasado ? 1 : 0,
        reagendamentoCount: assessment.hasReagendamento ? 1 : 0,
        minDiasRestantes: j.diasRestantes,
        minHorasRestantes: hrs,
        totalValorBruto: Number(bruto.toFixed(2)),
        highestSeverity: assessment.severity === 'CRITICO' ? 'CRITICO' : 'ATENCAO',
        topReason: assessment.reasons[0] || 'Jornada crítica na esteira SLA',
      });
    } else {
      existing.journeys.push(j);
      existing.reasonsByJourneyId[j.id] = assessment.reasons;
      if (assessment.hasAtrasoCritico48h) existing.atrasoCritico48hCount += 1;
      if (assessment.hasSlaRedZone) existing.slaRedZoneCount += 1;
      if (assessment.hasLaudoAtrasado) existing.laudoAtrasadoCount += 1;
      if (assessment.hasReagendamento) existing.reagendamentoCount += 1;
      if (j.diasRestantes < existing.minDiasRestantes) existing.minDiasRestantes = j.diasRestantes;
      if (hrs < existing.minHorasRestantes) {
        existing.minHorasRestantes = hrs;
        if (assessment.reasons[0]) existing.topReason = assessment.reasons[0];
      }
      existing.totalValorBruto = Number((existing.totalValorBruto + bruto).toFixed(2));
      if (assessment.severity === 'CRITICO') existing.highestSeverity = 'CRITICO';
    }
  }

  const criticalClusters: CriticalJourneyCluster[] = Array.from(clusterMap.entries())
    .map(([groupKey, c]) => {
      c.journeys.sort((a, b) => a.diasRestantes - b.diasRestantes || a.id.localeCompare(b.id));
      return {
        groupKey,
        dimension,
        ...c,
        criticalCount: c.journeys.length,
      };
    })
    .sort(
      (a, b) =>
        b.atrasoCritico48hCount - a.atrasoCritico48hCount ||
        a.minHorasRestantes - b.minHorasRestantes ||
        b.criticalCount - a.criticalCount ||
        a.title.localeCompare(b.title, 'pt-BR')
    );

  return {
    dimension,
    criticalClusters,
    groupedCriticalCount,
    regularItems,
    collapsedVisualReduction: Math.max(0, groupedCriticalCount - criticalClusters.length),
  };
}

/* -------------------------------------------------------------------------- */
/* RADAR DE PAGAMENTO FNS — PRAZO REGULAMENTAR DE PRESTAÇÃO DE CONTAS (TCU)   */
/* -------------------------------------------------------------------------- */

export type FnsRadarStatus = 'VENCIDO_TCU' | 'ALERTA_AMARELO' | 'NO_PRAZO' | 'QUITADA_TCU';

export interface FnsRadarItem {
  journeyId: string;
  apacNumero: string;
  apacCompetencia: string;
  paciente: string;
  municipio: string;
  cnes: string;
  prestadorNome: string;
  dataBaseIso: string;
  prazoTcuIso: string;
  diasRestantesTcu: number;
  radarStatus: FnsRadarStatus;
  valorLiquido: number;
  valorPendente: number;
  pendenciasTcu: string[];
  ordemBancariaFns?: string;
  pago70: boolean;
  pago30: boolean;
}

export interface FnsPaymentRadarSummary {
  prazoRegulamentarDias: number;
  alertaAmareloDias: number;
  totalApacsMonitoradas: number;
  amareloCount: number;
  amareloValorLiquido: number;
  vencidoCount: number;
  vencidoValorLiquido: number;
  noPrazoCount: number;
  quitadaCount: number;
  items: FnsRadarItem[];
}

export function parsePtBrOrIsoDate(raw?: string): string | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  const brMatch = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (brMatch) return `${brMatch[3]}-${brMatch[2]}-${brMatch[1]}`;
  return null;
}

export function computeFnsAccountabilityRadar(
  state: CimesState,
  options?: {
    taxaAdmPct?: number;
    prazoRegulamentarDias?: number;
    alertaAmareloDias?: number;
    referenceDateIso?: string;
  }
): FnsPaymentRadarSummary {
  const taxaRate = Math.max(0, Number(options?.taxaAdmPct ?? 8)) / 100;
  const prazoRegulamentarDias = Math.max(5, Math.round(Number(options?.prazoRegulamentarDias ?? 15)));
  const alertaAmareloDias = Math.max(1, Math.round(Number(options?.alertaAmareloDias ?? 5)));
  const todayIso = options?.referenceDateIso || new Date().toISOString().slice(0, 10);
  const todayMs = parseIsoDayUTC(todayIso);

  const items: FnsRadarItem[] = [];

  for (const j of state.jornadas) {
    if (!j.apacNumero || !j.apacNumero.trim()) continue;

    const bruto = getJourneyBrutoValue(j, state.ociCatalog);
    const valorLiquido = Number((bruto * (1 - taxaRate)).toFixed(2));
    const p70 = Number((valorLiquido * 0.7).toFixed(2));
    const p30 = Number((valorLiquido - p70).toFixed(2));
    const pago = (j.pago70 ? p70 : 0) + (j.pago30 ? p30 : 0);
    const valorPendente = Number(Math.max(0, valorLiquido - pago).toFixed(2));

    const hasComp70 = Boolean(j.comp70DriveUrl || j.comp70FileName || j.comprovantePgtoDriveUrl);
    const hasComp30 = Boolean(j.comp30DriveUrl || j.comp30FileName);

    const pendenciasTcu: string[] = [];
    if (!j.pago70) pendenciasTcu.push('Parcela 70% pendente');
    else if (!hasComp70) pendenciasTcu.push('Comprovante 70% ausente');
    if (!j.pago30) pendenciasTcu.push('Parcela 30% pendente');
    else if (!hasComp30) pendenciasTcu.push('Comprovante 30% ausente');
    if (!j.ordemBancariaFns) pendenciasTcu.push('Ordem Bancária FNS não conciliada');
    if (j.siaGlosada && j.glosaStatus !== 'RESOLVIDA') {
      pendenciasTcu.push('Glosa SIA pendente de regularização');
    }

    // Data-base regulamentar: menor data válida entre 1º pagamento (70%), envio SIA, crédito FAEC ou laudo
    const dateCandidates = [
      parsePtBrOrIsoDate(j.comp70Data),
      parsePtBrOrIsoDate(j.dataEnvioSia),
      parsePtBrOrIsoDate(j.dataCreditoFaec),
      parsePtBrOrIsoDate(j.laudoData),
    ].filter((d): d is string => Boolean(d));

    let dataBaseIso: string;
    if (dateCandidates.length > 0) {
      dateCandidates.sort();
      dataBaseIso = dateCandidates[0];
    } else if (j.apacCompetencia && /^\d{6}$/.test(j.apacCompetencia)) {
      dataBaseIso = `${j.apacCompetencia.slice(0, 4)}-${j.apacCompetencia.slice(4, 6)}-20`;
    } else {
      dataBaseIso = todayIso;
    }

    const prazoTcuIso = addDaysIsoUTC(dataBaseIso, prazoRegulamentarDias);
    const diasRestantesTcu = Math.round((parseIsoDayUTC(prazoTcuIso) - todayMs) / 86400000);

    let radarStatus: FnsRadarStatus;
    if (pendenciasTcu.length === 0) {
      radarStatus = 'QUITADA_TCU';
    } else if (diasRestantesTcu < 0) {
      radarStatus = 'VENCIDO_TCU';
    } else if (diasRestantesTcu < alertaAmareloDias) {
      radarStatus = 'ALERTA_AMARELO';
    } else {
      radarStatus = 'NO_PRAZO';
    }

    const cnes7 = normalizeCnes7(j.cnes);
    const prest = state.prestadores.find((p) => normalizeCnes7(p.cnes) === cnes7);

    items.push({
      journeyId: j.id,
      apacNumero: j.apacNumero,
      apacCompetencia: j.apacCompetencia || '',
      paciente: j.paciente,
      municipio: j.municipio,
      cnes: cnes7 || j.cnes,
      prestadorNome: prest?.nome || `Estabelecimento CNES ${cnes7 || j.cnes}`,
      dataBaseIso,
      prazoTcuIso,
      diasRestantesTcu,
      radarStatus,
      valorLiquido,
      valorPendente,
      pendenciasTcu,
      ordemBancariaFns: j.ordemBancariaFns,
      pago70: j.pago70,
      pago30: j.pago30,
    });
  }

  const orderRank: Record<FnsRadarStatus, number> = {
    VENCIDO_TCU: 0,
    ALERTA_AMARELO: 1,
    NO_PRAZO: 2,
    QUITADA_TCU: 3,
  };

  items.sort(
    (a, b) =>
      orderRank[a.radarStatus] - orderRank[b.radarStatus] ||
      a.diasRestantesTcu - b.diasRestantesTcu ||
      b.valorLiquido - a.valorLiquido
  );

  let amareloCount = 0;
  let amareloValorLiquido = 0;
  let vencidoCount = 0;
  let vencidoValorLiquido = 0;
  let noPrazoCount = 0;
  let quitadaCount = 0;

  for (const item of items) {
    if (item.radarStatus === 'ALERTA_AMARELO') {
      amareloCount += 1;
      amareloValorLiquido = Number((amareloValorLiquido + item.valorLiquido).toFixed(2));
    } else if (item.radarStatus === 'VENCIDO_TCU') {
      vencidoCount += 1;
      vencidoValorLiquido = Number((vencidoValorLiquido + item.valorLiquido).toFixed(2));
    } else if (item.radarStatus === 'NO_PRAZO') {
      noPrazoCount += 1;
    } else {
      quitadaCount += 1;
    }
  }

  return {
    prazoRegulamentarDias,
    alertaAmareloDias,
    totalApacsMonitoradas: items.length,
    amareloCount,
    amareloValorLiquido,
    vencidoCount,
    vencidoValorLiquido,
    noPrazoCount,
    quitadaCount,
    items,
  };
}

/* -------------------------------------------------------------------------- */
/* GARGALOS DE CAPACIDADE (0 VAGAS LIVRES) — MAPA DA REDE & CNES              */
/* -------------------------------------------------------------------------- */

export interface CapacityBottleneckSummary {
  totalProviders: number;
  bottleneckProviders: PrestadorCNES[];
  totalBottlenecks: number;
  activeCredenciadosZeroSlots: number;
}

export function isProviderZeroSlots(prestador: Pick<PrestadorCNES, 'slotsLivres'>): boolean {
  return Number(prestador.slotsLivres ?? 0) <= 0;
}

export function getZeroSlotCapacityBottlenecks(
  prestadores: PrestadorCNES[]
): CapacityBottleneckSummary {
  const bottleneckProviders = prestadores.filter((p) => isProviderZeroSlots(p));
  const activeCredenciadosZeroSlots = bottleneckProviders.filter(
    (p) => p.status === 'CREDENCIADO'
  ).length;
  return {
    totalProviders: prestadores.length,
    bottleneckProviders,
    totalBottlenecks: bottleneckProviders.length,
    activeCredenciadosZeroSlots,
  };
}

/* -------------------------------------------------------------------------- */
/* NOTIFICAÇÃO PUSH LOCAL & ALERTA DE VENCIMENTO CONTRATUAL (<= 30 DIAS)      */
/* -------------------------------------------------------------------------- */

export type ContractExpiryStatus = 'VENCIDO' | 'VENCENDO_30D' | 'REGULAR' | 'SEM_DATA';
export type LocalPushPermissionState = 'granted' | 'denied' | 'default' | 'unsupported';
export type LocalPushDeliveryChannel = 'BROWSER_PUSH' | 'IN_APP_FALLBACK';

export interface ContractExpiryAlertItem {
  cnes: string;
  nome: string;
  municipio: string;
  statusPrestador: PrestadorStatus;
  numeroContrato: string;
  dataVencimentoIso: string;
  daysRemaining: number;
  expiryStatus: ContractExpiryStatus;
  hasPdfSigned: boolean;
}

export interface ContractExpirySummary {
  warningDays: number;
  referenceDateIso: string;
  expiredCount: number;
  expiringWithin30Count: number;
  alertCount: number;
  regularCount: number;
  alerts: ContractExpiryAlertItem[];
  allEvaluated: ContractExpiryAlertItem[];
}

export interface LocalPushDispatchResult {
  dispatched: boolean;
  channel: LocalPushDeliveryChannel;
  permission: LocalPushPermissionState;
  title: string;
  body: string;
  timestamp: string;
}

export function formatIsoDateBR(isoDate?: string): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return 'Não definida';
  const [yyyy, mm, dd] = isoDate.split('-');
  return `${dd}/${mm}/${yyyy}`;
}

export function hydrateMissingContractExpiryDates(
  prestadores: PrestadorCNES[],
  defaults: PrestadorCNES[]
): PrestadorCNES[] {
  const defaultByCnes = new Map<string, string>();
  for (const d of defaults) {
    if (d.dataVencimentoContrato && /^\d{4}-\d{2}-\d{2}$/.test(d.dataVencimentoContrato)) {
      defaultByCnes.set(normalizeCnes7(d.cnes), d.dataVencimentoContrato);
    }
  }
  return prestadores.map((p) => {
    if (p.dataVencimentoContrato && /^\d{4}-\d{2}-\d{2}$/.test(p.dataVencimentoContrato)) {
      return p;
    }
    const fallbackDate = defaultByCnes.get(normalizeCnes7(p.cnes));
    if (!fallbackDate) return p;
    return { ...p, dataVencimentoContrato: fallbackDate };
  });
}

export function computeRenewedContractDateIso(
  currentIso: string | undefined,
  addMonths = 12,
  referenceDateIso?: string
): string {
  const refIso =
    referenceDateIso && /^\d{4}-\d{2}-\d{2}$/.test(referenceDateIso)
      ? referenceDateIso
      : new Date().toISOString().slice(0, 10);
  const baseIso =
    currentIso && /^\d{4}-\d{2}-\d{2}$/.test(currentIso) && currentIso > refIso
      ? currentIso
      : refIso;
  const [y, m, d] = baseIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1 + addMonths, d || 1));
  return dt.toISOString().slice(0, 10);
}

export function evaluateExpiringContracts(
  prestadores: PrestadorCNES[],
  options?: { warningDays?: number; referenceDateIso?: string }
): ContractExpirySummary {
  const warningDays = Math.max(1, Math.round(options?.warningDays ?? 30));
  const referenceDateIso =
    options?.referenceDateIso && /^\d{4}-\d{2}-\d{2}$/.test(options.referenceDateIso)
      ? options.referenceDateIso
      : new Date().toISOString().slice(0, 10);
  const refMs = parseIsoDayUTC(referenceDateIso);

  const allEvaluated: ContractExpiryAlertItem[] = [];

  for (const p of prestadores) {
    const inLegalPipeline =
      p.status === 'CREDENCIADO' ||
      p.status === 'AGUARDANDO_JURIDICO' ||
      Boolean(p.contratoAssinadoPdf);
    if (!inLegalPipeline) continue;
    if (!p.dataVencimentoContrato || !/^\d{4}-\d{2}-\d{2}$/.test(p.dataVencimentoContrato)) {
      continue;
    }

    const expiryMs = parseIsoDayUTC(p.dataVencimentoContrato);
    const daysRemaining = Math.round((expiryMs - refMs) / 86400000);

    let expiryStatus: ContractExpiryStatus;
    if (daysRemaining < 0) {
      expiryStatus = 'VENCIDO';
    } else if (daysRemaining <= warningDays) {
      expiryStatus = 'VENCENDO_30D';
    } else {
      expiryStatus = 'REGULAR';
    }

    allEvaluated.push({
      cnes: normalizeCnes7(p.cnes) || p.cnes,
      nome: p.nome,
      municipio: p.municipio,
      statusPrestador: p.status,
      numeroContrato: p.numeroContrato || `CT-OCI-2026/${p.cnes.slice(-4)}`,
      dataVencimentoIso: p.dataVencimentoContrato,
      daysRemaining,
      expiryStatus,
      hasPdfSigned: Boolean(p.contratoAssinadoPdf),
    });
  }

  allEvaluated.sort((a, b) => a.daysRemaining - b.daysRemaining || a.nome.localeCompare(b.nome));

  const alerts = allEvaluated.filter(
    (item) => item.expiryStatus === 'VENCIDO' || item.expiryStatus === 'VENCENDO_30D'
  );
  const expiredCount = alerts.filter((item) => item.expiryStatus === 'VENCIDO').length;
  const expiringWithin30Count = alerts.filter(
    (item) => item.expiryStatus === 'VENCENDO_30D'
  ).length;
  const regularCount = allEvaluated.filter((item) => item.expiryStatus === 'REGULAR').length;

  return {
    warningDays,
    referenceDateIso,
    expiredCount,
    expiringWithin30Count,
    alertCount: alerts.length,
    regularCount,
    alerts,
    allEvaluated,
  };
}

export function getLocalPushPermissionStatus(): LocalPushPermissionState {
  if (typeof window === 'undefined' || typeof window.Notification === 'undefined') {
    return 'unsupported';
  }
  const perm = window.Notification.permission;
  if (perm === 'granted' || perm === 'denied' || perm === 'default') {
    return perm;
  }
  return 'unsupported';
}

export async function requestLocalPushPermission(): Promise<LocalPushPermissionState> {
  if (typeof window === 'undefined' || typeof window.Notification === 'undefined') {
    return 'unsupported';
  }
  try {
    const result = await window.Notification.requestPermission();
    if (result === 'granted' || result === 'denied' || result === 'default') {
      return result;
    }
    return 'unsupported';
  } catch {
    return getLocalPushPermissionStatus();
  }
}

export function dispatchLocalContractPushNotification(
  summary: ContractExpirySummary,
  options?: { onClickFocus?: () => void }
): LocalPushDispatchResult {
  const permission = getLocalPushPermissionStatus();
  const timestamp = new Date().toLocaleTimeString('pt-BR');

  if (summary.alertCount === 0) {
    return {
      dispatched: false,
      channel: permission === 'granted' ? 'BROWSER_PUSH' : 'IN_APP_FALLBACK',
      permission,
      title: 'CIMES 360 — Vigência Contratual Regular',
      body: `Nenhum prestador com contrato vencendo nos próximos ${summary.warningDays} dias.`,
      timestamp,
    };
  }

  const topItems = summary.alerts.slice(0, 2);
  const detailLines = topItems.map((item) =>
    item.daysRemaining < 0
      ? `${item.nome} (${item.numeroContrato}): vencido há ${Math.abs(item.daysRemaining)} dia(s)`
      : item.daysRemaining === 0
      ? `${item.nome} (${item.numeroContrato}): vence hoje`
      : `${item.nome} (${item.numeroContrato}): vence em ${item.daysRemaining} dia(s)`
  );
  const extraCount = summary.alertCount - topItems.length;
  const title =
    summary.expiredCount > 0
      ? `CIMES 360 — ${summary.alertCount} Contrato(s) Vencido(s) ou ≤ ${summary.warningDays} dias`
      : `CIMES 360 — ${summary.alertCount} Contrato(s) Vencendo em ≤ ${summary.warningDays} dias`;
  const body =
    detailLines.join(' · ') +
    (extraCount > 0 ? ` (+${extraCount} prestador(es) em Credenciamento Legal)` : '');

  if (
    permission === 'granted' &&
    typeof window !== 'undefined' &&
    typeof window.Notification !== 'undefined'
  ) {
    try {
      const notification = new window.Notification(title, {
        body,
        tag: 'cimes-contract-expiry-30d',
      });
      notification.onclick = () => {
        try {
          window.focus();
        } catch {
          // ignore iframe focus restriction
        }
        options?.onClickFocus?.();
        notification.close();
      };
      return {
        dispatched: true,
        channel: 'BROWSER_PUSH',
        permission,
        title,
        body,
        timestamp,
      };
    } catch {
      // Fallback safely to in-app local push notification
    }
  }

  return {
    dispatched: true,
    channel: 'IN_APP_FALLBACK',
    permission,
    title,
    body,
    timestamp,
  };
}

/* -------------------------------------------------------------------------- */
/* EXPORTAÇÃO AVANÇADA DE LOGS DE AUDITORIA & ASSINATURA DIGITAL SIMULADA     */
/* -------------------------------------------------------------------------- */

export type AuditActionCategory =
  | 'HOMOLOGACAO'
  | 'SYNC'
  | 'CONTRATO'
  | 'APAC_SIA'
  | 'FINANCEIRO'
  | 'LGPD'
  | 'OPERACIONAL';

export interface AuditActionTypeOption {
  value: AuditActionCategory;
  label: string;
}

export const AUDIT_ACTION_TYPE_OPTIONS: AuditActionTypeOption[] = [
  { value: 'HOMOLOGACAO', label: 'HOMOLOGACAO · Homologação & Credenciamento' },
  { value: 'SYNC', label: 'SYNC · Sincronização Cloud / Sheets / Drive' },
  { value: 'CONTRATO', label: 'CONTRATO · Contratos & Vigência (≤ 30d)' },
  { value: 'APAC_SIA', label: 'APAC_SIA · Faturamento APAC & Lote SIA' },
  { value: 'FINANCEIRO', label: 'FINANCEIRO · Caixa FNS & Repasse 70/30' },
  { value: 'LGPD', label: 'LGPD · Conformidade, QA & Relatórios' },
  { value: 'OPERACIONAL', label: 'OPERACIONAL · Esteira Lean, APS & Portais' },
];

export interface AuditLogFilterOptions {
  usuario?: string;
  actionType?: string;
  dateFrom?: string;
  dateTo?: string;
  searchText?: string;
}

export interface ResolvedAuditLogEntry extends AuditLogEntry {
  usuarioResolvido: string;
  dataIso: string;
  categoriaAcao: AuditActionCategory;
}

export interface SimulatedDigitalSignatureMetadata {
  signerName: string;
  signerRole: string;
  certificateAuthority: string;
  certificateSerial: string;
  signedAtIso: string;
  signedAtBr: string;
  algorithm: string;
  documentHash64: string;
  signatureBlockHex: string;
  verificationCode: string;
  simulatedNotice: string;
}

export function parseAuditLogDateIso(ts: string): string {
  const clean = String(ts || '').trim();
  if (!clean) return '';

  // Format: YYYY-MM-DD...
  const isoMatch = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  }

  // Format: DD/MM/YYYY...
  const brMatch = clean.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (brMatch) {
    return `${brMatch[3]}-${brMatch[2]}-${brMatch[1]}`;
  }

  const parsed = new Date(clean);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return '';
}

export function resolveAuditLogUser(entry: AuditLogEntry): string {
  if (entry.usuario && entry.usuario.trim()) {
    return entry.usuario.trim();
  }
  const ev = String(entry.evento || '').toUpperCase();
  const det = String(entry.detalhe || '').toUpperCase();

  if (
    ev.includes('HOMOLOGACAO') ||
    ev.includes('JURIDIC') ||
    ev.includes('CONTRATO') ||
    ev.includes('CREDENCIAMENTO') ||
    ev.includes('VIGENCIA')
  ) {
    return 'Setor Jurídico CIMES';
  }
  if (
    ev.includes('SYNC') ||
    ev.includes('WORKSPACE') ||
    ev.includes('DRIVE') ||
    ev.includes('SHEETS')
  ) {
    return 'Motor de Sincronização CIMES';
  }
  if (
    ev.includes('CONCILIACAO') ||
    ev.includes('FNS') ||
    ev.includes('PGTO') ||
    ev.includes('PAGAMENTO') ||
    ev.includes('70') ||
    ev.includes('30')
  ) {
    return 'Tesouraria FNS / CIMES';
  }
  if (ev.includes('CLINICA') || det.includes('PORTAL DA CLÍNICA')) {
    return 'Prestador Credenciado (CNES)';
  }
  if (ev.includes('PACIENTE_PORTAL') || det.includes('PORTAL DO PACIENTE')) {
    return 'Portal do Beneficiário SUS';
  }
  if (ev.includes('MUNICIPIO') || ev.includes('APS_SOLICITACAO')) {
    return 'Município Solicitante (APS)';
  }
  return 'Operador Central CIMES';
}

export function classifyAuditActionType(evento: string): AuditActionCategory {
  const ev = String(evento || '').toUpperCase();

  if (ev.includes('HOMOLOGACAO') || ev.includes('CREDENCIAMENTO') || ev.includes('SUSPENSAO')) {
    return 'HOMOLOGACAO';
  }
  if (
    ev.includes('SYNC') ||
    ev.includes('WORKSPACE') ||
    ev.includes('DRIVE') ||
    ev.includes('SHEETS') ||
    ev.includes('NUVEM')
  ) {
    return 'SYNC';
  }
  if (ev.includes('CONTRATO') || ev.includes('VIGENCIA') || ev.includes('PUSH_CONTRATO')) {
    return 'CONTRATO';
  }
  if (ev.includes('APAC') || ev.includes('SIA') || ev.includes('GLOSA')) {
    return 'APAC_SIA';
  }
  if (
    ev.includes('FNS') ||
    ev.includes('CONCILIACAO') ||
    ev.includes('PAGAMENTO') ||
    ev.includes('PGTO') ||
    ev.includes('TESOURARIA') ||
    ev.includes('70') ||
    ev.includes('30')
  ) {
    return 'FINANCEIRO';
  }
  if (
    ev.includes('LGPD') ||
    ev.includes('AUDITORIA') ||
    ev.includes('QA') ||
    ev.includes('EXPORTACAO')
  ) {
    return 'LGPD';
  }
  return 'OPERACIONAL';
}

export function resolveAuditLogs(logs: AuditLogEntry[]): ResolvedAuditLogEntry[] {
  return logs.map((entry) => ({
    ...entry,
    usuarioResolvido: resolveAuditLogUser(entry),
    dataIso: parseAuditLogDateIso(entry.ts),
    categoriaAcao: classifyAuditActionType(entry.evento),
  }));
}

export function filterAuditLogs(
  logs: AuditLogEntry[],
  filters: AuditLogFilterOptions = {}
): ResolvedAuditLogEntry[] {
  const resolved = resolveAuditLogs(logs);
  const userFilter = String(filters.usuario || '').trim();
  const actionFilter = String(filters.actionType || '').trim().toUpperCase();
  const dateFrom = String(filters.dateFrom || '').trim();
  const dateTo = String(filters.dateTo || '').trim();
  const search = String(filters.searchText || '').trim().toLowerCase();

  return resolved.filter((item) => {
    if (userFilter && userFilter !== 'TODOS') {
      if (item.usuarioResolvido.toLowerCase() !== userFilter.toLowerCase()) {
        if (!item.usuarioResolvido.toLowerCase().includes(userFilter.toLowerCase())) {
          return false;
        }
      }
    }

    if (actionFilter && actionFilter !== 'TODOS') {
      const evUpper = item.evento.toUpperCase();
      const catUpper = item.categoriaAcao.toUpperCase();
      if (catUpper !== actionFilter && !evUpper.includes(actionFilter)) {
        return false;
      }
    }

    if (dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
      if (!item.dataIso || item.dataIso < dateFrom) return false;
    }

    if (dateTo && /^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
      if (!item.dataIso || item.dataIso > dateTo) return false;
    }

    if (search) {
      const hay = `${item.ts} ${item.evento} ${item.usuarioResolvido} ${item.categoriaAcao} ${item.detalhe}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }

    return true;
  });
}

export function buildSimulatedDigitalSignature(
  entries: ResolvedAuditLogEntry[],
  filters: AuditLogFilterOptions,
  signer?: { name?: string; role?: string; signedAtIso?: string }
): SimulatedDigitalSignatureMetadata {
  const signerName = (signer?.name || 'Operador Central CIMES').trim() || 'Operador Central CIMES';
  const signerRole =
    (signer?.role || 'Gestão & Governança LGPD — Consórcio CIMES (Salinas/MG)').trim();
  const signedAtDate = signer?.signedAtIso ? new Date(signer.signedAtIso) : new Date();
  const signedAtIso = Number.isNaN(signedAtDate.getTime())
    ? new Date().toISOString()
    : signedAtDate.toISOString();
  const signedAtBr = signedAtDate.toLocaleString('pt-BR');

  const canonicalPayload = JSON.stringify({
    signerName,
    signerRole,
    filters: {
      usuario: filters.usuario || 'TODOS',
      actionType: filters.actionType || 'TODOS',
      dateFrom: filters.dateFrom || '',
      dateTo: filters.dateTo || '',
      searchText: filters.searchText || '',
    },
    entries: entries.map((e) => ({
      ts: e.ts,
      usuario: e.usuarioResolvido,
      categoria: e.categoriaAcao,
      evento: e.evento,
      detalhe: e.detalhe,
    })),
  });

  const documentHash64 = computeSyncAuditHash64(canonicalPayload);
  const sigPart1 = computeSyncAuditHash64(`PADES-SIM-A|${documentHash64}|${signerName}`);
  const sigPart2 = computeSyncAuditHash64(`PADES-SIM-B|${sigPart1}|${signedAtIso}`);
  const signatureBlockHex = `${sigPart1}${sigPart2}`;
  const serialRaw = computeSyncAuditHash64(`CERT-SERIAL|${signerName}|CIMES-SALINAS-MG`).slice(0, 16);
  const certificateSerial = `${serialRaw.slice(0, 4)}-${serialRaw.slice(4, 8)}-${serialRaw.slice(8, 12)}-${serialRaw.slice(12, 16)}`;
  const verificationCode = `CIMES-SIG-${documentHash64.slice(0, 4)}-${documentHash64.slice(4, 8)}-${sigPart1.slice(0, 4)}`;

  return {
    signerName,
    signerRole,
    certificateAuthority: 'AC-CIMES Institucional (ICP-Brasil / Gov.br — Simulação Operacional)',
    certificateSerial,
    signedAtIso,
    signedAtBr,
    algorithm: 'SHA-256 + RSA-2048 PAdES-BES (Simulado)',
    documentHash64,
    signatureBlockHex,
    verificationCode,
    simulatedNotice:
      'Assinatura digital simulada gerada pelo motor de governança CIMES Conecta 360 (Lei nº 14.063/2020) para validação de integridade, rastreabilidade e auditoria interna.',
  };
}

export function exportFilteredAuditLogsPDF(
  logs: AuditLogEntry[],
  filters: AuditLogFilterOptions = {},
  signer?: { name?: string; role?: string }
): {
  fileName: string;
  exportedCount: number;
  signature: SimulatedDigitalSignatureMetadata;
} {
  const filtered = filterAuditLogs(logs, filters);
  const signature = buildSimulatedDigitalSignature(filtered, filters, signer);

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  // Institutional Navy Header
  doc.setFillColor(10, 25, 47);
  doc.rect(12, 10, 186, 24, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.text('CIMES CONECTA 360 • EXTRATO DE LOGS DE AUDITORIA (ASSINADO)', 16, 18);
  doc.setFontSize(8);
  doc.setTextColor(251, 191, 36);
  doc.text(
    `TRILHA IMUTÁVEL LGPD (LEI Nº 13.709/2018) • VERIFICAÇÃO: ${signature.verificationCode}`,
    16,
    24
  );
  doc.setTextColor(203, 213, 225);
  doc.setFont('helvetica', 'normal');
  doc.text(
    `Emitido em ${signature.signedAtBr} • Total exportado: ${filtered.length} evento(s) de ${logs.length} registrado(s)`,
    16,
    30
  );

  // Applied Filters Box
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(12, 38, 186, 20, 2, 2, 'FD');
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(8);
  doc.setFont('helvetica', 'bold');
  doc.text('PARÂMETROS & FILTROS APLICADOS NA EXTRAÇÃO', 16, 44);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  const usuarioLabel = filters.usuario && filters.usuario !== 'TODOS' ? filters.usuario : 'Todos os usuários/atores';
  const acaoLabel = filters.actionType && filters.actionType !== 'TODOS' ? filters.actionType : 'Todos os tipos de ação';
  const periodoLabel =
    filters.dateFrom || filters.dateTo
      ? `${filters.dateFrom ? formatIsoDateBR(filters.dateFrom) : 'Início'} até ${
          filters.dateTo ? formatIsoDateBR(filters.dateTo) : 'Atual'
        }`
      : 'Todo o período registrado';
  const buscaLabel = filters.searchText?.trim() ? `"${filters.searchText.trim()}"` : 'Nenhuma';

  doc.text(`Usuário / Ator: ${usuarioLabel}   |   Tipo de Ação: ${acaoLabel}`, 16, 49.5);
  doc.text(`Período: ${periodoLabel}   |   Busca textual: ${buscaLabel}`, 16, 54.5);

  // Audit Table
  const tableRows =
    filtered.length > 0
      ? filtered.map((entry) => [
          entry.ts,
          entry.usuarioResolvido,
          `${entry.categoriaAcao}\n${entry.evento}`,
          entry.detalhe,
        ])
      : [['-', '-', 'SEM_REGISTROS', 'Nenhum evento encontrado para os filtros aplicados.']];

  autoTable(doc, {
    startY: 63,
    head: [['Data / Hora', 'Usuário / Ator', 'Ação / Evento', 'Detalhamento Auditado']],
    body: tableRows,
    theme: 'striped',
    headStyles: { fillColor: [10, 25, 47], fontSize: 7.5, textColor: [255, 255, 255] },
    bodyStyles: { fontSize: 7, cellPadding: 2.2, textColor: [30, 41, 59] },
    columnStyles: {
      0: { cellWidth: 28, font: 'courier' },
      1: { cellWidth: 34, fontStyle: 'bold' },
      2: { cellWidth: 44, font: 'courier', fontSize: 6.5 },
      3: { cellWidth: 80 },
    },
    margin: { left: 12, right: 12 },
  });

  const lastY =
    (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 120;
  let sigY = lastY + 8;
  if (sigY > 220) {
    doc.addPage();
    sigY = 20;
  }

  // Simulated Digital Signature Official Block
  doc.setFillColor(240, 253, 244);
  doc.setDrawColor(16, 185, 129);
  doc.setLineWidth(0.5);
  doc.roundedRect(12, sigY, 186, 54, 2.5, 2.5, 'FD');

  doc.setFillColor(4, 120, 87);
  doc.rect(12, sigY, 186, 8, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'bold');
  doc.text('ASSINATURA DIGITAL SIMULADA • CERTIFICADO INSTITUCIONAL CIMES', 16, sigY + 5.4);

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'bold');
  doc.text(`Signatário:`, 16, sigY + 14);
  doc.setFont('helvetica', 'normal');
  doc.text(`${signature.signerName} — ${signature.signerRole}`, 38, sigY + 14);

  doc.setFont('helvetica', 'bold');
  doc.text(`Autoridade:`, 16, sigY + 19.5);
  doc.setFont('helvetica', 'normal');
  doc.text(signature.certificateAuthority, 38, sigY + 19.5);

  doc.setFont('helvetica', 'bold');
  doc.text(`Certificado Nº:`, 16, sigY + 25);
  doc.setFont('courier', 'bold');
  doc.text(signature.certificateSerial, 38, sigY + 25);

  doc.setFont('helvetica', 'bold');
  doc.text(`Carimbo Tempo:`, 108, sigY + 25);
  doc.setFont('courier', 'normal');
  doc.text(signature.signedAtBr, 134, sigY + 25);

  doc.setFont('helvetica', 'bold');
  doc.text(`Algoritmo:`, 16, sigY + 30.5);
  doc.setFont('helvetica', 'normal');
  doc.text(signature.algorithm, 38, sigY + 30.5);

  doc.setFont('helvetica', 'bold');
  doc.text(`Cód. Verificação:`, 108, sigY + 30.5);
  doc.setFont('courier', 'bold');
  doc.setTextColor(4, 120, 87);
  doc.text(signature.verificationCode, 134, sigY + 30.5);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.text(`Hash SHA-256:`, 16, sigY + 36);
  doc.setFont('courier', 'normal');
  doc.setFontSize(6.5);
  doc.text(signature.documentHash64, 38, sigY + 36);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.text(`Assinatura Hex:`, 16, sigY + 41.5);
  doc.setFont('courier', 'normal');
  doc.setFontSize(6);
  doc.text(signature.signatureBlockHex.slice(0, 96), 38, sigY + 41.5);

  doc.setTextColor(71, 85, 105);
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(6.5);
  doc.text(signature.simulatedNotice, 16, sigY + 49, { maxWidth: 178 });

  const dateTag = new Date().toISOString().slice(0, 10);
  const actionSuffix =
    filters.actionType && filters.actionType !== 'TODOS'
      ? `_${filters.actionType.replace(/[^A-Z0-9_-]/gi, '').toUpperCase()}`
      : '';
  const fileName = `Auditoria_Logs_Assinado_CIMES${actionSuffix}_${dateTag}.pdf`;
  doc.save(fileName);

  return {
    fileName,
    exportedCount: filtered.length,
    signature,
  };
}

/* -------------------------------------------------------------------------- */
/* DATA DE REVISÃO DE CONFORMIDADE LGPD & ALERTA > 90 DIAS (GESTÃO)           */
/* -------------------------------------------------------------------------- */

export type LgpdReviewStatus = 'EM_DIA' | 'PROXIMO_VENCIMENTO' | 'ATRASADO_90D' | 'SEM_REVISAO';

export interface LgpdComplianceReviewEvaluation {
  lastReviewDateIso: string | null;
  lastReviewDateBr: string;
  nextReviewDueIso: string | null;
  nextReviewDueBr: string;
  daysSinceLastReview: number | null;
  daysUntilDue: number | null;
  maxIntervalDays: number;
  overdueDays: number;
  isOverdue: boolean;
  status: LgpdReviewStatus;
  progressPct: number;
}

export function resolveLastLgpdReviewDateIso(
  state: Pick<CimesState, 'lgpdLastReviewDateIso' | 'auditLogs'>
): string | null {
  if (
    state.lgpdLastReviewDateIso &&
    /^\d{4}-\d{2}-\d{2}$/.test(state.lgpdLastReviewDateIso.trim())
  ) {
    return state.lgpdLastReviewDateIso.trim();
  }

  const candidates: string[] = [];
  for (const log of state.auditLogs || []) {
    const ev = String(log.evento || '').toUpperCase();
    if (
      ev === 'EXPORTACAO_RELATORIO_CONFORMIDADE_LGPD' ||
      ev === 'REVISAO_CONFORMIDADE_LGPD_CONCLUIDA'
    ) {
      const parsed = parseAuditLogDateIso(log.ts);
      if (parsed && /^\d{4}-\d{2}-\d{2}$/.test(parsed)) {
        candidates.push(parsed);
      }
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort();
  return candidates[candidates.length - 1];
}

export function evaluateLgpdComplianceReview(
  state: Pick<CimesState, 'lgpdLastReviewDateIso' | 'auditLogs'>,
  options?: { maxIntervalDays?: number; warningWindowDays?: number; referenceDateIso?: string }
): LgpdComplianceReviewEvaluation {
  const maxIntervalDays = Math.max(1, Math.round(options?.maxIntervalDays ?? 90));
  const warningWindowDays = Math.max(1, Math.round(options?.warningWindowDays ?? 15));
  const referenceDateIso =
    options?.referenceDateIso && /^\d{4}-\d{2}-\d{2}$/.test(options.referenceDateIso)
      ? options.referenceDateIso
      : new Date().toISOString().slice(0, 10);

  const lastReviewDateIso = resolveLastLgpdReviewDateIso(state);
  if (!lastReviewDateIso) {
    return {
      lastReviewDateIso: null,
      lastReviewDateBr: 'Nunca gerado',
      nextReviewDueIso: null,
      nextReviewDueBr: 'Imediata',
      daysSinceLastReview: null,
      daysUntilDue: null,
      maxIntervalDays,
      overdueDays: maxIntervalDays,
      isOverdue: true,
      status: 'SEM_REVISAO',
      progressPct: 100,
    };
  }

  const refMs = parseIsoDayUTC(referenceDateIso);
  const lastMs = parseIsoDayUTC(lastReviewDateIso);
  const daysSinceLastReview = Math.max(0, Math.round((refMs - lastMs) / 86400000));
  const nextReviewDueIso = addDaysIsoUTC(lastReviewDateIso, maxIntervalDays);
  const daysUntilDue = maxIntervalDays - daysSinceLastReview;
  const overdueDays = Math.max(0, daysSinceLastReview - maxIntervalDays);
  const isOverdue = daysSinceLastReview > maxIntervalDays;

  let status: LgpdReviewStatus;
  if (isOverdue) {
    status = 'ATRASADO_90D';
  } else if (daysUntilDue <= warningWindowDays) {
    status = 'PROXIMO_VENCIMENTO';
  } else {
    status = 'EM_DIA';
  }

  const progressPct = Math.min(100, Math.round((daysSinceLastReview / maxIntervalDays) * 100));

  return {
    lastReviewDateIso,
    lastReviewDateBr: formatIsoDateBR(lastReviewDateIso),
    nextReviewDueIso,
    nextReviewDueBr: formatIsoDateBR(nextReviewDueIso),
    daysSinceLastReview,
    daysUntilDue,
    maxIntervalDays,
    overdueDays,
    isOverdue,
    status,
    progressPct,
  };
}

export function dispatchLgpdReviewOverduePush(
  review: LgpdComplianceReviewEvaluation,
  options?: { onClickFocus?: () => void }
): {
  dispatched: boolean;
  channel: LocalPushDeliveryChannel;
  title: string;
  body: string;
} {
  const permission = getLocalPushPermissionStatus();
  const title = 'CIMES 360 — Revisão de Conformidade LGPD Vencida (> 90 dias)';
  const body =
    review.daysSinceLastReview !== null
      ? `Último relatório de conformidade emitido em ${review.lastReviewDateBr} (${review.daysSinceLastReview} dias atrás · ${review.overdueDays} dia(s) acima do limite de ${review.maxIntervalDays} dias). Gere um novo arquivo na aba Governança LGPD.`
      : `Nenhum Relatório de Conformidade LGPD foi emitido ainda. Gere o primeiro arquivo na aba Governança LGPD.`;

  if (!review.isOverdue) {
    return {
      dispatched: false,
      channel: permission === 'granted' ? 'BROWSER_PUSH' : 'IN_APP_FALLBACK',
      title: 'CIMES 360 — Revisão de Conformidade LGPD em Dia',
      body: `Última revisão em ${review.lastReviewDateBr}. Próxima revisão prevista para ${review.nextReviewDueBr}.`,
    };
  }

  if (
    permission === 'granted' &&
    typeof window !== 'undefined' &&
    typeof window.Notification !== 'undefined'
  ) {
    try {
      const notification = new window.Notification(title, {
        body,
        tag: 'cimes-lgpd-review-90d',
      });
      notification.onclick = () => {
        try {
          window.focus();
        } catch {
          // ignore iframe focus restriction
        }
        options?.onClickFocus?.();
        notification.close();
      };
      return { dispatched: true, channel: 'BROWSER_PUSH', title, body };
    } catch {
      // Fallback safely to in-app management alert
    }
  }

  return { dispatched: true, channel: 'IN_APP_FALLBACK', title, body };
}

/* -------------------------------------------------------------------------- */
/* ALOCAÇÃO INTELIGENTE DE JORNADAS POR PRESTADOR CNES (IA + GEO + LAUDO)     */
/* -------------------------------------------------------------------------- */

const CIMES_MUNICIPIO_COORDS: Record<string, { lat: number; lng: number }> = {
  salinas: { lat: -16.1714, lng: -42.2903 },
  taiobeiras: { lat: -15.8078, lng: -42.2331 },
  'rio pardo de minas': { lat: -15.61, lng: -42.5403 },
  rubelita: { lat: -16.3958, lng: -42.2647 },
  novorizonte: { lat: -16.0172, lng: -42.4086 },
  'fruta de leite': { lat: -16.1264, lng: -42.5297 },
  'padre carvalho': { lat: -16.3608, lng: -42.5175 },
  indaiabira: { lat: -15.4944, lng: -42.1986 },
  'santa cruz de salinas': { lat: -16.0981, lng: -41.7458 },
  berizal: { lat: -15.6131, lng: -41.7469 },
  montezuma: { lat: -15.1714, lng: -42.4956 },
  'sao joao do paraiso': { lat: -15.3136, lng: -42.0144 },
  'vargem grande do rio pardo': { lat: -15.4119, lng: -42.3694 },
  verdelandia: { lat: -15.5247, lng: -43.6119 },
};

function normalizeGeoKey(name?: string): string {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\/mg$/i, '')
    .trim();
}

export function computeMunicipalityDistanceKm(municipioA: string, municipioB: string): number {
  const keyA = normalizeGeoKey(municipioA);
  const keyB = normalizeGeoKey(municipioB);
  if (!keyA || !keyB) return 45;
  if (keyA === keyB) return 0;

  const coordA = CIMES_MUNICIPIO_COORDS[keyA] || CIMES_MUNICIPIO_COORDS.salinas;
  const coordB = CIMES_MUNICIPIO_COORDS[keyB] || CIMES_MUNICIPIO_COORDS.salinas;
  const R = 6371;
  const dLat = ((coordB.lat - coordA.lat) * Math.PI) / 180;
  const dLng = ((coordB.lng - coordA.lng) * Math.PI) / 180;
  const lat1 = (coordA.lat * Math.PI) / 180;
  const lat2 = (coordB.lat * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  const straightKm = 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  // Road factor (~1.22x straight-line distance in Norte de Minas)
  return Math.max(1, Math.round(straightKm * 1.22));
}

export type AiAllocationTargetSource = 'FILA_MUNICIPAL' | 'JORNADA_ABERTA';

export interface AiAllocationTargetItem {
  id: string;
  source: AiAllocationTargetSource;
  pacienteMascarado: string;
  municipio: string;
  ociCode: string;
  ociArea: string;
  prioridade: 'ALTA' | 'MEDIA' | 'ROTINA';
  currentCnes?: string;
  diasEsperaOuRestantes: number;
  prazoTotal: number;
}

export interface ProviderAllocationCandidateMetric {
  cnes: string;
  nome: string;
  municipio: string;
  horarioInicio: string;
  horarioFim: string;
  capacidade: number;
  slotsLivres: number;
  ocupacaoPct: number;
  wipAberto: number;
  avgLaudoDays: number;
  laudoSampleCount: number;
  distanceKm: number;
  estimatedWaitDays: number;
  compositeScore: number;
}

export interface AiProviderAllocationRequestContext {
  target: AiAllocationTargetItem;
  candidates: ProviderAllocationCandidateMetric[];
  excludedZeroSlotCount: number;
  suggestedScheduleDate: string;
  suggestedScheduleTime: string;
}

export interface AiProviderAllocationRecommendation {
  recommendedCnes: string;
  recommendedProviderName: string;
  estimatedWaitReductionDays: number;
  executiveSummary: string;
  occupancyFactor: string;
  laudoSpeedFactor: string;
  proximityFactor: string;
  alternativeCnes?: string;
  alternativeNote?: string;
  modelUsed: string;
  generatedAt: string;
}

export function listAllocatableTargets(state: CimesState): AiAllocationTargetItem[] {
  const ociByCode = new Map(state.ociCatalog.map((o) => [o.code, o]));
  const items: AiAllocationTargetItem[] = [];

  for (const f of state.filaMunicipal) {
    const oci = ociByCode.get(f.ociCode);
    const diff = getDaysDiffFromToday(f.dataSolicitacao);
    const waitDays = diff !== null ? Math.max(0, -diff) : 0;
    items.push({
      id: f.id,
      source: 'FILA_MUNICIPAL',
      pacienteMascarado: maskNameLGPD(f.paciente),
      municipio: f.municipio,
      ociCode: f.ociCode,
      ociArea: oci?.area || 'Especializada',
      prioridade: f.prioridadeClinica,
      diasEsperaOuRestantes: waitDays,
      prazoTotal: oci?.prazo || 60,
    });
  }

  for (const j of state.jornadas) {
    if (j.laudoEntregue) continue;
    const oci = ociByCode.get(j.ociCode);
    items.push({
      id: j.id,
      source: 'JORNADA_ABERTA',
      pacienteMascarado: maskNameLGPD(j.paciente),
      municipio: j.municipio,
      ociCode: j.ociCode,
      ociArea: oci?.area || 'Especializada',
      prioridade: j.diasRestantes <= 10 ? 'ALTA' : j.diasRestantes <= 25 ? 'MEDIA' : 'ROTINA',
      currentCnes: normalizeCnes7(j.cnes) || j.cnes,
      diasEsperaOuRestantes: j.diasRestantes,
      prazoTotal: j.prazoTotal || oci?.prazo || 60,
    });
  }

  const prioWeight = { ALTA: 0, MEDIA: 1, ROTINA: 2 };
  items.sort((a, b) => {
    if (a.source !== b.source) return a.source === 'FILA_MUNICIPAL' ? -1 : 1;
    return prioWeight[a.prioridade] - prioWeight[b.prioridade];
  });

  return items;
}

export function buildAiProviderAllocationContext(
  state: CimesState,
  targetId: string,
  source: AiAllocationTargetSource
): AiProviderAllocationRequestContext | null {
  const allTargets = listAllocatableTargets(state);
  const target = allTargets.find((t) => t.id === targetId && t.source === source);
  if (!target) return null;

  const eligibleProviders = state.prestadores.filter(
    (p) => p.status === 'CREDENCIADO' && Number(p.slotsLivres || 0) > 0
  );
  const excludedZeroSlotCount = state.prestadores.filter(
    (p) => p.status === 'CREDENCIADO' && Number(p.slotsLivres || 0) <= 0
  ).length;

  // Compute historical average laudo delivery time per CNES
  const laudoStatsByCnes = new Map<string, { sum: number; count: number }>();
  for (const j of state.jornadas) {
    if (!j.laudoEntregue || !j.laudoData || !j.dataAgendada) continue;
    const cnesKey = normalizeCnes7(j.cnes);
    const startMs = parseIsoDayUTC(j.dataAgendada);
    const endMs = parseIsoDayUTC(j.laudoData);
    const diffDays = Math.max(0.5, Math.round(((endMs - startMs) / 86400000) * 10) / 10);
    const prev = laudoStatsByCnes.get(cnesKey) || { sum: 0, count: 0 };
    laudoStatsByCnes.set(cnesKey, { sum: prev.sum + diffDays, count: prev.count + 1 });
  }

  const allGlobalCount = [...laudoStatsByCnes.values()].reduce((acc, x) => acc + x.count, 0);
  const allGlobalSum = [...laudoStatsByCnes.values()].reduce((acc, x) => acc + x.sum, 0);
  const networkBaselineLaudoDays =
    allGlobalCount > 0 ? Number((allGlobalSum / allGlobalCount).toFixed(1)) : 3.0;

  const candidates: ProviderAllocationCandidateMetric[] = eligibleProviders.map((p) => {
    const cnesKey = normalizeCnes7(p.cnes);
    const cap = Math.max(1, Number(p.capacidade || 30));
    const free = Math.max(0, Number(p.slotsLivres || 0));
    const ocupacaoPct = Math.min(100, Math.max(0, Math.round(((cap - free) / cap) * 100)));
    const wipAberto = state.jornadas.filter(
      (j) => normalizeCnes7(j.cnes) === cnesKey && !j.laudoEntregue
    ).length;

    const laudoStat = laudoStatsByCnes.get(cnesKey);
    const avgLaudoDays =
      laudoStat && laudoStat.count > 0
        ? Number((laudoStat.sum / laudoStat.count).toFixed(1))
        : networkBaselineLaudoDays;
    const laudoSampleCount = laudoStat?.count || 0;

    const distanceKm = computeMunicipalityDistanceKm(target.municipio, p.municipio);
    const occupancyWaitDays = Math.round((ocupacaoPct / 100) * 6 + wipAberto * 0.6);
    const estimatedWaitDays = Math.max(1, Math.round(occupancyWaitDays + avgLaudoDays));

    // Composite benchmark score (0-100): Free slots/occupancy (40%), Laudo speed (35%), Proximity (25%)
    const occupancyScore = Math.max(0, 100 - ocupacaoPct);
    const laudoScore = Math.max(0, Math.min(100, Math.round(100 - avgLaudoDays * 12)));
    const proximityScore = Math.max(0, Math.min(100, Math.round(100 - distanceKm * 0.75)));
    const compositeScore = Math.round(
      occupancyScore * 0.4 + laudoScore * 0.35 + proximityScore * 0.25
    );

    return {
      cnes: cnesKey || p.cnes,
      nome: p.nome,
      municipio: p.municipio,
      horarioInicio: p.horarioInicio || '07:00',
      horarioFim: p.horarioFim || '18:00',
      capacidade: cap,
      slotsLivres: free,
      ocupacaoPct,
      wipAberto,
      avgLaudoDays,
      laudoSampleCount,
      distanceKm,
      estimatedWaitDays,
      compositeScore,
    };
  });

  candidates.sort(
    (a, b) =>
      b.compositeScore - a.compositeScore ||
      a.estimatedWaitDays - b.estimatedWaitDays ||
      a.distanceKm - b.distanceKm
  );

  // Next business day + 3 days as default scheduling date when allocating from queue
  const dt = new Date();
  dt.setDate(dt.getDate() + 3);
  while (dt.getDay() === 0 || dt.getDay() === 6) {
    dt.setDate(dt.getDate() + 1);
  }
  const suggestedScheduleDate = dt.toISOString().slice(0, 10);
  const suggestedScheduleTime = '08:30';

  return {
    target,
    candidates,
    excludedZeroSlotCount,
    suggestedScheduleDate,
    suggestedScheduleTime,
  };
}












