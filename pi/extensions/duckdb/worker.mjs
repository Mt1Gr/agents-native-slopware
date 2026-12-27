import { rmSync } from "node:fs";

const maxBytes = 32 * 1024;
let connection, interrupted;

async function open() {
  const { DuckDBInstance } = await import("@duckdb/node-api").catch((error) => {
    throw new Error(
      `DuckDB binding unavailable on ${process.platform}/${process.arch}. Reinstall the Pi bundle with npm optional dependencies enabled. ${error.message}`,
    );
  });
  const db = await DuckDBInstance.create(":memory:", {
    temp_directory: process.argv[2],
    max_temp_directory_size: "4GB",
    memory_limit: "1GB",
    threads: "4",
  });
  try {
    return await db.connect();
  } catch (error) {
    db.closeSync();
    throw error;
  }
}

async function readRows(result, limit) {
  const { JsonDuckDBValueConverter } = await import("@duckdb/node-api");
  const columns = result.columnNames().map((name, i) => ({ name, type: result.columnType(i).toString() }));
  const rows = [];
  const data = { columns, rows, truncated: false };
  let bytes = Buffer.byteLength(JSON.stringify(data));
  if (bytes > maxBytes) throw new Error("Column metadata exceeds 32 KiB. Select fewer columns or use shorter aliases.");
  for (;;) {
    if (interrupted) throw new Error("Query interrupted");
    const chunk = await result.fetchChunk();
    if (!chunk || !chunk.rowCount) return data;
    for (let i = 0; i < chunk.rowCount; i++) {
      if (rows.length === limit) return { ...data, truncated: true };
      const row = chunk.convertRowValues(i, JsonDuckDBValueConverter);
      bytes += Buffer.byteLength(JSON.stringify(row)) + (rows.length ? 1 : 0);
      if (bytes > maxBytes) return { ...data, truncated: true };
      rows.push(row);
    }
  }
}

async function run({ query, maxRows, expires }) {
  interrupted = false;
  connection ??= await open();
  const statements = await connection.extractStatements(query);
  if (statements.count !== 1) throw new Error("Run one SQL statement per duckdb call.");
  if (interrupted || Date.now() >= expires) throw new Error("DuckDB query timed out before preparation.");
  const statement = await statements.prepare(0);
  try {
    if (interrupted || Date.now() >= expires) throw new Error("DuckDB query timed out before execution.");
    const result = await statement.stream();
    try {
      return await readRows(result, maxRows);
    } finally {
      // A partially consumed stream blocks all subsequent statements in DuckDB 2.
      result.closeSync();
    }
  } finally {
    statement.destroySync();
  }
}

process.on("message", async (request) => {
  if (request.interrupt) {
    interrupted = true;
    connection?.interrupt();
    return;
  }
  try {
    process.send(await run(request));
  } catch (error) {
    process.send({ error: String(error.message ?? error).slice(0, 2000) });
  }
});

process.on("disconnect", () => {
  connection?.closeSync();
  connection?.instance.closeSync();
  rmSync(process.argv[2], { recursive: true, force: true });
});
