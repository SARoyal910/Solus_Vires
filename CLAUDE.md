# Solus Vires: conventions and safety constraints

Free, private safety site for anyone hurt by a partner or family member, plus a
Children's Resource Center (`/children/`). Production is a DigitalOcean droplet
behind Cloudflare, deploying `main` (`docs/RUNBOOK.md`). This file is the short
list a maintainer (human or AI) must not violate. Detail: `docs/ARCHITECTURE.md`.

## Stack

- `html/`: static pages, vanilla JS, one `shared.css`. No framework, no build step, no npm deps at runtime.
- `backend/`: FastAPI + Postgres (accounts, encrypted notes, check-ins). Python 3.12, `ruff`, `pytest`.
- `nginx/`: TLS, security headers, CSP, `/plain/` no-JS view. `docker-compose.yml` runs web + api + db + alert-worker.
- Tests: `scripts/test.sh` (backend, needs Docker), `node --test tests/web/` (browser-side units, no Docker),
  `tests/browser/*.mjs` (headless Chrome via `puppeteer-core`; `scripts/preview.sh` or `tests/browser/static_server.mjs`).

## Hard rules (do not break)

1. **CSP is strict and enforced.** No inline `<script>`, no `style=""` attributes, no `on*=` handlers, no
   third-party scripts, fonts, or iframes. JS lives in files; styling in `shared.css` or a page stylesheet.
   Setting `el.style.x` from JS is fine; `setAttribute("style", ...)` is not. `tests/browser/csp_clickthrough.mjs` fails on any violation.
2. **Quick Exit on every page.** Copy the `<header>` block verbatim from `html/index.html` (brand, nav, `#quick-exit-btn`),
   load `/theme.js` in `<head>` and `/shared.js` before `</body>`. Never remove or restyle the red button.
3. **Absolute site links only** (`href="/safety.html"`, `href="/children/kids.html"`). nginx rewrites `href="/` to
   `href="/plain/` for the no-JS plain view; relative links would escape it.
4. **Privacy page is a contract.** `html/privacy.html` describes exactly what is stored. Any new storage (localStorage,
   cookies, service worker cache, server tables) must be added there in the same commit, or not built.
5. **Children's Resource Center stores nothing.** No localStorage, sessionStorage, cookies, IndexedDB, network writes,
   text inputs, accounts, chat, or AI. Activities live in memory and reset on `pageshow`. `tests/browser/children.mjs` asserts this.
6. **Verified resources only.** Every hotline, number, URL, and organization is checked against its own website before
   it ships, with a `<!-- Sources (checked YYYY-MM-DD) -->` comment at the bottom of the page.
7. **No fabricated claims.** No nonprofit status, partnerships, endorsements, impact statistics, reviews, audits, or
   compliance claims that are not true today. `/about.html` and `/privacy.html` say what is and is not reviewed.
8. **No production deployment without the owner's explicit approval.** Nothing here touches the droplet.
9. **Trauma-informed, non-blaming language.** Never "why didn't you", "should have", "victim" as a label, or
   scare tactics. For children: short sentences, no graphic detail, "it is never your fault", always a trusted adult path.
10. **Nav is copied into every page.** Adding a primary nav link means editing every `html/*.html` and `html/children/*.html`
    (not `html/es/`), keeping the header one row at 1025 to 1440 px (`tests/browser/site_ui.mjs` measures it).
11. **New pages** go in `scripts/probe_headers.sh` (header probe) and are picked up automatically by `scripts/smoke.sh`
    and `tests/browser/csp_clickthrough.mjs` (top level, `es/`, `children/`).
12. **Commits:** plain messages, no AI attribution lines.

## Working locally

```bash
node --test tests/web/                                  # fast, no Docker
node tests/browser/static_server.mjs &                  # serves html/ on :8099 without Docker
node tests/browser/children.mjs                         # Children's center, headless Chrome
scripts/preview.sh && node tests/browser/site_ui.mjs    # full preview (Docker)
scripts/test.sh                                         # backend (Docker)
```

Status and plan for the current sprint: `SPRINT_STATUS.md`.
