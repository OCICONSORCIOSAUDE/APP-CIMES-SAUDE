import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Shield,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  createManagedOperator,
  deleteManagedOperator,
  listManagedOperators,
  ManagedOperatorItem,
  OperatorRole,
  ROLE_LABELS,
} from '../../services/authSessionService';

interface OperatorAccessManagerProps {
  currentUserRole?: OperatorRole;
}

export const OperatorAccessManager: React.FC<OperatorAccessManagerProps> = ({
  currentUserRole,
}) => {
  const isAdmin = currentUserRole === 'ADMIN_GESTOR';
  const [users, setUsers] = useState<ManagedOperatorItem[]>([]);
  const [envPasscodeActive, setEnvPasscodeActive] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<OperatorRole>('REGULADOR_SLA');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const refreshUsers = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    setErrorMsg(null);
    const res = await listManagedOperators();
    setLoading(false);
    if (!res.ok) {
      setErrorMsg(res.error || 'Erro ao carregar operadores.');
      return;
    }
    setUsers(res.users || []);
    setEnvPasscodeActive(Boolean(res.envPasscodeActive));
  }, [isAdmin]);

  useEffect(() => {
    void refreshUsers();
  }, [refreshUsers]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    setSubmitting(true);
    const res = await createManagedOperator({
      username: username.trim().toLowerCase(),
      displayName: displayName.trim(),
      role,
      password,
    });
    setSubmitting(false);
    if (!res.ok) {
      setErrorMsg(res.error || 'Não foi possível criar o operador.');
      return;
    }
    setUsername('');
    setDisplayName('');
    setPassword('');
    setSuccessMsg(`Operador "${res.user?.username}" cadastrado com perfil ${ROLE_LABELS[role]}.`);
    await refreshUsers();
  };

  const handleDelete = async (targetUsername: string) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    const res = await deleteManagedOperator(targetUsername);
    if (!res.ok) {
      setErrorMsg(res.error || 'Falha ao remover operador.');
      return;
    }
    setSuccessMsg(`Operador "${targetUsername}" removido.`);
    await refreshUsers();
  };

  if (!isAdmin) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-5 text-xs text-slate-600 flex items-center gap-3">
        <Shield className="w-4 h-4 text-slate-500 shrink-0" />
        <span>
          O gerenciamento de contas e perfis de operadores (custo zero) é restrito ao perfil{' '}
          <strong className="text-navy-900">Administrador / Gestor CIMES</strong>.
        </span>
      </div>
    );
  }

  return (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-navy-900 flex items-center gap-2">
            <Users className="w-4 h-4 text-sky-700" />
            Controle de Acesso & Perfis de Operadores (Custo Zero)
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Senhas protegidas no servidor com hash criptográfico scrypt · Tokens de sessão mantidos
            exclusivamente em memória (zero exposição em localStorage).
          </p>
        </div>
        <span className="px-2.5 py-1 rounded-md border border-emerald-200 bg-emerald-50 text-emerald-800 text-[11px] font-semibold">
          {envPasscodeActive ? 'Admin via Segredo de Ambiente' : 'Admin Local Ativo'}
        </span>
      </div>

      <div className="p-4 sm:p-5 space-y-4">
        <form
          onSubmit={handleCreate}
          className="grid grid-cols-1 md:grid-cols-5 gap-2.5 p-3.5 rounded-lg bg-slate-50 border border-slate-200"
        >
          <div>
            <label className="block text-[10px] font-semibold text-slate-600 mb-1">
              Login (sem espaços)
            </label>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="ex.: maria.reg"
              required
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono text-xs"
            />
          </div>
          <div>
            <label className="block text-[10px] font-semibold text-slate-600 mb-1">
              Nome do Operador
            </label>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Ex.: Maria Regulação"
              required
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
            />
          </div>
          <div>
            <label className="block text-[10px] font-semibold text-slate-600 mb-1">
              Perfil de Acesso (RBAC)
            </label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as OperatorRole)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
            >
              {(Object.keys(ROLE_LABELS) as OperatorRole[]).map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-semibold text-slate-600 mb-1">
              Senha Inicial (8+ chars)
            </label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={8}
              required
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
            />
          </div>
          <div className="flex items-end">
            <button
              type="submit"
              disabled={submitting}
              className="w-full px-3 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 disabled:bg-slate-400 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              {submitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <UserPlus className="w-3.5 h-3.5" />
              )}
              Criar Operador
            </button>
          </div>
        </form>

        {errorMsg && (
          <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
            <span>{errorMsg}</span>
          </div>
        )}
        {successMsg && (
          <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            <span>{successMsg}</span>
          </div>
        )}

        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                <th className="py-2.5 px-3.5">Login</th>
                <th className="py-2.5 px-3.5">Nome</th>
                <th className="py-2.5 px-3.5">Perfil RBAC</th>
                <th className="py-2.5 px-3.5 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-slate-500">
                    Carregando operadores...
                  </td>
                </tr>
              ) : (
                users.map((u) => (
                  <tr key={u.username} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3.5 font-mono font-bold text-navy-900">
                      {u.username}
                    </td>
                    <td className="py-2.5 px-3.5 font-medium text-slate-800">{u.displayName}</td>
                    <td className="py-2.5 px-3.5">
                      <span className="px-2 py-0.5 rounded border border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-700">
                        {ROLE_LABELS[u.role]}
                      </span>
                    </td>
                    <td className="py-2.5 px-3.5 text-right">
                      {u.isMasterAdmin ? (
                        <span className="text-[11px] text-slate-400 font-medium">Principal</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleDelete(u.username)}
                          className="px-2.5 py-1 rounded-md border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-800 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          Remover
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
};
