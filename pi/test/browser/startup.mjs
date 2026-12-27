import assert from "node:assert/strict";
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DefaultResourceLoader } from "@earendil-works/pi-coding-agent";

test("packaged Pi runs the pinned Playwright CLI with Node", async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-browser-"));
  const loader = new DefaultResourceLoader({
    cwd,
    agentDir: cwd,
    additionalExtensionPaths: [join(import.meta.dirname, "../../extensions/browser/index.ts")],
  });
  await loader.reload();
  const browser = loader.getExtensions().extensions.find((e) => e.tools.has("browser"));
  const node = process.execPath;
  const dataHome = process.env.XDG_DATA_HOME;
  t.after(async () => {
    process.execPath = node;
    if (dataHome === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = dataHome;
    await rm(cwd, { recursive: true, force: true });
  });
  process.env.XDG_DATA_HOME = cwd;
  process.execPath = join(import.meta.dirname, "../../../node_modules/.bin/pi");
  try {
    const tool = browser.tools.get("browser").definition;
    const result = await tool.execute("test", { args: ["--version"] }, undefined, undefined, {});
    const manifest = await import("../../../skills/testing-with-playwright/scripts/package.json", {
      with: { type: "json" },
    });
    assert.equal(result.content[0].text, manifest.default.dependencies["@playwright/cli"]);
  } finally {
    for (const handler of browser.handlers.get("session_shutdown")) await handler({}, {});
  }
});

test("Pi and subagents can discover and unload Browser without its runtime installed", async (t) => {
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
    const browser = extensions.find((e) => e.tools.has("browser"));
    assert.equal(browser.tools.get("browser").definition.parameters.properties.args.type, "array");
    for (const args of [
      ["guide"],
      ["preview"],
      ["manual"],
      ["show"],
      ["profiles"],
      ["attach"],
      ["list", "--all"],
      ["list", "--raw", "--all=true"],
      ["open", "--profile=work"],
      ["open", "--account=work"],
      ["open", "--credential=login"],
      ["open", "--headed"],
    ]) {
      await assert.rejects(browser.tools.get("browser").definition.execute("test", { args }), /headless development/);
    }
    for (const handler of browser.handlers.get("session_start") ?? []) await handler({}, {});
    for (const handler of browser.handlers.get("session_shutdown")) await handler({}, {});
    assert.ok(!(await readdir(cwd)).includes("agents-browser"));
  }
});
