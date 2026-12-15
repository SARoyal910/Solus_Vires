"""Vault writes must be made under the current PIN (core/vault_key.py).

A tab still unlocked under an old PIN would otherwise store notes nobody can
ever decrypt again, because changing the PIN replaces the salt.
"""

import base64
import threading
import time
import uuid

from sqlalchemy import func, select

from app.core.db import SessionLocal
from app.core.vault_key import lock_user
from app.models.auth import User
from app.models.evidence import EvidenceEntry
from conftest import TEST_SALT, make_client, register_and_login, with_pin

BLOB = {"ciphertext": "b3BhcXVl", "iv": "aXYxMjM0NTY3ODkw"}
KEY_CHECK = {"ciphertext": "a2V5Y2hlY2s", "iv": "aXYzMjM0NTY3ODkw"}
NEW_SALT = "bmV3c2FsdA"


def entry_count() -> int:
    with SessionLocal() as db:
        return db.scalar(select(func.count()).select_from(EvidenceEntry))


def change_pin(c, entry_ids: list[str]) -> None:
    body = {
        "rekey_id": str(uuid.uuid4()), "salt": NEW_SALT, "key_check": KEY_CHECK,
        "entries": [{"id": i, **BLOB} for i in entry_ids], "attachments": [],
        "profile": None, "plan": None,
    }
    assert c.post("/api/evidence/rekey", json=body).status_code == 200


def every_write(c, entry_id: str) -> dict:
    """Status of each guarded write, made with whatever salt the client sends."""
    photo = {"entry_id": entry_id, "ciphertext": base64.b64encode(b"\x01" * 16).decode(), "iv": BLOB["iv"],
             "meta_ciphertext": "bWV0YQ", "meta_iv": BLOB["iv"]}
    return {
        "create entry": c.post("/api/evidence/entries", json=BLOB),
        "edit entry": c.put(f"/api/evidence/entries/{entry_id}", json=BLOB),
        "profile": c.put("/api/evidence/case-profile", json=BLOB),
        "plan": c.put("/api/evidence/safety-plan", json=BLOB),
        "photo": c.post("/api/evidence/attachments", json=photo),
        "key check": c.put("/api/evidence/key-check", json=KEY_CHECK),
        "rekey": c.post("/api/evidence/rekey", json={
            "rekey_id": str(uuid.uuid4()), "salt": "b3RoZXI", "key_check": KEY_CHECK,
            "entries": [], "attachments": [], "profile": None, "plan": None}),
    }


def test_after_a_pin_change_every_write_under_the_old_pin_is_refused():
    phone = with_pin(register_and_login("survivor_a"), key_check=KEY_CHECK)
    first = phone.post("/api/evidence/entries", json=BLOB).json()["id"]
    before = entry_count()

    # A second device on the same account changes the PIN; the phone still
    # holds the old salt.
    laptop = make_client()
    laptop.cookies.update(phone.cookies)
    laptop.headers["X-Vault-Salt"] = TEST_SALT
    change_pin(laptop, [first])

    for name, response in every_write(phone, first).items():
        assert response.status_code == 409, (name, response.text)
        assert response.json()["detail"]["code"] == "pin_changed", name
    assert entry_count() == before  # nothing stored under the dead key

    # The same client with the new salt saves normally.
    phone.headers["X-Vault-Salt"] = NEW_SALT
    assert phone.post("/api/evidence/entries", json=BLOB).status_code == 200


def test_a_write_without_the_header_is_refused_and_says_why():
    c = with_pin(register_and_login("survivor_a"))
    del c.headers["X-Vault-Salt"]
    r = c.post("/api/evidence/entries", json=BLOB)
    assert r.status_code == 428
    assert r.json()["detail"]["code"] == "vault_key_missing"
    assert entry_count() == 0


def test_another_accounts_salt_does_not_count():
    a = with_pin(register_and_login("survivor_a"), salt=TEST_SALT)
    with_pin(register_and_login("survivor_b"), salt="b3RoZXI")
    a.headers["X-Vault-Salt"] = "b3RoZXI"
    assert a.post("/api/evidence/entries", json=BLOB).status_code == 409


def test_reads_and_deletes_still_work_from_a_tab_with_an_old_pin():
    """Deleting needs no key, and is the user's choice whichever tab it came from."""
    c = with_pin(register_and_login("survivor_a"), key_check=KEY_CHECK)
    entry = c.post("/api/evidence/entries", json=BLOB).json()["id"]
    c.headers["X-Vault-Salt"] = "c3RhbGU"
    assert c.get("/api/evidence/entries").status_code == 200
    assert c.delete(f"/api/evidence/entries/{entry}").status_code == 200


def test_a_write_and_a_pin_change_take_turns_on_the_user_row():
    """The lock is what closes the gap between the PIN change's read and its commit."""
    c = with_pin(register_and_login("survivor_a"))
    with SessionLocal() as db:
        user_id = db.scalar(select(User.id))
    acquired: list[float] = []

    def second_writer() -> None:
        with SessionLocal() as db2:
            lock_user(db2, db2.get(User, user_id))
            acquired.append(time.monotonic())
            db2.rollback()

    with SessionLocal() as db1:
        lock_user(db1, db1.get(User, user_id))
        worker = threading.Thread(target=second_writer)
        worker.start()
        time.sleep(0.4)
        assert acquired == []  # still waiting on the first lock
        released = time.monotonic()
        db1.commit()
    worker.join(timeout=5)
    assert acquired and acquired[0] >= released
    assert c.get("/api/evidence/salt").json()["salt"] == TEST_SALT
