(function () {
  "use strict";

  const signedOutView = document.getElementById("signed-out-view");
  const signedInView = document.getElementById("signed-in-view");

  async function api(path, options = {}) {
    const res = await fetch(path, {
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      ...options,
    });
    if (res.status === 401) {
      signedOutView.hidden = false;
      signedInView.hidden = true;
      throw new Error("not authenticated");
    }
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(detailText(body.detail) || "Request failed.");
    }
    return res.json();
  }

  // FastAPI sends a string for our own errors and a list for field
  // validation ("Value error, Use letters..."); show a sentence either way.
  function detailText(detail) {
    if (typeof detail === "string") return detail;
    if (Array.isArray(detail) && detail[0] && typeof detail[0].msg === "string") {
      return detail[0].msg.replace(/^Value error, /, "");
    }
    return "";
  }

  function fmtDate(iso) {
    if (!iso) return "unknown";
    return new Date(iso).toLocaleString();
  }

  let alertsSent = 0;

  // ---------- Schedule durations: any whole number of hours or days ----------

  const D = window.CheckinDuration;

  function setDuration(form, kind, hours) {
    const { value, unit } = D.fromHours(hours);
    form[`${kind}_value`].value = String(value);
    form[`${kind}_unit`].value = unit;
    syncLimits(form, kind);
    syncUnitWords(form, kind);
  }

  // The number box's max follows the unit, so the browser's own stepper
  // and hints stay inside what the server accepts.
  function syncLimits(form, kind) {
    const { min, max } = D.LIMITS[kind];
    const days = form[`${kind}_unit`].value === "days";
    const input = form[`${kind}_value`];
    input.min = String(days ? Math.max(min === 0 ? 0 : 1, Math.ceil(min / 24)) : min);
    input.max = String(days ? Math.floor(max / 24) : max);
  }

  // "1 day", "1 hour": the unit choices follow the number.
  function syncUnitWords(form, kind) {
    const value = form[`${kind}_value`].value.trim();
    for (const option of form[`${kind}_unit`].options) option.textContent = D.unitWord(value, option.value);
  }

  function readDuration(form, kind) {
    return D.toHours(form[`${kind}_value`].value, form[`${kind}_unit`].value, kind);
  }

  // "Check in at least every 8 hours. If you miss one, your trusted contacts
  // are alerted 2 hours later." Says nothing until both make sense.
  function renderSummary(form) {
    const interval = readDuration(form, "interval");
    const grace = readDuration(form, "grace");
    const summary = document.getElementById("schedule-summary");
    if (interval === null || grace === null) {
      summary.textContent = "";
      return;
    }
    const when = grace === 0 ? "as soon as it's missed" : `${D.phrase(grace)} after it was due`;
    let text = `You'd check in at least every ${D.phrase(interval)}. If you miss one, your trusted contacts are alerted ${when}.`;
    if (interval < 12) text += " A schedule this short means checking in overnight too.";
    summary.textContent = text;
  }

  (() => {
    const form = document.getElementById("schedule-form");
    for (const kind of ["interval", "grace"]) {
      form[`${kind}_unit`].addEventListener("change", () => { syncLimits(form, kind); renderSummary(form); });
      form[`${kind}_value`].addEventListener("input", () => { syncUnitWords(form, kind); renderSummary(form); });
    }
    renderSummary(form);
  })();

  async function loadSchedule() {
    const schedule = await api("/api/checkin/schedule");
    const form = document.getElementById("schedule-form");
    setDuration(form, "interval", schedule.interval_hours);
    setDuration(form, "grace", schedule.grace_hours);
    renderSummary(form);
    form.active.checked = schedule.active;

    alertsSent = schedule.alerts_sent || 0;
    renderContactNote(schedule);
    const card = document.getElementById("checkin-now-card");
    const deadlineText = document.getElementById("deadline-text");
    if (schedule.active) {
      card.hidden = false;
      if (alertsSent > 0) {
        const acked = schedule.acknowledged_by || 0;
        const onIt = acked === 0 ? "" : acked === 1 ? " One of them has said they're on it." : ` ${acked} of them have said they're on it.`;
        deadlineText.textContent =
          (alertsSent === 1
            ? "Your trusted contacts have been sent an alert."
            : `Your trusted contacts have been sent ${alertsSent} alerts.`) +
          onIt + " Check in to stop the alerts; they'll be told you checked in.";
      } else if (schedule.overdue) {
        deadlineText.textContent = "You're overdue. If you don't check in, your trusted contacts will be alerted soon.";
      } else {
        deadlineText.textContent = `Next check-in due by ${fmtDate(schedule.next_deadline_at)}.`;
      }
    } else {
      card.hidden = true;
    }
  }

  // The survivor's message to contacts (P3-I2). Readable by the server at
  // alert time, and the card says so.
  // The name a contact sees is encrypted with the same server key as the
  // message to contacts, so both are available or neither is.
  let knownAsAvailable = false;

  function renderContactNote(schedule) {
    knownAsAvailable = Boolean(schedule.contact_note_available);
    document.getElementById("known-as-field").hidden = !knownAsAvailable;
    const form = document.getElementById("contact-note-form");
    const off = !schedule.contact_note_available;
    document.getElementById("contact-note-off").hidden = !off;
    form.note.disabled = off;
    form.querySelector("button[type=submit]").disabled = off;
    if (document.activeElement !== form.note) form.note.value = schedule.contact_note || "";
    document.getElementById("contact-note-clear").hidden = !schedule.contact_note;
  }

  async function saveContactNote(note) {
    const status = document.getElementById("contact-note-status");
    status.textContent = "Saving…";
    try {
      const res = await fetch("/api/checkin/schedule/contact-note", {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "not saved");
      const schedule = await res.json();
      renderContactNote(schedule);
      status.textContent = note.trim() ? "Saved. Your contacts will see it only if an alert goes out." : "Message removed.";
    } catch (e) {
      status.textContent = e.message || "Couldn't save right now.";
    }
  }

  document.getElementById("contact-note-form").addEventListener("submit", (event) => {
    event.preventDefault();
    saveContactNote(event.target.note.value);
  });
  document.getElementById("contact-note-clear").addEventListener("click", () => saveContactNote(""));

  function contactCard(contact) {
    const card = document.createElement("article");
    card.className = "card";

    const title = document.createElement("h3");
    title.textContent = contact.nickname;
    card.appendChild(title);

    const email = document.createElement("p");
    email.textContent = contact.contact_email;
    card.appendChild(email);

    if (knownAsAvailable) card.appendChild(knownAsBlock(contact));

    const devices = contact.subscribed_devices === 1 ? "1 device" : `${contact.subscribed_devices} devices`;
    const statusLabels = {
      pending: "Invited — waiting on them",
      accepted: `Accepted · email, plus push on ${devices}`,
      declined: "Declined",
      revoked: "They stopped these alerts. You can invite them again; nothing reaches them unless they accept.",
    };
    const statusP = document.createElement("p");
    statusP.className = "status";
    statusP.textContent = statusLabels[contact.status] || contact.status;
    card.appendChild(statusP);

    if (contact.status === "accepted" && contact.subscribed_devices > 0) {
      const pushP = document.createElement("p");
      pushP.textContent = contact.push_last_confirmed_at
        ? `Push last accepted for delivery: ${fmtDate(contact.push_last_confirmed_at)}. (Accepted by the push service, which isn't proof they saw it.)`
        : "No push has been sent to them yet.";
      card.appendChild(pushP);
    }

    if (contact.push_lost_at) {
      const warn = document.createElement("p");
      warn.className = "notice";
      warn.textContent =
        `Push notifications stopped working on their device (noticed ${fmtDate(contact.push_lost_at)}). ` +
        "They'll still get alerts by email. To get push back, they can open their invite link again on that device and turn notifications on.";
      card.appendChild(warn);
    }

    const actions = document.createElement("div");
    actions.className = "actions";

    const actionStatus = document.createElement("p");
    actionStatus.className = "status";
    actionStatus.setAttribute("aria-live", "polite");

    if (["pending", "declined", "revoked"].includes(contact.status)) {
      const resendBtn = document.createElement("button");
      resendBtn.type = "button";
      resendBtn.className = "btn";
      resendBtn.textContent = contact.status === "revoked" ? "Invite again" : "Resend invite";
      resendBtn.addEventListener("click", async () => {
        resendBtn.disabled = true;
        actionStatus.textContent = "Sending invite...";
        try {
          await api(`/api/checkin/contacts/${contact.id}/resend`, { method: "POST" });
          await loadContacts();
        } catch (e) {
          resendBtn.disabled = false;
          actionStatus.textContent = e.message || "Unable to send the invite right now.";
        }
      });
      actions.appendChild(resendBtn);
    }

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "btn danger";
    removeBtn.textContent = "Remove";
    removeBtn.addEventListener("click", async () => {
      await api(`/api/checkin/contacts/${contact.id}`, { method: "DELETE" });
      await loadContacts();
    });
    actions.appendChild(removeBtn);

    card.appendChild(actions);
    card.appendChild(actionStatus);
    return card;
  }

  // "Their emails call you: Sam", with a small form to change it.
  function knownAsBlock(contact) {
    const block = document.createElement("div");
    block.className = "known-as";

    const line = document.createElement("p");
    const label = document.createElement("span");
    label.className = "known-as-label";
    label.textContent = "Their emails call you: ";
    const value = document.createElement("strong");
    value.textContent = contact.known_as || "your username";
    line.append(label, value);

    const changeBtn = document.createElement("button");
    changeBtn.type = "button";
    changeBtn.className = "btn small";
    changeBtn.textContent = contact.known_as ? "Change name" : "Use a name they know";
    changeBtn.setAttribute("aria-expanded", "false");

    const form = document.createElement("form");
    form.className = "known-as-form";
    form.hidden = true;
    const inputLabel = document.createElement("label");
    inputLabel.textContent = `Your name, as ${contact.nickname} knows you`;
    const input = document.createElement("input");
    input.type = "text";
    input.name = "known_as";
    input.maxLength = 60;
    input.autocomplete = "off";
    input.value = contact.known_as || "";
    inputLabel.appendChild(input);
    const hint = document.createElement("p");
    hint.className = "hint";
    hint.textContent = "Leave it blank to go back to your username. It's used from their next email on.";
    const formActions = document.createElement("div");
    formActions.className = "actions";
    const saveBtn = document.createElement("button");
    saveBtn.type = "submit";
    saveBtn.className = "btn small primary";
    saveBtn.textContent = "Save name";
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "btn small";
    cancelBtn.textContent = "Cancel";
    formActions.append(saveBtn, cancelBtn);
    const formStatus = document.createElement("p");
    formStatus.className = "status";
    formStatus.setAttribute("aria-live", "polite");
    form.append(inputLabel, hint, formActions, formStatus);

    function setOpen(open) {
      form.hidden = !open;
      changeBtn.hidden = open;
      changeBtn.setAttribute("aria-expanded", String(open));
      if (open) input.focus();
      else changeBtn.focus();
    }
    changeBtn.addEventListener("click", () => setOpen(true));
    cancelBtn.addEventListener("click", () => {
      input.value = contact.known_as || "";
      formStatus.textContent = "";
      setOpen(false);
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      saveBtn.disabled = true;
      formStatus.textContent = "Saving…";
      try {
        await api(`/api/checkin/contacts/${contact.id}/known-as`, {
          method: "PUT",
          body: JSON.stringify({ known_as: input.value }),
        });
        await loadContacts();
      } catch (e) {
        saveBtn.disabled = false;
        formStatus.textContent = e.message || "Couldn't save the name right now.";
      }
    });

    block.append(line, changeBtn, form);
    return block;
  }

  async function loadContacts() {
    const contacts = await api("/api/checkin/contacts");
    const list = document.getElementById("contacts-list");
    list.textContent = "";
    if (contacts.length === 0) {
      const empty = document.createElement("p");
      empty.className = "status";
      empty.textContent = "No trusted contacts yet.";
      list.appendChild(empty);
      return;
    }
    contacts.forEach((c) => list.appendChild(contactCard(c)));
  }

  document.getElementById("schedule-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const status = document.getElementById("schedule-status");
    const form = event.target;
    const interval_hours = readDuration(form, "interval");
    const grace_hours = readDuration(form, "grace");
    if (interval_hours === null) {
      status.textContent = `Check-in time needs to be a whole number, from ${D.range("interval")}.`;
      form.interval_value.focus();
      return;
    }
    if (grace_hours === null) {
      status.textContent = `Extra time needs to be a whole number, from ${D.range("grace")}.`;
      form.grace_value.focus();
      return;
    }
    status.textContent = "Saving...";
    try {
      await api("/api/checkin/schedule", {
        method: "PUT",
        body: JSON.stringify({ active: form.active.checked, interval_hours, grace_hours }),
      });
      status.textContent = "Saved.";
      await loadSchedule();
      await loadHistory();
    } catch (e) {
      status.textContent = "Unable to save right now.";
    }
  });

  document.getElementById("checkin-now-btn").addEventListener("click", async () => {
    const status = document.getElementById("checkin-status");
    status.textContent = "Checking in...";
    try {
      const hadAlerts = alertsSent > 0;
      await api("/api/checkin/schedule/checkin", { method: "POST" });
      status.textContent = hadAlerts
        ? "Checked in. The contacts who were alerted are being told the alerts have stopped."
        : "Checked in.";
      await loadSchedule();
      await loadHistory();
    } catch (e) {
      status.textContent = "Unable to check in right now.";
    }
  });

  document.getElementById("add-contact-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const status = document.getElementById("add-contact-status");
    status.textContent = "Sending invite...";
    const form = event.target;
    try {
      await api("/api/checkin/contacts", {
        method: "POST",
        body: JSON.stringify({
          nickname: form.nickname.value,
          contact_email: form.contact_email.value,
          ...(knownAsAvailable && form.known_as.value.trim() ? { known_as: form.known_as.value } : {}),
        }),
      });
      form.reset();
      status.textContent = "Invite sent.";
      await loadContacts();
    } catch (e) {
      status.textContent = e.message || "Unable to send invite right now.";
    }
  });

  function historyLine(entry) {
    const when = fmtDate(entry.created_at);
    const people = entry.contacts_notified === 1 ? "1 contact" : `${entry.contacts_notified} contacts`;
    const channels = `${entry.emails_sent} email${entry.emails_sent === 1 ? "" : "s"}, ${entry.pushes_sent} push${entry.pushes_sent === 1 ? "" : "es"} sent` +
      (entry.pushes_failed ? `, ${entry.pushes_failed} push${entry.pushes_failed === 1 ? "" : "es"} failed` : "");
    if (entry.kind === "alert") {
      const label = entry.alert_number > 1 ? `Alert ${entry.alert_number}` : "Alert";
      return `${when}: ${label} sent to ${people} (${channels}).`;
    }
    if (entry.kind === "reminder") {
      return `${when}: Phone reminder sent to ${people} with notifications on (${entry.pushes_sent} push${entry.pushes_sent === 1 ? "" : "es"} sent${entry.pushes_failed ? `, ${entry.pushes_failed} failed` : ""}; no email).`;
    }
    if (entry.kind === "turned_off") {
      return `${when}: You turned check-ins off; ${people} told the alerts stopped (${channels}).`;
    }
    return `${when}: You checked in; ${people} told the alerts stopped (${channels}).`;
  }

  async function loadHistory() {
    const entries = await api("/api/checkin/alerts");
    const list = document.getElementById("alert-history");
    list.textContent = "";
    entries.forEach((entry) => {
      const li = document.createElement("li");
      li.textContent = historyLine(entry);
      list.appendChild(li);
    });
    document.getElementById("alert-history-empty").hidden = entries.length > 0;
    document.getElementById("alert-history-actions").hidden = entries.length === 0;
  }

  document.getElementById("clear-history-btn").addEventListener("click", async () => {
    const status = document.getElementById("alert-history-status");
    try {
      await api("/api/checkin/alerts", { method: "DELETE" });
      status.textContent = "History cleared.";
      await loadHistory();
    } catch (e) {
      status.textContent = "Unable to clear history right now.";
    }
  });

  async function init() {
    try {
      await api("/api/auth/me");
    } catch (e) {
      return;
    }
    signedOutView.hidden = true;
    signedInView.hidden = false;
    await loadSchedule();
    await loadContacts();
    await loadHistory();
  }

  init();
})();
