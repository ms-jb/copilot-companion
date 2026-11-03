import {
  API,
  ERROR_CODES,
  validateCommandResult,
  validateCommandsInfo,
  validateUsageInfo,
  type CommandAction,
  type CommandResult,
  type CommandsInfo,
  type UsageInfo,
} from "../shared";
import { ApiError, field, getJson, postJson, type SendContext } from "./http";

export type CommandOutcome =
  | { kind: "ok"; result: CommandResult }
  | { kind: "failed"; message: string; unavailable: boolean }
  | { kind: "stale"; message: string };

export async function fetchCommands(signal?: AbortSignal): Promise<CommandsInfo> {
  const body = await getJson<unknown>(API.commandList, signal);
  if (!validateCommandsInfo(body))
    throw new ApiError("invalid_response", "The command list is unusable.");
  return body;
}

export async function fetchUsage(signal?: AbortSignal): Promise<UsageInfo> {
  const body = await getJson<unknown>(API.usage, signal);
  if (!validateUsageInfo(body)) throw new ApiError("invalid_response", "Usage is unavailable.");
  return body;
}

/**
 * Runs one user-chosen action (POST api/commands). It is only ever called from a tap, a menu choice
 * or a typed slash command, never from transcript text; the host enforces the same CSRF,
 * generation and session checks as every other write. Effects such as a command's text answer
 * arrive on the event stream as rows, not here.
 */
export async function requestCommand(
  context: SendContext,
  action: CommandAction,
): Promise<CommandOutcome> {
  let result: { status: number; body: unknown };
  try {
    result = await postJson(context, API.commands, { sessionId: context.sessionId, action });
  } catch {
    return {
      kind: "failed",
      message: "Couldn't reach the session. Try again.",
      unavailable: false,
    };
  }
  const { status, body } = result;
  const code = field(body, "code");
  if (code === ERROR_CODES.staleProvider) {
    return { kind: "stale", message: "The provider restarted. Reload this panel." };
  }
  const value = typeof body === "object" && body !== null ? (body as { result?: unknown }) : null;
  if (status >= 200 && status < 300 && value && validateCommandResult(value.result)) {
    return { kind: "ok", result: value.result };
  }
  return {
    kind: "failed",
    message: field(body, "message") ?? "The command didn't run.",
    unavailable: code === ERROR_CODES.commandUnavailable,
  };
}
