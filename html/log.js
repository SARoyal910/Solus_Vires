// Private notes page. Everything here runs in the browser: the PIN, the key,
// and decrypted notes never leave it. Kept out of the HTML so the
// Content-Security-Policy can forbid inline script (P2-A4).
(() => {
  const AUTO_LOCK_MS = 4 * 60 * 1000;

  const views = {
    signedOut: document.getElementById("signed-out-view"),
    pinSetup: document.getElementById("pin-setup-view"),
    pinUnlock: document.getElementById("pin-unlock-view"),
    unlocked: document.getElementById("unlocked-view"),
  };

  let cryptoKey = null;
  // The salt cryptoKey was derived with. Sent with every request so the
  // server can refuse a write made under a PIN that has since been changed
  // (backend/app/core/vault_key.py). Not secret: GET /api/evidence/salt returns it.
  let vaultSalt = null;
  let autoLockTimer = null;
  // True until anything (profile, entry, plan) has been saved. While it is,
  // the no-recovery warning shows again and the first save waits for a tick
  // (P2-A10, user review Marisol #5).
  let vaultEmpty = true;

  const firstSaveWarning = document.getElementById("first-save-warning");
  const firstSaveAck = document.getElementById("first-save-ack");

  function showView(name) {
    for (const key in views) views[key].hidden = key !== name;
  }

  function scheduleAutoLock() {
    if (autoLockTimer) clearTimeout(autoLockTimer);
    autoLockTimer = setTimeout(lockNow, AUTO_LOCK_MS);
  }

  // Everything decrypted lives here while unlocked, and only here and in
  // the DOM; lockNow() empties both.
  const state = {
    // people: the list the rest of the page uses. profileRaw: the decrypted
    // profile exactly as stored, for the verification file (like entry.plain).
    people: [],
    profileRaw: null,
    plan: null,
    // plain is the decrypted object exactly as stored, so the verification
    // file can compare it byte for byte with what verify.html decrypts.
    entries: [], // { id, created_at, entry_date, text, title, date_approx, people, plain, unreadable }
    photos: new Map(), // id -> { id, entry_id, created_at, size, meta, bytes, url }
  };

  // Bumped by every lock. A load that started before a lock checks it and
  // drops its results instead of drawing decrypted data behind the PIN screen.
  let vaultGeneration = 0;

  // Locking forgets the key and wipes every decrypted thing from the page,
  // so nothing readable is left in the DOM behind the PIN screen.
  function lockNow() {
    flushPendingDeletes(true);
    vaultGeneration++;
    cryptoKey = null;
    vaultSalt = null;
    entryTextSaved = false;
    pendingConfirmPin = null;
    if (autoLockTimer) clearTimeout(autoLockTimer);
    for (const photo of state.photos.values()) if (photo.url) URL.revokeObjectURL(photo.url);
    state.people = [];
    state.profileRaw = null;
    state.plan = null;
    state.entries = [];
    state.photos = new Map();
    closeExport();
    document.getElementById("entries-list").textContent = "";
    document.getElementById("vault-summary").textContent = "";
    setEntriesState(null);
    renderPeopleForm([]);
    renderComposerPeople();
    document.getElementById("plan-form").reset();
    document.getElementById("entry-form").reset();
    clearTray();
    closeComposer();
    document.getElementById("plan-details").open = false;
    document.getElementById("entry-search").value = "";
    document.getElementById("search-status").textContent = "";
    document.getElementById("short-pin-notice").hidden = true;
    firstSaveWarning.hidden = true;
    for (const id of ["profile-status", "entry-status", "plan-status", "export-status"]) {
      document.getElementById(id).textContent = "";
    }
    showView("pinUnlock");
  }

  function setVaultEmpty(empty) {
    vaultEmpty = empty;
    firstSaveWarning.hidden = !empty;
    if (!empty) firstSaveAck.checked = false;
  }

  // The warning sits in the composer, just above "Save privately". When the
  // profile or plan form trips it, it moves next to that form's button, so
  // the box to tick is always beside the button just pressed.
  const firstSaveWarningHome = firstSaveWarning.nextElementSibling;
  function homeFirstSaveWarning() {
    firstSaveWarningHome.before(firstSaveWarning);
  }

  // Returns false (and says why) when this would be the first save and the
  // PIN warning hasn't been acknowledged yet.
  function readyForFirstSave(status) {
    if (!vaultEmpty || firstSaveAck.checked) return true;
    if (status.id === "entry-status") homeFirstSaveWarning();
    else status.before(firstSaveWarning);
    status.textContent = "Before saving, tick the box just above to confirm you've written your PIN down.";
    firstSaveWarning.scrollIntoView({ block: "center" });
    firstSaveAck.focus();
    return false;
  }

  ["click", "keydown", "input"].forEach((evt) =>
    document.addEventListener(evt, () => {
      if (cryptoKey) scheduleAutoLock();
    })
  );

  // On Android, choosing a photo opens the gallery app and hides this tab.
  // While a picker is open, leave locking to the idle timer instead.
  let pickingFilesUntil = 0;
  document.addEventListener("click", (event) => {
    if (event.target.closest && event.target.closest("input[type=file], label.file-pick")) {
      pickingFilesUntil = Date.now() + 2 * 60 * 1000;
    }
  }, true);
  document.addEventListener("change", (event) => {
    if (event.target.type === "file") pickingFilesUntil = 0;
  }, true);

  let rekeyInProgress = false;
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && cryptoKey && Date.now() > pickingFilesUntil && !rekeyInProgress) lockNow();
  });

  class PinChanged extends Error {}

  // options.vaultSalt overrides the unlocked salt, for the one write made
  // while unlocking (the key-check backfill), before vaultSalt is set.
  async function api(path, { vaultSalt: saltOverride, ...options } = {}) {
    const salt = saltOverride || vaultSalt;
    const res = await fetch(path, {
      credentials: "include",
      ...options,
      headers: { "Content-Type": "application/json", ...(salt ? { "X-Vault-Salt": salt } : {}) },
    });
    if (res.status === 401) {
      showView("signedOut");
      throw new Error("not authenticated");
    }
    if (res.status === 409 || res.status === 428) {
      const body = await res.clone().json().catch(() => null);
      const code = body && body.detail && body.detail.code;
      if (code === "pin_changed" || code === "vault_key_missing") {
        pinChangedElsewhere();
        throw new PinChanged("pin changed");
      }
    }
    return res;
  }

  // ---------- PIN changed on another device ----------
  // A save was refused because the PIN changed since this page unlocked. The
  // page locks like any other lock, with one exception the owner approved:
  // an entry being written is held in this page's memory (never in storage,
  // never in the page) for one re-unlock, so it doesn't have to be retyped.
  // It is dropped after DRAFT_HOLD_MS, or when the page is left or closed.

  const DRAFT_HOLD_MS = 10 * 60 * 1000;
  const PIN_CHANGED_MESSAGE = "Your notes PIN was changed on another device. Unlock with the new PIN.";
  let heldDraft = null; // { text, title, entry_date, date_approx, people, files, timer }
  let entryTextSaved = false;

  function dropHeldDraft() {
    if (!heldDraft) return;
    clearTimeout(heldDraft.timer);
    heldDraft = null;
  }

  function holdDraft() {
    dropHeldDraft();
    if (entryTextSaved) return;
    const f = document.getElementById("entry-form");
    const files = trayFiles.map((t) => t.file);
    if (!f.text.value.trim() && !f.title.value.trim() && !files.length) return;
    heldDraft = {
      text: f.text.value,
      title: f.title.value,
      entry_date: f.entry_date.value,
      date_approx: f.date_approx.checked,
      people: composerPeopleIds(),
      files,
      timer: setTimeout(() => {
        heldDraft = null;
        document.getElementById("pin-unlock-status").textContent = PIN_CHANGED_MESSAGE;
      }, DRAFT_HOLD_MS),
    };
  }

  function pinChangedElsewhere() {
    if (cryptoKey) {
      holdDraft();
      lockNow();
    }
    document.getElementById("pin-unlock-status").textContent = heldDraft
      ? `${PIN_CHANGED_MESSAGE} What you were writing is kept here until then.`
      : PIN_CHANGED_MESSAGE;
  }

  // After an unlock: put a held entry back in the composer, ready to save.
  function restoreHeldDraft() {
    if (!heldDraft) return;
    const draft = heldDraft;
    dropHeldDraft();
    openComposer();
    const f = document.getElementById("entry-form");
    f.text.value = draft.text;
    f.title.value = draft.title;
    f.entry_date.value = draft.entry_date || f.entry_date.value;
    f.date_approx.checked = draft.date_approx;
    renderComposerPeople(draft.people);
    if (draft.files.length) addToTray(draft.files);
    entryStatus.textContent = "Here's what you were writing. It isn't saved yet; press Save privately to save it under your new PIN.";
  }

  // For loads: a failed response throws, so the caller can say so. Parsing an
  // error page as if it were data is what left the list silently empty.
  async function getJSON(path) {
    const res = await api(path);
    if (!res.ok) throw new Error(`load failed: ${res.status}`);
    return res.json();
  }

  class StaleLoad extends Error {}
  function assertCurrent(gen) {
    if (gen !== vaultGeneration || !cryptoKey) throw new StaleLoad();
  }

  // ---------- Loading and showing decrypted data ----------

  async function tryDecrypt(blob) {
    try {
      return await EvidenceCrypto.decryptJSON(cryptoKey, blob.ciphertext, blob.iv);
    } catch (e) {
      return null;
    }
  }

  async function loadProfile(gen) {
    const profile = await getJSON("/api/evidence/case-profile");
    assertCurrent(gen);
    if (!profile) return;
    setVaultEmpty(false);
    const data = await tryDecrypt(profile);
    assertCurrent(gen);
    if (!data) return; // can't happen past the key-check; leave fields blank
    state.profileRaw = data;
    state.people = NotesPeople.read(data);
    renderPeopleForm(state.people);
    renderComposerPeople();
  }

  // ---------- People: "About the person hurting you" ----------
  // The form holds unsaved edits; state.people only changes on a save. One
  // encrypted record holds everyone, so the server never sees how many.

  const peopleList = document.getElementById("people-list");
  const personTemplate = document.getElementById("person-template");

  function newPersonId() {
    return crypto.randomUUID();
  }

  function linkedEntryCount(personId) {
    return state.entries.filter((e) => !e.unreadable && e.people.includes(personId)).length;
  }

  // Legends, the heading, the add button and the limit note follow the list.
  function refreshPeopleChrome() {
    const fieldsets = [...peopleList.querySelectorAll(".person-fieldset")];
    const many = fieldsets.length > 1;
    fieldsets.forEach((fs, i) => {
      const name = fs.querySelector("input[name=name]").value.trim();
      fs.querySelector(".person-legend").textContent = many ? `Person ${i + 1}${name ? `: ${name}` : ""}` : "";
      fs.querySelector(".person-legend").hidden = !many;
      const remove = fs.querySelector(".person-remove");
      remove.setAttribute("aria-label", `Remove ${name || `person ${i + 1}`}`);
    });
    document.getElementById("people-title").textContent = many ? "About the people hurting you" : "About the person hurting you";
    const full = fieldsets.length >= NotesPeople.MAX_PEOPLE;
    const addBtn = document.getElementById("add-person-btn");
    addBtn.hidden = full;
    addBtn.textContent = fieldsets.length ? "Add another person" : "Add a person";
    const limit = document.getElementById("people-limit");
    limit.hidden = !full;
    limit.textContent = full ? `You can keep details for up to ${NotesPeople.MAX_PEOPLE} people.` : "";
  }

  function addPersonFieldset(person) {
    const fs = personTemplate.content.firstElementChild.cloneNode(true);
    fs.dataset.id = person.id;
    for (const field of ["name", "relationship", "notes"]) fs.querySelector(`[name=${field}]`).value = person[field] || "";
    fs.querySelector("input[name=name]").addEventListener("input", refreshPeopleChrome);
    fs.querySelector(".person-remove").addEventListener("click", () => removePersonFieldset(fs));
    peopleList.append(fs);
    return fs;
  }

  // An empty vault starts with one blank person, so the card reads as a form
  // to fill in rather than an empty box.
  function renderPeopleForm(people) {
    peopleList.textContent = "";
    const list = people.length ? people : [{ id: newPersonId(), name: "", relationship: "", notes: "" }];
    for (const person of list) addPersonFieldset(person);
    refreshPeopleChrome();
  }

  function removePersonFieldset(fs) {
    const status = document.getElementById("profile-status");
    const label = NotesPeople.label(readPersonFieldset(fs), [...peopleList.children].indexOf(fs));
    const linked = linkedEntryCount(fs.dataset.id);
    fs.remove();
    if (!peopleList.querySelector(".person-fieldset")) addPersonFieldset({ id: newPersonId() });
    refreshPeopleChrome();
    const links = linked ? ` ${plural(linked, "entry", "entries")} will no longer say ${label} was involved; the entries themselves stay.` : "";
    status.textContent = `Removed ${label}. Press Save details to keep this change, or lock the page to undo it.${links}`;
    document.getElementById("add-person-btn").focus();
  }

  function readPersonFieldset(fs) {
    const value = (name) => fs.querySelector(`[name=${name}]`).value;
    return { id: fs.dataset.id, name: value("name"), relationship: value("relationship"), notes: value("notes") };
  }

  // Blank people are dropped, unless an entry is linked to them.
  function readPeopleForm() {
    return [...peopleList.querySelectorAll(".person-fieldset")]
      .map(readPersonFieldset)
      .filter((p) => !NotesPeople.isBlank(p) || linkedEntryCount(p.id));
  }

  document.getElementById("add-person-btn").addEventListener("click", () => {
    if (peopleList.querySelectorAll(".person-fieldset").length >= NotesPeople.MAX_PEOPLE) return;
    const fs = addPersonFieldset({ id: newPersonId() });
    refreshPeopleChrome();
    fs.querySelector("input[name=name]").focus();
  });

  // A checkbox per saved person. checkedIds keeps a selection across redraws.
  function buildPeopleChecks(box, checkedIds) {
    box.textContent = "";
    const checked = new Set(checkedIds);
    state.people.forEach((person, i) => {
      const label = document.createElement("label");
      label.className = "progress-check";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.value = person.id;
      input.checked = checked.has(person.id);
      label.append(input, " ", NotesPeople.label(person, i));
      box.append(label);
    });
  }

  function checkedIdsIn(box) {
    return [...box.querySelectorAll("input[type=checkbox]:checked")].map((el) => el.value);
  }

  function composerPeopleIds() {
    return checkedIdsIn(document.getElementById("composer-people"));
  }

  function renderComposerPeople(checkedIds = composerPeopleIds()) {
    buildPeopleChecks(document.getElementById("composer-people"), checkedIds);
    document.getElementById("composer-people-hint").hidden = state.people.length > 0;
  }

  // ---------- Safety plan (P2-E8) ----------

  function buildPlanForm() {
    const box = document.getElementById("plan-fields");
    if (box.childElementCount) return;
    for (const section of NotesExport.PLAN) {
      const fieldset = document.createElement("fieldset");
      const legend = document.createElement("legend");
      legend.textContent = section.title;
      fieldset.append(legend);
      for (const item of section.checklist || []) {
        const label = document.createElement("label");
        label.className = "progress-check";
        const box2 = document.createElement("input");
        box2.type = "checkbox";
        box2.name = `check:${item.key}`;
        label.append(box2, " ", item.label);
        fieldset.append(label);
      }
      for (const field of section.fields || []) {
        const label = document.createElement("label");
        label.append(field.label);
        const input = document.createElement(field.short ? "input" : "textarea");
        if (field.short) input.type = "text";
        else input.rows = 3;
        input.name = `field:${field.key}`;
        input.autocomplete = "off";
        label.append(input);
        fieldset.append(label);
      }
      box.append(fieldset);
    }
  }

  function readPlanForm() {
    const plan = { version: 1, fields: {}, checklist: {} };
    for (const el of document.getElementById("plan-form").elements) {
      if (!el.name) continue;
      const [kind, key] = el.name.split(":");
      if (kind === "field") plan.fields[key] = el.value;
      if (kind === "check") plan.checklist[key] = el.checked;
    }
    return plan;
  }

  function fillPlanForm(plan) {
    for (const el of document.getElementById("plan-form").elements) {
      if (!el.name) continue;
      const [kind, key] = el.name.split(":");
      if (kind === "field") el.value = (plan.fields || {})[key] || "";
      if (kind === "check") el.checked = !!(plan.checklist || {})[key];
    }
  }

  async function loadPlan(gen) {
    const plan = await getJSON("/api/evidence/safety-plan");
    assertCurrent(gen);
    if (!plan) return;
    setVaultEmpty(false);
    const data = await tryDecrypt(plan);
    assertCurrent(gen);
    if (!data) return;
    state.plan = data;
    fillPlanForm(data);
  }

  // ---------- Photos (P2-E7) ----------

  function photoError(e, name) {
    const code = e && e.code;
    if (code === "not-image") return `"${name}" isn't a photo or screenshot this page can read.`;
    if (code === "too-large") return `"${name}" is too large: over 40 MB, or it can't be made smaller than 5 MB.`;
    if (code === "metadata-remains") return `"${name}" still had hidden details after cleaning, so it wasn't saved.`;
    return `"${name}" couldn't be opened here. If it's an iPhone HEIC photo, try a screenshot of it, or share it as a JPEG.`;
  }

  // Cleans every file first, so a bad one stops the save before anything is
  // written. The error carries the bad file, so the tray can drop just that one.
  async function cleanAll(files, status) {
    const cleaned = [];
    for (let i = 0; i < files.length; i++) {
      status.textContent = `Removing hidden details from photo ${i + 1} of ${files.length}…`;
      try {
        cleaned.push({ file: files[i], ...(await ImageClean.cleanImage(files[i])) });
      } catch (e) {
        throw Object.assign(new Error(photoError(e, files[i].name)), { file: files[i] });
      }
    }
    return cleaned;
  }

  // Encrypts and uploads cleaned photos for one entry. Returns how many failed.
  async function uploadPhotos(entryId, cleaned, status) {
    let failed = 0;
    for (let i = 0; i < cleaned.length; i++) {
      const c = cleaned[i];
      status.textContent = `Encrypting and saving photo ${i + 1} of ${cleaned.length}…`;
      try {
        const meta = { name: c.file.name || "photo", type: c.type, width: c.width, height: c.height, taken: c.taken, size: c.bytes.length };
        const body = await EvidenceCrypto.encryptBytes(cryptoKey, c.bytes);
        const encMeta = await EvidenceCrypto.encryptJSON(cryptoKey, meta);
        const res = await api("/api/evidence/attachments", {
          method: "POST",
          body: JSON.stringify({ entry_id: entryId, ciphertext: body.ciphertext, iv: body.iv, meta_ciphertext: encMeta.ciphertext, meta_iv: encMeta.iv }),
        });
        if (!res.ok) throw new Error("not saved");
      } catch (e) {
        failed++;
      }
    }
    return failed;
  }

  // Returns a fresh id -> photo map; the caller decides whether to keep it.
  async function loadPhotoList(gen) {
    const photos = new Map();
    for (const info of await getJSON("/api/evidence/attachments")) {
      const meta = await tryDecrypt({ ciphertext: info.meta_ciphertext, iv: info.meta_iv });
      assertCurrent(gen);
      photos.set(info.id, {
        id: info.id,
        entry_id: info.entry_id,
        iv: info.iv,
        created_at: info.created_at,
        size: info.size_bytes,
        meta: meta || { name: "Unreadable photo" },
        unreadable: !meta,
        bytes: null,
        url: "",
      });
    }
    return photos;
  }

  // Downloads and decrypts one photo's image (once).
  async function loadPhoto(photo) {
    if (photo.url || photo.unreadable) return photo;
    const data = await (await api(`/api/evidence/attachments/${photo.id}`)).json();
    photo.bytes = await EvidenceCrypto.decryptBytes(cryptoKey, data.ciphertext, data.iv);
    photo.url = URL.createObjectURL(new Blob([photo.bytes], { type: photo.meta.type || "image/jpeg" }));
    return photo;
  }

  function saveFile(name, blob) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  // ---------- Entries ----------

  async function loadEntries(gen) {
    const raw = await getJSON("/api/evidence/entries");
    assertCurrent(gen);
    if (raw.length) setVaultEmpty(false);
    const entries = [];
    for (const entry of raw) {
      const data = await tryDecrypt(entry);
      assertCurrent(gen);
      entries.push({
        id: entry.id,
        created_at: entry.created_at,
        entry_date: data ? data.entry_date || "" : "",
        text: data ? data.text || "" : "",
        title: data ? data.title || "" : "",
        date_approx: !!(data && data.date_approx),
        people: NotesPeople.idsOn(data),
        plain: data,
        unreadable: !data,
      });
    }
    state.entries = entries.sort(compareEntries);
    renderEntries();
  }

  // Order for the journal list: newest incident first; on the same day, most
  // recently saved first; entries with no date (including any that can't be
  // decrypted) after all dated ones. date_approx is deliberately ignored, so
  // "Around December 14" sits with December 14.
  function compareEntries(a, b) {
    if (!a.entry_date !== !b.entry_date) return a.entry_date ? -1 : 1;
    const byDay = b.entry_date.localeCompare(a.entry_date);
    if (byDay) return byDay;
    // Parsed rather than compared as text: Python's isoformat drops the
    // fraction when it is zero, so string order isn't reliable. NaN counts as 0.
    return (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0);
  }

  function photosFor(entryId) {
    return [...state.photos.values()].filter((p) => p.entry_id === entryId);
  }

  function renderPhoto(photo, card) {
    const row = document.createElement("div");
    row.className = "photo-row";
    const label = document.createElement("p");
    label.className = "photo-label";
    const m = photo.meta;
    label.textContent = [m.name, m.taken ? `taken ${m.taken.replace("T", " ").slice(0, 16)}` : "", NotesExport.formatSize(photo.size)].filter(Boolean).join(" · ");
    row.append(label);
    const buttons = document.createElement("div");
    buttons.className = "photo-actions";
    const show = document.createElement("button");
    show.type = "button";
    show.className = "btn small";
    show.textContent = "Show";
    show.disabled = photo.unreadable;
    show.addEventListener("click", async () => {
      show.disabled = true;
      show.textContent = "Opening…";
      try {
        await loadPhoto(photo);
        const img = document.createElement("img");
        img.className = "photo-preview";
        img.src = photo.url;
        img.alt = m.name;
        row.append(img);
        show.remove();
        const save = document.createElement("button");
        save.type = "button";
        save.className = "btn small";
        save.textContent = "Save a copy";
        save.addEventListener("click", () => saveFile(m.name || "photo.jpg", new Blob([photo.bytes], { type: m.type })));
        buttons.prepend(save);
      } catch (e) {
        show.textContent = "Couldn't open";
      }
    });
    const del = document.createElement("button");
    del.type = "button";
    del.className = "btn small";
    del.textContent = "Delete photo";
    del.addEventListener("click", async () => {
      const res = await api(`/api/evidence/attachments/${photo.id}`, { method: "DELETE" });
      if (!res.ok) return;
      if (photo.url) URL.revokeObjectURL(photo.url);
      state.photos.delete(photo.id);
      renderEntries();
    });
    buttons.append(show, del);
    row.append(buttons);
    card.append(row);
  }

  function entryHeading(entry) {
    if (entry.unreadable) return "Unable to decrypt";
    if (!entry.entry_date) return "Undated";
    const day = NotesExport.longDate(entry.entry_date);
    return entry.date_approx ? `Around ${day}` : day;
  }

  // One entry: closed, only the date and title show. Everything else (the
  // text, photos, buttons) is inside and appears only when it is opened.
  function buildEntryCard(entry) {
    const card = document.createElement("details");
    card.className = "entry-card";
    card.dataset.id = entry.id;

    const summary = document.createElement("summary");
    summary.className = "entry-summary";
    const date = document.createElement("span");
    date.className = "entry-date";
    date.textContent = entryHeading(entry);
    const title = document.createElement("span");
    title.className = entry.title ? "entry-title" : "entry-title untitled";
    title.textContent = entry.unreadable ? "Locked with a different PIN" : entry.title || "No title";
    summary.append(date, title);
    card.append(summary);

    const body = document.createElement("div");
    body.className = "entry-body";
    const text = document.createElement("p");
    text.className = "entry-text";
    text.textContent = entry.unreadable ? "This entry could not be read with the current PIN." : entry.text;
    body.append(text);
    if (!entry.unreadable) body.append(buildEntryPeople(entry));
    for (const photo of photosFor(entry.id)) renderPhoto(photo, body);

    const actions = document.createElement("div");
    actions.className = "photo-actions";
    if (!entry.unreadable) {
      const pick = document.createElement("label");
      pick.className = "btn small file-pick";
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "image/*";
      input.multiple = true;
      input.className = "visually-hidden";
      pick.append("Add photos", input);
      input.addEventListener("change", async () => {
        const status = body.querySelector(".status") || body.appendChild(Object.assign(document.createElement("p"), { className: "status" }));
        const files = [...input.files];
        input.value = "";
        if (!files.length) return;
        try {
          const cleaned = await cleanAll(files, status);
          const failed = await uploadPhotos(entry.id, cleaned, status);
          await reloadPhotos();
          const fresh = document.querySelector(`.entry-card[data-id="${entry.id}"]`);
          if (fresh) {
            fresh.open = true;
            const note = document.createElement("p");
            note.className = "status";
            note.textContent = failed ? `${failed} photo(s) couldn't be saved. Try again.` : "Photos added.";
            fresh.querySelector(".entry-body").append(note);
          }
        } catch (e) {
          status.textContent = e.message;
        }
      });
      actions.append(pick);
    }
    const del = document.createElement("button");
    del.type = "button";
    del.className = "btn danger small";
    del.textContent = "Delete";
    del.addEventListener("click", () => queueDelete(entry, card));
    actions.append(del);
    body.append(actions);
    card.append(body);
    return card;
  }

  // Who was involved, inside the opened entry only: a closed entry shows just
  // its date and title, so a glance at the screen never shows a name.
  function buildEntryPeople(entry) {
    const box = document.createElement("div");
    box.className = "entry-people";
    const line = document.createElement("p");
    line.className = "entry-people-line";
    const names = NotesPeople.namesFor(entry.people, state.people);
    line.textContent = names.length ? `Who was involved: ${names.join(", ")}` : "";
    line.hidden = !names.length;
    box.append(line);
    if (!state.people.length) return box;

    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "btn small";
    edit.textContent = names.length ? "Change who was involved" : "Mark who was involved";
    edit.setAttribute("aria-expanded", "false");
    box.append(edit);

    const editor = document.createElement("fieldset");
    editor.className = "people-picker entry-people-editor";
    editor.hidden = true;
    const legend = document.createElement("legend");
    legend.textContent = "Who was involved";
    const checks = document.createElement("div");
    const save = document.createElement("button");
    save.type = "button";
    save.className = "btn small primary";
    save.textContent = "Save";
    const status = document.createElement("p");
    status.className = "status";
    status.setAttribute("aria-live", "polite");
    editor.append(legend, checks, save, status);
    box.append(editor);

    edit.addEventListener("click", () => {
      editor.hidden = !editor.hidden;
      edit.setAttribute("aria-expanded", String(!editor.hidden));
      if (!editor.hidden) {
        buildPeopleChecks(checks, entry.people);
        (checks.querySelector("input") || save).focus();
      }
    });
    save.addEventListener("click", () => saveEntryPeople(entry, checkedIdsIn(checks), save, status));
    return box;
  }

  // Re-encrypts the entry exactly as it was, with only its people changed.
  async function saveEntryPeople(entry, ids, button, status) {
    // Links to people removed from the list stay as they were: they're
    // invisible, and dropping them here would be a change nobody asked for.
    const known = new Set(state.people.map((p) => p.id));
    const kept = entry.people.filter((id) => !known.has(id));
    const people = [...kept, ...ids];
    const plain = { ...entry.plain };
    if (people.length) plain.people = people;
    else delete plain.people;
    button.disabled = true;
    status.textContent = "Saving…";
    try {
      const blob = await EvidenceCrypto.encryptJSON(cryptoKey, plain);
      const res = await api(`/api/evidence/entries/${entry.id}`, { method: "PUT", body: JSON.stringify(blob) });
      if (!res.ok) throw new Error("not saved");
      entry.plain = plain;
      entry.people = NotesPeople.idsOn(plain);
      renderEntries();
      const card = document.querySelector(`#entries-list .entry-card[data-id="${entry.id}"]`);
      if (card) {
        card.open = true;
        const saved = card.querySelector(".entry-people-line");
        saved.hidden = false;
        if (!saved.textContent) saved.textContent = "No one marked as involved.";
        card.querySelector(".entry-people button").focus();
      }
    } catch (e) {
      if (e instanceof PinChanged || (e && e.message === "not authenticated")) return;
      status.textContent = "Couldn't save that right now. The entry is unchanged.";
      button.disabled = false;
    }
  }

  // Redraws the list, keeping open whichever entries were open.
  function renderEntries() {
    const list = document.getElementById("entries-list");
    const open = new Set([...list.querySelectorAll(".entry-card[open]")].map((c) => c.dataset.id));
    list.textContent = "";
    for (const entry of state.entries) {
      const card = buildEntryCard(entry);
      if (open.has(entry.id)) card.open = true;
      if (pendingDeletes.has(entry.id)) {
        card.hidden = true;
        pendingDeletes.get(entry.id).card = card;
      }
      list.append(card);
    }
    applySearch();
    renderSummary();
  }

  // ---------- Summary line and list states ----------

  function plural(n, one, many) {
    return `${n} ${n === 1 ? one : many}`;
  }

  function shortDay(value) {
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return "";
    const opts = { month: "short", day: "numeric" };
    if (d.getFullYear() !== new Date().getFullYear()) opts.year = "numeric";
    return d.toLocaleDateString("en-US", opts);
  }

  // "3 entries · 5 photos · last added Dec 14". Entries waiting out their
  // undo window aren't counted; the empty state shows when none are left.
  function renderSummary() {
    const shown = state.entries.filter((e) => !pendingDeletes.has(e.id));
    const summary = document.getElementById("vault-summary");
    if (!shown.length) {
      summary.textContent = "";
      setEntriesState("empty");
      return;
    }
    setEntriesState(null);
    const ids = new Set(shown.map((e) => e.id));
    const photos = [...state.photos.values()].filter((p) => ids.has(p.entry_id)).length;
    const latest = shown.reduce((max, e) => (String(e.created_at) > String(max) ? e.created_at : max), "");
    const parts = [plural(shown.length, "entry", "entries")];
    if (photos) parts.push(plural(photos, "photo", "photos"));
    const day = shortDay(latest);
    if (day) parts.push(`last added ${day}`);
    summary.textContent = parts.join(" · ");
  }

  // null hides the box; "loading", "empty" and "error" each say what's going on.
  function setEntriesState(kind) {
    const box = document.getElementById("entries-state");
    const text = document.getElementById("entries-state-text");
    box.hidden = !kind;
    box.dataset.state = kind || "";
    document.getElementById("entries-retry-btn").hidden = kind !== "error";
    document.getElementById("entries-first-btn").hidden = kind !== "empty";
    text.textContent = {
      loading: "Unlocking your entries…",
      empty: "No entries yet. Anything you save appears here, newest first, and only you can read it.",
      error: "Your entries didn't load. They're still saved; this page couldn't reach them just now.",
    }[kind] || "";
  }

  // ---------- Delete with undo (P3-J3) ----------
  // The entry disappears at once but the request waits 30 seconds, held only
  // in this page's memory. Undo puts it back; locking, leaving the page or the
  // timer running out sends the delete. The server never hears about an undo.

  const UNDO_SECONDS = 30;
  const pendingDeletes = new Map();

  function updateUndoBar() {
    const bar = document.getElementById("undo-bar");
    if (pendingDeletes.size === 0) {
      bar.hidden = true;
      return;
    }
    const soonest = Math.min(...[...pendingDeletes.values()].map((p) => p.deadline));
    const left = Math.max(0, Math.ceil((soonest - Date.now()) / 1000));
    const n = pendingDeletes.size;
    document.getElementById("undo-text").textContent = `${n === 1 ? "Entry" : n + " entries"} deleted. Undo within ${left}s.`;
    bar.hidden = false;
  }

  async function sendDelete(id, keepalive = false) {
    const pending = pendingDeletes.get(id);
    if (!pending) return;
    pendingDeletes.delete(id);
    clearTimeout(pending.timer);
    try {
      await fetch(`/api/evidence/entries/${id}`, { method: "DELETE", credentials: "include", keepalive });
    } catch (e) {
      // Offline: the entry stays on the server and comes back at next unlock.
    }
    for (const p of photosFor(id)) {
      if (p.url) URL.revokeObjectURL(p.url);
      state.photos.delete(p.id);
    }
    state.entries = state.entries.filter((e) => e.id !== id);
    pending.card.remove();
    updateUndoBar();
    renderSummary();
  }

  function queueDelete(entry, card) {
    card.hidden = true;
    const deadline = Date.now() + UNDO_SECONDS * 1000;
    const timer = setTimeout(() => sendDelete(entry.id), UNDO_SECONDS * 1000);
    pendingDeletes.set(entry.id, { card, deadline, timer });
    updateUndoBar();
    renderSummary();
  }

  function undoDeletes() {
    for (const [id, pending] of pendingDeletes) {
      clearTimeout(pending.timer);
      pending.card.hidden = false;
      pendingDeletes.delete(id);
    }
    updateUndoBar();
    applySearch();
    renderSummary();
  }

  function flushPendingDeletes(keepalive = false) {
    for (const id of [...pendingDeletes.keys()]) sendDelete(id, keepalive);
  }

  document.getElementById("undo-btn").addEventListener("click", undoDeletes);
  setInterval(() => { if (pendingDeletes.size) updateUndoBar(); }, 1000);
  window.addEventListener("pagehide", () => flushPendingDeletes(true));

  async function reloadPhotos() {
    const gen = vaultGeneration;
    const keep = state.photos;
    state.photos = await loadPhotoList(gen);
    for (const [id, p] of state.photos) {
      const old = keep.get(id);
      if (old && old.url) Object.assign(p, { bytes: old.bytes, url: old.url });
    }
    for (const [id, old] of keep) if (!state.photos.has(id) && old.url) URL.revokeObjectURL(old.url);
    renderEntries();
  }

  // ---------- Search (client-side, over decrypted entries only) ----------

  function applySearch() {
    const query = document.getElementById("entry-search").value.trim().toLowerCase();
    const status = document.getElementById("search-status");
    let shown = 0;
    for (const card of document.querySelectorAll("#entries-list .entry-card")) {
      const entry = state.entries.find((e) => e.id === card.dataset.id);
      const haystack = entry
        ? [entry.title, entry.text, entry.entry_date, NotesExport.longDate(entry.entry_date), ...NotesPeople.namesFor(entry.people, state.people), ...photosFor(entry.id).map((p) => p.meta.name)].join(" ").toLowerCase()
        : "";
      const match = !query || haystack.includes(query);
      // An entry waiting out its undo window stays hidden whatever the search.
      card.hidden = !match || pendingDeletes.has(card.dataset.id);
      if (match) shown++;
    }
    status.textContent = query ? `Showing ${shown} of ${state.entries.length} entries.` : "";
  }

  async function enterUnlocked(pinLength) {
    setVaultEmpty(true);
    buildPlanForm();
    renderPeopleForm([]);
    renderComposerPeople([]);
    document.getElementById("short-pin-notice").hidden = pinLength >= EvidenceCrypto.PIN_MIN_LENGTH;
    showView("unlocked");
    scheduleAutoLock();
    await loadVault();
    if (cryptoKey) restoreHeldDraft();
  }

  // Never throws. A failure shows the error state with a retry button; the
  // key stays in place, so retrying doesn't need the PIN again.
  async function loadVault() {
    const gen = vaultGeneration;
    setEntriesState("loading");
    document.getElementById("entries-list").textContent = "";
    try {
      await loadProfile(gen);
      await loadPlan(gen);
      const photos = await loadPhotoList(gen);
      assertCurrent(gen);
      state.photos = photos;
      await loadEntries(gen);
    } catch (e) {
      if (e instanceof StaleLoad || e instanceof PinChanged || (e && e.message === "not authenticated")) return;
      setEntriesState("error");
    }
  }

  document.getElementById("entries-retry-btn").addEventListener("click", loadVault);

  // ---------- Export: print / PDF / text (P2-E3) ----------
  // Photos are downloaded (still encrypted) and decrypted first. After that,
  // building, printing, and saving the copy make no network requests at all.

  let exportModel = null;
  let exportAttestations = [];

  function closeExport() {
    document.getElementById("export-view").hidden = true;
    document.getElementById("vault-main").hidden = false;
    document.body.classList.remove("export-open");
    document.getElementById("export-doc").textContent = "";
    exportModel = null;
  }

  async function openExport() {
    const status = document.getElementById("export-status");
    const opener = document.getElementById("export-open-btn");
    opener.disabled = true;
    try {
      const photos = [...state.photos.values()].filter((p) => !p.url && !p.unreadable);
      for (let i = 0; i < photos.length; i++) {
        opener.textContent = `Preparing photos (${i + 1} of ${photos.length})…`;
        await loadPhoto(photos[i]).catch(() => {});
      }
      // Attestations and the key (P3-H1); both are harmless if the feature is off.
      let attestations = [];
      let attestationKey = null;
      try {
        attestations = await (await api("/api/evidence/attestations")).json();
        attestationKey = await (await api("/api/evidence/attestation-key")).json();
      } catch (e) {
        attestations = [];
      }
      exportAttestations = attestations;
      exportModel = NotesExport.buildModel({
        people: state.people,
        plan: state.plan,
        entries: state.entries.map((e) => ({
          ...e,
          involved: NotesPeople.namesFor(e.people, state.people),
          photos: photosFor(e.id).map((p) => ({ ...p.meta, id: p.id, created_at: p.created_at, size: p.size, url: p.url })),
        })),
        exportedAt: new Date(),
        attestations,
        attestationKey,
      });
      const verifiable = !!exportModel.attestationKey && attestations.length > 0;
      document.getElementById("export-verify-btn").hidden = !verifiable;
      document.getElementById("export-verify-hint").hidden = !verifiable;
      NotesExport.renderInto(document.getElementById("export-doc"), exportModel);
      document.getElementById("vault-main").hidden = true;
      document.getElementById("export-view").hidden = false;
      document.body.classList.add("export-open");
      status.textContent = "";
      document.getElementById("export-title").scrollIntoView({ block: "start" });
    } finally {
      opener.disabled = false;
      opener.textContent = "Print or save a copy";
    }
  }

  // Deriving the key takes 600,000 PBKDF2 rounds: a second or more on older
  // phones. Show that something is happening so it doesn't look frozen.
  function setBusy(form, busy, label) {
    const button = form.querySelector("button[type=submit]");
    if (busy) {
      button.dataset.label = button.dataset.label || button.textContent;
      button.textContent = label;
    } else if (button.dataset.label) {
      button.textContent = button.dataset.label;
    }
    button.disabled = busy;
    form.setAttribute("aria-busy", String(busy));
  }

  // ---------- Change PIN (P3-J2) ----------
  // Everything is decrypted with the current key and re-encrypted with the new
  // one here, in the browser. Photos are staged one request at a time under a
  // change id; the final request carries the rest and the server swaps all of
  // it in one transaction, or refuses and leaves the old key in place.

  const changePinStrength = document.getElementById("change-pin-strength");
  document.querySelector("#change-pin-form input[name=new_pin]").addEventListener("input", (event) => {
    const value = event.target.value;
    if (!value) {
      changePinStrength.textContent = "";
      delete changePinStrength.dataset.level;
      return;
    }
    const result = EvidenceCrypto.pinStrength(value);
    changePinStrength.textContent = result.message;
    changePinStrength.dataset.level = result.level;
  });

  document.getElementById("change-pin-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    const status = document.getElementById("change-pin-status");
    const current = form.current_pin.value;
    const next = form.new_pin.value;
    if (next !== form.new_pin_confirm.value) {
      status.textContent = "The new PINs don't match.";
      return;
    }
    if (next.length < EvidenceCrypto.PIN_MIN_LENGTH) {
      status.textContent = `The new PIN needs at least ${EvidenceCrypto.PIN_MIN_LENGTH} characters.`;
      return;
    }
    if (EvidenceCrypto.pinStrength(next).level === "weak") {
      status.textContent = "That new PIN is easy to guess. Try a few unrelated words.";
      return;
    }
    if (next === current) {
      status.textContent = "That's the same PIN.";
      return;
    }
    setBusy(form, true, "Checking…");
    rekeyInProgress = true;
    try {
      const saltData = await (await api("/api/evidence/salt")).json();
      const oldKey = await EvidenceCrypto.deriveKey(current, saltData.salt);
      if (!saltData.key_check || !(await EvidenceCrypto.keyMatchesCheck(oldKey, saltData.key_check))) {
        status.textContent = "That isn't your current PIN.";
        return;
      }
      const newSalt = EvidenceCrypto.generateSaltBase64();
      const newKey = await EvidenceCrypto.deriveKey(next, newSalt);
      const rekeyId = crypto.randomUUID();

      // Read everything fresh from the server, so nothing saved from another
      // device since this page loaded is left behind under the old key.
      status.textContent = "Reading your notes…";
      const [profile, plan, entries, photos] = await Promise.all([
        (await api("/api/evidence/case-profile")).json(),
        (await api("/api/evidence/safety-plan")).json(),
        (await api("/api/evidence/entries")).json(),
        (await api("/api/evidence/attachments")).json(),
      ]);

      // Every item must decrypt under the current key before anything is
      // sent; one unreadable item means stop, not "skip it".
      const body = { rekey_id: rekeyId, salt: newSalt, entries: [], attachments: [] };
      body.key_check = await EvidenceCrypto.makeKeyCheck(newKey);
      body.profile = profile ? await EvidenceCrypto.reencryptJSON(oldKey, newKey, profile) : null;
      body.plan = plan ? await EvidenceCrypto.reencryptJSON(oldKey, newKey, plan) : null;
      for (let i = 0; i < entries.length; i++) {
        setBusy(form, true, `Re-encrypting notes (${i + 1} of ${entries.length})…`);
        const blob = await EvidenceCrypto.reencryptJSON(oldKey, newKey, entries[i]);
        body.entries.push({ id: entries[i].id, ...blob });
      }
      for (let i = 0; i < photos.length; i++) {
        setBusy(form, true, `Re-encrypting photos (${i + 1} of ${photos.length})…`);
        const meta = await EvidenceCrypto.reencryptJSON(oldKey, newKey, { ciphertext: photos[i].meta_ciphertext, iv: photos[i].meta_iv });
        const data = await (await api(`/api/evidence/attachments/${photos[i].id}`)).json();
        const image = await EvidenceCrypto.reencryptBytes(oldKey, newKey, data);
        const staged = await api(`/api/evidence/attachments/${photos[i].id}/rekey`, {
          method: "POST",
          body: JSON.stringify({ rekey_id: rekeyId, ...image }),
        });
        if (!staged.ok) throw new Error("staging failed");
        body.attachments.push({ id: photos[i].id, meta_ciphertext: meta.ciphertext, meta_iv: meta.iv });
      }

      setBusy(form, true, "Saving…");
      const res = await api("/api/evidence/rekey", { method: "POST", body: JSON.stringify(body) });
      if (res.status === 409) {
        status.textContent = "Something changed while this ran, so nothing was changed. Try again.";
        return;
      }
      if (!res.ok) throw new Error("rekey failed");
      cryptoKey = newKey;
      vaultSalt = newSalt;
      form.reset();
      changePinStrength.textContent = "";
      document.getElementById("short-pin-notice").hidden = true;
      const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
      status.textContent = `Done. Your PIN is changed and everything (${plural(entries.length, "note")}, ${plural(photos.length, "photo")}) is saved under it. Write the new PIN down.`;
      scheduleAutoLock();
    } catch (e) {
      if (e instanceof PinChanged || (e && e.message === "not authenticated")) return;
      status.textContent = e && e.name === "OperationError"
        ? "One of your notes couldn't be read with the current PIN, so nothing was changed."
        : "Couldn't change the PIN right now. Nothing was changed.";
    } finally {
      rekeyInProgress = false;
      setBusy(form, false);
    }
  });

  const pinStrengthHint = document.getElementById("pin-strength");
  document.querySelector("#pin-setup-form input[name=pin]").addEventListener("input", (event) => {
    const value = event.target.value;
    if (!value) {
      pinStrengthHint.textContent = "";
      delete pinStrengthHint.dataset.level;
      return;
    }
    const result = EvidenceCrypto.pinStrength(value);
    pinStrengthHint.textContent = result.message;
    pinStrengthHint.dataset.level = result.level;
  });

  // Zero-knowledge encryption means the server can never confirm a PIN is
  // correct; the browser has to. Accounts set up with the current page have a
  // key-check (a constant encrypted under the PIN) and that alone decides.
  //
  // Older accounts don't. For those, try decrypting something already saved,
  // then store a key-check so it's never guessed again. If nothing is saved
  // there's nothing to test against, so ask for the PIN twice instead: letting
  // a single unverified PIN through is what split people's notes in two
  // (engineering review H3).
  let pendingConfirmPin = null;

  async function tryDecryptSavedData(key) {
    const profile = await (await api("/api/evidence/case-profile")).json();
    const entries = profile ? [] : await (await api("/api/evidence/entries")).json();
    const sample = profile || entries[0];
    if (!sample) return null;
    try {
      await EvidenceCrypto.decryptJSON(key, sample.ciphertext, sample.iv);
      return true;
    } catch (e) {
      return false;
    }
  }

  async function storeKeyCheck(key, salt) {
    const blob = await EvidenceCrypto.makeKeyCheck(key);
    const res = await api("/api/evidence/key-check", { method: "PUT", body: JSON.stringify(blob), vaultSalt: salt });
    if (res.ok) return true;
    if (res.status === 409) {
      // Another tab stored one first; it is now the authority.
      const data = await (await api("/api/evidence/salt")).json();
      return data.key_check ? EvidenceCrypto.keyMatchesCheck(key, data.key_check) : false;
    }
    throw new Error("could not store key check");
  }

  // Returns "ok", "wrong", "confirm" (legacy empty vault, ask again), or "mismatch".
  async function checkPin(pin, key, saltData) {
    if (saltData.key_check) {
      return (await EvidenceCrypto.keyMatchesCheck(key, saltData.key_check)) ? "ok" : "wrong";
    }

    const decrypted = await tryDecryptSavedData(key);
    if (decrypted === false) return "wrong";
    if (decrypted === true) {
      await storeKeyCheck(key, saltData.salt).catch(() => {}); // verified already; backfill is best-effort
      return "ok";
    }

    if (pendingConfirmPin === null) {
      pendingConfirmPin = pin;
      return "confirm";
    }
    const matches = pendingConfirmPin === pin;
    pendingConfirmPin = null;
    if (!matches) return "mismatch";
    return (await storeKeyCheck(key, saltData.salt)) ? "ok" : "wrong";
  }

  document.getElementById("pin-setup-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const status = document.getElementById("pin-setup-status");
    const form = event.target;
    if (form.pin.value !== form.pin_confirm.value) {
      status.textContent = "PINs do not match.";
      return;
    }
    if (form.pin.value.length < 12) {
      status.textContent = "PIN is too short.";
      return;
    }
    const salt = EvidenceCrypto.generateSaltBase64();
    status.textContent = "Setting up… this can take a few seconds.";
    setBusy(form, true, "Setting up…");
    const pinLength = form.pin.value.length;
    try {
      const key = await EvidenceCrypto.deriveKey(form.pin.value, salt);
      const key_check = await EvidenceCrypto.makeKeyCheck(key);
      const res = await api("/api/evidence/salt", {
        method: "PUT",
        body: JSON.stringify({ salt, key_check }),
      });
      if (res.status === 409) {
        // A PIN was already set (e.g. in another tab). Never write notes under
        // a salt the server didn't keep; send them to the unlock screen.
        form.reset();
        status.textContent = "";
        showView("pinUnlock");
        return;
      }
      if (!res.ok) throw new Error("salt not saved");
      cryptoKey = key;
      vaultSalt = salt;
      form.reset();
      pinStrengthHint.textContent = "";
      status.textContent = "";
      await enterUnlocked(pinLength);
    } catch (e) {
      status.textContent = "Unable to set up your PIN right now.";
    } finally {
      setBusy(form, false);
    }
  });

  document.getElementById("pin-unlock-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const status = document.getElementById("pin-unlock-status");
    const form = event.target;
    status.textContent = "Unlocking…";
    setBusy(form, true, "Unlocking…");
    try {
      const res = await api("/api/evidence/salt");
      const data = await res.json();
      if (!data.salt) {
        status.textContent = "No PIN set up yet.";
        return;
      }
      const pin = form.pin.value;
      const key = await EvidenceCrypto.deriveKey(pin, data.salt);
      const result = await checkPin(pin, key, data);
      form.reset();
      if (result === "confirm") {
        status.textContent = "Enter the same PIN once more to confirm it.";
        return;
      }
      if (result === "mismatch") {
        status.textContent = "Those didn't match. Enter your PIN again.";
        return;
      }
      if (result !== "ok") {
        status.textContent = "Incorrect PIN.";
        return;
      }
      cryptoKey = key;
      vaultSalt = data.salt;
      status.textContent = "";
      await enterUnlocked(pin.length);
    } catch (e) {
      cryptoKey = null;
      vaultSalt = null;
      if (e instanceof PinChanged) return; // the message is already showing
      status.textContent = "Unable to unlock right now.";
    } finally {
      setBusy(form, false);
    }
  });

  document.getElementById("profile-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const status = document.getElementById("profile-status");
    if (!readyForFirstSave(status)) return;
    const people = readPeopleForm();
    const profile = NotesPeople.write(people);
    const blob = await EvidenceCrypto.encryptJSON(cryptoKey, profile);
    try {
      const res = await api("/api/evidence/case-profile", { method: "PUT", body: JSON.stringify(blob) });
      if (!res.ok) throw new Error("not saved");
      state.profileRaw = profile;
      state.people = NotesPeople.read(profile);
      setVaultEmpty(false);
      renderPeopleForm(state.people);
      renderComposerPeople();
      renderEntries();
      status.textContent = "Saved.";
    } catch (e) {
      if (e instanceof PinChanged || (e && e.message === "not authenticated")) return;
      status.textContent = "Unable to save right now.";
    }
  });

  document.getElementById("plan-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const status = document.getElementById("plan-status");
    if (!readyForFirstSave(status)) return;
    const plan = readPlanForm();
    const blob = await EvidenceCrypto.encryptJSON(cryptoKey, plan);
    try {
      const res = await api("/api/evidence/safety-plan", { method: "PUT", body: JSON.stringify(blob) });
      if (!res.ok) throw new Error("not saved");
      state.plan = plan;
      setVaultEmpty(false);
      status.textContent = "Plan saved.";
    } catch (e) {
      status.textContent = "Unable to save your plan right now.";
    }
  });

  // ---------- Composer: write → when → photos → save privately ----------

  const composer = document.getElementById("composer");
  const entryForm = document.getElementById("entry-form");
  const newEntryBtn = document.getElementById("new-entry-btn");
  const entryStatus = document.getElementById("entry-status");

  // Today in this device's time zone (toISOString alone would give the UTC
  // day, which is tomorrow for someone writing late in the evening in the US).
  function localToday() {
    const d = new Date();
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 10);
  }

  function resetComposer() {
    entryForm.reset();
    entryForm.entry_date.value = localToday();
    renderComposerPeople([]);
    clearTray();
  }

  function openComposer() {
    if (composer.hidden) {
      if (!entryForm.text.value && !trayFiles.length) resetComposer();
      homeFirstSaveWarning();
      composer.hidden = false;
      newEntryBtn.setAttribute("aria-expanded", "true");
    }
    entryStatus.textContent = "";
    composer.scrollIntoView({ block: "start" });
    entryForm.text.focus({ preventScroll: true });
  }

  // Closing keeps a half-written draft (until the page locks) so an
  // accidental close doesn't lose it.
  function closeComposer() {
    composer.hidden = true;
    newEntryBtn.setAttribute("aria-expanded", "false");
  }

  newEntryBtn.addEventListener("click", () => (composer.hidden ? openComposer() : closeComposer()));
  document.getElementById("entries-first-btn").addEventListener("click", openComposer);
  document.getElementById("composer-cancel-btn").addEventListener("click", () => {
    closeComposer();
    newEntryBtn.focus();
  });

  // ---------- Photo tray ----------
  // Each pick adds to the tray instead of replacing the last one (a file
  // input on its own forgets the previous choice). Previews are off until
  // asked for, and their object URLs are revoked when hidden or cleared.

  const MAX_TRAY_PHOTOS = 20;
  let trayFiles = []; // [{ file, url }]
  let trayPreviews = false;
  const trayInput = entryForm.photos;
  const trayPreviewsBtn = document.getElementById("tray-previews-btn");

  function fileKey(f) {
    return `${f.name}|${f.size}|${f.lastModified}`;
  }

  function addToTray(files) {
    const have = new Set(trayFiles.map((t) => fileKey(t.file)));
    let skipped = 0;
    for (const file of files) {
      if (have.has(fileKey(file))) continue;
      if (trayFiles.length >= MAX_TRAY_PHOTOS) {
        skipped++;
        continue;
      }
      trayFiles.push({ file, url: "" });
      have.add(fileKey(file));
    }
    renderTray(skipped ? `Up to ${MAX_TRAY_PHOTOS} photos per save; ${plural(skipped, "photo was", "photos were")} left out. Save this entry, then add more to it.` : "");
  }

  function removeFromTray(file) {
    const item = trayFiles.find((t) => t.file === file);
    if (item && item.url) URL.revokeObjectURL(item.url);
    trayFiles = trayFiles.filter((t) => t.file !== file);
  }

  function revokeTrayPreviews() {
    for (const t of trayFiles) {
      if (t.url) URL.revokeObjectURL(t.url);
      t.url = "";
    }
  }

  function clearTray() {
    revokeTrayPreviews();
    trayFiles = [];
    trayPreviews = false;
    renderTray("");
  }

  function renderTray(message) {
    const list = document.getElementById("photo-tray");
    list.textContent = "";
    for (const t of trayFiles) {
      const li = document.createElement("li");
      li.className = "tray-item";
      if (trayPreviews) {
        if (!t.url) t.url = URL.createObjectURL(t.file);
        const img = document.createElement("img");
        img.className = "tray-thumb";
        img.src = t.url;
        img.alt = "";
        li.append(img);
      }
      const label = document.createElement("span");
      label.className = "tray-name";
      label.textContent = `${t.file.name || "photo"} · ${NotesExport.formatSize(t.file.size)}`;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "btn small";
      remove.textContent = "Remove";
      remove.setAttribute("aria-label", `Remove ${t.file.name || "photo"}`);
      remove.addEventListener("click", () => {
        removeFromTray(t.file);
        renderTray(`Removed ${t.file.name || "photo"}.`);
        (list.querySelector("button") || trayInput.closest("label")).focus();
      });
      li.append(label, remove);
      list.append(li);
    }
    trayPreviewsBtn.hidden = !trayFiles.length;
    trayPreviewsBtn.textContent = trayPreviews ? "Hide previews" : "Show previews";
    trayPreviewsBtn.setAttribute("aria-pressed", String(trayPreviews));
    const count = trayFiles.length ? `${plural(trayFiles.length, "photo", "photos")} ready to save.` : "";
    document.getElementById("tray-status").textContent = [message, count].filter(Boolean).join(" ");
  }

  trayInput.addEventListener("change", () => {
    const files = [...trayInput.files];
    trayInput.value = "";
    if (files.length) addToTray(files);
  });

  trayPreviewsBtn.addEventListener("click", () => {
    trayPreviews = !trayPreviews;
    if (!trayPreviews) revokeTrayPreviews();
    renderTray("");
  });

  // ---------- Save privately ----------

  // Only fields that are set go into the note, so a note without a title or
  // approximate date encrypts exactly as notes always have.
  function readEntryForm() {
    const note = { entry_date: entryForm.entry_date.value, text: entryForm.text.value };
    const title = entryForm.title.value.trim();
    if (title) note.title = title;
    if (entryForm.date_approx.checked) note.date_approx = true;
    const people = composerPeopleIds();
    if (people.length) note.people = people;
    return note;
  }

  function showSavedEntry(id) {
    const card = document.querySelector(`#entries-list .entry-card[data-id="${id}"]`);
    if (!card) return;
    for (const other of document.querySelectorAll("#entries-list .entry-card[open]")) other.open = false;
    card.hidden = false;
    card.open = true;
    card.scrollIntoView({ block: "center" });
    card.querySelector("summary").focus({ preventScroll: true });
  }

  entryForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const status = entryStatus;
    if (!readyForFirstSave(status)) return;
    const submit = entryForm.querySelector("button[type=submit]");
    submit.disabled = true;
    try {
      let cleaned = [];
      try {
        cleaned = await cleanAll(trayFiles.map((t) => t.file), status);
      } catch (e) {
        if (e.file) {
          removeFromTray(e.file);
          renderTray("");
          status.textContent = `${e.message} It was taken off the list. Nothing was saved yet; press Save privately again to save the rest.`;
        } else {
          status.textContent = `${e.message} Nothing was saved.`;
        }
        return;
      }
      status.textContent = "Saving…";
      let entryId;
      try {
        const blob = await EvidenceCrypto.encryptJSON(cryptoKey, readEntryForm());
        const res = await api("/api/evidence/entries", { method: "POST", body: JSON.stringify(blob) });
        if (!res.ok) throw new Error("not saved");
        entryId = (await res.json()).id;
      } catch (e) {
        if (e instanceof PinChanged || (e && e.message === "not authenticated")) return;
        status.textContent = "Unable to save this entry right now. Nothing was saved, and what you wrote is still here.";
        return;
      }
      setVaultEmpty(false);
      // The text is saved now. If the PIN changes while the photos upload,
      // holding the draft would bring back text that's already saved.
      entryTextSaved = true;
      const failed = cleaned.length ? await uploadPhotos(entryId, cleaned, status) : 0;
      entryTextSaved = false;
      resetComposer();
      closeComposer();
      try {
        await reloadPhotos();
        await loadEntries(vaultGeneration);
      } catch (e) {
        if (e instanceof StaleLoad) return;
        setEntriesState("error");
      }
      showSavedEntry(entryId);
      const with_ = cleaned.length - failed ? ` with ${plural(cleaned.length - failed, "photo", "photos")}` : "";
      status.textContent = failed
        ? `Saved${with_}, but ${plural(failed, "photo", "photos")} couldn't be saved. Open the entry and use Add photos to try again. Only you can read this.`
        : `Saved${with_}. Only you can read this.`;
    } catch (e) {
      status.textContent = "Something went wrong while saving. Check your entries below before trying again.";
    } finally {
      submit.disabled = false;
    }
  });

  document.getElementById("entry-search").addEventListener("input", applySearch);
  document.getElementById("lock-now-btn").addEventListener("click", lockNow);
  document.getElementById("export-open-btn").addEventListener("click", openExport);
  document.getElementById("export-close-btn").addEventListener("click", closeExport);
  document.getElementById("export-print-btn").addEventListener("click", () => window.print());
  document.getElementById("export-verify-btn").addEventListener("click", async () => {
    if (!exportModel || !exportModel.attestationKey) return;
    const status = document.getElementById("export-status");
    status.textContent = "Preparing the verification file…";
    try {
      // Ciphertext is re-read from the server so the file carries exactly
      // what was attested; the plaintext comes from this export.
      const [saltData, rawEntries, rawPhotos, rawProfile, rawPlan] = await Promise.all([
        (await api("/api/evidence/salt")).json(),
        (await api("/api/evidence/entries")).json(),
        (await api("/api/evidence/attachments")).json(),
        (await api("/api/evidence/case-profile")).json(),
        (await api("/api/evidence/safety-plan")).json(),
      ]);
      const rowsFor = (kind, id) => exportAttestations.filter((r) => r.kind === kind && r.item_id === id);
      const items = [];
      for (const e of rawEntries) {
        const shown = state.entries.find((x) => x.id === e.id);
        items.push({ kind: "entry", id: e.id, ciphertext: e.ciphertext, iv: e.iv,
          plaintext: shown && !shown.unreadable ? shown.plain : null,
          attestations: rowsFor("entry", e.id) });
      }
      for (const p of rawPhotos) {
        const data = await (await api(`/api/evidence/attachments/${p.id}`)).json();
        const known = state.photos.get(p.id);
        items.push({ kind: "attachment", id: p.id, ciphertext: data.ciphertext, iv: data.iv,
          plaintext: known && known.meta && !known.unreadable ? { name: known.meta.name, taken: known.meta.taken || null, width: known.meta.width, height: known.meta.height } : null,
          attestations: rowsFor("attachment", p.id) });
      }
      if (rawProfile) {
        const rows = exportAttestations.filter((r) => r.kind === "profile");
        items.push({ kind: "profile", id: rows.length ? rows[0].item_id : null, ciphertext: rawProfile.ciphertext, iv: rawProfile.iv, plaintext: state.profileRaw, attestations: rows });
      }
      if (rawPlan) {
        const rows = exportAttestations.filter((r) => r.kind === "plan");
        items.push({ kind: "plan", id: rows.length ? rows[0].item_id : null, ciphertext: rawPlan.ciphertext, iv: rawPlan.iv, plaintext: state.plan, attestations: rows });
      }
      const file = NotesExport.buildVerificationFile({ exportedAt: exportModel.exportedAt, attestationKey: exportModel.attestationKey, salt: saltData.salt, items });
      const day = new Date().toISOString().slice(0, 10);
      saveFile(`notes-verification-${day}.json`, new Blob([JSON.stringify(file, null, 1)], { type: "application/json" }));
      status.textContent = "Verification file saved to your downloads. It contains your encrypted notes and the text of this export; treat it like the PDF.";
    } catch (e) {
      status.textContent = "Couldn't prepare the verification file right now.";
    }
  });

  document.getElementById("export-text-btn").addEventListener("click", () => {
    if (!exportModel) return;
    const day = new Date().toISOString().slice(0, 10);
    saveFile(`notes-${day}.txt`, new Blob([NotesExport.toText(exportModel)], { type: "text/plain;charset=utf-8" }));
    document.getElementById("export-status").textContent = "Text file saved to your downloads. It is not encrypted.";
  });

  async function init() {
    try {
      await api("/api/auth/me");
    } catch (e) {
      return;
    }
    const res = await api("/api/evidence/salt");
    const data = await res.json();
    showView(data.salt ? "pinUnlock" : "pinSetup");
  }

  init();
})();
