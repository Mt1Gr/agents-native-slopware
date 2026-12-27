import assert from "node:assert/strict";
import { globSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { sandbox, until } from "../subagents/support/pi.mjs";

const repo = resolve(import.meta.dirname, "../../..");
const prompt = "Check the expiry calculation and fix the unit mismatch.";
const reasoning = "Compare the stored value with the clock.";
const final = "Verified the conversion in expiry.ts.";
const scripts = [
  'console.log(await tools.read({path:"expiry.ts"}))',
  'console.log(await tools.bash({command:"grep exp expiry.ts"}))',
  'console.log(await tools.read({path:"expiry.ts"}))',
  'console.log(await tools.edit({path:"expiry.ts",edits:[{oldText:"exp <",newText:"exp * 1000 <"}]}))',
  'console.log(await tools.bash({command:"grep 1000 expiry.ts"}))',
];

for (const version of ["stock", "ui-transcript"]) {
  test(`${version}: preserve Code Mode output and session history`, async (t) => {
    const pi = await sandbox(t, {
      subagents: false,
      prompt,
      settings: {
        packages: version === "stock" ? [] : [repo],
        theme: "dark",
        hideThinkingBlock: true,
        codemode: { mode: "only" },
      },
    });
    const tm = (...args) => pi.tm("parent", ...args);
    const press = (...keys) => tm("send-keys", ...keys);
    const resize = (width, height) => tm("resize-window", "-x", String(width), "-y", String(height));
    async function capture(label, marker) {
      const text = await until(label, () => {
        const screen = tm("capture-pane", "-p");
        // tmux can expose the top of Pi's redraw before the footer arrives.
        return screen.includes(marker) && screen.includes(final) && screen.includes("fake") && screen;
      });
      if (process.env.EVIDENCE) {
        const dir = resolve(process.env.EVIDENCE, version);
        mkdirSync(dir, { recursive: true });
        writeFileSync(resolve(dir, label + ".txt"), text);
        writeFileSync(resolve(dir, label + ".ansi"), tm("capture-pane", "-eNp"));
      }
      return text;
    }
    resize(82, 29);
    const source = resolve(pi.dir, "expiry.ts");
    writeFileSync(source, "export const expired = (exp: number) => exp < Date.now()\n");
    let request = pi.start;
    if (version !== "stock") {
      // The full package also requests a session title in parallel with the agent.
      const second = await pi.input(prompt);
      const title = request.names.length ? second : request;
      if (title === request) request = second;
      assert.deepEqual(title.names, []);
      title.say("Fix expiry units");
    }
    for (const [i, code] of scripts.entries()) {
      if (i === 0) request.stream("Inspect the timestamp units.");
      if (i === 1) request.think(reasoning);
      if (i === 3) request.stream("Expiry is in seconds. Convert it to milliseconds.");
      request.call("codemode", { code });
      request = await pi.tool();
      assert.match(request.input, /Script completed/);
    }
    request.say(final);
    const viewport = await capture("viewport", final);
    assert.match(readFileSync(source, "utf8"), /exp \* 1000 < Date.now/);
    const [file] = globSync(pi.dir + "/sessions/**/*.jsonl");
    const saved = readFileSync(file, "utf8");
    const messages = saved
      .trim()
      .split("\n")
      .map(JSON.parse)
      .map((e) => e.message)
      .filter(Boolean);
    const blocks = messages.filter((m) => m.role === "assistant").flatMap((m) => m.content);
    const calls = blocks.filter((b) => b.type === "toolCall");
    const results = messages.filter((m) => m.role === "toolResult");
    assert.deepEqual(
      calls.map((c) => c.arguments.code),
      scripts,
    );
    assert.deepEqual(
      results.map((r) => r.toolCallId),
      calls.map((c) => c.id),
    );
    assert.deepEqual(
      blocks.slice(1, 4).map((b) => b.type),
      ["toolCall", "thinking", "toolCall"],
    );
    t.diagnostic(
      `${calls.length} saved scripts, ${results.length} matching results, prompt in 82×29: ${viewport.includes(prompt)}`,
    );

    resize(100, 130);
    const hidden = await capture("hidden", prompt);
    press("C-t");
    const visible = await capture("visible", reasoning);
    press("C-o");
    const chronological = await capture("chronological", "Tool output: expanded");
    assert.match(chronological, /tools\.read[\s\S]*Compare the stored value with the clock\.[\s\S]*tools\.bash/);
    press("C-o");
    press("C-t");
    const again = await capture("again", "Thinking blocks: hidden");
    assert.ok(!again.includes(reasoning));
    press("C-o");
    const expanded = await capture("expanded", "Tool output: expanded");
    assert.deepEqual(
      expanded
        .split("\n")
        .map((s) => s.trim())
        .filter((s) => s.startsWith("console.log(")),
      scripts,
    );
    assert.equal(expanded.match(/<console_output>/g)?.length, 5);
    t.diagnostic("Ctrl+O restored all five scripts and outputs in order");
    press("C-o");
    press("/reload", "Enter");
    const reload = await capture("reload", "Reloaded keybindings");
    assert.equal(readFileSync(file, "utf8"), saved, "viewing or reloading altered the session");
    t.diagnostic("Session JSONL byte-identical after toggles and /reload");
    for (const screen of [hidden, visible, chronological, again, expanded, reload]) {
      let last = -1;
      for (const message of [
        prompt,
        "Inspect the timestamp units.",
        "Expiry is in seconds. Convert it to milliseconds.",
        final,
      ]) {
        assert.ok(screen.indexOf(message) > last, `missing or misplaced: ${message}`);
        last = screen.indexOf(message);
      }
    }
    assert.doesNotMatch(visible, /Thinking\.\.\./);
    if (version === "stock") {
      for (const screen of [hidden, again, reload]) assert.match(screen, /Thinking\.\.\./);
      const before = visible.split("Inspect the timestamp units.")[1].split(reasoning)[0];
      assert.match(before, /✓.*read/, "Pi displays the first read before reasoning");
      return;
    }
    assert.match(viewport, /▸ 1 edit · 1 command/);
    for (const screen of [hidden, again, reload]) {
      assert.doesNotMatch(screen, /<console_output>|Thinking\.\.\./);
      assert.deepEqual(screen.match(/▸ .*/g), ["▸ 2 reads · 1 command", "▸ 1 edit · 1 command"]);
      assert.match(screen, /Inspect the timestamp units\.\n\n ▸ 2 reads · 1 command\n\n Expiry is in seconds/);
    }
    assert.match(visible, /▸ Read expiry\.ts[\s\S]*Compare the stored value with the clock\.\n\n ▸ 1 read · 1 command/);
  });
}
