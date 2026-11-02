"""Add modulo_clientes, modulo_produtos, modulo_pdv to empresas

Revision ID: d2e3f4a5b6c7
Revises: c1d2e3f4a5b6
Create Date: 2026-10-30 00:00:00.000000

Feature flags por empresa controlados pelo Master Admin — libera/bloqueia
os módulos Clientes, Produtos e PDV individualmente. Default True pra
retrocompat: empresas já cadastradas continuam com os 3 módulos liberados.
Quando desligado, as rotas /empresas/{id}/{clientes|produtos|pdv} devolvem
403 e o item some do menu.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'd2e3f4a5b6c7'
down_revision: Union[str, Sequence[str], None] = 'c1d2e3f4a5b6'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'empresas',
        sa.Column('modulo_clientes', sa.Boolean(), nullable=False, server_default=sa.true()),
    )
    op.add_column(
        'empresas',
        sa.Column('modulo_produtos', sa.Boolean(), nullable=False, server_default=sa.true()),
    )
    op.add_column(
        'empresas',
        sa.Column('modulo_pdv', sa.Boolean(), nullable=False, server_default=sa.true()),
    )


def downgrade() -> None:
    op.drop_column('empresas', 'modulo_pdv')
    op.drop_column('empresas', 'modulo_produtos')
    op.drop_column('empresas', 'modulo_clientes')
