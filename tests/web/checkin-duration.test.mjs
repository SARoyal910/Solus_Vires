// Check-in schedule durations: whole hours or days on the page, whole hours
// within the server's limits (backend/app/schemas/checkin.py: interval 1-336,
// grace 0-168).
//   node --test tests/web/
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

globalThis.window = globalThis;
vm.runInThisContext(readFileSync(new URL("../../html/checkin-duration.js", import.meta.url), "utf8"));
const D = globalThis.CheckinDuration;

test("limits match the server's schema", () => {
  const schema = readFileSync(new URL("../../backend/app/schemas/checkin.py", import.meta.url), "utf8");
  assert.match(schema, /interval_hours: int = Field\(ge=1, le=336\)/);
  assert.match(schema, /grace_hours: int = Field\(ge=0, le=168\)/);
  assert.deepEqual(D.LIMITS, { interval: { min: 1, max: 336 }, grace: { min: 0, max: 168 } });
});

test("hours and days convert to whole hours", () => {
  assert.equal(D.toHours("8", "hours", "interval"), 8);
  assert.equal(D.toHours("3", "days", "interval"), 72);
  assert.equal(D.toHours(" 14 ", "days", "interval"), 336);
  assert.equal(D.toHours("0", "hours", "grace"), 0);
  assert.equal(D.toHours("7", "days", "grace"), 168);
});

test("anything outside the limits or not a whole number is refused, not rounded", () => {
  for (const [value, unit, kind] of [
    ["0", "hours", "interval"], ["337", "hours", "interval"], ["15", "days", "interval"],
    ["169", "hours", "grace"], ["8", "days", "grace"], ["1.5", "hours", "interval"],
    ["-2", "hours", "grace"], ["", "hours", "interval"], ["two", "hours", "interval"], ["1e2", "hours", "interval"],
  ]) {
    assert.equal(D.toHours(value, unit, kind), null, `${value} ${unit} (${kind})`);
  }
});

test("saved hours show as whole days from two days up, otherwise hours", () => {
  assert.deepEqual(D.fromHours(48), { value: 2, unit: "days" });
  assert.deepEqual(D.fromHours(24), { value: 24, unit: "hours" });
  assert.deepEqual(D.fromHours(36), { value: 36, unit: "hours" });
  assert.deepEqual(D.fromHours(12), { value: 12, unit: "hours" });
  assert.deepEqual(D.fromHours(0), { value: 0, unit: "hours" });
});

test("every saved value survives a round trip through the form", () => {
  for (const kind of ["interval", "grace"]) {
    for (let h = D.LIMITS[kind].min; h <= D.LIMITS[kind].max; h++) {
      const { value, unit } = D.fromHours(h);
      assert.equal(D.toHours(String(value), unit, kind), h, `${kind} ${h}`);
    }
  }
});

test("phrases read naturally", () => {
  assert.equal(D.phrase(1), "1 hour");
  assert.equal(D.phrase(8), "8 hours");
  assert.equal(D.phrase(24), "24 hours");
  assert.equal(D.unitWord("1", "days"), "day");
  assert.equal(D.unitWord("2", "days"), "days");
  assert.equal(D.phrase(168), "7 days");
  assert.equal(D.range("interval"), "1 hour to 14 days");
  assert.equal(D.range("grace"), "0 hours to 7 days");
});
