import { ERROR_CODES } from "./errors.mts";
import {
  isPlainObject,
  makeError,
  onlyKeys,
  SESSION_ID_PATTERN,
  type ValidationResult,
} from "./validation.mts";

/** Caps so one odd command, agent or file list can't flood the page. */
export const COMMAND_LIMITS = Object.freeze({
  maxCommands: 300,
  maxChoices: 60,
  maxName: 80,
  maxDescription: 300,
  maxHint: 120,
  maxInput: 4000,
  maxQuery: 80,
  maxAgents: 100,
  maxRewindPoints: 200,
  maxMentions: 30,
  maxNoticeChars: 12_000,
  maxLabel: 200,
});

/** `app` commands are the composer's own (`/clear`, `/rewind`, `/agent`, `/help`), built on session RPCs. */
export type CommandKind = "builtin" | "skill" | "client" | "app";
const COMMAND_KINDS: readonly string[] = ["builtin", "skill", "client", "app"];

export interface CommandChoice {
  name: string;
  description: string;
}

export interface CommandSummary {
  /** Command name without the leading slash. */
  name: string;
  description: string;
  kind: CommandKind;
  /** What the command expects after its name, when it says. */
  hint: string | null;
  /** Literal values the input accepts (`on`, `off`, `show`), as the session lists them. */
  choices?: CommandChoice[];
  /** The command needs input; picking it from the list leaves the cursor for it. */
  required?: boolean;
}

/** Permission modes as the session names them: `manual` asks for every approval. */
export const APPROVAL_MODES = Object.freeze(["manual", "assisted", "allow-all"] as const);
export type ApprovalMode = (typeof APPROVAL_MODES)[number];

export interface ApprovalsState {
  mode: ApprovalMode;
  /** The modes this session's policy lets the user pick. */
  modes: ApprovalMode[];
}

/** GET api/commands: everything the composer's slash picker and menu need. */
export interface CommandsInfo {
  /** False when this Copilot can't list slash commands; the picker then falls back to skills. */
  available: boolean;
  commands: CommandSummary[];
  /** Absent when this Copilot has no permission-mode RPC. */
  approvals?: ApprovalsState;
}

const SLASH_NAME = /^[A-Za-z0-9_.:-]+$/;
const EVENT_ID = /^[\w.:-]{1,128}$/;
const AGENT_NAME = /^[\w .:/@-]{1,100}$/;

const text = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.length <= max && !/[\p{Cc}\p{Cf}]/u.test(value);
const isApprovalMode = (value: unknown): value is ApprovalMode =>
  APPROVAL_MODES.includes(value as ApprovalMode);

export function validateApprovals(value: unknown): value is ApprovalsState {
  return (
    isPlainObject(value) &&
    onlyKeys(value, ["mode", "modes"]) &&
    isApprovalMode(value.mode) &&
    Array.isArray(value.modes) &&
    value.modes.length <= APPROVAL_MODES.length &&
    value.modes.every(isApprovalMode)
  );
}

export function validateCommandsInfo(value: unknown): value is CommandsInfo {
  if (
    !isPlainObject(value) ||
    !onlyKeys(value, ["available", "commands", "approvals"]) ||
    typeof value.available !== "boolean" ||
    !Array.isArray(value.commands) ||
    value.commands.length > COMMAND_LIMITS.maxCommands ||
    (!value.available && value.commands.length > 0) ||
    (value.approvals !== undefined && !validateApprovals(value.approvals))
  ) {
    return false;
  }
  const names = new Set<string>();
  return value.commands.every((command) => {
    if (
      !isPlainObject(command) ||
      !onlyKeys(command, ["name", "description", "kind", "hint", "choices", "required"]) ||
      typeof command.name !== "string" ||
      command.name.length > COMMAND_LIMITS.maxName ||
      !SLASH_NAME.test(command.name) ||
      names.has(command.name.toLowerCase()) ||
      !text(command.description, COMMAND_LIMITS.maxDescription) ||
      !COMMAND_KINDS.includes(command.kind as string) ||
      !(command.hint === null || text(command.hint, COMMAND_LIMITS.maxHint)) ||
      (command.required !== undefined && typeof command.required !== "boolean") ||
      (command.choices !== undefined &&
        (!Array.isArray(command.choices) ||
          command.choices.length > COMMAND_LIMITS.maxChoices ||
          !command.choices.every(
            (choice) =>
              isPlainObject(choice) &&
              onlyKeys(choice, ["name", "description"]) &&
              text(choice.name, COMMAND_LIMITS.maxName) &&
              text(choice.description, COMMAND_LIMITS.maxDescription),
          )))
    ) {
      return false;
    }
    names.add(command.name.toLowerCase());
    return true;
  });
}

export const MENTION_TRIGGERS = Object.freeze(["@", "#", "&"] as const);
export type MentionTrigger = (typeof MENTION_TRIGGERS)[number];

/**
 * What the user chose to do. Every one is an explicit tap, menu choice or typed slash command; the
 * host never builds one from model output or transcript text.
 */
export type CommandAction =
  | { type: "run"; name: string; input?: string }
  | { type: "approvals"; mode: ApprovalMode }
  | { type: "agent"; name: string | null }
  | { type: "agents" }
  | { type: "rewind-points" }
  | { type: "rewind"; eventId: string; files: boolean }
  | { type: "clear" }
  | { type: "mentions"; trigger: MentionTrigger; query: string };

export interface CommandPayload {
  sessionId: string;
  action: CommandAction;
}

/** Validates POST api/commands: { sessionId, action: { type, ... } }; unknown keys are rejected. */
export function validateCommandPayload(body: unknown): ValidationResult<CommandPayload> {
  const bad = (message: string) => makeError(ERROR_CODES.badRequest, message);
  if (!isPlainObject(body) || !onlyKeys(body, ["sessionId", "action"])) {
    return bad("Body must be { sessionId, action }.");
  }
  const { sessionId, action } = body;
  if (typeof sessionId !== "string" || !SESSION_ID_PATTERN.test(sessionId)) {
    return bad("sessionId is missing or malformed.");
  }
  if (!isPlainObject(action) || typeof action.type !== "string") return bad("action is missing.");
  const keys = (allowed: string[]) => onlyKeys(action, ["type", ...allowed]);
  switch (action.type) {
    case "run": {
      const { name, input } = action;
      if (
        !keys(["name", "input"]) ||
        typeof name !== "string" ||
        name.length > COMMAND_LIMITS.maxName ||
        !SLASH_NAME.test(name)
      ) {
        return bad("name is missing or malformed.");
      }
      if (
        input !== undefined &&
        (typeof input !== "string" || input.length > COMMAND_LIMITS.maxInput)
      ) {
        return bad("input must be a short string.");
      }
      return {
        ok: true,
        value: { sessionId, action: { type: "run", name, ...(input ? { input } : {}) } },
      };
    }
    case "approvals":
      if (!keys(["mode"]) || !isApprovalMode(action.mode)) {
        return bad("mode must be manual, assisted or allow-all.");
      }
      return { ok: true, value: { sessionId, action: { type: "approvals", mode: action.mode } } };
    case "agent":
      if (
        !keys(["name"]) ||
        !(action.name === null || (typeof action.name === "string" && AGENT_NAME.test(action.name)))
      ) {
        return bad("name must be an agent name or null.");
      }
      return { ok: true, value: { sessionId, action: { type: "agent", name: action.name } } };
    case "agents":
    case "rewind-points":
    case "clear":
      if (!keys([])) return bad("Unexpected field.");
      return { ok: true, value: { sessionId, action: { type: action.type } } };
    case "rewind":
      if (
        !keys(["eventId", "files"]) ||
        typeof action.eventId !== "string" ||
        !EVENT_ID.test(action.eventId) ||
        typeof action.files !== "boolean"
      ) {
        return bad("eventId and files are required.");
      }
      return {
        ok: true,
        value: {
          sessionId,
          action: { type: "rewind", eventId: action.eventId, files: action.files },
        },
      };
    case "mentions":
      if (
        !keys(["trigger", "query"]) ||
        !MENTION_TRIGGERS.includes(action.trigger as MentionTrigger) ||
        typeof action.query !== "string" ||
        action.query.length > COMMAND_LIMITS.maxQuery
      ) {
        return bad("trigger and a short query are required.");
      }
      return {
        ok: true,
        value: {
          sessionId,
          action: {
            type: "mentions",
            trigger: action.trigger as MentionTrigger,
            query: action.query,
          },
        },
      };
    default:
      return bad("Unknown action.");
  }
}

export interface SubcommandOption {
  name: string;
  description: string;
  group?: string;
}
export interface AgentOption {
  name: string;
  displayName: string;
  description: string;
}
export interface RewindPoint {
  eventId: string;
  text: string;
  timestamp: string;
  /** Files changed from this turn on that a rewind could restore. */
  fileCount: number;
}
export interface MentionItem {
  /** What goes into the draft in place of the typed token, ready to send as text. */
  insert: string;
  label: string;
  detail?: string;
}

/** The body of a successful POST api/commands; effects like notices travel on the event stream. */
export type CommandResult =
  | { kind: "done" }
  | { kind: "choose"; command: string; title: string; options: SubcommandOption[] }
  | { kind: "prefill"; text: string }
  | { kind: "approvals"; approvals: ApprovalsState }
  | { kind: "agents"; current: string | null; agents: AgentOption[] }
  | { kind: "rewind-points"; tracking: boolean; points: RewindPoint[] }
  | { kind: "mentions"; items: MentionItem[] };

export function validateCommandResult(value: unknown): value is CommandResult {
  if (!isPlainObject(value)) return false;
  switch (value.kind) {
    case "done":
      return onlyKeys(value, ["kind"]);
    case "prefill":
      return typeof value.text === "string" && value.text.length <= COMMAND_LIMITS.maxInput * 2;
    case "approvals":
      return validateApprovals(value.approvals);
    case "choose":
      return (
        text(value.command, COMMAND_LIMITS.maxName) &&
        text(value.title, COMMAND_LIMITS.maxDescription) &&
        Array.isArray(value.options) &&
        value.options.length <= COMMAND_LIMITS.maxChoices &&
        value.options.every(
          (option) =>
            isPlainObject(option) &&
            text(option.name, COMMAND_LIMITS.maxName) &&
            text(option.description, COMMAND_LIMITS.maxDescription) &&
            (option.group === undefined || text(option.group, COMMAND_LIMITS.maxName)),
        )
      );
    case "agents":
      return (
        (value.current === null || text(value.current, 100)) &&
        Array.isArray(value.agents) &&
        value.agents.length <= COMMAND_LIMITS.maxAgents &&
        value.agents.every(
          (agent) =>
            isPlainObject(agent) &&
            text(agent.name, 100) &&
            text(agent.displayName, COMMAND_LIMITS.maxLabel) &&
            text(agent.description, COMMAND_LIMITS.maxDescription),
        )
      );
    case "rewind-points":
      return (
        typeof value.tracking === "boolean" &&
        Array.isArray(value.points) &&
        value.points.length <= COMMAND_LIMITS.maxRewindPoints &&
        value.points.every(
          (point) =>
            isPlainObject(point) &&
            typeof point.eventId === "string" &&
            EVENT_ID.test(point.eventId) &&
            text(point.text, COMMAND_LIMITS.maxLabel) &&
            typeof point.timestamp === "string" &&
            Number.isInteger(point.fileCount),
        )
      );
    case "mentions":
      return (
        Array.isArray(value.items) &&
        value.items.length <= COMMAND_LIMITS.maxMentions &&
        value.items.every(
          (item) =>
            isPlainObject(item) &&
            text(item.insert, COMMAND_LIMITS.maxLabel) &&
            text(item.label, COMMAND_LIMITS.maxLabel) &&
            (item.detail === undefined || text(item.detail, COMMAND_LIMITS.maxDescription)),
        )
      );
    default:
      return false;
  }
}

/** GET api/usage: a short quota and activity summary for the usage chip. No account details. */
export interface UsageInfo {
  /** False when this Copilot can't report usage; the chip stays hidden. */
  available: boolean;
  /** Share of the premium allowance left, 0-100, when the account has a metered one. */
  remainingPercent: number | null;
  linesAdded: number;
  linesRemoved: number;
}

export function validateUsageInfo(value: unknown): value is UsageInfo {
  return (
    isPlainObject(value) &&
    onlyKeys(value, ["available", "remainingPercent", "linesAdded", "linesRemoved"]) &&
    typeof value.available === "boolean" &&
    (value.remainingPercent === null ||
      (typeof value.remainingPercent === "number" &&
        value.remainingPercent >= 0 &&
        value.remainingPercent <= 100)) &&
    Number.isInteger(value.linesAdded) &&
    Number.isInteger(value.linesRemoved)
  );
}
