// The composer's keyboard shortcuts in one place: what each key does, so the field, the buttons'
// tooltips and the tests agree. Every function here is pure; the composer wires the results to
// its actions.
import { togglesDictation } from "../features/dictation/model";
import { cyclesMode } from "./controls/mode";
import { queuesOnEnter } from "./sendPress";

export interface ComposerKeyEvent {
  key: string;
  code: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  isComposing: boolean;
  repeat: boolean;
}

export type ComposerAction = "send" | "queue" | "newline" | "cycleMode" | "toggleDictation";

/**
 * What a key press in the message box means. Enter sends, Ctrl/Cmd/Alt+Enter queues, Shift+Enter
 * is left to the field (a new line); Ctrl+Space toggles dictation and Alt+M steps the mode. Nothing
 * fires during IME composition. `repeat` is reported to the caller, which ignores held keys for
 * actions that must happen once.
 */
export function composerAction(event: ComposerKeyEvent): ComposerAction | null {
  if (event.isComposing) return null;
  if (togglesDictation(event)) return "toggleDictation";
  if (cyclesMode(event)) return "cycleMode";
  if (event.key !== "Enter") return null;
  if (event.shiftKey) return "newline";
  return queuesOnEnter(event) ? "queue" : "send";
}

export interface ShortcutRow {
  action: ComposerAction | "stop" | "confirmDictation" | "cancelDictation";
  keys: string;
  label: string;
}

/** The shortcut reference, in the order shown to the reader. */
export const COMPOSER_SHORTCUTS: readonly ShortcutRow[] = [
  { action: "send", keys: "Enter", label: "Send now" },
  { action: "newline", keys: "Shift+Enter", label: "New line" },
  { action: "queue", keys: "Ctrl/Cmd/Alt+Enter", label: "Queue the message" },
  { action: "stop", keys: "Esc", label: "Stop the running turn" },
  { action: "toggleDictation", keys: "Ctrl+Space", label: "Start or finish dictation" },
  { action: "confirmDictation", keys: "Esc", label: "Finish dictation and keep the words" },
  { action: "cycleMode", keys: "Alt+M", label: "Next mode" },
];
