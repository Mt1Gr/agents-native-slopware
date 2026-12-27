import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createModels } from "@earendil-works/pi-ai/models";
import { fauxProvider, fauxToolCall, fauxAssistantMessage as reply } from "@earendil-works/pi-ai/providers/faux";
import { defineTool } from "@earendil-works/pi-durable";
import { obj } from "@earendil-works/pi-schema";
import { subscriptionModels } from "../../extensions/background/models.mjs";
import { openRunner } from "../../extensions/background/runner.mjs";
import { supervisor } from "../../extensions/background/supervisor.mjs";
import { until } from "../subagents/support/pi.mjs";

const ask = reply(fauxToolCall("ask_supervisor", { question: "Which branch?" }), { stopReason: "toolUse" });

async function fixture(t, responses) {
  const cwd = await mkdtemp(join(tmpdir(), "pi-runner-"));
  const models = createModels();
  const faux = fauxProvider({ models: [{ id: "one" }, { id: "two" }] });
  models.setProvider(faux.provider);
  faux.setResponses(responses);
  const job = { cwd, run: randomUUID(), provider: "faux", model: "one", prompt: "Review", maxTurns: 4 };
  const log = [];
  const tools = [
    defineTool({
      name: "inspect",
      description: "Inspect files",
      parameters: obj({}),
      async execute() {
        return { output: [{ type: "text", text: "clean" }] };
      },
    }),
  ];
  let runner;
  t.after(async () => {
    await runner?.close();
    await rm(cwd, { recursive: true, force: true });
  });
  async function open() {
    await runner?.close();
    const pending = Promise.withResolvers();
    runner = await openRunner({
      path: join(cwd, "agent.sqlite"),
      models,
      job,
      tools,
      activity(text) {
        log.push(text);
      },
      round() {
        log.push("round");
      },
      question(id, text) {
        pending.resolve({ id, text });
      },
    });
    return { ...runner, pending: pending.promise };
  }
  return { open, job, log, faux };
}

test("reopen a question, steer once, change model, replay the answer and continue history", async (t) => {
  const requests = [];
  const { open, job, log, faux } = await fixture(t, [
    reply(fauxToolCall("inspect", {}), { stopReason: "toolUse" }),
    ask,
    (_ctx, _, _state, model) => {
      requests.push(model.id);
      return reply("Reviewed");
    },
    (ctx) => {
      requests.push(ctx.messages);
      return reply("Next");
    },
  ]);
  const first = await open();
  const question = await first.pending;
  assert.equal(question.text, "Which branch?");
  await first.model("faux", "two");
  await first.steer("Be brief", "1");
  const resumed = await open();
  assert.deepEqual(await resumed.pending, question);
  await resumed.steer("Be brief", "1");
  await resumed.answer(question.id, "main");
  assert.equal(await resumed.done, "Reviewed");
  assert.deepEqual(log, ["round", "inspect", "round"]);
  assert.equal(requests[0], "two");
  await assert.rejects(resumed.steer("Too late", "2"), /ended/);
  assert.equal(await (await open()).done, "Reviewed");
  assert.equal(faux.state.callCount, 3);
  job.run = randomUUID();
  job.prompt = "Continue";
  assert.equal(await (await open()).done, "Next");
  const messages = requests[1];
  assert.deepEqual(
    messages.filter((m) => m.role === "user").map((m) => m.content),
    ["Review", "Be brief", "Continue"],
  );
  assert.deepEqual(
    messages.filter((m) => m.role === "toolResult").map((m) => m.content[0].text),
    ["clean", "main"],
  );
});

test("a steer accepted during a final response is answered before done", async (t) => {
  const started = Promise.withResolvers();
  const response = Promise.withResolvers();
  const { open } = await fixture(t, [
    () => {
      started.resolve();
      return response.promise;
    },
    reply("Revised"),
  ]);
  const runner = await open();
  await started.promise;
  await runner.steer("Revise", "1");
  response.resolve(reply("Original"));
  assert.equal(await runner.done, "Revised");
  assert.equal(await (await open()).done, "Revised");
});

test("stop cancels a parked question permanently", async (t) => {
  const { open } = await fixture(t, [ask]);
  const runner = await open();
  const { id } = await runner.pending;
  await runner.stop();
  await assert.rejects(runner.done, /aborted/);
  await assert.rejects(runner.answer(id, "late"), /closed/);
  await assert.rejects((await open()).done, /aborted/);
});

test("a tool round at the assignment limit rejects done", async (t) => {
  const { open, job } = await fixture(t, [reply(fauxToolCall("inspect", {}), { stopReason: "toolUse" })]);
  job.maxTurns = 1;
  await assert.rejects((await open()).done, /turn_limit/);
});

function stream(item) {
  const events = [
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { status: "completed", output: [item] } },
  ];
  return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), {
    headers: { "Content-Type": "text/event-stream" },
  });
}

test("expired OAuth and endpoint 401 pause the same assignment without losing a reply", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "pi-subscription-"));
  const peer = { owner: { session: "test", tree: dir }, profile: dir };
  const signIn = (access) =>
    writeFile(
      join(dir, "auth.json"),
      JSON.stringify({
        openai: {
          type: "oauth",
          access: access || "expired",
          refresh: "old",
          expires: access ? Date.now() + 3600000 : 0,
          clientId: "test",
        },
      }),
    );
  const calls = [];
  const inputs = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (String(url) === "https://auth.openai.com/api/accounts/oauth/token") {
      calls.push("refresh");
      return Response.json({ error: "invalid_grant" }, { status: 400 });
    }
    assert.equal(String(url), "https://api.openai.com/v1/responses");
    calls.push(new Headers(options.headers).get("authorization"));
    inputs.push(JSON.parse(options.body).input);
    switch (inputs.length) {
      case 1:
        await writeFile(join(dir, "auth.json"), JSON.stringify({ openai: { type: "api_key", key: "stored-key" } }));
        return stream({
          type: "function_call",
          id: "fc_read",
          call_id: "call_read",
          name: "read",
          arguments: JSON.stringify({ path: "note" }),
        });
      case 2:
        return stream({
          type: "function_call",
          id: "fc_one",
          call_id: "call_one",
          name: "ask_supervisor",
          arguments: JSON.stringify({ question: "Which branch?" }),
        });
      case 3:
        return Response.json({ error: { message: "revoked" } }, { status: 401 });
      case 4:
        return stream({ type: "message", id: "msg_one", content: [{ type: "output_text", text: "Reviewed" }] });
      default:
        return Response.json({ error: { message: "ordinary error" } }, { status: 400 });
    }
  });
  const start = () => {
    const service = supervisor(dir, () => {}, Date.now);
    service.pump();
    return service;
  };
  let service = start();
  t.after(async () => {
    await service.close();
    await rm(dir, { recursive: true, force: true });
  });
  await signIn("");
  const model = (await subscriptionModels(dir)).getModels("openai")[0].id;
  const plan = {
    provider: "openai",
    model,
    profile: dir,
    name: "Review",
    prompt: "Review",
    commands: [],
    base: null,
    minutes: 1,
    maxTurns: 5,
  };
  const job = await service.request(peer, { action: "start", key: "test", plan }, true);
  const current = () => service.get(job.id, peer);
  const act = (action, data) =>
    service.request(peer, { action, agent: job.id, revision: current().revision, ...data }, true);
  async function expect(status) {
    await until(status, () => !["queued", "running"].includes(current().status));
    assert.equal(current().status, status, `${current().status}: ${current().result}`);
    assert.equal(current().run, job.run);
  }
  await expect("paused");
  assert.deepEqual(calls, ["refresh"]);
  assert.ok(!existsSync(join(dir, `${job.id}.sqlite`)));
  await writeFile(join(dir, "note"), "original");
  await signIn("fresh");
  await act("retry");
  await expect("paused");
  assert.deepEqual(calls, ["refresh", "Bearer fresh"]);
  await writeFile(join(dir, "note"), "changed");
  await signIn("second");
  await act("retry");
  await expect("waiting");
  await signIn("");
  await act("answer", { question: current().question.id, value: "branch-main" });
  await expect("paused");
  assert.deepEqual(calls, ["refresh", "Bearer fresh", "Bearer second", "refresh"]);
  await signIn("revoked");
  await act("retry");
  await expect("paused");
  await service.close();
  await signIn("restored");
  service = start();
  await act("retry");
  await expect("finished");
  assert.equal(current().result, "Reviewed");
  assert.equal(current().rounds, 2);
  assert.equal(current().activity.filter((line) => line === "read").length, 1);
  assert.deepEqual(calls, ["refresh", "Bearer fresh", "Bearer second", "refresh", "Bearer revoked", "Bearer restored"]);
  assert.deepEqual(inputs[3], inputs[2]);
  assert.deepEqual(
    inputs[3].filter((item) => item.type === "function_call_output").map((item) => item.output),
    ["original", "branch-main"],
  );
  await act("follow", { value: "Follow up" });
  await until("failure", () => current().status === "failed");
  assert.match(current().result, /ordinary error/);
});
