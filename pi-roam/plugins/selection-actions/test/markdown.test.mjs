import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { selectedMarkdown } from "../markdown.ts";

test("Markdown includes just the selected words with their enclosing styles and link target", (t) => {
  const { window } = new JSDOM('<p>Skip <strong>choose this</strong> and <a href="/guide">read more</a>.</p>');
  t.after(() => window.close());
  const { document } = window;
  const range = document.createRange();
  range.setStart(document.querySelector("strong").firstChild, 7);
  range.setEnd(document.querySelector("a").firstChild, 4);
  assert.equal(selectedMarkdown(document.body, range), "**this** and [read](/guide)");
});

test("copying highlighted code keeps indentation and fences without copying the button", (t) => {
  const { window } = new JSDOM("<pre><code><span>  echo</span> ```</code></pre><button>Copy</button>");
  t.after(() => window.close());
  const range = window.document.createRange();
  range.selectNodeContents(window.document.body);
  assert.equal(selectedMarkdown(window.document.body, range), "````\n  echo ```\n````");
});

test("quotes keep file labels once and include disclosure text only when expanded", (t) => {
  const { window } = new JSDOM(
    '<p>Edit <button data-mention-copy><span data-file-chip="name">app.ts</span><span aria-hidden="true">@app.ts</span></button> now.</p><details><summary>More</summary><p>Extra</p></details><p>End</p>',
  );
  t.after(() => window.close());
  const { document } = window;
  const range = document.createRange();
  range.selectNodeContents(document.body);
  assert.equal(selectedMarkdown(document.body, range), "Edit app.ts now.\n\nMore\n\nEnd");
  document.querySelector("details").open = true;
  assert.equal(selectedMarkdown(document.body, range), "Edit app.ts now.\n\nMore\n\nExtra\n\nEnd");
});
