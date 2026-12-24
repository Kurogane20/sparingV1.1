"""What a device measures.

sensor_devices held one row per site: the logger, made by its first send. With
`field` (ph/tss/cod/nh3n/debit) the sensors themselves can be registered, each
with its own maintenance records. Existing rows keep NULL: a logger.
"""
from alembic import op
import sqlalchemy as sa

revision = '0016_device_field'
down_revision = '0015_logger_diagnosis'
branch_labels = None
depends_on = None


def upgrade():
    op.add_column('sensor_devices', sa.Column('field', sa.String(length=16), nullable=True))


def downgrade():
    op.drop_column('sensor_devices', 'field')
