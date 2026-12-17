import { appendFileSync, globSync } from "node:fs";
import { run } from "node:test";
import { spec } from "node:test/reporters";

// Start the long, mostly waiting suites before the short CLI tests.
const files = new Set([
  "pi/test/subagents/timers.mjs",
  "pi/test/subagents/behavior.mjs",
  "pi/test/subagents/panel.mjs",
  "pi/test/tool-preview/scenarios.mjs",
  "pi/test/install.mjs",
  "pi/test/schedule/service.mjs",
  ...globSync("pi/test/*/*.mjs"),
]);
// These files use Node directly without launching the selected Pi CLI.
if (process.env.PI_RUNTIME === "compiled") {
  files.delete("pi/test/browser/startup.mjs");
  files.delete("pi/test/releases/webhook.mjs");
  files.delete("pi/test/schedule/crash.mjs");
  files.delete("pi/test/schedule/setup.mjs");
  files.delete("pi/test/side/agent.mjs");
  files.delete("pi/test/subagents/supervision.mjs");
  files.delete("pi/test/tool-preview/rules.mjs");
}
const tests = run({ files: [...files], concurrency: 4 });

const timings = [];
tests.on("test:pass", ({ name, details, skip, todo }) => {
  if (!skip && !todo && details.type !== "suite") timings.push([name, details.duration_ms]);
});
tests.on("test:summary", ({ file, success, counts, duration_ms }) => {
  if (file) return;
  if (!success) process.exitCode = 1;
  if (!process.env.GITHUB_STEP_SUMMARY) return;
  timings.sort((a, b) => b[1] - a[1]);
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, [
    `### Pi extensions (${process.env.PI_RUNTIME}): ${(duration_ms / 1000).toFixed(1)}s`,
    `${counts.passed}/${counts.tests} passed, ${counts.skipped} skipped.`, "",
    "Slowest passing tests | Seconds", "--- | ---:",
    ...timings.slice(0, 10).map(([name, ms]) => `${name.replaceAll("|", "\\|")} | ${(ms / 1000).toFixed(2)}`),
    "",
  ].join("\n"));
});
tests.compose(spec).pipe(process.stdout);
