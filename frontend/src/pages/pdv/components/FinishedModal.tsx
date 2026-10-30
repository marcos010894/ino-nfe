// Modal "Venda nº N finalizada" + troco + 2 quadradinhos NFC-e / NF-e.
// Clicar nos quadradinhos redireciona pra /emitir?rascunho={id}&empresa_id={eid}.

import { useEffect } from 'react';
import { CheckCircle2, FileText, Receipt } from 'lucide-react';
import { fromCents } from '../money';

export default function FinishedModal({
  numero,
  change,
  onPick,
  onLater,
}: {
  numero: number | string;
  change: number;
  onPick: (modelo: '65' | '55') => void;
  onLater: () => void;
}) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onLater();
      if (e.key === 'Enter') onPick('65'); // NFC-e é o default
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onLater, onPick]);

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-start justify-center p-4">
      <div className="bg-card rounded-2xl shadow-xl w-full max-w-md mt-24 overflow-hidden">
        <div className="px-6 pt-6 pb-4 text-center">
          <div className="w-14 h-14 rounded-full bg-ok-tint grid place-items-center mx-auto mb-3 text-ok">
            <CheckCircle2 size={32} />
          </div>
          <h3 className="m-0 text-xl font-extrabold">Venda nº {numero} finalizada</h3>
          {change > 0 && (
            <div className="mt-2 inline-block px-3 py-1.5 rounded-md bg-ok-tint text-ok font-bold">
              Troco R$ {fromCents(change)}
            </div>
          )}
          <p className="text-sm text-muted mt-3 mb-0">Agora emite a nota fiscal:</p>
        </div>
        <div className="px-6 pb-5 grid grid-cols-2 gap-3">
          <button
            type="button"
            autoFocus
            onClick={() => onPick('65')}
            className="flex flex-col items-center justify-center gap-2 py-5 rounded-xl border-2 border-i9 bg-i9-tint text-i9 font-bold hover:bg-i9 hover:text-white transition-colors"
          >
            <Receipt size={28} />
            <span>NFC-e</span>
            <span className="text-xs font-semibold opacity-80">consumidor</span>
          </button>
          <button
            type="button"
            onClick={() => onPick('55')}
            className="flex flex-col items-center justify-center gap-2 py-5 rounded-xl border-2 border-line bg-card text-ink font-bold hover:border-i9 hover:text-i9 transition-colors"
          >
            <FileText size={28} />
            <span>NF-e</span>
            <span className="text-xs font-semibold text-muted">com destinatário</span>
          </button>
        </div>
        <button
          type="button"
          onClick={onLater}
          className="w-full py-3 border-t border-line text-sm text-muted font-semibold hover:bg-[color:var(--bg)]"
        >
          Agora não, emitir depois (Esc)
        </button>
      </div>
    </div>
  );
}
