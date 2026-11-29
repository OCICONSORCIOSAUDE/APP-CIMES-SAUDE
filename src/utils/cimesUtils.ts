import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  CimesState,
  CloudConfig,
  FilaMunicipalItem,
  JornadaOCI,
  NewPrestadorPayload,
  OciCatalogItem,
  PrestadorCNES,
  PrestadorUpdatePayload,
  ReminderAlert,
  ReminderAlertCode,
  ReminderConfig,
  SchedulingMessage,
  SchedulingProposal,
} from '../types/cimes';
import { CLOUD_CFG_KEY, DEFAULT_REMINDER_CONFIG, DEFAULT_TOKEN } from '../data/initialState';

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
  const magicLink = `${basePortal}?lote_cnes=${encodeURIComponent(normCnes)}&protocolo=${encodeURIComponent(j.id)}`;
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


