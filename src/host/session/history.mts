import type { SessionEventLike } from "../../shared/transcript.mts";
import { readWithTimeout } from "../read-timeout.mts";

export interface EventLogLike {
  read?: (params: {
    direction: "backward";
    view: "replay";
    max: number;
    cursor?: string;
  }) => Promise<unknown>;
}

/** Read a small recent window without asking the SDK to materialize the full history. */
export async function readRecentHistory(
  eventLog: EventLogLike | undefined,
): Promise<SessionEventLike[]> {
  if (!eventLog?.read) throw new Error("Recent session history is unavailable.");
  const pages: SessionEventLike[][] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 4; page++) {
    const result = await readWithTimeout(
      () =>
        eventLog.read!({
          direction: "backward",
          view: "replay",
          max: 1000,
          ...(cursor ? { cursor } : {}),
        }),
      5000,
    );
    if (!result || typeof result !== "object") throw new Error("Invalid session history response.");
    const row = result as Record<string, unknown>;
    if (
      !Array.isArray(row.events) ||
      typeof row.cursor !== "string" ||
      typeof row.hasMore !== "boolean" ||
      row.cursorStatus !== "ok" ||
      (row.hasMore && (!row.cursor || row.cursor === cursor))
    ) {
      throw new Error("Invalid or expired session history response.");
    }
    pages.unshift(row.events as SessionEventLike[]);
    if (!row.hasMore) break;
    cursor = row.cursor;
  }
  return pages.flat();
}
