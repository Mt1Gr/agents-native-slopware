import assert from "node:assert/strict";
import { test } from "node:test";
import { selectContent } from "../../extensions/web/extract.ts";

test("query finds a match at the end of a giant single paragraph", () => {
  const text =
    "# Big paragraph\n\n" + "unrelated words ".repeat(3000) + "NeedleIdentifier returns the requested answer.";
  const result = selectContent(text, 1500, "NeedleIdentifier");
  assert.match(result.content, /NeedleIdentifier returns the requested answer/);
  assert.ok(result.content.length <= 1500);
});
test("query finds deep code and keeps fenced excerpts balanced", () => {
  const text =
    "# Large example\n\n```js\n" + "const unrelated = true;\n".repeat(500) + "const NeedleIdentifier = 'answer';\n```";
  const result = selectContent(text, 2500, "NeedleIdentifier");
  assert.match(result.content, /NeedleIdentifier = 'answer'/);
  assert.equal((result.content.match(/^```/gm)?.length ?? 0) % 2, 0);
  assert.ok(result.content.length <= 2500);
});
