/** Formatação e parsing de valores monetários em pt-BR. */

export function lerReais(x: unknown): number | null {
  if (typeof x === 'number') return x;
  let s = String(x ?? '').trim().toLowerCase().replace(/r\$\s*/g, '');
  if (!s) return null;
  const f = s.match(/^(\d+)\s*(?:reais)?\s*e\s*(\d{1,2})(?:\s*centavos)?$/);
  if (f) return Number(f[1]) + Number(f[2].padStart(2, '0')) / 100;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
  const n = Number(s.replace(/[^\d.]/g, ''));
  return Number.isFinite(n) && /\d/.test(s) ? Math.round(n * 100) / 100 : null;
}

export function formatarReais(n: number | null | undefined): string {
  if (n == null) return '';
  return n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function markup(custo: number, fator: number): number {
  return Math.max(0.9, Math.ceil(custo * fator - 0.9) + 0.9);
}

export function fmtNcm(d: string): string {
  const s = (d || '').replace(/\D/g, '').slice(0, 8);
  if (s.length > 6) return s.slice(0, 4) + '.' + s.slice(4, 6) + '.' + s.slice(6);
  if (s.length > 4) return s.slice(0, 4) + '.' + s.slice(4);
  return s;
}
