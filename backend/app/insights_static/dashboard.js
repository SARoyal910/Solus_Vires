// The operator's insights console (app/insights_server.py). Fetches one JSON
// summary and draws every panel with plain DOM and SVG: no libraries, no
// innerHTML (every value goes in through textContent or an attribute).
"use strict";

const SVG = "http://www.w3.org/2000/svg";
const state = { days: 30, data: null, timer: null, hidden: new Set() };
const $ = (id) => document.getElementById(id);
const num = new Intl.NumberFormat("en-US");

const ACTIVITY = [
  { key: "signups", label: "New accounts", color: "--accounts" },
  { key: "alerts", label: "Alerts", color: "--alerts" },
  { key: "stand_downs", label: "Stand-downs", color: "--standdowns" },
];
const EMAIL = [
  { key: "emails_brevo", label: "Brevo", color: "--brevo" },
  { key: "emails_postmark", label: "Postmark (fallback)", color: "--postmark" },
];
const CONTACT_COLORS = { accepted: "--ok", pending: "--watch", declined: "--faint", revoked: "--act" };
const STATUS_WORD = { ok: "OK", watch: "WATCH", act: "ACT", unknown: "NOT MEASURED" };

// ---------- small helpers ----------

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "text") el.textContent = v;
    else if (k === "vars") for (const [name, val] of Object.entries(v)) el.style.setProperty(name, val);
    else el.setAttribute(k, v);
  }
  for (const c of children) if (c != null) el.append(c);
  return el;
}

function s(tag, attrs = {}, text) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (text != null) el.textContent = text;
  return el;
}

const color = (token) => getComputedStyle(document.documentElement).getPropertyValue(token).trim();
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const day = (iso) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

function bytes(n) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${i === 0 ? n : n.toFixed(1)} ${units[i]}`;
}

function niceMax(v) {
  if (v <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

function showTip(evt, head, rows) {
  const tip = $("tooltip");
  tip.replaceChildren(h("div", { class: "t-head", text: head }),
    ...rows.map((r) => h("div", { class: "t-row" },
      h("span", {}, h("i", { vars: { "--c": color(r.color) } }), r.label), h("b", { text: num.format(r.value) }))));
  tip.hidden = false;
  const pad = 14;
  const { innerWidth: w, innerHeight: hgt } = window;
  const box = tip.getBoundingClientRect();
  tip.style.left = `${Math.min(evt.clientX + pad, w - box.width - 8)}px`;
  tip.style.top = `${Math.min(evt.clientY + pad, hgt - box.height - 8)}px`;
}
const hideTip = () => { $("tooltip").hidden = true; };

// ---------- charts ----------

function frame(container, days, max) {
  const width = container.clientWidth, height = container.clientHeight;
  const m = { l: 38, r: 10, t: 8, b: 26 };
  const svg = s("svg", { viewBox: `0 0 ${width} ${height}`, role: "img" });
  const plotW = width - m.l - m.r, plotH = height - m.t - m.b;
  const top = niceMax(max);
  const y = (v) => m.t + plotH - (plotH * v) / top;
  for (let i = 0; i <= 4; i++) {
    const v = (top * i) / 4, yy = y(v);
    svg.append(s("line", { class: "grid-line", x1: m.l, x2: width - m.r, y1: yy, y2: yy }));
    svg.append(s("text", { class: "axis-label", x: m.l - 8, y: yy + 4, "text-anchor": "end" },
      Number.isInteger(v) ? num.format(v) : v.toFixed(1)));
  }
  const step = days.length > 1 ? plotW / (days.length - 1) : plotW;
  const labelEvery = Math.max(1, Math.ceil(days.length / 7));
  days.forEach((d, i) => {
    if (i % labelEvery === 0 || i === days.length - 1) {
      svg.append(s("text", { class: "axis-label", x: m.l + i * step, y: height - 6, "text-anchor": "middle" }, day(d)));
    }
  });
  return { svg, m, plotW, plotH, step, y, width, height };
}

function legend(target, series, chartKey) {
  target.replaceChildren(...series.map((ser) => {
    const id = `${chartKey}:${ser.key}`;
    const btn = h("button", { type: "button", "aria-pressed": String(!state.hidden.has(id)) },
      h("span", { class: "swatch", vars: { "--c": color(ser.color) } }), ser.label);
    btn.addEventListener("click", () => {
      state.hidden.has(id) ? state.hidden.delete(id) : state.hidden.add(id);
      render();
    });
    return btn;
  }));
}

function stackedBars(container, days, series, values, chartKey, emptyText = "Nothing in this range.") {
  const shown = series.filter((ser) => !state.hidden.has(`${chartKey}:${ser.key}`));
  const totals = days.map((_, i) => sum(shown.map((ser) => values[ser.key][i])));
  const f = frame(container, days, Math.max(0, ...totals));
  const barW = Math.max(3, Math.min(18, f.step * 0.65));
  days.forEach((d, i) => {
    const cx = f.m.l + i * f.step;
    let acc = 0;
    const g = s("g");
    for (const ser of shown) {
      const v = values[ser.key][i];
      if (!v) continue;
      const y1 = f.y(acc + v), y0 = f.y(acc);
      g.append(s("rect", { x: cx - barW / 2, y: y1, width: barW, height: Math.max(1, y0 - y1 - 1), rx: 2, fill: color(ser.color) }));
      acc += v;
    }
    const hit = s("rect", { x: cx - f.step / 2, y: f.m.t, width: f.step, height: f.plotH, fill: "transparent" });
    hit.addEventListener("mousemove", (evt) =>
      showTip(evt, day(d), shown.map((ser) => ({ label: ser.label, color: ser.color, value: values[ser.key][i] }))));
    hit.addEventListener("mouseleave", hideTip);
    g.append(hit);
    f.svg.append(g);
  });
  const nothing = Math.max(0, ...totals) === 0 ? h("div", { class: "empty", text: emptyText }) : null;
  container.replaceChildren(f.svg, ...(nothing ? [nothing] : []));
}

function sparkline(values, token) {
  const w = 200, ht = 36, max = Math.max(1, ...values);
  const step = values.length > 1 ? w / (values.length - 1) : w;
  const pts = values.map((v, i) => `${(i * step).toFixed(1)},${(ht - 3 - ((ht - 6) * v) / max).toFixed(1)}`);
  const svg = s("svg", { viewBox: `0 0 ${w} ${ht}`, preserveAspectRatio: "none", "aria-hidden": "true" });
  svg.append(s("path", { d: `M${pts.join(" L")} L${w},${ht} L0,${ht} Z`, fill: color(token), "fill-opacity": "0.15" }));
  svg.append(s("path", { d: `M${pts.join(" L")}`, fill: "none", stroke: color(token), "stroke-width": "2", "vector-effect": "non-scaling-stroke" }));
  return svg;
}

function gauge(t) {
  const cx = 90, cy = 88, r = 70;
  const frac = t.value == null ? 0 : Math.max(0, Math.min(1, t.value / t.threshold));
  const at = (f) => [cx - r * Math.cos(Math.PI * f), cy - r * Math.sin(Math.PI * f)];
  const arc = (f) => { const [x, y] = at(f); return `M${cx - r},${cy} A${r},${r} 0 0 1 ${x.toFixed(2)},${y.toFixed(2)}`; };
  const svg = s("svg", { viewBox: "0 0 180 104", "aria-hidden": "true" });
  svg.append(s("path", { class: "track", d: arc(1) }));
  if (frac > 0) svg.append(s("path", { class: `fill s-${t.status}`, d: arc(frac) }));
  const [tx1, ty1] = [cx - (r - 11) * Math.cos(Math.PI * 0.75), cy - (r - 11) * Math.sin(Math.PI * 0.75)];
  const [tx2, ty2] = [cx - (r + 11) * Math.cos(Math.PI * 0.75), cy - (r + 11) * Math.sin(Math.PI * 0.75)];
  svg.append(s("line", { class: "tick", x1: tx1, y1: ty1, x2: tx2, y2: ty2 }));
  const digits = t.unit === "GB" ? 2 : t.value != null && t.value < 10 && t.unit === "%" ? 1 : 0;
  const unit = t.unit === "%" ? "%" : t.unit ? ` ${t.unit}` : "";
  const shownValue = t.value == null ? "–" : `${t.value.toFixed(digits)}${unit}`;
  svg.append(s("text", { class: "g-value", x: cx, y: cy - 10 }, shownValue));
  svg.append(s("text", { class: "g-of", x: cx, y: cy + 12 }, `trigger > ${num.format(t.threshold)}${t.unit === "GB" ? " GB" : t.unit}`));
  return h("div", { class: "gauge" }, svg, h("h3", { text: t.name }),
    h("div", { class: `status s-${t.status}`, text: STATUS_WORD[t.status] }), h("div", { class: "then", text: `Then: ${t.action}` }));
}

function donut(segments, total, sub) {
  const svg = s("svg", { viewBox: "0 0 132 132", "aria-hidden": "true" });
  const r = 52, c = 2 * Math.PI * r;
  svg.append(s("circle", { cx: 66, cy: 66, r, fill: "none", stroke: color("--panel-2"), "stroke-width": 16 }));
  let offset = 0;
  for (const seg of segments) {
    if (!seg.value || !total) continue;
    const len = (seg.value / total) * c;
    svg.append(s("circle", {
      cx: 66, cy: 66, r, fill: "none", stroke: color(seg.color), "stroke-width": 16,
      "stroke-dasharray": `${Math.max(0, len - 2)} ${c}`, "stroke-dashoffset": -offset, transform: "rotate(-90 66 66)",
    }));
    offset += len;
  }
  svg.append(s("text", { class: "donut-center", x: 66, y: 70 }, num.format(total)));
  svg.append(s("text", { class: "donut-sub", x: 66, y: 86 }, sub));
  return svg;
}

// ---------- panels ----------

function delta(now, prev, { upIsGood = true } = {}) {
  const diff = now - prev;
  const label = `vs previous ${state.days} days`;
  if (diff === 0) return h("span", { class: "delta", text: `No change ${label}` });
  const up = diff > 0;
  const cls = up ? (upIsGood ? "up" : "bad-up") : (upIsGood ? "down" : "up");
  return h("span", { class: `delta ${cls}`, text: `${up ? "▲" : "▼"} ${num.format(Math.abs(diff))} ${label}` });
}

function kpi(label, value, unit, foot, spark, token) {
  return h("div", { class: "kpi", vars: { "--kpi-color": color(token) } },
    h("span", { class: "label", text: label }),
    h("span", { class: "value" }, value, unit ? h("small", { text: unit }) : null),
    foot, spark);
}

function renderKpis(d) {
  const signups = sum(d.daily.signups), alerts = sum(d.daily.alerts);
  const cap = d.brevo_daily_cap * 7;
  const brevoPct = cap ? (100 * d.brevo_emails_7d) / cap : 0;
  const brevoTrigger = d.triggers.find((t) => t.name.startsWith("Brevo"));
  const active = d.accounts_total ? Math.round((100 * d.accounts_active_30d) / d.accounts_total) : 0;
  $("kpis").replaceChildren(
    kpi("Accounts", num.format(d.accounts_total), "", h("span", { class: "delta up", text: `+${num.format(signups)} in ${state.days} days` }),
      sparkline(d.accounts_by_day, "--accounts"), "--accounts"),
    kpi("New accounts", num.format(signups), "", delta(signups, d.previous.signups), sparkline(d.daily.signups, "--accounts"), "--accounts"),
    kpi("Signed in, 30 days", num.format(d.accounts_active_30d), "", h("span", { class: "delta", text: `${active}% of all accounts` }),
      null, "--ok"),
    kpi("Check-in schedules", num.format(d.schedules_active), "active",
      h("span", { class: `delta ${d.schedules_overdue_now ? "bad-up" : "up"}`, text: d.schedules_overdue_now ? `${d.schedules_overdue_now} overdue right now` : "None overdue" }),
      null, "--standdowns"),
    kpi("Alerts sent", num.format(alerts), "", delta(alerts, d.previous.alerts, { upIsGood: false }), sparkline(d.daily.alerts, "--alerts"), "--alerts"),
    kpi("Brevo, 7 days", brevoPct.toFixed(brevoPct < 10 ? 1 : 0), "% of cap",
      h("span", { class: "delta", text: `${num.format(d.brevo_emails_7d)} of ${num.format(cap)} emails` }), null,
      `--${brevoTrigger && brevoTrigger.status !== "unknown" ? brevoTrigger.status : "ok"}`),
  );
}

function renderAttention(items) {
  const counts = { critical: 0, warning: 0, info: 0 };
  items.forEach((a) => counts[a.level]++);
  $("attention-summary").textContent = items.length
    ? `${counts.critical} critical · ${counts.warning} warning · ${counts.info} info` : "";
  $("attention").replaceChildren(...(items.length
    ? items.map((a) => h("li", { class: a.level }, h("span", { class: "tag", text: a.level.toUpperCase() }), h("span", { text: a.text })))
    : [h("li", { class: "clear", text: "✓ All clear. Nothing needs you today." })]));
}

function row(name, value, light, extra) {
  return h("div", { class: "row" },
    h("div", {}, h("div", { class: "name" }, h("span", { class: `light ${light}` }), name), extra),
    h("span", { class: "num", text: value }));
}

function renderSafety(d) {
  const pushes = d.pushes_sent_7d + d.pushes_failed_7d;
  const okPct = pushes ? Math.round((100 * d.pushes_sent_7d) / pushes) : 100;
  const meter = h("div", { class: "meter" }, h("span"));
  meter.firstChild.style.width = `${okPct}%`;
  $("safety-body").replaceChildren(
    row("Active schedules", num.format(d.schedules_active), "ok"),
    row("Overdue right now", num.format(d.schedules_overdue_now), d.schedules_overdue_now ? "act" : "ok"),
    row("In an alert episode", num.format(d.schedules_in_alert), d.schedules_in_alert ? "watch" : "ok"),
    row("Accounts locked now", num.format(d.accounts_locked_now), d.accounts_locked_now ? "watch" : "ok"),
    row(`Push delivered, 7 days (${num.format(d.pushes_sent_7d)} of ${num.format(pushes)})`, `${okPct}%`, okPct < 80 ? "act" : "ok", meter),
  );
}

function renderEmail(d) {
  const inRange = sum(d.daily.emails_brevo) + sum(d.daily.emails_postmark);
  const prev = d.previous.emails_brevo + d.previous.emails_postmark;
  $("email-head").replaceChildren(
    h("div", {}, h("strong", { text: num.format(inRange) }), h("span", { text: `alert emails, ${state.days} days (${prev} before)` })),
    h("div", {}, h("strong", { text: num.format(sum(d.daily.emails_postmark)) }), h("span", { text: "went through Postmark" })),
    h("div", {}, h("strong", { text: num.format(d.invite_emails_24h) }), h("span", { text: "invite emails, 24 h" })),
    h("div", {}, h("strong", { text: num.format(d.brevo_daily_cap) }), h("span", { text: "Brevo daily cap" })),
  );
  legend($("email-legend"), EMAIL, "email");
  stackedBars($("email-chart"), d.days, EMAIL, d.daily, "email", "No emails in this range.");
}

function renderContacts(d) {
  const segs = Object.entries(d.contacts_by_status)
    .map(([status, value]) => ({ status, value, color: CONTACT_COLORS[status] || "--info" }))
    .sort((a, b) => b.value - a.value);
  const total = sum(segs.map((x) => x.value));
  $("contacts").replaceChildren(
    donut(segs, total, "contacts"),
    h("div", { class: "donut-legend" }, ...(segs.length ? segs : [{ status: "none yet", value: 0, color: "--faint" }]).map((x) =>
      h("div", {}, h("i", { vars: { "--c": color(x.color) } }), x.status, h("b", { text: num.format(x.value) })))),
    h("div", { class: "donut-note", text: `${d.contacts_pending_over_7d} waiting over a week · ${d.contacts_with_push} with a push device · ${d.contacts_push_lost} lost their device` }),
  );
}

function renderFeatures(d) {
  const total = d.accounts_total || 1;
  const items = [["Encrypted notes", d.accounts_with_notes], ["Safety plan", d.accounts_with_safety_plan], ["Case profile", d.accounts_with_profile]];
  $("features").replaceChildren(
    ...items.map(([label, n]) => {
      const pct = Math.round((100 * n) / total);
      const meter = h("div", { class: "meter" }, h("span"));
      meter.firstChild.style.width = `${pct}%`;
      return h("div", { class: "bar-row" }, h("div", { class: "top" }, h("span", { text: label }), h("b", { text: `${pct}% · ${num.format(n)}` })), meter);
    }),
    h("div", { class: "muted", text: `${num.format(d.attachments_count)} attachments, ${bytes(d.attachments_bytes)}. Counts only; content is ciphertext.` }),
  );
}

function tile(label, value, cls = "") {
  return h("div", { class: "tile" }, h("div", { class: "label", text: label }), h("div", { class: `value ${cls}`, text: value }));
}

function renderSystem(d) {
  const host = d.host;
  const backup = host.newest_backup_age_hours;
  $("system-sub").textContent = `generated ${new Date(d.generated_at).toUTCString().slice(17, 22)} UTC`;
  const chips = host.containers.length
    ? host.containers.map((c) => h("span", { class: "chip" }, h("span", { class: `light ${/healthy|running/.test(c.state) && !/unhealthy/.test(c.state) ? "ok" : "act"}` }), `${c.name} · ${c.state}`))
    : [h("span", { class: "chip" }, h("span", { class: "light" }), "Containers: open via scripts/insights.sh")];
  $("system-body").replaceChildren(
    tile("Database", bytes(d.database_bytes)),
    tile("Droplet disk", host.disk_used_percent == null ? "–" : `${host.disk_used_percent}%`),
    tile("Newest backup", backup == null ? "–" : `${backup} h ago`, backup != null && backup > 26 ? "s-act" : ""),
    tile("Signed-in sessions", num.format(d.sessions_active)),
    h("div", { class: "containers" }, ...chips),
  );
  $("config").replaceChildren(...Object.entries(d.configured).map(([name, on]) =>
    h("li", { class: on ? "on" : "off" }, h("span", { class: `light ${on ? "ok" : ""}` }), `${name}${on ? "" : " (not set)"}`)));
}

function render() {
  const d = state.data;
  if (!d) return;
  $("schema").textContent = `schema ${d.migration_version}`;
  renderAttention(d.attention);
  renderKpis(d);
  legend($("activity-legend"), ACTIVITY, "activity");
  stackedBars($("activity-chart"), d.days, ACTIVITY, d.daily, "activity", "No activity in this range.");
  renderSafety(d);
  $("gauges").replaceChildren(...d.triggers.map(gauge));
  renderEmail(d);
  renderContacts(d);
  renderFeatures(d);
  renderSystem(d);
}

// ---------- data & controls ----------

async function load() {
  $("updated").textContent = "Loading…";
  try {
    const res = await fetch(`/api/summary?days=${state.days}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`the server answered ${res.status}`);
    state.data = await res.json();
    $("error").hidden = true;
    render();
    $("updated").textContent = `Updated ${new Date().toLocaleTimeString()}`;
  } catch (err) {
    $("error-text").textContent = `${err.message}. Is scripts/insights.sh still running, and the SSH tunnel open?`;
    $("error").hidden = false;
    $("updated").textContent = "Not updated";
  }
}

function setAuto(on) {
  clearInterval(state.timer);
  state.timer = on ? setInterval(load, 60_000) : null;
  $("auto").setAttribute("aria-pressed", String(on));
  $("auto").textContent = `Auto-refresh: ${on ? "every 60 s" : "off"}`;
}

function watchSections() {
  const links = [...document.querySelectorAll("nav a")];
  const observer = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      links.forEach((a) => a.classList.toggle("active", a.getAttribute("href") === `#${e.target.id}`));
    }
  }, { rootMargin: "-40% 0px -55% 0px" });
  links.forEach((a) => { const t = document.querySelector(a.getAttribute("href")); if (t) observer.observe(t); });
  // At the very top, "Overview" is where you are, whatever panel crosses the middle.
  window.addEventListener("scroll", () => {
    if (window.scrollY < 40) links.forEach((a, i) => a.classList.toggle("active", i === 0));
  }, { passive: true });
}

document.addEventListener("DOMContentLoaded", () => {
  document.querySelectorAll(".segmented button").forEach((btn) => btn.addEventListener("click", () => {
    state.days = Number(btn.dataset.days);
    document.querySelectorAll(".segmented button").forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
    load();
  }));
  $("refresh").addEventListener("click", load);
  $("retry").addEventListener("click", load);
  $("auto").addEventListener("click", () => setAuto(!state.timer));
  let resizeTimer;
  window.addEventListener("resize", () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(render, 150); });
  watchSections();
  load();
});
