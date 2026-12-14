import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { sandbox, until } from "../subagents/support/pi.mjs";

test("the picker moves skill completion out of / and submits native Pi skills", async t => {
  const pi = await sandbox(t, {
    extensions: [resolve(import.meta.dirname, "../../extensions/skill-picker/index.ts")],
    settings: { skills: [resolve(import.meta.dirname, "../../skills")] },
  });
  const pane = () => pi.tm("parent", "capture-pane", "-p");
  const keys = (...keys) => pi.tm("parent", "send-keys", ...keys);
  const request = () => pi.next("model request", () => true);
  assert.match(pi.start.messages[0].content, /<name>github<\/name>/);
  pi.start.say("Ready.");
  await until("ready", () => pane().includes("Ready."));

  keys("/tasks");
  await until("extension command", () => pane().includes("→ tasks"));
  keys("C-u", "/github");
  await until("slash filter", () => pane().includes("/github") && !pane().includes("→"));
  keys("C-u", "$");
  await until("all skills", () => /\$commit.*\$github.*\$mise.*\$uv/s.test(pane()));
  keys("gh");
  await until("fuzzy match", () => pane().includes("→ $github"));
  keys("Tab", "check CI", "Enter");
  const picked = await request();
  assert.match(picked.input, /^<skill name="github" .*<\/skill>\n\ncheck CI$/s);
  picked.say("Picked.");
  await until("picked", () => pane().includes("Picked."));
  keys("/skill:github check CI", "Enter");
  const native = await request();
  assert.equal(picked.input, native.input);
  native.say("Native.");
  await until("native", () => pane().includes("Native."));

  keys("check CI with $github");
  await until("inline menu", () => pane().includes("→ $github"));
  keys(" ");
  await until("space closes suggestions", () => !pane().includes("→"));
  keys("Enter");
  const inline = await request();
  assert.equal(inline.input, native.input + " with github");
  inline.say("Inline.");
  await until("inline", () => pane().includes("Inline."));

  const conflict = "$github check CI then $commit";
  keys(conflict + " ", "Enter");
  await until("conflicting draft", () => pane().includes("Choose one skill") && pane().includes(conflict));
  const literal = "show $HOME $5 $unknown $github-extra \\$github `$commit`";
  keys("C-u", literal, "Enter");
  const plain = await request();
  assert.equal(plain.input, literal);
  plain.say("Literal.");
  await until("literal", () => pane().includes("Literal."));

  const dir = join(pi.dir, "skills", "manual-only");
  mkdirSync(dir, {recursive: true});
  writeFileSync(join(dir, "SKILL.md"), "---\nname: manual-only\ndescription: Test skill\ndisable-model-invocation: true\n---\nExplicit only.");
  keys("/reload", "Enter");
  await until("reload", () => pane().includes("Reloaded"));
  keys("$man");
  await until("new skill", () => pane().includes("→ $manual-only"));
  keys("Enter");
  await until("insert without submitting", () => pane().includes("$manual-only") && !pane().includes("→"));
  keys("run", "Enter");
  const manual = await request();
  assert.doesNotMatch(manual.messages[0].content, /manual-only/);
  assert.match(manual.input, /^<skill name="manual-only" .*Explicit only\.\n<\/skill>\n\nrun$/s);
  manual.say("Done.");
});
