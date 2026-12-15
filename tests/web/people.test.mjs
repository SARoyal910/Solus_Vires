// "About the person hurting you": the encrypted profile's shape, v1 -> v2,
// the 10-person limit, and how notes name the people they're linked to.
//   node --test tests/web/
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

globalThis.window = globalThis;
vm.runInThisContext(readFileSync(new URL("../../html/notes-people.js", import.meta.url), "utf8"));
const P = globalThis.NotesPeople;

const person = (id, name = "", relationship = "", notes = "") => ({ id, name, relationship, notes });

test("a v1 profile reads as one person with a fixed id", () => {
  const people = P.read({ name: "J.", relationship: "ex-partner", notes: "drives a blue van" });
  assert.deepEqual(people, [person(P.LEGACY_ID, "J.", "ex-partner", "drives a blue van")]);
  // Same id every time, so a note linked before the next save still matches.
  assert.equal(P.read({ name: "J." })[0].id, P.LEGACY_ID);
});

test("an empty or missing profile reads as nobody", () => {
  assert.deepEqual(P.read(null), []);
  assert.deepEqual(P.read({ name: "", relationship: " ", notes: "" }), []);
  assert.deepEqual(P.read({ version: 2, people: [] }), []);
});

test("v2 round-trips, in order", () => {
  const people = [person("a", "Sam", "father"), person("b", "Alex", "brother", "line one\nline two")];
  assert.deepEqual(P.read(P.write(people)), people);
});

test("write keeps person 1 at the top level for a tab still on the old page", () => {
  const blob = P.write([person("a", "Sam", "father", "x"), person("b", "Alex")]);
  assert.equal(blob.version, 2);
  assert.deepEqual([blob.name, blob.relationship, blob.notes], ["Sam", "father", "x"]);
  assert.deepEqual(P.write([]), { version: 2, people: [], name: "", relationship: "", notes: "" });
});

test("the limit is 10 people: write refuses more, read keeps the first 10", () => {
  const eleven = Array.from({ length: 11 }, (_, i) => person(`p${i}`, `Name ${i}`));
  assert.throws(() => P.write(eleven), /at most 10/);
  const read = P.read({ version: 2, people: eleven });
  assert.equal(read.length, P.MAX_PEOPLE);
  assert.equal(read[9].id, "p9");
});

test("read drops malformed people, repeated ids and fields of the wrong type", () => {
  const read = P.read({ version: 2, people: [null, "x", { name: "no id" }, person("a", "Sam"), person("a", "Duplicate"), { id: "b", name: 7, notes: "ok" }] });
  assert.deepEqual(read, [person("a", "Sam"), person("b", "", "", "ok")]);
});

test("a person is labelled by name, then relationship, then position", () => {
  assert.equal(P.label(person("a", "  Sam  "), 0), "Sam");
  assert.equal(P.label(person("a", "", "brother"), 1), "brother");
  assert.equal(P.label(person("a"), 2), "Person 3");
});

test("namesFor follows the profile's order and skips people who were removed", () => {
  const people = [person("a", "Sam"), person("b", "Alex"), person("c", "", "aunt")];
  assert.deepEqual(P.namesFor(["c", "a", "gone"], people), ["Sam", "aunt"]);
  assert.deepEqual(P.namesFor([], people), []);
  assert.deepEqual(P.namesFor(undefined, people), []);
});

test("idsOn reads a note's people defensively", () => {
  assert.deepEqual(P.idsOn({ text: "no people" }), []);
  assert.deepEqual(P.idsOn({ people: ["a", "a", "", 5, null, "b"] }), ["a", "b"]);
  assert.deepEqual(P.idsOn(null), []);
});
