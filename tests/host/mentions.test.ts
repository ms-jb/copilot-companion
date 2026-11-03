import { expect, it, vi } from "vite-plus/test";
import {
  createMentionService,
  fileMention,
  rankFiles,
  type Exec,
} from "../../src/host/commands/mentions.mts";
import type { SessionsInfo } from "../../src/shared/contract.mts";

const sessions = async (): Promise<SessionsInfo> => ({
  sessionId: "s-1",
  source: "app",
  checkedAt: "2026-11-03T10:00:00.000Z",
  sessions: [
    {
      id: "s-1",
      title: "This one",
      project: null,
      state: "idle",
      updatedAt: null,
      current: true,
      canOpen: false,
    },
    {
      id: "s-2",
      title: 'Fix the "login" bug',
      project: "web",
      state: "idle",
      updatedAt: null,
      current: false,
      canOpen: false,
    },
    {
      id: "s-3",
      title: "Plan the release",
      project: null,
      state: "busy",
      updatedAt: null,
      current: false,
      canOpen: false,
    },
  ],
});

const withRpc = (rpc: object = {}) => ({
  rpc: () => rpc,
  getSessions: sessions,
  fallbackDir: () => "/repo",
});

it("ranks file paths: basename prefix, then basename match, then path match", () => {
  const files = [
    "src/a/util.ts",
    "docs/utility.md",
    "src/util/index.ts",
    "README.md",
    "lib/other.ts",
  ];
  expect(rankFiles(files, "util", 10)).toEqual([
    "src/a/util.ts",
    "docs/utility.md",
    "src/util/index.ts",
  ]);
  expect(rankFiles(files, "", 2)).toEqual(files.slice(0, 2));
  expect(rankFiles(files, "zzz", 5)).toEqual([]);
  expect(fileMention("a b/c.ts")).toBe('@"a b/c.ts"');
});

it("lists tracked and untracked files from git in the session's working directory, cached", async () => {
  const exec = vi.fn<Exec>(async () => "src/app.ts\0src/util.ts\0README.md\0");
  const service = createMentionService({
    ...withRpc({ metadata: { snapshot: async () => ({ workingDirectory: "/work" }) } }),
    exec,
  });
  expect(await service.mentions("@", "app")).toEqual([
    { insert: "@src/app.ts", label: "app.ts", detail: "src" },
  ]);
  await service.mentions("@", "util");
  expect(exec).toHaveBeenCalledTimes(1);
  expect(exec).toHaveBeenCalledWith(
    "git",
    ["ls-files", "-co", "--exclude-standard", "-z"],
    expect.objectContaining({ cwd: "/work" }),
  );
});

it("uses the session's host-driven completions when it advertises the trigger", async () => {
  const request = vi.fn(async () => ({
    items: [
      { insertText: "@docs/guide.md", label: "guide.md", kind: "document" },
      { insertText: "" },
    ],
  }));
  const exec = vi.fn<Exec>();
  const service = createMentionService({
    ...withRpc({
      completions: { getTriggerCharacters: async () => ({ triggerCharacters: ["@"] }), request },
    }),
    exec,
  });
  expect(await service.mentions("@", "gu")).toEqual([
    { insert: "@docs/guide.md", label: "guide.md", detail: "document" },
  ]);
  expect(request).toHaveBeenCalledWith({ text: "@gu", offset: 3 });
  expect(exec).not.toHaveBeenCalled();
  // A trigger the session doesn't advertise falls back to ours.
  exec.mockResolvedValueOnce("a.ts\0");
  expect(await service.mentions("#", "")).toEqual([]);
});

it("lists issues and pull requests through gh, newest first, with the query passed as an argument", async () => {
  const exec = vi.fn<Exec>(async (_file, args) =>
    JSON.stringify(
      args[0] === "issue"
        ? [{ number: 3, title: "Old issue", state: "OPEN" }]
        : [{ number: 9, title: "New\nPR", state: "MERGED" }],
    ),
  );
  const service = createMentionService({ ...withRpc(), exec });
  const items = await service.mentions("#", "bug; rm -rf");
  expect(items.map((item) => item.insert)).toEqual(["#9", "#3"]);
  expect(items[0]).toEqual({ insert: "#9", label: "#9 New PR", detail: "Pull request · merged" });
  const args = exec.mock.calls[0]![1];
  expect(args).toContain("--search");
  expect(args[args.indexOf("--search") + 1]).toBe("bug; rm -rf");
});

it("returns an empty list when gh or git fail", async () => {
  const exec = vi.fn<Exec>(async () => {
    throw new Error("gh not installed");
  });
  const service = createMentionService({ ...withRpc(), exec });
  expect(await service.mentions("#", "x")).toEqual([]);
  expect(await service.mentions("@", "x")).toEqual([]);
});

it("lists other sessions by title with quotes made safe", async () => {
  const service = createMentionService(withRpc());
  expect((await service.mentions("&", "fix")).map((item) => item.insert)).toEqual([
    "&\"Fix the 'login' bug\"",
  ]);
  expect((await service.mentions("&", "")).map((item) => item.label)).toEqual([
    'Fix the "login" bug',
    "Plan the release",
  ]);
});
