export type Fetch = typeof globalThis.fetch;

export class WebError extends Error {
  constructor(
    readonly kind: "http" | "network" | "timeout" | "too_large" | "protocol" | "unsupported" | "empty",
    message: string,
    readonly status?: number,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "WebError";
  }
}

export function httpUrl(value: string) {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("Only HTTP(S) URLs are supported");
  if (url.username || url.password) throw new Error("URLs containing credentials are not supported");
  if (url.href.length > 4096) throw new Error("URL exceeds 4096 characters");
  url.hash = "";
  return url;
}

export function retryAfter(value: string | null, now = Date.now()) {
  if (!value?.trim()) return 60_000;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return seconds >= 0 ? seconds * 1000 : 60_000;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - now) : 60_000;
}

export async function requestText(
  fetcher: Fetch,
  address: string,
  options: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
    maxBytes?: number;
    textual?: boolean;
  } = {},
) {
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 20_000);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  const maxBytes = options.maxBytes ?? 256 * 1024;
  let url = httpUrl(address);
  let method = options.method ?? "GET";
  let body = options.body;
  try {
    for (let redirects = 0; redirects <= 5; redirects++) {
      signal.throwIfAborted();
      const response = await fetcher(url, {
        method,
        body,
        headers: { "User-Agent": "pi-web/0.2", ...options.headers },
        redirect: "manual",
        signal,
      });
      if ([301, 302, 303, 307, 308].includes(response.status) && response.headers.has("location")) {
        await response.body?.cancel();
        if (redirects === 5) throw new WebError("http", "Too many redirects");
        url = httpUrl(new URL(response.headers.get("location")!, url).href);
        if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === "POST")) {
          method = "GET";
          body = undefined;
        }
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new WebError(
          "http",
          `${url.hostname}: HTTP ${response.status}`,
          response.status,
          response.status === 429 ? retryAfter(response.headers.get("retry-after")) : undefined,
        );
      }
      const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
      if (
        options.textual &&
        contentType &&
        !/^(text\/|application\/(?:json|[^;]+\+json|xml|[^;]+\+xml|xhtml\+xml|javascript))/.test(contentType)
      ) {
        await response.body?.cancel();
        throw new WebError(
          "unsupported",
          `Unsupported content type: ${contentType.split(";")[0]}. Use a dedicated tool for PDFs, images, or downloads.`,
        );
      }
      if (Number(response.headers.get("content-length")) > maxBytes) {
        await response.body?.cancel();
        throw new WebError("too_large", `Response exceeds ${maxBytes} bytes`);
      }
      const reader = response.body?.getReader();
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      if (reader) {
        try {
          while (true) {
            const part = await reader.read();
            if (part.done) break;
            bytes += part.value.byteLength;
            if (bytes > maxBytes) throw new WebError("too_large", `Response exceeds ${maxBytes} bytes`);
            chunks.push(part.value);
          }
        } finally {
          await reader.cancel().catch(() => {});
          reader.releaseLock();
        }
      }
      const charset = contentType.match(/charset=["']?([^;"'\s]+)/)?.[1] ?? "utf-8";
      const decoder = (() => {
        try {
          return new TextDecoder(charset);
        } catch {
          return new TextDecoder();
        }
      })();
      return { text: decoder.decode(Buffer.concat(chunks)), bytes, url: url.href, contentType };
    }
    throw new WebError("http", "Too many redirects");
  } catch (error) {
    options.signal?.throwIfAborted();
    if (error instanceof WebError) throw error;
    if (timeout.aborted) throw new WebError("timeout", "Web request timed out");
    throw new WebError("network", "Web request failed (connection or DNS error)");
  }
}

export function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new WebError("protocol", "Provider returned an invalid object");
  return value as Record<string, unknown>;
}

export function mcpResult(body: string) {
  const payloads = body.trimStart().startsWith("{")
    ? [body]
    : body
        .split(/\r?\n\r?\n/)
        .map((event) =>
          event
            .split(/\r?\n/)
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trimStart())
            .join("\n"),
        )
        .filter(Boolean);
  for (const payload of payloads) {
    if (payload === "[DONE]") continue;
    let message: Record<string, unknown>;
    try {
      message = object(JSON.parse(payload));
    } catch {
      throw new WebError("protocol", "Provider returned invalid JSON or SSE");
    }
    if (message.error) {
      // Do not echo arbitrary provider errors or request URLs into the agent context.
      throw new WebError("protocol", "MCP provider returned a JSON-RPC error");
    }
    if (!message.result) continue;
    const result = object(message.result);
    if (result.isError === true) throw new WebError("protocol", "MCP provider reported a tool error");
    return result;
  }
  throw new WebError("protocol", "MCP provider returned no result");
}

export function mcpText(result: Record<string, unknown>) {
  if (!Array.isArray(result.content)) throw new WebError("protocol", "MCP result has no content");
  const texts = result.content.flatMap((item: unknown) => {
    const part = object(item);
    return part.type === "text" && typeof part.text === "string" ? [part.text] : [];
  });
  if (!texts.length) throw new WebError("protocol", "MCP result has no text");
  return texts.join("\n");
}
