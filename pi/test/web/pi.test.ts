import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import {
  createAgentSession,
  createCodemodeExtension,
  DefaultResourceLoader,
  SessionManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { Value } from "typebox/value";
import { warnIfSlow } from "../../../test/slow.mts";

test("Pi loads the real extension; codemode receives structured data through nested tool calls", async (t) => {
  warnIfSlow(t, 30);
  const directory = await mkdtemp(join(tmpdir(), "pi-web-sdk-test-"));
  let requests = 0;
  const server = createServer((_request, response) => {
    requests++;
    response.writeHead(200, { "content-type": "text/html" });
    response.end(
      "<html><head><title>SDK probe</title></head><body><main><h1>Integration</h1><p>Cancellation signals compose safely with AbortSignal.any. The first abort reason is used. This useful documentation is available through Pi's normal tool pipeline.</p><pre><code>AbortSignal.any([a,b])</code></pre></main></body></html>",
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}/docs`;
  const settings = SettingsManager.inMemory({ defaultTools: ["+codemode"] });
  const loader = new DefaultResourceLoader({
    cwd: directory,
    agentDir: directory,
    settingsManager: settings,
    noExtensions: true,
    noSkills: true,
    noContextFiles: true,
    noThemes: true,
    noPromptTemplates: true,
    additionalExtensionPaths: [resolve(import.meta.dirname, "../../extensions/web/index.ts")],
    extensionFactories: [createCodemodeExtension({ mode: "on" })],
  });
  let session: Awaited<ReturnType<typeof createAgentSession>>["session"] | undefined;
  try {
    await loader.reload();
    assert.deepEqual(loader.getExtensions().errors, []);
    const created = await createAgentSession({
      cwd: directory,
      agentDir: directory,
      resourceLoader: loader,
      settingsManager: settings,
      sessionManager: SessionManager.inMemory(),
    });
    session = created.session;
    await session.bindExtensions({});
    assert.ok(session.getActiveToolNames().includes("web_search"));
    assert.ok(session.getActiveToolNames().includes("web_fetch"));
    const fetch = session.agent.state.tools.find((tool) => tool.name === "web_fetch")!;
    const result = await fetch.execute("fetch-test", { url, query: "AbortSignal.any" });
    assert.equal(Value.Check(fetch.outputSchema!, result.structuredContent), true);
    assert.ok(result.content.some((part) => part.type === "text" && part.text.includes("first abort reason")));
    assert.partialDeepStrictEqual(result.details, { matched: true });
    const fallback = await fetch.execute("fetch-miss", { url, query: "jitter" });
    assert.partialDeepStrictEqual(fallback.details, { matched: false, cached: true });
    const codemode = session.agent.state.tools.find((tool) => tool.name === "codemode")!;
    // Seed an actual assistant fixture: nested tool calls intentionally require an owning
    // assistant message in Pi's durable session projection.
    session.sessionManager.appendMessage({
      role: "assistant",
      content: [{ type: "toolCall", id: "script-test", name: "codemode", arguments: {} }],
      api: "openai-responses",
      provider: "openai",
      model: "test",
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: "toolUse",
      timestamp: Date.now(),
    });
    session.agent.state.messages = session.sessionManager.buildSessionProjection().messages;
    const coded = await codemode.execute("script-test", {
      code: `const page = await tools.web_fetch({url: ${JSON.stringify(url)}, query: "AbortSignal.any", maxChars: 1000}); return {title: page.title, content: page.content, cached: page.cached, source: page.url};`,
    });
    const output = coded.content
      .filter((part) => part.type === "text")
      .map((part) => part.text)
      .join("\n");
    assert.match(output, /Script completed/);
    assert.match(output, /"title":"SDK probe"/);
    assert.match(output, /"cached":true/);
    assert.equal(requests, 1);
    const refreshed = await fetch.execute("refresh", { url, refresh: true });
    assert.partialDeepStrictEqual(refreshed.structuredContent, { cached: false, title: "SDK probe" });
    assert.equal(requests, 2);
    await session.prompt("/web reset");
    const afterReset = await fetch.execute("after-reset", { url });
    assert.partialDeepStrictEqual(afterReset.structuredContent, { cached: false, title: "SDK probe" });
    assert.equal(requests, 3);
  } finally {
    session?.dispose();
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    await rm(directory, { recursive: true, force: true });
  }
});
