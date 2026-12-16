import assert from "node:assert/strict";
import { test } from "node:test";
import {
  contentText, createModels, fauxAssistantMessage as reply, fauxProvider, fauxText, fauxThinking,
  fauxToolCall, getCurrentSystemPrompt, getCurrentTools,
} from "@earendil-works/pi-ai";
import { ModelRegistry, SessionManager } from "@earendil-works/pi-coding-agent";
import { createSideAgent } from "../../extensions/side/agent.ts";

const user = content => ({ role: "user", content, timestamp: Date.now() });
const call = id => fauxToolCall("read", { path: "agent.mjs" }, { id });
const result = id => ({ role: "toolResult", toolName: "read", toolCallId: id, content: [fauxText(`${id} result`)], isError: false, timestamp: Date.now() });
const signal = new AbortController().signal;
const ignore = () => {};

function fixture() {
  const faux = fauxProvider({ models: [{ id: "side", reasoning: true }], tokenSize: { min: 1, max: 1 } });
  const models = createModels();
  models.setProvider(faux.provider);
  const sessionManager = SessionManager.inMemory();
  const ctx = { model: faux.getModel(), modelRegistry: new ModelRegistry(models), sessionManager, cwd: import.meta.dirname };
  const pi = {
    getThinkingLevel: () => "high",
    getActiveTools: () => ["bash", "edit", "write", "read", "grep", "ls", "external"],
    getAllTools: () => ["bash", "edit", "write", "read", "grep", "ls", "find", "external"].map(name => ({
      name, sourceInfo: { path: name === "grep" ? "override.ts" : `builtin:${name}` },
    })),
  };
  return { ctx, pi, faux, sessionManager };
}

test("a tab freezes the projected main conversation, model and reasoning, not partial turns or main instructions", async () => {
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
  for (const stopReason of ["aborted", "length", "error", "pending"]) main.appendMessage(reply("partial", { stopReason }));
  main.appendMessage(reply([call("unfinished"), call("missing")], { stopReason: "toolUse" }));
  main.appendMessage(result("unfinished"));
  const ask = createSideAgent(ctx, pi);
  main.appendMessage(user("later main message"));
  const leaf = main.getLeafId();
  ctx.model = undefined;
  pi.getThinkingLevel = () => "off";
  const requests = [];
  faux.setResponses(["first answer", "second answer"].map(answer => ({ messages }, options, _, model) => {
    requests.push({ messages, reasoning: options.reasoning, model });
    return reply(answer);
  }));
  assert.equal(await ask("side question", signal, ignore), "first answer");
  assert.equal(await ask("follow-up", signal, ignore), "second answer");
  for (const { messages, reasoning, model } of requests) {
    assert.equal(model.id, "side");
    assert.equal(reasoning, "high");
    assert.match(getCurrentSystemPrompt(messages), /reference material/);
    const transcript = JSON.stringify(messages);
    for (const term of ["summary", "after edit", "done result", "complete", "current request", "side question"]) assert.ok(transcript.includes(term), term);
    assert.doesNotMatch(transcript, /before compaction|before edit|main system|partial|orphan|unfinished|missing|later main message/);
  }
  assert.equal(contentText(requests[1].messages.at(-2).content), "first answer");
  assert.equal(requests[1].messages.at(-1).content, "follow-up");
  assert.equal(main.getLeafId(), leaf);
});

test("only enabled native inspection tools run; visible text streams across tool rounds", async () => {
  const { ctx, pi, faux } = fixture();
  const ask = createSideAgent(ctx, pi);
  const requests = [];
  faux.setResponses([
    reply([fauxThinking("secret"), fauxText("Checking"), call("inspect"), fauxToolCall("bash", { command: "true" })], { stopReason: "toolUse" }),
    reply([fauxThinking("private"), fauxText("Answer")]),
    reply("ok"),
  ].map(response => ({ messages }) => {
    requests.push(messages);
    return response;
  }));
  const updates = [];
  assert.equal(await ask("inspect", signal, text => updates.push(text)), "Answer");
  assert.deepEqual(getCurrentTools(requests[0]).map(tool => tool.name).sort(), ["ls", "read"]);
  const results = requests[1].filter(message => message.role === "toolResult");
  assert.match(contentText(results[0].content), /function fixture/);
  assert.equal(results[1].isError, true);
  assert.ok(updates.length > 2);
  assert.equal(updates.at(-1), "Checking\n\nAnswer");
  updates.forEach((text, i) => assert.ok(text.startsWith(updates[i - 1] ?? "")));
  pi.getActiveTools = () => [];
  await ask("again", signal, ignore);
  assert.deepEqual(getCurrentTools(requests[2]), []);
});

test("failed, truncated, empty and cancelled attempts leave no history, even after tools", async () => {
  const { ctx, pi, faux } = fixture();
  const ask = createSideAgent(ctx, pi);
  let final;
  faux.setResponses([
    reply("remember this"), reply(call("discard"), { stopReason: "toolUse" }),
    reply("partial", { stopReason: "error", errorMessage: "provider failure" }),
    reply("partial", { stopReason: "length" }), reply(fauxThinking("private")),
    reply("dangling", { stopReason: "toolUse" }), reply("cancelled"),
    ({ messages }) => { final = messages; return reply("recovered"); },
  ]);
  await ask("keep", signal, ignore);
  await assert.rejects(ask("bad request", signal, ignore), /provider failure/);
  await assert.rejects(ask("bad length", signal, ignore), /length/);
  await assert.rejects(ask("bad empty", signal, ignore), /No complete/);
  await assert.rejects(ask("bad tool", signal, ignore), /No complete/);
  const controller = new AbortController();
  await assert.rejects(ask("bad cancel", controller.signal, () => controller.abort()), { name: "AbortError" });
  await assert.rejects(ask("already cancelled", controller.signal, ignore), { name: "AbortError" });
  assert.equal(await ask("retry", signal, ignore), "recovered");
  assert.deepEqual(final.filter(m => m.role !== "system").map(m => contentText(m.content)), ["[Side conversation begins]\nkeep", "remember this", "retry"]);
});
