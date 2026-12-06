// V1.2 Caixa · composer que o Pdv.tsx consome.
// Expõe: { chaveLigada, Botao, Faixa, Janela, podeFinalizar, recarregar }.
// Internamente carrega /atual via useCaixa, decide quando mostrar cada modal
// e guarda um callback de "retomar a venda" quando o fluxo foi disparado por
// podeFinalizar (venda em dinheiro + caixa fechado).

import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../../../lib/api';
import { formatBRL } from '../money';
import { AbrirCaixaDialog } from './AbrirCaixaDialog';
import { CaixaAbertoModal } from './CaixaAbertoModal';
import { ErroBoundary } from './ErroBoundary';
import { FecharCaixaDialog } from './FecharCaixaDialog';
import { MovimentoDialog } from './MovimentoDialog';
import { isAtivo, useCaixa } from './useCaixa';

type Empresa = { id: number; razao_social: string; nome_fantasia?: string | null };
type Me = { nome: string };

type Dialog = null | 'abrir' | 'menu' | 'colocar' | 'retirar' | 'fechar';

export function useCaixaNoPdv(empresaId: number | null) {
  const caixa = useCaixa(empresaId);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [abrirRazao, setAbrirRazao] = useState<'finish' | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [empresa, setEmpresa] = useState<Empresa | null>(null);
  const retomarRef = useRef<(() => void) | null>(null);

  // Carrega /auth/me uma vez (operador dos subtítulos).
  useEffect(() => {
    let vivo = true;
    (async () => {
      try {
        const r = await api.get<Me>('/auth/me');
        if (vivo) setMe({ nome: r.data.nome });
      } catch {
        /* silencia */
      }
    })();
    return () => {
      vivo = false;
    };
  }, []);

  // Carrega empresa pra nome do comprovante.
  useEffect(() => {
    if (!empresaId) {
      setEmpresa(null);
      return;
    }
    let vivo = true;
    (async () => {
      try {
        const r = await api.get<Empresa>(`/empresas/${empresaId}`);
        if (vivo) setEmpresa(r.data);
      } catch {
        /* silencia */
      }
    })();
    return () => {
      vivo = false;
    };
  }, [empresaId]);

  const ativo = isAtivo(caixa.atual) ? caixa.atual : null;
  const chaveLigada = !!ativo;
  const temCaixaAberto = !!ativo?.caixa;

  const abrirMenu = useCallback(() => {
    if (!ativo) return;
    if (ativo.caixa) setDialog('menu');
    else {
      setAbrirRazao(null);
      setDialog('abrir');
    }
  }, [ativo]);

  // Gate: se a venda tem dinheiro e não há caixa aberto, bloqueia e abre o
  // modal de abrir. Quando o caixa for aberto, chamamos o retry do PDV.
  const podeFinalizar = useCallback(
    (temDinheiro: boolean, retry: () => void): boolean => {
      if (!chaveLigada) return true;
      if (!temDinheiro) return true;
      if (temCaixaAberto) return true;
      retomarRef.current = retry;
      setAbrirRazao('finish');
      setDialog('abrir');
      return false;
    },
    [chaveLigada, temCaixaAberto],
  );

  const fecharDialog = useCallback(() => {
    setDialog(null);
    setAbrirRazao(null);
  }, []);

  const Botao = useCallback(
    function Botao() {
      if (!chaveLigada) return null;
      const valorBotao =
        ativo && ativo.caixa && !ativo.cego && ativo.formas
          ? formatBRL(
              ativo.formas.pix +
                ativo.formas.dinheiro +
                ativo.formas.cartao +
                ativo.formas.outros,
            )
          : null;
      return (
        <button
          type="button"
          className="cx-btn"
          onClick={abrirMenu}
          aria-haspopup="dialog"
        >
          <span className={`cx-dot ${temCaixaAberto ? 'on' : 'off'}`} />
          {temCaixaAberto ? (
            <>Caixa aberto{valorBotao ? ` · ${valorBotao}` : ''}</>
          ) : (
            <>Abrir caixa</>
          )}
        </button>
      );
    },
    [chaveLigada, ativo, temCaixaAberto, abrirMenu],
  );

  const Faixa = useCallback(
    function Faixa({ temItens }: { temItens: boolean }) {
      if (!chaveLigada || temCaixaAberto || !temItens) return null;
      const sugestao = ativo?.sugestao_abertura_centavos ?? 0;
      return (
        <div className="cx-banner" role="status">
          <span>
            O caixa está fechado. Abra pra conferir o dinheiro da gaveta no fim do dia.
          </span>
          <span className="cx-ban-act">
            <button
              type="button"
              className="cx-btn primary"
              onClick={() => {
                setAbrirRazao(null);
                setDialog('abrir');
              }}
            >
              Abrir caixa{sugestao > 0 ? ` com ${formatBRL(sugestao)}` : ''}
            </button>
          </span>
        </div>
      );
    },
    [chaveLigada, temCaixaAberto, ativo],
  );

  const Janela = useCallback(
    function Janela() {
      if (!ativo) return null;
      const operador = me?.nome || '—';
      const nomeEmpresa = empresa?.nome_fantasia || empresa?.razao_social || '—';

      return (
        <ErroBoundary>
          <AbrirCaixaDialog
            open={dialog === 'abrir'}
            onClose={fecharDialog}
            caixa={caixa}
            sugestaoCentavos={ativo.sugestao_abertura_centavos}
            terminalNome={ativo.terminal?.nome || 'Terminal'}
            operadorNome={operador}
            reasonFinishVenda={abrirRazao === 'finish'}
            onAberto={() => {
              const retry = retomarRef.current;
              retomarRef.current = null;
              if (retry) setTimeout(retry, 0);
            }}
          />

          {ativo.caixa && (
            <CaixaAbertoModal
              open={dialog === 'menu'}
              onClose={fecharDialog}
              dados={ativo}
              caixa={caixa}
              onColocar={() => setDialog('colocar')}
              onRetirar={() => setDialog('retirar')}
              onFechar={() => setDialog('fechar')}
            />
          )}

          {ativo.caixa && (dialog === 'colocar' || dialog === 'retirar') && (
            <MovimentoDialog
              open={true}
              onClose={() => setDialog('menu')}
              tipo={dialog}
              caixaId={ativo.caixa.id}
              numero={ativo.caixa.numero}
              operadorNome={operador}
              esperadoDinheiroCentavos={
                // Esperado em dinheiro = inicial + vendas dinheiro + colocado − retirado.
                (ativo.caixa?.saldo_inicial_centavos || 0) +
                (ativo.formas?.dinheiro || 0) +
                (ativo.movimentos || [])
                  .filter((m) => m.tipo === 'colocar')
                  .reduce((a, m) => a + m.valor_centavos, 0) -
                (ativo.movimentos || [])
                  .filter((m) => m.tipo === 'retirar' || m.tipo === 'estorno_venda')
                  .reduce((a, m) => a + m.valor_centavos, 0)
              }
              cego={ativo.cego}
              caixa={caixa}
            />
          )}

          {ativo.caixa && dialog === 'fechar' && (
            <FecharCaixaDialog
              open={true}
              onClose={fecharDialog}
              dados={ativo}
              caixa={caixa}
              empresaNome={nomeEmpresa}
            />
          )}
        </ErroBoundary>
      );
    },
    [ativo, caixa, dialog, abrirRazao, me, empresa, fecharDialog],
  );

  return {
    chaveLigada,
    Botao,
    Faixa,
    Janela,
    podeFinalizar,
    recarregar: caixa.recarregar,
  };
}
