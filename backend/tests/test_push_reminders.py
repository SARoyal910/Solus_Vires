"""Phone-only reminders 1 and 3 hours after the first alert (CHECKIN_PUSH_REMINDER_HOURS).

Email still repeats every CHECKIN_ALERT_REPEAT_HOURS, so the email quota is
unchanged; contacts with notifications on hear sooner in the first hours.
"""

import uuid
from datetime import datetime, timedelta, timezone

from test_checkin import _make_everyone_overdue

from app.core.config import _hours_list
from app.core.db import SessionLocal
from app.models.checkin import CheckinAlertLog, CheckinSchedule, PushSubscription
from app.services import checkin as checkin_service
from app.services.checkin import CheckinService, _hours_phrase, make_contact_token
from conftest import register_and_login


def _outbox(monkeypatch):
    sent = {"email": [], "push": []}
    monkeypatch.setattr(checkin_service, "send_email", lambda **kw: sent["email"].append(kw) or "brevo")
    monkeypatch.setattr(checkin_service, "send_push", lambda sub, **kw: sent["push"].append(kw) or True)
    return sent


def _overdue_survivor(name, with_device=("phone@example.com",), without_device=("mail@example.com",)):
    s = register_and_login(name)
    for email in (*with_device, *without_device):
        c = s.post("/api/checkin/contacts", json={"nickname": "c", "contact_email": email}).json()
        token = make_contact_token(uuid.UUID(c["id"]))
        assert s.post(f"/api/checkin/invite/{token}/accept").status_code == 200
        if email in with_device:
            with SessionLocal() as db:
                db.add(PushSubscription(trusted_contact_id=uuid.UUID(c["id"]), endpoint=f"https://push.test/{email}",
                                        p256dh="k", auth="a"))
                db.commit()
    s.put("/api/checkin/schedule", json={"active": True, "interval_hours": 24, "grace_hours": 6})
    _make_everyone_overdue()
    return s


def _first_alert_was(hours_ago: float) -> None:
    with SessionLocal() as db:
        db.query(CheckinSchedule).update(
            {CheckinSchedule.last_alert_sent_at: datetime.now(timezone.utc) - timedelta(hours=hours_ago)}
        )
        db.commit()


def _schedule():
    with SessionLocal() as db:
        return db.query(CheckinSchedule).one()


def _kinds():
    with SessionLocal() as db:
        return [e.kind for e in db.query(CheckinAlertLog).order_by(CheckinAlertLog.created_at).all()]


def _pass():
    CheckinService().run_due_alerts_once()


def test_reminders_go_to_phones_at_1_and_3_hours_and_email_stays_every_6(monkeypatch):
    sent = _outbox(monkeypatch)
    _overdue_survivor("remind_1")
    sent["email"].clear()

    _pass()  # the first alert: email to both, push to the phone
    assert sorted(e["to_email"] for e in sent["email"]) == ["mail@example.com", "phone@example.com"]
    assert len(sent["push"]) == 1
    first_alert = next(e for e in sent["email"] if e["to_email"] == "mail@example.com")["html_content"]
    assert "reminder on your phone 1 and 3 hours after this first alert" in first_alert

    def step(hours_ago):
        sent["email"].clear()
        sent["push"].clear()
        _first_alert_was(hours_ago)
        _pass()
        return len(sent["email"]), [p["title"] for p in sent["push"]]

    assert step(0.5) == (0, [])  # too soon
    assert step(1.1) == (0, ["Solus Vires check-in reminder"])  # phone only, no email
    assert "remind_1 still hasn't checked in" in sent["push"][0]["body"]
    assert step(1.2) == (0, [])  # not twice
    assert step(3.1) == (0, ["Solus Vires check-in reminder"])
    assert step(5.9) == (0, [])
    emails, pushes = step(6.1)  # the first repeat: the full alert again, by email and push
    assert emails == 2 and pushes == ["Solus Vires check-in alert 2"]
    assert "reminder on your phone" not in sent["email"][0]["html_content"]  # said once, in the first alert
    # step() moves the latest alert, so this is 1.2 hours after alert 2:
    # reminders follow only the first alert.
    assert step(1.2) == (0, [])
    assert _kinds() == ["alert", "reminder", "reminder", "alert"]


def test_a_late_pass_sends_one_reminder_not_a_burst(monkeypatch):
    sent = _outbox(monkeypatch)
    _overdue_survivor("remind_2")
    _pass()
    sent["push"].clear()
    _first_alert_was(4)  # the loop was down past both reminder times
    _pass()
    assert len(sent["push"]) == 1 and _schedule().push_reminders_sent == 2
    _pass()
    assert len(sent["push"]) == 1


def test_contacts_without_notifications_get_nothing_extra(monkeypatch):
    sent = _outbox(monkeypatch)
    _overdue_survivor("remind_3", with_device=())
    _pass()
    sent["email"].clear()
    sent["push"].clear()
    _first_alert_was(1.5)
    _pass()
    assert sent == {"email": [], "push": []}
    assert _kinds() == ["alert"]  # no empty "reminder" in the survivor's history
    assert _schedule().push_reminders_sent == 1


def test_ive_got_this_stops_the_reminders_but_not_the_alerts(monkeypatch):
    sent = _outbox(monkeypatch)
    s = _overdue_survivor("remind_4")
    _pass()
    token = make_contact_token(uuid.UUID(s.get("/api/checkin/contacts").json()[0]["id"]))
    assert s.post(f"/api/checkin/invite/{token}/ack").status_code == 200
    sent["push"].clear()
    _first_alert_was(1.5)
    _pass()
    assert sent["push"] == []
    _first_alert_was(6.5)
    _pass()
    assert [p["title"] for p in sent["push"]] == ["Solus Vires check-in alert 2"]


def test_checking_in_resets_the_reminders_for_next_time(monkeypatch):
    _outbox(monkeypatch)
    s = _overdue_survivor("remind_5")
    _pass()
    _first_alert_was(1.5)
    _pass()
    assert _schedule().push_reminders_sent == 1
    s.post("/api/checkin/schedule/checkin")
    assert _schedule().push_reminders_sent == 0


def test_the_reminder_hours_setting(settings_env, monkeypatch):
    assert _hours_list("3, 1,1, 0,-2") == (1, 3)
    assert _hours_list("") == ()
    assert _hours_phrase((1, 3)) == "1 and 3 hours" and _hours_phrase((1,)) == "1 hour"
    assert _hours_phrase((1, 2, 4)) == "1, 2 and 4 hours"

    # A reminder at or after the first repeat would never go out, so it isn't promised.
    settings_env(CHECKIN_PUSH_REMINDER_HOURS="1,7")
    sent = _outbox(monkeypatch)
    _overdue_survivor("remind_6")
    sent["email"].clear()
    _pass()
    assert "reminder on your phone 1 hour after this first alert" in sent["email"][0]["html_content"]


def test_an_empty_setting_turns_reminders_off(settings_env, monkeypatch):
    settings_env(CHECKIN_PUSH_REMINDER_HOURS="")
    sent = _outbox(monkeypatch)
    _overdue_survivor("remind_7")
    sent["email"].clear()
    _pass()
    assert "reminder on your phone" not in sent["email"][0]["html_content"]
    sent["push"].clear()
    _first_alert_was(1.5)
    _pass()
    assert sent["push"] == []
