/** Bounded, lazy-expiring LRU. No background resources or cross-session persistence. */
export class Cache<T> {
  private entries = new Map<string, { value: T; until: number }>();
  constructor(
    private capacity: number,
    private ttl: number,
    private now = Date.now,
  ) {}
  get(key: string, refresh = false) {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    this.entries.delete(key);
    if (refresh || entry.until <= this.now()) return undefined;
    this.entries.set(key, entry);
    return entry.value;
  }
  set(key: string, value: T) {
    this.entries.delete(key);
    this.entries.set(key, { value, until: this.now() + this.ttl });
    while (this.entries.size > this.capacity) this.entries.delete(this.entries.keys().next().value!);
  }
  clear() {
    this.entries.clear();
  }
}
