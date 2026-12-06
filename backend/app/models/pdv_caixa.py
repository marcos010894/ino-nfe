"""V1.2 · Models do caixa do PDV.

4 tabelas novas (`pdv_config`, `pdv_terminal`, `pdv_caixa`, `pdv_caixa_mov`).
A coluna `caixa_id` em `notas` fica no próprio `nota.py`.

Convenções:
- Dinheiro em centavos (int), nunca float.
- Datas UTC naive (datetime.utcnow) pra bater com o resto do projeto (ver
  `reference-sqlmodel-datetime-timezone-required.md`: requirements.txt pina
  sqlmodel==0.0.22 + sqlalchemy<2.1 pra aceitar naive em INSERT/WHERE).
"""
from datetime import date, datetime
from typing import Optional

from sqlalchemy import JSON, Column
from sqlmodel import Field, SQLModel


class PdvConfig(SQLModel, table=True):
    """Configuração do caixa por empresa. Sem linha = chave desligada."""
    __tablename__ = "pdv_config"

    empresa_id: int = Field(foreign_key="empresas.id", primary_key=True)
    caixa_ativo: bool = Field(default=False)
    # Conferência cega (default True): operadora conta o dinheiro sem ver o
    # esperado. O servidor NÃO manda o esperado antes da contagem. Só a dona
    # desliga (quando ela mesma vende e confere — spec HTML).
    caixa_cego: bool = Field(default=True)
    atualizado_por: Optional[int] = Field(default=None, foreign_key="usuarios.id")
    atualizado_em: datetime = Field(default_factory=datetime.utcnow)


class PdvTerminal(SQLModel, table=True):
    """Um computador cadastrado por empresa. UUID é gerado no navegador
    (crypto.randomUUID) e guardado em localStorage['innofiscal.pdv.terminal']."""
    __tablename__ = "pdv_terminal"

    id: Optional[int] = Field(default=None, primary_key=True)
    empresa_id: int = Field(foreign_key="empresas.id", index=True)
    uuid: str = Field(max_length=36, index=True)
    nome: str = Field(max_length=40)  # "Computador 1", "Balcão" etc
    ativo: bool = Field(default=True)
    ultimo_acesso: Optional[datetime] = Field(default=None)
    criado_em: datetime = Field(default_factory=datetime.utcnow)


class PdvCaixa(SQLModel, table=True):
    """Uma abertura de caixa. `status` só dois: 'aberto' | 'fechado'.
    A constraint UNIQUE (empresa_id, terminal_id, aberto_flag) do schema
    (gerada em migration) garante 1 caixa aberto por computador."""
    __tablename__ = "pdv_caixa"

    id: Optional[int] = Field(default=None, primary_key=True)
    empresa_id: int = Field(foreign_key="empresas.id", index=True)
    uuid: str = Field(max_length=36, index=True)  # idempotência do "abrir"
    terminal_id: int = Field(foreign_key="pdv_terminal.id", index=True)
    numero: int  # sequência por empresa (de pdv_contador na migration v1.2)
    status: str = Field(default="aberto", max_length=10)  # "aberto" | "fechado"

    aberto_por: int = Field(foreign_key="usuarios.id")
    aberto_em: datetime  # UTC
    data_referencia: date  # dia da abertura no fuso da loja (hoje SP hardcoded)
    saldo_inicial_centavos: int
    sugerido_centavos: Optional[int] = Field(default=None)  # auditoria do que o sistema sugeriu

    # Contagem (ciclo de fechamento):
    tentativas_json: Optional[list] = Field(default=None, sa_column=Column(JSON))
    contado_final_centavos: Optional[int] = Field(default=None)  # trava a contagem
    versao_conferida: Optional[int] = Field(default=None)

    # Fechamento (foto):
    fechado_por: Optional[int] = Field(default=None, foreign_key="usuarios.id")
    fechado_em: Optional[datetime] = Field(default=None)
    contado_centavos: Optional[int] = Field(default=None)
    esperado_centavos: Optional[int] = Field(default=None)
    diferenca_centavos: Optional[int] = Field(default=None)  # contado - esperado
    fica_centavos: Optional[int] = Field(default=None)  # "fica pra amanhã"
    totais_json: Optional[dict] = Field(default=None, sa_column=Column(JSON))  # pix/dinheiro/cartao/outros
    vias_impressas: int = Field(default=0)
    causa: Optional[str] = Field(default=None, max_length=24)  # troco_errado | venda_sem_registrar | nao_sei

    reaberturas: int = Field(default=0)
    versao: int = Field(default=1)  # trava otimista


class PdvCaixaMov(SQLModel, table=True):
    """Movimento: colocar troco, retirar dinheiro, estorno de movimento ou de venda.
    Triggers MySQL BEFORE UPDATE/DELETE (criados na migration) impedem alteração:
    correção vira novo movimento com sinal inverso referenciando o original."""
    __tablename__ = "pdv_caixa_mov"

    id: Optional[int] = Field(default=None, primary_key=True)
    empresa_id: int = Field(foreign_key="empresas.id", index=True)
    caixa_id: int = Field(foreign_key="pdv_caixa.id", index=True)
    uuid: str = Field(max_length=36, index=True)  # idempotência (duplo clique)

    tipo: str = Field(max_length=16)  # colocar | retirar | estorno | estorno_venda
    valor_centavos: int
    sinal: int  # +1 entra na gaveta, -1 sai (preenchido pelo service)

    motivo: Optional[str] = Field(default=None, max_length=80)  # sem dados de cliente (LGPD)
    ref_mov_id: Optional[int] = Field(default=None)  # estorno aponta o original
    venda_id: Optional[int] = Field(default=None)  # estorno_venda aponta a venda cancelada
    acima_esperado: bool = Field(default=False)  # retirada maior que a gaveta

    usuario_id: int = Field(foreign_key="usuarios.id")
    criado_em: datetime = Field(default_factory=datetime.utcnow)
