import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { sandbox, until } from "../subagents/support/pi.mjs";

const toolPreview = resolve(import.meta.dirname, "../../extensions/ui-transcript/index.ts");
const subagents = resolve(import.meta.dirname, "../../extensions/subagents/index.ts");

async function capture(pi, label, marker, socket = "parent") {
  const screen = await until(label, () => {
    const text = pi.tm(socket, "capture-pane", "-p");
    return text.includes(marker) && text.includes("fake") && text;
  });
  if (process.env.EVIDENCE) {
    const dir = resolve(process.env.EVIDENCE, "coexistence");
    mkdirSync(dir, { recursive: true });
    writeFileSync(resolve(dir, label + ".txt"), screen);
  }
  assert.doesNotMatch(
    screen,
    /failed to load|extension error|uncaught|unhandled rejection|TypeError:|conflict detected/i,
  );
  return screen;
}

test("Subagents wakes the parent between previews and the child keeps its own previews", async (t) => {
  const pi = await sandbox(t, {
    subagents: false,
    extensions: [toolPreview, subagents],
    settings: { defaultTools: ["+codemode"], codemode: { mode: "only" } },
  });
  pi.tm("parent", "resize-window", "-x", "110", "-y", "150");
  async function script(request, code) {
    request.call("codemode", { code });
    const result = await pi.tool();
    assert.match(result.input, /Script completed/);
    return result;
  }
  const nonce = randomUUID();
  writeFileSync(resolve(pi.dir, "challenge"), nonce);
  const start = await script(pi.start, 'text("before delegation")');
  const launched = await script(start, 'return await tools.task({name:"reader",prompt:"READ_CHALLENGE"})');
  const run = JSON.parse(launched.input.slice(launched.input.indexOf("{")));
  assert.equal(run.state, "starting");
  launched.say("Waiting for the reader.");

  const child = await pi.input("READ_CHALLENGE");
  const data = await script(child, 'return await tools.read({path:"challenge"})');
  assert.ok(data.input.includes(nonce));
  const check = await script(data, 'return await tools.bash({command:"cat challenge"})');
  assert.ok(check.input.includes(nonce));
  const childScreen = await capture(pi, "child", "1 command", "pi-tasks");
  // Pi can finish its tmux startup check between calls. A warning ends the branch.
  assert.match(
    childScreen,
    /▸ (?:1 read · 1 command|Read challenge\n\n Warning: tmux extended-keys is off\.[^\n]*\n[^\n]*restart tmux\.\n\n ▸ 1 command)/,
  );
  assert.doesNotMatch(childScreen, /▸ task/);
  check.say(nonce);

  const { q, row } = await pi.wake(run, "completed");
  assert.equal(row.text, nonce);
  const status = await script(q, "await tools.task_status({}); return await tools.task_status({})");
  assert.ok(status.input.includes(run.id) && status.input.includes("completed"));
  const end = await script(status, `await tools.write({path:"receipt",content:"${row.text}"})`);
  assert.equal(readFileSync(resolve(pi.dir, "receipt"), "utf8"), nonce);
  end.say("Receipt verified.");
  await pi.ack(run);

  const parent = await capture(pi, "parent", "Receipt verified.");
  pi.tm("parent", "send-keys", "C-o");
  const expanded = await capture(pi, "expanded", "Tool output: expanded");
  assert.match(
    expanded,
    /tools\.task\([\s\S]*Task updates[\s\S]*tools\.task_status[\s\S]*tools\.task_status[\s\S]*tools\.write/,
  );
  pi.tm("parent", "send-keys", "C-o");
  const collapsed = await capture(pi, "collapsed", "▸ Wrote receipt");
  pi.tm("parent", "send-keys", "/reload", "Enter");
  const reloaded = await capture(pi, "reload", "Reloaded keybindings");
  assert.deepEqual(pi.runIds(), [run.id]);
  for (const screen of [parent, collapsed, reloaded]) {
    const notice = `reader · completed · ${nonce}`;
    const [before, after, duplicate] = screen.split(notice);
    assert.ok(after && duplicate === undefined, "expected one child completion notice");
    assert.match(before, /▸ 1 script[\s\S]*▸ task/);
    assert.match(after, /▸ task_status × 2[\s\S]*▸ Wrote receipt/);
  }
});

test("direct Bash updates with a reused ID leave a completed Code Mode write unchanged", async (t) => {
  const pi = await sandbox(t, {
    subagents: false,
    extensions: [toolPreview],
    settings: { codemode: { mode: "on" } },
  });
  pi.tm("parent", "resize-window", "-x", "110", "-y", "60");
  function call(request, name, args) {
    assert.ok(request.names.includes(name));
    request.toolDelta(
      [{ index: 0, id: "call_reused", type: "function", function: { name, arguments: JSON.stringify(args) } }],
      true,
    );
  }
  call(pi.start, "codemode", { code: 'await tools.write({path:"proof",content:"saved"})' });
  const next = await pi.tool();
  assert.equal(readFileSync(resolve(pi.dir, "proof"), "utf8"), "saved");
  const before = await capture(pi, "write", "▸ Wrote proof");
  // Only Bash output (not the command line) contains the contiguous marker.
  call(next, "bash", {
    command: "echo BASH_'RUNNING'; while [ ! -f release ]; do sleep 0.1; done; echo done",
    timeout: 20,
  });
  const running = await capture(pi, "bash-running", "Running echo BASH_");
  assert.doesNotMatch(running, /BASH_RUNNING/);
  writeFileSync(resolve(pi.dir, "release"), "");
  const result = await pi.tool();
  assert.match(result.input, /BASH_RUNNING\s+done/);
  result.say("Bash finished.");
  const finished = await capture(pi, "bash-finished", "Bash finished.");
  const summaries = (screen) => screen.split("\n").filter((line) => line.includes("▸ Wrote proof"));
  assert.deepEqual(summaries(running), summaries(before));
  assert.deepEqual(summaries(finished), []);
  assert.match(finished, /▸ 1 write · 1 command\n\n Bash finished/);
});
