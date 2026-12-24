/**
 * In-memory sliding-window limiter. Per server instance only, so it is a guard against bursts
 * and runaway clients, not an exact quota (exact quotas live in the database, like llm_usage).
 */
export interface Limiter {
  /** Takes one use for `key`; false when the key is over its limit for the window. */
  take(key: string, now?: number): boolean;
}

export function createLimiter(max: number, windowMs: number): Limiter {
  const hits = new Map<string, number[]>();
  return {
    take(key, now = Date.now()) {
      const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
      if (recent.length >= max) {
        hits.set(key, recent);
        return false;
      }
      recent.push(now);
      hits.set(key, recent);
      // Keep the map small: drop keys with nothing in the window now and then.
      if (hits.size > 5000)
        for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
      return true;
    },
  };
}
