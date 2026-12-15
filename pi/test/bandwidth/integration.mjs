import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import { sandbox, until } from "../subagents/support/pi.mjs";

async function session(t) {
  const pi = await sandbox(t, {
    subagents: false, prompt: "Check login",
    extensions: [resolve(import.meta.dirname, "../../extensions/bandwidth/index.ts")],
  });
  const press = (...keys) => pi.tm("parent", "send-keys", ...keys);
  const pane = () => pi.tm("parent", "capture-pane", "-p");
  const see = text => until(text, () => pane().includes(text));
  const closed = () => until("picker closed", () => !pane().includes("Bandwidth"));
  return { pi, press, pane, see, closed };
}

test("Bandwidth previews only the last reply, caches it, and applies the selected style after reload", async t => {
  const { pi, press, pane, see, closed } = await session(t);
  pi.start.think("Private reasoning");
  pi.start.say("The original reply.");
  await see("The original reply.");
  press("/model fixture/alternate", "Enter");
  await see("alternate");
  pi.tm("parent", "resize-window", "-x", "110", "-y", "40");
  press("/bandwidth", "Enter");
  const request = await pi.input("The original reply.");
  assert.equal(request.model, "alternate");
  assert.equal(request.input, "The original reply.");
  assert.deepEqual(request.names, []);
  assert.match(request.messages[0].content, /Brief: Bullet outline.*first bullet/);
  assert.match(request.messages[0].content, /Medium: Short paragraphs.*headings/);
  const example = JSON.parse(request.messages[0].content.split("\n").find(line => line.startsWith("{")));
  assert.deepEqual(Object.keys(example).sort(), ["Brief", "Medium", "Minimal"]);
  assert.match(example.Brief, /^- .+\n  - /);
  assert.match(example.Medium, /\n\n/);
  await see("Generating previews");
  assert.doesNotMatch(pane(), /adjust|apply/);
  press("Left", "Enter");
  request.say(JSON.stringify({ Minimal: "Fixed.", Brief: "Login works again.", Medium: "Details here.\n".repeat(24) + "Last line." }));
  await see("adjust");
  assert.match(pane(), /Original/);
  press("Left");
  await see("Short paragraphs");
  assert.equal(pane().match(/Details here\./g).length, 23);
  assert.ok(!pane().includes("Last line."));
  assert.match(pane(), /Details here\. +┃/);
  press("Down", "Down");
  await see("Last line.");
  assert.match(pane(), /Details here\. +│  │/);
  assert.match(pane(), /Last line\. +┃/);
  press("Left");
  await see("Login works again.");
  assert.doesNotMatch(pane(), /┃/);
  press("Escape");
  await closed();
  press("/bandwidth", "Enter");
  await see("Original");
  press("Left", "Left", "Left", "Left");
  await see("Fixed.");
  assert.equal(pi.queue.length, 0);
  press("Right", "Enter");
  await closed();
  press("/reload", "Enter");
  await see("Reloaded");
  assert.doesNotMatch(pane(), /Bandwidth:/);
  press("Verify it", "Enter");
  const next = await pi.input("Verify it");
  assert.match(next.messages[0].content, /Bullet outline.*plain language/);
  assert.doesNotMatch(JSON.stringify(next.messages), /Login works again/);
  next.say("Verified successfully.");
  await see("Verified successfully.");
  press("/bandwidth", "Enter");
  (await pi.input("Verified successfully.")).say("bad JSON");
  await see("Example (preview failed)");
  press("Right", "Right", "Enter");
  await closed();
  press("Continue", "Enter");
  const full = await pi.input("Continue");
  assert.doesNotMatch(full.messages[0].content, /Reply style:/);
  full.say("Done.");
});

test("Bandwidth uses examples on resize and applies a pending mode without a footer", async t => {
  const { pi, press, see, pane } = await session(t);
  press("/bandwidth", "Enter");
  await see("Example");
  pi.tm("parent", "resize-window", "-x", "36", "-y", "10");
  press("Left", "Left", "Left");
  await see("1 short sentence");
  await see("Fixed unexpected logouts");
  assert.equal(pi.queue.length, 0);
  press("Enter");
  await until("dismissed", () => !pane().includes("Example"));
  assert.doesNotMatch(pane(), /Bandwidth:/);
  pi.start.say("Done.");
  await see("Done.");
  press("Check again", "Enter");
  const next = await pi.input("Check again");
  assert.match(next.messages[0].content, /1 short sentence.*answer or outcome/);
  next.say("Done again.");
});

test("Brief keeps wrapped evidence aligned and drops the scrollbar on an exact fit", async t => {
  const { pi, press, see, pane } = await session(t);
  const outline = [
    "- Hold the release.",
    "  - Safari still signs users out on staging during renewal.",
    "  - Approval is pending.",
    "- Reproduce the issue.",
    "- Fix the sign-out.",
    "- Add a regression test.",
    "- Verify staging.",
    "- Request approval.",
    "- Deploy after approval.",
  ].join("\n");
  pi.start.say("Release status.");
  await see("Release status.");
  press("/bandwidth", "Enter");
  (await pi.input("Release status.")).say(JSON.stringify({ Minimal: "Hold.", Brief: outline, Medium: "Hold for Safari." }));
  await see("adjust");
  press("Left", "Left");
  await see("Hold the release.");
  pi.tm("parent", "resize-window", "-x", "36", "-y", "13");
  await see("┃");
  assert.match(pane(), /  - Safari[^\n]+\n    \S[^\n]*renewal\./);
  assert.doesNotMatch(pane(), /Deploy after approval/);
  press("Down");
  await see("Deploy after approval.");
  pi.tm("parent", "resize-window", "-x", "110", "-y", "22");
  await see("Safari still signs users out on staging during renewal.");
  assert.match(pane(), /Hold the release\.[\s\S]*Deploy after approval/);
  assert.doesNotMatch(pane(), /┃|↑↓ scroll/);
  press("Escape");
});

test("Brief shows all proposals during streaming and after reload, and accepts approval once", async t => {
  const { pi, press, pane, see, closed } = await session(t);
  press("/bandwidth", "Enter");
  await see("Example");
  press("Left", "Left");
  await see("Bullet outline");
  assert.match(pane(), /- Fixed unexpected logouts\.[^\n]*\n.*  - Simultaneous requests/);
  press("Enter");
  await closed();
  pi.start.say("Ready to plan.");
  await see("Ready to plan.");
  press("Plan the release", "Enter");
  const plan = await pi.input("Plan the release");
  assert.match(plan.messages[0].content, /Bullet outline.*Nest evidence one level/);
  assert.match(plan.messages[0].content, /Follow any format the user explicitly requests/);
  assert.doesNotMatch(plan.messages[0].content, /pi:plan|pi:more|per page/);
  plan.stream("## Proposal 1: Stage\n\n## Proposal 2: Verify staging");
  await see("Verify staging");
  plan.say("\n\n<!-- pi:more -->\n\nDeploy with approval.");
  await see("Deploy with approval.");
  press("/reload", "Enter");
  await see("Reloaded");
  assert.match(pane(), /Stage[\s\S]*Verify staging[\s\S]*Deploy with approval/);
  assert.doesNotMatch(pane(), /Bandwidth:|\/more|\/all/);
  press("implement", "Enter");
  (await pi.input("implement")).say("Confirmed.");
});
