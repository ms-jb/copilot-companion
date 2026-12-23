import { describe, expect, it, vi } from "vite-plus/test";
import { createSessionBridge } from "../../src/host/bridge.mts";
import {
  CommandError,
  createCommandsService,
  toCommandList,
  type CommandsRpcLike,
} from "../../src/host/commands/service.mts";
import { validateCommandResult, validateCommandsInfo } from "../../src/shared/contract.mts";
import { deferred, fakeSession } from "./fixtures";

const builtin = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  description: `About ${name}`,
  kind: "builtin",
  allowDuringAgentExecution: true,
  ...extra,
});

function setup(rpc: CommandsRpcLike) {
  const notify = vi.fn<(text: string, title?: string) => void>();
  const resync = vi.fn(async () => {});
  const send = vi.fn(async () => "message-1");
  const service = createCommandsService({ rpc, send }, { notify, resync });
  return { service, notify, resync, send };
}

describe("command list", () => {
  it("lists builtins, skills and client commands with hints and choices, plus app commands", () => {
    const list = toCommandList(
      {
        commands: [
          builtin("allow-all", {
            input: {
              hint: "[on|off|show]",
              choices: [
                { name: "on", description: "Enable" },
                { name: "off", description: "" },
              ],
            },
          }),
          { ...builtin("grill-me"), kind: "skill", input: { hint: "Instructions for the skill" } },
          { ...builtin("ext"), kind: "client" },
          builtin("Allow-All"),
          builtin("bad name"),
          { kind: "other", name: "x" },
        ],
      },
      { history: { rewind: async () => ({}) }, agent: { select: async () => ({}) } },
    );
    expect(list.map((row) => `${row.kind}:${row.name}`)).toEqual([
      "builtin:allow-all",
      "skill:grill-me",
      "client:ext",
      "app:help",
      "app:rewind",
      "app:clear",
      "app:agent",
    ]);
    expect(list[0]!.choices).toHaveLength(2);
    expect(list[1]!.hint).toBeNull();
    expect(validateCommandsInfo({ available: true, commands: list })).toBe(true);
  });

  it("hides rewind, clear and agent without their RPCs, and says unavailable without a list RPC", async () => {
    expect(toCommandList({ commands: [] }, {}).map((row) => row.name)).toEqual(["help"]);
    expect(await setup({}).service.list()).toEqual({ available: false, commands: [] });
  });

  it("adds the approval mode and the modes policy allows, retrying a failed list", async () => {
    const list = vi
      .fn()
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValue({ commands: [builtin("usage")] });
    const { service } = setup({
      commands: { list },
      permissions: {
        getMode: async () => ({ mode: "manual" }),
        getCapabilities: async () => ({ assistedApproval: false, bypassPermissions: true }),
      },
    });
    expect((await service.list()).available).toBe(false);
    const info = await service.list();
    expect(info.approvals).toEqual({ mode: "manual", modes: ["manual", "allow-all"] });
    expect(info.commands[0]!.name).toBe("usage");
    expect(list).toHaveBeenCalledWith({
      includeBuiltins: true,
      includeSkills: true,
      includeClientCommands: true,
    });
  });
});

describe("running a command", () => {
  it("shows text results as a plain-text notice headed by the typed command", async () => {
    const invoke = vi.fn(async () => ({
      kind: "text",
      text: "<b>Usage</b>\n3 requests",
      markdown: true,
    }));
    const { service, notify } = setup({ commands: { invoke } });
    expect(await service.run("usage", "now")).toEqual({ kind: "done" });
    expect(invoke).toHaveBeenCalledWith({ name: "usage", input: "now" });
    expect(notify).toHaveBeenCalledWith("<b>Usage</b>\n3 requests", "/usage now");
  });

  it("sends an agent prompt as a normal message, applying its mode first", async () => {
    const set = vi.fn(async () => ({}));
    const invoke = vi.fn(async () => ({
      kind: "agent-prompt",
      prompt: "[[PLAN]] build x",
      displayPrompt: "build x",
      mode: "plan",
    }));
    const { service, send } = setup({ commands: { invoke }, mode: { set } });
    await service.run("plan", "build x");
    expect(set).toHaveBeenCalledWith({ mode: "plan" });
    expect(send).toHaveBeenCalledWith({
      prompt: "[[PLAN]] build x",
      displayPrompt: "build x",
      mode: "immediate",
    });
  });

  it("applies a completed result's mode and shows its message", async () => {
    const set = vi.fn(async () => ({}));
    const { service, notify } = setup({
      commands: {
        invoke: async () => ({ kind: "completed", message: "Switched.", mode: "autopilot" }),
      },
      mode: { set },
    });
    await service.run("autopilot");
    expect(set).toHaveBeenCalledWith({ mode: "autopilot" });
    expect(notify).toHaveBeenCalledWith("Switched.", "/autopilot");
  });

  it("returns subcommand choices and a prefill, and validates both", async () => {
    const choose = await setup({
      commands: {
        invoke: async () => ({
          kind: "select-subcommand",
          command: "mcp",
          title: "MCP",
          options: [{ name: "list", description: "List", group: "Servers" }, { name: "" }],
        }),
      },
    }).service.run("mcp");
    expect(choose).toEqual({
      kind: "choose",
      command: "mcp",
      title: "MCP",
      options: [{ name: "list", description: "List", group: "Servers" }],
    });
    expect(validateCommandResult(choose)).toBe(true);
    const { service, notify } = setup({
      commands: {
        invoke: async () => ({
          kind: "add-timeline-entry",
          entry: { type: "info", text: "Edit it" },
          prefillInput: "/rename ",
        }),
      },
    });
    expect(await service.run("session")).toEqual({ kind: "prefill", text: "/rename " });
    expect(notify).toHaveBeenCalledWith("Edit it", "/session");
  });

  it("explains the model dialog instead of opening one", async () => {
    const { service, notify } = setup({
      commands: { invoke: async () => ({ kind: "show-dialog", dialog: { kind: "model-picker" } }) },
    });
    await service.run("model");
    expect(notify).toHaveBeenCalledWith(expect.stringContaining("model picker"), "/model");
  });

  it("shows /help from the list without calling the session", async () => {
    const invoke = vi.fn();
    const { service, notify } = setup({
      commands: {
        invoke,
        list: async () => ({ commands: [builtin("usage"), { ...builtin("tdd"), kind: "skill" }] }),
      },
    });
    await service.run("help");
    expect(invoke).not.toHaveBeenCalled();
    const [text, title] = notify.mock.calls[0]!;
    expect(title).toBe("/help");
    expect(text).toContain("/usage");
    expect(text).toContain("Plus 1 skills");
  });

  it("reports the session's own words when a command fails, and unavailable without invoke", async () => {
    const failing = setup({
      commands: {
        invoke: async () => {
          throw new Error(
            "Request session.commands.invoke failed with message: Nothing to compact.",
          );
        },
      },
    });
    await expect(failing.service.run("compact")).rejects.toMatchObject({
      code: "failed",
      message: "Nothing to compact.",
    });
    await expect(setup({}).service.run("usage")).rejects.toMatchObject({ code: "unavailable" });
  });
});

describe("approvals", () => {
  const permissions = (mode: string, set = vi.fn()) => ({
    getMode: async () => ({ mode }),
    getCapabilities: async () => ({ assistedApproval: true, bypassPermissions: true }),
    setMode: set,
  });

  it("sets the mode the user picked and confirms the session's answer", async () => {
    const set = vi.fn(async () => ({ success: true, mode: "allow-all" }));
    const { service, notify } = setup({ permissions: permissions("manual", set) });
    const result = await service.setApprovals("allow-all");
    expect(set).toHaveBeenCalledWith({ mode: "allow-all", source: "rpc" });
    expect(result.kind).toBe("approvals");
    expect(validateCommandResult(result)).toBe(true);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining("Allow all"), "Approvals");
  });

  it("fails when the session answers with another mode, or policy forbids the mode", async () => {
    const set = vi.fn(async () => ({ success: true, mode: "manual" }));
    await expect(
      setup({ permissions: permissions("manual", set) }).service.setApprovals("allow-all"),
    ).rejects.toBeInstanceOf(CommandError);
    const blocked = vi.fn();
    await expect(
      setup({
        permissions: {
          ...permissions("manual", blocked),
          getCapabilities: async () => ({ assistedApproval: true, bypassPermissions: false }),
        },
      }).service.setApprovals("allow-all"),
    ).rejects.toMatchObject({ code: "unavailable" });
    expect(blocked).not.toHaveBeenCalled();
    await expect(setup({}).service.setApprovals("manual")).rejects.toMatchObject({
      code: "unavailable",
    });
  });
});

describe("agents", () => {
  it("lists user-invocable agents with the current one, and selects or clears", async () => {
    const select = vi.fn(async () => ({ agent: { displayName: "Reviewer" } }));
    const deselect = vi.fn(async () => {});
    const { service, notify } = setup({
      agent: {
        list: async () => ({
          agents: [
            { name: "rev", displayName: "Reviewer", description: "Reviews", userInvocable: true },
            { name: "explore", displayName: "Explore", description: "Sub", userInvocable: false },
          ],
        }),
        getCurrent: async () => ({ agent: { name: "rev" } }),
        select,
        deselect,
      },
    });
    const listed = await service.agents();
    expect(listed).toEqual({
      kind: "agents",
      current: "rev",
      agents: [{ name: "rev", displayName: "Reviewer", description: "Reviews" }],
    });
    expect(validateCommandResult(listed)).toBe(true);
    await service.setAgent("rev");
    expect(select).toHaveBeenCalledWith({ name: "rev" });
    await service.setAgent(null);
    expect(deselect).toHaveBeenCalled();
    expect(notify).toHaveBeenCalledTimes(2);
  });
});

describe("rewind and clear", () => {
  const points = {
    fileChangeTrackingEnabled: true,
    points: [
      { eventId: "e1", userMessage: "first", timestamp: "2026-11-03T10:00:00Z", fileCount: 2 },
      { eventId: "e2", userMessage: "second", timestamp: "2026-11-03T10:05:00Z", fileCount: 0 },
    ],
  };

  it("lists rewind points and reports a busy session", async () => {
    const listed = await setup({
      history: { listRewindPoints: async () => points },
    }).service.rewindPoints();
    expect(listed).toMatchObject({ kind: "rewind-points", tracking: true });
    expect(validateCommandResult(listed)).toBe(true);
    await expect(
      setup({
        history: {
          listRewindPoints: async () => ({ unavailableReason: "session-busy", points: [] }),
        },
      }).service.rewindPoints(),
    ).rejects.toMatchObject({ message: expect.stringContaining("Wait") });
  });

  it("rewinds the conversation (with files only when asked) and rebuilds the transcript", async () => {
    const rewind = vi.fn(async () => ({ outcome: "success", restoredFiles: ["a", "b"] }));
    const { service, resync, notify } = setup({ history: { rewind } });
    await service.rewind("e1", true);
    expect(rewind).toHaveBeenCalledWith({ eventId: "e1", mode: "conversation-and-files" });
    expect(resync).toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith("Conversation rewound and 2 files restored.", "/rewind");
    await service.rewind("e2", false);
    expect(rewind).toHaveBeenLastCalledWith({ eventId: "e2", mode: "conversation" });
  });

  it("does not rebuild when the session refuses", async () => {
    const { service, resync } = setup({
      history: { rewind: async () => ({ outcome: "session-busy", restoredFiles: [] }) },
    });
    await expect(service.rewind("e1", false)).rejects.toMatchObject({ code: "failed" });
    expect(resync).not.toHaveBeenCalled();
  });

  it("clears by rewinding to the first turn, conversation only", async () => {
    const rewind = vi.fn(async () => ({ outcome: "success", restoredFiles: [] }));
    const { service } = setup({ history: { listRewindPoints: async () => points, rewind } });
    await service.clear();
    expect(rewind).toHaveBeenCalledWith({ eventId: "e1", mode: "conversation" });
    const empty = setup({
      history: {
        listRewindPoints: async () => ({ fileChangeTrackingEnabled: false, points: [] }),
        rewind,
      },
    });
    await empty.service.clear();
    expect(empty.notify).toHaveBeenCalledWith("There's nothing to clear.", "/clear");
  });
});

describe("usage", () => {
  it("summarizes the premium allowance left and the code changes, nothing about the account", async () => {
    const { service } = setup({
      usage: { getMetrics: async () => ({ codeChanges: { linesAdded: 12, linesRemoved: 3 } }) },
      quota: {
        get: async () => ({
          planTier: "enterprise",
          snapshots: { premium_interactions: { remainingPercentage: 94.94 } },
        }),
      },
    });
    expect(await service.usage()).toEqual({
      available: true,
      remainingPercent: 94.9,
      linesAdded: 12,
      linesRemoved: 3,
    });
    expect((await setup({}).service.usage()).available).toBe(false);
  });
});

describe("bridge wiring", () => {
  it("does not restore stale startup history after a rewind or duplicate overlapping live events", async () => {
    const startup = deferred<unknown>();
    const rewind = deferred<unknown>();
    const read = vi.fn().mockReturnValueOnce(startup.promise).mockReturnValueOnce(rewind.promise);
    const session = fakeSession({ eventLog: { read } });
    const bridge = createSessionBridge(session, { coalesceMs: 0 });
    const seen: string[] = [];
    bridge.subscribe((event) => seen.push(event.type));
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    session.emit({
      id: "rewind",
      type: "session.snapshot_rewind",
      timestamp: "2026-11-03T10:02:00Z",
    });
    const live = {
      id: "live",
      type: "user.message",
      timestamp: "2026-11-03T10:03:00Z",
      data: { content: "live", messageId: "live" },
    };
    session.emit(live);
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    rewind.resolve({ events: [live], cursor: "end", cursorStatus: "ok", hasMore: false });
    startup.resolve({
      events: [{ ...live, id: "removed", data: { content: "removed", messageId: "removed" } }],
      cursor: "end",
      cursorStatus: "ok",
      hasMore: false,
    });
    await bridge.ready;
    await vi.waitFor(() => expect(seen).toContain("snapshot"));
    expect(bridge.getSnapshot().snapshot.entries.map((entry) => entry.text)).toEqual(["live"]);
    bridge.dispose();
  });

  it("rebuilds the transcript and sends one snapshot event when the session rewinds", async () => {
    const session = fakeSession();
    let history = [
      {
        id: "u1",
        type: "user.message",
        timestamp: "2026-11-03T10:00:00Z",
        data: { content: "first", messageId: "m1" },
      },
      {
        id: "u2",
        type: "user.message",
        timestamp: "2026-11-03T10:01:00Z",
        data: { content: "second", messageId: "m2" },
      },
    ];
    session.getEvents = async () => history;
    const bridge = createSessionBridge(session, { coalesceMs: 0 });
    await bridge.ready;
    expect(bridge.getSnapshot().snapshot.entries.map((entry) => entry.text)).toEqual([
      "first",
      "second",
    ]);
    const seen: string[] = [];
    bridge.subscribe((event) => seen.push(event.type));
    history = history.slice(0, 1);
    session.emit({
      id: "rw",
      type: "session.snapshot_rewind",
      timestamp: "2026-11-03T10:02:00Z",
      data: { upToEventId: "u2", eventsRemoved: 1 },
    });
    await vi.waitFor(() => expect(seen).toContain("snapshot"));
    expect(bridge.getSnapshot().snapshot.entries.map((entry) => entry.text)).toEqual(["first"]);
    bridge.dispose();
  });

  it("discards live messages removed by a second rewind during a pending resync", async () => {
    const pending = deferred<unknown>();
    const page = { events: [], cursor: "end", cursorStatus: "ok", hasMore: false };
    const read = vi
      .fn()
      .mockResolvedValueOnce(page)
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(page);
    const session = fakeSession({ eventLog: { read } });
    const bridge = createSessionBridge(session);
    await bridge.ready;
    const rewind = { type: "session.snapshot_rewind", timestamp: "2026-11-03T10:02:00Z" };
    session.emit(rewind);
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    session.emit({
      id: "removed",
      type: "user.message",
      timestamp: "2026-11-03T10:03:00Z",
      data: { content: "removed", messageId: "removed" },
    });
    session.emit(rewind);
    pending.resolve(page);
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(3));
    await vi.waitFor(() => expect(bridge.getSnapshot().snapshot.entries).toEqual([]));
    bridge.dispose();
  });

  it("adds a command's text as a notice row visible to every page", async () => {
    const session = fakeSession({
      commands: { invoke: async () => ({ kind: "text", text: "C:\\Users\\me <i>x</i>" }) },
    });
    const bridge = createSessionBridge(session, { coalesceMs: 0 });
    await bridge.ready;
    const events: unknown[] = [];
    bridge.subscribe((event) => events.push(event));
    await bridge.commands.run("env");
    expect(events).toMatchObject([
      { type: "entry", entry: { kind: "notice", title: "/env", text: "C:\\Users\\me <i>x</i>" } },
    ]);
    bridge.dispose();
  });
});
