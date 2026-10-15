"""Add senha_cifrada to usuarios (Fernet reversible for admin reveal)

Revision ID: b3c4d5e6f7a8
Revises: a2b3c4d5e6f7
Create Date: 2026-10-14 00:00:01.000000

Mockup NT 3 do mockup: "depois de salva, a senha continua aqui
escondida: o 👁 mostra". Senha_hash (bcrypt) continua sendo a canônica
pra autenticação; senha_cifrada guarda a mesma string criptografada
reversível com Fernet (CERT_ENCRYPTION_KEY) só pra admin revelar.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'b3c4d5e6f7a8'
down_revision: Union[str, Sequence[str], None] = 'a2b3c4d5e6f7'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'usuarios',
        sa.Column('senha_cifrada', sa.Text(), nullable=True),
    )


def downgrade() -> None:
    op.drop_column('usuarios', 'senha_cifrada')
