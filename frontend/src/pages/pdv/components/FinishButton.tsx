// Botão Finalizar. Sempre visível no fim da coluna de pagamento.
import { ArrowRight } from 'lucide-react';
import type { PayState } from '../types';

export default function FinishButton({
  payState,
  itemsCount,
  loading,
  onClick,
}: {
  payState: PayState;
  itemsCount: number;
  loading: boolean;
  onClick: () => void;
}) {
  const disabled =
    itemsCount === 0 ||
    payState === 'empty' ||
    payState === 'falta' ||
    payState === 'excesso' ||
    loading;

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="h-14 w-full rounded-xl bg-i9 text-white font-extrabold text-lg inline-flex items-center justify-center gap-2 shadow-md hover:bg-i9-dark disabled:bg-muted disabled:cursor-not-allowed transition-colors shrink-0"
    >
      {loading ? 'Processando…' : 'Finalizar venda'}
      {!loading && <ArrowRight size={20} />}
    </button>
  );
}
