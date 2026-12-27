import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  createAgentSession,
  DefaultResourceLoader,
  SessionManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { encode } from "gpt-tokenizer/encoding/cl100k_base";
import { Value } from "typebox/value";
import type { FetchResponse } from "../../extensions/web/fetch.ts";
import { requestText } from "../../extensions/web/http.ts";
import { createProviders } from "../../extensions/web/providers.ts";

const destination = resolve(process.argv[2] ?? "/tmp/pi-web-live-results.json");
const report: { testedAt: string; tokenizer: string; providers: unknown[]; pages: unknown[] } = {
  testedAt: new Date().toISOString(),
  tokenizer: "cl100k_base",
  providers: [],
  pages: [],
};
await Promise.allSettled(
  createProviders().map(async (provider) => {
    const start = performance.now();
    try {
      const results = await provider.search("Node.js AbortSignal.any official documentation", 3);
      assert.ok(results.length > 0);
      const entry = {
        provider: provider.id,
        ok: true,
        ms: Math.round(performance.now() - start),
        count: results.length,
        firstURL: results[0].url,
      };
      report.providers.push(entry);
      console.log(JSON.stringify(entry));
    } catch (error) {
      const entry = { provider: provider.id, ok: false, error: String(error) };
      report.providers.push(entry);
      console.log(JSON.stringify(entry));
      process.exitCode = 1;
    }
  }),
);

const directory = await mkdtemp(join(tmpdir(), "pi-web-live-sdk-"));
const settings = SettingsManager.inMemory();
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
});
await loader.reload();
assert.deepEqual(loader.getExtensions().errors, []);
const { session } = await createAgentSession({
  cwd: directory,
  agentDir: directory,
  resourceLoader: loader,
  settingsManager: settings,
  sessionManager: SessionManager.inMemory(),
});
try {
  await session.bindExtensions({});
  const search = session.agent.state.tools.find((tool) => tool.name === "web_search")!;
  const searched = await search.execute("live-search", {
    query: "Node.js AbortSignal.any official documentation",
    limit: 3,
  });
  assert.equal(Value.Check(search.outputSchema!, searched.structuredContent), true);
  const searchText = searched.content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n");
  console.log(JSON.stringify({ searchToolTokens: encode(searchText).length }));

  const fetch = session.agent.state.tools.find((tool) => tool.name === "web_fetch")!;
  const pages = [
    { url: "https://nodejs.org/api/globals.html", query: "AbortSignal.any signals reason", needle: "AbortSignal.any" },
    {
      url: "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Promise/all",
      query: "empty iterable asynchronous rejected",
      needle: "iterable",
    },
    { url: "https://doc.rust-lang.org/std/option/enum.Option.html", query: "transpose Result", needle: "transpose" },
  ];
  for (const page of pages) {
    try {
      const raw = await requestText(globalThis.fetch, page.url, {
        headers: { Accept: "text/markdown, text/plain;q=0.9, text/html;q=0.8, application/json;q=0.7" },
        maxBytes: 4 * 1024 * 1024,
        textual: true,
        timeoutMs: 30000,
      });
      const start = performance.now();
      const result = await fetch.execute("live-fetch", { url: page.url, query: page.query, maxChars: 2500 });
      assert.equal(Value.Check(fetch.outputSchema!, result.structuredContent), true);
      const data = result.structuredContent as FetchResponse;
      const output = result.content
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("\n");
      const full = await readFile(data.fullPath, "utf8");
      assert.ok(data.content.toLowerCase().includes(page.needle.toLowerCase()));
      assert.ok(data.returnedChars <= 2500);
      const cached = await fetch.execute("live-cache", { url: page.url, query: page.query, maxChars: 1000 });
      assert.equal((cached.structuredContent as FetchResponse).cached, true);
      const rawTokens = encode(raw.text).length;
      const markdownTokens = encode(full).length;
      const resultTokens = encode(output).length;
      const entry = {
        url: page.url,
        query: page.query,
        ok: true,
        ms: Math.round(performance.now() - start),
        sourceBytes: data.sourceBytes,
        rawTokens,
        markdownTokens,
        resultTokens,
        reductionVsHTML: (100 * (1 - resultTokens / rawTokens)).toFixed(1) + "%",
        reductionVsFullMarkdown: (100 * (1 - resultTokens / markdownTokens)).toFixed(1) + "%",
        totalChars: data.totalChars,
        returnedChars: data.returnedChars,
        fullPath: data.fullPath,
        excerpt: data.content,
      };
      report.pages.push(entry);
      console.log(JSON.stringify({ ...entry, excerpt: undefined }));
    } catch (error) {
      const entry = { url: page.url, ok: false, error: String(error) };
      report.pages.push(entry);
      console.log(JSON.stringify(entry));
      process.exitCode = 1;
    }
  }
} finally {
  session.dispose();
  await rm(directory, { recursive: true, force: true });
}
await writeFile(destination, JSON.stringify(report, null, 2) + "\n");
console.log("Report: " + destination);
