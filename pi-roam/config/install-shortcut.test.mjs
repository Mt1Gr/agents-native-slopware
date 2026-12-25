import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./install-shortcut.mjs", import.meta.url));
const command = "pi.providers.change-model";

function fixture(t) {
	const dir = mkdtempSync(join(tmpdir(), "roam keys-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const file = join(dir, "keybindings.json");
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
		checks: join(dir, "checks"),
		run(policy = "absent") {
			execFileSync("node", [script], {
				env: { ...process.env, DIR: dir, POLICY: policy, PATH: `${dir}:${process.env.PATH}` },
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
