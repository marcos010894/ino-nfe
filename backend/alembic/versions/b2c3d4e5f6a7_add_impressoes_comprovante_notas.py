"""Add impressoes_comprovante to notas (PDV V1.1 — via tracking)

Revision ID: b2c3d4e5f6a7
Revises: d2e3f4a5b6c7
Create Date: 2026-11-16 00:00:00.000000

Conta quantas vezes o comprovante não-fiscal de cada venda PDV foi impresso.
1ª impressão = 1ª via (sem marca), 2ª em diante = Nª VIA.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = 'b2c3d4e5f6a7'
down_revision: Union[str, Sequence[str], None] = 'd2e3f4a5b6c7'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'notas',
        sa.Column('impressoes_comprovante', sa.Integer(), nullable=False, server_default='0'),
    )


def downgrade() -> None:
    op.drop_column('notas', 'impressoes_comprovante')
