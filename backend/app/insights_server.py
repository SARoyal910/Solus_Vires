"""The operator's insights dashboard (docs/INSIGHTS.md).

    python -m app.insights_server      # listens on :8200 inside its container

Never public. scripts/insights.sh runs it as a one-off container whose port is
published on the droplet's loopback address only; you reach it through an SSH
tunnel, so your SSH key is the login. There is no admin password to steal, no
/admin URL to find, and nothing running when you are not looking at it.

It is read-only (services/insights.py opens a READ ONLY transaction), renders
on the server with no JavaScript, and answers only requests addressed to
localhost, so a web page open in your browser cannot reach it by DNS
rebinding (pointing its own hostname at 127.0.0.1).
"""

import logging
import os
from html import escape
from pathlib import Path

from fastapi import FastAPI, Request, Response
from fastapi.responses import HTMLResponse
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .core.config import get_settings
from .core.db import SessionLocal
from .services.insights import HostFacts, Insights, WeekCount, collect

logger = logging.getLogger("solusvires.insights")

PORT = 8200
DEFAULT_BREVO_DAILY_CAP = 300  # Brevo free tier (SCALE.md §2.1)
STYLESHEET = (Path(__file__).parent / "insights_static" / "insights.css").read_text()

SECURITY_HEADERS = {
    "Content-Security-Policy": "default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; "
    "form-action 'none'; frame-ancestors 'none'",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
}


def _float_env(name: str) -> float | None:
    try:
        return float(os.environ[name])
    except (KeyError, ValueError):
        return None


def host_facts_from_env() -> HostFacts:
    return HostFacts(
        disk_used_percent=_float_env("INSIGHTS_DISK_USED_PERCENT"),
        newest_backup_age_hours=_float_env("INSIGHTS_BACKUP_AGE_HOURS"),
        containers=os.getenv("INSIGHTS_CONTAINERS") or None,
    )


def create_app() -> FastAPI:
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])

    @app.middleware("http")
    async def security_headers(request: Request, call_next):
        response = await call_next(request)
        response.headers.update(SECURITY_HEADERS)
        return response

    @app.get("/", response_class=HTMLResponse)
    def dashboard() -> str:
        cap = int(_float_env("BREVO_DAILY_CAP") or DEFAULT_BREVO_DAILY_CAP)
        with SessionLocal() as db:
            insights = collect(db, get_settings(), host=host_facts_from_env(), brevo_daily_cap=cap)
            db.rollback()
        return render(insights)

    @app.get("/insights.css")
    def stylesheet() -> Response:
        return Response(STYLESHEET, media_type="text/css")

    return app


# ---- rendering. Every value goes through escape(), even our own numbers. ----

def _n(value: float | int | None, digits: int = 0) -> str:
    if value is None:
        return "–"
    return f"{value:,.{digits}f}"


def _bytes(n: int) -> str:
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            return f"{n:,.0f} {unit}" if unit == "B" else f"{n:,.1f} {unit}"
        n /= 1024
    return ""


def _stat(label: str, value: str, note: str = "", *, words: bool = False) -> str:
    """One labelled number. words=True for a value that is a phrase, set smaller than a figure."""
    note_html = f'<span class="stat-note">{escape(note)}</span>' if note else ""
    kind = "stat-value words" if words else "stat-value"
    return f'<div class="stat"><span class="stat-label">{escape(label)}</span>' \
           f'<span class="{kind}">{escape(value)}</span>{note_html}</div>'


STATUS_LABEL = {"ok": ("✓", "OK"), "watch": ("!", "Watch"), "act": ("▲", "Act"), "unknown": ("?", "Not measured")}


def bar_chart(weeks: list[WeekCount], title: str, chart_id: str) -> str:
    """One series of weekly columns as inline SVG, with a native tooltip per bar and a table view."""
    width, height, top, bottom, left = 360, 120, 16, 20, 2
    plot_h = height - top - bottom
    peak = max((w.count for w in weeks), default=0) or 1
    slot = (width - left) / len(weeks)
    bar_w = min(24.0, slot - 6)
    parts = [f'<line class="axis" x1="{left}" x2="{width}" y1="{top + plot_h}" y2="{top + plot_h}"/>']
    for i, w in enumerate(weeks):
        x = left + i * slot + (slot - bar_w) / 2
        h = plot_h * w.count / peak
        y = top + plot_h - h
        r = min(4.0, h, bar_w / 2)
        label = f"Week of {w.week_start:%d %b}: {w.count}"
        if h > 0:
            path = (f"M{x:.1f},{top + plot_h} V{y + r:.1f} Q{x:.1f},{y:.1f} {x + r:.1f},{y:.1f} "
                    f"H{x + bar_w - r:.1f} Q{x + bar_w:.1f},{y:.1f} {x + bar_w:.1f},{y + r:.1f} V{top + plot_h} Z")
            mark = f'<path class="bar" d="{path}"/>'
        else:
            mark = ""
        hit = f'<rect class="hit" x="{x - (slot - bar_w) / 2:.1f}" y="{top}" width="{slot:.1f}" height="{plot_h}"/>'
        parts.append(f"<g><title>{escape(label)}</title>{hit}{mark}</g>")
        if i % 3 == 0 or i == len(weeks) - 1:
            parts.append(f'<text class="tick" x="{x + bar_w / 2:.1f}" y="{height - 6}">{w.week_start:%d %b}</text>')
    last = weeks[-1]
    lx = left + (len(weeks) - 1) * slot + slot / 2
    ly = top + plot_h - plot_h * last.count / peak - 6
    parts.append(f'<text class="direct" x="{lx:.1f}" y="{ly:.1f}">{last.count}</text>')
    rows = "".join(f"<tr><td>{w.week_start:%d %b %Y}</td><td>{w.count}</td></tr>" for w in weeks)
    return (
        f'<figure class="chart"><figcaption id="{chart_id}">{escape(title)}</figcaption>'
        f'<svg viewBox="0 0 {width} {height}" role="img" aria-labelledby="{chart_id}">{"".join(parts)}</svg>'
        f'<details><summary>Table</summary><table><thead><tr><th>Week starting</th><th>Count</th></tr></thead>'
        f"<tbody>{rows}</tbody></table></details></figure>"
    )


def _section(key: str, title: str, *body: str) -> str:
    return f'<section aria-labelledby="{key}-h"><h2 id="{key}-h">{title}</h2>{"".join(body)}</section>'


def _stats(*stats: str) -> str:
    return f'<div class="stats">{"".join(stats)}</div>'


def _fine(text: str) -> str:
    return f'<p class="fine">{escape(text)}</p>'


def _trigger_table(i: Insights) -> str:
    rows = []
    for t in i.triggers:
        icon, word = STATUS_LABEL[t.status]
        fill = 0 if t.value is None else min(100.0, 100 * t.value / t.threshold)
        label = f"{t.name}, {fill:.0f}% of trigger"
        meter = f'<progress max="100" value="{fill:.0f}" aria-label="{escape(label)}"></progress>'
        digits = {"": 0, "%": 0, "% of cap": 1}.get(t.unit, 2)
        unit = f" {t.unit}" if t.unit else ""
        rows.append(
            f'<tr class="status-{t.status}"><th scope="row">{escape(t.name)}</th>'
            f'<td class="num">{_n(t.value, digits)}{escape(unit)}</td>'
            f'<td class="num">&gt; {_n(t.threshold)}</td><td>{meter}</td>'
            f'<td><span class="badge"><span aria-hidden="true">{icon}</span> {word}</span></td>'
            f"<td>{escape(t.action)}</td></tr>"
        )
    head = "".join(f'<th scope="col">{h}</th>' for h in ("Signal", "Now", "Trigger", "Progress", "Status", "Then"))
    return (
        f'<div class="table-wrap"><table class="triggers"><thead><tr>{head}</tr></thead>'
        f'<tbody>{"".join(rows)}</tbody></table></div>'
    )


def _configured(i: Insights) -> str:
    items = "".join(
        f'<li class="{"on" if on else "off"}"><span aria-hidden="true">{"✓" if on else "○"}</span> '
        f'{escape(name)} <span class="sr">{"set" if on else "not set"}</span></li>'
        for name, on in i.configured.items()
    )
    return f'<h3>Configured</h3><ul class="config">{items}</ul>'


def render(i: Insights) -> str:
    attention = "".join(f"<li>{escape(item)}</li>" for item in i.attention) or (
        '<li class="calm">Nothing needs you today.</li>'
    )
    host = i.host
    statuses = ", ".join(f"{k} {v}" for k, v in sorted(i.contacts_by_status.items())) or "none yet"
    disk = "–" if host.disk_used_percent is None else f"{_n(host.disk_used_percent)} %"
    backup = "–" if host.newest_backup_age_hours is None else f"{_n(host.newest_backup_age_hours)} h ago"
    pushes = f"{_n(i.pushes_sent_7d)} / {_n(i.pushes_failed_7d)}"
    brevo = f"{_n(i.brevo_emails_7d)} / {_n(i.brevo_daily_cap * 7)}"

    sections = [
        '<section class="attention" aria-labelledby="attention-h">'
        f'<h1 id="attention-h">Needs attention</h1><ol>{attention}</ol></section>',
        _section(
            "scale", "Scale triggers <small>SCALE.md §9</small>", _trigger_table(i),
            _fine("CPU, login latency and restore time are not measured here; read them on the "
                  "DigitalOcean graphs and in the restore drill."),
        ),
        '<div class="grid">',
        _section(
            "accounts", "Accounts",
            _stats(
                _stat("Total", _n(i.accounts_total)),
                _stat("New, 7 days", _n(i.accounts_new_7d)),
                _stat("New, 30 days", _n(i.accounts_new_30d)),
                _stat("Signed in, 30 days", _n(i.accounts_active_30d)),
                _stat("Signed-in sessions", _n(i.sessions_active)),
                _stat("Locked right now", _n(i.accounts_locked_now), "after failed logins"),
            ),
            bar_chart(i.signups_by_week, "New accounts per week", "signups-chart"),
        ),
        _section(
            "checkins", "Check-ins and alerts",
            _stats(
                _stat("Active schedules", _n(i.schedules_active)),
                _stat("Overdue now", _n(i.schedules_overdue_now), "past deadline + grace"),
                _stat("In an alert episode", _n(i.schedules_in_alert)),
                _stat("Alerts, 7 days", _n(i.alerts_7d)),
                _stat("Stand-downs, 7 days", _n(i.stand_downs_7d)),
                _stat("Pushes sent / failed", pushes, "7 days"),
            ),
            bar_chart(i.alerts_by_week, "Alerts sent per week", "alerts-chart"),
        ),
        _section(
            "email", "Email budget",
            _stats(
                _stat("Brevo, 7 days", brevo, "at least; see note"),
                _stat("Alert emails, 7 days", _n(i.alert_emails_7d)),
                _stat("Via Postmark", _n(i.alert_emails_fallback_7d), "Brevo refused these"),
                _stat("Invite emails, 24 h", _n(i.invite_emails_24h)),
            ),
            _fine("A floor: invite rows are kept for a day and contact-form mail is never stored. "
                  "Brevo's own dashboard has the exact count."),
        ),
        _section(
            "contacts", "Trusted contacts",
            _stats(
                _stat("By status", statuses, words=True),
                _stat("Waiting over a week", _n(i.contacts_pending_over_7d)),
                _stat("With a push device", _n(i.contacts_with_push)),
                _stat("Push device lost", _n(i.contacts_push_lost)),
            ),
        ),
        _section(
            "features", "Features in use",
            _stats(
                _stat("Accounts with notes", _n(i.accounts_with_notes)),
                _stat("Safety plans", _n(i.accounts_with_safety_plan)),
                _stat("Case profiles", _n(i.accounts_with_profile)),
                _stat("Attachments", _n(i.attachments_count), _bytes(i.attachments_bytes)),
            ),
            _fine("Counts of accounts that use a feature, never what is in it: every note, plan and "
                  "attachment is ciphertext."),
        ),
        _section(
            "system", "System",
            _stats(
                _stat("Database", _bytes(i.database_bytes)),
                _stat("Droplet disk", disk),
                _stat("Newest backup", backup),
                _stat("Containers", host.containers or "–", words=True),
            ),
            _configured(i),
        ),
        "</div>",
        _section(
            "traffic", "Traffic",
            "<p>This site keeps no access logs, so page traffic is not here, on purpose (privacy page, "
            "THREAT_MODEL.md D8). Cloudflare already counts requests at its edge without any script in the "
            "page: <strong>Cloudflare dashboard → solusvires.com → Analytics &amp; Logs → Traffic</strong>. "
            "docs/INSIGHTS.md says which numbers to read and which to ignore.</p>",
        ),
    ]
    generated = f"{i.generated_at:%d %b %Y, %H:%M} UTC · schema {escape(i.migration_version)}"
    return (
        '<!doctype html>\n<html lang="en"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width, initial-scale=1">'
        '<meta name="robots" content="noindex, nofollow"><title>Insights · Solus Vires</title>'
        '<link rel="stylesheet" href="/insights.css"></head><body>'
        '<header class="bar"><div class="brand">Solus Vires <span>Insights</span></div>'
        f'<div class="meta">Generated {generated} · <span class="local">local only, read-only</span></div></header>'
        f'<main>{"".join(sections)}</main>'
        "<footer>Aggregates only. Nothing on this page names, addresses or singles out a person.</footer>"
        "</body></html>"
    )


app = create_app()


def main() -> None:
    import uvicorn

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    uvicorn.run(app, host=os.getenv("INSIGHTS_BIND", "0.0.0.0"), port=PORT, access_log=False)


if __name__ == "__main__":
    main()
