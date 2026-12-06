// V1.2 Caixa · configurações: liga/desliga caixa, conferência cega.
// GET /config não devolve caixa_cego — lemos de /atual. PUT devolve ambos.

import { useEffect, useState } from 'react';
import api from '../../../lib/api';
import { mensagemErro } from './erros';
import { ModalShell } from './ModalShell';
import type { CaixaAtual } from './useCaixa';

type ConfigGet = {
  caixa_ativo: boolean;
  terminais: { id: number; uuid: string; nome: string; ultimo_acesso: string | null }[];
};

export function ConfigCaixaDialog({
  empresaId,
  onFechado,
  onMudou,
}: {
  empresaId: number;
  onFechado: () => void;
  onMudou: () => void;
}) {
  const [ativo, setAtivo] = useState<boolean>(false);
  const [cego, setCego] = useState<boolean>(true);
  const [temCaixaAberto, setTemCaixaAberto] = useState<boolean>(false);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState<boolean>(false);
  const [carregando, setCarregando] = useState<boolean>(true);

  useEffect(() => {
    let vivo = true;
    (async () => {
      try {
        // GET /config traz caixa_ativo; /atual traz cego + se há caixa aberto.
        const [cfg, atual] = await Promise.all([
          api.get<ConfigGet>(`/empresas/${empresaId}/pdv/caixa/config`),
          api.get<CaixaAtual>(`/empresas/${empresaId}/pdv/caixa/atual`),
        ]);
        if (!vivo) return;
        setAtivo(!!cfg.data.caixa_ativo);
        if (
          atual.data &&
          (atual.data as any).modo === 'caixa' &&
          !(atual.data as any).precisa_terminal
        ) {
          const a = atual.data as any;
          setCego(!!a.cego);
          setTemCaixaAberto(!!a.caixa);
        }
      } catch {
        if (vivo) setErro('Não consegui carregar as configurações.');
      } finally {
        if (vivo) setCarregando(false);
      }
    })();
    return () => {
      vivo = false;
    };
  }, [empresaId]);

  async function salvar() {
    if (!ativo && temCaixaAberto) {
      setErro('Feche o caixa antes de desligar.');
      return;
    }
    setEnviando(true);
    setErro(null);
    try {
      await api.put(`/empresas/${empresaId}/pdv/caixa/config`, {
        caixa_ativo: ativo,
        caixa_cego: cego,
      });
      onMudou();
      onFechado();
    } catch (e: any) {
      setErro(mensagemErro(e, 'Não consegui salvar.'));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <ModalShell
      open
      onClose={onFechado}
      titulo="Configurações do caixa"
      sub="Só a dona da loja muda isto"
      foot={
        <>
          <button
            type="button"
            className="cx-btn big"
            onClick={onFechado}
            disabled={enviando}
          >
            Cancelar
          </button>
          <button
            type="button"
            className="cx-btn primary big"
            onClick={() => void salvar()}
            disabled={enviando || carregando}
          >
            {enviando ? 'Salvando…' : 'Salvar'}
          </button>
        </>
      }
    >
      <label className="cx-switch">
        <input
          type="checkbox"
          checked={ativo}
          onChange={(e) => {
            setAtivo(e.target.checked);
            setErro(null);
          }}
        />
        <span>
          <b>Usar abrir e fechar caixa</b>
          <small>
            Ligado, você confere o dinheiro da gaveta todo dia. Desligado, só vê
            quanto recebeu em cada forma de pagamento, em Vendas.
          </small>
        </span>
      </label>

      <label className="cx-switch">
        <input
          type="checkbox"
          checked={cego}
          onChange={(e) => setCego(e.target.checked)}
        />
        <span>
          <b>Conferir sem ver o valor esperado</b>
          <small>
            Quem fecha conta primeiro e só depois vê se bateu. Recomendado
            quando outra pessoa fecha o caixa. Desligue se você mesma vende e
            confere.
          </small>
        </span>
      </label>

      {erro && (
        <span className="cx-err" role="alert">
          {erro}
        </span>
      )}
    </ModalShell>
  );
}
