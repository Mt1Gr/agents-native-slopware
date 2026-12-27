import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import { sandbox, until } from "../subagents/support/pi.mjs";

test("Intercom keeps the last peer visible and opens the selected recipient after resize", async (t) => {
  const pi = await sandbox(t, {
    subagents: false,
    extensions: [
      resolve(import.meta.dirname, "../../extensions/intercom/index.ts"),
      resolve(import.meta.dirname, "peers.ts"),
    ],
  });
  const send = (...keys) => pi.tm("parent", "send-keys", ...keys);
  const pane = () => pi.tm("parent", "capture-pane", "-p");
  pi.start.say("Ready.");
  await until("ready", () => pane().includes("Ready."));
  send("M-m");
  await until("broker ready", () => pane().includes("No other intercom-connected sessions"));
  send("Escape");
  await until("closed", () => !pane().includes("Other sessions"));
  send("/add-peers", "Enter");
  await until("peers", () => pane().includes("Peers connected"));
  send("/intercom", "Enter");
  await until("first peer", () => pane().includes("→ Peer"));
  send("Up");
  await until("last peer", () => pane().includes("8/8"));
  const selected = pane().match(/→ (Peer \d)/)?.[1];
  assert.ok(selected);
  pi.tm("parent", "resize-window", "-x", "32", "-y", "16");
  await until("compact picker", () => pane().includes("esc close"));
  assert.ok(pane().includes(`→ ${selected}`));
  send("Enter");
  await until("recipient", () => pane().includes(`Send to: ${selected}`));
});
