// Stepper qty: − [N] +. Clique no número abre input inline (Enter grava, Esc cancela).
import { useEffect, useRef, useState } from 'react';

export default function QtyStepper({
  qty,
  onChange,
}: {
  qty: number;
  onChange: (v: number) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<string>(String(qty));
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) {
      setDraft(String(qty));
      setTimeout(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      }, 0);
    }
  }, [editing, qty]);

  function commit() {
    const n = parseInt(draft, 10);
    if (Number.isFinite(n) && n >= 0) onChange(n);
    setEditing(false);
  }

  return (
    <div className="flex items-center justify-center gap-1">
      <button
        type="button"
        onClick={() => onChange(Math.max(0, qty - 1))}
        className="w-10 h-10 rounded-lg border border-i9-tint bg-card text-i9 text-xl font-semibold grid place-items-center hover:bg-i9-tint disabled:opacity-30"
        disabled={qty <= 0}
      >
        −
      </button>
      {editing ? (
        <input
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value.replace(/\D/g, '').slice(0, 4))}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); commit(); }
            else if (e.key === 'Escape') { e.preventDefault(); setEditing(false); }
          }}
          className="w-14 h-10 text-center font-extrabold text-lg border-2 border-i9 rounded-lg bg-card"
          inputMode="numeric"
        />
      ) : (
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="min-w-[42px] h-10 bg-transparent font-extrabold text-lg rounded-lg hover:bg-[color:var(--bg)]"
          title="Clique para editar"
        >
          {qty}
        </button>
      )}
      <button
        type="button"
        onClick={() => onChange(qty + 1)}
        className="w-10 h-10 rounded-lg border border-i9-tint bg-card text-i9 text-xl font-semibold grid place-items-center hover:bg-i9-tint"
      >
        +
      </button>
    </div>
  );
}
