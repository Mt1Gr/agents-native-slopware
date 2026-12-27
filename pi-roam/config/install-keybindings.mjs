import { execFileSync } from "node:child_process";
import { linkSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import defaults from "./keybindings.json" with { type: "json" };

import { isDeepStrictEqual } from "node:util";
import { syncKeybindings } from "./keybindings.mjs";

function roam(...args) {
  return JSON.parse(execFileSync("pi-roam", [...args, "--json"], { encoding: "utf8" }));
}

// Older bundles left no ownership record. Adopt only a completely stock file.
function bootstrap(current, previous) {
  if (isDeepStrictEqual(current, defaults)) return current;
  if (!/^[a-f0-9]{40,64}$/.test(previous ?? "")) return {};
  try {
    const old = execFileSync("git", ["show", previous + ":pi-roam/config/keybindings.json"], { stdio: "pipe" });
    if (isDeepStrictEqual(current, JSON.parse(old))) return current;
  } catch {
    // An older checkout may predate the manifest.
  }
  return {};
}

function install() {
  const { config } = roam("paths");
  const file = join(config, "keybindings.json");
  const report = roam("config").files.find((item) => item.name === "keybindings.json");
  if (
    report?.layers.find((item) => item.layer === "admin")?.state !== "absent" ||
    report.problems.length ||
    report.entries?.some((entry) => entry.status === "not-applied")
  ) {
    return "device policy or configuration problems; check pi-roam config";
  }
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) return `${file} is not a regular file`;
  const original = stat ? readFileSync(file, "utf8") : null;
  // Roam accepts JSONC. Never strip comments or try to repair an existing file.
  const current = JSON.parse(original ?? "{}");
  const state = join(config, "slopware-keybindings.json");
  const saved = lstatSync(state, { throwIfNoEntry: false });
  if (saved && !saved.isFile()) return state + " is not a regular file";
  const before = saved ? JSON.parse(readFileSync(state, "utf8")) : bootstrap(current, process.argv[2]);
  const { bindings, added, unchanged, skipped, retired, managed } = syncKeybindings(current, defaults, before);
  for (const reason of skipped) console.warn(`Skipped ${reason}`);
  const summary = `Pi Roam shortcuts: ${added} added, ${unchanged} unchanged, ${skipped.length} skipped, ${retired} retired.`;
  function saveState() {
    if (saved && isDeepStrictEqual(before, managed)) return;
    const tmp = state + "." + process.pid + ".tmp";
    writeFileSync(tmp, JSON.stringify(managed, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    try {
      renameSync(tmp, state);
    } finally {
      rmSync(tmp, { force: true });
    }
  }
  if (!added && !retired) {
    if (stat) saveState();
    console.log(summary);
    return;
  }
  const content = `${JSON.stringify(bindings, null, 2)}\n`;
  mkdirSync(config, { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, content, { flag: "wx", mode: stat ? stat.mode & 0o777 : 0o600 });
  try {
    // Publish a complete new file without replacing a concurrently created one.
    if (!stat) linkSync(temp, file);
    else {
      if (readFileSync(file, "utf8") !== original) return `${file} changed during installation`;
      renameSync(temp, file);
    }
  } finally {
    rmSync(temp, { force: true });
  }
  saveState();
  console.log(summary);
  try {
    execFileSync("pi-roam", ["config", "check"], { stdio: "ignore" });
  } catch {
    console.warn("Shortcut file written, but pi-roam config check reported problems.");
  }
}

try {
  const reason = install();
  if (reason) console.warn(`Skipped Pi Roam shortcuts: ${reason}`);
} catch (error) {
  console.warn(
    `Skipped Pi Roam shortcuts:`,
    error instanceof SyntaxError ? "expected plain JSON; check keybindings.json" : error.message,
  );
}
