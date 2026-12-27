import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import defaults from "./keybindings.json" with { type: "json" };
import { parseKey } from "@earendil-works/pi-roam/v1";
import { mergeKeybindings } from "./keybindings.mjs";

const command = "pi.providers.change-model";

function fixture(t, manifest = { [command]: { add: ["ctrl+l"] } }) {
  const dir = mkdtempSync(join(tmpdir(), "roam keys-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const script = join(dir, "install-keybindings.mjs");
  for (const name of ["install-keybindings.mjs", "keybindings.mjs"])
    copyFileSync(new URL(name, import.meta.url), join(dir, name));
  writeFileSync(join(dir, "keybindings.json"), JSON.stringify(manifest));
  const config = join(dir, "server");
  mkdirSync(config);
  const file = join(config, "keybindings.json");
  writeFileSync(
    join(dir, "pi-roam"),
    `#!/bin/sh
case "$*" in
  'paths --json') printf '{"config":"%s"}' "$DIR" ;;
  'config --json') printf '{"files":[{"name":"keybindings.json","layers":[{"layer":"admin","state":"%s"}],"problems":[]}]}' "$POLICY" ;;
  'config check') echo checked >> "$DIR/checks" ;;
  *) exit 1 ;;
esac\n`,
    { mode: 0o700 },
  );
  return {
    file,
    setDefaults(value) {
      writeFileSync(join(dir, "keybindings.json"), JSON.stringify(value));
    },
    checks: join(config, "checks"),
    run(policy = "absent") {
      return execFileSync("node", [script], {
        env: { ...process.env, DIR: config, POLICY: policy, PATH: `${dir}:${process.env.PATH}` },
        encoding: "utf8",
        stdio: "pipe",
      });
    },
  };
}

test("creates the Pi default once and checks the change", (t) => {
  const { file, checks, run } = fixture(t);
  run();
  run();
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { [command]: { add: ["ctrl+l"] } });
  assert.equal(readFileSync(checks, "utf8"), "checked\n");
});

test("preserves unrelated bindings and existing model picker edits", (t) => {
  const { file, run } = fixture(t);
  const other = { add: [{ key: "alt+x", args: { x: 1 } }] };
  writeFileSync(file, JSON.stringify({ other, [command]: { add: ["alt+m"], remove: ["ctrl+m"] } }));
  run();
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), {
    other,
    [command]: { add: ["alt+m", "ctrl+l"], remove: ["ctrl+m"] },
  });
});

test("leaves policy, conflicts, explicit removals and JSONC alone", (t) => {
  const { file, checks, run } = fixture(t);
  run("read");
  assert.ok(!existsSync(file));
  for (const original of [
    '{"other":{"add":[{"key":"Ctrl+L"}]}}',
    '{"other":{"add":["mod+l a"]}}',
    '{"pi.providers.change-model":{"remove":["ctrl+l"]}}',
    "{/* keep */}",
    "{",
  ]) {
    writeFileSync(file, original);
    run();
    assert.equal(readFileSync(file, "utf8"), original);
  }
  assert.ok(!existsSync(checks));
});

test("all shipped defaults parse with the pinned Roam SDK and install once", (t) => {
  const { run, file } = fixture(t, defaults);
  let count = 0;
  for (const [id, change] of Object.entries(defaults)) {
    if (id === "$schema") continue;
    for (const entry of [...change.add, ...(change.remove ?? [])]) {
      const key = entry.key ?? entry;
      assert.equal(parseKey(key).kind, "key", `${id}: ${key}`);
      count++;
    }
  }
  assert.ok(count > 0);
  assert.ok(run().includes(`${count} added, 0 unchanged, 0 skipped`));
  assert.ok(run().includes(`0 added, ${count} unchanged, 0 skipped`));
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), defaults);
});

test("completes a partial toggle but respects removals and unrelated chord prefixes", () => {
  const current = {
    "pi.coding.hide-sidebar": { add: ["ctrl+b"] },
    other: { add: ["ctrl+g"] },
  };
  const { bindings } = mergeKeybindings(current, defaults);
  assert.deepEqual(bindings["pi.coding.show-sidebar"], { add: ["ctrl+b"] });
  assert.equal(bindings["pi.coding.pin-session"], undefined);
  assert.equal(bindings["pi.coding.unpin-session"], undefined);
  current["pi.coding.show-sidebar"] = { remove: ["ctrl+b"] };
  assert.deepEqual(mergeKeybindings(current, defaults).bindings["pi.coding.show-sidebar"], { remove: ["ctrl+b"] });
});

test("manifest alone controls multiple commands, arguments, chords and partial skips", (t) => {
  const arg = { key: "shift+alt+p", args: { panel: "left" } };
  const { run, file, checks } = fixture(t, {
    first: { add: ["ctrl+x", "ctrl+y", "ctrl+k b", arg] },
    second: { add: ["ctrl+k a", "ctrl+shift+l", "alt+y", "alt+z"] },
  });
  const current = {
    first: { remove: ["ctrl+x"] },
    other: { add: ["mod+[KeyY]", "SHIFT+CTRL+L", "alt+y t"] },
    second: { add: ["alt+z"] },
  };
  writeFileSync(file, JSON.stringify(current));
  assert.match(run(), /3 added, 1 unchanged, 4 skipped/);
  const content = readFileSync(file, "utf8");
  assert.deepEqual(JSON.parse(content), {
    ...current,
    first: { ...current.first, add: ["ctrl+k b", arg] },
    second: { add: ["alt+z", "ctrl+k a"] },
  });
  assert.match(run(), /0 added, 4 unchanged, 4 skipped/);
  assert.equal(readFileSync(file, "utf8"), content);
  assert.equal(readFileSync(checks, "utf8"), "checked\n");
});

test("rejects ambiguous or malformed defaults before writing any changes", (t) => {
  for (const entry of ["mod+[KeyL] a", "ctrl+l", "ctrl+ctrl+x", "ctrl+oops", "a b c", null, { key: "a", extra: 1 }]) {
    const { run, file, checks } = fixture(t, { first: { add: ["ctrl+l"] }, second: { add: [entry] } });
    run();
    assert.ok(!existsSync(file));
    assert.ok(!existsSync(checks));
  }
});

test("never replaces arguments or exceeds the Roam per-command limit", () => {
  const current = { one: { add: [{ key: "alt+x", args: { a: 1 } }] }, full: { add: Array(50).fill("ctrl+p") } };
  const merged = mergeKeybindings(current, {
    one: { add: [{ key: "alt+x", args: { a: 2 } }] },
    full: { add: ["ctrl+b"] },
  });
  assert.equal(merged.skipped.length, 2);
  assert.deepEqual(merged.bindings, current);
});

test("mod overlaps Control or Command only on the same platform across both steps", () => {
  const current = { existing: { add: ["super+l", "ctrl+g super+p", "ctrl+k ctrl+s"] } };
  const result = mergeKeybindings(current, { next: { add: ["mod+l", "mod+g mod+p", "mod+k mod+s"] } });
  assert.deepEqual(result.bindings.next.add, ["mod+g mod+p"]);
  assert.equal(result.skipped.length, 2);
});

test("updates stock shortcuts, including command reassignment and deletion-only releases", (t) => {
  const { file, run, setDefaults } = fixture(t, defaults);
  writeFileSync(file, JSON.stringify(defaults));
  run();
  const next = { other: { add: ["ctrl+alt+down"] }, [command]: { add: ["ctrl+j"] } };
  setDefaults(next);
  run();
  assert.deepEqual(JSON.parse(readFileSync(file)), next);
  setDefaults({});
  run();
  assert.deepEqual(JSON.parse(readFileSync(file)), {});
  assert.match(run(), /0 retired/);
});

test("sync preserves local entries, changed arguments and opt-outs across releases", (t) => {
  const { file, run, setDefaults } = fixture(t, {
    first: { add: ["ctrl+a", "ctrl+b", { key: "ctrl+c", args: 1 }] },
  });
  writeFileSync(file, JSON.stringify({ first: { add: ["ctrl+a"], remove: ["ctrl+d"] } }));
  run();
  const current = JSON.parse(readFileSync(file));
  current.first.add[2].args = 2;
  writeFileSync(file, JSON.stringify(current));
  setDefaults({ first: { add: ["ctrl+d", "ctrl+e"] } });
  run();
  assert.deepEqual(JSON.parse(readFileSync(file)), {
    first: { add: ["ctrl+a", { key: "ctrl+c", args: 2 }, "ctrl+e"], remove: ["ctrl+d"] },
  });
});

const queue = "pi.transcript.queue";
const other = "pi.transcript.send-other";
const start = "pi.coding.new-session";
const swap = {
  [queue]: { add: ["ctrl+enter"], remove: ["alt+enter"] },
  [other]: { add: ["alt+shift+enter"], remove: ["mod+enter"] },
  [start]: { add: ["alt+enter"] },
};

test("ships the complete composer swap without changing Enter", () => {
  assert.equal(defaults["pi.transcript.send"], undefined);
  for (const id of [queue, other, start]) assert.deepEqual(defaults[id], swap[id]);
});

test("moves the previous bundle's Alt+Enter from Send other to New session", (t) => {
  const { file, run, setDefaults } = fixture(t, {
    [queue]: swap[queue],
    [other]: { add: ["alt+enter"], remove: ["mod+enter"] },
  });
  run();
  setDefaults(swap);
  run();
  assert.deepEqual(JSON.parse(readFileSync(file)), swap);
});

test("skips the entire swap on conflicts, opt-outs or full removal lists", () => {
  for (const current of [
    { custom: { add: ["mod+enter"] } },
    { custom: { add: ["alt+enter b"] } },
    { [start]: { remove: ["alt+enter"] } },
    { [queue]: { remove: ["ctrl+enter"] } },
    { [other]: { add: ["super+enter"] } },
    { [other]: { remove: Array(50).fill("ctrl+j") } },
  ]) {
    const result = mergeKeybindings(current, swap);
    assert.deepEqual(result.bindings, current);
    assert.equal(result.skipped.length, 3);
  }
});

test("updates retire only owned parts of a swap when a local conflict appears", (t) => {
  const { file, run } = fixture(t, swap);
  const local = { [queue]: { add: ["ctrl+j"], remove: ["alt+enter"] } };
  writeFileSync(file, JSON.stringify(local));
  run();
  const installed = JSON.parse(readFileSync(file));
  assert.deepEqual(installed[other], swap[other]);
  installed.custom = { add: ["alt+enter"] };
  writeFileSync(file, JSON.stringify(installed));
  run();
  run();
  assert.deepEqual(JSON.parse(readFileSync(file)), { ...local, custom: installed.custom });
});
