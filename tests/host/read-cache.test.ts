import { expect, it, vi } from "vite-plus/test";
import { createReadCache } from "../../src/host/read-cache.mts";
import { deferred } from "./fixtures";

function setup(read: () => Promise<number> | number) {
  let now = 1000;
  const cache = createReadCache({
    read,
    ttlMs: 100,
    maxStaleMs: 1000,
    retryMs: 50,
    now: () => now,
  });
  return { cache, advance: (ms: number) => (now += ms) };
}

it("shares one read, then answers from memory while fresh", async () => {
  const wait = deferred<number>();
  const read = vi.fn(() => wait.promise);
  const { cache } = setup(read);
  const first = cache.get();
  expect(cache.get()).toBe(first);
  wait.resolve(1);
  expect(await first).toBe(1);
  expect(await cache.get()).toBe(1);
  expect(read).toHaveBeenCalledTimes(1);
});

it("serves the stale value at once and refreshes once in the background", async () => {
  let value = 1;
  const wait = deferred<number>();
  const read = vi.fn(() => (value === 1 ? Promise.resolve(1) : wait.promise));
  const { cache, advance } = setup(read);
  await cache.get();
  value = 2;
  advance(150);
  expect(await cache.get()).toBe(1);
  expect(await cache.get()).toBe(1);
  expect(read).toHaveBeenCalledTimes(2);
  wait.resolve(2);
  await vi.waitFor(async () => expect(await cache.get()).toBe(2));
});

it("keeps the stale value when a refresh fails, retries after the backoff, and never calls it fresh", async () => {
  const read = vi
    .fn<() => Promise<number>>()
    .mockResolvedValueOnce(1)
    .mockRejectedValueOnce(new Error("x"));
  const { cache, advance } = setup(read);
  await cache.get();
  advance(150);
  expect(await cache.get()).toBe(1);
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  await Promise.resolve();
  advance(10);
  expect(await cache.get()).toBe(1);
  expect(read).toHaveBeenCalledTimes(2);
  read.mockResolvedValueOnce(3);
  advance(60);
  expect(await cache.get()).toBe(1);
  await vi.waitFor(async () => expect(await cache.get()).toBe(3));
});

it("makes callers wait when empty or older than the stale limit, and rejects on failure", async () => {
  const read = vi.fn<() => Promise<number>>().mockResolvedValueOnce(1).mockResolvedValueOnce(2);
  const { cache, advance } = setup(read);
  expect(await cache.get()).toBe(1);
  advance(1500);
  expect(await cache.get()).toBe(2);
  advance(1500);
  read.mockRejectedValueOnce(new Error("down"));
  await expect(cache.get()).rejects.toThrow("down");
  const thrown = setup(() => {
    throw new Error("sync");
  });
  await expect(thrown.cache.get()).rejects.toThrow("sync");
});

it("does not let a refresh that began earlier overwrite a newer set()", async () => {
  const wait = deferred<number>();
  const read = vi
    .fn<() => Promise<number>>()
    .mockResolvedValueOnce(1)
    .mockReturnValueOnce(wait.promise);
  const { cache, advance } = setup(read);
  await cache.get();
  advance(150);
  await cache.get();
  cache.set(5);
  wait.resolve(2);
  await Promise.resolve();
  await Promise.resolve();
  expect(await cache.get()).toBe(5);
});
