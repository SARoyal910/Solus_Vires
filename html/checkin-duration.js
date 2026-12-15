// Check-in schedule durations: a whole number of hours or days on the page,
// whole hours on the server (backend/app/schemas/checkin.py). Pure
// functions, no DOM, so they can be tested on their own
// (tests/web/checkin-duration.test.mjs).
(() => {
  // The server's limits, in hours.
  const LIMITS = {
    interval: { min: 1, max: 336 }, // 1 hour to 14 days
    grace: { min: 0, max: 168 }, // none to 7 days
  };

  // What the person typed -> whole hours, or null if it isn't a whole number
  // inside the limits. "1.5" is refused rather than rounded: rounding would
  // save a schedule the person didn't choose.
  function toHours(value, unit, kind) {
    const text = String(value).trim();
    if (!/^\d+$/.test(text)) return null;
    const hours = Number(text) * (unit === "days" ? 24 : 1);
    const { min, max } = LIMITS[kind];
    return hours >= min && hours <= max ? hours : null;
  }

  // Whole hours from the server -> how to show them: whole days from two days
  // up, otherwise hours ("24 hours", the way people say it, not "1 day").
  function fromHours(hours) {
    const n = Number(hours) || 0;
    return n >= 48 && n % 24 === 0 ? { value: n / 24, unit: "days" } : { value: n, unit: "hours" };
  }

  function unitWord(value, unit) {
    return Number(value) === 1 ? unit.slice(0, -1) : unit;
  }

  function phrase(hours) {
    const { value, unit } = fromHours(hours);
    return `${value} ${unitWord(value, unit)}`;
  }

  // The limits as the person would say them, for an error message.
  function range(kind) {
    const { min, max } = LIMITS[kind];
    return `${min === 0 ? "0 hours" : phrase(min)} to ${phrase(max)}`;
  }

  window.CheckinDuration = { LIMITS, toHours, fromHours, phrase, range, unitWord };
})();
