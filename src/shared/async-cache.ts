/** Bounded LRU cache that also coalesces concurrent requests. */
export class AsyncCache<T> {
  private entries = new Map<string, Promise<T>>();
  private capacity: number;

  constructor(capacity: number) {
    if (!Number.isInteger(capacity) || capacity < 1) throw new Error("Invalid cache capacity");
    this.capacity = capacity;
  }

  get(key: string, load: () => Promise<T>): Promise<T> {
    const cached = this.entries.get(key);
    if (cached) {
      this.entries.delete(key);
      this.entries.set(key, cached);
      return cached;
    }
    const request = Promise.resolve().then(load).catch((error) => {
      // A cleared/evicted request must not delete a newer request for the same key.
      if (this.entries.get(key) === request) this.entries.delete(key);
      throw error;
    });
    this.entries.set(key, request);
    if (this.entries.size > this.capacity) this.entries.delete(this.entries.keys().next().value!);
    return request;
  }

  clear(): void {
    this.entries.clear();
  }
}
