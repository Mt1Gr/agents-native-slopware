import { isDeepStrictEqual } from "node:util";

// The standalone installer has no SDK dependency. CI also checks every bundled
// key with Roam's parseKey. Treat potential collisions on either platform as conflicts.
const codes = new Map(
  Object.entries({
    arrowup: "up",
    arrowdown: "down",
    arrowleft: "left",
    arrowright: "right",
    backquote: "`",
    minus: "-",
    equal: "=",
    bracketleft: "[",
    bracketright: "]",
    backslash: "\\",
    semicolon: ";",
    quote: "'",
    comma: ",",
    period: ".",
    slash: "/",
  }),
);
function step(text) {
  const mods = text.toLowerCase().split("+");
  let key = mods.pop();
  if (new Set(mods).size !== mods.length || mods.some((m) => !["mod", "ctrl", "shift", "alt", "super"].includes(m)))
    throw new Error(`Invalid modifiers: ${text}`);
  if (/^\[[a-z][a-z0-9]*\]$/.test(key)) {
    const code = key.slice(1, -1);
    key = codes.get(code) ?? code.replace(/^key([a-z])$|^digit([0-9])$/, "$1$2");
  } else if (
    !/^[a-z0-9]$|^f([1-9]|1[0-2])$/.test(key) &&
    ![
      "escape",
      "enter",
      "tab",
      "space",
      "backspace",
      "delete",
      "insert",
      "home",
      "end",
      "pageup",
      "pagedown",
      "up",
      "down",
      "left",
      "right",
      ...codes.values(),
    ].includes(key)
  )
    throw new Error(`Invalid key: ${text}`);
  // Roam resolves mod to Command on Mac and Control elsewhere. A chord
  // must overlap on a single platform, not just one step on each.
  return ["ctrl", "super"].map((alias) => {
    const effective = new Set(mods.map((m) => (m === "mod" ? alias : m)));
    return [...Array.from(effective).sort(), key].join("+");
  });
}
function binding(id, entry) {
  const key = typeof entry === "string" ? entry : entry?.key;
  if (
    typeof key !== "string" ||
    key.length > 64 ||
    key.trim().split(/\s+/).length > 2 ||
    (typeof entry === "object" && Object.keys(entry).some((k) => k !== "key" && k !== "args"))
  )
    throw new Error(`Invalid binding for ${id}`);
  return { id, entry, key, steps: key.trim().split(/\s+/).map(step) };
}
function overlaps(a, b) {
  // Roam activates only one side of each toggle. Prefixes and other commands still conflict.
  if (a.key === b.key && a.id !== b.id && a.entry.args === undefined && b.entry.args === undefined) {
    for (const pair of togglePairs) {
      if (pair.includes(a.id) && pair.includes(b.id)) return false;
    }
  }
  return [0, 1].some(
    (platform) =>
      a.steps[0][platform] === b.steps[0][platform] &&
      (!a.steps[1] || !b.steps[1] || a.steps[1][platform] === b.steps[1][platform]),
  );
}
const togglePairs = [
  ["pi.coding.show-sidebar", "pi.coding.hide-sidebar"],
  ["pi.coding.pin-session", "pi.coding.unpin-session"],
];
function entries(map, defaults) {
  if (!map || typeof map !== "object" || Array.isArray(map)) throw new Error("Expected a keybindings object");
  const added = [],
    removed = [];
  for (const [id, value] of Object.entries(map)) {
    if (id === "$schema" && typeof value === "string") continue;
    if (
      !id.trim() ||
      !value ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      Object.keys(value).some((k) => k !== "add" && k !== "remove")
    )
      throw new Error(`Invalid change for ${id}`);
    const { add = [], remove = [] } = value;
    if (
      !Array.isArray(add) ||
      !Array.isArray(remove) ||
      add.length > 50 ||
      remove.length > 50 ||
      remove.some((k) => typeof k !== "string") ||
      (defaults && !add.length && !remove.length)
    )
      throw new Error(`Invalid lists for ${id}`);
    for (const entry of add) added.push(binding(id, entry));
    for (const key of remove) removed.push(binding(id, key));
  }
  return { added, removed };
}

// All commands replacing stock keys form one swap. Never apply just half:
// Queue takes priority over Send other when both match the same key.
function swapBlocked(swap, current, added, removed) {
  for (const [id, change] of swap) {
    const target = current[id] ?? {};
    for (const field of ["add", "remove"]) {
      const missing = (change[field] ?? []).filter((entry) => !has(current, id, field, entry));
      if ((target[field]?.length ?? 0) + missing.length > 50) return true;
    }
    for (const entry of change.add) {
      const key = binding(id, entry);
      if (removed.some((other) => other.id === id && overlaps(key, other))) return true;
      if (added.some((other) => overlaps(key, other) && (other.id !== id || !isDeepStrictEqual(other.entry, entry))))
        return true;
    }
    for (const entry of change.remove ?? []) {
      const key = binding(id, entry);
      if (added.some((other) => other.id === id && overlaps(key, other))) return true;
    }
  }
  return false;
}

function has(map, id, field, entry) {
  return Object.hasOwn(map, id) && map[id][field]?.some((key) => isDeepStrictEqual(key, entry));
}

export function mergeKeybindings(current, defaults) {
  const { added: wanted, removed: replacements } = entries(defaults, true);
  const swap = new Map(replacements.map(({ id }) => [id, defaults[id]]));
  // New session can only take Alt+Enter if Queue gives it up in the same update.
  for (const key of wanted) {
    if (replacements.some((old) => overlaps(key, old))) swap.set(key.id, defaults[key.id]);
  }
  for (const [id, change] of swap) {
    if (!change.add?.length) throw new Error(`Missing replacement for ${id}`);
  }
  for (const [i, item] of wanted.entries()) {
    const conflict = wanted.slice(0, i).find((other) => overlaps(item, other));
    if (conflict) throw new Error(`Conflicting defaults: ${conflict.id} ${conflict.key} and ${item.id} ${item.key}`);
  }
  const { added, removed } = entries(current, false);
  const blocked = swapBlocked(swap, current, added, removed);
  const bindings = new Map(Object.entries(structuredClone(current)));
  const result = { added: 0, unchanged: 0, skipped: [] };
  for (const candidate of wanted) {
    const { id, key, entry } = candidate;
    const existing = added.find((other) => overlaps(candidate, other));
    const target = bindings.get(id) ?? {};
    if (blocked && swap.has(id)) result.skipped.push(`${id} ${key}: shortcut swap conflicts with local settings`);
    else if (removed.some((other) => id === other.id && overlaps(candidate, other)))
      result.skipped.push(`${id} ${key}: explicitly removed`);
    else if (existing) {
      if (existing.id === id && existing.key === key && isDeepStrictEqual(existing.entry.args, entry.args))
        result.unchanged++;
      else result.skipped.push(`${id} ${key}: conflict with ${existing.id} ${existing.key}`);
    } else if (target.add?.length >= 50) result.skipped.push(`${id} ${key}: command at limit`);
    else {
      target.add ??= [];
      target.add.push(entry);
      bindings.set(id, target);
      result.added++;
    }
  }
  if (!blocked) {
    for (const { id, key } of replacements) {
      if (has(current, id, "remove", key)) result.unchanged++;
      else {
        const target = bindings.get(id);
        target.remove ??= [];
        target.remove.push(key);
        result.added++;
      }
    }
  }
  return { ...result, bindings: Object.fromEntries(bindings), blockedSwap: blocked ? [...swap.keys()] : [] };
}

// Track only exact entries we installed. A local change to arguments or spelling
// releases ownership, even if Roam treats the two keys as equivalent.
export function syncKeybindings(current, defaults, managed) {
  entries(current, false);
  entries(managed, true);
  const local = structuredClone(current);
  let retired = 0;
  function retire(map, id, keepDefaults) {
    const change = map[id];
    if (!change) return;
    for (const field of ["add", "remove"]) {
      if (!change[field]) continue;
      const keep = change[field].filter(
        (entry) => !has(managed, id, field, entry) || has(keepDefaults, id, field, entry),
      );
      if (keep.length === change[field].length) continue;
      retired += change[field].length - keep.length;
      if (keep.length) change[field] = keep;
      else delete change[field];
      if (!change.add && !change.remove) delete map[id];
    }
  }
  for (const id of Object.keys(local)) retire(local, id, defaults);
  const result = mergeKeybindings(local, defaults);
  // A new local conflict also retires the rest of a previously installed swap.
  for (const id of result.blockedSwap) retire(result.bindings, id, {});
  const next = new Map();
  for (const [id, change] of Object.entries(result.bindings)) {
    const owned = {};
    for (const field of ["add", "remove"]) {
      const keys = change[field]?.filter((entry) => has(managed, id, field, entry) || !has(local, id, field, entry));
      if (keys?.length) owned[field] = keys;
    }
    if (owned.add || owned.remove) next.set(id, owned);
  }
  return { ...result, retired, managed: Object.fromEntries(next) };
}
