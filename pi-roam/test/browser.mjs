import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { globSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import "@earendil-works/pi-roam/v1/testing";
import bundle from "../bundle.json" with { type: "json" };

const chrome = process.env.CHROMIUM_BIN;
if (!chrome) throw Error("Set CHROMIUM_BIN to the same Chromium executable for both Roam builds");
const roam = realpathSync("node_modules/@earendil-works/pi-roam");
const version = JSON.parse(readFileSync(join(roam, "package.json"))).version;
const build = createHash("sha256");
for (const file of ["main.js", "worker.js", "src/web/page.js"]) build.update(readFileSync(join(roam, "dist", file)));
console.log(`Roam ${version} (${build.digest("hex").slice(0, 16)}) · ${execFileSync(chrome, ["--version"], { encoding: "utf8" }).trim()}`);

// The SDK attaches timeout diagnostics (pending action, console and screenshot) to node:test cases.
const scenarios = new Set(globSync("plugins/*/test/browser.mjs").sort());
// Review First runs with Session Nav. Worktrees exercises Code Mode in the worker suite.
for (const name of [...bundle.plugins, "slopware-updater"]) {
  if (name !== "review-first" && name !== "worktrees") scenarios.add(`plugins/${name}/test/browser.mjs`);
}
const pending = new Set(scenarios);
for (const file of scenarios) {
  test(file, async () => {
    pending.delete(file);
    await import(`../${file}`);
  });
}
after(() => {
  if (pending.size) throw Error(`Skipped Chromium scenarios: ${[...pending].join(", ")}`);
});
