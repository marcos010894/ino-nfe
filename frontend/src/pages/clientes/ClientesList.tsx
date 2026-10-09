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
import { formatCNPJ, formatCPF, formatTelefone } from '../../lib/formatters';

interface Contato {
  numero?: string;
  email?: string;
  principal?: boolean;
}

interface Cliente {
  id: number;
  tipo_pessoa: 'pf' | 'pj';
  documento: string;
  nome: string;
  nome_fantasia?: string | null;
  inscricao_estadual?: string | null;
  situacao: 'ativo' | 'inativo';
  telefones?: Contato[];
  emails?: Contato[];
}

interface Empresa {
  id: number;
  razao_social: string;
  nome_fantasia: string;
}

type SortField = 'documento' | 'nome' | 'inscricao_estadual' | 'telefone' | 'situacao';
type SortOrder = 'asc' | 'desc';

export default function ClientesList() {
  const navigate = useNavigate();
  const [empresas, setEmpresas] = useState<Empresa[]>([]);
  const [empresaId, setEmpresaId] = useState<number | null>(null);
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [loading, setLoading] = useState(true);
  const [busca, setBusca] = useState('');
  const [sortField, setSortField] = useState<SortField>('nome');
  const [sortOrder, setSortOrder] = useState<SortOrder>('asc');
  const [kebabAberto, setKebabAberto] = useState<number | null>(null);
  const [kebabPos, setKebabPos] = useState<{ top: number; right: number } | null>(null);
  const [confirmDesativar, setConfirmDesativar] = useState<Cliente | null>(null);
  const [confirmExcluir, setConfirmExcluir] = useState<Cliente | null>(null);
  const [comoFuncionaAberto, setComoFuncionaAberto] = useState(false);
  const kebabRef = useRef<HTMLDivElement | null>(null);

  // Fecha kebab ao clicar fora
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (kebabRef.current && !kebabRef.current.contains(e.target as Node)) {
        setKebabAberto(null);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  // Fecha kebab se a janela rolar ou redimensionar (posição ficaria errada)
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

  function abrirKebab(e: React.MouseEvent<HTMLButtonElement>, clienteId: number) {
    if (kebabAberto === clienteId) {
      setKebabAberto(null);
      return;
    }
    const r = e.currentTarget.getBoundingClientRect();
    // Dropdown ancorado abaixo e à direita do botão. right-based pra encostar
    // na borda direita do botão (igual ao desenho antigo).
    setKebabPos({ top: r.bottom + 4, right: window.innerWidth - r.right });
    setKebabAberto(clienteId);
  }

  useEffect(() => {
    carregarEmpresas();
  }, []);

  useEffect(() => {
    if (empresaId !== null) carregarClientes(empresaId);
  }, [empresaId]);

  async function carregarEmpresas() {
    try {
      const res = await api.get('/empresas/');
      setEmpresas(res.data);
      if (res.data.length > 0) {
        setEmpresaId(res.data[0].id);
      } else {
        setLoading(false);
      }
    } catch (err) {
      console.error('erro empresas', err);
      setLoading(false);
    }
  }

  async function carregarClientes(eid: number) {
    setLoading(true);
    try {
      const res = await api.get(`/empresas/${eid}/clientes`);
      setClientes(res.data);
    } catch (err) {
      console.error('erro clientes', err);
    } finally {
      setLoading(false);
    }
  }

  function telefonePrincipal(c: Cliente): { principal: string; extras: number } {
    const lista = c.telefones || [];
    if (lista.length === 0) return { principal: '', extras: 0 };
    const princ = lista.find(t => t.principal) || lista[0];
    return { principal: princ.numero || '', extras: Math.max(0, lista.length - 1) };
  }

  const filtradosOrdenados = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    const termoDigits = busca.replace(/\D/g, '');
    const filtrado = clientes.filter(c => {
      if (!termo) return true;
      if (c.nome?.toLowerCase().includes(termo)) return true;
      if (c.nome_fantasia?.toLowerCase().includes(termo)) return true;
      if (termoDigits && c.documento?.includes(termoDigits)) return true;
      const tels = (c.telefones || []).map(t => t.numero || '').join(' ');
      if (termoDigits && tels.replace(/\D/g, '').includes(termoDigits)) return true;
      return false;
    });

    const dir = sortOrder === 'asc' ? 1 : -1;
    filtrado.sort((a, b) => {
      let va = '';
      let vb = '';
      switch (sortField) {
        case 'documento':
          va = a.documento;
          vb = b.documento;
          break;
        case 'nome':
          va = a.nome;
          vb = b.nome;
          break;
        case 'inscricao_estadual':
          va = a.inscricao_estadual || '';
          vb = b.inscricao_estadual || '';
          break;
        case 'telefone':
          va = telefonePrincipal(a).principal;
          vb = telefonePrincipal(b).principal;
          break;
        case 'situacao':
          va = a.situacao;
          vb = b.situacao;
          break;
      }
      return va.localeCompare(vb, 'pt-BR') * dir;
    });
    return filtrado;
  }, [clientes, busca, sortField, sortOrder]);

  function toggleSort(field: SortField) {
    if (sortField === field) {
      setSortOrder(o => (o === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortOrder('asc');
    }
  }

  async function alterarStatus(c: Cliente, novoStatus: 'ativo' | 'inativo') {
    if (empresaId === null) return;
    try {
      await api.patch(`/empresas/${empresaId}/clientes/${c.id}/status`, {
        situacao: novoStatus,
      });
      setClientes(prev => prev.map(x => (x.id === c.id ? { ...x, situacao: novoStatus } : x)));
      setConfirmDesativar(null);
      setKebabAberto(null);
    } catch (err) {
      console.error('erro status', err);
      alert('Não deu pra mudar o status. Tenta de novo.');
    }
  }

  async function excluir(c: Cliente) {
    if (empresaId === null) return;
    try {
      await api.delete(`/empresas/${empresaId}/clientes/${c.id}`);
      setClientes(prev => prev.filter(x => x.id !== c.id));
      setConfirmExcluir(null);
      setKebabAberto(null);
    } catch (err) {
      console.error('erro excluir', err);
      alert('Não deu pra excluir. Tenta de novo.');
    }
  }

  function formatDoc(c: Cliente): string {
    return c.tipo_pessoa === 'pj' ? formatCNPJ(c.documento) : formatCPF(c.documento);
  }

  if (loading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center text-muted font-bold">
        Carregando clientes…
      </div>
    );
  }

  const semEmpresa = empresas.length === 0;

  return (
    <div className="max-w-6xl mx-auto">
      {/* Header */}
      <div className="flex items-start justify-between gap-4 mb-6">
        <div>
          <h1 className="text-4xl font-extrabold text-ink tracking-tight">Clientes</h1>
          <p className="text-muted mt-1">Quem recebe as suas notas. Clique num cliente para editar.</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => setComoFuncionaAberto(a => !a)}
            className="flex items-center gap-2 px-4 py-2.5 rounded-full border border-i9-tint bg-card text-i9 font-bold text-sm hover:bg-i9-tint transition-colors"
          >
            <HelpCircle size={16} /> Dúvidas
          </button>
          <Link
            to="/clientes/novo"
            className="flex items-center gap-2 px-4 py-2.5 rounded-lg bg-i9 text-white font-bold text-sm hover:bg-i9-dark transition-colors"
          >
            <Plus size={16} /> Novo cliente
          </Link>
        </div>
      </div>

      {semEmpresa && (
        <div className="bg-warn-tint border border-warn/30 text-warn px-4 py-3 rounded-lg mb-4 text-sm font-semibold">
          Você ainda não tem empresa cadastrada. Crie uma empresa primeiro em “Empresas”.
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
              placeholder="Buscar por nome, CPF/CNPJ ou telefone"
              className="w-full bg-field border border-line rounded-lg pl-11 pr-4 py-3 text-sm font-semibold text-ink placeholder:text-muted focus:border-i9 focus:ring-2 focus:ring-i9-tint outline-none"
            />
          </div>
        </div>

        {/* Tabela */}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-field/50 border-b border-line text-xs uppercase tracking-wide text-muted">
              <tr>
                <ThSort label="CNPJ / CPF" active={sortField === 'documento'} order={sortOrder} onClick={() => toggleSort('documento')} />
                <ThSort label="Razão social / Nome" active={sortField === 'nome'} order={sortOrder} onClick={() => toggleSort('nome')} />
                <ThSort label="Inscrição estadual" active={sortField === 'inscricao_estadual'} order={sortOrder} onClick={() => toggleSort('inscricao_estadual')} />
                <ThSort label="Telefone" active={sortField === 'telefone'} order={sortOrder} onClick={() => toggleSort('telefone')} />
                <ThSort label="Status" active={sortField === 'situacao'} order={sortOrder} onClick={() => toggleSort('situacao')} />
                <th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {filtradosOrdenados.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-6 py-10 text-center text-muted font-semibold">
                    {busca ? 'Nenhum cliente encontrado pra essa busca.' : 'Nenhum cliente ainda. Clique em “+ Novo cliente”.'}
                  </td>
                </tr>
              )}
              {filtradosOrdenados.map(c => {
                const tel = telefonePrincipal(c);
                return (
                  <tr
                    key={c.id}
                    className="border-b border-line/60 hover:bg-i9-tint/40 transition-colors cursor-pointer"
                    onClick={() => navigate(`/clientes/${c.id}`)}
                  >
                    <td className="px-6 py-4 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-ink">{formatDoc(c)}</span>
                        {c.tipo_pessoa === 'pj' ? (
                          <span className="text-[10px] font-black px-2 py-0.5 rounded bg-purple-100 text-purple-700">PJ</span>
                        ) : (
                          <span className="text-[10px] font-black px-2 py-0.5 rounded bg-blue-100 text-blue-700">PF</span>
                        )}
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <div className="font-bold text-ink">{c.nome}</div>
                      {c.nome_fantasia && c.nome_fantasia !== c.nome && (
                        <div className="text-xs text-muted">{c.nome_fantasia}</div>
                      )}
                    </td>
                    <td className="px-6 py-4 text-ink">
                      {c.inscricao_estadual ? c.inscricao_estadual : <span className="text-muted">—</span>}
                    </td>
                    <td className="px-6 py-4 text-ink whitespace-nowrap">
                      {tel.principal ? (
                        <span>
                          {formatTelefone(tel.principal)}
                          {tel.extras > 0 && <span className="text-xs text-muted ml-1">+{tel.extras}</span>}
                        </span>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                    <td className="px-6 py-4">
                      {c.situacao === 'ativo' ? (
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
                        onClick={e => abrirKebab(e, c.id)}
                        className="p-2 rounded-lg hover:bg-line-soft text-muted hover:text-ink"
                        title="Mais ações"
                      >
                        <MoreVertical size={16} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Rodapé */}
        <div className="px-6 py-3 flex items-center justify-between text-xs text-muted border-t border-line">
          <span>
            {filtradosOrdenados.length} de {clientes.length} clientes
          </span>
          <span>Inativo: o cliente fica guardado, mas não aparece na hora de emitir.</span>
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
              <li><strong>Comece pelo CPF ou CNPJ.</strong> 11 números é pessoa física; 14, empresa. A máscara se ajusta sozinha.</li>
              <li><strong>CNPJ busca os dados na Receita</strong> e marca em verde o que preencheu. Confira e ajuste se precisar.</li>
              <li><strong>O CEP preenche o endereço.</strong> Se não achar, digite à mão.</li>
              <li><strong>Contribuinte de ICMS:</strong> na dúvida, pergunte ao contador do cliente. Contribuinte precisa da inscrição estadual.</li>
              <li><strong>Inativo</strong> não apaga o cliente: ele só deixa de aparecer na hora de emitir.</li>
            </ul>
          </div>
        )}
      </div>

      {/* Kebab dropdown — fixed pra não ser cortado pelo overflow-hidden do card */}
      {kebabAberto !== null && kebabPos && (() => {
        const c = filtradosOrdenados.find(x => x.id === kebabAberto);
        if (!c) return null;
        return (
          <div
            ref={kebabRef}
            style={{ top: kebabPos.top, right: kebabPos.right }}
            className="fixed z-50 min-w-[180px] bg-card border border-line rounded-lg shadow-lg py-1"
          >
            <button
              onClick={() => { setKebabAberto(null); navigate(`/clientes/${c.id}`); }}
              className="w-full flex items-center gap-2 px-4 py-2 text-sm text-ink hover:bg-i9-tint font-semibold"
            >
              <Pencil size={14} /> Editar
            </button>
            {c.situacao === 'ativo' ? (
              <button
                onClick={() => { setConfirmDesativar(c); setKebabAberto(null); }}
                className="w-full flex items-center gap-2 px-4 py-2 text-sm text-ink hover:bg-warn-tint font-semibold"
              >
                <Power size={14} /> Desativar
              </button>
            ) : (
              <button
                onClick={() => alterarStatus(c, 'ativo')}
                className="w-full flex items-center gap-2 px-4 py-2 text-sm text-ink hover:bg-ok-tint font-semibold"
              >
                <Power size={14} /> Ativar
              </button>
            )}
            <button
              onClick={() => { setConfirmExcluir(c); setKebabAberto(null); }}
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
          titulo="Desativar cliente?"
          mensagem={`“${confirmDesativar.nome}” some da hora de emitir, mas fica guardado. Dá pra reativar depois.`}
          botao="Desativar"
          cor="warn"
          onCancelar={() => setConfirmDesativar(null)}
          onConfirmar={() => alterarStatus(confirmDesativar, 'inativo')}
        />
      )}

      {/* Confirm excluir */}
      {confirmExcluir && (
        <ConfirmModal
          titulo="Excluir cliente?"
          mensagem={`“${confirmExcluir.nome}” vai sumir pra sempre. Essa ação não dá pra desfazer. Prefere só desativar?`}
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
