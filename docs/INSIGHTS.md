# Insights: what the site is doing, without watching anyone

Two places answer "how is the site used, and what should I work on next":

1. **The insights dashboard** (accounts, check-ins, alerts, email budget, scale
   triggers, a to-do list). It runs on the droplet and is opened through an SSH tunnel.
2. **Cloudflare's traffic analytics** (requests, visitors, countries). It lives in
   the Cloudflare dashboard. The site itself keeps no traffic data.

Neither one collects anything new. Read "Rules" before changing either one.

## Opening the dashboard

On the droplet, from the checkout:

```
scripts/insights.sh
```

On your Mac, in a second terminal:

```
ssh -N -L 8200:127.0.0.1:8200 root@<droplet>
```

Then open http://127.0.0.1:8200. Press Ctrl-C in the droplet terminal when you are
done; nothing keeps running afterwards.

How it works: `scripts/insights.sh` starts a one-off container from the api image
(`python -m app.insights_server`) with its port published on the droplet's
loopback address only. Your SSH key is the login. There is no `/admin` URL, no
admin password and no new authentication code. The page:

- reads inside a Postgres `READ ONLY` transaction, so it cannot change data;
- answers only requests addressed to `127.0.0.1` or `localhost`, so a web page
  open in your browser cannot reach it through DNS rebinding;
- loads only its own script and stylesheet (CSP `script-src 'self'`, no third-party code, no
  `innerHTML`), sends `no-store`, and refuses to be framed (`X-Frame-Options: DENY`).

The page is one console: a time-range picker (7, 30 or 90 days), "Needs attention" with
critical/warning/info tags, headline numbers with sparklines and change against the previous
period, daily activity and email charts (hover for the day's numbers, click a legend item to
hide a series), a gauge per SCALE.md trigger, contacts, features in use, system and
configuration. Auto-refresh every 60 seconds is off until you turn it on. The data comes from
`GET /api/summary?days=7|30|90`.

The script also passes in three facts only the host knows: disk use, the age of
the newest file in `~/solusvires-backups` (change with `BACKUP_DIR`), and
`docker compose ps` health. If you set a paid Brevo plan, pass its daily limit:
`BREVO_DAILY_CAP=1000 scripts/insights.sh`.

To try it locally with the dev stack running: `scripts/insights.sh`, then open
http://127.0.0.1:8200 directly (no tunnel needed).

## What each part tells you

| Section | Use it for |
|---|---|
| **Needs attention** | The to-do list, most urgent first. Each line says what to do. "Nothing needs you today" is the goal. |
| **Scale triggers** | The SCALE.md §9 table, measured. *Watch* means start reading the next stage; *Act* means its trigger has fired. CPU, login latency and restore time are not measurable here (DigitalOcean graphs, restore drill). |
| **Accounts** | Growth (new per week) and retention (signed in within 30 days ÷ total). |
| **Check-ins and alerts** | Whether the life-safety feature is used and working. *Overdue now* above zero with no recent alerts means the worker may be stuck. |
| **Email budget** | Brevo usage against its cap. A floor: invite rows are kept for a day and contact-form mail is never stored. Any *Via Postmark* count means Brevo refused mail this week. |
| **Trusted contacts** | Invites waiting over a week. If that keeps growing, the invite email or the accept page is the problem. |
| **Features in use** | Which features earn their keep. Counts of accounts, never content (all ciphertext). |
| **System** | Database size, disk, backup age, containers, and which optional settings are on. |

## Traffic: Cloudflare, not this site

nginx keeps no access logs and the pages carry no analytics script (privacy page,
`THREAT_MODEL.md` D8). Cloudflare still sees every request at its edge, and the
privacy page already says so. Its own aggregates are the traffic numbers:

**Cloudflare dashboard → solusvires.com → Analytics & Logs → Traffic.**

- **Read:** requests and unique visitors per day (trend, not exact people),
  countries, cache hit ratio, and the 4xx/5xx share (a jump in 5xx is an outage).
- **Ignore:** short-term spikes (bots and crawlers), and anything filtered to one
  path at small numbers, which says more about one person than about the site.
- **Never turn on:** Web Analytics / RUM, Zaraz, or anything that adds a script to
  the page. `scripts/smoke.sh` fails if one appears.

## Rules for changing this

1. Totals and yes/no only. Never a username, email, nickname, IP, user agent, or a
   row about one account. `tests/test_insights.py` seeds personal-looking values and
   fails if any appears on the page.
2. Read what the site already stores. Adding a table or column to feed the
   dashboard is new storage, and the privacy page contract applies (`CLAUDE.md` rule 4).
3. Daily granularity at most, except "now". Hour-by-hour counts at this site's
   size could point at one person.
4. It stays local. Do not add a public route, a port in `docker-compose.yml`, or a
   login form; that is an authentication-architecture change needing the owner's approval.
