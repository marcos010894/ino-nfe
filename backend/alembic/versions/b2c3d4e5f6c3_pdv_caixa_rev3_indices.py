"""V1.2 Caixa · Rev 3 — índices online.

LOCK=NONE no MySQL (adiciona sem travar). SQLite ignora.

Revision ID: b2c3d4e5f6c3
Revises: b2c3d4e5f6c2
Create Date: 2026-11-29 00:00:02.000000
"""
from typing import Sequence, Union

from alembic import op

revision: str = 'b2c3d4e5f6c3'
down_revision: Union[str, None] = 'b2c3d4e5f6c2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    dialect = op.get_bind().dialect.name
    if dialect == 'mysql':
        op.execute(
            "ALTER TABLE notas ADD INDEX ix_venda_caixa (empresa_id, caixa_id), "
            "ALGORITHM=INPLACE, LOCK=NONE"
        )
    else:
        op.create_index('ix_venda_caixa', 'notas', ['empresa_id', 'caixa_id'])


def downgrade() -> None:
    op.drop_index('ix_venda_caixa', table_name='notas')
