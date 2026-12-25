import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { sandbox, until } from "../subagents/support/pi.mjs";

async function picker(t, ...extensions) {
  const pi = await sandbox(t, {
    extensions: [resolve(import.meta.dirname, "../../extensions/skill-picker/index.ts"), ...extensions],
    settings: { skills: [resolve(import.meta.dirname, "../../../skills")] },
    subagents: false,
  });
  const pane = () => pi.tm("parent", "capture-pane", "-p");
  const keys = (...keys) => pi.tm("parent", "send-keys", ...keys);
  const request = () => pi.next("model request", () => true);
  assert.match(pi.start.messages[0].content, /github\/SKILL\.md/);
  pi.start.say("Ready.");
  await until("ready", () => pane().includes("Ready."));
  return { pi, pane, keys, request };
}

test("bare $ ranks accepted picks across sessions without changing fuzzy order", async t => {
  const { pi, pane, keys } = await picker(t);
  keys("$");
  await until("alphabetical menu", () => pane().includes("→ $browsing-web"));
  keys("Down");
  await until("browse commit", () => pane().includes("→ $commit"));
  keys("Escape");
  await until("cancel", () => !pane().includes("$commit"));
  keys("gr");
  await until("filtered pick", () => pane().includes("→ $grilling"));
  keys("Tab", "C-u", "$");
  await until("only the accepted pick moved", () => /→ \$grilling.*\$browsing-web.*\$commit/s.test(pane()));
  keys("g");
  await until("native fuzzy order", () => /→ \$github.*\$grilling/s.test(pane()));
  keys("Enter", "C-u", "$");
  await until("alphabetical tie", () => /→ \$github.*\$grilling.*\$browsing-web/s.test(pane()));
  keys("Down");
  await until("second grilling pick", () => pane().includes("→ $grilling"));
  keys("Enter");
  await until("inserted without sending", () => pane().includes("$grilling") && !pane().includes("$github"));

  pi.tm("parent", "new-window", "-c", pi.dir, "pi", "--no-session", "--model", "fixture/fake");
  await until("new Pi process", () => pane().includes("fixture") || pane().includes("fake"));
  keys("$");
  await until("saved frequency order", () => /→ \$grilling.*\$github.*\$browsing-web.*\$commit/s.test(pane()));
});

test("templates rank separately from same-named skills and expand with arguments", async t => {
  const { pi, pane, keys, request } = await picker(t);
  const dir = join(pi.dir, "prompts");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "github.md"), "---\ndescription: Prepare release\n---\nRelease $1 on $2");
  keys("/reload", "Enter");
  await until("reload", () => pane().includes("Reloaded"));
  keys("/github");
  await until("slash typed", () => pane().includes("/github"));
  assert.doesNotMatch(pane(), /Prepare release/);
  keys("C-u", "$gh");
  await until("both kinds", () => /→ \/github.*\$github/s.test(pane()));
  keys("Tab", "C-u", "$");
  await until("only the template moved", () => /→ \/github.*\$browsing-web.*\$commit.*\$github/s.test(pane()));
  keys("Enter", "v2 Friday", "Enter");
  const picked = await request();
  assert.equal(picked.input, "Release v2 on Friday");
  picked.say("Done.");
});

test("$ hides unusable templates and / preserves colliding commands", async t => {
  const { pi, pane: screen, keys } = await picker(t, resolve(import.meta.dirname, "command.ts"));
  // Ignore the startup inventory, which includes every loaded template.
  const pane = () => screen().split("Ready.").at(-1);
  const dir = join(pi.dir, "prompts");
  mkdirSync(dir, { recursive: true });
  for (const name of ["model", "model notes", "model-card", "skill:inspect", "skill:github", "skill-guide"]) {
    writeFileSync(join(dir, `${name}.md`), `Template for ${name}`);
  }
  keys("/reload", "Enter");
  await until("reload", () => pane().includes("Reloaded"));
  keys("$model");
  await until("model template", () => pane().includes("/model-card"));
  assert.doesNotMatch(pane(), /\/model\s/);
  keys("C-u", "$skill");
  await until("skill template", () => pane().includes("/skill-guide"));
  assert.doesNotMatch(pane(), /\/skill:(inspect|github)/);
  keys("C-u", "/");
  await until("command menu", () => pane().includes("Open settings menu"));
  assert.match(pane(), /Select model/);
  keys("model");
  await until("filtered commands", () => pane().includes("/model") && !pane().includes("Open settings menu"));
  assert.match(pane(), /Select model/);
  assert.doesNotMatch(pane(), /Template for/);
  keys("C-u", "/skill:");
  await until("extension command", () => pane().includes("Inspect the current session"));
  assert.doesNotMatch(pane(), /skill:github/);
  assert.match(pane(), /Extension sharing a skill name/);
  assert.equal(pane().match(/skill:uv/g)?.length, 1);
  keys("ins");
  await until("inspector selected", () => !pane().includes("skill:uv"));
  keys("Enter");
  await until("command invoked", () => pane().includes("Inspector opened"));
});

test("fenced examples stay literal even when a comment contains backticks", async t => {
  const { pi, pane, keys, request } = await picker(t);
  const example = "Example:\n```sh\n# ``` nested\necho $github\n```\n~~~~\n~~~\n$commit\n~~~~";
  pi.tm("parent", "set-buffer", example);
  pi.tm("parent", "paste-buffer", "-p");
  keys("Enter");
  const plain = await request();
  assert.equal(plain.input, example);
  plain.say("Example received.");
  await until("example", () => pane().includes("Example received."));
  pi.tm("parent", "set-buffer", example + "\n$uv run tests");
  pi.tm("parent", "paste-buffer", "-p");
  keys("Enter");
  const mixed = await request();
  assert.ok(mixed.input.includes(example + "\nuv run tests"));
  mixed.say("Done.");
});

test("the picker submits the same instructions as Pi's native skill command", async t => {
  const { pi, pane, keys, request } = await picker(t);
  keys("$");
  await until("first page of skills", () => /\$browsing-web.*\$commit.*\$github.*\$mise/s.test(pane()));
  keys("Up");
  await until("last skill", () => pane().includes("$uv"));
  keys("gh");
  await until("fuzzy match", () => pane().includes("$github") && !pane().includes("$uv"));
  keys("Tab", "check CI", "Enter");
  const picked = await request();
  picked.say("Picked.");
  await until("picked", () => pane().includes("Picked."));
  keys("/skill:github check CI", "Enter");
  const native = await request();
  assert.equal(picked.input, native.input);
  native.say("Native.");
  await until("native", () => pane().includes("Native."));

  keys("check CI with $g");
  await until("inline menu", () => pane().includes("$github"));
  keys("ithub ");
  await until("typed full name", () => pane().includes("check CI with $github"));
  keys("Enter");
  const inline = await request();
  assert.equal(inline.input, native.input.replace("check CI", "check CI with github"));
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
  await until("new skill", () => pane().includes("$manual-only"));
  keys("Enter");
  await until("insert without submitting", () => pane().includes("$manual-only") && !pane().includes("Test skill"));
  keys("run", "Enter");
  const manual = await request();
  assert.doesNotMatch(manual.messages[0].content, /manual-only/);
  assert.match(manual.input, /Explicit only\./);
  assert.match(manual.input, /run/);
  manual.say("Done.");
});
