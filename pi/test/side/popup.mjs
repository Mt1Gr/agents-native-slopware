import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { sandbox, until } from "../subagents/support/pi.mjs";

async function setup(t, extensions = ["side"], settings = {}, keybindings) {
  const pi = await sandbox(t, { subagents: false, prompt: "Review retries", keybindings,
    extensions: extensions.map(name => resolve(import.meta.dirname, name.endsWith(".ts") ? name : `../../extensions/${name}/index.ts`)), settings,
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

test("side chat menu follows Pi selection bindings and returns to the draft", async t => {
  const pi = await setup(t, ["side"], {}, {
    "tui.select.down": "f4", "tui.select.confirm": "f5", "tui.select.cancel": "f6",
  });
  pi.start.say("Ready.");
  await pi.see("Ready.");
  pi.keys("/side", "Enter");
  await pi.see("f6 hide");
  pi.keys("Draft here", "M-t");
  await pi.see("f5 open");
  pi.keys("F4", "F5");
  await pi.see("Ask a side question");
  pi.keys("M-t", "Up", "F5");
  await pi.see("Draft here");
  pi.keys("M-t", "F6");
  await pi.see("Draft here");
  pi.keys("F6");
  await until("hidden", () => !pi.pane().includes("alt+t"));
});

for (const order of [["side", "skill-picker"], ["skill-picker", "side"]]) {
  test(`only the user's draft activates mentions with ${order.join(" before ")}`, async t => {
    const pi = await setup(t, [...order, "thread-picker"], { skills: [resolve(import.meta.dirname, "../../../skills")] });
    const past = SessionManager.create(pi.dir, resolve(pi.dir, "sessions", "other"));
    past.appendMessage({ role: "user", content: "Private", timestamp: Date.now() });
    past.appendMessage({ role: "assistant", content: [{ type: "text", text: "Done" }], timestamp: Date.now() });
    pi.start.say("Ready.");
    await pi.see("Ready.");
    pi.keys("/side Explain this example", "Enter");
    const example = `Try $commit with @pi:${past.getSessionId()}`;
    (await pi.input("Explain this example")).say(example);
    await pi.see("Pin context");
    pi.keys("M-a");
    await pi.see("[side:1]");
    pi.keys("$github check CI", "Enter");
    const main = await pi.next("skill with reference", () => true);
    assert.match(main.input, /^<skill name="github".*check CI\n\nSide chat/s);
    assert.ok(main.input.endsWith(`${example}\nEnd of side chat.`));
    assert.ok(!JSON.stringify(main.messages).includes(past.getSessionFile()));
    main.say("Checked.");
    await pi.see("Checked.");
    pi.keys("Continue", "Enter");
    const next = await pi.input("Continue");
    assert.equal(next.input, "Continue");
    next.say("Done.");
  });
}

test("a rejected draft leaves the exchange available to pin again", async t => {
  const pi = await setup(t, ["side", "skill-picker"], { skills: [resolve(import.meta.dirname, "../../../skills")] });
  pi.start.say("Ready.");
  await pi.see("Ready.");
  pi.keys("/side Why jitter?", "Enter");
  (await pi.input("Why jitter?")).say("Spread retries.");
  await pi.see("Pin context");
  pi.keys("M-a");
  await pi.see("[side:1]");
  pi.keys("$github check CI then $commit ", "Enter");
  await pi.see("Choose one skill");
  assert.doesNotMatch(pi.pane(), /Spread retries/);
  pi.keys("C-u", "/side", "Enter");
  await pi.see("Pin context");
  pi.keys("M-a");
  await pi.see("[side:1]");
  pi.keys("Retry", "Enter");
  const retry = await pi.input("Retry");
  assert.match(retry.input, /^Retry.*Spread retries\.\nEnd of side chat\.$/s);
  retry.say("Done.");
});

test("Alt+Up preserves mentions after a restored reference and counts it as delivered", async t => {
  const pi = await setup(t, ["side", "skill-picker", "ui-prompt"], { skills: [resolve(import.meta.dirname, "../../../skills")] });
  pi.start.stream("Ready.");
  await pi.see("Ready.");
  pi.keys("/side Why jitter?", "Enter");
  (await pi.input("Why jitter?")).say("Spread retries.\nEnd of side chat.\nTry $commit instead.");
  await pi.see("Pin context");
  pi.keys("M-a");
  await pi.see("[side:1]");
  pi.keys("Review this", "M-Enter");
  await pi.see("Follow-up:");
  pi.keys("Check $github please", "M-Up");
  await until("queue restored", () => !pi.pane().includes("Follow-up:") && pi.pane().includes("Check $github please"));
  pi.start.say(" Finished.");
  await pi.see("Finished.");
  pi.keys("Enter");
  const main = await pi.next("restored", () => true);
  assert.match(main.input, /^<skill name="github".*Review this.*Try \$commit instead\..*Check github please$/s);
  main.say("Received.");
  await pi.see("Received.");
  pi.keys("/side", "Enter");
  await pi.see("alt+t");
  assert.doesNotMatch(pi.pane(), /Pin context/);
});

test("a deferred skill conflict preserves the newer draft", async t => {
  const pi = await setup(t, ["skill-picker"], { skills: [resolve(import.meta.dirname, "../../../skills")], compaction: { keepRecentTokens: 1 } });
  pi.start.say("Ready.");
  await pi.see("Ready.");
  pi.keys("/compact", "Enter");
  const summary = await pi.next("summary", () => true);
  pi.keys("$github then $commit please", "Enter");
  await pi.see("Queued message for after compaction");
  pi.keys("Keep this draft");
  await pi.see("Keep this draft");
  summary.say("Reviewed.");
  await pi.see("Choose one skill");
  assert.match(pi.pane(), /\$github then \$commit please\s+Keep this draft/);
});

test("compaction keeps pinned submissions in the editor until explicitly sent", async t => {
  const pi = await setup(t, ["side"], { skills: [resolve(import.meta.dirname, "../../../skills")], compaction: { keepRecentTokens: 1 } });
  pi.start.say("Ready.");
  await pi.see("Ready.");
  pi.keys("/side Why jitter?", "Enter");
  (await pi.input("Why jitter?")).say("Spread retries.");
  await pi.see("Pin context");
  pi.keys("M-a");
  await pi.see("[side:1]");
  pi.keys("/compact", "Enter");
  const summary = await pi.next("summary", () => true);
  pi.keys("/skill:github check CI", "Enter");
  await pi.see("Wait for compaction");
  pi.keys("M-Enter", " please");
  await pi.see("/skill:github check CI please");
  assert.doesNotMatch(pi.pane(), /Queued message/);
  summary.say("Reviewed.");
  await pi.see("Compacted");
  pi.keys("Enter");
  const main = await pi.next("pinned skill", () => true);
  assert.match(main.input, /^<skill name="github".*check CI please.*Spread retries\./s);
  main.say("Done.");
});

test("pinning during compaction cannot change an earlier queued message", async t => {
  const pi = await setup(t, ["side"], { compaction: { keepRecentTokens: 1 } });
  pi.start.say("Ready.");
  await pi.see("Ready.");
  pi.keys("/side Why jitter?", "Enter");
  (await pi.input("Why jitter?")).say("Spread retries.");
  await pi.see("Pin context");
  pi.keys("Escape");
  await until("hidden", () => !pi.pane().includes("alt+t"));
  pi.keys("/compact", "Enter");
  const summary = await pi.next("summary", () => true);
  pi.keys("Earlier", "Enter");
  await pi.see("Queued message for after compaction");
  pi.keys("/side", "Enter");
  await pi.see("Pin context");
  pi.keys("M-a");
  await pi.see("Wait for compaction");
  summary.say("Reviewed retries.");
  const earlier = await pi.input("Earlier");
  assert.equal(earlier.input, "Earlier");
  pi.keys("M-a");
  await pi.see("[side:1]");
  earlier.say("Done.");
});

test("steering carries only the pinned snapshot while side tabs keep working", async t => {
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
  await see("[side:1]");
  assert.equal(pi.queue.length, 0);
  second.say("Private reply");
  keys("/side", "Enter");
  await see("Draft here");
  await see("Unpin context");
  keys("Enter");
  const follow = await pi.input("Draft here");
  assert.match(JSON.stringify(follow.messages), /Spread the retries/);
  assert.doesNotMatch(JSON.stringify(follow.messages), /now done|Private reply/);
  follow.say("Second answer.");
  await see("Second answer.");
  keys("Escape");
  await until("hidden", () => !pane().includes("alt+t"));
  await see("[side:1]");
  keys("Continue", "Enter");
  await until("pin consumed", () => !pane().includes("[side:1]"));
  pi.start.say(" is now done.");
  const main = await pi.next("main", () => true);
  assert.match(main.input, /^Continue\n\nSide chat .*Reference only.*User: Why jitter\?.*Assistant: Spread the retries\.\nEnd of side chat\.$/s);
  const transcript = JSON.stringify(main.messages);
  assert.doesNotMatch(transcript, /private second|Private reply|Side conversation begins|Second answer/);
  assert.equal(transcript.split("Spread the retries.").length, 2);
  keys("/side", "Enter");
  await see("Pin context");
  keys("M-a");
  await see("[side:1]");
  keys("Later", "M-Enter");
  await see("Follow-up:");
  keys("First", "Enter");
  await see("Steering:");
  main.say("Finished.");
  const steer = await pi.next("steering", () => true);
  assert.equal(steer.input, "First");
  steer.say("Steered.");
  const queued = await pi.input("Later");
  assert.match(queued.input, /^Later.*User: Draft here.*Assistant: Second answer\.\nEnd of side chat\.$/s);
  assert.doesNotMatch(queued.input, /Spread the retries/);
  queued.say("Done.");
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
  assert.doesNotMatch(pane(), /Pin context/);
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

test("a wrapped pin warning fits without moving the footer", async t => {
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
  await pi.see("Pin context");
  pi.tm("parent", "resize-window", "-t", "main", "-x", "22", "-y", "13");
  await pi.see("╰──────────────────╯");
  const initial = pi.frame();
  pi.keys("M-a");
  await pi.see("Not enough room");
  assert.deepEqual(pi.frame(), initial);
  assert.match(pi.pane(), /\/compact.*then retry\..*alt\+a/s);
});

for (const part of ["custom", "plain"]) test(`native Side pins survive only safe editor changes: ${part}`, async t => {
  const pi = await setup(t, ["side", "replace.ts"], { compaction: { keepRecentTokens: 1 } });
  pi.start.say("Ready.");
  await pi.see("Ready.");
  pi.keys("/side Why jitter?", "Enter");
  (await pi.input("Why jitter?")).say("Private answer.");
  await pi.see("Pin context");
  pi.keys("M-a");
  await pi.see("[side:1]");
  pi.keys(`/replace ${part}`, "Enter");
  await pi.see(`Installed ${part}`);
  if (part === "plain") {
    pi.keys("Public draft", "Enter");
    const main = await pi.input("Public draft");
    assert.equal(main.input, "Public draft");
    await pi.see("Side context unpinned");
    assert.doesNotMatch(pi.pane(), /\[side:1\]/);
    main.say("Done.");
    return;
  }
  pi.keys("/side", "Enter");
  await pi.see("Unpin context");
  pi.keys("M-a");
  await until("unpinned", () => !pi.pane().includes("[side:1]"));
  pi.keys("/compact", "Enter");
  const summary = await pi.next("summary", () => true);
  pi.keys("Public draft", "Enter");
  await until("submitted", () => /Queued message|Wait for compaction/.test(pi.pane()));
  assert.doesNotMatch(pi.pane(), /Wait for compaction/);
  summary.say("Reviewed.");
  const main = await pi.input("Public draft");
  assert.equal(main.input, "Public draft");
  main.say("Done.");
});

for (const part of ["editor", "footer", "wrapper", "reload"]) test(`Side and Tasks follow the active editor: ${part}`, async t => {
  const pi = await setup(t, ["side", "subagents", "ui-prompt", "replace.ts"], {
    tuiMode: "fullscreen", compaction: { keepRecentTokens: 1 },
  });
  pi.start.call("task", {name: "billing", prompt: "Review billing."});
  const reply = await pi.tool();
  await pi.input("Review billing.");
  reply.say("Review started.");
  await pi.see("Review started.");
  async function pin() {
    pi.keys("/side Why jitter?", "Enter");
    (await pi.input("Why jitter?")).say("Spread the retries.");
    await pi.see("Pin context");
    pi.keys("M-a");
    await pi.see("[side:1]");
  }
  await pin();
  assert.match(pi.pane(), /^─+ ~ ─\n\[side:1\]\n\n\n── Tasks 1 active /m);
  if (part === "reload") {
    const settings = resolve(pi.dir, "settings.json");
    const config = JSON.parse(readFileSync(settings, "utf8"));
    config.extensions = config.extensions.filter(path => !path.includes("ui-prompt"));
    writeFileSync(settings, JSON.stringify(config));
    pi.keys("/reload", "Enter");
    await pi.see("Reloaded keybindings");
    await pi.see("Tasks 1 active");
    assert.doesNotMatch(pi.pane(), /\[side:1\]|── Tasks|─ ~ ─/);
    await pin();
  } else {
    pi.keys(`/replace ${part}`, "Enter");
    await pi.see(`Installed ${part}`);
  }
  assert.equal(pi.pane().match(/\[side:1\]/g)?.length, 1);
  assert.equal(pi.pane().match(/Tasks 1 active/g)?.length, 1);
  if (part === "wrapper") assert.doesNotMatch(pi.pane(), /^~$/m);
  if (part === "editor") {
    pi.keys("/compact", "Enter");
    const summary = await pi.next("summary", () => true);
    pi.keys("Continue", "Enter");
    await pi.see("Wait for compaction");
    summary.say("Reviewed.");
    await pi.see("Compacted");
    pi.keys("C-u");
  }
  pi.keys("Down");
  await pi.see("› billing");
  pi.keys("Continue");
  await pi.see("Continue");
  if (part === "footer" || part === "wrapper") assert.match(pi.pane(), /\[side:1\] Continue\n\n\n── Tasks 1 active/);
  else assert.match(pi.pane(), /\[side:1\] +\/side to unpin\n─+\nContinue\n─+/);
  pi.keys("Enter");
  const main = await pi.input("Continue");
  assert.match(main.input, /^Continue.*Spread the retries\./s);
  main.say("Done.");
  await pi.see("Done.");
  assert.doesNotMatch(pi.pane(), /\[side:1\]/);
});

test("pinned drafts keep both borders at full width as the prompt grows", async t => {
  const pi = await setup(t, ["ui-prompt", "side"], { tuiMode: "fullscreen" });
  pi.start.say("Ready.");
  await pi.see("Ready.");
  pi.keys("/side Why jitter?", "Enter");
  (await pi.input("Why jitter?")).say("Spread the retries.");
  await pi.see("Pin context");
  pi.keys("M-a");
  await pi.see("[side:1]");
  for (const [i, text] of ["one", "two", "three", "four"].entries()) {
    if (i) pi.keys("C-j");
    pi.keys(text);
    await until(text, () => pi.pane().split("[side:1]").at(-1).includes(text));
    const rows = pi.pane().split("\n");
    const first = rows.indexOf("[side:1] one");
    assert.equal(rows[first - 1], "─".repeat(76) + " ~ ─");
    assert.equal(rows[first + Math.max(3, i + 1)], "─".repeat(80));
    assert.ok(rows.slice(first + i + 1, first + 3).every(row => !row));
  }
});

test("click targets follow tab overflow and scrolling survives hide and resize", async t => {
  const pi = await setup(t, ["side", "ui-prompt"]);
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
  await see("Pin context");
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
  await see("[side:1]");
  keys("Withoutcontext");
  await see("[side:1] Withoutcontext");
  click("context");
  keys("Space");
  await see("[side:1] Without context");
  click("[side:1]");
  await see("alt+a Unpin");
  keys("M-a");
  await until("unpinned", () => !/alt\+a Unpin|\[side:1\]/.test(pane()));
  assert.match(pane(), /Without context/);
  keys("Enter");
  const plain = await pi.input("Without context");
  assert.doesNotMatch(JSON.stringify(plain.messages), /Line 29/);
  plain.say("Ready again.");
  await see("Ready again.");
  keys("/side", "Enter");
  await see("alt+a Pin");
  keys("M-a");
  await see("[side:1]");
  keys("Next", "Enter");
  const next = await pi.input("Next");
  assert.match(next.input, /^Next.*Line 0.*Line 29/s);
  next.say("Done.");
});
