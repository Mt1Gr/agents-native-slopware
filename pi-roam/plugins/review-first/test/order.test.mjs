import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { JSDOM } from "jsdom";

test("review order keeps ties newest first and leaves content and projects in place", (t) => {
  const css = readFileSync(new URL("../order.module.css", import.meta.url), "utf8");
  const { window } = new JSDOM(`<style>${css}</style>
    <nav data-coding-rail><span hidden class="enabled"></span><nav data-coding-level><ul>
      <li>Content</li>
      <li data-coding-item-of="session">Idle</li>
      <li data-coding-item-of="session">Running<span data-session-mark="working"></span></li>
      <li data-coding-item-of="session">Newer<span data-session-mark="unread"></span></li>
      <li data-coding-item-of="session">Error<span data-session-mark="failed"></span></li>
      <li data-coding-item-of="session">Older<span data-session-mark="unread"></span></li>
      <li data-coding-item-of="place">Project</li>
    </ul></nav></nav>`);
  t.after(() => window.close());
  const rows = [...window.document.querySelectorAll("li")];
  const order = (row) => Number(window.getComputedStyle(row).order);
  const visible = () => rows.toSorted((a, b) => order(a) - order(b)).map((row) => row.textContent);
  assert.deepEqual(visible(), ["Content", "Newer", "Older", "Error", "Running", "Idle", "Project"]);
  window.document.querySelector('[data-session-mark="unread"]').remove();
  assert.deepEqual(visible(), ["Content", "Older", "Error", "Running", "Idle", "Newer", "Project"]);
  window.document.querySelector(".enabled").remove();
  assert.deepEqual(
    visible(),
    rows.map((row) => row.textContent),
  );
});
