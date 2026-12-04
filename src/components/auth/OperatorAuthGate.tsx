import React, { useState } from 'react';
import { AlertCircle, KeyRound, Loader2, Lock, ShieldCheck, UserCheck } from 'lucide-react';
import {
  bootstrapAdminAccount,
  loginOperator,
  OperatorSessionUser,
} from '../../services/authSessionService';

interface OperatorAuthGateProps {
  bootstrapRequired: boolean;
  envPasscodeActive: boolean;
  onAuthenticated: (user: OperatorSessionUser) => void;
}

export const OperatorAuthGate: React.FC<OperatorAuthGateProps> = ({
  bootstrapRequired,
  envPasscodeActive,
  onAuthenticated,
}) => {
  const [username, setUsername] = useState('admin');
  const [displayName, setDisplayName] = useState('Gestor CIMES (Admin)');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (password.length < 8) {
      setErrorMsg('A senha do administrador deve ter pelo menos 8 caracteres.');
      return;
    }
    if (password !== confirmPassword) {
      setErrorMsg('A confirmação de senha não confere.');
      return;
    }
    setSubmitting(true);
    const res = await bootstrapAdminAccount(displayName.trim() || 'Gestor CIMES (Admin)', password);
    setSubmitting(false);
    if (!res.ok || !res.user) {
      setErrorMsg(res.error || 'Não foi possível concluir a configuração inicial.');
      return;
    }
    setPassword('');
    setConfirmPassword('');
    onAuthenticated(res.user);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!username.trim() || !password) {
      setErrorMsg('Informe o login e a senha do operador.');
      return;
    }
    setSubmitting(true);
    const res = await loginOperator(username.trim(), password);
    setSubmitting(false);
    if (!res.ok || !res.user) {
      setErrorMsg(res.error || 'Usuário ou senha incorretos.');
      return;
    }
    setPassword('');
    onAuthenticated(res.user);
  };

  return (
    <div className="flex-1 flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="bg-navy-900 text-white px-6 py-5 space-y-1.5">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-sky-500 text-navy-950 shrink-0">
              {bootstrapRequired ? <KeyRound className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
            </span>
            <div>
              <h1 className="text-sm font-bold tracking-tight">
                {bootstrapRequired
                  ? 'Configuração Inicial · Administrador CIMES'
                  : 'Acesso Restrito · Central Operacional CIMES'}
              </h1>
              <p className="text-[11px] text-slate-300">
                Autenticação local no servidor (custo zero · LGPD · sessão em memória)
              </p>
            </div>
          </div>
        </div>

        <div className="p-6 space-y-4">
          {bootstrapRequired ? (
            <>
              <div className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-xs text-sky-950 leading-relaxed">
                <strong>Primeiro acesso detectado:</strong> defina a senha mestra do perfil{' '}
                <code className="font-mono font-bold">admin</code>. Ela será armazenada apenas como
                hash criptográfico no servidor (custo zero) e esta tela será bloqueada após a
                ativação.
              </div>

              <form onSubmit={handleBootstrap} className="space-y-3.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Nome do Gestor / Administrador
                  </label>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Ex.: Coordenação de Regulação CIMES"
                    required
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs text-slate-900 focus:outline-none focus:border-sky-600"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Login do Administrador
                  </label>
                  <input
                    type="text"
                    value="admin"
                    disabled
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 font-mono text-xs text-slate-600"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Nova Senha Mestra (mínimo 8 caracteres)
                  </label>
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="new-password"
                    minLength={8}
                    required
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs text-slate-900 focus:outline-none focus:border-sky-600"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Confirmar Senha Mestra
                  </label>
                  <input
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    autoComplete="new-password"
                    minLength={8}
                    required
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs text-slate-900 focus:outline-none focus:border-sky-600"
                  />
                </div>

                {errorMsg && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 px-4 rounded-lg bg-navy-900 hover:bg-navy-800 disabled:bg-slate-400 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Ativando controle de acesso...
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-4 h-4" />
                      Definir Senha do Administrador e Entrar
                    </>
                  )}
                </button>
              </form>
            </>
          ) : (
            <form onSubmit={handleLogin} className="space-y-3.5">
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-[11px] text-slate-600 leading-relaxed">
                Informe seu usuário institucional para liberar a esteira operacional, sincronização
                de dados e motores de IA.{' '}
                {envPasscodeActive && (
                  <span className="font-semibold text-navy-900">
                    Senha do perfil admin controlada por variável de ambiente do servidor.
                  </span>
                )}
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Usuário (ex.: admin)
                </label>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoComplete="username"
                  required
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-xs text-slate-900 focus:outline-none focus:border-sky-600"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Senha</label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs text-slate-900 focus:outline-none focus:border-sky-600"
                />
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-lg bg-navy-900 hover:bg-navy-800 disabled:bg-slate-400 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Validando credenciais...
                  </>
                ) : (
                  <>
                    <UserCheck className="w-4 h-4" />
                    Entrar na Central CIMES
                  </>
                )}
              </button>
            </form>
          )}

          <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-500 flex items-center justify-between gap-2">
            <span>Zero dados de pacientes em localStorage</span>
            <span className="font-mono text-emerald-700 font-semibold">LGPD Ativo</span>
          </div>
        </div>
      </div>
    </div>
  );
};
