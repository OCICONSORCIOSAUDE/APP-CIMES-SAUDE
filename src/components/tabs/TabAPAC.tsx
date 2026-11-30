import React, { useState } from 'react';
import { AlertTriangle, CheckCheck, FileCode2, MailCheck, RotateCcw, Send } from 'lucide-react';
import { CimesState, GlosaWorkflowStatus, ReminderAlertCode } from '../../types/cimes';
import { formatBRL, getJourneyBrutoValue } from '../../utils/cimesUtils';
import { SiaFinancialImpactSimulator } from './SiaFinancialImpactSimulator';

interface TabAPACProps {
  state: CimesState;
  competencia: string;
  taxaAdm: number;
  onChangeCompetencia: (comp: string) => void;
  onExportSiaTxt: () => void;
  onIssueSingle: (id: string, seq: number) => void;
  onIssueAllBatch: () => void;
  onAdvanceAllToSia: () => void;
  onAdvanceStage: (id: string) => void;
  onSendFaturamentoEmail: (email: string) => void;
  onWhatsAppClinic?: (id: string, stageCode?: ReminderAlertCode) => void;
  onOpenRaioX?: (id: string) => void;
  onUpdateGlosaWorkflow: (
    id: string,
    payload: {
      siaGlosada: boolean;
      glosaMotivo?: string;
      glosaStatus?: GlosaWorkflowStatus;
      glosaCompetenciaReapresentacao?: string;
    }
  ) => void;
}

const MOTIVOS_GLOSA = [
  'CNS divergente / desatualizado no CADSUS',
  'CBO executante incompatível com a OCI',
  'Prazo fatal 30d/60d excedido sem justificativa',
  'Laudo clínico incompleto ou sem assinatura digital',
  'Duplicidade de procedimento na competência SIA',
];

export const TabAPAC: React.FC<TabAPACProps> = ({
  state,
  competencia,
  taxaAdm,
  onChangeCompetencia,
  onExportSiaTxt,
  onIssueSingle,
  onIssueAllBatch,
  onAdvanceAllToSia,
  onAdvanceStage,
  onSendFaturamentoEmail,
  onWhatsAppClinic,
  onOpenRaioX,
  onUpdateGlosaWorkflow,
}) => {
  const [faturamentoEmail, setFaturamentoEmail] = useState('faturamento@cimes.mg.gov.br');
  const [glosaModalId, setGlosaModalId] = useState<string | null>(null);
  const [glosaMotivo, setGlosaMotivo] = useState(MOTIVOS_GLOSA[0]);
  const [glosaStatus, setGlosaStatus] = useState<GlosaWorkflowStatus>('EM_RECURSO');
  const [glosaCompReap, setGlosaCompReap] = useState(competencia);

  const glosasAtivas = state.jornadas.filter(
    (j) => j.siaGlosada || (j.glosaStatus && j.glosaStatus !== 'NENHUMA')
  );

  const openGlosaDialog = (id: string) => {
    const j = state.jornadas.find((x) => x.id === id);
    if (!j) return;
    setGlosaModalId(id);
    setGlosaMotivo(j.glosaMotivo || MOTIVOS_GLOSA[0]);
    setGlosaStatus(j.glosaStatus && j.glosaStatus !== 'NENHUMA' ? j.glosaStatus : 'EM_RECURSO');
    setGlosaCompReap(j.glosaCompetenciaReapresentacao || competencia);
  };

  const handleSaveGlosa = () => {
    if (!glosaModalId) return;
    onUpdateGlosaWorkflow(glosaModalId, {
      siaGlosada: glosaStatus !== 'RESOLVIDA',
      glosaMotivo,
      glosaStatus,
      glosaCompetenciaReapresentacao: glosaCompReap,
    });
    setGlosaModalId(null);
  };

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-lg font-bold text-navy-900 tracking-tight">
              Esteira Normativa APAC Série 7 (Mód. 11), SIA `.TXT` & Tratamento de Glosas
            </h1>
            <p className="text-xs text-slate-600 mt-1">
              Validação normativa (Portaria SAES/MS nº 1.821/2024), emissão e avanço em lote,
              controle de reapresentação de glosas e envio nominal ao faturamento.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              maxLength={6}
              value={competencia}
              onChange={(e) => onChangeCompetencia(e.target.value.replace(/\D/g, ''))}
              placeholder="AAAAMM"
              className="w-24 px-3 py-2 border border-slate-200 rounded-lg text-xs font-mono font-bold text-center tabular-nums"
            />
            <button
              onClick={onExportSiaTxt}
              className="px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileCode2 className="w-3.5 h-3.5" />
              Gerar Arquivo Magnético SIA (.TXT)
            </button>
          </div>
        </div>

        {/* Batch Actions & Email Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100 text-xs">
          <div className="flex flex-wrap gap-2">
            <button
              onClick={onIssueAllBatch}
              className="px-3.5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              Emitir Todas as APACs Aptas em Lote
            </button>
            <button
              onClick={onAdvanceAllToSia}
              className="px-3.5 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              Marcar Lote como Enviado SIA
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="email"
              value={faturamentoEmail}
              onChange={(e) => setFaturamentoEmail(e.target.value)}
              placeholder="faturamento@cimes.mg.gov.br"
              className="px-3 py-2 border border-slate-200 rounded-lg text-xs w-64"
            />
            <button
              onClick={() => onSendFaturamentoEmail(faturamentoEmail)}
              className="px-3.5 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <MailCheck className="w-3.5 h-3.5 text-amber-400" />
              Enviar Lote ao Faturamento
            </button>
          </div>
        </div>
      </div>

      {/* Simulador de Impacto Financeiro — Fechamento Arquivo Magnético SIA */}
      <SiaFinancialImpactSimulator
        state={state}
        competencia={competencia}
        taxaAdm={taxaAdm}
        onWhatsAppClinic={onWhatsAppClinic}
        onOpenRaioX={onOpenRaioX}
      />

      {/* Glosa Treatment Strip (shown when active glosas exist) */}
      {glosasAtivas.length > 0 && (
        <div className="bg-rose-50/70 border border-rose-200 rounded-xl p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-bold text-rose-900 inline-flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-rose-700" />
              Esteira de Tratamento e Reapresentação de Glosas SIA ({glosasAtivas.length})
            </div>
            <span className="text-[11px] text-rose-800 font-medium">
              Evite perda de receita: corrija a inconsistência e reapresente na competência seguinte
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
            {glosasAtivas.map((j) => (
              <div
                key={j.id}
                className="bg-white border border-rose-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-2"
              >
                <div>
                  <div className="font-semibold text-navy-900">
                    {j.paciente}{' '}
                    <span className="font-mono text-[11px] text-slate-500">({j.id})</span>
                  </div>
                  <div className="text-[11px] text-rose-800 mt-0.5">
                    {j.glosaMotivo || 'Motivo pendente de classificação'} · Status:{' '}
                    <strong>{j.glosaStatus || 'EM_RECURSO'}</strong>
                    {j.glosaCompetenciaReapresentacao && (
                      <span> · Reap. {j.glosaCompetenciaReapresentacao}</span>
                    )}
                  </div>
                </div>
                <button
                  onClick={() => openGlosaDialog(j.id)}
                  className="px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-semibold cursor-pointer"
                >
                  Tratar Glosa
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* APAC Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
              <th className="py-3 px-4">Protocolo & Paciente</th>
              <th className="py-3 px-4">OCI & Valor Bruto</th>
              <th className="py-3 px-4">APAC Série 7 (Mód. 11)</th>
              <th className="py-3 px-4">Malha Fina & Estágio FNS</th>
              <th className="py-3 px-4 text-right">Ações Normativas</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {state.jornadas.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-10 text-center text-slate-500">
                  Nenhuma jornada OCI registrada para processamento APAC.
                </td>
              </tr>
            ) : (
              state.jornadas.map((j, idx) => {
                const malhaOk = Boolean(j.laudoEntregue && j.cns && j.cns.length === 15 && j.cnes);
                return (
                  <tr key={j.id} className="hover:bg-slate-50/80">
                    <td className="py-3 px-4">
                      <div className="font-mono font-bold text-navy-900">{j.id}</div>
                      <div className="font-semibold text-slate-900 mt-0.5">{j.paciente}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-mono font-semibold text-slate-800">{j.ociCode}</div>
                      <div className="text-[11px] text-emerald-700 font-mono font-semibold tabular-nums mt-0.5">
                        {formatBRL(getJourneyBrutoValue(j, state.ociCatalog))}
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono font-bold text-teal-800 tabular-nums">
                      {j.apacNumero || (
                        <span className="text-slate-400 font-normal">Pendente Emissão</span>
                      )}
                      {j.apacCompetencia && (
                        <div className="text-[10px] text-slate-500 font-normal">
                          Comp. {j.apacCompetencia}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 space-y-1">
                      <div
                        className={`text-[11px] font-semibold ${
                          j.siaGlosada
                            ? 'text-rose-700'
                            : j.apacStage === 'FATURADA_FNS'
                            ? 'text-emerald-700'
                            : 'text-slate-800'
                        }`}
                      >
                        {j.siaGlosada
                          ? `Glosada no SIA (${j.glosaStatus || 'EM_RECURSO'})`
                          : j.apacStage || 'A_FATURAR'}
                      </div>
                      <div
                        className={`text-[11px] ${
                          malhaOk ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {malhaOk ? 'Malha Pré-SIA validada' : 'Aguardando Laudo PDF / CNS 15d'}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {!j.apacNumero ? (
                          <button
                            onClick={() => onIssueSingle(j.id, idx + 1)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                              malhaOk
                                ? 'bg-teal-700 hover:bg-teal-800 text-white'
                                : 'bg-slate-200 text-slate-600 hover:bg-slate-300'
                            }`}
                          >
                            Emitir APAC Mód. 11
                          </button>
                        ) : (
                          <>
                            <button
                              onClick={() => onAdvanceStage(j.id)}
                              className="px-3 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-xs font-semibold cursor-pointer"
                            >
                              Avançar Estágio
                            </button>
                            <button
                              onClick={() => openGlosaDialog(j.id)}
                              title="Registrar ou tratar Glosa SIA"
                              className="px-2.5 py-1.5 rounded-lg border border-rose-200 hover:bg-rose-50 text-rose-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" />
                              Glosa
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Glosa Workflow Modal */}
      {glosaModalId && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-4 text-xs">
            <div className="border-b border-slate-200 pb-3 flex items-center justify-between">
              <div>
                <div className="text-[11px] font-semibold text-rose-700">
                  Esteira de Glosas SIA · {glosaModalId}
                </div>
                <h3 className="text-base font-bold text-navy-900 mt-0.5">
                  Tratamento e Reapresentação de APAC
                </h3>
              </div>
              <button
                onClick={() => setGlosaModalId(null)}
                className="text-slate-400 hover:text-slate-700 font-bold cursor-pointer"
              >
                Fechar
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Motivo da Inconsistência / Glosa SIA
                </label>
                <select
                  value={glosaMotivo}
                  onChange={(e) => setGlosaMotivo(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  {MOTIVOS_GLOSA.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Estágio do Recurso
                  </label>
                  <select
                    value={glosaStatus}
                    onChange={(e) => setGlosaStatus(e.target.value as GlosaWorkflowStatus)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-semibold"
                  >
                    <option value="EM_RECURSO">Em Análise / Recurso</option>
                    <option value="REAPRESENTADA">Corrigida & Reapresentada</option>
                    <option value="RESOLVIDA">Glosa Resolvida / Baixada</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Competência Reapresentação
                  </label>
                  <input
                    type="text"
                    maxLength={6}
                    value={glosaCompReap}
                    onChange={(e) => setGlosaCompReap(e.target.value.replace(/\D/g, ''))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                onClick={() => setGlosaModalId(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 font-semibold text-slate-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                onClick={handleSaveGlosa}
                className="px-4 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-semibold cursor-pointer"
              >
                Salvar Tratamento de Glosa
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
