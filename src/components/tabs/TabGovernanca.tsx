import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Database,
  Download,
  FileCheck2,
  FileKey2,
  FlaskConical,
  FolderOpen,
  HardDrive,
  Lock,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { CimesState, WorkspaceMetadata } from '../../types/cimes';
import {
  exportFullQaAuditPDF,
  FullAppAuditReport,
  runFullAppAuditSuite,
} from '../../utils/appAuditSuite';
import { exportLgpdComplianceReportPDF } from '../../utils/cimesUtils';
import { DRIVE_FOLDER_TAXONOMY } from '../../services/googleWorkspaceService';

interface TabGovernancaProps {
  state: CimesState;
  taxaAdm?: number;
  workspaceMeta?: WorkspaceMetadata;
  onOpenCloudModal?: () => void;
  onExportDbStrategy?: () => void;
  onExportLgpdComplianceReport?: () => void;
  onAuditCompleted?: (report: FullAppAuditReport) => void;
}

export const TabGovernanca: React.FC<TabGovernancaProps> = ({
  state,
  taxaAdm = 8,
  workspaceMeta,
  onOpenCloudModal,
  onExportDbStrategy,
  onExportLgpdComplianceReport,
  onAuditCompleted,
}) => {
  const [subTab, setSubTab] = useState<'db_lgpd' | 'politica_qa' | 'auditoria'>('politica_qa');
  const [auditReport, setAuditReport] = useState<FullAppAuditReport | null>(null);
  const [runningAudit, setRunningAudit] = useState(false);

  const handleRunFullAudit = async () => {
    setRunningAudit(true);
    setSubTab('politica_qa');
    try {
      const report = await runFullAppAuditSuite(state, { taxaAdm });
      setAuditReport(report);
      if (onAuditCompleted) onAuditCompleted(report);
    } finally {
      setRunningAudit(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold text-navy-900 tracking-tight">
            Governança LGPD, Cofre Drive/Sheets & Auditoria QA 100%
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            Estratégia segura de persistência, mapa de pastas Google Drive (Zero CID), validação
            ponta a ponta dos 6 domínios do aplicativo e trilha auditável.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onOpenCloudModal && (
            <button
              type="button"
              onClick={onOpenCloudModal}
              className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-navy-900 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5 text-amber-600" />
              Planilha & Pastas Drive
            </button>
          )}
          {onExportDbStrategy && (
            <button
              type="button"
              onClick={onExportDbStrategy}
              className="px-3.5 py-2 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-900 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-sky-700" />
              Plano DB & LGPD (PDF)
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (onExportLgpdComplianceReport) {
                onExportLgpdComplianceReport();
              } else {
                exportLgpdComplianceReportPDF(state, workspaceMeta);
              }
            }}
            className="px-3.5 py-2 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileCheck2 className="w-3.5 h-3.5 text-emerald-700" />
            Exportar Relatório de Conformidade LGPD
          </button>
          <button
            type="button"
            disabled={runningAudit}
            onClick={handleRunFullAudit}
            className="px-4 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            <FlaskConical className="w-3.5 h-3.5 text-amber-400" />
            {runningAudit ? 'Executando Auditoria 100%...' : 'Executar Auditoria & Testes 100%'}
          </button>
        </div>
      </div>

      {/* Sub-tab Switcher */}
      <div className="flex flex-wrap gap-1.5 p-1 bg-slate-200/70 rounded-lg text-xs w-fit">
        <button
          type="button"
          onClick={() => setSubTab('politica_qa')}
          className={`px-3.5 py-1.5 rounded-md font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
            subTab === 'politica_qa'
              ? 'bg-white text-navy-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          1. Auditoria & Testes 100% do App
        </button>
        <button
          type="button"
          onClick={() => setSubTab('db_lgpd')}
          className={`px-3.5 py-1.5 rounded-md font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
            subTab === 'db_lgpd'
              ? 'bg-white text-navy-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Database className="w-3.5 h-3.5" />
          2. Estratégia de Banco de Dados & LGPD
        </button>
        <button
          type="button"
          onClick={() => setSubTab('auditoria')}
          className={`px-3.5 py-1.5 rounded-md font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
            subTab === 'auditoria'
              ? 'bg-white text-navy-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Lock className="w-3.5 h-3.5" />
          3. Trilha de Auditoria ({state.auditLogs.length})
        </button>
      </div>

      {/* TAB 1: FULL 100% APP AUDIT & QA CONSOLE */}
      {subTab === 'politica_qa' && (
        <div className="space-y-4">
          {/* Governance & Drive Folder Pillars */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div className="space-y-1">
              <div className="font-semibold text-navy-900 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-700" />
                Política Zero CID & LGPD
              </div>
              <p className="text-slate-600 leading-relaxed">
                Mensagens ao paciente (<code className="font-mono">?confirmar=</code>), nomes de
                arquivos no Google Drive e abas gerenciais do Sheets nunca expõem diagnósticos ou
                CID-10.
              </p>
            </div>
            <div className="space-y-1">
              <div className="font-semibold text-navy-900 flex items-center gap-1.5">
                <FolderOpen className="w-4 h-4 text-amber-700" />
                Cofre Drive em 5 Pastas Auditáveis
              </div>
              <p className="text-slate-600 leading-relaxed">
                Estrutura <code className="font-mono">Categoria / AAAAMM / CNES</code> para Laudos
                PDF, Contratos Gov.br, Comprovantes 70/30, Dossiês TCU/Lean e Lotes SIA{' '}
                <code className="font-mono">.TXT</code>.{' '}
                {workspaceMeta?.pendingUploads && workspaceMeta.pendingUploads.length > 0 && (
                  <strong className="text-amber-800">
                    ({workspaceMeta.pendingUploads.length} pendência(s) na fila)
                  </strong>
                )}
              </p>
            </div>
            <div className="space-y-1">
              <div className="font-semibold text-navy-900 flex items-center gap-1.5">
                <Lock className="w-4 h-4 text-sky-700" />
                Confirmação Explícita & Token em Memória
              </div>
              <p className="text-slate-600 leading-relaxed">
                Nenhuma escrita na Planilha Google ou upload no Drive ocorre silenciosamente; o
                token de sessão Google nunca é salvo em <code className="font-mono">localStorage</code>.
              </p>
            </div>
          </div>

          {/* QA Audit Results */}
          {auditReport ? (
            <div className="space-y-4">
              {/* KPI Summary Strip */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-6">
                  <div>
                    <div className="text-[11px] font-semibold text-slate-500">Conformidade QA</div>
                    <div
                      className={`text-2xl font-mono font-bold tabular-nums ${
                        auditReport.failedTests === 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {auditReport.passRatePct}%
                    </div>
                  </div>
                  <div className="h-9 w-px bg-slate-200 hidden sm:block" />
                  <div>
                    <div className="text-[11px] font-semibold text-slate-500">Testes Aprovados</div>
                    <div className="text-lg font-mono font-bold text-navy-900 tabular-nums">
                      {auditReport.passedTests} / {auditReport.totalTests}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold text-slate-500">Falhas</div>
                    <div
                      className={`text-lg font-mono font-bold tabular-nums ${
                        auditReport.failedTests === 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {auditReport.failedTests}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold text-slate-500">
                      Execução & Selo SHA-256
                    </div>
                    <div className="text-xs font-mono text-slate-700 tabular-nums">
                      {auditReport.durationMs}ms · {auditReport.executedAt} ·{' '}
                      {auditReport.certificateHash64.slice(0, 14)}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => exportFullQaAuditPDF(auditReport)}
                  className="px-3.5 py-2 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-emerald-700" />
                  Exportar Certificado QA (PDF)
                </button>
              </div>

              {/* 6 Domain Suites */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {auditReport.suites.map((suite) => {
                  const allPassed = suite.passedCount === suite.totalCount;
                  return (
                    <div
                      key={suite.id}
                      className="bg-white border border-slate-200 rounded-xl overflow-hidden text-xs"
                    >
                      <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-bold text-navy-900">{suite.title}</div>
                          <div className="text-[11px] text-slate-500">{suite.subtitle}</div>
                        </div>
                        <span
                          className={`font-mono font-bold tabular-nums whitespace-nowrap ${
                            allPassed ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {suite.passedCount}/{suite.totalCount} OK
                        </span>
                      </div>
                      <div className="divide-y divide-slate-100">
                        {suite.tests.map((test) => (
                          <div key={test.id} className="p-3 flex items-start gap-2.5">
                            {test.passed ? (
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                            ) : (
                              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                            )}
                            <div className="min-w-0">
                              <div className="font-semibold text-navy-900">
                                <span className="font-mono text-[11px] text-slate-400 mr-1.5">
                                  {test.id}
                                </span>
                                {test.label}
                              </div>
                              <div className="text-[11px] text-slate-600 mt-0.5 break-words">
                                {test.detail}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-bold text-navy-900 text-sm">
                    Console de Certificação 100% do App (6 Suítes · 26 Verificações Reais)
                  </div>
                  <p className="text-slate-600 mt-1">
                    Valida Captação APS & Score Clínico, Esteira Lean & Atraso Crítico 48h, APAC
                    Série 7 Módulo 11, Financeiro 70/30, Política Zero CID / LGPD, Taxonomia das 5
                    Pastas no Drive, 6 Abas do Sheets e saúde das APIs do servidor.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={runningAudit}
                  onClick={handleRunFullAudit}
                  className="px-4 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-semibold inline-flex items-center gap-2 cursor-pointer"
                >
                  <FlaskConical className="w-3.5 h-3.5 text-amber-400" />
                  Iniciar Bateria Completa Agora
                </button>
              </div>

              {/* Compact preview of the 5 Drive Folders */}
              <div className="border-t border-slate-200 pt-3 grid grid-cols-1 md:grid-cols-5 gap-2.5 text-[11px]">
                {DRIVE_FOLDER_TAXONOMY.map((spec) => (
                  <div
                    key={spec.key}
                    className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1"
                  >
                    <div className="font-semibold text-navy-900">{spec.label}</div>
                    <div className="font-mono text-[10px] text-slate-500 break-all">
                      {spec.folderName}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: DATABASE STRATEGY & LGPD SECURITY ARCHITECTURE */}
      {subTab === 'db_lgpd' && (
        <div className="space-y-5">
          {/* Architectural Choice Cards */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <div className="bg-white border-2 border-navy-900/20 rounded-xl p-5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[11px] font-bold text-emerald-700">
                    RECOMENDADO PARA PRODUÇÃO CONSORCIAL (SUS / TCU)
                  </div>
                  <h2 className="text-sm font-bold text-navy-900 mt-0.5">
                    PostgreSQL Gerenciado (Cloud SQL) em Região Brasil (southamerica-east1)
                  </h2>
                </div>
                <Database className="w-5 h-5 text-navy-900 shrink-0" />
              </div>
              <p className="text-slate-600 leading-relaxed">
                Para dados assistenciais e financeiros do PMAE/SUS (repasse 70/30, APAC Série 7,
                conciliação OB/FNS e prestação de contas TCU/TCE-MG), um banco relacional ACID
                gerenciado no Brasil é a escolha mais sólida e auditável.
              </p>
              <ul className="space-y-1.5 text-slate-700 list-disc pl-4">
                <li>
                  <strong>Row-Level Security (RLS) nativo:</strong> isola automaticamente cada
                  Município (<code className="font-mono">municipio_id</code>) e cada Clínica (
                  <code className="font-mono">cnes_id</code>) no próprio motor do banco.
                </li>
                <li>
                  <strong>Integridade transacional ACID:</strong> impede pagamento duplicado de
                  parcelas 70/30, estouro de vagas CNES ou emissão de APAC sem Laudo PDF.
                </li>
                <li>
                  <strong>Relatórios analíticos e Lean:</strong> consultas agregadas rápidas de
                  Lead Time médio por OCI × Prestador sem duplicação de dados.
                </li>
                <li>
                  <strong>Residência & Retenção Legal:</strong> dados hospedados em São Paulo
                  (<code className="font-mono">southamerica-east1</code>) com backup imutável e
                  guarda de 20 anos (Lei nº 13.787/2018).
                </li>
              </ul>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[11px] font-bold text-sky-700">
                    CAMADA OPERACIONAL ATIVA (SHEETS + DRIVE COFRE)
                  </div>
                  <h2 className="text-sm font-bold text-navy-900 mt-0.5">
                    Google Workspace Nativo (Sheets Multiabas + 5 Pastas Drive)
                  </h2>
                </div>
                <HardDrive className="w-5 h-5 text-sky-700 shrink-0" />
              </div>
              <p className="text-slate-600 leading-relaxed">
                Atende imediatamente a operação do consórcio com custo zero de servidor, controle de
                escopo mínimo (<code className="font-mono">drive.file</code> +{' '}
                <code className="font-mono">spreadsheets</code>), token apenas em memória e
                confirmação explícita em cada gravação.
              </p>
              <ul className="space-y-1.5 text-slate-700 list-disc pl-4">
                <li>
                  <strong>Cofre organizado em 5 pastas:</strong> Laudos PDF, Contratos Gov.br,
                  Comprovantes 70/30, Dossiês TCU/Lean e Lotes SIA{' '}
                  <code className="font-mono">.TXT</code> separados por competência e CNES.
                </li>
                <li>
                  <strong>Mascaramento LGPD na planilha:</strong> beneficiários e CNS vão mascarados
                  para as abas gerenciais do Google Sheets.
                </li>
                <li>
                  <strong>Evolução natural:</strong> quando o volume ultrapassar 10 operadores
                  simultâneos, o PostgreSQL (Cloud SQL) assume a escrita transacional mantendo o
                  Drive/Sheets como espelho gerencial e documental.
                </li>
              </ul>
            </div>
          </div>

          {/* 4-Layer LGPD & Security Architecture */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 text-xs">
            <div className="border-b border-slate-200 pb-3">
              <h2 className="text-sm font-bold text-navy-900 inline-flex items-center gap-1.5">
                <FileKey2 className="w-4 h-4 text-emerald-700" />
                Arquitetura de 4 Camadas para Segurança & Conformidade LGPD (Lei nº 13.709/2018)
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Dados de saúde são classificados como <strong>dados pessoais sensíveis</strong> (Art.
                5º, II e Art. 11 da LGPD), exigindo proteção técnica reforçada desde a concepção
                (Privacy by Design).
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
                <div className="font-bold text-navy-900">1. Cofre de PII & Pseudonimização</div>
                <p className="text-slate-600 leading-relaxed">
                  Isolar <code className="font-mono">CPF</code>, <code className="font-mono">CNS</code>,
                  nome da mãe e telefone em schema/coleção separada (
                  <code className="font-mono">pii_vault</code>) com criptografia por coluna
                  (AES-256 + Cloud KMS) e referência via UUID na esteira operacional.
                </p>
              </div>
              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
                <div className="font-bold text-navy-900">2. Armazenamento Privado de Laudos</div>
                <p className="text-slate-600 leading-relaxed">
                  Laudos PDF e Contratos Gov.br ficam em pastas restritas com acesso apenas pela
                  conta institucional ou <strong>Cloud Storage privado</strong> com Signed URLs
                  temporárias (5 min).
                </p>
              </div>
              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
                <div className="font-bold text-navy-900">3. Tokens Efêmeros & Zero CID</div>
                <p className="text-slate-600 leading-relaxed">
                  Links externos de confirmação exibem apenas data, local e horário, sem diagnóstico
                  ou CID-10; sessão Google Workspace retida exclusivamente em memória.
                </p>
              </div>
              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
                <div className="font-bold text-navy-900">4. Trilha Imutável & Retenção</div>
                <p className="text-slate-600 leading-relaxed">
                  Tabela <code className="font-mono">audit_logs</code> em modo{' '}
                  <strong>append-only</strong> com hash SHA-256 encadeado, atendendo Arts. 7º, 11 e
                  46 da LGPD e guarda de 20 anos (Lei nº 13.787/2018).
                </p>
              </div>
            </div>
          </div>

          {/* RBAC + RLS Matrix */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="text-xs font-bold text-navy-900 inline-flex items-center gap-1.5">
                <Users className="w-4 h-4 text-sky-700" />
                Matriz de Controle de Acesso (RBAC + Row-Level Security por Ator)
              </div>
              <span className="text-[11px] text-slate-500">
                Princípio do Menor Privilégio (Art. 46 LGPD)
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                    <th className="py-2.5 px-4">Perfil / Ator</th>
                    <th className="py-2.5 px-4">Autenticação</th>
                    <th className="py-2.5 px-4">Escopo de Dados (RLS / Rules)</th>
                    <th className="py-2.5 px-4">Proteção de Dados Sensíveis</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  <tr>
                    <td className="py-2.5 px-4 font-semibold text-navy-900">Operador Central CIMES</td>
                    <td className="py-2.5 px-4 font-mono text-[11px]">OIDC / Google + MFA</td>
                    <td className="py-2.5 px-4">14 municípios consorciados (Regulação, APAC, 70/30)</td>
                    <td className="py-2.5 px-4">Acesso integral sob log imutável por CPF/CNS visualizado</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-semibold text-navy-900">Município Solicitante (APS)</td>
                    <td className="py-2.5 px-4 font-mono text-[11px]">Conta Institucional + RBAC</td>
                    <td className="py-2.5 px-4">Restrito a <code className="font-mono">municipio_id</code> próprio</td>
                    <td className="py-2.5 px-4">Vê apenas munícipes e rotas TFD da sua cidade</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-semibold text-navy-900">Prestador Credenciado (CNES)</td>
                    <td className="py-2.5 px-4 font-mono text-[11px]">Conta CNES / Gov.br</td>
                    <td className="py-2.5 px-4">Restrito a <code className="font-mono">cnes_id</code> próprio</td>
                    <td className="py-2.5 px-4">Apenas agendas alocadas + upload direto de Laudo PDF</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-semibold text-navy-900">Paciente (Portal Confirmação)</td>
                    <td className="py-2.5 px-4 font-mono text-[11px]">Token Opaco Efêmero</td>
                    <td className="py-2.5 px-4">Somente o agendamento vinculado ao token</td>
                    <td className="py-2.5 px-4"><strong>Política Zero CID</strong> (sem diagnóstico/procedimento sensível)</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-semibold text-navy-900">Auditoria / TCU / TCE-MG</td>
                    <td className="py-2.5 px-4 font-mono text-[11px]">Read-Only + MFA</td>
                    <td className="py-2.5 px-4">Views consolidadas de faturamento e performance Lean</td>
                    <td className="py-2.5 px-4">Nome e CNS mascarados automaticamente + selo SHA-256</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: AUDIT LOG TABLE */}
      {subTab === 'auditoria' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                <th className="py-3 px-4">Data / Hora</th>
                <th className="py-3 px-4">Evento</th>
                <th className="py-3 px-4">Detalhamento Auditado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {state.auditLogs.length === 0 ? (
                <tr>
                  <td colSpan={3} className="py-8 text-center text-slate-500">
                    Nenhum evento auditado registrado nesta sessão.
                  </td>
                </tr>
              ) : (
                state.auditLogs.slice(0, 80).map((l, idx) => (
                  <tr key={`${l.ts}-${idx}`} className="hover:bg-slate-50/80">
                    <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500 whitespace-nowrap tabular-nums">
                      {l.ts}
                    </td>
                    <td className="py-2.5 px-4 font-mono font-semibold text-navy-900 whitespace-nowrap">
                      {l.evento}
                    </td>
                    <td className="py-2.5 px-4 text-slate-700">{l.detalhe}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
