import { expect, it } from "vite-plus/test";
import { insertMention, mentionTokenAt, routeSlash } from "../../ui/src/features/commands/model";
import type { CommandSummary } from "../../ui/src/shared";

const cmd = (name: string, kind: CommandSummary["kind"]): CommandSummary => ({
  name,
  description: "",
  kind,
  hint: null,
});
const list = [
  cmd("usage", "builtin"),
  cmd("rename", "builtin"),
  cmd("tdd", "skill"),
  cmd("clear", "app"),
  cmd("rewind", "app"),
  cmd("agent", "app"),
];

it("routes a lone leading slash command by what the session lists", () => {
  expect(routeSlash(list, "/usage")).toEqual({ kind: "run", name: "usage", input: "" });
  expect(routeSlash(list, " /Usage now ")).toEqual({ kind: "run", name: "usage", input: "now" });
  expect(routeSlash(list, "/tdd fix")).toEqual({ kind: "send" });
  expect(routeSlash(list, "/unknown")).toEqual({ kind: "send" });
  expect(routeSlash(list, "see /usage")).toEqual({ kind: "send" });
  expect(routeSlash(null, "/usage")).toEqual({ kind: "send" });
});

it("opens a confirmation for clear and rewind, and asks for a missing name or agent", () => {
  expect(routeSlash(list, "/clear")).toEqual({ kind: "dialog", dialog: "clear" });
  expect(routeSlash(list, "/rewind")).toEqual({ kind: "dialog", dialog: "rewind" });
  expect(routeSlash(list, "/rename")).toEqual({ kind: "dialog", dialog: "rename" });
  expect(routeSlash(list, "/rename New")).toEqual({ kind: "run", name: "rename", input: "New" });
  expect(routeSlash(list, "/agent")).toEqual({ kind: "dialog", dialog: "agent" });
  expect(routeSlash(list, "/agent rev")).toEqual({ kind: "agent", name: "rev" });
});

it("finds @ # & words only at the start of a draft or after whitespace", () => {
  expect(mentionTokenAt("look @src/a", 11, 11)).toEqual({
    trigger: "@",
    from: 5,
    to: 11,
    query: "src/a",
  });
  expect(mentionTokenAt("fix #12", 7, 7)?.trigger).toBe("#");
  expect(mentionTokenAt("&fo", 3, 3)?.query).toBe("fo");
  expect(mentionTokenAt("me@mail.com", 11, 11)).toBeNull();
  expect(mentionTokenAt("a && b", 4, 4)).toBeNull();
  expect(mentionTokenAt("# Title ", 8, 8)).toBeNull();
  expect(mentionTokenAt("@a", 2, 2, true)).toBeNull();
});

it("replaces the whole word and leaves the caret after the space", () => {
  const token = mentionTokenAt("see @sr now", 7, 7)!;
  expect(insertMention("see @sr now", token, "@src/a.ts")).toEqual({
    text: "see @src/a.ts now",
    caret: 14,
  });
});
