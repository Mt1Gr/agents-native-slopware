import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, globSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { until } from "../subagents/support/pi.mjs";
import { session } from "./support/session.mjs";

describe("Code Mode transcripts", { concurrency: 2 }, () => {
  test("review: accepted approval separates prior, approved and later scripts", async (t) => {
    const s = await session(t, { fixture: true });
    await s.call('text("before")');
    const approval = s.call('text("confirm")');
    await s.see(/Approve test operation\?/);
    s.press("Enter");
    assert.match(await approval, /Script completed/);
    await s.call('text("after")');
    s.request.say("Approval complete.");
    const screen = await s.see(/Approval complete/, "accepted");
    assert.match(screen, /▸ 2 scripts[\s\S]*Warning: Approval pending[\s\S]*▸ 1 script/);
  });

  test("review: caught failure visible before parallel sibling finishes", async (t) => {
    const s = await session(t, { fixture: true });
    const codes = [
      'try { await tools.read({path:"missing.txt"}) } catch { text("handled") }',
      'await tools.bash({command:"sleep 3; touch slow-done"})',
    ];
    s.request.toolDelta(
      codes.map((code, index) => ({
        index,
        id: index ? "call_slow" : "call_fast",
        type: "function",
        function: { name: "codemode", arguments: JSON.stringify({ code }) },
      })),
      true,
    );
    const file = resolve(s.pi.dir, "fast-result.json");
    await until("fast result", () => existsSync(file));
    assert.equal(JSON.parse(readFileSync(file, "utf8")).details.calls[0].status, "error");
    await s.see(/sleep 3/);
    await sleep(200);
    const screen = await s.see(/sleep 3/, "parallel");
    assert.equal(existsSync(resolve(s.pi.dir, "slow-done")), false);
    assert.match(screen, /✗ Read failed: missing\.txt[\s\S]*Running sleep 3/);
    (await s.pi.tool()).say("Both done.");
    const done = await s.see(/Both done/);
    assert.match(done, /▸ 1 command · ✗ Read failed/);
  });

  test("split-turn compaction keeps the retained read visible live and on reload", async (t) => {
    const s = await session(t, { fixture: true, settings: { compaction: { keepRecentTokens: 1 } } });
    for (const name of ["first", "second", "retained"]) {
      writeFileSync(resolve(s.pi.dir, `${name}.txt`), name);
      await s.call(`await tools.read({path:"${name}.txt"})`);
    }
    s.request.say("Three finished.");
    assert.deepEqual((await s.see(/Three finished/)).match(/▸ .*/g), ["▸ 3 reads"]);
    s.press("/compact", "Enter");
    await until("saved compaction", () => s.entries().at(-1).type === "compaction");
    const live = await s.see(/Three finished[\s\S]*Compacted from/, "compacted");
    s.press("/reload", "Enter");
    const replay = await s.see(/Reloaded keybindings/, "replayed");
    s.press("C-o");
    const expanded = await s.see(/tools\.read.*retained\.txt/, "retained");
    assert.doesNotMatch(expanded, /tools\.read.*(first|second)\.txt/);
    for (const screen of [live, replay]) assert.deepEqual(screen.match(/▸ .*/g), ["▸ Read retained.txt"]);
  });

  test("review: expanding mid-execution includes time spent collapsed", async (t) => {
    const s = await session(t);
    s.request.call("codemode", { code: 'await tools.bash({command:"sleep 5"})' });
    await s.see(/sleep 5/);
    await sleep(2200);
    s.press("C-o");
    const screen = await s.see(/Elapsed [\d.]+s/, "elapsed");
    const elapsed = Number(screen.match(/Elapsed ([\d.]+)s/)[1]);
    t.diagnostic(`First expanded frame after 2200 ms collapsed: ${elapsed}s`);
    assert.ok(elapsed >= 2);
    (await s.pi.tool()).say("Timer done.");
    assert.match(await s.see(/Timer done/), /Took [5-9]\.\ds/);
  });

  test("review: a mouse-expanded singleton is not counted by later summaries", async (t) => {
    const s = await session(t, { fullscreen: true });
    await s.call('text("one")');
    await s.see(/▸ 1 script/);
    s.click(/▸ 1 script/);
    await s.see(/text\("one"\)/);
    await s.call('text("two")');
    s.request.say("More work arrived.");
    const screen = await s.see(/More work arrived/, "singleton");
    assert.match(screen, /text\("one"\)[\s\S]*▸ 1 script/);
    assert.doesNotMatch(screen, /2 scripts/);
  });

  test("clicking expanded scripts never duplicates or loses a script", async (t) => {
    const s = await session(t, { fullscreen: true });
    for (const name of ["one", "two", "three"]) await s.call(`text("${name}")`);
    s.request.say("Ready for clicks.");
    await s.see(/Ready for clicks/);
    s.press("C-o");
    await s.see(/text\("three"\)/);
    s.click(/^ *three$/);
    await sleep(200);
    const screen = await s.see(/Ready for clicks/, "clicked-result");
    assert.match(screen, /text\("one"\)[\s\S]*text\("two"\)[\s\S]*▸ 1 script/);
    s.click(/text\("one"\)/);
    await until("first collapsed", () => !s.pane().includes('text("one")'));
    assert.match(await s.see(/Ready for clicks/, "clicked-call"), /▸ 1 script[\s\S]*text\("two"\)[\s\S]*▸ 1 script/);
  });

  test("a failed output save stays visible between successful scripts", async (t) => {
    const s = await session(t, { fixture: true });
    await s.call('text("[Could not save the full output: example]")');
    const output = await s.call('// @options: {"max_output_tokens": 200}\ntext("unsaved-log".repeat(1000))');
    assert.match(output, /Script completed[\s\S]*Could not save the full output:.*ENOTDIR/);
    await s.call('await tools.write({path:"receipt",content:"ok"})');
    s.request.say("Log checked.");
    const screen = await s.see(/Log checked/, "unsaved");
    const warning = /▸ 1 script\n ▸ 1 script · ⚠ output save failed\n ▸ Wrote receipt/;
    assert.match(screen, warning);
    assert.doesNotMatch(screen, /example|unsaved-log|ENOTDIR/);
    s.press("/reload", "Enter");
    assert.match(await s.see(/Reloaded keybindings/), warning);
    s.press("C-o");
    assert.match(await s.see(/ENOTDIR/), /Could not save the full output/);
  });

  const caughtRead = 'try { await tools.read({path:"missing.txt"}) } catch { text("handled") }';
  const generate = (prompt) =>
    `await models.generateImages({provider:"test-images",id:"pixel"},{input:[{type:"text",text:"${prompt}"}]})`;

  test("Code Mode distinguishes mixed outcomes, script failures and a successful retry", async (t) => {
    const s = await session(t, { fullscreen: true });
    writeFileSync(resolve(s.pi.dir, "test.sh"), "echo failing-test; exit 1\n");
    await s.call(
      'await tools.write({path:"config.json",content:"{}"}); text(await tools.bash({command:"sh test.sh"}))',
    );
    await s.call('throw new Error("missing configuration")');
    await s.call('await tools.write({path:"test.sh",content:"echo passed"})');
    await s.call('text(await tools.bash({command:"sh test.sh"}))');
    s.request.say("Retry complete.");
    const screen = await s.see(/Retry complete/, "outcomes");
    const results = s
      .entries()
      .filter((e) => e.message?.role === "toolResult")
      .map((e) => e.message);
    assert.equal(results[0].isError, false);
    assert.deepEqual(
      results[0].details.calls.map((c) => c.status),
      ["ok", "error"],
    );
    assert.equal(results[1].isError, true);
    const mixed = /codemode +[\d.<]+s\n +✗ bash  sh test\.sh\n +… 1 other success/;
    const group = /▸ 2 writes · 1 command · ✗ 2 failed/;
    assert.match(screen, group);
    assert.doesNotMatch(screen, /config\.json|failing-test|missing configuration/);
    s.click(group);
    assert.match(
      await s.see(mixed),
      /✗ Script failed[\s\S]*▸ codemode · Wrote test.sh[\s\S]*▸ codemode · Ran sh test.sh/,
    );
    for (const row of [/… 1 other success/, /✗ bash  sh test/]) {
      s.click(row);
      const clicked = await s.see(/failing-test/, "outcomes-clicked");
      assert.match(clicked, /✓ write .*config\.json[\s\S]*✗ bash[\s\S]*✗ Script failed/);
      s.click(/▾ codemode/);
      await s.see(mixed);
    }
    s.press("C-o");
    assert.match(await s.see(/Tool output: expanded/), /failing-test[\s\S]*missing configuration[\s\S]*passed/);
    s.press("C-o");
    s.press("/reload", "Enter");
    assert.match(await s.see(/Reloaded keybindings/), group);
  });

  test("native: paused duplicate ID cannot report a second success", async (t) => {
    const s = await session(t);
    const delta = (args) => [
      { index: 0, id: "call_0", type: "function", function: { name: "codemode", arguments: args } },
    ];
    s.request.toolDelta(delta(JSON.stringify({ code: 'await tools.write({path:"expiry.ts",content:"ok"})' })), true);
    const q = await s.pi.tool();
    await s.see(/▸ Wrote expiry.ts/);
    const args = JSON.stringify({ code: 'text("still streaming")' });
    q.toolDelta(delta(args.slice(0, -3)));
    const partial = await s.see(/▸ Working…|Wrote expiry.ts[\s\S]*Wrote expiry.ts/, "duplicate");
    assert.doesNotMatch(partial, /still streaming|codemode/);
    assert.doesNotMatch(partial, /Wrote expiry.ts[\s\S]*Wrote expiry.ts/);
    assert.equal(s.entries().filter((e) => e.message?.role === "toolResult").length, 1);
    q.toolDelta([{ index: 0, function: { arguments: args.slice(-3) } }], true);
    (await s.pi.tool()).say("Both complete.");
    assert.deepEqual((await s.see(/Both complete/)).match(/▸ .*/g), ["▸ 1 write · 1 script"]);
    s.press("C-o");
    assert.match(await s.see(/Tool output: expanded/), /✓ write[\s\S]*still streaming/);
  });

  test("a notification without a prompt stays between independent executions", async (t) => {
    const s = await session(t, { fixture: true });
    for (const path of ["before.txt", "after.txt"]) {
      writeFileSync(resolve(s.pi.dir, path), path);
      await s.call(`await tools.read({path:"${path}"})`);
    }
    s.request.say("Notification checked.");
    const live = await s.see(/Notification checked/, "notification");
    assert.match(live, /▸ Read before\.txt[\s\S]*Warning: Review only[\s\S]*▸ Read after\.txt/);
    s.press("C-o");
    assert.match(
      await s.see(/Tool output: expanded/),
      /tools\.read.*before\.txt[\s\S]*Warning: Review only[\s\S]*tools\.read.*after\.txt/,
    );
  });

  for (const stock of [true, false])
    test(`${stock ? "stock" : "ui-transcript"}: completed scripts stop requesting redraws`, async (t) => {
      const s = await session(t, { fixture: true, stock });
      const log = resolve(s.pi.dir, "redraws.log");
      const running = s.call('await tools.bash({command:"while [ ! -f release ]; do sleep 0.1; done",timeout:10})');
      await until("native redraw while running", () => existsSync(log) && readFileSync(log, "utf8").length);
      writeFileSync(resolve(s.pi.dir, "release"), "");
      assert.match(await running, /Script completed/);
      for (let i = 0; i < 3; i++) assert.match(await s.call(`text("sample-${i}")`), /Script completed/);
      s.request.say("Redraw check complete.");
      const screen = await s.see(/Redraw check complete/);
      if (!stock) assert.match(screen, /▸ 1 command · 3 scripts/);
      const before = readFileSync(log, "utf8");
      await sleep(2100);
      const idle = readFileSync(log, "utf8").slice(before.length);
      t.diagnostic(
        `Active redraws: ${before.trim().split("\n").length}; redraws in 2.1s after four completions: ${idle.match(/\n/g)?.length ?? 0}`,
      );
      assert.equal(idle, "");
    });

  test("ambiguous targets cannot change the apparent file or action count", async (t) => {
    const s = await session(t, { fullscreen: true });
    const paths = ["@abc", "a\u00a0b", "foo · Ran echo 1", "zero\u200bwidth", "normal.ts"];
    for (const path of paths) {
      assert.match(
        await s.call(`await tools.write(${JSON.stringify({ path, content: "saved" })})`),
        /Script completed/,
      );
    }
    await s.call('await tools.bash({command:"echo foo · Ran echo 1"})');
    await s.call('await tools.read({path:"normal.ts"}); await tools.bash({command:"echo 1"})');
    await s.call('await tools.bash({command:"echo 1"}); await tools.read({path:"normal.ts"})');
    s.request.say("File check complete.");
    const screen = await s.see(/File check complete/, "ambiguous");
    // Pi 1.10 normalized both names; 1.11 writes them literally. Neither may create aliases.
    const normalized = ["abc", "a b"];
    const literal = paths.slice(0, 2);
    const [written, absent] = existsSync(resolve(s.pi.dir, paths[0])) ? [literal, normalized] : [normalized, literal];
    for (const path of [...written, ...paths.slice(2)])
      assert.equal(readFileSync(resolve(s.pi.dir, path), "utf8"), "saved");
    for (const path of absent) assert.equal(existsSync(resolve(s.pi.dir, path)), false);
    const expected = [...Array(4).fill("1 write"), "Wrote normal.ts"].map((label) => "▸ codemode · " + label);
    const other = ["▸ codemode · 1 command", "▸ codemode · 1 read · 1 command", "▸ codemode · 1 command · 1 read"];
    s.press("C-o");
    assert.match(await s.see(/Tool output: expanded/), /foo · Ran echo 1/);
    s.press("C-o");
    s.press("/reload", "Enter");
    for (const frame of [screen, await s.see(/Reloaded keybindings/)])
      assert.deepEqual(frame.match(/▸ .*/g), ["▸ 5 writes · 2 reads · 3 commands"]);
    s.click(/▸ 5 writes/);
    assert.deepEqual((await s.see(/▾ 5 writes/)).match(/▸ .*/g), [...expected, ...other]);
  });

  test("targets preserve internal spaces and use counts for ambiguous whitespace", async (t) => {
    const s = await session(t, { fullscreen: true });
    await s.call(`await tools.write({path:"a  b",content:"ok"})`);
    await s.call(`await tools.bash({command:"cat 'a  b'"})`);
    await s.call(`await tools.bash({command:"echo first\\necho second"})`);
    await s.call(`await tools.write({path:" trailing ",content:"ok"})`);
    s.request.say("Targets checked.");
    await s.see(/Targets checked/);
    s.click(/▸ 2 writes · 2 commands/);
    const screen = await s.see(/▾ 2 writes · 2 commands/, "targets");
    assert.match(
      screen,
      /▸ codemode · Wrote a  b[\s\S]*▸ codemode · Ran cat 'a  b'[\s\S]*▸ codemode · 1 command[\s\S]*▸ codemode · 1 write/,
    );
  });

  for (const fixture of ["first", "last"])
    test(`late checkpoint with fixture ${fixture} keeps every script in place`, async (t) => {
      const s = await session(t, { fixture });
      await s.call('text("first")');
      const args = JSON.stringify({ code: 'text("during stream")' });
      s.request.toolDelta([
        { index: 0, id: "call_late", type: "function", function: { name: "codemode", arguments: args.slice(0, -3) } },
      ]);
      await s.see(/▸ Working…/);
      s.request.toolDelta([{ index: 0, function: { arguments: args.slice(-3) } }], true);
      (await s.pi.tool()).call("codemode", { code: 'text("after")' });
      (await s.pi.tool()).say("Late checkpoint recorded.");
      const live = await s.see(/Late checkpoint recorded/, `late-${fixture}`);
      s.press("C-o");
      const expanded = await s.see(/Tool output: expanded/, "late-expanded");
      assert.match(expanded, /text\("first"\)[\s\S]*Review checkpoint[\s\S]*text\("after"\)/);
      s.press("C-o");
      s.press("/reload", "Enter");
      const replay = await s.see(/Reloaded keybindings/, "late-replay");
      assert.match(replay, /▸ 1 script[\s\S]*Review checkpoint[\s\S]*▸ 2 scripts/);
      const before = expanded.split("Review checkpoint")[0].match(/text\("/g).length;
      assert.deepEqual(
        live.match(/▸ .*/g),
        before === 1 ? ["▸ 1 script", "▸ 2 scripts"] : ["▸ 2 scripts", "▸ 1 script"],
      );
    });

  test("native: custom reasoning separates scripts even while folded", async (t) => {
    const s = await session(t, { fixture: true });
    await s.call('text("first")');
    s.request.think("Inspect the clock.");
    await s.call('text("second")');
    s.request.say("Reasoning checked.");
    const folded = await s.see(/Reasoning checked/, "folded");
    s.press("C-t");
    const shown = await s.see(/Inspect the clock/, "shown");
    assert.match(folded, /▸ 1 script[\s\S]*Reasoning folded[\s\S]*▸ 1 script/);
    assert.match(shown, /▸ 1 script[\s\S]*Inspect the clock[\s\S]*▸ 1 script/);
  });

  test("native: a reported model cost separates scripts", async (t) => {
    const s = await session(t, { fixture: true });
    await s.call('text("first")');
    await s.call(`${generate("billed")};`);
    await s.call('text("last")');
    s.request.say("Cost checked.");
    const screen = await s.see(/Cost checked/, "cost");
    assert.equal(s.entries().filter((e) => e.message?.role === "toolResult")[1].message.details.calls[0].cost, 0.25);
    assert.match(screen, /▸ 1 script[\s\S]*codemode[\s\S]*\$0\.25[\s\S]*▸ 1 script/);
  });

  test("ownership: repeated provider IDs keep the failure and success independent", async (t) => {
    const s = await session(t);
    let request = s.request;
    for (const code of [caughtRead, 'text("second output")']) {
      request.toolDelta(
        [
          {
            index: 0,
            id: "call_0",
            type: "function",
            function: { name: "codemode", arguments: JSON.stringify({ code }) },
          },
        ],
        true,
      );
      request = await s.pi.tool();
    }
    request.say("Checked both results.");
    const live = await s.see(/Checked both results/, "reused");
    assert.deepEqual(
      s
        .entries()
        .filter((e) => e.message?.role === "toolResult")
        .map((e) => e.message.toolCallId),
      ["call_0", "call_0"],
    );
    s.press("/reload", "Enter");
    for (const screen of [live, await s.see(/Reloaded keybindings/, "reused-reload")]) {
      assert.match(screen, /▸ 1 script · ✗ Read failed/);
      assert.doesNotMatch(screen, /^ codemode$|handled/m);
    }
    s.press("C-o");
    assert.match(await s.see(/Tool output: expanded/), /✗ read[\s\S]*\n handled\n[\s\S]*\n second output\n/);
  });

  for (const fixture of [false, true]) {
    test(`ownership: preserve ${fixture ? "custom" : "native"} hidden reasoning without tools`, async (t) => {
      const s = await session(t, { fixture });
      s.request.think("Compare both clocks.");
      s.request.say("The clocks agree.");
      const hidden = await s.see(/The clocks agree/, fixture ? "custom" : "native");
      s.press("C-t");
      await s.see(/Compare both clocks/);
      s.press("C-t");
      for (const screen of [hidden, await s.see(/Thinking blocks: hidden/)]) {
        assert.match(screen, fixture ? /Reasoning folded/ : /Thinking\.\.\./);
        assert.doesNotMatch(screen, /Compare both clocks/);
      }
    });
  }

  test("ownership: rendered extension entries separate live and replayed scripts", async (t) => {
    const s = await session(t, { fixture: true });
    await s.call('text("checkpoint")');
    await s.call('text("later")');
    s.request.say("Checkpoint recorded.");
    const live = await s.see(/Checkpoint recorded/, "checkpoint");
    s.press("/reload", "Enter");
    for (const screen of [live, await s.see(/Reloaded keybindings/, "checkpoint-reload")]) {
      assert.match(screen, /▸ 1 script[\s\S]*Review checkpoint[\s\S]*▸ 1 script/);
    }
  });

  test("native: image save error matches stock Pi at 100 and 36 columns", async (t) => {
    async function previews(stock) {
      const s = await session(t, { fixture: true, stock });
      await s.call(`/* unsaved-log */ image((${generate("pixel")}).output[0])`);
      s.request.say("Short image checked.");
      const label = stock ? "stock-short" : "short";
      const wide = await s.see(/Short image checked/, label);
      assert.match(wide, /ENOTDIR/);
      assert.equal(wide.match(/could not be saved/g)?.length, 1);
      s.resize(36);
      const narrow = await s.see(/^─{36}\n\n─{36}$/m, label + "-36");
      return [wide, narrow].map((screen) =>
        screen
          .slice(screen.indexOf("\n codemode"), screen.indexOf("Short image checked"))
          .replace(/\b\d+(?:\.\d+)?m?s\b/g, "TIME")
          .replace(/pi-proof-\w+/g, "HOME")
          .replace(/[a-f0-9]{16}/g, "ID"),
      );
    }
    assert.deepEqual(await previews(true), await previews(false));
  });

  test("native: long image output keeps Pi's own preview and expanded error", async (t) => {
    const s = await session(t, { fixture: true });
    await s.call(`text("unsaved-log\\n".repeat(12)); image((${generate("pixel")}).output[0])`);
    s.request.say("Checked image save.");
    const live = await s.see(/Checked image save/, "save");
    const result = s.entries().find((e) => e.message?.role === "toolResult").message;
    assert.match(result.content.at(-2).text, /could not be saved:.*ENOTDIR/);
    assert.equal(result.content.at(-1).type, "image");
    s.press("/reload", "Enter");
    const replay = await s.see(/Reloaded keybindings/);
    s.press("C-o");
    for (const screen of [live, replay]) assert.doesNotMatch(screen, /Warning: Image could not be saved/);
    assert.equal((await s.see(/ENOTDIR/, "save-expanded")).match(/could not be saved/g)?.length, 1);
  });

  test("caught errors collapse only after completion and expand natively", async (t) => {
    const s = await session(t);
    writeFileSync(resolve(s.pi.dir, "ok.txt"), "ok");
    await s.call('text("previous")');
    const pending = s.call(
      `${caughtRead}\nawait tools.bash({command:"sleep 2"});\nfor(let i=0;i<8;i++) await tools.read({path:"ok.txt"})`,
    );
    const live = await s.see(/✗ read[\s\S]*sleep 2/, "live");
    await pending;
    s.request.say("Finished reads.");
    const final = await s.see(/Finished reads/, "finished");
    const calls = s
      .entries()
      .filter((e) => e.message?.role === "toolResult")
      .at(-1).message.details.calls;
    assert.deepEqual(
      calls.map((c) => c.status),
      ["error", ...Array(9).fill("ok")],
    );
    s.press("/reload", "Enter");
    const replay = await s.see(/Reloaded keybindings/);
    s.press("C-o");
    const expanded = await s.see(/Tool output: expanded/);
    assert.equal(expanded.match(/✗ read/g)?.length, 1);
    assert.equal(expanded.match(/✓ read .*ok\.txt/g)?.length, 8);
    assert.match(expanded, /✓ bash .*sleep 2/);
    assert.match(live, /▸ 1 script[\s\S]*✗ read/);
    for (const screen of [final, replay]) {
      assert.match(screen, /▸ 8 reads · 1 command · 1 script · ✗ Read failed/);
      assert.doesNotMatch(screen, /Earlier:/);
    }
  });

  test("native: a cancelled nested call is delegated and expandable", async (t) => {
    const s = await session(t, { fixture: true });
    writeFileSync(resolve(s.pi.dir, "ok.txt"), "ok");
    await s.call(`${generate("cancel")}; for(let i=0;i<8;i++) await tools.read({path:"ok.txt"})`);
    s.request.say("Cancellation checked.");
    const screen = await s.see(/Cancellation checked/, "cancelled");
    assert.equal(
      s.entries().find((e) => e.message?.role === "toolResult").message.details.calls[0].status,
      "cancelled",
    );
    assert.match(screen, /codemode/);
    assert.doesNotMatch(screen, /Earlier:/);
    s.press("C-o");
    assert.match(await s.see(/Tool output: expanded/), /⊘ models\.generateImages/);
  });

  test("native: caught errors keep Pi's own output save diagnostics", async (t) => {
    const s = await session(t, { fixture: true });
    const output = await s.call(
      `// @options: {"max_output_tokens": 200}\n${caughtRead}\ntext("unsaved-log".repeat(1000))`,
    );
    assert.match(output, /Could not save the full output:.*ENOTDIR/);
    s.request.say("Checked both warnings.");
    const screen = await s.see(/Checked both warnings/, "spill-error");
    assert.match(screen, /✗ Read failed: missing\.txt · ⚠ output save failed/);
    s.press("C-o");
    assert.equal((await s.see(/ENOTDIR/)).match(/Could not save the full output/g)?.length, 1);
  });

  test("native: successful text stays behind expansion regardless of wording", async (t) => {
    const s = await session(t, { fixture: true });
    const result = await s.call(`text("private output\\n".repeat(12)); ${generate("pixel")};`);
    const note = /models\.generateImages\(\) returned 1 image that the script did not show/;
    assert.match(result, note);
    await s.call('text("next")');
    s.request.say("Checked image.");
    const screen = await s.see(/Checked image/, "missing-image");
    assert.doesNotMatch(screen, note);
    assert.match(screen, /▸ 1 script · models.generateImages × 1/);
    assert.doesNotMatch(screen, /private output/);
    s.press("/reload", "Enter");
    assert.match(await s.see(/Reloaded keybindings/), /▸ 1 script · models.generateImages × 1/);
    s.press("C-o");
    assert.equal((await s.see(/Tool output: expanded/)).split("models.generateImages() returned").length, 2);
  });

  test("native: full output files keep Pi's renderer even for image notes", async (t) => {
    const s = await session(t, { fixture: true });
    const result = await s.call(
      `// @options: {"max_output_tokens": 67}\ntext("x".repeat(1000)); ${generate("pixel")};`,
    );
    assert.match(result, /tokens truncated…Note: models\.generateImages/);
    s.request.say("Checked truncated image.");
    const screen = await s.see(/Checked truncated image/, "truncated-image");
    const note = /returned 1 image that the script did not show/;
    assert.match(screen, /codemode[\s\S]*Warning: truncated output/);
    assert.match(screen, /Full output:/);
    s.press("/reload", "Enter");
    assert.match(await s.see(/Reloaded keybindings/), /Full output:/);
    s.press("C-o");
    assert.match((await s.see(/Tool output: expanded/)).replace(/\s+/g, " "), note);
  });

  test("custom notices, warnings, approval and user messages stay visible", async (t) => {
    const s = await session(t, { fixture: true });
    await s.call('text("notice")', "Review required before release");
    await s.call('text("private-output")');
    const notice = await s.see(/▸ 1 script[\s\S]*Review required before release[\s\S]*▸ 1 script/, "notice");
    assert.doesNotMatch(notice, /private-output/);
    s.request.call("codemode", { code: 'text("confirm")' });
    await s.see(/Approve test operation\?/, "approval");
    s.press("Escape");
    const blocked = await s.pi.tool();
    assert.match(blocked.input, /Declined by reviewer/);
    blocked.say("I stopped here.");
    const screen = await s.see(/I stopped here\./, "decline");
    assert.match(screen, /Declined by reviewer/);
    assert.match(screen, /Warning: Approval pending/);
    await s.prompt("Continue without release.");
    await s.call('text("later")');
    s.request.say("Finished safely.");
    const end = await s.see(/Finished safely\./, "messages");
    assert.match(end, /I stopped here\.[\s\S]*Continue without release\.[\s\S]*▸ 1 script/);
    s.press("C-o");
    await s.see(/private-output/);
  });

  test("failures, caught errors, images and truncated arguments", async (t) => {
    const s = await session(t);
    await s.call('text("before")');
    assert.match(await s.call('throw new Error("boundary failed")'), /boundary failed/);
    await s.call('try { await tools.read({path:"missing.txt"}) } catch { text("handled") }');
    await s.call('await tools.bash({command:"true #" + "x".repeat(300)})');
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    await s.call(`text("Preview ready"); image("data:image/png;base64,${png}")`);
    await s.call(`await tools.bash({command:"echo render-dashboard"}); image("data:image/png;base64,${png}")`);
    await s.call('text("after")');
    s.request.say("Exceptions checked.");
    const screen = await s.see(/Exceptions checked/, "exceptions");
    const results = s
      .entries()
      .filter((e) => e.message?.role === "toolResult")
      .map((e) => e.message);
    assert.equal(results[1].isError, true);
    assert.equal(results[2].isError, false);
    assert.equal(results[2].details.calls[0].status, "error");
    assert.throws(() => JSON.parse(results[3].details.calls[0].args));
    assert.ok(results[4].content.some((c) => c.type === "image" && c.data === png));
    assert.match(
      screen,
      /▸ 1 command · 1 script · ✗ 2 failed\n ▸ 1 script · 1 image\n ▸ 1 command · 1 image\n ▸ 1 script/,
    );
    assert.doesNotMatch(screen, /true #|Preview ready|\[Image:|image\(|render-dashboard/);
    s.press("C-o");
    assert.match(
      await s.see(/Tool output: expanded/),
      /Preview ready[\s\S]*\[Image: .*image\/png[\s\S]*render-dashboard/,
    );

    // Pi disables graphics under tmux. Replay in a separate PTY advertising Kitty support.
    for (const variant of ["stock", "ui-transcript"]) {
      const flags = variant === "stock" ? "-ne -e builtin:codemode" : "";
      const child = spawn(
        "script",
        ["-qec", `stty rows 130 cols 100; exec pi ${flags} --session ${s.pi.id} --model fixture/fake`, "/dev/null"],
        {
          cwd: s.pi.dir,
          timeout: 10000,
          env: {
            PATH: process.env.PATH,
            HOME: s.pi.dir,
            TMPDIR: s.pi.dir,
            LANG: "C.UTF-8",
            TERM: "xterm-kitty",
            TERM_PROGRAM: "kitty",
            PI_OFFLINE: "1",
            PI_CODING_AGENT_DIR: s.pi.dir,
          },
        },
      );
      let output = "",
        collapsed;
      child.stdout.on("data", (data) => {
        output += data;
        if (!collapsed && output.includes("Exceptions checked.")) {
          collapsed = output;
          child.stdin.write("\x0f");
        }
        if (output.includes("Tool output: expanded") && !child.stdin.writableEnded) child.stdin.end("\x04");
      });
      const [status] = await once(child, "close");
      assert.equal(status, 0, output.slice(-300));
      assert.equal(collapsed.includes("\x1b_Ga=T,"), variant === "stock");
      const payload = /\x1b_Ga=T,[^;]+;([^\x1b]+)\x1b\\/.exec(output)?.[1];
      assert.equal(payload, png);
      t.diagnostic(`${variant}: ${Buffer.from(payload, "base64").length} identical PNG bytes in Kitty output`);
    }
  });

  test("resume after crash, branch switch, fork and stock replay", async (t) => {
    const s = await session(t, { fixture: true });
    await s.call('text("first")');
    await s.call('text("second")');
    s.request.say("Shared result.");
    await s.see(/Shared result\./);
    const shared = s.entries().at(-1).id;
    await s.prompt("Check branch A.");
    await s.call('await tools.bash({command:"echo branch-A"})');
    s.request.say("Branch A finished.");
    await s.see(/Branch A finished/);
    const branch = s.entries().at(-1).id;
    s.press("/jump " + shared, "Enter");
    await until("branch A absent", () => !s.pane().includes("Branch A finished"));
    await s.prompt("Check branch B.");
    await s.call('await tools.bash({command:"echo branch-B"})');
    s.request.say("Branch B finished.");
    assert.doesNotMatch(await s.see(/Branch B finished/, "branch-b"), /branch-A/);
    s.press("/jump " + branch, "Enter");
    const screen = await s.see(/Branch A finished/, "branch-a");
    const branchA = /▸ 2 scripts[\s\S]*▸ 1 command\n\n Branch A finished/;
    assert.match(screen, branchA);
    assert.doesNotMatch(screen, /branch-B/);
    await s.prompt("Start a slow operation.");
    s.request.call("codemode", { code: 'await tools.bash({command:"sleep 4"})' });
    await s.see(/Running sleep 4/, "running");
    const pid = Number(s.tm("display-message", "-p", "#{pane_pid}"));
    assert.ok(
      pid > 1 &&
        readFileSync(`/proc/${pid}/environ`, "utf8")
          .split("\0")
          .includes("HOME=" + s.pi.dir),
    );
    s.tm("new-window", "-d", "-n", "keep", "cat");
    process.kill(pid, "SIGKILL");
    function open(...args) {
      s.tm("new-window", "pi", "--model", "fixture/fake", ...args);
      s.resize(100, 120);
    }
    open("--session", s.pi.id);
    const resumed = await s.see(branchA, "resumed");
    s.press("/reload", "Enter");
    const reloaded = await s.see(/Reloaded keybindings/, "resumed-reload");
    const file = globSync(s.pi.dir + "/sessions/**/*" + s.pi.id + ".jsonl")[0];
    const before = readFileSync(file, "utf8");
    open("--fork", file);
    const fork = await s.see(branchA, "fork");
    for (const restored of [resumed, reloaded, fork]) {
      assert.match(restored, branchA);
      assert.match(restored, /Start a slow operation\.\s+▸ No result recorded/);
      assert.doesNotMatch(restored, /branch-B|▸ .*sleep 4|Running sleep|▸ Working…/);
    }
    open("--session", s.pi.id, "-ne", "-e", "builtin:codemode");
    const stock = await s.see(/echo branch-A/, "stock-replay");
    assert.match(stock, /text\("first"\)[\s\S]*text\("second"\)/);
    assert.doesNotMatch(stock, /▸ 1 script/);
    assert.equal(readFileSync(file, "utf8"), before);
  });

  test("narrow summaries preserve actions and spilled output stays discoverable", async (t) => {
    const s = await session(t);
    await s.call('await tools.write({path:"src/authorization/token.ts",content:"old"})');
    s.request.stream("Patch the token check.");
    await s.call(
      'await tools.edit({path:"src/authorization/token.ts",edits:[{oldText:"old",newText:"new"}]}); await tools.bash({command:"cat src/authorization/token.ts"})',
    );
    s.request.stream("Check the build log.");
    await s.call('// @options: {"max_output_tokens": 100}\ntext("build-log".repeat(1000))');
    await s.call('text("after spill")');
    s.request.say("Finished checking.");
    const wide = await s.see(/Finished checking/, "spill");
    assert.match(wide, /Edited token.ts · 1 command/);
    const path = s.entries().find((e) => e.message?.details?.fullOutputPath).message.details.fullOutputPath;
    assert.equal(readFileSync(path, "utf8").trim(), "build-log".repeat(1000));
    assert.match(wide, /Full output:[\s\S]*▸ 1 script/);
    assert.ok(wide.replace(/\s/g, "").includes(path));
    assert.match(wide, /codemode[\s\S]*build-log/);
    assert.doesNotMatch(wide, /after spill/);
    s.resize(36);
    // tmux first wraps the old 100-column frame, including its horizontal rules.
    const narrow = await s.see(/^─{36}\n\n─{36}$/m, "counts");
    assert.match(narrow, /▸ Edited token.ts · 1 command/);
    assert.ok(narrow.replace(/\s/g, "").includes(path));
    s.resize(100);
    s.press("/reload", "Enter");
    assert.match(await s.see(/Reloaded keybindings/), /Full output:/);
  });

  test("native: a pending middle script completes in place", async (t) => {
    const s = await session(t);
    const codes = [
      'text("first")',
      'await tools.bash({command:"while [ ! -f release ]; do sleep 0.1; done",timeout:10})',
      'text("last")',
    ];
    s.request.toolDelta(
      codes.map((code, index) => ({
        index,
        id: `call_gap_${index}`,
        type: "function",
        function: { name: "codemode", arguments: JSON.stringify({ code }) },
      })),
      true,
    );
    const live = await s.see(/▸ 1 script[\s\S]*Running while[\s\S]*▸ 1 script/, "gap");
    writeFileSync(resolve(s.pi.dir, "release"), "ok");
    (await s.pi.tool()).say("Gap closed.");
    const final = await s.see(/Gap closed/, "joined");
    assert.equal(live.match(/▸ 1 script/g)?.length, 2);
    assert.deepEqual(final.match(/▸ .*/g), ["▸ 1 command · 2 scripts"]);
    s.press("C-o");
    await s.see(/text\("first"\)[\s\S]*while .*done[\s\S]*text\("last"\)/);
  });

  test("streaming, reverse nested completion, narrow resize and cancellation", async (t) => {
    const s = await session(t);
    const code = `await Promise.all([tools.bash({command:"sleep 2; echo slow >> order"}),tools.bash({command:"echo fast >> order"})])`;
    const args = JSON.stringify({ code });
    s.request.toolDelta([
      { index: 0, id: "call_stream", type: "function", function: { name: "codemode", arguments: args.slice(0, 26) } },
    ]);
    const partial = await s.see(/▸ Working…/, "stream");
    assert.doesNotMatch(partial, /codemode|Preparing script|tools\.|Promise/);
    assert.doesNotMatch(partial, /✓/);
    s.request.toolDelta([{ index: 0, function: { arguments: args.slice(26) } }], true);
    const running = await s.see(/▸ Running sleep 2/, "overlap");
    assert.doesNotMatch(running, /codemode|tools\.|Promise|Elapsed/);
    // Check again after the old inline spinner would have started.
    await sleep(250);
    assert.match(s.pane(), /▸ Running sleep 2/);
    s.resize(36, 24);
    const narrow = await s.see(/Working [─]+\n\n─{36}\n~/, "narrow");
    assert.match(narrow, /▸ Running sleep 2/);
    s.resize(100);
    const next = await s.pi.tool();
    assert.equal(readFileSync(resolve(s.pi.dir, "order"), "utf8"), "fast\nslow\n");
    await s.see(/▸ 2 commands/);
    next.call("codemode", { code: 'await tools.bash({command:"sleep 6"})' });
    await s.see(/Running sleep 6/);
    s.press("Escape");
    const aborted = await s.see(/aborted|cancelled/i, "aborted");
    assert.doesNotMatch(aborted, /▸ .*sleep 6|Running sleep 6/);
    assert.match(aborted, /▸ 2 commands/);
  });

  test("mouse clicks expand only the selected preview", async (t) => {
    const s = await session(t, { fullscreen: true });
    await s.call('text("one")');
    await s.call('text("two")');
    s.request.stream("A separate operation.");
    await s.call('text("single")');
    s.request.say("Ready for clicks.");
    await s.see(/Ready for clicks/, "before-click");
    s.click(/▸ 1 script/);
    const detail = await s.see(/text\("single"\)/, "mouse");
    assert.deepEqual(detail.match(/▸ .*/g), ["▸ 2 scripts"]);
    assert.doesNotMatch(detail, /text\("two"\)/);
  });

  test("30 scripts collapse, expand and survive resizing", async (t) => {
    const s = await session(t);
    s.resize(100, 180);
    for (let i = 0; i < 30; i++) await s.call(`text("result-${i}")`);
    s.request.say("Thirty done.");
    const collapsed = await s.see(/Thirty done/, "thirty");
    assert.deepEqual(collapsed.match(/▸ .*/g), ["▸ 30 scripts"]);
    s.resize(36, 420);
    s.press("C-o");
    for (const width of [36, 100]) {
      s.resize(width, 420);
      const screen = await s.see(new RegExp(`result-29[\\s\\S]*─{${width}}\\n`));
      assert.equal(screen.match(/text\("result-/g)?.length, 30);
      assert.equal(screen.match(/\n *result-\d+\n/g)?.length, 30);
    }
    s.press("C-o");
    assert.deepEqual((await s.see(/▸ 30 scripts/)).match(/▸ .*/g), ["▸ 30 scripts"]);
  });

  test("multiple scripts in one message preserve order and isolate middle failures", async (t) => {
    const s = await session(t);
    const codes = [
      'await tools.bash({command:"sleep 1; echo first >> record"})',
      'throw new Error("middle failure")',
      'await tools.bash({command:"echo last >> record"})',
    ];
    s.request.toolDelta(
      codes.map((code, index) => ({
        index,
        id: `call_multi_${index}`,
        type: "function",
        function: { name: "codemode", arguments: JSON.stringify({ code }) },
      })),
      true,
    );
    const next = await s.pi.tool();
    next.say("Batch finished.");
    const result = await s.see(/Batch finished/, "batch");
    const batch = /▸ 2 commands · ✗ Script failed/;
    assert.match(result, batch);
    t.diagnostic(
      "Completion order: " + readFileSync(resolve(s.pi.dir, "record"), "utf8").trim().split("\n").join(", "),
    );
    s.press("/reload", "Enter");
    assert.match(await s.see(/Reloaded keybindings/), batch);
  });

  for (const stock of [true, false]) {
    test(`${stock ? "stock" : "ui-transcript"}: 120 live scripts and repeated terminal redraws`, async (t) => {
      const s = await session(t, { stock, fullscreen: true });
      s.resize(100, 30);
      for (let n = 1; n <= 120; n++) {
        assert.match(await s.call(`text("sample-${n}")`), /Script completed/);
        if (n !== 30 && n !== 120) continue;
        await s.see(stock ? new RegExp(`sample-${n}`) : new RegExp(`▸ ${n} scripts`));
        const times = [];
        for (const w of [36, 100, 36, 100, 36, 100]) {
          const start = performance.now();
          s.resize(w, 30);
          const screen = await until(`redraw ${w}`, () => {
            const text = s.pane();
            return text.split("\n").some((line) => line.length === w && line.startsWith("──")) && text;
          });
          times.push(Math.round(performance.now() - start));
          assert.ok(screen.includes(stock ? `sample-${n}` : `▸ ${n} scripts`));
        }
        const sorted = times.toSorted((a, b) => a - b);
        t.diagnostic(
          `${n} scripts, resize to observed frame including tmux and 60ms polling: ${times.join(", ")} ms; median ${(sorted[2] + sorted[3]) / 2} ms`,
        );
      }
      s.request.say("Long session finished.");
      const screen = await s.see(/Long session finished/, stock ? "long-stock" : "long-ui-transcript");
      assert.equal(s.entries().filter((e) => e.message?.role === "toolResult").length, 120);
      if (!stock) {
        assert.match(screen, /▸ 120 scripts/);
        s.resize(100, 540);
        assert.deepEqual((await s.see(/Check the project\.[\s\S]*Long session finished/)).match(/▸ .*/g), [
          "▸ 120 scripts",
        ]);
        s.press("/reload", "Enter");
        assert.deepEqual((await s.see(/Reloaded keybindings/)).match(/▸ .*/g), ["▸ 120 scripts"]);
      }
    });
  }
});
