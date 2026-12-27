import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import test from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeWorkspace, setRowFacts, Things } from "@earendil-works/pi-roam/v1/server";
import { ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { owner, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { Worktrees } from "../contract.ts";

test("sharing follows main and subagent runs, not a checkout's session association", async () => {
  const server = await testServer({ plugins: [join(import.meta.dirname, "..")] }, context);
  try {
    const store = await thingsStore(server.host, context);
    const places = await store.placesIn(store.pi, context);
    const rows = await Promise.all(places.map((row) => store.thing(row.thing, context)));
    const machine = rows.find((row) => row.kind === ThisDevice.name).thing;
    const cwd = join(server.home, "repo");
    const folder = join(server.home, "linked");
    const git = (...args) => execFileSync("git", args, { cwd: server.home });
    git("init", "-qb", "main", cwd);
    git(
      "-C",
      cwd,
      "-c",
      "commit.gpgsign=false",
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "--allow-empty",
      "-qm",
      "initial",
    );
    git("-C", cwd, "worktree", "add", "-qb", "linked", folder);

    const by = await owner(server, context);
    const person = await server.client(by, context);
    const { workspace: session } = await server.host.root(
      async (ctx) =>
        makeWorkspace(
          await ctx.get(Things, {}),
          SessionWorkspace,
          {
            workspace: store.pi,
            name: "Sharing",
            by: { kind: "person", person: by.person },
            input: { model: null, location: { kind: "folder", location: { machine, folder } } },
          },
          ctx,
        ),
      context,
    );
    const worker = await server.client({ kind: "worker", session }, context);
    await worker.root(async (ctx) => {
      const remote = await ctx.get(Worktrees, { workspace: session, machine });
      await remote.request({ action: "bind", cwd: folder, task: session, paths: [], name: "" }, ctx);
    }, context);

    const busy = () =>
      person.root(async (ctx) => {
        const remote = await ctx.get(Worktrees, { workspace: store.pi, machine });
        const { json } = await remote.request({ action: "rows", cwd, task: "", paths: [], name: "" }, ctx);
        return JSON.parse(json).rows.find((row) => row.root === folder).busy;
      }, context);
    const report = (run, count) =>
      server.host.root(
        async (ctx) =>
          setRowFacts(
            await ctx.get(Things, {}),
            SessionWorkspace,
            {
              row: session,
              summary: { run, busy: count, answeredAt: 0, main: ROOT_MAIN },
            },
            ctx,
          ),
        context,
      );
    await report("idle", 0);
    assert.equal(await busy(), false);
    await report("busy", 1);
    assert.equal(await busy(), true);
    await report("idle", 1);
    assert.equal(await busy(), true, "a subagent is still working");
    await report("idle", 0);
    assert.equal(await busy(), false);
    assert.deepEqual(server.errors, []);
  } finally {
    await server.close(context);
  }
});
