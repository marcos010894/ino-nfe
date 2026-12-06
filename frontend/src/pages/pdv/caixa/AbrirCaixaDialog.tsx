// V1.2 Caixa · modal "Abrir o caixa" — pede o troco inicial em dinheiro.
// Sugestão = último fechamento (sugestao_abertura_centavos do /atual).

import { useState } from 'react';
import { formatBRL } from '../money';
import { CampoDinheiro, QuickChips } from './CampoDinheiro';
import { ModalShell } from './ModalShell';
import type { UseCaixa } from './useCaixa';

export function AbrirCaixaDialog({
  open,
  onClose,
  caixa,
  sugestaoCentavos,
  terminalNome,
  operadorNome,
  reasonFinishVenda,
  onAberto,
}: {
  open: boolean;
  onClose: () => void;
  caixa: UseCaixa;
  sugestaoCentavos: number;
  terminalNome: string;
  operadorNome: string;
  /** true = veio bloqueado da finalização de venda em dinheiro. */
  reasonFinishVenda?: boolean;
  onAberto?: () => void;
}) {
  const [cents, setCents] = useState<number>(sugestaoCentavos || 0);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState<boolean>(false);

  async function salvar() {
    if (cents < 0 || cents > 10_000_000) {
      setErro('Valor fora do limite.');
      return;
    }
    setEnviando(true);
    setErro(null);
    try {
      await caixa.abrir(cents);
      onAberto?.();
      onClose();
    } catch (e: any) {
      const detail = e?.response?.data?.detail;
      let msg: string;
      if (typeof detail === 'object' && detail?.codigo === 'JA_ABERTO') {
        msg = 'Esse caixa já estava aberto.';
      } else if (typeof detail === 'object') {
        msg = detail?.mensagem || detail?.msg || 'Não consegui abrir o caixa.';
      } else {
        msg = typeof detail === 'string' ? detail : 'Não consegui abrir o caixa.';
      }
      setErro(msg);
    } finally {
      setEnviando(false);
    }
  }

  const difSugestao = cents !== sugestaoCentavos;

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      titulo="Abrir o caixa"
      sub={`${terminalNome} · ${operadorNome}`}
      foot={
        <>
          <button
            type="button"
            className="cx-btn big"
            onClick={onClose}
            disabled={enviando}
          >
            Depois
          </button>
          <button
            type="button"
            className="cx-btn primary big"
            onClick={salvar}
            disabled={enviando}
          >
            {enviando ? 'Abrindo…' : 'Abrir caixa'}
          </button>
        </>
      }
    >
      {reasonFinishVenda && (
        <div className="cx-note">
          Para receber em dinheiro, abra o caixa primeiro. A venda continua logo
          depois.
        </div>
      )}

      <CampoDinheiro
        id="cx-val"
        label="Quanto tem de troco na gaveta agora?"
        cents={cents}
        onChange={(c) => {
          setCents(c);
          setErro(null);
        }}
        onEnter={() => void salvar()}
        autoFocus
        erro={erro}
      />

      {sugestaoCentavos > 0 && (
        <span className="cx-n note">
          No último fechamento ficaram {formatBRL(sugestaoCentavos)} pra hoje.
        </span>
      )}

      <QuickChips
        onAdd={(v) =>
          setCents((prev) => (v === 'clear' ? 0 : Math.min(10_000_000, prev + v)))
        }
      />

      {sugestaoCentavos > 0 && difSugestao && (
        <span className="cx-n note">
          Diferente do que ficou no último fechamento. Tudo bem — fica registrado.
        </span>
      )}
    </ModalShell>
  );
}
