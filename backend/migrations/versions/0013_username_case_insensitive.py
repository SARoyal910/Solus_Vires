"""usernames: unique and looked up without regard to case

Revision ID: 0013
Revises: 0012
Create Date: 2026-12-15

"Alice" and "alice" were two different accounts, and logging in needed the
exact capitalisation used at sign-up. Uniqueness now holds on lower(username),
and the stored value keeps the capitalisation the person chose, for display.

The plain unique constraint and index on username are dropped: every lookup
now goes through lower(username), which the new unique index serves.

The upgrade refuses to run if two existing accounts differ only by case,
because the new index cannot be built over them, and which one gets renamed
is a decision for the owner, not for a migration.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0013"
down_revision: Union[str, None] = "0012"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    conn = op.get_bind()
    collisions = conn.execute(
        sa.text(
            "SELECT lower(username) AS name, count(*) AS accounts FROM users "
            "GROUP BY lower(username) HAVING count(*) > 1"
        )
    ).all()
    if collisions:
        # A count, not the names: deploy output is a log, and usernames are
        # account identifiers. The operator can run the query to see them.
        # Raising rolls back the whole migration; nothing has changed yet.
        raise RuntimeError(
            f"Migration 0013 stopped: {len(collisions)} username(s) are shared by accounts that "
            "differ only by capitalisation, so they cannot be made case-insensitive. No changes "
            "were made. List them with: SELECT lower(username), array_agg(username ORDER BY "
            "created_at) FROM users GROUP BY lower(username) HAVING count(*) > 1; then decide "
            "with the owner which account to rename, tell that person, and deploy again."
        )

    op.drop_constraint("uq_users_username", "users", type_="unique")
    op.drop_index("ix_users_username", table_name="users")
    op.create_index("uq_users_username_lower", "users", [sa.text("lower(username)")], unique=True)


def downgrade() -> None:
    # Always succeeds: unique on lower(username) implies unique on username.
    op.drop_index("uq_users_username_lower", table_name="users")
    op.create_index("ix_users_username", "users", ["username"])
    op.create_unique_constraint("uq_users_username", "users", ["username"])
