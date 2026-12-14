"""Site-wide numbers for the operator's insights dashboard (docs/INSIGHTS.md).

Every value here is a count, a sum, or a yes/no about the whole site. Nothing
names, addresses or singles out a person: no usernames, no contact emails or
nicknames, no per-account rows, and no time finer than a day except "now".
That rule is what lets this sit beside THREAT_MODEL.md D8 (no access
history): it only reads what the site already stores and collects nothing new.

Page traffic is deliberately absent. nginx keeps no access logs, so the only
traffic numbers are Cloudflare's own aggregates (docs/INSIGHTS.md "Traffic").
"""

from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import func, literal_column, select, text
from sqlalchemy.orm import Session

from ..core.config import Settings
from ..models import CheckinAlertLog, CheckinSchedule, PushSubscription, TrustedContact, User
from ..models.auth import Session as LoginSession
from ..models.checkin import InviteEmail
from ..models.evidence import CaseProfile, EvidenceEntry
from ..models.vault import EvidenceAttachment, SafetyPlan

WEEKS_SHOWN = 12
GIB = 1024**3
# A trigger turns "watch" at 75% of its line: about a quarter of the way left to
# plan the next stage, without nagging for months beforehand (owner, 2026-12-14).
WATCH_FRACTION = 0.75


@dataclass(frozen=True)
class HostFacts:
    """What only the droplet knows, passed in by scripts/insights.sh. None = not supplied."""

    disk_used_percent: float | None = None
    newest_backup_age_hours: float | None = None
    containers: str | None = None


@dataclass(frozen=True)
class WeekCount:
    week_start: date
    count: int


@dataclass(frozen=True)
class Trigger:
    """One row of SCALE.md §9: a measured value against the line that starts the next stage."""

    name: str
    value: float | None
    threshold: float
    unit: str
    action: str
    status: str  # ok | watch | act | unknown


@dataclass(frozen=True)
class Insights:
    generated_at: datetime
    accounts_total: int
    accounts_new_7d: int
    accounts_new_30d: int
    accounts_active_30d: int
    accounts_locked_now: int
    sessions_active: int
    signups_by_week: list[WeekCount]
    schedules_active: int
    schedules_overdue_now: int
    schedules_in_alert: int
    contacts_by_status: dict[str, int]
    contacts_pending_over_7d: int
    contacts_with_push: int
    contacts_push_lost: int
    alerts_7d: int
    stand_downs_7d: int
    alert_emails_7d: int
    alert_emails_fallback_7d: int
    pushes_sent_7d: int
    pushes_failed_7d: int
    alerts_by_week: list[WeekCount]
    invite_emails_24h: int
    brevo_emails_7d: int
    brevo_daily_cap: int
    accounts_with_notes: int
    accounts_with_safety_plan: int
    accounts_with_profile: int
    attachments_count: int
    attachments_bytes: int
    database_bytes: int
    migration_version: str
    configured: dict[str, bool]
    host: HostFacts
    triggers: list[Trigger] = field(default_factory=list)
    attention: list[str] = field(default_factory=list)


def trigger_status(value: float | None, threshold: float) -> str:
    """ok, watch or act for one SCALE.md trigger; unknown when it can't be measured here.

    SCALE.md phrases every trigger as "more than <threshold>", so `act` is
    strictly above it. `watch` is the early warning: far enough ahead that a
    one-person project has time to plan the next stage before it is needed.
    """
    if value is None:
        return "unknown"
    if value > threshold:
        return "act"
    if value >= WATCH_FRACTION * threshold:
        return "watch"
    return "ok"


def _count(db: Session, stmt) -> int:
    return int(db.execute(stmt).scalar_one() or 0)


def _weekly(db: Session, column, since: datetime, now: datetime, *where) -> list[WeekCount]:
    """Counts per ISO week (Monday, UTC) for the last WEEKS_SHOWN weeks, zero-filled."""
    week = func.date_trunc("week", func.timezone("UTC", column))
    rows = db.execute(select(week, func.count()).where(column >= since, *where).group_by(week)).all()
    counts = {bucket.date(): n for bucket, n in rows}
    this_monday = now.date() - timedelta(days=now.weekday())
    starts = [this_monday - timedelta(weeks=i) for i in range(WEEKS_SHOWN - 1, -1, -1)]
    return [WeekCount(start, counts.get(start, 0)) for start in starts]


def collect(db: Session, settings: Settings, *, host: HostFacts, brevo_daily_cap: int,
            now: datetime | None = None) -> Insights:
    """Reads the whole picture in one read-only transaction.

    READ ONLY is enforced by Postgres, not by convention: a bug here that tried
    to write would fail instead of touching survivors' data.
    """
    db.execute(text("SET TRANSACTION READ ONLY"))
    now = now or datetime.now(timezone.utc)
    day, week, month = now - timedelta(days=1), now - timedelta(days=7), now - timedelta(days=30)
    weeks_ago = now - timedelta(weeks=WEEKS_SHOWN)

    def alert_sum(column, kind: str | None = None) -> int:
        stmt = select(func.coalesce(func.sum(column), 0)).where(CheckinAlertLog.created_at >= week)
        if kind:
            stmt = stmt.where(CheckinAlertLog.kind == kind)
        return _count(db, stmt)

    deadline_passed = (
        CheckinSchedule.next_deadline_at + literal_column("interval '1 hour'") * CheckinSchedule.grace_hours < now
    )
    contacts_by_status = dict(
        db.execute(select(TrustedContact.status, func.count()).group_by(TrustedContact.status)).all()
    )
    alert_emails_7d = alert_sum(CheckinAlertLog.emails_sent)
    alert_emails_fallback_7d = alert_sum(CheckinAlertLog.emails_via_fallback)
    invite_emails_24h = _count(db, select(func.count()).select_from(InviteEmail).where(InviteEmail.sent_at >= day))

    insights = Insights(
        generated_at=now,
        accounts_total=_count(db, select(func.count()).select_from(User)),
        accounts_new_7d=_count(db, select(func.count()).select_from(User).where(User.created_at >= week)),
        accounts_new_30d=_count(db, select(func.count()).select_from(User).where(User.created_at >= month)),
        accounts_active_30d=_count(db, select(func.count()).select_from(User).where(User.last_login_at >= month)),
        accounts_locked_now=_count(db, select(func.count()).select_from(User).where(User.locked_until > now)),
        sessions_active=_count(db, select(func.count()).select_from(LoginSession).where(LoginSession.expires_at > now)),
        signups_by_week=_weekly(db, User.created_at, weeks_ago, now),
        schedules_active=_count(db, select(func.count()).select_from(CheckinSchedule).where(CheckinSchedule.active)),
        schedules_overdue_now=_count(
            db, select(func.count()).select_from(CheckinSchedule).where(CheckinSchedule.active, deadline_passed)
        ),
        schedules_in_alert=_count(
            db,
            select(func.count()).select_from(CheckinSchedule).where(
                CheckinSchedule.active, CheckinSchedule.alerts_sent_count > 0
            ),
        ),
        contacts_by_status={k: int(v) for k, v in contacts_by_status.items()},
        contacts_pending_over_7d=_count(
            db,
            select(func.count()).select_from(TrustedContact).where(
                TrustedContact.status == "pending", TrustedContact.invited_at < week
            ),
        ),
        contacts_with_push=_count(db, select(func.count(func.distinct(PushSubscription.trusted_contact_id)))),
        contacts_push_lost=_count(
            db, select(func.count()).select_from(TrustedContact).where(TrustedContact.push_lost_at.is_not(None))
        ),
        alerts_7d=_count(
            db,
            select(func.count()).select_from(CheckinAlertLog).where(
                CheckinAlertLog.kind == "alert", CheckinAlertLog.created_at >= week
            ),
        ),
        stand_downs_7d=_count(
            db,
            select(func.count()).select_from(CheckinAlertLog).where(
                CheckinAlertLog.kind == "stand_down", CheckinAlertLog.created_at >= week
            ),
        ),
        alert_emails_7d=alert_emails_7d,
        alert_emails_fallback_7d=alert_emails_fallback_7d,
        pushes_sent_7d=alert_sum(CheckinAlertLog.pushes_sent),
        pushes_failed_7d=alert_sum(CheckinAlertLog.pushes_failed),
        alerts_by_week=_weekly(db, CheckinAlertLog.created_at, weeks_ago, now, CheckinAlertLog.kind == "alert"),
        invite_emails_24h=invite_emails_24h,
        # A floor, not a total: invite rows are swept after a day and contact-form
        # mail is never stored, so neither can be counted for a whole week.
        brevo_emails_7d=alert_emails_7d - alert_emails_fallback_7d + invite_emails_24h,
        brevo_daily_cap=brevo_daily_cap,
        accounts_with_notes=_count(db, select(func.count(func.distinct(EvidenceEntry.user_id)))),
        accounts_with_safety_plan=_count(db, select(func.count()).select_from(SafetyPlan)),
        accounts_with_profile=_count(db, select(func.count()).select_from(CaseProfile)),
        attachments_count=_count(db, select(func.count()).select_from(EvidenceAttachment)),
        attachments_bytes=_count(db, select(func.coalesce(func.sum(EvidenceAttachment.size_bytes), 0))),
        database_bytes=_count(db, text("SELECT pg_database_size(current_database())")),
        migration_version=db.execute(text("SELECT version_num FROM alembic_version")).scalar_one_or_none() or "none",
        configured={
            "Postmark fallback": bool(settings.postmark_server_token),
            "Alert heartbeat (Healthchecks)": bool(settings.healthcheck_ping_url),
            "Operator abuse email": bool(settings.operator_alert_email),
            "Contact inbox": bool(settings.contact_inbox_email),
            "Web Push keys": bool(settings.vapid_public_key and settings.vapid_private_key),
            "Contact note key": bool(settings.contact_note_key),
            "Export attestation key": bool(settings.attestation_private_key),
        },
        host=host,
    )
    triggers = _triggers(insights)
    return Insights(**{**insights.__dict__, "triggers": triggers, "attention": _attention(insights, triggers)})


def _triggers(i: Insights) -> list[Trigger]:
    weekly_cap = i.brevo_daily_cap * 7
    brevo_percent = 100 * i.brevo_emails_7d / weekly_cap if weekly_cap else None
    rows = [
        ("Accounts", i.accounts_total, 200, "", "Begin Stage 1"),
        ("Active check-in schedules", i.schedules_active, 50, "", "Stage 1 item 5 (already built: alert worker)"),
        ("Brevo usage, last 7 days", brevo_percent, 50, "% of cap", "Stage 1 items 1 and 2: paid plan, fallback"),
        ("Droplet disk", i.host.disk_used_percent, 70, "%", "Resize now; plan Stage 2 item 3"),
        ("Database size", i.database_bytes / GIB, 50, "GB", "Stage 2 items 1 and 3"),
    ]
    return [Trigger(name, value, threshold, unit, action, trigger_status(value, threshold))
            for name, value, threshold, unit, action in rows]


def _attention(i: Insights, triggers: list[Trigger]) -> list[str]:
    """Plain-language to-dos, most urgent first. Each says what to do, not just what is wrong."""
    items: list[str] = []
    for t in triggers:
        if t.status == "act":
            items.append(f"{t.name} is past its SCALE.md trigger: {t.action}.")
    if i.host.newest_backup_age_hours is not None and i.host.newest_backup_age_hours > 26:
        items.append(
            f"The newest backup is {i.host.newest_backup_age_hours:.0f} hours old; the nightly cron may have "
            "stopped (docs/RUNBOOK.md \"Backups\")."
        )
    if not i.configured["Alert heartbeat (Healthchecks)"]:
        items.append(
            "Nothing pages you if the alert worker stops: set HEALTHCHECK_PING_URL (docs/MONITORING_SETUP.md)."
        )
    if not i.configured["Postmark fallback"]:
        items.append("Alerts depend on Brevo alone: put a Postmark server token in .env (RUNBOOK \"Next deploy\").")
    if i.alert_emails_fallback_7d:
        items.append(
            f"{i.alert_emails_fallback_7d} alert emails went through Postmark this week, so Brevo refused them: "
            "check the Brevo cap (SCALE.md Stage 1 item 1)."
        )
    pushes = i.pushes_sent_7d + i.pushes_failed_7d
    if pushes >= 5 and i.pushes_failed_7d / pushes > 0.2:
        items.append(f"{i.pushes_failed_7d} of this week's alert pushes failed; check VAPID keys and the api log.")
    if i.contacts_pending_over_7d:
        items.append(
            f"{i.contacts_pending_over_7d} trusted-contact invites have waited over a week. If this keeps growing, "
            "the invite email or page may be the problem, not the contacts."
        )
    if i.schedules_overdue_now and not i.host.containers:
        items.append("Schedules are overdue right now; confirm the alert worker is healthy (`docker compose ps`).")
    if not i.configured["Contact inbox"]:
        items.append("The contact form is off until CONTACT_INBOX_EMAIL is set.")
    for t in triggers:
        if t.status == "watch":
            items.append(f"{t.name} is approaching its trigger; read SCALE.md before it arrives ({t.action}).")
    if i.host.disk_used_percent is None:
        items.append("Disk, backup age and container health are blank: open this through scripts/insights.sh.")
    return items
