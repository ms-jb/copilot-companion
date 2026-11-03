// The pure model of the transcript's "Working" groups: which steps belong to which turn, the
// group's label and its elapsed time, and how each step reads on one line.
import type { ActivityItem, ToolItem, TranscriptEntry } from "../shared";

export interface TurnSteps {
  /** The user entry the turn started with; null for steps that precede every user entry. */
  anchorId: string | null;
  items: ActivityItem[];
  /** When the turn began (the user's message, else the first step), in ms; null if unreadable. */
  startMs: number | null;
  /** When the work ended: the final reply began, else the last step finished; null while unknown. */
  endMs: number | null;
  /** The newest time known for the turn, in ms: what a running timer counts up from. */
  latestMs: number | null;
  /** This is the newest turn and the session is working on it. */
  running: boolean;
}

const time = (timestamp: string): number | null => {
  const ms = Date.parse(timestamp);
  return Number.isFinite(ms) ? ms : null;
};

/** When a step finished, or began if it is still running or has no duration. */
export function stepEndMs(item: ActivityItem): number | null {
  const start = time(item.timestamp);
  if (start === null) return null;
  return item.kind === "tool" && item.durationMs !== undefined ? start + item.durationMs : start;
}

const latest = (values: readonly (number | null)[]): number | null =>
  values.reduce<number | null>(
    (best, value) => (value !== null && (best === null || value > best) ? value : best),
    null,
  );

/**
 * Gathers the steps of each turn: a turn runs from a user message to the next one, and a step
 * belongs to the last user message at or before it (an entry wins a tie, as in the transcript).
 * `live` marks the newest turn as running.
 */
export function groupTurns(
  entries: readonly TranscriptEntry[],
  activity: readonly ActivityItem[],
  live: boolean,
): TurnSteps[] {
  if (activity.length === 0) return [];
  const users = entries.flatMap((entry, index) => (entry.kind === "user" ? [index] : []));
  const byAnchor = new Map<number, ActivityItem[]>();
  for (const item of activity) {
    let anchor = -1;
    for (const index of users) {
      if (entries[index]!.timestamp <= item.timestamp) anchor = index;
      else break;
    }
    const items = byAnchor.get(anchor);
    if (items) items.push(item);
    else byAnchor.set(anchor, [item]);
  }
  const newestTurn = users.length > 0 ? users[users.length - 1]! : -1;
  return [...byAnchor.entries()]
    .sort(([a], [b]) => a - b)
    .map(([anchor, items]) => {
      const user = anchor >= 0 ? entries[anchor]! : null;
      const next = users.find((index) => index > anchor);
      const turn = entries.slice(anchor + 1, next ?? entries.length);
      const replies = turn.filter((entry) => entry.kind === "assistant");
      const startMs = time(user?.timestamp ?? items[0]!.timestamp);
      const stepsEnd = latest(items.map(stepEndMs));
      const replyStart = replies.length > 0 ? time(replies[replies.length - 1]!.timestamp) : null;
      const running = live && anchor === newestTurn;
      return {
        anchorId: user?.id ?? null,
        items,
        startMs,
        endMs: running ? null : (replyStart ?? stepsEnd),
        latestMs: latest([stepsEnd, ...turn.map((entry) => time(entry.timestamp))]),
        running,
      };
    });
}

/** 42s, 1m 42s, 1h 2m. */
export function formatWork(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/**
 * How long a running turn has worked: the time between its start and the newest time the host has
 * reported, plus how long ago, on this page's own clock, that was learned. Neither clock is
 * compared with the other, so a phone whose time differs from the host's still counts correctly.
 */
export function liveElapsedMs(
  startMs: number | null,
  latestMs: number | null,
  sinceLearnedMs: number,
): number | null {
  if (startMs === null || latestMs === null) return null;
  return Math.max(0, latestMs - startMs) + Math.max(0, sinceLearnedMs);
}

/** The group's label: "Working · 1m 42s" while it runs, "Worked for 1m 42s" after. */
export function workingLabel(running: boolean, elapsedMs: number | null): string {
  if (running) return elapsedMs === null ? "Working" : `Working · ${formatWork(elapsedMs)}`;
  return elapsedMs === null ? "Worked" : `Worked for ${formatWork(elapsedMs)}`;
}

/** The elapsed time of a finished turn; null when its times can't be read or run backwards. */
export function finishedElapsedMs(turn: Pick<TurnSteps, "startMs" | "endMs">): number | null {
  if (turn.startMs === null || turn.endMs === null || turn.endMs < turn.startMs) return null;
  return turn.endMs - turn.startMs;
}

export type StepKind = "shell" | "file" | "search" | "web" | "agent" | "tool";

/** What sort of step a tool call is, for its icon. */
export function toolKind(name: string): StepKind {
  const tool = name.toLowerCase();
  if (/^(web_|.*fetch|browser|http)/.test(tool)) return "web";
  if (/(^|_)(powershell|bash|shell|sh|terminal|command)(_|$)/.test(tool)) return "shell";
  if (/(^|_)(agent|agents|task)(_|$)/.test(tool)) return "agent";
  if (/(grep|glob|search|find|query|lookup)/.test(tool)) return "search";
  if (/(^|_)(view|read|create|edit|write|patch|str_replace)(_|$)/.test(tool)) return "file";
  return "tool";
}

const humanize = (name: string) => {
  const words = name.replace(/[_-]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : name;
};

/** The one line a tool call shows: what it is for, or its title and the target it works on. */
export function toolText(item: ToolItem): string {
  const base = item.title ?? humanize(item.name);
  const detail = item.state === "running" ? (item.progress ?? item.detail) : item.detail;
  if (!detail) return base;
  // A command's own description reads better alone, as in the Copilot app.
  if (toolKind(item.name) === "shell") return detail;
  return base.includes(detail) ? base : `${base} ${detail}`;
}

/** A language badge for a file the step touches ("TS", "JS"), from the end of its target. */
export function fileBadge(detail: string | undefined): "TS" | "JS" | null {
  const extension = /\.([a-z0-9]+)\s*$/i.exec(detail ?? "")?.[1]?.toLowerCase();
  if (extension === "ts" || extension === "tsx" || extension === "mts") return "TS";
  if (extension === "js" || extension === "jsx" || extension === "mjs" || extension === "cjs") {
    return "JS";
  }
  return null;
}
