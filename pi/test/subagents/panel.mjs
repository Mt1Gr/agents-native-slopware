import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { finish, read, save } from "../../extensions/subagents/runtime/store.ts";
import { historyRow, sessionList, visibleRows } from "../../extensions/subagents/ui/taskList.ts";
import { sandbox, until } from "./support/pi.mjs";

const project = resolve(import.meta.dirname, "../../extensions/ui-prompt/index.ts");

test("history groups by saved session and expires from completion, not launch", () => {
  const original = { id: "a", name: "audit", pulse: { file: "one" }, result: { ended: 100 } };
  const old = { id: "b", name: "audit", pulse: { file: "two" }, result: { ended: 1000 } };
  const recent = { id: "c", name: "audit", result: { ended: 1001 } };
  const live = { id: "d", name: "audit" };
  const resume = { id: "e", name: "audit", resume: "one" };
  const list = sessionList([original, old, recent, live, resume], 31000, original.id);
  assert.deepEqual(list.runs, [live, resume, recent, old]);
  assert.equal(list.selected, resume.id);
  assert.equal(list.activeCount, 2);
  assert.equal(list.currentCount, 3);
  assert.deepEqual(visibleRows(list, false, 4), [live, resume, recent, historyRow]);
  list.selected = historyRow;
  assert.deepEqual(visibleRows(list, false, 1), [historyRow]);
  assert.deepEqual(visibleRows(list, false, 3), [live, resume, historyRow]);
  list.selected = recent.id;
  assert.deepEqual(visibleRows(list, false, 2), [live, recent]);
});

test("pinned rows leave a slot for every selection at every panel height", () => {
  const live = ["a", "b", "c", "d"].map((id) => ({ id }));
  const older = ["e", "f", "g"].map((id) => ({ id, result: { ended: 1 } }));
  const list = sessionList([...live, ...older], 31000);
  for (const height of [1, 2, 3, 4]) {
    for (const row of list.runs) {
      list.selected = row.id;
      const visible = visibleRows(list, true, height);
      assert.equal(new Set(visible).size, height);
      assert.ok(visible.includes(row));
      assert.deepEqual(visible.slice(0, -1), live.slice(0, height - 1));
    }
  }
});

describe("subagent panel", { concurrency: 2 }, () => {
  test("an idle parent discovers a restored tasks directory without another reload", async (t) => {
    const pi = await sandbox(t);
    const tasks = resolve(pi.dir, "tasks");
    mkdirSync(tasks);
    pi.start.say("Ready for restore");
    const pane = () => pi.tm("parent", "capture-pane", "-p");
    await until("idle", () => pane().includes("Ready for restore"));
    pi.tm("parent", "send-keys", "/reload", "Enter");
    await until("watching tasks", () => pane().includes("Reloaded keybindings"));

    const id = randomUUID();
    const restored = resolve(pi.dir, "restored");
    const dir = resolve(restored, pi.id, id);
    mkdirSync(dir, { recursive: true });
    save(dir, "job", { id, name: "audit", session: id, started: Date.now(), model: "fixture/fake" });
    finish(dir, "completed", "Restored audit result");
    renameSync(tasks, tasks + ".old");
    renameSync(restored, tasks);
    const { q, row } = await pi.wake({ id }, "completed", 6000);
    assert.equal(row.text, "Restored audit result");
    q.say("Received");
  });

  test("history expands below pinned live tasks and stays reachable from a hidden strip", async (t) => {
    const pi = await sandbox(t);
    const pane = () => pi.tm("parent", "capture-pane", "-p", "-t", "main");
    const press = (...keys) => pi.tm("parent", "send-keys", "-t", "main", ...keys);
    const see = (text) => until(text, () => pane().includes(text));
    const now = Date.now();
    const dirs = [];
    for (const [i, name] of ["first", "second", "third", "fourth", "audit", "logs"].entries()) {
      const id = randomUUID();
      const dir = resolve(pi.dir, "tasks", pi.id, id);
      mkdirSync(dir, { recursive: true });
      save(dir, "job", {
        id,
        name,
        session: name,
        started: now - 60000 + i,
        model: "fixture/fake",
        prompt: `Review ${name}`,
      });
      if (i < 4) save(dir, "result", { state: "completed", text: "Done", ended: now - 40000 + i });
      else {
        dirs.push(dir);
        pi.tm("pi-tasks", "new-session", "-d", "-s", name, "cat");
        save(dir, "pulse", { heartbeat: now, progress: now });
      }
    }
    await see("Tasks 2 active");
    assert.match(pane(), /^Tasks 2 active +↓ inspect\n──.*\n\n─+$/m);
    press("Down", "Down", "Down");
    await see("› ▸ Earlier in this session (4)");
    press("Enter");
    await see("› fourth");
    press("Down", "Down", "Down");
    await see("› first");
    assert.match(pane(), /Tasks 6\/6.*\n  audit .*\n  logs .*\n  second .*\n› first/);
    press("Enter");
    await see("╭─ first 6/6");
    press("Right");
    await see("╭─ audit 1/6");
    press("Escape");
    await until("inspector closed", () => /› audit +● running/.test(pane()));
    press("Escape");
    await see("› ▸ Earlier in this session (4)");
    press("Escape");
    await see("↓ inspect");
    for (const dir of dirs) save(dir, "result", { state: "completed", text: "Done", ended: now - 31000 });
    await until("strip hidden", () => !pane().includes("↓ inspect"));
    press("Down");
    await see("› ▸ Earlier in this session (6)");
    press("Enter");
    await see("› logs");
    press("hello");
    await until("first key returned to native editor", () => /^hello\n─+$/m.test(pane()));
    assert.doesNotMatch(pane(), /› logs/);
  });

  test("narrow task views preserve steering targets and attention warnings", async (t) => {
    const pi = await sandbox(t);
    const pane = () => pi.tm("parent", "capture-pane", "-p", "-t", "main");
    const resize = (width) => pi.tm("parent", "resize-window", "-t", "main", "-x", String(width), "-y", "18");
    const press = (...keys) => pi.tm("parent", "send-keys", "-t", "main", ...keys);
    // Seed stale timestamps rather than waiting three minutes for supervision.
    const now = Date.now();
    const names = ["audit", "logs", "inspect-api", "inspect-web"];
    for (let i = 0; i < 10; i++) {
      const id = randomUUID();
      const dir = resolve(pi.dir, "tasks", pi.id, id);
      const name = names[i] ?? (i === 9 ? "check-timeout-handling-and-retry-policy" : `saved-${i}`);
      mkdirSync(dir, { recursive: true });
      save(dir, "job", {
        id,
        name,
        session: name,
        started: now - 200000 + i,
        model: "fixture/alternate",
        prompt: `Run ${name}`,
      });
      if (i >= names.length) finish(dir, "completed", "Done");
      else {
        pi.tm("pi-tasks", "new-session", "-d", "-s", name, "cat");
        save(dir, "pulse", {
          heartbeat: i === 0 ? now - 40000 : now,
          progress: i === 1 ? now - 190000 : now,
          tool: "inspect_project_dependencies",
        });
      }
    }
    resize(40);
    await until("compact warning", () => pane().includes("Tasks 4 active · ! 2 alerts"));
    press("Down");
    await until("active list", () => pane().includes("› audit"));
    assert.match(pane(), /audit +! no heartbeat/);
    assert.match(pane(), /logs +! stalled 3m/);
    press("Enter");
    await until("inspector", () => pane().includes("─ Steer ─"));
    resize(33);
    await until("resized inspector", () => pane().endsWith("alternate") && pane().split("\n")[1].length === 33);
    assert.match(pane(), /^1\/10 · audit +! no heartbeat/);
    press("Right");
    await until("next task", () => pane().includes("Run logs"));
    assert.match(pane(), /^.*logs +! stalled 3m/);
    resize(40);
    await until(
      "40-column warning",
      () => /^Tasks 2\/10 · logs +! stalled 3m/.test(pane()) && pane().split("\n")[0].length === 40,
    );
    press("Right");
    await until("first long tool", () => pane().includes("Run inspect-api"));
    assert.match(pane(), /^Tasks 3\/10 · inspect-api/);
    press("Right");
    await until("second long tool", () => pane().includes("Run inspect-web"));
    assert.match(pane(), /^Tasks 4\/10 · inspect-web/);
    resize(80);
    await until("full tool restored", () => /╭─ inspect-web 4\/10 ─+ ● inspect_project_dependencies ─╮/.test(pane()));
    resize(48);
    press("Right");
    await until("long saved task keeps its position and status", () =>
      /╭─ check-timeout-.*… 5\/10 ─+ ✓ done ─╮/.test(pane()),
    );
    resize(80);
    press("Left");
    press("Left", "Left");
    await until("full warning restored", () => /╭─ logs 2\/10 ─+ ! no progress for 3 minutes ─╮/.test(pane()));
  });

  test("task border stays fixed on launch and opens the list below the prompt on Down", async (t) => {
    const pi = await sandbox(t, { extensions: [project] });
    const pane = () => pi.tm("parent", "capture-pane", "-p", "-t", "main");
    const press = (...keys) => pi.tm("parent", "send-keys", "-t", "main", ...keys);
    const see = async (text) => {
      try {
        await until(text, () => pane().includes(text), 4500);
      } catch (e) {
        console.log(pane());
        throw e;
      }
    };
    assert.ok(!pane().includes("↓ inspect"));
    press("draft");
    await see("draft");
    // The tmux helper trims blank lines above the conversation. Count from the footer.
    const promptRow = () =>
      pane()
        .split("\n")
        .reverse()
        .findIndex((line) => line.startsWith("draft"));
    const initialRow = promptRow();
    assert.equal(initialRow, 4); // Two padding rows, the bottom border and stats follow the prompt.
    pi.start.call("task", { name: "alpha", prompt: "ALPHA_SESSION" });
    const one = await pi.tool();
    const a = JSON.parse(one.input);
    await see("Tasks 1 active");
    assert.equal(promptRow(), initialRow);
    one.call("task", { name: "beta", prompt: "BETA_SESSION" });
    const two = await pi.tool();
    const b = JSON.parse(two.input);
    const alpha = await pi.input("ALPHA_SESSION");
    const beta = await pi.input("BETA_SESSION");
    await see("Tasks 2 active");
    await see("↓ inspect");
    assert.equal(promptRow(), initialRow);
    assert.doesNotMatch(pane(), /● running|● starting/);
    assert.match(pane(), /^draft\n\n\n── Tasks 2 active ─+ ↓ inspect ─$/m);
    assert.equal(pane().match(/Tasks 2 active/g)?.length, 1);
    two.say("Available for another message.");
    await see("Available for another message.");
    press("Down");
    await sleep(200);
    assert.doesNotMatch(pane(), /› alpha/);
    press("C-u", "Down");
    await see("› alpha");
    await until("both children running", () => pane().match(/● running/g)?.length === 2);
    assert.match(pane(), /^── Tasks 1\/2 ─+ ↑↓ select · enter view · esc back ─\n› alpha .*\n  beta /m);
    const rows = pane()
      .split("\n")
      .filter((row) => row.includes("● running"));
    assert.equal(rows[0].indexOf("●"), rows[1].indexOf("●"));
    assert.ok(rows.every((row) => row.endsWith("fake") && row.length === 80));
    press("Down");
    await see("› beta");
    const editorLine = (taskRows = 0) => {
      const lines = pi.tm("parent", "capture-pane", "-pe", "-t", "main").split("\n");
      return lines.at(-1 - initialRow - taskRows);
    };
    const cursor = /\x1b\[(?:0;)?7m/;
    assert.match(pane(), /^─+ ~ ─\n\n\n\n── Tasks 2\/2 .*\n  alpha .*\n› beta /m);
    assert.doesNotMatch(editorLine(2), cursor);
    pi.tm("parent", "resize-window", "-t", "main", "-x", "28", "-y", "16");
    await until("compact list keeps status without model", () => /^› beta +● running$/m.test(pane()));
    pi.tm("parent", "resize-window", "-t", "main", "-x", "80", "-y", "24");
    await until("model restored", () => /^› beta +● running +fake$/m.test(pane()));
    press("Enter");
    await see("╭─ beta 2/2");
    await see("Steer  │");
    await see("parent › BETA_SESSION");
    assert.match(pane(), /╭─ beta 2\/2 ─+ ● running ─╮/);
    assert.doesNotMatch(pane(), /select · .* view/);
    assert.doesNotMatch(editorLine(2), cursor);
    press("Left");
    await see("╭─ alpha 1/2");
    press("Escape");
    await until("popup closed", () => !pane().includes("╭─ alpha") && pane().includes("› alpha"));
    press("Escape");
    await see("↓ inspect");
    assert.doesNotMatch(pane(), /● running/);
    assert.match(editorLine(), cursor);
    press("Down");
    await see("› alpha");
    pi.tm("parent", "resize-window", "-t", "main", "-x", "7", "-y", "16");
    await until("hidden strip releases cursor", () =>
      cursor.test(pi.tm("parent", "capture-pane", "-pe", "-t", "main")),
    );
    press("Down");
    await sleep(150);
    pi.tm("parent", "resize-window", "-t", "main", "-x", "80", "-y", "24");
    await see("↓ inspect");
    assert.match(editorLine(), cursor);
    // Make beta the most recent task even when the children finish at different speeds.
    for (const [child, run] of [
      [alpha, a],
      [beta, b],
    ]) {
      child.say(`${run.name} finished`);
      const completion = await pi.wake(run, "completed");
      completion.q.say("Done.");
      await pi.ack(run);
    }
    await see("Tasks 2 recent");
    press("Down", "Enter");
    await see("Resume  │");
    await see("beta finished");
    press("Escape");
    await until("saved preview closed", () => !pane().includes("╭─ beta") && pane().includes("› beta"));
    press("hello", "Enter");
    (await pi.input("hello")).say("Editor restored.");
    await see("Editor restored.");
    press("/tasks", "Enter");
    await see("Resume  │");
    assert.doesNotMatch(editorLine(2), cursor);
    press("Escape");
    await see("↓ inspect");
    assert.match(editorLine(), cursor);
    assert.equal((await pi.result(b)).state, "completed");
  });

  test("selection spans truncated rows and yields to an extension draft", async (t) => {
    const pi = await sandbox(t, { extensions: [resolve(import.meta.dirname, "support/draft.ts")] });
    const lines = () => pi.tm("parent", "capture-pane", "-pe", "-t", "main").split("\n");
    pi.tm("parent", "resize-window", "-t", "main", "-x", "36", "-y", "16");
    pi.start.call("task", { name: "check-timeout-handling", prompt: "CHECK_TIMEOUT" });
    const response = await pi.tool();
    await pi.input("CHECK_TIMEOUT");
    await until("active strip", () => lines().some((row) => row.includes("Tasks 1 active")));
    pi.tm("parent", "send-keys", "-t", "main", "Down");
    const row = await until("selected task", () =>
      lines().find((row) => row.includes("› ") && row.includes("● running")),
    );
    // tmux can reset all styles between cells. Each visible span must still
    // have the same background, including the ellipsis and rightmost model.
    const bg = row.match(/\x1b\[48;[\d;]+m/)?.[0];
    assert.ok(bg, row);
    const plain = row.replace(/\x1b\[[\d;]*m/g, "");
    assert.match(plain, /^› check-.*… +● running +fake$/);
    assert.equal(plain.length, 36);
    let background;
    for (const token of row.match(/\x1b\[[\d;]*m|[^\x1b]+/g)) {
      if (token.startsWith("\x1b[48;")) background = token;
      else if (/^\x1b\[(?:0|49)m$/.test(token)) background = undefined;
      else if (!token.startsWith("\x1b")) assert.equal(background, bg, row);
    }
    response.say("Ready.");
    const draft = await until("extension draft", () => lines().find((row) => row.includes("Follow up")));
    assert.match(draft, /Follow up\x1b\[(?:0;)?7m/);
    assert.ok(lines().some((row) => row.includes("↓ inspect")));
  });

  test("Down follows focus between Side’s new chat confirmation and the main task list", async (t) => {
    const side = resolve(import.meta.dirname, "../../extensions/side/index.ts");
    const pi = await sandbox(t, { extensions: [project, side], settings: { tuiMode: "fullscreen" } });
    const pane = () => pi.tm("parent", "capture-pane", "-p", "-t", "main");
    const press = (...keys) => pi.tm("parent", "send-keys", "-t", "main", ...keys);
    const see = (text) => until(text, () => pane().includes(text));
    pi.tm("parent", "resize-window", "-t", "main", "-x", "144", "-y", "32");
    pi.start.call("task", { name: "audit", prompt: "Review retries" });
    (await pi.tool()).say("Audit started");
    await pi.input("Review retries");
    await see("Audit started");
    press("/side", "Enter");
    await see("Ask a side question");
    press("Side draft", "M-n");
    await see("↵ open");
    press("Down", "Enter");
    await see("Ask a side question");
    assert.match(pane(), /↓ inspect/);

    const y =
      pane()
        .split("\n")
        .findIndex((row) => row.includes("Ask a side question")) + 1;
    press("-l", `\x1b[<0;2;${y}M\x1b[<0;2;${y}m`);
    press("Down");
    await see("› audit");
    press("Enter");
    await see("Steer");
    await see("parent › Review retries");
    press("Escape");
    await see("enter view");
    press("Escape");
    await see("↓ inspect");
    assert.match(pane(), /Ask a side question/);
  });

  test("a parent draft arriving during preview gets its cursor only after close", async (t) => {
    const pi = await sandbox(t, { extensions: [project, resolve(import.meta.dirname, "support/draft.ts")] });
    const pane = () => pi.tm("parent", "capture-pane", "-pe", "-t", "main");
    const press = (...keys) => pi.tm("parent", "send-keys", "-t", "main", ...keys);
    pi.tm("parent", "resize-window", "-t", "main", "-x", "108", "-y", "36");
    pi.start.call("task", { name: "audit", prompt: "CHECK_DRAFT" });
    const response = await pi.tool();
    await pi.input("CHECK_DRAFT");
    await until("active strip", () => pane().includes("Tasks 1 active"));
    press("Down", "Enter");
    await until("preview", () => pane().includes("Steer"));
    response.say("Ready.");
    await until("parent draft", () => pane().includes("Follow up"));
    press("review");
    const open = await until("preview draft", () =>
      pane()
        .split("\n")
        .find((row) => /review\x1b\[(?:0;)?7m/.test(row)),
    );
    assert.match(open, /Steer/);
    assert.doesNotMatch(pane(), /Follow up\x1b\[(?:0;)?7m/);
    press("Escape");
    await until("preview draft cleared", () => !pane().includes("review\x1b"));
    press("Escape");
    await until("parent restored", () => !pane().includes("Steer") && /Follow up\x1b\[(?:0;)?7m/.test(pane()));
    assert.match(pane(), /↓ inspect/);
  });

  test("a Ctrl+C-only cancel binding still allows backing out and stopping before the first pulse", async (t) => {
    const pi = await sandbox(t, { keybindings: { "tui.select.cancel": "ctrl+c" } });
    const pane = () => pi.tm("parent", "capture-pane", "-p");
    const press = (...keys) => pi.tm("parent", "send-keys", ...keys);
    const see = (text) => until(text, () => pane().includes(text), 6000);
    const id = randomUUID();
    const dir = resolve(pi.dir, "tasks", pi.id, id);
    mkdirSync(dir, { recursive: true });
    pi.tm("pi-tasks", "new-session", "-d", "-s", "startup", "cat");
    save(dir, "job", {
      id,
      name: "startup",
      session: "startup",
      started: Date.now(),
      model: "fixture/fake",
      prompt: "Check build",
    });
    await see("Tasks 1 active");
    press("Down", "Enter");
    await see("Steer  │");
    press("Escape");
    await until("back in list", () => !pane().includes("╭─ startup") && pane().includes("› startup"), 3000);
    press("Enter");
    await see("Steer  │");
    press("C-c");
    await see("esc cancel");
    press("Escape");
    await see("ctrl+c stop · esc back");
    press("C-c", "Enter");
    await see("No saved session");
    assert.equal((await pi.result({ id })).state, "stopped");
    press("retry", "Enter", "Home");
    await see("Check build");
    assert.doesNotMatch(pane(), /Resume|retry|enter send/);
    assert.equal(pi.runIds().length, 1);
  });

  test("the inspector confirms a stop only for the selected live run and keeps it open for resume", async (t) => {
    const pi = await sandbox(t);
    const pane = () => pi.tm("parent", "capture-pane", "-p");
    const press = (...keys) => pi.tm("parent", "send-keys", ...keys);
    const see = (text) => until(text, () => pane().includes(text));
    pi.start.call("task", { name: "audit", prompt: "Review checkout" });
    const first = await pi.tool();
    const audit = JSON.parse(first.input);
    const child = await pi.input("Review checkout");
    first.call("task", { name: "logs", prompt: "Check logs" });
    const second = await pi.tool();
    const logs = JSON.parse(second.input);
    await pi.input("Check logs");
    second.say("Both running.");
    await see("Tasks 2 active");
    press("Down", "Enter");
    await see("Steer  │");
    press("draft");
    await see("draft");
    press("C-c");
    await see("ctrl+c stop");
    assert.doesNotMatch(pane(), /draft/);
    press("C-c", "C-c");
    await see("enter to stop audit");
    press("Right", "Enter", "C-c");
    await see("enter to stop logs");
    await see("ctrl+c stop");
    press("Enter", "C-c");
    await see("enter to stop logs");
    press("Escape");
    await see("ctrl+c stop");
    press("C-c", "Enter");
    const wake = await pi.wake(logs, "stopped");
    wake.q.say("Logs stopped.");
    await see("Resume  │");
    assert.match(pane(), /logs 2\/2 .*stopped/);
    assert.doesNotMatch(pane(), /ctrl\+c stop/);
    child.say("Checkout reviewed.");
    assert.equal((await pi.result(audit)).state, "completed");
    press("Continue checking logs", "Enter");
    const resumed = await pi.input("Continue checking logs");
    assert.match(JSON.stringify(resumed.messages), /Check logs/);
    resumed.say("Finished checking logs.");
    await see("Finished checking logs.");
  });

  test("inspecting a live child does not block completion or steal editor keys", async (t) => {
    const pi = await sandbox(t);
    const pane = () => pi.tm("parent", "capture-pane", "-p", "-t", "main");
    const press = (...keys) => pi.tm("parent", "send-keys", "-t", "main", ...keys);
    pi.start.call("task", { name: "audit", prompt: "READ_ONLY_AUDIT" });
    const response = await pi.tool();
    const run = JSON.parse(response.input);
    const child = await pi.input("READ_ONLY_AUDIT");
    response.say("Run in background.");
    await until("active strip", () => pane().includes("Tasks 1 active"));
    press("Down", "Enter");
    await until("live view", () => pane().includes("Steer  │"));
    writeFileSync(pi.dir + "/notes.txt", "TOOL_OUTPUT_ONLY");
    child.call("read", { path: "notes.txt" });
    const next = await pi.tool();
    assert.match(next.input, /TOOL_OUTPUT_ONLY/);
    next.stream("**Saved** while");
    await until("partial Markdown text", () => pane().includes("Saved while"));
    assert.match(pane(), /→ read notes.txt/);
    assert.doesNotMatch(pane(), /TOOL_OUTPUT_ONLY/);
    next.say(" looking");
    const wake = await pi.wake(run, "completed");
    wake.q.say("Parent continued without closing the inspector.");
    await pi.ack(run);
    await until("live view became saved", () => pane().includes("Resume  │") && pane().includes("Saved while looking"));
    assert.doesNotMatch(pane(), /TOOL_OUTPUT_ONLY/);
    assert.equal(pane().match(/Saved while/g).length, 1);
    pi.tm("parent", "resize-window", "-t", "main", "-x", "80", "-y", "7");
    await until("short inspector", () => pane().includes("─ Resume ─"));
    assert.match(pane(), /^Tasks .*\n(?:.*\n){5}.*escape\/ctrl\+c back$/);
    assert.match(pane(), /^─{71} Resume ─$/m);
    assert.match(pane(), /Saved while looking/);
    press("Home");
    await until("scroll to assignment", () => pane().includes("READ_ONLY_AUDIT"));
    press("End", "draft");
    await until("draft and tail", () => pane().includes("draft") && pane().includes("Saved while looking"));
    pi.tm("parent", "resize-window", "-t", "main", "-x", "80", "-y", "24");
    // Count from the footer because capture-pane trims empty transcript rows.
    await until("restored popup", () => /^.{11}╭─ audit 1\/1 ─+ ✓ done ─╮/.test(pane().split("\n").at(-20)));
    press("Escape");
    await until("draft cleared", () => !pane().includes("draft"));
    press("Escape");
    await until("back in list", () => !pane().includes("╭─ audit") && pane().includes("› audit"));
    press("Up");
    await until("back in editor", () => pane().includes("↓ inspect"));
    assert.match(pane(), /Parent continued without closing/);
    press("/ta");
    await until("completion menu", () => pane().includes("live and saved tasks"));
    press("Down");
    await sleep(200);
    assert.doesNotMatch(pane(), /› audit/);
    assert.equal(pi.queue.length, 0);
  });

  test("the inspector answers only the decision shown when the draft was written", async (t) => {
    const pi = await sandbox(t);
    const pane = () => pi.tm("parent", "capture-pane", "-p");
    const press = (...keys) => pi.tm("parent", "send-keys", ...keys);
    pi.start.call("task", { prompt: "CHECK_SCOPE" });
    const parent = await pi.tool();
    parent.say("Waiting.");
    const child = await pi.input("CHECK_SCOPE");
    press("/tasks", "Enter");
    await until("steer", () => pane().includes("Steer  │"));
    press("Skip fixtures");
    child.call("contact_supervisor", { reason: "need_decision", message: "Include fixtures?" });
    await until("decision", () => pane().includes("Include fixtures?") && pane().includes("Answer  │"));
    press("Enter");
    await until("draft protected", () => pane().includes("Question changed"));
    press("Enter");
    const answer = await pi.input("Skip fixtures");
    assert.equal(answer.role, "tool");
    assert.equal(answer.input, "Skip fixtures");
    await until("recorded", () => pane().includes("Answer recorded"));
    answer.say("Done.");
  });

  test("centered preview steers the selected child and resumes its saved session", async (t) => {
    const pi = await sandbox(t);
    const pane = () => pi.tm("parent", "capture-pane", "-p", "-t", "main");
    const press = (...keys) => pi.tm("parent", "send-keys", "-t", "main", ...keys);
    const see = (text) => until(text, () => pane().includes(text), 6000);
    pi.tm("parent", "resize-window", "-t", "main", "-x", "108", "-y", "36");
    pi.start.call("task", { name: "audit", model: "fixture/alternate", prompt: "LONG_INITIAL_ASSIGNMENT" });
    const response = await pi.tool();
    const run = JSON.parse(response.input);
    response.say("Available.");
    const child = await pi.input("LONG_INITIAL_ASSIGNMENT");
    await see("Tasks 1 active");
    press("Down");
    await see("● running");
    const list = pane().split("Tasks 1/1").at(-1);
    assert.match(list, /audit +● running +alternate/);
    assert.doesNotMatch(list, /LONG_INITIAL_ASSIGNMENT/);
    press("Enter");
    await see("Steer  │");
    await see("%/64k");
    assert.match(pane(), /╭─ audit 1\/1 ─+ ● running ─╮/);
    assert.match(pane(), /│  [\d.]+%\/64k +alternate  │/);
    const screen = pane().split("\n");
    const top = screen.findIndex((row) => row.includes("╭─ audit "));
    // capture-pane trims blank lines above the session, so count from the footer.
    assert.equal(screen.length - top, 30);
    assert.match(screen[top], /^.{14}╭.{78}╮/);
    assert.match(screen[top + 22], /^.{14}╰─{78}╯/);
    assert.match(pane(), /› audit +● running +alternate/);
    press("queue a second check", "Enter");
    await see("Steering queued");
    child.say("First pass.");
    const steering = await pi.input("queue a second check");
    assert.equal(steering.model, "alternate");
    assert.match(JSON.stringify(steering.messages), /LONG_INITIAL_ASSIGNMENT/);
    steering.say("Steering applied.");
    const result = await pi.wake(run, "completed");
    assert.equal(result.row.text, "Steering applied.");
    result.q.say("Parent received revised result.");
    await pi.ack(run);
    await see("Resume  │");
    assert.match(pane(), /╭─ audit 1\/1 ─+ ✓ done ─╮/);
    assert.match(pane(), /│  [\d.]+%\/64k +alternate  │/);
    assert.equal(pi.runIds().length, 1);
    press("Continue from the revised result", "Enter");
    const resumed = await pi.input("Continue from the revised result");
    assert.equal(resumed.model, "alternate");
    assert.match(JSON.stringify(resumed.messages), /Steering applied/);
    assert.equal(pi.runIds().length, 2);
    const nextId = pi.runIds().find((id) => id !== run.id);
    resumed.say("Follow-up complete.");
    const done = await pi.wake({ id: nextId }, "completed");
    assert.equal(done.row.childId, result.row.childId);
    assert.equal(done.row.text, "Follow-up complete.");
    done.q.say("All done.");
    await see("Follow-up complete.");
    assert.match(pane(), /╭─ audit 1\/1 /);
    press("Home");
    await see("parent › LONG_INITIAL_ASSIGNMENT");
    assert.doesNotMatch(pane(), /(?:user|assistant) ›/);
    assert.match(pane(), /queue a second check/);
    assert.match(pane(), /Continue from the revised result/);
    press("Escape");
    await until("preview closed", () => !pane().includes("╭─ audit"));
    assert.match(pane(), /› audit +✓ done +alternate/);
  });

  test("retrying a resume that failed before its first pulse reopens the saved session", async (t) => {
    const pi = await sandbox(t);
    pi.start.call("task", { name: "audit", prompt: "Original assignment" });
    const response = await pi.tool();
    const original = JSON.parse(response.input);
    (await pi.input("Original assignment")).say("Original answer");
    await pi.result(original);

    // A failed tmux launch leaves a job and a result, but no child pulse.
    const root = resolve(pi.dir, "tasks", pi.id);
    const id = randomUUID();
    const dir = resolve(root, id);
    mkdirSync(dir);
    const resume = read(resolve(root, original.id), "pulse").file;
    save(dir, "job", {
      id,
      name: "audit",
      session: "task-" + id,
      started: Date.now(),
      resume,
      cwd: pi.dir,
      model: "fixture/fake",
      prompt: "Failed attempt",
    });
    finish(dir, "failed", "Launch failed");
    const pane = () => pi.tm("parent", "capture-pane", "-p", "-t", "main");
    const press = (...keys) => pi.tm("parent", "send-keys", "-t", "main", ...keys);
    await until("one saved session", () => pane().includes("Tasks 1 recent"));
    press("Down", "Enter");
    await until("failed attempt", () => pane().includes("Launch failed"));
    press("Retry audit", "Enter");
    const retry = await pi.input("Retry audit", 6000);
    assert.match(JSON.stringify(retry.messages), /Original answer/);
    retry.say("Recovered");
    await until("same session", () => pane().includes("Recovered") && pane().includes("audit 1/1"));
    assert.equal(pi.runIds().length, 3);
    response.say("Done");
  });

  test("a stop confirmation cannot follow a completed task into a parent resume", async (t) => {
    const pi = await sandbox(t);
    const pane = () => pi.tm("parent", "capture-pane", "-p");
    const press = (...keys) => pi.tm("parent", "send-keys", ...keys);
    const see = (text) => until(text, () => pane().includes(text));
    pi.start.call("task", { name: "audit", prompt: "First pass" });
    const parent = await pi.tool();
    const original = JSON.parse(parent.input);
    const first = await pi.input("First pass");
    await see("Tasks 1 active");
    press("Down", "Enter");
    await see("ctrl+c stop");
    press("C-c");
    await see("enter to stop audit");
    first.say("First pass complete.");
    await pi.result(original);
    parent.call("task", { resume: original.id, prompt: "Second pass" });
    const response = await pi.tool();
    const replacement = JSON.parse(response.input);
    await see("ctrl+c stop");
    press("Enter", "C-c");
    await see("enter to stop audit");
    press("Escape");
    (await pi.input("Second pass")).say("Second pass complete.");
    assert.equal((await pi.result(replacement)).state, "completed");
    response.say("Done");
  });

  test("a parent resume requires confirmation before a saved draft steers the new run", async (t) => {
    const pi = await sandbox(t);
    const pane = () => pi.tm("parent", "capture-pane", "-p", "-t", "main");
    const press = (...keys) => pi.tm("parent", "send-keys", "-t", "main", ...keys);
    const see = (text) => until(text, () => pane().includes(text), 6000);
    pi.start.call("task", { name: "audit", prompt: "First assignment" });
    const parent = await pi.tool();
    const original = JSON.parse(parent.input);
    (await pi.input("First assignment")).say("First answer");
    await pi.result(original);
    await see("Tasks 1 recent");
    press("Down", "Enter");
    await see("Resume  │");
    press("Check details");
    await see("Check details");
    parent.call("task", { resume: original.id, prompt: "Continue audit" });
    const response = await pi.tool();
    const child = await pi.input("Continue audit");
    await see("Steer  │");
    press("Enter");
    await see("Run changed. Press enter again to steer");
    assert.match(pane(), /Check details/);
    press("Enter");
    await see("Steering queued");
    child.say("Second answer");
    (await pi.input("Check details")).say("Checked");
    assert.equal(pi.runIds().length, 2);
    response.say("Done");
  });

  test("a draft cannot switch targets or silently resume a newly finished task", async (t) => {
    const pi = await sandbox(t, {
      keybindings: {
        "tui.editor.cursorDown": "f4",
        "app.tools.expand": "down",
        "tui.select.confirm": "f5",
        "tui.select.cancel": "f6",
        "tui.input.submit": "f7",
      },
    });
    const pane = () => pi.tm("parent", "capture-pane", "-p", "-t", "main");
    const press = (...keys) => pi.tm("parent", "send-keys", "-t", "main", ...keys);
    const see = (text) => until(text, () => pane().includes(text), 6000);
    pi.start.call("task", { name: "race", prompt: "RACE_CASE" });
    const response = await pi.tool();
    const run = JSON.parse(response.input);
    response.say("Available.");
    const child = await pi.input("RACE_CASE");
    await see("Tasks 1 active");
    await see("f4 inspect");
    press("Down");
    await see("Tool output: expanded");
    press("F4");
    await see("f5 view · f6 back");
    press("F5");
    await see("Steer  │");
    press("C-c");
    await see("f5 to stop race");
    press("F6");
    await see("ctrl+c stop · f6 back");
    press("recheck", "Left", "!");
    await see("f7 steer · f6 clear");
    child.say("Finished during typing.");
    const done = await pi.wake(run, "completed");
    done.q.say("Ready.");
    await see("Resume  │");
    press("F7");
    await see("Press f7 again to resume");
    assert.equal(pi.runIds().length, 1);
    press("F6");
    await see("f7 send · f6 back");
    assert.equal(pi.runIds().length, 1);
  });
});
