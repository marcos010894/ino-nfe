// Hook central do PDV. Estado da venda em memória + ações.
// Idempotência: cada venda nasce com UUID próprio (gerado no cliente).

import { useCallback, useMemo, useState } from 'react';
import type { Sale, Launch, Discount, Method, Customer, Payment } from './types';
import * as R from './rules';

function uuid(): string {
  // crypto.randomUUID é padrão em browsers modernos (Chrome 92+, FF 95+, Safari 15.4+)
  const g = (globalThis as any).crypto;
  if (g?.randomUUID) return g.randomUUID();
  // Fallback simples (não precisa ser criptográfico — só idempotência)
  return 'xxxxxxxxxxxx4xxxyxxxxxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function newSale(): Sale {
  return {
    id: uuid(),
    launches: [],
    seq: 1,
    discount: null,
    customer: null,
    payments: [],
    pid: 1,
  };
}

export type FlashInfo = { code: string; price: number; at: number } | null;

export function useSale() {
  const [sale, setSale] = useState<Sale>(() => newSale());
  // Última linha animada (destaca .is-new/.flash). Setada em addProduct, limpa após 1s.
  const [flash, setFlash] = useState<FlashInfo>(null);

  const addProduct = useCallback((code: string, qty: number, price: number) => {
    setSale((s) => {
      const next: Launch = { seq: s.seq, code, qty: Math.max(1, Math.round(qty)), price };
      return { ...s, launches: [...s.launches, next], seq: s.seq + 1 };
    });
    setFlash({ code, price, at: Date.now() });
    setTimeout(() => setFlash(null), 1000);
  }, []);

  /** Desfaz o launch com maior seq. */
  const undo = useCallback(() => {
    setSale((s) => {
      if (s.launches.length === 0) return s;
      const maxSeqId = R.maxSeq(s);
      return { ...s, launches: s.launches.filter((l) => l.seq !== maxSeqId) };
    });
  }, []);

  /** Atualiza qty do grupo (code,price). qty=0 remove todos os launches do grupo. */
  const editQty = useCallback((code: string, price: number, newQty: number) => {
    setSale((s) => {
      const q = Math.max(0, Math.round(newQty));
      if (q === 0) {
        return { ...s, launches: s.launches.filter((l) => !(l.code === code && l.price === price)) };
      }
      // Mantém o launch com maior seq do grupo, remove os demais, ajusta qty.
      const group = s.launches.filter((l) => l.code === code && l.price === price);
      if (group.length === 0) return s;
      const keep = group.reduce((a, b) => (a.seq > b.seq ? a : b));
      const keepIds = new Set([keep.seq]);
      const launches = s.launches
        .filter((l) => !(l.code === code && l.price === price) || keepIds.has(l.seq))
        .map((l) => (l.seq === keep.seq ? { ...l, qty: q } : l));
      return { ...s, launches };
    });
  }, []);

  /** Atualiza o preço do grupo. Afeta todos os launches daquele (code,oldPrice). */
  const editPrice = useCallback((code: string, oldPrice: number, newPrice: number) => {
    setSale((s) => ({
      ...s,
      launches: s.launches.map((l) =>
        l.code === code && l.price === oldPrice ? { ...l, price: Math.max(0, newPrice) } : l,
      ),
    }));
  }, []);

  /** Remove o grupo (code,price) inteiro. */
  const removeGroup = useCallback((code: string, price: number) => {
    setSale((s) => ({
      ...s,
      launches: s.launches.filter((l) => !(l.code === code && l.price === price)),
    }));
  }, []);

  const applyDiscount = useCallback((d: Discount) => {
    setSale((s) => ({ ...s, discount: d }));
  }, []);

  const setCustomer = useCallback((c: Customer) => {
    setSale((s) => ({ ...s, customer: c }));
  }, []);

  const addPayment = useCallback((method: Method, suggestedAmount: number) => {
    setSale((s) => {
      if (s.payments.length >= 20) return s;
      const next: Payment = {
        id: s.pid,
        method,
        amount: Math.max(0, suggestedAmount),
        inst: 1,
      };
      return { ...s, payments: [...s.payments, next], pid: s.pid + 1 };
    });
  }, []);

  const editPayment = useCallback((id: number, patch: Partial<Payment>) => {
    setSale((s) => ({
      ...s,
      payments: s.payments.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    }));
  }, []);

  const removePayment = useCallback((id: number) => {
    setSale((s) => ({ ...s, payments: s.payments.filter((p) => p.id !== id) }));
  }, []);

  const startNewSale = useCallback(() => {
    setSale(newSale());
    setFlash(null);
  }, []);

  const derived = useMemo(() => {
    return {
      subtotal: R.subtotal(sale),
      discount: R.discountAmount(sale),
      total: R.total(sale),
      paid: R.paid(sale),
      change: R.change(sale),
      payState: R.payState(sale),
      pieces: R.pieces(sale),
    };
  }, [sale]);

  return {
    sale,
    flash,
    ...derived,
    addProduct,
    undo,
    editQty,
    editPrice,
    removeGroup,
    applyDiscount,
    setCustomer,
    addPayment,
    editPayment,
    removePayment,
    startNewSale,
  };
}

export type UseSaleReturn = ReturnType<typeof useSale>;
