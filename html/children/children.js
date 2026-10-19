// Children's Resource Center tools (/children/tools.html): Feelings Explorer,
// Calm Corner, Trusted Adult activity, Safe Choices scenarios.
//
// Rules this file keeps (CLAUDE.md rule 5): no localStorage, sessionStorage,
// cookies, IndexedDB, or network. State lives in closures and is thrown away
// on every pageshow (including back/forward cache restores), so nothing a
// child taps outlives the page. No text inputs: every activity is tap-only.
// Content comes from children-content.js; this file only renders it.
//
// Keyboard and screen readers: every control that hides itself hands focus to
// the next sensible control, radio-style switches use a roving tabindex with
// arrow keys, and each activity has exactly one polite live region.
(function () {
  "use strict";

  var C = window.ChildrenContent;
  if (!C) return;

  var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var SVG = "http://www.w3.org/2000/svg";
  var resets = [];
  // The only input read from the URL: the teens page links straight to its
  // own Safe Choices set. Nothing is written back anywhere.
  var wantTeens = window.location.hash === "#safe-choices-teens";

  // ---------- tiny DOM helpers ----------

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (key) {
        if (key === "text") node.textContent = attrs[key];
        else if (key === "class") node.className = attrs[key];
        else if (key === "hidden") node.hidden = !!attrs[key];
        else node.setAttribute(key, attrs[key]);
      });
    }
    (children || []).forEach(function (child) {
      if (child) node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
    });
    return node;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function list(items) {
    return el("ul", null, items.map(function (item) { return el("li", { text: item }); }));
  }

  function reveal(node) {
    if (node && node.scrollIntoView) {
      try {
        node.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "nearest" });
      } catch (e) {
        // older browsers: no scrolling, the content is still there
      }
    }
  }

  function focusOn(node) {
    if (!node) return;
    if (node.tagName !== "BUTTON" && node.tagName !== "A" && !node.hasAttribute("tabindex")) node.setAttribute("tabindex", "-1");
    try { node.focus({ preventScroll: false }); } catch (e) { node.focus(); }
  }

  // A simple face for the feelings grid: decorative, the button text names it.
  function face(kind, color) {
    var svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 32 32");
    svg.setAttribute("class", "face");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    var head = document.createElementNS(SVG, "circle");
    head.setAttribute("cx", "16"); head.setAttribute("cy", "16"); head.setAttribute("r", "14");
    head.setAttribute("fill", color); head.setAttribute("fill-opacity", "0.25");
    head.setAttribute("stroke", color); head.setAttribute("stroke-width", "2");
    svg.appendChild(head);
    var eyeY = kind === "wide" ? "13" : "12";
    ["11", "21"].forEach(function (x) {
      var eye = document.createElementNS(SVG, "circle");
      eye.setAttribute("cx", x); eye.setAttribute("cy", eyeY); eye.setAttribute("r", kind === "wide" ? "2.4" : "1.8");
      eye.setAttribute("fill", color);
      svg.appendChild(eye);
    });
    if (kind === "angry") {
      ["M8 8 L14 10.5", "M24 8 L18 10.5"].forEach(function (d) {
        var brow = document.createElementNS(SVG, "path");
        brow.setAttribute("d", d); brow.setAttribute("stroke", color); brow.setAttribute("stroke-width", "2"); brow.setAttribute("stroke-linecap", "round");
        svg.appendChild(brow);
      });
    }
    var mouth = document.createElementNS(SVG, "path");
    var d = { smile: "M9 19 Q16 26 23 19", frown: "M9 23 Q16 17 23 23", flat: "M10 21 L22 21", wide: "M12 20 Q16 27 20 20 Q16 22 12 20", angry: "M10 23 Q16 19 22 23", confused: "M9 21 Q12.5 18 16 21 Q19.5 24 23 21" }[kind] || "M10 21 L22 21";
    mouth.setAttribute("d", d); mouth.setAttribute("fill", "none"); mouth.setAttribute("stroke", color);
    mouth.setAttribute("stroke-width", "2"); mouth.setAttribute("stroke-linecap", "round");
    svg.appendChild(mouth);
    return svg;
  }

  function choiceButton(label, extra) {
    var btn = el("button", { type: "button", class: "choice", "aria-pressed": "false" });
    if (extra) btn.appendChild(extra);
    btn.appendChild(el("span", { text: label }));
    return btn;
  }

  function setPressed(buttons, active) {
    buttons.forEach(function (b) { b.setAttribute("aria-pressed", String(b === active)); });
  }

  // A radio group of buttons (feeling size, audience): one tab stop, arrow
  // keys move and select, Home/End jump. onChange(id) on every selection.
  function segmented(options, labelledBy, onChange) {
    var wrap = el("div", { class: "segmented", role: "radiogroup", "aria-labelledby": labelledBy });
    var buttons = options.map(function (opt) {
      return el("button", { type: "button", role: "radio", "aria-checked": "false", tabindex: "-1", text: opt.label });
    });
    function mark(index, fire) {
      buttons.forEach(function (b, i) {
        b.setAttribute("aria-checked", String(i === index));
        b.setAttribute("tabindex", i === index || (index < 0 && i === 0) ? "0" : "-1");
      });
      if (fire && index >= 0) onChange(options[index].id);
    }
    buttons.forEach(function (b, i) {
      b.addEventListener("click", function () { mark(i, true); });
      b.addEventListener("keydown", function (event) {
        var next = null;
        if (event.key === "ArrowRight" || event.key === "ArrowDown") next = (i + 1) % buttons.length;
        else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = (i - 1 + buttons.length) % buttons.length;
        else if (event.key === "Home") next = 0;
        else if (event.key === "End") next = buttons.length - 1;
        if (next === null) return;
        event.preventDefault();
        mark(next, true);
        buttons[next].focus();
      });
      wrap.appendChild(b);
    });
    wrap.select = function (id) {
      var index = -1;
      options.forEach(function (opt, i) { if (opt.id === id) index = i; });
      mark(index, false);
    };
    wrap.select(null);
    return wrap;
  }

  // ---------- 1. Feelings Explorer ----------

  (function feelingsExplorer() {
    var root = document.getElementById("feelings-explorer");
    if (!root) return;
    var grid = root.querySelector("#feel-grid");
    var sizeWrap = root.querySelector("#feel-size");
    var tip = root.querySelector("#feel-tip");
    var detail = root.querySelector("#feel-detail");
    if (!grid || !sizeWrap || !tip || !detail) return;

    var chosen = null;
    var size = null;

    var buttons = C.feelings.map(function (f) {
      var b = choiceButton(f.name, face(f.face, f.color));
      b.style.setProperty("--color", f.color);
      b.addEventListener("click", function () {
        chosen = f;
        setPressed(buttons, b);
        render();
        reveal(detail);
        focusOn(detail.querySelector("h3"));
      });
      grid.appendChild(b);
      return b;
    });

    var sizes = segmented(C.feelingSizes, "feel-size-label", function (id) {
      size = C.feelingSizes.filter(function (s) { return s.id === id; })[0] || null;
      renderTip();
    });
    sizeWrap.appendChild(sizes);

    // The size tip is the only live part: a screen reader hears one line, not
    // the whole feeling card again.
    function renderTip() {
      tip.textContent = size ? size.label + " feeling: " + size.tip : "";
    }

    function render() {
      clear(detail);
      if (!chosen) {
        detail.hidden = true;
        return;
      }
      detail.hidden = false;
      detail.appendChild(el("h3", { text: "Feeling " + chosen.name.toLowerCase() }));
      detail.appendChild(el("p", { text: chosen.truth }));
      detail.appendChild(el("p", null, [el("strong", { text: "In your body it can feel like:" })]));
      detail.appendChild(list(chosen.body));
      detail.appendChild(el("p", null, [el("strong", { text: "Things that can help:" })]));
      detail.appendChild(list(chosen.helps));
      detail.appendChild(el("p", null, [el("strong", { text: "Tell a trusted grown-up if " }), chosen.tell]));
      detail.appendChild(el("p", null, [
        el("a", { href: "#calm-corner", text: "Try the Calm Corner" }),
        " · ",
        el("a", { href: "#trusted-adult", text: "Who is a trusted grown-up?" })
      ]));
    }

    resets.push(function () {
      chosen = null;
      size = null;
      setPressed(buttons, null);
      sizes.select(null);
      renderTip();
      render();
    });
    render();
  })();

  // ---------- 2. Calm Corner ----------

  (function calmCorner() {
    var root = document.getElementById("calm-corner");
    if (!root) return;
    var menu = root.querySelector("#calm-menu");
    var stage = root.querySelector("#calm-stage");
    var intro = root.querySelector("#calm-intro");
    var area = root.querySelector("#calm-area");
    var controls = root.querySelector("#calm-controls");
    var status = root.querySelector("#calm-status");
    if (!menu || !stage || !intro || !area || !controls || !status) return;

    var timers = [];

    function later(fn, ms) {
      var id = window.setTimeout(fn, ms);
      timers.push(id);
      return id;
    }

    function stopTimers() {
      timers.forEach(function (id) { window.clearTimeout(id); });
      timers = [];
    }

    function button(label, primary, onClick) {
      var b = el("button", { type: "button", class: "btn" + (primary ? " primary" : ""), text: label });
      b.addEventListener("click", onClick);
      return b;
    }

    var menuButtons = C.calm.map(function (ex) {
      var b = choiceButton(ex.name);
      b.addEventListener("click", function () {
        open(ex);
        setPressed(menuButtons, b);
        reveal(stage);
        focusOn(controls.querySelector("button:not([hidden])"));
      });
      menu.appendChild(b);
      return b;
    });

    function open(ex) {
      stopTimers();
      stage.hidden = false;
      intro.textContent = ex.intro;
      status.textContent = "";
      clear(area);
      clear(controls);
      if (ex.kind === "breath") breath(ex);
      else if (ex.kind === "steps") steps(ex);
      else if (ex.kind === "count") count(ex);
    }

    function close(returnFocus) {
      stopTimers();
      stage.hidden = true;
      clear(area);
      clear(controls);
      status.textContent = "";
      setPressed(menuButtons, null);
      if (returnFocus) focusOn(menuButtons[0]);
    }

    function pickAnother() {
      return button("Pick another", false, function () { close(true); });
    }

    function breath(ex) {
      // The phase label is the one live region here; the cycle count under it
      // is visible only, so each phase is announced once.
      var circle = el("div", { class: "breath-circle" }, [el("span", { "aria-live": "polite", text: "Ready" })]);
      var label = circle.firstChild;
      area.appendChild(circle);
      var cycles = 0;
      var running = false;
      var start = button("Start", true, function () {
        running = true;
        start.hidden = true;
        stop.hidden = false;
        cycles = 0;
        status.textContent = "";
        focusOn(stop);
        phase(0);
      });
      var stop = button("Stop", false, function () {
        running = false;
        stopTimers();
        circle.className = "breath-circle";
        label.textContent = cycles > 0 ? "Ready. You did " + cycles + (cycles === 1 ? " breath." : " breaths.") : "Ready";
        status.textContent = "";
        start.hidden = false;
        stop.hidden = true;
        focusOn(start);
      });
      stop.hidden = true;
      controls.appendChild(start);
      controls.appendChild(stop);
      controls.appendChild(pickAnother());

      function phase(i) {
        if (!running) return;
        var p = ex.phases[i % ex.phases.length];
        circle.className = "breath-circle " + p.name;
        label.textContent = p.label;
        if (p.name === "inhale" && i > 0) {
          cycles += 1;
          status.textContent = "Breath " + cycles + ". Stop any time.";
        }
        later(function () { phase(i + 1); }, p.ms);
      }
    }

    function steps(ex) {
      var prompt = el("p", { class: "calm-prompt", "aria-live": "polite" });
      area.appendChild(prompt);
      var i = 0;
      var back = button("Back", false, function () { if (i > 0) { i -= 1; show(); if (back.hidden) focusOn(next); } });
      var next = button("Next", true, function () { if (i < ex.steps.length - 1) { i += 1; show(); if (next.hidden) focusOn(again); } });
      var again = button("Start again", false, function () { i = 0; show(); focusOn(next); });
      controls.appendChild(back);
      controls.appendChild(next);
      controls.appendChild(again);
      controls.appendChild(pickAnother());
      function show() {
        prompt.textContent = "Step " + (i + 1) + " of " + ex.steps.length + ". " + ex.steps[i];
        status.textContent = "";
        back.hidden = i === 0;
        next.hidden = i === ex.steps.length - 1;
        again.hidden = i !== ex.steps.length - 1;
      }
      show();
    }

    function count(ex) {
      var number = el("div", { class: "calm-count", "aria-live": "polite", text: String(ex.from) });
      var prompt = el("p", { class: "calm-prompt", text: "Press Start, then take one slow breath for each number." });
      area.appendChild(number);
      area.appendChild(prompt);
      var n = ex.from;
      var running = false;
      var start = button("Start", true, function () {
        running = true;
        start.hidden = true;
        stop.hidden = false;
        n = ex.from;
        focusOn(stop);
        tick();
      });
      var stop = button("Stop", false, function () {
        running = false;
        stopTimers();
        start.hidden = false;
        stop.hidden = true;
        prompt.textContent = "Stopped. Start again whenever you like.";
        focusOn(start);
      });
      stop.hidden = true;
      controls.appendChild(start);
      controls.appendChild(stop);
      controls.appendChild(pickAnother());
      function tick() {
        if (!running) return;
        number.textContent = String(n);
        prompt.textContent = n > 1 ? "Breathe in… and out." : "Last one. Breathe in… and out.";
        if (n === 1) {
          later(function () {
            number.textContent = "Done";
            prompt.textContent = "You made it to one. Notice how your body feels now.";
            running = false;
            start.hidden = false;
            stop.hidden = true;
            focusOn(start);
          }, ex.ms);
          return;
        }
        n -= 1;
        later(tick, ex.ms);
      }
    }

    resets.push(function () { close(false); });
    close(false);
  })();

  // ---------- 3. Trusted Adult activity ----------

  (function trustedAdult() {
    var root = document.getElementById("trusted-adult");
    if (!root) return;
    var traitList = root.querySelector("#trait-list");
    var helperGrid = root.querySelector("#helper-grid");
    var helperStatus = root.querySelector("#helper-status");
    var sortWrap = root.querySelector("#secret-sort");
    if (!traitList || !helperGrid || !helperStatus || !sortWrap) return;

    // Part 1: what makes a grown-up safe (press to read more).
    var traitButtons = C.trustedAdult.traits.map(function (t, i) {
      var detailId = "trait-detail-" + i;
      var b = el("button", { type: "button", class: "trait", "aria-expanded": "false", "aria-controls": detailId, text: t.title });
      var d = el("p", { class: "trait-detail", id: detailId, text: t.detail });
      d.hidden = true;
      b.addEventListener("click", function () {
        var open = b.getAttribute("aria-expanded") === "true";
        b.setAttribute("aria-expanded", String(!open));
        d.hidden = open;
      });
      traitList.appendChild(el("li", null, [b, d]));
      return { b: b, d: d };
    });

    // Part 2: who could you tell? (pick as many as you like)
    var picked = 0;
    var helperButtons = C.trustedAdult.helpers.map(function (name) {
      var b = choiceButton(name);
      b.addEventListener("click", function () {
        var on = b.getAttribute("aria-pressed") === "true";
        b.setAttribute("aria-pressed", String(!on));
        picked += on ? -1 : 1;
        helperMessage();
      });
      helperGrid.appendChild(b);
      return b;
    });

    function helperMessage() {
      if (picked === 0) {
        helperStatus.textContent = "";
      } else if (picked === 1) {
        helperStatus.textContent = "One helper is a great start. Can you think of one more, just in case the first one is busy?";
      } else if (picked < 4) {
        helperStatus.textContent = "You picked " + picked + " helpers. Say their names out loud, or draw them. If one cannot help, go to the next.";
      } else {
        helperStatus.textContent = "You picked " + picked + " helpers. That is a strong team. Nothing you picked is saved; it lives in your head, where it belongs.";
      }
    }

    // Part 3: surprise or secret?
    var i = 0;
    var statement = el("p", { class: "scenario", tabindex: "-1" });
    var progress = el("p", { class: "progress-text" });
    var choices = el("div", { class: "choice-grid wide" });
    var feedback = el("div", { class: "feedback", "aria-live": "polite" });
    feedback.hidden = true;
    var nextBtn = el("button", { type: "button", class: "btn primary", text: "Next one" });
    var againBtn = el("button", { type: "button", class: "btn", text: "Start again" });
    sortWrap.appendChild(progress);
    sortWrap.appendChild(statement);
    sortWrap.appendChild(choices);
    sortWrap.appendChild(feedback);
    sortWrap.appendChild(el("div", { class: "actions" }, [nextBtn, againBtn]));

    var surpriseBtn = choiceButton("A surprise. Okay to keep for a bit.");
    var tellBtn = choiceButton("A secret. Tell a trusted grown-up.");
    choices.appendChild(surpriseBtn);
    choices.appendChild(tellBtn);
    surpriseBtn.addEventListener("click", function () { answer("surprise", surpriseBtn); });
    tellBtn.addEventListener("click", function () { answer("tell", tellBtn); });
    nextBtn.addEventListener("click", function () {
      i += 1;
      showSecret();
      focusOn(statement);
    });
    againBtn.addEventListener("click", function () {
      i = 0;
      showSecret();
      focusOn(surpriseBtn);
    });

    function showSecret() {
      setPressed([surpriseBtn, tellBtn], null);
      feedback.hidden = true;
      clear(feedback);
      var items = C.trustedAdult.secrets;
      if (i >= items.length) {
        progress.textContent = "All done";
        statement.textContent = "You sorted every one. Remember: surprises make people happy and get told soon. A secret that makes you feel scared, worried, or icky is one you should always tell.";
        choices.hidden = true;
        nextBtn.hidden = true;
        againBtn.hidden = false;
        return;
      }
      progress.textContent = (i + 1) + " of " + items.length;
      statement.textContent = items[i].text;
      choices.hidden = false;
      nextBtn.hidden = true;
      againBtn.hidden = true;
    }

    function answer(kind, btn) {
      var item = C.trustedAdult.secrets[i];
      if (!item) return;
      setPressed([surpriseBtn, tellBtn], btn);
      clear(feedback);
      var right = item.kind === kind;
      feedback.setAttribute("data-tone", right ? "good" : "think");
      feedback.appendChild(el("h3", { text: right ? "Yes, that is it." : (item.kind === "tell" ? "Let's look again: this one is a secret to tell." : "Let's look again: this one is a happy surprise.") }));
      feedback.appendChild(el("p", { text: item.why }));
      feedback.hidden = false;
      nextBtn.hidden = false;
      reveal(feedback);
    }

    resets.push(function () {
      traitButtons.forEach(function (t) { t.b.setAttribute("aria-expanded", "false"); t.d.hidden = true; });
      picked = 0;
      setPressed(helperButtons, null);
      helperMessage();
      i = 0;
      showSecret();
    });
    showSecret();
  })();

  // ---------- 4. Safe Choices scenarios ----------

  (function safeChoices() {
    var root = document.getElementById("safe-choices");
    if (!root) return;
    var audienceWrap = root.querySelector("#audience-switch");
    var progress = root.querySelector("#scenario-progress");
    var text = root.querySelector("#scenario-text");
    var choiceWrap = root.querySelector("#scenario-choices");
    var feedback = root.querySelector("#scenario-feedback");
    var actions = root.querySelector("#scenario-actions");
    if (!audienceWrap || !progress || !text || !choiceWrap || !feedback || !actions) return;

    var startAudience = wantTeens ? "teens" : "kids";
    var audience = startAudience;
    var i = 0;
    var choiceButtons = [];
    text.setAttribute("tabindex", "-1");

    var switcher = segmented(C.audiences, "audience-label", function (id) {
      audience = id;
      i = 0;
      show();
    });
    audienceWrap.appendChild(switcher);

    var nextBtn = el("button", { type: "button", class: "btn primary", text: "Next" });
    var againBtn = el("button", { type: "button", class: "btn", text: "Start over" });
    nextBtn.addEventListener("click", function () {
      i += 1;
      show();
      focusOn(text);
    });
    againBtn.addEventListener("click", function () {
      i = 0;
      show();
      focusOn(choiceWrap.querySelector("button"));
    });
    actions.appendChild(nextBtn);
    actions.appendChild(againBtn);

    function scenarios() {
      return C.scenarios[audience] || [];
    }

    function show() {
      var set = scenarios();
      clear(choiceWrap);
      clear(feedback);
      feedback.hidden = true;
      choiceButtons = [];
      if (i >= set.length) {
        progress.textContent = "All done";
        text.textContent = audience === "kids"
          ? "You finished every one. The big ideas: it is never your fault, your body is yours, and you can always tell a trusted grown-up. Keep telling until someone helps."
          : "You finished every one. The big ideas: pressure is not love, your privacy is yours, it is never your fault, and there are people who will help without judging. love is respect: 1-866-331-9474, or text LOVEIS to 22522.";
        nextBtn.hidden = true;
        againBtn.hidden = false;
        return;
      }
      var s = set[i];
      progress.textContent = "Scenario " + (i + 1) + " of " + set.length;
      text.textContent = s.text;
      nextBtn.hidden = true;
      againBtn.hidden = true;
      s.choices.forEach(function (choice) {
        var b = choiceButton(choice.text);
        b.addEventListener("click", function () {
          setPressed(choiceButtons, b);
          clear(feedback);
          feedback.setAttribute("data-tone", choice.tone);
          var heading = choice.tone === "good" ? "A safe choice" : choice.tone === "okay" ? "A good start" : "Let's think about this one";
          feedback.appendChild(el("h3", { text: heading }));
          feedback.appendChild(el("p", { text: choice.feedback }));
          if (choice.tone !== "good") {
            feedback.appendChild(el("p", { class: "hint", text: "You can pick a different answer to see what else could happen." }));
          }
          feedback.hidden = false;
          nextBtn.hidden = false;
          reveal(feedback);
        });
        choiceWrap.appendChild(b);
        choiceButtons.push(b);
      });
    }

    resets.push(function () {
      audience = startAudience;
      i = 0;
      switcher.select(audience);
      show();
    });
    switcher.select(audience);
    show();
  })();

  // ---------- forget everything on every show of the page ----------

  function resetAll() {
    resets.forEach(function (fn) { fn(); });
  }
  window.addEventListener("pageshow", function (event) {
    if (event.persisted) resetAll();
  });
  // Exposed for the browser test only: it calls this and checks that no
  // trace of earlier taps remains. It stores nothing.
  window.__childrenToolsReset = resetAll;
})();
