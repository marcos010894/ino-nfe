// Hook de busca das vendas da tela Vendas (PDV V1.1).
// Debounce 250 ms + cancelamento de requisição anterior.

import { useEffect, useState } from 'react';
import api from '../../../lib/api';

export type StatusFiltro = 'todas' | 'com_nota' | 'sem_nota' | 'canceladas';
export type GrupoForma = 'pix' | 'dinheiro' | 'cartao' | 'outros';
export type Periodo = 'hoje' | 'ontem' | '7d' | 'mes' | 'livre';

export interface SalesFiltros {
  empresaId: number;
  de: string;
  ate: string;
  q: string;
  status: StatusFiltro;
  forma: GrupoForma | null;
}

export interface NotaInfo {
  modelo: 'NFC-e' | 'NF-e';
  numero: number;
  id: number;
}

export interface VendaRow {
  numero: number;
  feita_em: string;
  cliente: string | null;
  pecas: number;
  resumo_itens: string;
  formas: string[];
  total: number;      // centavos
  nota: NotaInfo | null;
  cancelada: boolean;
}

export interface Resumo {
  vendido: number;
  vendas: number;
  canceladas: number;
  ticket_medio: number;
  sem_nota: number;
  por_forma: Record<GrupoForma, number>;
}

export type Contagem = Record<StatusFiltro, number>;

export interface SalesPage {
  resumo: Resumo;
  contagem: Contagem;
  vendas: VendaRow[];
  proxima: { offset: number } | null;
}

/** Dia local no formato AAAA-MM-DD (sem passar por UTC, que muda o dia à noite). */
export const isoDay = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Datas de início/fim para cada opção de período. */
export function periodoParaDatas(
  p: Periodo,
  hoje = new Date(),
  livre?: { de: string; ate: string },
): { de: string; ate: string } {
  const dia = (n: number) => { const d = new Date(hoje); d.setDate(d.getDate() + n); return d; };
  if (p === 'livre' && livre) {
    const [a, b] = [livre.de, livre.ate].sort();
    // Limita a 92 dias
    const minimo = new Date(`${b}T12:00:00`);
    minimo.setDate(minimo.getDate() - 92);
    return { de: a < isoDay(minimo) ? isoDay(minimo) : a, ate: b };
  }
  if (p === 'ontem') return { de: isoDay(dia(-1)), ate: isoDay(dia(-1)) };
  if (p === '7d') return { de: isoDay(dia(-6)), ate: isoDay(hoje) };
  if (p === 'mes') return { de: isoDay(new Date(hoje.getFullYear(), hoje.getMonth(), 1)), ate: isoDay(hoje) };
  return { de: isoDay(hoje), ate: isoDay(hoje) };
}

export function useSales(filtros: SalesFiltros, refresh = 0) {
  const [data, setData] = useState<SalesPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!filtros.empresaId) return;

    const ctrl = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const params: Record<string, string> = {
          de: filtros.de,
          ate: filtros.ate,
          status: filtros.status,
        };
        if (filtros.q.trim()) params.q = filtros.q.trim();
        if (filtros.forma) params.forma = filtros.forma;

        const res = await api.get(
          `/empresas/${filtros.empresaId}/pdv/vendas`,
          { params, signal: ctrl.signal },
        );
        setData(res.data as SalesPage);
      } catch (e: unknown) {
        if ((e as { name?: string }).name === 'CanceledError') return;
        const msg = (e as { response?: { data?: { detail?: string } } })
          ?.response?.data?.detail ?? 'Não foi possível carregar as vendas.';
        setError(typeof msg === 'string' ? msg : 'Não foi possível carregar as vendas.');
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    }, 250);

    return () => {
      ctrl.abort();
      window.clearTimeout(timer);
    };
  }, [filtros.empresaId, filtros.de, filtros.ate, filtros.q, filtros.status, filtros.forma, refresh]);

  return { data, loading, error };
}
