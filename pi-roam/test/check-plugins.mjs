import { spawnSync } from "node:child_process";
import { globSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import workspace from "../package.json" with { type: "json" };

// Renaming a shipped plugin would disconnect its settings and stored data.
// New plugins need a naming review even when they are already in the bundle.
const shipped = new Set([
  "double-at",
  "focus-input",
  "hover-archive",
  "personal-yolo",
  "read-delay",
  "review-first",
  "selection-actions",
  "session-drag",
  "session-nav",
  "shortcut-hints",
  "skill-picker",
  "slopware-updater",
]);

const sdk = "@earendil-works/pi-roam";
const expected = workspace.devDependencies[sdk];
for (const manifest of globSync("plugins/*/plugin.json").sort()) {
  const dir = dirname(manifest);
  const file = join(dir, "package.json");
  const version = JSON.parse(readFileSync(file, "utf8")).devDependencies?.[sdk];
  if (version !== expected) {
    console.error(`${file}: expected ${sdk} ${expected}, got ${version ?? "no dev dependency"}`);
    process.exitCode = 1;
  }
  const name = basename(dir);
  const tool = name.replaceAll("-", "_");
  const spelling = `${name} reads ${tool} in a kind's tool names: mtgr__${tool}__counter__increment; one-word parts read alike everywhere`;
  const result = spawnSync("pi-roam", ["plugin", "check", dir, "--json"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exitCode = 1;
  for (const { level, path, text } of JSON.parse(result.stdout)) {
    if (shipped.has(name) && level === "warning" && path === "plugin.json" && text === spelling) {
      console.log(`${manifest}: ${text}`);
    } else {
      console.error(`${level} ${dir}/${path}: ${text}`);
      process.exitCode = 1;
    }
  }
}
