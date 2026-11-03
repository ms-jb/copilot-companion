import { expect, it } from "vite-plus/test";
import { describeActivity } from "../../ui/src/components/ActivityBar";
import { formatDuration } from "../../ui/src/components/activity";

it("names the running tool or the latest intent instead of a bare Responding", () => {
  const working = { phase: "working" as const };
  expect(
    describeActivity({ ...working, activity: "tool", toolName: "bash", intent: "Fixing CI" }),
  ).toEqual({ tone: "working", title: "Running bash…", detail: "Fixing CI" });
  expect(describeActivity({ ...working, activity: "responding", intent: "Fixing CI" })?.title).toBe(
    "Fixing CI",
  );
  expect(describeActivity({ ...working, activity: "responding" })?.title).toBe("Writing…");
  expect(describeActivity({ phase: "idle", intent: "stale" })).toBeNull();
});

it("formats durations", () => {
  expect([182, 2410, 65_000].map(formatDuration)).toEqual(["182 ms", "2.4 s", "1m 05s"]);
});
