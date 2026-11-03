import type { IncomingMessage, ServerResponse } from "node:http";
import {
  ATTACHMENT_LIMITS,
  ERROR_CODES,
  SEND_STATUS,
  validateControlsPayload,
  validateOpenSessionPayload,
  validateReloadPayload,
  validateRespondPayload,
  validateSendPayload,
  validateQueuePayload,
  validateCommandPayload,
} from "../../shared/contract.mts";
import type { CommandResult, RespondResult } from "../../shared/contract.mts";
import type { Bridge } from "../session/bridge.mts";
import type { SendOutcome } from "../session/send-controller.mts";
import { ControlError } from "../controls/rpc-adapter.mts";
import { CommandError } from "../commands/service.mts";
import type { MentionService } from "../commands/mentions.mts";
import type { RespondOutcome } from "../prompts/rpc-adapter.mts";
import type { Logger } from "../logging.mts";
import type { OpenOutcome } from "../sessions/open.mts";
import type { RequestPolicy } from "./request-policy.mts";
import { errorMessage, sendError, sendJson, sendRejected, statusFor } from "./responses.mts";

const MAX_TRACKED_SENDS = 500;

export function createPostRoutes(
  bridge: Bridge,
  policy: RequestPolicy,
  log: Logger,
  openSession: (targetId: string) => Promise<OpenOutcome>,
  mentions: MentionService,
) {
  const sendOutcomes = new Map<string, { outcome: SendOutcome | null }>();
  function rememberOutcome(requestId: string, record: { outcome: SendOutcome | null }): void {
    sendOutcomes.set(requestId, record);
    if (sendOutcomes.size > MAX_TRACKED_SENDS) {
      const oldest = sendOutcomes.keys().next().value;
      if (oldest !== undefined) sendOutcomes.delete(oldest);
    }
  }
  function respondWithOutcome(res: ServerResponse, outcome: SendOutcome): void {
    sendJson(res, outcome.ok ? 200 : statusFor(outcome.code), outcome);
  }
  async function handleControls(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const payload = await policy.readPost(req, res, "error", validateControlsPayload);
    if (!payload) return;
    try {
      const controls = await bridge.applyControl(payload.change);
      sendJson(res, 200, { ok: true, controls });
    } catch (error) {
      if (error instanceof ControlError) {
        sendError(res, error.code, error.message);
        return;
      }
      log(`Control change failed: ${errorMessage(error)}`, "warning");
      sendError(res, ERROR_CODES.controlFailed, "The session did not apply the change.");
    }
  }
  async function handleReload(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const payload = await policy.readPost(req, res, "error", validateReloadPayload);
    if (!payload) return;
    if (!bridge.reloadExtensions()) {
      sendError(
        res,
        ERROR_CODES.reloadUnavailable,
        "This Copilot version cannot reload extensions from the canvas.",
      );
      return;
    }
    sendJson(res, 200, { ok: true, status: "scheduled" });
  }
  async function handleStop(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const payload = await policy.readPost(req, res, "error", validateReloadPayload);
    if (!payload) return;
    const outcome = await bridge.stop();
    if (outcome === "unavailable") {
      sendError(
        res,
        ERROR_CODES.stopUnavailable,
        "This Copilot version cannot stop from the canvas.",
      );
      return;
    }
    if (outcome === "failed") {
      sendError(res, ERROR_CODES.stopFailed, "The session didn't stop. Try again.");
      return;
    }
    sendJson(res, 200, { ok: true, status: "stopped" });
  }
  async function handleSend(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const payload = await policy.readPost(
      req,
      res,
      SEND_STATUS.rejected,
      validateSendPayload,
      ATTACHMENT_LIMITS.maxSendBodyBytes,
    );
    if (!payload) return;
    const { requestId, text } = payload;
    // Synchronous guard: record the requestId before the first await below.
    const previous = sendOutcomes.get(requestId);
    if (previous) {
      if (previous.outcome) respondWithOutcome(res, previous.outcome);
      else sendRejected(res, ERROR_CODES.duplicateRequest, "This request is already being sent.");
      return;
    }
    const record: { outcome: SendOutcome | null } = { outcome: null };
    rememberOutcome(requestId, record);
    let outcome: SendOutcome;
    try {
      outcome = await bridge.send(text, requestId, payload.attachments, payload.mode);
    } catch (error) {
      log(`Send failed: ${errorMessage(error)}`, "warning");
      outcome = {
        ok: false,
        status: SEND_STATUS.rejected,
        code: ERROR_CODES.sendFailed,
        message: "The session did not accept the message.",
        requestId,
      };
    }
    record.outcome = outcome;
    respondWithOutcome(res, outcome);
  }
  async function handleRespond(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const payload = await policy.readPost(req, res, SEND_STATUS.rejected, validateRespondPayload);
    if (!payload) return;
    let outcome: RespondOutcome;
    try {
      outcome = await bridge.respond(payload.requestId, payload.response);
    } catch (error) {
      log(`Answer failed: ${errorMessage(error)}`, "warning");
      outcome = {
        ok: false,
        status: SEND_STATUS.rejected,
        code: ERROR_CODES.respondFailed,
        message: "The session didn't accept the answer.",
      };
    }
    const body: RespondResult = outcome;
    sendJson(res, outcome.ok ? 200 : statusFor(outcome.code), body);
  }
  async function handleQueue(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const payload = await policy.readPost(req, res, "error", validateQueuePayload);
    if (!payload) return;
    const outcome = await bridge.changeQueue(payload.change).catch(() => "failed" as const);
    if (outcome === "unavailable")
      return sendError(
        res,
        ERROR_CODES.queueUnavailable,
        "This session cannot change queued messages.",
      );
    if (outcome === "gone")
      return sendError(res, ERROR_CODES.queueItemGone, "That message already left the queue.");
    if (outcome === "failed")
      return sendError(res, ERROR_CODES.queueFailed, "The queue didn't change. Try again.");
    sendJson(res, 200, { ok: true, status: "done" });
  }
  async function handleCommands(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const payload = await policy.readPost(req, res, "error", validateCommandPayload);
    if (!payload) return;
    const { action } = payload;
    const { commands } = bridge;
    try {
      let result: CommandResult;
      switch (action.type) {
        case "run":
          result = await commands.run(action.name, action.input);
          break;
        case "approvals":
          result = await commands.setApprovals(action.mode);
          break;
        case "agent":
          result = await commands.setAgent(action.name);
          break;
        case "agents":
          result = await commands.agents();
          break;
        case "rewind-points":
          result = await commands.rewindPoints();
          break;
        case "rewind":
          result = await commands.rewind(action.eventId, action.files);
          break;
        case "clear":
          result = await commands.clear();
          break;
        case "mentions":
          result = {
            kind: "mentions",
            items: await mentions.mentions(action.trigger, action.query),
          };
          break;
      }
      sendJson(res, 200, { ok: true, result });
    } catch (error) {
      if (error instanceof CommandError) {
        sendError(
          res,
          error.code === "unavailable" ? ERROR_CODES.commandUnavailable : ERROR_CODES.commandFailed,
          error.message,
        );
        return;
      }
      log(`Command failed: ${errorMessage(error)}`, "warning");
      sendError(res, ERROR_CODES.commandFailed, "The session did not run the command.");
    }
  }
  async function handleOpenSession(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const payload = await policy.readPost(req, res, "error", validateOpenSessionPayload);
    if (!payload) return;
    const outcome = await openSession(payload.targetId).catch(() => "failed" as const);
    if (outcome === "unavailable")
      return sendError(
        res,
        ERROR_CODES.openSessionUnavailable,
        "This Copilot version cannot switch sessions from the canvas.",
      );
    if (outcome === "failed")
      return sendError(res, ERROR_CODES.openSessionFailed, "The session didn't open. Try again.");
    sendJson(res, 200, { ok: true, status: "opened" });
  }
  return {
    handleControls,
    handleReload,
    handleStop,
    handleSend,
    handleRespond,
    handleQueue,
    handleCommands,
    handleOpenSession,
  };
}
