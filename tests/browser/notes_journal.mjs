// Notes journal UX in headless Chrome against a local preview: the composer,
// the photo tray, closed-by-default entries, the summary line, and the
// loading / empty / error states (including a failed load, which used to
// leave the list silently empty and every later save failing).
//   PREVIEW_URL=http://127.0.0.1:8099 node tests/browser/notes_journal.mjs
// One throwaway account on the local preview; never point it at production.
import puppeteer from "puppeteer-core";
import crypto from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BASE = process.env.PREVIEW_URL || "http://127.0.0.1:8099";
const PASSWORD = "pw-" + crypto.randomBytes(8).toString("hex");
const PIN = "pin-" + crypto.randomBytes(8).toString("hex");
const results = [];
const check = (name, ok, extra = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  (" + extra + ")" : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const work = mkdtempSync(join(tmpdir(), "sv-journal-"));
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless: true,
  args: process.env.CI ? ["--no-sandbox"] : [],
});
const page = await (await browser.createBrowserContext()).newPage();
await page.setViewport({ width: 1100, height: 900 });
page.on("pageerror", (e) => check("no page errors", false, e.message));

async function waitFor(fn, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await sleep(150); }
  return false;
}
const text = (sel) => page.$eval(sel, (el) => el.textContent);
const visible = (id) => page.$eval(`#${id}`, (el) => !el.hidden && el.getBoundingClientRect().height > 0);
const click = (id) => page.evaluate((i) => document.getElementById(i).click(), id);
async function unlock() {
  await page.evaluate((pin) => { const f = document.getElementById("pin-unlock-form"); f.pin.value = pin; f.requestSubmit(); }, PIN);
  await waitFor(() => visible("unlocked-view"));
}

// Fail GET /api/evidence/entries the way a proxy does: 502 with an HTML page.
let failEntries = false;
await page.setRequestInterception(true);
page.on("request", (req) => {
  if (failEntries && req.method() === "GET" && new URL(req.url()).pathname === "/api/evidence/entries") {
    req.respond({ status: 502, contentType: "text/html", body: "<html><body>Bad gateway</body></html>" });
  } else {
    req.continue();
  }
});

// Two small real JPEGs, made in the page.
const jpeg = async (color) => Buffer.from(await page.evaluate(async (c) => {
  const cv = document.createElement("canvas");
  cv.width = 120; cv.height = 80;
  const g = cv.getContext("2d");
  g.fillStyle = c; g.fillRect(0, 0, 120, 80);
  const blob = await new Promise((r) => cv.toBlob(r, "image/jpeg", 0.9));
  return [...new Uint8Array(await blob.arrayBuffer())];
}, color));

// Account + PIN.
await page.goto(`${BASE}/account.html`, { waitUntil: "load" });
const user = "journal_" + crypto.randomBytes(4).toString("hex");
const reg = await page.evaluate(async (u, p) => {
  const opts = (b) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });
  return [(await fetch("/api/auth/register", opts({ username: u, password: p }))).status, (await fetch("/api/auth/login", opts({ username: u, password: p }))).status];
}, user, PASSWORD);
if (reg[0] !== 200 || reg[1] !== 200) throw new Error("account setup failed " + reg);
const photoA = join(work, "kitchen.jpg");
const photoB = join(work, "message.jpg");
writeFileSync(photoA, await jpeg("#a33"));
writeFileSync(photoB, await jpeg("#33a"));
await page.goto(`${BASE}/log.html`, { waitUntil: "load" });
await waitFor(() => visible("pin-setup-view"));
await page.evaluate((pin) => { const f = document.getElementById("pin-setup-form"); f.pin.value = pin; f.pin_confirm.value = pin; f.requestSubmit(); }, PIN);
await waitFor(() => visible("unlocked-view"));

// --- empty state and composer ---
check("empty vault says so and offers a first entry", await waitFor(() => visible("entries-first-btn")) && /No entries yet/.test(await text("#entries-state-text")));
check("composer starts closed", !(await visible("composer")));
await click("entries-first-btn");
check("first-entry button opens the composer", await visible("composer"));
const today = await page.evaluate(() => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); });
check("date defaults to today on this device", (await page.$eval("#entry-form", (f) => f.entry_date.value)) === today);
await click("first-save-ack");

// --- photo tray: separate picks add up, Remove drops one ---
const input = () => page.$("#entry-form input[name=photos]");
await (await input()).uploadFile(photoA);
await (await input()).uploadFile(photoB);
check("two separate picks keep both photos", (await page.$$("#photo-tray .tray-item")).length === 2, await text("#tray-status"));
await (await input()).uploadFile(photoA);
check("picking the same photo again doesn't add it twice", (await page.$$("#photo-tray .tray-item")).length === 2);
check("thumbnails are hidden until asked for", (await page.$$("#photo-tray img")).length === 0);
await click("tray-previews-btn");
check("Show previews shows a thumbnail per photo", (await page.$$("#photo-tray img")).length === 2 && (await page.$eval("#tray-previews-btn", (b) => b.getAttribute("aria-pressed"))) === "true");
await click("tray-previews-btn");
check("Hide previews removes them again", (await page.$$("#photo-tray img")).length === 0);

// --- save with a title and an approximate date ---
await page.evaluate(() => {
  const f = document.getElementById("entry-form");
  f.text.value = "He read my messages and took the phone.";
  f.title.value = "Monday evening";
  f.entry_date.value = "2026-12-14";
  f.date_approx.checked = true;
  f.requestSubmit();
});
await waitFor(async () => /^Saved|Unable|Something/.test(await text("#entry-status")), 40000);
check("save confirms privately, with both photos", (await text("#entry-status")) === "Saved with 2 photos. Only you can read this.", await text("#entry-status"));
check("composer closes after saving", !(await visible("composer")));
check("tray is empty for the next entry", (await page.$$("#photo-tray .tray-item")).length === 0);
const card = await page.$eval("#entries-list .entry-card", (c) => ({ open: c.open, date: c.querySelector(".entry-date").textContent, title: c.querySelector(".entry-title").textContent }));
check("the new entry is opened for you", card.open);
check("closed view shows only the date and title", card.date === "Around December 14, 2026" && card.title === "Monday evening", JSON.stringify(card));
check("summary line counts entries and photos", /^1 entry · 2 photos · last added /.test(await text("#vault-summary")), await text("#vault-summary"));

// A second entry, no title, then check what a closed entry reveals.
await click("new-entry-btn");
await page.evaluate(() => { const f = document.getElementById("entry-form"); f.text.value = "Shouting about money."; f.entry_date.value = "2026-12-01"; f.requestSubmit(); });
await waitFor(async () => /^Saved/.test(await text("#entry-status")), 40000);
await page.evaluate(() => { for (const c of document.querySelectorAll(".entry-card")) c.open = false; });
const closedText = await page.evaluate(() => [...document.querySelectorAll(".entry-card")].map((c) => c.innerText).join("\n"));
check("closed entries never show the note's text", !/phone|money/.test(closedText), closedText.replace(/\n/g, " | "));
check("an entry without a title says so", /No title/.test(closedText));
check("search still finds text inside closed entries", await page.evaluate(() => {
  const s = document.getElementById("entry-search"); s.value = "money"; s.dispatchEvent(new Event("input"));
  return [...document.querySelectorAll(".entry-card")].filter((c) => !c.hidden).length === 1;
}));
await page.evaluate(() => { const s = document.getElementById("entry-search"); s.value = ""; s.dispatchEvent(new Event("input")); });

// --- a failed load is shown, retry recovers, and saving still works ---
await click("lock-now-btn");
await waitFor(() => visible("pin-unlock-view"));
failEntries = true;
await unlock();
check("a failed load shows an error, not an empty list", await waitFor(() => visible("entries-retry-btn")) && /didn't load/.test(await text("#entries-state-text")), await text("#entries-state-text"));
failEntries = false;
await click("entries-retry-btn");
check("Try again loads the entries", await waitFor(async () => (await page.$$("#entries-list .entry-card")).length === 2) && !(await visible("entries-state")));
await click("new-entry-btn");
await page.evaluate(() => { const f = document.getElementById("entry-form"); f.text.value = "Saved after a retry."; f.requestSubmit(); });
await waitFor(async () => /^Saved|Unable|Something/.test(await text("#entry-status")), 40000);
check("saving works after a failed load", /^Saved/.test(await text("#entry-status")) && (await page.$$("#entries-list .entry-card")).length === 3, await text("#entry-status"));

// --- order: newest incident first, same day by latest save, undated last ---
// A second December 14 entry, saved after the approximate one, and an
// undated note written straight to the API (the composer requires a date).
await click("new-entry-btn");
await page.evaluate(() => { const f = document.getElementById("entry-form"); f.text.value = "Same day, saved later."; f.title.value = "Later that night"; f.entry_date.value = "2026-12-14"; f.requestSubmit(); });
await waitFor(async () => /^Saved|Unable|Something/.test(await text("#entry-status")), 40000);
const undatedStatus = await page.evaluate(async (pin) => {
  const salt = (await (await fetch("/api/evidence/salt")).json()).salt;
  const key = await EvidenceCrypto.deriveKey(pin, salt);
  const blob = await EvidenceCrypto.encryptJSON(key, { entry_date: "", text: "No date on this one." });
  return (await fetch("/api/evidence/entries", { method: "POST", headers: { "Content-Type": "application/json", "X-Vault-Salt": salt }, body: JSON.stringify(blob) })).status;
}, PIN);
check("fixture: an undated note is stored", undatedStatus === 200, String(undatedStatus));
await click("lock-now-btn");
await waitFor(() => visible("pin-unlock-view"));
await unlock();
await waitFor(async () => (await page.$$("#entries-list .entry-card")).length === 5);
const order = await page.$$eval("#entries-list .entry-card", (cards) => cards.map((c) => `${c.querySelector(".entry-date").textContent} / ${c.querySelector(".entry-title").textContent}`));
const todayLong = await page.evaluate((d) => NotesExport.longDate(d), today);
const expected = [
  `${todayLong} / No title`,
  "December 14, 2026 / Later that night",
  "Around December 14, 2026 / Monday evening",
  "December 1, 2026 / No title",
  "Undated / No title",
];
check("entries are newest first, same day by latest save, approximate dates in place, undated last", JSON.stringify(order) === JSON.stringify(expected), order.join(" | "));

// --- locking wipes the tray and the summary too ---
await click("new-entry-btn");
await (await input()).uploadFile(photoA);
await click("lock-now-btn");
await waitFor(() => visible("pin-unlock-view"));
check("lock clears the photo tray and summary", (await page.$$("#photo-tray .tray-item")).length === 0 && (await text("#vault-summary")) === "");

await browser.close();
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
