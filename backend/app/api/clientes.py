"""CRUD de Clientes (destinatários).

Rotas sob /empresas/{empresa_id}/clientes — scope por dono da empresa.
Admin passa pelo mesmo guard que empresas.py (admin pode acessar tudo).

Telefones e e-mails ficam serializados como JSON no banco (TEXT); a camada da
rota faz list ↔ string. Validação de CPF/CNPJ via app.core.validators.
"""
from __future__ import annotations

import json
from typing import List, Optional
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlmodel import Session, select, or_

from app.models.database import get_session
from app.models.empresa import Empresa
from app.models.cliente import Cliente
from app.models.usuario import Usuario
from app.schemas.cliente import (
    ClienteCreate,
    ClienteUpdate,
    ClienteResponse,
    ClienteStatusPatch,
    ContatoTelefone,
    ContatoEmail,
)
from app.api.auth import get_current_user
from app.core.validators import validar_documento

router = APIRouter(prefix="/empresas/{empresa_id}/clientes", tags=["Clientes"])


# ---------- helpers ----------

def _digits_only(valor: Optional[str]) -> str:
    if not valor:
        return ""
    return "".join(ch for ch in valor if ch.isdigit())


def _normalizar_documento(valor: Optional[str]) -> str:
    """CPF: só dígitos (11). CNPJ: alfanum maiúsculo [A-Z0-9] (até 14, NT 2026.004).

    Decide pela presença de letras no valor estripado — se tem qualquer letra,
    assume CNPJ alfa. CPF nunca tem letras, então nada quebra.
    """
    if not valor:
        return ""
    import re as _re
    alfanum = _re.sub(r"[^0-9A-Z]", "", valor.upper())
    if any(ch.isalpha() for ch in alfanum):
        return alfanum
    return "".join(ch for ch in valor if ch.isdigit())


def _check_empresa(empresa_id: int, current_user: Usuario, session: Session) -> Empresa:
    """Guard padrão: dono da empresa ou admin, e módulo liberado."""
    empresa = session.get(Empresa, empresa_id)
    if not empresa:
        raise HTTPException(status_code=404, detail="Empresa não encontrada")
    if empresa.usuario_id != current_user.id and not current_user.is_admin:
        raise HTTPException(status_code=403, detail="Sem acesso a esta empresa")
    if not empresa.modulo_clientes:
        raise HTTPException(status_code=403, detail="Módulo Clientes não liberado para esta empresa")
    return empresa


def _parse_contatos_tel(raw: Optional[str]) -> List[ContatoTelefone]:
    if not raw:
        return []
    try:
        data = json.loads(raw)
        return [ContatoTelefone(**item) for item in data if isinstance(item, dict)]
    except (json.JSONDecodeError, TypeError, ValueError):
        return []


def _parse_contatos_email(raw: Optional[str]) -> List[ContatoEmail]:
    if not raw:
        return []
    try:
        data = json.loads(raw)
        return [ContatoEmail(**item) for item in data if isinstance(item, dict)]
    except (json.JSONDecodeError, TypeError, ValueError):
        return []


def _to_response(c: Cliente) -> ClienteResponse:
    return ClienteResponse(
        id=c.id,
        empresa_id=c.empresa_id,
        tipo_pessoa=c.tipo_pessoa,
        documento=c.documento,
        nome=c.nome,
        nome_fantasia=c.nome_fantasia,
        tipo_cliente=c.tipo_cliente,
        indicador_ie=c.indicador_ie,
        inscricao_estadual=c.inscricao_estadual,
        inscricao_municipal=c.inscricao_municipal,
        situacao=c.situacao,
        cep=c.cep,
        logradouro=c.logradouro,
        numero=c.numero,
        complemento=c.complemento,
        bairro=c.bairro,
        cidade=c.cidade,
        uf=c.uf,
        codigo_municipio=c.codigo_municipio,
        telefones=_parse_contatos_tel(c.telefones),
        emails=_parse_contatos_email(c.emails),
        observacoes=c.observacoes,
        criado_em=c.criado_em,
        atualizado_em=c.atualizado_em,
    )


def _validar_e_normalizar(payload: ClienteCreate) -> dict:
    """Aplica regras de domínio ao payload e devolve dict pronto pra ORM.

    - documento só dígitos; valida DV via core.validators
    - tipo_pessoa coerente com tamanho do documento
    - PF trava em consumidor_final + não contribuinte
    - só 1 telefone/e-mail marcado como principal (se houver 0, promove o 1º)
    """
    doc = _normalizar_documento(payload.documento)
    if len(doc) not in (11, 14):
        raise HTTPException(status_code=400, detail="Documento precisa ter 11 (CPF) ou 14 (CNPJ) posições")
    if not validar_documento(doc):
        raise HTTPException(status_code=400, detail="CPF/CNPJ inválido (dígitos verificadores)")

    tipo_pessoa = "pf" if len(doc) == 11 else "pj"

    tipo_cliente = payload.tipo_cliente or "consumidor_final"
    indicador_ie = payload.indicador_ie or "nao_contribuinte"
    if tipo_pessoa == "pf":
        tipo_cliente = "consumidor_final"
        indicador_ie = "nao_contribuinte"
    if tipo_cliente not in ("consumidor_final", "revenda"):
        raise HTTPException(status_code=400, detail="tipo_cliente inválido")
    if indicador_ie not in (
        "nao_contribuinte",
        "nao_contribuinte_com_ie",
        "contribuinte",
        "contribuinte_isento",
    ):
        raise HTTPException(status_code=400, detail="indicador_ie inválido")

    situacao = payload.situacao or "ativo"
    if situacao not in ("ativo", "inativo"):
        raise HTTPException(status_code=400, detail="situação inválida")

    nome = (payload.nome or "").strip()
    if not nome:
        raise HTTPException(status_code=400, detail="Nome obrigatório")

    telefones = _normalizar_lista([t.dict() for t in (payload.telefones or [])], "numero")
    emails = _normalizar_lista([e.dict() for e in (payload.emails or [])], "email")

    return {
        "tipo_pessoa": tipo_pessoa,
        "documento": doc,
        "nome": nome,
        "nome_fantasia": (payload.nome_fantasia or None),
        "tipo_cliente": tipo_cliente,
        "indicador_ie": indicador_ie,
        "inscricao_estadual": (payload.inscricao_estadual or None),
        "inscricao_municipal": (payload.inscricao_municipal or None),
        "situacao": situacao,
        "cep": (_digits_only(payload.cep) or None),
        "logradouro": payload.logradouro or None,
        "numero": payload.numero or None,
        "complemento": payload.complemento or None,
        "bairro": payload.bairro or None,
        "cidade": payload.cidade or None,
        "uf": (payload.uf or None),
        "codigo_municipio": payload.codigo_municipio or None,
        "telefones": json.dumps(telefones) if telefones else None,
        "emails": json.dumps(emails) if emails else None,
        "observacoes": payload.observacoes or None,
    }


def _normalizar_lista(items: list, chave_valor: str) -> list:
    """Remove vazios, deduplica, garante exatamente 1 principal (promove 1º se nenhum)."""
    limpo = []
    vistos = set()
    for item in items:
        val = (item.get(chave_valor) or "").strip()
        if not val or val in vistos:
            continue
        vistos.add(val)
        limpo.append({chave_valor: val, "principal": bool(item.get("principal"))})
    principais = [i for i in limpo if i["principal"]]
    if len(principais) > 1:
        # Mantém só o primeiro marcado
        achou = False
        for i in limpo:
            if i["principal"] and not achou:
                achou = True
            else:
                i["principal"] = False
    elif len(principais) == 0 and limpo:
        limpo[0]["principal"] = True
    return limpo


# ---------- rotas ----------

@router.get("", response_model=List[ClienteResponse])
def listar_clientes(
    empresa_id: int,
    q: Optional[str] = Query(default=None, description="busca em nome / documento"),
    documento: Optional[str] = Query(default=None, description="filtro exato por documento (dedup)"),
    situacao: Optional[str] = Query(default=None),
    tipo_pessoa: Optional[str] = Query(default=None),
    sort: str = Query(default="nome", pattern="^(nome|documento|criado_em|situacao)$"),
    order: str = Query(default="asc", pattern="^(asc|desc)$"),
    session: Session = Depends(get_session),
    current_user: Usuario = Depends(get_current_user),
):
    _check_empresa(empresa_id, current_user, session)
    stmt = select(Cliente).where(Cliente.empresa_id == empresa_id)

    if documento:
        stmt = stmt.where(Cliente.documento == _normalizar_documento(documento))

    if q:
        termo = f"%{q.strip()}%"
        termo_doc = f"%{_normalizar_documento(q)}%" if _normalizar_documento(q) else termo
        stmt = stmt.where(or_(Cliente.nome.ilike(termo), Cliente.documento.like(termo_doc)))

    if situacao in ("ativo", "inativo"):
        stmt = stmt.where(Cliente.situacao == situacao)
    if tipo_pessoa in ("pf", "pj"):
        stmt = stmt.where(Cliente.tipo_pessoa == tipo_pessoa)

    col = getattr(Cliente, sort)
    stmt = stmt.order_by(col.desc() if order == "desc" else col.asc())

    clientes = session.exec(stmt).all()
    return [_to_response(c) for c in clientes]


@router.post("", response_model=ClienteResponse, status_code=201)
def criar_cliente(
    empresa_id: int,
    payload: ClienteCreate,
    session: Session = Depends(get_session),
    current_user: Usuario = Depends(get_current_user),
):
    _check_empresa(empresa_id, current_user, session)
    dados = _validar_e_normalizar(payload)

    # Dedup
    existe = session.exec(
        select(Cliente).where(
            Cliente.empresa_id == empresa_id,
            Cliente.documento == dados["documento"],
        )
    ).first()
    if existe:
        raise HTTPException(
            status_code=400,
            detail={
                "mensagem": "Cliente com esse CPF/CNPJ já cadastrado nessa empresa.",
                "cliente_id": existe.id,
                "nome": existe.nome,
            },
        )

    cliente = Cliente(empresa_id=empresa_id, **dados)
    session.add(cliente)
    session.commit()
    session.refresh(cliente)
    return _to_response(cliente)


@router.get("/{cliente_id}", response_model=ClienteResponse)
def obter_cliente(
    empresa_id: int,
    cliente_id: int,
    session: Session = Depends(get_session),
    current_user: Usuario = Depends(get_current_user),
):
    _check_empresa(empresa_id, current_user, session)
    cliente = session.get(Cliente, cliente_id)
    if not cliente or cliente.empresa_id != empresa_id:
        raise HTTPException(status_code=404, detail="Cliente não encontrado")
    return _to_response(cliente)


@router.put("/{cliente_id}", response_model=ClienteResponse)
def atualizar_cliente(
    empresa_id: int,
    cliente_id: int,
    payload: ClienteUpdate,
    session: Session = Depends(get_session),
    current_user: Usuario = Depends(get_current_user),
):
    _check_empresa(empresa_id, current_user, session)
    cliente = session.get(Cliente, cliente_id)
    if not cliente or cliente.empresa_id != empresa_id:
        raise HTTPException(status_code=404, detail="Cliente não encontrado")

    dados = _validar_e_normalizar(payload)

    # Se o documento mudou, checar dedup
    if dados["documento"] != cliente.documento:
        existe = session.exec(
            select(Cliente).where(
                Cliente.empresa_id == empresa_id,
                Cliente.documento == dados["documento"],
                Cliente.id != cliente.id,
            )
        ).first()
        if existe:
            raise HTTPException(
                status_code=400,
                detail={
                    "mensagem": "Outro cliente dessa empresa já usa esse CPF/CNPJ.",
                    "cliente_id": existe.id,
                    "nome": existe.nome,
                },
            )

    for k, v in dados.items():
        setattr(cliente, k, v)
    cliente.atualizado_em = datetime.utcnow()

    session.add(cliente)
    session.commit()
    session.refresh(cliente)
    return _to_response(cliente)


@router.patch("/{cliente_id}/status", response_model=ClienteResponse)
def alterar_status_cliente(
    empresa_id: int,
    cliente_id: int,
    payload: ClienteStatusPatch,
    session: Session = Depends(get_session),
    current_user: Usuario = Depends(get_current_user),
):
    _check_empresa(empresa_id, current_user, session)
    cliente = session.get(Cliente, cliente_id)
    if not cliente or cliente.empresa_id != empresa_id:
        raise HTTPException(status_code=404, detail="Cliente não encontrado")
    if payload.situacao not in ("ativo", "inativo"):
        raise HTTPException(status_code=400, detail="situação inválida")

    cliente.situacao = payload.situacao
    cliente.atualizado_em = datetime.utcnow()
    session.add(cliente)
    session.commit()
    session.refresh(cliente)
    return _to_response(cliente)


@router.delete("/{cliente_id}", status_code=204)
def excluir_cliente(
    empresa_id: int,
    cliente_id: int,
    session: Session = Depends(get_session),
    current_user: Usuario = Depends(get_current_user),
):
    _check_empresa(empresa_id, current_user, session)
    cliente = session.get(Cliente, cliente_id)
    if not cliente or cliente.empresa_id != empresa_id:
        raise HTTPException(status_code=404, detail="Cliente não encontrado")
    session.delete(cliente)
    session.commit()
    return None
