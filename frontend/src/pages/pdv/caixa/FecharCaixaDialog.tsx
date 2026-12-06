// V1.2 Caixa · FecharCaixaDialog — 3 passos + comprovante.
//   1) 'count'     — conta dinheiro (modo cego: sem esperado; não-cego: mostra esperado)
//   2) 'result'    — bate ou não, causa se |diff| grande, link "Ver vendas em dinheiro"
//   3) 'fica'      — valor pra amanhã + escolher 80/58mm + imprimir?
//   4) 'print'     — prévia do comprovante + "🖨 Imprimir"

import { useMemo, useState } from 'react';
import { formatBRL, fromCents, toCents } from '../money';
import { resultado as classifica, sugestaoFica } from './calculo';
import { mensagemErro } from './erros';
import { CampoDinheiro } from './CampoDinheiro';
import { ModalShell } from './ModalShell';
import type { CaixaAtualAtivo, Comprovante, ConferirConferido, UseCaixa } from './useCaixa';

type Passo = 'count' | 'result' | 'fica' | 'print';
type Causa = 'troco_errado' | 'venda_sem_registrar' | 'nao_sei';

const CAUSAS: { v: Causa; label: string }[] = [
  { v: 'troco_errado', label: 'Dei troco errado' },
  { v: 'venda_sem_registrar', label: 'Venda sem registrar' },
  { v: 'nao_sei', label: 'Não sei' },
];

const NOTAS = [20000, 10000, 5000, 2000, 1000, 500, 200]; // R$200..R$2
const LABEL_NOTA: Record<number, string> = {
  20000: 'R$ 200',
  10000: 'R$ 100',
  5000: 'R$ 50',
  2000: 'R$ 20',
  1000: 'R$ 10',
  500: 'R$ 5',
  200: 'R$ 2',
};

export function FecharCaixaDialog({
  open,
  onClose,
  dados,
  caixa,
  empresaNome,
}: {
  open: boolean;
  onClose: () => void;
  dados: CaixaAtualAtivo;
  caixa: UseCaixa;
  empresaNome: string;
}) {
  const [passo, setPasso] = useState<Passo>('count');
  const [contado, setContado] = useState<number>(0);
  const [mostrarNotas, setMostrarNotas] = useState<boolean>(false);
  const [qntNotas, setQntNotas] = useState<Record<number, number>>({});
  const [moedasTxt, setMoedasTxt] = useState<string>('');
  const [tentativas, setTentativas] = useState<number[]>([]);
  const [conf, setConf] = useState<ConferirConferido | null>(null);
  const [causa, setCausa] = useState<Causa | null>(null);
  const [fica, setFica] = useState<number>(0);
  const [largura, setLargura] = useState<58 | 80>(80);
  const [vaiImprimir, setVaiImprimir] = useState<boolean>(true);
  const [comprovante, setComprovante] = useState<Comprovante | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState<boolean>(false);
  const [avisoRecontar, setAvisoRecontar] = useState<boolean>(false);

  const c = dados.caixa!;
  const cego = dados.cego;

  // Soma do breakdown "notas + moedas", caso o usuário prefira contar assim.
  const somaNotas = useMemo(() => {
    let s = 0;
    for (const nota of NOTAS) s += (qntNotas[nota] || 0) * nota;
    s += toCents(moedasTxt);
    return s;
  }, [qntNotas, moedasTxt]);

  // Se o usuário está usando o breakdown, soma manda no contado.
  function aplicarSomaNotas() {
    if (!mostrarNotas) return;
    setContado(somaNotas);
  }

  async function doConferir() {
    const val = mostrarNotas ? somaNotas : contado;
    if (val < 0 || val > 10_000_000) {
      setErro('Valor fora do limite.');
      return;
    }
    setEnviando(true);
    setErro(null);
    try {
      const r = await caixa.conferir(c.id, val);
      setTentativas((t) => [...t, val]);
      if (r.resultado === 'recontar') {
        setAvisoRecontar(true);
        setContado(0);
        setQntNotas({});
        setMoedasTxt('');
      } else {
        setConf(r);
        setPasso('result');
        setAvisoRecontar(false);
      }
    } catch (e: any) {
      setErro(mensagemErro(e, 'Não consegui conferir.'));
    } finally {
      setEnviando(false);
    }
  }

  function irParaFica() {
    if (!conf) return;
    if (conf.precisa_causa && !causa) {
      setErro('Diga o que pode ter acontecido.');
      return;
    }
    setErro(null);
    setFica(conf.sugestao_fica_centavos ?? sugestaoFica(c.saldo_inicial_centavos, conf.contado_centavos));
    setPasso('fica');
  }

  async function doFechar() {
    if (!conf) return;
    if (fica > conf.contado_centavos) {
      setErro('Não pode ficar mais do que foi contado.');
      return;
    }
    setEnviando(true);
    setErro(null);
    try {
      await caixa.fechar(c.id, fica, conf.precisa_causa ? causa : null);
      if (vaiImprimir) {
        const comp = await caixa.comprovante(c.id, largura);
        setComprovante(comp);
        setPasso('print');
      } else {
        onClose();
      }
    } catch (e: any) {
      setErro(mensagemErro(e, 'Não consegui fechar o caixa.'));
    } finally {
      setEnviando(false);
    }
  }

  async function reimprimir() {
    setEnviando(true);
    try {
      const comp = await caixa.comprovante(c.id, largura);
      setComprovante(comp);
      // Fallback: chama print do navegador.
      setTimeout(() => window.print(), 50);
    } finally {
      setEnviando(false);
    }
  }

  const sub =
    passo === 'count'
      ? `1 de 3 · Contar · Caixa nº ${c.numero}`
      : passo === 'result'
        ? `2 de 3 · Resultado · Caixa nº ${c.numero}`
        : passo === 'fica'
          ? `3 de 3 · Pra amanhã · Caixa nº ${c.numero}`
          : `Caixa nº ${c.numero}`;

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      titulo={passo === 'print' ? 'Caixa fechado' : 'Fechar o caixa'}
      sub={sub}
      wide={passo === 'print'}
      foot={
        passo === 'count' ? (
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
              onClick={() => void doConferir()}
              disabled={enviando}
            >
              {enviando ? 'Conferindo…' : 'Conferir'}
            </button>
          </>
        ) : passo === 'result' ? (
          <>
            {!cego && (
              <button
                type="button"
                className="cx-link grow"
                onClick={() => {
                  setPasso('count');
                  setContado(0);
                }}
              >
                Contar de novo
              </button>
            )}
            <button
              type="button"
              className="cx-btn primary big"
              onClick={irParaFica}
              disabled={enviando}
            >
              Continuar
            </button>
          </>
        ) : passo === 'fica' ? (
          <>
            <button
              type="button"
              className="cx-btn big grow"
              onClick={() => setPasso('result')}
              disabled={enviando}
            >
              Voltar
            </button>
            <button
              type="button"
              className="cx-btn primary big"
              onClick={() => void doFechar()}
              disabled={enviando}
            >
              {enviando ? 'Fechando…' : 'Fechar caixa'}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="cx-btn big"
              onClick={onClose}
              disabled={enviando}
            >
              Concluir
            </button>
            <button
              type="button"
              className="cx-btn primary big"
              onClick={() => void reimprimir()}
              disabled={enviando}
            >
              🖨 Imprimir
            </button>
          </>
        )
      }
    >
      {/* ------------------ PASSO 1 — CONTAR ------------------ */}
      {passo === 'count' && (
        <>
          {avisoRecontar && (
            <div className="cx-note" role="status">
              Não bateu. Conte de novo pra ter certeza.
            </div>
          )}

          <p className="cx-p">Conte o dinheiro da gaveta e digite o total.</p>
          <span className="cx-n note">
            PIX e cartões já estão somados. Conte só as notas e moedas.
            {cego ? ' Depois a gente mostra se bateu.' : ''}
          </span>

          {!cego && dados.formas && (
            <div className="cx-kv cx-exp">
              <span>Esperado na gaveta</span>
              <b>
                {formatBRL(
                  // Backend não devolve "esperado" em /atual, mas calculamos:
                  // inicial + dinheiro vendas + colocado − retirado.
                  c.saldo_inicial_centavos +
                    dados.formas.dinheiro +
                    (dados.movimentos || [])
                      .filter((m) => m.tipo === 'colocar')
                      .reduce((a, m) => a + m.valor_centavos, 0) -
                    (dados.movimentos || [])
                      .filter((m) => m.tipo === 'retirar' || m.tipo === 'estorno_venda')
                      .reduce((a, m) => a + m.valor_centavos, 0),
                )}
              </b>
            </div>
          )}

          <CampoDinheiro
            id="cx-val"
            label={`Dinheiro na gaveta${tentativas.length > 0 ? ` · ${tentativas.length + 1}ª contagem` : ''}`}
            cents={mostrarNotas ? somaNotas : contado}
            onChange={(v) => {
              if (mostrarNotas) {
                // Ao editar o campo principal, abandona o breakdown.
                setMostrarNotas(false);
                setQntNotas({});
                setMoedasTxt('');
              }
              setContado(v);
              setErro(null);
            }}
            onEnter={() => void doConferir()}
            autoFocus
            erro={erro}
          />

          <button
            type="button"
            className="cx-link"
            aria-expanded={mostrarNotas}
            onClick={() => {
              const next = !mostrarNotas;
              setMostrarNotas(next);
              if (next) aplicarSomaNotas();
            }}
          >
            Contar por notas e moedas
          </button>

          {mostrarNotas && (
            <div className="cx-notes">
              {NOTAS.map((n) => (
                <label key={n}>
                  {LABEL_NOTA[n]}
                  <input
                    className="cx-input"
                    inputMode="numeric"
                    value={qntNotas[n] || ''}
                    placeholder="0"
                    aria-label={`Quantas notas de ${LABEL_NOTA[n]}`}
                    onChange={(e) => {
                      const q = Math.max(0, parseInt(e.target.value || '0', 10) || 0);
                      setQntNotas((prev) => ({ ...prev, [n]: q }));
                    }}
                  />
                </label>
              ))}
              <label className="coins">
                Moedas (total)
                <input
                  className="cx-input"
                  inputMode="decimal"
                  value={moedasTxt}
                  placeholder="0,00"
                  aria-label="Total em moedas"
                  onChange={(e) => setMoedasTxt(e.target.value)}
                />
              </label>
              <span className="cx-n note cx-notes-sum">
                Soma: {formatBRL(somaNotas)}
              </span>
            </div>
          )}
        </>
      )}

      {/* ------------------ PASSO 2 — RESULTADO ------------------ */}
      {passo === 'result' && conf && (
        <>
          {(() => {
            const r = classifica(conf.diferenca_centavos);
            return (
              <div className={`cx-res ${r.k}`} role="status">
                <span className="sym">{r.sym}</span>
                <span>{r.text}</span>
              </div>
            );
          })()}

          <div className="cx-conta">
            <div className="cx-kv">
              <span>Troco inicial</span>
              <b>{formatBRL(conf.conta.inicial)}</b>
            </div>
            <div className="cx-kv">
              <span>+ Vendas em dinheiro (sem o troco)</span>
              <b>{formatBRL(conf.conta.vendas_dinheiro)}</b>
            </div>
            {conf.conta.colocado > 0 && (
              <div className="cx-kv">
                <span>+ Troco colocado</span>
                <b>{formatBRL(conf.conta.colocado)}</b>
              </div>
            )}
            {conf.conta.retirado > 0 && (
              <div className="cx-kv">
                <span>− Retiradas</span>
                <b>{formatBRL(conf.conta.retirado)}</b>
              </div>
            )}
            <div className="cx-hr" />
            <div className="cx-kv tot">
              <span>Esperado na gaveta</span>
              <b>{formatBRL(conf.conta.esperado)}</b>
            </div>
            <div className="cx-kv tot">
              <span>Você contou</span>
              <b>{formatBRL(conf.contado_centavos)}</b>
            </div>
          </div>

          {conf.tentativas && conf.tentativas.length > 1 && (
            <span className="cx-n note">
              Tentativas:{' '}
              {conf.tentativas
                .map((t, i) => `${i + 1}ª ${formatBRL(t)}`)
                .join(' · ')}
              . Vale a última.
            </span>
          )}

          {conf.precisa_causa && (
            <div className="cx-field">
              <span className="cx-lab">
                O que pode ter acontecido?{' '}
                <span className="cx-muted">(obrigatório quando a diferença é grande)</span>
              </span>
              <div className="cx-quick" role="radiogroup" aria-label="Causa">
                {CAUSAS.map((o) => (
                  <button
                    key={o.v}
                    type="button"
                    role="radio"
                    aria-checked={causa === o.v}
                    className="cx-chip"
                    onClick={() => {
                      setCausa(o.v);
                      setErro(null);
                    }}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {erro && (
            <span className="cx-err" role="alert">
              {erro}
            </span>
          )}
        </>
      )}

      {/* ------------------ PASSO 3 — FICA PRA AMANHÃ ------------------ */}
      {passo === 'fica' && conf && (
        <>
          <CampoDinheiro
            id="cx-val"
            label="Quanto fica na gaveta pra amanhã?"
            cents={fica}
            onChange={(v) => {
              setFica(v);
              setErro(null);
            }}
            onEnter={() => void doFechar()}
            autoFocus
            erro={erro}
          />

          <div className="cx-quick" role="group" aria-label="Sugestões de valor pra amanhã">
            <button
              type="button"
              className="cx-chip"
              onClick={() => setFica(c.saldo_inicial_centavos)}
            >
              Deixar {formatBRL(c.saldo_inicial_centavos)}
            </button>
            {conf.contado_centavos > c.saldo_inicial_centavos && (
              <button
                type="button"
                className="cx-chip"
                onClick={() => setFica(conf.contado_centavos)}
              >
                Deixar tudo ({formatBRL(conf.contado_centavos)})
              </button>
            )}
            <button
              type="button"
              className="cx-chip"
              onClick={() => setFica(0)}
            >
              Levar tudo
            </button>
          </div>

          <div className="cx-take" aria-live="polite">
            Você vai levar {formatBRL(Math.max(0, conf.contado_centavos - fica))}.
          </div>
          <span className="cx-n note">
            Amanhã o sistema sugere este valor pra abrir o caixa.
          </span>

          <div className="cx-print">
            <label className="cx-check">
              <input
                type="checkbox"
                checked={vaiImprimir}
                onChange={(e) => setVaiImprimir(e.target.checked)}
              />{' '}
              Imprimir o comprovante
            </label>
            <div className="cx-seg" role="group" aria-label="Largura do papel">
              <button
                type="button"
                aria-pressed={largura === 80}
                onClick={() => setLargura(80)}
              >
                80 mm
              </button>
              <button
                type="button"
                aria-pressed={largura === 58}
                onClick={() => setLargura(58)}
              >
                58 mm
              </button>
            </div>
          </div>
        </>
      )}

      {/* ------------------ PASSO 4 — COMPROVANTE ------------------ */}
      {passo === 'print' && comprovante && (
        <ComprovanteView comp={comprovante} empresaNome={empresaNome} />
      )}
    </ModalShell>
  );
}

function ComprovanteView({
  comp,
  empresaNome,
}: {
  comp: Comprovante;
  empresaNome: string;
}) {
  const r = classifica(comp.diferenca);
  return (
    <div className={`cx-receipt ${comp.largura === 58 ? 'w58' : ''}`}>
      <div className="r-c r-strong">{empresaNome}</div>
      <div className="r-c r-strong">Fechamento de caixa nº {comp.caixa}</div>
      <div className="r-c">Não é documento fiscal</div>
      {comp.selo && <div className="r-via">{comp.selo}</div>}
      <div className="r-c">
        {comp.abriu || ''} · {comp.fechou || ''}
      </div>
      {comp.terminal && <div className="r-c">{comp.terminal}</div>}
      <hr />
      <div className="r-kv">
        <span>Troco inicial</span>
        <span>{fromCents(comp.saldo_inicial)}</span>
      </div>
      <div className="r-kv">
        <span>Vendas em dinheiro</span>
        <span>{fromCents(comp.formas.dinheiro)}</span>
      </div>
      <div className="r-kv r-strong">
        <span>Esperado</span>
        <span>{fromCents(comp.esperado)}</span>
      </div>
      <div className="r-kv r-strong">
        <span>Contado</span>
        <span>{fromCents(comp.contado)}</span>
      </div>
      <div className="r-kv r-total">
        <span>{r.text}</span>
        <span>{fromCents(Math.abs(comp.diferenca))}</span>
      </div>
      <div className="r-kv">
        <span>Fica pra amanhã</span>
        <span>{fromCents(comp.fica)}</span>
      </div>
      <div className="r-kv">
        <span>Levado da gaveta</span>
        <span>{fromCents(Math.max(0, comp.contado - comp.fica))}</span>
      </div>
      <hr />
      <div className="r-kv">
        <span>PIX</span>
        <span>{fromCents(comp.formas.pix)}</span>
      </div>
      <div className="r-kv">
        <span>Cartão</span>
        <span>{fromCents(comp.formas.cartao)}</span>
      </div>
      <div className="r-kv">
        <span>Crediário e vale</span>
        <span>{fromCents(comp.formas.outros)}</span>
      </div>
      <hr />
      <div className="r-small">Assinatura: ______________________</div>
    </div>
  );
}
