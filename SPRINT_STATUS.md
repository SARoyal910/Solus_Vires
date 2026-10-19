# Sprint status: Children's Resource Center and production readiness

Sprint started 2026-10-19. Owner: Steven Royal. Working branch: `main` (local commits; nothing is deployed
without the owner's approval). Resume from this file: it is the only sprint state that survives a session.

## Goal

Ship `/children/` (Kids 6–9, Teens 10–17, Caregivers, four interactive tools) on the existing static-site
architecture, with no collection of children's data, WCAG 2.2 AA targets, verified resources, tests, and
deployment/rollback and grant-readiness documentation. Definition of done is in the brief; the honest
"verified / not verified" list is at the bottom of this file.

## Architecture decisions (made 2026-10-19, all reversible)

- Pages: `html/children/index.html` (hub), `kids.html`, `teens.html`, `caregivers.html`, `tools.html`.
  nginx `try_files` + `index` and the FastAPI preview both serve `/children/` → `index.html`.
- Behaviour: `html/children/children-content.js` (data only: feelings, calm exercises, trusted-adult cards,
  scenarios, resources) + `html/children/children.js` (renders from that data; in-memory state; resets on `pageshow`).
  Content as data so new scenarios or a Spanish set are a data change, and so Node tests can lint the content.
- Style: `html/children/children.css` layered on `shared.css` (tokens, cards, buttons, plain view all inherited).
- Nav: "Children" link added to the primary nav of every English page; `tests/browser/site_ui.mjs` confirms the
  header still fits on one row from 1025 px up. Spanish pages keep their own nav (no Spanish children pages yet).
- Storage: none. The only site storage that touches these pages is the pre-existing plain-view choice (`sv-theme`).
- Tests: `tests/web/children.test.mjs` (content and page lint, link check, no inline script/style, no inputs on
  kids pages), `tests/browser/children.mjs` (headless Chrome: tools work, zero storage, keyboard, mobile overflow,
  Quick Exit), children paths added to `scripts/probe_headers.sh` and `tests/browser/csp_clickthrough.mjs`.

## Prioritised tasks

| # | Task | Status |
|---|------|--------|
| 1 | Audit stack, routes, CSP, tests, deploy; write `CLAUDE.md`, `SPRINT_STATUS.md` | done |
| 2 | Verify child/teen/caregiver resources against their own sites | done (18 sites; StopBullying.gov via search listing only) |
| 3 | Children hub + Kids section + stylesheet + nav link on every page | done |
| 4 | Teens section | done |
| 5 | Caregivers section | done |
| 6 | Four interactive tools (Feelings Explorer, Calm Corner, Trusted Adult, Safe Choices) | done |
| 7 | Privacy page + home page + cross-links (safety, help-someone, resources) | done |
| 8 | Node tests (content lint, page lint, site-wide link check) | done, 38/38 with the existing suites |
| 9 | Browser tests (tools, zero storage, a11y, mobile, Quick Exit); probe/CSP lists; CI job | done, 77/77; `site_ui.mjs` 45/45 |
| 10 | Full regression: backend 167/167 (ruff + pytest in Docker); nginx stack with the real CSP | backend done; nginx stack in progress |
| 11 | Docs: `docs/CHILDREN_CENTER.md`, `docs/GRANT_READINESS.md`; README, PROGRESS, TODO, review packets | done |
| 11b | Independent content/a11y review of the children pages; apply findings | done (19 findings applied, `docs/CHILDREN_CENTER.md`) |
| 12 | Production blockers review and the final verified / not verified list | todo |

## Completed work

- 2026-10-19: repository audit (static HTML + FastAPI + nginx, strict CSP, plain view, puppeteer suites, CI jobs); `CLAUDE.md`.
- 2026-10-19: `html/children/` (5 pages, `children.css`, `children-content.js`, `children.js`); "Children" in the primary nav of 20 English pages (the invite page keeps its minimal nav); home card; cross-links from Safety, Help someone, Resources; privacy statement updated (dated 2026-10-19).
- 2026-10-19: `tests/web/children.test.mjs`, `tests/browser/children.mjs`, `tests/browser/static_server.mjs`; `/children/` in `scripts/probe_headers.sh` and `tests/browser/csp_clickthrough.mjs`; `children.mjs` added to the CI browser job.
- 2026-10-19: `docs/CHILDREN_CENTER.md`, `docs/GRANT_READINESS.md`; README, PROGRESS, TODO updated.
- 2026-10-19: independent review of the children pages (19 findings) applied: consent wording, 10-to-13 on-ramp, 911 promise, mandated-reporting accuracy, phone-history note, helper list, anchors, teens preselect, focus management, keyboard radio groups, single live regions, privacy wording, code-word consistency.
- Working branch `children-center` created from `main`; nothing pushed, nothing deployed.

## Blockers

- Docker Desktop was not running at session start; it was launched and the backend suite and preview now run.
  Browser suites can also run against `tests/browser/static_server.mjs` without Docker.
- Docker Hub pulls hang on this Mac, so the pinned `python:3.12-slim` digest in `backend/Dockerfile` cannot be fetched
  here. The local nginx-policy run uses a scratch override that builds from the cached base image instead (test
  only; nothing in the repo changed). CI builds from the pinned digest as before.
- Production deployment requires the owner (`scripts/deploy.sh` on the droplet). Not done in this sprint.

## Pre-existing production blockers (not introduced here, still open)

- Legal and advocacy reviews not yet done; accounts invite-only; `X-Robots-Tag: noindex` still on (pre-launch).
- `docs/TODO.md` items waiting on the owner (monitoring accounts, Postmark, real-phone checks, contact inbox).

## Next actions

See the task table. Update this file at each milestone.

## Verified / not verified

Filled in at the end of the sprint.
