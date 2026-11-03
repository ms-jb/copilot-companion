import { expect, it } from "vite-plus/test";
import {
  COMMAND_LIMITS,
  ERROR_CODES,
  validateCommandPayload,
  validateCommandResult,
  validateCommandsInfo,
  validateEntry,
  validateUsageInfo,
} from "../src/shared/contract.mts";

const withAction = (action: unknown) => validateCommandPayload({ sessionId: "s-1", action });

it("accepts exactly the user actions the composer offers", () => {
  for (const action of [
    { type: "run", name: "compact" },
    { type: "run", name: "plugin:tdd", input: "a b" },
    { type: "approvals", mode: "allow-all" },
    { type: "agent", name: "Reviewer" },
    { type: "agent", name: null },
    { type: "agents" },
    { type: "rewind-points" },
    { type: "rewind", eventId: "abc-123", files: false },
    { type: "clear" },
    { type: "mentions", trigger: "@", query: "src" },
  ]) {
    expect(withAction(action)).toMatchObject({ ok: true });
  }
});

it("rejects unknown actions, extra keys and malformed fields", () => {
  for (const action of [
    undefined,
    {},
    { type: "shell", input: "ls" },
    { type: "run", name: "bad name" },
    { type: "run", name: "x", input: "y".repeat(COMMAND_LIMITS.maxInput + 1) },
    { type: "run", name: "x", extra: 1 },
    { type: "approvals", mode: "yolo" },
    { type: "agent", name: "a\nb" },
    { type: "agent" },
    { type: "rewind", eventId: "a b", files: false },
    { type: "rewind", eventId: "e1" },
    { type: "clear", eventId: "e1" },
    { type: "mentions", trigger: "$", query: "" },
    { type: "mentions", trigger: "@", query: "x".repeat(COMMAND_LIMITS.maxQuery + 1) },
  ]) {
    expect(withAction(action)).toMatchObject({ ok: false, code: ERROR_CODES.badRequest });
  }
  expect(
    validateCommandPayload({ sessionId: "s-1", action: { type: "clear" }, x: 1 }),
  ).toMatchObject({ ok: false });
  expect(validateCommandPayload({ sessionId: "bad id", action: { type: "clear" } })).toMatchObject({
    ok: false,
  });
});

it("validates command lists, results and usage", () => {
  const command = { name: "usage", description: "d", kind: "builtin", hint: null };
  expect(validateCommandsInfo({ available: true, commands: [command] })).toBe(true);
  expect(validateCommandsInfo({ available: false, commands: [command] })).toBe(false);
  expect(validateCommandsInfo({ available: true, commands: [command, command] })).toBe(false);
  expect(validateCommandsInfo({ available: true, commands: [{ ...command, kind: "x" }] })).toBe(
    false,
  );
  expect(
    validateCommandsInfo({ available: true, commands: [], approvals: { mode: "yolo", modes: [] } }),
  ).toBe(false);
  expect(validateCommandResult({ kind: "mentions", items: [{ insert: "@a", label: "a" }] })).toBe(
    true,
  );
  expect(validateCommandResult({ kind: "unknown" })).toBe(false);
  expect(
    validateUsageInfo({ available: true, remainingPercent: 50, linesAdded: 1, linesRemoved: 2 }),
  ).toBe(true);
  expect(
    validateUsageInfo({ available: true, remainingPercent: 150, linesAdded: 1, linesRemoved: 2 }),
  ).toBe(false);
});

it("accepts notice rows with a heading", () => {
  expect(
    validateEntry({ id: "notice:1", kind: "notice", text: "x", title: "/env", timestamp: "t" }),
  ).toBe(true);
  expect(
    validateEntry({ id: "notice:1", kind: "notice", text: "x", title: 5, timestamp: "t" }),
  ).toBe(false);
});
