import assert from "node:assert/strict";
import { existsSync, globSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, test } from "node:test";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { preview, session } from "./support/session.mjs";

function readBatch(request, calls) {
  request.toolDelta(
    calls.map((args, index) => ({
      index,
      id: `call_reads_${index}`,
      type: "function",
      function: { name: args.code ? "codemode" : "read", arguments: JSON.stringify(args) },
    })),
    true,
  );
}

describe("Transcript scenarios", { concurrency: 2 }, () => {
  test("passive messages and entries group separately without tools or hidden controls", async (t) => {
    const s = await session(t, { fixture: true, fullscreen: true });
    s.request.say("Ready for replay.");
    await s.see(/Ready for replay/);
    const history = SessionManager.create(s.pi.dir, globSync(s.pi.dir + "/sessions/*")[0]);
    history.appendMessage({ role: "user", content: "Inspect logs", timestamp: Date.now() });
    for (const id of [1, 2]) history.appendCustomMessageEntry("trace", `m${id}`, true);
    for (const id of [1, 2]) history.appendCustomEntry("trace", `e${id}`);
    for (const id of [1, 2]) history.appendCustomMessageEntry("action", `option ${id}`, true);
    for (const id of [1, 2]) history.appendCustomMessageEntry("trace", `risk ${id}`, true, { severity: "warning" });
    for (const id of [1, 2]) history.appendCustomMessageEntry("log", `raw ${id}`, true);
    history.appendCustomMessageEntry("log", "Approval required", true);
    history.appendCustomMessageEntry("log", "last record", true);
    history.appendMessage(s.entries().find((e) => e.message?.role === "assistant").message);
    const file = history.getSessionFile();
    s.tm("new-window", "pi", "--model", "fixture/fake", "--session", history.getSessionId());
    s.resize(96);
    await s.see(/last record/);
    // The first restored frame can precede Pi's input handlers. Exercise a
    // reload before clicking so the test also catches stale transcript hooks.
    s.press("/reload", "Enter");
    const closed = await s.see(/Reloaded keybindings/, "blocks-closed");
    const saved = readFileSync(file, "utf8");
    assert.match(
      closed,
      /▸ trace × 2 messages[\s\S]*▸ trace × 2 entries[\s\S]*Choose option 1[\s\S]*Choose option 2[\s\S]*risk 1[\s\S]*risk 2[\s\S]*▸ log × 2[\s\S]*Approval required/,
    );
    assert.doesNotMatch(closed, /message m|entry e|raw 1/);
    s.click(/Choose option 2/);
    await s.see(/Selected option 2/);
    s.click(/▸ trace/, true);
    assert.doesNotMatch(await s.see(/Full message m1[\s\S]*Full message m2/, "blocks-open"), /entry e/);
    s.click(/▾ trace/);
    await s.see(/▸ trace × 2[\s\S]*▸ trace × 2/);
    s.click(/▸ trace/);
    assert.doesNotMatch(await s.see(/Full entry e1[\s\S]*Full entry e2/), /message m/);
    s.press("C-o");
    await s.see(/Full message m2[\s\S]*Full entry e1[\s\S]*raw 1[\s\S]*raw 2/, "blocks-all");
    s.press("C-o");
    assert.doesNotMatch(await s.see(/▸ log × 2/), /Full entry|Full message/);
    assert.equal(readFileSync(file, "utf8"), saved);
  });

  test("self-framed reports expand with the extension's original renderer", async (t) => {
    const s = await session(t, { fixture: true, fullscreen: true, settings: { codemode: { mode: "on" } } });
    s.request.call("report", { id: "one" });
    (await s.pi.tool()).call("report", { id: "two" });
    const next = await s.pi.tool();
    assert.match(next.input, /raw two/);
    const closed = await s.see(/▸ report × 2/, "reports-closed");
    assert.doesNotMatch(closed, /Generating|Short report/);
    s.click(/▸ report/);
    await s.see(/Generating one[\s\S]*Full report one[\s\S]*Generating two[\s\S]*Full report two/, "reports-open");
    s.click(/Full report one/);
    next.call("report", { id: "three" });
    (await s.pi.tool()).say("Reports complete.");
    const added = await s.see(/Reports complete/, "reports-added");
    assert.match(added, /▾ report × 3[\s\S]*Full report one[\s\S]*Full report two[\s\S]*Full report three/);
    s.click(/▾ report/);
    await s.see(/▸ report × 3/);
    s.press("C-o");
    await s.see(/Full report three/);
    s.press("C-o");
    assert.doesNotMatch(await s.see(/▸ report × 3/), /Full report/);
  });

  test("failed tool controls and results with broken headers remain usable", async (t) => {
    const s = await session(t, { fixture: true, fullscreen: true, settings: { codemode: { mode: "on" } } });
    s.request.call("inspect", { retry: true });
    (await s.pi.tool()).call("inspect", { retry: false });
    (await s.pi.tool()).say("Inspected both jobs.");
    const screen = await s.see(/Inspected both jobs/, "retry-visible");
    assert.match(screen, /Retry job[\s\S]*▸ inspect/);
    s.click(/Retry job/);
    await s.see(/Retry selected/);
    s.press("C-o");
    assert.match(await s.see(/Tool output: expanded/, "broken-header"), /Original job details/);
    s.press("C-o");
    await s.see(/▸ inspect/);
  });

  test("renderer-less diagnostics retain Pi's collapsed limits and full multiline output", async (t) => {
    const s = await session(t, { fixture: true, fullscreen: true, settings: { codemode: { mode: "on" } } });
    s.request.call("diagnose", { query: "x".repeat(110) + "\nend of query" });
    const next = await s.pi.tool();
    assert.match(next.input, /sample 12/);
    next.say("Scan completed.");
    const closed = await s.see(/Scan completed/, "diagnostics-closed");
    // The 100-character argument preview wraps inside Pi's padded box.
    assert.match(closed.replace(/\s/g, ""), /diagnosequery="x{90}\.\.\./);
    assert.match(closed, /Warning: incomplete scan[\s\S]*sample 9\s+\.\.\. \(3 more lines,/);
    assert.doesNotMatch(closed, /end of query|sample 10/);
    s.press("C-o");
    const expanded = await s.see(/sample 12/, "diagnostics-expanded");
    assert.match(expanded.replace(/\s/g, ""), /query:x{110}endofquery/);
    assert.match(expanded, /\n +end of query/);
    s.press("C-o");
    assert.doesNotMatch(await s.see(/3 more lines/), /sample 12/);
  });

  test("successful extension calls share a summary and a failed call stays visible", async (t) => {
    const extensions = [
      preview,
      resolve(import.meta.dirname, "../../extensions/browser/index.ts"),
      resolve(import.meta.dirname, "fixture.ts"),
    ];
    const s = await session(t, { fullscreen: true, settings: { extensions, codemode: { mode: "on" } } });
    s.request.call("browser", { args: ["--version"] });
    const version = await s.pi.tool();
    assert.match(version.input, /^\d+\.\d+\.\d+/);
    version.call("browser", { args: ["--help"] });
    const help = await s.pi.tool();
    assert.match(help.input, /playwright-cli/i);
    help.call("lint_project", {});
    const next = await s.pi.tool();
    next.call("lint_project", { fail: true });
    (await s.pi.tool()).say("Finished checking.");
    const closed = await s.see(/Finished checking\./, "extensions-closed");
    assert.match(closed, /▸ browser × 2 · lint_project × 1 · ✗ lint_project failed/);
    assert.doesNotMatch(closed, /playwright-cli|result from lint_project|evaluation failed/i);
    const saved = s.entries();
    s.tm("new-window", "pi", "--model", "fixture/fake", "--session", s.pi.id);
    s.resize(100);
    const restored = await s.see(/Finished checking\./, "extensions-restored");
    const transcript = (text) => text.slice(text.indexOf("Check the project."), text.indexOf("Finished checking."));
    assert.equal(transcript(restored), transcript(closed));
    s.click(/▸ browser × 2/);
    const list = await s.see(/▸ browser --help/, "extensions-list");
    assert.ok(!list.includes(version.input));
    s.click(/▸ browser --version/);
    const detail = await s.see(/▾ browser --version/, "extensions-detail");
    assert.ok(detail.includes(version.input));
    assert.doesNotMatch(detail, /playwright-cli/i);
    s.click(/▾ browser × 2/);
    await s.see(/▸ browser × 2/);
    s.press("C-o");
    assert.match(await s.see(/evaluation failed/), /Lint report: result from lint_project/);
    assert.deepEqual(s.entries(), saved);
  });

  test("mixed history branches in order across web, ranged reads and review, keeping warnings separate", async (t) => {
    const extensions = [
      preview,
      ...["web", "subagents"].map((name) => resolve(import.meta.dirname, `../../extensions/${name}/index.ts`)),
    ];
    const s = await session(t, { fullscreen: true, settings: { extensions, codemode: { mode: "on" } } });
    // Replay offline so the real Web renderer runs without a search provider.
    s.request.say("Ready for replay.");
    await s.see(/Ready for replay/);
    const assistant = s.entries().find((e) => e.message?.role === "assistant").message;
    const history = SessionManager.create(s.pi.dir, globSync(s.pi.dir + "/sessions/*")[0]);
    const task = { name: "review-provision", id: "review", model: "fixture/fake" };
    const tools = [
      ["bash", { command: "ls scripts" }],
      ["read", { path: "scripts/check.sh", offset: 2, limit: 1 }],
      ["bash", { command: "grep preflight scripts/check.sh" }],
      ["web_search", { query: "connector docs" }, { count: 3, provider: "exa" }],
      ["web_fetch", { url: "https://example.org" }, { title: "Connector guide", returnedChars: 10, totalChars: 50 }],
      ["write", { path: "issue.py", content: "" }],
      ["task", { ...task, prompt: "Review" }, { ...task, state: "starting" }],
      ["read", { path: "record_edit.py", offset: 918, limit: 2 }],
      ["write", { path: "run.py", content: "" }],
      ["task_status", { action: "list" }, [{ ...task, state: "completed" }]],
      [
        "mcp__docs__lookup_deployment_instructions",
        { query: "guide" },
        { server: "docs", tool: "lookup_deployment_instructions" },
      ],
      ["grep", { pattern: "deployment_status", path: "src/integrations" }],
      ["task_status", { action: "list" }, [{ ...task, id: "other", name: "deploy", state: "failed" }]],
      ["write", { path: "one/config.ts", content: "" }],
      ["write", { path: "two/config.ts", content: "" }],
    ];
    history.appendMessage({ role: "user", content: "Review setup", timestamp: Date.now() });
    for (const [index, [name, args, details]] of tools.entries()) {
      const id = `call_${index}`;
      history.appendMessage({
        ...assistant,
        stopReason: "toolUse",
        timestamp: Date.now(),
        content: [{ type: "toolCall", name, id, arguments: args }],
      });
      history.appendMessage({
        role: "toolResult",
        toolName: name,
        toolCallId: id,
        details,
        isError: false,
        content: [{ type: "text", text: `output-${index}` }],
        timestamp: Date.now(),
      });
    }
    s.tm("new-window", "pi", "--model", "fixture/fake", "--session", history.getSessionId());
    s.resize(96);
    const closed = await s.see(/▸ Wrote 2 files/, "mixed-history");
    assert.deepEqual(closed.match(/▸ .*|✗ .*/g), [
      "▸ 2 writes · 2 reads · 2 commands · 2 searches · 1 page · docs × 1 · 1 task",
      "✗ failed · deploy",
      "▸ Wrote 2 files",
    ]);
    s.click(/▸ 2 writes/);
    await s.see(/▸ 3 results · exa · connector docs\n   ▸ Excerpt 10\/50 · Connector guide/);
    s.click(/▸ Excerpt/);
    assert.doesNotMatch(await s.see(/output-4/), /output-3/);
    s.click(/▾ Excerpt/);
    await s.see(/▸ Excerpt/);
    s.click(/▸ read record_edit/);
    const expanded = await s.see(/output-7/, "mixed-read");
    assert.doesNotMatch(expanded, /output-1\b/);
    assert.equal(expanded.match(/read record_edit\.py:918-919/g).length, 1);
    s.resize(36);
    const narrow = await s.see(/     src\/integrations/, "mixed-narrow");
    assert.match(narrow.replaceAll("\n     ", ""), /▸ docs\/lookup_deployment_instructions/);
    assert.match(narrow, /write issue\.py[\s\S]*output-7[\s\S]*write run\.py/);
    assert.match(narrow, /✗ failed · deploy/);
    s.resize(96, 160);
    await s.see(/^─{96}$/m);
    s.press("C-o");
    const all = await s.see(/Tool output: expanded/, "mixed-expanded");
    assert.match(all, /task \{"name":"review-provision","id":"review","model":"fixture\/fake","prompt":"Review"\}/);
    assert.equal(all.match(/task_status \{"action":"list"\}/g)?.length, 2);
    s.press("C-o");
    const again = await s.see(/Tool output: collapsed/);
    assert.deepEqual(again.match(/▸ .*|✗ .*/g), closed.match(/▸ .*|✗ .*/g));
  });

  test("a narrow summary keeps a running child visible and counts path aliases once", async (t) => {
    const extensions = [preview, resolve(import.meta.dirname, "../../extensions/subagents/index.ts")];
    const s = await session(t, { fullscreen: true, settings: { extensions, codemode: { mode: "on" } } });
    const path = "review_report.json";
    s.request.call("write", { path, content: "one" });
    (await s.pi.tool()).call("write", { path: `./${path}`, content: "two" });
    (await s.pi.tool()).call("codemode", {
      code: `await tools.write({path:${JSON.stringify(resolve(s.pi.dir, path))},content:"three"})`,
    });
    const next = await s.pi.tool();
    assert.equal(readFileSync(resolve(s.pi.dir, path), "utf8"), "three");
    next.call("task", { name: "review-provision", prompt: "REVIEW_REPORT" });
    const started = await s.pi.tool();
    const review = await s.pi.input("REVIEW_REPORT");
    started.call("task_status", { action: "list" });
    const running = await s.pi.tool();
    const wide = await s.see(/review-provision running/, "running-wide");
    assert.match(wide, /▸ Wrote review_report\.json · review-provision running/);
    s.resize(36);
    const narrow = await s.see(/^Tasks 1 active {13}↓ inspect$/m, "running-narrow");
    assert.match(narrow, /▸ 1 running · Wrote 1 file/);
    review.say("Reviewed.");
    running.call("task_status", { action: "wait-all", ids: [JSON.parse(started.input).id] });
    (await s.pi.tool()).say("Review finished.");
    assert.match(await s.see(/Review finished/), /▸ Wrote 1 file · 1 task/);
  });

  test("a task wake opens independently of global expansion", async (t) => {
    const extensions = [preview, resolve(import.meta.dirname, "../../extensions/subagents/index.ts")];
    const s = await session(t, { fullscreen: true, settings: { extensions, codemode: { mode: "on" } } });
    s.request.call("task", { name: "reviewer", prompt: "REVIEW_CHANGES" });
    const response = await s.pi.tool();
    response.say("Waiting for review.");
    (await s.pi.input("REVIEW_CHANGES")).say("No issues found.");
    const { q } = await s.pi.wake(JSON.parse(response.input), "completed");
    q.say("Review received.");
    await s.see(/▸ Tasks .*reviewer · completed[\s\S]*Review received/, "notice-closed");
    s.click(/▸ Tasks/);
    const opened = await s.see(/▾ Tasks[\s\S]*Task updates/, "notice-open");
    assert.match(opened, /▸ Started reviewer/);
    s.click(/▾ Tasks/);
    assert.doesNotMatch(await s.see(/▸ Tasks/), /Task updates/);
  });

  test("wrapped branches keep the sender between commands and the next reply flush left", async (t) => {
    const extensions = [preview, resolve(import.meta.dirname, "../../extensions/intercom/index.ts")];
    const s = await session(t, { fullscreen: true, settings: { extensions, codemode: { mode: "on" } } });
    s.request.say("Checked the results.");
    await s.see(/Checked the results/);
    const assistant = s.entries().find((e) => e.message?.role === "assistant").message;
    const history = SessionManager.create(s.pi.dir, globSync(s.pi.dir + "/sessions/*")[0]);
    history.appendMessage({ role: "user", content: "Check both.", timestamp: Date.now() });
    function tool(name, id, args) {
      history.appendMessage({
        ...assistant,
        stopReason: "toolUse",
        content: [{ type: "toolCall", name, id, arguments: args }],
      });
      history.appendMessage({
        role: "toolResult",
        toolName: name,
        toolCallId: id,
        isError: false,
        content: [{ type: "text", text: id }],
        timestamp: Date.now(),
      });
    }
    tool("bash", "first", { command: "echo first" });
    history.appendCustomMessageEntry("intercom_message", "Incoming body", true, {
      from: { name: "Check deployment status for 東京 and Warsaw", cwd: "/work" },
      message: { content: { text: "Incoming body" } },
    });
    tool("bash", "second", { command: "echo second" });
    tool("write", "saved", { path: "deployment-results-for-tokyo-and-warsaw.txt", content: "" });
    history.appendMessage(assistant);
    s.tm("new-window", "pi", "--model", "fixture/fake", "--session", history.getSessionId());
    s.resize(96);
    const wide =
      /▸ 1 command\n ▸ Message from Check deployment status for 東京 and Warsaw\n ▸ 1 write · 1 command\n\n Checked the results/;
    await s.see(wide);
    s.resize(38);
    const narrow = await s.see(/^   .*Warsaw/m, "wrapped-sender");
    const block = narrow.slice(narrow.indexOf("▸ 1 command"), narrow.indexOf(" Checked the results"));
    assert.match(block, /^▸ 1 command\n ▸ Message from .*\n(   \S.*\n)+ ▸ 1 write · 1 command\n\n$/);
    s.click(/   .*Warsaw/);
    await s.see(/Incoming body/);
    s.click(/Incoming body/);
    s.resize(96);
    await s.see(wide);
  });

  for (const grouped of [true, false])
    test(`incoming Intercom messages expand locally and globally (${grouped ? "grouped" : "standalone"})`, async (t) => {
      const extensions = [resolve(import.meta.dirname, "../../extensions/intercom/index.ts")];
      if (grouped) extensions.unshift(preview);
      const s = await session(t, { fullscreen: true, settings: { extensions } });
      s.request.say("Ready for replay.");
      await s.see(/Ready for replay/);
      const history = SessionManager.create(s.pi.dir, globSync(s.pi.dir + "/sessions/*")[0]);
      history.appendMessage({ role: "user", content: "Check the deployment.", timestamp: Date.now() });
      history.appendMessage(s.entries().find((e) => e.message?.role === "assistant").message);
      for (const [name, text] of [
        ["Deployment review", "Migration checks passed."],
        ["Notifications", "Waiting for approval."],
        ["Deployment review", "Release is ready."],
      ]) {
        history.appendCustomMessageEntry("intercom_message", text, true, {
          from: { name, cwd: "/work/services" },
          message: { content: { text } },
          replyCommand: "intercom send",
        });
      }
      s.tm("new-window", "pi", "--model", "fixture/fake", "--session", history.getSessionId());
      // Leave room for asynchronous startup warnings so they don't scroll the click target.
      s.resize(80);
      const sender = grouped ? /▸ Message from Notifications/ : /┃ Message from Notifications/;
      const closed = await s.see(sender, grouped ? "incoming" : "incoming-alone");
      assert.equal(closed.match(/Message from/g).length, 3);
      assert.doesNotMatch(
        closed,
        /Migration checks|Waiting for approval|Release is ready|\/work\/services|Ctrl\+O to expand/,
      );
      s.click(/Message from Notifications/);
      const open = await s.see(/Waiting for approval/, grouped ? "incoming-open" : "incoming-alone-open");
      assert.match(open, /To reply: intercom send/);
      assert.doesNotMatch(open, /Migration checks|Release is ready/);
      s.click(/Waiting for approval/);
      await s.see(sender);
      s.press("C-o");
      await s.see(/Migration checks passed[\s\S]*Waiting for approval[\s\S]*Release is ready/);
      s.press("C-o");
      await s.see(sender);
    });

  test("task checks fold by run set and stay inspectable across Intercom and reload", async (t) => {
    const extensions = [
      preview,
      ...["subagents", "intercom"].map((name) => resolve(import.meta.dirname, `../../extensions/${name}/index.ts`)),
    ];
    const s = await session(t, { fullscreen: true, settings: { extensions, codemode: { mode: "on" } } });
    s.resize(100, 120);
    let request = s.request;
    async function call(name, args) {
      request.call(name, args);
      request = await s.pi.tool();
      return request.input;
    }
    const a = JSON.parse(await call("task", { name: "emulator-test", prompt: "RUN_TESTS" }));
    const b = JSON.parse(await call("task", { name: "emulator-review", prompt: "REVIEW_TESTS" }));
    const tester = await s.pi.input("RUN_TESTS");
    const reviewer = await s.pi.input("REVIEW_TESTS");
    const ids = [a.id, b.id];
    request.call("task_status", { action: "wait-any", ids });
    await s.see(/Waiting for tasks…/, "waiting");
    tester.say("Tests passed.");
    request = await s.pi.tool();
    const recipient = JSON.parse(request.input).find((r) => r.id === b.id).childId;
    assert.ok(recipient);
    await call("task_status", { action: "wait-any", ids: [b.id, a.id] });
    assert.match(
      await call("intercom", { action: "send", to: recipient, message: "Return findings now." }),
      /Message sent/,
    );
    reviewer.say("Checking.");
    (await s.pi.input("Return findings now.")).say("Review complete.");
    await call("task_status", { action: "wait-all", ids });
    await call("task_status", { action: "wait-any", ids });
    await call("task_status", { action: "wait-all", ids: [b.id] });
    request.say("Both agents finished.");
    for (const reload of [false, true]) {
      if (reload) s.press("/reload", "Enter");
      const screen = await s.see(reload ? /Reloaded keybindings/ : /Both agents finished/, "tasks");
      assert.match(
        screen,
        /▸ 2 checks · emulator-test completed · emulator-review running\n ▸ Sent · emulator-review\n ▸ emulator-test completed · emulator-review completed/,
      );
      assert.ok(!screen.includes(a.id) && !screen.includes("Return findings now."));
      s.click(/▸ 2 checks/, true);
      await s.see(
        /▾ 2 checks.*\s+▸ Started emulator-test.*\s+▸ Started emulator-review.*\s+▸ wait-any.*\s+▸ wait-any/,
        "checks",
      );
      s.click(/▸ wait-any/, true);
      await s.see(/▾ wait-any[\s\S]*Tests\s+passed\./, "check-output");
      s.click(/▾ 2 checks/);
      await s.see(/▸ 2 checks .*running/);
      s.resize(48, 120);
      await s.see(/▸ 2 checks · 1 running · 1 completed/, "narrow-waits");
      s.resize(100, 120);
      await s.see(/▸ 2 checks · emulator-test completed · emulator-review running/);
      s.click(/▸ Sent · emulator-review/);
      await s.see(/Return findings now\./, "message");
      s.press("C-o");
      await s.see(/RUN_TESTS[\s\S]*Review\s+complete\./);
      s.press("C-o");
      await s.see(/▸ Sent · emulator-review/);
    }
    const settings = resolve(s.pi.dir, "settings.json");
    writeFileSync(
      settings,
      JSON.stringify({ ...JSON.parse(readFileSync(settings, "utf8")), extensions: extensions.slice(1) }),
    );
    s.press("/reload", "Enter");
    const stock = await s.see(/task_status action="wait-any"/);
    assert.doesNotMatch(stock, /▸ 2 checks/);
  });

  test("an open read keeps its output when reasoning splits and rejoins a group", async (t) => {
    const s = await session(t, { fullscreen: true, settings: { codemode: { mode: "on" } } });
    writeFileSync(resolve(s.pi.dir, "notes"), "contents-of-notes");
    s.request.call("read", { path: "notes" });
    const next = await s.pi.tool();
    next.think("Check the length.");
    next.call("bash", { command: "wc -c notes" });
    (await s.pi.tool()).say("Checked length.");
    const group = /▸ 1 read · 1 command/;
    assert.match(await s.see(/Checked length/), group);
    s.click(group);
    await s.see(/▸ read notes/);
    s.click(/▸ read notes/);
    await s.see(/contents-of-notes/);
    s.press("C-t");
    assert.match(await s.see(/Check the length/), /contents-of-notes[\s\S]*Check the length/);
    s.press("C-t");
    assert.match(await s.see(/▾ 1 read · 1 command/), /contents-of-notes/);
  });

  test("adjacent direct and Code Mode reads fold together live and on reload", async (t) => {
    const s = await session(t, { fullscreen: true, settings: { codemode: { mode: "on" } } });
    for (const path of ["alpha", "beta", "gamma"]) writeFileSync(resolve(s.pi.dir, path), `contents-${path}`);
    readBatch(s.request, [
      { path: "alpha" },
      { path: "beta" },
      { code: 'text(await tools.read({path:"gamma"})); text(await tools.read({path:"alpha"}))' },
    ]);
    (await s.pi.tool()).say("Reads finished.");
    const group = /▸ 4 reads/;
    const details = /contents-alpha[\s\S]*contents-beta[\s\S]*contents-gamma[\s\S]*contents-alpha/;
    for (const reload of [false, true]) {
      if (reload) s.press("/reload", "Enter");
      const screen = await s.see(reload ? /Reloaded keybindings/ : /Reads finished/, "read-group");
      assert.match(screen, group);
      assert.doesNotMatch(screen, /contents-|read alpha|read beta|▸ codemode/);
      if (!reload) {
        s.press("/export check.html", "Enter");
        assert.match(await s.see(/Session exported to:/), group);
        const html = readFileSync(resolve(s.pi.dir, "check.html"), "utf8");
        const data = JSON.parse(Buffer.from(html.match(/id="session-data"[^>]+>([^<]+)/)[1], "base64").toString());
        const script = data.renderedTools.call_reads_2;
        assert.match(script.callHtml.split("</div>")[0].replace(/<[^>]+>/g, ""), /^ *codemode/);
        assert.match(script.resultHtmlExpanded, /contents-gamma/);
      }
      s.click(group);
      const list = await s.see(/▾ 4 reads\n   ▸ read alpha\n   ▸ read beta\n   ▸ codemode · 2 reads/, "read-list");
      assert.doesNotMatch(list, /contents-/);
      s.click(/▸ read beta/);
      assert.doesNotMatch(await s.see(/contents-beta/, "read-details"), /contents-alpha|contents-gamma/);
      s.click(/▾ 4 reads/);
      await s.see(group);
      s.press("C-o");
      await s.see(details);
      s.press("C-o");
      await s.see(group);
    }
  });

  test("a saved Code Mode result and a failed shell stay compact between replies", async (t) => {
    const s = await session(t, { fullscreen: true, settings: { codemode: { mode: "on" } } });
    writeFileSync(resolve(s.pi.dir, "notes"), "read marker");
    s.request.stream("Inspect the project.");
    s.request.call("read", { path: "notes" });
    const next = await s.pi.tool();
    next.think("Check the log.");
    next.call("codemode", {
      code: '// @options: {"max_output_tokens": 100}\nawait tools.read({path:"notes"}); text("long-log".repeat(1000))',
    });
    const check = await s.pi.tool();
    check.stream("Check the command.");
    check.call("bash", { command: "echo failure-marker; exit 2" });
    (await s.pi.tool()).call("bash", { command: "echo first\necho last" });
    (await s.pi.tool()).say("Checks finished.");
    const group = /▸ 1 command · ✗ exit 2/;
    for (const reload of [false, true]) {
      if (reload) s.press("/reload", "Enter");
      const screen = await s.see(reload ? /Reloaded keybindings/ : /Checks finished/);
      assert.match(
        screen,
        /Inspect the project\.\n\n ▸ 2 reads · output saved\n\n Check the command\.\n\n ▸ 1 command · ✗ exit 2\n\n Checks finished/,
      );
      assert.doesNotMatch(screen, /long-log|failure-marker|Thinking\.\.\.|read marker/);
      s.click(group);
      await s.see(/▸ ✗ exit 2/);
      s.click(/▸ ✗ exit 2/);
      assert.doesNotMatch(await s.see(/Command exited with code 2/), /long-log|read marker/);
      s.click(/▾ 1 command/);
      await s.see(group);
      s.click(/▸ 2 reads/);
      const calls = await s.see(/▸ codemode · Read notes · output saved/);
      assert.doesNotMatch(calls, /Full output:|long-log/);
      s.click(/▸ codemode/);
      assert.match(await s.see(/Full output: .*pi-codemode/), /Warning: truncated output[\s\S]*long-log/);
      s.press("C-o");
      await s.see(/Tool output: expanded/);
      s.press("C-o");
      await s.see(group);
    }
  });

  test("Playwright and other nested tools fold by server and expand in script order", async (t) => {
    const s = await session(t, { fixture: true, fullscreen: true });
    const tabs = "text(await tools.mcp__playwright__browser_tabs({}))";
    const evaluate = "await tools.mcp__playwright__browser_evaluate({})";
    for (const code of [tabs, tabs, evaluate, evaluate, evaluate, tabs]) await s.call(code);
    await s.call(
      "try { await tools.mcp__playwright__browser_evaluate({fail:true}) } catch {}\nawait tools.mcp__docs__lookup({})",
    );
    await s.call("await tools.lint_project({}); await tools.lint_project({})");
    s.request.say("Inspection complete.");
    const closed = await s.see(/Inspection complete/, "tools-closed");
    const headers = ["▸ playwright × 6 · docs × 1 · lint_project × 2 · ✗ playwright/browser_evaluate failed"];
    assert.deepEqual(closed.match(/▸ .*/g), headers);
    s.click(/▸ playwright × 6/);
    const list = await s.see(/▾ playwright × 6/, "tools-list");
    assert.equal(list.match(/▸ codemode/g).length, 8);
    assert.match(list, /✗ playwright\/browser_evaluate\n +… 1 other success/);
    s.click(/▸ codemode · playwright\/browser_tabs/, true);
    await s.see(/result from mcp__playwright__browser_tabs/, "tools-detail");
    s.press("/reload", "Enter");
    assert.deepEqual((await s.see(/Reloaded keybindings/)).match(/▸ .*/g), headers);
    s.resize(36);
    await s.see(/▸ 8 calls · ✗ 1 failed\n\n Inspection complete/);
  });

  test("caught edits never claim success and narrow groups prioritize saved output", async (t) => {
    const s = await session(t, { fullscreen: true });
    await s.call(
      'try { await tools.edit({path:"missing.json",edits:[{oldText:"a",newText:"b"}]}) } catch { text("handled") }',
    );
    await s.call(
      '// @options: {"max_output_tokens": 100}\nawait tools.write({path:"development-settings.json",content:"{}"}); text("log".repeat(2000))',
    );
    s.request.say("Check complete.");
    const wide = await s.see(/Check complete/, "failed-edit");
    const branches = /▸ Wrote development-settings\.json · ✗ Edit failed · output saved/;
    assert.match(wide, branches);
    assert.doesNotMatch(wide, /Edited missing/);
    s.resize(58);
    await s.see(/▸ Wrote 1 file · ✗ Edit failed · output saved\n\n Check complete/, "failed-edit-narrow");
  });

  test("timeouts distinguish saved and lost output even beside another command", async (t) => {
    const s = await session(t, { fixture: true, fullscreen: true, settings: { codemode: { mode: "on" } } });
    const args = { command: "seq 1 3000; sleep 5", timeout: 0.5 };
    s.request.call("bash", args);
    const saved = await s.pi.tool();
    assert.match(saved.input, /Full output: .*pi-bash/);
    saved.call("codemode", { code: 'text("unsaved-log")' });
    (await s.pi.tool()).call("bash", args);
    const failed = await s.pi.tool();
    assert.match(failed.input, /Could not save the full output: .*ENOTDIR/);
    failed.call("bash", { command: "echo done" });
    (await s.pi.tool()).say("Logs checked.");
    const closed = await s.see(/Logs checked/);
    assert.match(closed, /✗ timeout 0\.5s · output saved/);
    assert.match(closed, /✗ timeout 0\.5s · output save failed\n ▸ 1 command/);
    s.press("C-o");
    await s.see(/Could not save the full output: .*ENOTDIR/);
  });

  test("timeouts, image reads and mixed agent results stay individually expandable", async (t) => {
    const extensions = [preview, resolve(import.meta.dirname, "../../extensions/intercom/index.ts")];
    const s = await session(t, { fullscreen: true, settings: { extensions, codemode: { mode: "on" } } });
    s.request.call("bash", { command: "echo waiting; sleep 5", timeout: 0.2 });
    (await s.pi.tool()).say("Timeout checked.");
    const closed = await s.see(/Timeout checked/);
    assert.match(closed, /▸ ✗ timeout 0\.2s · 1 command/);
    assert.doesNotMatch(closed, /waiting|Command timed out/);
    s.click(/✗ timeout/);
    await s.see(/waiting[\s\S]*Command timed out after 0\.2 seconds/);

    // Replay a failed delivery without contacting another session.
    const assistant = s.entries().find((e) => e.message?.role === "assistant").message;
    const history = SessionManager.create(s.pi.dir, globSync(s.pi.dir + "/sessions/*")[0]);
    history.appendMessage({ role: "user", content: "Check the preview", timestamp: Date.now() });
    const calls = ["read", "task_status"].map((name, i) => ({ name, id: `nested_${i}`, args: "{}", status: "ok" }));
    const image = {
      type: "image",
      mimeType: "image/png",
      data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    };
    for (const [name, args, details, content] of [
      [
        "codemode",
        { code: "await tools.task_status({action:'list'})" },
        { calls },
        [{ type: "text", text: "task details" }],
      ],
      [
        "intercom",
        { action: "send", to: "review", message: "check" },
        { delivered: false, code: "E_TARGET_NOT_FOUND" },
        [{ type: "text", text: "Target not found" }],
      ],
      ["read", { path: "preview.png" }, {}, [image]],
    ]) {
      const id = `call_${name}`;
      history.appendMessage({ ...assistant, content: [{ type: "toolCall", name, id, arguments: args }] });
      history.appendMessage({
        role: "toolResult",
        toolName: name,
        toolCallId: id,
        isError: name === "intercom",
        details,
        content,
        timestamp: Date.now(),
      });
    }
    s.tm("new-window", "pi", "--model", "fixture/fake", "--session", history.getSessionId());
    s.resize(96);
    const tree =
      /▸ 1 read · task_status\n ▸ ✗ Failed · intercom send · E_TARGET_NOT_FOUND · review\n ▸ read preview.png/;
    assert.doesNotMatch(await s.see(tree), /task details|Target not found|\[Image:/);
    for (const [header, body] of [
      [/1 read · task_status/, /task details/],
      [/✗ Failed/, /Target not found/],
      [/▸ read preview/, /\[Image: .*image\/png/],
    ]) {
      s.click(header);
      await s.see(body);
      s.click(body);
      await s.see(tree);
    }
  });

  test("a read and failed command share one line across Code Mode script boundaries", async (t) => {
    const s = await session(t, { fullscreen: true });
    writeFileSync(resolve(s.pi.dir, "SKILL.md"), "skill contents");
    const read = 'text(await tools.read({path:"SKILL.md"}))';
    const fail = 'try { await tools.bash({command:"exit 1"}) } catch { text("handled") }';
    await s.call(read);
    await s.call(fail);
    s.request.stream("Trying again.");
    await s.call(`${read}; ${fail}`);
    s.request.say("Finished both checks.");
    const screen = await s.see(/Finished both checks/);
    assert.deepEqual(screen.match(/▸ .*/g), Array(2).fill("▸ Read SKILL.md · ✗ Command failed"));
    s.click(/▸ Read SKILL/, true);
    await s.see(/▸ codemode · Read SKILL.md\n +▸ ✗ Command failed: exit 1/);
    s.click(/▸ ✗ Command failed/);
    assert.doesNotMatch(await s.see(/Command exited with code 1/), /skill contents/);
  });
});

// Keep the small-pane click tests serial: coordinates depend on a complete footer redraw.
test("a grouped failed command keeps its exit code and opens at the first line", async (t) => {
  const s = await session(t, { fullscreen: true, settings: { codemode: { mode: "on" } } });
  s.resize(82, 25);
  writeFileSync(resolve(s.pi.dir, "notes"), "marker");
  s.request.call("bash", { command: "seq 1 100; exit 7" });
  (await s.pi.tool()).call("read", { path: "notes" });
  (await s.pi.tool()).say("Checking the failure.");
  const closed = await s.see(/Checking the failure\.\n{2,3}─{82}\n\n─{82}/, "single-closed");
  assert.match(closed, /▸ Read notes · ✗ exit 7/);
  s.click(/exit 7/);
  // A partial tmux redraw gives the wrong click coordinate relative to the footer.
  await s.see(/▸ ✗ exit 7 · 1 command.*\n +▸ read notes[\s\S]*─{82}\n\n─{82}\n~\n.*fake/);
  s.click(/▸ ✗ exit 7/);
  const open = await s.see(/\n +\d+\n +\d+\n/, "single-open");
  assert.match(open, /seq 1 100; exit 7[\s\S]*\n +1\n +2\n +3\n/);
  s.click(/seq 1 100/);
  await s.see(/▸ ✗ exit 7 · 1 command/);
});

test("wrapped call titles expose the full path and accept continuation clicks", async (t) => {
  const s = await session(t, { fullscreen: true, settings: { codemode: { mode: "on" } } });
  s.resize(38, 25);
  const path = "project-development-settings.json";
  writeFileSync(resolve(s.pi.dir, path), "first marker");
  writeFileSync(resolve(s.pi.dir, "other"), "second marker");
  readBatch(s.request, [{ path }, { path: "other" }]);
  (await s.pi.tool()).say("Read both files.");
  await s.see(/▸ 2 reads\n\n Read both files\.\n{2,3}─{38}/);
  s.click(/▸ 2 reads/);
  const list = await s.see(/▾ 2 reads[\s\S]*▸ read other/, "paths-list");
  assert.ok(list.replace(/┃?\n     /g, "").includes(path));
  s.click(/     project-development/);
  assert.doesNotMatch(await s.see(/first marker/, "paths-detail"), /second marker/);
});

test("a tall result keeps its disclosure visible and closes back to the list", async (t) => {
  const s = await session(t, { fullscreen: true, settings: { codemode: { mode: "on" } } });
  s.resize(82, 25);
  s.request.call("bash", { command: "seq 1 100" });
  (await s.pi.tool()).call("bash", { command: "echo next" });
  (await s.pi.tool()).say("Finished commands.");
  await s.see(/▸ 2 commands\n\n Finished commands\.\n{2,3}─{82}\n\n─{82}/);
  s.click(/▸ 2 commands/);
  await s.see(/▸ \$ seq/);
  s.click(/▸ \$ seq/);
  const opened = await s.see(/▾ \$ seq 1 100[\s\S]*\n +1\n +2\n +3\n/);
  assert.doesNotMatch(opened, /▸ \$ echo next/);
  s.click(/▾ \$ seq/);
  await s.see(/▸ \$ seq 1 100\n   ▸ \$ echo next/);
});

test("write previews name the file Pi actually wrote when paths conflict", async (t) => {
  const s = await session(t, { fullscreen: true, settings: { codemode: { mode: "on" } } });
  s.request.call("write", { path: "direct", file_path: "decoy", content: "marker" });
  (await s.pi.tool()).call("codemode", {
    code: 'await tools.write({path:"nested",file_path:"decoy",content:"marker"})',
  });
  (await s.pi.tool()).call("read", { path: "nested", file_path: "decoy" });
  (await s.pi.tool()).say("Finished writes.");
  assert.match(await s.see(/Finished writes/), /▸ 2 writes · 1 read/);
  s.click(/▸ 2 writes/);
  const screen = await s.see(/▾ 2 writes/);
  for (const path of ["direct", "nested"]) assert.equal(readFileSync(resolve(s.pi.dir, path), "utf8"), "marker");
  assert.ok(!existsSync(resolve(s.pi.dir, "decoy")));
  assert.match(screen, /▸ write direct\s+▸ codemode · Wrote nested/);
  assert.match(screen, /▸ read nested/);
  s.press("C-o");
  assert.doesNotMatch(await s.see(/Tool output: expanded/), /\b(?:write|read) decoy/);
});

test("Pi's example replacement renderers keep their own results", async (t) => {
  const example = resolve(
    import.meta.dirname,
    "../../../node_modules/@earendil-works/pi-coding-agent/examples/extensions/built-in-tool-renderer.ts",
  );
  const s = await session(t, { settings: { codemode: { mode: "on" }, extensions: [preview, example] } });
  s.request.call("read", { path: "models.json" });
  (await s.pi.tool()).call("bash", { command: "echo hello" });
  (await s.pi.tool()).say("Checked overrides.");
  assert.match(await s.see(/Checked overrides/), /read models.json\s+1 lines[\s\S]*done \(1 lines\)/);
});

test("read headers retain Pi's ranges and labels, and the group obeys the configured shortcut", async (t) => {
  const s = await session(t, { fullscreen: true, settings: { codemode: { mode: "on" }, outputPad: 0 } });
  mkdirSync(resolve(s.pi.dir, "demo"));
  let q = s.request;
  for (const path of ["sample.ts", "demo/SKILL.md", "AGENTS.md"]) {
    writeFileSync(resolve(s.pi.dir, path), "one\ntwo\nthree\nfour\n");
    q.call("read", { path, offset: 2, limit: 2 });
    q = await s.pi.tool();
  }
  readBatch(q, [{ path: "sample.ts" }, { path: "sample.ts" }]);
  (await s.pi.tool()).say("Checked ranges.");
  assert.match(await s.see(/Checked ranges/), /^▸ 5 reads$/m);
  s.click(/▸ 5 reads/);
  const screen = await s.see(/▾ 5 reads/);
  assert.match(screen, /^  ▸ read sample.ts:2-3$/m);
  assert.match(screen, /^  ▸ read demo\/SKILL.md:2-3$/m);
  assert.match(screen, /^  ▸ read resource AGENTS.md:2-3 \(ctrl\+o to expand\)$/m);
  writeFileSync(resolve(s.pi.dir, "keybindings.json"), JSON.stringify({ "app.tools.expand": "f8" }));
  s.press("/reload", "Enter");
  const hint = /▸ 5 reads$/m;
  await s.see(hint, "read-hints");
  s.press("F8");
  await s.see(/Tool output: expanded/);
  s.click(/read sample.ts$/);
  await s.see(/▸ read sample.ts$/m);
  s.click(/^read sample.ts$/);
  await s.see(/▸ 2 reads/);
  s.click(/▸ 2 reads/);
  await s.see(/▾ 2 reads\s+▸ read sample.ts\s+▸ read sample.ts/);
  s.press("F8");
  assert.match(await s.see(/Tool output: collapsed/), hint);
});

test("pending and failed calls never swallow reads or a manually opened result", async (t) => {
  const s = await session(t, { fullscreen: true, settings: { codemode: { mode: "on" } } });
  for (const path of ["one", "two", "three", "four"]) writeFileSync(resolve(s.pi.dir, path), `contents-${path}`);
  const code =
    'await tools.bash({command:"while [ ! -f release ]; do sleep 0.1; done",timeout:10}); throw Error("failed")';
  readBatch(s.request, [{ path: "one" }, { path: "two" }, { code }, { path: "three" }, { path: "four" }]);
  await s.see(/▸ 2 reads[\s\S]*release/);
  s.click(/▸ 2 reads/, true);
  await s.see(/▸ read one/);
  s.click(/▸ read one/);
  await s.see(/contents-one/);
  writeFileSync(resolve(s.pi.dir, "release"), "");
  (await s.pi.tool()).say("Mixed batch finished.");
  const mixed = await s.see(/Mixed batch finished/);
  assert.match(mixed, /contents-one[\s\S]*▸ read two[\s\S]*✗ Script failed[\s\S]*▸ read three/);
  s.click(/▾ 4 reads/);
  await s.see(/▸ 4 reads · 1 command · ✗ Script failed/);
  s.click(/▸ 4 reads/);
  const opened = await s.see(/▸ read three[\s\S]*▸ read four/);
  assert.doesNotMatch(opened, /contents-one|contents-two/);
});

test("disable UI Transcript, reload and continue with the original results", async (t) => {
  const s = await session(t, { fullscreen: true, settings: { codemode: { mode: "on" } } });
  const settings = resolve(s.pi.dir, "settings.json");
  const enabled = readFileSync(settings, "utf8");
  s.request.call("write", { path: "answer.txt", content: "before" });
  (await s.pi.tool()).call("edit", { path: "answer.txt", edits: [{ oldText: "before", newText: "after" }] });
  (await s.pi.tool()).call("read", { path: "answer.txt" });
  (await s.pi.tool()).call("bash", { command: "cat answer.txt" });
  (await s.pi.tool()).call("codemode", { code: 'text(await tools.read({path:"answer.txt"}))' });
  const result = await s.pi.tool();
  result.say("Checked the answer.");
  const group = /▸ 1 edit · 1 write · 2 reads · 1 command\n\n Checked the answer/;
  assert.match(await s.see(/Checked the answer/, "direct-tools"), group);
  s.click(/▸ 1 edit/);
  await s.see(/▸ read answer.txt\n   ▸ \$ cat answer.txt\n   ▸ codemode · Read answer.txt/);
  s.click(/▸ \$ cat answer.txt/);
  await s.see(/\$ cat answer.txt\s+after\n/);
  s.click(/▾ 1 edit/);
  await s.see(group);
  const file = globSync(s.pi.dir + "/sessions/**/*" + s.pi.id + ".jsonl")[0];
  const saved = readFileSync(file, "utf8");
  s.click(/▸ 1 edit/);
  await s.see(/▸ edit answer.txt/);
  s.click(/▸ edit answer.txt/);
  await s.see(/before[\s\S]*after/, "edit-diff");
  writeFileSync(settings, JSON.stringify({ ...JSON.parse(enabled), extensions: [] }));
  s.press("/reload", "Enter");
  const stock = await s.see(/Reloaded keybindings/, "disabled");
  assert.doesNotMatch(stock, /▸ (Wrote|Edited|Read|Ran|codemode)/);
  assert.match(stock, /before[\s\S]*after[\s\S]*cat answer.txt[\s\S]*after[\s\S]*tools.read/);
  assert.equal(readFileSync(file, "utf8"), saved);
  await s.prompt("Copy the earlier answer.");
  const tools = (messages) => messages.filter((m) => m.role === "tool");
  const history = tools(s.request.messages);
  assert.equal(history.length, 5);
  assert.deepEqual(history, tools(result.messages));
  assert.equal(history[2].content, "after");
  await s.pi.receipt(s.request, history[2].content);
  await s.see(/Parent continued/);
  const continued = readFileSync(file, "utf8");
  assert.ok(continued.startsWith(saved) && continued.length > saved.length);
  writeFileSync(settings, enabled);
  s.press("/reload", "Enter");
  const restored = await s.see(/▸ Wrote receipt-/);
  assert.match(restored, group);
  assert.equal(restored.match(/▸ 1 edit · 1 write/g)?.length, 1);
  assert.equal(readFileSync(file, "utf8"), continued);
});
