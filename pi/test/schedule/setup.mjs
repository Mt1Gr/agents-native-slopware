import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

test("setup repairs a packaged Pi unit using the Node executable behind the PATH shim", async t => {
  const dir = await mkdtemp(join(tmpdir(), "pi-setup-"));
  const node = process.execPath;
  const { PATH, XDG_CONFIG_HOME } = process.env;
  t.after(async () => {
    process.execPath = node;
    process.env.PATH = PATH;
    if (XDG_CONFIG_HOME === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = XDG_CONFIG_HOME;
    await rm(dir, { recursive: true, force: true });
  });
  process.env.XDG_CONFIG_HOME = dir;
  const { unit } = await import("../../extensions/schedule/protocol.mjs");
  const { setup } = await import("../../extensions/schedule/setup.ts");
  await symlink(node, join(dir, "node"));
  await writeFile(join(dir, "systemctl"), '#!/bin/sh\necho "$@" >> "$XDG_CONFIG_HOME/calls"\n', { mode: 0o700 });
  process.env.PATH = `${dir}:${PATH}`;
  process.execPath = "/usr/lib/pi-coding-agent/pi";
  await mkdir(dirname(unit), { recursive: true });
  await writeFile(unit, `# Managed by Pi Schedule\nExecStart="${process.execPath}" "service.mjs"\n`);
  const enable = () => "Enable service";
  await setup({ ui: { select: enable, custom: enable } });
  const contents = await readFile(unit, "utf8");
  assert.ok(contents.includes(`ExecStart="${node}" "`), contents);
  assert.match(await readFile(join(dir, "calls"), "utf8"), /--user restart pi-schedule\.service/);
});
