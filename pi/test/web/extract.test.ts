import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { test } from "node:test";
import { extractPage, selectContent } from "../../extensions/web/extract.ts";
import { FetchService } from "../../extensions/web/fetch.ts";

const html = `<!doctype html><html><head><title>Example docs</title><script>secretScript()</script></head><body>
<header>unwanted header</header><nav>unwanted navigation</nav><aside class="sidebar">unwanted sidebar</aside>
<main><h1>API reference</h1><h2>readFile<a href="#readFile">#</a></h2>
<p>Read a file asynchronously with cancellation. This main content is long enough to be selected without article heuristics and preserves all the API details.</p>
<pre><code class="language-js">const value = await readFile("file.txt");
console.log(value);</code></pre>
<table><thead><tr><th>Option</th><th>Meaning</th></tr></thead><tbody><tr><td>signal</td><td>Cancellation</td></tr></tbody></table>
<p>See <a href="/other?utm_source=test">related API</a> and <a href="javascript:alert(1)">unsafe link</a>.</p>
<div hidden>hidden content</div><img src="data:image/png;base64,AAAA" alt="unwanted image">
</main><footer role="contentinfo">unwanted footer</footer></body></html>`;

test("extracts semantic main without site chrome; preserves code, tables, and absolute links", () => {
  const page = extractPage(html, "text/html", "https://example.com/docs");
  assert.equal(page.title, "Example docs");
  assert.match(page.markdown, /## readFile/);
  assert.match(page.markdown, /```js\nconst value = await readFile/);
  assert.match(page.markdown, /\| Option \| Meaning \|/);
  assert.match(page.markdown, /\[related API\]\(https:\/\/example.com\/other\)/);
  assert.doesNotMatch(page.markdown, /unwanted|secretScript|hidden content|javascript:|data:image|\[#\]/);
});
test("plaintext and Markdown bypass lossy HTML conversion", () => {
  const markdown = "# Hello\n\n```ts\nconst a = 1\n```";
  assert.equal(extractPage(markdown, "text/markdown", "https://example.com/doc.md").markdown, markdown);
});
test("code containing backticks gets a sufficiently long fence", () => {
  const page = extractPage(
    '<html><body><pre><code>const text = "```";</code></pre></body></html>',
    "text/html",
    "https://example.com",
  );
  assert.match(page.markdown, /````\nconst text/);
});
test("query excerpts select a deep section and avoid repeating its heading", () => {
  const document =
    Array.from(
      { length: 100 },
      (_, i) => `## General ${i}\n\nAn unrelated documentation section with many details about vegetables.\n\n`,
    ).join("") +
    "## AbortSignal.any\n\nAdded in v20.3.0.\n\nComposes cancellation signals and adopts the reason of the first aborted signal.\n\n```js\nAbortSignal.any([first, second]);\n```";
  const selected = selectContent(document, 2000, "AbortSignal.any cancellation");
  assert.equal(selected.selection, "query");
  assert.match(selected.content, /adopts the reason/);
  assert.match(selected.content, /AbortSignal.any\(\[first, second\]\)/);
  assert.equal(selected.content.match(/## AbortSignal.any/g)?.length, 1);
  assert.ok(selected.content.length <= 2000);
});
test("query with no matches falls back honestly; all budgets are enforced", () => {
  const document = "# Document\n\n" + "Useful prose. ".repeat(1000);
  const result = selectContent(document, 1000, "missingIdentifier");
  assert.equal(result.matched, false);
  assert.equal(result.selection, "head");
  assert.ok(result.content.length <= 1000);
  assert.throws(() => selectContent(document, 999));
  assert.throws(() => selectContent(document, 20001));
});
test("clipping a code block closes its fence", () => {
  const source = "# Example\n\n```ts\n" + "const example = true;\n".repeat(300) + "```";
  const result = selectContent(source, 1000);
  assert.equal(result.content.match(/^```/gm)?.length, 2);
  assert.match(result.content, /clipped/);
});
test("empty/blocked HTML is an actionable failure", () => {
  assert.throws(
    () =>
      extractPage(
        "<html><head><title>Just a moment...</title></head><body>Verify you are human</body></html>",
        "text/html",
        "https://example.com",
      ),
    /blocked/,
  );
});
test("fetch caches full Markdown; refocusing does not repeat network calls", async () => {
  let calls = 0;
  const fetch = new FetchService(async () => {
    calls++;
    return new Response(html, { headers: { "content-type": "text/html" } });
  });
  const first = await fetch.fetch("https://example.com/docs", { maxChars: 1000 });
  const second = await fetch.fetch("https://example.com/docs#readFile", { query: "cancellation", maxChars: 1000 });
  assert.equal(calls, 1);
  assert.equal(second.cached, true);
  assert.equal(first.fullPath, second.fullPath);
  assert.match(await readFile(first.fullPath, "utf8"), /readFile/);
  assert.equal((await stat(first.fullPath)).mode & 0o777, 0o600);
  assert.ok(second.returnedChars <= 1000);
});
test("full Markdown is available even when model-facing preview is clipped", async () => {
  const body = "# Intro\n\n" + "Documentation paragraph with examples.\n\n".repeat(100);
  const fetch = new FetchService(async () => new Response(body, { headers: { "content-type": "text/markdown" } }));
  const result = await fetch.fetch("https://example.com/doc.md", { maxChars: 1000 });
  assert.equal(result.excerpted, true);
  assert.equal((await readFile(result.fullPath, "utf8")).trim(), body.trim());
  assert.ok(result.returnedChars < result.totalChars);
});
test("invalid arguments fail before any fetch is sent", async () => {
  let calls = 0;
  const fetch = new FetchService(async () => {
    calls++;
    return new Response("text");
  });
  await assert.rejects(fetch.fetch("https://example.com", { maxChars: 20001 }));
  await assert.rejects(fetch.fetch("https://example.com", { query: "" }));
  await assert.rejects(fetch.fetch("file:///etc/passwd"));
  assert.equal(calls, 0);
});
