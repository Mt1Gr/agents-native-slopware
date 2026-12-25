import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { DuckDBConnection, DuckDBResult, Json } from "@duckdb/node-api"
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { Type } from "typebox"

const maxBytes = 32 * 1024
const parameters = Type.Object({
  query: Type.String({ minLength: 1, description: "One DuckDB SQL statement." }),
  maxRows: Type.Optional(Type.Integer({ minimum: 1, maximum: 1000, description: "Default 100. Results also stop at 32 KiB." })),
  timeoutMs: Type.Optional(Type.Integer({ minimum: 1, maximum: 2147483647, description: "Query deadline in milliseconds, default 60000." })),
})
const outputSchema = Type.Object({
  columns: Type.Array(Type.Object({ name: Type.String(), type: Type.String() })),
  rows: Type.Array(Type.Array(Type.Unknown())),
  truncated: Type.Boolean(),
})

async function readRows(result: DuckDBResult, limit: number, signal: AbortSignal) {
  const { JsonDuckDBValueConverter } = await import("@duckdb/node-api")
  const columns = result.columnNames().map((name, i) => ({ name, type: result.columnType(i).toString() }))
  const rows: Json[][] = []
  const data = { columns, rows, truncated: false }
  let bytes = Buffer.byteLength(JSON.stringify(data))
  if (bytes > maxBytes) throw new Error("Column metadata exceeds 32 KiB. Select fewer columns or use shorter aliases.")
  for (;;) {
    signal.throwIfAborted()
    const chunk = await result.fetchChunk()
    if (!chunk || !chunk.rowCount) return data
    for (let i = 0; i < chunk.rowCount; i++) {
      if (rows.length === limit) return { ...data, truncated: true }
      const row = chunk.convertRowValues(i, JsonDuckDBValueConverter)
      bytes += Buffer.byteLength(JSON.stringify(row)) + (rows.length ? 1 : 0)
      if (bytes > maxBytes) return { ...data, truncated: true }
      rows.push(row)
    }
  }
}

async function run(connection: DuckDBConnection, sql: string, limit: number, signal: AbortSignal) {
  const interrupt = () => connection.interrupt()
  signal.throwIfAborted()
  signal.addEventListener("abort", interrupt, { once: true })
  try {
    const statements = await connection.extractStatements(sql)
    if (statements.count !== 1) throw new Error("Run one SQL statement per duckdb call.")
    signal.throwIfAborted()
    const statement = await statements.prepare(0)
    try {
      signal.throwIfAborted()
      const result = await statement.stream()
      try {
        return await readRows(result, limit, signal)
      } finally {
        // A partially consumed stream blocks all subsequent statements in DuckDB 2.
        result.closeSync()
      }
    } finally {
      statement.destroySync()
    }
  } finally {
    signal.removeEventListener("abort", interrupt)
  }
}

async function open(cwd: string) {
  const { DuckDBInstance } = await import("@duckdb/node-api").catch(error => {
    throw new Error(`DuckDB binding unavailable on ${process.platform}/${process.arch}. Reinstall the Pi bundle with npm optional dependencies enabled. ${error.message}`)
  })
  const dir = await mkdtemp(join(tmpdir(), "pi-duckdb-"))
  try {
    const db = await DuckDBInstance.create(":memory:", {
      file_search_path: cwd, temp_directory: dir, max_temp_directory_size: "4GB", memory_limit: "1GB", threads: "4",
    })
    try {
      return { connection: await db.connect(), dir }
    } catch (error) {
      db.closeSync()
      throw error
    }
  } catch (error) {
    await rm(dir, { recursive: true, force: true })
    throw error
  }
}

export default function duckdb(pi: ExtensionAPI) {
  let session: Awaited<ReturnType<typeof open>> | undefined
  let shutdown = new AbortController()
  let pending = Promise.resolve()

  pi.on("session_shutdown", async () => {
    shutdown.abort()
    await pending
    shutdown = new AbortController()
    if (!session) return
    const { connection, dir } = session
    session = undefined
    try {
      connection.closeSync()
      connection.instance.closeSync()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  pi.registerTool({
    name: "duckdb",
    label: "DuckDB",
    description: "Run one SQL statement over CSV, JSONL, Parquet or remote data. Temporary tables persist until session change or reload. Can write files and load extensions. Aggregate before returning rows. BIGINT and DECIMAL are strings.",
    parameters, outputSchema,
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    executionMode: "sequential",
    async execute(_id, { query, maxRows = 100, timeoutMs = 60000 }, signal, _update, ctx) {
      // Codemode can issue concurrent calls even when model tool calls are sequential.
      const stop = shutdown.signal
      const task = pending.then(async () => {
        if (!pi.getActiveTools().includes("bash")) throw new Error("DuckDB requires Bash to be enabled.")
        stop.throwIfAborted()
        signal?.throwIfAborted()
        session ??= await open(ctx.cwd)
        const deadline = new AbortController()
        const timer = setTimeout(() => deadline.abort(new Error(`DuckDB query timed out after ${timeoutMs} ms.`)), timeoutMs)
        const abort = AbortSignal.any([stop, deadline.signal, ...(signal ? [signal] : [])])
        try {
          return await run(session.connection, query, maxRows, abort)
        } catch (error) {
          abort.throwIfAborted()
          throw error
        } finally {
          clearTimeout(timer)
        }
      })
      pending = task.then(() => {}, () => {})
      try {
        const data = await task
        return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data, details: {} }
      } catch (error) {
        const message = (error instanceof Error ? error.message : String(error)).slice(0, 2000)
        return { isError: true, content: [{ type: "text", text: message }], structuredContent: { error: message }, details: {} }
      }
    },
  })
}
