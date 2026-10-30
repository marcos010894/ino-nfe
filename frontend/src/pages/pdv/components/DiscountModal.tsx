// Modal de desconto: seg % | R$, chips rápidos, input manual, preview.
import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { fromCents, toCents } from '../money';
import type { Discount } from '../types';
import { previewDiscount } from '../rules';

export default function DiscountModal({
  subtotal,
  current,
  onClose,
  onApply,
}: {
  subtotal: number;
  current: Discount;
  onClose: () => void;
  onApply: (d: Discount) => void;
}) {
  const [type, setType] = useState<'%' | 'R$'>(current?.type ?? '%');
  const [draft, setDraft] = useState<string>(() => {
    if (!current) return '';
    if (current.type === '%') return String(current.value);
    return fromCents(current.value);
  });
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const value = (() => {
    if (type === '%') {
      const n = parseFloat(draft.replace(',', '.'));
      return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0;
    }
    return toCents(draft);
  })();

  const d: Discount = value > 0 ? ({ type, value } as Discount) : null;
  const { desc, total: newTotal } = previewDiscount(subtotal, d);
  const invalid = value <= 0 || (type === '%' && value > 100);

  const chips = type === '%' ? [5, 10, 15, 20] : [1000, 2000, 5000]; // centavos

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-start justify-center p-4"
      onMouseDown={onClose}
    >
      <div
        className="bg-card rounded-2xl shadow-xl w-full max-w-md mt-20 overflow-hidden"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3 border-b border-line">
          <h3 className="m-0 text-base font-bold">Dar desconto</h3>
          <button type="button" onClick={onClose} className="w-8 h-8 rounded-lg hover:bg-[color:var(--bg)] grid place-items-center text-muted">
            <X size={16} />
          </button>
        </div>
        <div className="p-5">
          <div className="inline-flex p-1 rounded-lg bg-[color:var(--bg)] border border-line mb-4">
            {(['%', 'R$'] as const).map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={type === t}
                onClick={() => setType(t)}
                className={`h-9 px-5 rounded-md font-bold text-sm ${
                  type === t ? 'bg-card shadow-sm text-ink' : 'text-muted'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2 mb-3">
            {chips.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setDraft(type === '%' ? String(c) : fromCents(c))}
                className="h-9 px-3 rounded-full border border-line bg-card font-bold text-sm hover:border-i9"
              >
                {type === '%' ? `${c}%` : `R$ ${fromCents(c)}`}
              </button>
            ))}
          </div>
          <input
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !invalid) { e.preventDefault(); onApply(d); }
            }}
            placeholder={type === '%' ? 'ex: 10' : 'ex: 50,00'}
            className="w-full h-12 px-3.5 rounded-xl border-2 border-i9 bg-[color:var(--bg)] text-base outline-none"
            inputMode="decimal"
          />
          <div className="mt-4 p-3 rounded-lg bg-[color:var(--bg)] text-sm">
            <div className="flex items-center justify-between">
              <span className="text-muted">Subtotal</span>
              <span className="font-semibold">R$ {fromCents(subtotal)}</span>
            </div>
            <div className="flex items-center justify-between mt-1">
              <span className="text-muted">Desconto</span>
              <span className="font-semibold text-warn">− R$ {fromCents(desc)}</span>
            </div>
            <div className="h-px bg-line my-2" />
            <div className="flex items-center justify-between">
              <span className="font-bold">Novo total</span>
              <span className="font-extrabold text-lg text-ink">R$ {fromCents(newTotal)}</span>
            </div>
          </div>
        </div>
        <div className="flex gap-2 justify-end px-5 py-3 bg-[color:var(--bg)] border-t border-line">
          <button
            type="button"
            onClick={onClose}
            className="h-10 px-4 rounded-lg bg-card border border-line font-semibold text-sm"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={invalid}
            onClick={() => onApply(d)}
            className="h-10 px-5 rounded-lg bg-i9 text-white font-bold text-sm disabled:opacity-40"
          >
            Aplicar
          </button>
        </div>
      </div>
    </div>
  );
}
