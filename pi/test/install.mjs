import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { DefaultResourceLoader } from "@earendil-works/pi-coding-agent";

test("Pi installs the Git package and loads its extensions and skills", async (t) => {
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
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: `url.${repo}.insteadOf`,
      GIT_CONFIG_VALUE_0: `https://${source}`,
    },
  });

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
  assert.deepEqual(extensions.map((e) => basename(dirname(e.path))).sort(), [
    "auto-rename", "browser", "claude-code", "intercom", "notify", "project-path", "schedule", "side", "skill-picker", "subagents", "thinking-arrows", "thread-picker", "tool-preview", "web",
  ]);
  assert.ok(extensions.some((e) => e.commands.has("side")));
  assert.ok(runtime.pendingNativeProviderRegistrations.some(({ provider }) => provider.id === "claude-code"));
  const status = extensions.find((e) => e.commands.has("claude-code-status")).commands.get("claude-code-status");
  const notifications = [];
  const command = process.env.PI_CLAUDE_CODE_COMMAND;
  try {
    process.env.PI_CLAUDE_CODE_COMMAND = join(cwd, "missing-claude");
    await status.handler("", { ui: { notify: (...args) => notifications.push(args) } });
  } finally {
    if (command === undefined) delete process.env.PI_CLAUDE_CODE_COMMAND;
    else process.env.PI_CLAUDE_CODE_COMMAND = command;
  }
  assert.equal(notifications.length, 1);
  assert.match(notifications[0][0], /Claude Code is not installed/);
  assert.equal(notifications[0][1], "error");
  assert.deepEqual(loader.getSkills().skills.map((s) => s.name).sort(), ["browsing-web", "commit", "github", "mise", "pi-intercom", "review", "uv"]);
  const browser = extensions.find(e => e.tools.has("browser"));
  assert.ok(browser);
  if (process.env.BROWSER_LIVE === "1") {
    const { verifyBrowser } = await import("./browser-live.mjs");
    await verifyBrowser(browser, cwd);
  }

  await writeFile(join(agentDir, "settings.json"), JSON.stringify({ packages: [
    { source: `git:${source}`, extensions: ["pi/extensions/schedule/index.ts"], skills: [] },
  ] }));
  const filtered = new DefaultResourceLoader({ cwd, agentDir });
  await filtered.reload();
  const alone = filtered.getExtensions();
  assert.deepEqual(alone.errors, []);
  assert.equal(alone.extensions.length, 1);
  assert.ok(alone.extensions[0].commands.has("schedules"));
  assert.ok(alone.extensions[0].tools.has("schedule"));
  assert.deepEqual(filtered.getSkills().skills, []);
});
