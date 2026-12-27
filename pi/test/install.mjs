import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { createModels } from "@earendil-works/pi-ai";
import { DefaultResourceLoader } from "@earendil-works/pi-coding-agent";
import { sandbox, until } from "./subagents/support/pi.mjs";

async function verifyCLI(t, root, names) {
  const prompt = "Check the browser version";
  const pi = await sandbox(t, {
    subagents: false,
    prompt,
    env: { PI_CLAUDE_CODE_COMMAND: join(root, "missing-claude") },
    settings: { packages: [root], codemode: { mode: "on" } },
  });
  const tm = (...args) => pi.tm("parent", ...args);
  if (process.env.PI_TEST_EXECUTABLE) {
    const pid = tm("display-message", "-p", "#{pane_pid}");
    const executable = await realpath(`/proc/${pid}/exe`);
    t.diagnostic(`Pi process ${pid}: ${executable}`);
    assert.equal(executable, await realpath(process.env.PI_TEST_EXECUTABLE));
  }
  const pane = () => tm("capture-pane", "-p", "-S", "-");
  tm("resize-window", "-x", "140", "-y", "60");
  const second = await pi.input(prompt);
  const [agent, title] = pi.start.names.length ? [pi.start, second] : [second, pi.start];
  title.say("Browser version");
  const loaded = await until(
    "installed extensions",
    () => pane().match(/\[Extensions\]\s+([\w-]+(?:,\s+[\w-]+)*)/)?.[1],
  );
  assert.deepEqual(loaded.split(/,\s+/).sort(), names);
  t.diagnostic(`Loaded: ${names.join(", ")}`);
  agent.call("desktop", { args: ["version"] });
  await until("desktop consent", () => pane().includes("Allow desktop access?"));
  tm("send-keys", "Enter");
  const desktop = await pi.tool();
  assert.equal(JSON.parse(desktop.input).data.os, process.platform);
  desktop.call("desktop", { args: ["version", "--headed"] });
  const headed = await pi.tool();
  assert.equal(JSON.parse(headed.input).data.os, process.platform);
  headed.call("browser", { args: ["--version"] });
  const result = await pi.tool();
  const manifest = await import("../../skills/testing-with-playwright/scripts/package.json", {
    with: { type: "json" },
  });
  assert.equal(result.input, manifest.default.dependencies["@playwright/cli"]);
  await writeFile(
    join(pi.dir, "events.jsonl.gz"),
    gzipSync('{"service":"api","status":500}\n{"service":"api","status":499}\n'),
  );
  await writeFile(join(pi.dir, "owners.csv"), "service,team\napi,core\n");
  result.call("duckdb", {
    query: `create temp table failures as
    select team from 'events.jsonl.gz' join 'owners.csv' using(service) where status >= 500`,
  });
  const created = await pi.tool();
  assert.deepEqual(JSON.parse(created.input).rows, [["1"]]);
  created.call("codemode", { code: `return (await tools.duckdb({query: 'from failures'})).rows[0][0]` });
  const queried = await pi.tool();
  assert.match(queried.input, /core/);
  queried.say("Version checked");
  await until("reply", () => pane().includes("Version checked"));
  tm("send-keys", "Check again", "Enter");
  const retry = await pi.input("Check again");
  retry.call("desktop", { args: ["version", "--headed"] });
  await until("new run consent", () => tm("capture-pane", "-p").includes("Allow desktop access?"));
  tm("send-keys", "Down", "Enter");
  const declined = await pi.tool();
  assert.match(declined.input, /declined/);
  declined.call("desktop", { args: ["version"] });
  const blocked = await pi.tool();
  assert.match(blocked.input, /declined/);
  blocked.say("Desktop access declined");
  await until("decline reply", () => pane().includes("Desktop access declined"));
  tm("send-keys", "/claude-code-status", "Enter");
  await until("Claude Code status", () => pane().includes("Claude Code is not installed"));
  tm("send-keys", "/web reset", "Enter");
  await until("web providers", () => pane().includes("Pi Web — no API keys"));
}

test("Pi installs the Git package and loads its extensions, prompts, and skills", async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-install-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const agentDir = join(cwd, "agent");
  const repo = pathToFileURL(resolve(import.meta.dirname, "../.."));
  const source = "github.com/Mt1Gr/agents-native-slopware";

  // Exercise Pi's Git installer without requiring a public remote or GitHub credentials.
  execFileSync("pi", ["install", `git:${source}`], {
    cwd,
    env: {
      ...process.env,
      PI_CODING_AGENT_DIR: agentDir,
      npm_config_allow_remote: "none",
      npm_config_allow_git: "none",
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: `url.${repo}.insteadOf`,
      GIT_CONFIG_VALUE_0: `https://${source}`,
    },
  });

  const installed = join(agentDir, "git", source);
  assert.equal(
    await realpath(join(installed, "node_modules/pi-intercom")),
    await realpath(join(installed, "pi/vendor/pi-intercom")),
  );
  const { default: lock } = await import("../../package-lock.json", { with: { type: "json" } });
  for (const [path, pkg] of Object.entries(lock.packages)) {
    if (pkg.dev) assert.ok(!existsSync(join(installed, path)), `Installed dev-only dependency: ${path}`);
  }
  assert.ok(!existsSync(join(installed, "pi-roam/node_modules")));
  assert.ok(!existsSync(join(installed, "node_modules/@earendil-works/pi-roam")));

  // Pi also discovers ~/.agents/skills outside the configured agent directory.
  const home = process.env.HOME;
  t.after(() => {
    if (home === undefined) delete process.env.HOME;
    else process.env.HOME = home;
  });
  process.env.HOME = cwd;
  const loader = new DefaultResourceLoader({ cwd, agentDir });
  await loader.reload();
  const { extensions, errors, runtime } = loader.getExtensions();
  assert.deepEqual(errors, []);
  const names = extensions.map((e) => basename(dirname(e.path))).sort();
  assert.deepEqual(names, [
    "auto-rename",
    "background",
    "browser",
    "claude-code",
    "desktop",
    "duckdb",
    "intercom",
    "notify",
    "schedule",
    "side",
    "skill-picker",
    "subagents",
    "thinking-arrows",
    "thread-picker",
    "ui-prompt",
    "ui-transcript",
    "web",
  ]);
  await verifyCLI(t, installed, names);
  assert.ok(extensions.some((e) => e.commands.has("side")));
  const models = createModels();
  models.setProvider(
    runtime.pendingNativeProviderRegistrations.find(({ provider }) => provider.id === "claude-code").provider,
  );
  const status = extensions.find((e) => e.commands.has("claude-code-status")).commands.get("claude-code-status");
  const notifications = [];
  const command = process.env.PI_CLAUDE_CODE_COMMAND;
  try {
    process.env.PI_CLAUDE_CODE_COMMAND = join(cwd, "missing-claude");
    assert.deepEqual((await models.refresh()).errors, new Map());
    assert.deepEqual(await models.getAvailable("claude-code"), []);
    await status.handler("", { ui: { notify: (...args) => notifications.push(args) } });
  } finally {
    if (command === undefined) delete process.env.PI_CLAUDE_CODE_COMMAND;
    else process.env.PI_CLAUDE_CODE_COMMAND = command;
  }
  assert.equal(notifications.length, 1);
  assert.match(notifications[0][0], /Claude Code is not installed/);
  assert.equal(notifications[0][1], "error");
  assert.deepEqual(
    loader
      .getPrompts()
      .prompts.map((p) => p.name)
      .sort(),
    ["desktop", "fix-cr-findings", "proof"],
  );
  assert.deepEqual(
    loader
      .getSkills()
      .skills.map((s) => s.name)
      .sort(),
    [
      "commit",
      "github",
      "grilling",
      "mise",
      "pi-intercom",
      "reporting-issues",
      "restack",
      "review",
      "ship",
      "testing-with-playwright",
      "uv",
    ],
  );
  const browser = extensions.find((e) => e.tools.has("browser"));
  assert.ok(browser);
  if (process.env.BROWSER_LIVE === "1") {
    const { verifyBrowser } = await import("./browser-live.mjs");
    await verifyBrowser(browser, cwd);
  }

  for (const [name, command, tools] of [
    ["duckdb", undefined, ["duckdb"]],
    ["schedule", "schedules", ["schedule"]],
    ["side", "side", []],
    ["subagents", "tasks", ["task", "task_status"]],
    ["ui-prompt", undefined, []],
    ["ui-transcript", undefined, []],
    ["background", "background", ["background_agent", "background_status"]],
  ]) {
    await writeFile(
      join(agentDir, "settings.json"),
      JSON.stringify({
        packages: [
          { source: `git:${source}`, extensions: [`pi/extensions/${name}/index.ts`], prompts: [], skills: [] },
        ],
      }),
    );
    const filtered = new DefaultResourceLoader({ cwd, agentDir });
    await filtered.reload();
    const alone = filtered.getExtensions();
    assert.deepEqual(alone.errors, []);
    assert.equal(alone.extensions.length, 1);
    assert.equal(basename(dirname(alone.extensions[0].path)), name);
    assert.deepEqual([...alone.extensions[0].commands.keys()], command ? [command] : []);
    assert.deepEqual([...alone.extensions[0].tools.keys()].sort(), tools);
    assert.deepEqual(filtered.getPrompts().prompts, []);
    assert.deepEqual(filtered.getSkills().skills, []);
  }
});
