// Subscribe before loading history; compose independently testable session services.
import { LIMITS } from "../../shared/contract.mts";
import type {
  ControlChange,
  PromptResponse,
  SessionControls,
  Snapshot,
  SendAttachment,
  SendMode,
  ContextState,
  SkillsInfo,
  QueueChange,
} from "../../shared/contract.mts";
import { createTranscriptStore } from "../../shared/transcript.mts";
import type { SessionEventLike, TranscriptStore } from "../../shared/transcript.mts";
import { createControlsService } from "../controls/service.mts";
import type { ControlsService } from "../controls/service.mts";
import type { ControlsRpcLike } from "../controls/rpc-adapter.mts";
import { createPromptService } from "../prompts/service.mts";
import type { PromptService } from "../prompts/service.mts";
import type { PromptsRpcLike, RespondOutcome } from "../prompts/rpc-adapter.mts";
import { describeSessionError } from "../logging.mts";
import type { Logger } from "../logging.mts";
import { createEventSequencer } from "./event-sequencer.mts";
import type { BridgeEvent } from "./event-sequencer.mts";
import { createSendController } from "./send-controller.mts";
import type { NativeAttachment } from "./attachments.mts";
import type { SendOutcome } from "./send-controller.mts";
import { createSessionActions } from "./actions.mts";
import type { ExtensionsRpcLike } from "./actions.mts";
import { createQueueTracker, type QueueRpcLike, type QueueOutcome } from "./queue.mts";
import { createContextTracker, type ContextRpcLike } from "./context.mts";
import { createSkillCatalog, type SkillsRpcLike } from "../skills/catalog.mts";
import { createCommandsService } from "../commands/service.mts";
import type { CommandsRpcLike, CommandsService } from "../commands/service.mts";
import type { MentionsRpcLike } from "../commands/mentions.mts";
import { readRecentHistory, type EventLogLike } from "./history.mts";

/** The slice of the SDK session the bridge uses. Tests can pass a fake. */
export interface SessionLike {
  sessionId: string;
  on(handler: (event: SessionEventLike) => void): () => void;
  send(options: {
    prompt: string;
    displayPrompt?: string;
    attachments?: NativeAttachment[];
    mode?: SendMode;
  }): Promise<string>;
  readonly rpc?: ControlsRpcLike &
    PromptsRpcLike &
    ContextRpcLike &
    SkillsRpcLike &
    CommandsRpcLike &
    MentionsRpcLike & {
      extensions?: ExtensionsRpcLike;
      abort?: (params: { reason?: string }) => Promise<unknown>;
      queue?: QueueRpcLike;
      eventLog?: EventLogLike;
    };
}
/** What the provider server needs from a bridge. */
export interface Bridge {
  sessionId: string;
  getSnapshot(): { seq: number; snapshot: Snapshot; controls: SessionControls };
  subscribe(listener: (event: BridgeEvent) => void): () => void;
  send(
    text: string,
    requestId: string,
    attachments?: SendAttachment[],
    mode?: SendMode,
  ): Promise<SendOutcome>;
  /** Rejects with a `ControlError` from controls.mts. */
  applyControl(change: ControlChange): Promise<SessionControls>;
  /** Schedules a reload shortly. False when this Copilot cannot. */
  reloadExtensions(): boolean;
  /** "stopped" only when confirmed by the session; "unavailable" when no abort API exists. */
  stop(): Promise<"stopped" | "unavailable" | "failed">;
  respond(requestId: string, response: PromptResponse): Promise<RespondOutcome>;
  refreshPrompts(): void;
  listSkills(): Promise<SkillsInfo>;
  readContext(): Promise<ContextState | null>;
  changeQueue(change: QueueChange): Promise<QueueOutcome>;
  /** The user-chosen slash commands and session actions the composer offers. */
  commands: CommandsService;
}
export interface SessionBridge extends Bridge {
  /** Resolves once history has been merged (or failed to load). */
  ready: Promise<void>;
  dispose(): void;
}
export interface SessionBridgeOptions {
  store?: TranscriptStore;
  /** Defaults to a service over `session.rpc`; disposed with the bridge. */
  controls?: ControlsService;
  /** Defaults to a service over `session.rpc`; disposed with the bridge. */
  prompts?: PromptService;
  log?: Logger;
  coalesceMs?: number;
  sendTimeoutMs?: number;
}

export function createSessionBridge(
  session: SessionLike,
  {
    store = createTranscriptStore(),
    log = () => {},
    controls = createControlsService(session, { log }),
    prompts = createPromptService(session, { log }),
    coalesceMs = 50,
    sendTimeoutMs = LIMITS.sendTimeoutMs,
  }: SessionBridgeOptions = {},
): SessionBridge {
  let disposed = false;
  const events = createEventSequencer({ log, coalesceMs });
  const queue = createQueueTracker(session.rpc?.queue, (state) => {
    if (!disposed) events.emitNow({ type: "queue", queue: state });
  });
  const context = createContextTracker(
    session.rpc,
    (state) => {
      if (!disposed) events.emitNow({ type: "context", context: state });
    },
    { log },
  );
  const skills = createSkillCatalog(session.rpc, { log });
  const sends = createSendController(
    {
      send: async (options: Parameters<SessionLike["send"]>[0]) =>
        session.send({ ...options, ...(await skills.expand(options.prompt)) }),
    },
    {
      log,
      sendTimeoutMs,
      admit(messageId, requestId, mode) {
        if (typeof messageId === "string" && messageId.length > 0) {
          events.emit(store.tagRequest(messageId, requestId));
          if (mode === "enqueue") queue.admitted(messageId, requestId);
        }
      },
    },
  );
  const actions = createSessionActions(session, log);
  const snapshotNow = () => ({
    ...store.snapshot(),
    prompts: prompts.list(),
    queue: queue.snapshot(),
    context: context.snapshot(),
  });
  // Rebuilds the transcript from the session's own history, serialized so quick rewinds can't interleave.
  let resyncing: Promise<void> = Promise.resolve();
  let historyGeneration = 0;
  function resync(): Promise<void> {
    const generation = ++historyGeneration;
    store.reset();
    events.discardStreaming();
    resyncing = resyncing
      .then(async () => {
        if (disposed || generation !== historyGeneration) return;
        const historyEvents = await readRecentHistory(session.rpc?.eventLog);
        if (disposed || generation !== historyGeneration) return;
        store.mergeHistory(historyEvents);
        events.emitNow({ type: "snapshot", snapshot: snapshotNow(), controls: controls.get() });
      })
      .catch((error: unknown) => {
        log(`Could not reload the conversation: ${describeSessionError(error)}`, "warning");
        if (!disposed && generation === historyGeneration) {
          store.addNotice("Recent conversation history could not be loaded.");
          events.emitNow({ type: "snapshot", snapshot: snapshotNow(), controls: controls.get() });
        }
      });
    return resyncing;
  }
  const commands = createCommandsService(session, {
    log,
    notify: (text, title) => {
      if (!disposed) events.emit(store.addNotice(text, title));
    },
    resync,
  });
  function onSessionEvent(event: SessionEventLike): void {
    if (!event.agentId) {
      if (event.type === "session.snapshot_rewind") void resync();
      if (event.type === "user.message") {
        const id = event.data?.messageId ?? event.id;
        if (typeof id === "string") queue.confirmed(id);
      }
      if (
        ["abort", "assistant.idle", "session.idle", "pending_messages.modified"].includes(
          event.type,
        )
      ) {
        void queue.refresh();
      }
    }
    try {
      events.emit(store.applyEvent(event));
    } catch (error) {
      log(`Failed to apply session event: ${describeSessionError(error)}`, "warning");
    }
    try {
      prompts.applyEvent(event);
    } catch (error) {
      log(`Failed to track a pending request: ${describeSessionError(error)}`, "warning");
    }
    context.applyEvent(event);
  }
  // History overlaps live events; the transcript store de-duplicates them by event id.
  const unsubscribeSession = session.on(onSessionEvent);
  const unsubscribeControls = controls.subscribe((next) => {
    if (!disposed) events.emitNow({ type: "controls", controls: next });
  });
  const unsubscribePrompts = prompts.subscribe((next) => {
    if (!disposed) events.emitNow({ type: "prompts", prompts: next });
  });
  const history = (async () => {
    const generation = historyGeneration;
    try {
      const historyEvents = await readRecentHistory(session.rpc?.eventLog);
      if (!disposed && generation === historyGeneration)
        events.emit(store.mergeHistory(historyEvents));
    } catch (error) {
      log(`Could not load session history: ${describeSessionError(error)}`, "warning");
      if (!disposed && generation === historyGeneration) {
        events.emit(store.addNotice("Recent conversation history could not be loaded."));
      }
    }
    if (!disposed) {
      void context.refresh();
      await queue.refresh();
    }
  })();
  const ready = Promise.all([history, controls.ready, prompts.ready]).then(() => undefined);
  return {
    sessionId: session.sessionId,
    ready,
    getSnapshot: () => ({
      seq: events.seq,
      snapshot: snapshotNow(),
      controls: controls.get(),
    }),
    subscribe: events.subscribe,
    send: sends.send,
    commands,
    listSkills: () => skills.list(),
    readContext: async () => ((await context.refresh()) === "failed" ? null : context.snapshot()),
    changeQueue: (change) => queue.change(change),
    applyControl: (change) => controls.apply(change),
    reloadExtensions: actions.reloadExtensions,
    stop: async () => {
      const outcome = await actions.stop();
      if (outcome === "stopped") void queue.refresh();
      return outcome;
    },
    respond: (requestId, response) => prompts.respond(requestId, response),
    refreshPrompts: () => prompts.refresh(),
    dispose() {
      if (disposed) return;
      disposed = true;
      actions.dispose();
      try {
        unsubscribeSession();
      } catch {
        // Session may already be disconnected.
      }
      unsubscribeControls();
      controls.dispose();
      unsubscribePrompts();
      prompts.dispose();
      events.dispose();
      sends.dispose();
      queue.dispose();
      context.dispose();
    },
  };
}
