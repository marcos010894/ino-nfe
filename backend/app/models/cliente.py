"""Cliente — destinatário/comprador das notas emitidas pela empresa dona.

Cadastro independente do módulo de emissão (EmitirNota / /integracao/receber-venda).
Nesta primeira iteração não há FK de Nota → Cliente: notas antigas continuam
guardando o destinatário dentro de `nota.json_venda`. A integração virá numa
demanda futura.

Telefones e e-mails são listas serializadas como JSON em TEXT — cobre o pedido
dos prints ("adicione quantos quiser · ⭐ marca o principal") sem precisar de
tabelas filhas.
"""
from typing import Optional
from datetime import datetime
from sqlmodel import SQLModel, Field
from sqlalchemy import UniqueConstraint


class Cliente(SQLModel, table=True):
    __tablename__ = "clientes"
    __table_args__ = (
        UniqueConstraint("empresa_id", "documento", name="uq_cliente_empresa_documento"),
    )

    id: Optional[int] = Field(default=None, primary_key=True)
    empresa_id: int = Field(foreign_key="empresas.id", index=True)

    # Identificação
    tipo_pessoa: str = Field(default="pf")  # "pf" | "pj"
    documento: str = Field(index=True)       # só dígitos; 11 (CPF) ou 14 (CNPJ)
    nome: str                                # PF: nome completo | PJ: razão social
    nome_fantasia: Optional[str] = None       # só PJ

    # Fiscal
    tipo_cliente: str = Field(default="consumidor_final")  # "consumidor_final" | "revenda"
    indicador_ie: str = Field(default="nao_contribuinte")
    # Valores aceitos pro indicador_ie:
    #   "nao_contribuinte"          → sem IE, não recolhe ICMS (maioria das PF)
    #   "nao_contribuinte_com_ie"   → PJ com IE mas isenta de ICMS
    #   "contribuinte"              → PJ contribuinte normal (precisa IE)
    #   "contribuinte_isento"       → PJ isenta
    inscricao_estadual: Optional[str] = None
    inscricao_municipal: Optional[str] = None

    # Situação (soft-delete via toggle Ativo/Inativo do form)
    situacao: str = Field(default="ativo")  # "ativo" | "inativo"

    # Endereço (todos opcionais no model; o form exige cidade+UF no front)
    cep: Optional[str] = None
    logradouro: Optional[str] = None
    numero: Optional[str] = None
    complemento: Optional[str] = None
    bairro: Optional[str] = None
    cidade: Optional[str] = None
    uf: Optional[str] = None
    codigo_municipio: Optional[str] = None  # IBGE 7 dígitos

    # Contato — JSON serializado:
    #   telefones: [{"numero": "35988887777", "principal": true}, ...]
    #   emails:    [{"email":  "x@y.com",     "principal": true}, ...]
    telefones: Optional[str] = Field(default=None)
    emails: Optional[str] = Field(default=None)

    # Uso interno — não sai na nota
    observacoes: Optional[str] = None

    criado_em: datetime = Field(default_factory=datetime.utcnow)
    atualizado_em: datetime = Field(default_factory=datetime.utcnow)
