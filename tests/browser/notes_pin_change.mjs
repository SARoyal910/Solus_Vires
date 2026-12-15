// A PIN changed on another device, in headless Chrome against a local preview.
// Two tabs on one account stand in for a phone and a laptop: the phone has an
// entry half written when the laptop changes the PIN. The phone's save must
// be refused (never stored under the dead key), the page must lock, and the
// entry must come back in the composer after unlocking with the new PIN.
//   PREVIEW_URL=http://127.0.0.1:8099 node tests/browser/notes_pin_change.mjs
// One throwaway account on the local preview; never point it at production.
import puppeteer from "puppeteer-core";
import crypto from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BASE = process.env.PREVIEW_URL || "http://127.0.0.1:8099";
const PASSWORD = "pw-" + crypto.randomBytes(8).toString("hex");
const OLD_PIN = "old-pin-" + crypto.randomBytes(8).toString("hex");
const NEW_PIN = "new-pin-" + crypto.randomBytes(8).toString("hex");
const results = [];
const check = (name, ok, extra = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  (" + extra + ")" : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless: true,
  args: process.env.CI ? ["--no-sandbox"] : [],
});
const ctx = await browser.createBrowserContext();
const phone = await ctx.newPage();
const laptop = await ctx.newPage();
for (const p of [phone, laptop]) {
  await p.setViewport({ width: 1100, height: 900 });
  p.on("pageerror", (e) => check("no page errors", false, e.message));
}

async function waitFor(fn, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await sleep(150); }
  return false;
}
const text = (p, sel) => p.$eval(sel, (el) => el.textContent);
const visible = (p, id) => p.$eval(`#${id}`, (el) => !el.hidden && el.getBoundingClientRect().height > 0);
async function unlock(p, pin) {
  await p.evaluate((pin) => { const f = document.getElementById("pin-unlock-form"); f.pin.value = pin; f.requestSubmit(); }, pin);
}
const serverEntries = () => laptop.evaluate(async () => (await (await fetch("/api/evidence/entries")).json()).length);

// Account, PIN, one saved note.
await phone.goto(`${BASE}/account.html`, { waitUntil: "load" });
const user = "pinchange_" + crypto.randomBytes(4).toString("hex");
const reg = await phone.evaluate(async (u, p) => {
  const opts = (b) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });
  return [(await fetch("/api/auth/register", opts({ username: u, password: p }))).status, (await fetch("/api/auth/login", opts({ username: u, password: p }))).status];
}, user, PASSWORD);
if (reg[0] !== 200 || reg[1] !== 200) throw new Error("account setup failed " + reg);
await phone.goto(`${BASE}/log.html`, { waitUntil: "load" });
await waitFor(() => visible(phone, "pin-setup-view"));
await phone.evaluate((pin) => { const f = document.getElementById("pin-setup-form"); f.pin.value = pin; f.pin_confirm.value = pin; f.requestSubmit(); }, OLD_PIN);
await waitFor(() => visible(phone, "entries-first-btn"));
await phone.evaluate(() => { document.getElementById("entries-first-btn").click(); document.getElementById("first-save-ack").click(); });
await phone.evaluate(() => { const f = document.getElementById("entry-form"); f.text.value = "Saved before the change."; f.requestSubmit(); });
await waitFor(async () => /^Saved/.test(await text(phone, "#entry-status")), 40000);

// The phone starts a second entry, with a photo, and doesn't save yet.
const photo = join(mkdtempSync(join(tmpdir(), "sv-pinchange-")), "door.jpg");
writeFileSync(photo, Buffer.from(await phone.evaluate(async () => {
  const c = document.createElement("canvas"); c.width = 60; c.height = 40;
  c.getContext("2d").fillRect(0, 0, 60, 40);
  return [...new Uint8Array(await (await new Promise((r) => c.toBlob(r, "image/jpeg"))).arrayBuffer())];
})));
await phone.evaluate(() => document.getElementById("new-entry-btn").click());
await phone.evaluate(() => { const f = document.getElementById("entry-form"); f.text.value = "Half written on the phone."; f.title.value = "Friday"; f.entry_date.value = "2026-12-12"; f.date_approx.checked = true; });
await (await phone.$("#entry-form input[name=photos]")).uploadFile(photo);

// The laptop changes the PIN.
await laptop.goto(`${BASE}/log.html`, { waitUntil: "load" });
await waitFor(() => visible(laptop, "pin-unlock-view"));
await unlock(laptop, OLD_PIN);
await waitFor(() => visible(laptop, "unlocked-view"));
await laptop.evaluate((cur, next) => {
  const f = document.getElementById("change-pin-form");
  f.current_pin.value = cur; f.new_pin.value = next; f.new_pin_confirm.value = next; f.requestSubmit();
}, OLD_PIN, NEW_PIN);
check("the laptop changes the PIN", await waitFor(async () => /^Done/.test(await text(laptop, "#change-pin-status")), 60000), await text(laptop, "#change-pin-status"));
const before = await serverEntries();

// The phone, still unlocked under the old PIN, presses Save.
await phone.evaluate(() => document.getElementById("entry-form").requestSubmit());
check("the phone's save is refused and the page locks", await waitFor(() => visible(phone, "pin-unlock-view")));
check("it says why, and that the entry is kept", /changed on another device/.test(await text(phone, "#pin-unlock-status")) && /kept here/.test(await text(phone, "#pin-unlock-status")), await text(phone, "#pin-unlock-status"));
check("nothing was stored under the old PIN", (await serverEntries()) === before);
const shownWhileLocked = await phone.evaluate(() => {
  const f = document.getElementById("entry-form");
  return [f.text.value, f.title.value, document.getElementById("photo-tray").textContent, document.getElementById("entries-list").textContent].join("");
});
check("while locked, the draft is not in the page", shownWhileLocked === "", shownWhileLocked);

// The old PIN no longer opens it; the new one brings the entry back.
await unlock(phone, OLD_PIN);
check("the old PIN is refused", await waitFor(async () => /Incorrect PIN/.test(await text(phone, "#pin-unlock-status"))));
await unlock(phone, NEW_PIN);
check("the new PIN unlocks", await waitFor(() => visible(phone, "unlocked-view")));
check("the entry is back in the composer, unsaved", await waitFor(() => visible(phone, "composer")) && /isn't saved yet/.test(await text(phone, "#entry-status")), await text(phone, "#entry-status"));
const restored = await phone.evaluate(() => {
  const f = document.getElementById("entry-form");
  return { text: f.text.value, title: f.title.value, date: f.entry_date.value, approx: f.date_approx.checked, photos: document.querySelectorAll("#photo-tray .tray-item").length };
});
check("text, title, date and photo all came back", restored.text === "Half written on the phone." && restored.title === "Friday" && restored.date === "2026-12-12" && restored.approx && restored.photos === 1, JSON.stringify(restored));

await phone.evaluate(() => document.getElementById("entry-form").requestSubmit());
await waitFor(async () => /^Saved|Unable|Something/.test(await text(phone, "#entry-status")), 40000);
check("it saves under the new PIN, with its photo", (await text(phone, "#entry-status")) === "Saved with 1 photo. Only you can read this.", await text(phone, "#entry-status"));
const titles = await phone.$$eval("#entries-list .entry-title", (els) => els.map((e) => e.textContent));
check("every entry is readable under the new PIN", titles.length === 2 && titles.includes("Friday") && !titles.some((t) => /different PIN/.test(t)), titles.join(" | "));

// A plain lock after that keeps nothing.
await phone.evaluate(() => { document.getElementById("new-entry-btn").click(); document.getElementById("entry-form").text.value = "not kept"; });
await phone.evaluate(() => document.getElementById("lock-now-btn").click());
await unlock(phone, NEW_PIN);
await waitFor(() => visible(phone, "unlocked-view"));
await sleep(500);
check("an ordinary lock still wipes the draft", (await phone.evaluate(() => document.getElementById("entry-form").text.value)) === "" && !(await visible(phone, "composer")));

await browser.close();
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
