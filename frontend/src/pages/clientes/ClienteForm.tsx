import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  HelpCircle,
  Lock,
  Star,
  Trash2,
  Plus,
  CheckCircle2,
  AlertCircle,
  ChevronDown,
  ChevronRight,
  Loader2,
  ChevronUp,
  ArrowUp,
} from 'lucide-react';
import api from '../../lib/api';
import { formatCEP, formatCNPJ, formatCPF, formatTelefone } from '../../lib/formatters';
import {
  somenteDigitos,
  tipoPessoaFromDoc,
  validarCPF,
  validarCNPJ,
} from '../../lib/validators';
import { buscarCep, buscarCnpj } from '../../lib/lookup';

type IndicadorIE = 'nao_contribuinte' | 'nao_contribuinte_com_ie' | 'contribuinte' | 'contribuinte_isento';
type TipoCliente = 'consumidor_final' | 'revenda';
type Situacao = 'ativo' | 'inativo';

interface Contato { numero?: string; email?: string; principal: boolean }

interface FormState {
  documento: string;
  nome: string;
  nome_fantasia: string;
  tipo_cliente: TipoCliente;
  indicador_ie: IndicadorIE;
  inscricao_estadual: string;
  inscricao_municipal: string;
  situacao: Situacao;
  cep: string;
  logradouro: string;
  numero: string;
  complemento: string;
  bairro: string;
  cidade: string;
  uf: string;
  codigo_municipio: string;
  telefones: Contato[];
  emails: Contato[];
  observacoes: string;
}

const UFS = ['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'];

const estadoInicial: FormState = {
  documento: '',
  nome: '',
  nome_fantasia: '',
  tipo_cliente: 'consumidor_final',
  indicador_ie: 'nao_contribuinte',
  inscricao_estadual: '',
  inscricao_municipal: '',
  situacao: 'ativo',
  cep: '',
  logradouro: '',
  numero: '',
  complemento: '',
  bairro: '',
  cidade: '',
  uf: '',
  codigo_municipio: '',
  telefones: [{ numero: '', principal: true }],
  emails: [{ email: '', principal: true }],
  observacoes: '',
};

export default function ClienteForm() {
  const navigate = useNavigate();
  const { id } = useParams();
  const isEdit = !!id;

  const [empresaId, setEmpresaId] = useState<number | null>(null);
  const [form, setForm] = useState<FormState>(estadoInicial);
  const [autofillReceita, setAutofillReceita] = useState<Record<string, boolean>>({});
  const [autofillCep, setAutofillCep] = useState<Record<string, boolean>>({});
  const [buscandoCnpj, setBuscandoCnpj] = useState(false);
  const [buscandoCep, setBuscandoCep] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erroGeral, setErroGeral] = useState<string>('');
  const [maisDadosAberto, setMaisDadosAberto] = useState(false);
  const [observacoesAberto, setObservacoesAberto] = useState(false);
  const [comoFuncionaAberto, setComoFuncionaAberto] = useState(false);
  const [duplicado, setDuplicado] = useState<{ id: number; nome: string } | null>(null);
  const [loadingInicial, setLoadingInicial] = useState(true);
  const [cnpjErro, setCnpjErro] = useState('');
  const docInputRef = useRef<HTMLInputElement | null>(null);

  // ---------- empresa + edit load ----------

  useEffect(() => {
    (async () => {
      try {
        const res = await api.get('/empresas/');
        if (!res.data.length) {
          setErroGeral('Você precisa ter uma empresa cadastrada antes de criar clientes.');
          setLoadingInicial(false);
          return;
        }
        const eid = res.data[0].id;
        setEmpresaId(eid);

        if (isEdit && id) {
          const cli = await api.get(`/empresas/${eid}/clientes/${id}`);
          const d = cli.data;
          setForm({
            documento: d.documento,
            nome: d.nome,
            nome_fantasia: d.nome_fantasia || '',
            tipo_cliente: d.tipo_cliente,
            indicador_ie: d.indicador_ie,
            inscricao_estadual: d.inscricao_estadual || '',
            inscricao_municipal: d.inscricao_municipal || '',
            situacao: d.situacao,
            cep: d.cep || '',
            logradouro: d.logradouro || '',
            numero: d.numero || '',
            complemento: d.complemento || '',
            bairro: d.bairro || '',
            cidade: d.cidade || '',
            uf: d.uf || '',
            codigo_municipio: d.codigo_municipio || '',
            telefones: d.telefones?.length ? d.telefones : [{ numero: '', principal: true }],
            emails: d.emails?.length ? d.emails : [{ email: '', principal: true }],
            observacoes: d.observacoes || '',
          });
          if (d.nome_fantasia || d.inscricao_municipal) setMaisDadosAberto(true);
          if (d.observacoes) setObservacoesAberto(true);
        }
      } catch (err: any) {
        console.error(err);
        setErroGeral('Não deu pra carregar. Tente de novo.');
      } finally {
        setLoadingInicial(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // ---------- derivados ----------

  const docDigits = somenteDigitos(form.documento);
  const tipoPessoa = tipoPessoaFromDoc(docDigits);
  const docValido = tipoPessoa === 'pf' ? validarCPF(docDigits) : tipoPessoa === 'pj' ? validarCNPJ(docDigits) : false;

  const docMascarado = useMemo(() => {
    if (!docDigits) return '';
    if (docDigits.length <= 11) return formatCPF(docDigits);
    return formatCNPJ(docDigits);
  }, [docDigits]);

  const faltando: string[] = [];
  if (!docValido) faltando.push('CPF ou CNPJ válido');
  if (!form.nome.trim()) faltando.push('nome');
  if (!form.cidade.trim() || !form.uf.trim()) faltando.push('cidade e estado');
  const pronto = faltando.length === 0;

  // ---------- handlers ----------

  function setCampo<K extends keyof FormState>(campo: K, valor: FormState[K]) {
    setForm(prev => ({ ...prev, [campo]: valor }));
  }

  function marcarUserInput(campo: string) {
    // Ao editar manualmente, remove badge "da Receita" / "do CEP"
    setAutofillReceita(prev => (prev[campo] ? { ...prev, [campo]: false } : prev));
    setAutofillCep(prev => (prev[campo] ? { ...prev, [campo]: false } : prev));
  }

  async function onDocumentoChange(valor: string) {
    const digits = somenteDigitos(valor).slice(0, 14);
    setForm(prev => ({ ...prev, documento: digits }));
    setCnpjErro('');

    // PF: trava tipo_cliente e indicador_ie
    if (digits.length === 11) {
      setForm(prev => ({
        ...prev,
        documento: digits,
        tipo_cliente: 'consumidor_final',
        indicador_ie: 'nao_contribuinte',
      }));
    }

    // Autofill CNPJ ao completar 14 válidos
    if (digits.length === 14 && validarCNPJ(digits) && !isEdit) {
      await rodarAutofillCnpj(digits);
    }

    // Dedup check
    if ((digits.length === 11 && validarCPF(digits)) || (digits.length === 14 && validarCNPJ(digits))) {
      if (empresaId !== null) {
        try {
          const res = await api.get(`/empresas/${empresaId}/clientes`, { params: { documento: digits } });
          const lista = res.data as Array<{ id: number; nome: string }>;
          const encontrado = lista.find(c => Number((c as any).id) !== Number(id));
          if (encontrado) {
            setDuplicado({ id: encontrado.id, nome: encontrado.nome });
          } else {
            setDuplicado(null);
          }
        } catch {
          setDuplicado(null);
        }
      }
    } else {
      setDuplicado(null);
    }
  }

  async function rodarAutofillCnpj(digits: string) {
    setBuscandoCnpj(true);
    try {
      const dados = await buscarCnpj(digits);
      if (!dados) {
        setCnpjErro('Não deu pra buscar os dados na Receita agora. Preenche à mão.');
        return;
      }
      const novos: Partial<FormState> = {};
      const flags: Record<string, boolean> = {};
      if (dados.razao_social && !form.nome) { novos.nome = dados.razao_social; flags.nome = true; }
      if (dados.nome_fantasia && !form.nome_fantasia) { novos.nome_fantasia = dados.nome_fantasia; flags.nome_fantasia = true; setMaisDadosAberto(true); }
      if (dados.inscricao_municipal && !form.inscricao_municipal) { novos.inscricao_municipal = dados.inscricao_municipal; flags.inscricao_municipal = true; }
      if (dados.cep && !form.cep) { novos.cep = formatCEP(dados.cep); flags.cep = true; }
      if (dados.logradouro && !form.logradouro) { novos.logradouro = dados.logradouro; flags.logradouro = true; }
      if (dados.numero && !form.numero) { novos.numero = dados.numero; flags.numero = true; }
      if (dados.bairro && !form.bairro) { novos.bairro = dados.bairro; flags.bairro = true; }
      if (dados.cidade && !form.cidade) { novos.cidade = dados.cidade; flags.cidade = true; }
      if (dados.uf && !form.uf) { novos.uf = dados.uf; flags.uf = true; }
      if (dados.codigo_municipio && !form.codigo_municipio) { novos.codigo_municipio = dados.codigo_municipio; }
      if (dados.telefone && (!form.telefones[0]?.numero)) {
        novos.telefones = [{ numero: dados.telefone, principal: true }];
      }
      if (dados.email && (!form.emails[0]?.email)) {
        novos.emails = [{ email: dados.email, principal: true }];
      }
      setForm(prev => ({ ...prev, ...novos }));
      setAutofillReceita(prev => ({ ...prev, ...flags }));
    } finally {
      setBuscandoCnpj(false);
    }
  }

  async function onCepChange(valor: string) {
    const mascara = formatCEP(valor);
    setCampo('cep', mascara);
    marcarUserInput('cep');
    const digits = somenteDigitos(mascara);
    if (digits.length === 8) {
      setBuscandoCep(true);
      try {
        const dados = await buscarCep(digits);
        if (!dados) return;
        // Comportamento esperado: CEP SEMPRE sobrescreve logradouro/bairro/cidade/UF/
        // código IBGE. Vem antes do número e complemento (que o usuário digita à mão
        // e nunca saem do CEP). Se o CEP devolver vazio em algum campo, mantém o
        // que já tinha pra não apagar edição manual intencional.
        const flags: Record<string, boolean> = {};
        setForm(prev => {
          const next = { ...prev };
          if (dados.logradouro) { next.logradouro = dados.logradouro; flags.logradouro = true; }
          if (dados.bairro) { next.bairro = dados.bairro; flags.bairro = true; }
          if (dados.cidade) { next.cidade = dados.cidade; flags.cidade = true; }
          if (dados.uf) { next.uf = dados.uf; flags.uf = true; }
          if (dados.codigo_municipio) { next.codigo_municipio = dados.codigo_municipio; }
          return next;
        });
        setAutofillCep(prev => ({ ...prev, ...flags }));
      } finally {
        setBuscandoCep(false);
      }
    }
  }

  // ---------- contatos ----------

  function alterarTelefone(idx: number, valor: string) {
    setForm(prev => {
      const copy = [...prev.telefones];
      copy[idx] = { ...copy[idx], numero: formatTelefone(valor) };
      return { ...prev, telefones: copy };
    });
  }
  function marcarPrincipalTelefone(idx: number) {
    setForm(prev => ({
      ...prev,
      telefones: prev.telefones.map((t, i) => ({ ...t, principal: i === idx })),
    }));
  }
  function removerTelefone(idx: number) {
    setForm(prev => {
      const copy = prev.telefones.filter((_, i) => i !== idx);
      if (copy.length === 0) copy.push({ numero: '', principal: true });
      if (!copy.some(t => t.principal)) copy[0].principal = true;
      return { ...prev, telefones: copy };
    });
  }
  function adicionarTelefone() {
    setForm(prev => ({ ...prev, telefones: [...prev.telefones, { numero: '', principal: false }] }));
  }

  function alterarEmail(idx: number, valor: string) {
    setForm(prev => {
      const copy = [...prev.emails];
      copy[idx] = { ...copy[idx], email: valor };
      return { ...prev, emails: copy };
    });
  }
  function marcarPrincipalEmail(idx: number) {
    setForm(prev => ({
      ...prev,
      emails: prev.emails.map((e, i) => ({ ...e, principal: i === idx })),
    }));
  }
  function removerEmail(idx: number) {
    setForm(prev => {
      const copy = prev.emails.filter((_, i) => i !== idx);
      if (copy.length === 0) copy.push({ email: '', principal: true });
      if (!copy.some(e => e.principal)) copy[0].principal = true;
      return { ...prev, emails: copy };
    });
  }
  function adicionarEmail() {
    setForm(prev => ({ ...prev, emails: [...prev.emails, { email: '', principal: false }] }));
  }

  // ---------- submit ----------

  async function salvar() {
    if (!pronto || empresaId === null) return;
    setSalvando(true);
    setErroGeral('');

    // Normaliza contatos (remove vazios)
    const tels = form.telefones
      .map(t => ({ numero: somenteDigitos(t.numero || ''), principal: t.principal }))
      .filter(t => t.numero);
    const mails = form.emails
      .map(e => ({ email: (e.email || '').trim(), principal: e.principal }))
      .filter(e => e.email);

    const payload = {
      tipo_pessoa: tipoPessoa,
      documento: docDigits,
      nome: form.nome.trim(),
      nome_fantasia: form.nome_fantasia.trim() || null,
      tipo_cliente: form.tipo_cliente,
      indicador_ie: form.indicador_ie,
      inscricao_estadual: form.inscricao_estadual.trim() || null,
      inscricao_municipal: form.inscricao_municipal.trim() || null,
      situacao: form.situacao,
      cep: somenteDigitos(form.cep) || null,
      logradouro: form.logradouro.trim() || null,
      numero: form.numero.trim() || null,
      complemento: form.complemento.trim() || null,
      bairro: form.bairro.trim() || null,
      cidade: form.cidade.trim() || null,
      uf: form.uf.trim() || null,
      codigo_municipio: form.codigo_municipio.trim() || null,
      telefones: tels,
      emails: mails,
      observacoes: form.observacoes.trim() || null,
    };

    try {
      if (isEdit) {
        await api.put(`/empresas/${empresaId}/clientes/${id}`, payload);
      } else {
        await api.post(`/empresas/${empresaId}/clientes`, payload);
      }
      navigate('/clientes');
    } catch (err: any) {
      console.error(err);
      const detail = err?.response?.data?.detail;
      if (typeof detail === 'string') setErroGeral(detail);
      else if (detail?.mensagem) setErroGeral(detail.mensagem);
      else setErroGeral('Não deu pra salvar. Confere os campos e tenta de novo.');
    } finally {
      setSalvando(false);
    }
  }

  // ---------- UI ----------

  function badgeAutofill(campo: string): React.ReactElement | null {
    if (autofillReceita[campo]) {
      return <span className="text-[10px] font-bold text-ok bg-ok-tint px-1.5 py-0.5 rounded">da Receita</span>;
    }
    if (autofillCep[campo]) {
      return <span className="text-[10px] font-bold text-ok bg-ok-tint px-1.5 py-0.5 rounded">do CEP</span>;
    }
    return null;
  }

  function classeAutofill(campo: string): string {
    return (autofillReceita[campo] || autofillCep[campo])
      ? 'bg-green-50 border-green-300'
      : 'bg-field border-line';
  }

  function voltarAoPrimeiroFalt() {
    docInputRef.current?.focus();
    docInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  if (loadingInicial) {
    return <div className="min-h-[60vh] flex items-center justify-center text-muted font-bold">Carregando…</div>;
  }

  return (
    <div className="max-w-5xl mx-auto">
      {/* Breadcrumb + título */}
      <div className="mb-4">
        <Link to="/clientes" className="inline-flex items-center gap-1 text-i9 font-bold text-sm hover:text-i9-dark">
          <ArrowLeft size={14} /> Clientes
        </Link>
      </div>
      <div className="flex items-start justify-between mb-6">
        <div>
          <h1 className="text-4xl font-extrabold text-ink tracking-tight">
            {isEdit ? 'Editar cliente' : 'Novo cliente'}
          </h1>
          <p className="text-muted mt-1">Comece pelo CPF ou CNPJ: o resto se ajusta sozinho.</p>
        </div>
        <button
          onClick={() => setComoFuncionaAberto(a => !a)}
          className="flex items-center gap-2 px-4 py-2.5 rounded-full border border-i9-tint bg-card text-i9 font-bold text-sm hover:bg-i9-tint"
        >
          <HelpCircle size={16} /> Dúvidas
        </button>
      </div>

      {erroGeral && (
        <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg mb-4 text-sm font-semibold flex items-center gap-2">
          <AlertCircle size={16} /> {erroGeral}
        </div>
      )}

      {/* Seção 1 */}
      <section className="bg-card border border-line rounded-xl p-6 mb-4">
        <div className="flex items-center gap-3 mb-4">
          <span className="w-7 h-7 rounded-full bg-i9-tint text-i9 font-black flex items-center justify-center text-sm">1</span>
          <h2 className="text-lg font-extrabold text-ink">Quem é o cliente</h2>
        </div>

        {/* CPF / CNPJ */}
        <div>
          <div>
            <div className="flex items-end justify-between mb-1.5">
              <label className="text-sm font-bold text-ink">CPF ou CNPJ</label>
              <span className="text-xs text-muted">só os números, a máscara se ajusta</span>
            </div>
            <div className="relative">
              <input
                ref={docInputRef}
                value={docMascarado}
                onChange={e => onDocumentoChange(e.target.value)}
                placeholder="Digite o CPF ou o CNPJ"
                className="w-full bg-field border border-line rounded-lg px-4 py-4 text-xl font-mono font-bold tracking-wide focus:border-i9 focus:ring-2 focus:ring-i9-tint outline-none"
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold px-2.5 py-1 rounded-full">
                {tipoPessoa === 'pf' && <span className="bg-blue-100 text-blue-700 px-2.5 py-1 rounded-full">Pessoa física</span>}
                {tipoPessoa === 'pj' && <span className="bg-purple-100 text-purple-700 px-2.5 py-1 rounded-full">Empresa</span>}
                {tipoPessoa === null && <span className="text-muted">—</span>}
                {buscandoCnpj && <Loader2 size={14} className="inline ml-2 animate-spin text-muted" />}
              </span>
            </div>
            <div className="mt-1.5 text-xs">
              {!docDigits && <span className="text-muted">11 números = pessoa física · 14 números = empresa</span>}
              {docDigits && !docValido && docDigits.length >= 11 && <span className="text-red-600">✗ {tipoPessoa === 'pf' ? 'CPF' : 'CNPJ'} inválido</span>}
              {docValido && tipoPessoa === 'pf' && <span className="text-ok">✓ CPF válido</span>}
              {docValido && tipoPessoa === 'pj' && (
                <div className="space-y-0.5">
                  <div className="text-ok">✓ CNPJ válido</div>
                  {Object.keys(autofillReceita).length > 0 && (
                    <div className="text-ok">✓ Dados da Receita preenchidos (em verde). Confira; a inscrição estadual você informa abaixo.</div>
                  )}
                  {cnpjErro && <div className="text-warn">⚠ {cnpjErro}</div>}
                </div>
              )}
            </div>
            {duplicado && (
              <div className="mt-3 bg-warn-tint border border-warn/30 text-ink px-3 py-2 rounded-lg text-sm font-semibold flex items-center justify-between gap-2">
                <span><strong className="text-warn">Já cadastrado:</strong> {duplicado.nome}.</span>
                <Link
                  to={`/clientes/${duplicado.id}`}
                  className="px-3 py-1 rounded-lg bg-card border border-line text-ink text-xs font-bold hover:bg-line-soft"
                >
                  Abrir cadastro
                </Link>
              </div>
            )}
          </div>

        </div>

        {/* Nome / Razão social */}
        <div className="mt-6">
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-sm font-bold text-ink">{tipoPessoa === 'pj' ? 'Razão social' : 'Nome'}</label>
            {badgeAutofill('nome')}
          </div>
          <input
            value={form.nome}
            onChange={e => { setCampo('nome', e.target.value); marcarUserInput('nome'); }}
            placeholder={tipoPessoa === 'pj' ? 'Razão social da empresa' : 'Nome completo'}
            className={`w-full border rounded-lg px-4 py-3 text-base font-semibold focus:border-i9 focus:ring-2 focus:ring-i9-tint outline-none ${classeAutofill('nome')}`}
          />
        </div>

        {/* Tipo cliente + ICMS */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mt-6">
          <div>
            <label className="block text-sm font-bold text-ink mb-1.5">Tipo de cliente</label>
            <div className="grid grid-cols-2 gap-0 bg-field rounded-lg p-1 border border-line">
              <button
                type="button"
                disabled={tipoPessoa === 'pf'}
                onClick={() => setCampo('tipo_cliente', 'consumidor_final')}
                className={`py-2.5 rounded-md font-bold text-sm transition-colors ${form.tipo_cliente === 'consumidor_final' ? 'bg-i9 text-white shadow' : 'text-muted hover:text-ink'}`}
              >
                Consumidor final
              </button>
              <button
                type="button"
                disabled={tipoPessoa === 'pf'}
                onClick={() => setCampo('tipo_cliente', 'revenda')}
                className={`py-2.5 rounded-md font-bold text-sm transition-colors ${form.tipo_cliente === 'revenda' ? 'bg-i9 text-white shadow' : 'text-muted hover:text-ink'} disabled:opacity-50`}
              >
                Revenda
              </button>
            </div>
            <p className="text-xs text-muted mt-1.5 flex items-center gap-1">
              {tipoPessoa === 'pf' ? (
                <><Lock size={11} /> Pessoa física é sempre consumidor final.</>
              ) : (
                'Escolha Revenda se a empresa compra para revender.'
              )}
            </p>
          </div>

          <div>
            <label className="block text-sm font-bold text-ink mb-1.5">Contribuinte de ICMS?</label>
            <select
              disabled={tipoPessoa === 'pf'}
              value={form.indicador_ie}
              onChange={e => setCampo('indicador_ie', e.target.value as IndicadorIE)}
              className="w-full bg-field border border-line rounded-lg px-3 py-3 font-semibold text-ink focus:border-i9 focus:ring-2 focus:ring-i9-tint outline-none disabled:opacity-60"
            >
              <option value="nao_contribuinte">Não contribuinte</option>
              <option value="nao_contribuinte_com_ie">Não contribuinte, com IE</option>
              <option value="contribuinte">Contribuinte</option>
              <option value="contribuinte_isento">Contribuinte isento</option>
            </select>
            <p className="text-xs text-muted mt-1.5">
              {form.indicador_ie === 'nao_contribuinte' && 'Não recolhe ICMS. É o caso da maioria das pessoas físicas.'}
              {form.indicador_ie === 'nao_contribuinte_com_ie' && 'Tem IE mas não recolhe ICMS nessa operação.'}
              {form.indicador_ie === 'contribuinte' && 'Precisa informar a inscrição estadual.'}
              {form.indicador_ie === 'contribuinte_isento' && 'Isento de inscrição estadual.'}
            </p>
          </div>
        </div>

        {/* IE + Situação */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mt-4">
          <div>
            <label className="block text-sm font-bold text-ink mb-1.5">Inscrição estadual</label>
            <input
              value={form.inscricao_estadual}
              onChange={e => setCampo('inscricao_estadual', e.target.value)}
              disabled={form.indicador_ie === 'nao_contribuinte' || form.indicador_ie === 'contribuinte_isento'}
              placeholder="Não se aplica"
              className="w-full bg-field border border-line rounded-lg px-3 py-3 font-semibold text-ink focus:border-i9 focus:ring-2 focus:ring-i9-tint outline-none disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block text-sm font-bold text-ink mb-1.5">Situação</label>
            <div className="grid grid-cols-2 gap-0 bg-field rounded-lg p-1 border border-line">
              <button
                type="button"
                onClick={() => setCampo('situacao', 'ativo')}
                className={`py-2.5 rounded-md font-bold text-sm transition-colors ${form.situacao === 'ativo' ? 'bg-i9 text-white shadow' : 'text-muted hover:text-ink'}`}
              >
                Ativo
              </button>
              <button
                type="button"
                onClick={() => setCampo('situacao', 'inativo')}
                className={`py-2.5 rounded-md font-bold text-sm transition-colors ${form.situacao === 'inativo' ? 'bg-i9 text-white shadow' : 'text-muted hover:text-ink'}`}
              >
                Inativo
              </button>
            </div>
          </div>
        </div>

        {/* Mais dados */}
        <div className="mt-6 border-t border-dashed border-line pt-3">
          <button
            type="button"
            onClick={() => setMaisDadosAberto(a => !a)}
            className="flex items-center gap-1 text-sm font-bold text-muted hover:text-ink"
          >
            {maisDadosAberto ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            Mais dados <span className="font-normal text-muted ml-1">nome fantasia e inscrição municipal</span>
          </button>
          {maisDadosAberto && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mt-4">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-sm font-bold text-ink">Nome fantasia</label>
                  {badgeAutofill('nome_fantasia')}
                </div>
                <input
                  value={form.nome_fantasia}
                  onChange={e => { setCampo('nome_fantasia', e.target.value); marcarUserInput('nome_fantasia'); }}
                  className={`w-full border rounded-lg px-3 py-3 font-semibold text-ink focus:border-i9 focus:ring-2 focus:ring-i9-tint outline-none ${classeAutofill('nome_fantasia')}`}
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-sm font-bold text-ink">Inscrição municipal</label>
                  <span className="text-xs text-muted">opcional</span>
                </div>
                <input
                  value={form.inscricao_municipal}
                  onChange={e => setCampo('inscricao_municipal', e.target.value)}
                  className="w-full bg-field border border-line rounded-lg px-3 py-3 font-semibold text-ink focus:border-i9 focus:ring-2 focus:ring-i9-tint outline-none"
                />
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Seção 2 - Contato */}
      <section className="bg-card border border-line rounded-xl p-6 mb-4">
        <div className="flex items-start justify-between mb-4 gap-4">
          <div className="flex items-center gap-3">
            <span className="w-7 h-7 rounded-full bg-i9-tint text-i9 font-black flex items-center justify-center text-sm">2</span>
            <h2 className="text-lg font-extrabold text-ink">Contato</h2>
          </div>
          <p className="text-xs text-muted">adicione quantos quiser · <Star size={10} className="inline fill-amber-400 stroke-amber-500" /> marca o principal</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-sm font-bold text-ink">Telefones</label>
              <span className="text-xs text-muted">a nota vai para o principal</span>
            </div>
            {form.telefones.map((t, idx) => (
              <div key={idx} className="flex items-center gap-2 mb-2">
                <button
                  type="button"
                  onClick={() => marcarPrincipalTelefone(idx)}
                  className={`w-10 h-10 rounded-lg flex items-center justify-center border ${t.principal ? 'bg-amber-100 border-amber-300' : 'bg-field border-line'}`}
                  title={t.principal ? 'Principal' : 'Marcar como principal'}
                >
                  <Star size={16} className={t.principal ? 'fill-amber-400 stroke-amber-500' : 'text-muted'} />
                </button>
                <input
                  value={t.numero || ''}
                  onChange={e => alterarTelefone(idx, e.target.value)}
                  placeholder="(00) 00000-0000"
                  className="flex-1 bg-field border border-line rounded-lg px-3 py-2.5 font-semibold text-ink focus:border-i9 focus:ring-2 focus:ring-i9-tint outline-none"
                />
                {form.telefones.length > 1 && (
                  <button
                    type="button"
                    onClick={() => removerTelefone(idx)}
                    className="p-2 text-muted hover:text-red-600"
                    title="Remover"
                  >
                    <Trash2 size={16} />
                  </button>
                )}
              </div>
            ))}
            <button
              type="button"
              onClick={adicionarTelefone}
              className="flex items-center gap-1 text-sm text-i9 font-bold hover:text-i9-dark mt-1"
            >
              <Plus size={14} /> adicionar telefone
            </button>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-sm font-bold text-ink">E-mails</label>
              <span className="text-xs text-muted">a nota vai para o principal</span>
            </div>
            {form.emails.map((em, idx) => (
              <div key={idx} className="flex items-center gap-2 mb-2">
                <button
                  type="button"
                  onClick={() => marcarPrincipalEmail(idx)}
                  className={`w-10 h-10 rounded-lg flex items-center justify-center border ${em.principal ? 'bg-amber-100 border-amber-300' : 'bg-field border-line'}`}
                  title={em.principal ? 'Principal' : 'Marcar como principal'}
                >
                  <Star size={16} className={em.principal ? 'fill-amber-400 stroke-amber-500' : 'text-muted'} />
                </button>
                <input
                  value={em.email || ''}
                  onChange={e => alterarEmail(idx, e.target.value)}
                  placeholder="nome@email.com"
                  className="flex-1 bg-field border border-line rounded-lg px-3 py-2.5 font-semibold text-ink focus:border-i9 focus:ring-2 focus:ring-i9-tint outline-none"
                />
                {form.emails.length > 1 && (
                  <button
                    type="button"
                    onClick={() => removerEmail(idx)}
                    className="p-2 text-muted hover:text-red-600"
                    title="Remover"
                  >
                    <Trash2 size={16} />
                  </button>
                )}
              </div>
            ))}
            <button
              type="button"
              onClick={adicionarEmail}
              className="flex items-center gap-1 text-sm text-i9 font-bold hover:text-i9-dark mt-1"
            >
              <Plus size={14} /> adicionar e-mail
            </button>
          </div>
        </div>
      </section>

      {/* Seção 3 - Endereço */}
      <section className="bg-card border border-line rounded-xl p-6 mb-4">
        <div className="flex items-start justify-between mb-4 gap-4">
          <div className="flex items-center gap-3">
            <span className="w-7 h-7 rounded-full bg-i9-tint text-i9 font-black flex items-center justify-center text-sm">3</span>
            <h2 className="text-lg font-extrabold text-ink">Endereço</h2>
          </div>
          <p className="text-xs text-muted">o CEP preenche o resto</p>
        </div>

        <div className="grid grid-cols-12 gap-4">
          <div className="col-span-12 md:col-span-3">
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-sm font-bold text-ink">CEP</label>
              {buscandoCep && <Loader2 size={12} className="animate-spin text-muted" />}
            </div>
            <input
              value={form.cep}
              onChange={e => onCepChange(e.target.value)}
              placeholder="00000-000"
              className="w-full bg-field border border-line rounded-lg px-3 py-3 font-semibold text-ink focus:border-i9 focus:ring-2 focus:ring-i9-tint outline-none"
            />
          </div>
          <div className="col-span-12 md:col-span-7">
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-sm font-bold text-ink">Logradouro</label>
              {badgeAutofill('logradouro')}
            </div>
            <input
              value={form.logradouro}
              onChange={e => { setCampo('logradouro', e.target.value); marcarUserInput('logradouro'); }}
              placeholder="Rua, avenida…"
              className={`w-full border rounded-lg px-3 py-3 font-semibold text-ink focus:border-i9 focus:ring-2 focus:ring-i9-tint outline-none ${classeAutofill('logradouro')}`}
            />
          </div>
          <div className="col-span-12 md:col-span-2">
            <label className="text-sm font-bold text-ink mb-1.5 block">Número</label>
            <input
              value={form.numero}
              onChange={e => setCampo('numero', e.target.value)}
              placeholder="S/N se não houver"
              className="w-full bg-field border border-line rounded-lg px-3 py-3 font-semibold text-ink focus:border-i9 focus:ring-2 focus:ring-i9-tint outline-none"
            />
          </div>

          <div className="col-span-12 md:col-span-3">
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-sm font-bold text-ink">Complemento</label>
              <span className="text-xs text-muted">opcional</span>
            </div>
            <input
              value={form.complemento}
              onChange={e => setCampo('complemento', e.target.value)}
              className="w-full bg-field border border-line rounded-lg px-3 py-3 font-semibold text-ink focus:border-i9 focus:ring-2 focus:ring-i9-tint outline-none"
            />
          </div>
          <div className="col-span-12 md:col-span-3">
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-sm font-bold text-ink">Bairro</label>
              {badgeAutofill('bairro')}
            </div>
            <input
              value={form.bairro}
              onChange={e => { setCampo('bairro', e.target.value); marcarUserInput('bairro'); }}
              className={`w-full border rounded-lg px-3 py-3 font-semibold text-ink focus:border-i9 focus:ring-2 focus:ring-i9-tint outline-none ${classeAutofill('bairro')}`}
            />
          </div>
          <div className="col-span-12 md:col-span-4">
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-sm font-bold text-ink">Cidade</label>
              {badgeAutofill('cidade')}
            </div>
            <input
              value={form.cidade}
              onChange={e => { setCampo('cidade', e.target.value); marcarUserInput('cidade'); }}
              className={`w-full border rounded-lg px-3 py-3 font-semibold text-ink focus:border-i9 focus:ring-2 focus:ring-i9-tint outline-none ${classeAutofill('cidade')}`}
            />
          </div>
          <div className="col-span-12 md:col-span-2">
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-sm font-bold text-ink">Estado</label>
              {badgeAutofill('uf')}
            </div>
            <select
              value={form.uf}
              onChange={e => { setCampo('uf', e.target.value); marcarUserInput('uf'); }}
              className={`w-full border rounded-lg px-3 py-3 font-semibold text-ink focus:border-i9 focus:ring-2 focus:ring-i9-tint outline-none ${classeAutofill('uf')}`}
            >
              <option value="">Selecione</option>
              {UFS.map(uf => <option key={uf} value={uf}>{uf}</option>)}
            </select>
          </div>
        </div>

        {/* Observações */}
        <div className="mt-6 border-t border-dashed border-line pt-3">
          <button
            type="button"
            onClick={() => setObservacoesAberto(a => !a)}
            className="flex items-center gap-1 text-sm font-bold text-muted hover:text-ink"
          >
            {observacoesAberto ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            Observações <span className="font-normal text-muted ml-1">uso interno, não sai na nota</span>
          </button>
          {observacoesAberto && (
            <textarea
              value={form.observacoes}
              onChange={e => setCampo('observacoes', e.target.value)}
              rows={3}
              className="w-full mt-3 bg-field border border-line rounded-lg px-3 py-3 font-semibold text-ink focus:border-i9 focus:ring-2 focus:ring-i9-tint outline-none"
            />
          )}
        </div>
      </section>

      {/* Como funciona */}
      <div className="bg-card border border-line rounded-xl">
        <button
          type="button"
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
            <div className="flex items-center gap-3 pt-2">
              {!pronto && (
                <button
                  type="button"
                  onClick={voltarAoPrimeiroFalt}
                  className="inline-flex items-center gap-1 px-4 py-2 rounded-lg bg-i9-tint text-i9 font-bold text-sm hover:bg-i9/20"
                >
                  <ArrowUp size={14} /> Voltar para onde eu estava
                </button>
              )}
              <button
                type="button"
                onClick={() => setComoFuncionaAberto(false)}
                className="px-4 py-2 rounded-lg border border-line text-ink font-bold text-sm"
              >
                Recolher ▲
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Barra sticky — fica no bottom da área de conteúdo, respeitando sidebar */}
      <div className="sticky bottom-0 mt-4 -mx-4 md:-mx-8 bg-card border-t border-line shadow-[0_-4px_12px_rgba(0,0,0,0.04)] z-30">
        <div className="max-w-5xl mx-auto px-6 py-3 flex items-center justify-between gap-4 flex-wrap">
          {pronto ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-ok-tint text-ok text-sm font-bold">
              <CheckCircle2 size={14} /> Pronto para salvar
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-warn-tint text-warn text-sm font-bold max-w-full truncate">
              <span className="text-[11px] uppercase font-black bg-warn text-white rounded px-1.5 py-0.5">Falta</span>
              <span className="truncate">{faltando.join(' · ')}</span>
            </span>
          )}
          <div className="flex items-center gap-2">
            <Link
              to="/clientes"
              className="px-4 py-2.5 rounded-lg border border-line text-ink font-bold text-sm hover:bg-line-soft"
            >
              Cancelar
            </Link>
            <button
              onClick={salvar}
              disabled={!pronto || salvando}
              className="px-5 py-2.5 rounded-lg bg-i9 text-white font-bold text-sm hover:bg-i9-dark disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {salvando ? 'Salvando…' : 'Salvar cliente'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
