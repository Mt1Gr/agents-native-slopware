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
  return { pi, press, pane, see };
}

test("Bandwidth previews only the last reply, caches it, and applies the selected style after reload", async t => {
  const { pi, press, pane, see } = await session(t);
  pi.start.think("Private reasoning");
  pi.start.say("The original reply.");
  await see("The original reply.");
  press("/model fixture/alternate", "Enter");
  await see("alternate");
  press("/bandwidth", "Enter");
  const request = await pi.input("The original reply.");
  assert.equal(request.model, "alternate");
  assert.equal(request.input, "The original reply.");
  assert.deepEqual(request.names, []);
  await see("Original");
  press("Left");
  await see("Generating previews");
  request.say(JSON.stringify({ Minimal: "Fixed.", Brief: "Login works again.", Medium: "Details here.\n".repeat(10) + "Last line." }));
  await see("Details here.");
  assert.ok(!pane().includes("Last line."));
  press("Down", "Down");
  await see("Last line.");
  press("Left");
  await see("Login works again.");
  press("Escape");
  await until("dismissed", () => !pane().includes("Last reply"));
  assert.match(pane(), /Bandwidth: Full/);
  press("/bandwidth", "Enter");
  await see("Original");
  press("Left", "Left", "Left", "Left");
  await see("Fixed.");
  assert.equal(pi.queue.length, 0);
  press("Right", "Enter");
  await see("Bandwidth: Brief");
  press("/reload", "Enter");
  await see("Reloaded");
  await see("Bandwidth: Brief");
  press("Verify it", "Enter");
  const next = await pi.input("Verify it");
  assert.match(next.messages[0].content, /50 words.*plain language/);
  assert.doesNotMatch(JSON.stringify(next.messages), /Login works again/);
  next.say("Verified successfully.");
  await see("Verified successfully.");
  press("/bandwidth", "Enter");
  (await pi.input("Verified successfully.")).say("bad JSON");
  await see("Example (preview failed)");
  press("Right", "Right", "Enter");
  await see("Bandwidth: Full");
  press("Continue", "Enter");
  const full = await pi.input("Continue");
  assert.doesNotMatch(full.messages[0].content, /Reply style:/);
  full.say("Done.");
});

test("Bandwidth uses examples before the first reply and remains usable on resize", async t => {
  const { pi, press, see } = await session(t);
  press("/bandwidth", "Enter");
  await see("Example");
  pi.tm("parent", "resize-window", "-x", "36", "-y", "10");
  press("Left", "Left", "Left");
  await see("~20 words");
  await see("Fixed unexpected logouts.");
  assert.equal(pi.queue.length, 0);
  press("Enter");
  await see("Full → Minimal when idle");
  pi.start.say("Done.");
  await see("Bandwidth: Minimal");
});

async function compactSession(t) {
  const s = await session(t);
  s.press("/bandwidth", "Enter");
  await s.see("Example");
  s.press("Left");
  await s.see("~80 words");
  s.press("Left");
  await s.see("low energy");
  s.press("Enter");
  await s.see("Full → Brief when idle");
  s.pi.start.say("Ready to plan.");
  await s.see("Bandwidth: Brief");
  await s.see("Ready to plan.");
  return s;
}

test("pages stay local across streaming, questions, reload, /all and approval", async t => {
  const { pi, press, pane, see } = await compactSession(t);
  const send = text => press(text, "Enter");
  send("Plan the release");
  const plan = await pi.input("Plan the release");
  const first = "## Release plan\n\nApproval required.\n\n1. Stage the release.\n\nAlternative: wait.";
  const second = "2. Verify staging.\n\nAlternative: manual QA.";
  const third = "3. Deploy with approval.";
  const marker = "\n\n<!-- pi:plan -->\n\n";
  plan.stream(first + marker + second);
  await see("Writing more");
  assert.doesNotMatch(pane(), /Verify staging/);
  plan.say(marker + third);
  await see("Release plan · 1 of 3");
  assert.match(pane(), /Approval required/);
  assert.doesNotMatch(pane(), /Verify staging|Deploy with approval/);
  send("/more");
  await see("Release plan · 2 of 3");
  assert.match(pane(), /manual QA/);
  send("/reload");
  await see("Reloaded keybindings");
  await see("Release plan · 2 of 3");
  assert.doesNotMatch(pane(), /Deploy with approval/);
  send("Explain staging");
  const question = await pi.input("Explain staging");
  assert.deepEqual(question.messages.filter(m => m.role === "assistant").map(m => m.content),
    ["Ready to plan.", [first, second, third].join(marker)]);
  question.say("## Staging\n\nA separate environment.\n<!-- pi:more -->\nIsolated data.\n<!-- pi:more -->\nSmoke tests.");
  await see("Staging · 1 of 3");
  send("/all");
  await see("Resume Release plan");
  assert.match(pane(), /Isolated data.[\s\S]*Smoke tests/);
  assert.doesNotMatch(pane(), /Deploy with approval/);
  send("implement");
  await see("again to confirm");
  assert.match(pane(), /Deploy with approval/);
  send("/more");
  await see("No unread pages");
  assert.equal(pi.queue.length, 0);
  send("implement");
  const confirmed = await pi.input("implement");
  assert.equal(confirmed.input, "implement");
  assert.equal(confirmed.messages.filter(m => m.role === "user").length, 4);
  assert.equal(JSON.stringify(confirmed.messages).split("Deploy with approval").length, 2);
  confirmed.say("Confirmation received.");
});

test("Full stays continuous and changing modes does not repaginate older answers", async t => {
  const { pi, press, see, pane } = await compactSession(t);
  press("Make a plan", "Enter");
  (await pi.input("Make a plan")).say("First option.\n<!-- pi:plan -->\nSecond option.");
  await see("1 of 2");
  press("/bandwidth", "Enter");
  const preview = await pi.input("First option.");
  assert.equal(preview.input, "First option.\n\nSecond option.");
  preview.say(JSON.stringify({ Minimal: "A", Brief: "B", Medium: "C" }));
  await see("~50 words");
  press("Right", "Right", "Enter");
  await see("Bandwidth: Full");
  press("One question", "Enter");
  const next = await pi.input("One question");
  assert.doesNotMatch(next.messages[0].content, /pi:plan/);
  next.say("Full answer.\n<!-- pi:more -->\nVisible immediately.");
  await see("Visible immediately.");
  assert.doesNotMatch(pane(), /Second option/);
  press("accept", "Enter");
  await see("again to confirm");
  assert.match(pane(), /Second option/);
  assert.equal(pi.queue.length, 0);
});

test("numbered proposals work without separators and a streaming approval cannot skip them", async t => {
  const { pi, press, see, pane } = await compactSession(t);
  press("Three proposals", "Enter");
  const plan = await pi.input("Three proposals");
  plan.stream("<!-- pi:plan -->\n**Plan 1: Cache**\nReason: speed.\n\n**Plan 2: Parallelize**\nReason: latency.");
  await see("Writing more");
  press("accept", "Enter");
  await see("Wait for the reply to finish");
  plan.say("\n\n**Plan 3: Profile**\nReason: cost.");
  await see("1 of 3");
  assert.doesNotMatch(pane(), /Parallelize|Profile/);
  press("/more", "Enter");
  await see("2 of 3");
  assert.match(pane(), /Parallelize/);
  assert.doesNotMatch(pane(), /Profile/);
  press("/all", "Enter");
  await see("3 of 3");
  assert.match(pane(), /Profile/);
  assert.equal(pi.queue.length, 0);
});

test("approval reveals a plan even when the model uses ordinary page breaks", async t => {
  const { pi, press, see, pane } = await compactSession(t);
  press("Plan it", "Enter");
  (await pi.input("Plan it")).say("## Release plan\n1. Stage\n<!-- pi:more -->\n2. Deploy");
  await see("1 of 2");
  assert.doesNotMatch(pane(), /Deploy/);
  press("implement", "Enter");
  await until("approval handled", () => pi.queue.length || pane().includes("again to confirm"));
  assert.equal(pi.queue.length, 0);
  assert.match(pane(), /Deploy/);
  press("implement", "Enter");
  (await pi.input("implement")).say("Confirmed.");
});

test("queued replies keep their original pagination after a mid-run mode change and reload", async t => {
  const { pi, press, see, pane } = await compactSession(t);
  press("Check first", "Enter");
  const first = await pi.input("Check first");
  first.stream("Checking now.");
  await see("Checking now.");
  press("/bandwidth", "Enter");
  (await pi.input("Ready to plan.")).say(JSON.stringify({ Minimal: "A", Brief: "B", Medium: "C" }));
  await see("~50 words");
  press("Right", "Right", "Enter");
  await see("Brief → Full when idle");
  press("Next plan", "Enter");
  await see("Next plan");
  first.say(" Done.");
  (await pi.input("Next plan")).say("## Proposal 1: Stage\n\n## Proposal 2: Deploy");
  await see("1 of 2");
  await see("Bandwidth: Full");
  press("/reload", "Enter");
  await see("Reloaded");
  await see("Bandwidth: Full");
  assert.doesNotMatch(pane(), /Deploy/);
  press("/more", "Enter");
  await see("2 of 2");
  assert.match(pane(), /Deploy/);
});

test("unsafe boundaries and unmarked lists stay visible", async t => {
  const { pi, press, see, pane } = await compactSession(t);
  for (const [question, answer] of [
    ["Example", "```html\n<!-- pi:plan -->\n<p>Literal markup</p>\n```"],
    ["Table", "| Rule | Result |\n| --- | --- |\n<!-- pi:more -->\n| Missing key | Failure |"],
    ["List", "1. First step.\n2. Last step."],
    ["Incomplete", "## Proposal 1: Start\n\n## Proposal 3: Missing middle"],
  ]) {
    press(question, "Enter");
    (await pi.input(question)).say(`${answer}\n\nEnd of ${question}.`);
    await see(`End of ${question}.`);
    assert.doesNotMatch(pane(), / · \/more/);
  }
  press("/more", "Enter");
  await see("No unread pages");
});
