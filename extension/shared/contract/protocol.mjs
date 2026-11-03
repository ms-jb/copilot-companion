import { validateControls } from "./controls.mjs";
import { validateAttachments } from "./attachments.mjs";
import { ERROR_CODES } from "./errors.mjs";
import { LIMITS } from "./limits.mjs";
import { validatePrompts } from "./prompts.mjs";
import { validateQueueState } from "./queue.mjs";
import { validateContextState } from "./context.mjs";
import { validateActivityItem } from "./activity.mjs";
import { validateEntry, validateSnapshot, validateStatus, } from "./transcript.mjs";
import { APP_SESSION_ID } from "./sessions.mjs";
import { isPlainObject, makeError, SESSION_ID_PATTERN, } from "./validation.mjs";
export const CONTRACT_VERSION = 2;
export const IDENTITY_APP = "copilot-companion";
// Paths are relative to the provider's capability prefix (or to the gateway root).
export const API = Object.freeze({
    identity: "api/identity",
    bootstrap: "api/bootstrap",
    events: "api/events",
    send: "api/send",
    controls: "api/controls",
    share: "api/share",
    sessions: "api/sessions",
    openSession: "api/sessions/open",
    respond: "api/respond",
    reload: "api/reload",
    stop: "api/stop",
    queue: "api/queue",
    skills: "api/skills",
    context: "api/context",
    /** GET: slash commands and the approval mode. */
    commandList: "api/commands/list",
    /** POST: one user-chosen command action (run a command, set approvals, rewind, mentions...). */
    commands: "api/commands",
    usage: "api/usage",
    // Served by the gateway itself (phone only), never forwarded to the provider.
    pushKey: "api/push/key",
    pushSubscribe: "api/push/subscribe",
    pushUnsubscribe: "api/push/unsubscribe",
    pushTest: "api/push/test",
    /** POST endpoint active-hours settings for this device's subscription. */
    pushSettings: "api/push/settings",
    pushLatest: "api/push/latest",
    pushPresence: "api/push/presence",
});
export const HEADERS = Object.freeze({
    generation: "x-provider-generation",
    csrf: "x-csrf-token",
});
export const SSE_EVENTS = Object.freeze({
    snapshot: "snapshot",
    entry: "entry",
    status: "status",
    controls: "controls",
    prompts: "prompts",
    queue: "queue",
    context: "context",
    activity: "activity",
    append: "append",
});
const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
/**
 * Validates POST api/send: { requestId, sessionId, text, attachments?, mode? };
 * unknown keys are rejected.
 */
export function validateSendPayload(body) {
    if (!isPlainObject(body)) {
        return makeError(ERROR_CODES.badRequest, "Body must be a JSON object.");
    }
    const allowed = new Set(["requestId", "sessionId", "text", "attachments", "mode"]);
    for (const key of Object.keys(body)) {
        if (!allowed.has(key)) {
            return makeError(ERROR_CODES.badRequest, `Unexpected field: ${key}.`);
        }
    }
    const { requestId, sessionId, text } = body;
    if (typeof requestId !== "string" || !REQUEST_ID_PATTERN.test(requestId)) {
        return makeError(ERROR_CODES.badRequest, "requestId is missing or malformed.");
    }
    if (typeof sessionId !== "string" || !SESSION_ID_PATTERN.test(sessionId)) {
        return makeError(ERROR_CODES.badRequest, "sessionId is missing or malformed.");
    }
    if (typeof text !== "string") {
        return makeError(ERROR_CODES.badRequest, "text must be a string.");
    }
    const mode = body.mode === undefined ? "immediate" : body.mode;
    if (mode !== "immediate" && mode !== "enqueue") {
        return makeError(ERROR_CODES.badRequest, "mode must be immediate or enqueue.");
    }
    const parsedAttachments = validateAttachments(body.attachments ?? []);
    if (body.attachments === null || !parsedAttachments.ok) {
        return parsedAttachments.ok
            ? makeError(ERROR_CODES.badRequest, "attachments must be an array.")
            : parsedAttachments;
    }
    if (text.trim().length === 0 && parsedAttachments.value.length === 0) {
        return makeError(ERROR_CODES.badRequest, "Add text or an attachment.");
    }
    if (text.length > LIMITS.maxPromptChars) {
        return makeError(ERROR_CODES.payloadTooLarge, `text exceeds ${LIMITS.maxPromptChars} characters.`);
    }
    return {
        ok: true,
        value: {
            requestId,
            sessionId,
            text,
            mode,
            ...(body.attachments === undefined ? {} : { attachments: parsedAttachments.value }),
        },
    };
}
/** Validates the body of POST api/reload or api/stop: { sessionId }. */
export function validateReloadPayload(body) {
    if (!isPlainObject(body) || Object.keys(body).some((key) => key !== "sessionId")) {
        return makeError(ERROR_CODES.badRequest, "Body must be { sessionId }.");
    }
    const { sessionId } = body;
    if (typeof sessionId !== "string" || !SESSION_ID_PATTERN.test(sessionId)) {
        return makeError(ERROR_CODES.badRequest, "sessionId is missing or malformed.");
    }
    return { ok: true, value: { sessionId } };
}
/** Validates the body of POST api/sessions/open: { sessionId, targetId }. */
export function validateOpenSessionPayload(body) {
    if (!isPlainObject(body) ||
        Object.keys(body).some((key) => key !== "sessionId" && key !== "targetId")) {
        return makeError(ERROR_CODES.badRequest, "Body must be { sessionId, targetId }.");
    }
    const { sessionId, targetId } = body;
    if (typeof sessionId !== "string" || !SESSION_ID_PATTERN.test(sessionId)) {
        return makeError(ERROR_CODES.badRequest, "sessionId is missing or malformed.");
    }
    if (typeof targetId !== "string" || !APP_SESSION_ID.test(targetId)) {
        return makeError(ERROR_CODES.badRequest, "targetId is missing or malformed.");
    }
    return { ok: true, value: { sessionId, targetId } };
}
/** Validates a parsed SSE payload for the named event. */
export function validateServerEvent(name, data) {
    if (!isPlainObject(data) || !Number.isInteger(data.seq) || data.seq < 0)
        return false;
    switch (name) {
        case SSE_EVENTS.snapshot:
            return (typeof data.generation === "string" &&
                validateSnapshot(data.snapshot) &&
                validateControls(data.controls));
        case SSE_EVENTS.entry:
            return validateEntry(data.entry);
        case SSE_EVENTS.status:
            return validateStatus(data.status);
        case SSE_EVENTS.controls:
            return validateControls(data.controls);
        case SSE_EVENTS.prompts:
            return validatePrompts(data.prompts);
        case SSE_EVENTS.queue:
            return validateQueueState(data.queue);
        case SSE_EVENTS.context:
            return validateContextState(data.context);
        case SSE_EVENTS.activity:
            return validateActivityItem(data.item);
        case SSE_EVENTS.append:
            return ((data.target === "entry" || data.target === "activity") &&
                typeof data.id === "string" &&
                data.id.length > 0 &&
                typeof data.text === "string");
        default:
            return false;
    }
}
/** Validates the body of GET api/bootstrap. */
export function validateBootstrap(body) {
    return (isPlainObject(body) &&
        body.contractVersion === CONTRACT_VERSION &&
        typeof body.generation === "string" &&
        typeof body.sessionId === "string" &&
        typeof body.csrfToken === "string" &&
        isPlainObject(body.config) &&
        typeof body.config.assistantName === "string" &&
        (body.config.sourceDir === undefined || typeof body.config.sourceDir === "string") &&
        validateSnapshot(body.snapshot) &&
        validateControls(body.controls));
}
/** Returns only the scheme://host[:port] of an http(s) URL, or null. Never keeps a path or query. */
export function toPublicOrigin(value) {
    if (typeof value !== "string" || value.trim() === "")
        return null;
    try {
        const url = new URL(value.trim());
        return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
    }
    catch {
        return null;
    }
}
/** Validates the body of GET api/identity (no CSRF token, no transcript data). */
export function validateIdentity(body) {
    return (isPlainObject(body) &&
        body.app === IDENTITY_APP &&
        body.contractVersion === CONTRACT_VERSION &&
        typeof body.generation === "string");
}
