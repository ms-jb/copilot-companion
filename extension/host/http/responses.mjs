import { createHash } from "node:crypto";
import { ERROR_CODES, HTTP_STATUS_BY_CODE, SEND_STATUS } from "../../shared/contract.mjs";
import { SENSITIVE_RESPONSE_HEADERS } from "../../shared/node/security.mjs";
import { createCompressor, isCompressible, pickEncoding } from "./compression.mjs";
export const statusFor = (code) => HTTP_STATUS_BY_CODE[code] ?? 500;
export const errorMessage = (error) => error instanceof Error ? error.message : "error";
export function baseHeaders(contentType) {
    return { ...SENSITIVE_RESPONSE_HEADERS, ...(contentType ? { "content-type": contentType } : {}) };
}
/** Headers for a cacheable static file: the safe defaults with its own Cache-Control. */
export function cacheHeaders(contentType, cacheControl, etag) {
    const { pragma: _pragma, ...headers } = baseHeaders(contentType);
    return { ...headers, "cache-control": cacheControl, etag };
}
/** A weak ETag for a file version. */
export const fileEtag = ({ size, mtimeMs }) => `W/"${size.toString(36)}-${Math.trunc(mtimeMs).toString(36)}"`;
/** Answers 304 when the request's If-None-Match already names the response's ETag. */
export function notModified(req, res, headers) {
    const header = req.headers["if-none-match"];
    if (typeof header !== "string")
        return false;
    const strip = (tag) => tag.trim().replace(/^W\//, "");
    const etag = strip(String(headers.etag));
    if (!header.split(",").some((tag) => tag.trim() === "*" || strip(tag) === etag))
        return false;
    res.writeHead(304, headers);
    res.end();
    return true;
}
export function sendJson(res, status, body, extra = {}) {
    const payload = JSON.stringify(body);
    res.writeHead(status, {
        ...baseHeaders("application/json; charset=utf-8"),
        "content-length": Buffer.byteLength(payload),
        ...extra,
    });
    res.end(payload);
}
const compressor = createCompressor({ maxEntries: 16 });
const digest = (text) => createHash("sha1").update(text).digest("base64url").slice(0, 22);
/**
 * Sends a GET body that may be reused: `private, no-cache` plus an ETag over the serialized body,
 * so the browser (or the gateway) revalidates cheaply and gets a 304 when nothing changed.
 * Bodies of 1 KB or more go out brotli or gzip, compressed once per body. Only for replies that
 * carry no secret: a CSRF token next to reflected text is why bootstrap never takes this path.
 * `volatileKeys` (a refresh timestamp, say) are left out of the ETag so they alone don't defeat
 * revalidation; the ETag is then weak, and a 304 keeps the browser's copy of those fields.
 * Anything sensitive (bootstrap, CSRF) keeps using `sendJson` and its `no-store`.
 */
export async function sendReadJson(res, body, { volatileKeys = [] } = {}) {
    const payload = JSON.stringify(body);
    const semantic = volatileKeys.length
        ? JSON.stringify(body, (key, value) => volatileKeys.includes(key) ? undefined : value)
        : payload;
    const tag = digest(semantic);
    const encoding = res.req && isCompressible("application/json", Buffer.byteLength(payload))
        ? pickEncoding(res.req.headers["accept-encoding"])
        : null;
    const { pragma: _pragma, ...safe } = baseHeaders("application/json; charset=utf-8");
    const headers = {
        ...safe,
        "cache-control": "private, no-cache",
        vary: "accept-encoding",
        etag: volatileKeys.length || encoding ? `W/"${tag}"` : `"${tag}"`,
    };
    if (res.req && notModified(res.req, res, headers))
        return;
    let out = Buffer.from(payload);
    if (encoding) {
        const packed = await compressor.compress(digest(payload), out, encoding);
        if (packed) {
            out = packed;
            headers["content-encoding"] = encoding;
        }
    }
    res.writeHead(200, { ...headers, "content-length": out.length });
    res.end(out);
}
export function sendError(res, code, message, status = "error", extra) {
    sendJson(res, statusFor(code), { ok: false, status, code, message }, extra);
}
export function sendRejected(res, code, message, extra) {
    sendError(res, code, message, SEND_STATUS.rejected, extra);
}
export function notAllowed(res, allow) {
    sendError(res, ERROR_CODES.methodNotAllowed, "Method not allowed.", "error", { allow });
}
