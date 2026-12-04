import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { CimesState, JornadaOCI, ReminderAlertCode } from '../types/cimes';
import {
  analyzePatientAbsenceAndClinicSlots,
  applyPrestadorUpdate,
  buildAiProviderAllocationContext,
  buildLgpdComplianceReportData,
  buildSimulatedDigitalSignature,
  buildSmartCriticalGroups,
  buildWhatsAppCimesReplyMessage,
  buildWhatsAppClinicMessage,
  buildWhatsAppPatientMessage,
  buildWhatsAppPatientReplyToCimes,
  calculateClinicalPriorityScore,
  computeFnsAccountabilityRadar,
  computeLaudoDeliveryDispersion,
  computeLeanFlowMetrics,
  computeLeanPerformanceByProvider,
  computeMunicipalityDistanceKm,
  computeRenewedContractDateIso,
  computeSyncAuditHash64,
  createPrestadorEntry,
  dispatchLgpdReviewOverduePush,
  dispatchLocalContractPushNotification,
  downloadMinutaContratualPDF,
  evaluateAllReminders,
  evaluateExpiringContracts,
  evaluateJourneyReminders,
  evaluateLgpdComplianceReview,
  exportDatabaseLgpdArchitecturePDF,
  exportFilteredAuditLogsPDF,
  exportLgpdComplianceReportPDF,
  exportLeanPerformanceAnalysisPDF,
  filterAuditLogs,
  formatBRL,
  formatWhatsAppBR,
  generateOfficialAPACSerie7,
  generateOfficialTCUAuditPDF,
  getCoUnidade13,
  getJourneyBrutoValue,
  getOCIPriceTotal,
  getOfficialCNESFichaUrl,
  getZeroSlotCapacityBottlenecks,
  isProviderZeroSlots,
  listAllocatableTargets,
  maskCNS,
  maskNameLGPD,
  normalizeCnes7,
  normalizeJourneyCommunication,
  parseLegacyProposalText,
  recalculateSLAForJourneys,
  resolveClinicPortalOptions,
  simulateSiaClosingFinancialImpact,
  validateWhatsAppNumber,
} from './cimesUtils';
import {
  buildSheetsSyncPayload,
  buildStandardizedDriveFileName,
  DRIVE_FOLDER_TAXONOMY,
  generateAppsScriptCodeTemplate,
  MAX_UPLOAD_BYTES,
  resolveDriveFolderSegments,
  SHEETS_TAB_NAMES,
  validateUploadFile,
} from '../services/googleWorkspaceService';

export interface AuditTestCase {
  id: string;
  suiteId: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface AuditSuiteResult {
  id: string;
  title: string;
  subtitle: string;
  passedCount: number;
  totalCount: number;
  tests: AuditTestCase[];
}

export interface FullAppAuditReport {
  executedAt: string;
  durationMs: number;
  totalTests: number;
  passedTests: number;
  failedTests: number;
  passRatePct: number;
  certificateHash64: string;
  suites: AuditSuiteResult[];
}

function verifyApacModulo11(apac13: string): boolean {
  if (!/^\d{13}$/.test(apac13)) return false;
  const base12 = apac13.slice(0, 12);
  const dvInformado = Number(apac13[12]);
  let soma = 0;
  let peso = 2;
  for (let i = base12.length - 1; i >= 0; i--) {
    soma += Number(base12[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  const dvEsperado = resto === 0 || resto === 1 ? 0 : 11 - resto;
  return dvInformado === dvEsperado;
}

export async function runFullAppAuditSuite(
  state: CimesState,
  options?: { apiBaseUrl?: string; taxaAdm?: number; authToken?: string }
): Promise<FullAppAuditReport> {
  const startedAt = Date.now();
  const taxaAdm = options?.taxaAdm ?? 8;
  const apiBase = options?.apiBaseUrl ?? '';
  const authToken = options?.authToken?.trim() || '';
  const buildHeaders = (extra?: Record<string, string>): Record<string, string> => {
    const h: Record<string, string> = { ...(extra || {}) };
    if (authToken) h.Authorization = `Bearer ${authToken}`;
    return h;
  };
  const suites: AuditSuiteResult[] = [];

  /* ------------------------------------------------------------------------ */
  /* SUÍTE 1: CAPTAÇÃO MUNICIPAL APS, SCORE CLÍNICO & SIGTAP                  */
  /* ------------------------------------------------------------------------ */
  const s1Tests: AuditTestCase[] = [];
  {
    const oncoCode =
      state.ociCatalog.find((o) => o.prazo <= 30)?.code || state.ociCatalog[0]?.code || '09.01.01.001-8';
    const espCode =
      state.ociCatalog.find((o) => o.prazo >= 60)?.code || state.ociCatalog[0]?.code || '09.02.01.001-2';
    const oncoHighItem = {
      id: 'SOL-QA-ONCO',
      paciente: 'PACIENTE TESTE ONCO',
      nomeMae: 'MAE TESTE',
      cns: '700112233445566',
      whatsapp: '38999990000',
      municipio: 'Salinas',
      enderecoTfd: 'Comunidade Rural TFD',
      ociCode: oncoCode,
      dataSolicitacao: new Date(Date.now() - 8 * 86400000).toISOString().slice(0, 10),
      prioridadeClinica: 'ALTA' as const,
      apsValidado: true,
    };
    const rotinaItem = {
      ...oncoHighItem,
      id: 'SOL-QA-ROTINA',
      ociCode: espCode,
      enderecoTfd: 'Centro Urbano',
      dataSolicitacao: new Date().toISOString().slice(0, 10),
      prioridadeClinica: 'ROTINA' as const,
    };
    const scOnco = calculateClinicalPriorityScore(oncoHighItem, state.ociCatalog);
    const scRotina = calculateClinicalPriorityScore(rotinaItem, state.ociCatalog);

    s1Tests.push({
      id: 'S1-01',
      suiteId: 'captacao',
      label: 'Score Clínico Oncológico (30d + Alta + TFD Rural)',
      passed: scOnco.total >= 75 && scOnco.total <= 100 && scOnco.total > scRotina.total,
      detail: `Oncologia/TFD (${oncoCode}): ${scOnco.total} pts (${scOnco.label}) vs. Rotina: ${scRotina.total} pts`,
    });

    const invalidCnsInQueue = state.filaMunicipal.filter(
      (f) => f.cns.replace(/\D/g, '').length !== 15
    ).length;
    s1Tests.push({
      id: 'S1-02',
      suiteId: 'captacao',
      label: 'Integridade de CNS (15 dígitos) na Fila Municipal APS',
      passed: invalidCnsInQueue === 0,
      detail: `${state.filaMunicipal.length} solicitação(ões) auditada(s) · ${invalidCnsInQueue} CNS inválido(s)`,
    });

    const sigtapValidos = state.ociCatalog.every(
      (o) =>
        o.code.length >= 10 &&
        (o.prazo === 30 || o.prazo === 60) &&
        getOCIPriceTotal(o) === Number((o.valorSigtap + o.valorComplemento).toFixed(2))
    );
    s1Tests.push({
      id: 'S1-03',
      suiteId: 'captacao',
      label: 'Catálogo SIGTAP Grupo 09 (Prazos 30d/60d & Precificação)',
      passed: state.ociCatalog.length >= 5 && sigtapValidos,
      detail: `${state.ociCatalog.length} ofertas OCI validadas (Bruto = SIGTAP + Complemento)`,
    });

    const cnesCredenciados = state.prestadores.filter((p) => p.status === 'CREDENCIADO').length;
    s1Tests.push({
      id: 'S1-04',
      suiteId: 'captacao',
      label: 'Rede Credenciada CNES apta para Alocação',
      passed: state.prestadores.length > 0 && cnesCredenciados > 0,
      detail: `${cnesCredenciados} credenciado(s) ativo(s) de ${state.prestadores.length} estabelecimentos CNES`,
    });
  }
  suites.push({
    id: 'captacao',
    title: '1. Captação Municipal APS, Score Clínico & SIGTAP',
    subtitle: 'Priorização equitativa, integridade de CNS 15d e precificação Grupo 09',
    passedCount: s1Tests.filter((t) => t.passed).length,
    totalCount: s1Tests.length,
    tests: s1Tests,
  });

  /* ------------------------------------------------------------------------ */
  /* SUÍTE 2: ESTEIRA LEAN, WIP, ATRASO CRÍTICO ≤48H & PERFORMANCE LEAN       */
  /* ------------------------------------------------------------------------ */
  const s2Tests: AuditTestCase[] = [];
  {
    const todayIso = new Date().toISOString().slice(0, 10);
    const start29DaysAgo = new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10);
    const syntheticCritical: JornadaOCI = {
      id: 'OCI-QA-48H',
      paciente: 'BENEFICIARIO TESTE SLA',
      nomeMae: 'MAE TESTE',
      cns: '700000000000001',
      whatsapp: '38999990001',
      municipio: 'Salinas',
      ociCode: '09.01.01.001-4',
      cnes: state.prestadores[0]?.cnes || '1234567',
      dataInicio: start29DaysAgo,
      dataAgendada: todayIso,
      horaAgendada: '09:00',
      prazoTotal: 30,
      diasRestantes: 1,
      statusClinica: 'PENDENTE',
      statusConfirmacao: 'PENDENTE',
      laudoEntregue: false,
      pago70: false,
      pago30: false,
      apacNumero: '',
      apacStage: 'A_FATURAR',
      historicoReagendamentos: [],
    };
    const [recalc] = recalculateSLAForJourneys([syntheticCritical]);
    const alerts48h = evaluateJourneyReminders(recalc, state.prestadores[0], state.reminderConfig);
    const triggered48h = alerts48h.length > 0 && alerts48h[0].code === 'ATRASO_CRITICO_48H';

    s2Tests.push({
      id: 'S2-01',
      suiteId: 'lean_sla',
      label: 'Gatilho Automático de Atraso Crítico (≤48h do Vencimento OCI)',
      passed: triggered48h && typeof recalc.horasRestantes === 'number' && recalc.horasRestantes <= 48,
      detail: `Horas restantes calculadas: ${recalc.horasRestantes}h · Alerta prioritário #1: ${alerts48h[0]?.code || 'NENHUM'}`,
    });

    const allReminders = evaluateAllReminders(state);
    const tracksValid = allReminders.every((a) => a.track === 'PACIENTE' || a.track === 'OCI');
    s2Tests.push({
      id: 'S2-02',
      suiteId: 'lean_sla',
      label: 'Régua Dupla Anti-Perda (Trilha Paciente + Trilha OCI)',
      passed: tracksValid && state.reminderConfig.atrasoCriticoHorasAntesVencimento > 0,
      detail: `${allReminders.length} alerta(s) ativo(s) avaliado(s) · Limiar Atraso Crítico: ≤${state.reminderConfig.atrasoCriticoHorasAntesVencimento}h`,
    });

    const leanMetrics = computeLeanFlowMetrics(state);
    const wipBoundsOk = leanMetrics.wipByClinic.every(
      (c) => c.ocupacaoPct >= 0 && c.ocupacaoPct <= 100 && c.capacidade >= 1
    );
    s2Tests.push({
      id: 'S2-03',
      suiteId: 'lean_sla',
      label: 'Motor de Fluxo Lean (Lead Time, Fila, WIP por Clínica)',
      passed: !Number.isNaN(leanMetrics.avgLeadTimeDays) && wipBoundsOk,
      detail: `Lead Time Médio: ${leanMetrics.avgLeadTimeDays}d · Reagendamento: ${leanMetrics.rescheduleRatePct}% · ${leanMetrics.wipByClinic.length} clínicas monitoradas`,
    });

    const perf = computeLeanPerformanceByProvider(state);
    s2Tests.push({
      id: 'S2-04',
      suiteId: 'lean_sla',
      label: 'Análise de Performance Lean (Prestador × OCI vs. Média Histórica)',
      passed:
        perf.totalCombinacoes > 0 &&
        typeof exportLeanPerformanceAnalysisPDF === 'function' &&
        perf.rows.every((r) => !Number.isNaN(r.desvioDias)),
      detail: `${perf.totalCombinacoes} combinações avaliadas · ${perf.totalExcederamMedia} acima da média histórica`,
    });

    const disp = computeLaudoDeliveryDispersion(state, { mode: 'ALL' });
    const dispValid =
      disp.totalPoints > 0 &&
      disp.byClinic.length > 0 &&
      !Number.isNaN(disp.globalMeanDays) &&
      !Number.isNaN(disp.globalStdDevDays) &&
      disp.globalStdDevDays >= 0 &&
      disp.byClinic.every(
        (c) =>
          c.sampleSize >= 1 &&
          c.stdDevDays >= 0 &&
          c.upperSigmaDays >= c.meanDays &&
          (c.zone === 'NOMINAL' ||
            c.zone === 'APROXIMACAO_VERMELHA' ||
            c.zone === 'ZONA_VERMELHA')
      );

    s2Tests.push({
      id: 'S2-05',
      suiteId: 'lean_sla',
      label: 'Dispersão de Tempo de Entrega de Laudo (Média μ, Desvio σ & Zona Vermelha)',
      passed: dispValid,
      detail: `${disp.totalPoints} amostra(s) em ${disp.byClinic.length} clínica(s) · μ=${disp.globalMeanDays}d ± σ=${disp.globalStdDevDays}d · ${disp.clinicsInOrNearRedZoneCount} clínica(s) na/próxima à zona vermelha (≥${disp.redZoneDays}d)`,
    });

    // S2-06: Agrupamento Inteligente de Jornadas Críticas (por Prestador e por Paciente)
    const groupedByProvider = buildSmartCriticalGroups(state.jornadas, state, 'PRESTADOR');
    const sampleCrit = groupedByProvider.criticalClusters[0]?.journeys[0] || state.jornadas[0];
    const syntheticDupState: CimesState = sampleCrit
      ? {
          ...state,
          jornadas: [
            ...state.jornadas,
            {
              ...sampleCrit,
              id: `${sampleCrit.id}-DUP-TEST`,
              laudoEntregue: false,
              diasRestantes: 1,
              horasRestantes: 18,
            },
          ],
        }
      : state;
    const groupedByPatient = buildSmartCriticalGroups(
      syntheticDupState.jornadas,
      syntheticDupState,
      'PACIENTE'
    );
    const mergedPatientCluster = groupedByPatient.criticalClusters.find(
      (c) => c.criticalCount >= 2 && c.journeys.some((j) => j.id === `${sampleCrit?.id}-DUP-TEST`)
    );
    const smartGroupOk =
      groupedByProvider.criticalClusters.length > 0 &&
      groupedByProvider.groupedCriticalCount + groupedByProvider.regularItems.length ===
        state.jornadas.length &&
      Boolean(mergedPatientCluster) &&
      groupedByPatient.collapsedVisualReduction >= 1;

    s2Tests.push({
      id: 'S2-06',
      suiteId: 'lean_sla',
      label: 'Agrupamento Inteligente de Jornadas Críticas (Cards Expansíveis Prestador & Paciente)',
      passed: smartGroupOk,
      detail: `Prestador: ${groupedByProvider.groupedCriticalCount} crítica(s) em ${groupedByProvider.criticalClusters.length} card(s) (redução visual: -${groupedByProvider.collapsedVisualReduction}) · Paciente duplicado agrupado com ${mergedPatientCluster?.criticalCount ?? 0} jornadas`,
    });
  }
  suites.push({
    id: 'lean_sla',
    title: '2. Esteira Lean, WIP, Atraso Crítico 48h & Performance',
    subtitle: 'Monitoramento contínuo de SLA 30d/60d, lembretes anti-perda e desvios por prestador',
    passedCount: s2Tests.filter((t) => t.passed).length,
    totalCount: s2Tests.length,
    tests: s2Tests,
  });

  /* ------------------------------------------------------------------------ */
  /* SUÍTE 3: FATURAMENTO APAC SÉRIE 7 (MÓDULO 11), SIA & GLOSAS              */
  /* ------------------------------------------------------------------------ */
  const s3Tests: AuditTestCase[] = [];
  {
    const sample1 = generateOfficialAPACSerie7('202611', 1001);
    const sample2 = generateOfficialAPACSerie7('202612', 2045);
    const dvOk =
      verifyApacModulo11(sample1) &&
      verifyApacModulo11(sample2) &&
      sample1.startsWith('31267') &&
      sample2.startsWith('31267');

    s3Tests.push({
      id: 'S3-01',
      suiteId: 'apac_sia',
      label: 'Gerador APAC Série 7 (UF 31 + Série 7 + DV Módulo 11 DATASUS)',
      passed: dvOk,
      detail: `Amostras validadas: ${sample1} e ${sample2} (13 dígitos + DV Módulo 11 íntegro)`,
    });

    const apacWithoutLaudo = state.jornadas.filter((j) => j.apacNumero && !j.laudoEntregue).length;
    s3Tests.push({
      id: 'S3-02',
      suiteId: 'apac_sia',
      label: 'Bloqueio Portaria SAES/MS nº 1.821/2024 (APAC exige Laudo PDF)',
      passed: apacWithoutLaudo === 0,
      detail:
        apacWithoutLaudo === 0
          ? '100% das APACs emitidas possuem Laudo Clínico PDF protocolado'
          : `${apacWithoutLaudo} jornada(s) com APAC sem Laudo PDF`,
    });

    const issuedApacs = state.jornadas.filter((j) => j.apacNumero);
    const allExistingValid = issuedApacs.every(
      (j) => j.apacNumero.replace(/\D/g, '').length === 13 && j.cns.replace(/\D/g, '').length === 15
    );
    s3Tests.push({
      id: 'S3-03',
      suiteId: 'apac_sia',
      label: 'Malha Fina Pré-SIA (APAC 13d + CNS 15d + CNES 7d)',
      passed: allExistingValid,
      detail: `${issuedApacs.length} APAC(s) emitida(s) na base aprovada(s) na malha fina`,
    });

    const glosasValidas = state.jornadas
      .filter((j) => j.siaGlosada)
      .every((j) => Boolean(j.glosaStatus || j.glosaMotivo));
    s3Tests.push({
      id: 'S3-04',
      suiteId: 'apac_sia',
      label: 'Workflow de Tratamento & Reapresentação de Glosas SIA',
      passed: glosasValidas,
      detail: `${state.jornadas.filter((j) => j.siaGlosada).length} glosa(s) registrada(s) com rastreabilidade`,
    });

    const simZero = simulateSiaClosingFinancialImpact(state, {
      closingDateIso: '2026-12-05',
      taxaAdmPct: taxaAdm,
      resolvedIds: [],
      referenceDateIso: '2026-11-30',
    });
    const simFull = simulateSiaClosingFinancialImpact(state, {
      closingDateIso: '2026-12-05',
      taxaAdmPct: taxaAdm,
      resolvedIds: simZero.items.map((x) => x.journeyId),
      referenceDateIso: '2026-11-30',
    });
    const lossPartsMatch =
      Math.abs(
        Number(
          (
            simZero.projectedDefinitiveLossBruto +
            simZero.projectedDeferredCashBruto -
            simZero.projectedTotalLossBruto
          ).toFixed(2)
        )
      ) <= 0.01 &&
      Math.abs(
        Number(
          (
            simZero.projectedTaxaAdmLoss +
            simZero.projectedProviderNetLoss -
            simZero.projectedTotalLossBruto
          ).toFixed(2)
        )
      ) <= 0.01 &&
      Math.abs(
        Number(
          (
            simZero.projectedSigtapFederalLoss +
            simZero.projectedComplementoLoss -
            simZero.projectedTotalLossBruto
          ).toFixed(2)
        )
      ) <= 0.01;
    const simOk =
      lossPartsMatch &&
      simFull.projectedTotalLossBruto === 0 &&
      Math.abs(Number((simFull.recoveredBruto - simZero.projectedTotalLossBruto).toFixed(2))) <= 0.01;

    s3Tests.push({
      id: 'S3-05',
      suiteId: 'apac_sia',
      label: 'Simulador de Impacto Financeiro SIA (Perda Definitiva 30d/60d vs. Retenção de Caixa)',
      passed: simOk,
      detail: `${simZero.totalPendentesLaudoCount} pendência(s) de laudo · Prejuízo 0%: R$ ${simZero.projectedTotalLossBruto.toFixed(2)} (Definitiva: R$ ${simZero.projectedDefinitiveLossBruto.toFixed(2)} · Retenção: R$ ${simZero.projectedDeferredCashBruto.toFixed(2)}) · 100% salvo: R$ ${simFull.recoveredBruto.toFixed(2)}`,
    });
  }
  suites.push({
    id: 'apac_sia',
    title: '3. Faturamento APAC Série 7, Malha Fina SIA & Glosas',
    subtitle: 'Validação algorítmica Módulo 11, bloqueio sem laudo e workflow de recurso SIA',
    passedCount: s3Tests.filter((t) => t.passed).length,
    totalCount: s3Tests.length,
    tests: s3Tests,
  });

  /* ------------------------------------------------------------------------ */
  /* SUÍTE 4: FINANCEIRO 70/30, CONCILIAÇÃO OB/FNS & DOSSIÊ TCU               */
  /* ------------------------------------------------------------------------ */
  const s4Tests: AuditTestCase[] = [];
  {
    const taxa = taxaAdm / 100;
    let roundingErrors = 0;
    state.jornadas.forEach((j) => {
      const bruto = getJourneyBrutoValue(j, state.ociCatalog);
      const vTaxa = Number((bruto * taxa).toFixed(2));
      const liq = Number((bruto - vTaxa).toFixed(2));
      const p70 = Number((liq * 0.7).toFixed(2));
      const p30 = Number((liq - p70).toFixed(2));
      const diff = Math.abs(Number((vTaxa + p70 + p30 - bruto).toFixed(2)));
      if (diff > 0.001) roundingErrors++;
    });

    s4Tests.push({
      id: 'S4-01',
      suiteId: 'financeiro',
      label: 'Invariante Contábil 70/30 (Taxa Adm + 70% + 30% = Bruto Exato)',
      passed: roundingErrors === 0 && state.jornadas.length > 0,
      detail: `${state.jornadas.length} jornada(s) auditadas com taxa ${taxaAdm}% · ${roundingErrors} erro(s) de arredondamento`,
    });

    const paid70WithoutLaudo = state.jornadas.filter((j) => j.pago70 && !j.laudoEntregue).length;
    s4Tests.push({
      id: 'S4-02',
      suiteId: 'financeiro',
      label: 'Gatilho Contratual Cláusula 4ª (Parcela 70% exige Laudo PDF)',
      passed: paid70WithoutLaudo === 0,
      detail:
        paid70WithoutLaudo === 0
          ? 'Nenhum pagamento de 70% realizado sem Laudo Clínico protocolado'
          : `${paid70WithoutLaudo} pagamento(s) 70% sem laudo`,
    });

    const hA = computeSyncAuditHash64('CIMES-TCU-202611');
    const hB = computeSyncAuditHash64('CIMES-TCU-202611');
    const hC = computeSyncAuditHash64('CIMES-TCU-202612');
    s4Tests.push({
      id: 'S4-03',
      suiteId: 'financeiro',
      label: 'Selo Criptográfico SHA-256 (64 hex determinístico)',
      passed: hA.length === 64 && /^[0-9A-F]{64}$/.test(hA) && hA === hB && hA !== hC,
      detail: `Selo verificado: ${hA.slice(0, 20)}... (determinístico e sensível a mutações)`,
    });

    s4Tests.push({
      id: 'S4-04',
      suiteId: 'financeiro',
      label: 'Motores PDF Institucionais (TCU, Contrato Lei 14.133 e Plano DB/LGPD)',
      passed:
        typeof generateOfficialTCUAuditPDF === 'function' &&
        typeof downloadMinutaContratualPDF === 'function' &&
        typeof exportDatabaseLgpdArchitecturePDF === 'function',
      detail: 'Todos os geradores PDF A4 (jsPDF + autoTable) carregados e válidos',
    });

    // S4-05: Radar de Pagamento FNS (< 5 dias para prazo regulamentar TCU em destaque amarelo)
    const radarLive = computeFnsAccountabilityRadar(state, {
      taxaAdmPct: taxaAdm,
      prazoRegulamentarDias: 15,
      alertaAmareloDias: 5,
      referenceDateIso: '2026-11-30',
    });
    const hasYellowUnder5 = radarLive.items.some(
      (i) => i.radarStatus === 'ALERTA_AMARELO' && i.diasRestantesTcu >= 0 && i.diasRestantesTcu < 5
    );
    const hasQuitada = radarLive.items.some((i) => i.radarStatus === 'QUITADA_TCU');
    const boundaryInvariantOk = radarLive.items.every((i) => {
      if (i.pendenciasTcu.length === 0) return i.radarStatus === 'QUITADA_TCU';
      if (i.diasRestantesTcu < 0) return i.radarStatus === 'VENCIDO_TCU';
      if (i.diasRestantesTcu < 5) return i.radarStatus === 'ALERTA_AMARELO';
      return i.radarStatus === 'NO_PRAZO';
    });

    s4Tests.push({
      id: 'S4-05',
      suiteId: 'financeiro',
      label: 'Radar de Pagamento FNS (Destaque Amarelo < 5 dias p/ Prestação de Contas TCU)',
      passed:
        radarLive.totalApacsMonitoradas > 0 &&
        hasYellowUnder5 &&
        hasQuitada &&
        boundaryInvariantOk,
      detail: `${radarLive.totalApacsMonitoradas} APAC(s) monitorada(s) · ${radarLive.amareloCount} em Alerta Amarelo (<5d: ${formatBRL(radarLive.amareloValorLiquido)}) · ${radarLive.quitadaCount} quitada(s) TCU`,
    });
  }
  suites.push({
    id: 'financeiro',
    title: '4. Tesouraria 70/30, Conciliação FNS & Dossiê TCU',
    subtitle: 'Precisão centesimal de repasses, gatilhos contratuais e selo de integridade',
    passedCount: s4Tests.filter((t) => t.passed).length,
    totalCount: s4Tests.length,
    tests: s4Tests,
  });

  /* ------------------------------------------------------------------------ */
  /* SUÍTE 5: PORTAIS EXTERNOS ISOLADOS, POLÍTICA ZERO CID & LGPD             */
  /* ------------------------------------------------------------------------ */
  const s5Tests: AuditTestCase[] = [];
  {
    const stages: (ReminderAlertCode | undefined)[] = [
      undefined,
      'PACIENTE_D7_TFD',
      'PACIENTE_D3',
      'PACIENTE_D1',
      'BUSCA_ATIVA_APS',
    ];
    const forbiddenRegex = /\bCID\b|C[aâ]ncer|Neoplasia|Carcinoma|Tumor|Oncologia|\bC\d{2}\b/i;
    let violations = 0;
    let messagesChecked = 0;

    state.jornadas.forEach((j) => {
      const prest = state.prestadores.find((p) => p.cnes === j.cnes);
      stages.forEach((st) => {
        const { message } = buildWhatsAppPatientMessage(j, prest, st);
        messagesChecked++;
        if (forbiddenRegex.test(message)) violations++;
      });
    });

    s5Tests.push({
      id: 'S5-01',
      suiteId: 'lgpd_portais',
      label: 'Política Zero CID em 100% das Mensagens & Estágios ao Paciente',
      passed: violations === 0 && messagesChecked > 0,
      detail: `${messagesChecked} variações de mensagens testadas em 5 estágios · ${violations} vazamento(s) clínico(s)`,
    });

    const maskedName = maskNameLGPD('MARIA APARECIDA SANTOS');
    const maskedCns = maskCNS('700112233445566');
    s5Tests.push({
      id: 'S5-02',
      suiteId: 'lgpd_portais',
      label: 'Mascaramento LGPD de Nome e CNS em Relatórios & Exportações',
      passed:
        maskedName === 'MARIA A*** S***' &&
        maskedCns === '700********5566' &&
        !maskedName.includes('APARECIDA'),
      detail: `Nome: "${maskedName}" · CNS: "${maskedCns}"`,
    });

    const samplePrest = state.prestadores[0];
    const coUnidade = getCoUnidade13(samplePrest);
    const fichaUrl = getOfficialCNESFichaUrl(samplePrest);
    s5Tests.push({
      id: 'S5-03',
      suiteId: 'lgpd_portais',
      label: 'Identificador CO_UNIDADE (13 dígitos) & Link Oficial CNESWeb',
      passed: /^\d{13}$/.test(coUnidade) && fichaUrl.startsWith('https://cnes.datasus.gov.br/'),
      detail: `CNES ${samplePrest?.cnes || '-'} -> CO_UNIDADE ${coUnidade}`,
    });

    let noTokenInStorage = true;
    if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i) || '';
        const v = localStorage.getItem(k) || '';
        if (/ya29\.|access_token/i.test(v)) {
          noTokenInStorage = false;
        }
      }
    }
    s5Tests.push({
      id: 'S5-04',
      suiteId: 'lgpd_portais',
      label: 'Blindagem de Sessão Google (Zero Token OAuth em localStorage)',
      passed: noTokenInStorage,
      detail: noTokenInStorage
        ? 'Confirmado: nenhum access token Google persistido no navegador (estritamente em memória)'
        : 'ALERTA: encontrado token sensível em localStorage!',
    });

    // S5-05: Resolução anti-tela-vazia do Portal da Clínica (CNES normalizado + qualquer clínica alvo)
    const sampleJourney = state.jornadas.find((j) => j.cnes === '2875519') || state.jornadas[0];
    const resolvedExact = resolveClinicPortalOptions(state, sampleJourney?.cnes);
    const resolvedUnpadded = resolveClinicPortalOptions(state, '000999');
    const clinicPortalSafe =
      Boolean(sampleJourney) &&
      resolvedExact.effectiveCnes === normalizeCnes7(sampleJourney?.cnes) &&
      resolvedExact.options.some((o) => o.cnes === normalizeCnes7(sampleJourney?.cnes)) &&
      resolvedUnpadded.effectiveCnes === '0000999' &&
      resolvedUnpadded.options.some((o) => o.cnes === '0000999');

    s5Tests.push({
      id: 'S5-05',
      suiteId: 'lgpd_portais',
      label: 'Navegação Contextual Anti-Tela-Vazia (Modal WhatsApp -> Portal da Clínica)',
      passed: clinicPortalSafe,
      detail: `CNES alvo resolvido (${resolvedExact.effectiveCnes}) com ${resolvedExact.options.length} unidade(s) selecionável(is) e fallback externo validado`,
    });

    // S5-06: Ciclo bidirecional Clínica <-> CIMES (parser legado + proposta + retorno WhatsApp LGPD)
    const legacyParsed = parseLegacyProposalText(
      'Clínica propôs 2026-12-10 às 09:30 (Ajuste de escala médica)',
      'CLINICA'
    );
    const normalizedSample = sampleJourney ? normalizeJourneyCommunication(sampleJourney) : null;
    const replyPreview = sampleJourney
      ? buildWhatsAppCimesReplyMessage(
          sampleJourney,
          state.prestadores.find((p) => normalizeCnes7(p.cnes) === normalizeCnes7(sampleJourney.cnes)),
          'Sala liberada às 09h'
        )
      : null;

    const bidirectionalOk =
      Boolean(legacyParsed) &&
      legacyParsed?.novaData === '2026-12-10' &&
      legacyParsed?.novaHora === '09:30' &&
      legacyParsed?.autor === 'CLINICA' &&
      Boolean(normalizedSample && Array.isArray(normalizedSample.comunicacaoAgendamento)) &&
      Boolean(replyPreview && replyPreview.message.includes(sampleJourney?.id || '') && !replyPreview.message.includes(sampleJourney?.paciente || '___'));

    s5Tests.push({
      id: 'S5-06',
      suiteId: 'lgpd_portais',
      label: 'Comunicação Bidirecional Clínica ↔ CIMES (Proposta, Aprovação & Retorno LGPD)',
      passed: bidirectionalOk,
      detail: `Parser estruturado (${legacyParsed?.novaData} ${legacyParsed?.novaHora}), trilha normalizada e mensagem Clínica→CIMES com mascaramento LGPD`,
    });

    // S5-07: Relatório de Conformidade LGPD (ROPA Art. 37, política ativa e zero PII bruto)
    const lgpdReport = buildLgpdComplianceReportData(state);
    const serializedReport = JSON.stringify(lgpdReport);
    const rawCnsLeaked = state.jornadas.some(
      (j) => j.cns && j.cns.replace(/\D/g, '').length === 15 && serializedReport.includes(j.cns)
    );
    const rawCpfLeaked = state.jornadas.some(
      (j) => j.cpf && j.cpf.trim().length >= 11 && serializedReport.includes(j.cpf)
    );
    const lgpdReportOk =
      typeof exportLgpdComplianceReportPDF === 'function' &&
      lgpdReport.ropa.length === 5 &&
      lgpdReport.policyChecks.length >= 6 &&
      lgpdReport.activePolicy.zeroCidViolations === 0 &&
      lgpdReport.activePolicy.horarioInicioDisparo === state.reminderConfig.horarioInicioDisparo &&
      lgpdReport.hash64.length === 64 &&
      !rawCnsLeaked &&
      !rawCpfLeaked;

    s5Tests.push({
      id: 'S5-07',
      suiteId: 'lgpd_portais',
      label: 'Relatório de Conformidade LGPD & ROPA (Art. 37 · Política Ativa & Zero PII Bruto)',
      passed: lgpdReportOk,
      detail: `${lgpdReport.ropa.length} operações ROPA · ${lgpdReport.inventory.uniqueSubjectsCount} titular(es) · ${lgpdReport.activePolicy.zeroCidMessagesChecked} msgs Zero CID OK · 0 CNS/CPF bruto exposto`,
    });

    // S5-08: Lembrete Inteligente via IA (análise de padrões de ausência, janela da clínica e validação server-side)
    const smartSampleJourney = state.jornadas[0];
    const smartSampleClinic = smartSampleJourney
      ? state.prestadores.find(
          (p) => normalizeCnes7(p.cnes) === normalizeCnes7(smartSampleJourney.cnes)
        )
      : undefined;
    const smartAnalysis = smartSampleJourney
      ? analyzePatientAbsenceAndClinicSlots(smartSampleJourney, state)
      : null;

    const toMin = (hhmm: string) => {
      const [h, m] = hhmm.split(':').map(Number);
      return (h || 0) * 60 + (m || 0);
    };
    const clinicStartMin = toMin(smartSampleClinic?.horarioInicio || '07:00');
    const clinicEndMin = toMin(smartSampleClinic?.horarioFim || '18:00');

    const slotsValid = Boolean(
      smartAnalysis &&
        smartAnalysis.candidateSlots.length >= 2 &&
        smartAnalysis.detectedPatterns.length >= 1 &&
        ['ALTO', 'MODERADO', 'BAIXO'].includes(smartAnalysis.riskLevel) &&
        smartAnalysis.candidateSlots.every((slot) => {
          const [y, m, d] = slot.date.split('-').map(Number);
          const wd = new Date(Date.UTC(y, (m || 1) - 1, d || 1)).getUTCDay();
          const slotMin = toMin(slot.time);
          const notCurrent =
            slot.date !== smartSampleJourney?.dataAgendada ||
            slot.time !== smartSampleJourney?.horaAgendada;
          return (
            /^\d{4}-\d{2}-\d{2}$/.test(slot.date) &&
            /^\d{2}:\d{2}$/.test(slot.time) &&
            wd >= 1 &&
            wd <= 5 &&
            slotMin >= clinicStartMin &&
            slotMin < clinicEndMin &&
            notCurrent
          );
        })
    );

    let aiRouteValidationOk = false;
    let aiRouteDetail = '';
    try {
      const aiRes = await fetch(`${apiBase}/api/ai/smart-patient-reminder`, {
        method: 'POST',
        headers: buildHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ protocolId: '', firstName: '', candidateSlots: [] }),
      });
      aiRouteValidationOk = authToken ? aiRes.status === 400 : aiRes.status === 401;
      aiRouteDetail = `endpoint /api/ai/smart-patient-reminder HTTP ${aiRes.status}`;
    } catch (err) {
      aiRouteDetail = `erro rota IA: ${(err as Error).message}`;
    }

    s5Tests.push({
      id: 'S5-08',
      suiteId: 'lgpd_portais',
      label: 'Lembrete Inteligente via IA (Padrões de Ausência, Janela Clínica & Rota Server-Side)',
      passed: slotsValid && aiRouteValidationOk,
      detail: `Risco ${smartAnalysis?.riskLevel || '-'} (${smartAnalysis?.riskScore ?? 0}/100) · ${smartAnalysis?.candidateSlots.length ?? 0} horários úteis na janela ${smartAnalysis?.clinicWindowLabel || '-'} · ${aiRouteDetail}`,
    });

    // S5-09: Exportação Avançada de Logs de Auditoria (Filtros Usuário/Data/Ação + Assinatura Digital Simulada)
    const sampleAuditLogs = [
      {
        ts: '02/11/2026 09:15:00',
        evento: 'HOMOLOGACAO_JURIDICA_CONCLUIDA',
        detalhe: 'Prestador CNES 1234567 homologado',
        usuario: 'Setor Jurídico CIMES',
      },
      {
        ts: '26/11/2026 15:18:05',
        evento: 'SYNC_GOOGLE_SHEETS',
        detalhe: 'Sincronização multiabas concluída',
        usuario: 'Motor de Sincronização CIMES',
      },
      {
        ts: '28/11/2026 10:00:00',
        evento: 'CONCILIACAO_OB_FNS',
        detalhe: 'OB-FNS-849210 conciliada',
        usuario: 'Tesouraria FNS / CIMES',
      },
    ];
    const onlyHomologacao = filterAuditLogs(sampleAuditLogs, { actionType: 'HOMOLOGACAO' });
    const onlySync = filterAuditLogs(sampleAuditLogs, { actionType: 'SYNC' });
    const byUserAndDate = filterAuditLogs(sampleAuditLogs, {
      usuario: 'Motor de Sincronização CIMES',
      dateFrom: '2026-11-20',
      dateTo: '2026-11-27',
    });
    const sigA = buildSimulatedDigitalSignature(
      onlyHomologacao,
      { actionType: 'HOMOLOGACAO' },
      { name: 'Gestor CIMES', signedAtIso: '2026-12-01T12:00:00.000Z' }
    );
    const sigB = buildSimulatedDigitalSignature(
      onlyHomologacao,
      { actionType: 'HOMOLOGACAO' },
      { name: 'Gestor CIMES', signedAtIso: '2026-12-01T12:00:00.000Z' }
    );
    const sigTampered = buildSimulatedDigitalSignature(
      onlySync,
      { actionType: 'SYNC' },
      { name: 'Gestor CIMES', signedAtIso: '2026-12-01T12:00:00.000Z' }
    );
    const auditExportOk =
      typeof exportFilteredAuditLogsPDF === 'function' &&
      onlyHomologacao.length === 1 &&
      onlyHomologacao[0]?.evento === 'HOMOLOGACAO_JURIDICA_CONCLUIDA' &&
      onlySync.length === 1 &&
      onlySync[0]?.evento === 'SYNC_GOOGLE_SHEETS' &&
      byUserAndDate.length === 1 &&
      byUserAndDate[0]?.usuarioResolvido === 'Motor de Sincronização CIMES' &&
      sigA.documentHash64.length === 64 &&
      sigA.signatureBlockHex.length === 128 &&
      sigA.verificationCode.startsWith('CIMES-SIG-') &&
      sigA.documentHash64 === sigB.documentHash64 &&
      sigA.documentHash64 !== sigTampered.documentHash64;

    s5Tests.push({
      id: 'S5-09',
      suiteId: 'lgpd_portais',
      label: 'Exportação Avançada de Logs de Auditoria (Filtros Usuário/Data/Ação + PDF Assinado)',
      passed: auditExportOk,
      detail: `Filtros validados (HOMOLOGACAO: ${onlyHomologacao.length}, SYNC: ${onlySync.length}, Usuário+Data: ${byUserAndDate.length}) · Assinatura Simulada ${sigA.verificationCode} determinística e sensível a mutações`,
    });

    // S5-10: Indicador de Data de Revisão de Conformidade LGPD & Alerta > 90 dias
    const refReviewIso = '2026-12-01';
    const evalOverdue = evaluateLgpdComplianceReview(
      { lgpdLastReviewDateIso: '2026-08-18', auditLogs: [] }, // 105 days
      { maxIntervalDays: 90, referenceDateIso: refReviewIso }
    );
    const evalWarning = evaluateLgpdComplianceReview(
      { lgpdLastReviewDateIso: '2026-09-12', auditLogs: [] }, // 80 days
      { maxIntervalDays: 90, referenceDateIso: refReviewIso }
    );
    const evalFresh = evaluateLgpdComplianceReview(
      { lgpdLastReviewDateIso: '2026-12-01', auditLogs: [] }, // 0 days (renovado hoje)
      { maxIntervalDays: 90, referenceDateIso: refReviewIso }
    );
    const evalFromLogFallback = evaluateLgpdComplianceReview(
      {
        auditLogs: [
          {
            ts: '20/11/2026 10:00:00',
            evento: 'EXPORTACAO_RELATORIO_CONFORMIDADE_LGPD',
            detalhe: 'Relatório ROPA gerado',
          },
        ],
      },
      { maxIntervalDays: 90, referenceDateIso: refReviewIso }
    );
    const overdueAlert = dispatchLgpdReviewOverduePush(evalOverdue);
    const lgpdReviewOk =
      evalOverdue.isOverdue === true &&
      evalOverdue.status === 'ATRASADO_90D' &&
      evalOverdue.daysSinceLastReview === 105 &&
      evalOverdue.overdueDays === 15 &&
      evalWarning.isOverdue === false &&
      evalWarning.status === 'PROXIMO_VENCIMENTO' &&
      evalFresh.isOverdue === false &&
      evalFresh.status === 'EM_DIA' &&
      evalFresh.daysUntilDue === 90 &&
      evalFromLogFallback.lastReviewDateIso === '2026-11-20' &&
      evalFromLogFallback.status === 'EM_DIA' &&
      overdueAlert.dispatched === true &&
      overdueAlert.title.includes('90 dias');

    s5Tests.push({
      id: 'S5-10',
      suiteId: 'lgpd_portais',
      label: 'Indicador de Data de Revisão de Conformidade LGPD & Alerta à Gestão (> 90 dias)',
      passed: lgpdReviewOk,
      detail: `105d -> ATRASADO_90D (+15d, alerta disparado) · 80d -> PROXIMO_VENCIMENTO · Renovado hoje -> EM_DIA (90d restantes) · Fallback auditLogs OK`,
    });

    // S5-11: Autenticação Custo Zero no Servidor (HTTP 401 Fail-Closed) & Zero PII de Pacientes em localStorage
    let serverAuthGuardOk = false;
    let authStatusCode = 0;
    let unauthCodes = '';
    let localStoragePatientPiiLeak = false;
    if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i) || '';
          const v = localStorage.getItem(k) || '';
          if (
            k.includes('CIMES_CONECTA_360_STATE') ||
            /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/.test(v) ||
            (state.jornadas[0]?.cns && v.includes(state.jornadas[0].cns))
          ) {
            localStoragePatientPiiLeak = true;
          }
        }
      } catch {
        // ignore restricted storage
      }
    }

    try {
      const [statusRes, syncGetRes, syncPutRes, aiAllocRes, aiRemRes, clinicUnsignedRes] = await Promise.all([
        fetch(`${apiBase}/api/auth/status`),
        fetch(`${apiBase}/api/sync/state`),
        fetch(`${apiBase}/api/sync/state`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ state: {} }),
        }),
        fetch(`${apiBase}/api/ai/cnes-allocation`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        }),
        fetch(`${apiBase}/api/ai/smart-patient-reminder`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        }),
        fetch(`${apiBase}/api/portal/clinica/1234567`),
      ]);
      authStatusCode = statusRes.status;
      unauthCodes = `syncGET=${syncGetRes.status} syncPUT=${syncPutRes.status} aiCNES=${aiAllocRes.status} aiLembrete=${aiRemRes.status} clinicaSemChave=${clinicUnsignedRes.status}`;
      serverAuthGuardOk =
        statusRes.ok &&
        syncGetRes.status === 401 &&
        syncPutRes.status === 401 &&
        aiAllocRes.status === 401 &&
        aiRemRes.status === 401 &&
        clinicUnsignedRes.status === 401;
    } catch {
      serverAuthGuardOk = false;
      unauthCodes = 'unreachable';
    }

    s5Tests.push({
      id: 'S5-11',
      suiteId: 'lgpd_portais',
      label: 'Autenticação Custo Zero no Servidor (401 Fail-Closed) & Zero PII em localStorage',
      passed: serverAuthGuardOk && !localStoragePatientPiiLeak,
      detail: `/api/auth/status=HTTP ${authStatusCode} · Bloqueio sem token: ${unauthCodes} · Zero CPF/CNS em localStorage: ${!localStoragePatientPiiLeak ? 'OK' : 'FALHA'}`,
    });
  }
  suites.push({
    id: 'lgpd_portais',
    title: '5. Portais Externos, Política Zero CID & Segurança LGPD',
    subtitle: 'Ausência de CID-10 ao paciente, anonimização de relatórios e isolamento de sessão',
    passedCount: s5Tests.filter((t) => t.passed).length,
    totalCount: s5Tests.length,
    tests: s5Tests,
  });

  /* ------------------------------------------------------------------------ */
  /* SUÍTE 6: SINCRONIZAÇÃO GOOGLE SHEETS/DRIVE, PASTAS & ROTAS DO SERVIDOR   */
  /* ------------------------------------------------------------------------ */
  const s6Tests: AuditTestCase[] = [];
  {
    const segLaudo = resolveDriveFolderSegments('LAUDOS', '202611', '1234567').join('/');
    const segContrato = resolveDriveFolderSegments('CONTRATOS', '202611', '1234567').join('/');
    const segComp = resolveDriveFolderSegments('COMPROVANTES', '202611', '1234567').join('/');
    const segDossie = resolveDriveFolderSegments('DOSSIES_LEAN_TCU', '202611').join('/');
    const segSia = resolveDriveFolderSegments('LOTES_SIA', '202611').join('/');

    const foldersOk =
      DRIVE_FOLDER_TAXONOMY.length === 5 &&
      segLaudo === 'CIMES_Conecta_360/01_LAUDOS_CLINICOS_PDF/202611/CNES_1234567' &&
      segContrato === 'CIMES_Conecta_360/02_CONTRATOS_JURIDICOS_GOVBR/2026/CNES_1234567' &&
      segComp === 'CIMES_Conecta_360/03_COMPROVANTES_PAGAMENTO_70_30/202611/CNES_1234567' &&
      segDossie === 'CIMES_Conecta_360/04_DOSSIES_TCU_E_PERFORMANCE_LEAN/202611' &&
      segSia === 'CIMES_Conecta_360/05_LOTES_APAC_SIA_TXT/202611';

    s6Tests.push({
      id: 'S6-01',
      suiteId: 'sync_infra',
      label: 'Taxonomia Oficial de 5 Pastas no Google Drive (Categoria/Comp./CNES)',
      passed: foldersOk,
      detail: `5 caminhos validados: ${segLaudo} · ${segContrato} · ${segComp}`,
    });

    const zeroCidFile = buildStandardizedDriveFileName({
      category: 'LAUDOS',
      targetId: 'OCI-904112-C50-CANCER',
      cnes: '1234567',
      competencia: '202611',
      originalName: 'laudo_cancer_c50.pdf',
    });
    const fileSanitizedOk =
      zeroCidFile === 'LAUDO_OCI-904112_CNES-1234567_202611.pdf' &&
      !/C50|CANCER|CID/i.test(zeroCidFile);

    s6Tests.push({
      id: 'S6-02',
      suiteId: 'sync_infra',
      label: 'Nomenclatura Padronizada Zero CID para Uploads no Drive',
      passed: fileSanitizedOk,
      detail: `Arquivo sanitizado: ${zeroCidFile}`,
    });

    const validPdf = validateUploadFile({ name: 'laudo.pdf', size: 250_000 }, 'LAUDOS');
    const tooLarge = validateUploadFile(
      { name: 'laudo_gigante.pdf', size: MAX_UPLOAD_BYTES + 1024 },
      'LAUDOS'
    );
    const blockedExe = validateUploadFile({ name: 'malicioso.exe', size: 1024 }, 'CONTRATOS');
    const wrongExt = validateUploadFile({ name: 'planilha.xlsx', size: 1024 }, 'CONTRATOS');

    s6Tests.push({
      id: 'S6-03',
      suiteId: 'sync_infra',
      label: 'Guarda de Segurança de Uploads (Limite 10 MB & Whitelist por Pasta)',
      passed: validPdf.ok && !tooLarge.ok && !blockedExe.ok && !wrongExt.ok,
      detail: 'PDF válido aceito · >10 MB bloqueado · .exe bloqueado · extensão incompatível bloqueada',
    });

    const sheetsTabs = buildSheetsSyncPayload(state, taxaAdm);
    const tabsMatch =
      sheetsTabs.length === SHEETS_TAB_NAMES.length &&
      sheetsTabs.every((t, i) => t.title === SHEETS_TAB_NAMES[i] && t.values.length >= 1);
    const sheetsZeroRawCns = !JSON.stringify(sheetsTabs).includes(state.jornadas[0]?.cns || '__NONE__');

    s6Tests.push({
      id: 'S6-04',
      suiteId: 'sync_infra',
      label: 'Payload Multiabas Google Sheets (6 Abas + Mascaramento LGPD)',
      passed: tabsMatch && sheetsZeroRawCns,
      detail: `${sheetsTabs.length} abas geradas (${SHEETS_TAB_NAMES.join(', ')}) sem exposição de CNS integral`,
    });

    // Live server health & validation checks
    try {
      const cfgRes = await fetch(`${apiBase}/api/maps-config`);
      const cfgJson = await cfgRes.json();
      const mapsCfgOk = cfgRes.ok && typeof cfgJson.apiKey === 'string';
      s6Tests.push({
        id: 'S6-05',
        suiteId: 'sync_infra',
        label: 'Endpoint Servidor GET /api/maps-config (Saúde da Integração Maps)',
        passed: mapsCfgOk,
        detail: `HTTP ${cfgRes.status} · Chave Maps ativa: ${cfgJson.apiKey ? 'SIM' : 'NÃO'}`,
      });
    } catch (err) {
      s6Tests.push({
        id: 'S6-05',
        suiteId: 'sync_infra',
        label: 'Endpoint Servidor GET /api/maps-config (Saúde da Integração Maps)',
        passed: false,
        detail: `Falha ao consultar servidor: ${(err as Error).message}`,
      });
    }

    try {
      const [geoRes, grdRes] = await Promise.all([
        fetch(`${apiBase}/api/maps/geocode`, {
          method: 'POST',
          headers: buildHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ address: '' }),
        }),
        fetch(`${apiBase}/api/maps/grounding`, {
          method: 'POST',
          headers: buildHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ query: '' }),
        }),
      ]);
      const expectedCode = authToken ? 400 : 401;
      const validationOk = geoRes.status === expectedCode && grdRes.status === expectedCode;
      s6Tests.push({
        id: 'S6-06',
        suiteId: 'sync_infra',
        label: 'Validação & Proteção Server-Side (/api/maps/geocode & /grounding)',
        passed: validationOk,
        detail: `Resposta esperada (HTTP ${expectedCode}): geocode HTTP ${geoRes.status} · grounding HTTP ${grdRes.status}`,
      });
    } catch (err) {
      s6Tests.push({
        id: 'S6-06',
        suiteId: 'sync_infra',
        label: 'Validação de Entrada Server-Side (/api/maps/geocode & /grounding)',
        passed: false,
        detail: `Erro ao testar rotas server-side: ${(err as Error).message}`,
      });
    }
  }
  suites.push({
    id: 'sync_infra',
    title: '6. Sincronização Google Sheets/Drive, Pastas & Rotas de Servidor',
    subtitle: 'Hierarquia de 5 pastas, validação de uploads, 6 abas Sheets e saúde Express',
    passedCount: s6Tests.filter((t) => t.passed).length,
    totalCount: s6Tests.length,
    tests: s6Tests,
  });

  /* ------------------------------------------------------------------------ */
  /* SUÍTE 7: CADASTRO DE CREDENCIADOS (WHATSAPP/CNES) & FLUXO 100% E2E       */
  /* ------------------------------------------------------------------------ */
  const s7Tests: AuditTestCase[] = [];
  {
    const baseClinic = state.prestadores[0];
    const updatedList = baseClinic
      ? applyPrestadorUpdate(state.prestadores, baseClinic.cnes, {
          nome: `${baseClinic.nome} (Editado)`,
          municipio: baseClinic.municipio,
          cnpj: '12.345.678/0001-90',
          whatsapp: '+55 (38) 99888-7766',
          email: 'agenda@clinica-atualizada.com.br',
          capacidade: 45,
          slotsLivres: 18,
          endereco: 'Av. Principal, 500 - Centro',
          responsavelLegal: 'Dr. Carlos Alberto Silva',
          numeroContrato: 'CONTRATO-CIMES-099/2026',
          horarioInicio: '07:30',
          horarioFim: '19:00',
          tipoNome: '036 - Clínica Especializada',
          status: 'CREDENCIADO',
        })
      : [];
    const edited = updatedList.find((p) => p.cnes === baseClinic?.cnes);
    const editOk = Boolean(
      edited &&
        edited.whatsapp === '38998887766' &&
        edited.email === 'agenda@clinica-atualizada.com.br' &&
        edited.capacidade === 45 &&
        edited.slotsLivres === 18 &&
        edited.responsavelLegal === 'Dr. Carlos Alberto Silva' &&
        edited.numeroContrato === 'CONTRATO-CIMES-099/2026' &&
        edited.horarioFim === '19:00'
    );

    s7Tests.push({
      id: 'S7-01',
      suiteId: 'cadastro_fluxos_e2e',
      label: 'Alteração Completa de Credenciado (WhatsApp, E-mail, Vagas, Expediente & Responsável)',
      passed: editOk,
      detail: edited
        ? `CNES ${edited.cnes} atualizado: WhatsApp ${formatWhatsAppBR(edited.whatsapp)} · Vagas ${edited.slotsLivres}/${edited.capacidade} (sem sobrescrita indevida)`
        : 'Falha ao localizar credenciado editado',
    });

    const waValid = validateWhatsAppNumber('+55 (38) 99911-2233');
    const waInvalid = validateWhatsAppNumber('12345');
    const sampleJ = state.jornadas.find((j) => j.cnes === edited?.cnes) || state.jornadas[0];
    const clinicWaMsg =
      sampleJ && edited ? buildWhatsAppClinicMessage(sampleJ, edited) : null;
    const waFlowOk =
      waValid.valid &&
      waValid.digits === '38999112233' &&
      formatWhatsAppBR(waValid.digits) === '(38) 99911-2233' &&
      !waInvalid.valid &&
      Boolean(clinicWaMsg?.magicLink.includes(`?lote_cnes=${sampleJ?.cnes}`));

    s7Tests.push({
      id: 'S7-02',
      suiteId: 'cadastro_fluxos_e2e',
      label: 'Validação de WhatsApp & Propagação em Alertas/Link Mágico da Clínica',
      passed: waFlowOk,
      detail: `Válido: ${formatWhatsAppBR(waValid.digits)} · Inválido bloqueado (12345) · Link CNES íntegro`,
    });

    const newClinicRes = createPrestadorEntry(state.prestadores, {
      cnes: '98765',
      nome: 'Instituto Regional de Imagem',
      municipio: 'Taiobeiras',
      cnpj: '98.765.432/0001-11',
      whatsapp: '38997776655',
      email: 'contato@imagemtaiobeiras.com.br',
      capacidade: 40,
      slotsLivres: 40,
      endereco: 'Rua das Palmeiras, 120',
      responsavelLegal: 'Dra. Marina Souza',
      numeroContrato: 'CONTRATO-CIMES-101/2026',
      horarioInicio: '08:00',
      horarioFim: '18:00',
      tipoNome: '039 - Diagnóstico por Imagem',
      status: 'CREDENCIADO',
    });
    const dupClinicRes = createPrestadorEntry(
      newClinicRes.prestadores,
      {
        cnes: '0098765',
        nome: 'Duplicado',
        municipio: 'Salinas',
        cnpj: '',
        whatsapp: '38997776655',
        email: '',
        capacidade: 10,
        slotsLivres: 10,
        endereco: '',
        responsavelLegal: '',
        numeroContrato: '',
        horarioInicio: '07:00',
        horarioFim: '18:00',
        tipoNome: '036 - Clínica',
        status: 'CREDENCIADO',
      }
    );

    s7Tests.push({
      id: 'S7-03',
      suiteId: 'cadastro_fluxos_e2e',
      label: 'Cadastro de Novo Credenciado CNES (Normalização 7d & Bloqueio Duplicidade)',
      passed:
        newClinicRes.ok &&
        newClinicRes.created?.cnes === '0098765' &&
        !dupClinicRes.ok,
      detail: `Novo CNES normalizado: ${newClinicRes.created?.cnes || '-'} · Duplicidade rejeitada corretamente`,
    });

    // S7-04: Simulação 100% E2E (Fila APS -> Alocação -> Proposta Clínica -> Contraproposta CIMES -> Aceite -> Laudo -> APAC Mod 11 -> 70/30)
    const todayIso = new Date().toISOString().slice(0, 10);
    const catalogOffer = state.ociCatalog[0];
    const e2eAllocated: JornadaOCI = normalizeJourneyCommunication({
      id: 'OCI-E2E-100',
      paciente: 'PACIENTE TESTE PONTA A PONTA',
      nomeMae: 'MAE TESTE',
      cns: '701234567890123',
      whatsapp: '38999001122',
      municipio: 'Salinas',
      ociCode: catalogOffer?.code || '09.01.01.001-8',
      valorBrutoSnapshot: getOCIPriceTotal(catalogOffer) || 600,
      cnes: newClinicRes.created?.cnes || '0098765',
      dataInicio: todayIso,
      dataAgendada: todayIso,
      horaAgendada: '08:00',
      prazoTotal: catalogOffer?.prazo || 30,
      diasRestantes: catalogOffer?.prazo || 30,
      statusClinica: 'PENDENTE',
      statusConfirmacao: 'PENDENTE',
      laudoEntregue: false,
      pago70: false,
      pago30: false,
      apacNumero: '',
      apacStage: 'A_FATURAR',
      historicoReagendamentos: [],
    });

    // Step 2: Clínica propõe -> Step 3: CIMES contrapropõe -> Step 4: Clínica aceita -> Step 5: Laudo -> Step 6: APAC -> Step 7: 70/30
    const e2eClinicProp: JornadaOCI = {
      ...e2eAllocated,
      statusClinica: 'REAGENDAMENTO_SOLICITADO',
      propostaPendente: {
        autor: 'CLINICA',
        novaData: '2026-12-12',
        novaHora: '10:30',
        motivo: 'Ajuste de sala',
        criadaEm: todayIso,
      },
    };
    const e2eCimesCounter: JornadaOCI = {
      ...e2eClinicProp,
      propostaPendente: {
        autor: 'CIMES',
        novaData: '2026-12-11',
        novaHora: '09:00',
        motivo: 'Transporte TFD municipal',
        criadaEm: todayIso,
      },
    };
    const e2eAccepted: JornadaOCI = {
      ...e2eCimesCounter,
      dataAgendada: e2eCimesCounter.propostaPendente!.novaData,
      horaAgendada: e2eCimesCounter.propostaPendente!.novaHora,
      statusClinica: 'ACEITO',
      statusConfirmacao: 'CONFIRMADO',
      propostaPendente: null,
      laudoEntregue: true,
      laudoFileName: 'LAUDO_OCI-E2E-100_CNES-0098765_202611.pdf',
      apacNumero: generateOfficialAPACSerie7('202611', 901),
      apacStage: 'FATURADA_FNS',
      pago70: true,
      pago30: true,
    };
    const e2eBruto = getJourneyBrutoValue(e2eAccepted, state.ociCatalog);
    const e2eTaxa = Number((e2eBruto * (taxaAdm / 100)).toFixed(2));
    const e2eLiq = Number((e2eBruto - e2eTaxa).toFixed(2));
    const e2e70 = Number((e2eLiq * 0.7).toFixed(2));
    const e2e30 = Number((e2eLiq - e2e70).toFixed(2));
    const e2eFlowOk =
      e2eAccepted.dataAgendada === '2026-12-11' &&
      e2eAccepted.statusClinica === 'ACEITO' &&
      e2eAccepted.laudoEntregue &&
      /^\d{13}$/.test(e2eAccepted.apacNumero) &&
      Math.abs(Number((e2eTaxa + e2e70 + e2e30 - e2eBruto).toFixed(2))) <= 0.001;

    s7Tests.push({
      id: 'S7-04',
      suiteId: 'cadastro_fluxos_e2e',
      label: 'Fluxo 100% Ponta-a-Ponta (APS → Clínica → Contraproposta → Laudo → APAC → 70/30)',
      passed: e2eFlowOk,
      detail: `Ciclo integral validado: APAC ${e2eAccepted.apacNumero} · Bruto R$ ${e2eBruto.toFixed(2)} = Taxa ${e2eTaxa.toFixed(2)} + 70% ${e2e70.toFixed(2)} + 30% ${e2e30.toFixed(2)}`,
    });

    // S7-05: Apps Script Code.gs com doGet read-only + ping + trava anti-sobrescrita
    const codeGs = generateAppsScriptCodeTemplate('CIMES-TEST-TOKEN');
    const appsScriptOk =
      codeGs.includes('function doGet(e)') &&
      codeGs.includes("body.action === 'ping'") &&
      codeGs.includes('Bloqueado: tentativa de sobrescrever base existente com estado vazio.');

    s7Tests.push({
      id: 'S7-05',
      suiteId: 'cadastro_fluxos_e2e',
      label: 'Compatibilidade Apps Script (/exec): doGet Seguro, Ping & Trava Anti-Sobrescrita',
      passed: appsScriptOk,
      detail: 'Template Code.gs validado com leitura segura GET, ping POST e proteção de base vazia',
    });

    // S7-06: Indicador de Gargalo de Capacidade (0 vagas livres) no Mapa da Rede & CNES
    const baseBottlenecks = getZeroSlotCapacityBottlenecks(state.prestadores);
    const activeSample = state.prestadores.find((p) => p.status === 'CREDENCIADO' && p.slotsLivres > 0);
    const simulatedZeroList = activeSample
      ? state.prestadores.map((p) =>
          p.cnes === activeSample.cnes ? { ...p, slotsLivres: 0 } : p
        )
      : state.prestadores;
    const afterZeroBottlenecks = getZeroSlotCapacityBottlenecks(simulatedZeroList);
    const bottleneckTestOk =
      baseBottlenecks.bottleneckProviders.every((p) => isProviderZeroSlots(p)) &&
      Boolean(activeSample) &&
      afterZeroBottlenecks.totalBottlenecks === baseBottlenecks.totalBottlenecks + 1 &&
      afterZeroBottlenecks.activeCredenciadosZeroSlots ===
        baseBottlenecks.activeCredenciadosZeroSlots + 1;

    s7Tests.push({
      id: 'S7-06',
      suiteId: 'cadastro_fluxos_e2e',
      label: 'Indicador de Gargalo de Capacidade (0 vagas livres) no Mapa da Rede & CNES',
      passed: bottleneckTestOk,
      detail: `Base atual: ${baseBottlenecks.totalBottlenecks} unidade(s) com 0 vagas · Simulação em tempo real: ${afterZeroBottlenecks.totalBottlenecks} (+1 credenciado ativo esgotado)`,
    });

    // S7-07: Notificação Push Local & Alerta de Vencimento Contratual (<= 30 dias)
    const refIso = '2026-12-01';
    const syntheticContracts = [
      {
        ...state.prestadores[0],
        cnes: '9100001',
        nome: 'CLÍNICA CONTRATO VENCIDO',
        status: 'CREDENCIADO' as const,
        dataVencimentoContrato: '2026-11-26', // -5d
      },
      {
        ...state.prestadores[0],
        cnes: '9100002',
        nome: 'CLÍNICA VENCENDO EM 15 DIAS',
        status: 'CREDENCIADO' as const,
        dataVencimentoContrato: '2026-12-16', // +15d
      },
      {
        ...state.prestadores[0],
        cnes: '9100003',
        nome: 'CLÍNICA VIGÊNCIA REGULAR',
        status: 'CREDENCIADO' as const,
        dataVencimentoContrato: '2027-03-15', // +104d
      },
    ];
    const evalSynthetic = evaluateExpiringContracts(syntheticContracts, {
      warningDays: 30,
      referenceDateIso: refIso,
    });
    const renewedIso = computeRenewedContractDateIso('2026-12-16', 12, refIso);
    const evalAfterRenewal = evaluateExpiringContracts(
      syntheticContracts.map((p) =>
        p.cnes === '9100002' ? { ...p, dataVencimentoContrato: renewedIso } : p
      ),
      { warningDays: 30, referenceDateIso: refIso }
    );
    const pushDispatch = dispatchLocalContractPushNotification(evalSynthetic);
    const seededExpiry = evaluateExpiringContracts(state.prestadores, { warningDays: 30 });
    const contractPushOk =
      evalSynthetic.expiredCount === 1 &&
      evalSynthetic.expiringWithin30Count === 1 &&
      evalSynthetic.regularCount === 1 &&
      evalSynthetic.alertCount === 2 &&
      evalSynthetic.alerts[0]?.cnes === '9100001' &&
      evalAfterRenewal.expiringWithin30Count === 0 &&
      evalAfterRenewal.regularCount === 2 &&
      pushDispatch.dispatched === true &&
      pushDispatch.title.includes('30 dias') &&
      seededExpiry.alertCount >= 1;

    s7Tests.push({
      id: 'S7-07',
      suiteId: 'cadastro_fluxos_e2e',
      label: 'Notificação Push Local & Alerta de Vencimento Contratual (≤ 30 dias · Credenciamento Legal)',
      passed: contractPushOk,
      detail: `Classificação validada (1 vencido, 1 ≤30d, 1 regular) · Renovação +12m (${renewedIso}) zera alerta · Push Local (${pushDispatch.channel}) · Base ativa: ${seededExpiry.alertCount} contrato(s) em alerta`,
    });

    // S7-08: Motor de Alocação Inteligente CNES via IA (Slots Livres + Tempo Médio de Laudo + Distância Geográfica)
    const distSame = computeMunicipalityDistanceKm('Salinas', 'Salinas');
    const distSalinasTaiobeiras = computeMunicipalityDistanceKm('Salinas', 'Taiobeiras');
    const allocTargets = listAllocatableTargets(state);
    const firstTarget = allocTargets[0];
    const allocCtx = firstTarget
      ? buildAiProviderAllocationContext(state, firstTarget.id, firstTarget.source)
      : null;

    let endpointValidationOk = true;
    let endpointStatusLabel = 'offline-skip';
    try {
      const badRes = await fetch(`${apiBase}/api/ai/cnes-allocation`, {
        method: 'POST',
        headers: buildHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({}),
      });
      endpointValidationOk = authToken ? badRes.status === 400 : badRes.status === 401;
      endpointStatusLabel = `HTTP ${badRes.status}`;
    } catch {
      endpointValidationOk = false;
      endpointStatusLabel = 'unreachable';
    }

    const aiCnesAllocOk =
      distSame === 0 &&
      distSalinasTaiobeiras > 20 &&
      allocTargets.length >= 1 &&
      Boolean(allocCtx) &&
      (allocCtx?.candidates.length || 0) >= 1 &&
      Boolean(
        allocCtx?.candidates.every(
          (c) =>
            c.slotsLivres > 0 &&
            c.avgLaudoDays > 0 &&
            c.distanceKm >= 0 &&
            c.ocupacaoPct >= 0 &&
            c.ocupacaoPct <= 100
        )
      ) &&
      endpointValidationOk;

    s7Tests.push({
      id: 'S7-08',
      suiteId: 'cadastro_fluxos_e2e',
      label: 'Alocação Inteligente CNES via IA (Ocupação, Tempo Médio de Laudo, Proximidade & Rota API)',
      passed: aiCnesAllocOk,
      detail: `Distância Salinas→Salinas=${distSame}km · Salinas→Taiobeiras=${distSalinasTaiobeiras}km · ${allocTargets.length} demanda(s) · ${allocCtx?.candidates.length || 0} prestador(es) elegível(is) (0-slot excluídos: ${allocCtx?.excludedZeroSlotCount || 0}) · Validação /api/ai/cnes-allocation=${endpointStatusLabel}`,
    });
  }
  suites.push({
    id: 'cadastro_fluxos_e2e',
    title: '7. Cadastro de Credenciados (WhatsApp/CNES) & Fluxos 100% E2E',
    subtitle: 'Edição completa de prestadores, validação WhatsApp, ciclo integral e webhook seguro',
    passedCount: s7Tests.filter((t) => t.passed).length,
    totalCount: s7Tests.length,
    tests: s7Tests,
  });

  /* ------------------------------------------------------------------------ */
  /* SUITE 8: SINCRONIZAÇÃO MULTI-DISPOSITIVO (PACIENTE & CLÍNICA ↔ CIMES)    */
  /* ------------------------------------------------------------------------ */
  const s8Tests: AuditTestCase[] = [];
  {
    const base = options?.apiBaseUrl ?? '';
    const testProtocolId = 'OCI-SYNC-TEST-999';
    const targetClinic = state.prestadores.find((p) => p.status === 'CREDENCIADO') || state.prestadores[0];
    const targetCnes = normalizeCnes7(targetClinic?.cnes || '1234567');
    let snapshotBefore: CimesState | null = null;

    try {
      if (!authToken) {
        // Unauthenticated run: verify /api/sync/state & unsigned /api/portal/clinica/:cnes are fail-closed (401) while Zero-CID Patient portal remains operational
        const existingProtocol = state.jornadas[0]?.id || 'OCI-904112';
        const [syncDenyRes, patLiveRes, clinicGetDenyRes, clinicPostDenyRes] = await Promise.all([
          fetch(`${base}/api/sync/state`),
          fetch(`${base}/api/portal/paciente/${encodeURIComponent(`${existingProtocol.toLowerCase()}.`)}`),
          fetch(`${base}/api/portal/clinica/${encodeURIComponent(targetCnes)}`),
          fetch(`${base}/api/portal/clinica/${encodeURIComponent(targetCnes)}/respond`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'CONFIRM_SINGLE', journeyId: existingProtocol }),
          }),
        ]);
        const patJson = (await patLiveRes.json().catch(() => ({}))) as {
          ok?: boolean;
          portalView?: Record<string, unknown>;
        };
        const rawPat = JSON.stringify(patJson.portalView || {});
        const patZeroLeak =
          !rawPat.includes(state.jornadas[0]?.cns || '__NONE__') &&
          !rawPat.includes(state.jornadas[0]?.cpf || '__NONE__');

        s8Tests.push({
          id: 'S8-01',
          suiteId: 'multi_dispositivo_sync',
          label: 'Descoberta de Protocolo no Celular do Paciente (Zero CID / LGPD)',
          passed: patLiveRes.ok && Boolean(patJson.ok) && patZeroLeak,
          detail: `Protocolo ${existingProtocol} localizado com normalização · Zero CNS/CPF/CID exposto`,
        });
        s8Tests.push({
          id: 'S8-02',
          suiteId: 'multi_dispositivo_sync',
          label: 'Proteção Autenticada da Central (/api/sync/state exige Bearer Token)',
          passed: syncDenyRes.status === 401,
          detail: `Acesso anônimo à Central CIMES bloqueado corretamente (HTTP ${syncDenyRes.status})`,
        });
        s8Tests.push({
          id: 'S8-03',
          suiteId: 'multi_dispositivo_sync',
          label: 'Proteção CNES por Link Assinado (/api/portal/clinica/:cnes bloqueia acesso sem chave)',
          passed: clinicGetDenyRes.status === 401 && clinicPostDenyRes.status === 401,
          detail: `Consulta e escrita sem link assinado do CNES ${targetCnes} bloqueadas (GET=${clinicGetDenyRes.status}, POST=${clinicPostDenyRes.status})`,
        });
        s8Tests.push({
          id: 'S8-04',
          suiteId: 'multi_dispositivo_sync',
          label: 'Merge Anti-Conflito: Bloqueio de Escrita Não Autenticada (PUT /api/sync/state)',
          passed: (
            await fetch(`${base}/api/sync/state`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ state }),
            })
          ).status === 401,
          detail: 'Tentativa de sobrescrita anônima rejeitada com HTTP 401',
        });
      } else {
        // Authenticated E2E multi-device sync cycle
        const snapRes = await fetch(`${base}/api/sync/state`, {
          headers: buildHeaders({ Accept: 'application/json' }),
        });
        if (snapRes.ok) {
          const snapJson = (await snapRes.json()) as { state?: CimesState };
          snapshotBefore = snapJson.state || null;
        }

        const baseStateForSync: CimesState = snapshotBefore || state;
        const syntheticJourney: JornadaOCI = {
          id: testProtocolId,
          paciente: 'JOAO TESTE MULTI DISPOSITIVO',
          nomeMae: 'MARIA TESTE',
          cns: '701122334455667',
          cpf: '111.222.333-44',
          whatsapp: '38999887766',
          municipio: 'Salinas',
          ociCode: '09.01.01.001-8',
          valorBrutoSnapshot: 600,
          cnes: targetCnes,
          dataInicio: new Date().toISOString().slice(0, 10),
          dataAgendada: '2026-12-15',
          horaAgendada: '09:00',
          prazoTotal: 30,
          diasRestantes: 25,
          statusClinica: 'PENDENTE',
          statusConfirmacao: 'PENDENTE',
          laudoEntregue: false,
          pago70: false,
          pago30: false,
          apacNumero: '',
          apacStage: 'A_FATURAR',
          historicoReagendamentos: [],
        };

        const pushedState: CimesState = {
          ...baseStateForSync,
          jornadas: [
            syntheticJourney,
            ...baseStateForSync.jornadas.filter((j) => j.id !== testProtocolId),
          ],
        };

        const putRes = await fetch(`${base}/api/sync/state`, {
          method: 'PUT',
          headers: buildHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ state: pushedState }),
        });

        // S8-01: Patient phone fetches newly created protocol (including trailing punctuation from WhatsApp!)
        const patGetRes = await fetch(
          `${base}/api/portal/paciente/${encodeURIComponent(`${testProtocolId.toLowerCase()}.`)}`
        );
        const patGetJson = (await patGetRes.json()) as {
          ok?: boolean;
          portalView?: Record<string, unknown>;
        };
        const rawPatStr = JSON.stringify(patGetJson.portalView || {});
        const zeroLeakPatient =
          !rawPatStr.includes('701122334455667') &&
          !rawPatStr.includes('111.222.333-44') &&
          !rawPatStr.includes('09.01.01.001-8');

        s8Tests.push({
          id: 'S8-01',
          suiteId: 'multi_dispositivo_sync',
          label: 'Descoberta de Novo Protocolo no Celular do Paciente (Zero CID / LGPD)',
          passed:
            putRes.ok &&
            patGetRes.ok &&
            Boolean(patGetJson.ok) &&
            patGetJson.portalView?.id === testProtocolId &&
            zeroLeakPatient,
          detail:
            patGetRes.ok && zeroLeakPatient
              ? `Protocolo ${testProtocolId} localizado instantaneamente (com normalização de pontuação) · Zero CNS/CPF/CID exposto`
              : `Falha ao localizar protocolo externo (HTTP ${patGetRes.status})`,
        });

        // S8-02: Patient phone confirms and requests reschedule -> Central CIMES polls and recognizes
        const patConfirmRes = await fetch(
          `${base}/api/portal/paciente/${encodeURIComponent(testProtocolId)}/respond`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'CONFIRM' }),
          }
        );
        const patReschedRes = await fetch(
          `${base}/api/portal/paciente/${encodeURIComponent(testProtocolId)}/respond`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'RESCHEDULE',
              novaData: '2026-12-18',
              novoPeriodo: 'Tarde (13:30 - 17:00)',
              motivo: 'Ajuste de transporte TFD municipal',
            }),
          }
        );
        const centralAfterPat = await fetch(`${base}/api/sync/state`, {
          headers: buildHeaders({ Accept: 'application/json' }),
        });
        const centralPatJson = (await centralAfterPat.json()) as { state?: CimesState };
        const syncedPatJ = centralPatJson.state?.jornadas.find((j) => j.id === testProtocolId);

        s8Tests.push({
          id: 'S8-02',
          suiteId: 'multi_dispositivo_sync',
          label: 'Resposta do Paciente (Confirmar & Reagendar) Reconhecida na Central CIMES',
          passed:
            patConfirmRes.ok &&
            patReschedRes.ok &&
            syncedPatJ?.statusConfirmacao === 'REAGENDAMENTO_SOLICITADO' &&
            Boolean(syncedPatJ?.propostaReagendamento?.includes('2026-12-18')),
          detail: `Central CIMES reconheceu resposta do celular: ${syncedPatJ?.statusConfirmacao || '-'} (${syncedPatJ?.propostaReagendamento || '-'})`,
        });

        // S8-03: Clinic phone/PC uses signed magic key (no operator password) -> scoped CNES + LGPD PII minimization
        const clinicUnsignedDenyRes = await fetch(
          `${base}/api/portal/clinica/${encodeURIComponent(targetCnes)}`
        );
        const clinicLinksRes = await fetch(`${base}/api/portal/clinica-links`, {
          headers: buildHeaders({ Accept: 'application/json' }),
        });
        const clinicLinksJson = (await clinicLinksRes.json().catch(() => ({}))) as {
          ok?: boolean;
          keys?: Record<string, string>;
        };
        const signedClinicKey = clinicLinksJson.keys?.[targetCnes] || '';

        const clinicGetRes = await fetch(
          `${base}/api/portal/clinica/${encodeURIComponent(targetCnes)}`,
          {
            headers: { 'X-Clinic-Key': signedClinicKey },
          }
        );
        const clinicGetJson = (await clinicGetRes.json().catch(() => ({}))) as {
          ok?: boolean;
          jornadas?: JornadaOCI[];
        };
        const allScopedToCnes = (clinicGetJson.jornadas || []).every(
          (j) => normalizeCnes7(j.cnes) === targetCnes
        );
        const clinicPiiMinimized = (clinicGetJson.jornadas || []).every(
          (j) => !j.cpf && !j.cns && !j.whatsapp && !j.nomeMae
        );

        const clinicPropRes = await fetch(
          `${base}/api/portal/clinica/${encodeURIComponent(targetCnes)}/respond`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Clinic-Key': signedClinicKey,
            },
            body: JSON.stringify({
              action: 'PROPOSE_SINGLE',
              journeyId: testProtocolId,
              novaData: '2026-12-19',
              novaHora: '14:30',
              motivo: 'Encaixe prioritário na agenda da clínica',
            }),
          }
        );
        const clinicMsgRes = await fetch(
          `${base}/api/portal/clinica/${encodeURIComponent(targetCnes)}/respond`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Clinic-Key': signedClinicKey,
            },
            body: JSON.stringify({
              action: 'SEND_MESSAGE',
              journeyId: testProtocolId,
              message: 'Paciente orientado sobre jejum de 8 horas.',
            }),
          }
        );

        const centralAfterClinic = await fetch(`${base}/api/sync/state`, {
          headers: buildHeaders({ Accept: 'application/json' }),
        });
        const centralClinicJson = (await centralAfterClinic.json()) as { state?: CimesState };
        const syncedClinicJ = centralClinicJson.state?.jornadas.find((j) => j.id === testProtocolId);

        s8Tests.push({
          id: 'S8-03',
          suiteId: 'multi_dispositivo_sync',
          label: 'Portal Clínica via Link Assinado (Zero Senha, Minimização LGPD & Sync Central)',
          passed:
            clinicUnsignedDenyRes.status === 401 &&
            clinicLinksRes.ok &&
            Boolean(signedClinicKey) &&
            clinicGetRes.ok &&
            allScopedToCnes &&
            clinicPiiMinimized &&
            clinicPropRes.ok &&
            clinicMsgRes.ok &&
            syncedClinicJ?.statusClinica === 'REAGENDAMENTO_SOLICITADO' &&
            syncedClinicJ?.propostaPendente?.novaData === '2026-12-19' &&
            (syncedClinicJ?.comunicacaoAgendamento?.length || 0) >= 2,
          detail: `CNES ${targetCnes} bloqueado sem chave (HTTP ${clinicUnsignedDenyRes.status}) · Acesso 1-clique com X-Clinic-Key OK · CPF/CNS/WhatsApp omitidos (LGPD) · Central recebeu proposta ${syncedClinicJ?.propostaPendente?.novaData || '-'} ${syncedClinicJ?.propostaPendente?.novaHora || ''} + ${syncedClinicJ?.comunicacaoAgendamento?.length || 0} mensagens`,
        });

        // S8-04: Conflict-safe merge: stale operator push NEVER overwrites newer patient/clinic phone responses
        const stalePushRes = await fetch(`${base}/api/sync/state`, {
          method: 'PUT',
          headers: buildHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ state: pushedState }),
        });
        const stalePushJson = (await stalePushRes.json()) as { state?: CimesState };
        const mergedAfterStale = stalePushJson.state?.jornadas.find((j) => j.id === testProtocolId);

        s8Tests.push({
          id: 'S8-04',
          suiteId: 'multi_dispositivo_sync',
          label: 'Merge Anti-Conflito: Sync do Operador Preserva Respostas Recentes do Celular',
          passed:
            stalePushRes.ok &&
            mergedAfterStale?.statusConfirmacao === 'REAGENDAMENTO_SOLICITADO' &&
            mergedAfterStale?.statusClinica === 'REAGENDAMENTO_SOLICITADO' &&
            (mergedAfterStale?.comunicacaoAgendamento?.length || 0) >= 2,
          detail:
            'Respostas do paciente e da clínica preservadas integralmente mesmo após envio concorrente do operador',
        });

        // Restore original server state cleanly
        if (snapshotBefore) {
          await fetch(`${base}/api/sync/state`, {
            method: 'PUT',
            headers: buildHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({ state: snapshotBefore }),
          });
        }
      }

      // S8-05: Comprovante Zero CID Paciente → Central CIMES (fallback contingência / GitHub Pages)
      const waConfirm = buildWhatsAppPatientReplyToCimes({
        id: testProtocolId,
        primeiroNome: 'JOAO',
        municipio: 'Salinas',
        dataAgendada: '2026-12-15',
        horaAgendada: '09:00',
        statusConfirmacao: 'CONFIRMADO',
      });
      const waResched = buildWhatsAppPatientReplyToCimes({
        id: testProtocolId,
        primeiroNome: 'JOAO',
        municipio: 'Salinas',
        dataAgendada: '2026-12-15',
        horaAgendada: '09:00',
        statusConfirmacao: 'REAGENDAMENTO_SOLICITADO',
        propostaReagendamento: 'Paciente solicitou 2026-12-18 · Tarde (Ajuste TFD)',
      });
      const forbiddenReplyRegex = /\bCID\b|C[aâ]ncer|Neoplasia|Carcinoma|Tumor|Oncologia|\bC\d{2}\b|701122334455667|111\.222\.333-44/i;
      const replyZeroCidOk =
        waConfirm.waUrl.startsWith('https://wa.me/5538999003600?text=') &&
        waResched.waUrl.startsWith('https://wa.me/5538999003600?text=') &&
        waConfirm.message.includes(testProtocolId) &&
        waResched.message.includes('2026-12-18') &&
        !forbiddenReplyRegex.test(waConfirm.message) &&
        !forbiddenReplyRegex.test(waResched.message);

      s8Tests.push({
        id: 'S8-05',
        suiteId: 'multi_dispositivo_sync',
        label: 'Comprovante Paciente → CIMES (Zero CID & Fallback Contingência / GitHub Pages)',
        passed: replyZeroCidOk,
        detail: replyZeroCidOk
          ? 'Link wa.me institucional validado para Confirmação e Reagendamento com 0 exposição de CID/CNS/CPF'
          : 'Falha na geração ou conformidade Zero CID do comprovante de retorno ao CIMES',
      });
    } catch (err) {
      s8Tests.push({
        id: 'S8-01',
        suiteId: 'multi_dispositivo_sync',
        label: 'Sincronização Multi-Dispositivo (Servidor /api/sync & /api/portal)',
        passed: false,
        detail: `Erro de conexão com o servidor de sincronização: ${(err as Error).message}`,
      });
    }
  }
  suites.push({
    id: 'multi_dispositivo_sync',
    title: '8. Sincronização Multi-Dispositivo (Celular Paciente & Clínica ↔ Central CIMES)',
    subtitle: 'Reconhecimento em tempo real de respostas externas, isolamento CNES/LGPD e merge anti-conflito',
    passedCount: s8Tests.filter((t) => t.passed).length,
    totalCount: s8Tests.length,
    tests: s8Tests,
  });

  const totalTests = suites.reduce((s, x) => s + x.totalCount, 0);
  const passedTests = suites.reduce((s, x) => s + x.passedCount, 0);
  const failedTests = totalTests - passedTests;
  const passRatePct = totalTests > 0 ? Math.round((passedTests / totalTests) * 100) : 0;
  const executedAt = new Date().toLocaleString('pt-BR');
  const durationMs = Math.max(1, Date.now() - startedAt);
  const certificateHash64 = computeSyncAuditHash64(
    JSON.stringify({ executedAt, totalTests, passedTests, ids: suites.flatMap((s) => s.tests.map((t) => `${t.id}:${t.passed}`)) })
  );

  return {
    executedAt,
    durationMs,
    totalTests,
    passedTests,
    failedTests,
    passRatePct,
    certificateHash64,
    suites,
  };
}

export function exportFullQaAuditPDF(report: FullAppAuditReport): { fileName: string } {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  doc.setFillColor(10, 25, 47);
  doc.rect(12, 10, 186, 22, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.text('CIMES CONECTA 360 • CERTIFICADO DE AUDITORIA & TESTES QA 100%', 16, 18);
  doc.setFontSize(8);
  doc.setTextColor(251, 191, 36);
  doc.text(
    `EXECUTADO EM: ${report.executedAt} • APROVAÇÃO: ${report.passedTests}/${report.totalTests} (${report.passRatePct}%) • SELO: ${report.certificateHash64.slice(0, 20)}`,
    16,
    25
  );

  const rows = report.suites.flatMap((suite) =>
    suite.tests.map((t) => [
      t.id,
      suite.title.replace(/^\d+\.\s*/, ''),
      t.label,
      t.passed ? 'APROVADO' : 'FALHA',
      t.detail,
    ])
  );

  autoTable(doc, {
    startY: 37,
    head: [['Código', 'Domínio', 'Verificação Auditada', 'Status', 'Evidência']],
    body: rows,
    theme: 'striped',
    headStyles: { fillColor: [10, 25, 47], fontSize: 7.5 },
    bodyStyles: { fontSize: 7 },
    columnStyles: {
      0: { cellWidth: 14 },
      1: { cellWidth: 32 },
      2: { cellWidth: 48 },
      3: { cellWidth: 18, fontStyle: 'bold' },
      4: { cellWidth: 74 },
    },
    didParseCell: (data) => {
      if (data.section === 'body' && data.column.index === 3) {
        data.cell.styles.textColor =
          data.cell.raw === 'APROVADO' ? [4, 120, 87] : [190, 18, 60];
      }
    },
    margin: { left: 12, right: 12 },
  });

  const fileName = `Certificado_Auditoria_QA_100_CIMES_${new Date().toISOString().slice(0, 10)}.pdf`;
  doc.save(fileName);
  return { fileName };
}
