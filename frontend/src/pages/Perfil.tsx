/**
 * Página /perfil — configurações do próprio usuário.
 *
 * Hoje só traz o token SSO do InnoSystem (Etiquetas), que o cliente copia
 * do InnoSystem e cola aqui. Se preenchido, o item "Etiquetas" aparece no
 * menu lateral e abre o módulo em outra aba, já autenticado.
 */
import { useEffect, useState } from 'react';
import { Eye, EyeOff, Save, Trash2, KeyRound, ExternalLink } from 'lucide-react';
import api from '../lib/api';

type GetTokenResponse = { innosystem_sso_token: string | null };

export default function Perfil() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [token, setToken] = useState('');
  const [tokenAtual, setTokenAtual] = useState<string | null>(null);
  const [reveal, setReveal] = useState(false);
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);

  const carregar = async () => {
    setLoading(true);
    try {
      const r = await api.get<GetTokenResponse>('/auth/me/innosystem-token');
      setTokenAtual(r.data.innosystem_sso_token ?? null);
      setToken(r.data.innosystem_sso_token ?? '');
    } catch {
      setMsg({ tipo: 'erro', texto: 'Não foi possível carregar o token atual.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    carregar();
  }, []);

  const salvar = async () => {
    setMsg(null);
    setSaving(true);
    try {
      const r = await api.patch<GetTokenResponse>('/auth/me/innosystem-token', {
        innosystem_sso_token: token.trim(),
      });
      setTokenAtual(r.data.innosystem_sso_token ?? null);
      setMsg({ tipo: 'ok', texto: 'Token salvo. O item Etiquetas já aparece no menu.' });
    } catch (e: any) {
      const detail = e?.response?.data?.detail || 'Falha ao salvar o token.';
      setMsg({ tipo: 'erro', texto: detail });
    } finally {
      setSaving(false);
    }
  };

  const remover = async () => {
    if (!confirm('Remover o token SSO do InnoSystem? O atalho Etiquetas desaparece do menu.')) {
      return;
    }
    setMsg(null);
    setRemoving(true);
    try {
      await api.patch<GetTokenResponse>('/auth/me/innosystem-token', {
        innosystem_sso_token: null,
      });
      setToken('');
      setTokenAtual(null);
      setMsg({ tipo: 'ok', texto: 'Token removido.' });
    } catch (e: any) {
      const detail = e?.response?.data?.detail || 'Falha ao remover o token.';
      setMsg({ tipo: 'erro', texto: detail });
    } finally {
      setRemoving(false);
    }
  };

  const displayed = reveal ? token : token.replace(/./g, '•');
  const dirty = (token.trim() || null) !== (tokenAtual || null);

  return (
    <div className="max-w-3xl">
      <div className="mb-6">
        <h1 className="text-2xl font-extrabold text-ink flex items-center gap-2">
          <KeyRound size={22} className="text-i9" />
          Meu perfil
        </h1>
        <p className="text-sm text-muted mt-1">
          Configurações pessoais e integrações da sua conta no InnoFiscal.
        </p>
      </div>

      {/* Card: Token SSO InnoSystem */}
      <section className="bg-card border border-line rounded-xl p-6 mb-6">
        <div className="flex items-start justify-between mb-4">
          <div>
            <h2 className="text-lg font-bold text-ink">Integração com InnoSystem (Etiquetas)</h2>
            <p className="text-sm text-muted mt-1">
              Cole aqui o <strong>Token SSO</strong> gerado no InnoSystem.
              Depois de salvar, o item <strong>Etiquetas</strong> aparece no menu lateral.
            </p>
          </div>
          {tokenAtual && (
            <span className="shrink-0 ml-4 px-2 py-1 text-xs rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">
              Ativo
            </span>
          )}
        </div>

        <label className="block text-sm font-semibold text-ink mb-2">
          Token SSO do InnoSystem
        </label>

        {loading ? (
          <div className="h-10 bg-line-soft rounded animate-pulse" />
        ) : (
          <div className="flex items-stretch gap-2">
            <input
              type="text"
              value={reveal ? token : displayed}
              onChange={(e) => reveal && setToken(e.target.value)}
              onPaste={(e) => {
                // Cola limpa (sem espaços/quebras). Só funciona em texto puro.
                const pasted = e.clipboardData.getData('text').trim();
                if (pasted) {
                  e.preventDefault();
                  setToken(pasted);
                  setReveal(true);
                }
              }}
              placeholder="cole o token aqui (clicar em revelar permite editar)"
              className="flex-1 border border-line rounded-lg px-3 py-2 font-mono text-sm bg-bg focus:outline-none focus:border-i9"
              readOnly={!reveal && !!token}
            />
            <button
              type="button"
              onClick={() => setReveal((v) => !v)}
              className="px-3 py-2 border border-line rounded-lg text-sm text-muted hover:text-i9 hover:border-i9"
              title={reveal ? 'Ocultar' : 'Revelar'}
            >
              {reveal ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
        )}

        {msg && (
          <div
            className={`mt-3 p-3 rounded-lg text-sm ${
              msg.tipo === 'ok'
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                : 'bg-rose-50 text-rose-800 border border-rose-200'
            }`}
          >
            {msg.texto}
          </div>
        )}

        <div className="mt-4 flex items-center gap-2">
          <button
            type="button"
            onClick={salvar}
            disabled={saving || !dirty || !token.trim()}
            className="px-4 py-2 bg-i9 text-white rounded-lg text-sm font-semibold hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
          >
            <Save size={16} />
            {saving ? 'Salvando...' : 'Salvar'}
          </button>
          {tokenAtual && (
            <button
              type="button"
              onClick={remover}
              disabled={removing}
              className="px-4 py-2 border border-line text-rose-700 rounded-lg text-sm font-semibold hover:bg-rose-50 disabled:opacity-50 flex items-center gap-2"
            >
              <Trash2 size={16} />
              {removing ? 'Removendo...' : 'Remover'}
            </button>
          )}
        </div>
      </section>

      {/* Como gerar o token */}
      <section className="bg-blue-50 border border-blue-200 rounded-xl p-5">
        <h3 className="font-bold text-blue-900 mb-2 flex items-center gap-2">
          <ExternalLink size={16} />
          Como gerar o token no InnoSystem
        </h3>
        <ol className="list-decimal list-inside text-sm text-blue-900 space-y-1">
          <li>
            Entre no InnoSystem em{' '}
            <a
              href="https://innobyte-frontend.fly.dev"
              target="_blank"
              rel="noreferrer"
              className="underline font-semibold"
            >
              innobyte-frontend.fly.dev
            </a>
            .
          </li>
          <li>
            No menu lateral, acesse <strong>Token SSO (InnoFiscal)</strong>.
          </li>
          <li>Clique em <strong>Revelar</strong> e <strong>Copiar</strong> o token.</li>
          <li>Volte aqui, cole no campo acima e salve.</li>
        </ol>
      </section>

      <div className="mt-6 bg-amber-50 border border-amber-200 rounded-xl p-4">
        <p className="text-sm text-amber-900">
          <strong>Trate esse token como uma senha.</strong> Qualquer pessoa com
          acesso a ele pode entrar na sua conta do InnoSystem. Não compartilhe.
        </p>
      </div>
    </div>
  );
}
