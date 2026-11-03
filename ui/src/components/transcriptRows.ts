// Pure row model for the conversation: what each row shows and when it must re-render.
import type { ActivityItem, SendMode, TranscriptAttachment, TranscriptEntry } from "../shared";
import { markRuns, type RunPosition } from "./grouping";
import { dayKey, toDate } from "./timeFormat";
import { groupTurns, type TurnSteps } from "./working";

/** A message the user just sent that the transcript has not confirmed yet. */
export interface PendingMessage {
  requestId: string;
  messageId?: string;
  text: string;
  state: "sending" | "accepted";
  /** ISO time the user pressed send. */
  createdAt: string;
  attachments?: TranscriptAttachment[];
  mode?: SendMode;
}

interface RowBase {
  key: string;
  /** The row's own timestamp when a day separator goes above it (the local date changed). */
  separator: string | null;
  /** The "N new" line that goes above this row: the first of the replies the reader hadn't seen. */
  unread: string | null;
}
export type TranscriptRow = RowBase &
  (
    | ({ kind: "entry"; entry: TranscriptEntry } & RunPosition)
    | ({ kind: "pending"; message: PendingMessage } & RunPosition)
    | { kind: "activity"; turn: TurnSteps }
  );

type Message = ReturnType<typeof markMessages>[number];

function markMessages(entries: readonly TranscriptEntry[], pending: readonly PendingMessage[]) {
  return markRuns([
    ...entries.map((entry) => ({
      key: entry.id,
      timestamp: entry.timestamp,
      author:
        entry.kind === "user" || entry.kind === "error" || entry.kind === "notice"
          ? entry.kind
          : ("assistant" as const),
      entry,
    })),
    ...pending.map((message) => ({
      key: `pending:${message.requestId}`,
      timestamp: message.createdAt,
      author: "user" as const,
      message,
    })),
  ]);
}

/**
 * Orders entries, unconfirmed sends and activity into rows: runs of turns by one author, one
 * "Working" group per turn right after the user's message that started it (the reply stays outside
 * it), and a day separator wherever the local date changes. `unread` puts its label above the
 * entry it names. `live` marks the newest turn as running.
 */
export function buildRows(
  entries: readonly TranscriptEntry[],
  pending: readonly PendingMessage[],
  activity: readonly ActivityItem[],
  live: boolean,
  unread: { entryId: string; label: string } | null = null,
): TranscriptRow[] {
  const messages = markMessages(entries, pending);
  const turns = groupTurns(entries, activity, live);
  const byAnchor = new Map(turns.flatMap((turn) => (turn.anchorId ? [[turn.anchorId, turn]] : [])));
  // Steps from before any user message sit where their time falls among the messages.
  const loose = turns.find((turn) => turn.anchorId === null);

  type Item = { kind: "message"; message: Message } | { kind: "turn"; turn: TurnSteps };
  const timeline: Item[] = [];
  let looseDone = loose === undefined;
  for (const message of messages) {
    if (!looseDone && loose && message.timestamp > loose.items[0]!.timestamp) {
      timeline.push({ kind: "turn", turn: loose });
      looseDone = true;
    }
    timeline.push({ kind: "message", message });
    const anchored = "entry" in message ? byAnchor.get(message.entry.id) : undefined;
    if (anchored) timeline.push({ kind: "turn", turn: anchored });
  }
  if (!looseDone && loose) timeline.push({ kind: "turn", turn: loose });

  let previousDay: string | null = null;
  return timeline.map((item) => {
    const timestamp =
      item.kind === "message" ? item.message.timestamp : item.turn.items[0]!.timestamp;
    const date = toDate(timestamp);
    const day = date ? dayKey(date) : previousDay;
    const separator = date && day !== previousDay ? timestamp : null;
    previousDay = day;
    if (item.kind === "turn") {
      return {
        kind: "activity",
        key: `activity:${item.turn.anchorId ?? item.turn.items[0]!.id}`,
        separator,
        unread: null,
        turn: item.turn,
      };
    }
    const { key, continued, endsRun } = item.message;
    return "entry" in item.message
      ? {
          kind: "entry",
          key,
          separator,
          unread: unread?.entryId === item.message.entry.id ? unread.label : null,
          entry: item.message.entry,
          continued,
          endsRun,
        }
      : {
          kind: "pending",
          key,
          separator,
          unread: null,
          message: item.message.message,
          continued,
          endsRun,
        };
  });
}

const sameItems = (a: readonly unknown[], b: readonly unknown[]) =>
  a.length === b.length && a.every((value, index) => value === b[index]);

/** True when `a` and `b` render the same: rows are rebuilt on every update, their content rarely. */
export function sameRow(a: TranscriptRow, b: TranscriptRow): boolean {
  if (a.key !== b.key || a.separator !== b.separator || a.unread !== b.unread) return false;
  switch (a.kind) {
    case "entry":
      return (
        b.kind === "entry" &&
        a.entry === b.entry &&
        a.continued === b.continued &&
        a.endsRun === b.endsRun
      );
    case "pending":
      return (
        b.kind === "pending" &&
        a.message === b.message &&
        a.continued === b.continued &&
        a.endsRun === b.endsRun
      );
    case "activity":
      return (
        b.kind === "activity" &&
        sameItems(a.turn.items, b.turn.items) &&
        a.turn.running === b.turn.running &&
        a.turn.startMs === b.turn.startMs &&
        a.turn.endMs === b.turn.endMs &&
        a.turn.latestMs === b.turn.latestMs
      );
  }
}
