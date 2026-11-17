// Modal "Venda nº N finalizada" + troco. Botão único "Emitir agora" → /emitir.
// A escolha NFC-e / NF-e é feita na própria tela /emitir.

import { useEffect } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { fromCents } from '../money';

export default function FinishedModal({
  numero,
  change,
  onEmitir,
  onLater,
}: {
  numero: number | string;
  change: number;
  onEmitir: () => void;
  onLater: () => void;
}) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onLater();
      if (e.key === 'Enter') onEmitir();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onLater, onEmitir]);

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-start justify-center p-4">
      <div className="bg-card rounded-2xl shadow-xl w-full max-w-sm mt-24 overflow-hidden">
        <div className="px-6 pt-6 pb-5 text-center flex flex-col items-center gap-3">
          <div className="w-14 h-14 rounded-full bg-ok-tint grid place-items-center text-ok">
            <CheckCircle2 size={32} />
          </div>
          <h3 className="m-0 text-xl font-extrabold">Venda nº {numero} finalizada</h3>
          {change > 0 && (
            <div className="px-3 py-1.5 rounded-md bg-ok-tint text-ok font-bold">
              Troco R$ {fromCents(change)}
            </div>
          )}
        </div>
        <div className="px-6 pb-5 flex flex-col gap-2">
          <button
            type="button"
            autoFocus
            onClick={onEmitir}
            className="h-12 w-full rounded-xl bg-i9 text-white font-bold text-base hover:bg-i9/90 transition-colors"
          >
            Emitir nota fiscal (Enter)
          </button>
          <button
            type="button"
            onClick={onLater}
            className="h-10 w-full rounded-xl border border-line text-sm font-semibold text-muted hover:bg-[color:var(--bg)]"
          >
            Emitir depois (Esc)
          </button>
        </div>
      </div>
    </div>
  );
}
