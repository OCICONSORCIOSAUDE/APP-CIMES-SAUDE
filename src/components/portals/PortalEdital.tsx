import React, { useEffect, useState } from 'react';
import { ArrowLeft, FileDown, Search } from 'lucide-react';
import { CimesState, CloudConfig } from '../../types/cimes';
import { downloadMinutaContratualPDF } from '../../utils/cimesUtils';

export interface EditalSubmissionPayload {
  cnes: string;
  cnpj: string;
  nome: string;
  endereco: string;
  responsavelLegal: string;
  municipio: string;
  whatsapp: string;
  email: string;
  capacidade: number;
  file: File | null;
}

interface PortalEditalProps {
  state: CimesState;
  cloudConfig: CloudConfig;
  initialCnes?: string | null;
  isLockedExternal: boolean;
  onBack: () => void;
  onSubmit: (payload: EditalSubmissionPayload) => Promise<void>;
  onNotify: (text: string, type?: 'success' | 'error' | 'info') => void;
  onLogAudit: (evento: string, detalhe: string) => void;
}

export const PortalEdital: React.FC<PortalEditalProps> = ({
  state,
  cloudConfig,
  initialCnes,
  isLockedExternal,
  onBack,
  onSubmit,
  onNotify,
  onLogAudit,
}) => {
  const [cnes, setCnes] = useState('');
  const [cnpj, setCnpj] = useState('');
  const [nome, setNome] = useState('');
  const [endereco, setEndereco] = useState('');
  const [resp, setResp] = useState('');
  const [cidade, setCidade] = useState('Salinas');
  const [whats, setWhats] = useState('');
  const [email, setEmail] = useState('');
  const [vagas, setVagas] = useState('30');
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const autoFillFromCNES = async (rawCnes: string, showMsg = false) => {
    const clean = String(rawCnes || '')
      .replace(/\D/g, '')
      .padStart(7, '0');
    if (clean.length !== 7 || clean === '0000000') return;
    setCnes(clean);
    const p = state.prestadores.find((x) => x.cnes === clean);
    if (p) {
      setCnpj(p.cnpj || '');
      setNome(p.nome || '');
      setEndereco(p.endereco || '');
      setResp(p.responsavelLegal || '');
      setCidade(p.municipio || 'Salinas');
      setWhats(p.whatsapp || '');
      setEmail(p.email || '');
      setVagas(String(p.capacidade || 30));
      if (showMsg) {
        onNotify(`Contrato jurídico pré-preenchido com os dados de ${p.nome}.`, 'success');
      }
      return;
    }

    if (showMsg && cloudConfig.url) {
      try {
        const res = await fetch(cloudConfig.url, {
          method: 'POST',
          body: JSON.stringify({
            token: cloudConfig.token,
            action: 'fetch_cnes_ms',
            cnes: clean,
            coUnidade: '315700' + clean,
          }),
        });
        const json = await res.json();
        if (json && json.ok && json.data) {
          const d = json.data;
          setNome(d.nome_fantasia || d.nome_razao_social || '');
          setCnpj(d.numero_cnpj || '');
          setWhats(d.numero_telefone_estabelecimento || '');
          setEmail(d.email_estabelecimento || '');
          setEndereco(
            [d.endereco_estabelecimento, d.numero_estabelecimento, d.bairro_estabelecimento]
              .filter(Boolean)
              .join(', ')
          );
          onNotify(`Dados oficiais do CNES ${clean} importados do Ministério da Saúde.`, 'success');
          return;
        }
      } catch {
        // fallback below
      }
    }

    if (showMsg) {
      onNotify(
        `CNES ${clean} não encontrado na base local. Preencha os dados manualmente para gerar o contrato.`,
        'info'
      );
    }
  };

  useEffect(() => {
    if (initialCnes) {
      autoFillFromCNES(initialCnes, false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialCnes]);

  const handleGenerateContract = () => {
    try {
      const fileName = downloadMinutaContratualPDF({
        cnes,
        cnpj,
        nome,
        endereco,
        resp,
        cidade,
        whats,
        email,
        vagas,
      });
      onLogAudit(
        'CONTRATO_PDF_GERADO',
        `Contrato jurídico completo gerado para ${nome || 'Estabelecimento'} (CNES ${cnes || '0000000'})`
      );
      onNotify(
        `Contrato Jurídico Padrão (${fileName}) baixado. Assine via Gov.br e anexe o PDF abaixo.`,
        'success'
      );
    } catch (err) {
      onNotify(`Erro ao gerar contrato PDF: ${(err as Error).message}`, 'error');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await onSubmit({
        cnes,
        cnpj,
        nome,
        endereco,
        responsavelLegal: resp,
        municipio: cidade,
        whatsapp: whats,
        email,
        capacidade: Number(vagas || 30),
        file: pdfFile,
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-4xl w-full mx-auto px-4 py-6">
      <form
        onSubmit={handleSubmit}
        className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
          <div>
            <div className="text-[11px] font-semibold text-amber-800">
              Edital Permanente · Lei nº 14.133/2021, Art. 79
            </div>
            <h2 className="text-xl font-bold text-navy-900 mt-0.5">
              Adesão ao Credenciamento OCI & Contrato Jurídico Gov.br
            </h2>
          </div>
          {!isLockedExternal && (
            <button
              type="button"
              onClick={onBack}
              className="text-xs font-semibold text-slate-600 hover:text-navy-900 inline-flex items-center gap-1 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Voltar ao Painel Central
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div className="sm:col-span-2 bg-slate-50 border border-slate-200 rounded-lg p-3.5">
            <label className="block font-semibold text-slate-800 mb-1.5">
              Pré-Preenchimento Automático da Base CNES Regional
            </label>
            <select
              value={cnes}
              onChange={(e) => autoFillFromCNES(e.target.value, true)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-medium text-navy-900"
            >
              <option value="">
                -- Selecione um estabelecimento CNES para preencher automaticamente --
              </option>
              {state.prestadores.slice(0, 300).map((p) => (
                <option key={p.cnes} value={p.cnes}>
                  {p.nome} — CNES {p.cnes} ({p.municipio}/MG)
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              CNES (7 dígitos) *
            </label>
            <div className="flex gap-1.5">
              <input
                type="text"
                maxLength={7}
                value={cnes}
                onChange={(e) => {
                  const val = e.target.value.replace(/\D/g, '');
                  setCnes(val);
                  if (val.length === 7) autoFillFromCNES(val, false);
                }}
                placeholder="Ex: 2875519"
                className="flex-1 px-3 py-2 border border-slate-300 rounded-lg font-mono font-semibold"
              />
              <button
                type="button"
                onClick={() => autoFillFromCNES(cnes, true)}
                className="px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Search className="w-3.5 h-3.5" />
                Buscar
              </button>
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">CNPJ *</label>
            <input
              type="text"
              value={cnpj}
              onChange={(e) => setCnpj(e.target.value)}
              placeholder="00.000.000/0001-00"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block font-semibold text-slate-700 mb-1">
              Razão Social / Nome Fantasia *
            </label>
            <input
              type="text"
              value={nome}
              onChange={(e) => setNome(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-semibold"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block font-semibold text-slate-700 mb-1">
              Endereço Completo da Unidade Executora *
            </label>
            <input
              type="text"
              value={endereco}
              onChange={(e) => setEndereco(e.target.value)}
              placeholder="Logradouro, Número, Bairro, CEP"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Responsável Legal (Signatário Gov.br) *
            </label>
            <input
              type="text"
              value={resp}
              onChange={(e) => setResp(e.target.value)}
              placeholder="Nome completo e CPF"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Município *</label>
            <input
              type="text"
              value={cidade}
              onChange={(e) => setCidade(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              WhatsApp Institucional *
            </label>
            <input
              type="text"
              value={whats}
              onChange={(e) => setWhats(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              E-mail Institucional *
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Capacidade Mensal de Vagas OCI
            </label>
            <input
              type="number"
              value={vagas}
              onChange={(e) => setVagas(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono font-semibold"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              1. Gerar Contrato Jurídico Oficial (PDF)
            </label>
            <button
              type="button"
              onClick={handleGenerateContract}
              className="w-full px-3 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <FileDown className="w-3.5 h-3.5 text-amber-400" />
              Gerar Contrato Completo (Lei 14.133)
            </button>
          </div>

          <div className="sm:col-span-2">
            <label className="block font-semibold text-slate-700 mb-1">
              2. Anexar Contrato Assinado Digitalmente via Gov.br / ICP-Brasil (PDF)
            </label>
            <input
              type="file"
              accept=".pdf"
              onChange={(e) => setPdfFile(e.target.files?.[0] || null)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-slate-50"
            />
          </div>
        </div>

        <div className="flex justify-end pt-3 border-t border-slate-100">
          <button
            type="submit"
            disabled={submitting}
            className="px-5 py-2.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-400 text-white text-xs font-semibold cursor-pointer"
          >
            {submitting
              ? 'Protocolando Adesão...'
              : 'Protocolar Adesão & Enviar Contrato ao Drive'}
          </button>
        </div>
      </form>
    </div>
  );
};
