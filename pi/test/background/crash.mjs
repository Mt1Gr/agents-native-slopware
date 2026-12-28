import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { warnIfSlow } from "../../../test/slow.mts";
import { writeCapabilities } from "../../automation/capabilities.mjs";
import { client } from "../../automation/protocol.mjs";

test("SIGKILL during a trusted command parks the assignment instead of repeating it", async (t) => {
  warnIfSlow(t, 15);
  const dir = mkdtempSync(join(tmpdir(), "pi-command-"));
  writeCapabilities(dir, { schedule: false, background: true });
  const path = join(dir, "scheduler.sock");
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: "pipe" }).trim();
  git("init", "-b", "main");
  git("-c", "user.name=Test", "-c", "user.email=test@example.org", "commit", "--allow-empty", "-m", "fixture");
  const command = "echo ran >> receipt; sleep 1";
  const script = `
    import { serve } from './service.mjs';
    import { openRunner } from '../extensions/background/runner.mjs';
    import { createModels } from '@earendil-works/pi-ai/models';
    import { fauxProvider, fauxToolCall, fauxAssistantMessage } from '@earendil-works/pi-ai/providers/faux';
    const [dir, path, command] = process.argv.slice(1);
    const models = createModels(), faux = fauxProvider({ models: [{ id: 'one' }] });
    models.setProvider(faux.provider);
    models.settleCredentialWrites = async () => {};
    faux.setResponses([fauxAssistantMessage(fauxToolCall('bash', { command }), { stopReason: 'toolUse' })]);
    await serve(dir, path, Date.now, { openRunner, subscriptionModels: async () => models });
    process.send('ready');`;
  let child, socket;
  t.after(async () => {
    socket?.close();
    if (child?.kill()) await once(child, "exit");
    rmSync(dir, { recursive: true, force: true });
  });
  async function open() {
    child = spawn(process.execPath, ["--input-type=module", "-e", script, dir, path, command], {
      cwd: resolve(import.meta.dirname, "../../automation"),
      stdio: ["ignore", "ignore", "inherit", "ipc"],
    });
    await once(child, "message");
    socket = client(
      path,
      () => {},
      () => {},
    );
    const token = await socket.request("hello", {
      session: "A",
      file: join(dir, "a.jsonl"),
      cwd: dir,
      tree: dir,
      profile: dir,
    });
    return (action, data) => socket.request("background", { token, action, api: 2, ...data });
  }
  const start = await open();
  const { id } = await start("start", {
    key: "launch",
    plan: {
      name: "Test",
      prompt: "Run once",
      model: "one",
      provider: "faux",
      base: git("rev-parse", "HEAD"),
      commands: [command],
      minutes: 1,
      maxTurns: 3,
      profile: dir,
    },
  });
  const receipt = join(dir, id, "receipt");
  while (!existsSync(receipt)) await sleep(10);
  child.kill("SIGKILL");
  await once(child, "exit");
  const recovered = await open();
  const row = await recovered("get", { agent: id });
  assert.equal(row.status, "review");
  assert.ok(row.result.includes(command));
  await assert.rejects(recovered("review", { agent: id, revision: row.revision }), /unavailable/);
  assert.equal(readFileSync(receipt, "utf8"), "ran\n");
});
