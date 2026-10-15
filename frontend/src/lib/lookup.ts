// Lookup externo centralizado (CNPJ na BrasilAPI, CEP no ViaCEP).
// Mesma lógica do EmpresaForm.tsx, só que compartilhável.
// BrasilAPI não tem endpoint CPF público — por isso só CNPJ+CEP aqui.

import { somenteDigitos, alfanumCNPJ } from './validators';

export interface DadosCnpj {
  razao_social?: string;
  nome_fantasia?: string;
  cep?: string;
  logradouro?: string;
  numero?: string;
  bairro?: string;
  cidade?: string;
  uf?: string;
  codigo_municipio?: string;
  telefone?: string;
  email?: string;
  inscricao_municipal?: string;
}

export interface DadosCep {
  cep?: string;
  logradouro?: string;
  bairro?: string;
  cidade?: string;
  uf?: string;
  codigo_municipio?: string;
}

export async function buscarCnpj(cnpj: string): Promise<DadosCnpj | null> {
  // CNPJ alfanumérico (NT 2026.004) pode conter letras — mantém pra URL.
  // BrasilAPI pode ainda não ter CNPJ alfa indexado (early-2026 era 404).
  // Em caso de 404 com CNPJ alfa, devolve null sem erro (apenas sem autofill).
  const limpo = alfanumCNPJ(cnpj);
  if (limpo.length !== 14) return null;
  try {
    const res = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${limpo}`);
    if (!res.ok) return null;
    const data = await res.json();
    return {
      razao_social: data.razao_social || data.nome || undefined,
      nome_fantasia: data.nome_fantasia || data.fantasia || undefined,
      cep: data.cep ? String(data.cep) : undefined,
      logradouro: data.logradouro || undefined,
      numero: data.numero ? String(data.numero) : undefined,
      bairro: data.bairro || undefined,
      cidade: data.municipio || data.localidade || undefined,
      uf: data.uf || undefined,
      codigo_municipio: data.codigo_municipio_ibge
        ? String(data.codigo_municipio_ibge)
        : data.codigo_municipio
          ? String(data.codigo_municipio)
          : undefined,
      telefone: data.ddd_telefone_1 || data.telefone || undefined,
      email: data.email || undefined,
      inscricao_municipal: data.inscricao_municipal || undefined,
    };
  } catch (err) {
    console.warn('buscarCnpj falhou', err);
    return null;
  }
}

export async function buscarCep(cep: string): Promise<DadosCep | null> {
  const limpo = somenteDigitos(cep);
  if (limpo.length !== 8) return null;
  try {
    const res = await fetch(`https://viacep.com.br/ws/${limpo}/json/`);
    if (!res.ok) return null;
    const data = await res.json();
    if (data.erro) return null;
    return {
      cep: data.cep || undefined,
      logradouro: data.logradouro || undefined,
      bairro: data.bairro || undefined,
      cidade: data.localidade || undefined,
      uf: data.uf || undefined,
      codigo_municipio: data.ibge ? String(data.ibge) : undefined,
    };
  } catch (err) {
    console.warn('buscarCep falhou', err);
    return null;
  }
}
