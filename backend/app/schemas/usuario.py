from pydantic import BaseModel, EmailStr
from typing import Optional
class UsuarioCreate(BaseModel):
    nome: str
    email: EmailStr
    senha: str
    cpf: str
    telefone: str

class UsuarioLogin(BaseModel):
    email: EmailStr
    senha: str

class UsuarioResponse(BaseModel):
    id: int
    nome: str
    email: EmailStr
    cpf: str
    telefone: str
    ativo: bool
    is_admin: bool = False
    token_integracao: Optional[str] = None
    # True/False: só informa se está preenchido, nunca expõe o valor em listagem.
    # Pra ler o valor, usar GET /auth/me/innosystem-token.
    tem_innosystem_sso_token: bool = False


class InnosystemTokenRequest(BaseModel):
    """Body de PATCH /auth/me/innosystem-token — string vazia/null limpa."""
    innosystem_sso_token: Optional[str] = None


class InnosystemTokenResponse(BaseModel):
    """Resposta do GET /auth/me/innosystem-token."""
    innosystem_sso_token: Optional[str] = None


class Token(BaseModel):
    access_token: str
    token_type: str
