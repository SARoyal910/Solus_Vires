import hashlib
import hmac
import logging
import secrets
from datetime import datetime, timezone

from fastapi import HTTPException, Response, status
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..core.config import get_settings
from ..core.login_throttle import login_throttle
from ..core.security import (
    create_session,
    delete_all_sessions,
    delete_other_sessions,
    delete_session,
    generate_recovery_codes,
    hash_secret,
    list_sessions,
    normalize_recovery_code,
    recovery_code_digest,
    register_failed_login,
    reset_failed_logins,
    verify_secret,
)
from ..models.auth import RecoveryCode, User
from ..schemas.auth import DeleteAccountRequest, LoginRequest, RecoverRequest, RegisterRequest

logger = logging.getLogger("solusvires.auth")

# An unknown username is checked against this so it costs the same Argon2 work
# as a wrong password; otherwise response time reveals which usernames exist
# (review M2). The password itself is random and never used again.
_DUMMY_PASSWORD_HASH = hash_secret(secrets.token_urlsafe(16))


def find_user_by_username(db: Session, username: str) -> User | None:
    """Usernames match regardless of case; the stored capitalisation is only for display."""
    return db.query(User).filter(func.lower(User.username) == username.lower()).first()


def _digest(value: str) -> bytes:
    return hashlib.sha256(value.strip().encode("utf-8")).digest()


def check_signup_allowed(invite_code: str | None) -> None:
    """New accounts need an invite code until sign-ups are opened (review H6)."""
    settings = get_settings()
    if settings.beta_signups_open:
        return
    if not settings.beta_invite_codes:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="New accounts are paused while the site is being reviewed. Everything else on the site is open.",
        )
    supplied = _digest(invite_code or "")
    # Compare every code, in constant time, so timing doesn't hint at a near miss.
    matched = False
    for code in settings.beta_invite_codes:
        matched |= hmac.compare_digest(supplied, _digest(code))
    if not matched:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="That invite code isn't valid.")


class AuthService:
    """Handles account lifecycle. Never logs a password, recovery code, or session token."""

    def register(self, db: Session, payload: RegisterRequest) -> tuple[User, list[str]]:
        check_signup_allowed(payload.invite_code)
        taken = HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Username is taken.")
        if find_user_by_username(db, payload.username) is not None:
            raise taken

        user = User(username=payload.username, password_hash=hash_secret(payload.password))
        db.add(user)
        try:
            db.flush()
        except IntegrityError:
            # Two sign-ups for the same name (in any case) raced past the check
            # above; the unique index on lower(username) let only one through.
            db.rollback()
            raise taken from None

        codes = generate_recovery_codes()
        for code in codes:
            db.add(RecoveryCode(user_id=user.id, code_sha256=recovery_code_digest(user.id, code)))
        db.commit()

        logger.info("account_registered")
        return user, codes

    def login(
        self, db: Session, response: Response, payload: LoginRequest, client_ip: str, user_agent: str | None = None
    ) -> User:
        login_throttle.check(client_ip, payload.username)

        user = find_user_by_username(db, payload.username)
        if user is None:
            verify_secret(_DUMMY_PASSWORD_HASH, payload.password)
            login_throttle.record_failure(client_ip, payload.username)
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid username or password.")

        if not verify_secret(user.password_hash, payload.password):
            login_throttle.record_failure(client_ip, payload.username)
            register_failed_login(db, user)
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid username or password.")

        login_throttle.record_success(client_ip, payload.username)
        reset_failed_logins(db, user)
        create_session(db, response, user, user_agent)
        logger.info("account_login")
        return user

    def logout(self, db: Session, response: Response, raw_token: str) -> None:
        delete_session(db, raw_token)
        response.delete_cookie("sv_session", path="/")

    def logout_all(self, db: Session, response: Response, user: User) -> None:
        delete_all_sessions(db, str(user.id))
        response.delete_cookie("sv_session", path="/")
        logger.info("account_logout_all")

    def logout_others(self, db: Session, user: User, raw_token: str) -> int:
        count = delete_other_sessions(db, user.id, raw_token)
        logger.info("account_logout_others")
        return count

    def sessions(self, db: Session, user: User, raw_token: str | None) -> list[dict]:
        return list_sessions(db, user.id, raw_token)

    def recover(self, db: Session, response: Response, payload: RecoverRequest) -> None:
        user = find_user_by_username(db, payload.username)
        if user is None:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid recovery code.")

        unused = db.query(RecoveryCode).filter(RecoveryCode.user_id == user.id, RecoveryCode.used_at.is_(None))
        matching_code = unused.filter(
            RecoveryCode.code_sha256 == recovery_code_digest(user.id, payload.recovery_code)
        ).first()
        if matching_code is None:
            # Codes issued before migration 0005 only have an Argon2 hash.
            supplied = normalize_recovery_code(payload.recovery_code)
            for code in unused.filter(RecoveryCode.code_sha256.is_(None), RecoveryCode.code_hash.isnot(None)):
                if verify_secret(code.code_hash, supplied):
                    matching_code = code
                    break

        if matching_code is None:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid recovery code.")

        matching_code.used_at = datetime.now(timezone.utc)
        user.password_hash = hash_secret(payload.new_password)
        user.failed_login_count = 0
        user.locked_until = None
        db.commit()
        login_throttle.forget_username(user.username)

        delete_all_sessions(db, str(user.id))
        response.delete_cookie("sv_session", path="/")
        logger.info("account_recovered")

    def delete_account(
        self, db: Session, response: Response, user: User, payload: DeleteAccountRequest
    ) -> None:
        """Permanently deletes the account and everything tied to it.

        Foreign keys on every child table (sessions, recovery codes,
        evidence/case profile, trusted contacts and their push
        subscriptions, the check-in schedule) are ``ondelete="CASCADE"``, so
        deleting the user row is genuinely sufficient - there is nothing left
        behind for this account anywhere in the database.
        """
        if not verify_secret(user.password_hash, payload.password):
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Incorrect password.")

        db.delete(user)
        db.commit()
        response.delete_cookie("sv_session", path="/")
        logger.info("account_deleted")
