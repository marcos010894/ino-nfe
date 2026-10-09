"""Create clientes table

Novo CRUD de clientes (destinatários/compradores) pedido 2026-10-09.
Cadastro por empresa. Telefones e e-mails são JSON em TEXT. Unique composto
(empresa_id, documento) garante dedup. Sem FK em Nota — notas antigas continuam
guardando o destinatário em `nota.json_venda`.

Revision ID: e1f2a3b4c5d6
Revises: d0e1f2a3b4c5
Create Date: 2026-10-09 17:00:00.000000
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
import sqlmodel


revision: str = 'e1f2a3b4c5d6'
down_revision: Union[str, Sequence[str], None] = 'd0e1f2a3b4c5'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'clientes',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('empresa_id', sa.Integer(), nullable=False),

        # Identificação
        sa.Column('tipo_pessoa', sqlmodel.sql.sqltypes.AutoString(), nullable=False, server_default='pf'),
        sa.Column('documento', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
        sa.Column('nome', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
        sa.Column('nome_fantasia', sqlmodel.sql.sqltypes.AutoString(), nullable=True),

        # Fiscal
        sa.Column('tipo_cliente', sqlmodel.sql.sqltypes.AutoString(), nullable=False, server_default='consumidor_final'),
        sa.Column('indicador_ie', sqlmodel.sql.sqltypes.AutoString(), nullable=False, server_default='nao_contribuinte'),
        sa.Column('inscricao_estadual', sqlmodel.sql.sqltypes.AutoString(), nullable=True),
        sa.Column('inscricao_municipal', sqlmodel.sql.sqltypes.AutoString(), nullable=True),

        sa.Column('situacao', sqlmodel.sql.sqltypes.AutoString(), nullable=False, server_default='ativo'),

        # Endereço
        sa.Column('cep', sqlmodel.sql.sqltypes.AutoString(), nullable=True),
        sa.Column('logradouro', sqlmodel.sql.sqltypes.AutoString(), nullable=True),
        sa.Column('numero', sqlmodel.sql.sqltypes.AutoString(), nullable=True),
        sa.Column('complemento', sqlmodel.sql.sqltypes.AutoString(), nullable=True),
        sa.Column('bairro', sqlmodel.sql.sqltypes.AutoString(), nullable=True),
        sa.Column('cidade', sqlmodel.sql.sqltypes.AutoString(), nullable=True),
        sa.Column('uf', sqlmodel.sql.sqltypes.AutoString(), nullable=True),
        sa.Column('codigo_municipio', sqlmodel.sql.sqltypes.AutoString(), nullable=True),

        # Contato (JSON serializado em TEXT)
        sa.Column('telefones', sa.Text(), nullable=True),
        sa.Column('emails', sa.Text(), nullable=True),

        sa.Column('observacoes', sa.Text(), nullable=True),

        sa.Column('criado_em', sa.DateTime(), nullable=False),
        sa.Column('atualizado_em', sa.DateTime(), nullable=False),

        sa.ForeignKeyConstraint(['empresa_id'], ['empresas.id']),
        sa.PrimaryKeyConstraint('id'),
    )

    with op.batch_alter_table('clientes', schema=None) as batch_op:
        batch_op.create_index('ix_clientes_empresa_id', ['empresa_id'])
        batch_op.create_index('ix_clientes_documento', ['documento'])
        # Dedup — mesmo documento não pode aparecer 2x na mesma empresa.
        # Permite o mesmo CPF em empresas diferentes (cadastros separados).
        batch_op.create_unique_constraint('uq_cliente_empresa_documento', ['empresa_id', 'documento'])


def downgrade() -> None:
    with op.batch_alter_table('clientes', schema=None) as batch_op:
        batch_op.drop_constraint('uq_cliente_empresa_documento', type_='unique')
        batch_op.drop_index('ix_clientes_documento')
        batch_op.drop_index('ix_clientes_empresa_id')
    op.drop_table('clientes')
