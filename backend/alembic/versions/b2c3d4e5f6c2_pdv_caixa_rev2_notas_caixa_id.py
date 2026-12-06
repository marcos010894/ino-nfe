"""V1.2 Caixa · Rev 2 — notas.caixa_id.

ALGORITHM=INSTANT no MySQL (não trava a tabela). SQLite ignora e usa batch.

Revision ID: b2c3d4e5f6c2
Revises: b2c3d4e5f6c1
Create Date: 2026-11-29 00:00:01.000000
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = 'b2c3d4e5f6c2'
down_revision: Union[str, None] = 'b2c3d4e5f6c1'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    dialect = op.get_bind().dialect.name
    if dialect == 'mysql':
        op.execute("ALTER TABLE notas ADD COLUMN caixa_id BIGINT NULL, ALGORITHM=INSTANT")
    else:
        with op.batch_alter_table('notas') as batch_op:
            batch_op.add_column(sa.Column('caixa_id', sa.BigInteger(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table('notas') as batch_op:
        batch_op.drop_column('caixa_id')
