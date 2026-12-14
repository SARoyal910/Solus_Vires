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
from app.services.insights import HostFacts, collect, trigger_status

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


def _collect(range_days: int = 30, **host):
    with SessionLocal() as db:
        return collect(db, get_settings(), host=HostFacts(**host), brevo_daily_cap=300, range_days=range_days, now=NOW)


def test_empty_database_gives_zeros_for_every_day() -> None:
    i = _collect(range_days=7)
    assert i.accounts_total == 0 and i.brevo_emails_7d == 0
    assert len(i.days) == 7 and i.days[-1] == NOW.date()
    assert all(v == 0 for series in i.daily.values() for v in series)
    assert i.accounts_by_day == [0] * 7


def test_counts_match_what_was_stored() -> None:
    _seed()
    i = _collect(disk_used_percent=41.0)
    assert (i.accounts_total, i.accounts_active_30d, i.accounts_locked_now) == (2, 1, 1)
    assert (i.schedules_active, i.schedules_overdue_now, i.schedules_in_alert) == (2, 1, 1)
    assert i.contacts_by_status == {"pending": 1, "accepted": 1}
    assert i.contacts_pending_over_7d == 1
    # The last 30 days: one sign-up, two alerts (1 and 20 days ago), one stand-down.
    assert (sum(i.daily["signups"]), sum(i.daily["alerts"]), sum(i.daily["stand_downs"])) == (1, 2, 1)
    # Brevo carried (3 - 1) + 2 + 5 alert-log emails; Postmark the other 1.
    assert (sum(i.daily["emails_brevo"]), sum(i.daily["emails_postmark"])) == (9, 1)
    # The account made 40 days ago falls in the previous 30-day period.
    assert i.previous["signups"] == 1
    assert (i.accounts_by_day[0], i.accounts_by_day[-1]) == (1, 2)
    # Last 7 days for the Brevo trigger: 3 + 2 alert emails, minus 1 via Postmark, plus 1 invite.
    assert (i.brevo_emails_7d, i.alert_emails_fallback_7d, i.invite_emails_24h) == (5, 1, 1)


def test_only_the_offered_ranges() -> None:
    with pytest.raises(ValueError):
        _collect(range_days=13)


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
    texts = {a.level: [] for a in i.attention}
    for a in i.attention:
        texts[a.level].append(a.text)
    assert any("went through Postmark" in t for t in texts["warning"])
    assert any("waited over a week" in t for t in texts["info"])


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


def test_summary_is_aggregates_and_nothing_personal(local_client: TestClient) -> None:
    _seed()
    for days in (7, 30, 90):
        response = local_client.get(f"/api/summary?days={days}")
        assert response.status_code == 200
        data = response.json()
        assert len(data["days"]) == days and data["accounts_total"] == 2
        for secret in SECRET_NAMES:
            assert secret not in response.text
    assert local_client.get("/api/summary?days=13").status_code == 400


def test_page_and_assets(local_client: TestClient) -> None:
    page = local_client.get("/")
    assert page.status_code == 200 and "/static/dashboard.js" in page.text
    assert local_client.get("/static/dashboard.js").headers["content-type"].startswith("text/javascript")
    assert local_client.get("/static/dashboard.css").headers["content-type"].startswith("text/css")
    assert local_client.get("/static/dashboard.html").status_code == 404
    assert local_client.get("/static/..%2Finsights_server.py").status_code == 404


def test_headers_lock_it_down(local_client: TestClient) -> None:
    response = local_client.get("/")
    csp = response.headers["content-security-policy"]
    assert "default-src 'none'" in csp and "script-src 'self'" in csp and "unsafe" not in csp
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["x-frame-options"] == "DENY"


def test_refuses_other_hosts_and_writes() -> None:
    # A rebinding attack arrives with the attacker's hostname in Host.
    rebound = TestClient(create_app(), base_url="http://attacker.example:8200")
    assert rebound.get("/api/summary").status_code == 400
    local = TestClient(create_app(), base_url="http://localhost:8200")
    assert local.post("/api/summary").status_code == 405
    assert local.get("/docs").status_code == 404
