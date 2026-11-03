import { useCallback, useEffect, useRef, useState } from "react";
import { fetchCommands, requestCommand, type CommandOutcome } from "../../api";
import type {
  ApprovalMode,
  ApprovalsState,
  CommandAction,
  CommandSummary,
  CommandsInfo,
  SubcommandOption,
} from "../../shared";
import type { Connection } from "../../useConnection";
import { routeSlash } from "./model";

export type Dialog =
  | { type: "clear" }
  | { type: "rename" }
  | { type: "rewind" }
  | { type: "agent" }
  | { type: "choose"; command: string; title: string; options: SubcommandOption[] };

export type RunOutcome =
  /** Done; `prefill` is text the session asked to put in the draft. */
  { kind: "ok"; prefill?: string } | { kind: "failed"; message: string } | { kind: "stale" };

const RECHECK_MS = 60_000;

/**
 * The composer's native commands: the session's slash commands and approval mode, and the dialogs
 * for the ones that need a choice or a confirmation. Every call here starts from an explicit user
 * action (a typed slash command sent with Enter, or a menu or dialog choice); nothing runs on its
 * own and nothing is read from the transcript.
 */
export function useCommands(connection: Connection, onError: (message: string) => void) {
  const { context, phase, markStale } = connection;
  const sessionId = context?.sessionId;
  const [info, setInfo] = useState<CommandsInfo | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [working, setWorking] = useState(false);
  const inFlight = useRef(false);
  const connected = phase === "connected" && sessionId !== undefined;

  const reload = useCallback(async (signal?: AbortSignal) => {
    try {
      const next = await fetchCommands(signal);
      if (!signal?.aborted) setInfo(next);
    } catch {
      if (!signal?.aborted) setInfo(null);
    }
  }, []);
  useEffect(() => {
    if (!connected) return;
    const controller = new AbortController();
    void reload(controller.signal);
    const refresh = () => {
      if (document.visibilityState === "visible") void reload(controller.signal);
    };
    const timer = setInterval(refresh, RECHECK_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [connected, sessionId, reload]);

  /** One write at a time, so a double tap can't run a command twice; reads (`exclusive` false) overlap. */
  const call = useCallback(
    async (action: CommandAction, exclusive = true): Promise<CommandOutcome | null> => {
      if (!context || (exclusive && inFlight.current)) return null;
      if (exclusive) {
        inFlight.current = true;
        setWorking(true);
      }
      try {
        const outcome = await requestCommand(context, action);
        if (outcome.kind === "stale") markStale();
        return outcome;
      } finally {
        if (exclusive) {
          inFlight.current = false;
          setWorking(false);
        }
      }
    },
    [context, markStale],
  );

  const run = useCallback(
    async (text: string): Promise<RunOutcome> => {
      const route = routeSlash(info?.commands ?? null, text);
      if (route.kind === "send") return { kind: "failed", message: "That isn't a command." };
      if (route.kind === "dialog") {
        setDialog({ type: route.dialog });
        return { kind: "ok" };
      }
      const outcome = await call(
        route.kind === "agent"
          ? { type: "agent", name: route.name }
          : { type: "run", name: route.name, ...(route.input ? { input: route.input } : {}) },
      );
      if (!outcome) return { kind: "failed", message: "Another command is still running." };
      if (outcome.kind === "stale") return { kind: "stale" };
      if (outcome.kind === "failed") return { kind: "failed", message: outcome.message };
      void reload();
      const { result } = outcome;
      if (result.kind === "choose") {
        setDialog({
          type: "choose",
          command: result.command,
          title: result.title,
          options: result.options,
        });
      }
      return result.kind === "prefill" ? { kind: "ok", prefill: result.text } : { kind: "ok" };
    },
    [info, call, reload],
  );

  /** A menu choice that runs a command by name, reporting a failure in the composer. */
  const runNamed = useCallback(
    async (text: string) => {
      const outcome = await run(text);
      if (outcome.kind === "failed") onError(outcome.message);
    },
    [run, onError],
  );

  const setApprovals = useCallback(
    async (mode: ApprovalMode) => {
      const outcome = await call({ type: "approvals", mode });
      if (!outcome || outcome.kind === "stale") return;
      if (outcome.kind === "failed") return onError(outcome.message);
      if (outcome.result.kind === "approvals") {
        const approvals: ApprovalsState = outcome.result.approvals;
        setInfo((current) => (current ? { ...current, approvals } : current));
      }
    },
    [call, onError],
  );

  const has = (name: string): boolean =>
    info?.commands.some((command) => command.name.toLowerCase() === name) ?? false;

  return {
    /** Commands the host runs itself, for the slash picker; skills come from the skills list. */
    commands: info?.available
      ? info.commands.filter((command: CommandSummary) => command.kind !== "skill")
      : null,
    approvals: info?.approvals ?? null,
    has,
    /** True when `text` is a slash command this composer runs itself rather than sends. */
    handles: (text: string) => routeSlash(info?.commands ?? null, text).kind !== "send",
    run,
    runNamed,
    setApprovals,
    dialog,
    openDialog: setDialog,
    closeDialog: () => setDialog(null),
    call,
    reload,
    working,
  };
}

export type CommandsController = ReturnType<typeof useCommands>;
