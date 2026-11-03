import { createHash } from "node:crypto";
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from "node:http";
import { ERROR_CODES, HTTP_STATUS_BY_CODE, SEND_STATUS } from "../../shared/contract.mts";
import { SENSITIVE_RESPONSE_HEADERS } from "../../shared/node/security.mts";
import { createCompressor, isCompressible, pickEncoding } from "./compression.mts";

export const statusFor = (code: string): number => HTTP_STATUS_BY_CODE[code] ?? 500;
export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : "error";

export function baseHeaders(contentType?: string): OutgoingHttpHeaders {
  return { ...SENSITIVE_RESPONSE_HEADERS, ...(contentType ? { "content-type": contentType } : {}) };
}
/** Headers for a cacheable static file: the safe defaults with its own Cache-Control. */
export function cacheHeaders(
  contentType: string,
  cacheControl: string,
  etag: string,
): OutgoingHttpHeaders {
  const { pragma: _pragma, ...headers } = baseHeaders(contentType);
  return { ...headers, "cache-control": cacheControl, etag };
}
/** A weak ETag for a file version. */
export const fileEtag = ({ size, mtimeMs }: { size: number; mtimeMs: number }): string =>
  `W/"${size.toString(36)}-${Math.trunc(mtimeMs).toString(36)}"`;
/** Answers 304 when the request's If-None-Match already names the response's ETag. */
export function notModified(
  req: IncomingMessage,
  res: ServerResponse,
  headers: OutgoingHttpHeaders,
): boolean {
  const header = req.headers["if-none-match"];
  if (typeof header !== "string") return false;
  const strip = (tag: string) => tag.trim().replace(/^W\//, "");
  const etag = strip(String(headers.etag));
  if (!header.split(",").some((tag) => tag.trim() === "*" || strip(tag) === etag)) return false;
  res.writeHead(304, headers);
  res.end();
  return true;
}
export function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  extra: OutgoingHttpHeaders = {},
): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    ...baseHeaders("application/json; charset=utf-8"),
    "content-length": Buffer.byteLength(payload),
    ...extra,
  });
  res.end(payload);
}
const compressor = createCompressor({ maxEntries: 16 });
const digest = (text: string) => createHash("sha1").update(text).digest("base64url").slice(0, 22);

/**
 * Sends a GET body that may be reused: `private, no-cache` plus an ETag over the serialized body,
 * so the browser (or the gateway) revalidates cheaply and gets a 304 when nothing changed.
 * Bodies of 1 KB or more go out brotli or gzip, compressed once per body. Only for replies that
 * carry no secret: a CSRF token next to reflected text is why bootstrap never takes this path.
 * `volatileKeys` (a refresh timestamp, say) are left out of the ETag so they alone don't defeat
 * revalidation; the ETag is then weak, and a 304 keeps the browser's copy of those fields.
 * Anything sensitive (bootstrap, CSRF) keeps using `sendJson` and its `no-store`.
 */
export async function sendReadJson(
  res: ServerResponse,
  body: unknown,
  { volatileKeys = [] }: { volatileKeys?: readonly string[] } = {},
): Promise<void> {
  const payload = JSON.stringify(body);
  const semantic = volatileKeys.length
    ? JSON.stringify(body, (key, value: unknown) =>
        volatileKeys.includes(key) ? undefined : value,
      )
    : payload;
  const tag = digest(semantic);
  const encoding =
    res.req && isCompressible("application/json", Buffer.byteLength(payload))
      ? pickEncoding(res.req.headers["accept-encoding"])
      : null;
  const { pragma: _pragma, ...safe } = baseHeaders("application/json; charset=utf-8");
  const headers: OutgoingHttpHeaders = {
    ...safe,
    "cache-control": "private, no-cache",
    vary: "accept-encoding",
    etag: volatileKeys.length || encoding ? `W/"${tag}"` : `"${tag}"`,
  };
  if (res.req && notModified(res.req, res, headers)) return;
  let out: Buffer = Buffer.from(payload);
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
export function sendError(
  res: ServerResponse,
  code: string,
  message: string,
  status: string = "error",
  extra?: OutgoingHttpHeaders,
): void {
  sendJson(res, statusFor(code), { ok: false, status, code, message }, extra);
}
export function sendRejected(
  res: ServerResponse,
  code: string,
  message: string,
  extra?: OutgoingHttpHeaders,
): void {
  sendError(res, code, message, SEND_STATUS.rejected, extra);
}
export function notAllowed(res: ServerResponse, allow: string): void {
  sendError(res, ERROR_CODES.methodNotAllowed, "Method not allowed.", "error", { allow });
}
