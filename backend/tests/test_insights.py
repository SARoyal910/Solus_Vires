"""The operator's insights dashboard: right numbers, nothing personal, local only."""

from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.exc import InternalError

from app.core.config import get_settings
from app.core.db import SessionLocal
from app.insights_server import create_app
from app.models import CheckinAlertLog, CheckinSchedule, TrustedContact, User
from app.models.checkin import InviteEmail
from app.services.insights import WEEKS_SHOWN, HostFacts, collect, trigger_status

NOW = datetime.now(timezone.utc)
SECRET_NAMES = ["river-otter-71", "quiet-lantern", "Aunt Rosa", "rosa.private@example.org"]


def _seed() -> None:
    with SessionLocal() as db:
        recent = User(username=SECRET_NAMES[0], password_hash="x", created_at=NOW - timedelta(days=2),
                      last_login_at=NOW - timedelta(days=1))
        older = User(username=SECRET_NAMES[1], password_hash="x", created_at=NOW - timedelta(days=40),
                     last_login_at=NOW - timedelta(days=40), locked_until=NOW + timedelta(minutes=10))
        db.add_all([recent, older])
        db.flush()
        db.add_all([
            # Overdue: deadline plus grace is in the past, and already alerting.
            CheckinSchedule(user_id=recent.id, active=True, interval_hours=24, grace_hours=6,
                            next_deadline_at=NOW - timedelta(hours=7), alerts_sent_count=2),
            # Active, inside its grace period: not overdue.
            CheckinSchedule(user_id=older.id, active=True, interval_hours=24, grace_hours=6,
                            next_deadline_at=NOW - timedelta(hours=1)),
            TrustedContact(user_id=recent.id, nickname=SECRET_NAMES[2], contact_email=SECRET_NAMES[3],
                           status="pending", invited_at=NOW - timedelta(days=9)),
            TrustedContact(user_id=older.id, nickname="n", contact_email="c@example.org", status="accepted"),
            CheckinAlertLog(user_id=recent.id, kind="alert", alert_number=1, contacts_notified=2,
                            emails_sent=3, emails_via_fallback=1, pushes_sent=2, pushes_failed=0,
                            created_at=NOW - timedelta(days=1)),
            CheckinAlertLog(user_id=recent.id, kind="stand_down", emails_sent=2,
                            created_at=NOW - timedelta(hours=2)),
            # Older than a week: in the weekly chart, not in the 7-day sums.
            CheckinAlertLog(user_id=older.id, kind="alert", alert_number=1, emails_sent=5,
                            created_at=NOW - timedelta(days=20)),
            InviteEmail(user_id=recent.id, sent_at=NOW - timedelta(hours=3)),
        ])
        db.commit()


def _collect(**host):
    with SessionLocal() as db:
        return collect(db, get_settings(), host=HostFacts(**host), brevo_daily_cap=300, now=NOW)


def test_empty_database_gives_zeros_and_full_weeks() -> None:
    i = _collect()
    assert i.accounts_total == 0 and i.alerts_7d == 0 and i.brevo_emails_7d == 0
    assert len(i.signups_by_week) == WEEKS_SHOWN and all(w.count == 0 for w in i.signups_by_week)
    assert i.signups_by_week[-1].week_start.weekday() == 0  # Monday


def test_counts_match_what_was_stored() -> None:
    _seed()
    i = _collect(disk_used_percent=41.0)
    assert (i.accounts_total, i.accounts_new_7d, i.accounts_new_30d) == (2, 1, 1)
    assert (i.accounts_active_30d, i.accounts_locked_now) == (1, 1)
    assert (i.schedules_active, i.schedules_overdue_now, i.schedules_in_alert) == (2, 1, 1)
    assert i.contacts_by_status == {"pending": 1, "accepted": 1}
    assert i.contacts_pending_over_7d == 1
    assert (i.alerts_7d, i.stand_downs_7d) == (1, 1)
    assert (i.alert_emails_7d, i.alert_emails_fallback_7d) == (5, 1)
    assert i.invite_emails_24h == 1
    # Brevo carried 5 alert emails minus 1 through Postmark, plus 1 invite.
    assert i.brevo_emails_7d == 5
    assert sum(w.count for w in i.alerts_by_week) == 2
    assert sum(w.count for w in i.signups_by_week) == 2


def test_collect_cannot_write() -> None:
    with SessionLocal() as db:
        collect(db, get_settings(), host=HostFacts(), brevo_daily_cap=300, now=NOW)
        with pytest.raises(InternalError, match="read-only transaction"):
            db.execute(text("DELETE FROM users"))


def test_triggers_and_attention_read_the_numbers() -> None:
    _seed()
    i = _collect()
    by_name = {t.name: t for t in i.triggers}
    assert by_name["Accounts"].value == 2
    assert by_name["Droplet disk"].status == "unknown"
    assert any("went through Postmark" in item for item in i.attention)
    assert any("waited over a week" in item for item in i.attention)
    assert any("scripts/insights.sh" in item for item in i.attention)


def test_trigger_status_edges() -> None:
    assert trigger_status(None, 50) == "unknown"
    assert trigger_status(0, 50) == "ok"
    assert trigger_status(149, 200) == "ok"
    assert trigger_status(150, 200) == "watch"
    assert trigger_status(200, 200) == "watch"  # "more than 200" has not fired at exactly 200
    assert trigger_status(51, 50) == "act"


@pytest.fixture
def local_client() -> TestClient:
    return TestClient(create_app(), base_url="http://127.0.0.1:8200")


def test_page_shows_aggregates_and_nothing_personal(local_client: TestClient) -> None:
    _seed()
    response = local_client.get("/")
    assert response.status_code == 200
    assert "Needs attention" in response.text and "Scale triggers" in response.text
    for secret in SECRET_NAMES:
        assert secret not in response.text


def test_page_headers_lock_it_down(local_client: TestClient) -> None:
    response = local_client.get("/")
    csp = response.headers["content-security-policy"]
    assert "default-src 'none'" in csp and "script-src" not in csp
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["x-frame-options"] == "DENY"
    assert local_client.get("/insights.css").headers["content-type"].startswith("text/css")


def test_refuses_other_hosts_and_writes() -> None:
    # A rebinding attack arrives with the attacker's hostname in Host.
    rebound = TestClient(create_app(), base_url="http://attacker.example:8200")
    assert rebound.get("/").status_code == 400
    local = TestClient(create_app(), base_url="http://localhost:8200")
    assert local.post("/").status_code == 405
    assert local.get("/docs").status_code == 404
