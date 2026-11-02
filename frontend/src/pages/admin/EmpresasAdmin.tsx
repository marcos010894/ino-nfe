import { useEffect, useMemo, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import {
  ShieldAlert, Trash2, RotateCcw, Ban, CheckCircle2, Building2,
  AlertCircle, AlertTriangle, Search, ExternalLink, Settings,
  Plus, Wifi, Loader2,
} from 'lucide-react';
import api from '../../lib/api';

type Dono = { id: number; nome: string; email: string };
type EmpresaAdmin = {
  id: number;
  cnpj: string;
  razao_social: string;
  nome_fantasia?: string | null;
  cep?: string | null;
  cidade?: string | null;
  uf?: string | null;
  dono: Dono;
  bloqueada: boolean;
  deletada_em: string | null;
  criado_em: string;
  total_notas_mes: number;
  valor_total_mes: number;
  certificado_vencimento: string | null;
  tem_certificado: boolean;
  acbr_sincronizado: boolean;
  acbr_ultimo_status: string | null;
  modulo_clientes: boolean;
  modulo_produtos: boolean;
  modulo_pdv: boolean;
};

type ModuloKey = 'modulo_clientes' | 'modulo_produtos' | 'modulo_pdv';

type Filtro = 'todas' | 'vence30' | 'vencidos' | 'sem_cert' | 'bloqueadas' | 'acbr_inativo' | 'lixeira';

type AcbrStatus =
  | { state: 'idle' }
  | { state: 'testing' }
  | { state: 'ok'; env: string; base_url: string; endpoint_status_code?: number }
  | { state: 'error'; message: string; etapa?: string };

type ConfirmState = {
  open: boolean;
  title: string;
  message: string;
  onConfirm: () => void;
  variant: 'danger' | 'warn' | 'ok';
} | null;

// Backend serializa datetime UTC sem sufixo Z; anexamos pra JS interpretar direito.
const parseUTC = (iso: string) =>
  new Date(/[Zz]$|[+-]\d{2}:?\d{2}$/.test(iso) ? iso : iso + 'Z');

const fmtDataBR = (iso: string | null) => {
  if (!iso) return '—';
  return parseUTC(iso).toLocaleDateString('pt-BR');
};

const diasAteVencimento = (iso: string | null): number | null => {
  if (!iso) return null;
  const ms = parseUTC(iso).getTime() - Date.now();
  return Math.ceil(ms / 86400000);
};

const fmtCNPJ = (raw: string) => {
  const d = raw.replace(/\D/g, '');
  if (d.length !== 14) return raw;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
};

export default function EmpresasAdmin() {
  const nav = useNavigate();
  const [me, setMe] = useState<{ is_admin?: boolean } | null>(null);
  const [meLoaded, setMeLoaded] = useState(false);
  const [empresas, setEmpresas] = useState<EmpresaAdmin[]>([]);
  const [loading, setLoading] = useState(true);
  const [filtro, setFiltro] = useState<Filtro>('todas');
  const [busca, setBusca] = useState('');
  const [confirm, setConfirm] = useState<ConfirmState>(null);
  const [banner, setBanner] = useState<{ tipo: 'ok' | 'erro'; msg: string } | null>(null);
  const [acbrStatus, setAcbrStatus] = useState<AcbrStatus>({ state: 'idle' });
  const [impersonandoId, setImpersonandoId] = useState<number | null>(null);

  // "Acessar emissor" — pega JWT curto do dono e abre em nova aba via /sso.
  // Isso é a diferença crítica pra Fase 1: antes só navegava o próprio admin
  // com ?empresa_id=X (o dono nunca era logado); agora a nova aba entra como
  // se fosse o próprio cliente, então tudo (regras fiscais, notas, filtros)
  // roda no contexto certo.
  const impersonarEabrir = async (emp: EmpresaAdmin) => {
    setImpersonandoId(emp.id);
    try {
      const res = await api.post(`/admin/empresas/${emp.id}/impersonate`);
      const url = res.data?.sso_url;
      if (!url) throw new Error('SSO URL vazia');
      // Nova aba com o SSO — grava JWT do dono no localStorage DAQUELA aba
      // (não sobrescreve o token do admin nesta aba).
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err: any) {
      setBanner({ tipo: 'erro', msg: err?.response?.data?.detail || 'Falha ao gerar sessão do cliente.' });
    } finally {
      setImpersonandoId(null);
    }
  };

  const testarAcbr = async () => {
    setAcbrStatus({ state: 'testing' });
    try {
      const res = await api.get('/empresas/acbr/status');
      setAcbrStatus({
        state: 'ok',
        env: res.data.env,
        base_url: res.data.base_url,
        endpoint_status_code: res.data.endpoint_status_code,
      });
    } catch (err: any) {
      const detail = err?.response?.data?.detail || {};
      setAcbrStatus({
        state: 'error',
        message: detail.erro || err?.message || 'Falha desconhecida',
        etapa: detail.etapa,
      });
    }
  };

  useEffect(() => {
    api.get('/auth/me').then(r => setMe(r.data)).finally(() => setMeLoaded(true));
  }, []);

  const carregar = async () => {
    setLoading(true);
    try {
      const res = await api.get('/admin/empresas?incluir_deletadas=true');
      setEmpresas(res.data);
    } catch (err: any) {
      setBanner({ tipo: 'erro', msg: err?.response?.data?.detail || 'Falha ao carregar empresas.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (me?.is_admin) carregar();
  }, [me]);

  // Contadores por categoria de filtro — os "chips" acima da tabela.
  // Rascunho: contar sobre empresas NÃO deletadas (deletadas ficam na aba Lixeira).
  const counts = useMemo(() => {
    const vivas = empresas.filter(e => !e.deletada_em);
    return {
      todas: vivas.length,
      vence30: vivas.filter(e => {
        const d = diasAteVencimento(e.certificado_vencimento);
        return d !== null && d > 0 && d <= 30;
      }).length,
      vencidos: vivas.filter(e => {
        const d = diasAteVencimento(e.certificado_vencimento);
        return d !== null && d <= 0;
      }).length,
      sem_cert: vivas.filter(e => !e.tem_certificado).length,
      bloqueadas: vivas.filter(e => e.bloqueada).length,
      acbr_inativo: vivas.filter(e => !e.acbr_sincronizado).length,
      lixeira: empresas.filter(e => e.deletada_em).length,
    };
  }, [empresas]);

  // Aplica filtro selecionado + busca livre.
  const filtradas = useMemo(() => {
    const q = busca.trim().toLowerCase().replace(/\D/g, '');
    const qTexto = busca.trim().toLowerCase();

    const base = empresas.filter(e => {
      if (filtro === 'lixeira') return e.deletada_em !== null;
      if (e.deletada_em) return false;
      if (filtro === 'todas') return true;
      const d = diasAteVencimento(e.certificado_vencimento);
      if (filtro === 'vence30') return d !== null && d > 0 && d <= 30;
      if (filtro === 'vencidos') return d !== null && d <= 0;
      if (filtro === 'sem_cert') return !e.tem_certificado;
      if (filtro === 'bloqueadas') return e.bloqueada;
      if (filtro === 'acbr_inativo') return !e.acbr_sincronizado;
      return true;
    });

    if (!busca.trim()) return base;
    return base.filter(e => {
      const cnpjD = e.cnpj.replace(/\D/g, '');
      return (
        (q && cnpjD.includes(q)) ||
        e.razao_social.toLowerCase().includes(qTexto) ||
        (e.nome_fantasia || '').toLowerCase().includes(qTexto) ||
        e.dono.email.toLowerCase().includes(qTexto)
      );
    });
  }, [empresas, filtro, busca]);

  // Lista pros banners de alerta (topo da tela).
  const vencendo30 = useMemo(
    () => empresas.filter(e => !e.deletada_em).filter(e => {
      const d = diasAteVencimento(e.certificado_vencimento);
      return d !== null && d > 0 && d <= 30;
    }),
    [empresas],
  );
  const vencidos = useMemo(
    () => empresas.filter(e => !e.deletada_em).filter(e => {
      const d = diasAteVencimento(e.certificado_vencimento);
      return d !== null && d <= 0;
    }),
    [empresas],
  );

  if (!meLoaded) return <div className="text-muted font-bold">Carregando...</div>;
  if (!me?.is_admin) return <Navigate to="/" replace />;

  const bloquear = (emp: EmpresaAdmin, novo: boolean) => {
    setConfirm({
      open: true,
      title: novo ? 'Bloquear empresa?' : 'Desbloquear empresa?',
      message: novo
        ? `Todas as tentativas de emissão de ${emp.razao_social} (${emp.cnpj}) vão falhar com HTTP 403 até desbloquear.`
        : `${emp.razao_social} (${emp.cnpj}) volta a poder emitir notas normalmente.`,
      variant: novo ? 'warn' : 'ok',
      onConfirm: async () => {
        setConfirm(null);
        try {
          await api.patch(`/admin/empresas/${emp.id}/bloquear`, { bloqueada: novo });
          setBanner({ tipo: 'ok', msg: `${emp.razao_social} ${novo ? 'bloqueada' : 'desbloqueada'}.` });
          carregar();
        } catch (err: any) {
          setBanner({ tipo: 'erro', msg: err?.response?.data?.detail || 'Erro ao atualizar.' });
        }
      },
    });
  };

  const toggleModulo = async (emp: EmpresaAdmin, modulo: ModuloKey) => {
    const novo = !emp[modulo];
    // Optimistic UI: atualiza localmente antes do PATCH
    setEmpresas(prev => prev.map(e => e.id === emp.id ? { ...e, [modulo]: novo } : e));
    try {
      await api.patch(`/admin/empresas/${emp.id}/modulos`, { [modulo]: novo });
    } catch (err: any) {
      // Reverte em caso de erro
      setEmpresas(prev => prev.map(e => e.id === emp.id ? { ...e, [modulo]: !novo } : e));
      setBanner({ tipo: 'erro', msg: err?.response?.data?.detail || 'Erro ao atualizar módulo.' });
    }
  };

  const deletar = (emp: EmpresaAdmin) => {
    setConfirm({
      open: true,
      title: 'Deletar empresa (soft-delete)?',
      message: `${emp.razao_social} (${emp.cnpj}) some da lista do dono. Notas fiscais, XMLs e certificado ficam preservados por 5 anos. Pode restaurar depois na Lixeira.`,
      variant: 'danger',
      onConfirm: async () => {
        setConfirm(null);
        try {
          await api.delete(`/admin/empresas/${emp.id}`);
          setBanner({ tipo: 'ok', msg: `${emp.razao_social} enviada pra lixeira.` });
          carregar();
        } catch (err: any) {
          setBanner({ tipo: 'erro', msg: err?.response?.data?.detail || 'Erro ao deletar.' });
        }
      },
    });
  };

  const restaurar = (emp: EmpresaAdmin) => {
    setConfirm({
      open: true,
      title: 'Restaurar empresa?',
      message: `${emp.razao_social} (${emp.cnpj}) volta a aparecer na lista do dono e pode emitir notas de novo.`,
      variant: 'ok',
      onConfirm: async () => {
        setConfirm(null);
        try {
          await api.post(`/admin/empresas/${emp.id}/restaurar`);
          setBanner({ tipo: 'ok', msg: `${emp.razao_social} restaurada.` });
          carregar();
        } catch (err: any) {
          setBanner({ tipo: 'erro', msg: err?.response?.data?.detail || 'Erro ao restaurar.' });
        }
      },
    });
  };

  // Renderiza a tag do certificado com cor semântica.
  const CertTag = ({ emp }: { emp: EmpresaAdmin }) => {
    if (!emp.tem_certificado) {
      return <span className="text-xs px-2 py-0.5 rounded bg-neutral-500/10 text-neutral-500 border border-neutral-500/20 font-bold">Sem certificado</span>;
    }
    const d = diasAteVencimento(emp.certificado_vencimento);
    if (d === null) return <span className="text-xs text-muted">—</span>;
    if (d <= 0) return <span className="text-xs px-2 py-0.5 rounded bg-red-500/10 text-red-500 border border-red-500/20 font-bold">Vencido desde {fmtDataBR(emp.certificado_vencimento)}</span>;
    if (d <= 30) return <span className="text-xs px-2 py-0.5 rounded bg-amber-500/10 text-amber-500 border border-amber-500/20 font-bold">Vence em {d} dias</span>;
    return <span className="text-xs px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-500 border border-emerald-500/20 font-bold">Válido até {fmtDataBR(emp.certificado_vencimento)}</span>;
  };

  // Chip de filtro reutilizável — pattern do protótipo.
  const Pill = ({ id, label, count }: { id: Filtro; label: string; count: number }) => (
    <button
      onClick={() => setFiltro(id)}
      className={`text-xs font-bold px-3 py-1.5 rounded-full border transition-colors ${filtro === id ? 'bg-i9 text-white border-i9' : 'bg-card text-muted border-line hover:bg-i9-tint hover:text-i9 hover:border-i9/30'}`}
    >
      {label} <span className="opacity-70">{count}</span>
    </button>
  );

  return (
    <div>
      <div className="flex items-start justify-between mb-4 gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight flex items-center gap-2">
            <ShieldAlert size={22} className="text-i9" /> Empresas &amp; Certificados
          </h1>
          <p className="text-muted text-sm font-medium mt-1">
            Gerencie os emitentes e a vinculação direta com a ACBr API.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={testarAcbr}
            disabled={acbrStatus.state === 'testing'}
            className="bg-field border border-line hover:bg-line-soft transition-colors text-ink font-bold px-4 py-2 rounded-lg text-sm flex items-center gap-2 disabled:opacity-50"
            title="Handshake real com a ACBr (OAuth2 + endpoint autenticado)"
          >
            <Wifi size={16} />
            {acbrStatus.state === 'testing' ? 'Testando...' : 'Testar Conexão ACBr'}
          </button>
          <button
            type="button"
            onClick={() => nav('/empresas/nova')}
            className="bg-gradient-to-b from-ok to-[#1a7040] hover:opacity-90 transition-opacity text-white font-bold px-4 py-2 rounded-lg text-sm flex items-center gap-2 shadow-sm"
          >
            <Plus size={16} strokeWidth={3} />
            Nova Empresa
          </button>
        </div>
      </div>

      {/* Painel de resultado do teste de conexão ACBr */}
      {acbrStatus.state === 'ok' && (
        <div className="mb-4 flex items-center gap-2 bg-emerald-500/10 border border-emerald-500/30 text-emerald-500 text-sm font-semibold px-4 py-3 rounded-lg">
          <CheckCircle2 size={16} />
          Conectado com sucesso à ACBr ({acbrStatus.env}) — <span className="font-mono">{acbrStatus.base_url}</span>
          {typeof acbrStatus.endpoint_status_code === 'number' && (
            <span className="text-xs opacity-70">· HTTP {acbrStatus.endpoint_status_code}</span>
          )}
        </div>
      )}
      {acbrStatus.state === 'error' && (
        <div className="mb-4 flex items-start gap-2 bg-red-500/10 border border-red-500/30 text-red-500 text-sm font-semibold px-4 py-3 rounded-lg">
          <AlertCircle size={16} className="mt-0.5" />
          <div>
            Falha na conexão com a ACBr
            {acbrStatus.etapa && <span className="opacity-70"> (etapa: {acbrStatus.etapa})</span>}:
            <div className="font-mono text-xs mt-1 opacity-90 break-all">{acbrStatus.message}</div>
          </div>
        </div>
      )}

      {banner && (
        <div className={`mb-4 flex items-center gap-2 border text-sm font-semibold px-4 py-3 rounded-lg ${banner.tipo === 'ok' ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500' : 'bg-red-500/10 border-red-500/30 text-red-500'}`}>
          {banner.tipo === 'ok' ? <CheckCircle2 size={16} /> : <ShieldAlert size={16} />}
          {banner.msg}
          <button className="ml-auto text-xs opacity-70 hover:opacity-100" onClick={() => setBanner(null)}>fechar</button>
        </div>
      )}

      {/* Banner amarelo — certificados vencendo em 30 dias */}
      {vencendo30.length > 0 && (
        <div className="mb-3 flex items-center gap-3 border border-amber-500/30 bg-amber-500/10 text-amber-600 px-4 py-3 rounded-lg text-sm">
          <AlertTriangle size={18} className="flex-shrink-0" />
          <div className="flex-1">
            <div className="font-extrabold">
              {vencendo30.length} {vencendo30.length === 1 ? 'certificado vence' : 'certificados vencem'} nos próximos 30 dias
            </div>
            <div className="text-xs opacity-90 mt-0.5">
              {vencendo30.slice(0, 5).map(e => `${e.nome_fantasia || e.razao_social} (${fmtDataBR(e.certificado_vencimento).slice(0, 5)})`).join(', ')}
              {vencendo30.length > 5 ? ` e mais ${vencendo30.length - 5}` : ''}. Avise os clientes para renovar antes de travar a emissão.
            </div>
          </div>
          <button onClick={() => setFiltro('vence30')} className="text-xs font-bold border border-amber-500/40 rounded-md px-3 py-1.5 hover:bg-amber-500/20">
            Ver empresas
          </button>
        </div>
      )}

      {/* Banner vermelho — certificados vencidos */}
      {vencidos.length > 0 && (
        <div className="mb-3 flex items-center gap-3 border border-red-500/30 bg-red-500/10 text-red-500 px-4 py-3 rounded-lg text-sm">
          <AlertCircle size={18} className="flex-shrink-0" />
          <div className="flex-1">
            <div className="font-extrabold">
              {vencidos.length} {vencidos.length === 1 ? 'certificado vencido' : 'certificados vencidos'}
            </div>
            <div className="text-xs opacity-90 mt-0.5">
              Essas empresas não conseguem emitir notas até instalar um certificado novo.
            </div>
          </div>
          <button onClick={() => setFiltro('vencidos')} className="text-xs font-bold border border-red-500/40 rounded-md px-3 py-1.5 hover:bg-red-500/20">
            Ver empresas
          </button>
        </div>
      )}

      {/* Search + pills */}
      <div className="flex items-center gap-2 mb-3 flex-wrap">
        <div className="relative flex-1 min-w-[240px] max-w-md">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input
            value={busca}
            onChange={e => setBusca(e.target.value)}
            placeholder="Buscar por razão social, fantasia, CNPJ, e-mail..."
            className="w-full text-sm bg-card border border-line rounded-md pl-9 pr-3 py-2 font-medium placeholder:text-muted focus:outline-none focus:border-i9"
          />
        </div>
      </div>

      <div className="flex items-center gap-2 mb-4 flex-wrap">
        <Pill id="todas" label="Todas" count={counts.todas} />
        <Pill id="vence30" label="Vencem em 30 dias" count={counts.vence30} />
        <Pill id="vencidos" label="Vencidos" count={counts.vencidos} />
        <Pill id="sem_cert" label="Sem certificado" count={counts.sem_cert} />
        <Pill id="bloqueadas" label="Bloqueadas" count={counts.bloqueadas} />
        <Pill id="acbr_inativo" label="ACBr inativo" count={counts.acbr_inativo} />
        <Pill id="lixeira" label="Lixeira" count={counts.lixeira} />
      </div>

      <div className="bg-card border border-line rounded-DEFAULT shadow overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-muted font-bold">Carregando...</div>
        ) : filtradas.length === 0 ? (
          <div className="p-12 text-center">
            <Building2 size={48} className="mx-auto text-muted mb-4 opacity-50" />
            <h3 className="text-lg font-extrabold text-ink">Nenhuma empresa encontrada.</h3>
            {busca && <p className="text-sm text-muted mt-1">Tente ajustar a busca ou o filtro.</p>}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm whitespace-nowrap">
              <thead>
                <tr className="bg-bg text-muted text-xs uppercase tracking-wider font-extrabold border-b border-line">
                  <th className="px-4 py-3">ID</th>
                  <th className="px-4 py-3">Data início</th>
                  <th className="px-4 py-3">E-mail</th>
                  <th className="px-4 py-3">Razão Social</th>
                  <th className="px-4 py-3">CNPJ</th>
                  <th className="px-4 py-3">Certificado A1</th>
                  <th className="px-4 py-3">ACBr</th>
                  <th className="px-4 py-3 text-center">Módulos</th>
                  <th className="px-4 py-3 text-right">Notas mês</th>
                  <th className="px-4 py-3 text-center">Acessar</th>
                  <th className="px-4 py-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line-soft">
                {filtradas.map(emp => (
                  <tr key={emp.id} className="hover:bg-i9-tint transition-colors">
                    <td className="px-4 py-3 font-mono text-xs text-muted">#{emp.id}</td>
                    <td className="px-4 py-3 text-xs text-ink-soft">{fmtDataBR(emp.criado_em)}</td>
                    <td className="px-4 py-3 text-xs text-ink-soft">{emp.dono.email}</td>
                    <td className="px-4 py-3">
                      <div className="font-bold text-ink text-xs">{emp.razao_social}</div>
                      {emp.nome_fantasia && (
                        <div className="text-xs text-muted font-medium">{emp.nome_fantasia}{emp.uf ? ` · ${emp.uf}` : ''}</div>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-ink-soft">{fmtCNPJ(emp.cnpj)}</td>
                    <td className="px-4 py-3"><CertTag emp={emp} /></td>
                    <td className="px-4 py-3">
                      {emp.acbr_sincronizado ? (
                        <span className="text-xs px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-500 border border-emerald-500/20 font-bold">Ativo</span>
                      ) : (
                        <span className="text-xs px-2 py-0.5 rounded bg-neutral-500/10 text-neutral-500 border border-neutral-500/20 font-bold">Inativo</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-center gap-1">
                        {([
                          ['modulo_clientes', 'C', 'Clientes'],
                          ['modulo_produtos', 'P', 'Produtos'],
                          ['modulo_pdv', 'V', 'PDV'],
                        ] as [ModuloKey, string, string][]).map(([key, letter, label]) => {
                          const on = emp[key];
                          return (
                            <button
                              key={key}
                              type="button"
                              onClick={() => toggleModulo(emp, key)}
                              disabled={!!emp.deletada_em}
                              title={`${label}: ${on ? 'liberado — clique pra bloquear' : 'bloqueado — clique pra liberar'}`}
                              className={`w-6 h-6 rounded text-[11px] font-extrabold border transition-colors disabled:opacity-30 ${
                                on
                                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-500 hover:bg-emerald-500/25'
                                  : 'bg-neutral-500/10 border-neutral-500/30 text-neutral-500 hover:bg-neutral-500/20'
                              }`}
                            >
                              {letter}
                            </button>
                          );
                        })}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs">{emp.total_notas_mes}</td>
                    <td className="px-4 py-3 text-center">
                      {emp.deletada_em ? (
                        <span className="text-xs text-muted opacity-40">—</span>
                      ) : (
                        <button
                          onClick={() => impersonarEabrir(emp)}
                          disabled={impersonandoId === emp.id}
                          title={`Abrir emissor logado como ${emp.dono.email} em nova aba`}
                          className="text-i9 hover:bg-i9-tint p-1.5 rounded disabled:opacity-40"
                        >
                          {impersonandoId === emp.id
                            ? <Loader2 size={15} className="animate-spin" />
                            : <ExternalLink size={15} />}
                        </button>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        {emp.deletada_em ? (
                          <button
                            onClick={() => restaurar(emp)}
                            className="bg-emerald-500/10 border border-emerald-500/30 text-emerald-500 font-bold text-xs px-2.5 py-1 rounded-md flex items-center gap-1 hover:bg-emerald-500/20"
                          >
                            <RotateCcw size={12} /> Restaurar
                          </button>
                        ) : (
                          <>
                            <button
                              onClick={() => nav(`/empresas/${emp.id}`)}
                              title="Gerenciar empresa"
                              className="bg-i9-tint border border-i9/30 text-i9 font-bold text-xs px-2.5 py-1 rounded-md flex items-center gap-1 hover:bg-i9/20"
                            >
                              <Settings size={12} /> Gerenciar
                            </button>
                            <button
                              onClick={() => bloquear(emp, !emp.bloqueada)}
                              title={emp.bloqueada ? 'Desbloquear' : 'Bloquear'}
                              className={`border font-bold text-xs px-2 py-1 rounded-md ${emp.bloqueada ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500 hover:bg-emerald-500/20' : 'bg-amber-500/10 border-amber-500/30 text-amber-500 hover:bg-amber-500/20'}`}
                            >
                              {emp.bloqueada ? <CheckCircle2 size={12} /> : <Ban size={12} />}
                            </button>
                            <button
                              onClick={() => deletar(emp)}
                              title="Deletar"
                              className="bg-red-500/10 border border-red-500/30 text-red-500 font-bold text-xs px-2 py-1 rounded-md hover:bg-red-500/20"
                            >
                              <Trash2 size={12} />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="mt-3 text-xs text-muted font-medium text-right">
        {filtradas.length} de {empresas.filter(e => !e.deletada_em).length} empresas ativas
      </div>

      {confirm?.open && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-card border border-line rounded-lg shadow-lg max-w-md w-full p-6">
            <h3 className="text-lg font-extrabold text-ink mb-2">{confirm.title}</h3>
            <p className="text-sm text-muted mb-6 leading-relaxed">{confirm.message}</p>
            <div className="flex items-center justify-end gap-2">
              <button onClick={() => setConfirm(null)} className="text-sm font-bold text-muted px-4 py-2 rounded-md hover:bg-line-soft">Cancelar</button>
              <button
                onClick={confirm.onConfirm}
                className={`text-sm font-bold text-white px-4 py-2 rounded-md ${confirm.variant === 'danger' ? 'bg-red-500 hover:bg-red-600' : confirm.variant === 'warn' ? 'bg-amber-500 hover:bg-amber-600' : 'bg-emerald-500 hover:bg-emerald-600'}`}
              >
                Confirmar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
