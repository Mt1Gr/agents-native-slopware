import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { TEST_MODEL_PROVIDER, testHarness, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall, ROOT_CONVERSATION_ID } from "@earendil-works/pi-roam/v1/worker";
import { warnIfSlow } from "../../../../test/slow.mts";
import { Titles } from "../plugin.ts";

test("manual naming supersedes the initial title and sees the tool work", async (t) => {
  warnIfSlow(t, 30);
  const plugin = join(import.meta.dirname, "..");
  const server = await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER] }, ctx);
  const worker = await testHarness(server, { plugins: [plugin] }, ctx);
  const initial = Promise.withResolvers();
  const release = Promise.withResolvers();
  t.after(async () => {
    release.resolve();
    await worker.close(ctx);
    await server.close(ctx);
  });
  const store = await thingsStore(server.host, ctx);
  const prompt = "Investigate this failure.";
  await store.renameWorkspace({ workspace: worker.workspace, name: prompt }, ctx);
  const code = 'console.log("migration-" + (18 * 3))';
  const respond = async ({ messages }) => {
    if (messages.at(-1).content === prompt) {
      initial.resolve();
      await release.promise;
      return fauxAssistantMessage("Automatic title");
    }
    if (messages.at(-1).role === "toolResult") return fauxAssistantMessage("Done");
    return fauxAssistantMessage(fauxToolCall("codemode", { code }), { stopReason: "toolUse" });
  };
  worker.respond([respond, respond, respond]);
  await worker.ask(prompt, ctx);
  await initial.promise;
  let context;
  worker.respond([
    ({ messages }) => {
      context = messages.at(-1).content;
      release.resolve();
      return fauxAssistantMessage("Manual title");
    },
  ]);
  const name = await worker.host.root(async (context) => {
    const titles = await context.get(Titles, { session: worker.session });
    return titles.generate({ conversation: conversationKey(ROOT_CONVERSATION_ID) }, context);
  }, ctx);
  assert.equal(name, "Manual title");
  assert.equal((await store.workspace(worker.workspace, ctx)).name, prompt);
  assert.match(context, /18 \* 3/);
  assert.match(context, /migration-54/);
  assert.deepEqual(worker.errors, []);
});
