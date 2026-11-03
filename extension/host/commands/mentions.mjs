// Pickers for the composer's `@` files, `#` issues and `&` sessions. Where the session offers
// host-driven completions (`completions.request`, advertised by trigger character) they are used
// as they are; a local session advertises none, so files come from `git ls-files` in its working
// directory, issues and pull requests from the `gh` CLI, and sessions from the sessions list.
// Read-only: a mention only ever fills in text the user then sends.
import { execFile } from "node:child_process";
import { COMMAND_LIMITS } from "../../shared/contract.mjs";
import { describeSessionError } from "../logging.mjs";
import { readWithTimeout } from "../read-timeout.mjs";
const run = (file, args, options) => new Promise((resolve, reject) => {
    execFile(file, args, { ...options, windowsHide: true, encoding: "utf8" }, (error, stdout) => error ? reject(error) : resolve(stdout));
});
const record = (value) => value !== null && typeof value === "object" ? value : {};
const clean = (value, max) => value
    .replace(/[\p{Cc}\p{Cf}]+/gu, " ")
    .trim()
    .slice(0, max);
/** Paths that contain `query`, best first: basename prefix, basename match, then any path match. */
export function rankFiles(files, rawQuery, limit) {
    const query = rawQuery.trim().toLowerCase();
    if (!query)
        return files.slice(0, limit);
    const scored = [];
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
        if (tier >= 0)
            scored.push({ file, tier });
    }
    return scored
        .sort((a, b) => a.tier - b.tier || a.file.length - b.file.length)
        .slice(0, limit)
        .map((entry) => entry.file);
}
/** `@path`, quoted when the path holds spaces, as the Copilot CLI reads mentions. */
export const fileMention = (path) => (/\s/.test(path) ? `@"${path}"` : `@${path}`);
export function createMentionService({ rpc, getSessions, exec = run, log = () => { }, ttlMs = 30_000, now = Date.now, fallbackDir = () => process.cwd(), }) {
    const cache = new Map();
    function remember(key, load) {
        const hit = cache.get(key);
        if (hit && now() - hit.at < ttlMs)
            return hit.value;
        const value = load().catch((error) => {
            cache.delete(key);
            throw error;
        });
        cache.set(key, { at: now(), value });
        if (cache.size > 40)
            cache.delete(cache.keys().next().value);
        return value;
    }
    async function workingDirectory() {
        const snapshot = rpc()?.metadata?.snapshot;
        if (snapshot) {
            try {
                const dir = record(await readWithTimeout(() => snapshot(), 3000)).workingDirectory;
                if (typeof dir === "string" && dir)
                    return dir;
            }
            catch {
                // Falls back to this process's directory.
            }
        }
        return fallbackDir();
    }
    async function completions(trigger, query) {
        const api = rpc()?.completions;
        if (!api?.getTriggerCharacters || !api.request)
            return null;
        try {
            const characters = record(await readWithTimeout(() => api.getTriggerCharacters(), 3000)).triggerCharacters;
            if (!Array.isArray(characters) || !characters.includes(trigger))
                return null;
            const text = `${trigger}${query}`;
            const listed = record(await readWithTimeout(() => api.request({ text, offset: text.length }), 5000));
            const items = [];
            for (const raw of Array.isArray(listed.items) ? listed.items : []) {
                const item = record(raw);
                if (typeof item.insertText !== "string" || !item.insertText)
                    continue;
                const insert = clean(item.insertText, COMMAND_LIMITS.maxLabel);
                const label = clean(typeof item.label === "string" ? item.label : insert, COMMAND_LIMITS.maxLabel);
                const detail = typeof item.kind === "string" ? clean(item.kind, 60) : "";
                if (insert)
                    items.push({ insert, label: label || insert, ...(detail ? { detail } : {}) });
                if (items.length === COMMAND_LIMITS.maxMentions)
                    break;
            }
            return items;
        }
        catch (error) {
            log(`Completions failed: ${describeSessionError(error)}`, "warning");
            return null;
        }
    }
    async function files(query) {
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
    async function issues(query) {
        const cwd = await workingDirectory();
        const find = (noun) => remember(`${noun}:${cwd}:${query}`, async () => {
            const out = await exec("gh", [
                noun,
                "list",
                "--state",
                "all",
                "--limit",
                "15",
                "--json",
                "number,title,state",
                ...(query ? ["--search", query] : []),
            ], { cwd, timeout: 8000, maxBuffer: 2 * 1024 * 1024 });
            const rows = JSON.parse(out);
            return (Array.isArray(rows) ? rows : []).flatMap((raw) => {
                const row = record(raw);
                const number = row.number;
                if (typeof number !== "number" || !Number.isInteger(number))
                    return [];
                if (typeof row.title !== "string")
                    return [];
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
    async function sessions(query) {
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
            if (native)
                return native;
            try {
                if (trigger === "@")
                    return await files(text);
                if (trigger === "#")
                    return await issues(text);
                return await sessions(text);
            }
            catch (error) {
                log(`Could not list ${trigger} mentions: ${describeSessionError(error)}`, "warning");
                return [];
            }
        },
    };
}
