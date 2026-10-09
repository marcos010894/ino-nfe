"""Schemas Pydantic do CRUD de Clientes.

Model guarda telefones/e-mails como JSON em TEXT; os schemas trabalham com
`List[ContatoTelefone]` / `List[ContatoEmail]` em memória. A rota de API faz
a conversão (list ↔ string JSON) ao gravar e ao retornar.
"""
from typing import List, Optional
from datetime import datetime
from pydantic import BaseModel, Field


# ---------- contato ----------

class ContatoTelefone(BaseModel):
    numero: str
    principal: bool = False


class ContatoEmail(BaseModel):
    email: str
    principal: bool = False


# ---------- cliente ----------

class ClienteBase(BaseModel):
    tipo_pessoa: str = Field(default="pf")  # "pf" | "pj"
    documento: str                           # vem com ou sem máscara; backend normaliza
    nome: str
    nome_fantasia: Optional[str] = None

    tipo_cliente: str = "consumidor_final"   # "consumidor_final" | "revenda"
    indicador_ie: str = "nao_contribuinte"
    inscricao_estadual: Optional[str] = None
    inscricao_municipal: Optional[str] = None

    situacao: str = "ativo"                  # "ativo" | "inativo"

    # Endereço
    cep: Optional[str] = None
    logradouro: Optional[str] = None
    numero: Optional[str] = None
    complemento: Optional[str] = None
    bairro: Optional[str] = None
    cidade: Optional[str] = None
    uf: Optional[str] = None
    codigo_municipio: Optional[str] = None

    telefones: List[ContatoTelefone] = Field(default_factory=list)
    emails: List[ContatoEmail] = Field(default_factory=list)

    observacoes: Optional[str] = None


class ClienteCreate(ClienteBase):
    pass


class ClienteUpdate(ClienteBase):
    pass


class ClienteStatusPatch(BaseModel):
    situacao: str  # "ativo" | "inativo"


class ClienteResponse(ClienteBase):
    id: int
    empresa_id: int
    criado_em: datetime
    atualizado_em: datetime
