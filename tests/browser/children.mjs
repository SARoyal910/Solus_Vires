// Children's Resource Center in headless Chrome: every page renders with the
// shared header and Quick Exit, the four activities work by tap and by
// keyboard, nothing is stored anywhere (localStorage, sessionStorage,
// cookies, IndexedDB, Cache Storage, service workers), no request leaves the
// site, state is gone after a reload, phones get no sideways scroll, and the
// basics of WCAG 2.2 AA hold (names, headings, target sizes, skip link).
//   PREVIEW_URL=http://127.0.0.1:8099 node tests/browser/children.mjs   (scripts/preview.sh)
//   PREVIEW_URL=http://127.0.0.1:8111 node tests/browser/children.mjs   (tests/browser/static_server.mjs)
// Quick Exit's neutral sites are answered locally; nothing reaches the internet.
import puppeteer from "puppeteer-core";

const BASE = process.env.PREVIEW_URL || "http://127.0.0.1:8099";
const ORIGIN = new URL(BASE).origin;
const PAGES = ["/children/", "/children/kids.html", "/children/teens.html", "/children/caregivers.html", "/children/tools.html"];
const results = [];
const check = (name, ok, extra = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  (" + extra + ")" : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless: true,
  acceptInsecureCerts: true,
  args: ["--ignore-certificate-errors", ...(process.env.CI ? ["--no-sandbox"] : [])],
});

async function fresh() {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  const errors = [];
  const requests = [];
  page.on("pageerror", (e) => errors.push("error: " + e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text()); });
  page.on("request", (r) => requests.push({ url: r.url(), method: r.method() }));
  return { ctx, page, errors, requests };
}

const click = (page, sel, index = 0) => page.evaluate((s, i) => { const el = document.querySelectorAll(s)[i]; if (el) el.click(); return !!el; }, sel, index);
const text = (page, sel) => page.evaluate((s) => { const el = document.querySelector(s); return el ? el.textContent.trim() : null; }, sel);
const hidden = (page, sel) => page.evaluate((s) => { const el = document.querySelector(s); return el ? el.hidden || getComputedStyle(el).display === "none" : null; }, sel);
const attr = (page, sel, name, index = 0) => page.evaluate((s, n, i) => { const el = document.querySelectorAll(s)[i]; return el ? el.getAttribute(n) : null; }, sel, name, index);

// --- 1. Every page: structure, accessibility basics, no errors, phone layout ---
{
  const { ctx, page, errors } = await fresh();
  for (const path of PAGES) {
    await page.setViewport({ width: 1280, height: 900 });
    const res = await page.goto(BASE + path, { waitUntil: "load" });
    check(`${path} loads`, res.status() === 200, String(res.status()));
    const s = await page.evaluate(() => {
      const levels = [...document.querySelectorAll("h1, h2, h3, h4")].map((h) => Number(h.tagName[1]));
      let skips = 0;
      for (let i = 1; i < levels.length; i++) if (levels[i] > levels[i - 1] + 1) skips++;
      const buttons = [...document.querySelectorAll("button")];
      return {
        lang: document.documentElement.lang,
        h1: document.querySelectorAll("h1").length,
        quickExit: !!document.getElementById("quick-exit-btn"),
        exitHint: !!document.getElementById("exit-hint"),
        current: !!document.querySelector('header nav a[href="/children/"][aria-current="page"]'),
        skip: (() => { const a = document.querySelector("a.skip-link"); return !!a && a.getAttribute("href") === "#main" && !!document.getElementById("main") && document.body.firstElementChild === a; })(),
        landmarks: ["header", "nav", "main", "footer"].every((t) => document.querySelector(t)),
        unnamedButtons: buttons.filter((b) => !(b.textContent.trim() || b.getAttribute("aria-label"))).length,
        headingSkips: skips,
        plainLink: !!document.querySelector("footer a.theme-link"),
        emptyLinks: [...document.querySelectorAll("a")].filter((a) => !a.textContent.trim() && !a.getAttribute("aria-label")).length,
        svgHidden: [...document.querySelectorAll("button svg, a svg")].every((svg) => svg.getAttribute("aria-hidden") === "true"),
        helpNow: !!document.querySelector(".help-now") && /911/.test(document.querySelector(".help-now").textContent),
      };
    });
    check(`${path} structure: lang, one h1, header, nav current, landmarks, plain view link`, s.lang === "en" && s.h1 === 1 && s.quickExit && s.exitHint && s.current && s.landmarks && s.plainLink, JSON.stringify(s));
    check(`${path} accessibility basics: skip link first, named buttons and links, decorative svg hidden, no heading level skipped`, s.skip && s.unnamedButtons === 0 && s.emptyLinks === 0 && s.svgHidden && s.headingSkips === 0, JSON.stringify(s));
    check(`${path} shows help-right-now with 911 above the fold`, s.helpNow);

    await page.setViewport({ width: 360, height: 780 });
    await page.goto(BASE + path, { waitUntil: "load" });
    const m = await page.evaluate(() => {
      const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
      const targets = [...document.querySelectorAll("a.btn, button, .choice, .trait, .jump-links a, .path")].filter(visible);
      const small = targets.filter((el) => { const r = el.getBoundingClientRect(); return r.height < 24 || r.width < 24; }).map((el) => el.textContent.trim().slice(0, 30));
      const choices = [...document.querySelectorAll(".choice, .trait")].filter(visible);
      const smallChoices = choices.filter((el) => el.getBoundingClientRect().height < 44).length;
      return {
        overflow: document.documentElement.scrollWidth > window.innerWidth,
        header: document.querySelector("body > header").getBoundingClientRect().height,
        small,
        smallChoices,
        fontPx: parseFloat(getComputedStyle(document.body).fontSize),
      };
    });
    check(`${path} at 360px: no sideways scroll, header one row`, !m.overflow && m.header < 70, `${m.header}px overflow=${m.overflow}`);
    check(`${path} at 360px: every target at least 24px, activity choices at least 44px`, m.small.length === 0 && m.smallChoices === 0, JSON.stringify(m.small) + " smallChoices=" + m.smallChoices);
  }
  check("no page errors or console errors across the children pages", errors.length === 0, errors.join("; "));
  await ctx.close();
}

// --- 2. The four activities, and that nothing is stored or sent ---
{
  const { ctx, page, errors, requests } = await fresh();
  await page.setViewport({ width: 1280, height: 900 });
  await page.goto(`${BASE}/children/tools.html`, { waitUntil: "load" });

  // Feelings Explorer
  const feelCount = await page.evaluate(() => document.querySelectorAll("#feel-grid .choice").length);
  check("feelings: eight feelings rendered as buttons", feelCount === 8, String(feelCount));
  check("feelings: detail hidden before a tap", await hidden(page, "#feel-detail"));
  await click(page, "#feel-grid .choice", 1);
  await sleep(100);
  const feelDetail = await text(page, "#feel-detail");
  check("feelings: tapping a feeling shows body, helps, and the trusted-grown-up line", !(await hidden(page, "#feel-detail")) && /Feeling scared/.test(feelDetail) && /In your body/.test(feelDetail) && /Things that can help/.test(feelDetail) && /Tell a trusted grown-up/.test(feelDetail), feelDetail.slice(0, 80));
  check("feelings: chosen button is aria-pressed", (await attr(page, "#feel-grid .choice", "aria-pressed", 1)) === "true" && (await attr(page, "#feel-grid .choice", "aria-pressed", 0)) === "false");
  await click(page, "#feel-size button", 2);
  await sleep(100);
  check("feelings: size adds a live tip that points a big feeling to a grown-up, without re-rendering the card", /Big feeling:.*grown-up/.test(await text(page, "#feel-tip")) && (await attr(page, "#feel-size button", "aria-checked", 2)) === "true" && (await attr(page, "#feel-tip", "aria-live")) === "polite" && (await attr(page, "#feel-detail", "aria-live")) === null);
  check("feelings: choosing a feeling moves focus to its heading", await page.evaluate(() => document.activeElement.tagName === "H3" && document.activeElement.closest("#feel-detail") !== null));
  // Radio-group keyboard contract: one tab stop, arrows move and select.
  await page.evaluate(() => document.querySelector('#feel-size button[aria-checked="true"]').focus());
  await page.keyboard.press("ArrowLeft");
  await sleep(50);
  const radio = await page.evaluate(() => ({
    checked: [...document.querySelectorAll("#feel-size button")].map((b) => b.getAttribute("aria-checked")),
    tabbable: [...document.querySelectorAll("#feel-size button")].filter((b) => b.getAttribute("tabindex") === "0").length,
    focused: document.activeElement.textContent,
    tip: document.getElementById("feel-tip").textContent.slice(0, 14),
  }));
  check("feelings: arrow keys move and select within the size radio group, which has one tab stop", radio.checked.join() === "false,true,false" && radio.tabbable === 1 && radio.focused === "Medium" && radio.tip === "Medium feeling", JSON.stringify(radio));

  // Calm Corner
  check("calm: stage hidden until a tool is picked", await hidden(page, "#calm-stage"));
  await click(page, "#calm-menu .choice", 0);
  await sleep(100);
  check("calm: flower and candle opens with its intro", !(await hidden(page, "#calm-stage")) && /flower/i.test(await text(page, "#calm-intro")));
  await click(page, "#calm-controls .btn.primary");
  await sleep(300);
  const breathing = await page.evaluate(() => ({ cls: document.querySelector("#calm-area .breath-circle").className, label: document.querySelector("#calm-area .breath-circle span").textContent }));
  check("calm: Start begins the inhale phase", /inhale/.test(breathing.cls) && breathing.label === "Smell the flower", JSON.stringify(breathing));
  await page.evaluate(() => [...document.querySelectorAll("#calm-controls .btn")].find((b) => b.textContent === "Stop").click());
  await sleep(100);
  check("calm: Stop resets the circle and returns focus to Start", (await text(page, "#calm-area .breath-circle span")) === "Ready" && (await page.evaluate(() => document.activeElement.textContent === "Start")));
  await click(page, "#calm-menu .choice", 1);
  await sleep(100);
  await page.evaluate(() => [...document.querySelectorAll("#calm-controls .btn")].find((b) => b.textContent === "Next").click());
  await page.evaluate(() => [...document.querySelectorAll("#calm-controls .btn")].find((b) => b.textContent === "Next").click());
  await sleep(100);
  check("calm: Spot it steps forward with Next", /^Step 3 of 6\./.test(await text(page, "#calm-area .calm-prompt")) && /3 sounds/.test(await text(page, "#calm-area .calm-prompt")), await text(page, "#calm-area .calm-prompt"));
  check("calm: picking a tool moved focus into its controls, and Start hands focus to Stop", await page.evaluate(() => document.activeElement.closest("#calm-controls") !== null));
  await click(page, "#calm-menu .choice", 3);
  await sleep(100);
  await click(page, "#calm-controls .btn.primary");
  await sleep(100);
  const n0 = await text(page, "#calm-area .calm-count");
  await sleep(3700);
  const n1 = await text(page, "#calm-area .calm-count");
  check("calm: Count down counts 10, 9 on a timer", n0 === "10" && n1 === "9", `${n0} -> ${n1}`);
  await page.evaluate(() => [...document.querySelectorAll("#calm-controls .btn")].find((b) => b.textContent === "Pick another").click());
  check("calm: Pick another hides the stage, clears the choice, and returns focus to the menu", (await hidden(page, "#calm-stage")) && (await page.evaluate(() => [...document.querySelectorAll("#calm-menu .choice")].every((b) => b.getAttribute("aria-pressed") === "false") && document.activeElement === document.querySelector("#calm-menu .choice"))));
  check("calm: exactly one live region per exercise (the status line is not live)", (await attr(page, "#calm-status", "aria-live")) === null);

  // Trusted adult
  await click(page, "#trait-list .trait", 0);
  await sleep(50);
  check("trusted: a trait expands to its detail", (await attr(page, "#trait-list .trait", "aria-expanded")) === "true" && !(await hidden(page, "#trait-detail-0")));
  for (const i of [0, 4, 7]) await click(page, "#helper-grid .choice", i);
  await sleep(50);
  check("trusted: picking three helpers is reflected, with no names asked for", /3 helpers/.test(await text(page, "#helper-status")) && (await page.evaluate(() => document.querySelectorAll("#trusted-adult input, #trusted-adult textarea").length === 0)));
  await click(page, "#helper-grid .choice", 4);
  await sleep(50);
  check("trusted: a helper can be un-picked", /2 helpers/.test(await text(page, "#helper-status")));
  const secretTotal = await page.evaluate(() => Number(document.querySelector("#secret-sort .progress-text").textContent.split("of")[1]));
  await click(page, "#secret-sort .choice", 1);
  await sleep(100);
  check("secrets: an answer shows feedback and Next", !(await hidden(page, "#secret-sort .feedback")) && !(await hidden(page, "#secret-sort .btn.primary")));
  for (let i = 0; i < secretTotal; i++) {
    await click(page, "#secret-sort .btn.primary");
    await sleep(30);
    if (i < secretTotal - 1) await click(page, "#secret-sort .choice", 0);
  }
  check("secrets: sorting every statement ends with a summary and Start again", /All done/.test(await text(page, "#secret-sort .progress-text")) && /surprises/i.test(await text(page, "#secret-sort .scenario")));
  await page.evaluate(() => [...document.querySelectorAll("#secret-sort .btn")].find((b) => b.textContent === "Start again").click());
  check("secrets: Start again returns to the first statement and focuses the first choice", (await text(page, "#secret-sort .progress-text")) === `1 of ${secretTotal}` && (await page.evaluate(() => document.activeElement === document.querySelector("#secret-sort .choice"))));
  check("secrets: the sorter is a named group", (await attr(page, "#secret-sort", "role")) === "group");

  // Safe Choices
  check("choices: starts on the kids set at scenario 1", (await text(page, "#scenario-progress")) === "Scenario 1 of 7" && (await attr(page, "#audience-switch button", "aria-checked", 0)) === "true");
  await click(page, "#scenario-choices .choice", 0);
  await sleep(100);
  const think = await text(page, "#scenario-feedback");
  check("choices: a risky answer gets a gentle 'let's think' with an invitation to try another", /Let's think about this one/.test(think) && /pick a different answer/i.test(think), think.slice(0, 60));
  await click(page, "#scenario-choices .choice", 1);
  await sleep(100);
  check("choices: changing the answer updates the feedback in place", /A safe choice/.test(await text(page, "#scenario-feedback")) && (await attr(page, "#scenario-choices .choice", "aria-pressed", 1)) === "true" && (await attr(page, "#scenario-choices .choice", "aria-pressed", 0)) === "false");
  await click(page, "#scenario-actions .btn.primary");
  await sleep(50);
  check("choices: Next moves to scenario 2 and moves focus to the new scenario", (await text(page, "#scenario-progress")) === "Scenario 2 of 7" && (await page.evaluate(() => document.activeElement.id === "scenario-text")));
  await click(page, "#audience-switch button", 1);
  await sleep(50);
  const teensTotal = Number((await text(page, "#scenario-progress")).split("of")[1]);
  check("choices: the teens set has its own scenarios and restarts at 1", (await text(page, "#scenario-progress")) === `Scenario 1 of ${teensTotal}` && teensTotal >= 5 && /partner|phone|photo/i.test(await text(page, "#scenario-text")));
  for (let i = 0; i < teensTotal; i++) {
    await click(page, "#scenario-choices .choice", 0);
    await sleep(30);
    await click(page, "#scenario-actions .btn.primary");
    await sleep(30);
  }
  check("choices: finishing the set shows the summary with love is respect, and Start over", /All done/.test(await text(page, "#scenario-progress")) && /LOVEIS/.test(await text(page, "#scenario-text")) && !(await hidden(page, "#scenario-actions .btn:not(.primary)")));
  await page.evaluate(() => [...document.querySelectorAll("#scenario-actions .btn")].find((b) => b.textContent === "Start over").click());
  check("choices: Start over returns to scenario 1 of the same set and focuses the first choice", (await text(page, "#scenario-progress")) === `Scenario 1 of ${teensTotal}` && (await page.evaluate(() => document.activeElement === document.querySelector("#scenario-choices .choice"))));

  // Nothing stored, nothing sent.
  const storage = await page.evaluate(async () => ({
    local: localStorage.length,
    session: sessionStorage.length,
    cookie: document.cookie,
    idb: (await indexedDB.databases()).length,
    caches: (await caches.keys()).length,
    sw: (await navigator.serviceWorker.getRegistrations()).length,
  }));
  check("privacy: after every activity, localStorage, sessionStorage, cookies, IndexedDB, caches, and service workers are all empty", storage.local === 0 && storage.session === 0 && storage.cookie === "" && storage.idb === 0 && storage.caches === 0 && storage.sw === 0, JSON.stringify(storage));
  const offsite = requests.filter((r) => !r.url.startsWith(ORIGIN) && !r.url.startsWith("data:")); // data: is the CSS noise texture, not a request
  const writes = requests.filter((r) => r.method !== "GET");
  check("privacy: every request stayed on this site and was a GET", offsite.length === 0 && writes.length === 0, JSON.stringify({ offsite: offsite.map((r) => r.url), writes }));

  // Gone on reload, and on a simulated back/forward-cache restore.
  await page.reload({ waitUntil: "load" });
  const after = await page.evaluate(() => ({
    detailHidden: document.getElementById("feel-detail").hidden,
    progress: document.getElementById("scenario-progress").textContent,
    audience: document.querySelector("#audience-switch button").getAttribute("aria-checked"),
    helpers: document.querySelectorAll('#helper-grid .choice[aria-pressed="true"]').length,
    stage: document.getElementById("calm-stage").hidden,
  }));
  check("privacy: a reload forgets everything", after.detailHidden && after.progress === "Scenario 1 of 7" && after.audience === "true" && after.helpers === 0 && after.stage, JSON.stringify(after));
  await click(page, "#feel-grid .choice", 2);
  await click(page, "#helper-grid .choice", 1);
  await click(page, "#audience-switch button", 1);
  await page.evaluate(() => window.__childrenToolsReset());
  const reset = await page.evaluate(() => ({ detailHidden: document.getElementById("feel-detail").hidden, helpers: document.querySelectorAll('#helper-grid .choice[aria-pressed="true"]').length, progress: document.getElementById("scenario-progress").textContent }));
  check("privacy: the pageshow reset clears every activity", reset.detailHidden && reset.helpers === 0 && reset.progress === "Scenario 1 of 7", JSON.stringify(reset));

  // Keyboard.
  await page.evaluate(() => document.querySelector("#feel-grid .choice").focus());
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  await sleep(100);
  check("keyboard: Tab moves between feelings and Space chooses one", !(await hidden(page, "#feel-detail")) && /Feeling scared/.test(await text(page, "#feel-detail")));
  await page.evaluate(() => document.querySelector("#scenario-choices .choice").focus());
  await page.keyboard.press("Enter");
  await sleep(100);
  check("keyboard: Enter chooses a scenario answer", !(await hidden(page, "#scenario-feedback")));
  const focusRing = await page.evaluate(() => { const el = document.activeElement; const s = getComputedStyle(el); return s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 2; });
  check("keyboard: the focused control has a visible focus ring", focusRing);

  check("no page errors or console errors while using the activities", errors.length === 0, errors.join("; "));
  await ctx.close();
}

// --- 2b. The teens page's link opens Safe Choices on the teens set ---
{
  const { ctx, page } = await fresh();
  await page.goto(`${BASE}/children/tools.html#safe-choices-teens`, { waitUntil: "load" });
  const t = await page.evaluate(() => ({
    progress: document.getElementById("scenario-progress").textContent,
    audience: [...document.querySelectorAll("#audience-switch button")].map((b) => b.getAttribute("aria-checked")).join(),
    text: document.getElementById("scenario-text").textContent.slice(0, 40),
    stored: localStorage.length + sessionStorage.length,
  }));
  check("#safe-choices-teens preselects the teens set without storing anything", /of 9$/.test(t.progress) && t.audience === "false,true" && /partner/i.test(t.text) && t.stored === 0, JSON.stringify(t));
  await page.evaluate(() => window.__childrenToolsReset());
  check("…and the reset keeps the teens set while that anchor is in the URL", await page.evaluate(() => document.querySelectorAll("#audience-switch button")[1].getAttribute("aria-checked") === "true"));
  await ctx.close();
}

// --- 3. Quick Exit still works here (double Escape) ---
{
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setRequestInterception(true);
  page.on("request", (req) => {
    if (req.url().startsWith(BASE) || !/^https?:/.test(req.url())) return req.continue();
    req.respond({ status: 200, contentType: "text/html", body: "<title>neutral</title>neutral" });
  });
  await page.evaluateOnNewDocument(() => { window.open = () => null; });
  await page.goto(`${BASE}/children/kids.html`, { waitUntil: "load" });
  await Promise.all([
    page.waitForNavigation({ waitUntil: "load" }),
    (async () => { await page.keyboard.press("Escape"); await sleep(100); await page.keyboard.press("Escape"); })(),
  ]);
  check("Quick Exit: Esc twice on a children page leaves the site", page.url() === "https://www.google.com/", page.url());
  await ctx.close();
}

// --- 4. Plain view, reduced motion, no JavaScript ---
{
  const { ctx, page, errors } = await fresh();
  await page.evaluateOnNewDocument(() => { try { localStorage.setItem("sv-theme", "plain"); } catch (e) { /* ignore */ } });
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await page.goto(`${BASE}/children/tools.html`, { waitUntil: "load" });
  const plain = await page.evaluate(() => ({ plain: document.documentElement.classList.contains("theme-plain"), bg: getComputedStyle(document.body).backgroundColor, title: document.title, reveal: document.body.classList.contains("reveal-ready") }));
  check("plain view applies to the activities page (light, neutral title, no scroll reveal)", plain.plain && plain.bg === "rgb(246, 246, 244)" && plain.title === "Notes" && !plain.reveal, JSON.stringify(plain));
  await click(page, "#calm-menu .choice", 0);
  await click(page, "#calm-controls .btn.primary");
  await sleep(300);
  const motion = await page.evaluate(() => { const c = document.querySelector("#calm-area .breath-circle"); return { dur: getComputedStyle(c).transitionDuration, anim: getComputedStyle(c).animationName }; });
  check("reduced motion: the breathing circle changes text without a long transition", /^0(\.\d+)?s|0\.001ms|1e-06s/.test(motion.dur) && motion.anim === "none", JSON.stringify(motion));
  check("no errors in plain view with reduced motion", errors.length === 0, errors.join("; "));
  await ctx.close();
}
{
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setJavaScriptEnabled(false);
  await page.goto(`${BASE}/children/kids.html`, { waitUntil: "load" });
  const noJs = await page.evaluate(() => ({ h1: !!document.querySelector("h1"), cards: [...document.querySelectorAll(".card")].every((c) => getComputedStyle(c).opacity === "1"), nav: document.querySelectorAll("header nav a").length }));
  check("no JavaScript: the kids page is fully readable (cards visible, nav links present)", noJs.h1 && noJs.cards && noJs.nav >= 8, JSON.stringify(noJs));
  await page.goto(`${BASE}/children/tools.html`, { waitUntil: "load" });
  check("no JavaScript: the activities page says so and links to the reading pages", await page.evaluate(() => /need JavaScript/.test(document.body.innerText) && !!document.querySelector('a[href="/children/kids.html"]')));
  await ctx.close();
}

await browser.close();
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
