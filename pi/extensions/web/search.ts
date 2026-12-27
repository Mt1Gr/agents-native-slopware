import { Cache } from "./cache.ts";
import { WebError } from "./http.ts";
import { cleanText, createProviders, type Provider, type ProviderID, type SearchResult } from "./providers.ts";

export type SearchResponse = {
  query: string;
  provider: ProviderID;
  results: SearchResult[];
  cached: boolean;
  note?: string;
};

export class SearchService {
  private cache: Cache<Omit<SearchResponse, "cached">>;
  private cooldowns = new Map<ProviderID, number>();
  private preferred?: ProviderID;

  constructor(
    private providers: Provider[] = createProviders(),
    private now = Date.now,
  ) {
    this.cache = new Cache(32, 5 * 60_000, now);
  }

  reset() {
    this.cache.clear();
    this.cooldowns.clear();
    this.preferred = undefined;
  }

  status() {
    return this.providers.map((provider) => ({
      provider: provider.id,
      preferred: this.preferred === provider.id,
      cooldownSeconds: Math.max(0, Math.ceil(((this.cooldowns.get(provider.id) ?? 0) - this.now()) / 1000)),
    }));
  }

  async search(
    query: string,
    options: {
      limit?: number;
      refresh?: boolean;
      signal?: AbortSignal;
      onProvider?: (provider: ProviderID) => void;
    } = {},
  ): Promise<SearchResponse> {
    const { limit = 5, refresh, signal, onProvider } = options;
    signal?.throwIfAborted();
    query = cleanText(query);
    if (!query || query.length > 1000) throw new Error("Search query must contain 1–1000 characters");
    if (!Number.isInteger(limit) || limit < 1 || limit > 8) throw new Error("Search limit must be between 1 and 8");
    const key = JSON.stringify([query, limit]);
    const cached = this.cache.get(key, refresh);
    if (cached) return { ...cached, cached: true };
    const deadline = AbortSignal.timeout(45_000);
    const operation = signal ? AbortSignal.any([signal, deadline]) : deadline;
    const providers = [...this.providers].sort(
      (a, b) => Number(b.id === this.preferred) - Number(a.id === this.preferred),
    );
    const errors: string[] = [];
    let empty: SearchResponse | undefined;
    for (const provider of providers) {
      signal?.throwIfAborted();
      if (deadline.aborted) break;
      if ((this.cooldowns.get(provider.id) ?? 0) > this.now()) continue;
      onProvider?.(provider.id);
      try {
        const results = await provider.search(query, limit, operation);
        if (!results.length) {
          empty ??= {
            query,
            provider: provider.id,
            results,
            cached: false,
            note: "No search results. Try a more specific query.",
          };
          continue;
        }
        // A concurrent request may already have rate limited this provider.
        if ((this.cooldowns.get(provider.id) ?? 0) <= this.now()) this.preferred = provider.id;
        const response = { query, provider: provider.id, results };
        this.cache.set(key, response);
        return { ...response, cached: false };
      } catch (error) {
        signal?.throwIfAborted();
        if (deadline.aborted) break;
        const failure = error instanceof WebError ? error : new WebError("protocol", "Invalid provider response");
        const cooldown =
          failure.status === 429
            ? (failure.retryAfterMs ?? 60_000)
            : failure.status === 401 || failure.status === 403
              ? 5 * 60_000
              : 15_000;
        // Another in-flight search may already have received a longer Retry-After.
        this.cooldowns.set(provider.id, Math.max(this.cooldowns.get(provider.id) ?? 0, this.now() + cooldown));
        errors.push(`${provider.id}: ${failure.message}`);
      }
    }
    if (empty) return empty;
    const cooling = this.status().filter((item) => item.cooldownSeconds > 0);
    const retry = cooling.length ? Math.min(...cooling.map((item) => item.cooldownSeconds)) : 15;
    throw new Error(
      `Free web search is temporarily unavailable. Retry in about ${retry}s. ${errors.join("; ")}`.trim(),
    );
  }
}
