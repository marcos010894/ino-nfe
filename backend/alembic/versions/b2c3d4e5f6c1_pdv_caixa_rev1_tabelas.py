"""V1.2 Caixa · Rev 1 — tabelas base.

Cria pdv_config, pdv_terminal, pdv_caixa, pdv_caixa_mov.
Triggers MySQL BEFORE UPDATE/DELETE em pdv_caixa_mov só em dialect mysql.

Revision ID: b2c3d4e5f6c1
Revises: b2c3d4e5f6b1
Create Date: 2026-11-29 00:00:00.000000
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = 'b2c3d4e5f6c1'
down_revision: Union[str, None] = 'b2c3d4e5f6b1'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    dialect = op.get_bind().dialect.name

    op.create_table(
        'pdv_config',
        sa.Column('empresa_id', sa.Integer(), sa.ForeignKey('empresas.id'), primary_key=True),
        sa.Column('caixa_ativo', sa.Boolean(), nullable=False, server_default=sa.text('0')),
        sa.Column('atualizado_por', sa.Integer(), sa.ForeignKey('usuarios.id'), nullable=True),
        sa.Column('atualizado_em', sa.DateTime(), nullable=False, server_default=sa.func.current_timestamp()),
    )

    op.create_table(
        'pdv_terminal',
        sa.Column('id', sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column('empresa_id', sa.Integer(), sa.ForeignKey('empresas.id'), nullable=False, index=True),
        sa.Column('uuid', sa.String(36), nullable=False, index=True),
        sa.Column('nome', sa.String(40), nullable=False),
        sa.Column('ativo', sa.Boolean(), nullable=False, server_default=sa.text('1')),
        sa.Column('ultimo_acesso', sa.DateTime(), nullable=True),
        sa.Column('criado_em', sa.DateTime(), nullable=False, server_default=sa.func.current_timestamp()),
        sa.UniqueConstraint('empresa_id', 'uuid', name='uq_term_uuid'),
    )

    # pdv_caixa: usa coluna "aberto_flag" como truque — só quando status='aberto'
    # ela tem valor 1; fechado=NULL. UNIQUE (empresa_id, terminal_id, aberto_flag)
    # com NULL repetível garante 1 caixa aberto por computador, MAS permite N
    # caixas fechados.
    if dialect == 'mysql':
        op.execute("""
            CREATE TABLE pdv_caixa (
                id                       BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
                empresa_id               INT NOT NULL,
                uuid                     CHAR(36) NOT NULL,
                terminal_id              INT NOT NULL,
                numero                   INT UNSIGNED NOT NULL,
                status                   VARCHAR(10) NOT NULL DEFAULT 'aberto',
                aberto_flag              TINYINT AS (IF(status = 'aberto', 1, NULL)) STORED,
                aberto_por               INT NOT NULL,
                aberto_em                DATETIME NOT NULL,
                data_referencia          DATE NOT NULL,
                saldo_inicial_centavos   INT UNSIGNED NOT NULL,
                sugerido_centavos        INT UNSIGNED NULL,
                tentativas_json          JSON NULL,
                contado_final_centavos   INT UNSIGNED NULL,
                versao_conferida         INT UNSIGNED NULL,
                fechado_por              INT NULL,
                fechado_em               DATETIME NULL,
                contado_centavos         INT UNSIGNED NULL,
                esperado_centavos        INT NULL,
                diferenca_centavos       INT NULL,
                fica_centavos            INT UNSIGNED NULL,
                totais_json              JSON NULL,
                vias_impressas           TINYINT UNSIGNED NOT NULL DEFAULT 0,
                causa                    VARCHAR(24) NULL,
                reaberturas              TINYINT UNSIGNED NOT NULL DEFAULT 0,
                versao                   INT UNSIGNED NOT NULL DEFAULT 1,
                UNIQUE KEY uq_caixa_uuid (empresa_id, uuid),
                UNIQUE KEY uq_caixa_num  (empresa_id, numero),
                UNIQUE KEY uq_um_aberto  (empresa_id, terminal_id, aberto_flag),
                KEY ix_caixa_term        (empresa_id, terminal_id, fechado_em),
                KEY ix_caixa_dia         (empresa_id, data_referencia, numero),
                CONSTRAINT fk_caixa_emp  FOREIGN KEY (empresa_id) REFERENCES empresas (id),
                CONSTRAINT fk_caixa_term FOREIGN KEY (terminal_id) REFERENCES pdv_terminal (id),
                CONSTRAINT fk_caixa_abe  FOREIGN KEY (aberto_por) REFERENCES usuarios (id)
            ) ENGINE=InnoDB
        """)
    else:
        # SQLite (dev/testes): sem generated column + UNIQUE truque. Serviço de app
        # garante a trava de 1 caixa aberto por terminal.
        op.create_table(
            'pdv_caixa',
            sa.Column('id', sa.Integer(), primary_key=True, autoincrement=True),
            sa.Column('empresa_id', sa.Integer(), sa.ForeignKey('empresas.id'), nullable=False),
            sa.Column('uuid', sa.String(36), nullable=False),
            sa.Column('terminal_id', sa.Integer(), sa.ForeignKey('pdv_terminal.id'), nullable=False),
            sa.Column('numero', sa.Integer(), nullable=False),
            sa.Column('status', sa.String(10), nullable=False, server_default='aberto'),
            sa.Column('aberto_por', sa.Integer(), sa.ForeignKey('usuarios.id'), nullable=False),
            sa.Column('aberto_em', sa.DateTime(), nullable=False),
            sa.Column('data_referencia', sa.Date(), nullable=False),
            sa.Column('saldo_inicial_centavos', sa.Integer(), nullable=False),
            sa.Column('sugerido_centavos', sa.Integer(), nullable=True),
            sa.Column('tentativas_json', sa.JSON(), nullable=True),
            sa.Column('contado_final_centavos', sa.Integer(), nullable=True),
            sa.Column('versao_conferida', sa.Integer(), nullable=True),
            sa.Column('fechado_por', sa.Integer(), sa.ForeignKey('usuarios.id'), nullable=True),
            sa.Column('fechado_em', sa.DateTime(), nullable=True),
            sa.Column('contado_centavos', sa.Integer(), nullable=True),
            sa.Column('esperado_centavos', sa.Integer(), nullable=True),
            sa.Column('diferenca_centavos', sa.Integer(), nullable=True),
            sa.Column('fica_centavos', sa.Integer(), nullable=True),
            sa.Column('totais_json', sa.JSON(), nullable=True),
            sa.Column('vias_impressas', sa.Integer(), nullable=False, server_default='0'),
            sa.Column('causa', sa.String(24), nullable=True),
            sa.Column('reaberturas', sa.Integer(), nullable=False, server_default='0'),
            sa.Column('versao', sa.Integer(), nullable=False, server_default='1'),
            sa.UniqueConstraint('empresa_id', 'uuid', name='uq_caixa_uuid'),
            sa.UniqueConstraint('empresa_id', 'numero', name='uq_caixa_num'),
        )

    op.create_table(
        'pdv_caixa_mov',
        sa.Column('id', sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column('empresa_id', sa.Integer(), sa.ForeignKey('empresas.id'), nullable=False),
        sa.Column('caixa_id', sa.BigInteger(), sa.ForeignKey('pdv_caixa.id'), nullable=False, index=True),
        sa.Column('uuid', sa.String(36), nullable=False),
        sa.Column('tipo', sa.String(16), nullable=False),
        sa.Column('valor_centavos', sa.Integer(), nullable=False),
        sa.Column('sinal', sa.Integer(), nullable=False),
        sa.Column('motivo', sa.String(80), nullable=True),
        sa.Column('ref_mov_id', sa.BigInteger(), nullable=True),
        sa.Column('venda_id', sa.BigInteger(), nullable=True),
        sa.Column('acima_esperado', sa.Boolean(), nullable=False, server_default=sa.text('0')),
        sa.Column('usuario_id', sa.Integer(), sa.ForeignKey('usuarios.id'), nullable=False),
        sa.Column('criado_em', sa.DateTime(), nullable=False, server_default=sa.func.current_timestamp()),
        sa.UniqueConstraint('empresa_id', 'uuid', name='uq_mov_uuid'),
        sa.UniqueConstraint('ref_mov_id', name='uq_estorno_unico'),
    )

    # Triggers de proteção MySQL: movimento não muda nem some (correção = estorno).
    if dialect == 'mysql':
        op.execute("""
            CREATE TRIGGER tr_mov_sem_update BEFORE UPDATE ON pdv_caixa_mov FOR EACH ROW
                SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'pdv_caixa_mov: use estorno'
        """)
        op.execute("""
            CREATE TRIGGER tr_mov_sem_delete BEFORE DELETE ON pdv_caixa_mov FOR EACH ROW
                SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'pdv_caixa_mov: use estorno'
        """)


def downgrade() -> None:
    dialect = op.get_bind().dialect.name
    if dialect == 'mysql':
        op.execute("DROP TRIGGER IF EXISTS tr_mov_sem_update")
        op.execute("DROP TRIGGER IF EXISTS tr_mov_sem_delete")
    op.drop_table('pdv_caixa_mov')
    op.drop_table('pdv_caixa')
    op.drop_table('pdv_terminal')
    op.drop_table('pdv_config')
