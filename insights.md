# After lunch: clear the two dashboard warnings

Personal checklist, not project documentation (that's `docs/INSIGHTS.md`).
No secrets in this file; keep it that way. Delete it when everything is ticked.

Every step says where it runs:
- **Mac browser**: Chrome on your Mac
- **Mac Terminal**: the Terminal app (prompt looks like `saroyal@… %`)
- **Droplet**: after `ssh solusvires` in Mac Terminal (prompt looks like `root@solusvires:~#`)

---

## 0. Get set up (2 min)

- [ ] **Mac Terminal:** `ssh solusvires`
- [ ] **Droplet:** `cd /root/solusvires`
- [ ] Keep this window open for steps 1 and 2.

---

## 1. Heartbeat: Healthchecks.io (~10 min, do this first)

Why: if the alert worker stops, check-in alerts stop silently. This emails you when that happens.

- [ ] **Mac browser:** go to **healthchecks.io**, sign up (free), confirm your email.
- [ ] **Add Check**:
  - Name: `alert-loop`
  - Period: **5 minutes**
  - Grace: **10 minutes**
  - Save.
- [ ] Open the check and **copy the ping URL** (`https://hc-ping.com/…`). Treat it like a password.
- [ ] **Droplet:** paste this whole line and press Enter, then paste the URL when asked. It won't show on screen; that's normal. Press Enter.

```bash
read -r -s -p "Paste the hc-ping URL, then Enter: " U; echo; case "$U" in https://hc-ping.com/*) [ -n "$(tail -c1 .env)" ] && echo >> .env; sed -i '/^HEALTHCHECK_PING_URL=/d' .env; printf 'HEALTHCHECK_PING_URL=%s\n' "$U" >> .env; unset U; docker compose up -d --wait && echo "heartbeat set";; *) echo "That isn't an hc-ping.com URL; nothing changed";; esac
```

- [ ] It prints **`heartbeat set`**.
- [ ] Within ~5 minutes, `alert-loop` turns **green** on healthchecks.io.

**Optional, 5 min: UptimeRobot** (emails you if the website itself goes down). See `docs/MONITORING_SETUP.md` part B.
- [ ] Register at uptimerobot.com (free).
- [ ] New Monitor, type **Keyword**:
  - URL: `https://solusvires.com/api/health`
  - Keyword: `ok`
  - Alert when the keyword **does not exist**
  - Interval: **5 min**

---

## 2. Backup email: Postmark (~15 min)

Why: today every alert email goes through Brevo. If Brevo refuses (cap reached, outage), Postmark takes over.

- [ ] **Droplet:** check which "from" address Brevo uses: `grep '^BREVO_SENDER_EMAIL=' .env`
- [ ] **Mac browser:** sign up at **postmarkapp.com** (free tier, 100 emails/month).
- [ ] Add a **Sender Signature** with **that same address**, then click the confirmation email Postmark sends you.
- [ ] **Request account approval** in the Postmark dashboard. Until it's approved (usually about a day), Postmark only sends to addresses on your own domain.
- [ ] Servers → your server → **API Tokens** → **copy the Server API token**.
- [ ] **Droplet:** paste this whole line, press Enter, then paste the token when asked (hidden), and press Enter.

```bash
read -r -s -p "Paste the Postmark server token, then Enter: " T; echo; case "$T" in ????????-????-????-????-????????????) [ -n "$(tail -c1 .env)" ] && echo >> .env; sed -i '/^POSTMARK_SERVER_TOKEN=/d' .env; printf 'POSTMARK_SERVER_TOKEN=%s\n' "$T" >> .env; unset T; docker compose up -d --wait && echo "postmark set";; *) echo "That doesn't look like a Postmark token; nothing changed";; esac
```

- [ ] It prints **`postmark set`**.

---

## 3. Confirm on the dashboard (2 min)

- [ ] **Droplet:** `scripts/insights.sh`
- [ ] **Second Mac Terminal window** (Cmd+N): `ssh -N -L 8200:127.0.0.1:8200 solusvires`
- [ ] **Mac browser:** `http://127.0.0.1:8200` (colon before 8200, not a dot)
- [ ] Both WARNING lines are gone from "Needs attention".
- [ ] "Configuration" shows **Postmark fallback** and **Alert heartbeat** as on.
- [ ] Ctrl+C in both terminal windows when done.

---

## 4. Send Claude (so the runbook gets updated)

- [ ] The last ~20 lines of today's `deploy.sh` output (the ones with `SMOKE OK` / `deploy finished: a27575d`).
- [ ] Whether **login, Notes unlock and the check-in page** worked on your phone after the deploy.
- [ ] That steps 1 and 2 are done. Claude ticks them off in `docs/TODO.md` and records them.

---

## If something goes wrong

| What you see | Do this |
|---|---|
| `nothing changed` message | Wrong thing in the clipboard. Copy the URL/token again and rerun the line. |
| A `>` prompt you didn't expect | Ctrl+C (cancels; nothing runs) |
| `docker compose up` errors | Run `docker compose ps` and send Claude the output |
| Site looks broken afterwards | `docker compose up -d --wait`, then send Claude `docker compose logs --tail 40 api` |

**Not today:** the "forced test" (`docs/MONITORING_SETUP.md` part D) takes the site down for 15–20 minutes to prove the alert emails arrive. Pick a quiet time and do it with Claude.
