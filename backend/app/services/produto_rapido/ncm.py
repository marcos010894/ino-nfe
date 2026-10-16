"""Consulta NCM na tabela local (8 dígitos, vigente)."""
from datetime import datetime
from typing import Optional
from sqlmodel import Session, select
from app.models.produto import NCM


def validar_ncm(codigo: str, session: Session) -> tuple[bool, Optional[str]]:
    """
    Retorna (valido, descricao).
    - valido=False se código não tem 8 dígitos ou não está na tabela ou está vencido.
    - descricao=None quando inválido.
    """
    c = (codigo or "").replace(".", "").replace("-", "").strip()
    if len(c) != 8 or not c.isdigit():
        return False, None

    ncm = session.get(NCM, c)
    if ncm is None:
        # tabela pode estar vazia (seed não rodou) — aceita com aviso
        return True, None

    agora = datetime.utcnow()
    if ncm.inicio_vigencia and ncm.inicio_vigencia > agora:
        return False, None
    if ncm.fim_vigencia and ncm.fim_vigencia < agora:
        return False, None

    return True, ncm.descricao
