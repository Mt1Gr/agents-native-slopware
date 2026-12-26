import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { BACKGROUND_CONTEXT as context, PI_WORKSPACE, Workspace } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { builtInPlugin, owner, TEST_MODEL_PROVIDER, testHarness, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { Worktrees, WorktreeSettings } from "../contract.ts";

const plugin = join(import.meta.dirname, "..");
async function fixture(t) {
  const server = await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER] }, context);
  t.after(() => server.close(context));
  const store = await thingsStore(server.host, context);
  const rows = await store.placesIn(store.pi, context);
  const things = await Promise.all(rows.map(row => store.thing(row.thing, context)));
  const machine = things.find(row => row.kind === ThisDevice.name).thing;
  return { server, store, machine };
}

test("project modes follow the project, not the checkout, and gate sessions on the server", async t => {
  const { server, store, machine } = await fixture(t);
  const cwd = join(server.home, "notes");
  execFileSync("git", ["init", "-qb", "main", cwd]);
  const person = await server.client(await owner(server, context), context);
  const make = (workspace, kind, name, input) => person.root(async ctx =>
    (await (await ctx.get(Workspace, { workspace })).makeWorkspace({ kind, name, input }, ctx)).workspace, context);
  const writing = await make(store.pi, Project.name, "Writing", { machine, folder: cwd });
  const code = await make(store.pi, Project.name, "Code", { machine, folder: cwd });
  const request = (workspace, action, name = "", client = person) => client.root(async ctx => {
    const remote = await ctx.get(Worktrees, { workspace, machine });
    return JSON.parse((await remote.request({ action, cwd, name, paths: [], task: workspace }, ctx)).json);
  }, context);
  assert.equal((await request(writing, "probe")).mode, "auto");
  await person.root(async ctx => {
    const global = await ctx.get(WorktreeSettings, { workspace: PI_WORKSPACE });
    const project = await ctx.get(WorktreeSettings, { workspace: writing });
    await assert.rejects(global.setMode({ mode: "disabled" }, ctx), { code: "forbidden" });
    await assert.rejects(project.setDays({ days: 1 }, ctx), { code: "forbidden" });
    await global.setSetup({ setup: false }, ctx);
    await global.setDays({ days: 12 }, ctx);
    assert.deepEqual((await global.read({}, ctx)).defaults, { setup: false, days: 12 });
    await project.setMode({ mode: "disabled" }, ctx);
  }, context);
  assert.equal((await request(writing, "prepare")).kind, "plain");
  assert.equal((await request(code, "probe")).kind, "git");
  const session = await make(writing, SessionWorkspace.name, "Outline", { model: null, location: { kind: "folder", location: { machine, folder: cwd } } });
  const worker = await server.client({ kind: "worker", session }, context);
  assert.equal((await request(session, "probe", "", worker)).kind, "plain");
  await assert.rejects(request(session, "mode", "enabled", worker), { code: "forbidden" });
  await assert.rejects(request(session, "add", "", worker), { code: "forbidden" });
  await request(writing, "mode", "enabled");
  await person.root(async ctx => {
    const project = await ctx.get(WorktreeSettings, { workspace: writing });
    assert.equal((await project.read({}, ctx)).mode, "enabled");
  }, context);
  assert.equal((await request(session, "probe", "", worker)).kind, "git");
  await request(writing, "mode", "auto");
  assert.equal((await request(writing, "probe")).mode, "auto");
});

test("a plain folder contributes neither Worktrees instructions nor Code Mode tools", async t => {
  const { server, machine } = await fixture(t);
  const worker = await testHarness(server, { plugins: [plugin, builtInPlugin("environments")], location: { machine, folder: server.home } }, context);
  try {
    const code = 'return "mtgr" in tools && "worktrees" in tools.mtgr';
    worker.respond([fauxAssistantMessage(fauxToolCall("codemode", { code }), { stopReason: "toolUse" }), fauxAssistantMessage("ok")]);
    await worker.ask("Outline a chapter", context);
    assert.equal(worker.sections().has("worktrees"), false);
    const [result] = worker.results();
    assert.equal(result.isError, false, result.text);
    assert.match(result.text, /\bfalse\b/);
    assert.deepEqual(worker.errors, []);
  } finally { await worker.close(context); }
});

test("the first prompt names the primary worktree and Code Mode adds a sibling to the shared inventory", async t => {
  const { server, store, machine } = await fixture(t);
  let worker;
  try {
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
  }
});
