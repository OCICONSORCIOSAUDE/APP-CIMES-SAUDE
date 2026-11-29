import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Clock,
  FileText,
  Loader2,
  MapPin,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { JornadaOCI, PatientPortalView, PrestadorCNES } from '../../types/cimes';
import { buildWhatsAppPatientReplyToCimes } from '../../utils/cimesUtils';

interface PortalPacienteProps {
  journey?: JornadaOCI;
  prestador?: PrestadorCNES;
  portalView?: PatientPortalView | null;
  protocolId?: string | null;
  isLoading?: boolean;
  isSubmitting?: boolean;
  syncError?: string | null;
  isLockedExternal: boolean;
  onConfirmPresence: (id: string) => void;
  onRequestReschedule: (id: string, novaData: string, novoPeriodo: string, motivo: string) => void;
  onRetryFetch?: () => void;
  onBack?: () => void;
}

export const PortalPaciente: React.FC<PortalPacienteProps> = ({
  journey,
  prestador,
  portalView,
  protocolId,
  isLoading = false,
  isSubmitting = false,
  syncError,
  isLockedExternal,
  onConfirmPresence,
  onRequestReschedule,
  onRetryFetch,
  onBack,
}) => {
  const resolved: PatientPortalView | null = portalView
    ? portalView
    : journey
    ? {
        id: journey.id,
        primeiroNome: journey.paciente.split(' ')[0] || 'Beneficiário',
        municipio: journey.municipio,
        dataAgendada: journey.dataAgendada,
        horaAgendada: journey.horaAgendada,
        statusConfirmacao: journey.statusConfirmacao,
        propostaReagendamento: journey.propostaReagendamento,
        prestador: prestador
          ? {
              cnes: prestador.cnes,
              nome: prestador.nome,
              endereco: prestador.endereco,
              municipio: prestador.municipio,
            }
          : undefined,
      }
    : null;

  const [showRescheduleForm, setShowRescheduleForm] = useState(false);
  const [novaData, setNovaData] = useState(resolved?.dataAgendada || '');
  const [novoPeriodo, setNovoPeriodo] = useState('Manhã (08:00 - 11:30)');
  const [motivo, setMotivo] = useState('Ajuste de transporte TFD municipal');

  useEffect(() => {
    if (resolved?.dataAgendada && !novaData) {
      setNovaData(resolved.dataAgendada);
    }
  }, [resolved?.dataAgendada, novaData]);

  if (isLoading && !resolved) {
    return (
      <div className="max-w-xl w-full mx-auto px-4 py-12">
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-3">
          <Loader2 className="w-7 h-7 text-sky-700 animate-spin mx-auto" />
          <h2 className="text-base font-bold text-navy-900">
            Localizando seu agendamento na Central CIMES...
          </h2>
          <p className="text-xs text-slate-600">
            Conectando com segurança ao Consórcio Intermunicipal de Saúde (Salinas/MG).
          </p>
        </div>
      </div>
    );
  }

  if (!resolved) {
    return (
      <div className="max-w-xl w-full mx-auto px-4 py-10">
        <div className="bg-white border border-slate-200 rounded-xl p-6 text-center space-y-3">
          <h2 className="text-lg font-bold text-navy-900">Agendamento não localizado</h2>
          <p className="text-sm text-slate-600">
            {syncError ||
              'Não encontramos este protocolo na central do Consórcio CIMES. Verifique o link recebido ou procure a Secretaria de Saúde do seu município.'}
          </p>
          {protocolId && (
            <div className="text-xs text-slate-500 font-mono">
              Protocolo consultado: <strong className="text-slate-800">{protocolId}</strong>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
            {onRetryFetch && (
              <button
                type="button"
                onClick={onRetryFetch}
                className="px-4 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Tentar Novamente
              </button>
            )}
            {!isLockedExternal && onBack && (
              <button
                type="button"
                onClick={onBack}
                className="px-4 py-2 rounded-lg bg-navy-900 text-white text-xs font-semibold cursor-pointer"
              >
                Voltar ao Painel Central
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const primeiroNome = resolved.primeiroNome;
  const isConfirmed = resolved.statusConfirmacao === 'CONFIRMADO';
  const isRescheduleRequested = resolved.statusConfirmacao === 'REAGENDAMENTO_SOLICITADO';
  const cimesReceipt = buildWhatsAppPatientReplyToCimes(resolved);

  const handleRescheduleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!novaData || isSubmitting) return;
    onRequestReschedule(resolved.id, novaData, novoPeriodo, motivo);
    setShowRescheduleForm(false);
  };

  return (
    <div className="max-w-xl w-full mx-auto px-4 py-8">
      <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-4">
          <div>
            <div className="text-xs font-semibold text-sky-700 inline-flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4" />
              Consórcio Intermunicipal de Saúde — CIMES (Salinas/MG)
            </div>
            <h1 className="text-xl font-bold text-navy-900 mt-1">Olá, {primeiroNome}</h1>
            <p className="text-xs text-slate-600 mt-1">
              Confira os dados do seu atendimento especializado pelo SUS (Protocolo{' '}
              <span className="font-mono font-semibold text-slate-900">{resolved.id}</span>).
            </p>
          </div>
          {!isLockedExternal && onBack && (
            <button
              type="button"
              onClick={onBack}
              className="text-xs font-semibold text-slate-500 hover:text-navy-900 inline-flex items-center gap-1 cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Voltar
            </button>
          )}
        </div>

        {/* Appointment Info (Zero CID strictly enforced — no diagnosis or clinical code shown) */}
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3 text-sm">
          <div className="flex items-start gap-3">
            <MapPin className="w-4 h-4 text-sky-700 mt-0.5 shrink-0" />
            <div>
              <div className="text-xs text-slate-500">Local do Atendimento</div>
              <div className="font-bold text-navy-900">
                {resolved.prestador
                  ? resolved.prestador.nome
                  : 'Unidade Especializada Credenciada'}
              </div>
              <div className="text-xs text-slate-600">
                {resolved.prestador?.endereco
                  ? `${resolved.prestador.endereco} — ${resolved.prestador.municipio}/MG`
                  : `${resolved.prestador?.municipio || 'Salinas'}/MG`}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-200">
            <div className="flex items-start gap-2.5">
              <Calendar className="w-4 h-4 text-sky-700 mt-0.5 shrink-0" />
              <div>
                <div className="text-xs text-slate-500">Data</div>
                <div className="font-mono font-bold text-navy-900 tabular-nums">
                  {resolved.dataAgendada || 'A definir'}
                </div>
              </div>
            </div>
            <div className="flex items-start gap-2.5">
              <Clock className="w-4 h-4 text-sky-700 mt-0.5 shrink-0" />
              <div>
                <div className="text-xs text-slate-500">Horário</div>
                <div className="font-mono font-bold text-navy-900 tabular-nums">
                  {resolved.horaAgendada || '08:00'}
                </div>
              </div>
            </div>
          </div>

          <div className="flex items-start gap-3 pt-2 border-t border-slate-200">
            <FileText className="w-4 h-4 text-emerald-700 mt-0.5 shrink-0" />
            <div>
              <div className="text-xs text-slate-500">Documentos necessários</div>
              <div className="text-xs font-medium text-slate-700">
                Cartão Nacional do SUS (CNS), Documento de Identidade (RG ou CPF) e pedido médico
                da UBS.
              </div>
            </div>
          </div>
        </div>

        {/* Status Banner */}
        {isConfirmed && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 space-y-2.5">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
              <div className="text-xs text-emerald-950">
                <div className="font-bold">Presença confirmada e registrada na Central CIMES</div>
                <p className="mt-0.5 text-emerald-800">
                  Sua vaga está garantida. Caso precise do transporte sanitário (TFD), apresente este
                  protocolo na Secretaria de Saúde de {resolved.municipio}.
                </p>
              </div>
            </div>
            <a
              href={cimesReceipt.waUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full py-2 px-3 rounded-lg bg-white border border-emerald-300 hover:bg-emerald-100 text-emerald-900 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              Enviar Comprovante no WhatsApp do CIMES (Opcional)
            </a>
          </div>
        )}

        {isRescheduleRequested && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-2.5 text-xs text-amber-950">
            <div>
              <div className="font-bold">Solicitação de nova data enviada à Central CIMES</div>
              <p className="mt-0.5 text-amber-900">{resolved.propostaReagendamento}</p>
              <p className="mt-1 text-amber-800">
                Nossa equipe de acolhimento do CIMES já recebeu seu pedido e confirmará o novo
                horário pelo seu WhatsApp.
              </p>
            </div>
            <a
              href={cimesReceipt.waUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full py-2 px-3 rounded-lg bg-white border border-amber-300 hover:bg-amber-100 text-amber-950 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              Enviar Pedido Também no WhatsApp do CIMES (Opcional)
            </a>
          </div>
        )}

        {/* Primary Action Buttons */}
        <div className="space-y-2.5 pt-1">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={() => onConfirmPresence(resolved.id)}
            className="w-full py-3 px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-sm font-bold transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            {isSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
            {isConfirmed ? 'Presença Confirmada' : 'Confirmar Minha Presença'}
          </button>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={() => setShowRescheduleForm((v) => !v)}
            className="w-full py-2.5 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-60 text-slate-800 text-xs font-semibold transition-colors cursor-pointer"
          >
            {showRescheduleForm
              ? 'Cancelar Solicitação de Nova Data'
              : 'Preciso Solicitar Nova Data / Ajuste de Transporte TFD'}
          </button>
        </div>

        {/* Optional Reschedule Form */}
        {showRescheduleForm && (
          <form
            onSubmit={handleRescheduleSubmit}
            className="border-t border-slate-200 pt-4 space-y-3 text-xs"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Melhor Data Sugerida *
                </label>
                <input
                  type="date"
                  required
                  min={new Date().toISOString().slice(0, 10)}
                  value={novaData}
                  onChange={(e) => setNovaData(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Período Preferencial
                </label>
                <select
                  value={novoPeriodo}
                  onChange={(e) => setNovoPeriodo(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="Manhã (08:00 - 11:30)">Manhã (08:00 - 11:30)</option>
                  <option value="Tarde (13:30 - 17:00)">Tarde (13:30 - 17:00)</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Motivo do Ajuste</label>
              <select
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="Ajuste de transporte TFD municipal">
                  Ajuste de transporte TFD municipal
                </option>
                <option value="Indisponibilidade de acompanhante familiar">
                  Indisponibilidade de acompanhante familiar
                </option>
                <option value="Necessidade de concluir preparo prévio">
                  Necessidade de concluir preparo prévio
                </option>
              </select>
            </div>
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-2.5 px-4 rounded-lg bg-navy-900 hover:bg-navy-800 disabled:opacity-60 text-white font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              {isSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Enviar Pedido de Nova Data ao CIMES
            </button>
          </form>
        )}

        <p className="text-[11px] text-slate-500 text-center pt-2 border-t border-slate-100">
          Privacidade garantida pela LGPD (Lei nº 13.709/2018) · Atendimento 100% gratuito pelo SUS.
        </p>
      </div>
    </div>
  );
};
