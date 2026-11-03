import { request } from "node:http";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { Bridge } from "../../src/host/bridge.mts";
import { createProviderServer } from "../../src/host/server.mts";
import type { ProviderServer } from "../../src/host/server.mts";
import { API, ERROR_CODES, HEADERS } from "../../src/shared/contract.mts";
import type { SessionsInfo } from "../../src/shared/contract.mts";

let server: ProviderServer;
let bridge: Bridge;
let effects: ReturnType<typeof vi.fn>[];
let getSessions: ReturnType<typeof vi.fn<() => Promise<SessionsInfo>>>;
const controls = {
  available: { mode: false, model: false, reasoningEffort: false, contextTier: false },
  models: [],
};
const posts = [
  [API.send, { requestId: "request-1", text: "hello" }],
  [API.controls, { change: { mode: "plan" } }],
  [API.respond, { requestId: "p", response: { kind: "permission", decision: "deny" } }],
  [API.reload, {}],
  [API.stop, {}],
  [API.queue, { action: "remove", id: "queued-1" }],
  [API.commands, { action: { type: "clear" } }],
  [API.openSession, { targetId: "00000000-0000-4000-8000-000000000002" }],
] as const;

beforeEach(async () => {
  const actions = {
    send: vi.fn<Bridge["send"]>(async (_text, requestId) => ({
      ok: true,
      status: "accepted",
      requestId,
    })),
    applyControl: vi.fn<Bridge["applyControl"]>(async () => controls),
    reloadExtensions: vi.fn<Bridge["reloadExtensions"]>(() => true),
    stop: vi.fn<Bridge["stop"]>(async () => "stopped"),
    respond: vi.fn<Bridge["respond"]>(async () => ({ ok: true, status: "accepted" })),
    changeQueue: vi.fn<Bridge["changeQueue"]>(async () => "done"),
  };
  const openSession = vi.fn(async (_targetId: string) => "opened" as const);
  const commands = {
    list: vi.fn<Bridge["commands"]["list"]>(async () => ({ available: true, commands: [] })),
    run: vi.fn<Bridge["commands"]["run"]>(async () => ({ kind: "done" })),
    setApprovals: vi.fn<Bridge["commands"]["setApprovals"]>(async () => ({ kind: "done" })),
    agents: vi.fn<Bridge["commands"]["agents"]>(async () => ({ kind: "done" })),
    setAgent: vi.fn<Bridge["commands"]["setAgent"]>(async () => ({ kind: "done" })),
    rewindPoints: vi.fn<Bridge["commands"]["rewindPoints"]>(async () => ({ kind: "done" })),
    rewind: vi.fn<Bridge["commands"]["rewind"]>(async () => ({ kind: "done" })),
    clear: vi.fn<Bridge["commands"]["clear"]>(async () => ({ kind: "done" })),
    usage: vi.fn<Bridge["commands"]["usage"]>(async () => ({
      available: true,
      remainingPercent: 50,
      linesAdded: 1,
      linesRemoved: 0,
    })),
  };
  effects = [
    ...Object.values(actions),
    openSession,
    commands.run,
    commands.setApprovals,
    commands.setAgent,
    commands.rewind,
    commands.clear,
  ];
  getSessions = vi.fn<() => Promise<SessionsInfo>>(async () => ({
    sessionId: "session-1",
    source: "app",
    checkedAt: "2026-10-17T20:00:00.000Z",
    sessions: [],
  }));
  bridge = {
    ...actions,
    commands,
    sessionId: "session-1",
    getSnapshot: () => ({ seq: 0, snapshot: { entries: [], status: { phase: "idle" } }, controls }),
    subscribe: () => () => {},
    refreshPrompts: () => {},
    listSkills: async () => ({ available: true, skills: [] }),
    readContext: async () => ({ usage: null, compacting: false, actions: { refresh: false } }),
  };
  server = await createProviderServer({
    config: { canvasId: "test", assistantName: "Test", description: "Test", defaultView: "chat" },
    bridge,
    csrfToken: "csrf",
    generation: "generation",
    token: "capability",
    getSessions,
    openSession,
  }).start();
});
afterEach(async () => {
  await server.close();
});

function post(path: string, body: unknown, headers: Record<string, string | undefined> = {}) {
  const all: Record<string, string | undefined> = {
    host: `127.0.0.1:${server.port}`,
    origin: server.origin,
    "content-type": "application/json",
    [HEADERS.csrf]: server.csrfToken,
    [HEADERS.generation]: server.generation,
    ...headers,
  };
  return new Promise<{ status: number; body: Record<string, unknown> }>((resolve, reject) => {
    const req = request(
      server.url + path,
      {
        method: "POST",
        headers: Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined)),
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          text += chunk;
        });
        res.on("end", () => resolve({ status: res.statusCode!, body: JSON.parse(text) }));
      },
    );
    req.on("error", reject);
    req.end(JSON.stringify(body));
  });
}

it.each(posts)("guards every %s POST before dispatch", async (path, fields) => {
  const body = { sessionId: bridge.sessionId, ...fields };
  const refusals: [Record<string, string | undefined>, string][] = [
    [{ host: "evil.test" }, ERROR_CODES.forbidden],
    [{ origin: "https://evil.test" }, ERROR_CODES.forbidden],
    [{ origin: undefined }, ERROR_CODES.forbidden],
    [{ [HEADERS.csrf]: "wrong" }, ERROR_CODES.forbidden],
    [{ [HEADERS.csrf]: undefined }, ERROR_CODES.forbidden],
    [{ [HEADERS.generation]: "old" }, ERROR_CODES.staleProvider],
  ];
  for (const [headers, code] of refusals) {
    expect((await post(path, body, headers)).body).toMatchObject({ ok: false, code });
  }
  expect((await post(path, { ...body, sessionId: "another-session" })).body).toMatchObject({
    ok: false,
    code: ERROR_CODES.sessionMismatch,
  });
  for (const fn of effects) {
    expect(fn).not.toHaveBeenCalled();
  }
  expect((await post(path, body)).body).toMatchObject({ ok: true });
});

it.each([API.skills, API.context, API.commandList, API.usage])(
  "guards read-only %s by method, Host, Origin and capability",
  async (path) => {
    for (const [url, options] of [
      [server.url + path, { method: "POST" }],
      [server.url + path, { method: "HEAD" }],
      [server.url + path, { headers: { host: "evil.test" } }],
      [server.url + path, { headers: { origin: "https://evil.test" } }],
      [server.origin + "/wrong/" + path, {}],
    ] as const) {
      const status = await new Promise<number>((resolve, reject) => {
        const req = request(url, options, (res) => {
          res.resume();
          res.on("end", () => resolve(res.statusCode ?? 0));
        });
        req.on("error", reject);
        req.end();
      });
      expect(status).toBeGreaterThanOrEqual(400);
    }
    const response = await fetch(server.url + path);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-cache");
    for (const effect of effects) expect(effect).not.toHaveBeenCalled();
  },
);

it("does not expose private failures or malformed composer resource reads", async () => {
  bridge.listSkills = async () => {
    throw new Error("PRIVATE detail");
  };
  bridge.readContext = async () => null;
  for (const path of [API.skills, API.context]) {
    const response = await fetch(server.url + path);
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("PRIVATE");
  }
});
it("guards session reads by method, Host, Origin and capability prefix", async () => {
  for (const [url, options] of [
    [server.url + API.sessions, { method: "POST" }],
    [server.url + API.sessions, { method: "HEAD" }],
    [server.url + API.sessions, { headers: { host: "evil.test" } }],
    [server.url + API.sessions, { headers: { origin: "https://evil.test" } }],
    [server.origin + "/wrong/" + API.sessions, {}],
  ] as const) {
    const status = await new Promise<number>((resolve, reject) => {
      const req = request(url, options, (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode ?? 0));
      });
      req.on("error", reject);
      req.end();
    });
    expect(status, JSON.stringify(options)).toBeGreaterThanOrEqual(400);
  }
  expect(getSessions).not.toHaveBeenCalled();
  const reply = await fetch(server.url + API.sessions);
  expect(reply.status).toBe(200);
  expect(reply.headers.get("cache-control")).toBe("private, no-cache");
  expect(await reply.json()).toMatchObject({ source: "app", sessions: [] });
  expect(getSessions).toHaveBeenCalledTimes(1);
  for (const fn of effects) expect(fn).not.toHaveBeenCalled();
});

it("revalidates GET JSON with an ETag and answers 304, but never caches the bootstrap", async () => {
  const first = await fetch(server.url + API.sessions);
  const etag = first.headers.get("etag");
  expect(etag).toMatch(/^W\/"[\w-]+"$/);
  const again = await fetch(server.url + API.sessions, { headers: { "if-none-match": etag! } });
  expect(again.status).toBe(304);
  expect(await again.text()).toBe("");
  expect(again.headers.get("cache-control")).toBe("private, no-cache");
  expect(again.headers.get("vary")).toBe("accept-encoding");
  const body = (await first.json()) as SessionsInfo;
  getSessions.mockResolvedValueOnce({ ...body, checkedAt: "2026-10-17T20:05:00.000Z" });
  const refreshed = await fetch(server.url + API.sessions, { headers: { "if-none-match": etag! } });
  expect(refreshed.status).toBe(304);
  getSessions.mockResolvedValueOnce({ ...body, sessionId: "changed" });
  const changed = await fetch(server.url + API.sessions, { headers: { "if-none-match": etag! } });
  expect(changed.status).toBe(200);
  const bootstrap = await fetch(server.url + API.bootstrap);
  expect(bootstrap.headers.get("cache-control")).toContain("no-store");
  expect(bootstrap.headers.get("etag")).toBeNull();
});

it("compresses a large JSON read and never the bootstrap", async () => {
  const skills = Array.from({ length: 80 }, (_, i) => ({
    name: `skill-${i}`,
    description: "Does a useful thing for the user. ".repeat(4),
    hint: null,
  }));
  bridge.listSkills = async () => ({ available: true, skills });
  const raw = (encoding: string) =>
    fetch(server.url + API.skills, { headers: { "accept-encoding": encoding } });
  const plain = await raw("identity");
  const packed = await raw("br, gzip");
  expect(plain.headers.get("content-encoding")).toBeNull();
  expect(packed.headers.get("content-encoding")).toBe("br");
  expect(Number(packed.headers.get("content-length"))).toBeLessThan(
    Number(plain.headers.get("content-length")) / 3,
  );
  expect(packed.headers.get("etag")).toMatch(/^W\//);
  expect((await raw("gzip")).headers.get("content-encoding")).toBe("gzip");
  const bootstrap = await fetch(server.url + API.bootstrap, {
    headers: { "accept-encoding": "br" },
  });
  expect(bootstrap.headers.get("content-encoding")).toBeNull();
});

it("does not return failed or malformed session payloads", async () => {
  getSessions.mockRejectedValueOnce(new Error("PRIVATE ERROR"));
  let reply = await fetch(server.url + API.sessions);
  expect(reply.status).toBe(500);
  expect(await reply.text()).not.toContain("PRIVATE");
  getSessions.mockResolvedValueOnce({
    sessions: [],
    messages: "PRIVATE",
  } as unknown as SessionsInfo);
  reply = await fetch(server.url + API.sessions);
  expect(reply.status).toBe(500);
  expect(await reply.text()).not.toContain("PRIVATE");
});

it("allows attachment-sized bodies only on send and forwards validated files after admission", async () => {
  const attachments = [
    {
      name: "notes.txt",
      mimeType: "text/plain",
      data: Buffer.alloc(70000, 65).toString("base64"),
    },
  ];
  const body = { sessionId: bridge.sessionId, requestId: "attach-1", text: "", attachments };
  expect((await post(API.send, body, { [HEADERS.csrf]: "wrong" })).status).toBe(403);
  expect((await post(API.send, { ...body, sessionId: "wrong-session" })).status).toBe(409);
  expect(effects[0]).not.toHaveBeenCalled();
  expect((await post(API.send, body)).status).toBe(200);
  expect(effects[0]).toHaveBeenCalledWith("", "attach-1", attachments, "immediate");
  expect((await post(API.send, body)).status).toBe(200);
  expect(effects[0]).toHaveBeenCalledTimes(1);
  expect((await post(API.controls, body)).status).toBe(413);
});
