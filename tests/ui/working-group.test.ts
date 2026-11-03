import { expect, it } from "vite-plus/test";
import type { ActivityItem, ToolItem, TranscriptEntry } from "../../src/shared/contract.mts";
import { buildRows, sameRow } from "../../ui/src/components/transcriptRows";
import {
  fileBadge,
  finishedElapsedMs,
  formatWork,
  groupTurns,
  liveElapsedMs,
  toolKind,
  toolText,
  workingLabel,
} from "../../ui/src/components/working";

const at = (clock: string) => `2026-10-17T${clock}Z`;
const user = (id: string, clock: string): TranscriptEntry => ({
  id,
  kind: "user",
  text: id,
  timestamp: at(clock),
});
const reply = (id: string, clock: string): TranscriptEntry => ({
  id,
  kind: "assistant",
  text: id,
  timestamp: at(clock),
});
const tool = (id: string, clock: string, over: Partial<ToolItem> = {}): ToolItem => ({
  id: `tool:${id}`,
  kind: "tool",
  name: "view",
  state: "succeeded",
  timestamp: at(clock),
  ...over,
});
const thought = (id: string, clock: string, streaming = false): ActivityItem => ({
  id: `reasoning:${id}`,
  kind: "reasoning",
  text: "hm",
  timestamp: at(clock),
  streaming,
});

it("folds a turn's thinking and tools into one group right after its user message", () => {
  const entries = [user("u1", "10:00:00"), reply("a1", "10:00:30"), reply("a2", "10:01:42")];
  const steps = [thought("r1", "10:00:01"), tool("t1", "10:00:05"), tool("t2", "10:00:40")];
  const rows = buildRows(entries, [], steps, false);
  expect(rows.map((row) => row.key)).toEqual(["u1", "activity:u1", "a1", "a2"]);
  const group = rows[1]!;
  expect(group.kind === "activity" && group.turn.items.map((item) => item.id)).toEqual([
    "reasoning:r1",
    "tool:t1",
    "tool:t2",
  ]);
});

it("keeps each turn's steps with their own turn and the reply outside the group", () => {
  const entries = [
    user("u1", "10:00:00"),
    reply("a1", "10:00:20"),
    user("u2", "10:05:00"),
    reply("a2", "10:05:30"),
  ];
  const steps = [thought("r1", "10:00:02"), thought("r2", "10:05:01"), tool("t2", "10:05:02")];
  const rows = buildRows(entries, [], steps, false);
  expect(rows.map((row) => row.key)).toEqual([
    "u1",
    "activity:u1",
    "a1",
    "u2",
    "activity:u2",
    "a2",
  ]);
  const turns = groupTurns(entries, steps, false);
  expect(turns.map((turn) => turn.items.length)).toEqual([1, 2]);
});

it("places steps that precede every user message by their time", () => {
  const entries = [reply("a0", "09:00:10"), user("u1", "10:00:00")];
  const rows = buildRows(entries, [], [thought("early", "09:00:05")], false);
  expect(rows.map((row) => row.key)).toEqual(["activity:reasoning:early", "a0", "u1"]);
  const late = buildRows(entries, [], [thought("odd", "08:00:00")], false);
  expect(late[0]!.key).toBe("activity:reasoning:odd");
});

it("marks only the newest turn as running while the session works", () => {
  const entries = [user("u1", "10:00:00"), reply("a1", "10:00:20"), user("u2", "10:05:00")];
  const steps = [thought("r1", "10:00:02"), thought("r2", "10:05:01", true)];
  expect(groupTurns(entries, steps, true).map((turn) => turn.running)).toEqual([false, true]);
  expect(groupTurns(entries, steps, false).map((turn) => turn.running)).toEqual([false, false]);
  // The newest message has no steps yet: the older group is not the running one.
  expect(groupTurns(entries, [thought("r1", "10:00:02")], true)[0]!.running).toBe(false);
});

it("ends a finished turn when its reply began, else when its last step finished", () => {
  const entries = [user("u1", "10:00:00"), reply("a1", "10:00:30"), reply("a2", "10:01:42")];
  const [done] = groupTurns(entries, [tool("t1", "10:00:05", { durationMs: 3000 })], false);
  expect(done!.startMs).toBe(Date.parse(at("10:00:00")));
  expect(done!.endMs).toBe(Date.parse(at("10:01:42")));
  expect(finishedElapsedMs(done!)).toBe(102_000);

  const [silent] = groupTurns(
    [user("u1", "10:00:00")],
    [tool("t1", "10:00:05", { durationMs: 3000 })],
    false,
  );
  expect(finishedElapsedMs(silent!)).toBe(8000);
  expect(finishedElapsedMs({ startMs: 10, endMs: 5 })).toBeNull();
  expect(finishedElapsedMs({ startMs: null, endMs: 5 })).toBeNull();
});

it("labels a running group Working and a finished one Worked for", () => {
  expect(workingLabel(true, 102_000)).toBe("Working · 1m 42s");
  expect(workingLabel(true, null)).toBe("Working");
  expect(workingLabel(false, 42_000)).toBe("Worked for 42s");
  expect(workingLabel(false, null)).toBe("Worked");
  expect([0, 999, 59_400, 60_000, 102_000, 3_720_000].map(formatWork)).toEqual([
    "0s",
    "1s",
    "59s",
    "1m 0s",
    "1m 42s",
    "1h 2m",
  ]);
});

it("counts a running turn from host times plus time on this page's own clock", () => {
  // The host's newest time is 40 s after the turn began; it was learned 5 s ago here.
  expect(liveElapsedMs(1000, 41_000, 5000)).toBe(45_000);
  expect(liveElapsedMs(1000, 41_000, -3)).toBe(40_000);
  expect(liveElapsedMs(null, 41_000, 5000)).toBeNull();
  expect(liveElapsedMs(50_000, 41_000, 0)).toBe(0);
});

it("re-renders a group when its running state, times or steps change", () => {
  const entries = [user("u1", "10:00:00")];
  const steps = [thought("r1", "10:00:01", true)];
  const group = (items: ActivityItem[], live: boolean) => buildRows(entries, [], items, live)[1]!;
  const before = group(steps, true);
  expect(sameRow(before, group(steps, true))).toBe(true);
  expect(sameRow(before, group(steps, false))).toBe(false);
  expect(sameRow(before, group([thought("r1", "10:00:01", false)], true))).toBe(false);
  expect(sameRow(before, group([...steps, tool("t1", "10:00:09")], true))).toBe(false);
});

it("tells tools apart by what they do and shows one line for each", () => {
  expect(
    [
      "powershell",
      "read_powershell",
      "view",
      "edit",
      "grep",
      "glob",
      "web_fetch",
      "web_search",
    ].map(toolKind),
  ).toEqual(["shell", "shell", "file", "file", "search", "search", "web", "web"]);
  expect(["task", "read_agent", "session_artifacts", "sql"].map(toolKind)).toEqual([
    "agent",
    "agent",
    "tool",
    "tool",
  ]);
  expect(toolText(tool("a", "10:00:00", { detail: "…/src/host/server.mts" }))).toBe(
    "View …/src/host/server.mts",
  );
  expect(toolText(tool("b", "10:00:00", { name: "powershell", detail: "Gather cache code" }))).toBe(
    "Gather cache code",
  );
  expect(toolText(tool("c", "10:00:00", { name: "session_artifacts" }))).toBe("Session artifacts");
  expect(toolText(tool("d", "10:00:00", { title: "Search files", detail: "Search files" }))).toBe(
    "Search files",
  );
  const running = tool("e", "10:00:00", { state: "running", detail: "a", progress: "50%" });
  expect(toolText(running)).toBe("View 50%");
  expect(fileBadge("…/ui/src/App.tsx")).toBe("TS");
  expect(fileBadge("…/gateway/sw.js")).toBe("JS");
  expect(fileBadge("README.md")).toBeNull();
  expect(fileBadge(undefined)).toBeNull();
});
