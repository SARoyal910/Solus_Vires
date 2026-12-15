(function () {
  "use strict";

  function urlBase64ToUint8Array(base64String) {
    const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
    const rawData = atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; ++i) {
      outputArray[i] = rawData.charCodeAt(i);
    }
    return outputArray;
  }

  const params = new URLSearchParams(window.location.search);
  const token = params.get("token") || "";

  const states = {
    loading: document.getElementById("loading-state"),
    invalid: document.getElementById("invalid-state"),
    invite: document.getElementById("invite-state"),
    accepted: document.getElementById("accepted-state"),
    declined: document.getElementById("declined-state"),
    revoked: document.getElementById("revoked-state"),
  };

  function showState(name) {
    for (const key in states) states[key].hidden = key !== name;
  }

  function isIOS() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
  }

  function isStandalone() {
    return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  }

  async function api(path, options = {}) {
    const res = await fetch(path, {
      headers: { "Content-Type": "application/json" },
      ...options,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.detail || "Request failed.");
    }
    return res.json();
  }

  async function loadInvite() {
    if (!token) {
      // No link at all: this is the "get your link again" page.
      document.getElementById("invalid-head").hidden = true;
      document.getElementById("no-link-head").hidden = false;
      showState("invalid");
      return;
    }
    try {
      const info = await api(`/api/checkin/invite/${encodeURIComponent(token)}`);
      render(info);
    } catch (e) {
      showState("invalid");
    }
  }

  function render(info) {
    if (info.status === "pending") {
      document.getElementById("username-pending").textContent = info.survivor_name;
      showState("invite");
    } else if (info.status === "accepted") {
      document.getElementById("username-accepted").textContent = info.survivor_name;
      document.getElementById("username-stop").textContent = info.survivor_name;
      document.getElementById("already-subscribed-note").hidden = info.subscribed_devices === 0;
      document.getElementById("ios-note").hidden = !(isIOS() && !isStandalone());
      renderAlert(info);
      showState("accepted");
    } else if (info.status === "declined") {
      document.getElementById("username-declined").textContent = info.survivor_name;
      showState("declined");
    } else if (info.status === "revoked") {
      document.getElementById("username-revoked").textContent = info.survivor_name;
      showState("revoked");
    } else {
      showState("invalid");
    }
  }

  // The alert the contact is being asked to act on (P3-I1), if there is one.
  function renderAlert(info) {
    const box = document.getElementById("alert-now");
    const alert = info.alert;
    if (!alert) {
      box.hidden = true;
      return;
    }
    for (const el of box.querySelectorAll(".alert-username")) el.textContent = info.survivor_name;
    const hours = alert.hours_overdue;
    const overdue = hours < 1 ? "less than an hour" : hours === 1 ? "about an hour" : `about ${hours} hours`;
    const nth = alert.alert_number === 1 ? "This is the first alert." : `This is alert number ${alert.alert_number}.`;
    document.getElementById("alert-now-summary").textContent =
      `${info.survivor_name} is ${overdue} past their check-in time. ${nth} It repeats every ${alert.repeat_hours} hours until they check in.`;
    const noteBlock = document.getElementById("alert-note-block");
    noteBlock.hidden = !alert.note;
    document.getElementById("alert-note").textContent = alert.note || "";
    const ackState = document.getElementById("alert-ack-state");
    ackState.textContent = alert.acknowledged_by === 0
      ? "Nobody has said they're on it yet."
      : alert.acknowledged_by === 1
        ? "One contact has said they're on it."
        : `${alert.acknowledged_by} contacts have said they're on it.`;
    box.hidden = false;
  }

  document.getElementById("ack-btn")?.addEventListener("click", async () => {
    const status = document.getElementById("ack-status");
    const button = document.getElementById("ack-btn");
    status.textContent = "Letting the other contacts know...";
    button.disabled = true;
    try {
      await api(`/api/checkin/invite/${encodeURIComponent(token)}/ack`, { method: "POST" });
      status.textContent = "Thank you. The other contacts can now see that someone is on it.";
      await loadInvite();
    } catch (e) {
      status.textContent = e.message || "Something went wrong. Try again.";
      button.disabled = false;
    }
  });

  document.getElementById("accept-btn")?.addEventListener("click", async () => {
    const status = document.getElementById("respond-status");
    status.textContent = "Accepting...";
    try {
      await api(`/api/checkin/invite/${encodeURIComponent(token)}/accept`, { method: "POST" });
      await loadInvite();
    } catch (e) {
      status.textContent = "Something went wrong. Try again.";
    }
  });

  document.getElementById("decline-btn")?.addEventListener("click", async () => {
    const status = document.getElementById("respond-status");
    status.textContent = "Declining...";
    try {
      await api(`/api/checkin/invite/${encodeURIComponent(token)}/decline`, { method: "POST" });
      await loadInvite();
    } catch (e) {
      status.textContent = "Something went wrong. Try again.";
    }
  });

  document.getElementById("reaccept-btn")?.addEventListener("click", async () => {
    try {
      await api(`/api/checkin/invite/${encodeURIComponent(token)}/accept`, { method: "POST" });
      await loadInvite();
    } catch (e) {
      // stay on current view; nothing user-actionable to show here
    }
  });

  // Stopping asks once more first: one stray tap shouldn't remove a contact.
  const stopBtn = document.getElementById("stop-btn");
  const stopConfirm = document.getElementById("stop-confirm");
  const stopStatus = document.getElementById("stop-status");
  function setStopConfirm(open) {
    stopConfirm.hidden = !open;
    stopBtn.hidden = open;
    stopBtn.setAttribute("aria-expanded", String(open));
    (open ? document.getElementById("stop-no-btn") : stopBtn).focus();
  }
  stopBtn?.addEventListener("click", () => {
    stopStatus.textContent = "";
    setStopConfirm(true);
  });
  document.getElementById("stop-no-btn")?.addEventListener("click", () => setStopConfirm(false));
  document.getElementById("stop-yes-btn")?.addEventListener("click", async () => {
    const yes = document.getElementById("stop-yes-btn");
    yes.disabled = true;
    stopStatus.textContent = "Stopping…";
    try {
      await api(`/api/checkin/invite/${encodeURIComponent(token)}/stop`, { method: "POST" });
      await loadInvite();
    } catch (e) {
      yes.disabled = false;
      stopStatus.textContent = "That didn't go through, so you're still a contact. Check your connection and try again.";
    }
  });

  document.getElementById("lost-link-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    const status = document.getElementById("lost-link-status");
    const button = form.querySelector("button[type=submit]");
    const email = form.email.value.trim();
    if (!email || !form.email.checkValidity()) {
      status.textContent = "That doesn't look like an email address. Check it and try again.";
      form.email.focus();
      return;
    }
    button.disabled = true;
    status.textContent = "Sending…";
    try {
      const res = await fetch("/api/checkin/contact-links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      if (res.status === 429) {
        status.textContent = "That's been asked a few times from here. Please try again in an hour.";
      } else if (res.status === 422) {
        status.textContent = "That doesn't look like an email address. Check it and try again.";
      } else if (!res.ok) {
        status.textContent = "Something went wrong on our side. Please try again in a few minutes.";
      } else {
        // The same reply either way, so this can't be used to check who is a contact.
        status.textContent = "If that address is a check-in contact, its links are on the way. It can take a few minutes, so check spam too. You can ask again in an hour.";
        form.reset();
      }
    } catch (e) {
      status.textContent = "We couldn't reach the site. Check your connection and try again.";
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById("enable-push-btn")?.addEventListener("click", async () => {
    const status = document.getElementById("push-status");

    if (isIOS() && !isStandalone()) {
      status.textContent = "Add this page to your Home Screen first, then open it from there.";
      return;
    }

    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
      status.textContent = "Push notifications aren't supported in this browser. Email alerts will still work.";
      return;
    }

    status.textContent = "Requesting permission...";
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        status.textContent = "Permission not granted. Email alerts will still work.";
        return;
      }

      const { public_key } = await api("/api/checkin/vapid-public-key");
      if (!public_key) {
        status.textContent = "Push isn't configured on this server yet. Email alerts will still work.";
        return;
      }

      const registration = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;

      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(public_key),
      });

      await api(`/api/checkin/invite/${encodeURIComponent(token)}/subscribe`, {
        method: "POST",
        body: JSON.stringify({
          endpoint: subscription.endpoint,
          keys: {
            p256dh: arrayBufferToBase64Url(subscription.getKey("p256dh")),
            auth: arrayBufferToBase64Url(subscription.getKey("auth")),
          },
        }),
      });

      status.textContent = "Push notifications enabled on this device.";
    } catch (e) {
      status.textContent = "Couldn't enable push notifications right now. Email alerts will still work.";
    }
  });

  function arrayBufferToBase64Url(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  loadInvite();
})();
