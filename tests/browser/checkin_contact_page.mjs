// The trusted contact's page (checkin-invite.html): "Lost your link?" when
// there's no link, and asking once more before "Stop being a check-in
// contact", with a visible error when stopping fails. The check-in API is
// stood in for, recording what the page sends, so no email goes out. The
// server side is backend/tests/test_contact_exits.py.
//   PREVIEW_URL=http://127.0.0.1:8099 node tests/browser/checkin_contact_page.mjs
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

async function openPage(query, api) {
  const page = await (await browser.createBrowserContext()).newPage();
  await page.setViewport({ width: 1280, height: 1000 });
  page.on("pageerror", (e) => check("no page errors", false, e.message));
  const sent = [];
  await page.setRequestInterception(true);
  page.on("request", (req) => {
    const path = new URL(req.url()).pathname;
    if (!path.startsWith("/api/")) return req.continue();
    sent.push({ method: req.method(), path, body: req.postData() || "" });
    const [status, body] = api(req.method(), path) || [200, {}];
    return req.respond({ status, contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto(`${BASE}/checkin-invite.html${query}`, { waitUntil: "load" });
  await sleep(1200);
  return { page, sent };
}

const visible = (page, sel) => page.$eval(sel, (el) => !el.closest("[hidden]") && getComputedStyle(el).display !== "none");
const text = (page, sel) => page.$eval(sel, (el) => el.textContent.trim());

// ---------- No link: "Get your check-in link again" ----------
{
  let reply = [200, { ok: true }];
  const { page, sent } = await openPage("", (method, path) => (path === "/api/checkin/contact-links" ? reply : null));
  check("with no link the page offers to send it again", await visible(page, "#no-link-head") && !(await visible(page, "#invalid-head")));
  check("and the form is there", await visible(page, "#lost-link-form"));

  const submit = async (value) => {
    await page.$eval("#lost-link-form", (f, v) => { f.email.value = v; f.requestSubmit(); }, value);
    await sleep(600);
    return text(page, "#lost-link-status");
  };
  const asked = () => sent.filter((r) => r.path === "/api/checkin/contact-links");

  check("an empty address is caught on the page", /doesn't look like an email address/.test(await submit("")) && asked().length === 0);
  check("so is something that isn't an address", /doesn't look like an email address/.test(await submit("pat at home")) && asked().length === 0);

  const ok = await submit("pat@example.com");
  check("a real address is sent as JSON", asked().length === 1 && JSON.parse(asked()[0].body).email === "pat@example.com", asked()[0]?.body);
  check("the reply doesn't say whether the address is a contact", /^If that address is a check-in contact, its links are on the way/.test(ok), ok);
  check("and the field is cleared", (await page.$eval("#lost-link-form", (f) => f.email.value)) === "");

  reply = [429, { detail: "Too many requests. Try again later." }];
  check("too many asks says to wait", /try again in an hour/.test(await submit("pat@example.com")));
  reply = [500, {}];
  check("a server error says so", /Something went wrong on our side/.test(await submit("pat@example.com")));
}

// ---------- A bad link also offers the form ----------
{
  const { page } = await openPage("?token=nope", (method, path) => (path.startsWith("/api/checkin/invite/") ? [404, { detail: "Invite not found." }] : null));
  check("a bad link says so and still offers the form", await visible(page, "#invalid-head") && !(await visible(page, "#no-link-head")) && await visible(page, "#lost-link-form"));
}

// ---------- Stopping asks first, and failure is visible ----------
{
  let status = "accepted";
  let stopReply = [500, {}];
  const { page, sent } = await openPage("?token=t.k", (method, path) => {
    if (path === "/api/checkin/invite/t.k/stop") {
      if (stopReply[0] === 200) status = "revoked";
      return stopReply;
    }
    if (path === "/api/checkin/invite/t.k") return [200, { survivor_name: "Sammy", status, subscribed_devices: 0, alert: null }];
    if (path === "/api/checkin/vapid-public-key") return [200, { public_key: "" }];
    return null;
  });
  const stops = () => sent.filter((r) => r.path.endsWith("/stop")).length;
  check("an accepted contact sees the stop button", await visible(page, "#stop-btn"));
  check("and is told about the email Unsubscribe link", /Unsubscribe link at the top of our emails/.test(await page.$eval("#stop-btn", (b) => b.closest("article").textContent)));

  await page.click("#stop-btn");
  await sleep(200);
  check("pressing it asks first and sends nothing yet", await visible(page, "#stop-confirm") && !(await visible(page, "#stop-btn")) && stops() === 0);
  check("the question names who the alerts are for", (await text(page, "#username-stop")) === "Sammy");
  check("focus moves to the safe choice", await page.evaluate(() => document.activeElement?.id === "stop-no-btn"));

  await page.click("#stop-no-btn");
  await sleep(200);
  check("Keep me as a contact closes it and returns focus", !(await visible(page, "#stop-confirm")) && await page.evaluate(() => document.activeElement?.id === "stop-btn") && stops() === 0);

  await page.click("#stop-btn");
  await sleep(200);
  await page.click("#stop-yes-btn");
  await sleep(700);
  check("a failed stop says so, and they're still a contact", /still a contact/.test(await text(page, "#stop-status")) && await visible(page, "#accepted-state"), await text(page, "#stop-status"));

  stopReply = [200, { status: "revoked" }];
  await page.click("#stop-yes-btn");
  await sleep(900);
  check("a stop that works shows they're no longer a contact", await visible(page, "#revoked-state") && stops() === 2);
}

await browser.close();
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
