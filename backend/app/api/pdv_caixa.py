"""V1.2 · Router do caixa do PDV.

Prefix: /empresas/{empresa_id}/pdv/caixa — segue o padrão de pdv.py.
Autenticação: JWT (get_current_user). Permissões: hoje 1 usuário por empresa (dono),
então todo usuário autenticado da empresa pode tudo. Estrutura preparada pra
multi-usuário no futuro (campos aberto_por/fechado_por/usuario_id gravados).

Terminal: header X-Terminal com o UUID do navegador (gerado em crypto.randomUUID,
guardado em localStorage['innofiscal.pdv.terminal']). Toda rota que opera caixa
confere que o caixa pertence AO MESMO terminal: outro computador → 404.

Datas: UTC naive (compat SQLModel 0.0.22 pinado). Fuso só pra "que dia é hoje"
(ZoneInfo America/Sao_Paulo — sem empresa.fuso ainda).

Idempotência: todo POST que grava novo registro aceita `uuid`. Repetir devolve
o mesmo registro.
"""
from __future__ import annotations

import json
import uuid as _uuid
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Literal, Optional
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Body, Depends, Header, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlmodel import Session, select

from app.api.auth import get_current_user
from app.api.pdv import _verificar_empresa
from app.models.database import get_session
from app.models.empresa import Empresa
from app.models.nota import Nota
from app.models.pdv_caixa import PdvCaixa, PdvCaixaMov, PdvConfig, PdvTerminal
from app.models.usuario import Usuario
from app.services import pdv_caixa_calculo as calculo
from app.services.pdv_caixa_service import dinheiro_liquido_da_nota

router = APIRouter(prefix="/empresas/{empresa_id}/pdv/caixa", tags=["PDV-Caixa"])

MAX_CENTAVOS = 10_000_000  # R$ 100.000,00
REABRIR_DIAS = 7
DESFAZER = timedelta(minutes=1)
FUSO_LOJA = ZoneInfo("America/Sao_Paulo")  # hoje hardcoded (sem empresa.fuso)


# ============================================================================
# Schemas (Pydantic)
# ============================================================================

class _Entrada(BaseModel):
    model_config = ConfigDict(extra="forbid")


class AbrirIn(_Entrada):
    uuid: _uuid.UUID
    saldo_inicial_centavos: int = Field(ge=0, le=MAX_CENTAVOS)


class MovIn(_Entrada):
    uuid: _uuid.UUID
    tipo: Literal["colocar", "retirar", "estorno"]
    valor_centavos: int = Field(gt=0, le=MAX_CENTAVOS)
    motivo: str = Field(min_length=1, max_length=80)
    ref_uuid: Optional[_uuid.UUID] = None  # obrigatório no estorno
    confirmou_acima: bool = False


class ConferirIn(_Entrada):
    contado_centavos: int = Field(ge=0, le=MAX_CENTAVOS)


class FecharIn(_Entrada):
    fica_centavos: int = Field(ge=0, le=MAX_CENTAVOS)
    causa: Optional[Literal["troco_errado", "venda_sem_registrar", "nao_sei"]] = None


class ReabrirIn(_Entrada):
    motivo: str = Field(min_length=1, max_length=80)


class TerminalIn(_Entrada):
    uuid: _uuid.UUID
    nome: str = Field(min_length=1, max_length=40)


class ConfigIn(_Entrada):
    caixa_ativo: bool
    caixa_cego: bool = True


# ============================================================================
# Helpers
# ============================================================================

def _agora_utc() -> datetime:
    """UTC naive — bate com DATETIME do MySQL via SET time_zone='+00:00'."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _agora_loja() -> datetime:
    return datetime.now(FUSO_LOJA)


def _inicio_dia_utc(hoje_loja: datetime) -> datetime:
    return hoje_loja.replace(hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc).replace(tzinfo=None)


def _config(session: Session, empresa_id: int) -> PdvConfig:
    cfg = session.get(PdvConfig, empresa_id)
    return cfg or PdvConfig(empresa_id=empresa_id, caixa_ativo=False)


def _terminal(session: Session, empresa_id: int, x_terminal: str) -> PdvTerminal:
    """Resolve o terminal pelo UUID do header. 404 se não for daquela empresa."""
    if not x_terminal:
        raise HTTPException(400, "Cabeçalho X-Terminal ausente.")
    t = session.exec(
        select(PdvTerminal).where(
            PdvTerminal.empresa_id == empresa_id,
            PdvTerminal.uuid == x_terminal,
            PdvTerminal.ativo.is_(True) if False else PdvTerminal.ativo == True,  # noqa: E712
        )
    ).first()
    if not t:
        raise HTTPException(404, "Terminal não encontrado. Cadastre este computador em Configurações do caixa.")
    t.ultimo_acesso = _agora_utc()
    return t


def _caixa_do_terminal(session: Session, empresa_id: int, caixa_id: int, terminal_id: int) -> PdvCaixa:
    """Confere que o caixa é dessa empresa E desse terminal. Outros → 404."""
    c = session.exec(
        select(PdvCaixa).where(
            PdvCaixa.id == caixa_id,
            PdvCaixa.empresa_id == empresa_id,
            PdvCaixa.terminal_id == terminal_id,
        )
    ).first()
    if not c:
        raise HTTPException(404, "Caixa não encontrado.")
    return c


def _caixa_da_empresa(session: Session, empresa_id: int, caixa_id: int) -> PdvCaixa:
    """Pra historico/detalhe/comprovante: aceita caixa de qualquer terminal da empresa."""
    c = session.exec(
        select(PdvCaixa).where(
            PdvCaixa.id == caixa_id,
            PdvCaixa.empresa_id == empresa_id,
        )
    ).first()
    if not c:
        raise HTTPException(404, "Caixa não encontrado.")
    return c


def _conta(session: Session, caixa: PdvCaixa) -> calculo.Conta:
    """Calcula o esperado do caixa aberto. Lê pagamentos de notas.json_venda
    (projeto não tem tabela pdv_venda_pagamento normalizada).

    Venda cancelada não entra na soma, EXCETO se o cancelamento já virou estorno
    em outro caixa (caixa reaberto não desconta a mesma venda duas vezes).
    """
    notas = session.exec(
        select(Nota).where(
            Nota.empresa_id == caixa.empresa_id,
            Nota.caixa_id == caixa.id,
        )
    ).all()
    # IDs de notas que já tiveram estorno_venda lançado (em qualquer caixa)
    estornadas = {
        row.venda_id
        for row in session.exec(
            select(PdvCaixaMov).where(
                PdvCaixaMov.empresa_id == caixa.empresa_id,
                PdvCaixaMov.tipo == "estorno_venda",
            )
        ).all()
        if row.venda_id is not None
    }

    dinheiro_liquido = 0
    for n in notas:
        if n.status == "cancelada" and n.id not in estornadas:
            continue  # cancelamento sai da conta
        try:
            venda = json.loads(n.json_venda or "{}")
        except Exception:
            continue
        pagamentos = venda.get("pagamentos") or []
        total_pago_c = 0
        dinheiro_c = 0
        for p in pagamentos:
            if not isinstance(p, dict):
                continue
            valor_c = round(float(p.get("valor") or 0) * 100)
            total_pago_c += valor_c
            if p.get("meio_pagamento") == "01":
                dinheiro_c += valor_c
        nota_total_c = round(float(n.valor_total or 0) * 100)
        troco_c = max(0, total_pago_c - nota_total_c)
        dinheiro_liquido += max(0, dinheiro_c - troco_c)

    movs = session.exec(
        select(PdvCaixaMov).where(PdvCaixaMov.caixa_id == caixa.id)
    ).all()

    return calculo.conta(
        caixa.saldo_inicial_centavos,
        [calculo.VendaCaixa(dinheiro=dinheiro_liquido, troco=0)],
        [calculo.Movimento(sinal=m.sinal, valor=m.valor_centavos) for m in movs],
    )


_METODO_GRUPO = {"01": "dinheiro", "03": "cartao", "04": "cartao", "05": "outros", "17": "pix", "99": "outros"}


def _resumo_formas_caixa(session: Session, caixa: PdvCaixa) -> Dict[str, int]:
    """4 grupos: pix / dinheiro / cartao / outros. Em centavos."""
    notas = session.exec(
        select(Nota).where(
            Nota.empresa_id == caixa.empresa_id,
            Nota.caixa_id == caixa.id,
            Nota.status != "cancelada",
        )
    ).all()
    formas = {"pix": 0, "dinheiro": 0, "cartao": 0, "outros": 0}
    for n in notas:
        try:
            venda = json.loads(n.json_venda or "{}")
        except Exception:
            continue
        for p in (venda.get("pagamentos") or []):
            if not isinstance(p, dict):
                continue
            valor_c = round(float(p.get("valor") or 0) * 100)
            grupo = _METODO_GRUPO.get(p.get("meio_pagamento", "99"), "outros")
            formas[grupo] += valor_c
    return formas


def _publico(c: PdvCaixa, *, com_resultado: bool) -> Dict[str, Any]:
    out: Dict[str, Any] = {
        "id": c.id,
        "numero": c.numero,
        "status": c.status,
        "aberto_em": c.aberto_em.isoformat() + "Z" if c.aberto_em else None,
        "saldo_inicial_centavos": c.saldo_inicial_centavos,
        "reaberturas": c.reaberturas,
        "versao": c.versao,
    }
    if com_resultado:
        out.update({
            "contado_centavos": c.contado_centavos,
            "esperado_centavos": c.esperado_centavos,
            "diferenca_centavos": c.diferenca_centavos,
            "fica_centavos": c.fica_centavos,
            "fechado_em": c.fechado_em.isoformat() + "Z" if c.fechado_em else None,
            "causa": c.causa,
        })
    return out


# ============================================================================
# Rotas — ciclo de caixa (atual/abrir/mov/conferir/fechar/reabrir)
# ============================================================================

@router.get("/atual")
def atual(
    empresa_id: int,
    x_terminal: Optional[str] = Header(default=None, alias="X-Terminal"),
    session: Session = Depends(get_session),
    user: Usuario = Depends(get_current_user),
):
    """Uma chamada ao abrir o PDV. Devolve:
    - modo="resumo" quando caixa_ativo=False (compat V1.1, nenhuma UI de caixa).
    - modo="caixa" com terminal, caixa atual (se houver), esquecido, sugestão
      de abertura e formas atuais (se tiver caixa aberto).
    """
    _verificar_empresa(empresa_id, session, user)
    cfg = _config(session, empresa_id)
    if not cfg.caixa_ativo:
        return {"modo": "resumo"}

    # Sem X-Terminal: dona precisa escolher/cadastrar o computador
    if not x_terminal:
        return {"modo": "caixa", "precisa_terminal": True}

    terminal = session.exec(
        select(PdvTerminal).where(
            PdvTerminal.empresa_id == empresa_id,
            PdvTerminal.uuid == x_terminal,
        )
    ).first()
    if not terminal:
        return {"modo": "caixa", "precisa_terminal": True}

    terminal.ultimo_acesso = _agora_utc()
    session.add(terminal)
    session.commit()

    caixa = session.exec(
        select(PdvCaixa).where(
            PdvCaixa.empresa_id == empresa_id,
            PdvCaixa.terminal_id == terminal.id,
            PdvCaixa.status == "aberto",
        )
    ).first()
    ultimo_fica = session.exec(
        select(PdvCaixa.fica_centavos)
        .where(
            PdvCaixa.empresa_id == empresa_id,
            PdvCaixa.terminal_id == terminal.id,
            PdvCaixa.status == "fechado",
        )
        .order_by(PdvCaixa.fechado_em.desc())
    ).first()

    agora_loja = _agora_loja()
    esquecido = bool(caixa and caixa.data_referencia < agora_loja.date() and agora_loja.hour >= 5)

    # Movimentos do caixa aberto (pra UI lista "Movimentos da gaveta")
    movimentos_out = []
    if caixa:
        movs = session.exec(
            select(PdvCaixaMov).where(PdvCaixaMov.caixa_id == caixa.id).order_by(PdvCaixaMov.id)
        ).all()
        movimentos_out = [
            {
                "id": m.id,
                "uuid": m.uuid,
                "criado_em": m.criado_em.isoformat() + "Z" if m.criado_em else None,
                "tipo": m.tipo,
                "valor_centavos": m.valor_centavos,
                "motivo": m.motivo,
                "usuario_id": m.usuario_id,
            }
            for m in movs
        ]

    # Abriu por (nome do usuário) pra linha "Troco inicial · <nome>"
    abriu_por_nome = None
    if caixa:
        u = session.get(Usuario, caixa.aberto_por)
        if u:
            abriu_por_nome = (u.nome or "").split(" ")[0] or None

    return {
        "modo": "caixa",
        "cego": cfg.caixa_cego,
        "terminal": {"id": terminal.id, "nome": terminal.nome},
        "caixa": _publico(caixa, com_resultado=False) if caixa else None,
        "abriu_por_nome": abriu_por_nome,
        "esquecido": esquecido,
        "contagem_conferida": bool(caixa and caixa.contado_final_centavos is not None),
        "sugestao_abertura_centavos": calculo.sugestao_abertura(ultimo_fica),
        "ultimo_fechamento_data": (
            session.exec(
                select(PdvCaixa.fechado_em)
                .where(
                    PdvCaixa.empresa_id == empresa_id,
                    PdvCaixa.terminal_id == terminal.id,
                    PdvCaixa.status == "fechado",
                )
                .order_by(PdvCaixa.fechado_em.desc())
            ).first()
        ).isoformat() + "Z" if False else None,
        "formas": _resumo_formas_caixa(session, caixa) if caixa else None,
        "movimentos": movimentos_out,
    }


@router.post("/abrir", status_code=201)
def abrir(
    empresa_id: int,
    dados: AbrirIn,
    x_terminal: str = Header(..., alias="X-Terminal"),
    session: Session = Depends(get_session),
    user: Usuario = Depends(get_current_user),
):
    _verificar_empresa(empresa_id, session, user)
    cfg = _config(session, empresa_id)
    if not cfg.caixa_ativo:
        raise HTTPException(409, "O caixa está desligado nas configurações da loja.")

    terminal = _terminal(session, empresa_id, x_terminal)

    # Idempotência: mesmo uuid devolve o mesmo caixa
    ja = session.exec(
        select(PdvCaixa).where(
            PdvCaixa.empresa_id == empresa_id,
            PdvCaixa.uuid == str(dados.uuid),
        )
    ).first()
    if ja:
        return _publico(ja, com_resultado=False)

    # Trava: já tem caixa aberto nesse terminal?
    ja_aberto = session.exec(
        select(PdvCaixa).where(
            PdvCaixa.empresa_id == empresa_id,
            PdvCaixa.terminal_id == terminal.id,
            PdvCaixa.status == "aberto",
        )
    ).first()
    if ja_aberto:
        raise HTTPException(
            409,
            detail={"codigo": "JA_ABERTO", "caixa": _publico(ja_aberto, com_resultado=False)},
        )

    # Numeração: MAX(numero) da empresa + 1
    ultimo_numero = session.exec(
        select(PdvCaixa.numero)
        .where(PdvCaixa.empresa_id == empresa_id)
        .order_by(PdvCaixa.numero.desc())
    ).first()
    numero = (ultimo_numero or 0) + 1

    # Sugestão de abertura: o que ficou no último fechamento deste terminal
    ultimo_fica = session.exec(
        select(PdvCaixa.fica_centavos)
        .where(
            PdvCaixa.empresa_id == empresa_id,
            PdvCaixa.terminal_id == terminal.id,
            PdvCaixa.status == "fechado",
        )
        .order_by(PdvCaixa.fechado_em.desc())
    ).first()

    c = PdvCaixa(
        empresa_id=empresa_id,
        uuid=str(dados.uuid),
        terminal_id=terminal.id,
        numero=numero,
        status="aberto",
        aberto_por=user.id,
        aberto_em=_agora_utc(),
        data_referencia=_agora_loja().date(),
        saldo_inicial_centavos=dados.saldo_inicial_centavos,
        sugerido_centavos=calculo.sugestao_abertura(ultimo_fica),
    )
    session.add(c)
    session.commit()
    session.refresh(c)
    return _publico(c, com_resultado=False)


@router.post("/{caixa_id}/movimentos", status_code=201)
def movimentos(
    empresa_id: int,
    caixa_id: int,
    dados: MovIn,
    x_terminal: str = Header(..., alias="X-Terminal"),
    session: Session = Depends(get_session),
    user: Usuario = Depends(get_current_user),
):
    _verificar_empresa(empresa_id, session, user)

    # Idempotência global por uuid
    ja = session.exec(
        select(PdvCaixaMov).where(
            PdvCaixaMov.empresa_id == empresa_id,
            PdvCaixaMov.uuid == str(dados.uuid),
        )
    ).first()
    if ja:
        return {"id": ja.id, "repetido": True}

    terminal = _terminal(session, empresa_id, x_terminal)
    caixa = _caixa_do_terminal(session, empresa_id, caixa_id, terminal.id)
    if caixa.status != "aberto":
        raise HTTPException(409, {"codigo": "CAIXA_FECHADO", "mensagem": "Este caixa já foi fechado."})
    if caixa.contado_final_centavos is not None:
        raise HTTPException(409, "A contagem já foi conferida. Termine o fechamento.")

    ref = None
    if dados.tipo == "estorno":
        if not dados.ref_uuid:
            raise HTTPException(422, "Estorno precisa do ref_uuid.")
        ref = session.exec(
            select(PdvCaixaMov).where(
                PdvCaixaMov.empresa_id == empresa_id,
                PdvCaixaMov.uuid == str(dados.ref_uuid),
                PdvCaixaMov.caixa_id == caixa.id,
            )
        ).first()
        if not ref or ref.tipo not in ("colocar", "retirar") or ref.valor_centavos != dados.valor_centavos:
            raise HTTPException(422, "Movimento original não encontrado.")
        # Só o próprio e <1min: V1 um usuário só, não valida.

    sinal = calculo.sinal_de(dados.tipo, ref.tipo if ref else None)

    acima = False
    if sinal < 0:
        esperado = _conta(session, caixa).esperado
        acima = dados.valor_centavos > esperado
        if acima and not dados.confirmou_acima:
            raise HTTPException(
                409,
                {"codigo": "ACIMA_DA_GAVETA", "mensagem": "Valor maior que o dinheiro da gaveta. Confirme."},
            )

    m = PdvCaixaMov(
        empresa_id=empresa_id,
        caixa_id=caixa.id,
        uuid=str(dados.uuid),
        tipo=dados.tipo,
        sinal=sinal,
        valor_centavos=dados.valor_centavos,
        motivo=dados.motivo.strip(),
        ref_mov_id=ref.id if ref else None,
        acima_esperado=acima,
        usuario_id=user.id,
    )
    session.add(m)
    caixa.versao += 1
    # Invalida contagem já conferida (se houver): força nova contagem no fechamento
    if caixa.contado_final_centavos is not None:
        caixa.contado_final_centavos = None
        caixa.versao_conferida = None
        caixa.tentativas_json = None
    session.commit()
    session.refresh(m)
    return {"id": m.id}


@router.post("/{caixa_id}/conferir")
def conferir(
    empresa_id: int,
    caixa_id: int,
    dados: ConferirIn,
    x_terminal: str = Header(..., alias="X-Terminal"),
    session: Session = Depends(get_session),
    user: Usuario = Depends(get_current_user),
):
    """Grava a contagem. Conferência cega (default): se primeira tentativa
    não bate com esperado, devolve {resultado:'recontar'} SEM nenhum valor
    (nada que vire pista do esperado). Segunda tentativa trava a contagem
    seja qual for o valor. Chave cego desligada: sempre resultado direto."""
    _verificar_empresa(empresa_id, session, user)
    terminal = _terminal(session, empresa_id, x_terminal)
    caixa = _caixa_do_terminal(session, empresa_id, caixa_id, terminal.id)
    if caixa.status != "aberto":
        raise HTTPException(409, "Este caixa já foi fechado.")

    cfg = _config(session, empresa_id)
    conta = _conta(session, caixa)
    contado = dados.contado_centavos
    tentativas_antes = len(list(caixa.tentativas_json or []))

    # Contagem conferida trava: repetir devolve mesmo resultado
    if caixa.contado_final_centavos is not None and cfg.caixa_cego:
        contado = caixa.contado_final_centavos
        dif = calculo.diferenca(contado, conta.esperado)
        return {
            "resultado": "conferido",
            "conta": _conta_dict(conta),
            "contado_centavos": contado,
            "diferenca_centavos": dif,
            "precisa_causa": calculo.diferenca_grande(dif, conta.esperado),
            "sugestao_fica_centavos": calculo.sugestao_fica(caixa.saldo_inicial_centavos, contado),
            "versao": caixa.versao,
        }

    # Grava tentativa
    tentativas = list(caixa.tentativas_json or [])
    tentativas.append(contado)
    caixa.tentativas_json = tentativas

    # Conferência cega + primeira tentativa + não bateu → recontar (sem valor)
    if calculo.precisa_recontar(contado, conta.esperado, tentativas_antes, cfg.caixa_cego):
        session.commit()
        return {"resultado": "recontar"}

    # Trava contagem e devolve resultado
    caixa.contado_final_centavos = contado
    caixa.versao_conferida = caixa.versao
    dif = calculo.diferenca(contado, conta.esperado)
    session.commit()

    return {
        "resultado": "conferido",
        "conta": _conta_dict(conta),
        "contado_centavos": contado,
        "diferenca_centavos": dif,
        "precisa_causa": calculo.diferenca_grande(dif, conta.esperado),
        "sugestao_fica_centavos": calculo.sugestao_fica(caixa.saldo_inicial_centavos, contado),
        "versao": caixa.versao,
        "tentativas": tentativas,
    }


def _conta_dict(c: calculo.Conta) -> Dict[str, int]:
    return {
        "inicial": c.inicial,
        "vendas_dinheiro": c.vendas_dinheiro,
        "colocado": c.colocado,
        "retirado": c.retirado,
        "esperado": c.esperado,
    }


@router.post("/{caixa_id}/fechar")
def fechar(
    empresa_id: int,
    caixa_id: int,
    dados: FecharIn,
    x_terminal: str = Header(..., alias="X-Terminal"),
    session: Session = Depends(get_session),
    user: Usuario = Depends(get_current_user),
):
    _verificar_empresa(empresa_id, session, user)
    terminal = _terminal(session, empresa_id, x_terminal)
    caixa = _caixa_do_terminal(session, empresa_id, caixa_id, terminal.id)

    # Idempotência: refechar devolve o mesmo resultado (se foi o mesmo usuário)
    if caixa.status == "fechado" and caixa.fechado_por == user.id:
        return _publico(caixa, com_resultado=True)
    if caixa.status != "aberto":
        raise HTTPException(409, "Este caixa já foi fechado.")

    if caixa.contado_final_centavos is None:
        raise HTTPException(422, "Conte o dinheiro antes de fechar.")
    if caixa.versao != caixa.versao_conferida:
        # Entrou venda ou movimento depois da contagem → precisa contar de novo
        caixa.contado_final_centavos = None
        caixa.versao_conferida = None
        caixa.tentativas_json = None
        session.commit()
        raise HTTPException(409, {"codigo": "MUDOU", "mensagem": "Entrou uma venda depois da contagem. Conte de novo."})

    contado = caixa.contado_final_centavos
    if dados.fica_centavos > contado:
        raise HTTPException(422, "Não dá para deixar mais do que tem na gaveta.")
    conta = _conta(session, caixa)
    dif = calculo.diferenca(contado, conta.esperado)
    if calculo.diferenca_grande(dif, conta.esperado) and not dados.causa:
        raise HTTPException(422, "Escolha o que pode ter acontecido.")

    caixa.status = "fechado"
    caixa.fechado_por = user.id
    caixa.fechado_em = _agora_utc()
    caixa.contado_centavos = contado
    caixa.esperado_centavos = conta.esperado
    caixa.diferenca_centavos = dif
    caixa.fica_centavos = dados.fica_centavos
    caixa.causa = dados.causa
    caixa.totais_json = _resumo_formas_caixa(session, caixa)
    caixa.versao += 1
    session.commit()
    return _publico(caixa, com_resultado=True)


@router.post("/{caixa_id}/reabrir")
def reabrir(
    empresa_id: int,
    caixa_id: int,
    dados: ReabrirIn,
    x_terminal: str = Header(..., alias="X-Terminal"),
    session: Session = Depends(get_session),
    user: Usuario = Depends(get_current_user),
):
    """V1 sem senha supervisor (único usuário = dona). Valida só:
    - caixa fechado
    - <= REABRIR_DIAS depois do fechamento
    - nenhum caixa aberto depois nesse terminal
    """
    _verificar_empresa(empresa_id, session, user)
    terminal = _terminal(session, empresa_id, x_terminal)
    caixa = _caixa_do_terminal(session, empresa_id, caixa_id, terminal.id)

    if caixa.status != "fechado":
        raise HTTPException(409, "Este caixa não está fechado.")
    if _agora_utc() - caixa.fechado_em > timedelta(days=REABRIR_DIAS):
        raise HTTPException(409, f"Só dá para reabrir até {REABRIR_DIAS} dias depois do fechamento.")

    depois = session.exec(
        select(PdvCaixa).where(
            PdvCaixa.empresa_id == empresa_id,
            PdvCaixa.terminal_id == terminal.id,
            PdvCaixa.aberto_em > caixa.fechado_em,
        )
    ).first()
    if depois:
        raise HTTPException(409, "Já foi aberto outro caixa depois deste.")

    caixa.status = "aberto"
    caixa.reaberturas += 1
    caixa.tentativas_json = None
    caixa.vias_impressas = 0  # próximo fechamento sai como 1ª via
    caixa.contado_final_centavos = None
    caixa.versao_conferida = None
    caixa.fechado_por = None
    caixa.fechado_em = None
    caixa.contado_centavos = None
    caixa.esperado_centavos = None
    caixa.diferenca_centavos = None
    caixa.fica_centavos = None
    caixa.versao += 1
    session.commit()
    return _publico(caixa, com_resultado=False)


# ============================================================================
# Rotas — histórico (Vendas | Caixas) + detalhe + comprovante
# ============================================================================

@router.get("/historico")
def historico(
    empresa_id: int,
    de: date,
    ate: date,
    forma: Optional[Literal["pix", "dinheiro", "cartao", "outros"]] = None,
    terminal_id: Optional[int] = None,
    pagina: int = Query(1, ge=1),
    session: Session = Depends(get_session),
    user: Usuario = Depends(get_current_user),
):
    _verificar_empresa(empresa_id, session, user)
    cfg = _config(session, empresa_id)
    if not cfg.caixa_ativo:
        return {"modo": "resumo"}
    if ate < de or (ate - de).days > 92:
        raise HTTPException(422, "Escolha um período de até 3 meses.")

    hoje = _agora_loja().date()
    no_periodo = (PdvCaixa.data_referencia >= de) & (PdvCaixa.data_referencia <= ate)
    stmt = select(PdvCaixa).where(PdvCaixa.empresa_id == empresa_id, no_periodo)
    if ate >= hoje:
        stmt = select(PdvCaixa).where(
            PdvCaixa.empresa_id == empresa_id,
            no_periodo | (PdvCaixa.status == "aberto"),
        )
    if terminal_id is not None:
        stmt = stmt.where(PdvCaixa.terminal_id == terminal_id)

    caixas = session.exec(stmt.order_by(PdvCaixa.data_referencia.desc(), PdvCaixa.numero.desc())).all()

    linhas: List[Dict[str, Any]] = []
    for c in caixas:
        if c.status == "fechado":
            formas = c.totais_json or {"pix": 0, "dinheiro": 0, "cartao": 0, "outros": 0}
        else:
            formas = _resumo_formas_caixa(session, c)
        resultado = (
            {"diferenca_centavos": c.diferenca_centavos} if c.status == "fechado" else None
        )
        linhas.append({
            "id": c.id,
            "numero": c.numero,
            "terminal_id": c.terminal_id,
            "dia": c.data_referencia.isoformat() if c.data_referencia else None,
            "aberto_em": c.aberto_em.isoformat() + "Z" if c.aberto_em else None,
            "fechado_em": c.fechado_em.isoformat() + "Z" if c.fechado_em else None,
            "status": c.status,
            "reaberturas": c.reaberturas,
            "abriu": c.aberto_por,
            "fechou": c.fechado_por,
            "formas": formas,
            "resultado": resultado,
        })

    if forma:
        linhas = [l for l in linhas if (l["formas"] or {}).get(forma, 0) > 0]

    FORMAS = ("pix", "dinheiro", "cartao", "outros")
    resumo = {k: sum((l["formas"] or {}).get(k, 0) for l in linhas) for k in FORMAS}
    resumo["total"] = sum(resumo[k] for k in FORMAS)
    difs = [l["resultado"]["diferenca_centavos"] for l in linhas if l["resultado"]]
    resumo["sobras_faltas"] = {
        "soma": sum(difs),
        "caixas_com_diferenca": sum(1 for d in difs if d),
    }

    POR_PAGINA = 50
    inicio = (pagina - 1) * POR_PAGINA
    return {
        "resumo": resumo,
        "itens": linhas[inicio:inicio + POR_PAGINA],
        "pagina": pagina,
        "total": len(linhas),
    }


@router.get("/{caixa_id}/detalhe")
def detalhe(
    empresa_id: int,
    caixa_id: int,
    session: Session = Depends(get_session),
    user: Usuario = Depends(get_current_user),
):
    _verificar_empresa(empresa_id, session, user)
    c = _caixa_da_empresa(session, empresa_id, caixa_id)

    movs = session.exec(
        select(PdvCaixaMov).where(PdvCaixaMov.caixa_id == c.id).order_by(PdvCaixaMov.id)
    ).all()
    movimentos_out = [
        {
            "id": m.id,
            "uuid": m.uuid,
            "criado_em": m.criado_em.isoformat() + "Z" if m.criado_em else None,
            "tipo": m.tipo,
            "valor_centavos": m.valor_centavos,
            "motivo": m.motivo,
            "usuario_id": m.usuario_id,
        }
        for m in movs
    ]

    if c.status == "fechado":
        formas = c.totais_json or {}
        conta = {
            "esperado": c.esperado_centavos,
            "contado": c.contado_centavos,
            "fica": c.fica_centavos,
            "tentativas": c.tentativas_json,
            "causa": c.causa,
        }
    else:
        formas = _resumo_formas_caixa(session, c)
        conta = None

    out = {
        "id": c.id,
        "numero": c.numero,
        "terminal_id": c.terminal_id,
        "dia": c.data_referencia.isoformat() if c.data_referencia else None,
        "aberto_em": c.aberto_em.isoformat() + "Z" if c.aberto_em else None,
        "fechado_em": c.fechado_em.isoformat() + "Z" if c.fechado_em else None,
        "status": c.status,
        "reaberturas": c.reaberturas,
        "abriu": c.aberto_por,
        "fechou": c.fechado_por,
        "saldo_inicial_centavos": c.saldo_inicial_centavos,
        "vias_impressas": c.vias_impressas,
        "formas": formas,
        "movimentos": movimentos_out,
        "conta": conta,
        "resultado": {"diferenca_centavos": c.diferenca_centavos} if c.status == "fechado" else None,
    }
    return out


@router.post("/{caixa_id}/comprovante")
def comprovante(
    empresa_id: int,
    caixa_id: int,
    largura: Literal[58, 80] = 80,
    session: Session = Depends(get_session),
    user: Usuario = Depends(get_current_user),
):
    """Imprimir ou reimprimir o fechamento. 1ª via sem marca, 2ª+ com 'Nª via'."""
    _verificar_empresa(empresa_id, session, user)
    c = _caixa_da_empresa(session, empresa_id, caixa_id)
    if c.status != "fechado":
        raise HTTPException(409, "O comprovante sai depois do fechamento.")

    c.vias_impressas += 1
    session.commit()

    # Nomes de quem abriu/fechou (primeiro nome só, LGPD)
    def _primeiro_nome(uid: Optional[int]) -> Optional[str]:
        if not uid:
            return None
        u = session.get(Usuario, uid)
        if not u:
            return None
        return (u.nome or "").split(" ")[0] or None

    terminal = session.get(PdvTerminal, c.terminal_id)
    return {
        "via": c.vias_impressas,
        "selo": f"{c.vias_impressas}ª via" if c.vias_impressas > 1 else None,
        "largura": largura,
        "colunas": 32 if largura == 58 else 48,
        "caixa": c.numero,
        "terminal": terminal.nome if terminal else None,
        "abriu": _primeiro_nome(c.aberto_por),
        "fechou": _primeiro_nome(c.fechado_por),
        "aberto_em": c.aberto_em.isoformat() + "Z" if c.aberto_em else None,
        "fechado_em": c.fechado_em.isoformat() + "Z" if c.fechado_em else None,
        "reaberturas": c.reaberturas,
        "saldo_inicial": c.saldo_inicial_centavos,
        "esperado": c.esperado_centavos,
        "contado": c.contado_centavos,
        "diferenca": c.diferenca_centavos,
        "fica": c.fica_centavos,
        "formas": c.totais_json or {},
    }


# ============================================================================
# Rotas — config (feature flag) + cadastro de terminal
# ============================================================================

@router.get("/config")
def config_get(
    empresa_id: int,
    session: Session = Depends(get_session),
    user: Usuario = Depends(get_current_user),
):
    _verificar_empresa(empresa_id, session, user)
    cfg = _config(session, empresa_id)
    terminais = session.exec(
        select(PdvTerminal).where(PdvTerminal.empresa_id == empresa_id, PdvTerminal.ativo == True)  # noqa: E712
    ).all()
    return {
        "caixa_ativo": cfg.caixa_ativo,
        "terminais": [
            {
                "id": t.id,
                "uuid": t.uuid,
                "nome": t.nome,
                "ultimo_acesso": t.ultimo_acesso.isoformat() + "Z" if t.ultimo_acesso else None,
            }
            for t in terminais
        ],
    }


@router.put("/config")
def config_put(
    empresa_id: int,
    dados: ConfigIn,
    session: Session = Depends(get_session),
    user: Usuario = Depends(get_current_user),
):
    _verificar_empresa(empresa_id, session, user)
    cfg = session.get(PdvConfig, empresa_id)
    if cfg is None:
        cfg = PdvConfig(
            empresa_id=empresa_id,
            caixa_ativo=dados.caixa_ativo,
            caixa_cego=dados.caixa_cego,
            atualizado_por=user.id,
        )
        session.add(cfg)
    else:
        cfg.caixa_ativo = dados.caixa_ativo
        cfg.caixa_cego = dados.caixa_cego
        cfg.atualizado_por = user.id
        cfg.atualizado_em = _agora_utc()
    session.commit()
    return {"caixa_ativo": cfg.caixa_ativo, "caixa_cego": cfg.caixa_cego}


@router.post("/terminais", status_code=201)
def terminal_post(
    empresa_id: int,
    dados: TerminalIn,
    session: Session = Depends(get_session),
    user: Usuario = Depends(get_current_user),
):
    """Cadastra um computador novo pra essa empresa. Idempotente: UUID repetido
    atualiza o nome (dono renomeou)."""
    _verificar_empresa(empresa_id, session, user)
    ja = session.exec(
        select(PdvTerminal).where(
            PdvTerminal.empresa_id == empresa_id,
            PdvTerminal.uuid == str(dados.uuid),
        )
    ).first()
    if ja:
        ja.nome = dados.nome.strip()
        ja.ativo = True
        session.commit()
        session.refresh(ja)
        return {"id": ja.id, "uuid": ja.uuid, "nome": ja.nome}

    t = PdvTerminal(
        empresa_id=empresa_id,
        uuid=str(dados.uuid),
        nome=dados.nome.strip(),
        ativo=True,
    )
    session.add(t)
    session.commit()
    session.refresh(t)
    return {"id": t.id, "uuid": t.uuid, "nome": t.nome}
