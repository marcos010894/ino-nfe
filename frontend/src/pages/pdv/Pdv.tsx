// Página /pdv — Point of Sale InnoFiscal V1.
// Shell flex de altura fixa (não rola a página). Carrega empresas, auto-select da
// última usada (padrão team: localStorage 'pdv_empresa_id'). Compõe todos os
// componentes, mantém catálogo em cache local pra lookup de nome/EAN nas linhas,
// e no Finalizar grava rascunho via POST /empresas/{eid}/pdv/vendas → redirect /emitir.

import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../lib/api';
import { useSale } from './useSale';
import type { Discount, Method, Produto, Customer } from './types';
import { centsToReais } from './money';

import PdvTopbar from './components/PdvTopbar';
import SalesPanel from './sales/SalesPanel';
import { useCaixaNoPdv } from './caixa/useCaixaNoPdv';
import { CaixasAnteriores } from './caixa/CaixasAnteriores';
import { ConfigCaixaDialog } from './caixa/ConfigCaixaDialog';
import './caixa/caixa.css';
import ScanBox, { type ScanBoxHandle } from './components/ScanBox';
import ItemsList from './components/ItemsList';
import CustomerButton from './components/CustomerButton';
import CustomerModal from './components/CustomerModal';
import SummaryCard from './components/SummaryCard';
import DiscountModal from './components/DiscountModal';
import PaymentCard from './components/PaymentCard';
import FinishButton from './components/FinishButton';
import FinishedModal from './components/FinishedModal';
import KeysFooter from './components/KeysFooter';
import Toast, { type ToastKind } from './components/Toast';

type Empresa = {
  id: number;
  razao_social: string;
  nome_fantasia?: string | null;
  cnpj: string;
};

type MeUser = { nome: string; email: string; is_admin?: boolean };

/** Mapeamento Method → meio_pagamento SEFAZ (tabela tPag). */
const METHOD_TO_SEFAZ: Record<Method, string> = {
  dinheiro: '01',
  credito: '03',
  debito: '04',
  crediario: '05',
  vale: '99', // "Outros" — não existe código SEFAZ específico pra vale-troca
  pix: '17',
};

export default function Pdv() {
  const navigate = useNavigate();

  const [empresas, setEmpresas] = useState<Empresa[]>([]);
  const [empresaId, setEmpresaId] = useState<number | null>(null);
  const [me, setMe] = useState<MeUser | null>(null);

  const sale = useSale();
  const caixa = useCaixaNoPdv(empresaId);

  const [showCustomer, setShowCustomer] = useState(false);
  const [showDiscount, setShowDiscount] = useState(false);
  const [showFinished, setShowFinished] = useState(false);
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [lastRascunhoId, setLastRascunhoId] = useState<number | null>(null);
  const [lastNumero, setLastNumero] = useState<number | string>('');
  const [lastChange, setLastChange] = useState(0);
  const [finishing, setFinishing] = useState(false);
  const [toast, setToast] = useState<{ msg: string; kind: ToastKind } | null>(null);
  const [view, setView] = useState<'caixa' | 'vendas'>('caixa');
  const [vendasAba, setVendasAba] = useState<'vendas' | 'caixas'>('vendas');
  const [showCfgCaixa, setShowCfgCaixa] = useState(false);

  const [mult, setMult] = useState(1);
  const scanRef = useRef<ScanBoxHandle>(null);

  // Catálogo local: código → {nome, codigo, ean, venda}. Alimentado por cada
  // produto bipado — permite render de nome/EAN/catalogPrice na lista.
  const [catalog, setCatalog] = useState<Record<string, Produto>>({});
  const catalogMap = useMemo(() => {
    const m: Record<string, { nome: string; codigo: string; ean: string | null; venda: number }> = {};
    for (const [code, p] of Object.entries(catalog)) {
      m[code] = { nome: p.nome, codigo: p.codigo, ean: p.ean, venda: p.venda };
    }
    return m;
  }, [catalog]);

  // --- Carga inicial: usuário + empresas ---
  useEffect(() => {
    api.get('/auth/me').then((r) => setMe(r.data)).catch(() => void 0);
    api.get('/empresas/').then((r) => {
      const list: Empresa[] = r.data || [];
      setEmpresas(list);
      if (list.length === 0) return;
      // Auto-select: última usada em localStorage, ou primeira. Admin não cai no N===1
      // (sempre tem N>1), então o padrão localStorage cobre.
      const stored = Number(localStorage.getItem('pdv_empresa_id') || 0);
      const match = list.find((e) => e.id === stored);
      setEmpresaId(match ? match.id : list[0].id);
    }).catch(() => void 0);
  }, []);

  useEffect(() => {
    if (empresaId) localStorage.setItem('pdv_empresa_id', String(empresaId));
  }, [empresaId]);

  const empresaAtual = empresas.find((e) => e.id === empresaId) || null;

  // --- Atalhos globais ---
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F10') {
        e.preventDefault();
        if (!finishing) finalizar();
      }
      // Esc tratado dentro de cada modal / ScanBox
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);

  }, [sale, finishing, empresaId]);

  // --- Ações ---
  function onPickProduto(p: Produto, qty: number) {
    // Alimenta catálogo pra render
    setCatalog((c) => ({ ...c, [p.codigo]: p }));
    const priceCents = Math.round(p.venda * 100);
    sale.addProduct(p.codigo, qty, priceCents);
  }

  function onMissBipagem(q: string) {
    setToast({ msg: `Nada encontrado pra "${q}"`, kind: 'warn' });
  }

  function cancelarVenda() {
    if (sale.sale.launches.length === 0) return;
    setShowCancelConfirm(true);
  }

  function confirmarCancelar() {
    sale.startNewSale();
    setMult(1);
    setShowCancelConfirm(false);
    setToast({ msg: 'Venda cancelada', kind: 'warn' });
    scanRef.current?.focus();
  }

  async function finalizar() {
    if (!empresaId) {
      setToast({ msg: 'Selecione uma empresa', kind: 'warn' });
      return;
    }
    if (sale.sale.launches.length === 0) {
      setToast({ msg: 'Adicione pelo menos 1 produto', kind: 'warn' });
      return;
    }
    if (sale.payState !== 'ok' && sale.payState !== 'troco') {
      setToast({ msg: 'Pagamento incompleto', kind: 'warn' });
      return;
    }

    // V1.2 Caixa: se a chave está ligada e tem dinheiro na venda, exige caixa aberto.
    const temDinheiro = sale.sale.payments.some(
      (p) => p.method === 'dinheiro' && p.amount > 0,
    );
    if (!caixa.podeFinalizar(temDinheiro, () => finalizar())) {
      // podeFinalizar guarda o callback e abre a janela de Abrir caixa.
      return;
    }

    const cliente = buildClientePayload(sale.sale.customer);
    const itens = sale.sale.launches.map((l) => {
      const prod = catalog[l.code];
      return {
        codigo: l.code,
        nome: prod?.nome || l.code,
        quantidade: l.qty,
        valor_unitario: centsToReais(l.price),
        unidade: 'UN',
      };
    });
    const pagamentos = sale.sale.payments.map((p) => ({
      meio_pagamento: METHOD_TO_SEFAZ[p.method],
      valor: centsToReais(p.amount),
    }));
    const payload = {
      cliente,
      itens,
      desconto: centsToReais(sale.discount),
      pagamentos,
    };

    setFinishing(true);
    try {
      // V1.2 Caixa: X-Terminal pro backend amarrar a nota ao caixa aberto deste
      // terminal (pdv.py chama pdv_caixa_service.vincular). Terminal UUID vive no
      // localStorage, setado por useCaixa.ts quando a feature caixa está ligada.
      const terminalUuid = typeof window !== 'undefined'
        ? window.localStorage.getItem('pdv_caixa_terminal_uuid')
        : null;
      const headers = terminalUuid ? { 'X-Terminal': terminalUuid } : undefined;
      const res = await api.post(`/empresas/${empresaId}/pdv/vendas`, payload, { headers });
      const nota = res.data as { id: number; numero_venda?: string | null };
      setLastRascunhoId(nota.id);
      setLastNumero(nota.numero_venda || nota.id);
      setLastChange(sale.change);
      setShowFinished(true);
      // V1.2 Caixa: atualiza totais/movimentos do caixa aberto sem o dono precisar
      // reabrir o modal nem dar F5. No-op se caixa_ativo=false.
      void caixa.recarregar().catch(() => {});
    } catch (e: any) {
      const detail = e?.response?.data?.detail;
      const msg =
        typeof detail === 'string'
          ? detail
          : detail?.mensagem || detail?.codigo_erro || 'Não foi possível gravar a venda';
      setToast({ msg, kind: 'warn' });
    } finally {
      setFinishing(false);
    }
  }

  function emitirAgora(_modelo: '65' | '55') {
    // Modelo é escolhido pelo operador na própria tela /emitir (NFC-e ou NF-e),
    // os quadradinhos aqui servem só como visualização do fluxo — não precisamos
    // propagar o modelo porque /emitir mostra ambos os botões.
    if (!lastRascunhoId || !empresaId) return;
    navigate(`/emitir?rascunho=${lastRascunhoId}&empresa_id=${empresaId}`);
  }

  function emitirDepois() {
    setShowFinished(false);
    sale.startNewSale();
    setMult(1);
    scanRef.current?.focus();
  }

  // --- Layout ---
  // -m-4 md:-m-8 cancela o padding do <main> do Layout.tsx; h-[calc(100vh-...)]
  // ocupa viewport inteira menos o header do layout (não existe), então usamos
  // h-screen - padding original pra encaixar.
  return (
    <div
      className="h-[calc(100vh-2rem)] md:h-[calc(100vh-4rem)] flex flex-col -m-4 md:-m-8 overflow-hidden"
      style={{ background: 'var(--bg)' }}
    >
      <PdvTopbar
        empresa={empresaAtual}
        operadorNome={me?.nome || '—'}
        onOpenVendas={empresaId ? () => setView((v) => v === 'vendas' ? 'caixa' : 'vendas') : undefined}
        viewAtual={view}
        extraRight={caixa.chaveLigada ? <caixa.Botao /> : undefined}
      />

      {empresas.length > 1 && (
        <div className="flex items-center gap-2 px-4 py-1.5 bg-card border-b border-line-soft shrink-0">
          <label className="text-xs font-semibold text-muted">Empresa:</label>
          <select
            value={empresaId ?? ''}
            onChange={(e) => {
              const id = Number(e.target.value);
              setEmpresaId(id);
              sale.startNewSale();
              setCatalog({});
              setMult(1);
            }}
            className="h-8 px-2 rounded-md border border-line bg-card text-sm font-semibold"
          >
            {empresas.map((em) => (
              <option key={em.id} value={em.id}>
                {em.nome_fantasia || em.razao_social}
              </option>
            ))}
          </select>
        </div>
      )}

      {empresaId ? (
        view === 'vendas' ? (
          <>
            <div className="cx-aba-wrap" role="tablist" aria-label="Vendas ou Caixas">
              {caixa.chaveLigada && (
                <>
                  <button
                    role="tab"
                    aria-selected={vendasAba === 'vendas'}
                    className={`cx-aba ${vendasAba === 'vendas' ? 'cx-aba-ativa' : ''}`}
                    onClick={() => setVendasAba('vendas')}
                  >
                    Vendas
                  </button>
                  <button
                    role="tab"
                    aria-selected={vendasAba === 'caixas'}
                    className={`cx-aba ${vendasAba === 'caixas' ? 'cx-aba-ativa' : ''}`}
                    onClick={() => setVendasAba('caixas')}
                  >
                    Caixas
                  </button>
                </>
              )}
              <button
                type="button"
                className="cx-aba"
                style={{ marginLeft: 'auto' }}
                onClick={() => setShowCfgCaixa(true)}
              >
                ⚙ Configurações do caixa
              </button>
            </div>
            {(!caixa.chaveLigada || vendasAba === 'vendas') ? (
              <SalesPanel
                empresaId={empresaId}
                onClose={() => setView('caixa')}
                onEmitNote={(notaId) => {
                  setView('caixa');
                  navigate(`/emitir?rascunho=${notaId}&empresa_id=${empresaId}`);
                }}
                lastSale={lastRascunhoId}
              />
            ) : (
              <div className="flex-1 min-h-0 overflow-auto p-3">
                <CaixasAnteriores
                  empresaId={empresaId}
                  de={isoDaysAgo(92)}
                  ate={isoDaysAgo(0)}
                />
              </div>
            )}
          </>
        ) : (
          <>
            <caixa.Faixa temItens={sale.sale.launches.length > 0} />
            <ScanBox
              ref={scanRef}
              empresaId={empresaId}
              mult={mult}
              onMultChange={setMult}
              onPick={onPickProduto}
              onMiss={onMissBipagem}
            />

            <main className="flex-1 min-h-0 grid gap-3 p-3" style={{ gridTemplateColumns: 'minmax(0,1fr) 360px' }}>
              {/* Coluna esquerda — lista de itens */}
              <div className="flex flex-col min-w-0">
                <ItemsList
                  launches={sale.sale.launches}
                  catalog={catalogMap}
                  flash={sale.flash}
                  onEditQty={sale.editQty}
                  onEditPrice={sale.editPrice}
                  onRemoveGroup={sale.removeGroup}
                  onUndoLast={sale.undo}
                  onCancelSale={cancelarVenda}
                />
              </div>

              {/* Coluna direita — cliente + totais + pagamento + finalizar */}
              <div className="flex flex-col gap-3 min-w-0 min-h-0">
                <CustomerButton
                  customer={sale.sale.customer}
                  onOpen={() => setShowCustomer(true)}
                  onClear={() => sale.setCustomer(null)}
                />
                <SummaryCard
                  subtotal={sale.subtotal}
                  discountCents={sale.discount}
                  total={sale.total}
                  discount={sale.sale.discount}
                  onOpenDiscount={() => setShowDiscount(true)}
                  onClearDiscount={() => sale.applyDiscount(null)}
                />
                <PaymentCard
                  total={sale.total}
                  paid={sale.paid}
                  change={sale.change}
                  payState={sale.payState}
                  payments={sale.sale.payments}
                  onAdd={sale.addPayment}
                  onEdit={sale.editPayment}
                  onRemove={sale.removePayment}
                />
                <FinishButton
                  payState={sale.payState}
                  itemsCount={sale.sale.launches.length}
                  loading={finishing}
                  onClick={finalizar}
                />
              </div>
            </main>
          </>
        )
      ) : (
        <div className="flex-1 grid place-items-center text-muted font-semibold">
          {empresas.length === 0 ? 'Nenhuma empresa cadastrada.' : 'Carregando…'}
        </div>
      )}

      <KeysFooter />

      {showCustomer && empresaId && (
        <CustomerModal
          empresaId={empresaId}
          onClose={() => setShowCustomer(false)}
          onSelect={(c: Customer) => {
            sale.setCustomer(c);
            setShowCustomer(false);
            scanRef.current?.focus();
          }}
        />
      )}

      {showDiscount && (
        <DiscountModal
          subtotal={sale.subtotal}
          current={sale.sale.discount}
          onClose={() => setShowDiscount(false)}
          onApply={(d: Discount) => {
            sale.applyDiscount(d);
            setShowDiscount(false);
            scanRef.current?.focus();
          }}
        />
      )}

      {showFinished && (
        <FinishedModal
          numero={lastNumero}
          change={lastChange}
          onEmitir={() => emitirAgora('65')}
          onLater={emitirDepois}
        />
      )}

      {showCancelConfirm && (
        <ConfirmModal
          title="Cancelar venda?"
          body="Todos os itens e pagamentos serão perdidos."
          danger
          confirmLabel="Sim, cancelar"
          onCancel={() => setShowCancelConfirm(false)}
          onConfirm={confirmarCancelar}
        />
      )}

      {toast && (
        <Toast message={toast.msg} kind={toast.kind} onDone={() => setToast(null)} />
      )}

      <caixa.Janela />

      {showCfgCaixa && empresaId && (
        <ConfigCaixaDialog
          empresaId={empresaId}
          onFechado={() => setShowCfgCaixa(false)}
          onMudou={() => void caixa.recarregar().catch(() => {})}
        />
      )}
    </div>
  );
}

/** YYYY-MM-DD de N dias atrás (UTC fica bom, tolerância de 1 dia não importa aqui). */
function isoDaysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
}

// Monta o bloco cliente conforme shape ReceberVendaCliente do backend.
function buildClientePayload(c: Customer) {
  if (!c) return { nome: 'Consumidor' };
  if (c.tipo === 'cadastrado') {
    const doc = (c.documento || '').replace(/\D/g, '');
    const base: Record<string, unknown> = { nome: c.nome };
    if (doc.length === 11) base.cpf = doc;
    else if (doc.length === 14) base.cnpj = doc;
    if (c.endereco) base.endereco = c.endereco;
    return base;
  }
  // livre: tenta extrair CPF/CNPJ do texto se tiver
  const digits = c.nome.replace(/\D/g, '');
  if (digits.length === 11) return { nome: c.nome.replace(digits, '').trim() || 'Consumidor', cpf: digits };
  if (digits.length === 14) return { nome: c.nome.replace(digits, '').trim() || 'Consumidor', cnpj: digits };
  return { nome: c.nome };
}

function ConfirmModal({
  title,
  body,
  danger,
  confirmLabel,
  onCancel,
  onConfirm,
}: {
  title: string;
  body: string;
  danger?: boolean;
  confirmLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
      if (e.key === 'Enter') onConfirm();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onCancel, onConfirm]);
  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onMouseDown={onCancel}>
      <div className="bg-card rounded-2xl shadow-xl w-full max-w-sm overflow-hidden" onMouseDown={(e) => e.stopPropagation()}>
        <div className="px-5 pt-5 pb-3">
          <h3 className="m-0 text-base font-bold">{title}</h3>
          <p className="text-sm text-muted mt-1 mb-0">{body}</p>
        </div>
        <div className="flex gap-2 justify-end px-5 py-3 bg-[color:var(--bg)] border-t border-line">
          <button type="button" onClick={onCancel} className="h-10 px-4 rounded-lg bg-card border border-line font-semibold text-sm">
            Voltar
          </button>
          <button
            type="button"
            autoFocus
            onClick={onConfirm}
            className={`h-10 px-5 rounded-lg font-bold text-sm text-white ${danger ? 'bg-warn' : 'bg-i9'}`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
