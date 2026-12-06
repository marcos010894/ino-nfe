// V1.2 Caixa · modal central "Caixa aberto": totais por forma, movimentos
// recentes, botões Colocar troco / Retirar dinheiro / Fechar caixa.

import { formatBRL } from '../money';
import { ModalShell } from './ModalShell';
import type { CaixaAtualAtivo, Movimento, UseCaixa } from './useCaixa';

function hora(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

function rotuloMov(m: Movimento): string {
  const map: Record<string, string> = {
    colocar: 'Troco colocado',
    retirar: 'Retirada',
    estorno: 'Movimento desfeito',
    estorno_venda: 'Venda cancelada',
  };
  const base = map[m.tipo] || m.tipo;
  return m.motivo ? `${base} · ${m.motivo}` : base;
}

/** Mostra botão "Desfazer" se o mov é < 60s atrás e não foi estorno. */
function podeDesfazer(m: Movimento): boolean {
  if (m.tipo === 'estorno' || m.tipo === 'estorno_venda') return false;
  const d = new Date(m.criado_em).getTime();
  if (!Number.isFinite(d)) return false;
  return Date.now() - d < 60_000;
}

export function CaixaAbertoModal({
  open,
  onClose,
  dados,
  caixa,
  onColocar,
  onRetirar,
  onFechar,
  onAbrirHistorico,
}: {
  open: boolean;
  onClose: () => void;
  dados: CaixaAtualAtivo;
  caixa: UseCaixa;
  onColocar: () => void;
  onRetirar: () => void;
  onFechar: () => void;
  onAbrirHistorico?: () => void;
}) {
  if (!dados.caixa) return null;

  const c = dados.caixa;
  const totais = dados.formas;
  const movs = dados.movimentos || [];
  const colocadoTotal = movs
    .filter((m) => m.tipo === 'colocar')
    .reduce((a, m) => a + m.valor_centavos, 0);
  const retiradoTotal = movs
    .filter((m) => m.tipo === 'retirar')
    .reduce((a, m) => a + m.valor_centavos, 0);

  const subtitulo = `Caixa nº ${c.numero}${
    dados.terminal ? ' · ' + dados.terminal.nome : ''
  }${c.reaberturas ? ` · reaberto ${c.reaberturas}×` : ''}`;

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      titulo="Caixa aberto"
      sub={subtitulo}
      wide
    >
      <span className="cx-meta">
        Aberto {hora(c.aberto_em)}
        {dados.abriu_por_nome ? ' por ' + dados.abriu_por_nome : ''}.
      </span>

      {dados.esquecido && (
        <div className="cx-note">
          Este caixa é de outro dia. Feche agora pra começar o de hoje.
        </div>
      )}

      <div className="cx-actions">
        <button type="button" className="cx-btn big" onClick={onColocar}>
          Colocar troco
        </button>
        <button type="button" className="cx-btn big" onClick={onRetirar}>
          Retirar dinheiro
        </button>
        <button
          type="button"
          className="cx-btn primary big"
          onClick={onFechar}
          autoFocus
        >
          Fechar caixa
        </button>
      </div>

      {totais && (
        <div className="cx-box">
          <h3>Recebido neste caixa</h3>
          <div className="cx-kv">
            <span>PIX</span>
            <b>{formatBRL(totais.pix)}</b>
          </div>
          <div className="cx-kv">
            <span>Cartão</span>
            <b>{formatBRL(totais.cartao)}</b>
          </div>
          <div className="cx-kv">
            <span>Crediário e vale</span>
            <b>{formatBRL(totais.outros)}</b>
          </div>
          <div className="cx-kv">
            <span>Dinheiro</span>
            <b>
              {dados.cego ? (
                <span className="cx-muted">confere no fechamento</span>
              ) : (
                formatBRL(totais.dinheiro)
              )}
            </b>
          </div>
        </div>
      )}

      {onAbrirHistorico && (
        <button type="button" className="cx-link" onClick={onAbrirHistorico}>
          Caixas anteriores
        </button>
      )}

      <div className="cx-box">
        <h3>
          Movimentos da gaveta · troco colocado {formatBRL(colocadoTotal)} ·
          retiradas {formatBRL(retiradoTotal)}
        </h3>
        <ul className="cx-movs">
          <li>
            <span>{hora(c.aberto_em)}</span>
            <span>Troco inicial</span>
            <b>{formatBRL(c.saldo_inicial_centavos)}</b>
            <span />
          </li>
          {movs.map((m) => (
            <li
              key={m.id}
              className={
                m.tipo === 'estorno' || m.tipo === 'estorno_venda' ? 'undone' : ''
              }
            >
              <span>{hora(m.criado_em)}</span>
              <span>{rotuloMov(m)}</span>
              <b>
                {m.tipo === 'retirar' || m.tipo === 'estorno_venda' ? '−' : '+'}{' '}
                {formatBRL(m.valor_centavos)}
              </b>
              <span>
                {podeDesfazer(m) && (
                  <button
                    type="button"
                    className="cx-link"
                    onClick={() => {
                      void caixa
                        .desfazerMov(c.id, m.uuid, m.valor_centavos)
                        .catch(() => {
                          /* silencia; o usuário verá na próxima recarga */
                        });
                    }}
                  >
                    Desfazer
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </ModalShell>
  );
}
