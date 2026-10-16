from sqlmodel import SQLModel, Field
from typing import Optional
from datetime import datetime
from decimal import Decimal
import json


class NCM(SQLModel, table=True):
    __tablename__ = "ncm"

    codigo: str = Field(primary_key=True, max_length=8)
    descricao: str
    inicio_vigencia: Optional[datetime] = None
    fim_vigencia: Optional[datetime] = None


class CatalogoGtin(SQLModel, table=True):
    __tablename__ = "catalogo_gtin"

    gtin: str = Field(primary_key=True, max_length=14)
    nome: str = Field(max_length=120)
    ncm: Optional[str] = Field(default=None, max_length=8)
    cest: Optional[str] = Field(default=None, max_length=7)
    marca: Optional[str] = Field(default=None, max_length=60)
    fonte: str = Field(max_length=12)  # "sefaz" | "cliente"
    vezes_usado: int = Field(default=1)
    atualizado_em: datetime = Field(default_factory=datetime.utcnow)


class Produto(SQLModel, table=True):
    __tablename__ = "produtos"

    id: Optional[int] = Field(default=None, primary_key=True)
    empresa_id: int = Field(foreign_key="empresas.id", index=True)
    ean: Optional[str] = Field(default=None, max_length=14, index=True)
    codigo: str = Field(max_length=20)
    ncm_codigo: Optional[str] = Field(default=None, max_length=8)
    regra_fiscal_id: Optional[int] = Field(default=None, foreign_key="regras_fiscais.id")
    nome: str = Field(max_length=120)
    custo: Optional[Decimal] = Field(default=None)
    venda: Decimal
    ativo: bool = Field(default=True)
    criado_em: datetime = Field(default_factory=datetime.utcnow)


class ParametrosProduto(SQLModel, table=True):
    """Config do código de produto por empresa (engrenagem)."""
    __tablename__ = "parametros_produto"

    empresa_id: int = Field(primary_key=True, foreign_key="empresas.id")
    # tamanho mínimo e máximo do código (1-20)
    minimo: int = Field(default=4)
    maximo: int = Field(default=13)
    # "numerico" | "alfanumerico"
    tipo: str = Field(default="numerico", max_length=12)
    # próximo número a ser sugerido (sequência por empresa)
    proximo_seq: int = Field(default=1)
