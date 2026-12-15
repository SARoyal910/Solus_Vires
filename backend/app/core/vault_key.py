"""Refuses vault writes encrypted under a PIN that is no longer current.

The browser derives its key from the PIN and the account's evidence salt, and
sends that salt in X-Vault-Salt with every write. Changing the PIN replaces
the salt, so a tab still unlocked under the old PIN (another device, another
tab) sends a salt that no longer matches. Accepting that write would store a
note nobody can ever decrypt again: the old salt is gone. It is refused with
409 and code "pin_changed" instead, and the page asks for the new PIN.

The salt is not secret (GET /api/evidence/salt returns it); it identifies
which key a write was made with.

The user row is locked (SELECT ... FOR UPDATE) for the rest of the request.
Writes and the PIN change (services/vault.py rekey) both take this lock first,
so they run one at a time: a write that lands first is seen by the PIN change
(which then refuses, nothing changed), and a write that lands second sees the
new salt (and is refused here). Without the lock, a note saved between the PIN
change's read and its commit would stay under the old key.
"""

import hmac

from fastapi import Depends, Header, HTTPException, status
from sqlalchemy.orm import Session

from ..models.auth import User
from .db import get_db
from .security import get_current_user

VAULT_SALT_HEADER = "X-Vault-Salt"
PIN_CHANGED = "pin_changed"
VAULT_KEY_MISSING = "vault_key_missing"


def lock_user(db: Session, user: User) -> User:
    """Locks the user's row until the request's transaction ends, with fresh values."""
    return db.query(User).filter(User.id == user.id).with_for_update().populate_existing().one()


def require_current_vault_key(
    x_vault_salt: str | None = Header(default=None, max_length=128),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> User:
    locked = lock_user(db, user)
    if locked.evidence_salt is None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Set up a PIN first.")
    if x_vault_salt is None:
        raise HTTPException(
            status_code=status.HTTP_428_PRECONDITION_REQUIRED,
            detail={"code": VAULT_KEY_MISSING, "message": "Reload the page and unlock your notes again."},
        )
    if not hmac.compare_digest(x_vault_salt.encode(), locked.evidence_salt.encode()):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": PIN_CHANGED, "message": "Your notes PIN was changed. Unlock with the new PIN."},
        )
    return locked
