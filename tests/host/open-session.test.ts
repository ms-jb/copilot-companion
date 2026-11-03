import { expect, it, vi } from "vite-plus/test";
import { createSessionOpener, type SessionOpenerSource } from "../../src/host/sessions/open.mts";
import { validateOpenSessionPayload } from "../../src/shared/contract.mts";
import type { SessionsInfo } from "../../src/shared/contract.mts";

const target = "00000000-0000-4000-8000-000000000002";
const row = (id: string, canOpen: boolean) => ({
  id,
  title: "Session",
  project: null,
  state: "idle" as const,
  updatedAt: null,
  current: false,
  canOpen,
});
const listed =
  (rows: ReturnType<typeof row>[]): (() => Promise<SessionsInfo>) =>
  async () => ({
    sessionId: "s",
    source: "app",
    checkedAt: "2026-10-17T20:00:00.000Z",
    sessions: rows,
  });

function source(execute: NonNullable<NonNullable<SessionOpenerSource["rpc"]>["tools"]>["execute"]) {
  const listeners = new Set<(event: { type: string }) => void>();
  const session: SessionOpenerSource = {
    rpc: { tools: { execute } },
    on: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  return { session, listeners };
}

it("switches through the app's navigate tool for a listed, openable session", async () => {
  const execute = vi.fn(async () => ({ resultType: "success" }));
  const open = createSessionOpener({
    session: source(execute).session,
    listSessions: listed([row(target, true)]),
  });
  expect(await open(target)).toBe("opened");
  expect(execute).toHaveBeenCalledWith({
    name: "navigate_to",
    arguments: { id: target },
    toolCallId: expect.stringMatching(/^canvas-open-/),
  });
});

it("refuses sessions that are not listed or not openable, without calling the app", async () => {
  const execute = vi.fn(async () => ({ resultType: "success" }));
  const open = createSessionOpener({
    session: source(execute).session,
    listSessions: listed([row(target, false)]),
  });
  expect(await open(target)).toBe("failed");
  expect(await open("00000000-0000-4000-8000-000000000003")).toBe("failed");
  expect(execute).not.toHaveBeenCalled();
});

it("is unavailable without the app tool, and fails on errors and timeouts", async () => {
  const none = createSessionOpener({ listSessions: listed([row(target, true)]) });
  expect(await none(target)).toBe("unavailable");
  const failing = createSessionOpener({
    session: source(async () => {
      throw new Error("nope");
    }).session,
    listSessions: listed([row(target, true)]),
  });
  expect(await failing(target)).toBe("failed");
  const hung = createSessionOpener({
    session: source(() => new Promise<never>(() => {})).session,
    listSessions: listed([row(target, true)]),
    timeoutMs: 20,
  });
  expect(await hung(target)).toBe("failed");
});

it("stops trying after a permission request and never approves it", async () => {
  const fake = source(
    vi.fn(async () => {
      for (const listener of fake.listeners) listener({ type: "permission.requested" });
      return "ok";
    }),
  );
  const open = createSessionOpener({
    session: fake.session,
    listSessions: listed([row(target, true)]),
  });
  expect(await open(target)).toBe("opened");
  expect(await open(target)).toBe("unavailable");
  expect(fake.listeners.size).toBe(0);
});

it("validates the open payload", () => {
  expect(validateOpenSessionPayload({ sessionId: "s", targetId: target }).ok).toBe(true);
  for (const body of [
    null,
    { sessionId: "s" },
    { sessionId: "s", targetId: "../x" },
    { sessionId: "s", targetId: target, extra: 1 },
  ])
    expect(validateOpenSessionPayload(body).ok).toBe(false);
});
