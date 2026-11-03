import { randomUUID } from "node:crypto";
import type { SessionsInfo } from "../../shared/contract.mts";
import { isPlainObject } from "../../shared/contract/validation.mts";

export interface SessionOpenerSource {
  rpc?: {
    tools?: {
      execute?: (request: {
        name: string;
        arguments: Record<string, string>;
        toolCallId: string;
      }) => Promise<unknown>;
    };
  };
  on: (listener: (event: { type: string }) => void) => () => void;
}

export type OpenOutcome = "opened" | "unavailable" | "failed";

/**
 * Switches the Copilot app to another session through the app's own navigate tool, which is much
 * faster than handing a `ghapp://` link to the operating system. Only sessions in the current
 * list that the app can open are accepted. A permission request, a timeout or an error is a
 * failure (the page then falls back to the link); nothing is ever approved here.
 */
export function createSessionOpener({
  session,
  listSessions,
  timeoutMs = 3000,
}: {
  session?: SessionOpenerSource;
  listSessions: () => Promise<SessionsInfo>;
  timeoutMs?: number;
}): (targetId: string) => Promise<OpenOutcome> {
  let disabled = false;
  return async (targetId) => {
    const execute = session?.rpc?.tools?.execute;
    if (!session || !execute || disabled) return "unavailable";
    const listed = await listSessions().catch(() => null);
    if (!listed?.sessions.some((row) => row.id === targetId && row.canOpen)) return "failed";
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = session.on((event) => {
      if (event.type.startsWith("permission.")) disabled = true;
    });
    try {
      const result = await Promise.race([
        execute({
          name: "navigate_to",
          arguments: { id: targetId },
          toolCallId: `canvas-open-${randomUUID()}`,
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("Open timed out.")), timeoutMs);
        }),
      ]);
      return typeof result === "string" ||
        (isPlainObject(result) && result.resultType === "success")
        ? "opened"
        : "failed";
    } catch {
      return "failed";
    } finally {
      clearTimeout(timer);
      off();
    }
  };
}
