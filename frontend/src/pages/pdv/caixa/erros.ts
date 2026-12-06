// V1.2 Caixa · extrai mensagem de erro de response do axios.
// Backend manda `detail` como string plana OU como objeto {codigo, mensagem}.
// React crasha se setar estado com objeto que vai pra JSX como child.

export function mensagemErro(e: any, fallback: string): string {
  const detail = e?.response?.data?.detail;
  if (!detail) return fallback;
  if (typeof detail === 'string') return detail;
  if (typeof detail === 'object') {
    const msg = detail.mensagem || detail.msg;
    if (typeof msg === 'string' && msg) return msg;
  }
  return fallback;
}

/** Devolve o código do erro estruturado (JA_ABERTO / CAIXA_FECHADO / etc). */
export function codigoErro(e: any): string | null {
  const detail = e?.response?.data?.detail;
  if (typeof detail === 'object' && detail?.codigo) return String(detail.codigo);
  return null;
}
