import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { launch } from "../../extensions/subagents/runtime/tmux.ts";
import { inventory } from "../../extensions/subagents/runtime/runs.ts";
import { read } from "../../extensions/subagents/runtime/store.ts";

async function until(fn) {
  for (let i = 0; i < 100; i++) {
    const value = fn();
    if (value) return value;
    await sleep(150);
  }
  throw Error("Condition not reached: " + fn);
}

test("real Pi parent wakes for a result and a killed tmux child", async (t) => {
  const agentDir = mkdtempSync(join(tmpdir(), "pi-tasks-"));
  const id = randomUUID();
  const root = join(agentDir, "tasks", id);
  Object.assign(process.env, { TMUX_TMPDIR: agentDir, PI_CODING_AGENT_DIR: agentDir, PI_OFFLINE: "1" });
  delete process.env.TMUX;
  const tm = (...args) => spawnSync("tmux", ["-L", "pi-tasks", ...args], { encoding: "utf8" });
  const calls = [];
  const contexts = [];
  const server = createServer(async (req, res) => {
    let data = "";
    for await (const chunk of req) data += chunk;
    const body = JSON.parse(data);
    const input = JSON.stringify(body.messages.at(-1));
    calls.push(input);
    contexts.push(JSON.stringify(body.messages));
    if (input.includes("STALL_TEST")) return;
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    for (const [delta, finish_reason] of [
      [{ role: "assistant", content: "FIXTURE_OK" }, null],
      [{}, "stop"],
    ])
      res.write(
        "data: " +
          JSON.stringify({ id: "fixture", model: "fake", choices: [{ index: 0, delta, finish_reason }] }) +
          "\n\n",
      );
    res.end("data: [DONE]\n\n");
  });
  t.after(() => {
    if (!t.passed) {
      console.log(
        calls.map((x) => x.slice(-180)),
        inventory(root, new Set()).map((r) => [r.pulse, r.result]),
      );
      for (const name of tm("list-sessions", "-F", "#{session_name}").stdout.trim().split("\n"))
        console.log(tm("capture-pane", "-p", "-t", name).stdout.slice(-1200));
    }
    tm("kill-server");
    server.closeAllConnections();
    server.close();
    rmSync(agentDir, { recursive: true, force: true });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  writeFileSync(
    join(agentDir, "models.json"),
    JSON.stringify({
      providers: {
        fixture: {
          baseUrl: "http://127.0.0.1:" + server.address().port + "/v1",
          api: "openai-completions",
          apiKey: "fixture",
          models: [{ id: "fake", name: "Fake" }],
        },
      },
    }),
  );
  const spec = { agentDir, cwd: agentDir, name: "test", model: "fixture/fake", thinking: "off" };
  const bridge = resolve(import.meta.dirname, "../../extensions/subagents/bridge.ts");
  const parent = () =>
    tm(
      "-f",
      "/dev/null",
      "new-session",
      "-d",
      "-s",
      "parent",
      "-c",
      agentDir,
      "pi",
      "-e",
      resolve(import.meta.dirname, "../../extensions/subagents/index.ts"),
      "--session-id",
      id,
      "--model",
      spec.model,
    );
  // The first child can exit just as the parent connects to the same server.
  const serverStart = tm("-f", "/dev/null", "start-server", ";", "set-option", "-s", "exit-empty", "off");
  assert.equal(serverStart.status, 0, serverStart.stderr);
  const a = launch(root, { ...spec, prompt: "CHILD_TEST" }, bridge);
  const first = await until(() => read(join(root, a), "result"));
  assert.equal(first.text, "FIXTURE_OK");
  assert.equal(first.state, "completed");
  const parentStart = parent();
  assert.equal(parentStart.status, 0, parentStart.stderr);
  await until(() => calls.some((c) => c.includes(a)));
  await until(() => existsSync(join(root, a, "acked-done.json")));
  const original = read(join(root, a), "pulse");
  const resumed = launch(root, { ...spec, prompt: "RESUME_TEST", resume: original.file }, bridge);
  const resumedResult = await until(() => read(join(root, resumed), "result"));
  assert.equal(resumedResult.state, "completed");
  assert.equal(read(join(root, resumed), "pulse").childId, original.childId);
  assert.ok(contexts[calls.findIndex((c) => c.includes("RESUME_TEST"))].includes("CHILD_TEST"));
  const fork = launch(root, { ...spec, prompt: "FORK_TEST", fork: original.file }, bridge);
  const b = launch(root, { ...spec, prompt: "STALL_TEST" }, bridge);
  const forkResult = await until(() => read(join(root, fork), "result"));
  assert.equal(forkResult.state, "completed");
  assert.notEqual(read(join(root, fork), "pulse").childId, original.childId);
  assert.ok(contexts[calls.findIndex((c) => c.includes("FORK_TEST"))].includes("RESUME_TEST"));
  await until(() => calls.some((c) => c.includes("STALL_TEST")));
  const pid = Number(tm("list-panes", "-t", "task-" + b, "-F", "#{pane_pid}").stdout);
  assert.ok(Number.isInteger(pid) && pid > 1);
  process.kill(pid, "SIGKILL");
  await until(() => calls.some((c) => c.includes(b) && c.includes("interrupted")));
  await until(() => existsSync(join(root, b, "acked-done.json")));
  assert.equal(calls.filter((c) => c.includes(a)).length, 1);
});
