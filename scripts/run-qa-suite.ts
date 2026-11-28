import { createInitialState } from '../src/data/initialState';
import { recalculateSLAForJourneys } from '../src/utils/cimesUtils';
import { runFullAppAuditSuite } from '../src/utils/appAuditSuite';

async function main() {
  const baseState = createInitialState();
  const state = {
    ...baseState,
    jornadas: recalculateSLAForJourneys(baseState.jornadas),
  };

  const apiBaseUrl = process.env.QA_API_BASE || 'http://127.0.0.1:3000';
  console.log(`\n[CIMES Conecta 360] Executando Auditoria & Testes 100% (API: ${apiBaseUrl})...\n`);

  const report = await runFullAppAuditSuite(state, { apiBaseUrl, taxaAdm: 8 });

  for (const suite of report.suites) {
    console.log(`=== ${suite.title} (${suite.passedCount}/${suite.totalCount}) ===`);
    for (const test of suite.tests) {
      const icon = test.passed ? 'PASS' : 'FAIL';
      console.log(`  [${icon}] ${test.id} ${test.label} -> ${test.detail}`);
    }
    console.log('');
  }

  console.log(
    `RESULTADO FINAL: ${report.passedTests}/${report.totalTests} aprovados (${report.passRatePct}%) em ${report.durationMs}ms · Selo ${report.certificateHash64.slice(0, 16)}`
  );

  if (report.failedTests > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Erro fatal na execução da suíte QA:', err);
  process.exit(1);
});
