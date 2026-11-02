"""PDV InnoFiscal — endpoint que grava rascunho a partir da tela de caixa.

A tela /pdv (operador logado via JWT) manda a venda pra cá. O endpoint faz o
mesmo que POST /integracao/receber-venda (grava Nota status="rascunho" com o
json_venda no shape canônico ReceberVendaPayload), mas:

- autentica via get_current_user (JWT), não X-API-Key
- recebe `empresa_id` no path (o operador já escolheu empresa na topbar do PDV)
  e grava `nota.empresa_id` direto, pulando o passo de "escolher empresa" que
  o fluxo InnoSystem→/emitir faz
- reusa `_verificar_pendencia_fila_fiscal` pra manter a trava de fila
- redireciona pra /emitir?rascunho={id}&empresa_id={id} depois (feito no front)
"""
from __future__ import annotations

from fastapi import APIRouter, Body, Depends, HTTPException
from sqlmodel import Session, select

from app.api.auth import get_current_user
from app.api.integracao import _verificar_pendencia_fila_fiscal
from app.models.database import get_session
from app.models.empresa import Empresa
from app.models.nota import Nota
from app.models.usuario import Usuario
from app.schemas.nota import NotaResponse, ReceberVendaPayload

router = APIRouter(prefix="/empresas/{empresa_id}/pdv", tags=["PDV"])


def _verificar_empresa(empresa_id: int, session: Session, user: Usuario) -> Empresa:
    empresa = session.get(Empresa, empresa_id)
    if not empresa or (empresa.usuario_id != user.id and not user.is_admin):
        raise HTTPException(status_code=404, detail="Empresa não encontrada.")
    if empresa.deletada_em is not None:
        raise HTTPException(status_code=410, detail="Empresa deletada.")
    if empresa.bloqueada:
        raise HTTPException(status_code=403, detail="Empresa bloqueada.")
    if not empresa.modulo_pdv:
        raise HTTPException(status_code=403, detail="Módulo PDV não liberado para esta empresa.")
    return empresa


@router.post("/vendas", response_model=NotaResponse, status_code=201)
def criar_venda_pdv(
    empresa_id: int,
    payload: ReceberVendaPayload = Body(...),
    session: Session = Depends(get_session),
    user: Usuario = Depends(get_current_user),
):
    """Grava a venda do PDV como rascunho e devolve o `NotaResponse` pra
    o front redirecionar o operador pra /emitir?rascunho={id}&empresa_id={id}.
    """
    _verificar_empresa(empresa_id, session, user)
    _verificar_pendencia_fila_fiscal(user, session)

    # Mesma regra de totalização do /integracao/receber-venda: unit é LÍQUIDO,
    # desconto é decorativo. Total = Σ(qty × unit). Ver integracao.py:424-427.
    valor_total = sum(item.quantidade * item.valor_unitario for item in payload.itens)

    nota = Nota(
        usuario_id=user.id,
        empresa_id=empresa_id,  # PDV já sabe a empresa — grava direto, pula o passo da /emitir
        status="rascunho",
        json_venda=payload.model_dump_json(),
        valor_total=valor_total,
        modelo="65",  # Default PDV = NFC-e; operador pode trocar pra 55 na /emitir
        numero_venda=payload.numero_pedido_externo,
    )

    session.add(nota)
    session.commit()
    session.refresh(nota)
    return nota
