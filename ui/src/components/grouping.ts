import { dayKey, toDate } from "./timeFormat";

export type Author = "user" | "assistant" | "error" | "notice";

export interface RunPosition {
  /** Continues a run of turns by the same author, so it skips the author row. */
  continued: boolean;
  /** Ends its run, so it carries the run's time. */
  endsRun: boolean;
}

/**
 * Places each row in its run of turns by the same author on the same local day: only the first turn
 * of a run shows the author row and only the last shows the time. Errors and notices stand alone.
 */
export function markRuns<T extends { author: Author; timestamp: string }>(
  rows: T[],
): (T & RunPosition)[] {
  let previousAuthor: Author | null = null;
  let previousDay: string | null = null;
  const marked = rows.map((row) => {
    const date = toDate(row.timestamp);
    const day = date ? dayKey(date) : previousDay;
    const continued =
      row.author !== "error" &&
      row.author !== "notice" &&
      row.author === previousAuthor &&
      day === previousDay;
    previousAuthor = row.author;
    previousDay = day;
    return { ...row, continued, endsRun: true };
  });
  marked.forEach((row, index) => {
    row.endsRun = !marked[index + 1]?.continued;
  });
  return marked;
}
