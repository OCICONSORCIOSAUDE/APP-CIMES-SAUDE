import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  CheckCheck,
  FileCheck2,
  MessageSquare,
  Pencil,
  RotateCcw,
  Search,
  Send,
  Upload,
} from 'lucide-react';
import { CimesState, JornadaOCI } from '../../types/cimes';
import { formatWhatsAppBR, normalizeCnes7, resolveClinicPortalOptions } from '../../utils/cimesUtils';

export interface PortalCredenciadoProps {
  state: CimesState;
  lockedClinicCnes: string | null;
  initialSelectedCnes?: string | null;
  highlightedJourneyId?: string | null;
  onClearHighlight?: () => void;
  onBack: () => void;
  onConfirmSingle: (id: string) => void;
  onConfirmAllBatch: (cnes: string) => void;
  onOpenSingleReschedule: (id: string) => void;
  onOpenBatchReschedule: (cnes: string) => void;
  onAcceptCimesCounterProposal: (id: string) => void;
  onSendClinicMessage: (id: string, message: string) => void;
  onWhatsAppCimes: (id: string, customNote?: string) => void;
  onEditClinicProfile?: (cnes: string) => void;
  onUploadLaudo: (file: File, id: string) => void;
}

interface ErrorBoundaryProps {
  onBack: () => void;
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

class ClinicPortalErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Erro inesperado ao renderizar o Portal do Credenciado.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="max-w-3xl w-full mx-auto px-4 py-10">
          <div className="bg-white border border-rose-200 rounded-xl p-6 space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-rose-700 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-base font-bold text-navy-900">
                  Recuperação Segura do Portal da Clínica
                </h2>
                <p className="text-xs text-slate-600 mt-1">
                  Ocorreu uma inconsistência de estado ao carregar esta unidade ({this.state.errorMessage}).
                  Os dados locais permanecem preservados.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => this.setState({ hasError: false, errorMessage: '' })}
                className="px-3.5 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Tentar Carregar Novamente
              </button>
              <button
                type="button"
                onClick={this.props.onBack}
                className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Voltar ao Painel Central CIMES
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

type QueueFilter = 'TODOS' | 'PENDENTES' | 'NEGOCIACAO' | 'CONFIRMADOS';

const PortalCredenciadoInner: React.FC<PortalCredenciadoProps> = ({
  state,
  lockedClinicCnes,
  initialSelectedCnes,
  highlightedJourneyId,
  onClearHighlight,
  onBack,
  onConfirmSingle,
  onConfirmAllBatch,
  onOpenSingleReschedule,
  onOpenBatchReschedule,
  onAcceptCimesCounterProposal,
  onSendClinicMessage,
  onWhatsAppCimes,
  onEditClinicProfile,
  onUploadLaudo,
}) => {
  const incomingTargetCnes = normalizeCnes7(lockedClinicCnes || initialSelectedCnes);

  const { options: clinicOptions, effectiveCnes: defaultCnes } = useMemo(
    () => resolveClinicPortalOptions(state, incomingTargetCnes || null),
    [state, incomingTargetCnes]
  );

  const [selectedCnes, setSelectedCnes] = useState<string>(defaultCnes);
  const [queueFilter, setQueueFilter] = useState<QueueFilter>('TODOS');
  const [search, setSearch] = useState('');
  const [expandedThreadId, setExpandedThreadId] = useState<string | null>(
    highlightedJourneyId || null
  );
  const [draftMessages, setDraftMessages] = useState<Record<string, string>>({});

  // Sync CNES whenever lockedClinicCnes or initialSelectedCnes arrives from WhatsApp modal or URL
  useEffect(() => {
    if (incomingTargetCnes) {
      setSelectedCnes(incomingTargetCnes);
      setQueueFilter('TODOS');
      setSearch('');
    } else if (!selectedCnes && defaultCnes) {
      setSelectedCnes(defaultCnes);
    }
  }, [incomingTargetCnes, defaultCnes]);

  // Auto-expand communication drawer for highlighted protocol
  useEffect(() => {
    if (highlightedJourneyId) {
      setExpandedThreadId(highlightedJourneyId);
      setQueueFilter('TODOS');
      setSearch('');
    }
  }, [highlightedJourneyId]);

  const currentCnes = normalizeCnes7(lockedClinicCnes || selectedCnes || defaultCnes);
  const currentClinic =
    state.prestadores.find((p) => normalizeCnes7(p.cnes) === currentCnes) || null;
  const currentOption = clinicOptions.find((o) => o.cnes === currentCnes) || null;

  const allClinicRows = useMemo(() => {
    const list = state.jornadas.filter((j) => normalizeCnes7(j.cnes) === currentCnes);
    // Highlighted journey surfaces at the very top for immediate visual confirmation
    return [...list].sort((a, b) => {
      if (highlightedJourneyId) {
        if (a.id === highlightedJourneyId) return -1;
        if (b.id === highlightedJourneyId) return 1;
      }
      const aNeg = a.propostaPendente || a.statusClinica === 'REAGENDAMENTO_SOLICITADO' ? 1 : 0;
      const bNeg = b.propostaPendente || b.statusClinica === 'REAGENDAMENTO_SOLICITADO' ? 1 : 0;
      if (bNeg !== aNeg) return bNeg - aNeg;
      return (a.dataAgendada || '').localeCompare(b.dataAgendada || '');
    });
  }, [state.jornadas, currentCnes, highlightedJourneyId]);

  const stats = useMemo(() => {
    const pendentes = allClinicRows.filter(
      (j) => !j.laudoEntregue && j.statusClinica === 'PENDENTE' && !j.propostaPendente
    ).length;
    const negociacao = allClinicRows.filter(
      (j) =>
        !j.laudoEntregue &&
        (j.statusClinica === 'REAGENDAMENTO_SOLICITADO' || Boolean(j.propostaPendente))
    ).length;
    const confirmados = allClinicRows.filter(
      (j) => j.statusClinica === 'ACEITO' && !j.propostaPendente
    ).length;
    const laudosPendentes = allClinicRows.filter((j) => !j.laudoEntregue).length;
    return { pendentes, negociacao, confirmados, laudosPendentes };
  }, [allClinicRows]);

  const visibleRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allClinicRows.filter((j) => {
      if (
        queueFilter === 'PENDENTES' &&
        (j.statusClinica !== 'PENDENTE' || Boolean(j.propostaPendente))
      ) {
        return false;
      }
      if (
        queueFilter === 'NEGOCIACAO' &&
        j.statusClinica !== 'REAGENDAMENTO_SOLICITADO' &&
        !j.propostaPendente
      ) {
        return false;
      }
      if (
        queueFilter === 'CONFIRMADOS' &&
        (j.statusClinica !== 'ACEITO' || Boolean(j.propostaPendente))
      ) {
        return false;
      }
      if (q) {
        const hay = `${j.id} ${j.paciente} ${j.municipio} ${j.ociCode}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allClinicRows, queueFilter, search]);

  const clinicsWithSchedules = useMemo(
    () => clinicOptions.filter((o) => o.scheduledCount > 0 && o.cnes !== currentCnes),
    [clinicOptions, currentCnes]
  );

  const handleSendNote = (j: JornadaOCI) => {
    const text = (draftMessages[j.id] || '').trim();
    if (!text) return;
    onSendClinicMessage(j.id, text);
    setDraftMessages((prev) => ({ ...prev, [j.id]: '' }));
  };

  return (
    <div className="max-w-6xl w-full mx-auto px-4 py-6">
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div className="min-w-0">
            <div className="text-xs font-medium text-emerald-700">
              Portal Exclusivo do Prestador Credenciado · Comunicação Bidirecional CIMES
            </div>
            <h1 className="text-xl font-bold text-navy-900 mt-1 tracking-tight">
              Confirmação de Agenda, Contrapropostas & Laudo Clínico PDF
            </h1>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-1.5 font-mono tabular-nums">
              <span>{allClinicRows.length} agendado(s)</span>
              <span aria-hidden="true">·</span>
              <span className={stats.pendentes > 0 ? 'text-amber-700 font-semibold' : ''}>
                {stats.pendentes} pendente(s) de aceite
              </span>
              <span aria-hidden="true">·</span>
              <span className={stats.negociacao > 0 ? 'text-rose-700 font-semibold' : ''}>
                {stats.negociacao} em negociação
              </span>
              <span aria-hidden="true">·</span>
              <span className="text-emerald-700">{stats.confirmados} confirmado(s)</span>
              <span aria-hidden="true">·</span>
              <span>{stats.laudosPendentes} laudo(s) pendente(s)</span>
            </div>
          </div>

          {!lockedClinicCnes && (
            <button
              type="button"
              onClick={onBack}
              className="px-3.5 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-navy-900 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Voltar ao Painel Central
            </button>
          )}
        </div>

        {/* Highlight Banner when opened directly from WhatsApp modal / Esteira Lean */}
        {highlightedJourneyId && (
          <div className="bg-sky-50 border border-sky-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="text-sky-950">
              <strong className="font-mono">{highlightedJourneyId}</strong> aberto diretamente a
              partir da comunicação da Central CIMES. A conversa bidirecional do protocolo já está
              expandida abaixo para aceite, proposta ou resposta rápida.
            </div>
            {onClearHighlight && (
              <button
                type="button"
                onClick={onClearHighlight}
                className="text-sky-800 hover:text-sky-950 font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                Remover destaque
              </button>
            )}
          </div>
        )}

        {/* Clinic selector / locked header & batch actions */}
        <div className="flex flex-wrap items-end justify-between gap-3 bg-slate-50 border border-slate-200 p-4 rounded-xl">
          {lockedClinicCnes ? (
            <div className="text-xs">
              <div className="text-[11px] font-semibold text-emerald-700">
                Acesso Restrito Autenticado por CNES
              </div>
              <div className="text-sm font-bold text-navy-900 mt-0.5">
                {currentClinic
                  ? `${currentClinic.nome} (CNES ${currentCnes} · ${currentClinic.municipio}/MG)`
                  : currentOption
                  ? `${currentOption.nome} (CNES ${currentCnes})`
                  : `Estabelecimento CNES ${currentCnes}`}
              </div>
            </div>
          ) : (
            <div className="min-w-0 flex-1 sm:max-w-md">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Estabelecimento Executor (CNES)
              </label>
              <select
                value={currentCnes}
                onChange={(e) => {
                  setSelectedCnes(e.target.value);
                  setExpandedThreadId(null);
                  onClearHighlight?.();
                }}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-medium bg-white text-slate-900 focus:outline-none focus:border-sky-600"
              >
                {clinicOptions.map((o) => (
                  <option key={o.cnes} value={o.cnes}>
                    {o.nome} (CNES {o.cnes}) — {o.scheduledCount} agenda(s)
                    {o.status !== 'CREDENCIADO' ? ` · ${o.status}` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex flex-wrap gap-2 text-xs shrink-0">
            {onEditClinicProfile && currentClinic && (
              <button
                type="button"
                onClick={() => onEditClinicProfile(currentCnes)}
                className="px-3.5 py-2 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-900 font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" />
                Alterar WhatsApp & Dados
              </button>
            )}
            <button
              type="button"
              disabled={allClinicRows.length === 0}
              onClick={() => onConfirmAllBatch(currentCnes)}
              className="px-3.5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              Confirmar Pendentes em Massa
            </button>
            <button
              type="button"
              disabled={allClinicRows.length === 0}
              onClick={() => onOpenBatchReschedule(currentCnes)}
              className="px-3.5 py-2 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 disabled:opacity-50 text-amber-950 font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <CalendarClock className="w-3.5 h-3.5" />
              Propor Nova Data em Lote
            </button>
          </div>
        </div>

        {currentClinic && (
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600 font-mono tabular-nums">
            <span>
              WhatsApp:{' '}
              <strong className={currentClinic.whatsapp ? 'text-emerald-700' : 'text-amber-700'}>
                {formatWhatsAppBR(currentClinic.whatsapp) || 'Não cadastrado'}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>E-mail: {currentClinic.email || 'Não cadastrado'}</span>
            <span aria-hidden="true">·</span>
            <span>
              Expediente: {currentClinic.horarioInicio || '07:00'}–{currentClinic.horarioFim || '18:00'}
            </span>
            {currentClinic.responsavelLegal && (
              <>
                <span aria-hidden="true">·</span>
                <span>Resp.: {currentClinic.responsavelLegal}</span>
              </>
            )}
          </div>
        )}

        {/* Segmented Queue Filters & Search */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs">
            {(
              [
                ['TODOS', `Todos (${allClinicRows.length})`],
                ['PENDENTES', `Pendentes (${stats.pendentes})`],
                ['NEGOCIACAO', `Em Negociação (${stats.negociacao})`],
                ['CONFIRMADOS', `Confirmados (${stats.confirmados})`],
              ] as [QueueFilter, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setQueueFilter(key)}
                className={`px-3 py-1.5 rounded-md font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  queueFilter === key
                    ? 'bg-white text-navy-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar protocolo, paciente ou OCI..."
              className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-lg text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:border-sky-600"
            />
          </div>
        </div>

        {/* Queue Table or Guided Empty State */}
        {visibleRows.length === 0 ? (
          <div className="border border-slate-200 rounded-xl p-8 text-center space-y-3 bg-slate-50/50">
            <div className="text-sm font-bold text-navy-900">
              {allClinicRows.length === 0
                ? `Nenhum paciente agendado para o CNES ${currentCnes || 'selecionado'}`
                : 'Nenhum agendamento corresponde ao filtro ou busca atual'}
            </div>
            <p className="text-xs text-slate-600 max-w-xl mx-auto leading-relaxed">
              {allClinicRows.length === 0
                ? 'Assim que a Central de Regulação CIMES alocar pacientes para esta unidade, eles aparecerão aqui automaticamente para confirmação de agenda, negociação de horário e envio do Laudo PDF.'
                : 'Limpe o filtro de status ou o campo de busca para visualizar toda a fila desta clínica.'}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
              {allClinicRows.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setQueueFilter('TODOS');
                    setSearch('');
                  }}
                  className="px-3.5 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-xs font-semibold cursor-pointer"
                >
                  Mostrar Todos os Agendamentos ({allClinicRows.length})
                </button>
              ) : (
                <>
                  {!lockedClinicCnes && clinicsWithSchedules.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedCnes(clinicsWithSchedules[0].cnes)}
                      className="px-3.5 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-xs font-semibold cursor-pointer"
                    >
                      Abrir {clinicsWithSchedules[0].nome} ({clinicsWithSchedules[0].scheduledCount}{' '}
                      agenda(s))
                    </button>
                  )}
                  {!lockedClinicCnes && (
                    <button
                      type="button"
                      onClick={onBack}
                      className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer"
                    >
                      Voltar ao Painel Central CIMES
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                  <th className="py-3 px-4">Protocolo & Paciente</th>
                  <th className="py-3 px-4">Pacote OCI & Data/Hora</th>
                  <th className="py-3 px-4">Aceite, Negociação & Conversa CIMES</th>
                  <th className="py-3 px-4 text-right">Laudo PDF (Gatilho 70%)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {visibleRows.map((j) => {
                  const aceito = j.statusClinica === 'ACEITO' && !j.propostaPendente;
                  const prop = j.propostaPendente;
                  const isCimesCounter = prop?.autor === 'CIMES';
                  const isClinicProposal =
                    prop?.autor === 'CLINICA' || j.statusClinica === 'REAGENDAMENTO_SOLICITADO';
                  const isHighlighted = highlightedJourneyId === j.id;
                  const isExpanded = expandedThreadId === j.id;
                  const thread = j.comunicacaoAgendamento || [];

                  return (
                    <React.Fragment key={j.id}>
                      <tr
                        className={`transition-colors ${
                          isHighlighted ? 'bg-sky-50/70' : 'hover:bg-slate-50/80'
                        }`}
                      >
                        <td className="py-3.5 px-4 align-top">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-navy-900 tabular-nums">
                              {j.id}
                            </span>
                            {isHighlighted && (
                              <span className="text-[11px] font-semibold text-sky-700">
                                · Selecionado
                              </span>
                            )}
                          </div>
                          <div className="font-semibold text-slate-900 mt-0.5">{j.paciente}</div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {j.municipio}/MG · Paciente: {j.statusConfirmacao}
                          </div>
                        </td>

                        <td className="py-3.5 px-4 align-top">
                          <div className="font-mono font-semibold text-slate-800">{j.ociCode}</div>
                          <div className="text-[11px] text-slate-700 font-mono tabular-nums mt-0.5">
                            {j.dataAgendada || '-'} às {j.horaAgendada || '08:00'}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                            Prazo OCI: {j.diasRestantes}d restantes
                          </div>
                        </td>

                        <td className="py-3.5 px-4 align-top space-y-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {isCimesCounter ? (
                              <button
                                type="button"
                                onClick={() => onAcceptCimesCounterProposal(j.id)}
                                className="px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold text-[11px] whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                Aceitar Contraproposta ({prop.novaData} {prop.novaHora})
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => onConfirmSingle(j.id)}
                                className={`px-2.5 py-1.5 rounded-lg font-semibold text-[11px] whitespace-nowrap shrink-0 cursor-pointer ${
                                  aceito
                                    ? 'bg-emerald-700 text-white'
                                    : 'border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900'
                                }`}
                              >
                                {aceito ? 'Horário Confirmado' : 'Confirmar Horário'}
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => onOpenSingleReschedule(j.id)}
                              className="px-2.5 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-950 font-semibold text-[11px] whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              Propor Nova Data/Hora
                            </button>

                            <button
                              type="button"
                              onClick={() => setExpandedThreadId(isExpanded ? null : j.id)}
                              className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer ${
                                isExpanded
                                  ? 'bg-navy-900 border-navy-900 text-white'
                                  : 'border-slate-300 bg-white hover:bg-slate-50 text-slate-800'
                              }`}
                            >
                              <MessageSquare className="w-3 h-3" />
                              Conversa CIMES ({thread.length})
                            </button>
                          </div>

                          {/* Status line */}
                          {isCimesCounter && prop && (
                            <div className="text-[11px] text-sky-900 bg-sky-50 border border-sky-200 rounded-lg px-2.5 py-1.5">
                              <strong>Contraproposta da Central CIMES:</strong>{' '}
                              <span className="font-mono tabular-nums">
                                {prop.novaData} às {prop.novaHora}
                              </span>{' '}
                              — {prop.motivo}
                            </div>
                          )}

                          {!isCimesCounter && isClinicProposal && (
                            <div className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                              <strong>Aguardando aprovação do CIMES:</strong>{' '}
                              {prop
                                ? `${prop.novaData} às ${prop.novaHora} (${prop.motivo})`
                                : j.propostaReagendamento || 'Proposta enviada à Regulação'}
                            </div>
                          )}
                        </td>

                        <td className="py-3.5 px-4 align-top text-right">
                          <label
                            className={`px-3 py-1.5 rounded-lg font-semibold text-[11px] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                              j.laudoEntregue
                                ? 'bg-emerald-700 text-white'
                                : 'bg-navy-900 hover:bg-navy-800 text-white'
                            }`}
                          >
                            {j.laudoEntregue ? (
                              <FileCheck2 className="w-3.5 h-3.5" />
                            ) : (
                              <Upload className="w-3.5 h-3.5 text-amber-400" />
                            )}
                            {j.laudoEntregue ? 'Laudo Protocolado' : 'Anexar Laudo PDF'}
                            <input
                              type="file"
                              accept=".pdf"
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                if (f) onUploadLaudo(f, j.id);
                                e.target.value = '';
                              }}
                              className="hidden"
                            />
                          </label>
                          {j.laudoFileName && (
                            <div className="text-[10px] text-slate-500 mt-1 font-mono">
                              {j.laudoFileName}
                            </div>
                          )}
                        </td>
                      </tr>

                      {/* Expandable Bidirectional Communication Drawer */}
                      {isExpanded && (
                        <tr className="bg-slate-50/80">
                          <td colSpan={4} className="px-4 py-4">
                            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                                <div>
                                  <div className="text-xs font-bold text-navy-900">
                                    Linha do Tempo de Agendamento · Clínica ↔ Central CIMES ({j.id})
                                  </div>
                                  <div className="text-[11px] text-slate-500">
                                    Toda mensagem enviada aqui dispara alerta instantâneo na Esteira
                                    Lean da Regulação CIMES.
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => onWhatsAppCimes(j.id, draftMessages[j.id]?.trim())}
                                  className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                                >
                                  <MessageSquare className="w-3.5 h-3.5" />
                                  Enviar Retorno no WhatsApp CIMES
                                </button>
                              </div>

                              {/* Messages List */}
                              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                                {thread.length === 0 ? (
                                  <div className="text-xs text-slate-500 py-3">
                                    Nenhuma interação registrada ainda para este protocolo. Confirme
                                    o horário, proponha uma nova data ou envie uma mensagem à
                                    Central CIMES abaixo.
                                  </div>
                                ) : (
                                  thread.map((m) => (
                                    <div
                                      key={m.id}
                                      className={`p-3 rounded-lg border text-xs ${
                                        m.autor === 'CIMES'
                                          ? 'bg-slate-50 border-slate-200'
                                          : 'bg-emerald-50/60 border-emerald-200'
                                      }`}
                                    >
                                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 mb-1">
                                        <span className="font-semibold text-navy-900">
                                          {m.autor === 'CIMES'
                                            ? 'Central de Regulação CIMES'
                                            : 'Clínica Credenciada'}{' '}
                                          · {m.tipo.replace(/_/g, ' ')}
                                        </span>
                                        <span className="font-mono tabular-nums">{m.ts}</span>
                                      </div>
                                      <p className="text-slate-800 leading-relaxed">{m.mensagem}</p>
                                      {m.dataSugerida && (
                                        <div className="text-[11px] font-mono font-semibold text-navy-900 mt-1 tabular-nums">
                                          Horário sugerido: {m.dataSugerida} às{' '}
                                          {m.horaSugerida || '08:00'}
                                        </div>
                                      )}
                                    </div>
                                  ))
                                )}
                              </div>

                              {/* Quick Reply Composer */}
                              <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 pt-2 border-t border-slate-100">
                                <input
                                  type="text"
                                  value={draftMessages[j.id] || ''}
                                  onChange={(e) =>
                                    setDraftMessages((prev) => ({
                                      ...prev,
                                      [j.id]: e.target.value,
                                    }))
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      handleSendNote(j);
                                    }
                                  }}
                                  placeholder="Escreva uma mensagem operacional para a Central CIMES (ex: preparo, sala, encaixe)..."
                                  className="flex-1 min-w-[220px] px-3 py-2 border border-slate-300 rounded-lg text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:border-sky-600"
                                />
                                <button
                                  type="button"
                                  onClick={() => handleSendNote(j)}
                                  disabled={!(draftMessages[j.id] || '').trim()}
                                  className="px-3.5 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                                >
                                  <Send className="w-3.5 h-3.5" />
                                  Enviar ao CIMES
                                </button>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export const PortalCredenciado: React.FC<PortalCredenciadoProps> = (props) => {
  return (
    <ClinicPortalErrorBoundary onBack={props.onBack}>
      <PortalCredenciadoInner {...props} />
    </ClinicPortalErrorBoundary>
  );
};
