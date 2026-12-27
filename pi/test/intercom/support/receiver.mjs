import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { sandbox, until } from "../../subagents/support/pi.mjs";

export async function receiver(t, { humanFirst, retry } = {}) {
  const upstream = process.env.PI_TEST_INTERCOM;
  const extension = upstream
    ? resolve(upstream, "index.ts")
    : resolve(import.meta.dirname, "../../../extensions/intercom/index.ts");
  const cli = upstream
    ? resolve(upstream, "cli.mjs")
    : resolve(import.meta.dirname, "../../../vendor/pi-intercom/cli.mjs");
  const pi = await sandbox(t, {
    subagents: false,
    extensions: [extension],
    settings: retry ? { retry: { enabled: true, maxRetries: 2, baseDelayMs: 4000 } } : {},
    setup(dir) {
      if (!humanFirst) return;
      mkdirSync(join(dir, "intercom"));
      writeFileSync(join(dir, "intercom/config.json"), JSON.stringify({ busyDelivery: "human-first" }));
    },
  });
  const pane = () => pi.tm("parent", "capture-pane", "-p", "-t", "main");
  const keys = (...args) => pi.tm("parent", "send-keys", "-t", "main", ...args);
  function run(...args) {
    const result = spawnSync("node", [cli, ...args, "--json"], {
      env: { PATH: process.env.PATH, HOME: pi.dir, PI_CODING_AGENT_DIR: pi.dir, PI_INTERCOM_SCOPE_ID: pi.id },
      encoding: "utf8",
      timeout: 8000,
    });
    assert.ifError(result.error);
    assert.ok(result.stdout, result.stderr);
    const reply = JSON.parse(result.stdout);
    assert.equal(result.status, reply.ok ? 0 : 1, result.stderr);
    return reply;
  }
  await until("Pi registered with Intercom", () => run("list").sessions?.some((s) => s.id === pi.id));
  function send(text, ...flags) {
    const result = run("send", "--to", pi.id, "--text", text, ...flags);
    pi.record("cli-send", { text, flags, result });
    return result;
  }
  async function quiet() {
    await sleep(400);
    assert.deepEqual(
      pi.queue.map((r) => r.input),
      [],
      "unexpected model turn",
    );
  }
  return { ...pi, pane, keys, send, quiet };
}
