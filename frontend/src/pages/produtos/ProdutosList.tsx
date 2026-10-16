import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Search,
  Plus,
  HelpCircle,
  ArrowUpDown,
  MoreVertical,
  Pencil,
  Power,
  Trash2,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import api from '../../lib/api';
import { formatarReais } from './moeda';

interface Produto {
  id: number;
  ean?: string | null;
  codigo: string;
  ncm_codigo?: string | null;
  regra_fiscal_id?: number | null;
  nome: string;
  custo?: number | null;
  venda: number;
  ativo: boolean;
  criado_em?: string | null;
}

interface Empresa {
  id: number;
  razao_social: string;
  nome_fantasia: string;
}

type SortField = 'codigo' | 'nome' | 'ean' | 'venda' | 'ativo';
type SortOrder = 'asc' | 'desc';

export default function ProdutosList() {
  const navigate = useNavigate();
  const [empresas, setEmpresas] = useState<Empresa[]>([]);
  const [empresaId, setEmpresaId] = useState<number | null>(null);
  const [produtos, setProdutos] = useState<Produto[]>([]);
  const [loading, setLoading] = useState(true);
  const [busca, setBusca] = useState('');
  const [sortField, setSortField] = useState<SortField>('codigo');
  const [sortOrder, setSortOrder] = useState<SortOrder>('asc');
  const [kebabAberto, setKebabAberto] = useState<number | null>(null);
  const [kebabPos, setKebabPos] = useState<{ top: number; right: number } | null>(null);
  const [confirmDesativar, setConfirmDesativar] = useState<Produto | null>(null);
  const [confirmExcluir, setConfirmExcluir] = useState<Produto | null>(null);
  const [comoFuncionaAberto, setComoFuncionaAberto] = useState(false);
  const kebabRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (kebabRef.current && !kebabRef.current.contains(e.target as Node)) {
        setKebabAberto(null);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  useEffect(() => {
    if (kebabAberto === null) return;
    const close = () => setKebabAberto(null);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [kebabAberto]);

  function abrirKebab(e: React.MouseEvent<HTMLButtonElement>, produtoId: number) {
    if (kebabAberto === produtoId) {
      setKebabAberto(null);
      return;
    }
    const r = e.currentTarget.getBoundingClientRect();
    setKebabPos({ top: r.bottom + 4, right: window.innerWidth - r.right });
    setKebabAberto(produtoId);
  }

  useEffect(() => {
    carregarEmpresas();
  }, []);

  useEffect(() => {
    if (empresaId !== null) {
      localStorage.setItem('produtos_empresa_id', String(empresaId));
      carregarProdutos(empresaId);
    }
  }, [empresaId]);

  async function carregarEmpresas() {
    try {
      const res = await api.get('/empresas/');
      const lista = Array.isArray(res.data) ? res.data : [];
      setEmpresas(lista);
      if (lista.length === 0) {
        setLoading(false);
        return;
      }
      const ultima = Number(localStorage.getItem('produtos_empresa_id') || 0);
      const match = ultima && lista.find((e: Empresa) => e.id === ultima);
      setEmpresaId(match ? ultima : lista[0].id);
    } catch (err) {
      console.error('erro empresas', err);
      setLoading(false);
    }
  }

  async function carregarProdutos(eid: number) {
    setLoading(true);
    try {
      const res = await api.get(`/empresas/${eid}/produtos`);
      setProdutos(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      console.error('erro produtos', err);
      setProdutos([]);
    } finally {
      setLoading(false);
    }
  }

  const filtradosOrdenados = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    const termoDigits = busca.replace(/\D/g, '');
    const filtrado = produtos.filter(p => {
      if (!termo) return true;
      if (p.nome?.toLowerCase().includes(termo)) return true;
      if (p.codigo?.toLowerCase().includes(termo)) return true;
      if (termoDigits && p.ean?.includes(termoDigits)) return true;
      if (termoDigits && p.ncm_codigo?.includes(termoDigits)) return true;
      return false;
    });

    const dir = sortOrder === 'asc' ? 1 : -1;
    filtrado.sort((a, b) => {
      let va: string | number = '';
      let vb: string | number = '';
      switch (sortField) {
        case 'codigo':
          va = a.codigo;
          vb = b.codigo;
          break;
        case 'nome':
          va = a.nome;
          vb = b.nome;
          break;
        case 'ean':
          va = a.ean || '';
          vb = b.ean || '';
          break;
        case 'venda':
          va = a.venda;
          vb = b.venda;
          return (va - vb) * dir;
        case 'ativo':
          va = a.ativo ? '1' : '0';
          vb = b.ativo ? '1' : '0';
          break;
      }
      return String(va).localeCompare(String(vb), 'pt-BR') * dir;
    });
    return filtrado;
  }, [produtos, busca, sortField, sortOrder]);

  function toggleSort(field: SortField) {
    if (sortField === field) {
      setSortOrder(o => (o === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortOrder('asc');
    }
  }

  async function alterarStatus(p: Produto, novoAtivo: boolean) {
    if (empresaId === null) return;
    try {
      await api.patch(`/empresas/${empresaId}/produtos/${p.id}/status`, { ativo: novoAtivo });
      setProdutos(prev => prev.map(x => (x.id === p.id ? { ...x, ativo: novoAtivo } : x)));
      setConfirmDesativar(null);
      setKebabAberto(null);
    } catch (err) {
      console.error('erro status', err);
      alert('Não deu pra mudar o status. Tenta de novo.');
    }
  }

  async function excluir(p: Produto) {
    if (empresaId === null) return;
    try {
      await api.delete(`/empresas/${empresaId}/produtos/${p.id}`);
      setProdutos(prev => prev.filter(x => x.id !== p.id));
      setConfirmExcluir(null);
      setKebabAberto(null);
    } catch (err) {
      console.error('erro excluir', err);
      alert('Não deu pra excluir. Tenta de novo.');
    }
  }

  function fmtNcm(c?: string | null): string {
    if (!c) return '';
    const s = c.replace(/\D/g, '');
    if (s.length !== 8) return s;
    return `${s.slice(0, 4)}.${s.slice(4, 6)}.${s.slice(6)}`;
  }

  if (loading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center text-muted font-bold">
        Carregando produtos…
      </div>
    );
  }

  const semEmpresa = empresas.length === 0;

  return (
    <div className="max-w-6xl mx-auto">
      {/* Header */}
      <div className="flex items-start justify-between gap-4 mb-6">
        <div>
          <h1 className="text-4xl font-extrabold text-ink tracking-tight">Produtos</h1>
          <p className="text-muted mt-1">O que você vende. Clique num produto para editar.</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => setComoFuncionaAberto(a => !a)}
            className="flex items-center gap-2 px-4 py-2.5 rounded-full border border-i9-tint bg-card text-i9 font-bold text-sm hover:bg-i9-tint transition-colors"
          >
            <HelpCircle size={16} /> Dúvidas
          </button>
          <Link
            to="/produtos/novo"
            className="flex items-center gap-2 px-4 py-2.5 rounded-lg bg-i9 text-white font-bold text-sm hover:bg-i9-dark transition-colors"
          >
            <Plus size={16} /> Novo produto
          </Link>
        </div>
      </div>

      {semEmpresa && (
        <div className="bg-warn-tint border border-warn/30 text-warn px-4 py-3 rounded-lg mb-4 text-sm font-semibold">
          Você ainda não tem empresa cadastrada. Crie uma empresa primeiro em "Empresas".
        </div>
      )}

      {empresas.length > 1 && (
        <div className="mb-4 flex items-center gap-2 text-sm">
          <label className="text-muted font-semibold">Empresa:</label>
          <select
            value={empresaId ?? ''}
            onChange={e => setEmpresaId(Number(e.target.value))}
            className="bg-card border border-line rounded-lg px-3 py-2 font-semibold text-ink"
          >
            {empresas.map(e => (
              <option key={e.id} value={e.id}>
                {e.nome_fantasia || e.razao_social}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Card da tabela */}
      <div className="bg-card border border-line rounded-xl overflow-hidden">
        {/* Busca */}
        <div className="p-4 border-b border-line">
          <div className="relative">
            <Search size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-muted" />
            <input
              value={busca}
              onChange={e => setBusca(e.target.value)}
              placeholder="Buscar por nome, código, EAN ou NCM"
              className="w-full bg-field border border-line rounded-lg pl-11 pr-4 py-3 text-sm font-semibold text-ink placeholder:text-muted focus:border-i9 focus:ring-2 focus:ring-i9-tint outline-none"
            />
          </div>
        </div>

        {/* Tabela */}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-field/50 border-b border-line text-xs uppercase tracking-wide text-muted">
              <tr>
                <ThSort label="Código" active={sortField === 'codigo'} order={sortOrder} onClick={() => toggleSort('codigo')} />
                <ThSort label="Nome" active={sortField === 'nome'} order={sortOrder} onClick={() => toggleSort('nome')} />
                <ThSort label="EAN" active={sortField === 'ean'} order={sortOrder} onClick={() => toggleSort('ean')} />
                <th className="px-6 py-3 text-left font-bold text-muted">NCM</th>
                <ThSort label="Venda" active={sortField === 'venda'} order={sortOrder} onClick={() => toggleSort('venda')} />
                <ThSort label="Status" active={sortField === 'ativo'} order={sortOrder} onClick={() => toggleSort('ativo')} />
                <th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {filtradosOrdenados.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-6 py-10 text-center text-muted font-semibold">
                    {busca ? 'Nenhum produto encontrado pra essa busca.' : 'Nenhum produto ainda. Clique em "+ Novo produto".'}
                  </td>
                </tr>
              )}
              {filtradosOrdenados.map(p => (
                <tr
                  key={p.id}
                  className="border-b border-line/60 hover:bg-i9-tint/40 transition-colors cursor-pointer"
                  onClick={() => navigate(`/produtos/novo?id=${p.id}`)}
                >
                  <td className="px-6 py-4 whitespace-nowrap">
                    <span className="font-mono font-bold text-ink">{p.codigo}</span>
                  </td>
                  <td className="px-6 py-4">
                    <div className="font-bold text-ink">{p.nome}</div>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    {p.ean ? (
                      <span className="font-mono text-ink">{p.ean}</span>
                    ) : (
                      <span className="text-muted">—</span>
                    )}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    {p.ncm_codigo ? (
                      <span className="font-mono text-ink">{fmtNcm(p.ncm_codigo)}</span>
                    ) : (
                      <span className="text-muted">—</span>
                    )}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <span className="font-mono font-bold text-ink">R$ {formatarReais(p.venda)}</span>
                  </td>
                  <td className="px-6 py-4">
                    {p.ativo ? (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-ok-tint text-ok text-xs font-bold">
                        <span className="w-1.5 h-1.5 rounded-full bg-ok" /> Ativo
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-gray-100 text-gray-500 text-xs font-bold">
                        Inativo
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-4" onClick={e => e.stopPropagation()}>
                    <button
                      onClick={e => abrirKebab(e, p.id)}
                      className="p-2 rounded-lg hover:bg-line-soft text-muted hover:text-ink"
                      title="Mais ações"
                    >
                      <MoreVertical size={16} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Rodapé */}
        <div className="px-6 py-3 flex items-center justify-between text-xs text-muted border-t border-line">
          <span>
            {filtradosOrdenados.length} de {produtos.length} produtos
          </span>
          <span>Inativo: o produto fica guardado, mas não aparece na hora de emitir.</span>
        </div>
      </div>

      {/* Como funciona */}
      <div className="bg-card border border-line rounded-xl mt-4">
        <button
          onClick={() => setComoFuncionaAberto(a => !a)}
          className="w-full flex items-center justify-between px-6 py-4 text-left"
        >
          <div className="flex items-center gap-2">
            <span className="w-7 h-7 rounded-full bg-i9-tint flex items-center justify-center text-i9">
              <HelpCircle size={16} />
            </span>
            <span className="font-bold text-ink">Como funciona</span>
          </div>
          {comoFuncionaAberto ? <ChevronUp size={16} className="text-muted" /> : <ChevronDown size={16} className="text-muted" />}
        </button>
        {comoFuncionaAberto && (
          <div className="px-6 pb-6 pt-0 text-sm text-ink space-y-2">
            <ul className="list-disc pl-5 space-y-1.5">
              <li><strong>Bipe o EAN</strong> na pistola em qualquer campo da tela de cadastro — nome e NCM vêm da SEFAZ e do catálogo.</li>
              <li><strong>Código automático:</strong> cada empresa tem o próximo número guardado. Configure o tamanho e tipo em Parâmetros.</li>
              <li><strong>Grupo tributário:</strong> cadastrado nas Regras Fiscais da empresa. O padrão já vem selecionado.</li>
              <li><strong>Inativo</strong> não apaga: o produto só deixa de aparecer na hora de emitir nota.</li>
            </ul>
          </div>
        )}
      </div>

      {/* Kebab dropdown */}
      {kebabAberto !== null && kebabPos && (() => {
        const p = filtradosOrdenados.find(x => x.id === kebabAberto);
        if (!p) return null;
        return (
          <div
            ref={kebabRef}
            style={{ top: kebabPos.top, right: kebabPos.right }}
            className="fixed z-50 min-w-[180px] bg-card border border-line rounded-lg shadow-lg py-1"
          >
            <button
              onClick={() => { setKebabAberto(null); navigate(`/produtos/novo?id=${p.id}`); }}
              className="w-full flex items-center gap-2 px-4 py-2 text-sm text-ink hover:bg-i9-tint font-semibold"
            >
              <Pencil size={14} /> Editar
            </button>
            {p.ativo ? (
              <button
                onClick={() => { setConfirmDesativar(p); setKebabAberto(null); }}
                className="w-full flex items-center gap-2 px-4 py-2 text-sm text-ink hover:bg-warn-tint font-semibold"
              >
                <Power size={14} /> Desativar
              </button>
            ) : (
              <button
                onClick={() => alterarStatus(p, true)}
                className="w-full flex items-center gap-2 px-4 py-2 text-sm text-ink hover:bg-ok-tint font-semibold"
              >
                <Power size={14} /> Ativar
              </button>
            )}
            <button
              onClick={() => { setConfirmExcluir(p); setKebabAberto(null); }}
              className="w-full flex items-center gap-2 px-4 py-2 text-sm text-red-600 hover:bg-red-50 font-semibold"
            >
              <Trash2 size={14} /> Excluir
            </button>
          </div>
        );
      })()}

      {/* Confirm desativar */}
      {confirmDesativar && (
        <ConfirmModal
          titulo="Desativar produto?"
          mensagem={`"${confirmDesativar.nome}" some da hora de emitir, mas fica guardado. Dá pra reativar depois.`}
          botao="Desativar"
          cor="warn"
          onCancelar={() => setConfirmDesativar(null)}
          onConfirmar={() => alterarStatus(confirmDesativar, false)}
        />
      )}

      {/* Confirm excluir */}
      {confirmExcluir && (
        <ConfirmModal
          titulo="Excluir produto?"
          mensagem={`"${confirmExcluir.nome}" vai sumir pra sempre. Essa ação não dá pra desfazer. Prefere só desativar?`}
          botao="Excluir mesmo assim"
          cor="danger"
          onCancelar={() => setConfirmExcluir(null)}
          onConfirmar={() => excluir(confirmExcluir)}
        />
      )}
    </div>
  );
}

function ThSort({
  label,
  active,
  order,
  onClick,
}: {
  label: string;
  active: boolean;
  order: SortOrder;
  onClick: () => void;
}) {
  return (
    <th
      onClick={onClick}
      className={`px-6 py-3 text-left font-bold cursor-pointer select-none ${active ? 'text-i9' : 'text-muted'}`}
    >
      <span className="inline-flex items-center gap-1">
        {label}
        <ArrowUpDown size={11} className={active ? 'opacity-100' : 'opacity-50'} />
        {active && <span className="text-[9px]">{order === 'asc' ? '▲' : '▼'}</span>}
      </span>
    </th>
  );
}

function ConfirmModal({
  titulo,
  mensagem,
  botao,
  cor,
  onCancelar,
  onConfirmar,
}: {
  titulo: string;
  mensagem: string;
  botao: string;
  cor: 'warn' | 'danger';
  onCancelar: () => void;
  onConfirmar: () => void;
}) {
  const corClasses = cor === 'danger'
    ? 'bg-red-600 hover:bg-red-700 text-white'
    : 'bg-warn hover:bg-warn/90 text-white';
  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-card rounded-xl p-6 max-w-md w-full shadow-xl">
        <h2 className="text-lg font-extrabold text-ink mb-2">{titulo}</h2>
        <p className="text-sm text-muted mb-6">{mensagem}</p>
        <div className="flex justify-end gap-2">
          <button
            onClick={onCancelar}
            className="px-4 py-2 rounded-lg border border-line text-ink font-bold text-sm hover:bg-line-soft"
          >
            Cancelar
          </button>
          <button
            onClick={onConfirmar}
            className={`px-4 py-2 rounded-lg font-bold text-sm ${corClasses}`}
          >
            {botao}
          </button>
        </div>
      </div>
    </div>
  );
}
