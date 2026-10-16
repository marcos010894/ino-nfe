/**
 * CadastroProduto — V1
 * Campos: EAN, Código, NCM, Grupo tributário, Nome, Custo, Venda.
 * Pistola de barcode funciona com cursor em qualquer campo.
 * Ao bipar EAN válido, consulta SEFAZ + catálogo em paralelo e preenche nome/NCM.
 */
import { useEffect, useRef, useState, useCallback, type CSSProperties } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { Settings, CheckCircle2, AlertCircle, Loader2 } from 'lucide-react';
import api from '../../lib/api';
import { limparGtin, gtinValido, msgGtin } from './gtin';
import { lerReais, formatarReais, markup, fmtNcm } from './moeda';

// ---------- tipos ----------
interface GrupoTrib {
  id: number;
  nome: string;
  padrao: boolean;
  cest?: string | null;
}

interface Campo {
  valor: string;
  origem: 'usuario' | 'sefaz' | 'catalogo' | 'sistema';
}

interface Campos {
  ean: Campo | null;
  codigo: Campo | null;
  ncm: Campo | null;
  nome: Campo | null;
  custo: Campo | null;
  venda: Campo | null;
}

interface Empresa {
  id: number;
  razao_social: string;
  nome_fantasia: string;
}

type StatusMsg = { tipo: 'ok' | 'erro' | 'info'; texto: string } | null;

// ---------- helpers ----------
const ORIGENS: Record<string, string> = {
  sefaz: 'SEFAZ',
  catalogo: 'Catálogo',
  sistema: 'Auto',
  usuario: '',
};

const corOrigem: Record<string, string> = {
  sefaz: '#0f5c4a',
  catalogo: '#5b3fa8',
  sistema: '#5a6676',
  usuario: '',
};

const bgOrigem: Record<string, string> = {
  sefaz: '#e2f3ee',
  catalogo: '#efeafb',
  sistema: '#f6f8fb',
  usuario: '',
};

export default function CadastroProduto() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const editId = searchParams.get('id');
  const modoEdicao = !!editId;

  // --- state empresa selecionada ---
  const [empresas, setEmpresas] = useState<Empresa[]>([]);
  const [empresaId, setEmpresaId] = useState<number | null>(null);
  const [grupos, setGrupos] = useState<GrupoTrib[]>([]);
  const [tribId, setTribId] = useState<number | ''>('');
  const [carregandoEdicao, setCarregandoEdicao] = useState(modoEdicao);

  // --- campos ---
  const [campos, setCampos] = useState<Campos>({
    ean: null, codigo: null, ncm: null, nome: null, custo: null, venda: null,
  });

  // --- inputs controlados ---
  const [eanInput, setEanInput] = useState('');
  const [codigoInput, setCodigoInput] = useState('');
  const [ncmInput, setNcmInput] = useState('');
  const [nomeInput, setNomeInput] = useState('');
  const [custoInput, setCustoInput] = useState('');
  const [vendaInput, setVendaInput] = useState('');

  // --- estado UI ---
  const [buscando, setBuscando] = useState(false);
  const [statusMsg, setStatusMsg] = useState<StatusMsg>(null);
  const [msgEan, setMsgEan] = useState('');
  const [msgNcm, setMsgNcm] = useState('');
  const [descNcm, setDescNcm] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [salvos, setSalvos] = useState<{ codigo: string; nome: string; venda: number }[]>([]);

  // --- parâmetros do código ---
  const [params, setParams] = useState({ minimo: 4, maximo: 13, tipo: 'numerico', proximo_seq: 1 });
  const [showParams, setShowParams] = useState(false);
  const [paramMin, setParamMin] = useState('4');
  const [paramMax, setParamMax] = useState('13');
  const [paramTipo, setParamTipo] = useState('numerico');

  const eanRef = useRef<HTMLInputElement>(null);
  const nomeRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  // --- pistola: buffer de teclas ---
  const bufRef = useRef('');
  const ultRef = useRef(0);

  useEffect(() => {
    api.get('/empresas/').then(r => {
      const lista = Array.isArray(r.data) ? r.data : [];
      setEmpresas(lista);
      if (lista.length === 0) return;
      // Auto-seleciona: lembra última usada por usuário/empresa; senão, 1ª da lista.
      const ultima = Number(localStorage.getItem('produtos_empresa_id') || 0);
      const match = ultima && lista.find(e => e.id === ultima);
      setEmpresaId(match ? ultima : lista[0].id);
    }).catch(() => {});
  }, []);

  // Persiste empresa selecionada
  useEffect(() => {
    if (empresaId) localStorage.setItem('produtos_empresa_id', String(empresaId));
  }, [empresaId]);

  useEffect(() => {
    if (!empresaId) return;
    api.get(`/empresas/${empresaId}/produtos/grupos-tributarios`).then(r => {
      const lista = Array.isArray(r.data) ? r.data : [];
      setGrupos(lista);
      // Em modo edição, o grupo do produto carregado prevalece; aqui só define o padrão
      // se nada ainda estiver selecionado.
      if (!modoEdicao) {
        const padrao = lista.find((g: GrupoTrib) => g.padrao);
        if (padrao) setTribId(padrao.id);
      }
    }).catch(() => {});
    api.get(`/empresas/${empresaId}/produtos/parametros`).then(r => {
      setParams(r.data);
      setParamMin(String(r.data.minimo));
      setParamMax(String(r.data.maximo));
      setParamTipo(r.data.tipo);
    }).catch(() => {});
    // Só sugere próximo-codigo em modo criação (edição mantém o código do produto)
    if (!modoEdicao) {
      api.get(`/empresas/${empresaId}/produtos/proximo-codigo`).then(r => {
        if (r.data.codigo && !codigoInput) setCodigoInput(r.data.codigo);
      }).catch(() => {});
    }
  }, [empresaId]);

  // Carrega o produto quando em modo edição
  useEffect(() => {
    if (!modoEdicao || !empresaId || !editId) return;
    setCarregandoEdicao(true);
    api.get(`/empresas/${empresaId}/produtos/${editId}`).then(r => {
      const p = r.data;
      setEanInput(p.ean || '');
      setCodigoInput(p.codigo || '');
      setNcmInput(fmtNcm(p.ncm_codigo || ''));
      setNomeInput(p.nome || '');
      setCustoInput(p.custo != null ? formatarReais(p.custo) : '');
      setVendaInput(p.venda != null ? formatarReais(p.venda) : '');
      if (p.regra_fiscal_id) setTribId(p.regra_fiscal_id);
    }).catch(() => {
      setStatusMsg({ tipo: 'erro', texto: 'Produto não encontrado.' });
    }).finally(() => setCarregandoEdicao(false));
  }, [modoEdicao, empresaId, editId]);

  // Pistola: captura teclas globais
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      const agora = performance.now();
      if (agora - ultRef.current > 35) bufRef.current = '';
      ultRef.current = agora;

      if (e.key === 'Enter') {
        const g = limparGtin(bufRef.current);
        bufRef.current = '';
        if (g.length >= 8 && gtinValido(g) && document.activeElement !== eanRef.current) {
          e.preventDefault();
          setEanInput(g);
          consultarEan(g);
        }
      } else if (e.key.length === 1) {
        bufRef.current += e.key;
      }
    };
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  }, [empresaId]);

  const aplicarCampo = useCallback(
    (nome: keyof Campos, valor: string, origem: Campo['origem']) => {
      setCampos(prev => {
        const ex = prev[nome];
        // usuário nunca é sobrescrito; prioridade: usuario > sefaz > catalogo > sistema
        const prioridade = { usuario: 4, sefaz: 3, catalogo: 2, sistema: 1 };
        if (ex && ex.origem === 'usuario' && origem !== 'usuario') return prev;
        if (ex && prioridade[ex.origem] > prioridade[origem]) return prev;
        return { ...prev, [nome]: { valor, origem } };
      });
      // Sync input
      if (nome === 'nome') setNomeInput(valor);
      if (nome === 'ncm') setNcmInput(fmtNcm(valor));
    },
    []
  );

  const consultarEan = useCallback(async (gtin: string) => {
    if (!empresaId) { setStatusMsg({ tipo: 'info', texto: 'Selecione uma empresa primeiro.' }); return; }
    const g = limparGtin(gtin);
    const err = msgGtin(g);
    if (err) { setMsgEan(err); return; }
    setMsgEan('');
    setBuscando(true);
    setStatusMsg({ tipo: 'info', texto: 'Consultando…' });
    try {
      const r = await api.get(`/empresas/${empresaId}/produtos/ean/${g}`);
      const { campos: c, origens, ja_cadastrado } = r.data;
      if (ja_cadastrado) {
        setStatusMsg({ tipo: 'info', texto: 'EAN já cadastrado nesta empresa.' });
      }
      if (c.nome) aplicarCampo('nome', c.nome, origens.nome ?? 'sefaz');
      if (c.ncm) aplicarCampo('ncm', c.ncm, origens.ncm ?? 'sefaz');
      // Sugestão de grupo ST: se o catálogo trouxe CEST e a empresa tem uma
      // regra fiscal com CEST correspondente, troca o padrão por ela (só se
      // o usuário ainda não escolheu manualmente).
      if (c.cest && !modoEdicao) {
        const cestLimpo = String(c.cest).replace(/\D/g, '');
        const regraSt = grupos.find(g => (g.cest || '').replace(/\D/g, '') === cestLimpo);
        if (regraSt) setTribId(regraSt.id);
      }
      if (Object.keys(c).length > 0) {
        setStatusMsg({ tipo: 'ok', texto: 'Encontrado. Informe custo e venda.' });
        setTimeout(() => {
          const custoEl = document.getElementById('f-custo') as HTMLInputElement | null;
          custoEl?.focus();
        }, 100);
      } else {
        setStatusMsg({ tipo: 'info', texto: 'Não encontrado. Preencha o nome e NCM.' });
        setTimeout(() => nomeRef.current?.focus(), 100);
      }
    } catch (e: unknown) {
      const ax = e as { response?: { status: number; data?: { detail?: string } } };
      if (ax?.response?.status === 429) {
        setStatusMsg({ tipo: 'erro', texto: 'Limite de consultas atingido. Aguarde 1 minuto.' });
      } else {
        setStatusMsg({ tipo: 'info', texto: 'Falha na consulta. Preencha manualmente.' });
      }
    } finally {
      setBuscando(false);
    }
  }, [empresaId, aplicarCampo, grupos, modoEdicao]);

  // Valida NCM ao digitar
  useEffect(() => {
    const raw = ncmInput.replace(/\D/g, '');
    if (raw.length === 8) {
      api.get(`/ncm/${raw}`).then(r => {
        if (r.data.valido) {
          setMsgNcm('');
          setDescNcm(r.data.descricao || '');
          aplicarCampo('ncm', raw, 'usuario');
        } else {
          setMsgNcm('NCM não encontrado na tabela vigente.');
          setDescNcm('');
        }
      }).catch(() => setDescNcm(''));
    } else {
      setMsgNcm('');
      setDescNcm('');
    }
  }, [ncmInput]);

  // Cálculo de margem
  const custo = lerReais(custoInput);
  const venda = lerReais(vendaInput);
  const margem = custo && venda && custo > 0
    ? (((venda - custo) / custo) * 100).toFixed(1) + '%'
    : null;
  const abaixoDoCusto = custo != null && venda != null && venda < custo;

  function aplicarMarkup(fator: number) {
    if (!custo || custo <= 0) return;
    const v = markup(custo, fator);
    setVendaInput(formatarReais(v));
  }

  async function handleGravar(e: React.FormEvent) {
    e.preventDefault();
    if (!empresaId) return;

    // validações mínimas
    if (!nomeInput.trim()) { setStatusMsg({ tipo: 'erro', texto: 'Informe o nome do produto.' }); return; }
    const v = lerReais(vendaInput);
    if (!v || v <= 0) { setStatusMsg({ tipo: 'erro', texto: 'Informe o preço de venda.' }); return; }
    const ncmRaw = ncmInput.replace(/\D/g, '');
    if (!ncmRaw || ncmRaw.length !== 8) { setStatusMsg({ tipo: 'erro', texto: 'NCM deve ter 8 dígitos.' }); return; }
    if (!tribId) { setStatusMsg({ tipo: 'erro', texto: 'Selecione o grupo tributário.' }); return; }

    setSalvando(true);
    setStatusMsg(null);
    try {
      const payload = {
        ean: eanInput ? limparGtin(eanInput) : null,
        codigo: codigoInput || null,
        ncm_codigo: ncmRaw,
        regra_fiscal_id: tribId || null,
        nome: nomeInput.trim(),
        custo: lerReais(custoInput),
        venda: v,
      };
      if (modoEdicao) {
        const r = await api.put(`/empresas/${empresaId}/produtos/${editId}`, payload);
        setStatusMsg({ tipo: 'ok', texto: `Produto ${r.data.codigo} atualizado!` });
        setTimeout(() => navigate('/produtos'), 800);
      } else {
        const r = await api.post(`/empresas/${empresaId}/produtos`, payload);
        setSalvos(prev => [{ codigo: r.data.codigo, nome: r.data.nome, venda: r.data.venda }, ...prev.slice(0, 9)]);
        setStatusMsg({ tipo: 'ok', texto: `Produto ${r.data.codigo} gravado! Pronto para o próximo.` });
        resetForm();
        // Sugere próximo código
        api.get(`/empresas/${empresaId}/produtos/proximo-codigo`).then(r2 => {
          setCodigoInput(r2.data.codigo || '');
        }).catch(() => {});
        setTimeout(() => eanRef.current?.focus(), 100);
      }
    } catch (ex: unknown) {
      const ax = ex as { response?: { data?: { detail?: string } } };
      setStatusMsg({ tipo: 'erro', texto: ax?.response?.data?.detail || 'Erro ao gravar.' });
    } finally {
      setSalvando(false);
    }
  }

  function resetForm() {
    setEanInput('');
    setNcmInput('');
    setNomeInput('');
    setCustoInput('');
    setVendaInput('');
    // Grupo tributário NÃO é limpo: "O grupo tributário continua o mesmo" (demanda).
    setCampos({ ean: null, codigo: null, ncm: null, nome: null, custo: null, venda: null });
    setMsgEan('');
    setMsgNcm('');
    setDescNcm('');
  }

  async function salvarParams() {
    if (!empresaId) return;
    const min = parseInt(paramMin);
    const max = parseInt(paramMax);
    if (isNaN(min) || isNaN(max) || min < 1 || max > 20 || min > max) {
      alert('Tamanho inválido.'); return;
    }
    await api.put(`/empresas/${empresaId}/produtos/parametros`, { minimo: min, maximo: max, tipo: paramTipo });
    setParams(p => ({ ...p, minimo: min, maximo: max, tipo: paramTipo }));
    setShowParams(false);
  }

  const faltaCampos: string[] = [];
  if (!nomeInput.trim()) faltaCampos.push('nome');
  if (ncmInput.replace(/\D/g, '').length !== 8) faltaCampos.push('NCM');
  if (!tribId) faltaCampos.push('grupo tributário');
  if (!lerReais(vendaInput)) faltaCampos.push('venda');
  const podeGravar = faltaCampos.length === 0 && !salvando;

  if (carregandoEdicao) {
    return (
      <div style={{ maxWidth: 780, margin: '0 auto', padding: '24px 16px 80px', textAlign: 'center', color: '#5a6676' }}>
        <Loader2 size={20} style={{ animation: 'spin 1s linear infinite' }} /> Carregando produto…
        <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 780, margin: '0 auto', padding: '24px 16px 80px' }}>
      {/* Cabeçalho */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20, flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800 }}>
            {modoEdicao ? 'Editar produto' : 'Cadastro de produto'}
          </h1>
          {modoEdicao && (
            <button
              type="button"
              onClick={() => navigate('/produtos')}
              style={{ marginTop: 4, border: 'none', background: 'none', color: '#5a6676', fontSize: 12.5, cursor: 'pointer', padding: 0 }}
            >
              ← Voltar para a lista
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => setShowParams(p => !p)}
          style={{ display: 'flex', alignItems: 'center', gap: 6, border: '1px solid #d9e0e8', background: '#fff', borderRadius: 8, padding: '7px 12px', cursor: 'pointer', fontWeight: 600, fontSize: 13 }}
        >
          <Settings size={16} /> Parâmetros
        </button>
      </div>

      {/* Seletor de empresa */}
      {Array.isArray(empresas) && empresas.length > 1 && (
        <div style={{ marginBottom: 18 }}>
          <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 700, color: '#5a6676' }}>
            Empresa
            <select
              className="inp"
              value={empresaId ?? ''}
              onChange={e => setEmpresaId(Number(e.target.value))}
              style={{ fontSize: 15, padding: '9px 12px', border: '1px solid #d9e0e8', borderRadius: 8, background: '#fff' }}
            >
              <option value="">Selecione…</option>
              {empresas.map(em => (
                <option key={em.id} value={em.id}>{em.nome_fantasia || em.razao_social}</option>
              ))}
            </select>
          </label>
        </div>
      )}

      {/* Drawer de parâmetros (modal lateral) */}
      {showParams && (
        <ParametrosDrawer
          paramMin={paramMin}
          paramMax={paramMax}
          paramTipo={paramTipo}
          setParamMin={setParamMin}
          setParamMax={setParamMax}
          setParamTipo={setParamTipo}
          onCancel={() => setShowParams(false)}
          onSave={salvarParams}
        />
      )}

      {/* Status */}
      {statusMsg && (
        <div style={{
          marginBottom: 14,
          padding: '10px 14px',
          borderRadius: 8,
          fontWeight: 600,
          fontSize: 14,
          background: statusMsg.tipo === 'ok' ? '#e5f4eb' : statusMsg.tipo === 'erro' ? '#fdeceb' : '#e7effb',
          color: statusMsg.tipo === 'ok' ? '#1b7442' : statusMsg.tipo === 'erro' ? '#b3261e' : '#1f5fbf',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
        }}>
          {statusMsg.tipo === 'ok' && <CheckCircle2 size={16} />}
          {statusMsg.tipo === 'erro' && <AlertCircle size={16} />}
          {buscando && <Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} />}
          {statusMsg.texto}
        </div>
      )}

      <form ref={formRef} onSubmit={handleGravar} autoComplete="off" noValidate>
        <div style={{ background: '#fff', border: '1px solid #d9e0e8', borderRadius: 14 }}>
          {/* Header do form */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 18px', borderBottom: '1px solid #d9e0e8', flexWrap: 'wrap', gap: 8 }}>
            <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>{modoEdicao ? 'Dados do produto' : 'Novo produto'}</h2>
            <span style={{ fontSize: 12.5, color: '#8b96a6', fontFamily: 'monospace' }}>
              {buscando ? 'consultando…' : 'pronto para bipar'}
            </span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px 16px', padding: 18 }}>
            {/* EAN */}
            <div style={{ gridColumn: '1 / -1' }}>
              <RotuloOrigem label="EAN (código de barras)" suffix="pode ficar em branco" campo={campos.ean} />
              <input
                ref={eanRef}
                id="f-ean"
                value={eanInput}
                onChange={e => {
                  const v = e.target.value;
                  setEanInput(v);
                  setMsgEan(msgGtin(v));
                }}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    const g = limparGtin(eanInput);
                    if (gtinValido(g)) consultarEan(g);
                  }
                }}
                onBlur={() => {
                  const g = limparGtin(eanInput);
                  if (gtinValido(g)) consultarEan(g);
                }}
                inputMode="numeric"
                placeholder="Bipe ou digite o código"
                maxLength={18}
                style={inputStyle({ isMonospace: true })}
              />
              {msgEan && <p style={{ margin: '4px 0 0', fontSize: 12, color: '#b3261e' }}>{msgEan}</p>}
            </div>

            {/* Código */}
            <div>
              <RotuloOrigem label="Código" campo={campos.codigo} />
              <input
                id="f-codigo"
                value={codigoInput}
                onChange={e => {
                  let v = e.target.value.toUpperCase();
                  if (params.tipo === 'numerico') v = v.replace(/\D/g, '');
                  else v = v.replace(/[^A-Z0-9]/g, '');
                  setCodigoInput(v.slice(0, params.maximo));
                  aplicarCampo('codigo', v, 'usuario');
                }}
                style={inputStyle({ isMonospace: true })}
              />
              {codigoInput.length === 13 && /^\d+$/.test(codigoInput) && gtinValido(codigoInput) && codigoInput[0] !== '2' && (
                <p style={{ margin: '4px 0 0', fontSize: 12, color: '#1d4f91' }}>
                  Este código parece um EAN. Coloque no campo EAN se for o código de barras.
                </p>
              )}
            </div>

            {/* NCM */}
            <div>
              <RotuloOrigem label="NCM" campo={campos.ncm} />
              <input
                id="f-ncm"
                value={ncmInput}
                onChange={e => {
                  const d = e.target.value.replace(/\D/g, '').slice(0, 8);
                  setNcmInput(fmtNcm(d));
                }}
                placeholder="0000.00.00"
                inputMode="numeric"
                style={inputStyle({ isMonospace: true })}
              />
              {msgNcm && <p style={{ margin: '4px 0 0', fontSize: 12, color: '#b3261e' }}>{msgNcm}</p>}
              {descNcm && <p style={{ margin: '4px 0 0', fontSize: 12.5, color: '#1b7442' }}>{descNcm}</p>}
            </div>

            {/* Grupo tributário */}
            <div style={{ gridColumn: '1 / -1' }}>
              <label style={{ display: 'grid', gap: 5 }}>
                <span style={labelStyle}>
                  Grupo tributário{' '}
                  {tribId && grupos.find(g => g.id === tribId)?.padrao && (
                    <span style={{ fontSize: 11, fontWeight: 700, padding: '1px 7px', borderRadius: 99, background: '#e7effb', color: '#1f5fbf', border: '1px solid #b9cdee' }}>
                      Padrão da empresa
                    </span>
                  )}
                </span>
                <select
                  value={tribId}
                  onChange={e => setTribId(Number(e.target.value))}
                  style={inputStyle({})}
                >
                  <option value="">Selecione…</option>
                  {(Array.isArray(grupos) ? grupos : []).map(g => (
                    <option key={g.id} value={g.id}>{g.nome}</option>
                  ))}
                </select>
                <span style={{ fontSize: 12, color: '#8b96a6' }}>
                  Regras de imposto cadastradas pelo contador ou suporte.
                </span>
              </label>
            </div>

            {/* Nome */}
            <div style={{ gridColumn: '1 / -1' }}>
              <RotuloOrigem label="Nome do produto" campo={campos.nome} />
              <input
                ref={nomeRef}
                id="f-nome"
                value={nomeInput}
                onChange={e => {
                  setNomeInput(e.target.value.slice(0, 120));
                  aplicarCampo('nome', e.target.value, 'usuario');
                }}
                style={inputStyle({ isBig: true })}
              />
              <span style={{ fontSize: 11.5, color: '#8b96a6', fontFamily: 'monospace' }}>
                {nomeInput.length}/120
              </span>
            </div>

            {/* Custo */}
            <div>
              <RotuloOrigem label="Custo (R$)" campo={campos.custo} />
              <input
                id="f-custo"
                value={custoInput}
                onChange={e => { setCustoInput(e.target.value); aplicarCampo('custo', e.target.value, 'usuario'); }}
                onBlur={() => {
                  const n = lerReais(custoInput);
                  if (n != null) setCustoInput(formatarReais(n));
                }}
                inputMode="decimal"
                placeholder="0,00"
                style={inputStyle({ isMonospace: true })}
              />
            </div>

            {/* Venda */}
            <div>
              <RotuloOrigem label="Venda (R$)" campo={campos.venda} />
              <input
                id="f-venda"
                value={vendaInput}
                onChange={e => { setVendaInput(e.target.value); aplicarCampo('venda', e.target.value, 'usuario'); }}
                onBlur={() => {
                  const n = lerReais(vendaInput);
                  if (n != null) setVendaInput(formatarReais(n));
                }}
                inputMode="decimal"
                placeholder="0,00"
                style={{ ...inputStyle({ isMonospace: true }), borderColor: abaixoDoCusto ? '#b3261e' : undefined }}
              />
              {abaixoDoCusto && (
                <p style={{ margin: '4px 0 0', fontSize: 12, color: '#b3261e' }}>Venda abaixo do custo.</p>
              )}
            </div>

            {/* Atalhos markup */}
            {custo != null && custo > 0 && (
              <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 8, alignItems: 'center', fontSize: 12.5, color: '#5a6676', flexWrap: 'wrap' }}>
                <span>Venda pelo markup:</span>
                {[2, 2.5, 3].map(f => (
                  <button key={f} type="button" onClick={() => aplicarMarkup(f)}
                    style={{ border: '1px solid #d9e0e8', background: '#f6f8fb', borderRadius: 99, padding: '3px 10px', fontWeight: 700, fontSize: 12.5, cursor: 'pointer' }}>
                    {f}×
                  </button>
                ))}
                {margem && (
                  <span style={{ marginLeft: 'auto', fontWeight: 600, fontFamily: 'monospace', color: abaixoDoCusto ? '#b3261e' : undefined }}>
                    {abaixoDoCusto ? '▼ ' : ''}{margem} de margem
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Rodapé */}
          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', alignItems: 'center', padding: '12px 18px', borderTop: '1px solid #d9e0e8', flexWrap: 'wrap' }}>
            {faltaCampos.length > 0 && (
              <span style={{ marginRight: 'auto', fontSize: 13, color: '#8b96a6' }}>
                Falta: {faltaCampos.join(', ')}
              </span>
            )}
            <button
              type="button"
              onClick={() => { resetForm(); setStatusMsg(null); eanRef.current?.focus(); }}
              style={{ border: '1px solid #d9e0e8', background: '#fff', borderRadius: 8, padding: '10px 16px', fontWeight: 600, fontSize: 14, cursor: 'pointer', minHeight: 44 }}>
              Limpar
            </button>
            <button
              type="submit"
              disabled={!podeGravar}
              style={{ border: '1px solid #1f5fbf', background: podeGravar ? '#1f5fbf' : '#8b96a6', color: '#fff', borderRadius: 8, padding: '10px 20px', fontWeight: 700, fontSize: 15, cursor: podeGravar ? 'pointer' : 'not-allowed', minHeight: 44, display: 'flex', alignItems: 'center', gap: 6 }}>
              {salvando && <Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} />}
              {modoEdicao ? 'Salvar alterações' : 'Gravar e próximo'}
            </button>
          </div>
        </div>
      </form>

      {/* Lista de salvos — só em modo criação */}
      {!modoEdicao && Array.isArray(salvos) && salvos.length > 0 && (
        <div style={{ marginTop: 24 }}>
          <h3 style={{ fontSize: 14, margin: '0 0 8px' }}>Gravados nesta sessão</h3>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', background: '#fff', border: '1px solid #d9e0e8', fontSize: 13 }}>
              <thead>
                <tr>
                  {['Código', 'Nome', 'Venda'].map(h => (
                    <th key={h} style={{ textAlign: 'left', padding: '8px 10px', borderBottom: '1px solid #d9e0e8', fontSize: 11.5, color: '#5a6676', fontWeight: 700, background: '#f6f8fb' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {salvos.map((s, i) => (
                  <tr key={i}>
                    <td style={{ padding: '8px 10px', borderBottom: '1px solid #d9e0e8', fontFamily: 'monospace' }}>{s.codigo}</td>
                    <td style={{ padding: '8px 10px', borderBottom: '1px solid #d9e0e8' }}>{s.nome}</td>
                    <td style={{ padding: '8px 10px', borderBottom: '1px solid #d9e0e8', fontFamily: 'monospace' }}>{formatarReais(s.venda)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <style>{`
        @keyframes spin { to { transform: rotate(360deg); } }
      `}</style>
    </div>
  );
}

// ---------- sub-componentes ----------

function RotuloOrigem({ label, suffix, campo }: { label: string; suffix?: string; campo: Campo | null }) {
  return (
    <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 5, flexWrap: 'wrap' }}>
      <span style={labelStyle}>{label}</span>
      {suffix && <span style={{ fontSize: 12, color: '#8b96a6', fontWeight: 400 }}>{suffix}</span>}
      {campo && campo.origem !== 'usuario' && ORIGENS[campo.origem] && (
        <span style={{
          fontSize: 11, fontWeight: 700, padding: '1px 7px', borderRadius: 99,
          background: bgOrigem[campo.origem],
          color: corOrigem[campo.origem],
          border: `1px solid ${corOrigem[campo.origem]}40`,
        }}>
          {ORIGENS[campo.origem]}
        </span>
      )}
    </div>
  );
}

const labelStyle: CSSProperties = {
  display: 'flex',
  gap: 6,
  alignItems: 'center',
  fontSize: 12.5,
  fontWeight: 700,
  color: '#5a6676',
};

function inputStyle({ isMonospace, isBig }: { isMonospace?: boolean; isBig?: boolean }): CSSProperties {
  return {
    width: '100%',
    fontSize: isBig ? 17 : 16,
    fontWeight: isBig ? 600 : 400,
    padding: '10px 12px',
    border: '1px solid #d9e0e8',
    borderRadius: 8,
    background: '#fff',
    minHeight: 44,
    fontFamily: isMonospace ? 'monospace' : 'inherit',
    letterSpacing: isMonospace ? '0.02em' : undefined,
    boxSizing: 'border-box',
  };
}

// ---------- Drawer de parâmetros (modal lateral) ----------

interface ParametrosDrawerProps {
  paramMin: string;
  paramMax: string;
  paramTipo: string;
  setParamMin: (s: string) => void;
  setParamMax: (s: string) => void;
  setParamTipo: (s: string) => void;
  onCancel: () => void;
  onSave: () => void;
}

function ParametrosDrawer({
  paramMin, paramMax, paramTipo,
  setParamMin, setParamMax, setParamTipo,
  onCancel, onSave,
}: ParametrosDrawerProps) {
  // Esc fecha
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  const min = Math.max(1, Math.min(20, parseInt(paramMin) || 1));
  const max = Math.max(1, Math.min(20, parseInt(paramMax) || 1));
  const regra = min === max
    ? `${min} caractere${min > 1 ? 's' : ''}, ${paramTipo === 'numerico' ? 'só números' : 'letras e números'}`
    : `${min} a ${max} caracteres, ${paramTipo === 'numerico' ? 'só números' : 'letras e números'}`;
  const exemplo = paramTipo === 'numerico'
    ? '0'.repeat(Math.max(0, max - 2)) + '43'
    : 'A' + '0'.repeat(Math.max(0, max - 3)) + '43';

  const nums = Array.from({ length: 20 }, (_, i) => i + 1);

  return (
    <>
      {/* Overlay */}
      <div
        onClick={onCancel}
        style={{
          position: 'fixed', inset: 0, background: 'rgba(10, 15, 25, 0.5)',
          zIndex: 90, backdropFilter: 'blur(2px)',
        }}
      />
      {/* Drawer */}
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="par-tit"
        style={{
          position: 'fixed',
          top: 0, right: 0, bottom: 0,
          width: '100%', maxWidth: 440,
          background: '#fff',
          boxShadow: '-8px 0 24px rgba(10, 15, 25, 0.18)',
          zIndex: 100,
          display: 'flex', flexDirection: 'column',
          animation: 'slideIn 0.2s ease-out',
        }}
      >
        {/* Header */}
        <div style={{
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          padding: '18px 20px', borderBottom: '1px solid #d9e0e8',
        }}>
          <h2 id="par-tit" style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>Parâmetros do produto</h2>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Fechar"
            style={{
              border: '1px solid #d9e0e8', background: '#fff',
              borderRadius: 8, width: 32, height: 32,
              cursor: 'pointer', fontSize: 16, fontWeight: 700, color: '#5a6676',
            }}
          >✕</button>
        </div>

        {/* Corpo */}
        <div style={{ flex: 1, overflow: 'auto', padding: 20, display: 'grid', gap: 20 }}>
          <fieldset style={{ border: '1px solid #d9e0e8', borderRadius: 10, padding: 16, display: 'grid', gap: 14, margin: 0 }}>
            <legend style={{ padding: '0 8px', fontSize: 12.5, fontWeight: 800, color: '#5a6676', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Código do produto
            </legend>

            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <label style={{ fontSize: 13, fontWeight: 700, color: '#5a6676' }}>De</label>
              <select
                value={paramMin}
                onChange={e => setParamMin(e.target.value)}
                style={{ padding: '8px 10px', border: '1px solid #d9e0e8', borderRadius: 7, fontSize: 15, fontWeight: 700 }}
              >
                {nums.map(n => <option key={n} value={n}>{n}</option>)}
              </select>
              <label style={{ fontSize: 13, fontWeight: 700, color: '#5a6676' }}>até</label>
              <select
                value={paramMax}
                onChange={e => setParamMax(e.target.value)}
                style={{ padding: '8px 10px', border: '1px solid #d9e0e8', borderRadius: 7, fontSize: 15, fontWeight: 700 }}
              >
                {nums.map(n => <option key={n} value={n}>{n}</option>)}
              </select>
              <span style={{ fontSize: 13, color: '#5a6676' }}>caracteres</span>
            </div>

            <div style={{ display: 'flex', gap: 8 }} role="radiogroup" aria-label="Tipo do código">
              <button
                type="button"
                role="radio"
                aria-checked={paramTipo === 'numerico'}
                onClick={() => setParamTipo('numerico')}
                style={{
                  flex: 1, padding: '10px 12px', fontSize: 13.5, fontWeight: 700,
                  border: `1px solid ${paramTipo === 'numerico' ? '#1f5fbf' : '#d9e0e8'}`,
                  background: paramTipo === 'numerico' ? '#e7effb' : '#fff',
                  color: paramTipo === 'numerico' ? '#1f5fbf' : '#5a6676',
                  borderRadius: 8, cursor: 'pointer',
                }}
              >Só números</button>
              <button
                type="button"
                role="radio"
                aria-checked={paramTipo === 'alfanumerico'}
                onClick={() => setParamTipo('alfanumerico')}
                style={{
                  flex: 1, padding: '10px 12px', fontSize: 13.5, fontWeight: 700,
                  border: `1px solid ${paramTipo === 'alfanumerico' ? '#1f5fbf' : '#d9e0e8'}`,
                  background: paramTipo === 'alfanumerico' ? '#e7effb' : '#fff',
                  color: paramTipo === 'alfanumerico' ? '#1f5fbf' : '#5a6676',
                  borderRadius: 8, cursor: 'pointer',
                }}
              >Letras e números</button>
            </div>

            <div style={{
              display: 'flex', gap: 10, alignItems: 'center',
              background: '#f6f8fb', border: '1px solid #d9e0e8', borderRadius: 8,
              padding: '10px 12px', fontSize: 12.5,
            }}>
              <span style={{ color: '#5a6676' }}>{regra}</span>
              <span style={{ marginLeft: 'auto', color: '#5a6676' }}>
                Exemplo: <code style={{ fontFamily: 'monospace', fontWeight: 700, color: '#1f5fbf' }}>{exemplo}</code>
              </span>
            </div>

            <p style={{ margin: 0, fontSize: 12, color: '#8b96a6', lineHeight: 1.5 }}>
              Letras sempre em maiúsculas; espaço, acento e símbolo saem enquanto digita. Vale para produtos novos e editados.
            </p>
          </fieldset>
        </div>

        {/* Footer */}
        <div style={{
          display: 'flex', gap: 10, justifyContent: 'flex-end',
          padding: '14px 20px', borderTop: '1px solid #d9e0e8',
        }}>
          <button
            type="button"
            onClick={onCancel}
            style={{
              border: '1px solid #d9e0e8', background: '#fff',
              borderRadius: 8, padding: '10px 18px', fontWeight: 700, fontSize: 14,
              cursor: 'pointer', color: '#5a6676',
            }}
          >Cancelar</button>
          <button
            type="button"
            onClick={onSave}
            style={{
              border: '1px solid #1f5fbf', background: '#1f5fbf', color: '#fff',
              borderRadius: 8, padding: '10px 20px', fontWeight: 800, fontSize: 14,
              cursor: 'pointer',
            }}
          >Salvar parâmetros</button>
        </div>
      </aside>
      <style>{`
        @keyframes slideIn { from { transform: translateX(100%); } to { transform: translateX(0); } }
      `}</style>
    </>
  );
}
