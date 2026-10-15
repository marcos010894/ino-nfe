export function formatCPF(value: string) {
  return value
    .replace(/\D/g, '') // remove não números
    .replace(/(\d{3})(\d)/, '$1.$2')
    .replace(/(\d{3})(\d)/, '$1.$2')
    .replace(/(\d{3})(\d{1,2})/, '$1-$2')
    .replace(/(-\d{2})\d+?$/, '$1'); // max 11 dígitos numéricos
}

// CNPJ alfanumérico (NT 2026.004): 12 primeiras posições [A-Z0-9], 2 últimas
// dígitos (DV). Máscara posicional AA.AAA.AAA/AAAA-DD.
// Usa `[A-Z0-9]` em vez de `\d` nas 12 primeiras pra deixar as letras passarem.
export function formatCNPJ(value: string) {
  const limpo = (value || '')
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .slice(0, 14);
  if (limpo.length <= 2) return limpo;
  if (limpo.length <= 5) return `${limpo.slice(0, 2)}.${limpo.slice(2)}`;
  if (limpo.length <= 8) return `${limpo.slice(0, 2)}.${limpo.slice(2, 5)}.${limpo.slice(5)}`;
  if (limpo.length <= 12) return `${limpo.slice(0, 2)}.${limpo.slice(2, 5)}.${limpo.slice(5, 8)}/${limpo.slice(8)}`;
  return `${limpo.slice(0, 2)}.${limpo.slice(2, 5)}.${limpo.slice(5, 8)}/${limpo.slice(8, 12)}-${limpo.slice(12, 14)}`;
}

// Específico de CNPJ — mantém letras. Use isso ao enviar CNPJ pro backend.
// `unformat` genérico continua removendo tudo que não é dígito (CEP, telefone).
export function unformatCNPJ(value: string) {
  return (value || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
}

export function formatCEP(value: string) {
  return value
    .replace(/\D/g, '')
    .replace(/(\d{5})(\d)/, '$1-$2')
    .replace(/(-\d{3})\d+?$/, '$1'); // max 8 dígitos numéricos
}

export function formatTelefone(value: string) {
  // Aceita (11) 99999-9999 ou (11) 3333-3333
  const numbers = value.replace(/\D/g, '');
  if (numbers.length <= 10) {
    return numbers
      .replace(/(\d{2})(\d)/, '($1) $2')
      .replace(/(\d{4})(\d)/, '$1-$2')
      .replace(/(-\d{4})\d+?$/, '$1');
  }
  return numbers
    .replace(/(\d{2})(\d)/, '($1) $2')
    .replace(/(\d{5})(\d)/, '$1-$2')
    .replace(/(-\d{4})\d+?$/, '$1');
}

export function unformat(value: string) {
  return value.replace(/\D/g, '');
}
