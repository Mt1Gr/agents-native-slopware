import assert from "node:assert/strict";
import { globSync, mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { sandbox, until } from "../subagents/support/pi.mjs";

async function setup(t, extensions = ["side"], settings = {}, keybindings) {
  const pi = await sandbox(t, {
    subagents: false,
    prompt: "Review retries",
    keybindings,
    extensions: extensions.map((name) =>
      resolve(import.meta.dirname, name.endsWith(".ts") ? name : `../../extensions/${name}/index.ts`),
    ),
    settings,
  });
  pi.tm("parent", "resize-window", "-t", "main", "-x", "144", "-y", "24");
  const pane = () => pi.tm("parent", "capture-pane", "-p", "-t", "main");
  const keys = (...args) => pi.tm("parent", "send-keys", "-t", "main", ...args);
  const see = (text) => until(text, () => pane().includes(text));
  function frame() {
    const lines = pane().split("\n");
    const columns = Number(pi.tm("parent", "display-message", "-p", "#{pane_width}"));
    const divider = lines.at(-1).indexOf("│");
    // The driver trims the first row's leading spaces.
    assert.ok(
      lines.slice(1).every((row) => /[│├┤┼]/.test(row[divider])),
      pane(),
    );
    return { width: columns - divider, height: lines.length };
  }
  return { ...pi, pane, keys, see, frame };
}

test("a deferred skill conflict preserves the newer draft", async (t) => {
  const pi = await setup(t, ["skill-picker"], {
    skills: [resolve(import.meta.dirname, "../../../skills")],
    compaction: { keepRecentTokens: 1 },
  });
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

test("Side respects hook-only policies and runs nested tools in its own session", async (t) => {
  const pi = await setup(t, ["side", "identity.ts", "policy.ts", "subagents", "background", "schedule"], {
    defaultTools: ["+codemode", "+tool_search"],
  });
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

test("Side ignores hidden input while the terminal is too narrow", async (t) => {
  const pi = await setup(t, ["side"], { tuiMode: "fullscreen" });
  pi.start.say("Ready.");
  await pi.see("Ready.");
  pi.keys("/side", "Enter");
  await pi.see("esc hide");
  pi.keys("Keep draft");
  await pi.see("Keep draft");
  const resize = (width) => pi.tm("parent", "resize-window", "-t", "main", "-x", width, "-y", "24");
  resize("57");
  await pi.see("│ Resize");
  pi.keys("hidden", "M-t", "Escape");
  await until("dismissed", () => !pi.pane().includes("│ Resize"));
  resize("144");
  pi.keys("/side", "Enter");
  await pi.see("Keep draft");
  assert.doesNotMatch(pi.pane(), /hidden/);
});

test("Side sees live Bash output across its own tools without changing queued messages", async (t) => {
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
  assert.ok(continued.messages.some((m) => m.role === "tool" && JSON.stringify(m).includes("phase-42")));
  continued.say("Private answer.");
  await pi.see("Private answer.");
  main.say("Steered.");
  const queued = await pi.input("Afterwards");
  assert.doesNotMatch(JSON.stringify(queued.messages), /Private answer|Check progress|side.txt/);
  queued.say("Done.");
});

test("hide preserves drafts, Stop and Retry isolate cancelled text, and New confirms discard", async (t) => {
  const pi = await setup(t);
  const { keys, see, pane } = pi;
  pi.start.say("Ready.");
  await see("Ready.");
  keys("/side", "Enter");
  await see("Ask a side question");
  const initial = pi.frame();
  assert.ok(initial.height >= 18);
  keys("Explain", "Escape");
  await until("hidden", () => !pane().includes("alt+n"));
  keys("/side", "Enter");
  await see("Explain");
  keys("Enter");
  (await pi.input("Explain")).stream("Cancelled fragment");
  await see("Cancelled fragment");
  assert.deepEqual(pi.frame(), initial);
  keys("M-s");
  await see("Stopped");
  assert.doesNotMatch(pane(), /alt+a/);
  keys("M-s");
  const retry = await pi.input("Explain");
  assert.doesNotMatch(JSON.stringify(retry.messages), /Cancelled fragment/);
  retry.say("Recovered.");
  await see("Recovered.");
  keys("M-n");
  await see("Discard & start new");
  keys("Enter");
  await see("Recovered.");
  keys("M-n", "Down", "Enter");
  await see("Ask a side question");
  assert.doesNotMatch(pane(), /Recovered/);
});

test("a multiline draft leaves the streaming answer visible in a short pane", async (t) => {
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

test("a wrapped append warning fits without moving the footer", async (t) => {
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
  await pi.see("alt+p");
  pi.tm("parent", "resize-window", "-t", "main", "-x", "60", "-y", "13");
  await pi.see("┼───────────────────");
  const initial = pi.frame();
  pi.keys("M-a");
  await pi.see("Not enough room");
  assert.deepEqual(pi.frame(), initial);
  assert.match(pi.pane(), /\/compact.*then retry\..*alt\+a/s);
});

for (const part of ["editor", "footer", "wrapper", "reload"])
  test(`Side and Tasks follow the active editor: ${part}`, async (t) => {
    const pi = await setup(t, ["side", "subagents", "ui-prompt", "replace.ts"], {
      tuiMode: "fullscreen",
      compaction: { keepRecentTokens: 1 },
    });
    pi.start.call("task", { name: "billing", prompt: "Review billing." });
    const reply = await pi.tool();
    await pi.input("Review billing.");
    reply.say("Review started.");
    await pi.see("Review started.");
    if (part === "reload") {
      const settings = resolve(pi.dir, "settings.json");
      const config = JSON.parse(readFileSync(settings, "utf8"));
      config.extensions = config.extensions.filter((path) => !path.includes("ui-prompt"));
      writeFileSync(settings, JSON.stringify(config));
      pi.keys("/reload", "Enter");
      await pi.see("Reloaded keybindings");
      await pi.see("Tasks 1 active");
    } else {
      pi.keys(`/replace ${part}`, "Enter");
      await pi.see(`Installed ${part}`);
    }
    assert.equal(pi.pane().match(/Tasks 1 active/g)?.length, 1);
    if (part === "wrapper") assert.doesNotMatch(pi.pane(), /^~$/m);
    pi.keys("/side Why jitter?", "Enter");
    (await pi.input("Why jitter?")).say("Spread retries.");
    await pi.see("alt+a Append");
    pi.keys("M-a");
    await pi.see("▸ Side");
    pi.keys("Down");
    await pi.see("› billing");
    pi.keys("Continue");
    await pi.see("Continue");
    pi.keys("Enter");
    const main = await pi.input("Continue");
    assert.match(JSON.stringify(main.messages), /Spread retries/);
    main.say("Done.");
    await pi.see("Done.");
  });

test("clicking either editor moves typing between drafts without hiding Side", async (t) => {
  const pi = await setup(t, ["side", "ui-prompt"], { tuiMode: "fullscreen" });
  pi.start.say("Ready.");
  await pi.see("Ready.");
  pi.keys("/side", "Enter");
  await pi.see("Ask a side question");
  pi.keys("Why retry?");
  await pi.see("Why retry?");
  function click(x) {
    const rows = pi.pane().split("\n");
    const y = rows.findIndex((row) => row.includes("retry?")) + 1;
    pi.keys("-l", `\x1b[<0;${x};${y}M\x1b[<0;${x};${y}m`);
  }
  click(10);
  pi.keys("Add tests");
  await until("main draft", () => /Add tests +│ +› Why retry\?/.test(pi.pane()));
  click(
    pi
      .pane()
      .split("\n")
      .find((row) => row.includes("retry?"))
      .indexOf("retry?") + 1,
  );
  pi.keys("not ");
  await pi.see("Why not retry?");
  click(20);
  pi.keys("!", "Enter");
  (await pi.input("Add tests!")).say("Done.");
  await pi.see("Done.");
  await pi.see("Why not retry?");
});

test("footer actions work and scrolling survives hide and resize", async (t) => {
  const pi = await setup(t, ["side", "ui-prompt"]);
  const { keys, see, pane } = pi;
  function click(label) {
    const lines = pane().split("\n").reverse();
    const i = lines.findIndex((line) => line.includes(label));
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
  await see("alt+a Append");
  keys("M-u", "M-u", "M-u", "M-u", "M-u");
  await see("Line 0");
  click("alt+n");
  await see("Keep chat");
  click("Keep chat");
  await see("Line 0");
  keys("Escape");
  await until("hidden", () => !pane().includes("alt+n"));
  keys("/side", "Enter");
  await see("Line 0");
  pi.tm("parent", "resize-window", "-t", "main", "-x", "91", "-y", "16");
  await see("alt+p");
  assert.equal(pi.frame().width, 30);
  click("alt+a");
  await see("▸ Side");
});

test("Append adds only new answers without sending a prompt or activating mentions", async (t) => {
  const pi = await setup(t, ["side", "ui-prompt", "thread-picker", "skill-picker"]);
  pi.start.say("Ready.");
  await pi.see("Ready.");
  pi.keys("/side Why jitter?", "Enter");
  (await pi.input("Why jitter?")).say("Spread retries. $commit @pi:example");
  await pi.see("alt+a Append");
  pi.keys("M-a");
  await pi.see("▸ Side");
  pi.keys("/side", "Enter");
  await pi.see("Ask a follow-up");
  assert.doesNotMatch(pi.pane(), /alt\+a/);
  pi.keys("When?", "Enter");
  (await pi.input("When?")).say("On timeout.");
  await pi.see("alt+a Append");
  pi.keys("M-a");
  await pi.see("▸ Side  When?");
  pi.keys("Continue", "Enter");
  const main = await pi.next("next request", () => true);
  assert.equal(main.input, "Continue");
  const messages = JSON.stringify(main.messages);
  assert.equal(messages.match(/Spread retries/g)?.length, 1);
  assert.match(messages, /On timeout\./);
  main.say("Done.");
});

test("Append accounts for the retained summary before the first post-compaction reply", async (t) => {
  const pi = await setup(t, ["side"], { compaction: { keepRecentTokens: 1, reserveTokens: 512 } });
  pi.start.say("Ready.");
  const path = resolve(pi.dir, "models.json");
  const config = JSON.parse(readFileSync(path, "utf8"));
  config.providers.fixture.models.push({ id: "small", contextWindow: 8192 });
  writeFileSync(path, JSON.stringify(config));
  pi.tm("parent", "new-window", "pi", "--model", "fixture/small", "Check limits");
  (await pi.input("Check limits")).say("Checked limits.");
  await pi.see("Checked limits.");
  pi.keys("/compact", "Enter");
  (await pi.next("summary", () => true)).say("Summary. ".repeat(2400));
  await pi.see("Compacted");
  pi.keys("/side Why jitter?", "Enter");
  (await pi.input("Why jitter?")).say("Spread retries. ".repeat(800));
  await pi.see("alt+p");
  pi.keys("M-a");
  await pi.see("Not enough room");
});

test("a failed append stays available for retry", async (t) => {
  const pi = await setup(t);
  pi.start.say("Ready.");
  await pi.see("Ready.");
  pi.keys("/side Why jitter?", "Enter");
  (await pi.input("Why jitter?")).say("Spread retries.");
  await pi.see("alt+a Append");
  const [file] = globSync(`${pi.dir}/sessions/**/*_${pi.id}.jsonl`);
  renameSync(file, file + ".backup");
  mkdirSync(file);
  try {
    pi.keys("M-a");
    await pi.see("Could not append");
    assert.match(pi.pane(), /alt\+a Append/);
  } finally {
    rmdirSync(file);
    renameSync(file + ".backup", file);
  }
  pi.keys("M-a");
  await pi.see("▸ Side");
  assert.equal(readFileSync(file, "utf8").match(/Spread retries/g)?.length, 1);
});

test("Append waits for a busy main turn without steering or requesting another turn", async (t) => {
  const pi = await setup(t);
  pi.start.stream("Reviewing.");
  await pi.see("Reviewing.");
  pi.keys("/side Why jitter?", "Enter");
  (await pi.input("Why jitter?")).say("Spread retries.");
  await pi.see("alt+a Append");
  pi.keys("M-a");
  await until("hidden", () => !pi.pane().includes("alt+n"));
  assert.doesNotMatch(pi.pane(), /Steering:|▸ Side/);
  pi.keys("/side", "Enter");
  await pi.see("Ask a follow-up");
  assert.doesNotMatch(pi.pane(), /alt\+a/);
  pi.keys("M-a", "Escape");
  pi.start.say(" Done.");
  await pi.see("▸ Side");
  pi.keys("Continue", "Enter");
  const next = await pi.next("next prompt", () => true);
  assert.equal(next.input, "Continue");
  assert.equal(JSON.stringify(next.messages).match(/Spread retries/g)?.length, 1);
  next.say("OK.");
});

test("Open Pi saves a resumable Side session without main or unfinished drafts", async (t) => {
  const pi = await setup(t);
  pi.start.say("Ready.");
  const dir = resolve(pi.dir, "Sam's $work");
  pi.tm("parent", "new-window", "pi", "--session-dir", dir, "--model", "fixture/fake", "Private question");
  pi.tm("parent", "resize-window", "-x", "180", "-y", "24");
  (await pi.input("Private question")).say("Private main answer.");
  await pi.see("Private main answer.");
  pi.keys("/side Explain jitter", "Enter");
  (await pi.input("Explain jitter")).call("bash", { command: "echo sample" });
  (await pi.tool()).say("Randomize delays.");
  await pi.see("alt+p Pi");
  pi.keys("draft", "M-p");
  await pi.see("Send or clear");
  pi.keys("C-u", "M-p");
  await pi.see("Side saved.");
  const command = pi.pane().match(/pi --session .+/)[0];
  const saved = globSync(`${dir}/*.jsonl`).find((file) => readFileSync(file, "utf8").includes("Randomize delays."));
  const history = readFileSync(saved, "utf8");
  assert.doesNotMatch(history, /Private main answer|Review retries|Side conversation begins|draft/);
  assert.match(history, /toolResult/);
  pi.tm("parent", "new-window", "/bin/sh", "-c", command);
  await pi.see("Randomize delays.");
  pi.keys("Why?", "Enter");
  const next = await pi.input("Why?");
  assert.match(JSON.stringify(next.messages), /Explain jitter.*Randomize delays/s);
  next.say("Done.");
});
