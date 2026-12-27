import { fork } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Json } from "@duckdb/node-api";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const parameters = Type.Object({
  query: Type.String({ minLength: 1, description: "One DuckDB SQL statement." }),
  maxRows: Type.Optional(
    Type.Integer({ minimum: 1, maximum: 1000, description: "Default 100. Results also stop at 32 KiB." }),
  ),
  timeoutMs: Type.Optional(
    Type.Integer({
      minimum: 1,
      maximum: 2147483647,
      description: "Deadline including queue time in milliseconds, default 60000.",
    }),
  ),
});
const outputSchema = Type.Object({
  columns: Type.Array(Type.Object({ name: Type.String(), type: Type.String() })),
  rows: Type.Array(Type.Array(Type.Unknown())),
  truncated: Type.Boolean(),
});
type Result = { columns: { name: string; type: string }[]; rows: Json[][]; truncated: boolean } | { error: string };

// DuckDB resolves writes and some reads against the process cwd, not file_search_path.
function open(cwd: string) {
  const dir = mkdtempSync(join(tmpdir(), "pi-duckdb-"));
  const execPath = /^node(?:\.exe)?$/i.test(basename(process.execPath)) ? process.execPath : "node";
  const child = fork(fileURLToPath(new URL("./worker.mjs", import.meta.url)), [dir], {
    cwd,
    execPath,
    execArgv: [],
    serialization: "json",
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  // Standalone Pi's IPC channel has no unref method.
  child.channel?.unref?.();
  let rejectQuery: ((error: Error) => void) | undefined;
  const closed = new Promise<void>((resolve) => {
    function finish() {
      rejectQuery?.(new Error("DuckDB worker exited. Temporary tables were lost."));
      resolve();
    }
    child.once("exit", finish);
    child.on("error", (error) => {
      rejectQuery?.(
        new Error(`Cannot run DuckDB worker. Check Node.js on PATH and the project directory. ${error.message}`),
      );
      if (!child.pid) finish();
    });
  }).then(() => rmSync(dir, { recursive: true, force: true }));

  async function run(query: string, maxRows: number, expires: number, signal: AbortSignal) {
    child.ref();
    let kill: ReturnType<typeof setTimeout> | undefined;
    const interrupt = () => {
      if (child.connected) child.send({ interrupt: true });
      // Native network calls may ignore DuckDB's cooperative interrupt.
      kill = setTimeout(() => child.kill("SIGKILL"), 150);
    };
    signal.addEventListener("abort", interrupt, { once: true });
    try {
      const result = await new Promise<Result>((resolve, reject) => {
        rejectQuery = reject;
        child.once("message", resolve);
        child.send({ query, maxRows, expires });
      });
      signal.throwIfAborted();
      return result;
    } catch (error) {
      if (signal.aborted && child.killed)
        throw new Error(`${signal.reason.message ?? signal.reason} DuckDB had to restart. Temporary tables were lost.`);
      throw error;
    } finally {
      rejectQuery = undefined;
      clearTimeout(kill);
      signal.removeEventListener("abort", interrupt);
      // SDK hosts can dispose a session without emitting session_shutdown.
      child.unref();
    }
  }

  async function close() {
    if (child.connected) child.disconnect();
    const timer = setTimeout(() => child.kill("SIGKILL"), 1000);
    await closed;
    clearTimeout(timer);
  }
  return { child, run, close };
}

export default function duckdb(pi: ExtensionAPI) {
  let session: ReturnType<typeof open> | undefined;
  let shutdown = new AbortController();
  let pending = Promise.resolve();

  pi.on("session_shutdown", async () => {
    shutdown.abort();
    await pending;
    await session?.close();
    session = undefined;
    shutdown = new AbortController();
  });

  pi.registerTool({
    name: "duckdb",
    label: "DuckDB",
    description:
      "Run one SQL statement over CSV, JSONL, Parquet or remote data. Temporary tables persist until session change or reload. Can write files and load extensions. Aggregate before returning rows. BIGINT and DECIMAL are strings.",
    parameters,
    outputSchema,
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    executionMode: "sequential",
    async execute(_id, { query, maxRows = 100, timeoutMs = 60000 }, signal, _update, ctx) {
      const expires = Date.now() + timeoutMs;
      const deadline = new AbortController();
      const timeout = new Error(`DuckDB query timed out after ${timeoutMs} ms.`);
      const timer = setTimeout(() => deadline.abort(timeout), timeoutMs);
      const abort = AbortSignal.any([shutdown.signal, deadline.signal, ...(signal ? [signal] : [])]);
      try {
        // A cancelled waiter must settle immediately without releasing the active query's slot.
        abort.throwIfAborted();
        const data = await new Promise<Result>((resolve, reject) => {
          const cancel = () => reject(abort.reason);
          abort.addEventListener("abort", cancel, { once: true });
          pending = pending
            .then(() => {
              abort.removeEventListener("abort", cancel);
              abort.throwIfAborted();
              if (Date.now() >= expires) throw timeout;
              if (!pi.getActiveTools().includes("bash")) throw new Error("DuckDB requires Bash to be enabled.");
              if (!session?.child.connected) session = open(ctx.cwd);
              return session.run(query, maxRows, expires, abort);
            })
            .then(resolve, reject);
        });
        if ("error" in data) throw new Error(data.error);
        return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data, details: {} };
      } catch (error) {
        const message = (error instanceof Error ? error.message : String(error)).slice(0, 2000);
        return {
          isError: true,
          content: [{ type: "text", text: message }],
          structuredContent: { error: message },
          details: {},
        };
      } finally {
        clearTimeout(timer);
      }
    },
  });
}
