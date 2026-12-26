import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import "@earendil-works/pi-roam/v1/testing/register";

const { BACKGROUND_CONTEXT: context, Workspace } = await import("@earendil-works/pi-roam/v1");
const { Project } = await import("@earendil-works/pi-roam/v1/coding");
const { ThisDevice } = await import("@earendil-works/pi-roam/v1/environments");
const { builtInPlugin, owner, TEST_MODEL_PROVIDER, testHarness, testServer, thingsStore, within } = await import(
  "@earendil-works/pi-roam/v1/testing"
);
const { fauxAssistantMessage, fauxToolCall } = await import("@earendil-works/pi-roam/v1/worker");
const { Mode } = await import("../contract.ts");

async function call(worker, tool, args) {
  worker.respond([
    fauxAssistantMessage(fauxToolCall(tool, args), { stopReason: "toolUse" }),
    fauxAssistantMessage("done"),
  ]);
  assert.equal((await worker.ask("Check access", context)).status, "done");
  const result = worker.results().at(-1);
  assert.equal(result?.tool, tool);
  return result;
}

for (const access of ["native Global Editor", "native Global Admin", "YOLO"]) {
  test(`${access}: project coding tools in a private child session`, async (t) => {
    const yolo = access === "YOLO";
    const plugins = yolo ? [TEST_MODEL_PROVIDER, join(import.meta.dirname, "..")] : [TEST_MODEL_PROVIDER];
    const server = await testServer({ plugins }, context);
    let worker;
    t.after(async () => {
      try {
        await worker?.close(context);
      } finally {
        await server.close(context);
      }
    });
    const store = await thingsStore(server.host, context);
    const rows = await store.placesIn(store.pi, context);
    const things = await Promise.all(rows.map((row) => store.thing(row.thing, context)));
    const machine = things.find((row) => row.kind === ThisDevice.name).thing;
    const location = { machine, folder: server.home };
    await writeFile(join(server.home, "probe.txt"), "read-probe");
    worker = await testHarness(
      server,
      { plugins: [builtInPlugin("tools"), builtInPlugin("environments")], location },
      context,
    );
    const session = worker.session;
    const role = access === "native Global Editor" ? "editor" : "admin";
    const client = await server.client(await owner(server, context), context);
    await client.root(async (ctx) => {
      const root = await ctx.get(Workspace, { workspace: store.pi });
      const { workspace } = await root.makeWorkspace({ kind: Project.name, name: "Notes", input: location }, ctx);
      const parent = await ctx.get(Workspace, { workspace });
      await root.moveWorkspace({ workspace: session, to: workspace }, ctx);
      const child = await ctx.get(Workspace, { workspace: session });
      await child.setPrivate({ private: true }, ctx);
      if (yolo) {
        const mode = await ctx.get(Mode, { pi: store.pi });
        await mode.toggle({ enabled: true }, ctx);
        await mode.reconcile({ session, action: "check" }, ctx);
      } else {
        await root.setRole({ party: { kind: "agent", session }, role }, ctx);
      }
      const global = (await store.rolesAt(store.pi, ctx)).find((row) => row.party.session === session);
      assert.equal(global?.role, role);
      const bash = () => call(worker, "bash", { command: "printf yolo-probe" });
      const baseline = await bash();
      assert.equal(baseline.isError, false, baseline.text);
      assert.match(baseline.text, /yolo-probe/);

      for (const manage of [true, false]) {
        const disabled = manage ? ["bash"] : ["bash", "manage"];
        const { thing } = await parent.makeThing({ kind: "pi.tools.coding", name: "Limits", input: { disabled } }, ctx);
        for (const shown of [false, true]) {
          await child.setShowsThings({ shown }, ctx);
          await worker.restart(context);
          assert.equal((await store.workspace(session, ctx)).showsThings, shown);
          // No inheritance means no coding tools. With inheritance only Bash is off.
          const read = await call(worker, "read", { path: "probe.txt" });
          assert.equal(read.isError, !shown, read.text);
          assert.match(read.text, shown ? /read-probe/ : /Tool read is not available/);
          const denied = await bash();
          assert.equal(denied.isError, true, denied.text);
          assert.match(denied.text, /Tool bash is not available/);
          const code = `return await tools.pi__tools__coding__configure({ thing: "${thing}", maxLines: 321 });`;
          const edit = await call(worker, "codemode", { code });
          const allowed = shown && manage && role === "admin";
          assert.equal(edit.isError, !allowed, edit.text);
          if (!shown) assert.match(edit.text, /Tool codemode is not available/);
          else if (!manage) assert.match(edit.text, /pi__tools__coding__configure does not exist/);
          else if (role === "editor") assert.match(edit.text, /may read .* but not edit it/);
          else assert.match(edit.text, /"maxLines":321/);
        }
        // A fresh worker must read the committed limit, not merely the script's answer.
        await worker.restart(context);
        const { ref } = await worker.held(thing, () => true, within("project coding tools", context));
        assert.deepEqual(ref.disabled.value, disabled);
        assert.equal(ref.maxLines.value, manage && role === "admin" ? 321 : 2000);
        await parent.removeThing({ thing }, ctx);
      }
    }, context);
    assert.deepEqual(worker.errors, []);
    assert.deepEqual(server.errors, []);
  });
}
