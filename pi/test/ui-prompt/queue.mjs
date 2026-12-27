import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import { sandbox, until } from "../subagents/support/pi.mjs";

const project = resolve(import.meta.dirname, "../../extensions/ui-prompt/index.ts");
const omarchy = resolve(import.meta.dirname, "omarchy.ts");

for (const [name, extensions] of Object.entries({ Pi: [project], Omarchy: [project, omarchy] })) {
  test(`${name}: follow-ups keep their position and draft when the turn finishes during editing`, (t) =>
    checkEdit(t, extensions));
}

async function checkEdit(t, extensions) {
  const pi = await sandbox(t, {
    subagents: false,
    extensions,
    settings: { followUpMode: "all", tuiMode: "fullscreen" },
    keybindings: { "app.message.dequeue": ["alt+q"] },
  });
  const send = (...keys) => pi.tm("parent", "send-keys", ...keys);
  const pane = () => pi.tm("parent", "capture-pane", "-p");
  for (const [i, text] of ["Check logs", "Check logs", "Report results"].entries()) {
    send(text, "M-Enter");
    await until(text, () => pane().split("Follow-up:").length === i + 2);
  }
  await until("edit hint", () => pane().includes("to edit a follow-up"));
  send("Draft for later", "M-q");
  await until("picker", () => pane().includes("3. Report results"));
  assert.match(pane(), /3\. Report results[\s\S]*─+ ~ ─\nDraft for later/);
  send("Escape");
  await until("picker closed", () => !pane().includes("Edit follow-up"));
  send("!", "M-q");
  await until("picker reopened", () => pane().includes("3. Report results"));
  send("Down", "Enter");
  await until("editor", () => pane().includes("clear to remove"));
  assert.match(pane(), /clear to remove[\s\S]*─+ ~ ─\nDraft for later!/);
  pi.start.say("Initial response");
  await until("turn finished", () => pane().includes("Initial response"));
  assert.equal(pi.queue.length, 0);
  send("End", " again", "Enter");
  for (const expected of ["Check logs", "Check logs again", "Report results"]) {
    const request = await pi.next(expected, () => true);
    assert.equal(request.input, expected);
    assert.equal(request.messages.at(-2).role, "assistant");
    request.say("Done");
  }
  send("?");
  await until("draft focused", () => pane().includes("Draft for later!?"));
}

test("the selected follow-up stays visible when the queue is taller than the picker", async (t) => {
  const pi = await sandbox(t, { subagents: false, extensions: [project], settings: { tuiMode: "fullscreen" } });
  const tm = (...args) => pi.tm("parent", ...args);
  const pane = () => tm("capture-pane", "-p");
  tm("resize-window", "-x", "80", "-y", "36");
  for (let i = 1; i <= 12; i++) {
    tm("send-keys", `Inspect payment ${i}`, "M-Enter");
    await until(`queued ${i}`, () => pane().includes(`Follow-up: Inspect payment ${i}\n`));
  }
  tm("resize-window", "-x", "52", "-y", "17");
  tm("send-keys", "Draft", "M-Up");
  await until("picker", () => pane().includes("Edit follow-up"));
  tm("send-keys", ...Array(11).fill("Down"));
  await until("last selection above draft", () => /→ 12\. Inspect payment 12[\s\S]*Draft/.test(pane()));
});

test("Page Up and Down edit a long pasted follow-up, not the fullscreen transcript", async (t) => {
  const pi = await sandbox(t, { subagents: false, extensions: [project], settings: { tuiMode: "fullscreen" } });
  const tm = (...args) => pi.tm("parent", ...args);
  const pane = () => tm("capture-pane", "-p");
  tm("resize-window", "-x", "48", "-y", "16");
  const lines = Array.from({ length: 120 }, (_, i) => `Case ${i + 1}: check order ${3001 + i} · zł`);
  tm("set-buffer", lines.join("\n"));
  tm("paste-buffer", "-p");
  await until("large paste", () => pane().includes("[paste #"));
  tm("send-keys", "M-Enter");
  await until("queued", () => pane().includes("Follow-up: Case 1:"));
  tm("send-keys", "Draft", "M-Up");
  await until("tail above draft", () => /Case 120:[\s\S]*Draft/.test(pane()));
  tm("send-keys", "PageUp", "PageUp");
  await until("two pages up", () => pane().includes("Case 110:"));
  tm("send-keys", "PageDown", "End", " (retry)");
  await until("edit visible", () => pane().includes("Case 115: check order 3115 · zł (retry)"));
  tm("send-keys", "Enter");
  await until("saved", () => pane().includes("Follow-up: Case 1:"));
  pi.start.say("OK");
  lines[114] += " (retry)";
  const request = await pi.next("edited follow-up", () => true);
  assert.equal(request.input, lines.join("\n"));
  request.say("Done");
});

test("steering keeps its native batching while a follow-up is being edited", async (t) => {
  const pi = await sandbox(t, { subagents: false, extensions: [project], settings: { steeringMode: "all" } });
  const send = (...keys) => pi.tm("parent", "send-keys", ...keys);
  const pane = () => pi.tm("parent", "capture-pane", "-p");
  for (const text of ["Use fixtures", "Skip production"]) {
    send(text, "Enter");
    await until(text, () => pane().includes(`Steering: ${text}`));
  }
  send("Run tests", "M-Enter");
  await until("follow-up", () => pane().includes("Follow-up: Run tests"));
  send("M-Up");
  await until("editing", () => pane().includes("clear to remove"));
  pi.start.say("Ready");
  const steering = await pi.next("steering before saving", () => true);
  assert.equal(steering.messages.at(-3).role, "assistant");
  assert.deepEqual(
    steering.messages.slice(-2).map((m) => m.content),
    [[{ type: "text", text: "Use fixtures" }], [{ type: "text", text: "Skip production" }]],
  );
  assert.match(pane(), /clear to remove/);
  send("End", " twice", "Enter");
  await until("saved", () => pane().includes("Follow-up: Run tests twice"));
  steering.say("Using fixtures");
  (await pi.input("Run tests twice")).say("Done");
});

test("cancel and remove one follow-up without disturbing steering", async (t) => {
  const pi = await sandbox(t, {
    subagents: false,
    extensions: [project],
    settings: { theme: "light" },
    keybindings: { "app.message.dequeue": ["ctrl+g"] },
  });
  const send = (...keys) => pi.tm("parent", "send-keys", ...keys);
  const pane = () => pi.tm("parent", "capture-pane", "-p");
  send("Steer now", "Enter");
  await until("steering", () => pane().includes("Steering: Steer now"));
  send("Run later", "M-Enter");
  await until("queued", () => pane().includes("Follow-up: Run later"));
  send("C-g");
  await until("editor", () => pane().includes("clear to remove"));
  send("End", " changed", "Escape");
  await until("cancel", () => !pane().includes("clear to remove"));
  assert.match(pane(), /Follow-up: Run later\n/);
  send("C-g");
  await until("editor", () => pane().includes("clear to remove"));
  send("End", "C-u", "Enter");
  await until("removed", () => !pane().includes("Follow-up:") && pane().includes("Steering: Steer now"));
  pi.start.say("Ready");
  (await pi.input("Steer now")).say("Finished");
  await until("idle", () => pane().includes("Finished") && !pane().includes("Working"));
  assert.equal(pi.queue.length, 0);
});
