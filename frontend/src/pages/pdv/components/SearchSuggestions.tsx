// Dropdown de sugestões sobre o input de busca. Keyboard-nav ↑↓ Enter.
import type { Produto } from '../types';
import { fromCents } from '../money';

export default function SearchSuggestions({
  items,
  highlightIdx,
  onPick,
  query,
}: {
  items: Produto[];
  highlightIdx: number;
  onPick: (p: Produto) => void;
  query: string;
}) {
  if (items.length === 0) {
    return (
      <div
        className="absolute left-0 top-full mt-1.5 z-30 bg-card border border-line rounded-xl shadow-lg overflow-hidden"
        style={{ width: 'min(780px, calc(100vw - 32px))' }}
      >
        <div className="p-4 text-muted text-sm">
          Nada encontrado para <mark className="bg-transparent text-i9 font-bold">{query}</mark>. Confere o código, EAN ou nome do produto.
        </div>
      </div>
    );
  }

  return (
    <div
      className="absolute left-0 top-full mt-1.5 z-30 bg-card border border-line rounded-xl shadow-lg overflow-hidden"
      style={{ width: 'min(780px, calc(100vw - 32px))' }}
    >
      <div
        className="grid gap-3 px-3.5 py-2 text-[11px] font-bold uppercase tracking-wider text-muted bg-[color:var(--bg)] border-b border-line"
        style={{ gridTemplateColumns: '64px minmax(0,1fr) 140px 92px' }}
      >
        <div>Código</div>
        <div>Produto</div>
        <div>EAN</div>
        <div className="text-right">Preço</div>
      </div>
      {items.map((p, idx) => {
        const hi = idx === highlightIdx;
        return (
          <button
            key={p.id}
            type="button"
            onMouseDown={(e) => e.preventDefault() /* evita blur do input */}
            onClick={() => onPick(p)}
            className={`w-full grid gap-3 px-3.5 py-2.5 text-left text-sm border-b border-line-soft last:border-0 ${
              hi ? 'bg-i9-tint' : 'hover:bg-[color:var(--bg)]'
            }`}
            style={{ gridTemplateColumns: '64px minmax(0,1fr) 140px 92px' }}
          >
            <div className="font-mono font-semibold">{p.codigo}</div>
            <div className="min-w-0 truncate font-semibold">{p.nome}</div>
            <div className="font-mono text-xs text-muted truncate">{p.ean || '—'}</div>
            <div className="text-right font-semibold">{fromCents(Math.round(p.venda * 100))}</div>
          </button>
        );
      })}
      <div className="px-3.5 py-2 text-xs text-muted bg-[color:var(--bg)] border-t border-line">
        ↑ ↓ para navegar · Enter para bipar · Esc para fechar
      </div>
    </div>
  );
}
