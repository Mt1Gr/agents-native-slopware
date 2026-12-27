import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import duckdb from "../../extensions/duckdb/index.ts";

async function setup(t) {
  const cwd = await mkdtemp(join(tmpdir(), "pi-duckdb-test-"));
  let tool, shutdown;
  duckdb({
    registerTool(definition) {
      tool = definition;
    },
    on(event, handler) {
      if (event === "session_shutdown") shutdown = handler;
    },
    getActiveTools: () => ["bash", "duckdb"],
  });
  t.after(async () => {
    await shutdown();
    await rm(cwd, { recursive: true, force: true });
  });
  const sql = async (query, options, signal) =>
    (await tool.execute("test", { query, ...options }, signal, undefined, { cwd })).structuredContent;
  return { cwd, sql };
}

test("relative reads and exports use the Pi project even when the host cwd differs", async (t) => {
  const { cwd, sql } = await setup(t);
  const host = process.cwd();
  const other = await mkdtemp(join(tmpdir(), "pi-duckdb-host-"));
  try {
    process.chdir(other);
    await writeFile("data.csv", "source\nhost\n");
    await writeFile(join(cwd, "data.csv"), "source\nproject\n");
    assert.deepEqual((await sql("from 'data.csv'")).rows, [["project"]]);
    await sql("copy (select 42 as n) to 'out.csv' (header)");
    assert.equal((await readFile(join(cwd, "out.csv"), "utf8")).trim(), "n\n42");
    await assert.rejects(readFile("out.csv"), { code: "ENOENT" });
  } finally {
    process.chdir(host);
    await rm(other, { recursive: true, force: true });
  }
});

test("queued deadlines and cancellation settle before the active query and never write", async (t) => {
  const { sql } = await setup(t);
  await sql("create temp table events(id int)");
  const order = [];
  const running = sql("select sum(i) from range(1000000000000) r(i)", { timeoutMs: 700 }).then((result) => {
    order.push("running");
    return result;
  });
  const abort = new AbortController();
  const cancelled = sql("insert into events values (1)", {}, abort.signal);
  const expired = sql("insert into events values (2)", { timeoutMs: 40 });
  setTimeout(() => abort.abort(), 10);
  const results = await Promise.all([cancelled, expired]);
  assert.deepEqual(order, []);
  assert.match(results[0].error, /abort/i);
  assert.match(results[1].error, /timed out/);
  assert.match((await running).error, /timed out/);
  assert.deepEqual((await sql("from events")).rows, []);
});
