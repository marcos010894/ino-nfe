// Lista de itens: cabeçalho fixo, scroll interno, modo Agrupado/Desagrupado.
// Mostra botão "↑ Topo" quando scrollTop > 120.

import { Package, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { FlashInfo } from '../useSale';
import { fromCents } from '../money';
import type { Launch } from '../types';
import * as R from '../rules';
import PriceCell from './PriceCell';
import QtyStepper from './QtyStepper';
import SeqBadges from './SeqBadges';

type Mode = 'agrupado' | 'desagrupado';

type Props = {
  launches: Launch[];
  catalog: Record<string, { nome: string; codigo: string; ean: string | null; venda: number }>;
  flash: FlashInfo;
  onEditQty: (code: string, price: number, newQty: number) => void;
  onEditPrice: (code: string, oldPrice: number, newPrice: number) => void;
  onRemoveGroup: (code: string, price: number) => void;
  onUndoLast: () => void;
  onCancelSale: () => void;
};

export default function ItemsList({
  launches,
  catalog,
  flash,
  onEditQty,
  onEditPrice,
  onRemoveGroup,
  onUndoLast,
  onCancelSale,
}: Props) {
  const [mode, setMode] = useState<Mode>('agrupado');
  const scrollRef = useRef<HTMLDivElement>(null);
  const [showTop, setShowTop] = useState(false);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const h = () => setShowTop(el.scrollTop > 120);
    el.addEventListener('scroll', h);
    return () => el.removeEventListener('scroll', h);
  }, []);

  // Novo lançamento: scroll pro topo pra operador ver.
  useEffect(() => {
    if (flash && scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [flash]);

  const vendaTotal = launches.reduce((a, l) => a + l.qty * l.price, 0);
  const pecas = launches.reduce((a, l) => a + l.qty, 0);

  return (
    <div className="relative flex flex-col flex-1 min-h-[260px] bg-card border border-line-soft rounded-2xl overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 justify-between px-3 py-2 border-b border-line-soft shrink-0">
        <h2 className="m-0 text-base font-bold flex items-baseline gap-2 flex-wrap">
          Itens da venda
          <span className="text-sm text-muted font-medium">
            {launches.length === 0
              ? ''
              : `· ${pecas} ${pecas === 1 ? 'peça' : 'peças'} · ${fromCents(vendaTotal)}`}
          </span>
        </h2>
        <div className="flex gap-1 items-center flex-wrap">
          <div className="inline-flex p-1 rounded-lg bg-[color:var(--bg)] border border-line">
            <button
              type="button"
              aria-pressed={mode === 'agrupado'}
              onClick={() => setMode('agrupado')}
              className={`h-8 px-3 rounded-md font-semibold text-sm ${
                mode === 'agrupado' ? 'bg-card text-ink shadow-sm' : 'text-muted'
              }`}
            >
              Agrupado
            </button>
            <button
              type="button"
              aria-pressed={mode === 'desagrupado'}
              onClick={() => setMode('desagrupado')}
              className={`h-8 px-3 rounded-md font-semibold text-sm ${
                mode === 'desagrupado' ? 'bg-card text-ink shadow-sm' : 'text-muted'
              }`}
            >
              Desagrupado
            </button>
          </div>
          <button
            type="button"
            onClick={onUndoLast}
            disabled={launches.length === 0}
            className="text-i9 font-semibold text-sm px-2 py-1.5 rounded-md hover:bg-i9-tint disabled:opacity-40"
          >
            Desfazer último
          </button>
          <button
            type="button"
            onClick={onCancelSale}
            disabled={launches.length === 0}
            className="text-warn font-semibold text-sm px-2 py-1.5 rounded-md hover:bg-warn-tint disabled:opacity-40"
          >
            Cancelar venda
          </button>
        </div>
      </div>

      <div ref={scrollRef} className="flex-1 overflow-auto">
        {launches.length === 0 ? (
          <div className="py-10 text-center text-muted flex flex-col items-center gap-2">
            <Package size={34} className="opacity-60" />
            <b className="text-ink text-lg">Nenhum item ainda</b>
            <span>Bipe um produto ou digite o nome</span>
          </div>
        ) : mode === 'agrupado' ? (
          <AgrupadoBody
            launches={launches}
            catalog={catalog}
            flash={flash}
            onEditQty={onEditQty}
            onEditPrice={onEditPrice}
            onRemoveGroup={onRemoveGroup}
          />
        ) : (
          <DesagrupadoBody launches={launches} catalog={catalog} flash={flash} />
        )}
      </div>

      {showTop && (
        <button
          type="button"
          onClick={() => scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })}
          className="absolute right-4 bottom-3.5 z-10 h-10 px-3.5 rounded-full bg-ink text-white font-bold text-sm shadow-lg"
        >
          ↑ Topo
        </button>
      )}
    </div>
  );
}

const COLS = '56px minmax(0,1fr) 140px 128px 112px 44px';
const HEAD = { gridTemplateColumns: COLS } as const;

function Th() {
  return (
    <div
      className="grid gap-2.5 px-3.5 py-2 sticky top-0 z-[2] bg-card text-[11px] font-bold uppercase tracking-wider text-muted border-b border-line-soft"
      style={HEAD}
    >
      <div>Nº</div>
      <div>Produto</div>
      <div className="text-center">Qtd</div>
      <div className="text-right">Preço un.</div>
      <div className="text-right">Total</div>
      <div></div>
    </div>
  );
}

function AgrupadoBody({
  launches,
  catalog,
  flash,
  onEditQty,
  onEditPrice,
  onRemoveGroup,
}: {
  launches: Launch[];
  catalog: Props['catalog'];
  flash: FlashInfo;
  onEditQty: Props['onEditQty'];
  onEditPrice: Props['onEditPrice'];
  onRemoveGroup: Props['onRemoveGroup'];
}) {
  const lines = R.groupedLines(
    { id: '', launches, seq: 0, discount: null, customer: null, payments: [], pid: 1 },
    catalog as any,
  );
  return (
    <div className="min-w-[680px]">
      <Th />
      {lines.map((line) => {
        const prod = catalog[line.code];
        const isNew = !!(flash && flash.code === line.code && flash.price === line.price);
        return (
          <div
            key={`${line.code}|${line.price}`}
            className={`grid gap-2.5 px-3.5 py-1.5 min-h-[58px] items-center border-b border-line-soft transition-colors ${
              isNew ? 'bg-i9-tint' : ''
            }`}
            style={HEAD}
          >
            <SeqBadges seqs={line.seqs} isNew={isNew} />
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-lg border border-line bg-[color:var(--bg)] grid place-items-center shrink-0 text-muted">
                <Package size={18} />
              </div>
              <div className="min-w-0">
                <div className="font-bold text-[15px] leading-tight truncate">
                  {prod?.nome || line.code}
                </div>
                <div className="text-xs text-muted flex flex-wrap gap-x-3 mt-0.5">
                  <span className="font-mono">cód {line.code}</span>
                  {prod?.ean && <span className="font-mono">EAN {prod.ean}</span>}
                  {isNew && <span className="text-i9 font-bold">acabou de entrar</span>}
                </div>
              </div>
            </div>
            <QtyStepper
              qty={line.qty}
              onChange={(q) => onEditQty(line.code, line.price, q)}
            />
            <PriceCell
              price={line.price}
              catalogPrice={line.catalogPrice}
              onChange={(np) => onEditPrice(line.code, line.price, np)}
            />
            <div className="text-right font-extrabold text-base">
              {fromCents(line.total)}
            </div>
            <button
              type="button"
              onClick={() => onRemoveGroup(line.code, line.price)}
              className="w-10 h-10 rounded-lg bg-transparent text-muted grid place-items-center hover:bg-warn-tint hover:text-warn"
              title="Remover"
            >
              <Trash2 size={16} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

function DesagrupadoBody({
  launches,
  catalog,
  flash,
}: {
  launches: Launch[];
  catalog: Props['catalog'];
  flash: FlashInfo;
}) {
  const ordered = [...launches].sort((a, b) => b.seq - a.seq);
  return (
    <div className="min-w-[680px]">
      <Th />
      {ordered.map((l) => {
        const prod = catalog[l.code];
        const isNew = !!(flash && flash.code === l.code && flash.price === l.price && l.seq === Math.max(...launches.map((x) => x.seq)));
        return (
          <div
            key={l.seq}
            className={`grid gap-2.5 px-3.5 py-1.5 min-h-[58px] items-center border-b border-line-soft ${
              isNew ? 'bg-i9-tint' : ''
            }`}
            style={HEAD}
          >
            <span className="text-[11px] font-bold rounded px-1.5 py-px whitespace-nowrap bg-[color:var(--bg)] border border-line text-muted inline-block">
              {l.seq}
            </span>
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-lg border border-line bg-[color:var(--bg)] grid place-items-center shrink-0 text-muted">
                <Package size={18} />
              </div>
              <div className="min-w-0">
                <div className="font-bold text-[15px] leading-tight truncate">
                  {prod?.nome || l.code}
                </div>
                <div className="text-xs text-muted flex flex-wrap gap-x-3 mt-0.5">
                  <span className="font-mono">cód {l.code}</span>
                  {prod?.ean && <span className="font-mono">EAN {prod.ean}</span>}
                </div>
              </div>
            </div>
            <div className="text-center font-extrabold text-lg">{l.qty}</div>
            <div className="text-right font-semibold">{fromCents(l.price)}</div>
            <div className="text-right font-extrabold text-base">{fromCents(l.qty * l.price)}</div>
            <div></div>
          </div>
        );
      })}
    </div>
  );
}
