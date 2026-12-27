import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import toolPreview, { eligible } from "../../extensions/ui-transcript/index.ts";
import { groupAction, groupLabels } from "../../extensions/ui-transcript/summary.ts";

test("group summaries distinguish same-named files and keep only current active tasks", () => {
  const theme = { fg: (_, text) => text };
  const write = (path) => groupAction("write", process.cwd(), path);
  const files = { actions: [write("a/report"), write("b/report"), write("./a/report")] };
  const task = (id, state) => ({ tasks: [{ id, name: id, state }] });
  const rows = [files, task("one", "starting")];
  assert.deepEqual(groupLabels(rows, theme), [
    "Wrote 2 files · one starting",
    "1 starting · Wrote 2 files",
    "1 starting",
  ]);
  rows.push(task("two", "running"));
  assert.equal(groupLabels(rows, theme).at(-1), "2 active");
  rows.push(task("one", "completed"));
  assert.equal(groupLabels(rows, theme).at(-1), "1 running");
  rows.push(task("two", "completed"));
  assert.equal(groupLabels(rows, theme).at(-1), "Wrote 2 files");
});

function render(calls, isError = false, durationMs) {
  let resolve;
  toolPreview({
    on() {},
    registerToolRenderer(renderer) {
      resolve = renderer;
    },
  });
  const renderer = resolve("codemode", () => ({ renderCall() {}, renderResult() {} }));
  const theme = { fg: (_, text) => text, bold: (text) => text };
  const ctx = {
    cwd: process.cwd(),
    state: {},
    args: {},
    isPartial: false,
    expanded: false,
    outputPad: 0,
    isError,
    durationMs,
  };
  renderer.renderCall(ctx.args, theme, ctx);
  return renderer.renderResult({ details: { calls }, content: [] }, {}, theme, ctx);
}

test("collapsed successes fit one line without timing or status noise", () => {
  function preview(...times) {
    const calls = times.map((durationMs) => ({
      name: "bash",
      args: '{"command":"npm test"}',
      status: "ok",
      durationMs,
    }));
    return render(calls);
  }
  const run = preview(13500);
  assert.deepEqual(run.render(80), ["▸ Ran npm test"]);
  assert.deepEqual(run.render(14), ["▸ Ran npm test"]);
  assert.deepEqual(run.render(13), ["▸ 1 command"]);
  assert.deepEqual(preview(13500, 12000).render(80), ["▸ 2 commands"]);
});

test("failed calls show only complete targets and keep script errors distinct", () => {
  const bad = { name: "bash", args: '{"command":"npm test"}', status: "error" };
  const other = { ...bad, name: "task_status" };
  assert.deepEqual(render([bad]).render(29), ["✗ Command failed: npm test"]);
  assert.deepEqual(render([bad]).render(20), ["✗ Command failed"]);
  assert.deepEqual(render([bad, other]).render(80), ["codemode", "  ✗ bash  npm test", "  ✗ task_status"]);
  assert.deepEqual(render([other]).render(80), ["✗ task_status failed"]);
  assert.deepEqual(render([{ ...bad, args: '{"command":"npm' }], true).render(80), [
    "codemode",
    "  ✗ bash",
    "  ✗ Script failed",
  ]);
});

test("mixed scripts show retries in order under one elapsed time", () => {
  const ok = { name: "write", args: '{"path":"a"}', status: "ok", durationMs: 100 };
  const bad = { name: "bash", args: '{"command":"false"}', status: "error", durationMs: 2300 };
  const mixed = render([bad, ok, { ...bad, status: "ok" }, ok, ok, bad], false, 3200);
  for (const width of [20, 50])
    assert.deepEqual(mixed.render(width), [
      "codemode".padEnd(width - 4) + "3.2s",
      "  ✗ bash  false",
      "  ✓ bash  false",
      "  ✗ bash  false",
      width === 20 ? "  … ✓ 3" : "  … 3 other successes",
    ]);
  assert.deepEqual(render([ok], true).render(50), ["codemode", "  ✗ Script failed", "  … 1 other success"]);
  assert.deepEqual(render(Array(30).fill(bad)).render(40).slice(-1), ["  … 22 more failures"]);
  const overflow = render([...Array(9).fill(bad), ok, { ...bad, status: "ok" }]);
  assert.equal(overflow.render(20).at(-1), "  … ✗ 1  ✓ 2");
  assert.equal(overflow.render(60).at(-1), "  … 1 more failure, 2 other successes");
});

test("only later successes with the same tool and complete failed target consume rows", () => {
  const read = { name: "read", args: '{"path":"a"}', status: "ok" };
  const write = { ...read, name: "write" };
  const calls = [
    ...Array(4).fill([read, write]).flat(),
    { ...read, status: "error" },
    write,
    read,
    { ...read, args: '{"path":"b"}' },
  ];
  assert.deepEqual(render(calls).render(60), ["codemode", "  ✗ read  a", "  ✓ read  a", "  … 10 other successes"]);
  const partial = { ...read, args: '{"path":"a' };
  assert.deepEqual(render([{ ...partial, status: "error" }, partial]).render(60), [
    "codemode",
    "  ✗ read",
    "  … 1 other success",
  ]);
});

test("resizing never presents two partial paths as the same target", () => {
  const paths = ["src/features/authentication/validate.spec.ts", "src/features/authentication/validate.ts"];
  const mixed = render(paths.map((path) => ({ name: "read", args: JSON.stringify({ path }), status: "error" })));
  assert.deepEqual(mixed.render(34), ["codemode", "  ✗ read", "  ✗ read"]);
  assert.deepEqual(mixed.render(80), ["codemode", ...paths.map((path) => "  ✗ read  " + path)]);
});

test("only known completed calls with ordinary output qualify", () => {
  const call = { id: "a", name: "read", args: "{}", status: "ok" };
  const plain = [{ type: "text", text: "arbitrary output" }];
  const result = (calls, extra = {}) => ({ details: { calls, ...extra }, content: plain });
  assert.deepEqual(eligible(result([])), []);
  assert.deepEqual(eligible(result([call])), [call]);
  for (const other of [
    null,
    {},
    { ...call, status: "unknown" },
    { ...call, status: "cancelled" },
    { ...call, status: "running" },
    { ...call, status: "error", cost: 0 },
    { ...call, cost: 0 },
    { ...call, error: "failed" },
  ]) {
    assert.equal(eligible(result([call, other])), undefined);
  }
  assert.deepEqual(eligible({ ...result([call]), content: [...plain, { type: "image" }] }), [call]);
  for (const other of [
    { content: plain },
    result(null),
    result([], { fullOutputPath: "output" }),
    { ...result([]), content: [{ type: "unknown" }] },
  ]) {
    assert.equal(eligible(other), undefined);
  }
});

test("extension previews keep warnings visible and private payloads behind expansion", () => {
  function preview(owner, name, args, details, width = 80, text = "private") {
    let renderer;
    const path = resolve(import.meta.dirname, `../../extensions/${owner}/index.ts`);
    toolPreview({
      on() {},
      getAllTools: () => [{ name, sourceInfo: { path } }],
      registerToolRenderer(fn) {
        renderer = fn;
      },
    });
    const tool = renderer(name, () => ({ renderCall() {}, renderResult() {} }));
    const theme = { fg: (_, text) => text, bold: (text) => text };
    const ctx = {
      cwd: process.cwd(),
      state: {},
      args,
      isPartial: false,
      expanded: false,
      outputPad: 0,
      isError: false,
    };
    tool.renderCall(args, theme, ctx);
    const result = tool.renderResult({ details, content: [{ type: "text", text }] }, {}, theme, ctx);
    return result.render(width).join("\n");
  }
  const run = { id: "a", name: "reader", state: "running" };
  for (const problem of [{ state: "failed" }, { state: "interrupted" }, { attention: "missing heartbeat" }]) {
    const label = preview(
      "subagents",
      "task_status",
      { action: "wait-all" },
      [run, { ...run, id: "b", ...problem }],
      24,
    );
    assert.ok(label.startsWith(`✗ ${problem.attention ?? problem.state}`));
  }
  const completed = ["emulator-test", "emulator-review", "build"].map((name) => ({
    id: name,
    name,
    state: "completed",
  }));
  const runs = [...completed, { ...run, name: "deploy" }];
  assert.equal(preview("subagents", "task_status", {}, runs), "▸ Tasks · deploy running · 3 completed");
  assert.equal(preview("subagents", "task_status", {}, runs, 28), "▸ 1 running · 3 completed");
  const mixed = [...runs, { id: "b", name: "lint", state: "failed" }];
  assert.equal(preview("subagents", "task_status", {}, mixed), "✗ failed · lint · deploy running · 3 completed");
  assert.equal(preview("subagents", "task_status", {}, mixed, 24), "✗ failed · 1 running +3");
  const send = { action: "send", message: "private", to: "123", attachments: [{}] };
  const delivery = { recipientLabel: "reader", delivered: true };
  assert.equal(preview("intercom", "intercom", send, delivery), "▸ Sent · 1 attachment · reader");
  assert.equal(
    preview("intercom", "intercom", send, { recipientLabel: "reader" }, 80, "Message cancelled by user"),
    "▸ Cancelled · 1 attachment · reader",
  );
  for (const unknown of [{ delivery: "unknown" }, { outcomeKnown: false }]) {
    assert.equal(
      preview("intercom", "intercom", send, { ...delivery, delivered: false, ...unknown }),
      "⚠ Delivery uncertain · 1 attachment · reader",
    );
  }
  assert.equal(
    preview("intercom", "intercom", send, { recipientLabel: "reader" }),
    "▸ intercom send · 1 attachment · reader",
  );
  assert.match(preview("intercom", "intercom", send, { delivered: false }, 16), /^✗ Failed/);
  assert.match(
    preview("intercom", "contact_supervisor", { reason: "need_decision" }, {}),
    /Supervisor · need_decision/,
  );
  assert.equal(
    preview("web", "web_search", { query: "one\ntwo" }, { count: 2, provider: "exa", cached: true }),
    "▸ 2 results · exa · cached · one two",
  );
  assert.equal(
    preview("web", "web_fetch", {}, { title: "Docs", returnedChars: 25, totalChars: 250 }),
    "▸ Excerpt 25/250 · Docs",
  );
  assert.equal(
    preview("web", "web_fetch", { query: "jitter" }, { title: "Docs", matched: false, cached: true }),
    "⚠ No match · showing page start · Docs · cached",
  );
});

test("unrelated tools and self-framed renderers retain ownership", () => {
  let resolve;
  toolPreview({
    on() {},
    getAllTools: () => [],
    registerToolRenderer(renderer) {
      resolve = renderer;
    },
  });
  const base = { renderCall() {}, renderResult() {} };
  for (const name of ["grep", "find", "ls", "powershell", "task", "intercom", "web_fetch", "other"])
    assert.equal(
      resolve(name, () => base),
      base,
    );
  const custom = { ...base, renderShell: "self" };
  for (const name of ["codemode", "read", "write", "edit", "bash"])
    assert.equal(
      resolve(name, () => custom),
      custom,
    );
  assert.equal(
    resolve("codemode", () => undefined),
    undefined,
  );
});
