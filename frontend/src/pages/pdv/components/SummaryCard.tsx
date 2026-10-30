// Card de totais: subtotal, desconto (editável), total. Link "+ Dar desconto" / "× Remover".
import { fromCents } from '../money';
import type { Discount } from '../types';

export default function SummaryCard({
  subtotal,
  discountCents,
  total,
  discount,
  onOpenDiscount,
  onClearDiscount,
}: {
  subtotal: number;
  discountCents: number;
  total: number;
  discount: Discount;
  onOpenDiscount: () => void;
  onClearDiscount: () => void;
}) {
  return (
    <div className="bg-card border border-line-soft rounded-2xl p-3.5 flex flex-col gap-2 shrink-0">
      <Row label="Subtotal" value={fromCents(subtotal)} />
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="text-sm text-muted">Desconto</span>
          {discount ? (
            <button
              type="button"
              onClick={onClearDiscount}
              className="text-xs text-warn font-semibold px-1.5 py-0.5 rounded hover:bg-warn-tint"
            >
              × remover
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenDiscount}
              className="text-xs text-i9 font-semibold px-1.5 py-0.5 rounded hover:bg-i9-tint"
            >
              + dar desconto
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={onOpenDiscount}
          className="text-sm font-semibold text-warn hover:underline"
          title="Editar desconto"
        >
          − {fromCents(discountCents)}
        </button>
      </div>
      <div className="h-px bg-line-soft my-1" />
      <div className="flex items-end justify-between">
        <span className="text-sm text-muted font-semibold">Total</span>
        <span className="text-3xl font-extrabold text-ink leading-none">
          <span className="text-base font-bold text-muted mr-1">R$</span>
          {fromCents(total)}
        </span>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-sm text-muted">{label}</span>
      <span className="font-semibold">{value}</span>
    </div>
  );
}
