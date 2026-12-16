import assert from "node:assert/strict";
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DefaultResourceLoader } from "@earendil-works/pi-coding-agent";

test("Pi and subagents can discover and unload Browser without its runtime installed", async t => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-browser-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const entry = join(cwd, "index.ts");
  await copyFile(join(import.meta.dirname, "../../extensions/browser/index.ts"), entry);
  process.env.XDG_DATA_HOME = cwd;
  for (const child of [false, true]) {
    if (child) process.env.PI_TASK_RUN = cwd;
    const loader = new DefaultResourceLoader({ cwd, agentDir: cwd, additionalExtensionPaths: [entry] });
    await loader.reload();
    const { extensions, errors } = loader.getExtensions();
    assert.deepEqual(errors, []);
    const browser = extensions.find(e => e.tools.has("browser"));
    assert.equal(browser.tools.get("browser").definition.parameters.properties.args.type, "array");
    for (const handler of browser.handlers.get("session_start") ?? []) await handler({}, {});
    for (const handler of browser.handlers.get("session_shutdown")) await handler({}, {});
    assert.ok(!(await readdir(cwd)).includes("agents-browser"));
  }
});
