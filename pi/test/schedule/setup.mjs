import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { readCapabilities } from "../../automation/capabilities.mjs";

const choose = (value) => ({ ui: { select: () => value, custom: () => value } });

test("setup upgrades a packaged Pi unit and manages capabilities independently", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "pi-setup-"));
  const node = process.execPath;
  const env = process.env;
  t.after(async () => {
    process.execPath = node;
    process.env = env;
    await rm(dir, { recursive: true, force: true });
  });
  process.env = {
    ...env,
    XDG_CONFIG_HOME: dir,
    XDG_STATE_HOME: dir,
    XDG_RUNTIME_DIR: join(dir, "run"),
    PATH: `${dir}:${env.PATH}`,
  };
  const { unit, state, runtime, socketPath, client } = await import("../../automation/protocol.mjs");
  const { setup, uninstall } = await import("../../automation/setup.ts");
  const { serve } = await import("../../automation/service.mjs");
  await symlink(node, join(dir, "node"));
  await writeFile(
    join(dir, "systemctl"),
    `#!/bin/sh
echo "$@" >> "$XDG_CONFIG_HOME/calls"
if [ "$2" = stop ]; then echo closed > "$XDG_STATE_HOME/pi-schedule/status"; fi
if [ "$2" = disable ] && [ -f "$XDG_CONFIG_HOME/fail" ]; then exit 1; fi
`,
    { mode: 0o700 },
  );
  await mkdir(state);
  await mkdir(runtime, { recursive: true });
  process.execPath = "/usr/lib/pi-coding-agent/pi";
  await mkdir(dirname(unit), { recursive: true });
  await writeFile(unit, `# Managed by Pi Schedule\nExecStart="${process.execPath}" "service.mjs"\n`);
  assert.equal(await setup(choose("Back"), "schedule", true), false);
  assert.equal(readCapabilities(state), undefined);
  assert.equal(await setup(choose("Enable Schedule"), "schedule", false), true);
  process.execPath = node;
  const contents = await readFile(unit, "utf8");
  assert.ok(contents.includes(`ExecStart="${node}" "`), contents);
  assert.match(contents, /automation\/service\.mjs"/);
  const backup = (await readdir(dir)).find((name) => name.startsWith("pi-schedule-backup-"));
  assert.equal((await stat(join(dir, backup))).mode & 0o077, 0);
  assert.equal(await readFile(join(dir, backup, "pi-schedule/status"), "utf8"), "closed\n");
  assert.deepEqual(readCapabilities(state), { schedule: true, background: false });

  const service = await serve(state, socketPath);
  const socket = client(
    socketPath,
    () => {},
    () => {},
  );
  try {
    const token = await socket.request("hello", { session: "setup", cwd: dir, tree: dir, file: "/dev/null" });
    const peer = { token, request: (op, data) => socket.request(op, { token, ...data }) };
    assert.equal(await setup(choose("Enable Background"), "background", false), true);
    assert.deepEqual(await peer.request("capabilities"), { schedule: true, background: true });
    assert.equal(await uninstall(peer, "schedule"), false);
    assert.deepEqual(readCapabilities(state), { schedule: false, background: true });
    const calls = await readFile(join(dir, "calls"), "utf8");
    assert.match(calls, /--user stop pi-schedule\.service[\s\S]*--user start pi-schedule\.service/);
    assert.equal(calls.match(/stop|restart|disable/g).length, 1);
    await writeFile(join(dir, "fail"), "");
    await assert.rejects(uninstall(peer, "background"), /disable/);
    assert.deepEqual(await peer.request("capabilities"), { schedule: false, background: true });
    await rm(join(dir, "fail"));
    assert.equal(await uninstall(peer, "background"), true);
    assert.deepEqual(readCapabilities(state), { schedule: false, background: false });
    await assert.rejects(stat(unit), { code: "ENOENT" });
  } finally {
    socket.close();
    await service.close();
  }
  assert.equal(await setup(choose("Enable both"), "schedule", true), true);
  assert.deepEqual(readCapabilities(state), { schedule: true, background: true });
});
