import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import { sandbox, until } from "../subagents/support/pi.mjs";

async function setup(t) {
  const pi = await sandbox(t, { subagents: false, prompt: "Review retries",
    extensions: [resolve(import.meta.dirname, "../../extensions/side/index.ts")],
  });
  const pane = () => pi.tm("parent", "capture-pane", "-p", "-t", "main");
  const keys = (...args) => pi.tm("parent", "send-keys", "-t", "main", ...args);
  const see = text => until(text, () => pane().includes(text));
  return { ...pi, pane, keys, see };
}

test("side tabs run independently while main works and only append the requested completed turns", async t => {
  const pi = await setup(t);
  const { keys, see, pane } = pi;
  pi.start.stream("Unfinished review");
  await see("Unfinished review");
  keys("/side Why jitter?", "Enter");
  const first = await pi.input("Why jitter?");
  assert.match(JSON.stringify(first.messages), /Review retries/);
  assert.doesNotMatch(JSON.stringify(first.messages), /Unfinished review/);
  assert.ok(first.names.includes("read"));
  assert.ok(!first.names.includes("bash"));
  keys("Draft here", "M-t");
  await see("New chat");
  keys("Down", "Enter");
  await see("Ask a side question");
  keys("/private second", "Enter");
  const second = await pi.input("/private second");
  assert.doesNotMatch(JSON.stringify(second.messages), /Why jitter/);
  first.say("Spread the retries.");
  await see("● Why jitter?");
  keys("M-t", "Up", "Enter");
  await see("Spread the retries.");
  assert.match(pane(), /Draft here/);
  keys("M-a");
  await see("Append pending");
  assert.equal(pi.queue.length, 0);
  second.say("Private reply");
  pi.start.say(" is now done.");
  await see("▸ Side");
  keys("/side", "Enter");
  await see("Draft here");
  assert.doesNotMatch(pane(), /Append context/);
  keys("Enter");
  const follow = await pi.input("Draft here");
  assert.match(JSON.stringify(follow.messages), /Spread the retries/);
  assert.doesNotMatch(JSON.stringify(follow.messages), /now done|Private reply/);
  follow.say("Second answer.");
  await see("Append context");
  keys("M-a");
  await until("two appends", () => pane().split("▸ Side").length === 3);
  keys("Continue", "Enter");
  const main = await pi.next("main", () => true);
  assert.equal(main.input, "Continue");
  const transcript = JSON.stringify(main.messages);
  assert.doesNotMatch(transcript, /private second|Private reply|Side conversation begins/);
  assert.equal(transcript.split("Spread the retries.").length, 2);
  assert.match(transcript, /Reference only.*User: Why jitter\?.*Assistant: Spread the retries\..*User: Draft here.*Assistant: Second answer\./);
  main.say("Finished.");
});

test("hide preserves drafts, Stop and Retry isolate cancelled text, and close confirms discard", async t => {
  const pi = await setup(t);
  const { keys, see, pane } = pi;
  pi.start.say("Ready.");
  await see("Ready.");
  keys("/side", "Enter");
  await see("Ask a side question");
  keys("Explain", "Escape");
  await until("hidden", () => !pane().includes("alt+t"));
  keys("/side", "Enter");
  await see("Explain");
  keys("Enter");
  (await pi.input("Explain")).stream("Cancelled fragment");
  await see("Cancelled fragment");
  keys("M-t", "Down", "Down", "Enter");
  await see("Stopped");
  assert.doesNotMatch(pane(), /Append context/);
  keys("M-t", "Down", "Down", "Enter");
  const retry = await pi.input("Explain");
  assert.doesNotMatch(JSON.stringify(retry.messages), /Cancelled fragment/);
  retry.say("Recovered.");
  await see("Recovered.");
  keys("M-t", "Up", "Enter");
  await see("Discard chat");
  keys("Down", "Enter");
  await until("closed", () => !pane().includes("Discard chat"));
  keys("/side", "Enter");
  await see("Ask a side question");
  assert.doesNotMatch(pane(), /Recovered/);
});

test("click targets follow tab overflow and scrolling survives hide and resize", async t => {
  const pi = await setup(t);
  const { keys, see, pane } = pi;
  function click(label) {
    const lines = pane().split("\n").reverse();
    const i = lines.findIndex(line => line.includes(label));
    assert.ok(i >= 0, label);
    const x = lines[i].indexOf(label) + 1;
    const y = Number(pi.tm("parent", "display-message", "-p", "#{pane_height}")) - i;
    keys("-l", `\x1b[<0;${x};${y}M\x1b[<0;${x};${y}m`);
  }
  pi.start.say("Ready.");
  await see("Ready.");
  keys("/side Explain the retry limit", "Enter");
  (await pi.input("Explain the retry limit")).say(Array.from({ length: 30 }, (_, i) => `Line ${i}`).join("\n\n"));
  await see("Line 29");
  keys("M-u", "M-u", "M-u", "M-u", "M-u");
  await see("Line 0");
  click("+ ──╮");
  await see("Ask a side question");
  pi.tm("parent", "resize-window", "-t", "main", "-x", "32", "-y", "16");
  await see("+1");
  click("+1");
  await see("New chat");
  click("Explain the retry");
  await see("Line 0");
  keys("Escape");
  await until("hidden", () => !pane().includes("alt+t"));
  keys("/side", "Enter");
  await see("Line 0");
  click("alt+a");
  await see("▸ Side");
  keys("Next", "Enter");
  const next = await pi.input("Next");
  assert.match(JSON.stringify(next.messages), /Line 0.*Line 29/);
  next.say("Done.");
});
