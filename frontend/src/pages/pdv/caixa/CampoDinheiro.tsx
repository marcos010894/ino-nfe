// V1.2 Caixa · input monetário com prefixo R$.
// Mantém cents por fora, mas deixa o usuário digitar "150,00" naturalmente.
// Dispara `onChange(cents)` a cada edição; `onEnter()` opcional pro fluxo de modal.

import { useEffect, useRef, useState } from 'react';
import { fromCents, toCents } from '../money';

export type CampoDinheiroProps = {
  id?: string;
  label?: string;
  cents: number;
  onChange: (cents: number) => void;
  onEnter?: () => void;
  autoFocus?: boolean;
  erro?: string | null;
  describedById?: string;
  'aria-label'?: string;
};

export function CampoDinheiro({
  id,
  label,
  cents,
  onChange,
  onEnter,
  autoFocus,
  erro,
  describedById,
  'aria-label': ariaLabel,
}: CampoDinheiroProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [texto, setTexto] = useState<string>(cents ? fromCents(cents) : '');
  const ultimoCents = useRef<number>(cents);

  // Sincroniza do cents externo (ex: quick-chip) sem matar foco.
  useEffect(() => {
    if (cents !== ultimoCents.current) {
      ultimoCents.current = cents;
      setTexto(cents ? fromCents(cents) : '');
    }
  }, [cents]);

  useEffect(() => {
    if (autoFocus && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [autoFocus]);

  return (
    <div className="cx-field">
      {label && <label htmlFor={id}>{label}</label>}
      <div className="cx-money-in">
        <span aria-hidden="true">R$</span>
        <input
          ref={inputRef}
          id={id}
          className="cx-input"
          inputMode="decimal"
          autoComplete="off"
          enterKeyHint="done"
          value={texto}
          aria-label={ariaLabel}
          aria-describedby={describedById}
          onChange={(e) => {
            const raw = e.target.value;
            setTexto(raw);
            const c = toCents(raw);
            ultimoCents.current = c;
            onChange(c);
          }}
          onBlur={() => {
            // Reformatar ao sair pra ficar "150,00" ao invés de "150".
            if (ultimoCents.current > 0) setTexto(fromCents(ultimoCents.current));
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && onEnter) {
              e.preventDefault();
              onEnter();
            }
          }}
        />
      </div>
      {erro && (
        <span className="cx-err" role="alert">
          {erro}
        </span>
      )}
    </div>
  );
}

/** Quick-chips somando/zerando cents (ex: +10 / +20 / Limpar). */
export function QuickChips({
  onAdd,
}: {
  onAdd: (addCents: number | 'clear') => void;
}) {
  return (
    <div className="cx-quick" role="group" aria-label="Atalhos de valor">
      <button type="button" className="cx-chip" onClick={() => onAdd(1000)}>
        +10
      </button>
      <button type="button" className="cx-chip" onClick={() => onAdd(2000)}>
        +20
      </button>
      <button type="button" className="cx-chip" onClick={() => onAdd(5000)}>
        +50
      </button>
      <button type="button" className="cx-chip" onClick={() => onAdd(10000)}>
        +100
      </button>
      <button type="button" className="cx-chip" onClick={() => onAdd('clear')}>
        Limpar
      </button>
    </div>
  );
}
