// Black-box adaptations of nicobailon/pi-intercom v0.20.0 human-priority.pi.test.ts
// and issue #231. Only the model endpoint is scripted. No SDK or broker imports.
import assert from "node:assert/strict";
import { test } from "node:test";
import { until } from "../subagents/support/pi.mjs";
import { receiver } from "./support/receiver.mjs";

test("busy peer gets exactly one continuation after the last turn", async (t) => {
  const pi = await receiver(t);
  assert.ok(pi.send("PEER_LAST").delivered);
  pi.start.say("Initial work finished.");
  const turn = await pi.next();
  assert.match(turn.input, /PEER_LAST/);
  assert.equal(JSON.stringify(turn.messages).match(/PEER_LAST/g)?.length, 1);
  turn.say("Received.");
  await pi.quiet();
});

test("human-first delivers a keyboard steer and follow-up before a held peer", async (t) => {
  const pi = await receiver(t, { humanFirst: true });
  assert.ok(pi.send("HELD_PEER").delivered);
  pi.keys("HUMAN_STEER", "Enter");
  await until("steer queued", () => pi.pane().includes("HUMAN_STEER"));
  pi.keys("HUMAN_LATER", "M-Enter");
  await until("follow-up queued", () => pi.pane().includes("HUMAN_LATER"));
  pi.start.say("First response.");
  for (const expected of ["HUMAN_STEER", "HUMAN_LATER", "HELD_PEER"]) {
    const turn = await pi.next();
    assert.ok(turn.input.includes(expected), turn.input);
    if (expected !== "HELD_PEER") assert.doesNotMatch(JSON.stringify(turn.messages), /HELD_PEER/);
    turn.say("Processed.");
  }
  await pi.quiet();
});

test("follow-up waits through a tool turn while a later steer reaches it", async (t) => {
  const pi = await receiver(t);
  assert.ok(pi.send("DEFERRED_PEER", "--follow-up").delivered);
  assert.ok(pi.send("STEER_NOW").delivered);
  pi.start.call("bash", { command: "echo intermediate" });
  const middle = await pi.next();
  assert.match(middle.input, /STEER_NOW/);
  assert.doesNotMatch(JSON.stringify(middle.messages), /DEFERRED_PEER/);
  middle.say("Work complete.");
  const later = await pi.next();
  assert.match(later.input, /DEFERRED_PEER/);
  later.say("Handled follow-up.");
  await pi.quiet();
});

test("no-wake reaches the next human turn; replies-only denies the same send", async (t) => {
  const pi = await receiver(t);
  pi.start.say("Ready.");
  await until("ready", () => pi.pane().includes("Ready."));
  assert.ok(pi.send("SILENT_PEER", "--no-wake").delivered);
  await pi.quiet();
  pi.keys("/intercom-inbox replies", "Enter");
  await until("restricted", () => pi.pane().includes("Intercom inbox: replies"));
  assert.match(pi.send("DENIED_PEER", "--no-wake").error, /replies-only/);
  pi.keys("Check messages", "Enter");
  const turn = await pi.next();
  assert.match(turn.input, /Check messages/);
  assert.match(JSON.stringify(turn.messages), /SILENT_PEER/);
  assert.doesNotMatch(JSON.stringify(turn.messages) + pi.pane(), /DENIED_PEER/);
  turn.say("Checked.");
});

test("a provider error gives the unread peer one continuation, never a loop", async (t) => {
  const pi = await receiver(t);
  assert.ok(pi.send("ERROR_PEER").delivered);
  pi.start.fail();
  const turn = await pi.next();
  assert.match(turn.input, /ERROR_PEER/);
  turn.fail();
  await pi.quiet();
});

test("two independent Pi sessions exchange a live ask and reply", async (t) => {
  const pi = await receiver(t);
  pi.start.say("Ready.");
  await until("ready", () => pi.pane().includes("Ready."));
  pi.tm(
    "parent",
    "new-session",
    "-d",
    "-s",
    "sender",
    "-c",
    pi.dir,
    "pi",
    "--model",
    "fixture/alternate",
    "Ask about the release",
  );
  const sender = await pi.input("Ask about the release");
  sender.call("intercom", { action: "ask", to: pi.id, message: "Which release?" });
  const question = await pi.next();
  assert.equal(question.model, "fake", question.input);
  assert.match(question.input, /Which release\?/);
  question.call("intercom", { action: "reply", message: "RELEASE_17" });
  const answer = await pi.next("answer in asking Pi", (r) => r.model === "alternate");
  assert.equal(answer.role, "tool");
  assert.match(answer.input, /RELEASE_17/);
  answer.say("Got it.");
  (await pi.tool()).say("Answered.");
  await pi.quiet();
});
