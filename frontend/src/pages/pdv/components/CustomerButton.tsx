// Botão de cliente. Mostra "+ Nome ou CPF" se vazio, ou nome em destaque se setado.
import { User, X } from 'lucide-react';
import type { Customer } from '../types';

export default function CustomerButton({
  customer,
  onOpen,
  onClear,
}: {
  customer: Customer;
  onOpen: () => void;
  onClear: () => void;
}) {
  const set = !!customer;
  return (
    <div
      className={`flex items-center gap-3 px-3 py-2 rounded-2xl bg-card w-full min-h-[54px] shrink-0 border ${
        set ? 'border-i9-tint' : 'border-dashed border-i9-tint'
      }`}
    >
      <button
        type="button"
        onClick={onOpen}
        className="flex items-center gap-3 flex-1 text-left min-w-0"
      >
        <div className="w-9 h-9 rounded-full bg-i9-tint grid place-items-center text-i9 font-bold text-sm shrink-0">
          {set ? customer!.nome.charAt(0).toUpperCase() : <User size={16} />}
        </div>
        <div className="min-w-0">
          {set ? (
            <>
              <div className="font-bold text-sm truncate">{customer!.nome}</div>
              <div className="text-xs text-muted truncate">
                {customer!.tipo === 'cadastrado'
                  ? `cadastrado${customer!.documento ? ` · ${customer!.documento}` : ''}`
                  : 'texto livre'}
              </div>
            </>
          ) : (
            <span className="text-sm text-i9 font-semibold">+ Cliente ou CPF na nota</span>
          )}
        </div>
      </button>
      {set && (
        <button
          type="button"
          onClick={onClear}
          className="w-8 h-8 rounded-lg text-muted hover:bg-warn-tint hover:text-warn grid place-items-center"
          title="Limpar"
        >
          <X size={14} />
        </button>
      )}
    </div>
  );
}
