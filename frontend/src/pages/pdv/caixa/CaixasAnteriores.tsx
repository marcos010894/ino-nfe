// V1.2 Caixa · aba "Caixas" na tela /pdv/vendas.
// Tabela paginada + KPIs do período + detalhe lateral do caixa selecionado.

import { useEffect, useMemo, useState } from 'react';
import api from '../../../lib/api';
import { formatBRL } from '../money';
import { mensagemErro } from './erros';

type Forma = 'pix' | 'dinheiro' | 'cartao' | 'outros';
type FormasRecebido = { pix: number; dinheiro: number; cartao: number; outros: number };

type HistoricoItem = {
  id: number;
  numero: number;
  terminal_id: number;
  dia: string;
  aberto_em: string;
  fechado_em: string | null;
  status: 'aberto' | 'fechado';
  reaberturas: number;
  abriu: string | null;
  fechou: string | null;
  formas: FormasRecebido;
  resultado: { diferenca_centavos: number } | null;
};

type HistoricoResp =
  | { modo: 'resumo' }
  | {
      resumo: {
        pix: number;
        dinheiro: number;
        cartao: number;
        outros: number;
        total: number;
        sobras_faltas: { soma: number; caixas_com_diferenca: number };
      };
      itens: HistoricoItem[];
      pagina: number;
      total: number;
    };

type Detalhe = {
  id: number;
  numero: number;
  terminal_id: number;
  dia: string;
  aberto_em: string;
  fechado_em: string | null;
  status: 'aberto' | 'fechado';
  reaberturas: number;
  abriu: string | null;
  fechou: string | null;
  saldo_inicial_centavos: number;
  vias_impressas: number;
  formas: FormasRecebido;
  movimentos: {
    id: number;
    uuid: string;
    criado_em: string;
    tipo: string;
    valor_centavos: number;
    motivo: string | null;
    usuario_id: number;
  }[];
  conta: {
    esperado: number;
    contado: number;
    fica: number;
    tentativas: number[];
    causa: string | null;
  } | null;
  resultado: { diferenca_centavos: number } | null;
};

function fmtData(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' });
}
function fmtHora(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}
function range(ab: string, fe: string | null): string {
  return `${fmtHora(ab)}–${fe ? fmtHora(fe) : 'agora'}`;
}
function resultChip(status: string, dif: number | null) {
  if (status === 'aberto') return <span className="cx-nchip">Aberto agora</span>;
  if (dif == null) return <span className="cx-muted">—</span>;
  if (dif === 0)
    return (
      <span className="cx-rchip ok">
        <span>✓</span> Bateu certinho
      </span>
    );
  if (dif > 0)
    return (
      <span className="cx-rchip sobra">
        <span>↑</span> Sobra {formatBRL(dif)}
      </span>
    );
  return (
    <span className="cx-rchip falta">
      <span>↓</span> Falta {formatBRL(Math.abs(dif))}
    </span>
  );
}

export function CaixasAnteriores({
  empresaId,
  de,
  ate,
}: {
  empresaId: number;
  de: string;
  ate: string;
}) {
  const [resp, setResp] = useState<HistoricoResp | null>(null);
  const [carregando, setCarregando] = useState<boolean>(false);
  const [erro, setErro] = useState<string | null>(null);
  const [filtroForma, setFiltroForma] = useState<Forma | null>(null);
  const [selId, setSelId] = useState<number | null>(null);
  const [detalhe, setDetalhe] = useState<Detalhe | null>(null);

  useEffect(() => {
    let vivo = true;
    setCarregando(true);
    (async () => {
      try {
        const params = new URLSearchParams({ de, ate });
        if (filtroForma) params.set('forma', filtroForma);
        const r = await api.get<HistoricoResp>(
          `/empresas/${empresaId}/pdv/caixa/historico?${params.toString()}`,
        );
        if (!vivo) return;
        setResp(r.data);
      } catch (e: any) {
        if (!vivo) return;
        setErro(mensagemErro(e, 'Não consegui carregar o histórico.'));
      } finally {
        if (vivo) setCarregando(false);
      }
    })();
    return () => {
      vivo = false;
    };
  }, [empresaId, de, ate, filtroForma]);

  useEffect(() => {
    if (!selId) {
      setDetalhe(null);
      return;
    }
    let vivo = true;
    (async () => {
      try {
        const r = await api.get<Detalhe>(
          `/empresas/${empresaId}/pdv/caixa/${selId}/detalhe`,
        );
        if (vivo) setDetalhe(r.data);
      } catch {
        if (vivo) setDetalhe(null);
      }
    })();
    return () => {
      vivo = false;
    };
  }, [empresaId, selId]);

  const itens = useMemo(() => {
    if (!resp || (resp as any).modo === 'resumo') return [];
    return (resp as any).itens as HistoricoItem[];
  }, [resp]);

  const resumo = useMemo(() => {
    if (!resp || (resp as any).modo === 'resumo') return null;
    return (resp as any).resumo as {
      pix: number;
      dinheiro: number;
      cartao: number;
      outros: number;
      total: number;
      sobras_faltas: { soma: number; caixas_com_diferenca: number };
    };
  }, [resp]);

  if (resp && (resp as any).modo === 'resumo') {
    return (
      <div className="cx-empty">
        <b>Caixa está desligado nesta empresa</b>
        <span>Ligue em "Configurações do caixa" pra acompanhar aqui.</span>
      </div>
    );
  }

  return (
    <div className="cx-caixas-aba">
      {/* KPIs */}
      {resumo && (
        <div className="cx-s-summary" aria-label="Resumo do período">
          <div className="cx-kpi main">
            <small>Recebido no período</small>
            <b>{formatBRL(resumo.total)}</b>
            <span className="kpi-sub">{itens.length} caixas</span>
          </div>
          {(
            [
              ['pix', 'PIX'],
              ['dinheiro', 'Dinheiro (sem o troco)'],
              ['cartao', 'Cartão'],
              ['outros', 'Crediário e vale'],
            ] as [Forma, string][]
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              className="cx-kpi"
              aria-pressed={filtroForma === k}
              onClick={() => setFiltroForma(filtroForma === k ? null : k)}
            >
              <small>{label}</small>
              <b>{formatBRL(resumo[k])}</b>
            </button>
          ))}
          {resumo.sobras_faltas.caixas_com_diferenca > 0 && (
            <div className="cx-kpi" title="Soma de sobras e faltas">
              <small>Diferenças</small>
              <b>{formatBRL(resumo.sobras_faltas.soma)}</b>
              <span className="kpi-sub">
                {resumo.sobras_faltas.caixas_com_diferenca} caixa(s)
              </span>
            </div>
          )}
        </div>
      )}

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 380px)',
          gap: 12,
          minHeight: 0,
        }}
      >
        <div style={{ overflow: 'auto', minHeight: 0 }}>
          <div className="cx-cxhead" aria-hidden="true">
            <span>Caixa</span>
            <span>Computador</span>
            <span>Horário</span>
            <span>Fechado por</span>
            <span className="r">Recebido</span>
            <span>Resultado</span>
          </div>
          {carregando && <div className="cx-empty">Carregando…</div>}
          {!carregando && erro && (
            <div className="cx-empty">
              <b>Erro</b>
              <span>{erro}</span>
            </div>
          )}
          {!carregando && !erro && itens.length === 0 && (
            <div className="cx-empty">
              <b>Nenhum caixa no período</b>
              <span>Mude o intervalo acima.</span>
            </div>
          )}
          {itens.map((it) => {
            const total =
              it.formas.pix + it.formas.dinheiro + it.formas.cartao + it.formas.outros;
            return (
              <button
                key={it.id}
                type="button"
                className="cx-cxrow srow"
                role="option"
                aria-selected={selId === it.id}
                onClick={() => setSelId(it.id)}
              >
                <span className="cx-c1">
                  <b>{fmtData(it.aberto_em)}</b>
                  <small>
                    nº {it.numero}
                    {it.reaberturas > 0 ? ` · reaberto ${it.reaberturas}×` : ''}
                  </small>
                </span>
                <span className="cx-c2">Term. #{it.terminal_id}</span>
                <span className="cx-c3">{range(it.aberto_em, it.fechado_em)}</span>
                <span className="cx-c4">{it.fechou || it.abriu || '—'}</span>
                <span className="cx-c5 r">
                  {it.status === 'fechado' ? (
                    formatBRL(total)
                  ) : (
                    <span className="cx-muted">aparece ao fechar</span>
                  )}
                </span>
                <span>{resultChip(it.status, it.resultado?.diferenca_centavos ?? null)}</span>
              </button>
            );
          })}
        </div>

        <aside className="cx-s-detail">
          {!detalhe && (
            <div className="cx-empty">
              <b>Nenhum caixa selecionado</b>
              <span>Clique numa linha pra ver os detalhes.</span>
            </div>
          )}
          {detalhe && (
            <>
              <div className="d-top">
                <small>
                  Caixa nº {detalhe.numero} · Term. #{detalhe.terminal_id}
                  {detalhe.reaberturas > 0 ? ` · reaberto ${detalhe.reaberturas}×` : ''}
                </small>
                <h2>{fmtData(detalhe.aberto_em)}</h2>
                <span className="who">
                  {range(detalhe.aberto_em, detalhe.fechado_em)}
                  {detalhe.abriu ? ` · abriu ${detalhe.abriu}` : ''}
                  {detalhe.fechou ? ` · fechou ${detalhe.fechou}` : ''}
                </span>
              </div>

              {detalhe.status === 'aberto' && (
                <div className="cx-note">Aberto agora.</div>
              )}
              {detalhe.status === 'fechado' && detalhe.resultado && (
                <>
                  {(() => {
                    const d = detalhe.resultado!.diferenca_centavos;
                    const k = d === 0 ? 'ok' : d > 0 ? 'sobra' : 'falta';
                    const sym = d === 0 ? '✓' : d > 0 ? '↑' : '↓';
                    const text =
                      d === 0
                        ? 'Bateu certinho'
                        : d > 0
                          ? `Sobrou ${formatBRL(d)}`
                          : `Faltou ${formatBRL(Math.abs(d))}`;
                    return (
                      <div className={`cx-res ${k}`}>
                        <span className="sym">{sym}</span>
                        <span>{text}</span>
                      </div>
                    );
                  })()}
                  {detalhe.conta?.causa && (
                    <span className="cx-n note">
                      Motivo: {detalhe.conta.causa.replace('_', ' ')}
                    </span>
                  )}
                </>
              )}

              {detalhe.conta && (
                <>
                  <h3>Conta da gaveta</h3>
                  <div className="d-kv">
                    <span>Troco inicial</span>
                    <b>{formatBRL(detalhe.saldo_inicial_centavos)}</b>
                  </div>
                  <div className="d-kv cx-strong">
                    <span>Esperado na gaveta</span>
                    <b>{formatBRL(detalhe.conta.esperado)}</b>
                  </div>
                  <div className="d-kv cx-strong">
                    <span>Contado</span>
                    <b>{formatBRL(detalhe.conta.contado)}</b>
                  </div>
                  <div className="d-kv">
                    <span>Ficou pro dia seguinte</span>
                    <b>{formatBRL(detalhe.conta.fica)}</b>
                  </div>
                  {detalhe.conta.tentativas.length > 1 && (
                    <span className="cx-n note">
                      Tentativas:{' '}
                      {detalhe.conta.tentativas
                        .map((t, i) => `${i + 1}ª ${formatBRL(t)}`)
                        .join(' · ')}
                    </span>
                  )}
                </>
              )}

              <h3>Recebido por forma</h3>
              <div className="d-kv">
                <span>PIX</span>
                <b>{formatBRL(detalhe.formas.pix)}</b>
              </div>
              <div className="d-kv">
                <span>Dinheiro</span>
                <b>{formatBRL(detalhe.formas.dinheiro)}</b>
              </div>
              <div className="d-kv">
                <span>Cartão</span>
                <b>{formatBRL(detalhe.formas.cartao)}</b>
              </div>
              <div className="d-kv">
                <span>Crediário e vale</span>
                <b>{formatBRL(detalhe.formas.outros)}</b>
              </div>
              <div className="d-kv cx-strong">
                <span>Total</span>
                <b>
                  {formatBRL(
                    detalhe.formas.pix +
                      detalhe.formas.dinheiro +
                      detalhe.formas.cartao +
                      detalhe.formas.outros,
                  )}
                </b>
              </div>

              {detalhe.movimentos.length > 0 && (
                <>
                  <h3>Movimentos da gaveta</h3>
                  <ul className="cx-timeline">
                    {detalhe.movimentos.map((m) => (
                      <li key={m.id}>
                        <span>{fmtHora(m.criado_em)}</span>
                        <span>
                          {m.tipo} de {formatBRL(m.valor_centavos)}
                          {m.motivo ? ` · ${m.motivo}` : ''}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
