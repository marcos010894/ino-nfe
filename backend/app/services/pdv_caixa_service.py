"""V1.2 · Service do caixa — ganchos pra /vendas e cancelamento.

Separado do router pra rodar DENTRO da transação da venda. `vincular` é chamado
antes do session.add(nota); `ao_cancelar` depois do cancelada_em preenchido.
Chave desligada em pdv_config: função retorna sem fazer nada (compat V1.1).
"""
from __future__ import annotations

import json
import uuid as _uuid
from typing import Optional

from fastapi import HTTPException
from sqlmodel import Session, select

from app.models.nota import Nota
from app.models.pdv_caixa import PdvCaixa, PdvCaixaMov, PdvConfig, PdvTerminal
from app.services import pdv_caixa_calculo as calculo


def vincular(
    session: Session,
    nota: Nota,
    terminal_uuid: Optional[str],
    tem_dinheiro: bool,
) -> None:
    """Chamar em POST /empresas/{eid}/pdv/vendas logo antes do session.add(nota).

    - Chave desligada (pdv_config ausente ou caixa_ativo=False): nada acontece.
      A venda grava com caixa_id=NULL (compat V1.1).
    - Chave ligada + caixa aberto desse terminal: vincula.
    - Chave ligada + caixa fechado + venda só sem dinheiro: passa com caixa_id=NULL
      (aparece em Vendas normalmente).
    - Chave ligada + caixa fechado + venda COM dinheiro: 409 CAIXA_FECHADO.
    """
    cfg = session.get(PdvConfig, nota.empresa_id)
    if not cfg or not cfg.caixa_ativo:
        return

    caixa = None
    if terminal_uuid:
        terminal = session.exec(
            select(PdvTerminal).where(
                PdvTerminal.empresa_id == nota.empresa_id,
                PdvTerminal.uuid == terminal_uuid,
            )
        ).first()
        if terminal:
            caixa = session.exec(
                select(PdvCaixa).where(
                    PdvCaixa.empresa_id == nota.empresa_id,
                    PdvCaixa.terminal_id == terminal.id,
                    PdvCaixa.status == "aberto",
                )
            ).first()

    if caixa:
        nota.caixa_id = caixa.id
        # Invalida contagem já conferida: dona terá que contar de novo pra fechar.
        caixa.versao += 1
        if caixa.contado_final_centavos is not None:
            caixa.contado_final_centavos = None
            caixa.versao_conferida = None
            caixa.tentativas_json = None
        return

    if tem_dinheiro:
        raise HTTPException(
            status_code=409,
            detail={"codigo": "CAIXA_FECHADO", "mensagem": "Abra o caixa para receber em dinheiro."},
        )


def ao_cancelar(
    session: Session,
    nota: Nota,
    dinheiro_liquido_centavos: int,
    usuario_id: int,
    terminal_uuid: Optional[str],
) -> None:
    """Chamar no fluxo de cancelamento de venda depois de preencher cancelada_em
    (ou equivalente). Regras:

    - Caixa da venda ainda aberto: incrementa versao (invalida contagem conferida),
      a soma do _conta() já ignora venda cancelada. Sem movimento.
    - Caixa da venda já fechado: lança `estorno_venda` (sinal -1) no caixa aberto
      do terminal atual. Caixa fechado nunca muda retrospectivamente — o totais_json
      já foi congelado na foto de fechamento.
    - Sem caixa aberto no terminal atual: só auditoria (fora deste service).
    """
    if not nota.caixa_id or dinheiro_liquido_centavos <= 0:
        return

    origem = session.get(PdvCaixa, nota.caixa_id)
    if not origem:
        return

    if origem.status == "aberto":
        origem.versao += 1
        if origem.contado_final_centavos is not None:
            origem.contado_final_centavos = None
            origem.versao_conferida = None
            origem.tentativas_json = None
        return

    # Caixa fechado: estorno vai pro caixa aberto atual do terminal (se existir)
    if not terminal_uuid:
        return
    terminal = session.exec(
        select(PdvTerminal).where(
            PdvTerminal.empresa_id == nota.empresa_id,
            PdvTerminal.uuid == terminal_uuid,
        )
    ).first()
    if not terminal:
        return
    atual = session.exec(
        select(PdvCaixa).where(
            PdvCaixa.empresa_id == nota.empresa_id,
            PdvCaixa.terminal_id == terminal.id,
            PdvCaixa.status == "aberto",
        )
    ).first()
    if not atual:
        return  # sem caixa aberto: fica fora do caixa. Operador registra diferença manual.

    mov = PdvCaixaMov(
        empresa_id=nota.empresa_id,
        caixa_id=atual.id,
        uuid=str(_uuid.uuid5(_uuid.NAMESPACE_URL, f"cancelamento:nota:{nota.id}")),
        tipo="estorno_venda",
        valor_centavos=dinheiro_liquido_centavos,
        sinal=calculo.sinal_de("estorno_venda"),
        motivo=f"Venda nº {nota.id} cancelada",
        venda_id=nota.id,
        usuario_id=usuario_id,
    )
    session.add(mov)
    atual.versao += 1
    if atual.contado_final_centavos is not None:
        atual.contado_final_centavos = None
        atual.versao_conferida = None
        atual.tentativas_json = None


# ----------------------------------------------------------------------------
# Helpers compartilhados com o router
# ----------------------------------------------------------------------------

def dinheiro_liquido_da_nota(nota: Nota) -> int:
    """Soma pagamentos em dinheiro (meio_pagamento='01') menos troco (se houver).
    O troco é inferido pela diferença entre total pago e valor_total quando
    o total pago > valor_total (parser conservador: nunca negativo).
    """
    try:
        venda = json.loads(nota.json_venda or "{}")
    except Exception:
        return 0
    pagamentos = venda.get("pagamentos") or []
    dinheiro_centavos = 0
    total_pago_centavos = 0
    for p in pagamentos:
        if not isinstance(p, dict):
            continue
        valor_c = round(float(p.get("valor") or 0) * 100)
        total_pago_centavos += valor_c
        if p.get("meio_pagamento") == "01":
            dinheiro_centavos += valor_c
    nota_total_c = round(float(nota.valor_total or 0) * 100)
    troco_c = max(0, total_pago_centavos - nota_total_c) if total_pago_centavos > nota_total_c else 0
    return max(0, dinheiro_centavos - troco_c)
