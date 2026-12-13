import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { sandbox } from "../subagents/support/pi.mjs";

test("Pi routes Python through uv in codemode and blocks pip", async t => {
  const pi = await sandbox(t, {extensions: [resolve(import.meta.dirname, "../../extensions/uv/index.ts")]});
  writeFileSync(join(pi.dir, "uv"), '#!/bin/sh\nprintf "<%s>" "$@"\n', {mode: 0o755});
  const command = `export PATH="$PWD:$PATH"; python3 -c 'print(1)' 'pip' 'two words'`;
  pi.start.call("codemode", {code: `return await tools.bash({command:${JSON.stringify(command)}})`});
  const result = await pi.tool();
  assert.match(result.input, /<run><python><-c><print\(1\)><pip><two words>/);
  result.call("bash", {command: "python -m pip --version"});
  const blocked = await pi.tool();
  assert.match(blocked.input, /Use uv add/);
  blocked.say("Finished.");
});
