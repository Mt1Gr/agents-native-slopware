import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { builtInPlugin, owner, TEST_MODEL_PROVIDER, testHarness, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { Worktrees } from "../contract.ts";

test("the first prompt names the primary worktree and Code Mode adds a sibling to the shared inventory", async () => {
  const plugin = join(import.meta.dirname, "..");
  const server = await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER] }, context);
  let worker;
  try {
    const store = await thingsStore(server.host, context);
    const rows = await store.placesIn(store.pi, context);
    const things = await Promise.all(rows.map(row => store.thing(row.thing, context)));
    const machine = things.find(row => row.kind === ThisDevice.name).thing;
    const git = (...args) => execFileSync("git", args, { cwd: server.home });
    git("init", "-qb", "main", "api");
    writeFileSync(join(server.home, "api", "t3.json"), JSON.stringify({ scripts: [{ runOnWorktreeCreate: true, command: "echo ready > setup-result" }] }));
    git("-C", "api", "add", ".");
    git("-C", "api", "-c", "commit.gpgsign=false", "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "initial");
    git("clone", "-q", "api", "client");
    const person = await server.client(await owner(server, context), context);
    const location = await person.root(async ctx => {
      const remote = await ctx.get(Worktrees, { workspace: store.pi, machine });
      const { json } = await remote.request({ action: "local", cwd: join(server.home, "api"), task: "", paths: [], name: "" }, ctx);
      return { machine, folder: JSON.parse(json).folder };
    }, context);
    worker = await testHarness(server, { plugins: [plugin, builtInPlugin("environments")], location }, context);
    const code = `
      const w = tools.mtgr.worktrees.worktrees;
      const primary = (await w.list({})).repositories[0];
      await Promise.all([w.add({ paths: ["client"] }), w.add({ paths: ["client"] })]);
      const { repositories } = await w.inspect({});
      return [primary.folder, primary.branch, repositories.length, repositories[1].branch];`;
    const prompt = "Customers have to scroll through every purchase. Let them find an order by number.";
    let naming;
    worker.respond([request => {
      naming = request;
      return fauxAssistantMessage("order-lookup");
    }, fauxAssistantMessage(fauxToolCall("codemode", { code }), { stopReason: "toolUse" }), fauxAssistantMessage("ok")]);
    await worker.ask(prompt, context);
    assert.deepEqual(naming.messages.map(message => message.role), ["system", "user"]);
    assert.equal(naming.messages[1].content, prompt);
    assert.equal(naming.tools?.length ?? 0, 0);
    const [result] = worker.results();
    assert.equal(result.isError, false, result.text);
    assert.ok(result.text.includes(JSON.stringify([location.folder, "order-lookup", 2, "order-lookup"])), result.text);
    assert.equal(readFileSync(join(location.folder, "setup-result"), "utf8"), "ready\n");
    assert.equal(worker.sections().get("worktrees").match(/"setup":/g).length, 2);
    assert.deepEqual(worker.errors, []);
    assert.deepEqual(server.errors, []);
  } finally {
    await worker?.close(context);
    await server.close(context);
  }
});
