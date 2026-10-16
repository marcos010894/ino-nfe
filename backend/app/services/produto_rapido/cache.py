"""Cache de 24 h para consultas de EAN (tabela catalogo_gtin)."""
from datetime import datetime, timedelta
from typing import Optional
from sqlmodel import Session
from app.models.produto import CatalogoGtin

_TTL = timedelta(hours=24)


def buscar_cache(gtin: str, session: Session) -> Optional[dict]:
    row = session.get(CatalogoGtin, gtin)
    if row is None:
        return None
    if datetime.utcnow() - row.atualizado_em > _TTL:
        return None
    return {
        "nome": row.nome,
        "ncm": row.ncm,
        "cest": row.cest,
        "marca": row.marca,
        "fonte": row.fonte,
    }


def salvar_cache(gtin: str, nome: str, ncm: Optional[str], fonte: str,
                 session: Session, cest: Optional[str] = None,
                 marca: Optional[str] = None) -> None:
    row = session.get(CatalogoGtin, gtin)
    agora = datetime.utcnow()
    if row:
        row.nome = nome
        row.ncm = ncm
        row.cest = cest
        row.marca = marca
        row.fonte = fonte
        row.vezes_usado += 1
        row.atualizado_em = agora
    else:
        row = CatalogoGtin(
            gtin=gtin, nome=nome, ncm=ncm, cest=cest,
            marca=marca, fonte=fonte, atualizado_em=agora,
        )
    session.add(row)
    session.commit()
