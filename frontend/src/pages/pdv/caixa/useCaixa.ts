// V1.2 Caixa · hook raiz: estado + wrappers das 11 rotas.
// - Terminal UUID por navegador em localStorage (`pdv_caixa_terminal_uuid`).
// - Header X-Terminal injetado por request (axios config.headers).
// - UUID gerado por ação (abrir, movimento) pra idempotência server-side.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import api from '../../../lib/api';
import { mensagemErro } from './erros';

const LS_TERMINAL = 'pdv_caixa_terminal_uuid';
const LS_TERMINAL_NOME = 'pdv_caixa_terminal_nome';

export type Terminal = { id: number; uuid: string; nome: string };
export type MovTipo = 'colocar' | 'retirar' | 'estorno';
export type Movimento = {
  id: number;
  uuid: string;
  criado_em: string;
  tipo: MovTipo | 'estorno_venda';
  valor_centavos: number;
  motivo: string | null;
  usuario_id: number;
};
export type FormasRecebido = {
  pix: number;
  dinheiro: number;
  cartao: number;
  outros: number;
};
export type CaixaResumo = {
  id: number;
  numero: number;
  status: 'aberto' | 'fechado';
  aberto_em: string;
  saldo_inicial_centavos: number;
  reaberturas: number;
  versao: number;
};
export type CaixaAtualDesligado = { modo: 'resumo' };
export type CaixaAtualPrecisaTerminal = { modo: 'caixa'; precisa_terminal: true };
export type CaixaAtualAtivo = {
  modo: 'caixa';
  cego: boolean;
  terminal: { id: number; nome: string };
  caixa: CaixaResumo | null;
  abriu_por_nome: string | null;
  esquecido: boolean;
  contagem_conferida: boolean;
  sugestao_abertura_centavos: number;
  ultimo_fechamento_data: string | null;
  formas: FormasRecebido | null;
  movimentos: Movimento[];
};
export type CaixaAtual = CaixaAtualDesligado | CaixaAtualPrecisaTerminal | CaixaAtualAtivo;

export type ConferirRecontar = { resultado: 'recontar' };
export type ConferirConferido = {
  resultado: 'conferido';
  conta: {
    inicial: number;
    vendas_dinheiro: number;
    colocado: number;
    retirado: number;
    esperado: number;
  };
  contado_centavos: number;
  diferenca_centavos: number;
  precisa_causa: boolean;
  sugestao_fica_centavos: number;
  versao: number;
  tentativas?: number[];
};
export type ConferirResp = ConferirRecontar | ConferirConferido;

export type Comprovante = {
  via: number;
  selo: string | null;
  largura: 58 | 80;
  colunas: 32 | 48;
  caixa: number;
  terminal: string | null;
  abriu: string | null;
  fechou: string | null;
  aberto_em: string;
  fechado_em: string;
  reaberturas: number;
  saldo_inicial: number;
  esperado: number;
  contado: number;
  diferenca: number;
  fica: number;
  formas: FormasRecebido;
};

/** Gera (ou lê) o UUID do terminal persistido neste navegador. */
function getOrCreateTerminalUuid(): string {
  let uuid = localStorage.getItem(LS_TERMINAL);
  if (!uuid) {
    uuid =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    localStorage.setItem(LS_TERMINAL, uuid);
  }
  return uuid;
}

/** Nome sugerido: hostname curto ou "Balcão". Pode ser sobrescrito pelo usuário. */
function getDefaultNome(): string {
  const saved = localStorage.getItem(LS_TERMINAL_NOME);
  if (saved) return saved;
  const host = typeof window !== 'undefined' ? window.location.hostname : '';
  return host && host !== 'localhost' ? host.split('.')[0].slice(0, 20) : 'Balcão';
}

function setNomeLocal(nome: string) {
  if (nome) localStorage.setItem(LS_TERMINAL_NOME, nome);
}

function uuid4(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/** Wrappers HTTP com X-Terminal incluso. */
export function useCaixa(empresaId: number | null) {
  const [atual, setAtual] = useState<CaixaAtual | null>(null);
  const [carregando, setCarregando] = useState<boolean>(false);
  const [erro, setErro] = useState<string | null>(null);
  const terminalUuid = useMemo(() => getOrCreateTerminalUuid(), []);
  const terminalRegistrado = useRef<boolean>(false);

  const headers = useMemo(() => ({ 'X-Terminal': terminalUuid }), [terminalUuid]);

  const recarregar = useCallback(async () => {
    if (!empresaId) return;
    setCarregando(true);
    setErro(null);
    try {
      const res = await api.get<CaixaAtual>(
        `/empresas/${empresaId}/pdv/caixa/atual`,
        { headers },
      );
      // Se o backend diz que precisa de terminal, registramos uma vez só.
      if (
        res.data &&
        (res.data as CaixaAtualPrecisaTerminal).modo === 'caixa' &&
        (res.data as CaixaAtualPrecisaTerminal).precisa_terminal &&
        !terminalRegistrado.current
      ) {
        terminalRegistrado.current = true;
        try {
          await api.post(
            `/empresas/${empresaId}/pdv/caixa/terminais`,
            { uuid: terminalUuid, nome: getDefaultNome() },
            { headers },
          );
          // Recarrega — agora com terminal conhecido.
          const res2 = await api.get<CaixaAtual>(
            `/empresas/${empresaId}/pdv/caixa/atual`,
            { headers },
          );
          setAtual(res2.data);
        } catch {
          setAtual(res.data);
        }
      } else {
        setAtual(res.data);
      }
    } catch (e: any) {
      setErro(mensagemErro(e, 'Não consegui carregar o caixa.'));
    } finally {
      setCarregando(false);
    }
  }, [empresaId, headers, terminalUuid]);

  useEffect(() => {
    void recarregar();
  }, [recarregar]);

  const abrir = useCallback(
    async (saldoInicialCentavos: number) => {
      if (!empresaId) throw new Error('Sem empresa.');
      const res = await api.post<CaixaResumo>(
        `/empresas/${empresaId}/pdv/caixa/abrir`,
        { uuid: uuid4(), saldo_inicial_centavos: saldoInicialCentavos },
        { headers },
      );
      await recarregar();
      return res.data;
    },
    [empresaId, headers, recarregar],
  );

  const movimentar = useCallback(
    async (
      caixaId: number,
      input: {
        tipo: MovTipo;
        valor_centavos: number;
        motivo: string;
        ref_uuid?: string | null;
        confirmou_acima?: boolean;
      },
    ) => {
      if (!empresaId) throw new Error('Sem empresa.');
      const res = await api.post<{ id: number; repetido?: boolean }>(
        `/empresas/${empresaId}/pdv/caixa/${caixaId}/movimentos`,
        {
          uuid: uuid4(),
          tipo: input.tipo,
          valor_centavos: input.valor_centavos,
          motivo: input.motivo,
          ref_uuid: input.ref_uuid ?? null,
          confirmou_acima: input.confirmou_acima ?? false,
        },
        { headers },
      );
      await recarregar();
      return res.data;
    },
    [empresaId, headers, recarregar],
  );

  const desfazerMov = useCallback(
    async (caixaId: number, refUuid: string, valorOriginalCentavos: number) => {
      // "Estorno" com o sinal contrário: o backend valida que valor_centavos é
      // IGUAL ao do mov original (pdv_caixa.py L490). Caller passa o valor pra gente.
      if (!empresaId) throw new Error('Sem empresa.');
      return movimentar(caixaId, {
        tipo: 'estorno',
        valor_centavos: valorOriginalCentavos,
        motivo: 'Desfazer',
        ref_uuid: refUuid,
      });
    },
    [empresaId, movimentar],
  );

  const conferir = useCallback(
    async (caixaId: number, contadoCentavos: number): Promise<ConferirResp> => {
      if (!empresaId) throw new Error('Sem empresa.');
      const res = await api.post<ConferirResp>(
        `/empresas/${empresaId}/pdv/caixa/${caixaId}/conferir`,
        { contado_centavos: contadoCentavos },
        { headers },
      );
      return res.data;
    },
    [empresaId, headers],
  );

  const fechar = useCallback(
    async (
      caixaId: number,
      ficaCentavos: number,
      causa: 'troco_errado' | 'venda_sem_registrar' | 'nao_sei' | null,
    ) => {
      if (!empresaId) throw new Error('Sem empresa.');
      const res = await api.post<
        CaixaResumo & {
          contado_centavos: number;
          esperado_centavos: number;
          diferenca_centavos: number;
          fica_centavos: number;
          fechado_em: string;
          causa: string | null;
        }
      >(
        `/empresas/${empresaId}/pdv/caixa/${caixaId}/fechar`,
        { fica_centavos: ficaCentavos, causa },
        { headers },
      );
      await recarregar();
      return res.data;
    },
    [empresaId, headers, recarregar],
  );

  const comprovante = useCallback(
    async (caixaId: number, largura: 58 | 80 = 80): Promise<Comprovante> => {
      if (!empresaId) throw new Error('Sem empresa.');
      const res = await api.post<Comprovante>(
        `/empresas/${empresaId}/pdv/caixa/${caixaId}/comprovante?largura=${largura}`,
        null,
        { headers },
      );
      return res.data;
    },
    [empresaId, headers],
  );

  const reabrir = useCallback(
    async (caixaId: number, motivo: string) => {
      if (!empresaId) throw new Error('Sem empresa.');
      const res = await api.post<CaixaResumo>(
        `/empresas/${empresaId}/pdv/caixa/${caixaId}/reabrir`,
        { motivo },
        { headers },
      );
      await recarregar();
      return res.data;
    },
    [empresaId, headers, recarregar],
  );

  return {
    atual,
    carregando,
    erro,
    terminalUuid,
    headers,
    setNomeLocal,
    recarregar,
    abrir,
    movimentar,
    desfazerMov,
    conferir,
    fechar,
    comprovante,
    reabrir,
  };
}

export type UseCaixa = ReturnType<typeof useCaixa>;

/** Helpers pra classificar o estado de `atual` sem repetir em cada componente. */
export function isAtivo(a: CaixaAtual | null): a is CaixaAtualAtivo {
  return !!a && a.modo === 'caixa' && !(a as CaixaAtualPrecisaTerminal).precisa_terminal;
}
export function isDesligado(a: CaixaAtual | null): a is CaixaAtualDesligado {
  return !!a && (a as CaixaAtualDesligado).modo === 'resumo';
}
