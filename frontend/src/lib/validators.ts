// Validação de CPF/CNPJ (algoritmo DV oficial) + geradores de exemplo pros
// botões "CPF de exemplo" / "CNPJ de exemplo" do ClienteForm.

export type TipoPessoa = 'pf' | 'pj' | null;

export function somenteDigitos(valor: string | undefined | null): string {
  if (!valor) return '';
  return valor.replace(/\D/g, '');
}

// Normaliza CNPJ aceitando letras (NT 2026.004). CPF nunca tem letras —
// se tem alguma, assume PJ.
export function alfanumCNPJ(valor: string | undefined | null): string {
  if (!valor) return '';
  return valor.toUpperCase().replace(/[^0-9A-Z]/g, '');
}

export function tipoPessoaFromDoc(doc: string | undefined | null): TipoPessoa {
  const alfanum = alfanumCNPJ(doc);
  if (/[A-Z]/.test(alfanum)) return alfanum.length === 14 ? 'pj' : null;
  const d = somenteDigitos(doc);
  if (d.length === 11) return 'pf';
  if (d.length === 14) return 'pj';
  return null;
}

export function validarCPF(cpf: string | undefined | null): boolean {
  const d = somenteDigitos(cpf);
  if (d.length !== 11) return false;
  if (/^(\d)\1{10}$/.test(d)) return false;

  // Primeiro DV
  let soma = 0;
  for (let i = 0; i < 9; i++) soma += parseInt(d[i], 10) * (10 - i);
  let resto = (soma * 10) % 11;
  const dv1 = resto === 10 ? 0 : resto;
  if (dv1 !== parseInt(d[9], 10)) return false;

  // Segundo DV
  soma = 0;
  for (let i = 0; i < 10; i++) soma += parseInt(d[i], 10) * (11 - i);
  resto = (soma * 10) % 11;
  const dv2 = resto === 10 ? 0 : resto;
  return dv2 === parseInt(d[10], 10);
}

// Valida CNPJ (numérico OU alfanumérico — NT 2026.004).
// DV calculado com `charCodeAt(0) - 48`. Dígitos 0..9 → 0..9, letras A..Z → 17..42.
export function validarCNPJ(cnpj: string | undefined | null): boolean {
  const c = alfanumCNPJ(cnpj);
  if (c.length !== 14) return false;
  if (!/^[0-9A-Z]{12}\d{2}$/.test(c)) return false;
  // Sequência uniforme (todos iguais) é inválida
  if (new Set(c).size === 1) return false;

  const pesos1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  let soma = 0;
  for (let i = 0; i < 12; i++) soma += (c.charCodeAt(i) - 48) * pesos1[i];
  let resto = soma % 11;
  const dv1 = resto < 2 ? 0 : 11 - resto;
  if (dv1 !== parseInt(c[12], 10)) return false;

  const pesos2 = [6, ...pesos1];
  soma = 0;
  for (let i = 0; i < 13; i++) soma += (c.charCodeAt(i) - 48) * pesos2[i];
  resto = soma % 11;
  const dv2 = resto < 2 ? 0 : 11 - resto;
  return dv2 === parseInt(c[13], 10);
}

export function validarDocumento(doc: string | undefined | null): boolean {
  const alfanum = alfanumCNPJ(doc);
  if (/[A-Z]/.test(alfanum) && alfanum.length === 14) return validarCNPJ(alfanum);
  const d = somenteDigitos(doc);
  if (d.length === 11) return validarCPF(d);
  if (d.length === 14) return validarCNPJ(d);
  return false;
}

// ---------- geradores de exemplo (DV correto, sem máscara) ----------

function randomDigits(n: number): string {
  let out = '';
  for (let i = 0; i < n; i++) out += Math.floor(Math.random() * 10);
  return out;
}

export function gerarCPFExemplo(): string {
  // Nunca gera sequência uniforme — repete até sair algo diferente.
  for (let tentativa = 0; tentativa < 50; tentativa++) {
    const base = randomDigits(9);
    if (/^(\d)\1{8}$/.test(base)) continue;

    let soma = 0;
    for (let i = 0; i < 9; i++) soma += parseInt(base[i], 10) * (10 - i);
    let resto = (soma * 10) % 11;
    const dv1 = resto === 10 ? 0 : resto;

    const comDv1 = base + dv1;
    soma = 0;
    for (let i = 0; i < 10; i++) soma += parseInt(comDv1[i], 10) * (11 - i);
    resto = (soma * 10) % 11;
    const dv2 = resto === 10 ? 0 : resto;

    const cpf = comDv1 + dv2;
    if (!/^(\d)\1{10}$/.test(cpf)) return cpf;
  }
  // Fallback que nunca deveria rodar
  return '52998224725';
}

export function gerarCNPJExemplo(): string {
  for (let tentativa = 0; tentativa < 50; tentativa++) {
    const base = randomDigits(8) + '0001'; // sufixo filial padrão
    if (/^(\d)\1{11}$/.test(base)) continue;

    const pesos1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    let soma = 0;
    for (let i = 0; i < 12; i++) soma += parseInt(base[i], 10) * pesos1[i];
    let resto = soma % 11;
    const dv1 = resto < 2 ? 0 : 11 - resto;

    const comDv1 = base + dv1;
    const pesos2 = [6, ...pesos1];
    soma = 0;
    for (let i = 0; i < 13; i++) soma += parseInt(comDv1[i], 10) * pesos2[i];
    resto = soma % 11;
    const dv2 = resto < 2 ? 0 : 11 - resto;

    const cnpj = comDv1 + dv2;
    if (!/^(\d)\1{13}$/.test(cnpj)) return cnpj;
  }
  return '19131243000197';
}
