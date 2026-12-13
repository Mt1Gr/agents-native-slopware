import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { inventory, pending } from "../../extensions/subagents/runtime/runs.mjs";
import { save, finish } from "../../extensions/subagents/runtime/store.mjs";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "supervision-"));
  t.after(() => rmSync(root, {recursive:true,force:true}));
  const id = randomUUID();
  const dir = join(root,id);
  mkdirSync(dir);
  save(dir,"job",{id, session:id, started:0});
  return {dir, inspect: now => inventory(root,new Set([id]),now)};
}

test("a responsive but stalled child wakes the parent without being killed", t => {
  const {dir,inspect} = fixture(t);
  save(dir,"pulse",{heartbeat:200000,progress:1000,tool:"bash"});
  const stalled = inspect(200000);
  const [notice] = pending(stalled,[]);
  assert.equal(notice.item.state,"running");
  assert.match(notice.item.attention,/progress/);
  const message = {type:"custom_message",customType:"pi-tasks",details:{keys:[notice.key]}};
  assert.deepEqual(pending(stalled,[message]),[notice]);
  assert.deepEqual(pending(stalled,[message,{type:"message",message:{role:"assistant"}}]),[]);
  assert.deepEqual(pending(stalled,[]),[]);
  assert.match(inspect(240000)[0].attention,/heartbeat/);
  finish(dir,"completed","done");
  assert.equal(pending(inspect(250000),[])[0].item.text,"done");
});

test("late child shutdown does not overwrite success", t => {
  const {dir,inspect} = fixture(t);
  assert.equal(finish(dir,"completed","first"),true);
  assert.equal(finish(dir,"interrupted","late"),false);
  assert.equal(inspect(1000)[0].result.text,"first");
});
