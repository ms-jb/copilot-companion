// Pickers for the composer's `@` files, `#` issues and `&` sessions. Where the session offers
// host-driven completions (`completions.request`, advertised by trigger character) they are used
// as they are; a local session advertises none, so files come from `git ls-files` in its working
// directory, issues and pull requests from the `gh` CLI, and sessions from the sessions list.
// Read-only: a mention only ever fills in text the user then sends.
import { execFile } from "node:child_process";
import { COMMAND_LIMITS, type MentionItem, type MentionTrigger } from "../../shared/contract.mts";
import type { SessionsInfo } from "../../shared/contract.mts";
import { describeSessionError, type Logger } from "../logging.mts";
import { readWithTimeout } from "../read-timeout.mts";

export interface MentionsRpcLike {
  completions?: {
    getTriggerCharacters?: () => Promise<unknown>;
    request?: (params: { text: string; offset: number }) => Promise<unknown>;
  };
  metadata?: { snapshot?: () => Promise<unknown> };
}

export type Exec = (
  file: string,
  args: string[],
  options: { cwd: string; timeout: number; maxBuffer: number },
) => Promise<string>;

const run: Exec = (file, args, options) =>
  new Promise((resolve, reject) => {
    execFile(file, args, { ...options, windowsHide: true, encoding: "utf8" }, (error, stdout) =>
      error ? reject(error) : resolve(stdout),
    );
  });

export interface MentionService {
  mentions(trigger: MentionTrigger, query: string): Promise<MentionItem[]>;
}

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};

const clean = (value: string, max: number) =>
  value
    .replace(/[\p{Cc}\p{Cf}]+/gu, " ")
    .trim()
    .slice(0, max);

/** Paths that contain `query`, best first: basename prefix, basename match, then any path match. */
export function rankFiles(files: readonly string[], rawQuery: string, limit: number): string[] {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return files.slice(0, limit);
  const scored: { file: string; tier: number }[] = [];
  for (const file of files) {
    const lower = file.toLowerCase();
    const base = lower.slice(lower.lastIndexOf("/") + 1);
    const tier = base.startsWith(query)
      ? 0
      : base.includes(query)
        ? 1
        : lower.includes(query)
          ? 2
          : -1;
    if (tier >= 0) scored.push({ file, tier });
  }
  return scored
    .sort((a, b) => a.tier - b.tier || a.file.length - b.file.length)
    .slice(0, limit)
    .map((entry) => entry.file);
}

/** `@path`, quoted when the path holds spaces, as the Copilot CLI reads mentions. */
export const fileMention = (path: string) => (/\s/.test(path) ? `@"${path}"` : `@${path}`);

export function createMentionService({
  rpc,
  getSessions,
  exec = run,
  log = () => {},
  ttlMs = 30_000,
  now = Date.now,
  fallbackDir = () => process.cwd(),
}: {
  rpc: () => MentionsRpcLike | undefined;
  getSessions: () => Promise<SessionsInfo>;
  exec?: Exec;
  log?: Logger;
  ttlMs?: number;
  now?: () => number;
  fallbackDir?: () => string;
}): MentionService {
  const cache = new Map<string, { at: number; value: Promise<MentionItem[] | string[]> }>();
  function remember<T extends MentionItem[] | string[]>(
    key: string,
    load: () => Promise<T>,
  ): Promise<T> {
    const hit = cache.get(key);
    if (hit && now() - hit.at < ttlMs) return hit.value as Promise<T>;
    const value = load().catch((error: unknown) => {
      cache.delete(key);
      throw error;
    });
    cache.set(key, { at: now(), value });
    if (cache.size > 40) cache.delete(cache.keys().next().value as string);
    return value;
  }

  async function workingDirectory(): Promise<string> {
    const snapshot = rpc()?.metadata?.snapshot;
    if (snapshot) {
      try {
        const dir = record(await readWithTimeout(() => snapshot(), 3000)).workingDirectory;
        if (typeof dir === "string" && dir) return dir;
      } catch {
        // Falls back to this process's directory.
      }
    }
    return fallbackDir();
  }

  async function completions(
    trigger: MentionTrigger,
    query: string,
  ): Promise<MentionItem[] | null> {
    const api = rpc()?.completions;
    if (!api?.getTriggerCharacters || !api.request) return null;
    try {
      const characters = record(
        await readWithTimeout(() => api.getTriggerCharacters!(), 3000),
      ).triggerCharacters;
      if (!Array.isArray(characters) || !characters.includes(trigger)) return null;
      const text = `${trigger}${query}`;
      const listed = record(
        await readWithTimeout(() => api.request!({ text, offset: text.length }), 5000),
      );
      const items: MentionItem[] = [];
      for (const raw of Array.isArray(listed.items) ? listed.items : []) {
        const item = record(raw);
        if (typeof item.insertText !== "string" || !item.insertText) continue;
        const insert = clean(item.insertText, COMMAND_LIMITS.maxLabel);
        const label = clean(
          typeof item.label === "string" ? item.label : insert,
          COMMAND_LIMITS.maxLabel,
        );
        const detail = typeof item.kind === "string" ? clean(item.kind, 60) : "";
        if (insert) items.push({ insert, label: label || insert, ...(detail ? { detail } : {}) });
        if (items.length === COMMAND_LIMITS.maxMentions) break;
      }
      return items;
    } catch (error) {
      log(`Completions failed: ${describeSessionError(error)}`, "warning");
      return null;
    }
  }

  async function files(query: string): Promise<MentionItem[]> {
    const cwd = await workingDirectory();
    const all = await remember(`files:${cwd}`, async () => {
      const out = await exec("git", ["ls-files", "-co", "--exclude-standard", "-z"], {
        cwd,
        timeout: 5000,
        maxBuffer: 32 * 1024 * 1024,
      });
      return out.split("\0").filter(Boolean).slice(0, 100_000);
    });
    return rankFiles(all, query, COMMAND_LIMITS.maxMentions).map((path) => {
      const slash = path.lastIndexOf("/");
      return {
        insert: fileMention(path),
        label: path.slice(slash + 1),
        ...(slash > 0 ? { detail: path.slice(0, slash) } : {}),
      };
    });
  }

  async function issues(query: string): Promise<MentionItem[]> {
    const cwd = await workingDirectory();
    const find = (noun: "issue" | "pr") =>
      remember(`${noun}:${cwd}:${query}`, async () => {
        const out = await exec(
          "gh",
          [
            noun,
            "list",
            "--state",
            "all",
            "--limit",
            "15",
            "--json",
            "number,title,state",
            ...(query ? ["--search", query] : []),
          ],
          { cwd, timeout: 8000, maxBuffer: 2 * 1024 * 1024 },
        );
        const rows: unknown = JSON.parse(out);
        return (Array.isArray(rows) ? rows : []).flatMap((raw): MentionItem[] => {
          const row = record(raw);
          const number = row.number;
          if (typeof number !== "number" || !Number.isInteger(number)) return [];
          if (typeof row.title !== "string") return [];
          const state = typeof row.state === "string" ? row.state.toLowerCase() : "";
          return [
            {
              insert: `#${number}`,
              label: `#${number} ${clean(row.title, 140)}`,
              detail: `${noun === "pr" ? "Pull request" : "Issue"}${state ? ` · ${state}` : ""}`,
            },
          ];
        });
      });
    const settled = await Promise.allSettled([find("issue"), find("pr")]);
    const merged = settled.flatMap((result) => (result.status === "fulfilled" ? result.value : []));
    for (const result of settled) {
      if (result.status === "rejected") {
        log(`Could not list issues: ${describeSessionError(result.reason)}`, "warning");
      }
    }
    return merged
      .sort((a, b) => Number(b.insert.slice(1)) - Number(a.insert.slice(1)))
      .slice(0, COMMAND_LIMITS.maxMentions);
  }

  async function sessions(query: string): Promise<MentionItem[]> {
    const needle = query.trim().toLowerCase();
    const info = await getSessions();
    return info.sessions
      .filter((row) => !row.current && row.title.toLowerCase().includes(needle))
      .slice(0, COMMAND_LIMITS.maxMentions)
      .map((row) => ({
        insert: `&"${clean(row.title.replaceAll('"', "'"), 120)}"`,
        label: row.title,
        ...(row.project ? { detail: row.project } : {}),
      }));
  }

  return {
    async mentions(trigger, query) {
      const text = clean(query, COMMAND_LIMITS.maxQuery);
      const native = await completions(trigger, text);
      if (native) return native;
      try {
        if (trigger === "@") return await files(text);
        if (trigger === "#") return await issues(text);
        return await sessions(text);
      } catch (error) {
        log(`Could not list ${trigger} mentions: ${describeSessionError(error)}`, "warning");
        return [];
      }
    },
  };
}
