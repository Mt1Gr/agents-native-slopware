import { createHash } from "node:crypto";
import { mkdtemp, writeFile, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Cache } from "./cache.ts";
import { extractPage, selectContent } from "./extract.ts";
import { type Fetch, httpUrl, requestText } from "./http.ts";

type Page = {
  url: string;
  title: string;
  markdown: string;
  fullPath: string;
  sourceBytes: number;
  contentType: string;
};
export type FetchResponse = Omit<Page, "markdown"> & {
  content: string;
  selection: "full" | "head" | "query";
  matched?: boolean;
  excerpted: boolean;
  totalChars: number;
  returnedChars: number;
  cached: boolean;
};

export class FetchService {
  private cache = new Cache<Page>(8, 10 * 60_000);
  private directory?: Promise<string>;
  constructor(private fetcher: Fetch = globalThis.fetch) {}

  async fetch(
    url: string,
    options: { query?: string; maxChars?: number; refresh?: boolean; signal?: AbortSignal } = {},
  ): Promise<FetchResponse> {
    options.signal?.throwIfAborted();
    // Validate before performing network work.
    selectContent("", options.maxChars ?? 8000, options.query);
    const key = httpUrl(url).href;
    const existing = this.cache.get(key, options.refresh);
    const page = existing ?? (await this.load(key, options.signal));
    const selection = selectContent(page.markdown, options.maxChars ?? 8000, options.query);
    return {
      url: page.url,
      title: page.title,
      fullPath: page.fullPath,
      sourceBytes: page.sourceBytes,
      contentType: page.contentType,
      ...selection,
      excerpted: selection.selection !== "full",
      totalChars: page.markdown.length,
      returnedChars: selection.content.length,
      cached: Boolean(existing),
    };
  }

  private async load(url: string, signal?: AbortSignal): Promise<Page> {
    const response = await requestText(this.fetcher, url, {
      headers: { Accept: "text/markdown, text/plain;q=0.9, text/html;q=0.8, application/json;q=0.7" },
      signal,
      timeoutMs: 30_000,
      maxBytes: 4 * 1024 * 1024,
      textual: true,
    });
    signal?.throwIfAborted();
    const extracted = extractPage(response.text, response.contentType, response.url);
    signal?.throwIfAborted();
    // Create private artifacts lazily, never in the extension factory. Keep them after shutdown
    // so resumed conversations can still read paths previously returned by the tool.
    this.directory ??= mkdtemp(join(tmpdir(), "pi-web-")).then(async (directory) => {
      await chmod(directory, 0o700);
      return directory;
    });
    const directory = await this.directory;
    const filename =
      createHash("sha256")
        .update(response.url + "\n" + extracted.markdown)
        .digest("hex")
        .slice(0, 24) + ".md";
    const fullPath = join(directory, filename);
    await writeFile(fullPath, extracted.markdown + "\n", { mode: 0o600 });
    const page = {
      url: response.url,
      ...extracted,
      fullPath,
      sourceBytes: response.bytes,
      contentType: response.contentType,
    };
    this.cache.set(url, page);
    return page;
  }
}
