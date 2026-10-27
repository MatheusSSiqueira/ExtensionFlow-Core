"""add consent records

Revision ID: 8c1d4e5f6a70
Revises: 5f6e7a8b9c01
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "8c1d4e5f6a70"
down_revision: Union[str, Sequence[str], None] = "5f6e7a8b9c01"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "consent_records",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("student_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("versao_politica", sa.String(length=50), nullable=False),
        sa.Column(
            "aceito_em",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("revogado_em", sa.DateTime(timezone=True), nullable=True),
        sa.Column("ip_hash", sa.String(length=64), nullable=True),
        sa.ForeignKeyConstraint(["student_id"], ["students.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_consent_records_active_lookup",
        "consent_records",
        ["student_id", "versao_politica", "revogado_em"],
    )


def downgrade() -> None:
    op.drop_index("ix_consent_records_active_lookup", table_name="consent_records")
    op.drop_table("consent_records")
