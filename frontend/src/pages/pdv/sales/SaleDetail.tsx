// Painel de detalhe de uma venda (PDV V1.1).
// Itens, pagamentos, troco, histórico e ações (imprimir/emitir).

import { useEffect, useState } from 'react';
import api from '../../../lib/api';
import { formatBRL } from '../money';
import { NoteChip } from './SalesPanel';
import { ReceiptPreview, createReceiptHtml, type ReceiptData } from './ReceiptPreview';

interface Detail extends ReceiptData {
  operador: string | null;
  cancelada_em: string | null;
  vias_impressas: number;
  historico: { em: string; texto: string }[];
}

interface Props {
  empresaId: number;
  notaId: number;
  onChanged: () => void;
  onEmitNote: (notaId: number) => void;
}

function dateTime(iso: string): string {
  const d = new Date(iso);
  return `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
}

export function SaleDetail({ empresaId, notaId, onChanged, onEmitNote }: Props) {
  const [d, setD] = useState<Detail | null>(null);
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);

  const load = async () => {
    setD(null);
    setPreview(false);
    try {
      const res = await api.get(`/empresas/${empresaId}/pdv/vendas/${notaId}`);
      setD(res.data as Detail);
    } catch {
      // erro silencioso — detalhe some
    }
  };

  useEffect(() => { void load(); }, [notaId]); // eslint-disable-line react-hooks/exhaustive-deps

  const via = (d?.vias_impressas ?? 0) + 1;
  const comprovanteLbl = via === 1 ? 'Imprimir comprovante (não fiscal)' : `Reimprimir comprovante (${via}ª via)`;

  const imprimir = async () => {
    if (!d) return;
    setBusy(true);
    try {
      const res = await api.post(`/empresas/${empresaId}/pdv/vendas/${notaId}/comprovante`);
      const r = res.data as { via: number; comprovante: ReceiptData };
      printReceipt(r.comprovante, r.via);
      setPreview(false);
      await load();
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  const abrirPdf = async () => {
    if (!d?.nota) return;
    setPdfBusy(true);
    try {
      const res = await api.get(`/empresas/${empresaId}/notas/${d.nota.id}/pdf`, {
        responseType: 'blob',
      });
      const url = window.URL.createObjectURL(new Blob([res.data as BlobPart], { type: 'application/pdf' }));
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.click();
      window.URL.revokeObjectURL(url);
    } catch {
      // se falhar, abre direto (pode não ter auth)
      window.open(`/empresas/${empresaId}/notas/${d.nota.id}/pdf`, '_blank');
    } finally {
      setPdfBusy(false);
    }
  };

  if (!d) {
    return (
      <aside className="bg-card rounded-xl border border-line-soft flex items-center justify-center text-muted text-sm">
        Carregando…
      </aside>
    );
  }

  return (
    <aside className="bg-card rounded-xl border border-line-soft flex flex-col overflow-auto">
      {/* Topo */}
      <div className="flex items-start justify-between gap-3 p-4 border-b border-line-soft shrink-0">
        <div>
          <small className="text-xs text-muted">Nº {d.numero} · {dateTime(d.feita_em)}</small>
          <h2 className={`m-0 text-2xl font-extrabold ${d.cancelada_em ? 'line-through opacity-50' : ''}`}>
            {formatBRL(d.total)}
          </h2>
          <span className="text-sm text-muted">{d.cliente ?? 'Cliente não identificado'}</span>
        </div>
        <NoteChip row={{ nota: d.nota, cancelada: !!d.cancelada_em }} />
      </div>

      {d.cancelada_em && (
        <div className="mx-4 mt-3 px-3 py-2 rounded-lg bg-warn-tint text-warn text-sm font-semibold">
          Venda cancelada em {dateTime(d.cancelada_em)}. Fica aqui só para consulta.
        </div>
      )}

      {/* Ações */}
      {!d.cancelada_em && (
        <div className="flex flex-col gap-2 p-4 shrink-0">
          {d.nota ? (
            <button
              type="button"
              disabled={pdfBusy}
              onClick={abrirPdf}
              className="h-11 w-full rounded-xl bg-i9 text-white font-bold text-sm hover:bg-i9/90 transition-colors disabled:opacity-60"
            >
              {pdfBusy ? 'Abrindo…' : `Imprimir ${d.nota.modelo} nº ${d.nota.numero}`}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onEmitNote(d.numero)}
              className="h-11 w-full rounded-xl bg-i9 text-white font-bold text-sm hover:bg-i9/90 transition-colors"
            >
              Emitir nota desta venda
            </button>
          )}
          <button
            type="button"
            onClick={() => setPreview(true)}
            className="h-9 w-full rounded-xl border border-line text-sm font-semibold text-muted hover:bg-[color:var(--bg)] transition-colors"
          >
            {comprovanteLbl}
          </button>
        </div>
      )}

      <div className="flex-1 overflow-auto px-4 pb-4">
        {/* Itens */}
        <h3 className="text-xs font-bold text-muted uppercase tracking-wide mb-2 mt-1">Itens</h3>
        {d.itens.map((i) => (
          <div key={i.seq} className="flex justify-between gap-2 py-1.5 border-b border-line-soft text-sm">
            <div className="min-w-0">
              <span className="font-semibold">{i.nome}</span>
              <div className="text-xs text-muted">
                Cód. {i.codigo} · {i.quantidade} × {formatBRL(i.preco)}
                {i.preco !== i.preco_tabela && ' · preço alterado'}
              </div>
            </div>
            <span className="font-bold shrink-0">{formatBRL(i.quantidade * i.preco)}</span>
          </div>
        ))}
        <div className="flex justify-between text-sm py-1.5 border-b border-line-soft text-muted">
          <span>Subtotal</span><span>{formatBRL(d.subtotal)}</span>
        </div>
        {d.desconto > 0 && (
          <div className="flex justify-between text-sm py-1.5 border-b border-line-soft">
            <span className="text-muted">Desconto</span>
            <span className="text-ok font-semibold">− {formatBRL(d.desconto)}</span>
          </div>
        )}
        <div className="flex justify-between font-bold py-1.5 border-b border-line">
          <span>Total</span><span>{formatBRL(d.total)}</span>
        </div>

        {/* Pagamentos */}
        <h3 className="text-xs font-bold text-muted uppercase tracking-wide mb-2 mt-3">Pagamento</h3>
        {d.pagamentos.map((p, i) => (
          <div key={i} className="flex justify-between text-sm py-1.5 border-b border-line-soft">
            <span className="text-muted">{p.forma}{p.parcelas > 1 && ` · ${p.parcelas}x`}</span>
            <b>{formatBRL(p.valor)}</b>
          </div>
        ))}
        {d.troco > 0 && (
          <div className="flex justify-between text-sm py-1.5 border-b border-line-soft">
            <span className="text-muted">Troco devolvido</span>
            <b>{formatBRL(d.troco)}</b>
          </div>
        )}

        {/* Histórico */}
        <h3 className="text-xs font-bold text-muted uppercase tracking-wide mb-2 mt-3">Histórico</h3>
        <ol className="flex flex-col gap-1.5">
          {d.historico.map((h, i) => (
            <li key={i} className="flex gap-2 text-sm">
              <span className="text-xs text-muted shrink-0 pt-0.5">{dateTime(h.em)}</span>
              <span>{h.texto}</span>
            </li>
          ))}
        </ol>
      </div>

      {/* Modal de prévia do comprovante */}
      {preview && (
        <div
          data-overlay
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          onMouseDown={() => setPreview(false)}
        >
          <div
            className="bg-card rounded-2xl shadow-xl w-full max-w-sm overflow-hidden flex flex-col"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="flex-1 overflow-auto p-4">
              <ReceiptPreview data={d} via={via} />
              <p className="text-xs text-muted mt-3">
                {via === 1
                  ? 'É a primeira impressão desta venda — sai sem marca de via.'
                  : `Sai marcado como ${via}ª via e fica registrado no histórico.`}
              </p>
            </div>
            <div className="flex gap-2 p-4 border-t border-line shrink-0">
              <button
                type="button"
                onClick={() => setPreview(false)}
                className="flex-1 h-11 rounded-xl border border-line font-semibold text-sm"
              >
                Cancelar
              </button>
              <button
                type="button"
                autoFocus
                disabled={busy}
                onClick={imprimir}
                className="flex-1 h-11 rounded-xl bg-i9 text-white font-bold text-sm disabled:opacity-60"
              >
                {via === 1 ? 'Imprimir' : `Imprimir ${via}ª via`}
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}

/** Impressão em janela do navegador. Mesmo padrão do Finalizar. */
function printReceipt(data: ReceiptData, via: number): void {
  const html = createReceiptHtml(data, via);
  const win = window.open('', '_blank', 'width=400,height=600');
  if (!win) return;
  win.document.write(html);
  win.document.close();
  win.focus();
  setTimeout(() => { win.print(); win.close(); }, 400);
}
