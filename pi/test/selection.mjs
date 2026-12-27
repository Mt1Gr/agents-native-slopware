import { readdirSync } from "node:fs";

// Start the long, mostly waiting suites before the short CLI tests.
const first = [
  "subagents/timers",
  "subagents/behavior",
  "ui-transcript/code-mode",
  "ui-transcript/scenarios",
  "subagents/panel",
  "schedule/service",
  "install",
  "side/popup",
  "subagents/status",
  "thread-picker/integration",
  "subagents/integration",
  "schedule/background",
  "intercom/delivery",
  "ui-prompt/queue",
  "ui-prompt/integration",
  "skill-picker/integration",
];
const suites = [
  "install",
  ...readdirSync(new URL("./", import.meta.url), { recursive: true })
    .filter((path) => /^[^/]+\/[^/]+\.mjs$/.test(path))
    .map((path) => path.slice(0, -4)),
];
const ordered = [...new Set([...first.filter((name) => suites.includes(name)), ...suites])];

// These tests don't launch the selected Pi CLI.
const nodeOnly = new Set([
  "browser/startup",
  "ci/selection",
  "duckdb/session",
  "releases/webhook",
  "schedule/crash",
  "schedule/setup",
  "side/agent",
  "subagents/supervision",
  "ui-transcript/rules",
]);

// Production imports propagate transitively. Tests that load several extensions
// together are leaves: running a picker test doesn't mean its dependencies changed.
const consumers = {
  "auto-rename": [],
  background: [],
  browser: [],
  "claude-code": [],
  desktop: [],
  duckdb: [],
  intercom: [],
  notify: [],
  schedule: [],
  side: ["skill-picker", "thread-picker", "ui-prompt"],
  "skill-picker": [],
  subagents: ["ui-prompt", "ui-transcript"],
  "thinking-arrows": [],
  "thread-picker": [],
  "ui-prompt": [],
  "ui-transcript": [],
  web: [],
};
const integrations = {
  background: ["schedule"],
  browser: ["ui-transcript/scenarios"],
  web: ["ui-transcript/scenarios"],
  intercom: ["subagents/behavior", "ui-transcript/scenarios"],
  notify: ["subagents/status"],
  "ui-prompt": ["side/popup", "subagents/panel", "thread-picker/integration"],
  "skill-picker": ["side/popup", "thread-picker/integration"],
  "thread-picker": ["side/popup"],
  subagents: ["notify", "thinking-arrows"],
};

export function select(paths) {
  const extensions = new Set();
  const tests = new Set();
  let web = false;
  if (!paths) return { files: ordered, web: true, reason: "Full run or unavailable comparison" };
  for (const path of paths) {
    if (path.endsWith(".md") || path.startsWith("pi/docs/")) continue;
    const extension = path.match(/^pi\/extensions\/([^/]+)\//)?.[1];
    const test = path.match(/^pi\/test\/(.+)\.mjs$/)?.[1];
    if (/^pi\/test\/web\/[^/]+\.ts$/.test(path)) web = true;
    else if (path === ".amp/plugins/pi-release.ts") tests.add("releases/webhook");
    else if (test && suites.includes(test)) tests.add(test);
    else if (path.endsWith("/package.json") || !Object.hasOwn(consumers, extension)) {
      return { files: ordered, web: true, reason: "Shared, deleted or unclassified input" };
    } else extensions.add(extension);
  }
  if (extensions.size) tests.add("install");
  for (const name of extensions) {
    if (name === "web") web = true;
    for (const consumer of consumers[name]) extensions.add(consumer);
    tests.add(name);
    for (const suite of integrations[name] ?? []) tests.add(suite);
  }
  const files = ordered.filter((name) => tests.has(name) || tests.has(name.split("/")[0]));
  const reason = extensions.size
    ? `Affected extensions: ${[...extensions].join(", ")}`
    : "Test or webhook changes only";
  return { files, web, reason };
}

export function runtimeFiles(files, runtime) {
  return runtime === "bun" ? files.filter((file) => !nodeOnly.has(file)) : files;
}

export function lanesFor(files) {
  return ["node", "bun"].flatMap((runtime) => {
    const selected = runtimeFiles(files, runtime);
    // Distribute the longest files first. Small selections fit on one runner.
    const count = Math.min(4, Math.ceil(selected.length / 10));
    const name = runtime === "bun" ? "Bun Pi" : "Node Pi";
    return Array.from({ length: count }, (_, index) => ({
      runtime,
      name: count === 1 ? name : `${name} ${index + 1}/${count}`,
      files: selected.filter((_, i) => i % count === index),
    }));
  });
}
