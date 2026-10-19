# Grant-readiness summary

**As of:** 2026-10-19. A one-page statement of what Solus Vires is, what is built and proven, and what is
honestly not yet true. Written so that nothing in it has to be walked back in a funder's diligence call.
Technical detail and reliability evidence: `docs/INVESTOR_PACK.md`; the children's section: `docs/CHILDREN_CENTER.md`.

## What it is

Solus Vires (solusvires.com) is a free, private safety and resource website for anyone being hurt by a
partner or family member, whatever their gender, and for the people around them. It is built and run by
Steven Royal through Omnia Royal LLC. It is **not** a registered nonprofit, has **no** fiscal sponsor,
**no** partner organizations, and **no** external reviews completed. The stated intent (on `/about.html`)
is to find a nonprofit or advocacy partner to review it and, eventually, help run it.

## What exists and is tested

- **Public information** that leads with what a person needs: in danger now, not sure if it is abuse,
  wanting to plan. Pages for men, for friends and family, for trusted contacts, for advocates, for a
  watched phone, and a Spanish crisis path (draft, pending native-speaker review).
- **Verified directories** of national hotlines, legal aid, and mental-health resources, each checked
  against the organization's own website, with the check date recorded in the page source.
- **A Children's Resource Center** (`/children/`, built 2026-10-19): plain-language pages for children
  aged 6 to 9 and teens aged 10 to 17, a trauma-informed caregivers' guide, and four tap-only activities
  (Feelings Explorer, Calm Corner, Trusted grown-ups, Safe Choices). It collects nothing from a child: no
  account, no name, no text input, no storage of any kind, no chat, no automated advice. An automated
  browser test asserts the no-storage and no-network properties after exercising every activity.
- **Survivor tools** behind invite-only accounts: a notes and evidence log encrypted in the browser with
  a PIN the server never sees (the operator cannot read it), encrypted photos with hidden location data
  removed, a fillable encrypted safety plan, a court-oriented export with a tamper-evident attestation and
  an offline verifier, and opt-in "I'm OK" check-ins that alert trusted contacts by push and email.
- **Safety engineering**: Quick Exit on every page, a plain low-key view that also works without
  JavaScript, neutral tab titles on private pages, no analytics, no access logs, no third-party scripts,
  a strict enforced Content-Security-Policy, security headers on every response, rate limiting on the
  real visitor IP, encrypted nightly backups with a rehearsed restore, and a written threat model and
  incident plan.
- **Automated evidence**: 167 backend tests, 38 browser-side unit tests, and headless-Chrome suites
  covering the notes PIN and vault flows, the offline copy, the header and Quick Exit, the children's
  pages, and a click-through of every page under the real policy with zero violations. All run in CI on
  every push.

## What is deliberately not built

A public registry of alleged abusers (rejected permanently), real-time location sharing, SMS alerts,
multi-factor login (conflicts with the shared-device threat model), chat or messaging of any kind, AI
counseling, and any collection of children's personal information.

## What is not yet true

Funders should read these as the work a grant would pay for, not as omissions in the pitch.

1. **No external review.** Legal counsel has not reviewed the privacy statement or terms; no domestic
   violence advocacy organization has reviewed the copy or the flows; no child-trauma clinician has
   reviewed the children's section. Request packets are drafted in `docs/legal/` and `docs/advocacy/`.
   Accounts stay invite-only and the site stays out of search engines until these are done.
2. **No usage or impact data.** The site is not promoted and keeps no visitor logs by design, so there
   are no visitor counts, outcome figures, or testimonials, and none are claimed anywhere.
3. **No security audit.** Internal threat modelling and tests only.
4. **One person.** No second operator yet for incidents; monitoring accounts are set up by hand.
5. **Spanish is a draft** and the children's section is English only.
6. **Accessibility** has been checked structurally and by automated tests, not yet with screen-reader
   users or an accessibility audit.

## What funding would buy (in order)

Advocacy and legal review of the whole site including the children's section; a clinician review and a
small usability study of the children's pages with children of the target ages; a native-speaker Spanish
review and Spanish children's pages; an independent security audit; a second operator and managed
database; then promotion through advocates rather than search.

## Where the evidence is

`docs/PROGRESS.md` (what is live), `docs/THREAT_MODEL.md`, `docs/INCIDENT_PLAN.md`, `docs/RUNBOOK.md`,
`docs/SCALE.md`, `docs/INVESTOR_PACK.md`, `docs/CHILDREN_CENTER.md`, the CI history on GitHub, and the
source itself (every resource page ends with a dated sources comment).
