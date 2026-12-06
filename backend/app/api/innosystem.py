"""
Router de integração com o InnoSystem (módulo Etiquetas).

Fluxo SSO (InnoFiscal → InnoSystem):
1. Frontend do InnoFiscal chama POST /innosystem/sso-link (autenticado).
2. Aqui, server-to-server, chamamos POST {innosystem_api}/api/sso/ticket com
   header X-SSO-Token = token do usuário salvo no perfil.
3. Recebemos um ticket de 60s. Montamos a URL:
   {innosystem_web}/sso?ticket={ticket}
4. Devolvemos essa URL e o frontend abre em nova aba.

O sso_token nunca vai pro browser. Só trafega entre backends.
"""
import logging

import httpx
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlmodel import Session

from app.api.auth import get_current_user
from app.core.config import settings
from app.models.database import get_session
from app.models.usuario import Usuario


logger = logging.getLogger("innosystem")

router = APIRouter(prefix="/innosystem", tags=["InnoSystem SSO"])


class SsoLinkResponse(BaseModel):
    url: str
    expires_in: int


@router.post("/sso-link", response_model=SsoLinkResponse)
async def gerar_sso_link(
    current_user: Usuario = Depends(get_current_user),
    _session: Session = Depends(get_session),
):
    """
    Gera uma URL de SSO pro InnoSystem (Etiquetas) usando o token que o usuário
    salvou no perfil.

    Erros:
    - 400 se o usuário não configurou o token SSO ainda.
    - 401 se o token foi recusado pelo InnoSystem (inválido/cliente inativo/licença).
    - 502 se o InnoSystem estiver fora do ar ou lento demais.
    """
    sso_token = current_user.innosystem_sso_token
    if not sso_token:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Configure o token SSO do InnoSystem no seu perfil antes de abrir o módulo Etiquetas.",
        )

    url = f"{settings.innosystem_api_base_url.rstrip('/')}/api/sso/ticket"

    # Headers:
    # - X-SSO-Token: autentica o cliente no InnoSystem.
    # - X-Innofiscal-Api-Key: opcional, mas quando enviado o InnoSystem guarda
    #   no usuário dono do sso_token e usa pra chamar a API do InnoFiscal
    #   (ex: listar produtos pra impressão de etiqueta). Nunca entra em cache
    #   nem trafega via browser — só server-to-server neste ponto.
    headers = {"X-SSO-Token": sso_token}
    if current_user.token_integracao:
        headers["X-Innofiscal-Api-Key"] = current_user.token_integracao

    try:
        async with httpx.AsyncClient(timeout=settings.innosystem_sso_timeout_seconds) as client:
            resp = await client.post(url, headers=headers)
    except httpx.TimeoutException:
        logger.warning("[innosystem] /sso/ticket timeout usuario_id=%s", current_user.id)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="O InnoSystem demorou pra responder. Tente novamente em instantes.",
        )
    except httpx.HTTPError as exc:
        logger.warning("[innosystem] /sso/ticket erro de rede usuario_id=%s err=%s",
                       current_user.id, exc.__class__.__name__)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Não foi possível contatar o InnoSystem agora.",
        )

    if resp.status_code == 401:
        # Token inválido, cliente inativo ou licença vencida — mesma resposta
        # genérica pro usuário (pra não vazar qual dos três é).
        logger.info("[innosystem] /sso/ticket 401 usuario_id=%s", current_user.id)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token SSO do InnoSystem inválido ou conta sem acesso. Verifique o token no perfil.",
        )

    if resp.status_code == 429:
        logger.info("[innosystem] /sso/ticket 429 usuario_id=%s", current_user.id)
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Muitas tentativas de SSO. Aguarde alguns segundos.",
        )

    if resp.status_code >= 500:
        logger.warning("[innosystem] /sso/ticket %s usuario_id=%s",
                       resp.status_code, current_user.id)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="O InnoSystem retornou erro. Tente novamente em instantes.",
        )

    if resp.status_code != 200:
        logger.warning("[innosystem] /sso/ticket inesperado %s usuario_id=%s",
                       resp.status_code, current_user.id)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Resposta inesperada do InnoSystem.",
        )

    try:
        data = resp.json()
        ticket = data["ticket"]
        expires_in = int(data.get("expires_in", 60))
    except (ValueError, KeyError, TypeError):
        logger.warning("[innosystem] /sso/ticket payload inválido usuario_id=%s", current_user.id)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Resposta inválida do InnoSystem.",
        )

    final_url = f"{settings.innosystem_web_base_url.rstrip('/')}/sso?ticket={ticket}"
    logger.info("[innosystem] /sso-link ok usuario_id=%s", current_user.id)

    return SsoLinkResponse(url=final_url, expires_in=expires_in)
