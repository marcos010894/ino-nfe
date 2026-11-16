// Tela Vendas do PDV (V1.1).
// Substitui a área do caixa quando o operador clica em "Vendas" na topbar.

import { useEffect, useMemo, useState } from 'react';
import {
  type GrupoForma, type Periodo, type StatusFiltro, type VendaRow,
  isoDay, periodoParaDatas, useSales,
} from './useSales';
import { SaleDetail } from './SaleDetail';
import { formatBRL } from '../money';

const hoje = () => isoDay(new Date());
const tresMesesAtras = () => {
  const d = new Date();
  d.setDate(d.getDate() - 92);
  return isoDay(d);
};

const PERIODOS: [Periodo, string][] = [
  ['hoje', 'Hoje'], ['ontem', 'Ontem'], ['7d', '7 dias'],
  ['mes', 'Este mês'], ['livre', 'Datas livres'],
];
const SITUACOES: [StatusFiltro, string][] = [
  ['todas', 'Todas'], ['com_nota', 'Com nota'],
  ['sem_nota', 'Sem nota'], ['canceladas', 'Canceladas'],
];
const GRUPOS: [GrupoForma, string][] = [
  ['pix', 'PIX'], ['dinheiro', 'Dinheiro'], ['cartao', 'Cartão'], ['outros', 'Outros'],
];

/** "Hoje · 10/11", "Ontem · 09/11", "Sábado · 07/11". */
function dayLabel(isoDate: string): string {
  const d = new Date(`${isoDate}T12:00:00`);
  const diff = Math.round(
    (new Date(hoje() + 'T12:00:00').getTime() - d.getTime()) / 864e5,
  );
  const nome = diff === 0 ? 'Hoje' : diff === 1 ? 'Ontem'
    : d.toLocaleDateString('pt-BR', { weekday: 'long' });
  return `${nome.charAt(0).toUpperCase()}${nome.slice(1)} · ${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}`;
}

function localDay(iso: string): string {
  return new Date(iso).toLocaleDateString('sv-SE');
}

function hhmm(iso: string): string {
  return new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

export function NoteChip({ row }: { row: Pick<VendaRow, 'nota' | 'cancelada'> }) {
  if (row.cancelada)
    return <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold bg-warn-tint text-warn">Cancelada</span>;
  if (row.nota)
    return <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold bg-ok-tint text-ok">{row.nota.modelo} {row.nota.numero}</span>;
  return <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold bg-[color:var(--surface-2)] text-muted border border-line">Sem nota</span>;
}

interface Props {
  empresaId: number;
  onClose: () => void;
  onEmitNote: (notaId: number) => void;
  lastSale?: number | null;
}

export default function SalesPanel({ empresaId, onClose, onEmitNote, lastSale }: Props) {
  const [periodo, setPeriodo] = useState<Periodo>('hoje');
  const [livre, setLivre] = useState({ de: tresMesesAtras(), ate: hoje() });
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<StatusFiltro>('todas');
  const [forma, setForma] = useState<GrupoForma | null>(null);
  const [sel, setSel] = useState<number | null>(lastSale ?? null);
  const [keepSel, setKeepSel] = useState<number | null>(null);
  const [refresh, setRefresh] = useState(0);

  const datas = periodoParaDatas(periodo, new Date(), livre);
  const { data, loading, error } = useSales(
    { empresaId, ...datas, q, status, forma },
    refresh,
  );
  const rows = useMemo(() => data?.vendas ?? [], [data]);
  const sm = data?.resumo;
  const cnt = data?.contagem;

  // Sempre há uma linha selecionada: a que o caixa escolheu ou a mais recente
  useEffect(() => {
    if (!rows.length) return;
    if (!rows.some((r) => r.numero === sel) && sel !== keepSel) {
      setSel(rows[0].numero);
    }
  }, [rows, sel, keepSel]);

  // Esc limpa busca ou volta ao PDV; ↑↓ navegam a lista
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[data-overlay]')) return;
      if (e.key === 'Escape') {
        if (q) { setQ(''); return; }
        onClose();
        return;
      }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const i = rows.findIndex((r) => r.numero === sel);
      const next = rows[Math.min(rows.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (next) { e.preventDefault(); setKeepSel(null); setSel(next.numero); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [rows, sel, q, onClose]);

  const reset = <T,>(setter: (v: T) => void) => (v: T) => { setKeepSel(null); setter(v); };

  // Agrupa por dia local (mais recente primeiro)
  const days = useMemo(() => {
    const m = new Map<string, VendaRow[]>();
    rows.forEach((r) => {
      const d = localDay(r.feita_em);
      m.set(d, [...(m.get(d) ?? []), r]);
    });
    return [...m.entries()];
  }, [rows]);

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Cabeçalho */}
      <div className="flex items-center justify-between gap-4 px-4 py-3 border-b border-line-soft shrink-0">
        <h1 className="m-0 text-xl font-extrabold">Vendas</h1>
        <button
          type="button"
          onClick={onClose}
          className="h-9 px-3 rounded-lg border border-line bg-card text-sm font-semibold hover:bg-[color:var(--bg)]"
        >
          ← Voltar ao PDV <kbd className="ml-1 font-bold text-xs opacity-60">Esc</kbd>
        </button>
      </div>

      {/* Filtros */}
      <div className="flex flex-wrap items-center gap-2 px-4 py-2 border-b border-line-soft shrink-0">
        {/* Busca */}
        <div className="relative flex-1 min-w-48">
          <input
            autoFocus
            type="text"
            value={q}
            onChange={(e) => reset(setQ)(e.target.value)}
            maxLength={60}
            placeholder="Venda, nota, cliente, produto ou valor"
            className="w-full h-9 pl-3 pr-16 rounded-lg border border-line bg-card text-sm focus:outline-none focus:border-i9"
          />
          {q && (
            <button
              type="button"
              onClick={() => setQ('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted font-semibold px-2 py-0.5 rounded hover:bg-[color:var(--bg)]"
            >
              Limpar
            </button>
          )}
        </div>

        {/* Período */}
        <div className="flex gap-1 flex-wrap">
          {PERIODOS.map(([k, l]) => (
            <button
              key={k}
              type="button"
              aria-pressed={periodo === k}
              onClick={() => reset(setPeriodo)(k)}
              className={`h-8 px-3 rounded-full text-xs font-semibold border transition-colors ${
                periodo === k
                  ? 'bg-i9 border-i9 text-white'
                  : 'border-line bg-card text-muted hover:border-i9'
              }`}
            >
              {l}
            </button>
          ))}
        </div>

        {/* Datas livres */}
        {periodo === 'livre' && (
          <div className="flex items-center gap-2 text-sm">
            <label className="text-muted font-semibold">De</label>
            <input
              type="date" value={livre.de} min={tresMesesAtras()} max={hoje()}
              onChange={(e) => setLivre((l) => ({ ...l, de: e.target.value }))}
              className="h-8 px-2 rounded-lg border border-line bg-card text-sm"
            />
            <label className="text-muted font-semibold">até</label>
            <input
              type="date" value={livre.ate} min={tresMesesAtras()} max={hoje()}
              onChange={(e) => setLivre((l) => ({ ...l, ate: e.target.value }))}
              className="h-8 px-2 rounded-lg border border-line bg-card text-sm"
            />
          </div>
        )}
      </div>

      {/* Resumo do período */}
      {sm && (
        <div className="flex flex-wrap gap-2 px-4 py-2 border-b border-line-soft shrink-0">
          <div className="flex flex-col gap-0.5 px-3 py-1.5 rounded-lg bg-card border border-line min-w-28">
            <span className="text-xs text-muted font-semibold">Vendido</span>
            <b className="text-base font-extrabold">{formatBRL(sm.vendido)}</b>
            <span className="text-xs text-muted">
              {sm.vendas} vendas · ticket {formatBRL(sm.ticket_medio)}
              {sm.canceladas > 0 && ` · ${sm.canceladas} cancelada(s)`}
            </span>
          </div>
          {GRUPOS.map(([g, l]) => (
            <button
              key={g}
              type="button"
              aria-pressed={forma === g}
              onClick={() => reset(setForma)(forma === g ? null : g)}
              className={`flex flex-col gap-0.5 px-3 py-1.5 rounded-lg border text-left transition-colors min-w-20 ${
                forma === g
                  ? 'bg-i9/10 border-i9 text-ink'
                  : 'bg-card border-line hover:border-i9'
              }`}
            >
              <span className="text-xs text-muted font-semibold">{l}</span>
              <b className="text-sm font-bold">{formatBRL(sm.por_forma[g])}</b>
            </button>
          ))}
          <button
            type="button"
            aria-pressed={status === 'sem_nota'}
            onClick={() => reset(setStatus)(status === 'sem_nota' ? 'todas' : 'sem_nota')}
            className={`flex flex-col gap-0.5 px-3 py-1.5 rounded-lg border text-left transition-colors min-w-20 ${
              sm.sem_nota > 0
                ? status === 'sem_nota' ? 'bg-warn-tint border-warn' : 'bg-warn-tint border-warn/40 hover:border-warn'
                : 'bg-card border-line hover:border-i9'
            }`}
          >
            <span className="text-xs font-semibold text-muted">Sem nota</span>
            <b className={`text-sm font-bold ${sm.sem_nota > 0 ? 'text-warn' : ''}`}>{sm.sem_nota}</b>
          </button>
        </div>
      )}

      {/* Corpo: lista + detalhe */}
      <div
        className="flex-1 min-h-0 grid gap-3 p-3"
        style={{ gridTemplateColumns: sel !== null ? 'minmax(0,1fr) 400px' : '1fr' }}
      >
        {/* Lista */}
        <section className="bg-card rounded-xl border border-line-soft flex flex-col min-h-0 overflow-hidden">
          {/* Chips de situação */}
          <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-line-soft shrink-0 flex-wrap">
            <div className="flex gap-1 flex-wrap" role="group" aria-label="Situação da nota">
              {SITUACOES.map(([k, l]) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={status === k}
                  onClick={() => reset(setStatus)(k)}
                  className={`h-7 px-2.5 rounded-full text-xs font-semibold border transition-colors ${
                    status === k
                      ? 'bg-i9 border-i9 text-white'
                      : 'border-line bg-card text-muted hover:border-i9'
                  }`}
                >
                  {l} {cnt != null && <span className="ml-0.5 opacity-70">{cnt[k]}</span>}
                </button>
              ))}
            </div>
            <span className="text-xs text-muted" aria-live="polite">
              {loading ? 'Buscando…' : `${rows.length} vendas`}
              {(q || forma) && ' · resumo = período todo'}
            </span>
          </div>

          {/* Linhas */}
          <div className="flex-1 overflow-auto" role="listbox" aria-label="Vendas">
            {error && (
              <div className="p-4 text-sm text-warn font-semibold">{error}</div>
            )}
            {!error && !loading && rows.length === 0 && (
              <div className="flex flex-col items-center gap-3 p-8 text-muted">
                <b className="text-ink text-base">Nenhuma venda encontrada</b>
                {periodo !== 'livre' && (
                  <button
                    type="button"
                    onClick={() => { setLivre({ de: tresMesesAtras(), ate: hoje() }); reset(setPeriodo)('livre'); }}
                    className="h-9 px-4 rounded-lg bg-i9 text-white text-sm font-semibold"
                  >
                    Procurar nos últimos 3 meses
                  </button>
                )}
              </div>
            )}

            {days.map(([d, vs]) => (
              <div key={d}>
                <div className="flex justify-between items-center px-4 py-1.5 bg-[color:var(--bg)] border-b border-line-soft text-xs font-bold text-muted sticky top-0 z-10">
                  <span>{dayLabel(d)}</span>
                  <span>
                    {vs.filter((v) => !v.cancelada).length} vendas ·{' '}
                    {formatBRL(vs.filter((v) => !v.cancelada).reduce((a, v) => a + v.total, 0))}
                  </span>
                </div>
                {vs.map((v) => (
                  <button
                    key={v.numero}
                    type="button"
                    role="option"
                    aria-selected={v.numero === sel}
                    onClick={() => { setKeepSel(null); setSel(v.numero); }}
                    className={`w-full flex items-center gap-3 px-4 py-2.5 border-b border-line-soft text-left hover:bg-[color:var(--bg)] transition-colors text-sm ${
                      v.numero === sel ? 'bg-i9/8' : ''
                    } ${v.cancelada ? 'opacity-60' : ''}`}
                  >
                    <span className="text-xs text-muted font-semibold w-10 shrink-0">{hhmm(v.feita_em)}</span>
                    <span className="text-xs font-bold text-muted w-12 shrink-0">nº {v.numero}</span>
                    <span className="flex-1 min-w-0">
                      {v.cliente
                        ? <b className="block truncate">{v.cliente}</b>
                        : <b className="block truncate text-muted font-normal">Não identificado</b>}
                      <small className="text-muted text-xs">{v.pecas} peça(s) · {v.resumo_itens}</small>
                    </span>
                    <span className="text-xs text-muted shrink-0 hidden lg:block">{v.formas.join(' + ')}</span>
                    <NoteChip row={v} />
                    <span className={`font-bold text-sm shrink-0 ${v.cancelada ? 'line-through' : ''}`}>
                      {formatBRL(v.total)}
                    </span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        </section>

        {/* Detalhe */}
        {sel !== null && (
          <SaleDetail
            empresaId={empresaId}
            notaId={sel}
            onChanged={() => { setRefresh((n) => n + 1); }}
            onEmitNote={(notaId) => { setKeepSel(notaId); onEmitNote(notaId); }}
          />
        )}
      </div>
    </div>
  );
}
