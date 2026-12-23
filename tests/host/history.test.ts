import { describe, expect, it, vi } from "vite-plus/test";
import { readRecentHistory } from "../../src/host/session/history.mts";

const event = (id: string) => ({ id, type: "user.message", timestamp: "2026-01-01T00:00:00Z" });

describe("bounded session history", () => {
  it("reads a bounded number of backward pages in chronological order", async () => {
    const read = vi.fn(async ({ cursor }: { cursor?: string }) => ({
      events: [event(cursor ?? "newest")],
      cursor: cursor ? `${cursor}-older` : "older",
      cursorStatus: "ok",
      hasMore: true,
    }));
    const history = await readRecentHistory({ read });
    expect(read).toHaveBeenCalledTimes(4);
    expect(read).toHaveBeenNthCalledWith(1, {
      direction: "backward",
      view: "replay",
      max: 1000,
    });
    expect(history.map((item) => item.id)).toEqual([
      "older-older-older",
      "older-older",
      "older",
      "newest",
    ]);
  });

  it("fails safely when the RPC is missing, fails, or expires", async () => {
    await expect(readRecentHistory(undefined)).rejects.toThrow();
    await expect(
      readRecentHistory({
        read: async () => {
          throw new Error("failed");
        },
      }),
    ).rejects.toThrow();
    await expect(
      readRecentHistory({
        read: async () => ({ events: [], cursor: "x", cursorStatus: "expired", hasMore: false }),
      }),
    ).rejects.toThrow();
  });
});
