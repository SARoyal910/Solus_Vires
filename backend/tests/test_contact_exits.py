"""How a trusted contact finds their way back, and out.

One-click Unsubscribe on every check-in email (RFC 8058), "Lost your link?"
for a contact who no longer has the invite, the plain-text part of every
email, and Postmark's per-message tracking switch.
"""

import uuid

import httpx
from test_checkin import _make_everyone_overdue

from app.core import notifications
from app.core.db import SessionLocal
from app.models.checkin import PushSubscription
from app.services import checkin as checkin_service
from app.services.checkin import CheckinService, make_contact_token
from conftest import make_client, register_and_login

BREVO = "https://api.brevo.com/v3/smtp/email"
POSTMARK = "https://api.postmarkapp.com/email"


def _outbox(monkeypatch):
    sent = []
    monkeypatch.setattr(checkin_service, "send_email", lambda **kw: sent.append(kw) or "brevo")
    monkeypatch.setattr(checkin_service, "send_push", lambda sub, **kw: True)
    return sent


def _contact(s, email, nickname="Jo", accept=True):
    c = s.post("/api/checkin/contacts", json={"nickname": nickname, "contact_email": email}).json()
    token = make_contact_token(uuid.UUID(c["id"]))
    if accept:
        assert s.post(f"/api/checkin/invite/{token}/accept").status_code == 200
    return c, token


# ---------- The plain-text part and provider payloads ----------


def test_text_version_keeps_paragraphs_and_link_addresses():
    text = notifications.html_to_text(
        '<p>Sam &amp; co added you,\n    a private site.</p><p><a href="https://x.test/p?token=a.b">Open it</a></p>'
        '<p>See <a href="https://x.test/about.html">https://x.test/about.html</a>.</p>'
    )
    assert text == "Sam & co added you, a private site.\n\nOpen it: https://x.test/p?token=a.b\n\nSee https://x.test/about.html.\n"


def _capture_provider(monkeypatch, url):
    calls = []

    def fake(u, headers, json, timeout):
        calls.append(json)
        return httpx.Response(200 if u == url else 500, request=httpx.Request("POST", u))

    monkeypatch.setattr(notifications.httpx, "post", fake)
    return calls


def test_brevo_gets_a_text_part_and_the_extra_headers(settings_env, monkeypatch):
    settings_env(BREVO_API_KEY="b", POSTMARK_SERVER_TOKEN=None)
    calls = _capture_provider(monkeypatch, BREVO)
    notifications.send_email(
        to_email="jo@example.com", to_name="", subject="S", html_content="<p>Hello <b>there</b></p>",
        headers={"List-Unsubscribe": "<https://x.test/u>"},
    )
    (body,) = calls
    assert body["textContent"] == "Hello there\n"
    assert body["headers"] == {"List-Unsubscribe": "<https://x.test/u>"}


def test_postmark_gets_a_text_part_headers_and_no_tracking(settings_env, monkeypatch):
    settings_env(BREVO_API_KEY=None, POSTMARK_SERVER_TOKEN="p")
    calls = _capture_provider(monkeypatch, POSTMARK)
    notifications.send_email(
        to_email="jo@example.com", to_name="", subject="S", html_content="<p>Hi</p>",
        headers={"List-Unsubscribe-Post": "List-Unsubscribe=One-Click"},
    )
    (body,) = calls
    assert body["TextBody"] == "Hi\n"
    assert body["Headers"] == [{"Name": "List-Unsubscribe-Post", "Value": "List-Unsubscribe=One-Click"}]
    assert body["TrackOpens"] is False and body["TrackLinks"] == "None"


def test_brevo_payload_has_no_headers_key_when_there_are_none(settings_env, monkeypatch):
    settings_env(BREVO_API_KEY="b", POSTMARK_SERVER_TOKEN=None)
    calls = _capture_provider(monkeypatch, BREVO)
    notifications.send_email(to_email="jo@example.com", to_name="", subject="S", html_content="<p>Hi</p>")
    assert "headers" not in calls[0]


# ---------- One-click Unsubscribe ----------


def _unsubscribe_header_token(email_kwargs) -> str:
    headers = email_kwargs["headers"]
    assert headers["List-Unsubscribe-Post"] == "List-Unsubscribe=One-Click"
    url = headers["List-Unsubscribe"].strip("<>")
    assert url.startswith("http") and url.endswith("/unsubscribe")
    return url.split("/invite/")[1].rsplit("/unsubscribe", 1)[0]


def test_every_check_in_email_carries_that_contacts_unsubscribe(monkeypatch):
    sent = _outbox(monkeypatch)
    s = register_and_login("exits_1")
    _, token_a = _contact(s, "a@example.com")
    _, token_b = _contact(s, "b@example.com")
    assert [_unsubscribe_header_token(e) for e in sent] == [token_a, token_b]  # the two invites

    s.put("/api/checkin/schedule", json={"active": True, "interval_hours": 24, "grace_hours": 6})
    sent.clear()
    _make_everyone_overdue()
    CheckinService().run_due_alerts_once()
    by_address = {e["to_email"]: _unsubscribe_header_token(e) for e in sent}
    assert by_address == {"a@example.com": token_a, "b@example.com": token_b}


def test_invite_tells_them_to_keep_it_and_where_to_get_the_link_again(monkeypatch, settings_env):
    settings_env(BREVO_SENDER_EMAIL="alerts@solusvires.test")
    sent = _outbox(monkeypatch)
    s = register_and_login("exits_2")
    _contact(s, "a@example.com", accept=False)
    html = sent[0]["html_content"]
    assert "add alerts@solusvires.test to your contacts" in html
    assert "/checkin-invite.html\">" in html  # the lost-link page, with no token


def test_one_click_unsubscribe_stops_alerts_and_removes_devices(monkeypatch):
    sent = _outbox(monkeypatch)
    s = register_and_login("exits_3")
    c, token = _contact(s, "a@example.com")
    _contact(s, "b@example.com")
    with SessionLocal() as db:
        db.add(PushSubscription(
            trusted_contact_id=uuid.UUID(c["id"]), endpoint="https://push.test/1", p256dh="k", auth="a"
        ))
        db.commit()

    # What Gmail sends (RFC 8058): a form POST, from Google's servers, no cookies.
    r = make_client().post(
        f"/api/checkin/invite/{token}/unsubscribe",
        content="List-Unsubscribe=One-Click",
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    assert r.status_code == 200 and r.json() == {"status": "revoked"}
    statuses = {x["contact_email"]: x["status"] for x in s.get("/api/checkin/contacts").json()}
    assert statuses == {"a@example.com": "revoked", "b@example.com": "accepted"}
    with SessionLocal() as db:
        assert db.query(PushSubscription).count() == 0

    s.put("/api/checkin/schedule", json={"active": True, "interval_hours": 24, "grace_hours": 6})
    sent.clear()
    _make_everyone_overdue()
    CheckinService().run_due_alerts_once()
    assert [e["to_email"] for e in sent] == ["b@example.com"]


def test_unsubscribe_needs_a_post_and_a_real_token():
    s = register_and_login("exits_4")
    _, token = _contact(s, "a@example.com")
    # A link scanner following the URL must not unsubscribe anyone. The code
    # is 405 from the API alone, or 404 where the app also serves the pages
    # (preview, CI) and the page route answers GETs; either way it's refused.
    assert make_client().get(f"/api/checkin/invite/{token}/unsubscribe").status_code in (404, 405)
    assert s.get("/api/checkin/contacts").json()[0]["status"] == "accepted"
    assert make_client().post(f"/api/checkin/invite/{token[:-1]}0/unsubscribe").status_code == 404


# ---------- Lost your link? ----------


def _ask(client, email):
    return client.post("/api/checkin/contact-links", json={"email": email})


def test_lost_link_emails_every_current_link_for_that_address(monkeypatch, settings_env):
    settings_env(CONTACT_NOTE_KEY=None)
    sent = _outbox(monkeypatch)
    first = register_and_login("exits_5")
    _, t1 = _contact(first, "Pat@Example.com")
    second = register_and_login("exits_6")
    _, t2 = _contact(second, "pat@example.com", accept=False)
    third = register_and_login("exits_7")
    _, t3 = _contact(third, "pat@example.com")
    make_client().post(f"/api/checkin/invite/{t3}/stop")
    sent.clear()

    r = _ask(make_client(), "PAT@example.COM")
    assert r.status_code == 200 and r.json() == {"ok": True}
    (email,) = sent
    assert email["to_email"] == "Pat@example.com"  # the domain was lowercased when saved and email["to_name"] == ""
    html = email["html_content"]
    assert t1 in html and t2 in html
    assert t3 not in html  # someone who stopped comes back only through a new invite
    assert "exits_5" in html and "exits_6" in html


def test_lost_link_answers_the_same_for_an_unknown_address(monkeypatch):
    sent = _outbox(monkeypatch)
    s = register_and_login("exits_8")
    _contact(s, "known@example.com")
    sent.clear()
    known = _ask(make_client(), "known@example.com")
    unknown = _ask(make_client(), "nobody@example.com")
    assert (known.status_code, known.json()) == (unknown.status_code, unknown.json()) == (200, {"ok": True})
    assert [e["to_email"] for e in sent] == ["known@example.com"]


def test_lost_link_sends_one_email_an_hour_per_address(monkeypatch):
    sent = _outbox(monkeypatch)
    s = register_and_login("exits_9")
    _contact(s, "a@example.com")
    sent.clear()
    assert _ask(make_client(), "a@example.com").status_code == 200
    assert _ask(make_client(), "A@example.com").status_code == 200
    assert len(sent) == 1


def test_lost_link_is_rate_limited_per_visitor(monkeypatch):
    _outbox(monkeypatch)
    client = make_client()
    codes = [_ask(client, f"x{i}@example.com").status_code for i in range(6)]
    assert codes == [200] * 5 + [429]


def test_lost_link_refuses_something_that_isnt_an_address():
    assert _ask(make_client(), "not an address").status_code == 422
