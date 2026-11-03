// Native slash commands and the composer's other user-chosen session actions. Everything here is a
// thin adapter over the session's own RPCs (commands.list/invoke, permissions, agent, history), each
// feature-detected because they are experimental. Nothing here runs on its own: a call exists only
// because the user tapped, chose a menu item or sent a typed slash command (see AGENTS.md).
import {
  APPROVAL_MODES,
  COMMAND_LIMITS,
  type AgentOption,
  type ApprovalMode,
  type ApprovalsState,
  type CommandResult,
  type CommandSummary,
  type CommandsInfo,
  type RewindPoint,
  type UsageInfo,
} from "../../shared/contract.mts";
import { describeSessionError, type Logger } from "../logging.mts";
import { readWithTimeout } from "../read-timeout.mts";

/** The slice of `session.rpc` this service uses (experimental SDK APIs, so all optional). */
export interface CommandsRpcLike {
  commands?: {
    list?: (params?: {
      includeBuiltins?: boolean;
      includeSkills?: boolean;
      includeClientCommands?: boolean;
    }) => Promise<unknown>;
    invoke?: (params: { name: string; input?: string }) => Promise<unknown>;
  };
  permissions?: {
    getMode?: () => Promise<unknown>;
    setMode?: (params: { mode: ApprovalMode; source?: string }) => Promise<unknown>;
    getCapabilities?: () => Promise<unknown>;
  };
  agent?: {
    list?: (params?: { includeBuiltInAgents?: boolean }) => Promise<unknown>;
    getCurrent?: () => Promise<unknown>;
    select?: (params: { name: string }) => Promise<unknown>;
    deselect?: () => Promise<unknown>;
  };
  history?: {
    listRewindPoints?: () => Promise<unknown>;
    rewind?: (params: {
      eventId: string;
      mode: "conversation" | "conversation-and-files";
    }) => Promise<unknown>;
  };
  mode?: {
    set?: (params: { mode: "interactive" | "plan" | "autopilot" }) => Promise<unknown>;
  };
  usage?: { getMetrics?: () => Promise<unknown> };
  quota?: { get?: () => Promise<unknown> };
}

/** A failure with a code the route maps to a status; the message is safe to show. */
export class CommandError extends Error {
  readonly code: "unavailable" | "failed";
  constructor(code: "unavailable" | "failed", message: string) {
    super(message);
    this.name = "CommandError";
    this.code = code;
  }
}

export interface CommandsService {
  /** Cached briefly; never rejects. */
  list(): Promise<CommandsInfo>;
  run(name: string, input?: string): Promise<CommandResult>;
  setApprovals(mode: ApprovalMode): Promise<CommandResult>;
  agents(): Promise<CommandResult>;
  setAgent(name: string | null): Promise<CommandResult>;
  rewindPoints(): Promise<CommandResult>;
  rewind(eventId: string, files: boolean): Promise<CommandResult>;
  clear(): Promise<CommandResult>;
  usage(): Promise<UsageInfo>;
}

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};
const array = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** One line, control characters removed, cut to `max` with an ellipsis. */
function clip(value: unknown, max: number): string {
  const text =
    typeof value === "string"
      ? value
          .slice(0, max * 4)
          .replace(/[\p{Cc}\p{Cf}\s]+/gu, " ")
          .trim()
      : "";
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** skills and commands without an argument hint carry this placeholder, which says nothing. */
const GENERIC_SKILL_HINT = "instructions for the skill";

/** The session's own words for a failure, without the RPC envelope around them. */
export function cleanError(error: unknown): string {
  const message = describeSessionError(error).replace(
    /^Request [\w.]+ failed with message:\s*/,
    "",
  );
  return message || "The session did not accept the command.";
}

/** The composer's own commands, built on session RPCs; they're listed when their RPC exists. */
function appCommands(rpc: CommandsRpcLike | undefined): CommandSummary[] {
  const rows: CommandSummary[] = [
    {
      name: "help",
      description: "Show the slash commands you can use here",
      kind: "app",
      hint: null,
    },
  ];
  if (rpc?.history?.rewind) {
    rows.push(
      {
        name: "rewind",
        description: "Go back to an earlier message and discard the rest",
        kind: "app",
        hint: null,
      },
      { name: "clear", description: "Clear the conversation history", kind: "app", hint: null },
    );
  }
  if (rpc?.agent?.select) {
    rows.push({
      name: "agent",
      description: "Choose a custom agent for this session",
      kind: "app",
      hint: "agent name",
    });
  }
  return rows;
}

export function toCommandList(value: unknown, rpc?: CommandsRpcLike): CommandSummary[] {
  const seen = new Set<string>();
  const commands: CommandSummary[] = [];
  const add = (command: CommandSummary) => {
    const key = command.name.toLowerCase();
    if (seen.has(key) || commands.length >= COMMAND_LIMITS.maxCommands) return;
    seen.add(key);
    commands.push(command);
  };
  for (const raw of array(record(value).commands).slice(0, COMMAND_LIMITS.maxCommands * 2)) {
    const row = record(raw);
    const kind = row.kind;
    const name = row.name;
    if (
      (kind !== "builtin" && kind !== "skill" && kind !== "client") ||
      typeof name !== "string" ||
      name.length > COMMAND_LIMITS.maxName ||
      !/^[A-Za-z0-9_.:-]+$/.test(name)
    ) {
      continue;
    }
    const input = record(row.input);
    const hint = clip(input.hint, COMMAND_LIMITS.maxHint);
    const choices = array(input.choices)
      .slice(0, COMMAND_LIMITS.maxChoices)
      .flatMap((choice) => {
        const entry = record(choice);
        const choiceName = clip(entry.name, COMMAND_LIMITS.maxName);
        return choiceName
          ? [
              {
                name: choiceName,
                description: clip(entry.description, COMMAND_LIMITS.maxDescription),
              },
            ]
          : [];
      });
    add({
      name,
      description: clip(row.description, COMMAND_LIMITS.maxDescription),
      kind,
      hint: hint && hint.toLowerCase() !== GENERIC_SKILL_HINT ? hint : null,
      ...(choices.length ? { choices } : {}),
      ...(input.required === true ? { required: true } : {}),
    });
  }
  for (const command of appCommands(rpc)) add(command);
  return commands;
}

const APPROVAL_LABELS: Record<ApprovalMode, string> = {
  manual: "Ask for approval on every action.",
  assisted: "Assisted approvals: a model reviews each request.",
  "allow-all": "Allow all actions without asking.",
};

export function createCommandsService(
  session: {
    rpc?: CommandsRpcLike;
    send(options: { prompt: string; displayPrompt?: string; mode?: "immediate" }): Promise<unknown>;
  },
  {
    notify,
    resync,
    log = () => {},
    ttlMs = 15_000,
    now = Date.now,
    timeoutMs = 5000,
    runTimeoutMs = 120_000,
  }: {
    /** Shows `text` as a plain-text row in the transcript, headed by `title`. */
    notify: (text: string, title?: string) => void;
    /** Rebuilds the transcript from the session's history after a rewind. */
    resync: () => Promise<void>;
    log?: Logger;
    ttlMs?: number;
    now?: () => number;
    timeoutMs?: number;
    runTimeoutMs?: number;
  },
): CommandsService {
  const rpc = () => session.rpc;
  let cached: { at: number; list: CommandSummary[] } | null = null;
  let loading: Promise<CommandSummary[] | null> | null = null;

  async function readList(): Promise<CommandSummary[] | null> {
    const list = rpc()?.commands?.list;
    if (!list) return null;
    try {
      const listed = await readWithTimeout(
        () => list({ includeBuiltins: true, includeSkills: true, includeClientCommands: true }),
        timeoutMs,
      );
      if (!Array.isArray(record(listed).commands)) return null;
      return toCommandList(listed, rpc());
    } catch (error) {
      log(`Could not list commands: ${describeSessionError(error)}`, "warning");
      return null;
    }
  }

  async function readApprovals(): Promise<ApprovalsState | undefined> {
    const permissions = rpc()?.permissions;
    if (!permissions?.getMode) return undefined;
    try {
      const mode = record(await readWithTimeout(() => permissions.getMode!(), timeoutMs)).mode;
      if (!APPROVAL_MODES.includes(mode as ApprovalMode)) return undefined;
      let allowed: readonly ApprovalMode[] = APPROVAL_MODES;
      if (permissions.getCapabilities) {
        const capabilities = record(
          await readWithTimeout(() => permissions.getCapabilities!(), timeoutMs).catch(
            () => undefined,
          ),
        );
        allowed = APPROVAL_MODES.filter(
          (candidate) =>
            candidate === "manual" ||
            (candidate === "assisted" && capabilities.assistedApproval !== false) ||
            (candidate === "allow-all" && capabilities.bypassPermissions !== false),
        );
      }
      // A mode the session is already in stays listed, so the menu can always show where it is.
      const modes = APPROVAL_MODES.filter(
        (candidate) => candidate === mode || allowed.includes(candidate),
      );
      return { mode: mode as ApprovalMode, modes };
    } catch (error) {
      log(`Could not read the approval mode: ${describeSessionError(error)}`, "warning");
      return undefined;
    }
  }

  async function list(): Promise<CommandsInfo> {
    let commands: CommandSummary[] | null;
    if (cached && now() - cached.at < ttlMs) commands = cached.list;
    else {
      loading ??= readList().then((read) => {
        loading = null;
        // A failed read is retried on the next request instead of being cached.
        if (read) cached = { at: now(), list: read };
        return read;
      });
      commands = await loading;
    }
    const approvals = await readApprovals();
    return {
      available: commands !== null,
      commands: commands ?? [],
      ...(approvals ? { approvals } : {}),
    };
  }

  async function call<T>(label: string, read: () => Promise<T>, ms = timeoutMs): Promise<T> {
    try {
      return await readWithTimeout(read, ms);
    } catch (error) {
      if (error instanceof CommandError) throw error;
      log(`${label} failed: ${describeSessionError(error)}`, "warning");
      throw new CommandError("failed", cleanError(error));
    }
  }

  const unavailable = (what: string) =>
    new CommandError("unavailable", `This Copilot version can't ${what} from the canvas.`);

  async function applyMode(mode: unknown): Promise<void> {
    const set = rpc()?.mode?.set;
    if (!set || (mode !== "plan" && mode !== "interactive" && mode !== "autopilot")) return;
    try {
      await readWithTimeout(() => set({ mode }), timeoutMs);
    } catch (error) {
      log(`Could not switch the mode: ${describeSessionError(error)}`, "warning");
    }
  }

  function help(commands: CommandSummary[]): CommandResult {
    const rows = commands
      .filter((command) => command.kind !== "skill")
      .map((command) => {
        const hint = command.hint ? ` ${command.hint}` : "";
        return `/${command.name}${hint}\n    ${command.description}`;
      });
    const skills = commands.filter((command) => command.kind === "skill").length;
    notify(
      [
        "Type / for commands, @ for files, & for sessions and # for issues.",
        "",
        ...rows,
        ...(skills ? ["", `Plus ${skills} skills: type / and a skill's name to run one.`] : []),
      ].join("\n"),
      "/help",
    );
    return { kind: "done" };
  }

  async function run(name: string, input?: string): Promise<CommandResult> {
    const title = `/${name}${input ? ` ${clip(input, 80)}` : ""}`;
    if (name.toLowerCase() === "help") return help((await list()).commands);
    const invoke = rpc()?.commands?.invoke;
    if (!invoke) throw unavailable("run slash commands");
    const result = record(
      await call(title, () => invoke({ name, ...(input ? { input } : {}) }), runTimeoutMs),
    );
    cached = null;
    switch (result.kind) {
      case "text":
        notify(typeof result.text === "string" ? result.text : "", title);
        return { kind: "done" };
      case "completed":
        await applyMode(result.mode);
        if (typeof result.message === "string" && result.message) notify(result.message, title);
        return { kind: "done" };
      case "agent-prompt": {
        const prompt = result.prompt;
        if (typeof prompt !== "string" || !prompt) {
          throw new CommandError(
            "failed",
            `/${name} didn't start: the session returned no prompt.`,
          );
        }
        await applyMode(result.mode);
        if (typeof result.notice === "string" && result.notice) notify(result.notice, title);
        await call(title, () =>
          session.send({
            prompt,
            ...(typeof result.displayPrompt === "string"
              ? { displayPrompt: result.displayPrompt }
              : {}),
            mode: "immediate",
          }),
        );
        return { kind: "done" };
      }
      case "select-subcommand": {
        const options = array(result.options)
          .slice(0, COMMAND_LIMITS.maxChoices)
          .flatMap((option) => {
            const row = record(option);
            const optionName = clip(row.name, COMMAND_LIMITS.maxName);
            if (!optionName) return [];
            const group = clip(row.group, COMMAND_LIMITS.maxName);
            return [
              {
                name: optionName,
                description: clip(row.description, COMMAND_LIMITS.maxDescription),
                ...(group ? { group } : {}),
              },
            ];
          });
        return {
          kind: "choose",
          command: clip(result.command, COMMAND_LIMITS.maxName) || name,
          title: clip(result.title, COMMAND_LIMITS.maxDescription) || title,
          options,
        };
      }
      case "add-timeline-entry": {
        const entry = record(result.entry);
        if (typeof entry.text === "string" && entry.text) notify(entry.text, title);
        return typeof result.prefillInput === "string" && result.prefillInput
          ? { kind: "prefill", text: result.prefillInput }
          : { kind: "done" };
      }
      case "show-dialog":
        notify("Choose the model with the model picker in the composer.", title);
        return { kind: "done" };
      case "set-plan-model":
        if (typeof result.message === "string" && result.message) notify(result.message, title);
        return { kind: "done" };
      default:
        notify("Done.", title);
        return { kind: "done" };
    }
  }

  async function setApprovals(mode: ApprovalMode): Promise<CommandResult> {
    const setMode = rpc()?.permissions?.setMode;
    if (!setMode) throw unavailable("change approvals");
    const current = await readApprovals();
    if (current && !current.modes.includes(mode)) {
      throw new CommandError(
        "unavailable",
        "This session's policy doesn't allow that approval mode.",
      );
    }
    const result = record(await call("Approval mode", () => setMode({ mode, source: "rpc" })));
    if (result.success !== true || result.mode !== mode) {
      throw new CommandError("failed", "The session didn't change its approval mode.");
    }
    notify(APPROVAL_LABELS[mode], "Approvals");
    const approvals = (await readApprovals()) ?? { mode, modes: [...APPROVAL_MODES] };
    return { kind: "approvals", approvals };
  }

  async function agents(): Promise<CommandResult> {
    const agent = rpc()?.agent;
    if (!agent?.list) throw unavailable("list agents");
    const listed = await call("Agent list", () => agent.list!({ includeBuiltInAgents: false }));
    const current = agent.getCurrent
      ? record(record(await call("Current agent", () => agent.getCurrent!())).agent)
      : {};
    const options: AgentOption[] = array(record(listed).agents)
      .slice(0, COMMAND_LIMITS.maxAgents)
      .flatMap((raw) => {
        const row = record(raw);
        const name = clip(row.name, 100);
        if (!name || row.userInvocable === false) return [];
        return [
          {
            name,
            displayName: clip(row.displayName, COMMAND_LIMITS.maxLabel) || name,
            description: clip(row.description, COMMAND_LIMITS.maxDescription),
          },
        ];
      });
    return { kind: "agents", current: clip(current.name, 100) || null, agents: options };
  }

  async function setAgent(name: string | null): Promise<CommandResult> {
    const agent = rpc()?.agent;
    if (name === null) {
      if (!agent?.deselect) throw unavailable("change the agent");
      await call("Agent", () => agent.deselect!());
      notify("Using the default agent.", "/agent");
    } else {
      if (!agent?.select) throw unavailable("change the agent");
      const selected = record(record(await call("Agent", () => agent.select!({ name }))).agent);
      notify(`Using ${clip(selected.displayName, 100) || name}.`, "/agent");
    }
    return { kind: "done" };
  }

  async function readRewindPoints() {
    const read = rpc()?.history?.listRewindPoints;
    if (!read) throw unavailable("rewind");
    const listed = record(await call("Rewind points", () => read()));
    if (listed.unavailableReason === "session-busy") {
      throw new CommandError("failed", "Wait for the current turn to finish, then try again.");
    }
    if (listed.unavailableReason === "unsupported-remote-session") {
      throw unavailable("rewind this kind of session");
    }
    const points: RewindPoint[] = array(listed.points)
      .slice(-COMMAND_LIMITS.maxRewindPoints)
      .flatMap((raw) => {
        const row = record(raw);
        if (typeof row.eventId !== "string" || !/^[\w.:-]{1,128}$/.test(row.eventId)) return [];
        return [
          {
            eventId: row.eventId,
            text: clip(row.userMessage, COMMAND_LIMITS.maxLabel) || "(no text)",
            timestamp: typeof row.timestamp === "string" ? row.timestamp : "",
            fileCount: Number.isInteger(row.fileCount) ? (row.fileCount as number) : 0,
          },
        ];
      });
    return { tracking: listed.fileChangeTrackingEnabled === true, points };
  }

  async function rewindPoints(): Promise<CommandResult> {
    return { kind: "rewind-points", ...(await readRewindPoints()) };
  }

  async function rewind(
    eventId: string,
    files: boolean,
    title = "/rewind",
  ): Promise<CommandResult> {
    const rewindRpc = rpc()?.history?.rewind;
    if (!rewindRpc) throw unavailable("rewind");
    const result = record(
      await call(
        title,
        () => rewindRpc({ eventId, mode: files ? "conversation-and-files" : "conversation" }),
        runTimeoutMs,
      ),
    );
    switch (result.outcome) {
      case "success":
      case "checkpoint-cleanup-failed":
      case "snapshot-prune-failed": {
        await resync().catch((error: unknown) =>
          log(`Could not reload the conversation: ${describeSessionError(error)}`, "warning"),
        );
        const restored = array(result.restoredFiles).length;
        notify(
          `Conversation rewound${files ? ` and ${restored} file${restored === 1 ? "" : "s"} restored` : ""}.`,
          title,
        );
        return { kind: "done" };
      }
      case "session-busy":
        throw new CommandError("failed", "Wait for the current turn to finish, then try again.");
      case "file-change-tracking-disabled":
        throw new CommandError(
          "failed",
          "This session didn't track file changes, so files can't be restored.",
        );
      case "unsupported-remote-session":
        throw unavailable("rewind this kind of session");
      default:
        throw new CommandError(
          "failed",
          clip(result.error, 300) || "The session couldn't rewind. Nothing was changed.",
        );
    }
  }

  async function clear(): Promise<CommandResult> {
    const { points } = await readRewindPoints();
    const first = points[0];
    if (!first) {
      notify("There's nothing to clear.", "/clear");
      return { kind: "done" };
    }
    return rewind(first.eventId, false, "/clear");
  }

  async function usage(): Promise<UsageInfo> {
    const rpcs = rpc();
    if (!rpcs?.usage?.getMetrics && !rpcs?.quota?.get) {
      return { available: false, remainingPercent: null, linesAdded: 0, linesRemoved: 0 };
    }
    const metrics = record(
      await readWithTimeout(() => rpcs.usage!.getMetrics!(), timeoutMs).catch(() => undefined),
    );
    const quota = record(
      await readWithTimeout(() => rpcs.quota!.get!(), timeoutMs).catch(() => undefined),
    );
    const changes = record(metrics.codeChanges);
    const remaining = record(record(quota.snapshots).premium_interactions).remainingPercentage;
    const integer = (value: unknown) =>
      Number.isInteger(value) && (value as number) >= 0 ? (value as number) : 0;
    return {
      available: true,
      remainingPercent:
        typeof remaining === "number" && remaining >= 0 && remaining <= 100
          ? Math.round(remaining * 10) / 10
          : null,
      linesAdded: integer(changes.linesAdded),
      linesRemoved: integer(changes.linesRemoved),
    };
  }

  return {
    list,
    run,
    setApprovals,
    agents,
    setAgent,
    rewindPoints,
    rewind: (eventId, files) => rewind(eventId, files),
    clear,
    usage,
  };
}
