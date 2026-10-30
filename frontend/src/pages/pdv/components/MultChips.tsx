// Chips 1-5 + "Outra". Define o multiplicador aplicado no PRÓXIMO bipe.
import { useState } from 'react';

export default function MultChips({
  value,
  onChange,
}: {
  value: number;
  onChange: (v: number) => void;
}) {
  const [other, setOther] = useState<string>('');
  const presets = [1, 2, 3, 4, 5];
  return (
    <div className="flex items-center gap-1.5">
      <span className="text-xs text-muted font-semibold mr-1">×</span>
      {presets.map((n) => {
        const active = value === n;
        return (
          <button
            key={n}
            type="button"
            aria-pressed={active}
            onClick={() => {
              onChange(n);
              setOther('');
            }}
            className={`min-w-[44px] h-9 px-2.5 rounded-full border text-sm font-bold transition-colors ${
              active
                ? 'bg-i9 border-i9 text-white'
                : 'bg-card border-line hover:border-i9'
            }`}
          >
            {n}
          </button>
        );
      })}
      <input
        type="text"
        inputMode="numeric"
        placeholder="Outra"
        value={other}
        onChange={(e) => {
          const v = e.target.value.replace(/\D/g, '').slice(0, 3);
          setOther(v);
          const n = parseInt(v, 10);
          if (Number.isFinite(n) && n >= 1 && n <= 999) onChange(n);
        }}
        className="w-16 h-9 rounded-full border border-line bg-card text-center font-bold text-sm focus:outline-none focus:border-i9"
      />
    </div>
  );
}
