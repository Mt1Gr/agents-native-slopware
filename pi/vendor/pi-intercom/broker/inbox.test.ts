import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import type { BrokerMessage, Message, SessionRegistration } from "../types.ts";
import { createMessageReader, writeMessage } from "./framing.ts";
import { getBrokerSocketPath } from "./paths.ts";

// Raw peers let the test delay, refuse or omit receipts and emulate old clients.
async function broker(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "inbox-"));
  const child = spawn("node", ["--import", import.meta.resolve("tsx"), fileURLToPath(new URL("broker.ts", import.meta.url))], {
    env: { ...process.env, PI_CODING_AGENT_DIR: dir, PI_INTERCOM_RECEIPT_TIMEOUT_MS: "300", PI_INTERCOM_TRANSPORT: "pipe", PI_INTERCOM_TCP: "0" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  t.after(async () => {
    if (child.kill()) await once(child, "exit");
    rmSync(dir, { recursive: true, force: true });
  });
  assert.match(String((await once(child.stdout, "data"))[0]), /Intercom broker started/);
  return async (sessionId: string, replies = false, options: Partial<SessionRegistration> = {}, scopeId?: string) => {
    const socket = connect(getBrokerSocketPath(process.platform, dir));
    t.after(() => { socket.destroy(); });
    const frames: BrokerMessage[] = [];
    socket.on("data", createMessageReader(frame => frames.push(frame as BrokerMessage), assert.fail));
    const write = (msg: unknown) => writeMessage(socket, msg);
    async function next<T extends BrokerMessage["type"]>(type: T) {
      while (true) {
        const i = frames.findIndex(frame => frame.type === type);
        if (i >= 0) return frames.splice(i, 1)[0] as Extract<BrokerMessage, { type: T }>;
        await once(socket, "data", { signal: AbortSignal.timeout(3000) });
      }
    }
    write({ type: replies ? "register_replies" : "register", sessionId, scopeId,
      session: { cwd: "/test", model: "test", pid: process.pid, startedAt: 1, lastActivity: 1, ...options } });
    assert.ok((await next("registered")).features?.includes("inbox-v1"));
    return {
      next, write, frames,
      send(to: string, id: string, fields: Partial<Message> = {}) {
        write({ type: "send", to, message: { id, timestamp: 1, content: { text: id }, ...fields } });
      },
      receipt(messageId: string, status = "receiver_received") {
        write({ type: "message_receipt", receipt: { messageId, status, timestamp: 1 } });
      },
      async inbox(inbox: "open" | "replies") {
        write({ type: "set_inbox", inbox, requestId: "change" });
        assert.deepEqual(await next("inbox_set"), { type: "inbox_set", inbox, requestId: "change" });
      },
    };
  };
}

test("replies-only grants one explicit reply to the exact peer, never a relay or a recursive reply", async t => {
  const peer = await broker(t);
  const a = await peer("a", true);
  const b = await peer("b", false, { followUp: true });
  const c = await peer("c");
  b.send("a", "unsolicited");
  assert.equal((await b.next("delivery_failed")).code, "E_INBOX_REPLIES");
  b.send("a", "ask", { expectsReply: true });
  assert.equal((await b.next("delivery_failed")).code, "E_INBOX_REPLIES");
  a.send("b", "note", { delivery: "follow-up" });
  assert.equal((await b.next("message")).message.delivery, "follow-up");
  await a.next("delivered");
  const reply = { replyTo: "note" };
  c.send("a", "outsider", reply);
  await c.next("delivery_failed");
  b.send("a", "relay", { ...reply, crossMachine: { type: "ssh-relay", trust: "ssh-asserted", version: 1, origin: { machine: "x", name: "x", sessionId: "b" } } });
  await b.next("delivery_failed");
  b.send("a", "answer", reply);
  await b.next("delivered");
  assert.equal((await a.next("message")).message.id, "answer");
  b.send("a", "answer", reply);
  await b.next("delivered");
  a.send("b", "note", { delivery: "follow-up" });
  await a.next("delivered");
  b.send("a", "again", reply);
  await b.next("delivery_failed");
  await b.inbox("replies");
  a.send("b", "recursive", { replyTo: "answer" });
  await a.next("delivery_failed");
  assert.equal(a.frames.some(f => f.type === "message"), false);
  await b.inbox("open");
  a.send("b", "question", { expectsReply: true });
  await a.next("delivered");
  b.send("a", "live", { replyTo: "question" });
  await b.next("delivered");
  b.send("a", "late", { replyTo: "question" });
  await b.next("delivery_failed");
  a.send("b", "before-open");
  await a.next("delivered");
  await a.inbox("open");
  b.send("a", "after-open", { replyTo: "before-open" });
  await b.next("delivered");
  b.send("a", "late-open", { replyTo: "question" });
  assert.equal((await b.next("delivered")).demoted, "late_reply");
});

for (const expectsReply of [false, true]) test(`${expectsReply ? "ask" : "send"}: reserve one reply until the receipt settles`, async t => {
  const peer = await broker(t);
  const a = await peer("a", true, { acknowledgesReceipts: true });
  const b = await peer("b", false, { acknowledgesReceipts: true });
  a.send("b", "note", { expectsReply });
  await b.next("message");
  const reply = { replyTo: "note" };
  if (!expectsReply) {
    b.send("a", "early", reply);
    await b.next("delivery_failed");
  }
  b.receipt("note");
  await a.next("delivered");
  b.send("a", "one", reply);
  b.send("a", "race", reply);
  assert.equal((await b.next("delivery_failed")).messageId, "race");
  a.receipt("one", "expired");
  assert.equal((await b.next("delivery_failed")).code, "E_RECEIVER_REFUSED");
  b.send("a", "two", reply);
  const unknown = await b.next("delivery_failed");
  assert.equal(unknown.delivery, "unknown");
  b.send("a", "two", reply);
  assert.deepEqual(await b.next("delivery_failed"), unknown);
  a.receipt("two", "expired");
  b.receipt("note");
  b.send("a", "three", reply);
  assert.equal((await b.next("delivery_failed")).code, "E_INBOX_REPLIES");
  await a.inbox("open");
  assert.deepEqual(a.frames.filter(f => f.type === "message").map(f => f.message.id), ["one", "two"]);
});

test("mailbox admission and flush check both inbox and receiver support", async t => {
  const peer = await broker(t);
  const a = await peer("a", true);
  const b = await peer("b", false, { followUp: true });
  const old = await peer("old");
  a.send("old", "unsupported", { delivery: "follow-up" });
  await a.next("delivery_failed");
  a.send("b", "ask", { delivery: "follow-up", expectsReply: true });
  await a.next("delivery_failed");
  b.write({ type: "unregister" });
  await a.next("session_left");
  a.send("b", "queued");
  assert.equal((await a.next("delivered")).delivery, "queued");
  const restricted = await peer("b", true);
  restricted.send("a", "no-grant", { replyTo: "queued" });
  await restricted.next("delivery_failed");
  assert.equal(restricted.frames.some(f => f.type === "message"), false);
  restricted.write({ type: "unregister" });
  await a.next("session_left");
  a.send("b", "blocked");
  await a.next("delivery_failed");
  old.write({ type: "unregister" });
  await a.next("session_left");
  a.send("old", "mail");
  assert.equal((await a.next("delivered")).delivery, "queued");
  const back = await peer("old");
  assert.equal((await back.next("message")).message.id, "mail");
  back.send("a", "thanks", { replyTo: "mail" });
  await back.next("delivered");
});

test("grants cannot cross scopes or survive cancellation, supersession or endpoint removal", async t => {
  const peer = await broker(t);
  const a = await peer("a", true);
  const b = await peer("b");
  await peer("a", true, {}, "other");
  const other = await peer("b", false, {}, "other");
  a.send("b", "original");
  await a.next("delivered");
  other.send("a", "wrong-scope", { replyTo: "original" });
  await other.next("delivery_failed");
  a.send("b", "replacement", { supersedes: "original" });
  await a.next("delivered");
  b.send("a", "obsolete", { replyTo: "original" });
  await b.next("delivery_failed");
  a.write({ type: "cancel_message", messageId: "replacement" });
  await a.next("delivered");
  b.send("a", "cancelled", { replyTo: "replacement" });
  await b.next("delivery_failed");
  a.send("b", "new");
  await a.next("delivered");
  b.write({ type: "unregister" });
  await a.next("session_left");
  const rebound = await peer("b");
  rebound.send("a", "after", { replyTo: "new" });
  await rebound.next("delivery_failed");
});
