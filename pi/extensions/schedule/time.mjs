export function when(value, zone, now = Date.now()) {
  const delay = /^(?:in )?(\d+)\s*(?:m|min|minutes?)$/i.exec(value);
  if (delay && Number(delay[1]) > 0) return Math.ceil(now / 60000 + Number(delay[1])) * 60000;

  const local = new Intl.DateTimeFormat("sv-SE", {
    timeZone: zone,
    dateStyle: "short",
    timeStyle: "short",
    hourCycle: "h23",
  });
  const match = /^(?:(today|tomorrow|\d{4}-\d\d-\d\d)[ T])?(\d\d?:\d\d)(Z|[+-]\d\d:\d\d)?$/i.exec(value);
  if (!match) throw new Error("Use YYYY-MM-DD HH:mm, tomorrow HH:mm or in N minutes.");
  const [, day, time, offset] = match;
  const today = local.format(now).slice(0, 10);
  const tomorrow = new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10);
  const date = !day || /^today$/i.test(day) ? today : /^tomorrow$/i.test(day) ? tomorrow : day;
  const target = `${date} ${time.padStart(5, "0")}`;
  const parse = (s) => Date.parse(s.replace(" ", "T") + "Z");
  const utc = parse(target);
  if (!Number.isFinite(utc)) throw new Error("Invalid date or time");
  // Try both offsets around a clock transition; never silently pick a repeated hour.
  const candidates = offset
    ? [Date.parse(target.replace(" ", "T") + offset)]
    : [...new Set([-86400000, 0, 86400000].map((delta) => utc + (utc + delta - parse(local.format(utc + delta)))))];
  const valid = candidates.filter((t) => Number.isFinite(t) && local.format(t) === target);
  if (valid.length !== 1)
    throw new Error(`Missing or ambiguous local time in ${zone}. Choose a valid minute with an explicit offset.`);
  if (valid[0] <= now) throw new Error("Choose a future time. Specify tomorrow if intended.");
  return valid[0];
}

export function display(at, zone) {
  return (
    new Intl.DateTimeFormat("en-GB", {
      timeZone: zone,
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZoneName: "shortOffset",
    }).format(at) + ` (${zone})`
  );
}
