import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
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
  function frame() {
    // Count from the bottom because the test driver trims leading whitespace.
    const lines = pane().split("\n").reverse();
    const bottom = lines.findIndex(line => line.includes("╰"));
    const top = lines.findIndex(line => line.includes("╭"));
    return { width: lines[bottom].match(/╰─+╯/)[0].length, height: top - bottom + 1, bottom };
  }
  return { ...pi, pane, keys, see, frame };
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
  const initial = pi.frame();
  assert.ok(initial.height >= 18);
  keys("Explain", "Escape");
  await until("hidden", () => !pane().includes("alt+t"));
  keys("/side", "Enter");
  await see("Explain");
  keys("Enter");
  (await pi.input("Explain")).stream("Cancelled fragment");
  await see("Cancelled fragment");
  assert.deepEqual(pi.frame(), initial);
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

test("a multiline draft leaves the streaming answer visible in a short pane", async t => {
  const pi = await setup(t);
  pi.start.say("Ready.");
  await pi.see("Ready.");
  pi.tm("parent", "resize-window", "-t", "main", "-x", "80", "-y", "13");
  pi.keys("/side Why jitter?", "Enter");
  const q = await pi.input("Why jitter?");
  q.stream("Spread retries");
  await pi.see("Spread retries");
  const initial = pi.frame();
  pi.keys("What", "C-j", "about", "C-j", "the", "C-j", "limit?");
  await pi.see("limit?");
  assert.match(pi.pane(), /Spread retries.*What.*about.*the.*limit\?/s);
  assert.deepEqual(pi.frame(), initial);
  q.say(" over time.");
});

test("a wrapped append warning fits without moving the footer", async t => {
  const pi = await setup(t);
  pi.start.say("Ready.");
  await pi.see("Ready.");
  const path = resolve(pi.dir, "models.json");
  const config = JSON.parse(readFileSync(path, "utf8"));
  config.providers.fixture.models.push({ id: "tiny", contextWindow: 256 });
  writeFileSync(path, JSON.stringify(config));
  pi.tm("parent", "new-window", "pi", "--no-session", "--model", "fixture/tiny");
  await pi.see("tiny");
  pi.keys("/side Why jitter?", "Enter");
  (await pi.input("Why jitter?")).say("Spread retries. ".repeat(70));
  await pi.see("Append context");
  pi.tm("parent", "resize-window", "-t", "main", "-x", "22", "-y", "13");
  await pi.see("╰──────────────────╯");
  const initial = pi.frame();
  pi.keys("M-a");
  await pi.see("Not enough room");
  assert.deepEqual(pi.frame(), initial);
  assert.match(pi.pane(), /\/compact.*then retry\..*alt\+a/s);
});

test("click targets follow tab overflow and scrolling survives hide and resize", async t => {
  const pi = await setup(t);
  const { keys, see, pane } = pi;
  function click(label) {
    const lines = pane().split("\n").reverse();
    // tm() trims the left margin when the header is the first visible line.
    if (lines.at(-1).startsWith("╭")) {
      lines[lines.length - 1] = " ".repeat(lines.find(line => line.includes("╰")).indexOf("╰")) + lines.at(-1);
    }
    const i = lines.findIndex(line => line.includes(label));
    assert.ok(i >= 0, label);
    const x = lines[i].indexOf(label) + 1;
    const y = Number(pi.tm("parent", "display-message", "-p", "#{pane_height}")) - i;
    keys("-l", `\x1b[<0;${x};${y}M\x1b[<0;${x};${y}m`);
  }
  pi.start.say("Ready.");
  await see("Ready.");
  pi.tm("parent", "resize-window", "-t", "main", "-x", "100", "-y", "24");
  keys("/side", "Enter");
  await see("Ask a side question");
  const wide = pi.frame();
  assert.equal(wide.width, 88);
  keys("Explain the retry limit", "Enter");
  const q = await pi.input("Explain the retry limit");
  q.stream(Array.from({ length: 30 }, (_, i) => `Line ${i}`).join("\n\n"));
  await see("Line 29");
  assert.deepEqual(pi.frame(), wide);
  q.say(".");
  await see("Append context");
  keys("M-u", "M-u", "M-u", "M-u", "M-u");
  await see("Line 0");
  click("+ ──╮");
  await see("Ask a side question");
  assert.match(pane(), /Side ×/);
  assert.equal(pane().split("×").length, 2);
  click("×");
  await see("Line 0");
  click("+ ──╮");
  await see("Ask a side question");
  assert.deepEqual(pi.frame(), wide);
  pi.tm("parent", "resize-window", "-t", "main", "-x", "32", "-y", "16");
  await see("+1");
  const narrow = pi.frame();
  assert.equal(narrow.width, 30);
  click("+1");
  await see("New chat");
  assert.deepEqual(pi.frame(), narrow);
  click("Explain the retry");
  await see("Line 0");
  assert.deepEqual(pi.frame(), narrow);
  click("×");
  await see("Discard chat");
  click("Keep chat");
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
