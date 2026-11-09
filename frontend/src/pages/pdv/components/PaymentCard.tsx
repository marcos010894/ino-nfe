// Coluna de pagamento: 4 métodos primários (grid) + 2 secundários (link),
// lista de linhas de pagamento (scroll interno), status (falta/ok/troco/excesso).

import { useEffect, useRef, useState, type ReactElement } from 'react';
import { Banknote, CreditCard, Wallet, X, Zap } from 'lucide-react';
import { fromCents, toCents } from '../money';
import type { Method, Payment, PayState } from '../types';

const METHODS: { key: Method; label: string; icon: ReactElement; primary: boolean }[] = [
  { key: 'pix', label: 'PIX', icon: <Zap size={16} />, primary: true },
  { key: 'dinheiro', label: 'Dinheiro', icon: <Banknote size={16} />, primary: true },
  { key: 'credito', label: 'Crédito', icon: <CreditCard size={16} />, primary: true },
  { key: 'debito', label: 'Débito', icon: <CreditCard size={16} />, primary: true },
  { key: 'crediario', label: 'Crediário', icon: <Wallet size={16} />, primary: false },
  { key: 'vale', label: 'Vale-troca', icon: <Wallet size={16} />, primary: false },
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
  const primary = METHODS.filter((m) => m.primary);
  const secondary = METHODS.filter((m) => !m.primary);
  const falta = Math.max(0, total - paid);
  const excesso = Math.max(0, paid - total);
  const activeMethods = new Set(payments.map((p) => p.method));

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
        }
      }
    }
    prevLenRef.current = payments.length;
  }, [payments]);

  function suggested() {
    return Math.max(0, total - paid);
  }

  return (
    <div className="bg-card border border-line-soft rounded-2xl flex flex-col flex-1 min-h-0 overflow-hidden">
      <div className="px-3.5 py-2.5 border-b border-line-soft shrink-0">
        <div className="text-xs font-bold uppercase tracking-wider text-muted">Pagamento</div>
      </div>

      <div className="px-3.5 py-3 shrink-0">
        <div className="grid grid-cols-2 gap-2">
          {primary.map((m) => {
            const isActive = activeMethods.has(m.key);
            return (
              <button
                key={m.key}
                type="button"
                aria-pressed={isActive}
                onClick={() => {
                  if (isActive) {
                    payments.filter((p) => p.method === m.key).forEach((p) => onRemove(p.id));
                  } else {
                    onAdd(m.key, suggested());
                  }
                }}
                disabled={!isActive && payments.length >= 20}
                className={
                  isActive
                    ? 'h-11 rounded-lg bg-i9 border border-i9 text-white font-bold text-sm inline-flex items-center justify-center gap-2 shadow-sm ring-2 ring-i9/30 transition-colors disabled:opacity-40'
                    : 'h-11 rounded-lg bg-card border border-line text-ink font-bold text-sm inline-flex items-center justify-center gap-2 hover:border-i9 hover:bg-i9-tint hover:text-i9 transition-colors disabled:opacity-40'
                }
              >
                {m.icon}
                {m.label}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap gap-2 mt-2">
          {secondary.map((m) => {
            const isActive = activeMethods.has(m.key);
            return (
              <button
                key={m.key}
                type="button"
                aria-pressed={isActive}
                onClick={() => {
                  if (isActive) {
                    payments.filter((p) => p.method === m.key).forEach((p) => onRemove(p.id));
                  } else {
                    onAdd(m.key, suggested());
                  }
                }}
                disabled={!isActive && payments.length >= 20}
                className={
                  isActive
                    ? 'h-9 px-3 rounded-full border border-i9 bg-i9 text-white text-sm font-semibold inline-flex items-center gap-1.5 shadow-sm transition-colors disabled:opacity-40'
                    : 'h-9 px-3 rounded-full border border-line bg-card text-sm font-semibold text-muted hover:border-i9 hover:text-i9 inline-flex items-center gap-1.5 transition-colors disabled:opacity-40'
                }
              >
                {m.icon}
                {m.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-auto px-3.5">
        {payments.length === 0 ? (
          <div className="text-sm text-muted py-6 text-center">
            Clique num método pra adicionar
          </div>
        ) : (
          <div className="flex flex-col gap-2 pb-2">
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
      </div>

      <div className="shrink-0 px-3.5 py-3 border-t border-line-soft text-sm">
        <div className="flex items-center justify-between">
          <span className="text-muted">Total</span>
          <span className="font-semibold">R$ {fromCents(total)}</span>
        </div>
        <div className="flex items-center justify-between mt-1">
          <span className="text-muted">Pago</span>
          <span className="font-semibold">R$ {fromCents(paid)}</span>
        </div>
        <StatusBar
          payState={payState}
          falta={falta}
          excesso={excesso}
          change={change}
        />
      </div>
    </div>
  );
}

function labelFor(m: Method): string {
  switch (m) {
    case 'pix': return 'PIX';
    case 'dinheiro': return 'Dinheiro';
    case 'credito': return 'Crédito';
    case 'debito': return 'Débito';
    case 'crediario': return 'Crediário';
    case 'vale': return 'Vale-troca';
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
  // Input semi-controlado: exibe o que o usuário digita livremente.
  // Só parseia e reformata ao sair do campo (blur), não a cada tecla.
  const [display, setDisplay] = useState(() => fromCents(payment.amount));

  useEffect(() => {
    setDisplay(fromCents(payment.amount));
  }, [payment.amount]);

  const showParc = payment.method === 'credito';
  return (
    <div className="flex items-center gap-2 bg-[color:var(--bg)] rounded-lg px-2 py-1.5">
      <div className="text-sm font-bold text-ink w-20 shrink-0">{labelFor(payment.method)}</div>
      <input
        id={`pay-amt-${payment.id}`}
        value={display}
        onChange={(e) => setDisplay(e.target.value)}
        onFocus={(e) => e.target.select()}
        onBlur={(e) => {
          const cents = toCents(e.target.value);
          onEdit({ amount: cents });
          setDisplay(fromCents(cents));
        }}
        className="flex-1 min-w-0 h-9 px-2 rounded-md border border-line bg-card text-right font-semibold"
        inputMode="decimal"
      />
      {showParc && (
        <select
          value={payment.inst}
          onChange={(e) => onEdit({ inst: parseInt(e.target.value, 10) })}
          className="h-9 px-1.5 rounded-md border border-line bg-card text-xs font-semibold shrink-0"
        >
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <option key={n} value={n}>
              {n}× {payment.amount > 0 ? `R$ ${fromCents(Math.round(payment.amount / n))}` : ''}
            </option>
          ))}
        </select>
      )}
      <button
        type="button"
        onClick={onRemove}
        className="w-8 h-8 rounded-md text-muted hover:bg-warn-tint hover:text-warn grid place-items-center shrink-0"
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
      <div className="mt-2 px-2 py-1.5 rounded-md bg-warn-tint text-warn font-bold text-sm text-center">
        Falta R$ {fromCents(falta)}
      </div>
    );
  }
  if (payState === 'ok') {
    return (
      <div className="mt-2 px-2 py-1.5 rounded-md bg-ok-tint text-ok font-bold text-sm text-center">
        Pagamento completo
      </div>
    );
  }
  if (payState === 'troco') {
    return (
      <div className="mt-2 px-2 py-1.5 rounded-md bg-ok-tint text-ok font-bold text-sm text-center">
        Troco R$ {fromCents(change)}
      </div>
    );
  }
  // excesso
  return (
    <div className="mt-2 px-2 py-1.5 rounded-md bg-warn-tint text-warn font-bold text-sm text-center">
      Excesso R$ {fromCents(excesso)} — ajuste os pagamentos
    </div>
  );
}
