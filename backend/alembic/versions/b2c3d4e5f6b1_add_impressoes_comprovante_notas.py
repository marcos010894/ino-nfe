"""Add impressoes_comprovante to notas (PDV V1.1 — via tracking)

Revision ID: b2c3d4e5f6b1
Revises: d2e3f4a5b6c7
Create Date: 2026-11-16 00:00:00.000000

Conta quantas vezes o comprovante não-fiscal de cada venda PDV foi impresso.
1ª impressão = 1ª via (sem marca), 2ª em diante = Nª VIA.

NOTE 2026-11-29: ID original era 'b2c3d4e5f6a7' que colidia com
`b2c3d4e5f6a7_add_codigo_municipio_empresa.py` (Aug 2026). Renomeada pra
'b2c3d4e5f6b1' na pré-work do V1.2 Caixa. DBs que aplicaram V1.1 antes do
rename (ex: VPS HML) precisam stamp manual:

    UPDATE alembic_version SET version_num = 'b2c3d4e5f6b1'
    WHERE version_num = 'b2c3d4e5f6a7';

Checar antes de stampar: a coluna `impressoes_comprovante` já existe em `notas`?
Se sim, fazer o UPDATE acima e seguir pro upgrade das migrations do caixa.
Se não, o DB ainda tá em `d2e3f4a5b6c7` e `alembic upgrade head` roda normal.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = 'b2c3d4e5f6b1'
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
