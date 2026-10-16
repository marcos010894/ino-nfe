"""Create produto tables (ncm, catalogo_gtin, produtos, parametros_produto)

Revision ID: c1d2e3f4a5b6
Revises: b3c4d5e6f7a8
Create Date: 2026-10-15 00:00:01.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = 'c1d2e3f4a5b6'
down_revision: Union[str, None] = 'b3c4d5e6f7a8'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'ncm',
        sa.Column('codigo', sa.String(8), primary_key=True),
        sa.Column('descricao', sa.Text(), nullable=False),
        sa.Column('inicio_vigencia', sa.DateTime(), nullable=True),
        sa.Column('fim_vigencia', sa.DateTime(), nullable=True),
    )

    op.create_table(
        'catalogo_gtin',
        sa.Column('gtin', sa.String(14), primary_key=True),
        sa.Column('nome', sa.String(120), nullable=False),
        sa.Column('ncm', sa.String(8), nullable=True),
        sa.Column('cest', sa.String(7), nullable=True),
        sa.Column('marca', sa.String(60), nullable=True),
        sa.Column('fonte', sa.String(12), nullable=False),
        sa.Column('vezes_usado', sa.Integer(), nullable=False, server_default='1'),
        sa.Column('atualizado_em', sa.DateTime(), nullable=False),
    )

    op.create_table(
        'produtos',
        sa.Column('id', sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column('empresa_id', sa.Integer(), sa.ForeignKey('empresas.id'), nullable=False, index=True),
        sa.Column('ean', sa.String(14), nullable=True, index=True),
        sa.Column('codigo', sa.String(20), nullable=False),
        sa.Column('ncm_codigo', sa.String(8), nullable=True),
        sa.Column('regra_fiscal_id', sa.Integer(), sa.ForeignKey('regras_fiscais.id'), nullable=True),
        sa.Column('nome', sa.String(120), nullable=False),
        sa.Column('custo', sa.Numeric(12, 2), nullable=True),
        sa.Column('venda', sa.Numeric(12, 2), nullable=False),
        sa.Column('ativo', sa.Boolean(), nullable=False, server_default='1'),
        sa.Column('criado_em', sa.DateTime(), nullable=False),
        sa.UniqueConstraint('empresa_id', 'codigo', name='uq_produto_empresa_codigo'),
        sa.UniqueConstraint('empresa_id', 'ean', name='uq_produto_empresa_ean'),
    )

    op.create_table(
        'parametros_produto',
        sa.Column('empresa_id', sa.Integer(), sa.ForeignKey('empresas.id'), primary_key=True),
        sa.Column('minimo', sa.Integer(), nullable=False, server_default='4'),
        sa.Column('maximo', sa.Integer(), nullable=False, server_default='13'),
        sa.Column('tipo', sa.String(12), nullable=False, server_default='numerico'),
        sa.Column('proximo_seq', sa.Integer(), nullable=False, server_default='1'),
    )


def downgrade() -> None:
    op.drop_table('parametros_produto')
    op.drop_table('produtos')
    op.drop_table('catalogo_gtin')
    op.drop_table('ncm')
