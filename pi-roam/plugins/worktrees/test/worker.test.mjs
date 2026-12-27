import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { BACKGROUND_CONTEXT as context, PI_WORKSPACE, Workspace } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
  builtInPlugin,
  owner,
  TEST_MODEL_PROVIDER,
  testHarness,
  testServer,
  thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { Worktrees, WorktreeSettings } from "../contract.ts";

const plugin = join(import.meta.dirname, "..");
async function fixture(t) {
  const server = await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER] }, context);
  t.after(() => server.close(context));
  const store = await thingsStore(server.host, context);
  const rows = await store.placesIn(store.pi, context);
  const things = await Promise.all(rows.map((row) => store.thing(row.thing, context)));
  const machine = things.find((row) => row.kind === ThisDevice.name).thing;
  return { server, store, machine };
}

test("project modes follow the project, not the checkout, and gate sessions on the server", async (t) => {
  const { server, store, machine } = await fixture(t);
  const cwd = join(server.home, "notes");
  execFileSync("git", ["init", "-qb", "main", cwd]);
  const person = await server.client(await owner(server, context), context);
  const make = (workspace, kind, name, input) =>
    person.root(
      async (ctx) =>
        (await (await ctx.get(Workspace, { workspace })).makeWorkspace({ kind, name, input }, ctx)).workspace,
      context,
    );
  const writing = await make(store.pi, Project.name, "Writing", { machine, folder: cwd });
  const code = await make(store.pi, Project.name, "Code", { machine, folder: cwd });
  const request = (workspace, action, name = "", client = person) =>
    client.root(async (ctx) => {
      const remote = await ctx.get(Worktrees, { workspace, machine });
      return JSON.parse((await remote.request({ action, cwd, name, paths: [], task: workspace }, ctx)).json);
    }, context);
  assert.equal((await request(writing, "probe")).mode, "auto");
  await person.root(async (ctx) => {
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
  assert.equal((await request(code, "prepare")).kind, "unborn");
  assert.equal((await request(code, "local")).kind, "unborn");
  const session = await make(writing, SessionWorkspace.name, "Outline", {
    model: null,
    location: { kind: "folder", location: { machine, folder: cwd } },
  });
  const worker = await server.client({ kind: "worker", session }, context);
  assert.equal((await request(session, "probe", "", worker)).kind, "plain");
  await assert.rejects(request(session, "mode", "enabled", worker), { code: "forbidden" });
  await assert.rejects(request(session, "add", "", worker), { code: "forbidden" });
  await request(writing, "mode", "enabled");
  await person.root(async (ctx) => {
    const project = await ctx.get(WorktreeSettings, { workspace: writing });
    assert.equal((await project.read({}, ctx)).mode, "enabled");
  }, context);
  assert.equal((await request(session, "probe", "", worker)).kind, "git");
  writeFileSync(join(cwd, "notes.txt"), "draft");
  const bound = await request(session, "bind", "", worker);
  assert.equal(bound.repositories[0].folder, cwd);
  const inspect = async () => (await request(session, "inspect", "", worker)).repositories[0];
  assert.equal((await inspect()).status, "?? notes.txt\n");
  assert.equal((await inspect()).commits, "");
  execFileSync(
    "git",
    [
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.org",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "--allow-empty",
      "-qm",
      "first commit",
    ],
    { cwd },
  );
  const later = await make(writing, SessionWorkspace.name, "Revise", {
    model: null,
    location: { kind: "folder", location: { machine, folder: cwd } },
  });
  const laterWorker = await server.client({ kind: "worker", session: later }, context);
  await request(later, "bind", "", laterWorker);
  assert.equal((await request(later, "inspect", "", laterWorker)).repositories[0].commits, "");
  await request(session, "bind", "", worker);
  assert.match((await inspect()).commits, /first commit/);
  await request(writing, "mode", "auto");
  assert.equal((await request(writing, "probe")).mode, "auto");
});

test("a plain folder contributes neither Worktrees instructions nor Code Mode tools", async (t) => {
  const { server, machine } = await fixture(t);
  const worker = await testHarness(
    server,
    { plugins: [plugin, builtInPlugin("environments")], location: { machine, folder: server.home } },
    context,
  );
  try {
    const code = 'return "mtgr" in tools && "worktrees" in tools.mtgr';
    worker.respond([
      fauxAssistantMessage(fauxToolCall("codemode", { code }), { stopReason: "toolUse" }),
      fauxAssistantMessage("ok"),
    ]);
    await worker.ask("Outline a chapter", context);
    assert.equal(worker.sections().has("worktrees"), false);
    const [result] = worker.results();
    assert.equal(result.isError, false, result.text);
    assert.match(result.text, /\bfalse\b/);
    assert.deepEqual(worker.errors, []);
  } finally {
    await worker.close(context);
  }
});

test("Code Mode discovers worktrees, adds a sibling and retries failed setup in the same checkout", async (t) => {
  const { server, store, machine } = await fixture(t);
  let worker;
  try {
    const git = (...args) => execFileSync("git", args, { cwd: server.home });
    git("init", "-qb", "main", "api");
    const source = join(server.home, "api", "src");
    mkdirSync(source);
    writeFileSync(join(source, "orders.ts"), "");
    writeFileSync(
      join(server.home, "api", "t3.json"),
      JSON.stringify({ scripts: [{ runOnWorktreeCreate: true, command: "echo ready > setup-result" }] }),
    );
    git("-C", "api", "add", ".");
    git(
      "-C",
      "api",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "-qm",
      "initial",
    );
    git("clone", "-q", "api", "client");
    writeFileSync(
      join(server.home, "client", "t3.json"),
      JSON.stringify({
        scripts: [
          {
            runOnWorktreeCreate: true,
            command:
              "echo attempt >> setup-attempts; if [ ! -f setup-failed-once ]; then touch setup-failed-once; echo intentional-setup-failure >&2; exit 1; fi; echo ready > setup-result",
          },
        ],
      }),
    );
    git("-C", "client", "add", "t3.json");
    git(
      "-C",
      "client",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "-qm",
      "fail setup once",
    );
    // Add provisions from origin's default branch, so give this disposable repository its own origin.
    git("clone", "-q", "--bare", "client", "client-origin.git");
    git("-C", "client", "remote", "set-url", "origin", join(server.home, "client-origin.git"));
    const originals = ["api", "client"].map((name) => ({
      name,
      branch: git("-C", name, "branch", "--show-current").toString(),
      head: git("-C", name, "rev-parse", "HEAD").toString(),
      status: git("-C", name, "status", "--porcelain").toString(),
    }));
    const person = await server.client(await owner(server, context), context);
    const location = await person.root(async (ctx) => {
      const remote = await ctx.get(Worktrees, { workspace: store.pi, machine });
      const { json } = await remote.request({ action: "local", cwd: source, task: "", paths: [], name: "" }, ctx);
      return { machine, folder: JSON.parse(json).folder };
    }, context);
    worker = await testHarness(server, { plugins: [plugin, builtInPlugin("environments")], location }, context);
    const code = 'return { discovery: await api("mtgr__worktrees__worktrees") };';
    const prompt = "Customers have to scroll through every purchase. Let them find an order by number.";
    let naming;
    worker.respond([
      (request) => {
        naming = request;
        return fauxAssistantMessage("order-lookup");
      },
      fauxAssistantMessage(fauxToolCall("codemode", { code }), { stopReason: "toolUse" }),
      fauxAssistantMessage("ok"),
    ]);
    await worker.ask(prompt, context);
    assert.deepEqual(
      naming.messages.map((message) => message.role),
      ["system", "user"],
    );
    assert.equal(naming.messages[1].content, prompt);
    assert.equal(naming.tools?.length ?? 0, 0);
    const resultValue = () => {
      const result = worker.results().at(-1);
      assert.equal(result.tool, "codemode");
      assert.equal(result.isError, false, result.text);
      assert.match(result.text, /^Script completed\n[\s\S]*?\nOutput:\n/);
      return JSON.parse(result.text.slice(result.text.indexOf("Output:\n") + "Output:\n".length));
    };
    const { discovery } = resultValue();
    for (const action of ["list", "add", "inspect", "retry"]) {
      assert.ok(discovery.includes(`mtgr__worktrees__worktrees__${action}`), discovery);
    }
    assert.match(worker.sections().get("codemode"), /mtgr__worktrees__worktrees/);
    const runCode = async (code) => {
      worker.respond([
        fauxAssistantMessage(fauxToolCall("codemode", { code }), { stopReason: "toolUse" }),
        fauxAssistantMessage("ok"),
      ]);
      await worker.ask("Continue the worktree check", context);
      return resultValue();
    };
    const initial = await runCode("return await tools.mtgr.worktrees.worktrees.list({});");
    assert.deepEqual(initial.errors, []);
    assert.equal(initial.repositories.length, 1);
    assert.equal(initial.repositories[0].folder, location.folder);
    assert.equal(initial.repositories[0].branch, "order-lookup");
    const added = await runCode(`return await Promise.all([
      tools.mtgr.worktrees.worktrees.add({ paths: ["client"] }),
      tools.mtgr.worktrees.worktrees.add({ paths: ["client"] })
    ]);`);
    for (const inventory of added) {
      assert.deepEqual(inventory.errors, []);
      assert.equal(inventory.repositories.length, 2);
    }
    // Setup is asynchronous. Poll through the model-facing tool, not private state or a fixed sleep.
    const settled = async () => {
      const deadline = Date.now() + 15000;
      let inventory;
      do {
        inventory = await runCode("return await tools.mtgr.worktrees.worktrees.list({});");
        assert.deepEqual(inventory.errors, []);
        if (inventory.repositories.every((row) => row.setup !== "running")) return inventory;
        await delay(25);
      } while (Date.now() < deadline);
      assert.fail(`Setup did not settle: ${JSON.stringify(inventory)}`);
    };
    const failed = await settled();
    assert.equal(failed.repositories.length, 2);
    const primary = failed.repositories.find((row) => row.folder === location.folder);
    const sibling = failed.repositories.find((row) => row.repository === join(server.home, "client"));
    assert.equal(primary.setup, "succeeded");
    assert.equal(sibling.branch, "order-lookup");
    assert.equal(sibling.setup, "failed");
    assert.notEqual(sibling.folder, join(server.home, "client"));
    assert.equal(readFileSync(join(sibling.folder, "setup-attempts"), "utf8"), "attempt\n");
    assert.equal(existsSync(join(sibling.folder, "setup-result")), false);
    writeFileSync(join(sibling.folder, "local-edit"), "keep this edit\n");
    const inspected = await runCode("return await tools.mtgr.worktrees.worktrees.inspect({});");
    assert.deepEqual(inspected.errors, []);
    assert.equal(inspected.repositories.length, 2);
    const dirty = inspected.repositories.find((row) => row.folder === sibling.folder);
    assert.equal(dirty.setup, "failed");
    assert.equal(dirty.branch, sibling.branch);
    assert.match(dirty.status, /\?\? local-edit/);
    assert.equal(typeof dirty.commits, "string");
    assert.equal(dirty.error, undefined);
    const retried = await runCode(
      `return await tools.mtgr.worktrees.worktrees.retry({ path: ${JSON.stringify(sibling.root)} });`,
    );
    assert.deepEqual(retried.errors, []);
    assert.equal(retried.repositories.length, 2);
    const repaired = await settled();
    assert.equal(repaired.repositories.length, 2);
    assert.deepEqual(
      repaired.repositories.map((row) => [row.root, row.folder, row.branch, row.commit]),
      failed.repositories.map((row) => [row.root, row.folder, row.branch, row.commit]),
    );
    assert.deepEqual(
      repaired.repositories.map((row) => row.setup),
      ["succeeded", "succeeded"],
    );
    assert.equal(readFileSync(join(sibling.folder, "setup-attempts"), "utf8"), "attempt\nattempt\n");
    assert.equal(readFileSync(join(sibling.folder, "setup-result"), "utf8"), "ready\n");
    assert.equal(readFileSync(join(sibling.folder, "local-edit"), "utf8"), "keep this edit\n");
    for (const { name, branch, head, status } of originals) {
      assert.equal(git("-C", name, "branch", "--show-current").toString(), branch);
      assert.equal(git("-C", name, "rev-parse", "HEAD").toString(), head);
      assert.equal(git("-C", name, "status", "--porcelain").toString(), status);
      assert.equal(
        git("-C", name, "worktree", "list", "--porcelain")
          .toString()
          .match(/^worktree /gm).length,
        2,
      );
      assert.equal(existsSync(join(server.home, name, "setup-result")), false);
      assert.equal(existsSync(join(server.home, name, "setup-attempts")), false);
    }
    assert.equal(readFileSync(join(primary.root, "setup-result"), "utf8"), "ready\n");
    assert.equal(location.folder, join(primary.root, "src"));
    const instructions = worker.sections().get("worktrees");
    assert.equal(instructions.match(/"setup":/g).length, 2);
    assert.ok(instructions.includes(`Current working directory: ${location.folder}\n`), instructions);
    assert.deepEqual(worker.errors, []);
    assert.deepEqual(server.errors, []);
  } finally {
    await worker?.close(context);
  }
});
