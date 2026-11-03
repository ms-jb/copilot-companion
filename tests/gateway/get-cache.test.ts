import { expect, it } from "vite-plus/test";
import { createGetCache } from "../../gateway/server/get-cache.mts";
import { API } from "../../src/shared/contract.mts";

const headers = { etag: 'W/"a"', "cache-control": "private, no-cache" };

it("keeps one reply per path and serves it only to requests with the same Accept-Encoding", () => {
  let now = 0;
  const cache = createGetCache(() => now);
  cache.set("g1", API.skills, headers, Buffer.from("br-body"), "br, gzip");
  expect(cache.get("g1", API.skills, "br, gzip")?.body.toString()).toBe("br-body");
  expect(cache.get("g1", API.skills, "gzip")).toBeUndefined();
  expect(cache.get("g1", API.skills, "")).toBeUndefined();
  now += 16_000;
  expect(cache.get("g1", API.skills, "br, gzip")).toBeUndefined();
});

it("drops a path's reply on a write and other generations on a new run", () => {
  const cache = createGetCache(() => 0);
  cache.set("g1", API.skills, headers, Buffer.from("x"));
  cache.clear(API.skills);
  expect(cache.get("g1", API.skills)).toBeUndefined();
  cache.set("g1", API.skills, headers, Buffer.from("x"));
  cache.set("g2", API.skills, headers, Buffer.from("y"));
  expect(cache.get("g1", API.skills)).toBeUndefined();
});
