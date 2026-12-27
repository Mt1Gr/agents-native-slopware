import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { releaseHandler } from "../../../.amp/plugins/pi-release.ts";

const secret = randomBytes(32);
function delivery(tag, overrides = {}) {
  const body = Buffer.from(
    JSON.stringify({
      action: "published",
      repository: { full_name: "earendil-works/pi" },
      release: { tag_name: tag, draft: false, prerelease: false, body: "untrusted text" },
      ...overrides,
    }),
  );
  return {
    id: "first",
    body,
    headers: {
      "x-github-event": "release",
      "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`,
    },
  };
}

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "pi-release-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const messages = [];
  const ctx = {
    signal: new AbortController().signal,
    thread: {
      appendUserMessage: async ({ content }) => messages.push(content),
    },
  };
  return { dir, messages, ctx, handle: releaseHandler(dir, secret) };
}

test("only signed stable Pi publications can queue work", async (t) => {
  const { dir, messages, ctx, handle } = fixture(t);
  const event = delivery("v1.11.0");
  await releaseHandler(dir, undefined)(event, ctx);
  await handle({ ...event, body: delivery("v1.12.0").body }, ctx);
  await handle(delivery("v1.11.0", { repository: { full_name: "fork/pi" } }), ctx);
  await handle(delivery("v1.11.0", { action: "edited" }), ctx);
  await handle(delivery("v1.11.0", { release: { tag_name: "v1.11.0", draft: false, prerelease: true } }), ctx);
  await handle(delivery("v1.11.0; echo bad"), ctx);
  assert.deepEqual(messages, []);
});

test("overlapping deliveries, restarts and late versions preserve one message per release", async (t) => {
  const { dir, messages, ctx, handle } = fixture(t);
  const event = delivery("v1.12.0");
  await Promise.all([handle(event, ctx), handle(event, ctx), handle(delivery("v1.11.0"), ctx)]);
  await releaseHandler(dir, secret)({ ...event, id: "redelivery" }, ctx);
  writeFileSync(join(dir, "1.10.0.done"), "baseline");
  await handle(delivery("v1.10.0"), ctx);
  assert.equal(readFileSync(join(dir, "1.12.0"), "utf8"), "first");
  assert.deepEqual(
    messages.map((m) => m.split(" ")[1]),
    ["1.12.0", "1.11.0"],
  );
  assert.ok(messages.every((m) => !m.includes("untrusted text")));
});

test("aborted or rejected appends leave the release retryable", async (t) => {
  const { messages, ctx, handle } = fixture(t);
  const event = delivery("v1.11.0");
  await assert.rejects(handle(event, { ...ctx, signal: AbortSignal.abort() }), { name: "AbortError" });
  await assert.rejects(
    handle(event, {
      ...ctx,
      thread: {
        appendUserMessage: async () => {
          throw new Error("offline");
        },
      },
    }),
    /offline/,
  );
  await handle(event, ctx);
  assert.equal(messages.length, 1);
});
