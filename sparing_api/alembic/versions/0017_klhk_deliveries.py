"""History of the packages each logger sent to KLHK.

Loggers send to KLHK themselves, so this server only knew whether the last send
worked. They now report the outcome of every package (about 30 readings, one
hour); one row per package, known by its first reading.
logger_status.klhk_enabled says whether a logger sends to KLHK at all; NULL is a
logger whose program does not report this history yet.
"""
from alembic import op
import sqlalchemy as sa

revision = '0017_klhk_deliveries'
down_revision = '0016_device_field'
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        'klhk_deliveries',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('site_id', sa.Integer(), sa.ForeignKey('sites.id', ondelete='CASCADE'), nullable=False),
        sa.Column('data_from', sa.DateTime(timezone=True), nullable=False),
        sa.Column('data_to', sa.DateTime(timezone=True), nullable=False),
        sa.Column('parts', sa.JSON(), nullable=True),
        sa.Column('readings', sa.Integer(), nullable=False),
        sa.Column('state', sa.String(length=16), nullable=False),
        sa.Column('tried_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('sent_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('reason', sa.String(length=32), nullable=True),
        sa.Column('info', sa.String(length=255), nullable=True),
        sa.UniqueConstraint('site_id', 'data_from', name='uq_klhk_delivery_site_from'),
    )
    op.add_column('logger_status', sa.Column('klhk_enabled', sa.Boolean(), nullable=True))


def downgrade():
    op.drop_column('logger_status', 'klhk_enabled')
    op.drop_table('klhk_deliveries')
