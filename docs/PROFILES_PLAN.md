# Plan: more than one person in "About the person hurting you"

Status: **proposed, not approved.** Written 2026-12-15. Nothing here is built.

## Problem

The Notes page has one card for details about the person causing harm (the
"case profile": name, relationship, other details). An account can hold exactly
one. The site is for anyone hurt by a partner **or family member**, and family
harm often involves more than one person: a parent and a sibling, a partner and
their relatives, an ex and a new partner. Today the only workaround is typing
two people into the same free-text boxes, which also blurs them together in the
printed copy an advocate or court might read.

## Current state

| Piece | Where | Today |
|---|---|---|
| Table | `case_profiles`, `backend/app/models/evidence.py` | One row per user (unique `user_id`), `ciphertext` + `iv` only |
| API | `GET/PUT /api/evidence/case-profile`, `backend/app/api/evidence.py` | Get or upsert the single blob; writes pass the `X-Vault-Salt` check (`core/vault_key.py`) |
| Encrypted content | `html/log.js` profile form submit | `{name, relationship, notes}` |
| PIN change | `backend/app/services/vault.py` `rekey` | Re-encrypts the one blob alongside notes, photos, plan |
| Signed save records | `attest.record(..., "profile", profile.id, ...)` | One record per save of the blob |
| Wrong-PIN check | `log.js` `tryDecryptSavedData` | Decrypts the profile, else the first note |
| Export | `html/notes-export.js` | One "The person causing harm" section |
| Verification file | `log.js` export: `kind: "profile"` item | Uses the profile's attestation rows |
| Owner dashboard | `services/insights.py` `accounts_with_profile` | Counts rows (= accounts, while one per account) |

## Options

### A. Several people inside the one encrypted record (recommended)

Keep one `case_profiles` row per account. Change only what is *inside* the
encryption, from one person to a list:

```js
// today
{ name, relationship, notes }
// new
{ version: 2, people: [ { id, name, relationship, notes }, ... ] }
```

`id` is a random client-side id (`crypto.randomUUID()`), used only so the page
can tell cards apart; the server never sees it.

**What changes:** front end only, in `log.js` (load, render a card per person,
"Add another person", remove a person) and `notes-export.js` (a section per
person). Reading an old-shape blob upgrades it in memory to `{version: 2,
people: [old]}`; it is written back in the new shape on the next save.

**What does not change:** the table, the migration history, the API, the PIN
change (`rekey` still re-encrypts one blob), the save records, the
verification file, the wrong-PIN check, the dashboard, and the privacy page's
list of what is stored (still one encrypted profile per account; only the wording
gets "people").

**Why recommended:**
- **More private.** With separate rows, the server would learn *how many*
  people each survivor is documenting. That is metadata about their situation,
  and a subpoena or a breach would reveal it. Inside one encrypted record, the
  server learns nothing new, not even the count.
- **Smaller and safer.** No migration, no API version change, no change to the
  PIN-change path, which is the riskiest code in the vault.
- **The structural-privacy guarantee stays word for word**
  (`docs/ACCOUNTS_AND_NOTES.md`: one encrypted row per user, referencing nothing
  outside its owner).

**Costs:**
- Every save rewrites the whole list. It is small text: a cap of 10 people with
  a 4,000-character limit on "Other details" stays far below the 200,000-character
  ciphertext limit in `EncryptedBlob`.
- The signed save record covers the list as a whole, not each person. For
  evidence that is arguably better: it proves what the whole record said at
  that time.
- Two tabs editing at once: the last save wins for the whole list. That is
  already true today for the single profile. The `X-Vault-Salt` check still
  stops a stale tab under an old PIN.
- **One-way upgrade risk:** a tab still running the old `log.js` (cached, or open
  across the deploy) would read a v2 record as empty fields, and saving would
  overwrite the list with one person. The fix is part of the plan: the old
  page can't be changed after the fact, so the new page writes v2 **and** keeps
  the first person's fields at the top level (`name`, `relationship`, `notes`)
  for one release. The old page then shows person 1 correctly. A save from the old
  page would still drop persons 2+, so the risk window is "someone saves from a tab
  opened before the deploy". That is narrow, because `log.html` is `no-store` and
  locks itself when idle or hidden. The top-level copy is removed one release later.

### B. One database row per person

Drop the unique constraint on `case_profiles.user_id`, add list, create, update and
delete endpoints, make `rekey` accept a list of profiles with the same
set-equality check as notes, and give each person their own save records.

**Choose this only if** each person needs a separate identity on the
server, for example to link individual notes to a person *server-side*, or to
share one person's details on their own. Neither is planned. It costs a
migration, a new API, changes to the PIN-change code, the dashboard query
(`count(distinct user_id)`), a privacy-page change (the server learns the
count), and about twice the tests of option A.

## Decisions for the owner

1. **A or B.** Recommendation: **A**.
2. **Cap on people per account.** Recommendation: **10**. It keeps the
   record small and the page usable; nobody realistic needs more, and the
   free-text field still exists.
3. **Linking notes to a person** (a "Who was involved" choice on each note).
   Recommendation: **not in this change.** It's worth doing later. With option A the
   link would live inside each note's encryption, so the server still learns
   nothing.
4. **Wording.** Section title stays "About the person hurting you"; once there are
   two people it becomes "About the people hurting you", the button reads "Add
   another person", and each card is headed with the name typed in (or "Person 2"
   until one is). The export uses "The person causing harm" / "The people causing
   harm" with "Person 1", "Person 2" sub-headings.
5. **More structured fields** (date of birth, address, vehicle, workplace,
   access to weapons). Protective-order forms usually ask for some of these, but
   which ones varies by state. Recommendation: **not in this change.** Keep
   "Other details" free text, and ask an advocate which fields matter before
   adding any. A field list we invent ourselves risks implying legal guidance
   we haven't verified (CLAUDE.md rule 7).

## Implementation steps (option A)

1. `log.js`: `state.profile` becomes `state.people`. Add `readProfile(blob)` to
   upgrade v1 to v2 in memory, and `writeProfile(people)` to build v2 plus the
   one-release top-level copy of person 1. Pure functions, so they can be
   unit-tested.
2. `log.html` + `log.js`: render one card per person from a `<template>` (no
   inline HTML strings, CSP-safe), "Add another person" (hidden at the cap),
   "Remove" per card with the existing undo bar pattern. Save writes the whole list.
3. `notes-export.js`: a section per person; the empty-person filter applies per
   person; singular or plural heading.
4. Wording updates: privacy page ("details about the people hurting you"),
   advocates page, verify page label, `docs/ACCOUNTS_AND_NOTES.md`.
5. A follow-up change one release later removes the top-level person-1 copy.

## Tests

- **Unit (`tests/web/`, no Docker):** v1 → v2 upgrade; v2 round trip; the
  top-level copy matches person 1; empty people dropped from the export; singular
  and plural headings; cap enforced.
- **Browser (`tests/browser/notes_vault.mjs` or a new `notes_people.mjs`):**
  add two people, save, lock, unlock, both come back; remove one, undo; a v1 record
  saved by the current code loads as person 1; export shows both; PIN change
  keeps both readable; no network write except the one `PUT` per save.
- **Regression:** existing `notes_pin_change.mjs`, `notes_journal.mjs`,
  `csp_clickthrough.mjs`, and the backend suite unchanged (no backend change).

## Risks

| Risk | Mitigation |
|---|---|
| Old tab overwrites the list with one person | Top-level person-1 copy for one release; `no-store` + auto-lock keep old tabs rare |
| Bug in the v1 → v2 upgrade loses the existing profile | Upgrade happens in memory only, and nothing is written until the person saves; unit tests on real v1 shapes |
| Accidental removal of a person | Undo bar, the same pattern as notes; nothing leaves the server until the next save |
| Page gets long with many people | Cards collapse to their heading after the first; cap at 10 |

## Size

Option A: front end only, roughly a day's work including tests. No migration,
and the deploy has no database step. Option B: about twice that, plus a migration.
