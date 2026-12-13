import { linkSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";

export function read(dir, key) {
  try { return JSON.parse(readFileSync(join(dir, key + ".json"), "utf8")); }
  catch (e) { if (e.code !== "ENOENT") throw e; }
}

// The child, stop command and crash detector race to publish one immutable outcome.
export function save(dir, key, data, once = false) {
  const file = join(dir, key + ".json");
  const temp = file + "." + randomUUID();
  writeFileSync(temp, JSON.stringify(data), { mode: 0o600 });
  if (!once) return renameSync(temp, file);
  try { linkSync(temp, file); return true; }
  catch (e) { if (e.code !== "EEXIST") throw e; return false; }
  finally { unlinkSync(temp); }
}

export function finish(dir, state, text) {
  return save(dir, "result", { state, text, ended: Date.now() }, true);
}
