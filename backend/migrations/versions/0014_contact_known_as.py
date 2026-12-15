"""trusted_contacts.known_as: the name a contact knows the survivor by

Revision ID: 0014
Revises: 0013
Create Date: 2026-12-15

Invites and alerts used to name the survivor only by username, which is
chosen not to identify them, so a contact could fail to recognise who an
alert was about. A survivor can now give each contact the name that person
knows them by. It is optional, set per contact (one contact may know them by
a nickname, another by their full name), and AES-GCM encrypted at rest under
CONTACT_NOTE_KEY like the message to contacts, because it is often a real
name and the server must read it to put it in emails. Null means the
username is used.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0014"
down_revision: Union[str, None] = "0013"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("trusted_contacts", sa.Column("known_as", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("trusted_contacts", "known_as")
