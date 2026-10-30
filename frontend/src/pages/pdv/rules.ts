// Regras puras do PDV. Nenhum side-effect. Entrada: Sale. Saída: números/listas.
// Espelha o `rules.ts`/`rules.py` do protótipo. Testável à parte.

import type { Sale, Launch, GroupedLine, PayState, Discount } from './types';

export function subtotal(s: Sale): number {
  return s.launches.reduce((acc, l) => acc + l.qty * l.price, 0);
}

export function discountAmount(s: Sale): number {
  const sub = subtotal(s);
  if (!s.discount) return 0;
  if (s.discount.type === '%') {
    const pct = Math.max(0, Math.min(100, s.discount.value));
    return Math.round((sub * pct) / 100);
  }
  // R$ (centavos): nunca descontar mais que o subtotal
  return Math.min(Math.max(0, s.discount.value), sub);
}

export function total(s: Sale): number {
  return Math.max(0, subtotal(s) - discountAmount(s));
}

export function paid(s: Sale): number {
  return s.payments.reduce((acc, p) => acc + Math.max(0, p.amount), 0);
}

/** Soma só os pagamentos em dinheiro (pra calcular troco). */
export function cashPaid(s: Sale): number {
  return s.payments
    .filter((p) => p.method === 'dinheiro')
    .reduce((acc, p) => acc + Math.max(0, p.amount), 0);
}

/** Troco disponível (só a parte paga em dinheiro cobre). */
export function change(s: Sale): number {
  const t = total(s);
  const pay = paid(s);
  if (pay <= t) return 0;
  const excess = pay - t;
  // Troco só é devido até o limite do dinheiro pago. Se o excesso vem de PIX/cartão,
  // é "excesso" (erro de digitação do operador), não troco.
  return Math.min(excess, cashPaid(s));
}

export function payState(s: Sale): PayState {
  if (s.payments.length === 0) return 'empty';
  const t = total(s);
  const pay = paid(s);
  if (pay < t) return 'falta';
  if (pay === t) return 'ok';
  // pay > t
  const excess = pay - t;
  if (excess <= cashPaid(s)) return 'troco';
  return 'excesso';
}

export function pieces(s: Sale): number {
  return s.launches.reduce((acc, l) => acc + l.qty, 0);
}

export function maxSeq(s: Sale): number {
  return s.launches.reduce((m, l) => Math.max(m, l.seq), 0);
}

/** Última launch cronologicamente (maior seq). */
export function lastLaunch(s: Sale): Launch | null {
  if (s.launches.length === 0) return null;
  return s.launches.reduce((a, b) => (a.seq > b.seq ? a : b));
}

/** Agrupa launches por (code, price). Retorna linhas ordenadas pelo seq mais
 * recente desc (linha com launch mais novo fica no topo). */
export function groupedLines(
  s: Sale,
  catalog: Record<string, { venda: number }>,
): GroupedLine[] {
  const map = new Map<string, GroupedLine>();
  for (const l of s.launches) {
    const key = `${l.code}|${l.price}`;
    const existing = map.get(key);
    if (existing) {
      existing.qty += l.qty;
      existing.total = existing.qty * existing.price;
      existing.seqs.push(l.seq);
    } else {
      map.set(key, {
        code: l.code,
        price: l.price,
        qty: l.qty,
        catalogPrice: Math.round((catalog[l.code]?.venda ?? 0) * 100),
        seqs: [l.seq],
        total: l.qty * l.price,
      });
    }
  }
  for (const line of map.values()) line.seqs.sort((a, b) => a - b);
  const lines = Array.from(map.values());
  lines.sort((a, b) => Math.max(...b.seqs) - Math.max(...a.seqs));
  return lines;
}

/** Linhas em modo desagrupado (1 por launch, seq desc). */
export function ungroupedLines(s: Sale): Launch[] {
  return [...s.launches].sort((a, b) => b.seq - a.seq);
}

/** Preview do desconto sem aplicar ao Sale. */
export function previewDiscount(sub: number, d: Discount): { desc: number; total: number } {
  if (!d) return { desc: 0, total: sub };
  const fake: Sale = {
    id: '', launches: [], seq: 1, discount: d, customer: null, payments: [], pid: 1,
  };
  const desc = (() => {
    if (d.type === '%') {
      const pct = Math.max(0, Math.min(100, d.value));
      return Math.round((sub * pct) / 100);
    }
    return Math.min(Math.max(0, d.value), sub);
  })();
  void fake;
  return { desc, total: Math.max(0, sub - desc) };
}
