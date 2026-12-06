"""V1.2 · Conta pura do caixa do PDV.

Funções sem banco, sem FastAPI, só inteiros em centavos. Os mesmos casos
em `backend/tests/fixtures/pdv_caixa_casos.json` rodam aqui e no
`frontend/src/pages/pdv/caixa/calculo.ts`. Se alguém mexer na fórmula só
de um lado, o teste quebra.
"""
from dataclasses import dataclass
from typing import Iterable, Optional

# Alias nominal; backend está em Python 3.9, sem Literal pra tipos simples.
TipoMov = str  # "colocar" | "retirar" | "estorno" | "estorno_venda"

LIMITE_DIF = 2000          # R$ 20,00
LIMITE_PCT = 0.05          # ou 5% do esperado (o maior)


@dataclass(frozen=True)
class VendaCaixa:
    dinheiro: int          # soma dos pagamentos em dinheiro
    troco: int
    cancelada: bool = False


@dataclass(frozen=True)
class Movimento:
    sinal: int             # +1 entra na gaveta, -1 sai
    valor: int


@dataclass(frozen=True)
class Conta:
    inicial: int
    vendas_dinheiro: int   # já sem o troco
    colocado: int
    retirado: int          # retiradas e estornos (positivo)
    esperado: int


def sinal_de(tipo: TipoMov, tipo_original: Optional[TipoMov] = None) -> int:
    """Sinal gravado no movimento. Estorno tem sinal contrário ao do original."""
    if tipo == "colocar":
        return 1
    if tipo in ("retirar", "estorno_venda"):
        return -1
    if tipo == "estorno" and tipo_original in ("colocar", "retirar"):
        return -sinal_de(tipo_original)
    raise ValueError("estorno precisa do tipo do movimento original")


def conta(inicial: int, vendas: Iterable[VendaCaixa], movimentos: Iterable[Movimento]) -> Conta:
    dinheiro = sum(v.dinheiro - v.troco for v in vendas if not v.cancelada)
    entra = sum(m.valor for m in movimentos if m.sinal > 0)
    sai = sum(m.valor for m in movimentos if m.sinal < 0)
    return Conta(inicial, dinheiro, entra, sai, inicial + dinheiro + entra - sai)


def diferenca(contado: int, esperado: int) -> int:
    """Positiva = sobrou; negativa = faltou."""
    return contado - esperado


def diferenca_grande(dif: int, esperado: int) -> bool:
    return abs(dif) > max(LIMITE_DIF, round(abs(esperado) * LIMITE_PCT))


def precisa_recontar(contado: int, esperado: int, tentativas_antes: int, cego: bool) -> bool:
    """Conferência cega: uma recontagem automática quando a 1ª não bate."""
    return cego and tentativas_antes == 0 and contado != esperado


def sugestao_abertura(fica_ultimo_fechamento: Optional[int]) -> int:
    return fica_ultimo_fechamento or 0


def sugestao_fica(inicial: int, contado: int) -> int:
    """Deixa o mesmo troco com que o dia começou, ou tudo se tiver menos."""
    return min(inicial, contado)
