// Célula de preço: botão com ícone pen → input inline (Enter grava, Esc cancela).
// Se preço final ≠ catálogo, mostra <s>preço antigo</s> em cinza abaixo.
import { Pencil } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { fromCents, toCents } from '../money';

export default function PriceCell({
  price,
  catalogPrice,
  onChange,
}: {
  price: number;         // centavos
  catalogPrice: number;  // centavos
  onChange: (newPrice: number) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<string>('');
  const inputRef = useRef<HTMLInputElement>(null);
  const alterado = catalogPrice > 0 && price !== catalogPrice;

  useEffect(() => {
    if (editing) {
      setDraft(fromCents(price));
      setTimeout(() => { inputRef.current?.focus(); inputRef.current?.select(); }, 0);
    }
  }, [editing, price]);

  function commit() {
    const c = toCents(draft);
    if (c > 0) onChange(c);
    setEditing(false);
  }

  return (
    <div className="text-right">
      {editing ? (
        <input
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); commit(); }
            else if (e.key === 'Escape') { e.preventDefault(); setEditing(false); }
          }}
          className="w-28 h-10 text-right font-bold border-2 border-i9 rounded-lg px-2.5 bg-card"
          inputMode="decimal"
        />
      ) : (
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="inline-flex items-center gap-1.5 px-2 py-1.5 rounded-lg font-semibold hover:bg-[color:var(--bg)]"
          title="Clique para editar"
        >
          <Pencil size={13} className="text-muted" />
          {fromCents(price)}
        </button>
      )}
      {alterado && !editing && (
        <div className="text-xs text-muted mt-0.5">
          <s>{fromCents(catalogPrice)}</s> · alterado
        </div>
      )}
    </div>
  );
}
