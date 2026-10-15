"""Add emite_nfe, emite_nfce, logo_versao, logo_atualizado_em to empresas

Revision ID: a2b3c4d5e6f7
Revises: e1f2a3b4c5d6
Create Date: 2026-10-14 00:00:00.000000

Mockup "Cadastro da Empresa InnoFiscal (Copy).html" itens 8 (logomarca)
e 10 (NF-e e NFC-e separadas com liga/desliga). Defaults True pros emite_*
pra retrocompat — empresas já cadastradas continuam emitindo os dois modelos.
logo_versao=0 significa "sem logo".
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'a2b3c4d5e6f7'
down_revision: Union[str, Sequence[str], None] = 'e1f2a3b4c5d6'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'empresas',
        sa.Column('emite_nfe', sa.Boolean(), nullable=False, server_default=sa.true()),
    )
    op.add_column(
        'empresas',
        sa.Column('emite_nfce', sa.Boolean(), nullable=False, server_default=sa.true()),
    )
    op.add_column(
        'empresas',
        sa.Column('logo_versao', sa.Integer(), nullable=False, server_default='0'),
    )
    op.add_column(
        'empresas',
        sa.Column('logo_atualizado_em', sa.DateTime(), nullable=True),
    )


def downgrade() -> None:
    op.drop_column('empresas', 'logo_atualizado_em')
    op.drop_column('empresas', 'logo_versao')
    op.drop_column('empresas', 'emite_nfce')
    op.drop_column('empresas', 'emite_nfe')
