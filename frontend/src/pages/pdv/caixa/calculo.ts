// V1.2 Caixa · funções puras (espelho de backend/app/services/pdv_caixa_calculo.py).
// Tudo em centavos. Não lê backend — só usa valores que o /atual ou /detalhe já trouxe.

export const LIMITE_DIF = 2000; // R$ 20,00
export const LIMITE_PCT = 0.05; // 5%

export type Conta = {
  inicial: number;
  vendas_dinheiro: number;
  colocado: number;
  retirado: number;
  esperado: number;
};

/** Esperado na gaveta = inicial + vendas em dinheiro (líquido de troco) + colocado − retirado. */
export function calcularEsperado(
  inicial: number,
  vendasDinheiro: number,
  movimentos: Array<{ sinal: number; valor_centavos: number }>,
): Conta {
  let colocado = 0;
  let retirado = 0;
  for (const m of movimentos) {
    if (m.sinal > 0) colocado += m.valor_centavos;
    else if (m.sinal < 0) retirado += m.valor_centavos;
  }
  return {
    inicial,
    vendas_dinheiro: vendasDinheiro,
    colocado,
    retirado,
    esperado: inicial + vendasDinheiro + colocado - retirado,
  };
}

/** Diferença entre contado e esperado. Positivo = sobra, negativo = falta. */
export function diferenca(contado: number, esperado: number): number {
  return contado - esperado;
}

/** Diferença "grande" para pedir causa: > R$ 20 OU > 5% do esperado. */
export function diferencaGrande(dif: number, esperado: number): boolean {
  return Math.abs(dif) > Math.max(LIMITE_DIF, Math.round(Math.abs(esperado) * LIMITE_PCT));
}

/** Resultado categorizado para a UI (ok / sobra / falta). */
export type ResultadoKind = 'ok' | 'sobra' | 'falta';
export type Resultado = { k: ResultadoKind; sym: string; text: string };

export function resultado(dif: number): Resultado {
  if (dif === 0) return { k: 'ok', sym: '✓', text: 'Bateu certinho' };
  if (dif > 0) return { k: 'sobra', sym: '↑', text: 'Sobrou dinheiro na gaveta' };
  return { k: 'falta', sym: '↓', text: 'Faltou dinheiro na gaveta' };
}

/** Sugestão de "fica" pra amanhã: devolve mesmo troco do dia, ou tudo se menos. */
export function sugestaoFica(inicial: number, contado: number): number {
  return Math.min(inicial, contado);
}
