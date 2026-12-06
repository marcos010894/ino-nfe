// V1.2 Caixa · dialog único "Colocar troco" / "Retirar dinheiro".
// Tipo passado por prop; motivos e labels mudam. Retirada > esperado em modo
// não-cego pede confirmação ("Retirar assim mesmo").

import { useMemo, useState } from 'react';
import { formatBRL } from '../money';
import { CampoDinheiro, QuickChips } from './CampoDinheiro';
import { ModalShell } from './ModalShell';
import type { UseCaixa } from './useCaixa';

const MOTIVOS_COLOCAR = ['Reforço', 'Troco pequeno', 'Outro'];
const MOTIVOS_RETIRAR = ['Levar ao banco', 'Pagar despesa', 'Levar pra casa', 'Outro'];

export function MovimentoDialog({
  open,
  onClose,
  tipo,
  caixaId,
  numero,
  operadorNome,
  esperadoDinheiroCentavos,
  cego,
  caixa,
  onFeito,
}: {
  open: boolean;
  onClose: () => void;
  tipo: 'colocar' | 'retirar';
  caixaId: number;
  numero: number;
  operadorNome: string;
  /** Esperado atual na gaveta (só pra usar na confirmação "acima do esperado"). */
  esperadoDinheiroCentavos: number;
  cego: boolean;
  caixa: UseCaixa;
  onFeito?: () => void;
}) {
  const [cents, setCents] = useState<number>(0);
  const [motivo, setMotivo] = useState<string>(
    tipo === 'colocar' ? MOTIVOS_COLOCAR[0] : MOTIVOS_RETIRAR[0],
  );
  const [motivoOutro, setMotivoOutro] = useState<string>('');
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState<boolean>(false);
  const [precisaConfirmar, setPrecisaConfirmar] = useState<boolean>(false);

  const motivos = tipo === 'colocar' ? MOTIVOS_COLOCAR : MOTIVOS_RETIRAR;
  const verbo = tipo === 'colocar' ? 'Colocar' : 'Retirar';
  const titulo = tipo === 'colocar' ? 'Colocar troco' : 'Retirar dinheiro';
  const labelCampo =
    tipo === 'colocar'
      ? 'Quanto você está colocando na gaveta?'
      : 'Quanto você está tirando da gaveta?';

  const motivoFinal = useMemo(() => {
    if (motivo === 'Outro') return motivoOutro.trim();
    return motivo;
  }, [motivo, motivoOutro]);

  async function salvar(confirmouAcima: boolean = false) {
    if (cents <= 0) {
      setErro('Informe um valor maior que zero.');
      return;
    }
    if (cents > 10_000_000) {
      setErro('Valor fora do limite.');
      return;
    }
    if (!motivoFinal) {
      setErro('Informe o motivo.');
      return;
    }
    // Confirmação de retirada acima do esperado (só não-cego).
    if (
      tipo === 'retirar' &&
      !cego &&
      cents > esperadoDinheiroCentavos &&
      !confirmouAcima
    ) {
      setPrecisaConfirmar(true);
      return;
    }
    setEnviando(true);
    setErro(null);
    try {
      await caixa.movimentar(caixaId, {
        tipo,
        valor_centavos: cents,
        motivo: motivoFinal,
        confirmou_acima: confirmouAcima,
      });
      onFeito?.();
      onClose();
    } catch (e: any) {
      const detail = e?.response?.data?.detail;
      const codigo = typeof detail === 'object' ? detail?.codigo : null;
      if (codigo === 'ACIMA_DA_GAVETA') {
        // Modo cego ou servidor falou mesmo assim.
        setPrecisaConfirmar(true);
        setErro(null);
      } else {
        // Backend envia detail como { codigo, mensagem } OU string plana.
        const msg =
          typeof detail === 'object'
            ? detail?.mensagem || detail?.msg
            : detail;
        setErro((typeof msg === 'string' && msg) || 'Não consegui salvar.');
      }
    } finally {
      setEnviando(false);
    }
  }

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      titulo={titulo}
      sub={`Caixa nº ${numero} · ${operadorNome}`}
      foot={
        <>
          <button
            type="button"
            className="cx-btn big"
            onClick={onClose}
            disabled={enviando}
          >
            Cancelar
          </button>
          <button
            type="button"
            className="cx-btn primary big"
            onClick={() => void salvar(precisaConfirmar)}
            disabled={enviando}
          >
            {enviando
              ? 'Salvando…'
              : precisaConfirmar
                ? `${verbo} assim mesmo`
                : `${verbo} ${cents > 0 ? formatBRL(cents) : ''}`}
          </button>
        </>
      }
    >
      <CampoDinheiro
        id="cx-val"
        label={labelCampo}
        cents={cents}
        onChange={(c) => {
          setCents(c);
          setErro(null);
          setPrecisaConfirmar(false);
        }}
        onEnter={() => void salvar(precisaConfirmar)}
        autoFocus
        erro={erro}
      />

      <QuickChips
        onAdd={(v) =>
          setCents((prev) => (v === 'clear' ? 0 : Math.min(10_000_000, prev + v)))
        }
      />

      <div className="cx-field">
        <span className="cx-lab">Motivo</span>
        <div
          className="cx-quick"
          role="radiogroup"
          aria-label="Motivo"
        >
          {motivos.map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={motivo === m}
              className="cx-chip"
              onClick={() => {
                setMotivo(m);
                setErro(null);
              }}
            >
              {m}
            </button>
          ))}
        </div>
      </div>

      {motivo === 'Outro' && (
        <div className="cx-field">
          <label htmlFor="cx-other-in">Qual o motivo?</label>
          <input
            id="cx-other-in"
            className="cx-input"
            maxLength={80}
            value={motivoOutro}
            placeholder={
              tipo === 'colocar' ? 'Ex.: cliente deu troco em dólar' : 'Ex.: pagar motoboy'
            }
            onChange={(e) =>
              // Remove sequência de 11 dígitos (CPF) por segurança.
              setMotivoOutro(e.target.value.replace(/\b\d{11}\b/g, ''))
            }
          />
          <span className="cx-n note">
            Até 80 letras. Não escreva CPF nem dados de clientes.
          </span>
        </div>
      )}

      {precisaConfirmar && (
        <div className="cx-note">
          Isso é mais do que deveria ter na gaveta
          {!cego && esperadoDinheiroCentavos > 0 ? (
            <> (esperado {formatBRL(esperadoDinheiroCentavos)})</>
          ) : null}
          . Confira e toque em "{verbo} assim mesmo".
        </div>
      )}
    </ModalShell>
  );
}
