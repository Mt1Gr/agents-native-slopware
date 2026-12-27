import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import "@earendil-works/pi-roam/v1/testing/register";

const { BACKGROUND_CONTEXT: context, Workspace } = await import("@earendil-works/pi-roam/v1");
const { Project } = await import("@earendil-works/pi-roam/v1/coding");
const { ThisDevice } = await import("@earendil-works/pi-roam/v1/environments");
const { builtInPlugin, owner, TEST_MODEL_PROVIDER, testHarness, testServer, thingsStore } = await import(
  "@earendil-works/pi-roam/v1/testing"
);
const { fauxAssistantMessage, fauxToolCall } = await import("@earendil-works/pi-roam/v1/worker");
const { Mode } = await import("../contract.ts");

// Point both runs at the same SDK's recipes: the older rc-approvals lacks placeAtLeast: admin.
const recipes = process.env.ROAM_TEST_RECIPES ?? join(builtInPlugin("tools"), "../../docs/recipes");
const approvals = join(recipes, "rc-approvals");
const rules = {
  kind: "acme.approvals.rules",
  name: "Bash rules",
  input: { rules: "deny printf restricted\nallow printf control\notherwise deny" },
};

async function bash(worker, word) {
  const call = fauxToolCall("bash", { command: `printf ${word}` });
  worker.respond([fauxAssistantMessage(call, { stopReason: "toolUse" }), fauxAssistantMessage("done")]);
  assert.equal((await worker.ask("Probe Bash rules", context)).status, "done");
  const result = worker.results().at(-1);
  assert.equal(result.tool, "bash");
  if (result.isError) {
    assert.match(result.text, /The bash rules refuse this command \(deny printf restricted\)/);
    return "denied";
  }
  assert.ok(result.text.includes(word), result.text);
  return "ran";
}

async function probe(t, yolo) {
  const plugins = [TEST_MODEL_PROVIDER, approvals];
  if (yolo) plugins.push(join(import.meta.dirname, ".."));
  const server = await testServer({ plugins }, context);
  let worker;
  try {
    const store = await thingsStore(server.host, context);
    const rows = await store.placesIn(store.pi, context);
    const things = await Promise.all(rows.map((row) => store.thing(row.thing, context)));
    const machine = things.find((row) => row.kind === ThisDevice.name).thing;
    const location = { machine, folder: server.home };
    const facets = [builtInPlugin("tools"), builtInPlugin("environments"), approvals];
    worker = await testHarness(server, { plugins: facets, location }, context);
    const { session } = worker;
    const client = await server.client(await owner(server, context), context);
    return await client.root(async (ctx) => {
      const root = await ctx.get(Workspace, { workspace: store.pi });
      const { workspace } = await root.makeWorkspace({ kind: Project.name, name: "Notes", input: location }, ctx);
      const parent = await ctx.get(Workspace, { workspace });
      await parent.makeThing(rules, ctx);
      await root.moveWorkspace({ workspace: session, to: workspace }, ctx);
      const child = await ctx.get(Workspace, { workspace: session });
      await child.setPrivate({ private: true }, ctx);
      await child.makeThing({ kind: "pi.tools.coding", name: "Local coding tools", input: { disabled: [] } }, ctx);
      if (yolo) {
        const mode = await ctx.get(Mode, { pi: store.pi });
        await mode.toggle({ enabled: true }, ctx);
        await mode.reconcile({ session, action: "check" }, ctx);
      } else {
        await root.setRole({ party: { kind: "agent", session }, role: "admin" }, ctx);
      }
      assert.equal((await store.rolesAt(store.pi, ctx)).find((row) => row.party.session === session)?.role, "admin");

      const check = async () => {
        await worker.restart(context);
        assert.equal(await bash(worker, "control"), "ran");
        return bash(worker, "restricted");
      };
      await child.setShowsThings({ shown: true }, ctx);
      assert.equal(await check(), "denied");
      await child.setShowsThings({ shown: false }, ctx);
      // Keep the execution environment, not the parent rules, explicitly visible.
      await child.hideThing({ thing: machine, shown: true }, ctx);
      const closed = await check();
      await child.makeThing(rules, ctx);
      assert.equal(await check(), "denied");
      t.diagnostic(`${yolo ? "YOLO" : "Native Admin"}: parent on: denied; off: ${closed}; off + local: denied`);
      return closed;
    }, context);
  } finally {
    try {
      await worker?.close(context);
    } finally {
      await server.close(context);
    }
  }
}

test("Bash rules with local Coding tools: YOLO matches native Global Admin", async (t) => {
  const native = await probe(t, false);
  const yolo = await probe(t, true);
  assert.equal(yolo, native, "YOLO changed the parent rule's reach in a closed session");
  if (native === "ran")
    t.diagnostic("WARNING: turning inheritance off lost the parent deny. A local rule restored it.");
});
