"""Consulta EAN em duas fontes em paralelo: catálogo InnoByte + SEFAZ (ACBr GTIN)."""
import asyncio
import logging
from typing import Optional
from sqlmodel import Session, select

from app.models.produto import CatalogoGtin
from app.services.acbr_api import ACBrAPIService

logger = logging.getLogger(__name__)

_TIMEOUT_SEFAZ = 4.0  # segundos
_TIMEOUT_CATALOGO = 1.0


async def _consultar_sefaz(gtin: str, cpf_cnpj: str, ambiente: str) -> Optional[dict]:
    """Consulta o Cadastro Centralizado de GTIN via ACBr (endpoint /gtin/{codigo})."""
    try:
        svc = ACBrAPIService()
        token = await svc._obter_token()
        headers = {"Authorization": f"Bearer {token}"}
        import httpx
        async with httpx.AsyncClient(timeout=_TIMEOUT_SEFAZ) as client:
            r = await client.get(
                f"{svc.base_url}/gtin/{gtin}",
                headers=headers,
                params={"cpf_cnpj": cpf_cnpj, "ambiente": ambiente},
            )
        if r.status_code == 200:
            data = r.json()
            # Resposta esperada: {nome, ncm, cest, ...}
            nome = data.get("xProd") or data.get("nome") or data.get("descricao")
            ncm = (data.get("NCM") or data.get("ncm") or "").replace(".", "")
            if nome:
                return {"nome": nome[:120], "ncm": ncm[:8] if ncm else None}
    except Exception as e:
        logger.debug("SEFAZ GTIN lookup error: %s", e)
    return None


def _consultar_catalogo(gtin: str, session: Session) -> Optional[dict]:
    row = session.get(CatalogoGtin, gtin)
    if row is None:
        return None
    return {"nome": row.nome, "ncm": row.ncm, "fonte": row.fonte}


async def consultar_ean(
    gtin: str,
    session: Session,
    cpf_cnpj: str,
    ambiente: str,
) -> dict:
    """
    Consulta catálogo (rápido) e SEFAZ (lento) em paralelo.
    Retorna {campos:{nome, ncm}, origens:{campo: fonte}, ja_cadastrado: bool}.
    """
    # Catálogo é síncrono — roda diretamente
    catalogo = _consultar_catalogo(gtin, session)

    # SEFAZ é async — corre em paralelo
    sefaz_task = asyncio.create_task(_consultar_sefaz(gtin, cpf_cnpj, ambiente))
    sefaz = await asyncio.wait_for(sefaz_task, timeout=_TIMEOUT_SEFAZ + 0.5) if True else None

    campos: dict = {}
    origens: dict = {}

    # SEFAZ tem prioridade sobre catálogo
    if sefaz:
        if sefaz.get("nome"):
            campos["nome"] = sefaz["nome"]
            origens["nome"] = "sefaz"
        if sefaz.get("ncm"):
            campos["ncm"] = sefaz["ncm"]
            origens["ncm"] = "sefaz"

    if catalogo:
        if "nome" not in campos and catalogo.get("nome"):
            campos["nome"] = catalogo["nome"]
            origens["nome"] = "catalogo"
        if "ncm" not in campos and catalogo.get("ncm"):
            campos["ncm"] = catalogo["ncm"]
            origens["ncm"] = "catalogo"

    return {"campos": campos, "origens": origens}
