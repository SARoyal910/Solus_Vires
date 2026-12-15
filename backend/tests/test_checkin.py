import uuid
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import HTTPException

from app.core.db import SessionLocal
from app.core.notifications import PushSubscriptionExpired
from app.models.checkin import CheckinSchedule, PushSubscription
from app.services import checkin as checkin_service
from app.services.checkin import CheckinService, _parse_contact_token, make_contact_token
from conftest import register_and_login


def test_contact_token_round_trips():
    contact_id = uuid.uuid4()
    assert _parse_contact_token(make_contact_token(contact_id)) == contact_id


@pytest.mark.parametrize(
    "mangle",
    [
        lambda t: t[:-1] + ("0" if t[-1] != "0" else "1"),  # flipped signature
        lambda t: f"{uuid.uuid4()}.{t.rsplit('.', 1)[1]}",  # signature from another contact
        lambda t: t.split(".")[0],  # no signature
        lambda t: "not-a-token",
    ],
)
def test_tampered_contact_tokens_are_rejected(mangle):
    token = make_contact_token(uuid.uuid4())
    with pytest.raises(HTTPException) as exc:
        _parse_contact_token(mangle(token))
    assert exc.value.status_code == 404


def _schedule(active=True, deadline_offset_hours=0.0, grace_hours=6):
    now = datetime.now(timezone.utc)
    return CheckinSchedule(
        active=active,
        interval_hours=24,
        grace_hours=grace_hours,
        next_deadline_at=now + timedelta(hours=deadline_offset_hours),
    )


def test_not_overdue_before_deadline():
    assert not CheckinService.is_overdue(_schedule(deadline_offset_hours=1))


def test_not_overdue_inside_grace_period():
    assert not CheckinService.is_overdue(_schedule(deadline_offset_hours=-5, grace_hours=6))


def test_overdue_after_grace_period():
    assert CheckinService.is_overdue(_schedule(deadline_offset_hours=-7, grace_hours=6))


def test_inactive_schedule_is_never_overdue():
    assert not CheckinService.is_overdue(_schedule(active=False, deadline_offset_hours=-100))


def test_invite_link_flow():
    survivor = register_and_login("survivor_a")
    contact = survivor.post(
        "/api/checkin/contacts", json={"nickname": "Jo", "contact_email": "jo@example.com"}
    ).json()
    assert contact["status"] == "pending"

    token = make_contact_token(uuid.UUID(contact["id"]))
    info = survivor.get(f"/api/checkin/invite/{token}").json()
    assert info["survivor_name"] == "survivor_a"

    assert survivor.post(f"/api/checkin/invite/{token}/accept").status_code == 200
    assert survivor.get("/api/checkin/contacts").json()[0]["status"] == "accepted"


def test_checkin_moves_the_deadline_forward():
    survivor = register_and_login("survivor_a")
    survivor.put("/api/checkin/schedule", json={"active": True, "interval_hours": 24, "grace_hours": 6})
    first = survivor.get("/api/checkin/schedule").json()["next_deadline_at"]
    after = survivor.post("/api/checkin/schedule/checkin").json()["next_deadline_at"]
    assert after >= first


SUBSCRIPTION = {"endpoint": "https://push.example/device-1", "keys": {"p256dh": "key-1", "auth": "auth-1"}}


def _accepted_contact(survivor_name: str):
    survivor = register_and_login(survivor_name)
    contact = survivor.post(
        "/api/checkin/contacts", json={"nickname": "Jo", "contact_email": "jo@example.com"}
    ).json()
    token = make_contact_token(uuid.UUID(contact["id"]))
    survivor.post(f"/api/checkin/invite/{token}/accept")
    return survivor, token


def _make_everyone_overdue():
    with SessionLocal() as db:
        db.query(CheckinSchedule).update(
            {
                CheckinSchedule.active: True,
                CheckinSchedule.next_deadline_at: datetime.now(timezone.utc) - timedelta(days=2),
                CheckinSchedule.last_alert_sent_at: None,
            }
        )
        db.commit()


def test_one_phone_can_be_the_contact_for_two_survivors(monkeypatch):
    """H4: subscribing under a second invite must not steal the device from the first."""
    sent = []
    monkeypatch.setattr(checkin_service, "send_push", lambda sub, **kw: sent.append((sub.endpoint, kw["body"])))
    monkeypatch.setattr(checkin_service, "send_email", lambda **kw: None)

    survivor_a, token_a = _accepted_contact("survivor_a")
    survivor_b, token_b = _accepted_contact("survivor_b")
    assert survivor_a.post(f"/api/checkin/invite/{token_a}/subscribe", json=SUBSCRIPTION).status_code == 200
    assert survivor_b.post(f"/api/checkin/invite/{token_b}/subscribe", json=SUBSCRIPTION).status_code == 200

    assert survivor_a.get("/api/checkin/contacts").json()[0]["subscribed_devices"] == 1
    assert survivor_b.get("/api/checkin/contacts").json()[0]["subscribed_devices"] == 1

    for survivor in (survivor_a, survivor_b):
        survivor.put("/api/checkin/schedule", json={"active": True, "interval_hours": 24, "grace_hours": 6})
    _make_everyone_overdue()
    CheckinService().run_due_alerts_once()

    assert sorted(body.split(".")[0] for _, body in sent) == [
        "survivor_a missed a scheduled check-in",
        "survivor_b missed a scheduled check-in",
    ]


def test_resubscribing_is_idempotent_and_refreshes_keys_everywhere():
    survivor_a, token_a = _accepted_contact("survivor_a")
    survivor_b, token_b = _accepted_contact("survivor_b")
    survivor_a.post(f"/api/checkin/invite/{token_a}/subscribe", json=SUBSCRIPTION)
    survivor_b.post(f"/api/checkin/invite/{token_b}/subscribe", json=SUBSCRIPTION)

    rotated = {**SUBSCRIPTION, "keys": {"p256dh": "key-2", "auth": "auth-2"}}
    survivor_a.post(f"/api/checkin/invite/{token_a}/subscribe", json=rotated)

    with SessionLocal() as db:
        rows = db.query(PushSubscription).all()
        assert len(rows) == 2
        assert {(r.p256dh, r.auth) for r in rows} == {("key-2", "auth-2")}


def test_expired_device_is_removed_for_every_contact(monkeypatch):
    def expired(sub, **kw):
        raise PushSubscriptionExpired()

    monkeypatch.setattr(checkin_service, "send_push", expired)
    monkeypatch.setattr(checkin_service, "send_email", lambda **kw: None)
    survivor_a, token_a = _accepted_contact("survivor_a")
    survivor_b, token_b = _accepted_contact("survivor_b")
    survivor_a.post(f"/api/checkin/invite/{token_a}/subscribe", json=SUBSCRIPTION)
    survivor_b.post(f"/api/checkin/invite/{token_b}/subscribe", json=SUBSCRIPTION)
    survivor_a.put("/api/checkin/schedule", json={"active": True, "interval_hours": 24, "grace_hours": 6})
    _make_everyone_overdue()

    CheckinService().run_due_alerts_once()

    assert survivor_b.get("/api/checkin/contacts").json()[0]["subscribed_devices"] == 0


def test_alerts_point_contacts_to_guidance(monkeypatch):
    pushes, emails = [], []
    monkeypatch.setattr(checkin_service, "send_push", lambda sub, **kw: pushes.append(kw))
    monkeypatch.setattr(checkin_service, "send_email", lambda **kw: emails.append(kw))
    survivor, token = _accepted_contact("survivor_a")
    survivor.post(f"/api/checkin/invite/{token}/subscribe", json=SUBSCRIPTION)
    survivor.put("/api/checkin/schedule", json={"active": True, "interval_hours": 24, "grace_hours": 6})
    _make_everyone_overdue()

    CheckinService().run_due_alerts_once()

    # The notification opens the contact's own page: the alert, the same
    # "next ten minutes" guidance, "I've got this", and stop.
    assert pushes[0]["url"].endswith(f"/checkin-invite.html?token={token}")
    alert = emails[-1]["html_content"]
    assert "/if-you-get-an-alert.html" in alert
    assert "every 6 hours" in alert


def _set_last_checkin(hours_ago: float) -> None:
    with SessionLocal() as db:
        db.query(CheckinSchedule).update(
            {CheckinSchedule.last_checkin_at: datetime.now(timezone.utc) - timedelta(hours=hours_ago)}
        )
        db.commit()


def _deadline(survivor) -> datetime:
    return datetime.fromisoformat(survivor.get("/api/checkin/schedule").json()["next_deadline_at"])


def test_shortening_the_interval_moves_the_deadline():
    """M4: 1 week -> 12 hours must not leave the week-long deadline in place."""
    survivor = register_and_login("survivor_a")
    survivor.put("/api/checkin/schedule", json={"active": True, "interval_hours": 168, "grace_hours": 6})
    _set_last_checkin(hours_ago=2)

    survivor.put("/api/checkin/schedule", json={"active": True, "interval_hours": 12, "grace_hours": 6})

    expected = datetime.now(timezone.utc) + timedelta(hours=10)
    assert abs(_deadline(survivor) - expected) < timedelta(minutes=1)


def test_lengthening_the_interval_moves_the_deadline_out():
    survivor = register_and_login("survivor_a")
    survivor.put("/api/checkin/schedule", json={"active": True, "interval_hours": 12, "grace_hours": 6})
    survivor.put("/api/checkin/schedule", json={"active": True, "interval_hours": 48, "grace_hours": 6})
    expected = datetime.now(timezone.utc) + timedelta(hours=48)
    assert abs(_deadline(survivor) - expected) < timedelta(minutes=1)


def test_a_shortened_interval_never_puts_the_deadline_in_the_past():
    survivor = register_and_login("survivor_a")
    survivor.put("/api/checkin/schedule", json={"active": True, "interval_hours": 168, "grace_hours": 6})
    _set_last_checkin(hours_ago=30)

    response = survivor.put("/api/checkin/schedule", json={"active": True, "interval_hours": 12, "grace_hours": 6})

    assert abs(_deadline(survivor) - datetime.now(timezone.utc)) < timedelta(minutes=1)
    assert response.json()["overdue"] is False  # the grace period still runs first


def test_email_is_sent_even_when_push_succeeds(monkeypatch):
    """D4: email is not a fallback; every alert goes by both channels."""
    survivor, token = _accepted_contact("survivor_a")
    survivor.post(f"/api/checkin/invite/{token}/subscribe", json=SUBSCRIPTION)
    survivor.put("/api/checkin/schedule", json={"active": True, "interval_hours": 24, "grace_hours": 6})
    _make_everyone_overdue()
    pushes, emails = [], []
    monkeypatch.setattr(checkin_service, "send_push", lambda sub, **kw: pushes.append(kw) or True)
    monkeypatch.setattr(checkin_service, "send_email", lambda **kw: emails.append(kw) or True)

    CheckinService().run_due_alerts_once()

    assert len(pushes) == 1 and len(emails) == 1
    assert "repeats every 6 hours until they check in" in pushes[0]["body"]


def test_repeat_alerts_resend_email_after_the_repeat_window(monkeypatch):
    survivor, _ = _accepted_contact("survivor_a")
    survivor.put("/api/checkin/schedule", json={"active": True, "interval_hours": 24, "grace_hours": 6})
    _make_everyone_overdue()
    emails = []
    monkeypatch.setattr(checkin_service, "send_email", lambda **kw: emails.append(kw) or True)

    CheckinService().run_due_alerts_once()
    CheckinService().run_due_alerts_once()  # inside the repeat window: nothing new
    assert len(emails) == 1

    with SessionLocal() as db:
        db.query(CheckinSchedule).update(
            {CheckinSchedule.last_alert_sent_at: datetime.now(timezone.utc) - timedelta(hours=7)}
        )
        db.commit()
    CheckinService().run_due_alerts_once()
    assert len(emails) == 2


@pytest.mark.parametrize(
    ("interval_hours", "grace_hours", "expected"),
    [
        (1, 0, 200),  # shortest schedule, no extra time
        (336, 168, 200),  # 14 days, 7 days of extra time
        (8, 2, 200),  # any whole hour in between
        (0, 6, 422),
        (337, 6, 422),
        (24, -1, 422),
        (24, 169, 422),
        (1.5, 6, 422),
    ],
)
def test_schedule_accepts_any_whole_hour_within_limits(interval_hours, grace_hours, expected):
    """html/checkin-duration.js offers exactly this range; the server is the real check."""
    survivor = register_and_login("survivor_a")
    response = survivor.put(
        "/api/checkin/schedule",
        json={"active": False, "interval_hours": interval_hours, "grace_hours": grace_hours},
    )
    assert response.status_code == expected
    if expected == 200:
        saved = survivor.get("/api/checkin/schedule").json()
        assert (saved["interval_hours"], saved["grace_hours"]) == (interval_hours, grace_hours)
