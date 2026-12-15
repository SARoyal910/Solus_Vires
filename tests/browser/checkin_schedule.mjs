// Check-in schedule: any whole number of hours or days (1 hour to 14 days,
// extra time 0 hours to 7 days), the plain-language summary, and that what is
// saved comes back the same after a reload. The check-in API is stood in for
// here, recording what the page sends, so this needs only the pages served
// (no account, no sign-up limit). The backend's own limits are tested in
// backend/tests/test_checkin.py.
//   PREVIEW_URL=http://127.0.0.1:8099 node tests/browser/checkin_schedule.mjs
import puppeteer from "puppeteer-core";

const BASE = process.env.PREVIEW_URL || "http://127.0.0.1:8099";
const results = [];
const check = (name, ok, extra = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  (" + extra + ")" : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless: true,
  args: process.env.CI ? ["--no-sandbox"] : [],
});
const page = await (await browser.createBrowserContext()).newPage();
await page.setViewport({ width: 1280, height: 1000 });
page.on("pageerror", (e) => check("no page errors", false, e.message));

// Stand-in for the check-in API: keeps the schedule the page sends.
let stored = { active: false, interval_hours: 24, grace_hours: 6, next_deadline_at: null, overdue: false, alerts_sent: 0 };
const puts = [];
await page.setRequestInterception(true);
page.on("request", (req) => {
  const path = new URL(req.url()).pathname;
  if (!path.startsWith("/api/")) return req.continue();
  const json = (status, body) => req.respond({ status, contentType: "application/json", body: JSON.stringify(body) });
  if (path === "/api/auth/me") return json(200, { username: "demo", evidence_pin_set: false });
  if (path === "/api/checkin/schedule" && req.method() === "PUT") {
    const body = JSON.parse(req.postData());
    puts.push(body);
    const ok = Number.isInteger(body.interval_hours) && body.interval_hours >= 1 && body.interval_hours <= 336 && Number.isInteger(body.grace_hours) && body.grace_hours >= 0 && body.grace_hours <= 168;
    if (!ok) return json(422, { detail: "invalid" });
    stored = { ...stored, ...body };
    return json(200, stored);
  }
  if (path === "/api/checkin/schedule") return json(200, stored);
  if (path === "/api/checkin/alerts") return json(200, [
    { kind: "reminder", alert_number: null, contacts_notified: 1, emails_sent: 0, emails_via_fallback: 0, pushes_sent: 1, pushes_failed: 0, created_at: "2026-12-15T18:00:00Z" },
    { kind: "alert", alert_number: 1, contacts_notified: 2, emails_sent: 2, emails_via_fallback: 0, pushes_sent: 1, pushes_failed: 0, created_at: "2026-12-15T17:00:00Z" },
  ]);
  return json(200, []);
});
await page.goto(`${BASE}/checkin.html`, { waitUntil: "load" });
await sleep(1500);
const fields = () => page.$eval("#schedule-form", (f) => `${f.interval_value.value} ${f.interval_unit.value} / ${f.grace_value.value} ${f.grace_unit.value}`);
const summary = () => page.$eval("#schedule-summary", (el) => el.textContent);
const server = async () => `${stored.interval_hours}/${stored.grace_hours}`;
const setAndSave = async (iv, iu, gv, gu) => {
  await page.evaluate((a, b, c, d) => {
    const f = document.getElementById("schedule-form");
    f.interval_unit.value = b; f.interval_unit.dispatchEvent(new Event("change"));
    f.interval_value.value = a; f.interval_value.dispatchEvent(new Event("input"));
    f.grace_unit.value = d; f.grace_unit.dispatchEvent(new Event("change"));
    f.grace_value.value = c; f.grace_value.dispatchEvent(new Event("input"));
    document.getElementById("schedule-status").textContent = "";
    f.requestSubmit();
  }, iv, iu, gv, gu);
  await sleep(1200);
};

check("a new schedule shows the server's default as 24 hours / 6 hours", (await fields()) === "24 hours / 6 hours", await fields());
check("summary explains the default", (await summary()) === "You'd check in at least every 24 hours. If you miss one, your trusted contacts are alerted 6 hours after it was due.", await summary());

await setAndSave("8", "hours", "2", "hours");
check("8 hours / 2 hours saves as 8/2", (await server()) === "8/2" && (await page.$eval("#schedule-status", (e) => e.textContent)) === "Saved.", await server());
check("summary warns a short schedule means overnight check-ins", /checking in overnight too/.test(await summary()), await summary());

await page.reload({ waitUntil: "load" });
await sleep(1500);
check("after a reload the form shows what was saved", (await fields()) === "8 hours / 2 hours", await fields());

await setAndSave("3", "days", "0", "hours");
check("3 days / 0 hours saves as 72/0", (await server()) === "72/0", await server());
check("0 extra time is described plainly", /alerted as soon as it's missed/.test(await summary()), await summary());

await setAndSave("36", "hours", "1", "days");
await page.reload({ waitUntil: "load" });
await sleep(1500);
check("36 hours and 1 day both show in hours after a reload", (await server()) === "36/24" && (await fields()) === "36 hours / 24 hours", `${await server()} ${await fields()}`);

await setAndSave("15", "days", "2", "hours");
const before15 = puts.length;
check("15 days is refused and nothing is sent", (await server()) === "36/24" && puts.length === before15, await server());
await setAndSave("1", "hours", "2", "hours");
check("1 hour, the shortest, saves", (await server()) === "1/2", await server());


await page.evaluate(() => { const f = document.getElementById("schedule-form"); f.grace_unit.value = "days"; f.grace_unit.dispatchEvent(new Event("change")); f.grace_value.value = "1"; f.grace_value.dispatchEvent(new Event("input")); });
check("the unit reads 'day' next to 1", await page.$eval("#schedule-form", (f) => f.grace_unit.selectedOptions[0].textContent === "day"));
const history = await page.$$eval("#alert-history li", (items) => items.map((li) => li.textContent));
check("a phone reminder shows in the history, saying no email went", history.some((t) => /Phone reminder sent to 1 contact with notifications on \(1 push sent; no email\)\./.test(t)), history.join(" | "));
await browser.close();
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
