import { expect, it } from "vite-plus/test";
import {
  COMPOSER_SHORTCUTS,
  composerAction,
  type ComposerKeyEvent,
} from "../../ui/src/components/composerShortcuts";

const key = (over: Partial<ComposerKeyEvent>): ComposerKeyEvent => ({
  key: "",
  code: "",
  shiftKey: false,
  ctrlKey: false,
  altKey: false,
  metaKey: false,
  isComposing: false,
  repeat: false,
  ...over,
});
const enter = (over: Partial<ComposerKeyEvent> = {}) =>
  key({ key: "Enter", code: "Enter", ...over });

it("sends on Enter, queues with Ctrl, Cmd or Alt and leaves Shift+Enter as a new line", () => {
  expect(composerAction(enter())).toBe("send");
  expect(composerAction(enter({ ctrlKey: true }))).toBe("queue");
  expect(composerAction(enter({ metaKey: true }))).toBe("queue");
  expect(composerAction(enter({ altKey: true }))).toBe("queue");
  expect(composerAction(enter({ shiftKey: true }))).toBe("newline");
});

it("steps the mode on Alt+M and toggles dictation on Ctrl+Space, each alone", () => {
  expect(composerAction(key({ code: "KeyM", key: "µ", altKey: true }))).toBe("cycleMode");
  expect(composerAction(key({ code: "KeyM", altKey: true, shiftKey: true }))).toBeNull();
  expect(composerAction(key({ code: "KeyM" }))).toBeNull();
  expect(composerAction(key({ code: "Space", key: " ", ctrlKey: true }))).toBe("toggleDictation");
  expect(composerAction(key({ code: "Space", ctrlKey: true, altKey: true }))).toBeNull();
  expect(composerAction(key({ code: "Space", key: " " }))).toBeNull();
});

it("never acts during IME composition, and leaves Tab and Shift+Tab to the browser", () => {
  expect(composerAction(enter({ isComposing: true }))).toBeNull();
  expect(composerAction(key({ code: "Space", ctrlKey: true, isComposing: true }))).toBeNull();
  expect(composerAction(key({ key: "Tab", code: "Tab" }))).toBeNull();
  expect(composerAction(key({ key: "Tab", code: "Tab", shiftKey: true }))).toBeNull();
});

it("documents each shortcut once with its keys", () => {
  const actions = COMPOSER_SHORTCUTS.map((row) => `${row.action}:${row.keys}`);
  expect(new Set(actions).size).toBe(actions.length);
  expect(COMPOSER_SHORTCUTS.find((row) => row.action === "cycleMode")?.keys).toBe("Alt+M");
});
