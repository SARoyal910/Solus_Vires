"""Usernames are unique and matched without regard to case (migration 0013)."""

import os
import subprocess
import sys

from sqlalchemy import text

from app.core.db import engine
from app.services import auth as auth_service
from conftest import BACKEND_DIR, PASSWORD, TEST_DATABASE_URL, login, make_client, register


def test_same_name_in_another_case_is_taken(client):
    register(client, "Survivor_A")
    response = client.post("/api/auth/register", json={"username": "survivor_a", "password": PASSWORD})
    assert response.status_code == 409
    assert response.json()["detail"] == "Username is taken."


def test_login_ignores_case_and_shows_the_name_as_chosen(client):
    register(client, "Survivor_A")
    assert login(client, "SURVIVOR_a").status_code == 200
    assert client.get("/api/auth/me").json()["username"] == "Survivor_A"


def test_wrong_password_in_another_case_still_fails(client):
    register(client, "Survivor_A")
    assert login(client, "survivor_a", "not the password").status_code == 401


def test_recovery_ignores_case():
    codes = register(make_client(), "Survivor_A")
    recovering = make_client()
    response = recovering.post(
        "/api/auth/recover",
        json={"username": "survivor_A", "recovery_code": codes[0], "new_password": "a brand new passphrase"},
    )
    assert response.status_code == 200
    assert login(recovering, "survivor_a", "a brand new passphrase").status_code == 200


def test_racing_signups_get_409_not_500(client, monkeypatch):
    """Two sign-ups both pass the lookup; the unique index stops the second."""
    register(client, "Survivor_A")
    monkeypatch.setattr(auth_service, "find_user_by_username", lambda db, name: None)
    response = client.post("/api/auth/register", json={"username": "SURVIVOR_A", "password": PASSWORD})
    assert response.status_code == 409


def _alembic(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, "-m", "alembic", *args],
        cwd=BACKEND_DIR,
        capture_output=True,
        text=True,
        env={**os.environ, "DATABASE_URL": TEST_DATABASE_URL},
    )


def test_migration_refuses_accounts_that_differ_only_by_case():
    assert _alembic("downgrade", "0012").returncode == 0
    try:
        with engine.begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO users (id, username, password_hash, failed_login_count) VALUES "
                    "(gen_random_uuid(), 'Alice', 'x', 0), (gen_random_uuid(), 'alice', 'x', 0)"
                )
            )
        result = _alembic("upgrade", "head")
        assert result.returncode != 0
        assert "1 username(s) are shared" in result.stderr
        assert "alice" not in result.stderr.lower()  # the names stay out of deploy logs
        # Nothing half-applied: the old constraint is still there.
        with engine.connect() as conn:
            names = conn.execute(
                text("SELECT conname FROM pg_constraint WHERE conrelid = 'users'::regclass")
            ).scalars().all()
        assert "uq_users_username" in names
    finally:
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM users"))
        assert _alembic("upgrade", "head").returncode == 0
