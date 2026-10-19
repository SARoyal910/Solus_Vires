// Children's Resource Center: content lint, page lint, and a site-wide link
// check. Runs under plain Node (node --test tests/web/), no browser, no Docker.
// The rules it enforces are in CLAUDE.md (rules 1, 2, 3, 5, 6, 9, 10).
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const HTML = new URL("../../html/", import.meta.url);
const CHILDREN = new URL("../../html/children/", import.meta.url);
const read = (url) => readFileSync(url, "utf8");

globalThis.window = globalThis;
vm.runInThisContext(read(new URL("children-content.js", CHILDREN)));
const C = globalThis.ChildrenContent;

const CHILD_PAGES = readdirSync(CHILDREN).filter((f) => f.endsWith(".html"));
const EN_PAGES = readdirSync(HTML).filter((f) => f.endsWith(".html"));
const ALL_PAGES = [
  ...EN_PAGES.map((f) => "/" + f),
  ...readdirSync(new URL("es/", HTML)).filter((f) => f.endsWith(".html")).map((f) => "/es/" + f),
  ...CHILD_PAGES.map((f) => "/children/" + f),
];

// Language that blames, labels, or scores a child. Content is for children
// and the adults they trust; none of these belongs in it.
const BANNED = [/why didn'?t you/i, /should have/i, /\byou let\b/i, /\bstupid\b/i, /\bvictim\b/i, /wrong answer/i, /bad choice/i, /\bfailed\b/i, /\bdeserved? it\b/i, /\bscore\b/i, /\bpoints?\b/i];

function strings(value, out = []) {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => strings(v, out));
  else if (value && typeof value === "object") Object.values(value).forEach((v) => strings(v, out));
  return out;
}

test("content: every string is non-empty and free of blaming or scoring language", () => {
  const all = strings(C);
  assert.ok(all.length > 150, `expected a lot of content, got ${all.length} strings`);
  for (const s of all) {
    assert.ok(s.trim().length > 0, "empty string in content");
    for (const re of BANNED) assert.ok(!re.test(s), `banned phrase ${re} in: ${s}`);
  }
});

test("content: feelings, sizes, and calm exercises are complete", () => {
  assert.ok(C.feelings.length >= 6);
  for (const f of C.feelings) {
    for (const key of ["id", "name", "color", "face", "tell", "truth"]) assert.ok(typeof f[key] === "string" && f[key], `${f.id || "?"} missing ${key}`);
    assert.ok(Array.isArray(f.body) && f.body.length >= 2, `${f.id} body`);
    assert.ok(Array.isArray(f.helps) && f.helps.length >= 2, `${f.id} helps`);
    assert.match(f.color, /^#[0-9a-f]{6}$/i);
  }
  assert.equal(new Set(C.feelings.map((f) => f.id)).size, C.feelings.length, "feeling ids unique");
  assert.deepEqual(C.feelingSizes.map((s) => s.id), ["small", "medium", "big"]);
  assert.ok(C.feelingSizes.every((s) => s.label && s.tip));
  assert.ok(C.feelingSizes[2].tip.includes("grown-up"), "a big feeling always points to a trusted adult");
  assert.ok(C.calm.length >= 4);
  for (const ex of C.calm) {
    assert.ok(ex.id && ex.name && ex.intro, `${ex.id} calm fields`);
    if (ex.kind === "breath") {
      assert.ok(ex.phases.length >= 3 && ex.phases.every((p) => p.name && p.label && p.ms >= 1000));
      assert.ok(ex.phases.some((p) => p.name === "inhale") && ex.phases.some((p) => p.name === "exhale"));
    } else if (ex.kind === "steps") {
      assert.ok(ex.steps.length >= 4, `${ex.id} steps`);
    } else if (ex.kind === "count") {
      assert.ok(ex.from >= 5 && ex.ms >= 2000);
    } else {
      assert.fail(`unknown calm kind ${ex.kind}`);
    }
  }
});

test("content: trusted-adult activity has traits, helpers, and both kinds of secret", () => {
  const t = C.trustedAdult;
  assert.ok(t.traits.length >= 4 && t.traits.every((x) => x.title && x.detail));
  assert.ok(t.helpers.length >= 10 && new Set(t.helpers).size === t.helpers.length);
  assert.ok(t.secrets.length >= 5);
  for (const s of t.secrets) {
    assert.ok(["surprise", "tell"].includes(s.kind), `secret kind ${s.kind}`);
    assert.ok(s.text && s.why);
  }
  assert.ok(t.secrets.some((s) => s.kind === "surprise") && t.secrets.some((s) => s.kind === "tell"));
  for (const s of t.secrets.filter((x) => x.kind === "tell")) {
    assert.match(s.why, /grown-up|tell/i, `a 'tell' secret must point to a grown-up: ${s.text}`);
  }
});

test("content: every scenario has choices, valid tones, and at least one safe choice", () => {
  for (const audience of ["kids", "teens"]) {
    const set = C.scenarios[audience];
    assert.ok(set.length >= 5, `${audience} has ${set.length} scenarios`);
    for (const s of set) {
      assert.ok(s.text.length > 20 && /[.?!\u2026]['"]?$/.test(s.text), `scenario text: ${s.text}`);
      assert.ok(s.choices.length >= 2, `scenario needs 2+ choices: ${s.text}`);
      for (const c of s.choices) {
        assert.ok(["good", "okay", "think"].includes(c.tone), `tone ${c.tone}`);
        assert.ok(c.text.length > 5 && c.feedback.length >= 40, `thin choice in: ${s.text}`);
      }
      assert.ok(s.choices.some((c) => c.tone === "good"), `no safe choice in: ${s.text}`);
    }
  }
  assert.deepEqual(C.audiences.map((a) => a.id), ["kids", "teens"]);
});

test("scripts: the children tools never touch storage, cookies, or the network", () => {
  const forbidden = /localStorage|sessionStorage|document\.cookie|indexedDB|\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|serviceWorker|caches\.|\.submit\(|FormData/;
  for (const f of ["children.js", "children-content.js"]) {
    const src = read(new URL(f, CHILDREN)).replace(/^\s*\/\/.*$/gm, ""); // comments may name what the code avoids
    const hit = src.match(forbidden);
    assert.equal(hit, null, `${f} contains ${hit && hit[0]}`);
    assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML/.test(src), `${f} builds DOM from strings`);
  }
});

const HEADER_MARKS = ['id="quick-exit-btn"', '<nav aria-label="Primary">', 'class="brand" href="/"', '<script src="/theme.js"></script>', '<script src="/shared.js"></script>', 'href="/shared.css"'];

test("pages: every children page has the shared header, Quick Exit, skip link, and a clean CSP profile", () => {
  for (const f of CHILD_PAGES) {
    const html = read(new URL(f, CHILDREN));
    for (const mark of HEADER_MARKS) assert.ok(html.includes(mark), `${f} missing ${mark}`);
    assert.ok(html.includes('<html lang="en">'), `${f} lang`);
    assert.ok(html.includes('<meta name="viewport"'), `${f} viewport`);
    assert.ok(html.includes('href="/children/children.css"'), `${f} stylesheet`);
    assert.ok(html.includes('<a class="skip-link" href="#main">') && html.includes('<main id="main">'), `${f} skip link`);
    assert.equal((html.match(/<h1[\s>]/g) || []).length, 1, `${f} exactly one h1`);
    assert.ok(html.includes('href="/children/" aria-current="page"'), `${f} marks Children as current`);
    assert.ok(/<!-- Sources \(checked 20\d\d-\d\d-\d\d\)/.test(html), `${f} has a dated sources comment`);
    // CSP: no inline script, style attribute, style block, or handler; no third-party script.
    assert.ok(!/\sstyle="/.test(html), `${f} has a style attribute`);
    assert.ok(!/<style[\s>]/.test(html), `${f} has a style block`);
    assert.ok(!/<script(?![^>]*\ssrc=)[^>]*>/.test(html), `${f} has an inline script`);
    assert.ok(!/\son[a-z]+="/i.test(html), `${f} has an inline event handler`);
    assert.ok(!/<script[^>]+src="(https?:)?\/\//.test(html), `${f} loads a third-party script`);
    // No way to collect anything from a child.
    assert.ok(!/<(form|input|textarea|select)[\s>]/.test(html), `${f} has a form control`);
    // External links open safely.
    for (const m of html.matchAll(/<a [^>]*href="https?:\/\/[^"]+"[^>]*>/g)) {
      assert.ok(/target="_blank"/.test(m[0]) && /rel="noopener[^"]*"/.test(m[0]), `${f} external link without target/_blank + noopener: ${m[0].slice(0, 80)}`);
    }
    for (const m of html.matchAll(/<a [^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/gs)) {
      assert.ok(m[2].replace(/<[^>]+>/g, "").trim().length > 0 || /aria-label=/.test(m[0]), `${f} link without text: ${m[1]}`);
    }
  }
});

test("pages: the activities page has the hooks children.js expects", () => {
  const html = read(new URL("tools.html", CHILDREN));
  for (const id of ["feelings-explorer", "feel-grid", "feel-size", "feel-size-label", "feel-tip", "feel-detail", "calm-corner", "calm-menu", "calm-stage", "calm-intro", "calm-area", "calm-controls", "calm-status", "trusted-adult", "trait-list", "helper-grid", "helper-status", "secret-sort", "safe-choices", "audience-label", "audience-switch", "scenario-progress", "scenario-text", "scenario-choices", "scenario-feedback", "scenario-actions", "safe-choices-teens"]) {
    assert.ok(html.includes(`id="${id}"`), `tools.html missing #${id}`);
  }
  assert.ok(html.includes('<script src="/children/children-content.js"></script>') && html.includes('<script src="/children/children.js"></script>'));
  assert.ok(html.includes("<noscript>"), "tools.html explains itself without JavaScript");
});

test("nav: every English page links to the Children's Resource Center exactly once", () => {
  for (const f of EN_PAGES) {
    const html = read(new URL(f, HTML));
    const count = (html.match(/<nav aria-label="Primary">[\s\S]*?<\/nav>/) || [""])[0].split('href="/children/"').length - 1;
    if (f === "checkin-invite.html") continue; // the invite page keeps a minimal nav on purpose
    assert.equal(count, 1, `${f} nav links to /children/ ${count} times`);
  }
  for (const f of CHILD_PAGES) {
    assert.equal(read(new URL(f, CHILDREN)).split('href="/children/"').length - 1 >= 1, true);
  }
});

// Site-wide: every internal href and src resolves to a real file, and every
// fragment points at an id that exists in the target page. Catches a renamed
// page or anchor anywhere on the site, not only under /children/.
function resolve(path) {
  let p = path.split("#")[0].split("?")[0];
  if (p === "") return null;
  if (p.endsWith("/")) p += "index.html";
  return new URL("." + p, HTML);
}

test("links: every internal link and asset on the site resolves, and every fragment exists", () => {
  const problems = [];
  for (const page of ALL_PAGES) {
    const html = read(new URL("." + page, HTML));
    const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
    for (const m of html.matchAll(/\s(?:href|src)="([^"]+)"/g)) {
      const target = m[1];
      if (/^(https?:|mailto:|tel:|sms:|data:)/.test(target)) continue;
      if (target.startsWith("/api/") || target.startsWith("/plain/")) continue;
      if (target.startsWith("#")) {
        // account.html's two auth links are handled by account.js from location.hash, not by an id.
        if (!ids.has(target.slice(1)) && !(page === "/account.html" && ["#create-account", "#sign-in"].includes(target))) problems.push(`${page}: fragment ${target} not found`);
        continue;
      }
      if (!target.startsWith("/")) { problems.push(`${page}: relative link ${target} (must be absolute, see CLAUDE.md rule 3)`); continue; }
      const file = resolve(target);
      if (!file || !existsSync(file)) { problems.push(`${page}: ${target} does not exist`); continue; }
      const hash = target.split("#")[1];
      if (hash && !new Set([...read(file).matchAll(/\sid="([^"]+)"/g)].map((x) => x[1])).has(hash)) problems.push(`${page}: ${target} anchor not found`);
    }
  }
  assert.deepEqual(problems, []);
});
