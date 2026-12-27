import assert from "node:assert/strict";
import { test } from "node:test";
import { Cache } from "../../extensions/web/cache.ts";
import {
  type Fetch,
  httpUrl,
  mcpResult,
  mcpText,
  requestText,
  retryAfter,
  WebError,
} from "../../extensions/web/http.ts";

test("MCP decodes JSON, CRLF SSE, multiline data, and notifications", () => {
  const response = { jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: "hello" }] } };
  assert.equal(mcpText(mcpResult(JSON.stringify(response))), "hello");
  const sse =
    'event: ping\r\ndata: {"jsonrpc":"2.0","method":"notify"}\r\n\r\nevent: message\r\nid: 1\r\ndata: {"jsonrpc":"2.0",\r\ndata: "id":1,"result":{"content":[{"type":"text","text":"hello"}]}}\r\n\r\n';
  assert.equal(mcpText(mcpResult(sse)), "hello");
});
test("MCP errors never become a misleading empty successful search", () => {
  for (const body of [
    '{"error":{"message":"secret"}}',
    '{"result":{"isError":true,"content":[{"type":"text","text":"secret"}]}}',
    "event: message\ndata: not-json\n\n",
    "",
  ])
    assert.throws(
      () => mcpResult(body),
      (error: Error) => !error.message.includes("secret"),
    );
  assert.throws(() => mcpText({ content: [] }));
});
test("Retry-After supports seconds, HTTP dates, zero, and invalid values", () => {
  assert.equal(retryAfter(null), 60000);
  assert.equal(retryAfter("nonsense"), 60000);
  assert.equal(retryAfter("-1"), 60000);
  assert.equal(retryAfter("0"), 0);
  assert.equal(retryAfter("2.5"), 2500);
  assert.equal(retryAfter(new Date(100000).toUTCString(), 98000), 2000);
});
test("only HTTP(S) URLs without embedded credentials are accepted", () => {
  assert.equal(httpUrl("https://example.com/a#b").href, "https://example.com/a");
  for (const value of ["file:///etc/passwd", "data:text/plain,secret", "https://user:password@example.com"])
    assert.throws(() => httpUrl(value));
});
test("HTTP errors are safe and response bodies are cancelled", async () => {
  let cancelled = false;
  const fetcher: Fetch = async () =>
    new Response(
      new ReadableStream({
        cancel() {
          cancelled = true;
        },
      }),
      {
        status: 429,
        headers: { "retry-after": "2" },
      },
    );
  await assert.rejects(
    requestText(fetcher, "https://example.com"),
    (error: unknown) => error instanceof WebError && error.status === 429 && error.retryAfterMs === 2000,
  );
  assert.equal(cancelled, true);
});
test("both Content-Length and actual streamed bytes are bounded", async () => {
  await assert.rejects(
    requestText(async () => new Response("test", { headers: { "content-length": "100" } }), "https://example.com", {
      maxBytes: 4,
    }),
    /exceeds/,
  );
  let cancelled = false;
  const fetcher: Fetch = async () =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(6));
        },
        cancel() {
          cancelled = true;
        },
      }),
    );
  await assert.rejects(requestText(fetcher, "https://example.com", { maxBytes: 4 }), /exceeds/);
  assert.equal(cancelled, true);
});
test("redirect destinations are validated and loops are bounded", async () => {
  await assert.rejects(
    requestText(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: "file:///etc/passwd" },
        }),
      "https://example.com",
    ),
    /Web request failed/,
  );
  let calls = 0;
  await assert.rejects(
    requestText(async () => {
      calls++;
      return new Response(null, {
        status: 302,
        headers: { location: "/again" },
      });
    }, "https://example.com"),
    /Too many redirects/,
  );
  assert.equal(calls, 6);
});
test("caller cancellation is propagated, not relabeled as network failure", async () => {
  const controller = new AbortController();
  const fetcher: Fetch = async (_url, options) =>
    new Promise((_resolve, reject) => {
      options?.signal?.addEventListener("abort", () => reject(options.signal?.reason), { once: true });
      controller.abort(new Error("user stopped"));
    });
  await assert.rejects(requestText(fetcher, "https://example.com", { signal: controller.signal }), /user stopped/);
});
test("request deadline covers a stalled response body", async () => {
  const fetcher: Fetch = async (_url, options) =>
    new Response(
      new ReadableStream({
        start(controller) {
          options?.signal?.addEventListener("abort", () => controller.error(options.signal?.reason), { once: true });
        },
      }),
    );
  // AbortSignal.timeout is unref'ed, as it should be; keep this isolated test alive.
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    await assert.rejects(requestText(fetcher, "https://example.com", { timeoutMs: 20 }), /timed out/);
  } finally {
    clearTimeout(keepAlive);
  }
});
test("binary responses are rejected before parsing", async () => {
  await assert.rejects(
    requestText(
      async () => new Response("pdf", { headers: { "content-type": "application/pdf" } }),
      "https://example.com",
      { textual: true },
    ),
    /Unsupported content type/,
  );
});
test("LRU expires and evicts without timers", () => {
  let now = 0;
  const cache = new Cache<number>(2, 10, () => now);
  cache.set("a", 1);
  cache.set("b", 2);
  assert.equal(cache.get("a"), 1);
  cache.set("c", 3);
  assert.equal(cache.get("b"), undefined);
  now = 11;
  assert.equal(cache.get("a"), undefined);
  cache.clear();
  assert.equal(cache.get("c"), undefined);
});
