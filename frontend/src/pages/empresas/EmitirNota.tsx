import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle, CheckCircle2, Loader2, Lock, Mail, Pencil, Printer,
  XCircle, Copy, ShieldAlert, Download, Send, X, HelpCircle,
  FolderOpen, ChevronUp, ChevronDown, ArrowUp, FileCheck2,
} from 'lucide-react';
import api from '../../lib/api';

/**
 * Tela de emissão v3 — orientada ao usuário final da loja.
 *
 * A venda vem pronta do InnoSystem (via /integracao/receber-venda) e chega aqui
 * como rascunho (?rascunho=<id>). O operador **não pode editar** — só confere,
 * emite ou exclui e refaz na origem. Editar aqui criaria divergência entre o que
 * o InnoSystem registrou e o que a SEFAZ autorizou.
 *
 * Fluxo dev (JSON colado / entrada manual) foi movido para /emitir/admin
 * (EmitirNotaAdmin.tsx). Cadeado no rodapé abre gaveta técnica com senha.
 */

const SENHA_TECNICA = '010894';

// V14 — rascunho vive 10 min no servidor (ver backend/app/services/scheduler.py
// `_job_expirar_rascunhos` e settings.rascunho_ttl_minutos). A barra azul do
// topo encolhe seguindo o mesmo relógio: `(agora - criado_em)/TTL_MS`.
const TTL_MS = 10 * 60 * 1000;

// Força interpretação UTC quando a string vier sem Z/offset (datetime naive
// do backend em prod — ver memória `project-innofiscal-datetime-utc-serialization-bug`).
function parseUTC(s?: string | null): number {
  if (!s) return 0;
  const temTZ = /[Zz]$|[+-]\d{2}:?\d{2}$/.test(s);
  return new Date(temTZ ? s : s + 'Z').getTime();
}

interface Empresa {
  id: number;
  razao_social: string;
  nome_fantasia: string;
  cnpj: string;
  has_certificado?: boolean;
  has_csc_token?: boolean;
  // NT 10 do Cadastro v2 — toggle "liga/desliga" por modelo. Fonte de verdade
  // pra tela de emissão: só mostra o card do que estiver `true`. CSC/certificado
  // viram só pré-requisito, não gating de UI.
  emite_nfe?: boolean;
  emite_nfce?: boolean;
}

interface Rascunho {
  id: number;
  status: string;
  modelo: string;
  chave_acesso?: string | null;
  numero?: number | null;
  serie?: number | null;
  valor_total: number;
  json_venda: string;
  payload_enviado?: string | null;
  resposta_integradora?: string | null;
  criado_em: string;
}

type Etapa =
  | 'ocioso'          // rascunho carregado, aguardando emissão
  | 'transmitindo'    // enviando pra SEFAZ
  | 'autorizada'
  | 'rejeitada'
  | 'processando'     // NF-e assíncrona, polling
  | 'invalidada';     // erro de validação backend (400)

function fmtMoeda(v: number) {
  return v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function agrupar(chave: string) {
  return chave.replace(/(.{4})/g, '$1 ').trim();
}
function motivoRejeicao(r: any): { motivo: string; cstat: string } {
  if (!r || typeof r !== 'object') return { motivo: '', cstat: '' };
  const aut = r.autorizacao || {};
  const cstat = aut.codigo_status || r.codigo_status || (r.error && r.error.code) || '';
  const motivo =
    aut.motivo_status || r.motivo_status || (r.error && r.error.message) ||
    r.motivo || r.mensagem || (typeof r.erro === 'string' ? r.erro : '') || '';
  return { motivo: String(motivo), cstat: String(cstat) };
}

export default function EmitirNota() {
  const [searchParams] = useSearchParams();
  const rascunhoId = searchParams.get('rascunho');
  // Admin (painel master) manda `?empresa_id=X` pra abrir o emissor
  // na empresa correta em vez da primeira do usuário.
  const empresaIdParam = searchParams.get('empresa_id');

  const [empresas, setEmpresas] = useState<Empresa[]>([]);
  const [empresaId, setEmpresaId] = useState<string>('');
  const [rascunho, setRascunho] = useState<Rascunho | null>(null);
  const [carregandoRascunho, setCarregandoRascunho] = useState<boolean>(!!rascunhoId);
  const [etapa, setEtapa] = useState<Etapa>('ocioso');
  const [notaEmitida, setNotaEmitida] = useState<Rascunho | null>(null);
  const [erroMsg, setErroMsg] = useState<string>('');
  const [pollingActive, setPollingActive] = useState<boolean>(false);

  // Preview / confirmação antes de mandar SEFAZ
  const [previewOpen, setPreviewOpen] = useState<boolean>(false);
  const [previewModelo, setPreviewModelo] = useState<'55' | '65' | null>(null);
  const [previewNumero, setPreviewNumero] = useState<string>('');
  const [previewSerie, setPreviewSerie] = useState<number>(1);
  const [previewFonte, setPreviewFonte] = useState<string>('');
  const [previewLoading, setPreviewLoading] = useState<boolean>(false);
  const [previewErro, setPreviewErro] = useState<string>('');

  // Modal editar endereço do cliente do rascunho
  const [editarEnderecoOpen, setEditarEnderecoOpen] = useState<boolean>(false);

  // Cadeado técnico
  const [gavetaAberta, setGavetaAberta] = useState<boolean>(false);
  const [modalSenhaAberto, setModalSenhaAberto] = useState<boolean>(false);
  const [senhaInput, setSenhaInput] = useState<string>('');
  const [erroSenha, setErroSenha] = useState<string>('');
  const [abaGaveta, setAbaGaveta] = useState<'ent' | 'sai' | 'val' | 'log'>('ent');
  const senhaRef = useRef<HTMLInputElement>(null);

  // Toast simples
  const [toast, setToast] = useState<string>('');
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 2800);
    return () => clearTimeout(t);
  }, [toast]);

  // V14 — estados do fluxo "ticket" ---------------------------------------
  // Operador escolhe modelo (NFC-e/NF-e) direto no ticket.
  const [modeloEscolhido, setModeloEscolhido] = useState<'65' | '55' | null>(null);
  // Modal "Fechar sem emitir?" (substitui o confirm() nativo).
  const [modalDesistirAberto, setModalDesistirAberto] = useState<boolean>(false);
  // Collapse "Ver prévia da nota ▾" pré-emissão
  const [previaAberta, setPreviaAberta] = useState<boolean>(false);
  // Collapse rodapé "Como funciona"
  const [comoFuncionaAberto, setComoFuncionaAberto] = useState<boolean>(true);
  const [pulsarRodape, setPulsarRodape] = useState<boolean>(false);
  const scrollRetornoRef = useRef<number>(0);
  // Barra de tempo — ms restantes recalculado a cada 500ms.
  const [restanteMs, setRestanteMs] = useState<number>(TTL_MS);
  const [tempoExpirado, setTempoExpirado] = useState<boolean>(false);
  // URL blob do PDF real da ACBr (p/ preview iframe + print direto).
  // Carregado só pós-emissão. Reutilizado por Ver prévia + Imprimir.
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string>('');
  const [pdfLoading, setPdfLoading] = useState<boolean>(false);

  // Edição inline da ficha da NF-e — operador preenche o que falta sem abrir
  // o modal "Editar todos". Enviado via PATCH /endereco antes de emitir.
  const [cpfEdit, setCpfEdit] = useState<string>('');
  const [numeroEdit, setNumeroEdit] = useState<string>('');
  const [ieEdit, setIeEdit] = useState<string>('');
  useEffect(() => {
    // Reseta ao trocar de rascunho.
    setCpfEdit('');
    setNumeroEdit('');
    setIeEdit('');
    setModeloEscolhido(null);
  }, [rascunho?.id]);

  // --- Carregamento inicial: empresas + rascunho (se houver) ---
  useEffect(() => {
    api.get('/empresas/').then((res) => {
      setEmpresas(res.data);
      // Se veio empresa_id na URL (fluxo admin "Acessar emissor"), prioriza esse.
      // Fallback pra primeira da lista mantém comportamento antigo do dono comum.
      const idQuery = empresaIdParam && res.data.some((e: Empresa) => String(e.id) === empresaIdParam)
        ? empresaIdParam
        : (res.data.length > 0 ? String(res.data[0].id) : '');
      if (idQuery) setEmpresaId(idQuery);
    }).catch((e) => console.error('Erro empresas:', e));
  }, []);

  useEffect(() => {
    if (!rascunhoId) return;
    setCarregandoRascunho(true);
    api.get(`/integracao/rascunhos/${rascunhoId}`)
      .then((res) => setRascunho(res.data))
      .catch(() => setErroMsg('Não foi possível carregar o rascunho — verifique se ele ainda existe.'))
      .finally(() => setCarregandoRascunho(false));
  }, [rascunhoId]);

  // ESC fecha modal/gaveta
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (previewOpen) setPreviewOpen(false);
      else if (editarEnderecoOpen) setEditarEnderecoOpen(false);
      else if (modalSenhaAberto) setModalSenhaAberto(false);
      else if (gavetaAberta) setGavetaAberta(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [previewOpen, editarEnderecoOpen, modalSenhaAberto, gavetaAberta]);

  // Parse do json_venda pra render de conferência
  const venda = useMemo(() => {
    const fonte = notaEmitida || rascunho;
    if (!fonte) return null;
    try { return JSON.parse(fonte.json_venda); } catch { return null; }
  }, [rascunho, notaEmitida]);

  // --- Preview: pede o próximo nº ao backend e abre modal de confirmação ---
  async function abrirPreview(modelo: '55' | '65') {
    if (!empresaId) { setErroMsg('Selecione uma empresa emissora.'); return; }
    if (!rascunho) { setErroMsg('Nenhuma venda carregada para emitir.'); return; }
    setErroMsg('');
    setPreviewErro('');
    setPreviewModelo(modelo);
    setPreviewLoading(true);
    setPreviewOpen(true);
    try {
      const r = await api.get(`/empresas/${empresaId}/notas/proximo-numero`, { params: { modelo } });
      setPreviewNumero(String(r.data.proximo_numero));
      setPreviewSerie(Number(r.data.serie));
      setPreviewFonte(String(r.data.fonte));
    } catch (e: any) {
      const detail = e?.response?.data?.detail || e?.message || 'Não foi possível calcular o próximo número.';
      setPreviewErro(String(detail));
    } finally {
      setPreviewLoading(false);
    }
  }

  // --- Emissão (chamada só após confirmação no modal de preview) ---
  async function emitir(modelo: '55' | '65', numeroOverride?: number) {
    if (!empresaId) { setErroMsg('Selecione uma empresa emissora.'); return; }
    if (!rascunho) { setErroMsg('Nenhuma venda carregada para emitir.'); return; }
    setErroMsg('');
    setEtapa('transmitindo');
    setPreviewOpen(false);
    try {
      const res = await api.post(`/empresas/${empresaId}/notas/`, {
        json_venda: rascunho.json_venda,
        modelo,
        rascunho_id: parseInt(String(rascunho.id), 10),
        ...(numeroOverride ? { numero_override: numeroOverride } : {}),
      });
      const nota = res.data as Rascunho;
      setNotaEmitida(nota);
      if (nota.status === 'autorizada') setEtapa('autorizada');
      else if (nota.status === 'processando') { setEtapa('processando'); iniciarPolling(nota.id); }
      else setEtapa('rejeitada');
    } catch (e: any) {
      // Erros 400 do backend (ValueError em montar_payload_nfce) chegam com detail
      const detail = e?.response?.data?.detail || e?.message || 'Erro desconhecido';
      setErroMsg(String(detail));
      setEtapa('invalidada');
    }
  }

  function confirmarEmissaoPreview() {
    if (!previewModelo) return;
    // Número é read-only no modal — sempre usa o calculado pelo backend (MAX+1 ou
    // proximo_nnf_inicial_*). Não envia numero_override pra não travar a lógica.
    emitir(previewModelo);
  }

  async function iniciarPolling(notaId: number) {
    setPollingActive(true);
    const tentar = async (i: number): Promise<void> => {
      if (i > 20) { setPollingActive(false); return; }
      await new Promise((r) => setTimeout(r, 3000));
      try {
        const r = await api.get(`/integracao/notas/${notaId}`);
        const nota = r.data as Rascunho;
        setNotaEmitida(nota);
        if (nota.status === 'autorizada') { setEtapa('autorizada'); setPollingActive(false); return; }
        if (nota.status === 'rejeitada' || nota.status === 'cancelada') { setEtapa('rejeitada'); setPollingActive(false); return; }
      } catch { /* ignora, tenta de novo */ }
      return tentar(i + 1);
    };
    tentar(0);
  }

  async function excluirRascunho(silencioso?: boolean) {
    if (!rascunho) return;
    if (!silencioso && !confirm(`Excluir a venda ${rascunho.id}? Ela volta a ficar editável no InnoSystem.`)) return;
    try {
      await api.delete(`/integracao/rascunhos/${rascunho.id}`);
      if (!silencioso) setToast('Venda devolvida ao InnoSystem.');
      setRascunho(null);
    } catch {
      if (!silencioso) setToast('Falha ao excluir — verifique se você tem permissão.');
    }
  }

  // --- V14: fechamento de aba + postMessage pro InnoSystem ---------------
  // Só funciona se a aba foi aberta via window.open() pelo InnoSystem.
  // target="_blank" comum deixa window.opener=null e window.close() é bloqueado
  // pelo browser → nesse caso só mostramos aviso Ctrl+W.
  function fecharAba() {
    try {
      if (window.opener && !window.opener.closed && notaEmitida) {
        window.opener.postMessage(
          {
            type: 'innofiscal:nota_emitida',
            nota_id: notaEmitida.id,
            chave: notaEmitida.chave_acesso || null,
            numero: notaEmitida.numero || null,
            serie: notaEmitida.serie || null,
            modelo: notaEmitida.modelo || null,
          },
          '*' // InnoSystem valida origin do lado dele
        );
      }
    } catch { /* opener pode estar null por COOP */ }
    window.close();
    // Fallback: se o browser não deixou fechar, avisa o operador.
    setTimeout(() => {
      if (!window.closed) {
        setToast('Use o ✕ da aba ou Ctrl+W para fechar.');
      }
    }, 300);
  }

  // --- V14: TTL (barra de 10 min) ----------------------------------------
  useEffect(() => {
    if (!rascunho?.criado_em || notaEmitida || tempoExpirado) return;
    const criado = parseUTC(rascunho.criado_em);
    const tick = () => {
      const passado = Date.now() - criado;
      const restante = Math.max(0, TTL_MS - passado);
      setRestanteMs(restante);
      if (restante <= 0) {
        setTempoExpirado(true);
        excluirRascunho(true).finally(() => fecharAba());
      }
    };
    tick();
    const id = setInterval(tick, 500);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rascunho?.criado_em, notaEmitida, tempoExpirado]);

  // --- V14: beforeunload — tenta deletar o rascunho se operador fechar
  // antes de emitir ou desistir. Best-effort (fetch keepalive); se falhar,
  // o cron de 1min + TTL de 10min no servidor varre.
  useEffect(() => {
    if (notaEmitida) return;
    const handler = () => {
      const id = rascunho?.id;
      if (!id) return;
      const token = localStorage.getItem('@inno:token');
      const base = (import.meta as any).env?.VITE_API_URL || '';
      try {
        fetch(`${base}/integracao/rascunhos/${id}`, {
          method: 'DELETE',
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          keepalive: true,
        });
      } catch { /* best-effort */ }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [rascunho?.id, notaEmitida]);

  // --- V14: carrega PDF real da ACBr (blob URL reutilizado em prévia + print)
  useEffect(() => {
    if (!notaEmitida || !empresaId || etapa !== 'autorizada') return;
    let cancelado = false;
    let urlCriada = '';
    setPdfLoading(true);
    api.get(`/empresas/${empresaId}/notas/${notaEmitida.id}/pdf`, { responseType: 'blob' })
      .then((res) => {
        if (cancelado) return;
        urlCriada = window.URL.createObjectURL(new Blob([res.data], { type: 'application/pdf' }));
        setPdfBlobUrl(urlCriada);
      })
      .catch(() => { if (!cancelado) setToast('Falha ao carregar o PDF da nota.'); })
      .finally(() => { if (!cancelado) setPdfLoading(false); });
    return () => {
      cancelado = true;
      if (urlCriada) window.URL.revokeObjectURL(urlCriada);
    };
  }, [notaEmitida?.id, empresaId, etapa]);

  // Imprime o PDF real: iframe oculto + print() do iframe. Browser abre o diálogo
  // nativo de impressão com o PDF carregado — mesmo UX de clicar imprimir no Chrome.
  function imprimirPdfReal() {
    if (!pdfBlobUrl) {
      setToast('Aguarde o PDF carregar…');
      return;
    }
    // Reusa iframe se já existir pra evitar vazar vários
    let iframe = document.getElementById('inno-print-iframe') as HTMLIFrameElement | null;
    if (!iframe) {
      iframe = document.createElement('iframe');
      iframe.id = 'inno-print-iframe';
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      document.body.appendChild(iframe);
    }
    iframe.onload = () => {
      try {
        iframe!.contentWindow?.focus();
        iframe!.contentWindow?.print();
      } catch {
        setToast('Não consegui abrir a impressão. Baixe o PDF e imprima pelo visualizador.');
      }
    };
    iframe.src = pdfBlobUrl;
  }

  // --- V14: botão "? Dúvidas" rola pro rodapé + pulsa -------------------
  function irParaDuvidas() {
    scrollRetornoRef.current = window.scrollY;
    setComoFuncionaAberto(true);
    setTimeout(() => {
      document.getElementById('como-funciona')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setPulsarRodape(true);
      setTimeout(() => setPulsarRodape(false), 1600);
    }, 60);
  }
  function voltarDoRodape() {
    window.scrollTo({ top: scrollRetornoRef.current, behavior: 'smooth' });
  }

  // --- V14: antes de emitir NF-e, se operador digitou CPF/Número inline,
  // salva no rascunho via PATCH + emite.
  async function emitirComFichaPatch(modelo: '55' | '65') {
    if (modelo === '55' && rascunho) {
      const patches: Record<string, string> = {};
      // CPF/CNPJ vai no cliente, não no endereço — PATCH /endereco só mexe em endereço.
      // Para CPF, chamamos endpoint diferente ou atualizamos venda localmente.
      // Como PATCH /endereco é o único hoje, só mandamos campos de endereço.
      if (numeroEdit.trim()) patches.numero = numeroEdit.trim();
      if (ieEdit.trim()) patches.inscricao_estadual = ieEdit.trim();
      if (Object.keys(patches).length > 0) {
        try {
          const res = await api.patch(`/integracao/rascunhos/${rascunho.id}/endereco`, patches);
          setRascunho(res.data);
        } catch (e: any) {
          setErroMsg(e?.response?.data?.detail || 'Falha ao salvar os dados antes de emitir.');
          return;
        }
      }
      // CPF inline — grava no json_venda localmente (operador escolheu completar aqui).
      // Backend aceita o json_venda passado no POST /notas/, então sobrescrevemos.
      if (cpfEdit.trim() && rascunho) {
        try {
          const venda = JSON.parse(rascunho.json_venda);
          venda.cliente = venda.cliente || {};
          const digito = cpfEdit.replace(/\D/g, '');
          if (digito.length === 14) venda.cliente.cnpj = digito;
          else venda.cliente.cpf = digito;
          setRascunho({ ...rascunho, json_venda: JSON.stringify(venda) });
        } catch { /* json corrompido já foi filtrado antes */ }
      }
    }
    abrirPreview(modelo);
  }

  function abrirCadeado() {
    setSenhaInput(''); setErroSenha('');
    setModalSenhaAberto(true);
    setTimeout(() => senhaRef.current?.focus(), 50);
  }
  function validarSenha() {
    if (senhaInput === SENHA_TECNICA) {
      setModalSenhaAberto(false);
      setGavetaAberta(true);
      setAbaGaveta('ent');
    } else {
      setErroSenha('Senha incorreta. Tente novamente.');
      setSenhaInput('');
      senhaRef.current?.focus();
    }
  }

  // --- V14: checklist de dados por modelo (derivado da venda + edição inline) ---
  const cliente = (venda?.cliente || {}) as any;
  const endereco = (cliente.endereco || {}) as any;
  const faltamNFe = useMemo<string[]>(() => {
    const f: string[] = [];
    const temCpfCnpj = !!(cliente.cpf || cliente.cnpj || cpfEdit.trim());
    if (!temCpfCnpj) f.push('CPF ou CNPJ');
    if (!endereco.numero && !numeroEdit.trim()) f.push('Número');
    if (!endereco.logradouro) f.push('Rua');
    if (!endereco.bairro) f.push('Bairro');
    if (!endereco.cep) f.push('CEP');
    if (!endereco.cidade || !endereco.uf) f.push('Cidade/UF');
    return f;
  }, [cliente, endereco, cpfEdit, numeroEdit]);
  const faltamNFCe: string[] = [];  // NFC-e tolera consumidor anônimo
  const TOTAL_CAMPOS_NFE = 8;        // Nome, CPF/CNPJ, IE, CEP, Rua, Número, Bairro, Cidade/UF
  const prontosNFe = TOTAL_CAMPOS_NFE - faltamNFe.length - (cliente.nome ? 0 : 1);

  // --- Render helpers ---
  const empresaAtual = empresas.find((e) => String(e.id) === empresaId);
  const fonteJson = notaEmitida || rascunho;
  const respostaObj = fonteJson?.resposta_integradora
    ? (() => { try { return JSON.parse(fonteJson.resposta_integradora!); } catch { return null; } })()
    : null;
  const rej = motivoRejeicao(respostaObj);

  return (
    <div className="min-h-screen bg-bg text-ink">
      {/* ===================== Cabeçalho ===================== */}
      <header className="sticky top-0 z-40 bg-ink text-white px-6 py-3 flex flex-wrap gap-4 items-center shadow-lg">
        <div className="font-extrabold text-sm tracking-tight">
          InnoFiscal <span className="text-[#7FA9F5]">/ emissão</span>
        </div>
        <div className="ml-auto flex items-center gap-3 text-xs">
          {empresaAtual && (
            <span className="opacity-80">
              {empresaAtual.nome_fantasia || empresaAtual.razao_social} · CNPJ {empresaAtual.cnpj}
            </span>
          )}
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider bg-ok/20 text-ok">
            <span className="w-1.5 h-1.5 rounded-full bg-ok" /> Produção
          </span>
        </div>
      </header>

      <main className="max-w-[1100px] mx-auto px-6 pt-6 pb-32">
        {/* Seletor de empresa (só relevante em multiempresa) */}
        {empresas.length > 1 && (
          <div className="mb-4 bg-card border border-line rounded-DEFAULT shadow p-3 flex items-center gap-3">
            <label className="text-[10px] font-bold uppercase tracking-wider text-muted">Emissor</label>
            <select
              className="bg-field border border-line rounded-lg px-3 py-2 text-sm flex-1"
              value={empresaId}
              onChange={(e) => setEmpresaId(e.target.value)}
            >
              {empresas.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.nome_fantasia || e.razao_social} · {e.cnpj}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* V14 — botão "? Dúvidas sobre esta tela" (acima do ticket, canto direito) */}
        {rascunho && !notaEmitida && (
          <div className="flex justify-end mb-3">
            <BotaoDuvidas onClick={irParaDuvidas} />
          </div>
        )}

        {/* --- Estado: sem rascunho carregado --- */}
        {!rascunho && !carregandoRascunho && !notaEmitida && (
          <div className="bg-card border border-line rounded-DEFAULT shadow p-8 text-center">
            <div className="mx-auto w-14 h-14 rounded-full bg-i9-tint grid place-items-center mb-3">
              <AlertTriangle className="text-i9" size={26} />
            </div>
            <h3 className="text-lg font-extrabold mb-1">Nenhuma venda carregada</h3>
            <p className="text-sm text-ink-soft max-w-md mx-auto">
              As vendas chegam do InnoSystem pela API de integração. Abra um rascunho pela lista
              de <a href="/documentos/rascunhos" className="text-i9 underline">notas recebidas</a>{' '}
              — ou, se você for da equipe técnica, use a <a href="/emitir/admin" className="text-i9 underline">tela dev</a>.
            </p>
          </div>
        )}

        {/* Loading rascunho */}
        {carregandoRascunho && (
          <div className="bg-card border border-line rounded-DEFAULT shadow p-6 flex items-center gap-3 text-sm text-ink-soft">
            <Loader2 className="animate-spin" size={18} /> Carregando venda…
          </div>
        )}

        {/* ===================== V14: PRÉ-EMISSÃO ===================== */}
        {rascunho && venda && !notaEmitida && etapa !== 'transmitindo' && etapa !== 'processando' && etapa !== 'autorizada' && (
          <div className="bg-card border border-line rounded-DEFAULT shadow overflow-hidden">
            {/* V14 — barra azul do tempo (topo do card, encolhe; âmbar no último minuto) */}
            <BarraTempo
              restanteMs={restanteMs}
              totalMs={TTL_MS}
              pausado={tempoExpirado}
            />

            {/* Topo picotado — ticket */}
            <TicketHeader
              venda={venda}
              rascunho={rascunho}
              onDesistir={() => setModalDesistirAberto(true)}
            />

            <div className="px-6 pb-6">
              {/* Subtítulo: data + resumo + ver itens */}
              <ResumoVenda rascunho={rascunho} venda={venda} />

              {/* QUAL NOTA EMITIR? */}
              <div className="mt-5">
                <div className="text-[11px] font-bold uppercase tracking-widest text-muted mb-3">
                  Qual nota emitir?
                </div>
                <div className={`grid grid-cols-1 gap-3 ${empresaAtual?.emite_nfce && empresaAtual?.emite_nfe ? 'sm:grid-cols-2' : ''}`}>
                  {empresaAtual?.emite_nfce && (
                    <CardNota
                      modelo="nfce"
                      titulo="NFC-e"
                      descricao="Cupom para consumidor final"
                      sugerido
                      faltam={faltamNFCe}
                      selecionado={modeloEscolhido === '65' || (modeloEscolhido === null && !!empresaAtual?.emite_nfce)}
                      onClick={() => setModeloEscolhido('65')}
                    />
                  )}
                  {empresaAtual?.emite_nfe && (
                    <CardNota
                      modelo="nfe"
                      titulo="NF-e"
                      descricao="Nota completa, com dados do cliente"
                      sugerido={!empresaAtual?.emite_nfce}
                      faltam={faltamNFe}
                      selecionado={
                        modeloEscolhido === '55' ||
                        (!empresaAtual?.emite_nfce && modeloEscolhido === null)
                      }
                      onClick={() => setModeloEscolhido('55')}
                    />
                  )}
                </div>
              </div>

              {/* Ficha da cliente — aparece quando NF-e selecionada */}
              {(modeloEscolhido === '55' ||
                (!empresaAtual?.emite_nfce && modeloEscolhido !== '65' && !!empresaAtual?.emite_nfe)) && (
                <FichaCliente
                  venda={venda}
                  cpfEdit={cpfEdit}
                  numeroEdit={numeroEdit}
                  ieEdit={ieEdit}
                  onCpfChange={setCpfEdit}
                  onNumeroChange={setNumeroEdit}
                  onIeChange={setIeEdit}
                  totalCampos={TOTAL_CAMPOS_NFE}
                  prontos={prontosNFe}
                  onEditarTudo={() => setEditarEnderecoOpen(true)}
                />
              )}

              {/* Botão emitir */}
              {(() => {
                const modeloEfetivo: '65' | '55' =
                  modeloEscolhido || (empresaAtual?.emite_nfce ? '65' : '55');
                const faltam = modeloEfetivo === '55' ? faltamNFe : faltamNFCe;
                const label = modeloEfetivo === '55' ? 'NF-e' : 'NFC-e';
                const disabled = faltam.length > 0;
                return (
                  <div className="mt-5">
                    {disabled ? (
                      <div className="w-full py-5 rounded-lg bg-line-soft text-ink-soft text-center font-extrabold text-base">
                        Complete {faltam.length} dado{faltam.length > 1 ? 's' : ''} para emitir a {label}
                      </div>
                    ) : (
                      <button
                        onClick={() => emitirComFichaPatch(modeloEfetivo)}
                        className="w-full py-5 rounded-lg bg-i9 hover:bg-i9-dark text-white font-extrabold text-base flex items-center justify-center gap-2 shadow-lg active:translate-y-px"
                      >
                        Emitir {label}
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-white/15 border border-white/20">
                          Enter
                        </span>
                      </button>
                    )}
                  </div>
                );
              })()}

              {/* Ver prévia da nota ▾ — mockup de como vai sair */}
              <div className="mt-5 pt-4 border-t border-dashed border-line">
                <button
                  onClick={() => setPreviaAberta((v) => !v)}
                  className="inline-flex items-center gap-1 text-sm font-semibold text-ink-soft hover:text-ink"
                >
                  Ver prévia da nota
                  {previaAberta ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </button>
                {previaAberta && (
                  <div className="mt-3">
                    <PreviewArea
                      autorizada={false}
                      nota={null}
                      empresa={empresaAtual}
                      venda={venda}
                      valorTotal={rascunho.valor_total}
                    />
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ===================== Resultado da emissão ===================== */}
        {etapa === 'transmitindo' && (
          <div className="mt-4"><ResultadoTransmitindo /></div>
        )}
        {etapa === 'processando' && (
          <div className="mt-4"><ResultadoProcessando active={pollingActive} /></div>
        )}
        {etapa === 'autorizada' && notaEmitida && venda && (
          <ResultadoAutorizada
            nota={notaEmitida}
            venda={venda}
            pdfBlobUrl={pdfBlobUrl}
            pdfLoading={pdfLoading}
            onBaixarPdf={async () => {
              try {
                const res = await api.get(
                  `/empresas/${empresaId}/notas/${notaEmitida.id}/pdf`,
                  { responseType: 'blob' }
                );
                const url = window.URL.createObjectURL(new Blob([res.data], { type: 'application/pdf' }));
                window.open(url, '_blank');
              } catch {
                setToast('Falha ao baixar o PDF da nota.');
              }
            }}
            onImprimir={imprimirPdfReal}
            onVerDocumentos={() => (window.location.href = '/documentos')}
            onBaixarXml={async () => {
              try {
                const res = await api.get(
                  `/empresas/${empresaId}/notas/${notaEmitida.id}/xml`,
                  { responseType: 'blob' }
                );
                const url = window.URL.createObjectURL(new Blob([res.data]));
                const a = document.createElement('a');
                a.href = url;
                a.setAttribute('download', `${notaEmitida.chave_acesso || `nota-${notaEmitida.id}`}.xml`);
                document.body.appendChild(a);
                a.click();
                a.remove();
              } catch {
                setToast('Falha ao baixar o XML da nota.');
              }
            }}
            onConcluir={fecharAba}
          />
        )}
        {etapa === 'rejeitada' && (
          <div className="mt-4">
            <ResultadoRejeitada motivo={rej.motivo} cstat={rej.cstat} onExcluir={() => excluirRascunho()} />
          </div>
        )}
        {etapa === 'invalidada' && (
          <div className="mt-4">
            <ResultadoInvalidada erro={erroMsg} onExcluir={() => excluirRascunho()} />
          </div>
        )}

        {erroMsg && etapa !== 'invalidada' && (
          <div className="mt-4 bg-warn-tint border border-warn/30 text-warn text-sm p-3 rounded-DEFAULT flex items-start gap-2">
            <AlertCircle size={14} className="mt-0.5" /><span>{erroMsg}</span>
          </div>
        )}

        {/* V14 — Rodapé "Como funciona esta tela" (sempre renderizado; âncora Dúvidas) */}
        {rascunho && (
          <ComoFunciona
            aberto={comoFuncionaAberto}
            onToggle={() => setComoFuncionaAberto((v) => !v)}
            onVoltar={voltarDoRodape}
            pulsar={pulsarRodape}
          />
        )}
      </main>

      {/* ===================== Cadeado JSON (bottom-left) ===================== */}
      <button
        onClick={abrirCadeado}
        title="Área técnica"
        className="fixed left-4 bottom-4 z-50 inline-flex items-center gap-1.5 font-mono text-[11px] font-medium text-muted/70 px-2.5 py-1.5 rounded-lg hover:bg-card hover:text-ink-soft hover:shadow-md transition-colors"
      >
        <Lock size={11} /> JSON
      </button>

      {/* Modal preview: mostra numero/serie/valor antes de mandar SEFAZ.
          Operador pode editar o numero (ex: bater com a numeracao real da empresa
          se migrou de outro ERP). */}
      {previewOpen && (
        <div className="fixed inset-0 bg-ink/60 backdrop-blur-sm z-[100] grid place-items-center p-6"
             onClick={(e) => { if (e.target === e.currentTarget) setPreviewOpen(false); }}>
          <div className="bg-card rounded-DEFAULT p-7 shadow-2xl w-[min(520px,100%)]">
            <div className="w-12 h-12 rounded-xl bg-bg grid place-items-center mb-4">
              <Send size={22} />
            </div>
            <h4 className="text-xl font-extrabold tracking-tight mb-1">
              Confirmar emissão · {previewModelo === '55' ? 'NF-e (mod 55)' : 'NFC-e (mod 65)'}
            </h4>
            <p className="text-sm text-ink-soft mb-5">
              Revise o número. Após enviar à SEFAZ, ele não pode ser reutilizado.
            </p>

            {previewLoading ? (
              <div className="flex items-center gap-2 py-6 text-ink-soft">
                <Loader2 size={16} className="animate-spin" /> Calculando próximo número…
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3 mb-4">
                  <div className="flex flex-col gap-1.5">
                    <label className="text-[10px] font-bold uppercase tracking-wider text-muted">
                      Número (nNF)
                    </label>
                    <input
                      type="text"
                      value={previewNumero}
                      disabled
                      className="bg-line-soft border border-line rounded-lg px-3 py-2.5 text-lg font-mono font-bold text-ink-soft"
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label className="text-[10px] font-bold uppercase tracking-wider text-muted">
                      Série
                    </label>
                    <input
                      type="text"
                      value={previewSerie}
                      disabled
                      className="bg-line-soft border border-line rounded-lg px-3 py-2.5 text-lg font-mono font-bold text-ink-soft"
                    />
                  </div>
                </div>

                {previewFonte === 'migracao' && (
                  <div className="text-[11px] text-ink-soft mb-3 bg-i9-tint border border-i9/20 rounded-lg px-3 py-2">
                    Usando o número inicial cadastrado na empresa (migração de ERP).
                  </div>
                )}

                <div className="bg-bg rounded-lg p-3 mb-4 text-sm">
                  <div className="flex justify-between mb-1">
                    <span className="text-muted">Emissor</span>
                    <b className="text-ink">{empresaAtual?.nome_fantasia || empresaAtual?.razao_social || '—'}</b>
                  </div>
                  <div className="flex justify-between mb-1">
                    <span className="text-muted">Cliente</span>
                    <b className="text-ink">{(venda?.cliente?.nome || 'Consumidor').toString().slice(0, 40)}</b>
                  </div>
                  <div className="flex justify-between pt-1 border-t border-line mt-2">
                    <span className="text-muted font-bold">Valor total</span>
                    <b className="text-lg font-extrabold">R$ {fmtMoeda(Number(rascunho?.valor_total || 0))}</b>
                  </div>
                </div>

                {previewErro && (
                  <div className="text-warn text-xs mb-3 bg-warn-tint border border-warn/30 rounded-lg px-3 py-2">
                    {previewErro}
                  </div>
                )}

                <div className="flex gap-2">
                  <button onClick={() => setPreviewOpen(false)}
                          className="flex-1 py-3 rounded-lg bg-bg text-ink-soft font-extrabold text-sm">
                    Cancelar
                  </button>
                  <button onClick={confirmarEmissaoPreview}
                          disabled={!previewNumero}
                          className="flex-1 py-3 rounded-lg bg-ink text-white font-extrabold text-sm inline-flex items-center justify-center gap-2 disabled:opacity-40">
                    <Send size={14} /> Enviar SEFAZ
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Modal senha */}
      {modalSenhaAberto && (
        <div className="fixed inset-0 bg-ink/60 backdrop-blur-sm z-[100] grid place-items-center p-6"
             onClick={(e) => { if (e.target === e.currentTarget) setModalSenhaAberto(false); }}>
          <div className="bg-card rounded-DEFAULT p-7 shadow-2xl w-[min(460px,100%)]">
            <div className="w-12 h-12 rounded-xl bg-bg grid place-items-center mb-4">
              <Lock size={22} />
            </div>
            <h4 className="text-xl font-extrabold tracking-tight mb-2">Área técnica</h4>
            <p className="text-sm text-ink-soft mb-4">
              Aqui ficam os dados que o InnoSystem enviou e o payload transmitido à SEFAZ. Só
              leitura — nada aqui altera a nota.
            </p>
            <input
              ref={senhaRef}
              type="password"
              inputMode="numeric"
              maxLength={12}
              value={senhaInput}
              onChange={(e) => { setSenhaInput(e.target.value); setErroSenha(''); }}
              onKeyDown={(e) => e.key === 'Enter' && validarSenha()}
              placeholder="••••••"
              className="w-full font-mono text-lg text-center tracking-[0.3em] p-3.5 rounded-lg border-2 border-line bg-field focus:border-i9 focus:bg-white outline-none"
              aria-label="Senha técnica"
              autoComplete="off"
            />
            {erroSenha && <div className="text-warn text-xs mt-2 text-center">{erroSenha}</div>}
            <div className="flex gap-2 mt-5">
              <button onClick={() => setModalSenhaAberto(false)}
                      className="flex-1 py-3 rounded-lg bg-bg text-ink-soft font-extrabold text-sm">
                Cancelar
              </button>
              <button onClick={validarSenha}
                      className="flex-1 py-3 rounded-lg bg-ink text-white font-extrabold text-sm">
                Entrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal editar endereço do cliente do rascunho */}
      {editarEnderecoOpen && rascunho && venda && (
        <EditarEnderecoModal
          rascunhoId={rascunho.id}
          clienteNome={venda.cliente?.nome || ''}
          enderecoAtual={venda.cliente?.endereco || {}}
          inscricaoEstadualAtual={venda.cliente?.inscricao_estadual || ''}
          onFechar={() => setEditarEnderecoOpen(false)}
          onSalvo={(rascunhoAtualizado) => {
            setRascunho(rascunhoAtualizado);
            setEditarEnderecoOpen(false);
            setToast('Endereço atualizado.');
          }}
        />
      )}

      {/* Gaveta técnica */}
      {gavetaAberta && (
        <GavetaTecnica
          jsonEntrada={rascunho?.json_venda || notaEmitida?.json_venda || ''}
          payloadSaida={notaEmitida?.payload_enviado || rascunho?.payload_enviado || ''}
          resposta={notaEmitida?.resposta_integradora || rascunho?.resposta_integradora || ''}
          rascunhoId={rascunho?.id || notaEmitida?.id}
          aba={abaGaveta}
          onAba={setAbaGaveta}
          onFechar={() => setGavetaAberta(false)}
          onCopiar={(txt: string) => {
            navigator.clipboard?.writeText(txt);
            setToast('Copiado para a área de transferência.');
          }}
        />
      )}

      {/* V14 — Modal "Fechar sem emitir a nota?" (substitui o confirm nativo) */}
      {modalDesistirAberto && rascunho && (
        <ModalDesistir
          vendaId={rascunho.id}
          onVoltar={() => setModalDesistirAberto(false)}
          onConfirmar={async () => {
            setModalDesistirAberto(false);
            await excluirRascunho(true);
            fecharAba();
          }}
        />
      )}

      {/* Toast */}
      {toast && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-20 z-[130] bg-ink text-white px-5 py-3 rounded-DEFAULT text-sm shadow-2xl">
          {toast}
        </div>
      )}
    </div>
  );
}

// ==================== Subcomponentes ====================

function AlertCircle(props: any) {
  // reuso do lucide (evita import duplo)
  return <AlertTriangle {...props} />;
}

// (ClienteCard e LinhaTotal removidos no V14 — ficha substitui + totais ficam na prévia)

// ---------------------------------------------------------------------------
// Modal de edição do endereço do cliente do rascunho.
// InnoSystem manda endereço incompleto em algumas vendas — sem cidade/UF/CEP
// NF-e 55 não sai. Este modal permite ajustar os campos aqui sem depender
// do operador reeditar no ERP e re-enviar.
// ---------------------------------------------------------------------------
function EditarEnderecoModal({
  rascunhoId,
  clienteNome,
  enderecoAtual,
  inscricaoEstadualAtual,
  onFechar,
  onSalvo,
}: {
  rascunhoId: number;
  clienteNome: string;
  enderecoAtual: any;
  inscricaoEstadualAtual?: string;
  onFechar: () => void;
  onSalvo: (rascunho: any) => void;
}) {
  const [cep, setCep] = useState<string>(enderecoAtual?.cep || '');
  const [logradouro, setLogradouro] = useState<string>(enderecoAtual?.logradouro || '');
  const [numero, setNumero] = useState<string>(enderecoAtual?.numero || '');
  const [complemento, setComplemento] = useState<string>(enderecoAtual?.complemento || '');
  const [bairro, setBairro] = useState<string>(enderecoAtual?.bairro || '');
  const [cidade, setCidade] = useState<string>(enderecoAtual?.cidade || '');
  const [uf, setUf] = useState<string>((enderecoAtual?.uf || '').toUpperCase());
  const [inscricaoEstadual, setInscricaoEstadual] = useState<string>(inscricaoEstadualAtual || '');
  const [codigoMunicipio, setCodigoMunicipio] = useState<string>(enderecoAtual?.codigo_municipio || '');
  const [buscandoCep, setBuscandoCep] = useState<boolean>(false);
  const [salvando, setSalvando] = useState<boolean>(false);
  const [erro, setErro] = useState<string>('');

  function formatCep(v: string) {
    const d = v.replace(/\D/g, '').slice(0, 8);
    return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
  }

  async function buscarCep(cepValor: string) {
    const limpo = cepValor.replace(/\D/g, '');
    if (limpo.length !== 8) return;
    setBuscandoCep(true);
    try {
      const res = await fetch(`https://viacep.com.br/ws/${limpo}/json/`);
      if (res.ok) {
        const data = await res.json();
        if (!data.erro) {
          if (data.logradouro) setLogradouro(data.logradouro);
          if (data.bairro) setBairro(data.bairro);
          if (data.localidade) setCidade(data.localidade);
          if (data.uf) setUf(String(data.uf).toUpperCase());
          if (data.ibge) setCodigoMunicipio(String(data.ibge));
        }
      }
    } catch {
      /* silencioso — usuário pode preencher manual */
    } finally {
      setBuscandoCep(false);
    }
  }

  async function salvar() {
    setErro('');
    // Validação mínima pra NF-e 55 (evita 400 de payload depois)
    const faltando: string[] = [];
    if (!logradouro.trim()) faltando.push('logradouro');
    if (!bairro.trim()) faltando.push('bairro');
    if (!cidade.trim()) faltando.push('cidade');
    if (!uf.trim() || uf.trim().length !== 2) faltando.push('UF');
    if (!cep.replace(/\D/g, '') || cep.replace(/\D/g, '').length !== 8) faltando.push('CEP');
    if (faltando.length) {
      setErro(`Preencha: ${faltando.join(', ')}.`);
      return;
    }
    setSalvando(true);
    try {
      const body: Record<string, string> = {
        logradouro: logradouro.trim(),
        numero: numero.trim(),
        complemento: complemento.trim(),
        bairro: bairro.trim(),
        cidade: cidade.trim(),
        uf: uf.trim().toUpperCase(),
        cep: cep.replace(/\D/g, ''),
        codigo_municipio: codigoMunicipio.trim(),
      };
      if (inscricaoEstadual.trim()) body.inscricao_estadual = inscricaoEstadual.trim();
      const res = await api.patch(`/integracao/rascunhos/${rascunhoId}/endereco`, body);
      onSalvo(res.data);
    } catch (e: any) {
      setErro(e?.response?.data?.detail || 'Falha ao salvar o endereço.');
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div
      className="fixed inset-0 bg-ink/60 backdrop-blur-sm z-[110] grid place-items-center p-4"
      onClick={(e) => { if (e.target === e.currentTarget) onFechar(); }}
    >
      <div className="bg-card border border-line rounded-DEFAULT shadow-2xl w-full max-w-2xl">
        <div className="flex items-center justify-between p-5 border-b border-line">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-muted mb-0.5">
              Editar endereço · Venda #{rascunhoId}
            </div>
            <h3 className="text-lg font-extrabold">{clienteNome || 'Cliente'}</h3>
          </div>
          <button
            onClick={onFechar}
            className="text-muted hover:text-ink p-1 rounded"
            title="Fechar (Esc)"
          >
            <XCircle size={20} />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* CEP */}
          <div>
            <label className="block text-xs font-bold text-muted uppercase mb-1">CEP</label>
            <div className="flex gap-2">
              <input
                type="text"
                value={cep}
                onChange={(e) => {
                  const f = formatCep(e.target.value);
                  setCep(f);
                  if (f.replace(/\D/g, '').length === 8) buscarCep(f);
                }}
                placeholder="00000-000"
                maxLength={9}
                className="flex-1 border border-line rounded-lg px-3 py-2 text-sm font-mono focus:border-i9 focus:outline-none"
              />
              {buscandoCep && (
                <span className="inline-flex items-center px-2 text-xs text-muted">
                  <Loader2 size={14} className="animate-spin mr-1" /> buscando…
                </span>
              )}
            </div>
            <div className="text-[11px] text-muted mt-1">
              Digite o CEP e a gente preenche o resto (dá pra editar depois).
            </div>
          </div>

          {/* Logradouro + número */}
          <div className="grid grid-cols-[1fr_120px] gap-3">
            <div>
              <label className="block text-xs font-bold text-muted uppercase mb-1">Logradouro</label>
              <input
                type="text"
                value={logradouro}
                onChange={(e) => setLogradouro(e.target.value)}
                className="w-full border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-muted uppercase mb-1">Número</label>
              <input
                type="text"
                value={numero}
                onChange={(e) => setNumero(e.target.value)}
                placeholder="SN"
                className="w-full border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 focus:outline-none"
              />
            </div>
          </div>

          {/* Complemento + bairro */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-muted uppercase mb-1">Complemento</label>
              <input
                type="text"
                value={complemento}
                onChange={(e) => setComplemento(e.target.value)}
                className="w-full border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-muted uppercase mb-1">Bairro</label>
              <input
                type="text"
                value={bairro}
                onChange={(e) => setBairro(e.target.value)}
                className="w-full border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 focus:outline-none"
              />
            </div>
          </div>

          {/* Cidade + UF + código município */}
          <div className="grid grid-cols-[1fr_80px_140px] gap-3">
            <div>
              <label className="block text-xs font-bold text-muted uppercase mb-1">Cidade</label>
              <input
                type="text"
                value={cidade}
                onChange={(e) => setCidade(e.target.value)}
                className="w-full border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-muted uppercase mb-1">UF</label>
              <input
                type="text"
                value={uf}
                onChange={(e) => setUf(e.target.value.toUpperCase().slice(0, 2))}
                maxLength={2}
                className="w-full border border-line rounded-lg px-3 py-2 text-sm font-mono uppercase focus:border-i9 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-muted uppercase mb-1">Cód. IBGE</label>
              <input
                type="text"
                value={codigoMunicipio}
                onChange={(e) => setCodigoMunicipio(e.target.value.replace(/\D/g, '').slice(0, 7))}
                maxLength={7}
                className="w-full border border-line rounded-lg px-3 py-2 text-sm font-mono focus:border-i9 focus:outline-none"
              />
            </div>
          </div>

          {/* Inscrição Estadual — obrigatório para CNPJ contribuinte (cStat 232) */}
          <div>
            <label className="block text-xs font-bold text-muted uppercase mb-1">
              Inscrição Estadual
            </label>
            <input
              type="text"
              value={inscricaoEstadual}
              onChange={(e) => setInscricaoEstadual(e.target.value)}
              placeholder="Ex.: 123456789 ou ISENTO"
              className="w-full border border-line rounded-lg px-3 py-2 text-sm focus:border-i9 focus:outline-none"
            />
            <div className="text-[11px] text-muted mt-1">
              Deixe em branco se for não contribuinte. Para CNPJ contribuinte ICMS: informe o número da IE.
            </div>
          </div>

          {erro && (
            <div className="bg-warn-tint border border-warn/30 text-warn text-sm p-3 rounded-DEFAULT flex items-start gap-2">
              <AlertTriangle size={14} className="mt-0.5" /><span>{erro}</span>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 p-5 border-t border-line">
          <button
            onClick={onFechar}
            disabled={salvando}
            className="px-4 py-2 text-sm font-semibold text-muted hover:text-ink rounded-lg"
          >
            Cancelar
          </button>
          <button
            onClick={salvar}
            disabled={salvando}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-extrabold text-white bg-i9 hover:bg-i9-dark rounded-lg disabled:opacity-40"
          >
            {salvando ? <Loader2 size={14} className="animate-spin" /> : null}
            Salvar endereço
          </button>
        </div>
      </div>
    </div>
  );
}

// (BotaoEmitir removido no V14 — botão único inline no painel)

function ResultadoTransmitindo() {
  const passos = [
    'Conferindo os dados da venda',
    'Assinando com o certificado digital',
    'Enviando para a SEFAZ',
    'Aguardando o número de autorização',
  ];
  return (
    <div className="bg-card border border-line rounded-DEFAULT shadow p-5">
      <h4 className="text-lg font-extrabold tracking-tight mb-1">Transmitindo…</h4>
      <p className="text-sm text-ink-soft mb-4">Não feche esta tela. Leva poucos segundos.</p>
      <ul className="space-y-2">
        {passos.map((p, i) => (
          <li key={i} className="flex items-center gap-2.5 text-sm text-i9">
            <Loader2 size={14} className="animate-spin" /> {p}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ResultadoProcessando({ active }: { active: boolean }) {
  return (
    <div className="bg-pend-tint border border-pend/20 rounded-DEFAULT p-5">
      <h4 className="text-lg font-extrabold tracking-tight text-pend mb-1">Aguardando SEFAZ processar</h4>
      <p className="text-sm text-ink-soft">
        A nota foi enviada e está em fila na SEFAZ. Consulta automática a cada 3 segundos {active && '(polling ativo)'}.
      </p>
    </div>
  );
}

// V14 — Resultado autorizada: check gigante, badges, 3 tiles grandes (PDF /
// Imprimir / Ver em Documentos) + XML discreto + WhatsApp "em breve" + banner
// "Pronto! Pode fechar esta aba." com fechamento real da aba.
function ResultadoAutorizada({
  nota, venda, pdfBlobUrl, pdfLoading, onBaixarPdf, onImprimir, onVerDocumentos, onBaixarXml, onConcluir,
}: {
  nota: Rascunho;
  venda: any;
  pdfBlobUrl: string;
  pdfLoading: boolean;
  onBaixarPdf: () => void;
  onImprimir: () => void;
  onVerDocumentos: () => void;
  onBaixarXml: () => void;
  onConcluir: () => void;
}) {
  const [previaAberta, setPreviaAberta] = useState<boolean>(false);
  const chave = nota.chave_acesso || '';
  const tipoLabel = nota.modelo === '55' ? 'NF-e' : 'NFC-e';
  const hora = (() => {
    const t = parseUTC(nota.criado_em) || Date.now();
    return new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  })();
  const totalCupom = (venda?.itens || []).reduce(
    (s: number, it: any) => s + Number(it.quantidade || 0) * Number(it.valor_unitario || 0),
    0
  );
  const nomeCliente = (venda?.cliente?.nome || 'Consumidor').toString();

  return (
    <div className="mt-4 bg-card border border-line rounded-DEFAULT shadow p-8">
      {/* Cabeçalho — check + título */}
      <div className="text-center">
        <div className="mx-auto w-16 h-16 rounded-full bg-ok grid place-items-center shadow-lg">
          <CheckCircle2 size={34} className="text-white" />
        </div>
        <h3 className="text-2xl font-extrabold tracking-tight mt-3">
          {tipoLabel} nº {nota.numero} autorizada
        </h3>
        <div className="text-sm text-ink-soft mt-1">
          Venda #{nota.id} · {nomeCliente} · <b className="text-ink">R$ {fmtMoeda(totalCupom)}</b>
        </div>
        <div className="flex justify-center gap-2 flex-wrap mt-3">
          <span className="inline-flex items-center gap-1 bg-ok-tint text-ok text-xs font-bold px-2.5 py-1 rounded-full">
            <CheckCircle2 size={12} /> Válida na SEFAZ
          </span>
          <span className="inline-flex items-center text-xs font-semibold bg-bg text-ink-soft px-2.5 py-1 rounded-full">
            hoje {hora}
          </span>
          {nota.serie && (
            <span className="inline-flex items-center text-xs font-semibold bg-bg text-ink-soft px-2.5 py-1 rounded-full">
              série {nota.serie}
            </span>
          )}
        </div>
      </div>

      {/* "E AGORA?" + 3 tiles */}
      <div className="text-center text-[11px] font-bold uppercase tracking-widest text-muted mt-7 mb-3">
        E agora?
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <TileAcao icone={<Download size={28} className="text-[#C85A5A]" />} iconeBg="bg-[#FBE9E9]"
          titulo="Baixar PDF" sub="O cupom em arquivo, para guardar ou enviar"
          onClick={onBaixarPdf} />
        <TileAcao icone={<Printer size={28} />} iconeBg="bg-bg"
          titulo="Imprimir" sub="Abre o cupom pronto para a impressora"
          onClick={onImprimir} />
        <TileAcao icone={<FolderOpen size={28} className="text-white" />} iconeBg="bg-i9"
          titulo="Ver em Documentos" sub="Onde esta nota fica guardada daqui para frente"
          destaque link="Documentos › NFC-e emitidas"
          onClick={onVerDocumentos} />
      </div>

      {/* Nota opcional + XML + WhatsApp (em breve) */}
      <div className="mt-5 bg-bg border border-dashed border-line rounded-DEFAULT p-3 flex items-center justify-between gap-3 flex-wrap text-sm">
        <div className="flex items-center gap-2 text-ink-soft">
          <span>💡</span>
          A nota já está válida. Esses passos são opcionais: você pode fazer depois, direto em Documentos.
        </div>
        <div className="flex items-center gap-3 text-sm">
          <span className="text-muted">Também:</span>
          <button onClick={onBaixarXml} className="text-i9 hover:text-i9-dark font-semibold underline-offset-2 hover:underline">
            baixar XML
          </button>
          <span className="inline-flex items-center gap-1 text-muted">
            enviar por WhatsApp
            <span className="text-[9px] font-bold uppercase tracking-wider bg-line-soft text-muted px-1.5 py-0.5 rounded">
              em breve
            </span>
          </span>
        </div>
      </div>

      {/* Chave + copiar (abaixo, menor) */}
      {chave && (
        <div className="mt-4 flex items-center justify-between gap-3 bg-bg rounded-lg p-3 text-xs">
          <div>
            <div className="font-bold uppercase tracking-wider text-[10px] text-muted mb-0.5">
              Chave de acesso
            </div>
            <div className="font-mono tracking-wider break-all">{agrupar(chave)}</div>
          </div>
          <button
            onClick={() => navigator.clipboard?.writeText(chave)}
            className="inline-flex items-center gap-1 bg-white text-ink border border-line px-2.5 py-1.5 rounded-md hover:bg-bg"
          >
            <Copy size={12} /> copiar
          </button>
        </div>
      )}

      {/* Ver nota — iframe com o PDF real da ACBr */}
      <div className="mt-5 pt-4 border-t border-dashed border-line">
        <button
          onClick={() => setPreviaAberta((v) => !v)}
          disabled={pdfLoading && !pdfBlobUrl}
          className="inline-flex items-center gap-1 text-sm font-semibold text-ink-soft hover:text-ink disabled:opacity-50"
        >
          {pdfLoading && !pdfBlobUrl ? 'Carregando prévia da nota…' : 'Ver nota'}
          {previaAberta ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </button>
        {previaAberta && pdfBlobUrl && (
          <div className="mt-3 border border-line rounded-DEFAULT overflow-hidden bg-bg">
            <iframe
              src={pdfBlobUrl}
              title="Prévia da nota"
              className="w-full h-[600px]"
              style={{ border: 'none' }}
            />
          </div>
        )}
      </div>

      {/* Banner "Pronto! Pode fechar esta aba." */}
      <div className="mt-6 bg-i9-tint border border-i9/20 rounded-DEFAULT p-4 flex items-center gap-3 flex-wrap">
        <div className="w-10 h-10 rounded-xl bg-white grid place-items-center text-i9 flex-shrink-0">
          <FolderOpen size={20} />
        </div>
        <div className="flex-1 min-w-[220px]">
          <b className="block text-sm text-ink">Pronto! A nota está emitida. Pode fechar esta aba.</b>
          <span className="text-xs text-ink-soft">
            O InnoSystem continua aberto na aba ao lado.
          </span>
        </div>
        <button
          onClick={onConcluir}
          className="inline-flex items-center gap-1.5 bg-i9 hover:bg-i9-dark text-white font-extrabold text-sm px-4 py-2.5 rounded-lg"
        >
          <CheckCircle2 size={14} /> Concluir e fechar aba
        </button>
      </div>
    </div>
  );
}

function TileAcao({ icone, iconeBg, titulo, sub, destaque, link, onClick }: {
  icone: any; iconeBg: string; titulo: string; sub: string;
  destaque?: boolean; link?: string; onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`text-left p-4 rounded-lg border transition-all active:translate-y-px ${
        destaque
          ? 'bg-i9-tint border-i9/30 hover:border-i9'
          : 'bg-white border-line hover:border-i9 hover:bg-i9-tint/30'
      }`}
    >
      <div className={`w-12 h-12 rounded-xl grid place-items-center mb-3 ${iconeBg}`}>
        {icone}
      </div>
      <div className="font-extrabold text-base">{titulo}</div>
      <div className="text-xs text-ink-soft mt-0.5">{sub}</div>
      {link && (
        <span className="inline-block mt-2 text-[11px] font-bold text-i9 bg-white border border-i9/30 rounded px-2 py-0.5">
          {link}
        </span>
      )}
    </button>
  );
}

function ResultadoRejeitada({ motivo, cstat, onExcluir }: { motivo: string; cstat: string; onExcluir: () => void }) {
  return (
    <div className="bg-warn-tint border border-warn/30 rounded-DEFAULT p-5">
      <h4 className="text-lg font-extrabold tracking-tight text-warn mb-1 inline-flex items-center gap-2">
        <XCircle size={20} /> A SEFAZ não autorizou esta nota
      </h4>
      <p className="text-sm text-ink-soft mb-3">Nenhum documento foi gerado e nenhum número foi consumido.</p>
      <div className="bg-white/70 rounded-lg p-3">
        {cstat && <div className="font-mono text-[11px] text-warn font-semibold uppercase tracking-wider mb-1">Rejeição {cstat}</div>}
        <div className="text-sm">{motivo || 'Motivo não informado pela SEFAZ.'}</div>
      </div>
      <div className="flex gap-2 flex-wrap mt-4">
        <button onClick={onExcluir}
          className="inline-flex items-center gap-1.5 bg-warn text-white px-3 py-2 rounded-lg text-sm font-semibold">
          Excluir e refazer no InnoSystem
        </button>
      </div>
    </div>
  );
}

function ResultadoInvalidada({ erro, onExcluir }: { erro: string; onExcluir: () => void }) {
  return (
    <div className="bg-warn-tint border border-warn/30 rounded-DEFAULT p-5">
      <h4 className="text-lg font-extrabold tracking-tight text-warn mb-1 inline-flex items-center gap-2">
        <ShieldAlert size={20} /> Esta venda não pôde ser transmitida
      </h4>
      <p className="text-sm text-ink-soft mb-3">Problema detectado antes do envio. A SEFAZ nem foi acionada.</p>
      <div className="bg-white/70 rounded-lg p-3">
        <div className="font-mono text-[11px] text-warn font-semibold uppercase tracking-wider mb-1">Validação interna</div>
        <div className="text-sm whitespace-pre-wrap">{erro}</div>
      </div>
      <div className="flex gap-2 flex-wrap mt-4">
        <button onClick={onExcluir}
          className="inline-flex items-center gap-1.5 bg-warn text-white px-3 py-2 rounded-lg text-sm font-semibold">
          Excluir e refazer no InnoSystem
        </button>
      </div>
    </div>
  );
}

/**
 * Área de preview lateral com toggle Cupom (NFC-e mod 65) / DANFE (NF-e mod 55).
 * Renderiza HTML espelhando o layout real do documento. Antes da autorização
 * é uma PRÉVIA do que vai sair; após autorização mostra chave/protocolo reais.
 */
function PreviewArea({ autorizada, nota, empresa, venda, valorTotal }: any) {
  // Após emissão, força o modelo emitido; antes disso deixa o usuário escolher
  const emitedModelo = (autorizada && nota?.modelo) ? String(nota.modelo) : null;
  const [modelo, setModelo] = useState<'65' | '55'>(
    (emitedModelo === '55' ? '55' : '65')
  );
  useEffect(() => {
    if (emitedModelo === '55' || emitedModelo === '65') setModelo(emitedModelo as any);
  }, [emitedModelo]);

  return (
    <div className="space-y-3">
      {/* Toggle */}
      <div className="bg-card border border-line rounded-DEFAULT shadow p-1 flex gap-1">
        <button
          onClick={() => setModelo('65')}
          disabled={emitedModelo === '55'}
          className={`flex-1 py-2 px-3 rounded text-xs font-bold uppercase tracking-wider transition ${
            modelo === '65' ? 'bg-ink text-white' : 'text-muted hover:bg-bg disabled:opacity-40'
          }`}
        >
          Cupom (NFC-e)
        </button>
        <button
          onClick={() => setModelo('55')}
          disabled={emitedModelo === '65'}
          className={`flex-1 py-2 px-3 rounded text-xs font-bold uppercase tracking-wider transition ${
            modelo === '55' ? 'bg-ink text-white' : 'text-muted hover:bg-bg disabled:opacity-40'
          }`}
        >
          DANFE (NF-e)
        </button>
      </div>

      {/* Selo do estado */}
      <div className="text-[10px] font-bold uppercase tracking-wider text-center">
        {autorizada
          ? <span className="text-ok">✓ Autorizada — como saiu na SEFAZ</span>
          : <span className="text-muted">Prévia — como vai sair ao emitir</span>}
      </div>

      {/* Documento */}
      {modelo === '65'
        ? <CupomNFCePreview autorizada={autorizada} nota={nota} empresa={empresa} venda={venda} valorTotal={valorTotal} />
        : <DanfePreview autorizada={autorizada} nota={nota} empresa={empresa} venda={venda} valorTotal={valorTotal} />
      }

      {/* Ações pós-autorização */}
      {autorizada && (
        <div className="flex justify-center gap-1 flex-wrap">
          <button className="inline-flex items-center gap-1 text-[11px] font-semibold text-ink-soft hover:text-ink px-2.5 py-1.5 rounded hover:bg-card">
            <Printer size={12} /> Imprimir
          </button>
          <button className="inline-flex items-center gap-1 text-[11px] font-semibold text-ink-soft hover:text-ink px-2.5 py-1.5 rounded hover:bg-card">
            <Download size={12} /> PDF
          </button>
          <button className="inline-flex items-center gap-1 text-[11px] font-semibold text-ink-soft hover:text-ink px-2.5 py-1.5 rounded hover:bg-card">
            <Mail size={12} /> E-mail
          </button>
        </div>
      )}
    </div>
  );
}

// -------------- Cupom NFC-e (estilo térmico) --------------
function CupomNFCePreview({ autorizada, nota, empresa, venda }: any) {
  const nomeEmp = (empresa?.nome_fantasia || empresa?.razao_social || 'EMPRESA').toString().toUpperCase();
  const cnpj = empresa?.cnpj || '—';
  const endereco = [empresa?.logradouro, empresa?.numero].filter(Boolean).join(', ');
  const cidade = [empresa?.cidade, empresa?.uf].filter(Boolean).join('/');
  const itens = (venda?.itens || []) as any[];
  const pagamentos = (venda?.pagamentos || []) as any[];
  // Unit vem LÍQUIDO — subtotal = total = Σ(qty × unit). Desconto é decorativo,
  // não sai no cupom fiscal (sairia como -vDesc, mas emissão manda vDesc=0).
  const subtotal = itens.reduce((s, it) => s + Number(it.quantidade || 0) * Number(it.valor_unitario || 0), 0);
  const valorTotal = subtotal;
  const cliente = venda?.cliente;

  return (
    <div className="bg-[#FBFAF7] px-5 py-6 font-mono text-[11px] leading-relaxed text-[#2A2A28] shadow-2xl relative">
      {/* Serrilha superior */}
      <div className="absolute -top-1.5 left-0 right-0 h-1.5"
           style={{ background: 'radial-gradient(circle at 6px -1px, transparent 5px, #FBFAF7 5.5px) 0 0/12px 7px repeat-x' }} />

      {/* Cabeçalho */}
      <div className="text-center pb-2 border-b border-dashed border-[#C9C5BA]">
        <b className="block text-[13px] tracking-wide">{nomeEmp}</b>
        <span className="block text-[10px] text-[#6D6A62]">CNPJ {cnpj}</span>
        {endereco && <span className="block text-[10px] text-[#6D6A62]">{endereco}</span>}
        {cidade && <span className="block text-[10px] text-[#6D6A62]">{cidade}</span>}
      </div>

      {/* Título do documento */}
      <div className="text-center py-2 text-[10px] text-[#6D6A62]">
        DOCUMENTO AUXILIAR DA<br/>NOTA FISCAL DE CONSUMIDOR ELETRÔNICA
      </div>
      <div className="border-b border-dashed border-[#C9C5BA]" />

      {/* Itens */}
      <div className="py-2">
        <div className="flex justify-between text-[10px] text-[#6D6A62] mb-1.5">
          <span>ITEM · CÓD · DESCRIÇÃO</span><span>VALOR</span>
        </div>
        {itens.length === 0
          ? <div className="text-[10px] text-[#6D6A62] italic">(sem itens)</div>
          : itens.map((it, i) => {
            const nome = (it.nome || it.descricao || 'ITEM').toString().toUpperCase().slice(0, 34);
            const qtd = Number(it.quantidade || 0);
            const vu = Number(it.valor_unitario || 0);
            return (
              <div key={i} className="mb-1.5">
                <div>{String(i + 1).padStart(3, '0')} {it.codigo || '—'} {nome}</div>
                <div className="flex justify-between">
                  <span className="pl-4">{qtd} {(it.unidade || 'UN').toUpperCase()} x {fmtMoeda(vu)}</span>
                  <span>{fmtMoeda(qtd * vu)}</span>
                </div>
              </div>
            );
          })}
      </div>
      <div className="border-b border-dashed border-[#C9C5BA]" />

      {/* Totais */}
      <div className="py-2 text-[11px]">
        <div className="flex justify-between"><span>Qtd. total de itens</span><span>{itens.length}</span></div>
        <div className="flex justify-between"><span>Subtotal</span><span>R$ {fmtMoeda(subtotal)}</span></div>
        <div className="flex justify-between font-bold text-[14px] pt-1 mt-1 border-t border-dashed border-[#C9C5BA]">
          <span>TOTAL R$</span><span>{fmtMoeda(valorTotal)}</span>
        </div>
        <div className="mt-1">
          {pagamentos.map((p, i) => (
            <div key={i} className="flex justify-between text-[10px]">
              <span>{labelPagamento(p.meio_pagamento)}</span>
              <span>{fmtMoeda(Number(p.valor || 0))}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="border-b border-dashed border-[#C9C5BA]" />

      {/* Cliente */}
      {cliente && (
        <div className="py-2 text-[10px] text-center">
          CONSUMIDOR: {(cliente.nome || 'NÃO IDENTIFICADO').toUpperCase()}
          {cliente.cpf && <><br/>CPF {cliente.cpf}</>}
          {cliente.cnpj && <><br/>CNPJ {cliente.cnpj}</>}
        </div>
      )}

      {/* Rodapé — chave e QR */}
      <div className="pt-2 text-[10px] text-center text-[#6D6A62] border-t border-dashed border-[#C9C5BA]">
        {autorizada && nota?.chave_acesso ? (
          <>
            <div>Consulte pela chave de acesso em<br/>www.fazenda.<span>[uf]</span>.gov.br/nfce</div>
            <div className="my-2 inline-block bg-white border border-[#DCD8CE] p-1.5">
              <MiniQR />
            </div>
            <div className="tracking-wider break-all text-[9px]">{agrupar(nota.chave_acesso)}</div>
            {nota.numero && <div className="mt-1">Nº {nota.numero} · SÉRIE {nota.serie || 1}</div>}
          </>
        ) : (
          <div className="italic">Chave de acesso, QR e número virão após a autorização</div>
        )}
      </div>

      {/* Selo autorizado */}
      {autorizada && (
        <div className="absolute top-[38%] left-1/2 -translate-x-1/2 -rotate-12 border-4 border-ok text-ok font-extrabold text-lg px-3 py-1 rounded opacity-90 bg-[#FBFAF7]/60 pointer-events-none tracking-wider">
          AUTORIZADA
        </div>
      )}

      {/* Serrilha inferior */}
      <div className="absolute -bottom-1.5 left-0 right-0 h-1.5"
           style={{ background: 'radial-gradient(circle at 6px 8px, transparent 5px, #FBFAF7 5.5px) 0 0/12px 7px repeat-x' }} />
    </div>
  );
}

// -------------- DANFE NF-e mod 55 (simplificado) --------------
function DanfePreview({ autorizada, nota, empresa, venda }: any) {
  const cliente = venda?.cliente;
  const end = cliente?.endereco || {};
  const itens = (venda?.itens || []) as any[];
  // Unit LÍQUIDO — subtotal = total = Σ itens; desconto decorativo não vai no DANFE
  const subtotal = itens.reduce((s, it) => s + Number(it.quantidade || 0) * Number(it.valor_unitario || 0), 0);
  const valorTotal = subtotal;
  const chave = nota?.chave_acesso || '';

  return (
    <div className="bg-white p-2.5 font-mono text-[8.5px] leading-tight text-[#1a1a1a] shadow-2xl relative">
      {/* Canhoto */}
      <div className="border border-[#444] px-2 py-1.5 text-[6.5px] leading-relaxed mb-0.5">
        RECEBEMOS DE <b>{(empresa?.razao_social || 'EMPRESA').toUpperCase()}</b> OS PRODUTOS CONSTANTES DA NOTA FISCAL INDICADA AO LADO
        <div className="flex gap-1 mt-1">
          <div className="border-t border-[#888] flex-1 pt-0.5 text-[5.5px] text-[#666]">DATA</div>
          <div className="border-t border-[#888] flex-[2] pt-0.5 text-[5.5px] text-[#666]">IDENTIFICAÇÃO E ASSINATURA</div>
        </div>
      </div>
      <div className="border-t border-dashed border-[#999] my-1" />

      {/* Cabeçalho principal */}
      <div className="grid grid-cols-[1.5fr_1.1fr_1.9fr] gap-0.5 mb-0.5">
        <div className="border border-[#444] px-1.5 py-1 text-center">
          <b className="block text-[10px]">{(empresa?.nome_fantasia || empresa?.razao_social || 'EMPRESA').toUpperCase()}</b>
          <span className="block text-[6px] text-[#555]">{empresa?.logradouro || '—'}</span>
          <span className="block text-[6px] text-[#555]">
            {[empresa?.cidade, empresa?.uf].filter(Boolean).join('/')}
            {empresa?.cep && ` — ${empresa.cep}`}
          </span>
        </div>
        <div className="border border-[#444] p-1 text-center">
          <b className="block text-[13px] tracking-wider">DANFE</b>
          <span className="block text-[5.5px] text-[#555] leading-tight">Documento Auxiliar da<br/>Nota Fiscal Eletrônica</span>
          <div className="flex justify-center gap-1 text-[6px] my-1 items-center">
            <span>0-ENTRADA</span><span>1-SAÍDA</span>
            <b className="border border-[#444] px-0.5">1</b>
          </div>
          <div className="text-[7px]">
            Nº {nota?.numero ? String(nota.numero).padStart(9, '0') : '—'}<br/>
            SÉRIE {nota?.serie || 1} · FOLHA 1/1
          </div>
        </div>
        <div className="border border-[#444] p-1 flex flex-col justify-between">
          <div className="flex gap-px h-6 mb-1 items-stretch">
            {/* Barras fake determinísticas */}
            {Array.from({ length: 60 }).map((_, i) => (
              <i key={i} className="block bg-black"
                 style={{ width: (i * 7 + 3) % 3 === 0 ? '2px' : '1px', opacity: (i * 11) % 5 === 0 ? 0.3 : 1 }} />
            ))}
          </div>
          <div className="text-[7px] text-center break-all">{chave ? agrupar(chave) : '—'}</div>
          <div className="text-[5.5px] text-[#555] text-center mt-1 leading-tight">
            Consulta em www.nfe.fazenda.gov.br/portal
          </div>
        </div>
      </div>

      {/* Protocolo */}
      <div className="border border-[#444] px-1.5 py-0.5 text-center text-[6.5px] bg-[#F4FAF6] mb-0.5">
        {autorizada
          ? 'PROTOCOLO DE AUTORIZAÇÃO DE USO — autorizada pela SEFAZ'
          : 'PROTOCOLO DE AUTORIZAÇÃO DE USO — aguardando transmissão'}
      </div>

      {/* Destinatário */}
      <div className="bg-[#e8e8e8] border border-[#444] border-b-0 text-[6px] font-bold px-1.5 py-0.5 uppercase tracking-wider mt-1">
        Destinatário / Remetente
      </div>
      <div className="grid grid-cols-[2fr_1fr_1fr] gap-0.5">
        <BoxDanfe rot="Nome / Razão Social" val={(cliente?.nome || '—').toUpperCase()} />
        <BoxDanfe rot={cliente?.cnpj ? 'CNPJ' : 'CPF'} val={cliente?.cnpj || cliente?.cpf || '—'} />
        <BoxDanfe rot="Data de emissão" val={new Date().toLocaleDateString('pt-BR')} />
      </div>
      <div className="grid grid-cols-[2.2fr_1fr_1fr_.9fr] gap-0.5 mt-0.5">
        <BoxDanfe rot="Endereço" val={[end.logradouro, end.numero].filter(Boolean).join(', ') || '—'} />
        <BoxDanfe rot="Município" val={(end.cidade || '—').toUpperCase()} />
        <BoxDanfe rot="CEP" val={end.cep || '—'} />
        <BoxDanfe rot="UF" val={(end.uf || '—').toUpperCase()} />
      </div>

      {/* Cálculo do imposto (simplificado) */}
      <div className="bg-[#e8e8e8] border border-[#444] border-b-0 text-[6px] font-bold px-1.5 py-0.5 uppercase tracking-wider mt-1">
        Cálculo do Imposto
      </div>
      <div className="grid grid-cols-4 gap-0.5">
        <BoxDanfe rot="Base de cálculo ICMS" val="0,00" />
        <BoxDanfe rot="Valor do ICMS" val="0,00" />
        <BoxDanfe rot="Valor dos produtos" val={fmtMoeda(subtotal)} />
        <BoxDanfe rot="Desconto" val="0,00" />
      </div>
      <div className="grid grid-cols-4 gap-0.5 mt-0.5">
        <BoxDanfe rot="Valor do frete" val="0,00" />
        <BoxDanfe rot="Outras despesas" val="0,00" />
        <BoxDanfe rot="Valor do IPI" val="0,00" />
        <BoxDanfe rot="Total da nota" val={fmtMoeda(valorTotal)} destaque />
      </div>

      {/* Produtos */}
      <div className="bg-[#e8e8e8] border border-[#444] border-b-0 text-[6px] font-bold px-1.5 py-0.5 uppercase tracking-wider mt-1">
        Dados dos Produtos / Serviços
      </div>
      <table className="w-full border-collapse text-[6.5px]">
        <thead>
          <tr>
            {['Código', 'Descrição', 'NCM', 'CFOP', 'Un', 'Qtd', 'V.Unit', 'V.Total'].map((h) => (
              <th key={h} className="bg-[#eee] border border-[#444] px-1 py-0.5 font-bold text-[5.5px] uppercase">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {itens.length === 0 ? (
            <tr><td colSpan={8} className="border border-[#444] px-1 py-0.5 italic text-center text-[#666]">(sem itens)</td></tr>
          ) : itens.map((it, i) => {
            const qtd = Number(it.quantidade || 0);
            const vu = Number(it.valor_unitario || 0);
            return (
              <tr key={i}>
                <td className="border border-[#444] px-1 py-0.5">{it.codigo || '—'}</td>
                <td className="border border-[#444] px-1 py-0.5">{(it.nome || it.descricao || 'ITEM').toString().toUpperCase()}</td>
                <td className="border border-[#444] px-1 py-0.5">{(it.ncm || '').toString().slice(0, 8) || '—'}</td>
                <td className="border border-[#444] px-1 py-0.5">{it.cfop || '—'}</td>
                <td className="border border-[#444] px-1 py-0.5">{(it.unidade || 'UN').toUpperCase()}</td>
                <td className="border border-[#444] px-1 py-0.5 text-right">{qtd}</td>
                <td className="border border-[#444] px-1 py-0.5 text-right">{fmtMoeda(vu)}</td>
                <td className="border border-[#444] px-1 py-0.5 text-right">{fmtMoeda(qtd * vu)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {/* Selo autorizado */}
      {autorizada && (
        <div className="absolute top-[42%] left-1/2 -translate-x-1/2 -rotate-12 border-4 border-ok text-ok font-extrabold text-xl px-4 py-1 rounded opacity-90 bg-white/70 pointer-events-none tracking-wider">
          AUTORIZADA
        </div>
      )}
    </div>
  );
}

function BoxDanfe({ rot, val, destaque }: { rot: string; val: string; destaque?: boolean }) {
  return (
    <div className={`border border-[#444] px-1 py-0.5 ${destaque ? 'bg-[#F2F5FA]' : ''}`}>
      <span className="block text-[5.5px] text-[#555] uppercase tracking-wider leading-none">{rot}</span>
      <span className={`block text-[8px] whitespace-nowrap overflow-hidden text-ellipsis ${destaque ? 'font-bold' : ''}`}>{val}</span>
    </div>
  );
}

// QR fake determinístico — só visual, não escaneável
function MiniQR() {
  const s = 21;
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const cels: ReactElement[] = [];
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const canto = (x < 7 && y < 7) || (x > s - 8 && y < 7) || (x < 7 && y > s - 8);
    const on = canto
      ? (x % 6 === 0 || y % 6 === 0 || (x > 1 && x < 5 && y > 1 && y < 5) || (x > s - 7 && x < s - 2 && y > 1 && y < 5) || (x > 1 && x < 5 && y > s - 7 && y < s - 2))
      : rnd() > 0.52;
    if (on) cels.push(<rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} />);
  }
  return <svg viewBox={`0 0 ${s} ${s}`} width={68} height={68} fill="#111">{cels}</svg>;
}


function labelPagamento(cod: string): string {
  const map: Record<string, string> = {
    '01': 'Dinheiro', '02': 'Cheque', '03': 'Crédito', '04': 'Débito', '05': 'Crédito Loja',
    '10': 'Vale Alimentação', '11': 'Vale Refeição', '12': 'Vale Presente', '13': 'Vale Combustível',
    '15': 'Boleto', '17': 'PIX', '18': 'Transferência bancária', '19': 'Cashback', '90': 'Sem pagamento', '99': 'Outros',
  };
  return map[String(cod)] || `Meio ${cod}`;
}

// ==================== Gaveta técnica ====================
function GavetaTecnica({
  jsonEntrada, payloadSaida, resposta, rascunhoId, aba, onAba, onFechar, onCopiar,
}: {
  jsonEntrada: string;
  payloadSaida: string;
  resposta: string;
  rascunhoId?: number;
  aba: 'ent' | 'sai' | 'val' | 'log';
  onAba: (a: 'ent' | 'sai' | 'val' | 'log') => void;
  onFechar: () => void;
  onCopiar: (txt: string) => void;
}) {
  const pretty = (raw: string) => {
    try { return JSON.stringify(JSON.parse(raw), null, 2); } catch { return raw || '(vazio)'; }
  };
  const respostaJson = pretty(resposta);
  const respostaObj = resposta ? (() => { try { return JSON.parse(resposta); } catch { return {}; } })() : {};

  const validacoes = [
    ['INN-101', 'Forma de pagamento na tabela tPag', check(!!jsonEntrada && !!getIn(jsonEntrada, ['pagamentos', 0, 'meio_pagamento']))],
    ['INN-102', 'NCM presente em todos os itens', check(false, 'depende da regra fiscal — validado no montar_payload_nfce')],
    ['INN-103', 'CPF/CNPJ do destinatário válido', check(!!getIn(jsonEntrada, ['cliente', 'cpf']) || !!getIn(jsonEntrada, ['cliente', 'cnpj']))],
    ['INN-109', 'Endereço completo (só NF-e)', check(!!getIn(jsonEntrada, ['cliente', 'endereco', 'logradouro']))],
    ['INN-110', 'Rascunho existente', check(!!rascunhoId)],
  ];

  return (
    <div className="fixed top-0 right-0 bottom-0 w-[min(620px,100%)] bg-[#0A1729] text-[#DCE6F5] z-[110] flex flex-col shadow-2xl animate-slide-in">
      <header className="px-6 py-5 border-b border-white/10 flex items-center gap-3">
        <div>
          <h4 className="font-extrabold text-base tracking-tight m-0">
            Área técnica {rascunhoId ? `· venda #${rascunhoId}` : ''}
          </h4>
          <div className="text-xs text-[#7D93B4] mt-0.5">
            Acesso registrado · {new Date().toLocaleString('pt-BR')}
          </div>
        </div>
        <button onClick={onFechar} className="ml-auto text-[#7D93B4] hover:text-white text-2xl px-2 rounded">×</button>
      </header>

      <div className="flex gap-1 px-6 pt-3 flex-wrap">
        {[
          ['ent', 'Como chegou'],
          ['sai', 'Como foi enviado'],
          ['val', 'Validações'],
          ['log', 'Linha do tempo'],
        ].map(([id, label]) => (
          <button
            key={id}
            onClick={() => onAba(id as any)}
            className={`text-xs font-semibold px-3 py-2 rounded-lg ${
              aba === id ? 'bg-white/10 text-white' : 'text-[#7D93B4] hover:text-white'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-auto px-6 py-4">
        {aba === 'ent' && (
          <>
            <div className="bg-gold/20 text-[#E8B45E] rounded-lg p-3 text-xs mb-3 leading-relaxed">
              Payload bruto recebido do InnoSystem. Só leitura — pra corrigir, exclua a venda e refaça na origem.
            </div>
            <pre className="font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words bg-black/30 rounded-DEFAULT p-4 text-[#C8D6EC] max-h-full">
              {pretty(jsonEntrada)}
            </pre>
          </>
        )}
        {aba === 'sai' && (
          <>
            <div className="bg-i9/25 text-[#9DBEFB] rounded-lg p-3 text-xs mb-3 leading-relaxed">
              Payload já mapeado para o layout da SEFAZ. Só existe depois de tentar emitir.
            </div>
            <pre className="font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words bg-black/30 rounded-DEFAULT p-4 text-[#C8D6EC] max-h-full">
              {payloadSaida ? pretty(payloadSaida) : '(ainda não transmitido)'}
            </pre>
          </>
        )}
        {aba === 'val' && (
          <>
            <div className="bg-gold/20 text-[#E8B45E] rounded-lg p-3 text-xs mb-3 leading-relaxed">
              Checagens rápidas do payload. Regras completas (INN-101..110) rodam no backend.
            </div>
            <div className="space-y-0">
              {validacoes.map(([cod, desc, res]: any, i) => (
                <div key={i} className={`flex gap-3 items-start py-2.5 border-b border-white/5 text-xs ${res.ok ? '' : 'text-[#F0B0A4]'}`}>
                  <span className={`w-5 h-5 rounded-full grid place-items-center flex-shrink-0 mt-0.5 ${res.ok ? 'bg-ok/20 text-ok' : 'bg-warn/25 text-[#F08D7E]'}`}>
                    {res.ok ? <CheckCircle2 size={12}/> : <XCircle size={12}/>}
                  </span>
                  <span className="font-mono text-[#7D93B4] w-16 flex-shrink-0">{cod}</span>
                  <span className="flex-1">
                    {desc}
                    <span className="block text-[#7D93B4] text-[11px] mt-0.5">{res.detalhe}</span>
                  </span>
                </div>
              ))}
            </div>
          </>
        )}
        {aba === 'log' && (
          <>
            <div className="bg-white/5 text-[#9DB3D1] rounded-lg p-3 text-xs mb-3 leading-relaxed">
              Resposta da ACBr/SEFAZ (bruta). Vazia se ainda não transmitiu.
            </div>
            <pre className="font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words bg-black/30 rounded-DEFAULT p-4 text-[#C8D6EC] max-h-full">
              {resposta ? respostaJson : '(sem resposta ainda)'}
            </pre>
            {respostaObj?.autorizacao?.motivo_status && (
              <div className="mt-3 text-xs text-[#B7C9E4]">
                <b>cStat {respostaObj.autorizacao.codigo_status}:</b> {respostaObj.autorizacao.motivo_status}
              </div>
            )}
          </>
        )}
      </div>

      <div className="px-6 py-4 border-t border-white/10 flex gap-2 flex-wrap">
        <button
          onClick={() => onCopiar(aba === 'ent' ? pretty(jsonEntrada) : aba === 'sai' ? pretty(payloadSaida) : respostaJson)}
          className="text-xs font-semibold px-3 py-2 rounded-lg bg-white/10 text-[#C8D6EC] hover:bg-white/20"
        >
          Copiar JSON desta aba
        </button>
      </div>
    </div>
  );
}

function getIn(rawJson: string, path: (string | number)[]) {
  try {
    let cur: any = JSON.parse(rawJson);
    for (const k of path) {
      if (cur == null) return null;
      cur = cur[k as any];
    }
    return cur;
  } catch {
    return null;
  }
}
function check(ok: boolean, detalhe?: string) { return { ok, detalhe: detalhe || (ok ? 'OK' : 'Verificar') }; }

// ==================== V14: componentes novos ====================

// Barra fina DENTRO do card do ticket (topo do painel). Encolhe conforme o
// tempo passa; vira âmbar no último minuto. Pausada = não desenha nada.
function BarraTempo({ restanteMs, totalMs, pausado }: {
  restanteMs: number; totalMs: number; pausado: boolean;
}) {
  if (pausado) return null;
  const pct = Math.max(0, Math.min(100, (restanteMs / totalMs) * 100));
  const ambar = restanteMs <= 60_000; // último minuto
  return (
    <div
      className="h-1 bg-line-soft overflow-hidden"
      aria-label="Tempo restante para decidir"
    >
      <div
        className={`h-full transition-[width,background-color] duration-500 ease-linear ${
          ambar ? 'bg-amber-500' : 'bg-i9'
        }`}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

function BotaoDuvidas({ onClick }: { onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="inline-flex items-center gap-2 bg-i9-tint text-i9 border border-i9/20 hover:bg-i9/15 font-bold text-sm px-4 py-2 rounded-full"
    >
      <span className="w-5 h-5 rounded-full bg-i9/20 grid place-items-center">
        <HelpCircle size={12} />
      </span>
      Dúvidas sobre esta tela
    </button>
  );
}

// Topo "ticket" — serrilha vertical entre os dois lados (border-dashed).
function TicketHeader({ venda, rascunho, onDesistir }: {
  venda: any; rascunho: Rascunho; onDesistir: () => void;
}) {
  const cliente = venda?.cliente?.nome || 'Consumidor';
  const total = (venda?.itens || []).reduce(
    (s: number, it: any) => s + Number(it.quantidade || 0) * Number(it.valor_unitario || 0),
    0
  );
  const numVenda = venda?.numero_pedido_externo || venda?.numero_venda || rascunho.id;
  return (
    <div className="relative">
      {/* Semicírculo esquerdo e direito que simulam a borda do ticket */}
      <div className="absolute left-[-10px] top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-bg border border-line" />
      <div className="absolute right-[-10px] top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-bg border border-line" />
      <div className="flex items-stretch gap-0">
        {/* Lado esquerdo */}
        <div className="flex-1 p-6">
          <div className="text-[10px] font-bold uppercase tracking-widest text-muted mb-1">
            Você trouxe do InnoSystem
          </div>
          <div className="text-xl sm:text-2xl font-extrabold tracking-tight">
            Venda #{numVenda} · {cliente} · R$ {fmtMoeda(total)}
          </div>
          <div className="text-sm text-ink-soft mt-1">Escolha abaixo o tipo de nota e emita.</div>
        </div>
        {/* Serrilha vertical */}
        <div className="relative px-0">
          <div className="h-full border-l-2 border-dashed border-line" />
        </div>
        {/* Lado direito — Desistir */}
        <div className="flex flex-col items-center justify-center gap-1 px-6 py-6">
          <button
            onClick={onDesistir}
            className="inline-flex items-center gap-1.5 border border-line bg-white hover:bg-bg px-4 py-2 rounded-lg font-bold text-sm"
          >
            <X size={14} /> Desistir
          </button>
          <span className="text-[10px] text-muted mt-0.5">nada fica salvo</span>
        </div>
      </div>
      {/* Linha de reforço "só decidir" */}
      <div className="px-6 pb-4 -mt-2 text-[11px] text-ink-soft italic">
        Esta tela é só para decidir. Se fechar, é como se não tivesse aberto.
      </div>
    </div>
  );
}

function ResumoVenda({ rascunho, venda }: { rascunho: Rascunho; venda: any }) {
  const [verItens, setVerItens] = useState(false);
  const criado = parseUTC(rascunho.criado_em) || Date.now();
  const hoje = new Date();
  const data = new Date(criado);
  const mesmoDia = data.toDateString() === hoje.toDateString();
  const quando = mesmoDia
    ? `Venda de hoje, ${data.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
    : `Venda de ${data.toLocaleString('pt-BR')}`;
  const nItens = (venda?.itens || []).length;
  const pagamento = (venda?.pagamentos || [])[0];
  const metodo = pagamento ? labelPagamento(pagamento.meio_pagamento) : '—';
  const temDesconto = Number(venda?.desconto || 0) > 0;
  return (
    <div className="text-xs text-ink-soft mt-1 flex items-center gap-2 flex-wrap">
      <span>
        {quando} · {nItens} item{nItens > 1 ? 'ns' : ''} · {metodo}
        {temDesconto && ' · desconto já aplicado'}
      </span>
      <button
        onClick={() => setVerItens((v) => !v)}
        className="font-bold text-i9 hover:text-i9-dark"
      >
        {verItens ? 'esconder itens' : 'ver itens'}
      </button>
      {verItens && (
        <div className="w-full mt-2 bg-bg rounded-lg p-3 text-xs">
          {(venda.itens || []).map((it: any, i: number) => (
            <div key={i} className="flex justify-between py-1 border-b last:border-b-0 border-line">
              <span className="truncate pr-2">
                {i + 1}. {(it.nome || it.descricao || 'ITEM')} ·{' '}
                {it.quantidade} {(it.unidade || 'UN').toUpperCase()}
              </span>
              <span className="font-mono">
                R$ {fmtMoeda(Number(it.quantidade || 0) * Number(it.valor_unitario || 0))}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// Cartão radio com badge "Sugerido" e pills de "Falta:".
function CardNota({
  modelo: _modelo, titulo, descricao, sugerido, faltam, selecionado, onClick,
}: {
  modelo: 'nfce' | 'nfe';
  titulo: string; descricao: string;
  sugerido?: boolean; faltam: string[];
  selecionado: boolean; onClick: () => void;
}) {
  const pronto = faltam.length === 0;
  return (
    <button
      type="button"
      onClick={onClick}
      className={`relative text-left p-5 rounded-DEFAULT border-2 transition-all ${
        selecionado ? 'border-i9 bg-white shadow-sm' : 'border-line bg-white hover:border-i9/40'
      }`}
    >
      {sugerido && (
        <span className="absolute -top-2.5 left-5 bg-ok-tint text-ok text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border border-ok/40">
          ✓ Sugerido
        </span>
      )}
      <div className="flex items-start gap-3">
        <span
          className={`mt-0.5 w-5 h-5 rounded-full border-2 grid place-items-center flex-shrink-0 ${
            selecionado ? 'border-i9' : 'border-line'
          }`}
        >
          {selecionado && <span className="w-2.5 h-2.5 rounded-full bg-i9" />}
        </span>
        <div className="flex-1 min-w-0">
          <div className="text-xl font-extrabold tracking-tight">{titulo}</div>
          <div className="text-xs text-ink-soft mt-0.5">{descricao}</div>
          {pronto ? (
            <div className="text-ok text-sm font-bold mt-3 inline-flex items-center gap-1">
              <CheckCircle2 size={14} /> Pronta para emitir
            </div>
          ) : (
            <div className="mt-3 flex items-center gap-1.5 flex-wrap text-xs">
              <span className="font-bold text-[#8A6400]">Falta:</span>
              {faltam.map((f) => (
                <span
                  key={f}
                  className="bg-[#FFF2CB] text-[#7A5A00] font-semibold px-2 py-0.5 rounded-full border border-[#F0D590]"
                >
                  {f}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </button>
  );
}

// Ficha da cliente da NF-e — grid 2 colunas, campos faltantes como input amarelo.
function FichaCliente({
  venda, cpfEdit, numeroEdit, ieEdit, onCpfChange, onNumeroChange, onIeChange,
  totalCampos, prontos, onEditarTudo,
}: {
  venda: any;
  cpfEdit: string; numeroEdit: string; ieEdit: string;
  onCpfChange: (v: string) => void; onNumeroChange: (v: string) => void; onIeChange: (v: string) => void;
  totalCampos: number; prontos: number;
  onEditarTudo: () => void;
}) {
  const cliente = (venda?.cliente || {}) as any;
  const end = (cliente.endereco || {}) as any;
  const temCpfCnpj = !!(cliente.cpf || cliente.cnpj);
  const temCnpj = !!(cliente.cnpj || (cliente.cpf && cliente.cpf.replace(/\D/g,'').length === 14));
  const pct = Math.max(0, Math.min(100, (prontos / totalCampos) * 100));
  return (
    <div className="mt-5 bg-bg border border-line rounded-DEFAULT p-5">
      <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
        <h4 className="font-extrabold text-base">Dados da cliente para a NF-e</h4>
        <div className="flex items-center gap-3">
          <span className="text-sm text-ink-soft">
            <b className="text-ink">{prontos}</b> de {totalCampos} prontos
          </span>
          <div className="w-24 h-1.5 bg-line rounded-full overflow-hidden">
            <div className="h-full bg-ok rounded-full transition-all" style={{ width: `${pct}%` }} />
          </div>
          <button
            onClick={onEditarTudo}
            className="inline-flex items-center gap-1 text-xs font-bold text-i9 hover:text-i9-dark bg-white border border-i9/30 px-3 py-1.5 rounded-md"
          >
            <Pencil size={11} /> Editar todos
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 text-sm">
        <CampoFicha label="Nome" valor={cliente.nome || '—'} ok={!!cliente.nome} />

        {temCpfCnpj ? (
          <CampoFicha
            label={cliente.cnpj ? 'CNPJ' : 'CPF'}
            valor={cliente.cnpj || cliente.cpf || '—'}
            ok
          />
        ) : (
          <CampoFichaInput
            label="CPF ou CNPJ"
            valor={cpfEdit}
            placeholder="000.000.000-00"
            onChange={onCpfChange}
          />
        )}

        {temCnpj ? (
          cliente.inscricao_estadual ? (
            <CampoFicha label="Inscrição estadual" valor={cliente.inscricao_estadual} ok />
          ) : (
            <CampoFichaInput
              label="Inscrição estadual"
              valor={ieEdit}
              placeholder="IE ou ISENTO"
              onChange={onIeChange}
            />
          )
        ) : (
          <CampoFicha label="Inscrição estadual" valor="Não aplicável" ok />
        )}

        {end.cep
          ? <CampoFicha label="CEP" valor={end.cep} ok />
          : <CampoFichaMissing label="CEP" />}

        {end.logradouro
          ? <CampoFicha label="Rua" valor={end.logradouro} ok />
          : <CampoFichaMissing label="Rua" />}

        {end.numero
          ? <CampoFicha label="Número" valor={end.numero} ok />
          : <CampoFichaInput label="Número" valor={numeroEdit} placeholder="Ex.: 120" onChange={onNumeroChange} />}

        {end.bairro
          ? <CampoFicha label="Bairro" valor={end.bairro} ok />
          : <CampoFichaMissing label="Bairro" />}

        <CampoFicha
          label="Cidade / UF"
          valor={end.cidade && end.uf ? `${end.cidade} / ${String(end.uf).toUpperCase()}` : '—'}
          ok={!!(end.cidade && end.uf)}
        />
      </div>

      <div className="mt-4 text-[11px] text-ink-soft italic">
        Vieram do cadastro do InnoSystem. O que você completar aqui vale só para esta nota.
      </div>
    </div>
  );
}

function CampoFicha({ label, valor, ok }: { label: string; valor: string; ok: boolean }) {
  return (
    <div>
      <div className="text-[11px] font-semibold text-muted">{label}</div>
      <div className="font-bold text-sm mt-0.5">
        {ok ? <span className="text-ok mr-1">✓</span> : null}
        {valor}
      </div>
    </div>
  );
}

function CampoFichaMissing({ label }: { label: string }) {
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-[#8A6400]">{label}</span>
        <span className="text-[10px] font-bold text-[#8A6400] bg-[#FFF2CB] px-1.5 rounded">falta</span>
      </div>
      <div className="text-sm text-[#8A6400] mt-0.5 italic">use "Editar todos" para preencher</div>
    </div>
  );
}

function CampoFichaInput({
  label, valor, placeholder, onChange,
}: { label: string; valor: string; placeholder: string; onChange: (v: string) => void }) {
  return (
    <div className="bg-[#FFF8E0] border border-[#F0D590] rounded-md p-2 -m-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-[#8A6400]">{label}</span>
        <span className="text-[10px] font-bold text-[#8A6400]">falta</span>
      </div>
      <input
        type="text"
        value={valor}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="mt-1 w-full border border-[#D6B358] rounded px-2 py-1 text-sm font-mono bg-white focus:border-i9 focus:outline-none"
      />
    </div>
  );
}

function ComoFunciona({ aberto, onToggle, onVoltar, pulsar }: {
  aberto: boolean; onToggle: () => void; onVoltar: () => void; pulsar: boolean;
}) {
  return (
    <div
      id="como-funciona"
      className={`mt-8 bg-card border border-line rounded-DEFAULT shadow transition-shadow ${
        pulsar ? 'ring-4 ring-i9/40 animate-pulse' : ''
      }`}
    >
      <button
        onClick={onToggle}
        className="w-full px-5 py-4 flex items-center gap-3 text-left"
      >
        <span className="w-8 h-8 rounded-lg bg-i9-tint text-i9 grid place-items-center">
          <HelpCircle size={16} />
        </span>
        <span className="font-extrabold text-base flex-1">Como funciona esta tela</span>
        {aberto ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
      </button>

      {aberto && (
        <div className="px-5 pb-5 border-t border-line pt-5">
          {/* Fluxograma 3 passos */}
          <div className="flex items-center gap-2 flex-wrap text-sm">
            <ChipPasso num={1} texto="Escolha NFC-e ou NF-e" />
            <span className="text-muted">→</span>
            <ChipPasso num={2} texto="Emitiu: fica em Documentos" verde />
            <span className="text-muted">ou</span>
            <ChipPasso ico={<X size={12} />} texto="Desistiu (no ticket): nada fica salvo" />
          </div>

          {/* 3 FAQs */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-5">
            <FaqCard
              esquerda={<div className="w-6 h-[3px] bg-i9 rounded-full" />}
              titulo="Barra azul do topo"
              texto="10 minutos; no último, dá para pedir mais tempo. Depois, a tela fecha."
            />
            <FaqCard
              esquerda={<span className="text-[10px] font-bold bg-[#FFF2CB] text-[#8A6400] px-1.5 py-0.5 rounded border border-[#F0D590]">CPF</span>}
              titulo="NF-e: complete o amarelo"
              texto="O que vem em amarelo precisa ser preenchido antes de a nota sair."
            />
            <FaqCard
              esquerda={<ArrowUp size={16} className="text-ink-soft -rotate-90" />}
              titulo="Fechou sem querer?"
              texto="Traga a venda de novo pelo InnoSystem. Nada aqui ficou gravado."
            />
          </div>

          <div className="flex items-center justify-center gap-3 mt-5">
            <button
              onClick={onVoltar}
              className="inline-flex items-center gap-1.5 bg-i9-tint text-i9 border border-i9/20 hover:bg-i9/15 font-bold text-sm px-4 py-2 rounded-full"
            >
              <ArrowUp size={14} /> Voltar para onde eu estava
            </button>
            <button
              onClick={onToggle}
              className="inline-flex items-center gap-1 text-xs text-muted hover:text-ink px-3 py-2"
            >
              Recolher <ChevronUp size={12} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function ChipPasso({ num, ico, texto, verde }: {
  num?: number; ico?: any; texto: string; verde?: boolean;
}) {
  return (
    <span className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full border text-xs font-semibold ${
      verde
        ? 'bg-ok-tint text-ok border-ok/30'
        : 'bg-bg text-ink border-line'
    }`}>
      {typeof num === 'number' && (
        <span className={`w-5 h-5 rounded-full grid place-items-center text-[11px] ${
          verde ? 'bg-ok text-white' : 'bg-ink text-white'
        }`}>{num}</span>
      )}
      {ico}
      {texto}
    </span>
  );
}

function FaqCard({ esquerda, titulo, texto }: { esquerda: any; titulo: string; texto: string }) {
  return (
    <div className="bg-bg rounded-DEFAULT p-3 flex gap-3 items-start">
      <div className="mt-0.5">{esquerda}</div>
      <div className="min-w-0">
        <b className="block text-sm">{titulo}</b>
        <span className="text-xs text-ink-soft">{texto}</span>
      </div>
    </div>
  );
}

// Modal "Fechar sem emitir a nota?" — substitui o confirm() nativo.
// Visual: Fiscal (riscado) → só no InnoSystem.
function ModalDesistir({ vendaId, onVoltar, onConfirmar }: {
  vendaId: number; onVoltar: () => void; onConfirmar: () => void;
}) {
  return (
    <div
      className="fixed inset-0 bg-ink/60 backdrop-blur-sm z-[120] grid place-items-center p-6"
      onClick={(e) => { if (e.target === e.currentTarget) onVoltar(); }}
    >
      <div className="bg-card rounded-DEFAULT p-7 shadow-2xl w-[min(500px,100%)]">
        <div className="w-12 h-12 rounded-xl bg-bg grid place-items-center mb-4">
          <FileCheck2 size={22} />
        </div>
        <h4 className="text-xl font-extrabold tracking-tight mb-2">Fechar sem emitir a nota?</h4>
        <p className="text-sm text-ink-soft mb-4">
          A venda #{vendaId} <b>não vai aparecer em Documentos</b> nem em outro lugar do fiscal.
        </p>
        <div className="flex items-center justify-center gap-2 py-3">
          <span className="line-through text-muted font-bold text-sm px-3 py-1.5 border border-line rounded">
            Fiscal
          </span>
          <span className="text-muted">→</span>
          <span className="bg-ok-tint text-ok font-bold text-sm px-3 py-1.5 rounded border border-ok/30">
            só no InnoSystem
          </span>
        </div>
        <p className="text-xs text-muted text-center mb-5">
          Algo errado na venda? Corrija no InnoSystem e traga de novo.
        </p>
        <div className="flex gap-2">
          <button
            onClick={onVoltar}
            className="flex-1 py-3 rounded-lg bg-i9 hover:bg-i9-dark text-white font-extrabold text-sm"
          >
            Voltar e emitir
          </button>
          <button
            onClick={onConfirmar}
            className="flex-1 py-3 rounded-lg bg-ink text-white font-extrabold text-sm"
          >
            Desistir e fechar aba
          </button>
        </div>
      </div>
    </div>
  );
}

// ModalImprimirPreview removido no fix — Imprimir agora manda o PDF real
// (blob da ACBr) direto pro diálogo de impressão nativo via iframe oculto.
