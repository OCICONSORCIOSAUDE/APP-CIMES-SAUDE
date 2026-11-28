import React, { useState } from 'react';
import { ArrowLeft, Send } from 'lucide-react';
import { CimesState } from '../../types/cimes';
import { MUNICIPIOS_CIMES } from '../../data/initialState';

export interface MunicipalRequestPayload {
  municipio: string;
  ociCode: string;
  paciente: string;
  nomeMae: string;
  cns: string;
  cpf: string;
  whatsapp: string;
  telefoneRecado: string;
  enderecoTfd: string;
  apsOk: boolean;
  prioridadeClinica: 'ALTA' | 'MEDIA' | 'ROTINA';
  observacaoAps: string;
}

interface PortalMunicipioProps {
  state: CimesState;
  onSubmit: (payload: MunicipalRequestPayload) => void;
  onBack: () => void;
}

export const PortalMunicipio: React.FC<PortalMunicipioProps> = ({ state, onSubmit, onBack }) => {
  const [municipio, setMunicipio] = useState('Salinas');
  const [ociCode, setOciCode] = useState(state.ociCatalog[0]?.code || '');
  const [paciente, setPaciente] = useState('');
  const [nomeMae, setNomeMae] = useState('');
  const [cns, setCns] = useState('');
  const [cpf, setCpf] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [telefoneRecado, setTelefoneRecado] = useState('');
  const [enderecoTfd, setEnderecoTfd] = useState('');
  const [prioridadeClinica, setPrioridadeClinica] = useState<'ALTA' | 'MEDIA' | 'ROTINA'>('MEDIA');
  const [observacaoAps, setObservacaoAps] = useState('');
  const [apsOk, setApsOk] = useState(true);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmit({
      municipio,
      ociCode: ociCode || state.ociCatalog[0]?.code || '',
      paciente,
      nomeMae,
      cns,
      cpf,
      whatsapp,
      telefoneRecado,
      enderecoTfd,
      apsOk,
      prioridadeClinica,
      observacaoAps,
    });
  };

  return (
    <div className="max-w-4xl w-full mx-auto px-4 py-6">
      <form
        onSubmit={handleSubmit}
        className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
          <div>
            <div className="text-[11px] font-semibold text-sky-700">
              Portal Município Consorciado · Fluxo Puxado APS (Sem Fura-Fila)
            </div>
            <h2 className="text-xl font-bold text-navy-900 mt-0.5">
              Solicitação Regulada de Oferta de Cuidado Integrado (OCI)
            </h2>
            <p className="text-xs text-slate-600 mt-1">
              Toda solicitação entra na Fila Única de Score Clínico PMAE com contato principal +
              telefone de recado para proteção anti-absenteísmo (Busca Ativa APS / TFD).
            </p>
          </div>
          <button
            type="button"
            onClick={onBack}
            className="text-xs font-semibold text-slate-600 hover:text-navy-900 inline-flex items-center gap-1 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Voltar ao Painel Central
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Município Solicitante *
            </label>
            <select
              value={municipio}
              onChange={(e) => setMunicipio(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-medium bg-white"
            >
              {MUNICIPIOS_CIMES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Oferta de Cuidado Integrado (OCI) *
            </label>
            <select
              value={ociCode}
              onChange={(e) => setOciCode(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-medium bg-white"
            >
              {state.ociCatalog.map((o) => (
                <option key={o.code} value={o.code}>
                  {o.code} — {o.name} ({o.prazo} dias)
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Nome Completo do Paciente *
            </label>
            <input
              type="text"
              value={paciente}
              onChange={(e) => setPaciente(e.target.value)}
              placeholder="Ex: MARIA APARECIDA SILVA"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg uppercase"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Nome da Mãe *</label>
            <input
              type="text"
              value={nomeMae}
              onChange={(e) => setNomeMae(e.target.value)}
              placeholder="Ex: JOSEFA SILVA"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg uppercase"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              CNS (Cartão Nacional de Saúde - 15 dígitos) *
            </label>
            <input
              type="text"
              maxLength={15}
              value={cns}
              onChange={(e) => setCns(e.target.value.replace(/\D/g, ''))}
              placeholder="700000000000000"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">CPF</label>
            <input
              type="text"
              value={cpf}
              onChange={(e) => setCpf(e.target.value)}
              placeholder="000.000.000-00"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              WhatsApp Principal do Paciente *
            </label>
            <input
              type="text"
              value={whatsapp}
              onChange={(e) => setWhatsapp(e.target.value.replace(/\D/g, ''))}
              placeholder="38999990000"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Telefone de Recado / Familiar ou ACS (Anti-Perda D-2)
            </label>
            <input
              type="text"
              value={telefoneRecado}
              onChange={(e) => setTelefoneRecado(e.target.value.replace(/\D/g, ''))}
              placeholder="38999880000 (Recomendado p/ zona rural)"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Endereço / Comunidade Rural (TFD)
            </label>
            <input
              type="text"
              value={enderecoTfd}
              onChange={(e) => setEnderecoTfd(e.target.value)}
              placeholder="Ex: Zona Rural / Ponto de Apoio TFD"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Classificação de Prioridade Clínica (APS)
            </label>
            <select
              value={prioridadeClinica}
              onChange={(e) =>
                setPrioridadeClinica(e.target.value as 'ALTA' | 'MEDIA' | 'ROTINA')
              }
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-medium"
            >
              <option value="ALTA">Alta (Suspeita Oncológica / Alerta Clínico)</option>
              <option value="MEDIA">Média (Prioridade Especializada)</option>
              <option value="ROTINA">Rotina Eletiva Regulada</option>
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="block font-semibold text-slate-700 mb-1">
              Resumo Clínico do Encaminhamento APS (Uso interno restrito à Regulação)
            </label>
            <input
              type="text"
              value={observacaoAps}
              onChange={(e) => setObservacaoAps(e.target.value)}
              placeholder="Ex: Encaminhamento UBS Sede após triagem médica"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
          <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={apsOk}
              onChange={(e) => setApsOk(e.target.checked)}
              className="rounded border-slate-300"
            />
            Encaminhamento validado pela Atenção Primária (APS / e-SUS)
          </label>
          <button
            type="submit"
            className="px-5 py-2.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            Inserir na Fila Única de Priorização PMAE
          </button>
        </div>
      </form>
    </div>
  );
};
