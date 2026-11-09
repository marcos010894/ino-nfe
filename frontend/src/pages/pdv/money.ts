// Dinheiro em CENTAVOS. Helpers de parse/format pt-BR.

/** Converte reais (float, ex: 12.5) ou string pt-BR em centavos. */
export function toCents(input: number | string | null | undefined): number {
  if (input == null || input === '') return 0;
  if (typeof input === 'number') return Math.round(input * 100);
  // string "12,50", "1.234,56", "12.5", "R$ 10"
  let s = String(input).trim().replace(/r\$\s*/gi, '');
  if (!s) return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
  // "1.500" → separador de milhar sem vírgula (exatamente 3 dígitos após o ponto)
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = Number(s.replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

/** Centavos → "1.234,56" (sem R$). */
export function fromCents(cents: number): string {
  const r = (Math.round(cents) / 100).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return r;
}

/** Centavos → "R$ 1.234,56". */
export function formatBRL(cents: number): string {
  return 'R$ ' + fromCents(cents);
}

/** Centavos → float em reais (pra enviar ao backend que espera float). */
export function centsToReais(cents: number): number {
  return Math.round(cents) / 100;
}
