import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

function flags(value) {
  if (typeof value?.schedule !== "boolean" || typeof value?.background !== "boolean") {
    throw new Error("Invalid automation capabilities");
  }
  return { schedule: value.schedule, background: value.background };
}

export function readCapabilities(dir) {
  try {
    return flags(JSON.parse(readFileSync(join(dir, "capabilities.json"), "utf8")));
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}

export function writeCapabilities(dir, value) {
  const contents = JSON.stringify(flags(value)) + "\n";
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, "capabilities.json");
  const temp = `${path}.${randomUUID()}`;
  try {
    writeFileSync(temp, contents, { mode: 0o600, flag: "wx" });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}
