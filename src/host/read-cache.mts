/**
 * An in-memory copy of one slow read, shared by every request.
 *
 * - Fresh (younger than `ttlMs`): answered at once.
 * - Stale (older than `ttlMs`, younger than `maxStaleMs`): the old value is answered at once and one
 *   background refresh starts. A failed refresh keeps the old value and is retried after `retryMs`;
 *   it never counts as a fresh read.
 * - Empty or too old: the caller waits for the single shared read.
 *
 * `set` publishes a newer value (for example when a slow source finishes late); a refresh that
 * started before it can no longer overwrite it. Keep one cache per account or scope, and cache
 * only what is safe to show again.
 */
export interface ReadCache<T> {
  get(): Promise<T>;
  set(value: T): void;
}

export function createReadCache<T>({
  read,
  ttlMs,
  maxStaleMs = ttlMs * 4,
  retryMs = 5000,
  now = Date.now,
}: {
  read: () => Promise<T> | T;
  ttlMs: number;
  maxStaleMs?: number;
  retryMs?: number;
  now?: () => number;
}): ReadCache<T> {
  let hasValue = false;
  let value: T;
  let readAt = 0;
  let retryAt = 0;
  let revision = 0;
  let flight: Promise<T> | undefined;

  function publish(next: T): void {
    value = next;
    hasValue = true;
    readAt = now();
    retryAt = 0;
    revision += 1;
  }

  function refresh(): Promise<T> {
    if (flight) return flight;
    const started = revision;
    const current: Promise<T> = new Promise<T>((resolve) => resolve(read()))
      .then((next) => {
        if (revision !== started) return value;
        publish(next);
        return next;
      })
      .catch((error: unknown) => {
        retryAt = now() + retryMs;
        throw error;
      })
      .finally(() => {
        if (flight === current) flight = undefined;
      });
    flight = current;
    return current;
  }

  return {
    get() {
      const age = now() - readAt;
      if (hasValue && age < ttlMs) return Promise.resolve(value);
      if (hasValue && age < maxStaleMs) {
        if (!flight && now() >= retryAt) refresh().catch(() => {});
        return Promise.resolve(value);
      }
      return refresh();
    },
    set: publish,
  };
}
