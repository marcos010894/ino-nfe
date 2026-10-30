// Input de bipagem + badge do multiplicador + shake no erro + beep.
// Faz debounced search em /empresas/{eid}/produtos?q=... pra popular suggestions.

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import api from '../../../lib/api';
import type { Produto } from '../types';
import SearchSuggestions from './SearchSuggestions';
import MultChips from './MultChips';

type Props = {
  empresaId: number;
  mult: number;
  onMultChange: (v: number) => void;
  onPick: (p: Produto, qty: number) => void;
  onMiss: (query: string) => void;
};

export type ScanBoxHandle = {
  focus: () => void;
  shake: () => void;
};

// Beep grave 220Hz 150ms via WebAudio. Fallback silencioso.
function playErrorBeep() {
  try {
    const AC = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 220;
    osc.type = 'sine';
    gain.gain.value = 0.12;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    setTimeout(() => {
      osc.stop();
      ctx.close();
    }, 150);
  } catch { /* ignore */ }
}

const ScanBox = forwardRef<ScanBoxHandle, Props>(function ScanBox(
  { empresaId, mult, onMultChange, onPick, onMiss },
  ref,
) {
  const inputRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState<string>('');
  const [results, setResults] = useState<Produto[]>([]);
  const [open, setOpen] = useState<boolean>(false);
  const [hiIdx, setHiIdx] = useState<number>(0);
  const [shaking, setShaking] = useState<boolean>(false);
  const debRef = useRef<number | null>(null);

  useImperativeHandle(ref, () => ({
    focus: () => inputRef.current?.focus(),
    shake: () => doShake(),
  }));

  function doShake() {
    setShaking(true);
    playErrorBeep();
    setTimeout(() => setShaking(false), 350);
  }

  // Busca debounced (150ms). Dispara só se query>=2 ou é tudo dígito.
  useEffect(() => {
    if (debRef.current) window.clearTimeout(debRef.current);
    const q = query.trim();
    if (!q) {
      setResults([]);
      setOpen(false);
      return;
    }
    const isDigit = /^\d+$/.test(q);
    if (!isDigit && q.length < 2) return;
    debRef.current = window.setTimeout(async () => {
      try {
        const res = await api.get(`/empresas/${empresaId}/produtos`, {
          params: { q, limit: 20 },
        });
        const list: Produto[] = Array.isArray(res.data)
          ? res.data.filter((p: Produto) => p.ativo !== false)
          : [];
        setResults(list);
        setOpen(list.length > 0 || !isDigit);
        setHiIdx(0);
      } catch {
        setResults([]);
      }
    }, 150);
    return () => {
      if (debRef.current) window.clearTimeout(debRef.current);
    };
  }, [query, empresaId]);

  function commit() {
    const q = query.trim();
    if (!q) return;
    const isDigit = /^\d+$/.test(q);
    // Tenta match exato por código/EAN primeiro.
    const exact = results.find((p) => p.codigo === q || p.ean === q);
    const chosen = exact || (isDigit ? null : results[hiIdx] || null);
    if (chosen) {
      onPick(chosen, mult);
      setQuery('');
      setResults([]);
      setOpen(false);
      onMultChange(1);
    } else {
      onMiss(q);
      doShake();
    }
  }

  function onKey(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault();
      commit();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHiIdx((i) => Math.min(i + 1, Math.max(0, results.length - 1)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHiIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (query) {
        setQuery('');
        setResults([]);
        setOpen(false);
      } else {
        onMultChange(1);
      }
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3 px-3 py-2.5 bg-card border-b border-line-soft shrink-0">
      <div className="relative flex-1 min-w-[320px]">
        <div
          ref={boxRef}
          className={`flex items-center gap-2.5 h-[54px] px-3.5 rounded-xl border-2 bg-[color:var(--bg)] transition-shadow ${
            shaking ? 'border-warn animate-shake' : 'border-i9 focus-within:shadow-[0_0_0_4px_var(--i9-tint)]'
          }`}
        >
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKey}
            onFocus={() => setOpen(results.length > 0)}
            onBlur={() => setTimeout(() => setOpen(false), 120)}
            placeholder="Bipe código / EAN ou digite o nome"
            autoFocus
            className="flex-1 min-w-0 bg-transparent border-0 outline-none text-lg"
            autoComplete="off"
          />
          {mult > 1 && (
            <span className="px-2 py-0.5 rounded-md bg-i9 text-white font-extrabold text-sm shrink-0">
              ×{mult}
            </span>
          )}
        </div>
        {open && (
          <SearchSuggestions
            items={results}
            highlightIdx={hiIdx}
            onPick={(p) => {
              onPick(p, mult);
              setQuery('');
              setResults([]);
              setOpen(false);
              onMultChange(1);
              inputRef.current?.focus();
            }}
            query={query}
          />
        )}
      </div>
      <MultChips value={mult} onChange={onMultChange} />
    </div>
  );
});

export default ScanBox;
