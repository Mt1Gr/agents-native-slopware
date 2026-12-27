import assert from "node:assert/strict";
import { test } from "node:test";
import { parseProvider } from "../../extensions/web/providers.ts";
import { extractPage, selectContent } from "../../extensions/web/extract.ts";

test("even unusually long result URLs cannot overwhelm search output", () => {
  const results = Array.from({ length: 8 }, (_, i) => ({
    url: "https://example.com/" + String(i) + "a".repeat(1900),
    title: "Title ".repeat(100),
    content: "Snippet ".repeat(1000),
  }));
  const parsed = parseProvider("tavily", JSON.stringify({ results }), 8);
  assert.ok(parsed.length > 0);
  assert.ok(JSON.stringify(parsed).length < 10000);
});
test("inline code stays code, without embedded Markdown hyperlinks", () => {
  const result = extractPage(
    '<html><body><main><p>Mapping <code><a href="#some">Some</a>(Ok(value))</code> produces the intended result. This sentence gives sufficient semantic main content for the extraction test to select it.</p></main></body></html>',
    "text/html",
    "https://example.com",
  );
  assert.match(result.markdown, /`Some\(Ok\(value\)\)`/);
  assert.doesNotMatch(result.markdown, /\[Some\]/);
});
test("Rust-style code-header signatures survive; empty playground URLs do not", () => {
  const result = extractPage(
    '<html><body><main><h3>Methods</h3><h4 class="code-header">pub fn transpose(self)</h4><p>This method transposes an Option of Result into a Result of Option and preserves all typed error information.</p><h5>Examples</h5><pre><code>value.transpose()</code></pre><a href="https://play.rust-lang.org/?code=giantPayload"></a></main></body></html>',
    "text/html",
    "https://example.com",
  );
  assert.match(result.markdown, /pub fn transpose/);
  assert.doesNotMatch(result.markdown, /giantPayload/);
  const focused = selectContent(result.markdown, 2000, "transpose Examples");
  assert.match(focused.content, /pub fn transpose/);
  assert.match(focused.content, /value.transpose/);
});
test("a small query budget still contains a match midway through a giant paragraph", () => {
  const text =
    "# Giant\n\n" + "ordinary word ".repeat(110) + "NeedleIdentifier is the answer. " + "other word ".repeat(200);
  const result = selectContent(text, 1000, "NeedleIdentifier");
  assert.match(result.content, /NeedleIdentifier is the answer/);
  assert.ok(result.content.length <= 1000);
});
