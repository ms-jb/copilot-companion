// Pure decisions for the composer's slash commands and mentions, kept apart so they test in Node.
import { parseSlashCommand, type CommandSummary, type MentionTrigger } from "../../shared";

export type SlashRoute =
  /** Not a command the host runs (plain text, an unknown name or a skill): send it as typed. */
  | { kind: "send" }
  | { kind: "run"; name: string; input: string }
  | { kind: "dialog"; dialog: "clear" | "rewind" | "agent" | "rename" }
  | { kind: "agent"; name: string };

/**
 * What sending `text` should do. A lone leading `/name input` whose name is a listed builtin, client
 * or app command runs that command; skills keep their own expansion on send, and anything the
 * session doesn't list is sent to the model as typed.
 */
export function routeSlash(commands: readonly CommandSummary[] | null, text: string): SlashRoute {
  const parsed = parseSlashCommand(text);
  if (!parsed || !commands) return { kind: "send" };
  const wanted = parsed.name.toLowerCase();
  const command = commands.find((entry) => entry.name.toLowerCase() === wanted);
  if (!command || command.kind === "skill") return { kind: "send" };
  if (command.kind === "app") {
    if (wanted === "clear" || wanted === "rewind") return { kind: "dialog", dialog: wanted };
    if (wanted === "agent") {
      return parsed.input
        ? { kind: "agent", name: parsed.input }
        : { kind: "dialog", dialog: "agent" };
    }
  }
  // /rename needs a name: asking for it beats the session's usage error.
  if (wanted === "rename" && !parsed.input) return { kind: "dialog", dialog: "rename" };
  return { kind: "run", name: command.name, input: parsed.input };
}

export interface MentionToken {
  trigger: MentionTrigger;
  /** Index of the trigger character. */
  from: number;
  /** End of the whole word, which may run past the caret. */
  to: number;
  /** What is typed between the trigger and the caret: the picker's filter. */
  query: string;
}

const MENTION_CHAR = /[\w./\\:-]/;
const BLANK = /\s/;

/**
 * The `@file`, `#issue` or `&session` word the caret is in, or null. The trigger has to start the
 * draft or follow whitespace, so emails (`a@b.c`), shell `&&` and URL fragments never open a picker;
 * a selection or IME composition never does either.
 */
export function mentionTokenAt(
  text: string,
  start: number,
  end: number,
  composing = false,
): MentionToken | null {
  if (composing || start !== end) return null;
  let from = start - 1;
  while (from >= 0 && MENTION_CHAR.test(text[from]!)) from -= 1;
  const trigger = text[from];
  if (from < 0 || (trigger !== "@" && trigger !== "#" && trigger !== "&")) return null;
  if (from > 0 && !BLANK.test(text[from - 1]!)) return null;
  let to = start;
  while (to < text.length && MENTION_CHAR.test(text[to]!)) to += 1;
  return { trigger, from, to, query: text.slice(from + 1, start) };
}

/** The draft with `token` replaced by `insert` and a space; the caret lands after the space. */
export function insertMention(
  text: string,
  token: MentionToken,
  insert: string,
): { text: string; caret: number } {
  const after = text.slice(token.to);
  const space = /^[ \t]/.test(after) ? "" : " ";
  return {
    text: text.slice(0, token.from) + insert + space + after,
    caret: token.from + insert.length + 1,
  };
}

/** "Allow all" and the other approval modes in the words the Copilot app uses. */
export const APPROVAL_LABELS = {
  manual: { label: "Ask for approvals", hint: "Every action waits for your approval" },
  assisted: { label: "Assisted approvals", hint: "A model reviews each request first" },
  "allow-all": { label: "Allow all", hint: "Run actions without asking" },
} as const;
