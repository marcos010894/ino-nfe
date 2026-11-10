// Coluna de pagamento: 4 métodos primários (grid 2×2) + 2 secundários,
// linhas de pagamento que crescem naturalmente, status (falta/ok/troco).
// O card inteiro é overflow-auto — sem área interna squishada.

import { useEffect, useRef, useState, type ReactElement } from 'react';
import { Banknote, CreditCard, Wallet, X, Zap } from 'lucide-react';
import { fromCents, toCents } from '../money';
import type { Method, Payment, PayState } from '../types';

const METHODS: { key: Method; label: string; icon: ReactElement; primary: boolean }[] = [
  { key: 'pix',       label: 'PIX',        icon: <Zap size={18} />,        primary: true  },
  { key: 'dinheiro',  label: 'Dinheiro',   icon: <Banknote size={18} />,   primary: true  },
  { key: 'credito',   label: 'Crédito',    icon: <CreditCard size={18} />, primary: true  },
  { key: 'debito',    label: 'Débito',     icon: <CreditCard size={18} />, primary: true  },
  { key: 'crediario', label: 'Crediário',  icon: <Wallet size={18} />,     primary: false },
  { key: 'vale',      label: 'Vale-troca', icon: <Wallet size={18} />,     primary: false },
];

export default function PaymentCard({
  total,
  paid,
  change,
  payState,
  payments,
  onAdd,
  onEdit,
  onRemove,
}: {
  total: number;
  paid: number;
  change: number;
  payState: PayState;
  payments: Payment[];
  onAdd: (m: Method, suggested: number) => void;
  onEdit: (id: number, patch: Partial<Payment>) => void;
  onRemove: (id: number) => void;
}) {
  const primary   = METHODS.filter((m) =>  m.primary);
  const secondary = METHODS.filter((m) => !m.primary);
  const remaining = Math.max(0, total - paid);

  // Focus automático no input do último pagamento adicionado
  const prevLenRef = useRef(payments.length);
  useEffect(() => {
    if (payments.length > prevLenRef.current) {
      const last = payments[payments.length - 1];
      if (last) {
        const el = document.getElementById(`pay-amt-${last.id}`);
        if (el instanceof HTMLInputElement) {
          el.focus();
          el.select();
          el.scrollIntoView({ block: 'nearest' });
        }
      }
    }
    prevLenRef.current = payments.length;
  }, [payments]);

  return (
    // Card cresce com o conteúdo e o card inteiro scrolla — igual ao mockup HTML
    <div className="bg-card border border-line-soft rounded-2xl flex-1 min-h-0 overflow-auto p-5 flex flex-col gap-4">

      <p className="text-sm font-bold text-ink m-0">Como o cliente vai pagar?</p>

      {/* Grid 2×2 — métodos primários */}
      <div className="grid grid-cols-2 gap-2">
        {primary.map((m) => (
          <button
            key={m.key}
            type="button"
            onClick={() => { if (remaining > 0) onAdd(m.key, remaining); }}
            disabled={payments.length >= 20 || remaining <= 0}
            className="h-14 rounded-xl border border-line bg-card text-ink font-bold text-sm inline-flex items-center justify-center gap-2 hover:border-i9 hover:bg-i9-tint hover:text-i9 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {m.icon}
            {m.label}
          </button>
        ))}
      </div>

      {/* Secundários — link style */}
      {secondary.length > 0 && (
        <div className="flex gap-2 flex-wrap">
          {secondary.map((m) => (
            <button
              key={m.key}
              type="button"
              onClick={() => { if (remaining > 0) onAdd(m.key, remaining); }}
              disabled={payments.length >= 20 || remaining <= 0}
              className="h-9 px-4 rounded-full border border-line bg-card text-sm font-semibold text-muted hover:border-i9 hover:text-i9 inline-flex items-center gap-1.5 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {m.icon}
              {m.label}
            </button>
          ))}
        </div>
      )}

      {/* Linhas de pagamento — crescem naturalmente, sem wrapper scroll */}
      {payments.length > 0 && (
        <div className="flex flex-col gap-2">
          {payments.map((p) => (
            <PaymentRow
              key={p.id}
              payment={p}
              onEdit={(patch) => onEdit(p.id, patch)}
              onRemove={() => onRemove(p.id)}
            />
          ))}
        </div>
      )}

      {/* Status: falta / ok / troco / excesso */}
      <StatusBar
        payState={payState}
        falta={Math.max(0, total - paid)}
        excesso={Math.max(0, paid - total)}
        change={change}
      />
    </div>
  );
}

function labelFor(m: Method): string {
  switch (m) {
    case 'pix':       return 'PIX';
    case 'dinheiro':  return 'Dinheiro';
    case 'credito':   return 'Crédito';
    case 'debito':    return 'Débito';
    case 'crediario': return 'Crediário';
    case 'vale':      return 'Vale-troca';
  }
}

function PaymentRow({
  payment,
  onEdit,
  onRemove,
}: {
  payment: Payment;
  onEdit: (patch: Partial<Payment>) => void;
  onRemove: () => void;
}) {
  // Input semi-controlado: digita livre, status atualiza em tempo real,
  // sem reformatar enquanto o usuário está no campo (isFocusedRef).
  const [display, setDisplay] = useState(() => fromCents(payment.amount));
  const isFocusedRef = useRef(false);

  useEffect(() => {
    if (!isFocusedRef.current) {
      setDisplay(fromCents(payment.amount));
    }
  }, [payment.amount]);

  const showParc = payment.method === 'credito';

  return (
    <div className="grid gap-2 items-center rounded-xl bg-surface-2 border border-line px-3 py-1.5"
         style={{ gridTemplateColumns: '1fr 128px 36px' }}>

      {/* Nome + ícone (+ parcelas se crédito) */}
      <div className="flex items-center gap-2 font-bold text-sm text-ink min-w-0">
        {labelFor(payment.method)}
        {showParc && (
          <select
            value={payment.inst}
            onChange={(e) => onEdit({ inst: parseInt(e.target.value, 10) })}
            className="h-7 px-1.5 rounded-md border border-line bg-card text-xs font-semibold"
          >
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <option key={n} value={n}>
                {n}× {payment.amount > 0 ? `R$ ${fromCents(Math.round(payment.amount / n))}` : ''}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Valor — input com borda azul clara, destaque */}
      <input
        id={`pay-amt-${payment.id}`}
        value={display}
        onChange={(e) => {
          setDisplay(e.target.value);
          onEdit({ amount: toCents(e.target.value) });
        }}
        onFocus={(e) => { isFocusedRef.current = true; e.target.select(); }}
        onBlur={(e) => {
          isFocusedRef.current = false;
          const cents = toCents(e.target.value);
          onEdit({ amount: cents });
          setDisplay(fromCents(cents));
        }}
        className="h-10 w-full rounded-lg border border-i9/50 bg-card text-right px-2.5 font-extrabold text-base focus:border-i9 focus:outline-none"
        inputMode="decimal"
      />

      {/* Remover */}
      <button
        type="button"
        onClick={onRemove}
        className="w-9 h-9 rounded-lg text-muted hover:bg-warn-tint hover:text-warn grid place-items-center"
      >
        <X size={14} />
      </button>
    </div>
  );
}

function StatusBar({
  payState,
  falta,
  excesso,
  change,
}: {
  payState: PayState;
  falta: number;
  excesso: number;
  change: number;
}) {
  if (payState === 'empty') return null;
  if (payState === 'falta') {
    return (
      <div className="px-3 py-2.5 rounded-xl bg-warn-tint text-warn font-bold text-sm flex justify-between">
        <span>Falta pagar</span>
        <span>R$ {fromCents(falta)}</span>
      </div>
    );
  }
  if (payState === 'ok') {
    return (
      <div className="px-3 py-2.5 rounded-xl bg-ok-tint text-ok font-bold text-sm text-center">
        Pagamento completo ✓
      </div>
    );
  }
  if (payState === 'troco') {
    return (
      <div className="px-3 py-2.5 rounded-xl bg-ok-tint text-ok font-bold text-sm flex justify-between">
        <span>Troco</span>
        <span>R$ {fromCents(change)}</span>
      </div>
    );
  }
  return (
    <div className="px-3 py-2.5 rounded-xl bg-warn-tint text-warn font-bold text-sm flex justify-between">
      <span>Passou do total</span>
      <span>+ R$ {fromCents(excesso)}</span>
    </div>
  );
}
