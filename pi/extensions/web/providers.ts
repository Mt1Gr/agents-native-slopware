import { type Fetch, mcpResult, mcpText, object, requestText, WebError } from "./http.ts";

export const providerIDs = ["exa", "tinyfish", "parallel", "firecrawl", "tavily"] as const;
export type ProviderID = (typeof providerIDs)[number];
export type SearchResult = { url: string; title: string; snippet: string; published?: string };
export interface Provider {
  id: ProviderID;
  search(query: string, limit: number, signal?: AbortSignal): Promise<SearchResult[]>;
}

const endpoints: Record<ProviderID, string> = {
  exa: "https://mcp.exa.ai/mcp",
  parallel: "https://search.parallel.ai/mcp",
  firecrawl: "https://mcp.firecrawl.dev/v2/mcp",
  tinyfish: "https://agent.tinyfish.ai/mcp",
  tavily: "https://api.tavily.com/search",
};

export function clip(text: string, limit: number) {
  if (text.length <= limit) return text;
  const prefix = text.slice(0, Math.max(0, limit - 1));
  return prefix.replace(/[\uD800-\uDBFF]$/, "") + "…";
}

export function cleanText(value: string) {
  return (
    value
      // biome-ignore lint/suspicious/noControlCharactersInRegex: Discard control bytes from provider output.
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u001B]/g, "")
      .replace(/\s+/g, " ")
      .trim()
  );
}

export function cleanUrl(value: string) {
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.href.length > 2048)
      return undefined;
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_|fbclid$|gclid$|msclkid$)/i.test(key)) url.searchParams.delete(key);
    }
    return url.href;
  } catch {
    return undefined;
  }
}

function normalized(rows: unknown, limit: number, contentKey: string, dateKey?: string): SearchResult[] {
  if (!Array.isArray(rows)) throw new WebError("protocol", "Provider response has no results array");
  const seen = new Set<string>();
  const results = rows
    .flatMap((row: unknown) => {
      const item = object(row);
      if (typeof item.url !== "string") throw new WebError("protocol", "Search result has no URL");
      const url = cleanUrl(item.url);
      if (!url || seen.has(url.replace(/#.*$/, ""))) return [];
      seen.add(url.replace(/#.*$/, ""));
      const content = item[contentKey];
      const text = Array.isArray(content)
        ? content.filter((value): value is string => typeof value === "string").join("\n")
        : typeof content === "string"
          ? content
          : "";
      const date = dateKey ? item[dateKey] : undefined;
      const timestamp = typeof date === "string" ? Date.parse(date) : NaN;
      return [
        {
          url,
          title: clip(cleanText(typeof item.title === "string" ? item.title : url), 180),
          snippet: clip(cleanText(text), 650),
          ...(Number.isFinite(timestamp) ? { published: new Date(timestamp).toISOString().slice(0, 10) } : {}),
        },
      ];
    })
    .slice(0, limit);
  let used = 0;
  return results.filter((result) => {
    used += result.url.length + result.title.length + result.snippet.length + 64;
    return used <= 9000;
  });
}

export function parseProvider(id: ProviderID, response: string, limit: number) {
  if (id === "tavily") return normalized(object(JSON.parse(response)).results, limit, "content", "published_date");
  const result = mcpResult(response);
  if (id === "parallel") {
    const structured = result.structuredContent
      ? object(result.structuredContent)
      : object(JSON.parse(mcpText(result)));
    return normalized(structured.results, limit, "excerpts", "publish_date");
  }
  const text = mcpText(result);
  if (id === "exa") {
    const rows = text.split(/\r?\n\r?\n---\r?\n\r?\n/).flatMap((block) => {
      const url = block.match(/^URL:\s*(.+)$/m)?.[1]?.trim();
      if (!url) return [];
      return [
        {
          url,
          title: block.match(/^Title:\s*(.+)$/m)?.[1]?.trim(),
          published: block.match(/^Published:\s*(.+)$/m)?.[1]?.trim(),
          content: block.match(/^(?:Highlights|Text):\s*\n?([\s\S]*)$/m)?.[1]?.trim(),
        },
      ];
    });
    if (!rows.length && text.trim() && !/no (?:search )?results/i.test(text))
      throw new WebError("protocol", "Exa returned an unrecognized result format");
    return normalized(rows, limit, "content", "published");
  }
  const data = object(JSON.parse(text));
  if (id === "tinyfish") return normalized(data.results, limit, "snippet");
  if (data.success === false) throw new WebError("protocol", "Firecrawl search was unsuccessful");
  return normalized(object(data.data).web, limit, "description");
}

export function createProviders(fetcher: Fetch = globalThis.fetch): Provider[] {
  return providerIDs.map((id) => ({
    id,
    async search(query, limit, signal) {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      };
      if (id === "tinyfish") headers["X-TinyFish-Access-Mode"] = "keyless";
      if (id === "tavily") headers["X-Tavily-Access-Mode"] = "keyless";
      const params = {
        exa: { name: "web_search_exa", arguments: { query, numResults: limit } },
        parallel: { name: "web_search", arguments: { objective: query, search_queries: [query] } },
        firecrawl: { name: "firecrawl_search", arguments: { query, limit } },
        tinyfish: { name: "search", arguments: { query } },
      };
      const payload =
        id === "tavily"
          ? { query, search_depth: "basic", chunks_per_source: 3, max_results: limit }
          : { jsonrpc: "2.0", id: 1, method: "tools/call", params: params[id] };
      const response = await requestText(fetcher, endpoints[id], {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal,
      });
      try {
        return parseProvider(id, response.text, limit);
      } catch (error) {
        if (error instanceof WebError) throw error;
        throw new WebError("protocol", `${id} returned malformed search data`);
      }
    },
  }));
}
