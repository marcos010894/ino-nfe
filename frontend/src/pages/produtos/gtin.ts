/** Validação de GTIN/EAN no frontend (idêntica à do backend). */

export function limparGtin(codigo: string): string {
  const s = (codigo || '').replace(/^\][A-Za-z]\d/, '').replace(/\D/g, '');
  return s;
}

function dvGtin(digitos: string): number {
  let total = 0;
  [...digitos].reverse().forEach((c, i) => {
    total += Number(c) * (i % 2 === 0 ? 3 : 1);
  });
  return (10 - (total % 10)) % 10;
}

export function gtinValido(codigo: string): boolean {
  const g = limparGtin(codigo);
  if (![8, 12, 13, 14].includes(g.length)) return false;
  if (/^0+$/.test(g)) return false;
  return dvGtin(g.slice(0, -1)) === Number(g.slice(-1));
}

export function msgGtin(codigo: string): string {
  const g = limparGtin(codigo);
  if (!g) return '';
  if (g.length < 8) return '';
  if (![8, 12, 13, 14].includes(g.length))
    return `O código tem ${g.length} números. O EAN tem 8, 12, 13 ou 14.`;
  if (!gtinValido(g)) return 'Código inválido: confira os números ou bipe de novo.';
  return '';
}

export function ehInterno(codigo: string): boolean {
  const g = limparGtin(codigo);
  return g.length === 13 && g[0] === '2';
}
