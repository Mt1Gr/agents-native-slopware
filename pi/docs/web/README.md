# Pi Web

**Web access for coding agents, without API keys or raw HTML in the conversation.**

Two native Pi tools:
- `web_search`: search through five keyless integrations, with automatic fallback.
- `web_fetch`: read clean Markdown, or extract only passages matching a question.

No browser process, local MCP server, paid summarizer, signup, or credentials required.
Remote free access is best effort, not an unlimited-service guarantee.

## Install

Pi Web is part of the [Pi package](../../README.md#install). You can [enable just Web from GitHub](../../README.md#enable-just-one-extension) or install it from a local checkout by running these commands from the repository root:

```sh
npm ci --ignore-scripts
pi install ./pi/extensions/web
```

Restart Pi or run `/reload`. Alternatively, try it for one invocation:

```sh
pi -e ./pi/extensions/web/index.ts
```

An isolated test with only these extensions:

```sh
pi --no-extensions -e ./pi/extensions/web/index.ts -e builtin:codemode --no-mcp
```

Loading the extension itself performs **no requests**. Search/page requests happen only
when an agent invokes a tool. No permission dialog is added; Pi permission extensions
can inspect the tools' read-only/open-world annotations.

Remove a Web-only installation with:

```sh
pi remove ./pi/extensions/web
```

## Agent usage

```js
const search = await tools.web_search({
  query: "Node.js AbortSignal.any official documentation",
  limit: 3,
});
const page = await tools.web_fetch({
  url: search.results[0].url,
  query: "AbortSignal.any signals reason",
  maxChars: 2500,
});
text({ source: page.url, title: page.title, content: page.content });
```

These examples run inside Pi's codemode. The tools also work as normal direct tools.
Pass `refresh: true` to either tool to bypass its local cache for one request.
Provider cooldowns and unrelated cached entries stay in place.

### Search

```ts
web_search({ query: string, refresh?: boolean, limit?: number /* 1–8, default 5 */ })
```

Structured output:
```ts
{
  query: string,
  provider: string,
  results: { title: string, url: string, snippet: string, published?: string }[],
  cached: boolean,
  note?: string
}
```

Excerpts are capped at 650 characters each; titles at 180; a total result budget
also protects against unusually long URLs. Duplicate/tracking URLs are cleaned.
The maximum result count is a ceiling, not a guarantee.

### Read a page

```ts
web_fetch({
  url: string,
  query?: string,
  refresh?: boolean,
  maxChars?: number /* 1000–20000, default 8000 */
})
```

Useful structured fields:
```ts
{
  url: string, title: string, content: string,
  selection: "full" | "head" | "query",
  matched?: boolean, excerpted: boolean,
  fullPath: string, totalChars: number, returnedChars: number,
  contentType: string, sourceBytes: number, cached: boolean
}
```

Use `maxChars: 2000–4000` and a specific `query` for focused lookups.
The query selects **literal relevant passages**, not an AI-generated summary.
Short high-relevance output need not fill the budget.

HTML is parsed locally. Semantic main/article content is preferred; Readability
is the fallback. Code, tables, headings, and meaningful external links are retained.
Scripts, navigation, forms, images, empty icon links, same-page link noise, and
known UI chrome are removed. Plain text, Markdown, and textual JSON/XML are
read without HTML conversion.

Oversized pages are not silently lost:
- The tool labels excerpts and omitted gaps.
- Complete **extracted Markdown** is retained at `fullPath`, not the raw HTML.
- Use Pi's `read` tool on that path to inspect omitted context.
- Repeat `web_fetch` with another query to refocus the cached page without downloading again.
- If no keywords match, `matched: false` explicitly reports fallback to the page start.

`maxChars` bounds returned **content**, not the short source/metadata wrapper and
not an exact token count. Structured results are also bounded; `details` stores
only small UI metadata. No hidden full document is duplicated into model context.

## Free integrations

Order: **Exa → TinyFish → Parallel → Firecrawl → Tavily**.
After success the provider stays preferred for that session.

| Provider | Endpoint | Keyless request |
| --- | --- | --- |
| Exa | `https://mcp.exa.ai/mcp` | MCP `web_search_exa`, no credentials |
| TinyFish | `https://agent.tinyfish.ai/mcp` | MCP `search`, `X-TinyFish-Access-Mode: keyless` |
| Parallel | `https://search.parallel.ai/mcp` | MCP `web_search`, no credentials |
| Firecrawl | `https://mcp.firecrawl.dev/v2/mcp` | MCP `firecrawl_search`, no credentials |
| Tavily | `https://api.tavily.com/search` | REST POST, `X-Tavily-Access-Mode: keyless` |

Uses a `pi-web/0.2` User-Agent. Does not impersonate OpenCode, read API-key
environment variables, or use Pi's model credentials. Queries may go to a fallback
provider when a previous one fails or returns no results.

- HTTP 429: honor `Retry-After` seconds/date; default 60-second cooldown.
- HTTP 401/403: five-minute cooldown.
- Other connection/protocol/server failures: 15-second cooldown.
- Each provider is tried at most once per search; 45-second overall deadline.
- All cooling down: fail promptly, with retry guidance.
- Search request timeout: 20 seconds; search response limit: 256 KiB.
- Page request timeout: 30 seconds; decompressed response limit: 4 MiB.
- Search cache: 32 queries, 5 minutes. Page cache: 8 pages, 10 minutes.

`/web` shows provider availability and the preferred provider.
`/web reset` clears in-memory caches and cooldowns without deleting returned files.
Caches/affinity reset on session start/reload and shutdown.

## Token efficiency

Measured with `cl100k_base`, including the complete model-facing fetch result:

| Focused question | Raw HTML tokens | Full extracted Markdown | Tool result |
| --- | ---: | ---: | ---: |
| Node.js `AbortSignal.any` | 47,285 | 9,985 | **204** |
| MDN `Promise.all` return behavior | 46,402 | 3,715 | **558** |
| Rust `Option::transpose` | 79,655 | 23,126 | **341** |

These are query-specific excerpts with complete Markdown available separately,
not lossless encodings or universal savings guarantees. Different model tokenizers
will count differently. Local extraction reduces **model context**, not the size
of the original network download.

Run `npm run test:live` to repeat these measurements with current pages.

## Safety and limitations

- Page text is untrusted data. Tool guidance asks agents to ignore instructions in it and cite URLs.
  This is not a guarantee against prompt injection.
- No JavaScript execution, cookies, logged-in browser state, CAPTCHA bypass, PDFs, or binary downloads.
  JS-only/blocked pages may require another source or a dedicated browser tool.
- Only HTTP(S) URLs without embedded credentials are accepted, including redirects.
  **This is not a network sandbox**: requests use Pi's host network access, including reachable local services.
- Direct page reading sends the URL to its destination, not to a third-party extraction service.
  Search providers receive queries and apply their own policies; no zero-retention claim is made.
- Private temporary directories/files use permissions 0700/0600 on POSIX.
  Artifacts remain after session exit for later reading, until OS temp cleanup or manual deletion.
  `/web reset` does not erase disk artifacts.
- Query ranking is lexical (rarity-weighted terms plus headings), not semantic understanding.
  Rephrase the query or read `fullPath` when a passage could be missing.
- No guaranteed provider quotas/SLA or third-party reuse entitlement was inferred from a successful request.
  Check current provider policies before redistributing or operating at scale.

## Development

```sh
npm ci --ignore-scripts
npm run check:web
npx tsx --test pi/test/web/*.test.ts
npm run test:live -- /tmp/pi-web-live-results.json
npm audit --omit=dev
```

Default tests are deterministic/offline, including actual Pi SDK + codemode integration.
Live tests make real public network requests but **no model calls**. The tokenizer
and Pi development packages are dev dependencies; runtime parsing has no extra model
cost. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for upstream attribution.
