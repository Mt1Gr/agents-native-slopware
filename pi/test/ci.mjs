import { appendFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { run } from "node:test";
import { spec } from "node:test/reporters";
import { runtimeFiles, select } from "./selection.mjs";

const selected = process.env.PI_TEST_FILES ? JSON.parse(process.env.PI_TEST_FILES) : select().files;
const files = runtimeFiles(selected, process.env.PI_RUNTIME).map((name) => `pi/test/${name}.mjs`);
// Leave room for the other runtime and the concurrent tmux sessions within each file.
const tests = run({ files, concurrency: availableParallelism() >= 16 ? 9 : 5 });

const timings = [];
tests.on("test:pass", ({ name, details, skip, todo }) => {
  if (!skip && !todo && details.type !== "suite") timings.push([name, details.duration_ms]);
});
tests.on("test:summary", ({ file, success, counts, duration_ms }) => {
  if (file) return;
  if (!success) process.exitCode = 1;
  if (!process.env.GITHUB_STEP_SUMMARY) return;
  timings.sort((a, b) => b[1] - a[1]);
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    [
      `### Pi extensions (${process.env.PI_RUNTIME}): ${(duration_ms / 1000).toFixed(1)}s`,
      `${counts.passed}/${counts.tests} passed, ${counts.skipped} skipped.`,
      "",
      "Slowest passing tests | Seconds",
      "--- | ---:",
      ...timings.slice(0, 10).map(([name, ms]) => `${name.replaceAll("|", "\\|")} | ${(ms / 1000).toFixed(2)}`),
      "",
    ].join("\n"),
  );
});
tests.compose(spec).pipe(process.stdout);
