import { useEffect, useMemo, useState } from 'react';
import { Navigate } from 'react-router-dom';
import {
  ShieldCheck, Search, AlertTriangle, CheckCircle2, Loader2,
  Download, FileWarning, FileX,
} from 'lucide-react';
import api from '../../lib/api';

type EmpresaLite = {
  id: number;
  cnpj: string;
  razao_social: string;
  nome_fantasia?: string | null;
  emite_nfe?: boolean;
  emite_nfce?: boolean;
};

type NotaDivergente = {
  numero: number;
  serie: number;
  valor: number;
  data_emissao?: string | null;
  chave_acesso?: string | null;
  acbr_id?: string | null;
  id_local?: number | null;
  status_local?: string | null;
  status_sefaz?: string | null;
};

type ResumoModelo = {
  local_autorizadas_qtd: number;
  local_autorizadas_valor: number;
  local_canceladas_qtd: number;
  local_canceladas_valor: number;
  sefaz_autorizadas_qtd: number;
  sefaz_autorizadas_valor: number;
  sefaz_canceladas_qtd: number;
  valor_risco: number;
  faltam_no_sistema: NotaDivergente[];
  canceladas_divergentes: NotaDivergente[];
  faltam_no_sefaz: NotaDivergente[];
};

type AuditResponse = {
  empresa_id: number;
  empresa_nome: string;
  cnpj: string;
  periodo_inicio: string;
  periodo_fim: string;
  modelos: Record<string, ResumoModelo>;
  resumo: {
    local_total_autorizadas: number;
    sefaz_total_autorizadas: number;
    valor_risco_total: number;
    diff_sefaz_menos_local: number;
  };
};

type Modelo = '55' | '65' | 'todos';

const fmtBR = (v: number) =>
  v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtCNPJ = (raw: string) => {
  const d = raw.replace(/\D/g, '');
  if (d.length !== 14) return raw;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
};
const fmtDataISO = (iso: string | null | undefined) => {
  if (!iso) return '—';
  const dt = new Date(iso);
  return dt.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
};

// Default: mês corrente (BRT)
function mesCorrente(): { inicio: string; fim: string } {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const ultimo = new Date(y, now.getMonth() + 1, 0).getDate();
  return {
    inicio: `${y}-${m}-01`,
    fim: `${y}-${m}-${String(ultimo).padStart(2, '0')}`,
  };
}

export default function SefazAudit() {
  const [me, setMe] = useState<{ is_admin?: boolean } | null>(null);
  const [meLoaded, setMeLoaded] = useState(false);
  const [empresas, setEmpresas] = useState<EmpresaLite[]>([]);
  const [empresaId, setEmpresaId] = useState<number | ''>('');
  const mes = useMemo(mesCorrente, []);
  const [dataInicio, setDataInicio] = useState(mes.inicio);
  const [dataFim, setDataFim] = useState(mes.fim);
  const [modelo, setModelo] = useState<Modelo>('todos');
  const [resultado, setResultado] = useState<AuditResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    api.get('/auth/me').then(r => setMe(r.data)).finally(() => setMeLoaded(true));
  }, []);

  useEffect(() => {
    if (!me?.is_admin) return;
    api.get('/admin/empresas').then(r => {
      // Filtra deletadas/bloqueadas pra lista mais limpa (admin ainda pode ver tudo em /admin/empresas)
      setEmpresas((r.data || []).filter((e: any) => !e.deletada_em));
    }).catch(() => setErro('Erro ao carregar empresas.'));
  }, [me]);

  if (!meLoaded) return <div className="text-muted font-bold">Carregando...</div>;
  if (!me?.is_admin) return <Navigate to="/" replace />;

  const buscar = async () => {
    if (!empresaId) {
      setErro('Selecione uma empresa.');
      return;
    }
    setErro(null);
    setResultado(null);
    setLoading(true);
    try {
      const r = await api.get('/admin/sefaz-audit', {
        params: {
          empresa_id: empresaId,
          data_inicio: dataInicio,
          data_fim: dataFim,
          modelo,
        },
      });
      setResultado(r.data);
    } catch (e: any) {
      setErro(e?.response?.data?.detail || 'Erro ao consultar SEFAZ.');
    } finally {
      setLoading(false);
    }
  };

  const exportarCSV = () => {
    if (!resultado) return;
    const linhas: string[] = ['tipo;modelo;numero;serie;valor;data_emissao;chave_acesso;status_local;status_sefaz'];
    for (const [mod, r] of Object.entries(resultado.modelos)) {
      r.faltam_no_sistema.forEach(n => linhas.push(
        `faltam_no_sistema;${mod};${n.numero};${n.serie};${n.valor};${n.data_emissao || ''};${n.chave_acesso || ''};;${n.status_sefaz || ''}`,
      ));
      r.canceladas_divergentes.forEach(n => linhas.push(
        `canceladas_divergentes;${mod};${n.numero};${n.serie};${n.valor};;${n.chave_acesso || ''};${n.status_local || ''};${n.status_sefaz || ''}`,
      ));
      r.faltam_no_sefaz.forEach(n => linhas.push(
        `faltam_no_sefaz;${mod};${n.numero};${n.serie};${n.valor};;${n.chave_acesso || ''};${n.status_local || ''};`,
      ));
    }
    const blob = new Blob([linhas.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sefaz-audit-${resultado.empresa_nome}-${resultado.periodo_inicio}_${resultado.periodo_fim}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const temDivergencias = resultado && Object.values(resultado.modelos).some(
    m => m.faltam_no_sistema.length + m.canceladas_divergentes.length + m.faltam_no_sefaz.length > 0,
  );

  return (
    <div>
      <div className="mb-4">
        <h1 className="text-2xl font-extrabold tracking-tight flex items-center gap-2">
          <ShieldCheck size={22} className="text-i9" /> Admin · Auditoria SEFAZ
        </h1>
        <p className="text-muted text-sm font-medium mt-1">
          Compara o que o sistema registrou com o que a SEFAZ efetivamente autorizou (via ACBr).
          Mostra divergências que explicam diferença entre relatório interno e contador.
        </p>
      </div>

      {/* Filtros */}
      <div className="bg-card border border-line rounded-lg p-4 mb-4">
        <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
          <div className="md:col-span-2">
            <label className="text-xs text-muted font-bold uppercase tracking-wider block mb-1">Empresa</label>
            <select
              value={empresaId}
              onChange={e => setEmpresaId(e.target.value ? Number(e.target.value) : '')}
              className="w-full bg-bg border border-line rounded-md px-3 py-2 text-sm font-semibold text-ink"
            >
              <option value="">— selecionar —</option>
              {empresas.map(e => (
                <option key={e.id} value={e.id}>
                  {(e.nome_fantasia || e.razao_social)} ({fmtCNPJ(e.cnpj)})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-xs text-muted font-bold uppercase tracking-wider block mb-1">De</label>
            <input
              type="date"
              value={dataInicio}
              onChange={e => setDataInicio(e.target.value)}
              className="w-full bg-bg border border-line rounded-md px-3 py-2 text-sm font-semibold text-ink"
            />
          </div>
          <div>
            <label className="text-xs text-muted font-bold uppercase tracking-wider block mb-1">Até</label>
            <input
              type="date"
              value={dataFim}
              onChange={e => setDataFim(e.target.value)}
              className="w-full bg-bg border border-line rounded-md px-3 py-2 text-sm font-semibold text-ink"
            />
          </div>
          <div>
            <label className="text-xs text-muted font-bold uppercase tracking-wider block mb-1">Modelo</label>
            <select
              value={modelo}
              onChange={e => setModelo(e.target.value as Modelo)}
              className="w-full bg-bg border border-line rounded-md px-3 py-2 text-sm font-semibold text-ink"
            >
              <option value="todos">Todos (55 + 65)</option>
              <option value="55">NF-e (55)</option>
              <option value="65">NFC-e (65)</option>
            </select>
          </div>
        </div>

        <div className="mt-3 flex items-center gap-2">
          <button
            onClick={buscar}
            disabled={loading || !empresaId}
            className="inline-flex items-center gap-2 bg-i9 text-white font-bold px-4 py-2 rounded-md text-sm disabled:opacity-50"
          >
            {loading ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />}
            {loading ? 'Consultando SEFAZ...' : 'Consultar SEFAZ'}
          </button>
          {resultado && (
            <button
              onClick={exportarCSV}
              className="inline-flex items-center gap-2 border border-line text-ink font-bold px-4 py-2 rounded-md text-sm"
            >
              <Download size={16} /> CSV
            </button>
          )}
        </div>
      </div>

      {erro && (
        <div className="mb-4 bg-red-500/10 border border-red-500/30 text-red-500 text-sm font-semibold px-4 py-3 rounded-lg">
          {erro}
        </div>
      )}

      {loading && (
        <div className="bg-card border border-line rounded-lg p-6 text-center">
          <Loader2 size={32} className="animate-spin text-i9 mx-auto mb-2" />
          <p className="text-muted text-sm font-semibold">
            Buscando notas no ACBr/SEFAZ para {empresas.find(e => e.id === empresaId)?.nome_fantasia}...
          </p>
          <p className="text-muted text-xs mt-1">Pode levar 10-30s dependendo do volume do mês.</p>
        </div>
      )}

      {resultado && !loading && (
        <>
          {/* Resumo global */}
          <div className="bg-card border border-line rounded-lg p-4 mb-4">
            <h2 className="text-sm font-bold uppercase tracking-wider text-muted mb-3">Resumo — {resultado.empresa_nome}</h2>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <StatCard label="Total local (autorizadas)" valor={`R$ ${fmtBR(resultado.resumo.local_total_autorizadas)}`} />
              <StatCard label="Total SEFAZ (autorizadas)" valor={`R$ ${fmtBR(resultado.resumo.sefaz_total_autorizadas)}`} />
              <StatCard
                label="Diferença (SEFAZ − local)"
                valor={`R$ ${fmtBR(resultado.resumo.diff_sefaz_menos_local)}`}
                danger={Math.abs(resultado.resumo.diff_sefaz_menos_local) > 0.01}
              />
              <StatCard
                label="Valor em risco"
                valor={`R$ ${fmtBR(resultado.resumo.valor_risco_total)}`}
                danger={resultado.resumo.valor_risco_total > 0.01}
              />
            </div>
          </div>

          {/* Por modelo */}
          {Object.entries(resultado.modelos).map(([mod, r]) => (
            <ModeloCard key={mod} modelo={mod} resumo={r} />
          ))}

          {!temDivergencias && (
            <div className="bg-emerald-500/10 border border-emerald-500/30 text-emerald-600 rounded-lg p-4 text-sm font-semibold flex items-center gap-2">
              <CheckCircle2 size={18} /> Nenhuma divergência encontrada no período.
            </div>
          )}
        </>
      )}
    </div>
  );
}

function StatCard({ label, valor, danger = false }: { label: string; valor: string; danger?: boolean }) {
  return (
    <div className="border border-line rounded-md p-3">
      <div className={`text-xs font-bold uppercase tracking-wider ${danger ? 'text-red-500' : 'text-muted'}`}>{label}</div>
      <div className={`text-xl font-extrabold mt-1 ${danger ? 'text-red-500' : 'text-ink'}`}>{valor}</div>
    </div>
  );
}

function ModeloCard({ modelo, resumo }: { modelo: string; resumo: ResumoModelo }) {
  const nome = modelo === '55' ? 'NF-e (mod 55)' : 'NFC-e (mod 65)';
  return (
    <div className="bg-card border border-line rounded-lg p-4 mb-4">
      <h3 className="text-base font-bold text-ink mb-3">{nome}</h3>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-4">
        <MiniStat label="Local autorizadas" valor={`${resumo.local_autorizadas_qtd} / R$ ${fmtBR(resumo.local_autorizadas_valor)}`} />
        <MiniStat label="Local canceladas" valor={`${resumo.local_canceladas_qtd} / R$ ${fmtBR(resumo.local_canceladas_valor)}`} />
        <MiniStat label="SEFAZ autorizadas" valor={`${resumo.sefaz_autorizadas_qtd} / R$ ${fmtBR(resumo.sefaz_autorizadas_valor)}`} />
        <MiniStat label="SEFAZ canceladas" valor={`${resumo.sefaz_canceladas_qtd}`} />
      </div>

      {resumo.faltam_no_sistema.length > 0 && (
        <TabelaDiv
          titulo="Autorizadas na SEFAZ mas AUSENTES do sistema"
          descricao="Emissões onde o SEFAZ gravou a nota mas o sistema não ficou com o registro local (típico de timeout + reemissão)."
          icon={<FileX size={16} className="text-red-500" />}
          notas={resumo.faltam_no_sistema}
          campos={['numero', 'serie', 'valor', 'data_emissao', 'chave_acesso', 'acbr_id']}
        />
      )}

      {resumo.canceladas_divergentes.length > 0 && (
        <TabelaDiv
          titulo="Canceladas no sistema mas AUTORIZADAS na SEFAZ"
          descricao="Tentativa de cancelamento rejeitada pela SEFAZ (prazo ou outro motivo) — nota continua fiscal válida."
          icon={<FileWarning size={16} className="text-amber-500" />}
          notas={resumo.canceladas_divergentes}
          campos={['numero', 'serie', 'valor', 'chave_acesso', 'status_local', 'status_sefaz']}
        />
      )}

      {resumo.faltam_no_sefaz.length > 0 && (
        <TabelaDiv
          titulo="Autorizadas no sistema mas AUSENTES da SEFAZ"
          descricao="Possível sync pendente ou nota órfã local. Verificar manualmente antes de agir."
          icon={<AlertTriangle size={16} className="text-amber-500" />}
          notas={resumo.faltam_no_sefaz}
          campos={['numero', 'serie', 'valor', 'chave_acesso', 'id_local']}
        />
      )}
    </div>
  );
}

function MiniStat({ label, valor }: { label: string; valor: string }) {
  return (
    <div className="border border-line/60 rounded-md p-2">
      <div className="text-[10px] text-muted font-bold uppercase tracking-wider">{label}</div>
      <div className="text-sm font-bold text-ink mt-0.5">{valor}</div>
    </div>
  );
}

function TabelaDiv({
  titulo, descricao, icon, notas, campos,
}: {
  titulo: string;
  descricao: string;
  icon: React.ReactNode;
  notas: NotaDivergente[];
  campos: Array<keyof NotaDivergente>;
}) {
  return (
    <div className="mt-3">
      <div className="flex items-center gap-2 mb-1">
        {icon}
        <h4 className="text-sm font-bold text-ink">{titulo} <span className="text-muted font-semibold">({notas.length})</span></h4>
      </div>
      <p className="text-xs text-muted font-semibold mb-2">{descricao}</p>
      <div className="overflow-x-auto border border-line rounded-md">
        <table className="w-full text-xs">
          <thead className="bg-bg">
            <tr>
              {campos.map(c => (
                <th key={c as string} className="text-left px-2 py-1.5 font-bold uppercase tracking-wider text-muted">
                  {c as string}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {notas.slice(0, 50).map((n, i) => (
              <tr key={i} className="border-t border-line/60">
                {campos.map(c => {
                  const v = n[c];
                  return (
                    <td key={c as string} className="px-2 py-1.5 font-semibold text-ink">
                      {c === 'valor' && typeof v === 'number' ? `R$ ${fmtBR(v)}` :
                       c === 'data_emissao' && typeof v === 'string' ? fmtDataISO(v) :
                       c === 'chave_acesso' && typeof v === 'string' ? <code className="text-[10px]">{v}</code> :
                       v === null || v === undefined ? '—' : String(v)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {notas.length > 50 && (
          <div className="bg-bg px-2 py-1 text-xs text-muted font-semibold text-center">
            ... e mais {notas.length - 50} notas. Exporte CSV pra ver todas.
          </div>
        )}
      </div>
    </div>
  );
}
