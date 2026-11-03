// Preview fixtures and handler for the composer's native commands (`api/commands*`, `api/usage`).
// Mirrors the host's answers closely enough to see every state in `npx vp dev`; nothing here touches
// a real session.
import {
  COMMAND_LIMITS,
  ERROR_CODES,
  type CommandAction,
  type CommandResult,
  type CommandsInfo,
  type MentionItem,
  type UsageInfo,
} from "../../src/shared/contract.mts";
import { applyChange, broadcast, upsert } from "./session.mts";
import type { MockSession } from "./session.mts";

const builtin = (
  name: string,
  description: string,
  extra: Partial<CommandsInfo["commands"][0]> = {},
) => ({ name, description, kind: "builtin", hint: null, ...extra }) as CommandsInfo["commands"][0];

export const SAMPLE_COMMANDS: CommandsInfo["commands"] = [
  builtin("allow-all", "Enable all permissions", {
    hint: "[on|off|show]",
    choices: [
      { name: "on", description: "Enable all permissions" },
      { name: "off", description: "Ask for approval again" },
      { name: "show", description: "Show the current setting" },
    ],
  }),
  builtin("autopilot", "Toggle autopilot mode", { hint: "[on|off]" }),
  builtin("compact", "Summarize conversation history to reduce context window usage", {
    hint: "focus instructions",
  }),
  builtin("context", "Show context window token usage and visualization"),
  builtin("env", "Show loaded environment details"),
  builtin("list-dirs", "Display allowed directories and exact session path grants"),
  builtin("mcp", "Manage MCP server configuration", { hint: "list|show|enable|disable|reload" }),
  builtin("plan", "Create an implementation plan before coding", { hint: "prompt" }),
  builtin("rename", "Rename the current session", { hint: "name", required: true }),
  builtin("usage", "Display session usage metrics and statistics"),
  { name: "grill-me", description: "Interview me about a plan", kind: "skill", hint: null },
  {
    name: "help",
    description: "Show the slash commands you can use here",
    kind: "app",
    hint: null,
  },
  {
    name: "rewind",
    description: "Go back to an earlier message and discard the rest",
    kind: "app",
    hint: null,
  },
  { name: "clear", description: "Clear the conversation history", kind: "app", hint: null },
  {
    name: "agent",
    description: "Choose a custom agent for this session",
    kind: "app",
    hint: "agent name",
  },
];

const AGENTS = [
  { name: "reviewer", displayName: "Reviewer", description: "Reviews changes for bugs and risks." },
  { name: "writer", displayName: "Docs writer", description: "Writes and edits documentation." },
];

const FILES = [
  "README.md",
  "src/host/commands/service.mts",
  "src/host/commands/mentions.mts",
  "ui/src/views/ChatView.tsx",
  "ui/src/components/Composer.tsx",
  "docs/my notes.md",
];
const ISSUES: MentionItem[] = [
  { insert: "#42", label: "#42 Slash commands in the composer", detail: "Issue · open" },
  { insert: "#41", label: "#41 Rewind from the phone", detail: "Pull request · merged" },
];
const SESSIONS: MentionItem[] = [
  {
    insert: '&"Live browser performance audit"',
    label: "Live browser performance audit",
    detail: "copilot-companion",
  },
  { insert: '&"Model picker"', label: "Model picker" },
];

export function commandsInfo(session: MockSession): CommandsInfo {
  return {
    available: true,
    commands: SAMPLE_COMMANDS,
    approvals: { mode: session.approvals, modes: ["manual", "assisted", "allow-all"] },
  };
}

export const SAMPLE_USAGE: UsageInfo = {
  available: true,
  remainingPercent: 94.9,
  linesAdded: 120,
  linesRemoved: 34,
};

let notices = 0;
function notice(session: MockSession, text: string, title?: string) {
  notices += 1;
  upsert(session, {
    id: `notice:mock-${notices}`,
    kind: "notice",
    text,
    ...(title ? { title } : {}),
    timestamp: new Date().toISOString(),
  });
}

function resync(session: MockSession, generation: string) {
  broadcast(session, "snapshot", {
    generation,
    snapshot: {
      entries: session.entries,
      status: session.status,
      prompts: session.prompts,
      activity: session.activity,
      context: session.context,
    },
    controls: session.controls,
  });
}

const ok = (result: CommandResult) => ({ status: 200, body: { ok: true, result } });
const fail = (code: string, message: string) => ({
  status: code === ERROR_CODES.commandUnavailable ? 501 : 502,
  body: { ok: false, code, message },
});

const APPROVAL_TEXT = {
  manual: "Ask for approval on every action.",
  assisted: "Assisted approvals: a model reviews each request.",
  "allow-all": "Allow all actions without asking.",
} as const;

/** Runs one action against the preview session; returns the HTTP status and body to send. */
export function handleCommandAction(
  session: MockSession,
  generation: string,
  action: CommandAction,
) {
  switch (action.type) {
    case "approvals":
      session.approvals = action.mode;
      notice(session, APPROVAL_TEXT[action.mode], "Approvals");
      return ok({
        kind: "approvals",
        approvals: { mode: action.mode, modes: ["manual", "assisted", "allow-all"] },
      });
    case "agents":
      return ok({ kind: "agents", current: session.agent, agents: AGENTS });
    case "agent": {
      const found = AGENTS.find((agent) => agent.name === action.name);
      if (action.name !== null && !found)
        return fail(ERROR_CODES.commandFailed, `Custom agent '${action.name}' not found`);
      session.agent = action.name;
      notice(session, found ? `Using ${found.displayName}.` : "Using the default agent.", "/agent");
      return ok({ kind: "done" });
    }
    case "rewind-points":
      return ok({
        kind: "rewind-points",
        tracking: true,
        points: session.entries
          .filter((entry) => entry.kind === "user")
          .map((entry, index) => ({
            eventId: `evt-${entry.id.replace(/[^\w.:-]/g, "_")}`,
            text: entry.text.slice(0, COMMAND_LIMITS.maxLabel),
            timestamp: entry.timestamp,
            fileCount: index % 2,
          })),
      });
    case "rewind":
    case "clear": {
      const users = session.entries.filter((entry) => entry.kind === "user");
      const target =
        action.type === "clear"
          ? users[0]
          : users.find((entry) => `evt-${entry.id.replace(/[^\w.:-]/g, "_")}` === action.eventId);
      if (!target) return fail(ERROR_CODES.commandFailed, "That message is no longer there.");
      session.entries = session.entries.slice(0, session.entries.indexOf(target));
      resync(session, generation);
      notice(
        session,
        action.type === "clear" ? "Conversation cleared." : "Conversation rewound.",
        action.type === "clear" ? "/clear" : "/rewind",
      );
      return ok({ kind: "done" });
    }
    case "mentions": {
      const query = action.query.toLowerCase();
      const pool: MentionItem[] =
        action.trigger === "@"
          ? FILES.map((path) => ({
              insert: path.includes(" ") ? `@"${path}"` : `@${path}`,
              label: path.slice(path.lastIndexOf("/") + 1),
              detail: path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : undefined,
            }))
          : action.trigger === "#"
            ? ISSUES
            : SESSIONS;
      return ok({
        kind: "mentions",
        items: pool.filter((item) => item.label.toLowerCase().includes(query)),
      });
    }
    case "run":
      return runCommand(session, action.name, action.input ?? "");
  }
}

function runCommand(session: MockSession, name: string, input: string) {
  const title = `/${name}${input ? ` ${input}` : ""}`;
  switch (name.toLowerCase()) {
    case "usage":
      notice(session, "Session Usage\n\nChanges: +120 -34\nRequests: 3 AI Credits (42s)", title);
      break;
    case "context":
      notice(session, "Context window: 32,000 / 128,000 tokens (25%)", title);
      break;
    case "env":
      notice(
        session,
        "Custom Instructions\n- AGENTS.md\n\nSkills\n- grill-me (C:\\Users\\me\\.agents\\skills\\grill-me\\SKILL.md)\n\nPlain text only: <b>no markup</b> is rendered.",
        title,
      );
      break;
    case "list-dirs":
      notice(
        session,
        "Allowed directories for file access:\n\n1. C:\\Code\\copilot-companion\n2. C:\\Users\\me\\AppData\\Local\\Temp",
        title,
      );
      break;
    case "help":
      notice(
        session,
        SAMPLE_COMMANDS.map((command) => `/${command.name}\n    ${command.description}`).join("\n"),
        title,
      );
      break;
    case "compact":
      notice(session, "Conversation compacted: 18,400 tokens freed.", title);
      break;
    case "rename":
      if (!input) return fail(ERROR_CODES.commandFailed, "Usage: /rename <name>");
      notice(session, `Session renamed to: ${input}`, title);
      break;
    case "allow-all": {
      const next = input === "off" ? "manual" : input === "show" ? session.approvals : "allow-all";
      session.approvals = next;
      notice(session, `Permission policy: ${APPROVAL_TEXT[next]}`, title);
      break;
    }
    case "autopilot":
    case "plan": {
      if (name.toLowerCase() === "plan" && input) {
        notice(session, "Planning is a preview here: nothing was sent.", title);
        break;
      }
      const mode =
        name.toLowerCase() === "plan" ? "plan" : input === "off" ? "interactive" : "autopilot";
      const next = structuredClone(session.controls);
      if (!applyChange(next, { mode })) {
        session.controls = next;
        broadcast(session, "controls", { controls: next });
      }
      notice(session, `Switched to ${mode} mode.`, title);
      break;
    }
    case "mcp":
      if (!input) {
        return ok({
          kind: "choose",
          command: "mcp",
          title: "MCP servers",
          options: [
            { name: "list", description: "List configured servers" },
            { name: "reload", description: "Reload server configuration" },
          ],
        });
      }
      notice(session, "No MCP servers configured.", title);
      break;
    default:
      return fail(ERROR_CODES.commandFailed, `/${name} isn't available in the preview.`);
  }
  return ok({ kind: "done" });
}
