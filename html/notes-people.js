// The people a survivor keeps details about ("About the person hurting you"),
// and how notes refer to them. Pure functions: no DOM, no network, so they
// can be tested on their own (tests/web/people.test.mjs).
//
// All of it lives inside the one encrypted case profile, so the server never
// learns how many people there are, or which notes involve whom
// (docs/PROFILES_PLAN.md).
//
//   v1 (before 2026-12): { name, relationship, notes }
//   v2: { version: 2, people: [{ id, name, relationship, notes }],
//         name, relationship, notes }   <- person 1 again, for one release
//
// The top-level copy of person 1 lets a tab still running the previous page
// (opened before the deploy) show person 1 instead of empty fields. Remove it
// one release after this ships.
(() => {
  const MAX_PEOPLE = 10;
  const FIELDS = ["name", "relationship", "notes"];
  // A v1 profile becomes this one person. The id is fixed, not random, so a
  // note linked to them before the profile is saved again still finds them.
  const LEGACY_ID = "legacy";

  function clean(person) {
    const out = { id: String(person.id || "") };
    for (const f of FIELDS) out[f] = typeof person[f] === "string" ? person[f] : "";
    return out;
  }

  function isBlank(person) {
    return FIELDS.every((f) => !String(person[f] || "").trim());
  }

  // Decrypted profile (any version, or null) -> list of people.
  function read(blob) {
    if (!blob || typeof blob !== "object") return [];
    if (blob.version === 2 && Array.isArray(blob.people)) {
      const seen = new Set();
      return blob.people
        .filter((p) => p && typeof p === "object" && p.id && !seen.has(p.id) && seen.add(p.id))
        .slice(0, MAX_PEOPLE)
        .map(clean);
    }
    const legacy = clean({ ...blob, id: LEGACY_ID });
    return isBlank(legacy) ? [] : [legacy];
  }

  // List of people -> the object to encrypt. Throws past the limit, so a
  // caller bug can't quietly drop the eleventh person.
  function write(people) {
    if (people.length > MAX_PEOPLE) throw new Error(`at most ${MAX_PEOPLE} people`);
    const list = people.map(clean);
    const first = list[0] || { name: "", relationship: "", notes: "" };
    return { version: 2, people: list, name: first.name, relationship: first.relationship, notes: first.notes };
  }

  // How a person is named in lists and checkboxes: their name, else how
  // they're related, else their place in the list.
  function label(person, index) {
    const name = String(person.name || "").trim();
    if (name) return name;
    const relationship = String(person.relationship || "").trim();
    if (relationship) return relationship;
    return `Person ${index + 1}`;
  }

  // Note's person ids -> display names, in profile order. Ids that no longer
  // match anyone (the person was removed) are left out.
  function namesFor(ids, people) {
    if (!Array.isArray(ids) || !ids.length) return [];
    const wanted = new Set(ids);
    return people.map((p, i) => (wanted.has(p.id) ? label(p, i) : null)).filter(Boolean);
  }

  // The person ids stored on a decrypted note; anything malformed reads as none.
  function idsOn(note) {
    if (!note || !Array.isArray(note.people)) return [];
    return [...new Set(note.people.filter((id) => typeof id === "string" && id))];
  }

  window.NotesPeople = { MAX_PEOPLE, LEGACY_ID, read, write, label, namesFor, idsOn, isBlank };
})();
