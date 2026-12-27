import assert from "node:assert/strict";
import { test } from "node:test";
import { WebError } from "../../extensions/web/http.ts";
import { createProviders, type Provider, parseProvider } from "../../extensions/web/providers.ts";
import { SearchService } from "../../extensions/web/search.ts";

const row = { url: "https://example.com/docs", title: "Documentation", snippet: "reference" };
const rpc = (result: unknown) => JSON.stringify({ jsonrpc: "2.0", id: 1, result });
const text = (value: unknown) => ({ content: [{ type: "text", text: JSON.stringify(value) }] });

test("all five adapters parse their real protocol shapes", () => {
  const responses = {
    exa: rpc({
      content: [
        {
          type: "text",
          text: "Title: Docs\nURL: https://example.com/docs\nPublished: 2026-01-01\nHighlights:\nreference",
        },
      ],
    }),
    parallel: rpc({ structuredContent: { results: [{ url: row.url, title: "Docs", excerpts: ["reference"] }] } }),
    firecrawl: rpc(text({ success: true, data: { web: [{ url: row.url, title: "Docs", description: "reference" }] } })),
    tinyfish: rpc(text({ results: [{ url: row.url, title: "Docs", snippet: "reference" }] })),
    tavily: JSON.stringify({ results: [{ url: row.url, title: "Docs", content: "reference" }] }),
  };
  for (const [id, body] of Object.entries(responses)) {
    const result = parseProvider(id as Provider["id"], body, 3);
    assert.equal(result[0].url, row.url);
    assert.equal(result[0].snippet, "reference");
  }
});
test("search normalizes URLs, deduplicates, bounds text, and drops invalid dates", () => {
  const response = JSON.stringify({
    results: [
      {
        url: row.url + "?utm_source=test",
        title: "A".repeat(1000),
        content: "B".repeat(5000),
        published_date: "not a date",
      },
      { url: row.url, title: "duplicate", content: "duplicate" },
      { url: "javascript:alert(1)", content: "bad" },
    ],
  });
  const parsed = parseProvider("tavily", response, 3);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].title.length, 180);
  assert.equal(parsed[0].snippet.length, 650);
  assert.equal(parsed[0].published, undefined);
  assert.equal(parsed[0].url, row.url);
});
test("invalid provider responses throw rather than report zero results", () => {
  assert.throws(
    () => parseProvider("exa", rpc({ content: [{ type: "text", text: "Server failed" }] }), 5),
    /unrecognized/,
  );
  assert.throws(() => parseProvider("firecrawl", rpc(text({ success: false })), 5), /unsuccessful/);
  assert.throws(() => parseProvider("tavily", '{"results":[{}]}', 5), /URL/);
});
test("requests use truthful Pi identity and keyless headers, never host credentials", async () => {
  const captured: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];
  const providers = createProviders(async (url, options) => {
    captured.push({
      url: String(url),
      headers: new Headers(options?.headers),
      body: JSON.parse(String(options?.body)),
    });
    return new Response(JSON.stringify({ results: [] }));
  });
  // Invalid MCP bodies will throw after capture; transport is what this test checks.
  await Promise.allSettled(providers.map((provider) => provider.search("test", 2)));
  assert.equal(captured.length, 5);
  for (const request of captured) {
    assert.equal(request.headers.get("user-agent"), "pi-web/0.2");
    assert.equal(request.headers.has("authorization"), false);
    assert.equal(request.headers.has("x-api-key"), false);
    assert.equal(request.headers.has("x-client-name"), false);
    assert.equal(new URL(request.url).search, "");
    if (request.url.includes("tavily")) assert.equal(request.headers.get("x-tavily-access-mode"), "keyless");
    if (request.url.includes("tinyfish")) assert.equal(request.headers.get("x-tinyfish-access-mode"), "keyless");
  }
});
test("fallback is sticky and cooldown respects Retry-After", async () => {
  let now = 100;
  const calls: string[] = [];
  const service = new SearchService(
    [
      {
        id: "exa",
        async search() {
          calls.push("exa");
          throw new WebError("http", "HTTP 429", 429, 10000);
        },
      },
      {
        id: "tinyfish",
        async search() {
          calls.push("tinyfish");
          return [row];
        },
      },
    ],
    () => now,
  );
  assert.equal((await service.search("one")).provider, "tinyfish");
  assert.equal((await service.search("two")).provider, "tinyfish");
  assert.deepEqual(calls, ["exa", "tinyfish", "tinyfish"]);
  assert.equal(service.status()[0].cooldownSeconds, 10);
  now += 10001;
  assert.equal(service.status()[0].cooldownSeconds, 0);
});
test("a late failure cannot shorten a concurrent Retry-After", async () => {
  let now = 0;
  let finish!: (response: Response) => void;
  let calls = 0;
  const providers = createProviders(async () => {
    calls++;
    if (calls === 1)
      return new Promise<Response>((resolve) => {
        finish = resolve;
      });
    if (calls === 2) return new Response(null, { status: 429, headers: { "Retry-After": "60" } });
    return Response.json({ results: [row] });
  });
  const service = new SearchService(
    providers.filter((p) => p.id === "tavily"),
    () => now,
  );
  const pending = service.search("slow");
  await assert.rejects(service.search("limited"), /HTTP 429/);
  now = 1000;
  finish(new Response(null, { status: 503 }));
  await assert.rejects(pending, /HTTP 503/);
  now = 59999;
  await assert.rejects(service.search("early"), /Retry in about 1s/);
  assert.equal(calls, 2);
  now = 60000;
  assert.equal((await service.search("recovered")).results[0].url, row.url);
});
test("cache avoids repeat network work and reset clears it", async () => {
  let calls = 0;
  const service = new SearchService([
    {
      id: "exa",
      async search() {
        calls++;
        return [row];
      },
    },
  ]);
  assert.equal((await service.search("one")).cached, false);
  assert.equal((await service.search("one")).cached, true);
  assert.equal(calls, 1);
  assert.equal((await service.search("one", { refresh: true })).cached, false);
  assert.equal((await service.search("one")).cached, true);
  assert.equal(calls, 2);
  service.reset();
  assert.equal((await service.search("one")).cached, false);
  assert.equal(calls, 3);
});
test("refreshing an empty result retires only the stale query", async () => {
  let rows = [row];
  const service = new SearchService([
    {
      id: "exa",
      async search() {
        return rows;
      },
    },
  ]);
  await service.search("one");
  await service.search("two");
  rows = [];
  assert.deepEqual((await service.search("one", { refresh: true })).results, []);
  assert.deepEqual((await service.search("one")).results, []);
  assert.equal((await service.search("two")).cached, true);
});
test("all cooling providers fail immediately without further calls", async () => {
  let calls = 0;
  const service = new SearchService([
    {
      id: "exa",
      async search() {
        calls++;
        throw new WebError("http", "HTTP 429", 429);
      },
    },
  ]);
  await assert.rejects(service.search("one"), /temporarily unavailable/);
  await assert.rejects(service.search("two"), /60s/);
  assert.equal(calls, 1);
});
test("a zero Retry-After cannot create an infinite fallback loop", async () => {
  let calls = 0;
  const service = new SearchService([
    {
      id: "exa",
      async search() {
        calls++;
        throw new WebError("http", "HTTP 429", 429, 0);
      },
    },
  ]);
  await assert.rejects(service.search("one"));
  assert.equal(calls, 1);
});
test("empty successful result can try another provider but is not an outage", async () => {
  const service = new SearchService([
    {
      id: "exa",
      async search() {
        return [];
      },
    },
    {
      id: "tinyfish",
      async search() {
        return [row];
      },
    },
  ]);
  assert.equal((await service.search("one")).provider, "tinyfish");
  const empty = new SearchService([
    {
      id: "exa",
      async search() {
        return [];
      },
    },
  ]);
  assert.deepEqual((await empty.search("nothing")).results, []);
});
test("cancellation does not spend requests on fallback providers", async () => {
  let calls = 0;
  const controller = new AbortController();
  const service = new SearchService([
    {
      id: "exa",
      async search() {
        controller.abort(new Error("cancelled"));
        throw controller.signal.reason;
      },
    },
    {
      id: "tinyfish",
      async search() {
        calls++;
        return [row];
      },
    },
  ]);
  await assert.rejects(service.search("one", { signal: controller.signal }), /cancelled/);
  assert.equal(calls, 0);
});
test("transient/protocol errors also fall back; unavailable auth is not required", async () => {
  const service = new SearchService([
    {
      id: "exa",
      async search() {
        throw new WebError("http", "HTTP 401", 401);
      },
    },
    {
      id: "tinyfish",
      async search() {
        throw new WebError("protocol", "bad MCP response");
      },
    },
    {
      id: "parallel",
      async search() {
        return [row];
      },
    },
  ]);
  assert.equal((await service.search("one")).provider, "parallel");
  assert.equal(service.status()[0].cooldownSeconds, 300);
});
