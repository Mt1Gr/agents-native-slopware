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
  pi.tm("parent", "resize-window", "-t", "main", "-x", "144", "-y", "24");
  const pane = () => pi.tm("parent", "capture-pane", "-p", "-t", "main");
  const keys = (...args) => pi.tm("parent", "send-keys", "-t", "main", ...args);
  const see = text => until(text, () => pane().includes(text));
  function frame() {
    const lines = pane().split("\n");
    const columns = Number(pi.tm("parent", "display-message", "-p", "#{pane_width}"));
    const divider = lines.at(-1).indexOf("│");
    // The driver trims the first row's leading spaces.
    assert.ok(lines.slice(1).every(row => /[│├┤┼]/.test(row[divider])), pane());
    return { width: columns - divider, height: lines.length };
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

async function pinnedFollowUp(t, extensions) {
  const pi = await setup(t, ["side", "skill-picker", ...extensions], { skills: [resolve(import.meta.dirname, "../../../skills")] });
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
  return pi;
}

test("native Alt+Up preserves mentions after a restored reference and counts it as delivered", async t => {
  const pi = await pinnedFollowUp(t, []);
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

test("UI Prompt keeps a pinned follow-up separate from the draft's skill mention", async t => {
  const pi = await pinnedFollowUp(t, ["ui-prompt"]);
  await pi.see("clear to remove");
  assert.match(pi.pane(), /Check \$github please/);
  pi.keys("Enter");
  await pi.see("Follow-up: Review this");
  pi.start.say(" Finished.");
  const pinned = await pi.next("pinned follow-up", () => true);
  assert.match(pinned.input, /^Review this.*Spread retries\..*Try \$commit instead\.\nEnd of side chat\.$/s);
  pinned.say("Received.");
  await pi.see("Received.");
  pi.keys("Enter");
  const draft = await pi.next("separate draft", () => true);
  assert.match(draft.input, /^<skill name="github".*Check github please$/s);
  assert.doesNotMatch(draft.input, /Spread retries/);
  draft.say("Checked.");
  await pi.see("Checked.");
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

test("Side respects hook-only policies and runs nested tools in its own session", async t => {
  const pi = await setup(t, ["side", "identity.ts", "policy.ts", "subagents", "background", "schedule"],
    { defaultTools: ["+codemode", "+tool_search"] });
  writeFileSync(resolve(pi.dir, "sample.txt"), "original");
  pi.start.say("Ready.");
  await pi.see("Ready.");
  pi.keys("/side Inspect sample", "Enter");
  const side = await pi.input("Inspect sample");
  for (const name of ["codemode", "tool_search"]) assert.ok(side.names.includes(name), side.names.join(", "));
  for (const name of ["task", "task_status", "background_agent", "background_status", "schedule"]) {
    assert.ok(pi.start.names.includes(name), name);
    assert.ok(!side.names.includes(name), name);
  }
  side.call("nested_read", {});
  const read = await pi.tool();
  read.call("write", { path: "sample.txt", content: "changed" });
  const write = await pi.tool();
  assert.match(write.input, /Writes disabled by policy/);
  assert.equal(readFileSync(resolve(pi.dir, "sample.txt"), "utf8"), "original");
  assert.match(read.input, /original/);
  write.say("Done.");
  await pi.see("Done.");
  pi.keys("Escape");
  await until("hidden", () => !pi.pane().includes("esc hide"));
  pi.keys("/reload", "Enter");
  await pi.see("Reloaded keybindings");
  assert.equal(readFileSync(resolve(pi.dir, "shutdown.txt"), "utf8"), "closed");
});

test("Side ignores hidden input while the terminal is too narrow", async t => {
  const pi = await setup(t, ["side"], { tuiMode: "fullscreen" });
  pi.start.say("Ready.");
  await pi.see("Ready.");
  pi.keys("/side", "Enter");
  await pi.see("esc hide");
  pi.keys("Keep draft");
  await pi.see("Keep draft");
  const resize = width => pi.tm("parent", "resize-window", "-t", "main", "-x", width, "-y", "24");
  resize("57");
  await pi.see("│ Resize");
  pi.keys("hidden", "M-t", "Escape");
  await until("dismissed", () => !pi.pane().includes("│ Resize"));
  resize("144");
  pi.keys("/side", "Enter");
  await pi.see("Keep draft");
  assert.doesNotMatch(pi.pane(), /hidden/);
});

test("Side sees live Bash output across its own tools without changing queued messages", async t => {
  const pi = await setup(t, ["side", "identity.ts", "ui-prompt"], { tuiMode: "fullscreen" });
  pi.start.call("bash", { command: "echo phase-$((6*7)); while ! test -f ready; do sleep .1; done; echo finished" });
  await pi.see("phase-42");
  pi.keys("Afterwards", "M-Enter", "First", "Enter");
  await pi.see("Steering:");
  pi.keys("/side Check progress", "Enter");
  const side = await pi.input("Check progress");
  await pi.see("Main · running");
  assert.deepEqual(pi.frame(), { width: 48, height: 24 });
  assert.match(pi.pane(), /│  phase-42/);
  assert.match(pi.pane(), /─+ ~ ─┼─+\n.*› .*\n.*│\n.*│\n─{96}┼─{47}/);
  const live = JSON.stringify(side.messages);
  assert.match(live, /phase-42/);
  assert.match(live, /running/);
  assert.doesNotMatch(live, /Afterwards|First/);
  side.call("session_identity", {});
  const identity = await pi.tool();
  assert.match(identity.input, /^[a-f0-9-]{36}$/);
  assert.notEqual(identity.input, pi.id);
  identity.call("write", { path: "side.txt", content: "private file" });
  const written = await pi.tool();
  assert.equal(readFileSync(resolve(pi.dir, "side.txt"), "utf8"), "private file");
  writeFileSync(resolve(pi.dir, "ready"), "");
  const main = await pi.input("First");
  await pi.see("Main · working");
  assert.doesNotMatch(pi.pane(), /│  phase-42/);
  assert.doesNotMatch(JSON.stringify(main.messages), /Check progress|side.txt|private file/);
  written.call("bash", { command: "cat side.txt" });
  const continued = await pi.tool();
  assert.match(continued.input, /private file/);
  assert.doesNotMatch(JSON.stringify(continued.messages), /Main tool activity|Afterwards/);
  assert.ok(continued.messages.some(m => m.role === "tool" && JSON.stringify(m).includes("phase-42")));
  continued.say("Private answer.");
  await pi.see("Private answer.");
  main.say("Steered.");
  const queued = await pi.input("Afterwards");
  assert.doesNotMatch(JSON.stringify(queued.messages), /Private answer|Check progress|side.txt/);
  queued.say("Done.");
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
  assert.ok(first.names.includes("bash"));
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
  const pi = await setup(t, ["side"], { tuiMode: "regular", quietStartup: true });
  pi.start.say("Ready.");
  await pi.see("Ready.");
  pi.tm("parent", "resize-window", "-t", "main", "-x", "80", "-y", "13");
  pi.keys("/side Why jitter?", "Enter");
  const q = await pi.input("Why jitter?");
  q.stream("Spread retries");
  await pi.see("Spread retries");
  await pi.see("─".repeat(54) + "┼");
  const initial = pi.frame();
  assert.equal(pi.pane().match(/─{54}┼─/g)?.length, 2);
  pi.keys("What", "C-j", "about", "C-j", "the", "C-j", "limit?");
  await pi.see("limit?");
  assert.match(pi.pane(), /Spread retries.*What.*about.*the.*limit\?/s);
  assert.match(pi.pane(), /─{54}┤.*the/);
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
  await pi.see("alt+a Pin");
  pi.tm("parent", "resize-window", "-t", "main", "-x", "60", "-y", "13");
  await pi.see("┼───────────────────");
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
    assert.equal(rows[first - 1], "─".repeat(140) + " ~ ─");
    assert.equal(rows[first + Math.max(3, i + 1)], "─".repeat(144));
    assert.ok(rows.slice(first + i + 1, first + 3).every(row => !row));
  }
});

test("clicking either editor moves typing between drafts without hiding Side", async t => {
  const pi = await setup(t, ["side", "ui-prompt"], { tuiMode: "fullscreen" });
  pi.start.say("Ready.");
  await pi.see("Ready.");
  pi.keys("/side", "Enter");
  await pi.see("Ask a side question");
  pi.keys("Why retry?");
  await pi.see("Why retry?");
  function click(x) {
    const rows = pi.pane().split("\n");
    const y = rows.findIndex(row => row.includes("retry?")) + 1;
    pi.keys("-l", `\x1b[<0;${x};${y}M\x1b[<0;${x};${y}m`);
  }
  click(10);
  pi.keys("Add tests");
  await until("main draft", () => /Add tests +│ +› Why retry\?/.test(pi.pane()));
  click(pi.pane().split("\n").find(row => row.includes("retry?")).indexOf("retry?") + 1);
  pi.keys("not ");
  await pi.see("Why not retry?");
  click(20);
  pi.keys("!", "Enter");
  (await pi.input("Add tests!")).say("Done.");
  await pi.see("Done.");
  await pi.see("Why not retry?");
});

test("click targets follow tab overflow and scrolling survives hide and resize", async t => {
  const pi = await setup(t, ["side", "ui-prompt"]);
  const { keys, see, pane } = pi;
  function clickHeader(label) {
    // tm() trims the first row. Measure from the drawer divider, not main's text.
    const rows = pane().split("\n");
    const divider = rows.at(-1).indexOf("│");
    const header = rows[0].slice(rows[0].lastIndexOf("│"));
    const offset = header.lastIndexOf(label);
    assert.ok(divider >= 0 && offset > 0, header);
    const x = divider + offset + 1;
    keys("-l", `\x1b[<0;${x};1M\x1b[<0;${x};1m`);
  }
  function click(label) {
    const lines = pane().split("\n").reverse();
    const i = lines.findIndex(line => line.includes(label));
    assert.ok(i >= 0, label);
    const x = lines[i].indexOf(label) + 1;
    const y = Number(pi.tm("parent", "display-message", "-p", "#{pane_height}")) - i;
    keys("-l", `\x1b[<0;${x};${y}M\x1b[<0;${x};${y}m`);
  }
  pi.start.say("Ready. Check retries + timeouts.");
  await see("Ready.");
  keys("/side", "Enter");
  await see("Ask a side question");
  const wide = pi.frame();
  assert.deepEqual(wide, { width: 48, height: 24 });
  keys("Explain the retry limit", "Enter");
  const q = await pi.input("Explain the retry limit");
  q.stream(Array.from({ length: 30 }, (_, i) => `Line ${i}`).join("\n\n"));
  await see("Line 29");
  assert.deepEqual(pi.frame(), wide);
  q.say(".");
  await see("Pin context");
  keys("M-u", "M-u", "M-u", "M-u", "M-u");
  await see("Line 0");
  clickHeader("+");
  await see("Ask a side question");
  assert.match(pane(), /Side ×/);
  assert.equal(pane().split("×").length, 2);
  clickHeader("×");
  await see("Line 0");
  clickHeader("+");
  await see("Ask a side question");
  assert.deepEqual(pi.frame(), wide);
  pi.tm("parent", "resize-window", "-t", "main", "-x", "91", "-y", "16");
  await see("+1");
  const narrow = pi.frame();
  assert.equal(narrow.width, 30);
  clickHeader("+1");
  await see("New chat");
  assert.deepEqual(pi.frame(), narrow);
  click("Explain the retry");
  await see("Line 0");
  assert.deepEqual(pi.frame(), narrow);
  clickHeader("×");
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
