import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { launchPane } from "../../../skills/testing-with-playwright/scripts/pane.mjs";
import { createSession } from "../../../skills/testing-with-playwright/scripts/runtime.mjs";

const host = `#!/usr/bin/env node
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const args = process.argv.slice(2);
const { FIXTURE } = process.env;
fs.appendFileSync(FIXTURE + '/calls', JSON.stringify(args) + '\\n');
if (process.env.FAIL) { console.error('split refused'); process.exit(1); }
if (args[0] === 'ls') {
  console.log(JSON.stringify({ spaces: [{ tabs: [{ terminals: [
    { terminal: 'focused', pane: 'wrong' }, { terminal: 't2', pane: 'mine' }
  ] }] }] }));
} else if (args[1] === 'split') {
  fs.writeFileSync(FIXTURE + '/env', args[args.indexOf('--env') + 1]);
  console.log(JSON.stringify({ result: { pane: { pane_id: 'w1:p3' } } }));
} else if (args[1] === 'run') {
  const pair = fs.readFileSync(FIXTURE + '/env', 'utf8');
  process.env[pair.slice(0, pair.indexOf('='))] = pair.slice(pair.indexOf('=') + 1);
  execFileSync('/bin/sh', ['-c', args[3]]);
} else {
  const [file, ...argv] = args[0] === 'do' ? JSON.parse(args.at(-1)) : args.slice(args.indexOf('--') + 1);
  execFileSync(file, argv);
}`;

const viewer = `#!/usr/bin/env node
const fs = require('node:fs');
const env = process.env;
const choice = fs.readFileSync(env.XDG_STATE_HOME + '/terminal-browser/skills-choice', 'utf8');
const config = fs.readFileSync(env.HERDR_CONFIG_PATH, 'utf8');
const paths = {};
for (const key of ['HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'XDG_STATE_HOME',
  'AGENT_SKILLS_HOME', 'HERDR_CONFIG_PATH', 'TERMINAL_BROWSER_CONFIG_DIR', 'TERMINAL_BROWSER_APPDATA']) paths[key] = env[key];
fs.writeFileSync(env.FIXTURE + '/result', JSON.stringify({ args: process.argv.slice(2), choice, paths, config,
  runtime: env.XDG_RUNTIME_DIR, telemetry: [env.DO_NOT_TRACK, env.TERMINAL_BROWSER_NO_TELEMETRY] }));`;

const url = "http://127.0.0.1:8123/view?token=secret&arg='$(exit 1);";

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "pi view' $HOME-"));
  const env = process.env;
  const columns = process.stdout.columns;
  t.after(async () => {
    process.env = env;
    process.stdout.columns = columns;
    await rm(dir, { recursive: true, force: true });
  });
  process.env = {
    PATH: `${dir}:${env.PATH}`,
    FIXTURE: dir,
    AGENT_SKILLS_HOME: "/original",
    XDG_RUNTIME_DIR: "/original",
    HERDR_CONFIG_PATH: join(dir, "herdr.toml"),
    TERMINAL_BROWSER_APPDATA: "/original",
  };
  await writeFile(process.env.HERDR_CONFIG_PATH, "[terminal]\nkitty_graphics = true\n");
  process.stdout.columns = 180;
  for (const name of ["herdr", "herdr-app", "rex"]) await writeFile(join(dir, name), host, { mode: 0o700 });
  await writeFile(join(dir, "terminal-browser"), viewer, { mode: 0o700 });
  return dir;
}

for (const [key, id] of [
  ["HERDR_PANE_ID", "w1:p1"],
  ["HC_TERMINAL_ID", "t2"],
  ["REX_BLOCK", "block:123"],
]) {
  test(`${key} launches an isolated viewer beside the caller without typing the URL`, async (t) => {
    const dir = await fixture(t);
    process.env[key] = id;
    if (key === "REX_BLOCK") process.stdout.columns = 90;
    assert.equal(await launchPane(url, dir), true);
    const calls = (await readFile(join(dir, "calls"), "utf8")).trim().split("\n").map(JSON.parse);
    assert.ok(!JSON.stringify(calls).includes("secret"));
    if (key === "HERDR_PANE_ID") {
      assert.deepEqual(calls[0].slice(0, 6), ["pane", "split", "--current", "--direction", "right", "--no-focus"]);
      assert.deepEqual(calls[1].slice(0, 3), ["pane", "run", "w1:p3"]);
    } else if (key === "HC_TERMINAL_ID") {
      assert.deepEqual(calls[0], ["ls"]);
      assert.deepEqual(calls[1].slice(0, -1), ["do", "pane.split", "--direction", "right", "--pane", "mine", "--argv"]);
    } else {
      assert.deepEqual(calls[0].slice(0, 8), [
        "split",
        "--block",
        id,
        "--split",
        "below",
        "--shell=none",
        "--focus=false",
        "--",
      ]);
    }
    const result = JSON.parse(await readFile(join(dir, "result"), "utf8"));
    assert.deepEqual(result.args, ["open", url]);
    assert.equal(result.choice.trim(), "no");
    assert.match(result.config, /kitty_graphics = true/);
    assert.deepEqual(result.telemetry, ["1", "1"]);
    assert.match(result.runtime, /^\/tmp\/pi-view\./);
    for (const path of Object.values(result.paths)) assert.ok(path.startsWith(`${dir}/viewer-`));
    assert.equal(process.env.AGENT_SKILLS_HOME, "/original");
    assert.equal(await readFile(process.env.HERDR_CONFIG_PATH, "utf8"), "[terminal]\nkitty_graphics = true\n");
  });
}

test("missing, stale and nested anchors never split the focused pane", async (t) => {
  const dir = await fixture(t);
  assert.equal(await launchPane(url, dir), false);
  process.env.HC_TERMINAL_ID = "stale";
  assert.equal(await launchPane(url, dir), false);
  process.env.TMUX = "nested";
  process.env.HC_TERMINAL_ID = "t2";
  assert.equal(await launchPane(url, dir), false);
  assert.equal(await readFile(join(dir, "calls"), "utf8"), '["ls"]\n');
});

test("manual browsing requires approval and a graphics-ready host, without a Playwright session", async (t) => {
  const dir = await fixture(t);
  process.env.HERDR_PANE_ID = "w1:p1";
  process.env.XDG_DATA_HOME = dir;
  const session = createSession("manual-test");
  t.after(() => session.close());
  const args = ["manual", "https://example.org/form"];
  const approve = { confirm: () => true };
  assert.match(await session.run(args, { confirm: () => false }), /regular browser/);
  await writeFile(process.env.HERDR_CONFIG_PATH, "[terminal]\nkitty_graphics = false\n");
  assert.match(await session.run(args, approve), /kitty_graphics/);
  await assert.rejects(readFile(join(dir, "calls")), { code: "ENOENT" });
  await writeFile(process.env.HERDR_CONFIG_PATH, "[terminal]\nkitty_graphics = true\n");
  assert.match(await session.run(args, approve), /Manual pane requested/);
  assert.deepEqual(JSON.parse(await readFile(join(dir, "result"), "utf8")).args, ["open", args[1]]);
  await assert.rejects(session.run(["snapshot"]), /Manual browser active/);
  const state = await readFile(join(dir, "agents-browser/sessions/manual-test/session.json"), "utf8");
  assert.deepEqual(JSON.parse(state), { manual: true });
});

test("rejects non-HTTP targets, reports host failures and falls back for missing viewer", async (t) => {
  const dir = await fixture(t);
  process.env.REX_BLOCK = "block:123";
  await assert.rejects(launchPane("--split", dir), /HTTP/);
  process.env.FAIL = "1";
  await assert.rejects(launchPane(url, dir), /split refused/);
  await rm(join(dir, "terminal-browser"));
  process.env.PATH = dir;
  await assert.rejects(launchPane(url, dir), /install Terminal Browser/);
});
