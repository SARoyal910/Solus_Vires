# Children's Resource Center (`/children/`)

**Built:** 2026-10-19. **Status:** release candidate on the `children-center` branch, not deployed.
**Reviewed by:** nobody outside the project yet (see "Not verified" at the end). This document is the
maintenance, safety, and deployment record for the section; the sprint log is `SPRINT_STATUS.md`.

## What it is

Five static pages and one script, on the same stack as the rest of the site (static HTML, `shared.css`,
vanilla JS, nginx with a strict CSP):

| Path | For | Contents |
|---|---|---|
| `/children/` | everyone | hub: four paths, how the section works, "reading with a child" |
| `/children/kids.html` | ages 6 to 9 | feelings, body safety, when grown-ups fight, trusted grown-ups, "always true" |
| `/children/teens.html` | ages 10 to 17 | healthy relationships, boundaries and consent, dating-abuse signs, digital safety, abuse at home, helping a friend, verified help |
| `/children/caregivers.html` | parents, relatives, foster carers, teachers | how children react by age, what to say and avoid, if a child discloses, safety planning with children, teens, professional help, verified resources |
| `/children/tools.html` | kids and teens | Feelings Explorer, Calm Corner, Trusted grown-ups (3 parts), Safe Choices (kids and teens sets) |

Files: `html/children/*.html`, `html/children/children.css` (layered on `shared.css`),
`html/children/children-content.js` (data only), `html/children/children.js` (renders the data; no storage).

## Safety and privacy design

These are the properties that matter for a child audience, and where each one is enforced.

| Property | Where | Proven by |
|---|---|---|
| No accounts, no names, no text inputs, no chat, no AI | pages contain no `form`, `input`, `textarea`, `select` | `tests/web/children.test.mjs` ("no form control") |
| Nothing stored: no localStorage, sessionStorage, cookies, IndexedDB, Cache Storage, service worker | `children.js` keeps state in closures; resets on `pageshow` (back/forward cache) | `tests/web/children.test.mjs` (source scan), `tests/browser/children.mjs` (all six storages empty after every activity; reload forgets) |
| Nothing sent: no network calls from the activities | `children.js` never calls `fetch`, XHR, beacons or sockets | `tests/browser/children.mjs` (every request same-origin GET) |
| Quick Exit and the Esc-twice shortcut on every page | shared header + `shared.js` | `tests/browser/children.mjs`, `tests/browser/site_ui.mjs` |
| Strict CSP holds (no inline script or style, no third-party) | static pages; DOM built with `createElement`/`textContent` | `tests/web/children.test.mjs`, `tests/browser/csp_clickthrough.mjs` (tools exercised under nginx's policy), `scripts/probe_headers.sh` |
| Plain view and the no-JS `/plain/` copy work | absolute links only; tokens from `shared.css` | `tests/browser/children.mjs`, `scripts/probe_headers.sh` (`/plain/children/`) |
| Help is one tap away on every page | `.help-now` block above the fold with 911, Childhelp, love is respect | `tests/browser/children.mjs` |
| Trauma-informed language | content lint bans blaming/scoring phrases; every scenario has a safe choice; "big feeling" always points to a trusted adult | `tests/web/children.test.mjs` |
| Verified resources | each page ends with a `<!-- Sources (checked 2026-10-19) -->` comment naming the URL checked | `tests/web/children.test.mjs` requires the comment; the check itself is manual, see below |

The privacy statement (`html/privacy.html`, "Browsing") says the section stores nothing; that line must stay
true. The one piece of site storage that touches these pages is the pre-existing plain-view choice (`sv-theme`),
already disclosed there.

### Accessibility (WCAG 2.2 AA targets)

Checked by `tests/browser/children.mjs` on every children page: `lang`, one `h1`, no skipped heading levels,
landmarks, a skip link as the first focusable element, every button and link named, decorative SVG hidden,
focus ring at least 2 px, targets at least 24 × 24 px (2.5.8) with activity choices at least 44 px high, no
sideways scroll at 360 px, keyboard operation (Tab/Space/Enter, and arrow keys with a single tab stop in the
radio-style switches), focus handed on whenever a control hides itself (Start/Stop, Next at the end, Start
over, Pick another), one polite live region per activity, `aria-pressed`/`aria-checked`/`aria-expanded`
state, reduced-motion respected, readable with JavaScript off (the activities page explains itself with
`<noscript>`). Contrast comes from the site tokens (muted text on
surface is about 7:1). **Not done:** a screen-reader walkthrough with VoiceOver or NVDA, and an automated
axe run; both are listed under "Not verified".

## Independent review (2026-10-19)

A second reviewer (an AI agent given only the files, not the author's conclusions) read every children page
and script for child safety, accuracy, accessibility, privacy and consistency. Nineteen findings, all
applied the same day: a garbled consent sentence on the teens page; an on-ramp for 10-to-13-year-olds, since
love is respect serves 14 to 24; "help will come" replaced with what 911 can actually promise; "most states"
corrected to "every state" for mandated-reporting laws; a note that calls and texts show in a phone's
history; police removed from the activity's helper list to match the kids page; a "keep it to myself" choice
no longer labelled "a good start"; the secret-sorter link now lands on the sorter; the teens page's link
opens the teens scenario set; focus management, a keyboard-operable radio group, a single live region per
activity, flow content no longer inside `span`; the privacy line now mentions the plain-view switch; the
caregivers' Notes pointer says it needs an account; the code word means the same thing on every page. This is
not a substitute for the clinician and advocate reviews listed under "Not verified".

## Content sources

Every number and organization was checked against its own site on 2026-10-19 (the exact URLs are in the
sources comment at the bottom of each page). Guidance text is drawn from: KidsHealth (Nemours) "Abuse: What
Kids Need to Know" and the teen and parent articles; the National Domestic Violence Hotline's "Supporting
Children During Abuse" and "Talking to Teens About Relationship Abuse"; the National Child Traumatic Stress
Network's intimate-partner-violence pages and "Children and Domestic Violence" parent series; NCMEC's Take It
Down and CyberTipline pages; love is respect. The body-safety rules on the kids page (swimsuit rule, no secrets
about touching, you can say no) follow the standard prevention-education framing and give no clinical advice.

Resources that could not be fetched by a script (StopBullying.gov blocks automated requests) are marked as
such in the page's sources comment. Resources already verified elsewhere on the site (Trevor Project, RAINN,
FindTreatment.gov, 211, 988) carry their earlier check dates on those pages.

## Adding content

- A new feeling, calm exercise, trait, helper, secret, or scenario is a data change in
  `children-content.js`. Run `node --test tests/web/` (content lint) and `node tests/browser/children.mjs`.
- A Spanish set would be a second content file and copies of the pages under `/es/children/`; the activities
  code is language-agnostic apart from the four summary strings in `children.js`.
- A new page must copy the header from `html/index.html`, include `children.css`, keep links absolute, add
  itself to `scripts/probe_headers.sh`, and end with a dated sources comment. The link checker and the page
  lint will fail otherwise.

## Tests

```bash
node --test tests/web/                                   # content lint, page lint, site-wide link check (no Docker)
scripts/preview.sh && PREVIEW_URL=http://127.0.0.1:8099 node tests/browser/children.mjs
node tests/browser/static_server.mjs &                   # alternative without Docker, then PREVIEW_URL=http://127.0.0.1:8111
node tests/browser/site_ui.mjs                           # header still one row with the new nav link
SV_NGINX_URL=https://localhost node tests/browser/csp_clickthrough.mjs   # under the real policy (CI "headers" job)
```

CI (`.github/workflows/ci.yml`) already runs the `web` job (`node --test tests/web/`), the `headers` job
(probe + CSP click-through, which now include `/children/`), and the `browser` job (`site_ui.mjs`).
`children.mjs` runs in the `browser` job alongside `site_ui.mjs`.

## Deploying

This change is static files plus one test-script list. No migration, no new container, no new environment
variable, no nginx change. nginx bind-mounts `html/` read-only, so the pages are live the moment the checkout
on the droplet is updated.

1. On the Mac: merge to `main` and push (`git checkout main && git merge --ff-only children-center && git push origin main`).
2. On the droplet, from the checkout: `git status` (clean), `git pull origin main`.
3. `SKIP_BACKUP=1 scripts/deploy.sh https://solusvires.com` is sufficient (no migration pending), or the usual
   full `scripts/deploy.sh` per `docs/RUNBOOK.md`. The smoke test at the end now covers every `/children/` page
   and asset and the `/plain/children/` copy.
4. If a page does not show, purge Cloudflare's cache (Caching > Configuration > Purge Everything).
5. Spot-check in a real browser: `/children/tools.html` on a phone, tap through one activity, press Quick Exit.

**Rollback:** `git revert <merge commit>` (or `git checkout <previous commit> -- html scripts tests`) on the
droplet, then `scripts/smoke.sh https://solusvires.com`. No container restart is needed for `html/`; the nav
link disappears with the revert. Nothing in the database or environment changed, so there is nothing else to
undo.

## Not verified

- No review by a child-trauma clinician, a domestic-violence advocacy organization, or legal counsel. The
  pages say so (`caregivers.html`, "Not yet reviewed" on `/about.html`). Add the children pages to the packets in
  `docs/advocacy/` and `docs/legal/` before sending them.
- No screen-reader walkthrough and no axe/Lighthouse run; the a11y checks are the structural ones listed above.
- No usability session with children of the target ages; reading level was judged by eye.
- StopBullying.gov confirmed only via search listing (the site refuses automated fetches).
- Not yet run under the real nginx policy on the droplet; the CI `headers` job and the local scratch stack are
  the evidence until then.
