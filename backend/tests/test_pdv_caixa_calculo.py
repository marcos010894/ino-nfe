"""V1.2 · Testes das regras puras do caixa. Mesmos casos usados no vitest."""
import json
from pathlib import Path

import pytest

from app.services.pdv_caixa_calculo import (
    Movimento,
    VendaCaixa,
    conta,
    diferenca_grande,
    precisa_recontar,
    sinal_de,
    sugestao_abertura,
    sugestao_fica,
)

CASOS = json.loads(
    (Path(__file__).parent / "fixtures" / "pdv_caixa_casos.json").read_text(encoding="utf-8")
)


@pytest.mark.parametrize("caso", CASOS["conta"], ids=lambda c: c["nome"])
def test_esperado_bate_com_os_casos(caso):
    vendas = [VendaCaixa(**v) for v in caso["vendas"]]
    movs = [Movimento(**m) for m in caso["movimentos"]]
    assert conta(caso["inicial"], vendas, movs).esperado == caso["esperado"]


@pytest.mark.parametrize("caso", CASOS["diferenca_grande"])
def test_diferenca_grande(caso):
    assert diferenca_grande(caso["dif"], caso["esperado"]) is caso["grande"]


def test_estorno_tem_sinal_contrario():
    assert sinal_de("estorno", "retirar") == 1
    assert sinal_de("estorno", "colocar") == -1
    with pytest.raises(ValueError):
        sinal_de("estorno")


def test_uma_recontagem_so_quando_cego():
    assert precisa_recontar(100, 200, 0, cego=True)
    assert not precisa_recontar(100, 200, 1, cego=True)  # a segunda vale
    assert not precisa_recontar(100, 200, 0, cego=False)
    assert not precisa_recontar(200, 200, 0, cego=True)


def test_sugestoes():
    assert sugestao_abertura(None) == 0
    assert sugestao_abertura(15000) == 15000
    assert sugestao_fica(15000, 9000) == 9000
    assert sugestao_fica(15000, 20000) == 15000
