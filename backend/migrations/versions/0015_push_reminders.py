"""checkin_schedules.push_reminders_sent: phone reminders between alerts

Revision ID: 0015
Revises: 0014
Create Date: 2026-12-15

Alerts repeat every CHECKIN_ALERT_REPEAT_HOURS (6) by email and push. The
first hours matter most, so contacts with notifications turned on now also
get phone-only reminders 1 and 3 hours after the first alert
(CHECKIN_PUSH_REMINDER_HOURS). Push costs nothing per message, so the email
quota is unchanged. This counts the reminders already sent in the current
alert episode, so each goes out once; it resets with alerts_sent_count.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0015"
down_revision: Union[str, None] = "0014"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "checkin_schedules",
        sa.Column("push_reminders_sent", sa.Integer(), nullable=False, server_default="0"),
    )


def downgrade() -> None:
    op.drop_column("checkin_schedules", "push_reminders_sent")
