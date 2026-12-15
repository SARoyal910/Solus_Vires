"""The name a contact knows the survivor by (known_as), and the nickname that stays private.

Invites, alerts and "all clear" messages used to name the survivor only by
username. Each contact can now be given the name they know the survivor by,
encrypted at rest. The contact's nickname is the survivor's own label and
must never reach the contact or the email provider.
"""

import base64
import uuid

import pytest
from sqlalchemy import text
from test_checkin import _make_everyone_overdue

from app.core.db import SessionLocal, engine
from app.models.checkin import PushSubscription
from app.services import checkin as checkin_service
from app.services.checkin import CheckinService, make_contact_token
from conftest import register_and_login

KEY = base64.urlsafe_b64encode(b"\x09" * 32).decode()


@pytest.fixture
def outbox(monkeypatch, settings_env):
    settings_env(CONTACT_NOTE_KEY=KEY)
    sent = {"email": [], "push": []}
    monkeypatch.setattr(checkin_service, "send_email", lambda **kw: sent["email"].append(kw) or "brevo")
    monkeypatch.setattr(checkin_service, "send_push", lambda sub, **kw: sent["push"].append(kw) or True)
    return sent


def _add(s, nickname, email, known_as=None):
    body = {"nickname": nickname, "contact_email": email}
    if known_as is not None:
        body["known_as"] = known_as
    return s.post("/api/checkin/contacts", json=body)


def _accept(s, contact_id):
    token = make_contact_token(uuid.UUID(contact_id))
    assert s.post(f"/api/checkin/invite/{token}/accept").status_code == 200
    return token


def _everything_sent(sent):
    return repr(sent["email"]) + repr(sent["push"])


def test_invite_uses_the_known_name_and_never_the_nickname(outbox):
    s = register_and_login("dolo_1")
    r = _add(s, "Mum (don't tell Dad)", "mum@example.com", known_as="Sam Rivera")
    assert r.status_code == 200
    assert r.json()["known_as"] == "Sam Rivera"

    (invite,) = outbox["email"]
    assert invite["subject"] == "Sam Rivera added you as a safety check-in contact"
    assert "Sam Rivera has added you" in invite["html_content"]
    assert "dolo_1" not in invite["subject"] + invite["html_content"]
    # The nickname is the survivor's private label: not in the To line, not anywhere.
    assert invite["to_name"] == ""
    assert "Mum" not in _everything_sent(outbox)


def test_without_a_known_name_emails_use_the_username_and_still_hide_the_nickname(outbox):
    s = register_and_login("dolo_2")
    r = _add(s, "Me", "me@example.com")
    assert r.status_code == 200 and r.json()["known_as"] is None
    (invite,) = outbox["email"]
    assert invite["subject"] == "dolo_2 added you as a safety check-in contact"
    assert invite["to_name"] == ""


def test_the_name_is_encrypted_at_rest_and_bound_to_its_contact(outbox):
    s = register_and_login("dolo_3")
    a = _add(s, "a", "a@example.com", known_as="Sam Rivera").json()
    b = _add(s, "b", "b@example.com", known_as="Sammy").json()
    with engine.connect() as conn:
        rows = dict(
            conn.execute(text("SELECT id::text, known_as FROM trusted_contacts WHERE id::text IN (:a, :b)"),
                         {"a": a["id"], "b": b["id"]}).all()
        )
    assert all(v.startswith("v1:") for v in rows.values())
    assert "Sam" not in repr(rows)
    # Swapping the sealed values between contacts must not decrypt as the other's name.
    with engine.begin() as conn:
        conn.execute(text("UPDATE trusted_contacts SET known_as = :v WHERE id::text = :id"),
                     {"v": rows[b["id"]], "id": a["id"]})
    listed = {c["id"]: c["known_as"] for c in s.get("/api/checkin/contacts").json()}
    assert listed[a["id"]] is None and listed[b["id"]] == "Sammy"


def test_each_contact_hears_the_name_they_know_across_alert_push_and_all_clear(outbox):
    s = register_and_login("dolo_4")
    mum = _add(s, "Mum", "mum@example.com", known_as="Sammy").json()
    boss = _add(s, "Boss", "boss@example.com", known_as="Samantha Rivera").json()
    plain = _add(s, "Neighbour", "n@example.com").json()
    tokens = {c["id"]: _accept(s, c["id"]) for c in (mum, boss, plain)}
    with SessionLocal() as db:
        for c in (mum, boss):
            db.add(PushSubscription(trusted_contact_id=uuid.UUID(c["id"]), endpoint=f"https://push.example/{c['id']}",
                                    p256dh="k", auth="a"))
        db.commit()
    s.put("/api/checkin/schedule", json={"active": True, "interval_hours": 24, "grace_hours": 6})
    outbox["email"].clear()

    _make_everyone_overdue()
    CheckinService().run_due_alerts_once()
    by_address = {e["to_email"]: e for e in outbox["email"]}
    assert by_address["mum@example.com"]["subject"] == "Check-in alert: Sammy missed a check-in"
    assert "Sammy hasn't checked in" in by_address["mum@example.com"]["html_content"]
    assert by_address["boss@example.com"]["subject"] == "Check-in alert: Samantha Rivera missed a check-in"
    assert by_address["n@example.com"]["subject"] == "Check-in alert: dolo_4 missed a check-in"
    assert sorted(p["body"].split(" missed")[0] for p in outbox["push"]) == ["Samantha Rivera", "Sammy"]
    # One contact's name for the survivor never reaches another contact.
    assert "Samantha" not in repr(by_address["mum@example.com"]) and "Sammy" not in repr(by_address["n@example.com"])
    assert all(e["to_name"] == "" for e in outbox["email"])

    # The contact's own page names the survivor the same way.
    assert s.get(f"/api/checkin/invite/{tokens[mum['id']]}").json()["survivor_name"] == "Sammy"
    assert s.get(f"/api/checkin/invite/{tokens[plain['id']]}").json()["survivor_name"] == "dolo_4"

    outbox["email"].clear()
    outbox["push"].clear()
    with engine.connect() as conn:
        user_id = conn.execute(text("SELECT id FROM users WHERE username = 'dolo_4'")).scalar()
    CheckinService().send_stand_down(user_id, "checked_in")
    by_address = {e["to_email"]: e for e in outbox["email"]}
    assert by_address["mum@example.com"]["subject"] == "Sammy checked in"
    assert "Sammy checked in. Alerts have stopped." in [p["body"] for p in outbox["push"]]


def test_the_name_can_be_changed_and_cleared(outbox):
    s = register_and_login("dolo_5")
    c = _add(s, "Jo", "jo@example.com").json()
    r = s.put(f"/api/checkin/contacts/{c['id']}/known-as", json={"known_as": "  Sam   R.  "})
    assert r.status_code == 200 and r.json()["known_as"] == "Sam R."
    outbox["email"].clear()
    s.post(f"/api/checkin/contacts/{c['id']}/resend")
    assert outbox["email"][0]["subject"].startswith("Sam R. added you")

    r = s.put(f"/api/checkin/contacts/{c['id']}/known-as", json={"known_as": ""})
    assert r.status_code == 200 and r.json()["known_as"] is None
    with engine.connect() as conn:
        stored = conn.execute(
            text("SELECT known_as FROM trusted_contacts WHERE id::text = :id"), {"id": c["id"]}
        ).scalar()
    assert stored is None


def test_only_the_owner_can_set_a_contacts_name(outbox):
    owner = register_and_login("dolo_6")
    other = register_and_login("dolo_7")
    c = _add(owner, "Jo", "jo@example.com").json()
    assert other.put(f"/api/checkin/contacts/{c['id']}/known-as", json={"known_as": "x"}).status_code == 404


def test_the_name_is_escaped_in_email_html(outbox):
    s = register_and_login("dolo_8")
    assert _add(s, "Jo", "jo@example.com", known_as='<a href="https://evil.example">Sam</a>').status_code == 200
    html = outbox["email"][0]["html_content"]
    assert "<a href=\"https://evil.example\">" not in html
    assert "&lt;a href=&quot;https://evil.example&quot;&gt;Sam&lt;/a&gt;" in html


@pytest.mark.parametrize(
    "bad",
    [
        "Sam‮oreviR",  # a right-to-left override that disguises the text
        "Sam\x00",
        "S" * 61,
    ],
)
def test_names_that_could_break_or_disguise_an_email_are_refused(outbox, bad):
    s = register_and_login("dolo_9")
    assert _add(s, "Jo", "jo@example.com", known_as=bad).status_code == 422
    assert outbox["email"] == []  # nothing stored, no invite sent
    assert s.get("/api/checkin/contacts").json() == []


def test_line_breaks_are_folded_so_a_name_cannot_add_an_email_header(outbox):
    s = register_and_login("dolo_11")
    r = _add(s, "Jo", "jo@example.com", known_as="Sam\r\nBcc: someone@example.com")
    assert r.status_code == 200 and r.json()["known_as"] == "Sam Bcc: someone@example.com"
    subject = outbox["email"][0]["subject"]
    assert "\n" not in subject and "\r" not in subject


def test_without_the_server_key_the_name_is_refused_but_contacts_still_work(outbox, settings_env):
    settings_env(CONTACT_NOTE_KEY=None)
    s = register_and_login("dolo_10")
    assert _add(s, "Jo", "jo@example.com", known_as="Sam").status_code == 503
    assert s.get("/api/checkin/contacts").json() == []
    assert _add(s, "Jo", "jo@example.com").status_code == 200
