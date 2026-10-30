// Toast simples canto inferior-direito, auto-fade 2.8s.
import { useEffect } from 'react';
import { AlertTriangle, CheckCircle } from 'lucide-react';

export type ToastKind = 'ok' | 'warn';

export default function Toast({
  message,
  kind,
  onDone,
}: {
  message: string;
  kind: ToastKind;
  onDone: () => void;
}) {
  useEffect(() => {
    const t = setTimeout(onDone, 2800);
    return () => clearTimeout(t);
  }, [message, onDone]);

  return (
    <div className="fixed bottom-6 right-6 z-[60]">
      <div
        className={`flex items-center gap-2 px-4 py-2.5 rounded-xl shadow-xl font-semibold text-sm text-white ${
          kind === 'warn' ? 'bg-warn' : 'bg-ok'
        }`}
      >
        {kind === 'warn' ? <AlertTriangle size={16} /> : <CheckCircle size={16} />}
        {message}
      </div>
    </div>
  );
}
