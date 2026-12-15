// "About the person hurting you" with more than one person, and entries that
// say who was involved (docs/PROFILES_PLAN.md), in headless Chrome against a
// local preview. Checks what is stored by decrypting it here with the PIN:
// the server only ever holds ciphertext.
//   PREVIEW_URL=http://127.0.0.1:8099 node tests/browser/notes_people.mjs
// One throwaway account on the local preview; never point it at production.
import puppeteer from "puppeteer-core";
import crypto from "node:crypto";

const BASE = process.env.PREVIEW_URL || "http://127.0.0.1:8099";
const PASSWORD = "pw-" + crypto.randomBytes(8).toString("hex");
const PIN = "pin-" + crypto.randomBytes(8).toString("hex");
const results = [];
const check = (name, ok, extra = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  (" + extra + ")" : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
  await waitFor(async () => !(await page.$eval("#entries-state", (b) => b.dataset.state === "loading")));
}
async function lockAndUnlock() {
  await click("lock-now-btn");
  await waitFor(() => visible("pin-unlock-view"));
  await unlock();
}

// Reads what the server holds and decrypts it with the PIN, in the page.
const stored = (path) => page.evaluate(async (pin, p) => {
  const salt = (await (await fetch("/api/evidence/salt")).json()).salt;
  const key = await EvidenceCrypto.deriveKey(pin, salt);
  const data = await (await fetch(p)).json();
  const one = async (b) => EvidenceCrypto.decryptJSON(key, b.ciphertext, b.iv);
  return Array.isArray(data) ? Promise.all(data.map(one)) : data && one(data);
}, PIN, path);

const people = () => page.$$eval("#people-list .person-fieldset", (sets) => sets.map((fs) => ({
  id: fs.dataset.id, name: fs.querySelector("[name=name]").value, legend: fs.querySelector(".person-legend").hidden ? "" : fs.querySelector(".person-legend").textContent,
})));
const fillPerson = (index, values) => page.evaluate((i, v) => {
  const fs = document.querySelectorAll("#people-list .person-fieldset")[i];
  for (const [k, val] of Object.entries(v)) {
    const el = fs.querySelector(`[name=${k}]`);
    el.value = val;
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }
}, index, values);
async function saveProfile() {
  await page.evaluate(() => { document.getElementById("profile-status").textContent = ""; document.getElementById("profile-form").requestSubmit(); });
  await waitFor(async () => (await text("#profile-status")) !== "");
  return text("#profile-status");
}
const entryCard = () => page.$("#entries-list .entry-card");

// --- account, PIN, and a profile saved by the previous page (v1) ---
await page.goto(`${BASE}/account.html`, { waitUntil: "load" });
const user = "people_" + crypto.randomBytes(4).toString("hex");
const reg = await page.evaluate(async (u, p) => {
  const opts = (b) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });
  return [(await fetch("/api/auth/register", opts({ username: u, password: p }))).status, (await fetch("/api/auth/login", opts({ username: u, password: p }))).status];
}, user, PASSWORD);
if (reg[0] !== 200 || reg[1] !== 200) throw new Error("account setup failed " + reg);
await page.goto(`${BASE}/log.html`, { waitUntil: "load" });
await waitFor(() => visible("pin-setup-view"));
await page.evaluate((pin) => { const f = document.getElementById("pin-setup-form"); f.pin.value = pin; f.pin_confirm.value = pin; f.requestSubmit(); }, PIN);
await waitFor(() => visible("unlocked-view"));

check("an empty vault shows one blank person to fill in", JSON.stringify((await people()).map((p) => p.name)) === '[""]');
check("composer explains where to add people first", await page.$eval("#composer-people-hint", (el) => !el.hidden));

const v1Status = await page.evaluate(async (pin) => {
  const salt = (await (await fetch("/api/evidence/salt")).json()).salt;
  const key = await EvidenceCrypto.deriveKey(pin, salt);
  const blob = await EvidenceCrypto.encryptJSON(key, { name: "Jordan", relationship: "ex-partner", notes: "Drives a blue van" });
  return (await fetch("/api/evidence/case-profile", { method: "PUT", headers: { "Content-Type": "application/json", "X-Vault-Salt": salt }, body: JSON.stringify(blob) })).status;
}, PIN);
if (v1Status !== 200) throw new Error("v1 seed failed " + v1Status);
await lockAndUnlock();

let list = await people();
check("a profile saved by the previous page loads as person 1", list.length === 1 && list[0].name === "Jordan" && list[0].id === "legacy", JSON.stringify(list));
check("one person: singular heading, no Person 1 label", (await text("#people-title")) === "About the person hurting you" && list[0].legend === "");
check("composer offers that person to mark", (await page.$$eval("#composer-people label", (ls) => ls.map((l) => l.textContent.trim()))).join() === "Jordan");
check("loading the old profile writes nothing back", (await stored("/api/evidence/case-profile")).version === undefined);

// --- a second person ---
await click("add-person-btn");
await fillPerson(1, { name: "Sam", relationship: "his father" });
list = await people();
check("two people: plural heading and numbered legends", (await text("#people-title")) === "About the people hurting you" && list[0].legend === "Person 1: Jordan" && list[1].legend === "Person 2: Sam", JSON.stringify(list));
check("saving says so", (await saveProfile()) === "Saved.");
let profile = await stored("/api/evidence/case-profile");
const samId = profile.people[1].id;
check("stored as v2 with both people, in order", profile.version === 2 && profile.people.map((p) => p.name).join() === "Jordan,Sam");
check("Jordan keeps the id notes may already use", profile.people[0].id === "legacy");
check("person 1 is copied at the top level for the previous page", profile.name === "Jordan" && profile.relationship === "ex-partner" && profile.notes === "Drives a blue van");
check("a new person gets a random id", /^[0-9a-f-]{36}$/.test(samId), samId);

// --- an entry that says who was involved ---
await click("new-entry-btn");
await page.evaluate((id) => {
  const f = document.getElementById("entry-form");
  f.text.value = "They both came to the house.";
  f.title.value = "Saturday";
  f.entry_date.value = "2026-12-12";
  document.querySelector(`#composer-people input[value="${id}"]`).checked = true;
  f.requestSubmit();
}, samId);
await waitFor(async () => /^Saved|Unable|Something/.test(await text("#entry-status")), 30000);
check("entry saves", /^Saved/.test(await text("#entry-status")), await text("#entry-status"));
let entries = await stored("/api/evidence/entries");
check("the entry stores the person's id, inside its encryption", JSON.stringify(entries[0].people) === JSON.stringify([samId]) && entries[0].text === "They both came to the house.");
check("the opened entry names who was involved", (await page.$eval("#entries-list .entry-people-line", (el) => el.textContent)) === "Who was involved: Sam");
await page.evaluate(() => { for (const c of document.querySelectorAll(".entry-card")) c.open = false; });
const closed = await page.$eval("#entries-list .entry-card", (c) => c.innerText);
check("a closed entry never shows a name", !/Sam|Jordan/.test(closed), closed);

// --- change who was involved on a saved entry ---
await page.evaluate(() => { document.querySelector("#entries-list .entry-card").open = true; });
await page.evaluate(() => [...document.querySelectorAll("#entries-list .entry-people button")].find((b) => /who was involved/.test(b.textContent)).click());
await page.evaluate(() => { document.querySelector('#entries-list .entry-people-editor input[value="legacy"]').checked = true; });
await page.evaluate(() => [...document.querySelectorAll("#entries-list .entry-people-editor button")].find((b) => b.textContent === "Save").click());
await waitFor(async () => (await page.$eval("#entries-list .entry-people-line", (el) => el.textContent)) === "Who was involved: Jordan, Sam");
check("changing who was involved updates the entry", (await page.$eval("#entries-list .entry-people-line", (el) => el.textContent)) === "Who was involved: Jordan, Sam");
entries = await stored("/api/evidence/entries");
check("only the people changed; the text and date are as written", entries[0].people.slice().sort().join() === ["legacy", samId].sort().join() && entries[0].text === "They both came to the house." && entries[0].title === "Saturday" && entries[0].entry_date === "2026-12-12", JSON.stringify(entries[0]));

// --- search and export ---
const searchShows = (q) => page.evaluate((query) => {
  const s = document.getElementById("entry-search"); s.value = query; s.dispatchEvent(new Event("input"));
  return [...document.querySelectorAll("#entries-list .entry-card")].filter((c) => !c.hidden).length;
}, q);
check("search finds an entry by who was involved", (await searchShows("jordan")) === 1 && (await searchShows("nobody-like-this")) === 0);
await searchShows("");
await click("export-open-btn");
await waitFor(() => visible("export-view"));
const exported = await text("#export-doc");
check("the copy lists both people under a plural heading", /The people causing harm/.test(exported) && /Person 1: Jordan/.test(exported) && /Person 2: Sam/.test(exported));
check("the copy says who was involved in the entry", /Who was involved: Jordan, Sam/.test(exported));
await click("export-close-btn");

// --- removing a person ---
await page.evaluate(() => document.querySelectorAll("#people-list .person-remove")[1].click());
check("removing warns which entries it affects", /Removed Sam\..*1 entry will no longer say Sam was involved/.test(await text("#profile-status")), await text("#profile-status"));
check("saving after a removal", (await saveProfile()) === "Saved.");
check("the entry now names only who is left", await waitFor(async () => (await page.$eval("#entries-list .entry-people-line", (el) => el.textContent)) === "Who was involved: Jordan"));
entries = await stored("/api/evidence/entries");
check("the entry itself is untouched by the removal", entries[0].people.includes(samId));
profile = await stored("/api/evidence/case-profile");
check("the removed person is gone from the stored list", profile.people.length === 1 && profile.people[0].name === "Jordan");

// --- the limit, and locking discards unsaved people ---
for (let i = 0; i < 12; i++) {
  if (!(await page.$eval("#add-person-btn", (b) => !b.hidden))) break;
  await click("add-person-btn");
}
check("no more than 10 people can be added", (await people()).length === 10 && (await page.$eval("#add-person-btn", (b) => b.hidden)) && (await visible("people-limit")));
await lockAndUnlock();
check("locking discards people that were never saved", (await people()).length === 1);
await click("lock-now-btn");
await waitFor(() => visible("pin-unlock-view"));
check("locking wipes names from the page", !(await page.evaluate(() => document.body.innerText.includes("Jordan") || [...document.querySelectorAll("#people-list input")].some((i) => i.value))));

await browser.close();
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
