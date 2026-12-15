// Check-ins: the name a contact knows you by. The optional field on the
// add-contact form, the "Their emails call you" line on each contact card and
// its change form, a readable message for a refused name, and that all of it
// is hidden when the server can't store the name. The check-in API is stood in
// for, recording what the page sends, so no account or sign-up is used. The
// server side (encryption, emails, validation) is backend/tests/test_known_as.py.
//   PREVIEW_URL=http://127.0.0.1:8099 node tests/browser/checkin_known_as.mjs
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

async function openPage(available) {
  const page = await (await browser.createBrowserContext()).newPage();
  await page.setViewport({ width: 1280, height: 1000 });
  page.on("pageerror", (e) => check("no page errors", false, e.message));
  const sent = { posts: [], puts: [] };
  let contacts = [];
  const schedule = { active: false, interval_hours: 24, grace_hours: 6, next_deadline_at: null, overdue: false,
    alerts_sent: 0, contact_note: null, contact_note_available: available };
  await page.setRequestInterception(true);
  page.on("request", (req) => {
    const path = new URL(req.url()).pathname;
    if (!path.startsWith("/api/")) return req.continue();
    const json = (status, body) => req.respond({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (path === "/api/auth/me") return json(200, { username: "dolo", evidence_pin_set: false });
    if (path === "/api/checkin/schedule") return json(200, schedule);
    if (path === "/api/checkin/contacts" && req.method() === "POST") {
      const body = JSON.parse(req.postData());
      sent.posts.push(body);
      const contact = { id: `c${contacts.length + 1}`, nickname: body.nickname, contact_email: body.contact_email,
        known_as: body.known_as || null, status: "pending", invited_at: "2026-12-15T12:00:00Z", responded_at: null,
        subscribed_devices: 0 };
      contacts.push(contact);
      return json(200, contact);
    }
    if (path === "/api/checkin/contacts") return json(200, contacts);
    const knownAs = path.match(/^\/api\/checkin\/contacts\/([^/]+)\/known-as$/);
    if (knownAs && req.method() === "PUT") {
      const body = JSON.parse(req.postData());
      sent.puts.push(body);
      if (body.known_as.includes("‮")) {
        return json(422, { detail: [{ type: "value_error", loc: ["body", "known_as"],
          msg: "Value error, Use letters, numbers and ordinary punctuation only." }] });
      }
      const c = contacts.find((x) => x.id === knownAs[1]);
      c.known_as = body.known_as.trim() || null;
      return json(200, c);
    }
    return json(200, []);
  });
  await page.goto(`${BASE}/checkin.html`, { waitUntil: "load" });
  await sleep(1500);
  return { page, sent };
}

async function addContact(page, nickname, email, knownAs) {
  await page.evaluate((n, e, k) => {
    const f = document.getElementById("add-contact-form");
    f.nickname.value = n; f.contact_email.value = e; f.known_as.value = k;
    f.requestSubmit();
  }, nickname, email, knownAs);
  await sleep(900);
}

const cardText = (page, i) => page.$$eval("#contacts-list article", (cards, n) => cards[n].innerText, i);

// ---------- Available ----------
{
  const { page, sent } = await openPage(true);
  check("the name field shows when the server can store it", !(await page.$eval("#known-as-field", (el) => el.hidden)));
  check("the field is labelled and explained", await page.$eval("#add-contact-form [name=known_as]", (el) =>
    el.closest("label").textContent.includes("Your name, as they know you (optional)") && el.getAttribute("aria-describedby") === "known-as-hint"));

  await addContact(page, "Mum", "mum@example.com", "Sammy");
  check("a typed name is sent with the new contact", sent.posts[0]?.known_as === "Sammy", JSON.stringify(sent.posts[0]));
  check("the card says what their emails call you", /Their emails call you: Sammy/.test(await cardText(page, 0)), await cardText(page, 0));
  await sleep(800);
  const opacities = await page.$$eval("#contacts-list article", (cs) => cs.map((c) => getComputedStyle(c).opacity));
  check("contact cards built after load are visible (not left hidden by the scroll fade-in)", opacities.every((o) => o === "1"), opacities.join(","));

  await addContact(page, "Neighbour", "n@example.com", "   ");
  check("a blank name isn't sent", !("known_as" in sent.posts[1]), JSON.stringify(sent.posts[1]));
  check("without a name the card says your username", /Their emails call you: your username/.test(await cardText(page, 1)));

  const cards = await page.$$("#contacts-list article");
  const changeBtn = await cards[1].$(".known-as button");
  check("the change button offers a name they know", (await changeBtn.evaluate((b) => b.textContent)) === "Use a name they know");
  await changeBtn.click();
  await sleep(200);
  check("the form opens with the input focused and the button marked expanded",
    await cards[1].evaluate((card) => !card.querySelector(".known-as-form").hidden && document.activeElement === card.querySelector(".known-as-form input")));
  check("the form's label names the contact", /Your name, as Neighbour knows you/.test(await cards[1].evaluate((c) => c.querySelector(".known-as-form label").textContent)));

  await cards[1].evaluate((card) => { card.querySelector(".known-as-form input").value = "Sam‮oreviR"; card.querySelector(".known-as-form").requestSubmit(); });
  await sleep(700);
  const refusal = await cards[1].evaluate((c) => c.querySelector(".known-as-form .status").textContent);
  check("a refused name shows a sentence, not [object Object]", refusal === "Use letters, numbers and ordinary punctuation only.", refusal);

  await cards[1].evaluate((card) => { card.querySelector(".known-as-form input").value = "Sam R."; card.querySelector(".known-as-form").requestSubmit(); });
  await sleep(900);
  check("a changed name is saved and shown", sent.puts.at(-1)?.known_as === "Sam R." && /Their emails call you: Sam R\./.test(await cardText(page, 1)), await cardText(page, 1));

  const cards2 = await page.$$("#contacts-list article");
  await (await cards2[0].$(".known-as button")).click();
  await sleep(200);
  await cards2[0].evaluate((card) => { card.querySelector(".known-as-form input").value = ""; card.querySelector(".known-as-form").requestSubmit(); });
  await sleep(900);
  check("clearing the name goes back to your username", sent.puts.at(-1)?.known_as === "" && /Their emails call you: your username/.test(await cardText(page, 0)), await cardText(page, 0));

  const cards3 = await page.$$("#contacts-list article");
  await (await cards3[1].$(".known-as button")).click();
  await sleep(200);
  await cards3[1].evaluate((card) => { card.querySelector(".known-as-form input").value = "something else"; });
  await (await cards3[1].$(".known-as-form button[type=button]")).click();
  await sleep(200);
  check("Cancel closes the form, restores the name and returns focus", await cards3[1].evaluate((card) =>
    card.querySelector(".known-as-form").hidden && card.querySelector(".known-as-form input").value === "Sam R." &&
    document.activeElement === card.querySelector(".known-as > button")));
}

// ---------- Not available on this server ----------
{
  const { page, sent } = await openPage(false);
  check("without the server key the name field is hidden", await page.$eval("#known-as-field", (el) => el.hidden));
  await addContact(page, "Jo", "jo@example.com", "Sammy");
  check("and a name left in the hidden field isn't sent", !("known_as" in sent.posts[0]), JSON.stringify(sent.posts[0]));
  check("and cards don't offer to change it", (await page.$$("#contacts-list article .known-as")).length === 0);
}

await browser.close();
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
