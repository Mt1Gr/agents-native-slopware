import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

export async function verifyBrowser(extension, cwd) {
  const scripts = resolve(dirname(extension.path), "../../../skills/browsing-web/scripts");
  const cli = join(scripts, "browser.mjs");
  const root = join(cwd, "agents-browser");
  process.env.XDG_DATA_HOME = cwd;
  process.env.SSH_CONNECTION = "test";
  delete process.env.PI_TASK_RUN;
  const server = createServer((_, response) => {
    response.setHeader("Content-Type", "text/html");
    response.end(`<title>Flight</title><input aria-label="Seat" id="seat" style="width:300px;height:80px">
      <script>window.marker = Math.random()</script>`);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const tool = extension.tools.get("browser").definition;
  const ctx = { hasUI: true, ui: { confirm: async () => true } };
  const pi = async (...args) => (await tool.execute("test", { args }, undefined, undefined, ctx)).content[0].text;
  const shell = async (...args) => (await promisify(execFile)(process.execPath, [cli, "other", ...args])).stdout;
  const shutdown = async () => {
    for (const handler of extension.handlers.get("session_shutdown")) await handler({}, ctx);
  };

  async function handoff(run) {
    const marker = await run("eval", "() => window.marker");
    await run("fill", "#seat", "5B");
    const preview = await run("preview", "watch");
    assert.match(await run("snapshot"), /5B/);
    assert.match(await run("preview"), /one hour/);
    await assert.rejects(run("fill", "#seat", "1A"), /Paused/);
    await assert.rejects(run("close"), /Paused/);
    const { chromium } = createRequire(createRequire(cli).resolve("@playwright/cli/playwright-cli.js"))("playwright");
    const viewer = await chromium.launch({ executablePath: chromium.executablePath() });
    try {
      const page = await viewer.newPage();
      await page.goto(preview.match(/http:\/\/127\.0\.0\.1:\d+/)[0]);
      await page.getByRole("option", { name: /Flight/ }).click();
      await page.getByRole("button", { name: "Enable interactive mode" }).click();
      const frame = await page.waitForFunction(() => [...document.images].find(img => img.width > 500 && img.naturalWidth > 500));
      const box = await frame.asElement().boundingBox();
      await page.mouse.click(box.x + box.width * 0.12, box.y + box.height * 0.06);
      for (const key of ["Backspace", "Backspace", "7", "c"]) await page.keyboard.press(key);
      await page.getByRole("button", { name: "Disable interactive mode" }).click();
    } finally { await viewer.close(); }
    assert.match(await run("continue"), /7c/i);
    assert.equal(await run("eval", "() => window.marker"), marker);
  }

  try {
    await pi("open", url, "--account=work");
    await pi("eval", "() => localStorage.setItem('account', 'work')");
    await assert.rejects(shell("open", url), /busy/);
    await assert.rejects(shell("open", url, "--account=Work"), /only by case/);
    await assert.rejects(pi("forget", "Work"), /only by case/);
    await assert.rejects(pi("forget", "work"), /in use/);
    await mkdir(join(cwd, ".playwright"));
    await writeFile(join(cwd, ".playwright/cli.config.json"), JSON.stringify({
      browser: { contextOptions: { storageState: { cookies: [], origins: [
        { origin: url, localStorage: [{ name: "account", value: "global-login" }] },
      ] } } },
    }));
    await shell("open", url, "--account=fresh");
    assert.equal(JSON.parse(await shell("eval", "() => localStorage.getItem('account')")).result, "null");
    await handoff(pi);
    await handoff(shell);
    await shutdown();
    await shell("close");
    process.env.PI_TASK_RUN = cwd;
    await pi("open", url);
    assert.equal(JSON.parse(await pi("eval", "() => localStorage.getItem('account')")).result, "null");
    await shutdown();
    delete process.env.PI_TASK_RUN;
    await pi("open", url);
    assert.match(await pi("eval", "() => localStorage.account"), /work/);
    await pi("close");
    // Delete the selected profile while another session is awaiting approval.
    const { createSession } = await import(pathToFileURL(join(scripts, "runtime.mjs")));
    const pending = createSession();
    try {
      await assert.rejects(pending.run(["open", url, "--account=work"], {
        isolated: true,
        confirm: async () => {
          assert.equal(await pi("forget", "work"), "Profile deleted.");
          return true;
        },
      }), /Profile changed/);
      assert.deepEqual(JSON.parse(await pi("profiles")).profiles, []);
    } finally { await pending.close(); }
    if (process.platform !== "win32") {
      await mkdir(join(cwd, "bin"));
      await writeFile(join(cwd, "bin/op"), "#!/bin/sh\nprintf 'dummy-fixture-42'", { mode: 0o700 });
      process.env.PATH = `${cwd}/bin:${process.env.PATH}`;
      await writeFile(join(root, "credentials.json"), JSON.stringify({ demo: { origin: url, reference: "op://demo/item/field" } }));
      await assert.rejects(pi("open", "https://example.org", "--credential=demo"), /exact origin/);
      await pi("open", url, "--credential=demo");
      const ref = JSON.parse(await pi("snapshot")).snapshot[0].ref;
      ctx.hasUI = false;
      await assert.rejects(pi("credential", ref), /not approved/);
      ctx.hasUI = true;
      await pi("credential", ref);
      assert.equal(JSON.parse(await pi("eval", "() => seat.value.length")).result, "16");
      assert.match(await pi("snapshot"), /<secret>/);
      await pi("goto", "about:blank");
      await assert.rejects(pi("credential", ref), /origin mismatch/);
      await pi("close");
      for (const value of ['dummy"quote', 'dummy\\slash', 'dummy\ttab']) {
        await writeFile(join(cwd, "bin/op"), `#!/bin/sh\nprintf '%s' '${value}'`);
        const result = await pi("open", url, "--credential=demo");
        assert.match(result, /Unsupported credential format.*manual takeover/);
        assert.ok(!result.includes(value));
        await assert.rejects(pi("credential", ref), /Login required/);
        assert.equal(JSON.parse(await pi("eval", "() => seat.value.length")).result, "0");
        await pi("close");
      }
      await writeFile(join(cwd, "bin/op"), "#!/bin/sh\nexit 1");
      assert.match(await pi("open", url, "--credential=demo"), /manual takeover/);
      assert.match(await pi("snapshot"), /Seat/);
    }
  } finally {
    server.close();
    await Promise.all([shutdown(), shell("continue").catch(() => {}).then(() => shell("close"))]);
  }
  assert.deepEqual(await readdir(join(root, "sessions")), []);
}
