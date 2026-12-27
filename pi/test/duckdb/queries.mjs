import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { test } from "node:test";
import { sandbox, until } from "../subagents/support/pi.mjs";

const extensions = [resolve(import.meta.dirname, "../../extensions/duckdb/index.ts")];

test("DuckDB preserves exact values, bounds streamed results and recovers after errors", async (t) => {
  const pi = await sandbox(t, { extensions, subagents: false });
  let next = pi.start;
  async function sql(query, options = {}, error) {
    next.call("duckdb", { query, ...options });
    next = await pi.tool();
    if (error) return assert.match(next.input, error);
    return JSON.parse(next.input);
  }
  const exact = await sql("select 9007199254740993 as id, 4.300::decimal(10,3) as id, ';' as txt;");
  assert.deepEqual(
    exact.columns.map((c) => c.name),
    ["id", "id", "txt"],
  );
  assert.deepEqual(exact.rows, [["9007199254740993", "4.300", ";"]]);
  assert.equal((await sql("from range(100)")).truncated, false);
  const limited = await sql("from range(10000000)", { maxRows: 2 });
  assert.deepEqual(limited.rows, [["0"], ["1"]]);
  assert.equal(limited.truncated, true);
  const oversized = await sql("select repeat('界', 12000) as text");
  assert.equal(oversized.truncated, true);
  assert.deepEqual(oversized.rows, []);
  await sql("create temp table forbidden(i int); select 1", {}, /one SQL statement/);
  await sql("from forbidden", {}, /does not exist/);
  await sql("select sum(i) from range(1000000000000) r(i)", { timeoutMs: 30 }, /timed out/);
  await sql("attach 'analytics.db' as analytics");
  await sql("create table analytics.events as select 42 as n");
  await sql("copy analytics.events to 'events.parquet' (format parquet)");
  assert.deepEqual((await sql("from 'events.parquet'")).rows, [[42]]);
  // A FIFO with no writer stalls native I/O like a hanging remote read, without httpfs or network access.
  execFileSync("mkfifo", ["stalled.csv"], { cwd: pi.dir });
  await sql("from read_csv('stalled.csv')", { timeoutMs: 300 }, /timed out.*Temporary tables were lost/);
  assert.deepEqual((await sql("from 'events.parquet'")).rows, [[42]]);
  await sql("create temp table snapshot as select 3 as n");
  next.say("Ready for reload");
  const tm = (...args) => pi.tm("parent", ...args);
  const pane = () => tm("capture-pane", "-p", "-S", "-");
  await until("reply", () => pane().includes("Ready for reload"));
  tm("send-keys", "/reload", "Enter");
  await until("reload", () => /Reloaded/.test(pane()));
  tm("send-keys", "Check snapshot", "Enter");
  next = await pi.input("Check snapshot");
  await sql("from snapshot", {}, /does not exist/);
  assert.deepEqual((await sql("select 1 where false")).rows, []);
  next.say("Complete");
});
