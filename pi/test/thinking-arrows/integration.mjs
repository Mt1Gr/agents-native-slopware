import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { sandbox, until } from "../subagents/support/pi.mjs";

test("thinking arrows respect model-specific gaps, stop at bounds and preserve drafts", async (t) => {
  const pi = await sandbox(t, {
    extensions: [resolve(import.meta.dirname, "../../extensions/thinking-arrows/index.ts")],
  });
  pi.start.say("Ready.");
  const pane = () => pi.tm("parent", "capture-pane", "-p");
  await until("ready", () => pane().includes("Ready."));
  pi.tm("parent", "send-keys", "S-Up");
  await until("fixed model", () => pane().includes("no adjustable thinking effort"));

  const path = join(pi.dir, "models.json");
  const config = JSON.parse(readFileSync(path, "utf8"));
  config.providers.fixture.models.push({
    id: "reasoner",
    reasoning: true,
    thinkingLevelMap: { off: null, minimal: null, medium: null, max: "max" },
  });
  writeFileSync(path, JSON.stringify(config));
  pi.tm("parent", "new-window", "pi", "--no-session", "--model", "fixture/reasoner", "--thinking", "low");
  await until("reasoner", () => pane().includes("reasoner"));
  pi.tm("parent", "send-keys", "draft text");
  for (const [key, level] of [
    ["S-Up", "high"],
    ["S-Up", "max"],
    ["S-Up", "max (maximum)"],
    ["S-Down", "high"],
    ["S-Down", "low"],
    ["S-Down", "low (minimum)"],
  ]) {
    pi.tm("parent", "send-keys", key);
    await until(level, () => pane().includes(`Thinking: ${level}`));
    assert.match(pane(), /draft text/);
  }
});
