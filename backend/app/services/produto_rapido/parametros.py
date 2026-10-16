"""Parâmetros do código de produto por empresa."""
import re
from sqlmodel import Session
from app.models.produto import ParametrosProduto


def _get_ou_criar(empresa_id: int, session: Session) -> ParametrosProduto:
    p = session.get(ParametrosProduto, empresa_id)
    if p is None:
        p = ParametrosProduto(empresa_id=empresa_id)
        session.add(p)
        session.commit()
        session.refresh(p)
    return p


def obter_parametros(empresa_id: int, session: Session) -> dict:
    p = _get_ou_criar(empresa_id, session)
    return {"minimo": p.minimo, "maximo": p.maximo, "tipo": p.tipo, "proximo_seq": p.proximo_seq}


def salvar_parametros(empresa_id: int, minimo: int, maximo: int, tipo: str, session: Session) -> dict:
    if not (1 <= minimo <= maximo <= 20):
        raise ValueError("Tamanho inválido: mínimo 1, máximo 20, minimo ≤ maximo.")
    if tipo not in ("numerico", "alfanumerico"):
        raise ValueError("Tipo deve ser 'numerico' ou 'alfanumerico'.")
    p = _get_ou_criar(empresa_id, session)
    p.minimo = minimo
    p.maximo = maximo
    p.tipo = tipo
    session.add(p)
    session.commit()
    session.refresh(p)
    return {"minimo": p.minimo, "maximo": p.maximo, "tipo": p.tipo, "proximo_seq": p.proximo_seq}


def normalizar_codigo(codigo: str, tipo: str, maximo: int) -> str:
    s = (codigo or "").upper()
    import unicodedata
    s = "".join(c for c in unicodedata.normalize("NFKD", s) if not unicodedata.combining(c))
    if tipo == "numerico":
        s = re.sub(r"\D", "", s)
    else:
        s = re.sub(r"[^A-Z0-9]", "", s)
    return s[:maximo]


def proximo_codigo(empresa_id: int, session: Session) -> str:
    """Sugere o próximo código pelo contador da empresa (com zeros à esquerda)."""
    p = _get_ou_criar(empresa_id, session)
    seq = str(p.proximo_seq).zfill(p.minimo)
    if len(seq) > p.maximo:
        return ""
    return seq


def incrementar_seq(empresa_id: int, session: Session) -> None:
    p = _get_ou_criar(empresa_id, session)
    p.proximo_seq += 1
    session.add(p)
    session.commit()
