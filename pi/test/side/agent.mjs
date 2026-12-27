import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  contentText,
  createModels,
  fauxProvider,
  fauxText,
  fauxThinking,
  fauxToolCall,
  getCurrentSystemPrompt,
  getCurrentTools,
  fauxAssistantMessage as reply,
} from "@earendil-works/pi-ai";
import { getLastAssistantUsage, ModelRegistry, SessionManager } from "@earendil-works/pi-coding-agent";
import { createSideAgent } from "../../extensions/side/agent.ts";
import { openPane } from "../../extensions/side/pane.ts";

const user = (content) => ({ role: "user", content, timestamp: Date.now() });
const call = (id) => fauxToolCall("read", { path: "agent.mjs" }, { id });
const result = (id) => ({
  role: "toolResult",
  toolName: "read",
  toolCallId: id,
  content: [fauxText(`${id} result`)],
  isError: false,
  timestamp: Date.now(),
});
const signal = new AbortController().signal;
const ignore = () => {};

function fixture() {
  const faux = fauxProvider({ models: [{ id: "side", reasoning: true }], tokenSize: { min: 1, max: 1 } });
  const models = createModels();
  models.setProvider(faux.provider);
  const sessionManager = SessionManager.inMemory();
  const ctx = {
    model: faux.getModel(),
    modelRegistry: new ModelRegistry(models),
    sessionManager,
    cwd: import.meta.dirname,
    isProjectTrusted: () => false,
  };
  const pi = {
    getFlag: () => undefined,
    getThinkingLevel: () => "high",
    getActiveTools: () => ["bash", "edit", "write", "read", "grep", "ls", "external"],
    getAllTools: () =>
      ["bash", "edit", "write", "read", "grep", "ls", "find", "external"].map((name) => ({
        name,
        sourceInfo: { path: name === "grep" ? "override.ts" : `builtin:${name}` },
      })),
  };
  return { ctx, pi, faux, sessionManager };
}

test("Side refreshes main's projection but keeps its model and reasoning and excludes incomplete exchanges", async (t) => {
  const { ctx, pi, faux, sessionManager: main } = fixture();
  main.appendMessage(user("before compaction"));
  const kept = main.appendMessage(user("before edit"));
  main.appendCompaction("summary", kept, 500);
  main.appendContextEdit(kept, { content: "after edit" });
  main.appendMessage({ role: "system", content: "main system", timestamp: Date.now() });
  main.appendMessage(reply(call("done"), { stopReason: "toolUse" }));
  main.appendMessage(result("done"));
  main.appendMessage(result("orphan"));
  main.appendMessage(reply("complete"));
  main.appendMessage(user("current request"));
  for (const stopReason of ["aborted", "length", "error", "pending"])
    main.appendMessage(reply("partial", { stopReason }));
  main.appendMessage(reply([call("unfinished"), call("missing")], { stopReason: "toolUse" }));
  main.appendMessage(result("unfinished"));
  const ask = createSideAgent(ctx, pi);
  t.after(ask.dispose);
  ctx.model = undefined;
  pi.getThinkingLevel = () => "off";
  const requests = [];
  faux.setResponses(
    ["first answer", "second answer"].map((answer) => ({ messages }, options, _, model) => {
      requests.push({ messages, reasoning: options.reasoning, model });
      return reply(answer);
    }),
  );
  assert.equal(await ask("side question", signal, ignore), "first answer");
  const leaf = main.appendMessage(user("later main message"));
  assert.equal(await ask("follow-up", signal, ignore), "second answer");
  assert.doesNotMatch(JSON.stringify(requests[0].messages), /later main message/);
  assert.match(JSON.stringify(requests[1].messages), /later main message/);
  for (const { messages, reasoning, model } of requests) {
    assert.equal(model.id, "side");
    assert.equal(reasoning, "high");
    assert.match(getCurrentSystemPrompt(messages), /reference material/);
    const transcript = JSON.stringify(messages);
    for (const term of ["summary", "after edit", "done result", "complete", "current request", "side question"])
      assert.ok(transcript.includes(term), term);
    assert.doesNotMatch(transcript, /before compaction|before edit|main system|partial|orphan|unfinished|missing/);
  }
  assert.equal(contentText(requests[1].messages.at(-2).content), "first answer");
  assert.equal(requests[1].messages.at(-1).content, "follow-up");
  assert.equal(main.getLeafId(), leaf);
});

test("promotion preserves literal questions and billing without importing main's context size", async (t) => {
  const { ctx, pi, faux } = fixture();
  const dir = mkdtempSync(join(tmpdir(), "side-save-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  ctx.sessionManager = SessionManager.create(ctx.cwd, dir);
  ctx.sessionManager.appendMessage(user("Long main transcript. ".repeat(20000)));
  const ask = createSideAgent(ctx, pi);
  t.after(ask.dispose);
  faux.setResponses([reply("First"), reply("Second")]);
  const literal = "[Side conversation begins]\nKeep this line";
  await ask("Question", signal, ignore);
  await ask(literal, signal, ignore);
  const saved = SessionManager.open(ask.save().getSessionFile());
  const messages = saved.buildSessionProjection().messages;
  assert.deepEqual(
    messages.map((m) => contentText(m.content)),
    ["Question", "First", literal, "Second"],
  );
  assert.equal(getLastAssistantUsage(saved.getBranch()), undefined);
  const billed = saved.getEntries().filter((e) => e.type === "usage");
  assert.equal(billed.length, 2);
  assert.ok(billed.every((e) => e.usage.totalTokens > 100000));
});

test("Side runs enabled tools without falling back to shadowed builtins and streams across tool rounds", async (t) => {
  const { ctx, pi, faux } = fixture();
  const ask = createSideAgent(ctx, pi);
  t.after(ask.dispose);
  const requests = [];
  faux.setResponses(
    [
      reply(
        [fauxThinking("secret"), fauxText("Checking"), call("inspect"), fauxToolCall("bash", { command: "true" })],
        { stopReason: "toolUse" },
      ),
      reply([fauxThinking("private"), fauxText("Answer")]),
      reply("ok"),
    ].map((response) => ({ messages }) => {
      requests.push(messages);
      return response;
    }),
  );
  const updates = [];
  assert.equal(await ask("inspect", signal, (text) => updates.push(text)), "Answer");
  assert.deepEqual(
    getCurrentTools(requests[0])
      .map((tool) => tool.name)
      .sort(),
    ["bash", "edit", "ls", "read", "write"],
  );
  const results = requests[1].filter((message) => message.role === "toolResult");
  assert.match(contentText(results[0].content), /function fixture/);
  assert.equal(results[1].isError, false);
  assert.ok(updates.length > 2);
  assert.equal(updates.at(-1), "Checking\n\nAnswer");
  for (const [i, text] of updates.entries()) assert.ok(text.startsWith(updates[i - 1] ?? ""));
  pi.getActiveTools = () => [];
  await ask("again", signal, ignore);
  assert.deepEqual(getCurrentTools(requests[2]), []);
});

test("failed, truncated, empty and cancelled attempts leave no history, even after tools", async (t) => {
  const { ctx, pi, faux } = fixture();
  const ask = createSideAgent(ctx, pi);
  t.after(ask.dispose);
  let final;
  faux.setResponses([
    reply("remember this"),
    reply(call("discard"), { stopReason: "toolUse" }),
    reply("partial", { stopReason: "error", errorMessage: "provider failure" }),
    reply("partial", { stopReason: "length" }),
    reply(fauxThinking("private")),
    reply("dangling", { stopReason: "toolUse" }),
    reply("cancelled"),
    ({ messages }) => {
      final = messages;
      return reply("recovered");
    },
  ]);
  await ask("keep", signal, ignore);
  await assert.rejects(ask("bad request", signal, ignore), /provider failure/);
  await assert.rejects(ask("bad length", signal, ignore), /length/);
  await assert.rejects(ask("bad empty", signal, ignore), /No complete/);
  await assert.rejects(ask("bad tool", signal, ignore), /No complete/);
  const controller = new AbortController();
  await assert.rejects(
    ask("bad cancel", controller.signal, () => controller.abort()),
    { name: "AbortError" },
  );
  await assert.rejects(ask("already cancelled", controller.signal, ignore), { name: "AbortError" });
  assert.equal(await ask("retry", signal, ignore), "recovered");
  assert.deepEqual(
    final.filter((m) => m.role !== "system").map((m) => contentText(m.content)),
    ["[Side conversation begins]\nkeep", "remember this", "retry"],
  );
});

test("Herdr and Rex launch Pi beside the caller with literal session paths", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "side ' $HOME-"));
  const env = process.env;
  const columns = process.stdout.columns;
  t.after(() => {
    process.env = env;
    process.stdout.columns = columns;
    rmSync(dir, { recursive: true, force: true });
  });
  process.stdout.columns = 140;
  process.env = { PATH: `${dir}:${env.PATH}`, HC_TERMINAL_ID: "t2" };
  const script = (name, text) => writeFileSync(join(dir, name), `#!/bin/sh\n${text}\n`, { mode: 0o700 });
  script("pi", 'printf "%s\\n" "$PWD" "$@" > result');
  script(
    "herdr-app",
    `if [ "$1" = ls ]; then
    echo '{"spaces":[{"tabs":[{"terminals":[{"terminal":"t1","pane":"other"},{"terminal":"t2","pane":"mine"}]}]}]}'
  else
    [ "$1 $2 $3 $4 $5 $6 $7" = 'do pane.split --direction right --pane mine --argv' ] || exit 1
    node -e 'const [bin,...args] = JSON.parse(process.argv[1]); require("node:child_process").execFileSync(bin,args)' "$8"
  fi`,
  );
  script(
    "rex",
    `[ "$1 $2 $3 $4 $5 $6 $7 $8" = 'split --block b3 --split below --shell=none --focus=true --' ] || exit 1
  shift 8
  exec "$@"`,
  );
  const file = join(dir, "session $(exit 1).jsonl");
  assert.equal(await openPane(dir, file), true);
  assert.equal(readFileSync(join(dir, "result"), "utf8"), `${dir}\n--session\n${file}\n`);
  process.env.REX_BLOCK = "b3";
  assert.equal(await openPane(dir, file), false);
  delete process.env.HC_TERMINAL_ID;
  process.stdout.columns = 139;
  assert.equal(await openPane(dir, file + ".next"), true);
  assert.equal(readFileSync(join(dir, "result"), "utf8"), `${dir}\n--session\n${file}.next\n`);
  delete process.env.REX_BLOCK;
  process.env.HERDR_PANE_ID = "w1:p1";
  process.env.FIXTURE = dir;
  script(
    "herdr",
    `set -e
  cd "$FIXTURE"
  if [ "$2" = split ]; then
    [ "$1 $2 $3 $4 $5 $6 $7" = 'pane split --current --direction down --focus --cwd' ]
    [ "$8" = "$FIXTURE" ] && [ "$9" = --env ] || exit 1
    printf %s "\${10}" > launch
    echo '{"result":{"pane":{"pane_id":"w1:p9"}}}'
  else
    [ "$1 $2 $3" = 'pane run w1:p9' ]
    exec env "$(cat launch)" sh -c "$4"
  fi`,
  );
  assert.equal(await openPane(dir, file), true);
  assert.equal(readFileSync(join(dir, "result"), "utf8"), `${dir}\n--session\n${file}\n`);
  script("herdr", `echo '{"result":{"pane":{"pane_id":"w1:p1"}}}'`);
  assert.equal(await openPane(dir, file), false);
});
