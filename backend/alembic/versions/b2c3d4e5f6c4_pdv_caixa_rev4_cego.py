"""V1.2 Caixa · Rev 4 — caixa_cego + motivo do movimento conferir blind.

Adiciona coluna `caixa_cego` em `pdv_config` default TRUE. Spec HTML original
do PDV InnoFiscal considera conferência cega como padrão (operadora conta
sem ver o esperado; só a dona desliga quando ela mesma fecha o caixa).

Revision ID: b2c3d4e5f6c4
Revises: b2c3d4e5f6c3
Create Date: 2026-11-29 14:00:00.000000
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = 'b2c3d4e5f6c4'
down_revision: Union[str, None] = 'b2c3d4e5f6c3'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    dialect = op.get_bind().dialect.name
    if dialect == 'mysql':
        op.execute("ALTER TABLE pdv_config ADD COLUMN caixa_cego TINYINT(1) NOT NULL DEFAULT 1, ALGORITHM=INSTANT")
    else:
        with op.batch_alter_table('pdv_config') as batch_op:
            batch_op.add_column(sa.Column('caixa_cego', sa.Boolean(), nullable=False, server_default=sa.text('1')))


def downgrade() -> None:
    with op.batch_alter_table('pdv_config') as batch_op:
        batch_op.drop_column('caixa_cego')
