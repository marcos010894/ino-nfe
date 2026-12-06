"""Add innosystem_sso_token to usuarios

Token SSO do InnoSystem (Etiquetas) que o cliente cola na tela de perfil pra
poder abrir o módulo Etiquetas direto pelo menu do InnoFiscal, sem senha.

Revision ID: 9f8e7d6c5b4a
Revises: b2c3d4e5f6c4
Create Date: 2026-12-06 14:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
import sqlmodel


revision: str = '9f8e7d6c5b4a'
down_revision: Union[str, Sequence[str], None] = 'b2c3d4e5f6c4'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table('usuarios', schema=None) as batch_op:
        batch_op.add_column(
            sa.Column(
                'innosystem_sso_token',
                sqlmodel.sql.sqltypes.AutoString(length=128),
                nullable=True,
            )
        )


def downgrade() -> None:
    with op.batch_alter_table('usuarios', schema=None) as batch_op:
        batch_op.drop_column('innosystem_sso_token')
