// Black-box Pi driver. Nothing here imports Subagents or writes its registry.
// Only the model endpoint is scripted. Each request waits for the test to
// supply a response; a missing tool invocation or wake fails by timeout.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

export async function until(description, check, timeout = 15_000) {
  const end = Date.now() + timeout;
  do {
    const value = await check();
    if (value) return value;
    await sleep(60);
  } while (Date.now() < end);
  assert.fail("Timed out: " + description);
}

function asText(content) {
  return typeof content === "string" ? content : content.map((c) => c.text).join("");
}

export async function sandbox(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), "pi-proof-"));
  const id = randomUUID();
  const env = {
    PATH: process.env.PATH,
    NODE_COMPILE_CACHE: process.env.NODE_COMPILE_CACHE,
    HOME: dir,
    TMPDIR: dir,
    TERM: "xterm-256color",
    LANG: "C.UTF-8",
    PI_OFFLINE: "1",
    TMUX_TMPDIR: dir,
    PI_CODING_AGENT_DIR: dir,
    PI_INTERCOM_SCOPE_ID: id,
    ...options.env,
  };
  const events = [];
  const queue = [];
  function record(event, data) {
    events.push({ time: new Date().toISOString(), event, ...data });
  }
  function tm(socket, ...args) {
    const p = spawnSync("tmux", ["-L", socket, "-f", "/dev/null", ...args], {
      env,
      cwd: dir,
      encoding: "utf8",
      timeout: 3000,
    });
    assert.equal(p.status, 0, p.stderr || String(p.error));
    return p.stdout.trim();
  }

  const server = createServer(async (req, res) => {
    let data = "";
    for await (const chunk of req) data += chunk;
    const { messages, model, tools } = JSON.parse(data);
    const last = messages.at(-1);
    const input = asText(last.content);
    const names = tools?.map((tool) => tool.function?.name) ?? [];
    record("model-request", { model, role: last.role, input: input.slice(0, 2000) });
    function chunk(delta, finish_reason = null) {
      if (!res.headersSent) res.writeHead(200, { "Content-Type": "text/event-stream" });
      const packet = { id: "fixture", model, choices: [{ index: 0, delta, finish_reason }] };
      res.write("data: " + JSON.stringify(packet) + "\n\n");
    }
    function reply(delta, reason) {
      chunk(delta);
      chunk({}, reason);
      res.end("data: [DONE]\n\n");
    }
    queue.push({
      input,
      names,
      model,
      messages,
      role: last.role,
      think(reasoning_content) {
        chunk({ role: "assistant", reasoning_content });
      },
      toolDelta(tool_calls, last = false) {
        if (last) reply({ tool_calls }, "tool_calls");
        else chunk({ role: "assistant", tool_calls });
      },
      stream(content) {
        chunk({ role: "assistant", content });
      },
      say(content) {
        reply({ role: "assistant", content }, "stop");
      },
      fail(status = 400) {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "fixture refused request", type: "invalid_request_error" } }));
      },
      call(name, args) {
        assert.ok(names.includes(name), name + " missing: " + names);
        record("tool-request", { name, args });
        reply(
          {
            role: "assistant",
            tool_calls: [
              {
                index: 0,
                id: "call_" + randomUUID().replaceAll("-", ""),
                type: "function",
                function: { name, arguments: JSON.stringify(args) },
              },
            ],
          },
          "tool_calls",
        );
      },
    });
  });
  t.after(() => {
    if (!t.passed) {
      console.log("Last events:", events.slice(-4));
      for (const socket of ["parent", "pi-tasks"]) {
        try {
          for (const name of tm(socket, "list-sessions", "-F", "#{session_name}").split("\n"))
            console.log(name, tm(socket, "capture-pane", "-p", "-t", name).slice(-600));
        } catch {
          /* server already gone */
        }
      }
    }
    for (const socket of ["parent", "pi-tasks"]) {
      try {
        tm(socket, "kill-server");
      } catch {
        /* server already gone */
      }
    }
    server.closeAllConnections();
    server.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    if (process.env.PI_TASK_EVIDENCE) {
      writeFileSync(
        join(process.env.PI_TASK_EVIDENCE, id + ".json"),
        JSON.stringify({ test: t.name, passed: t.passed, parent: id, events }, null, 2) + "\n",
      );
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  writeFileSync(
    join(dir, "models.json"),
    JSON.stringify({
      providers: {
        fixture: {
          baseUrl: "http://127.0.0.1:" + server.address().port + "/v1",
          api: "openai-completions",
          apiKey: "fixture",
          models: [{ id: "fake" }, { id: "alternate", contextWindow: 64000 }],
        },
      },
    }),
  );
  writeFileSync(
    join(dir, "settings.json"),
    JSON.stringify({
      retry: { enabled: false },
      extensions: options.extensions ?? [],
      ...options.settings,
    }),
  );
  if (options.keybindings) writeFileSync(join(dir, "keybindings.json"), JSON.stringify(options.keybindings));
  options.setup?.(dir);
  function parent(prompt) {
    // Pi checks these asynchronously. Its startup warning can otherwise land
    // between two calls that a transcript test expects to be consecutive.
    tm(
      "parent",
      "new-session",
      "-d",
      "-s",
      "main",
      "-c",
      dir,
      "pi",
      ...(options.subagents === false
        ? []
        : ["-e", resolve(import.meta.dirname, "../../../extensions/subagents/index.ts")]),
      ...(options.freshSession ? [] : ["--session-id", id]),
      "--model",
      "fixture/fake",
      "--tools",
      "+codemode",
      ...(prompt ? [prompt] : []),
      ";",
      "set-option",
      "-sq",
      "extended-keys",
      "on",
      ";",
      "set-option",
      "-sq",
      "extended-keys-format",
      "csi-u",
    );
    record("parent-start", { prompt });
  }
  const prompt = options.prompt ?? "PARENT_TEST_" + id;
  parent(prompt);
  function next(description = "next model turn", match = () => true, timeout) {
    return until(
      description,
      () => {
        const i = queue.findIndex(match);
        if (i !== -1) return queue.splice(i, 1)[0];
      },
      timeout,
    );
  }
  const input = (needle, timeout) => next(needle, (r) => r.input.includes(needle), timeout);
  const tool = () => next("tool response", (r) => r.role === "tool");
  const file = (run, name) => join(dir, "tasks", id, run.id, name + ".json");
  async function wake(run, state, timeout) {
    const q = await next("wake " + state, (r) => r.input.includes("Task updates") && r.input.includes(run.id), timeout);
    const rows = JSON.parse(q.input.slice(q.input.indexOf("[{")));
    const row = rows.find((item) => item.id === run.id);
    assert.equal(row.state, state);
    record("parent-woke", { id: run.id, state, attention: row.attention });
    return { q, row, rows };
  }
  // The only writer of this marker is the parent's actual Pi write tool.
  async function receipt(q, value) {
    const path = "receipt-" + randomUUID();
    q.call("write", { path, content: value });
    const result = await tool();
    assert.equal(readFileSync(join(dir, path), "utf8"), value);
    record("verified-file", { path, value });
    result.say("Parent continued.");
    t.diagnostic("Parent wrote: " + value);
  }
  function signal(run, signal) {
    const pid = Number(tm("pi-tasks", "list-panes", "-t", run.session, "-F", "#{pane_pid}"));
    assert.ok(Number.isInteger(pid) && pid > 1);
    process.kill(pid, signal);
    record("child-signal", { pid, signal, id: run.id });
  }
  return {
    dir,
    id,
    tm,
    queue,
    parent,
    signal,
    input,
    tool,
    next,
    wake,
    receipt,
    record,
    start: await input(prompt, 30_000),
    ack: (run) => until("ack", () => existsSync(file(run, "acked-done"))),
    result: (run) =>
      until("result", () => existsSync(file(run, "result")) && JSON.parse(readFileSync(file(run, "result"), "utf8"))),
    runIds: () => readdirSync(join(dir, "tasks", id)),
  };
}
