/* Errors that happen in the browser and would otherwise never reach us.
 *
 * The page reports them to POST /api/client-errors, which writes one
 * `[client-error]` line per report to the server log (level error). That log is
 * what the error watcher reads. On 2026-12-17 two students could not hand in
 * their slides, and the only trace on our side was a bare 403 in the request
 * log. The reason was on their screen.
 *
 * Client-safe: the route imports `cleanClientError`, the page `reportClientError`.
 * Reports carry no student code, no file contents and no query strings. The
 * server adds the user id.
 */

export const CLIENT_ERROR_KINDS = ["error", "unhandledrejection", "boundary", "report"] as const;
export type ClientErrorKind = (typeof CLIENT_ERROR_KINDS)[number];

export type ClientErrorReport = {
  kind: ClientErrorKind;
  message: string;
  page: string | null;
  stack?: string;
  source?: string;
  line?: number;
  col?: number;
  digest?: string;
  context?: Record<string, string | number | boolean>;
};

const LIMITS = { message: 500, stack: 2000, page: 300, source: 300, digest: 100, contextKeys: 10, contextKey: 40, contextValue: 200 };

function text(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  // One report is one log line: control characters (newlines included) become spaces.
  const flat = value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
  return flat ? flat.slice(0, max) : undefined;
}

function count(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : undefined;
}

/** A path on this site, without its query or hash (they can carry ids and tokens). */
function pagePath(value: unknown): string | null {
  const raw = text(value, 2000);
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return null;
  return raw.split(/[?#]/)[0].slice(0, LIMITS.page);
}

/** The report the server will log, or null when the body is not one. Trusts nothing. */
export function cleanClientError(body: Record<string, unknown>): ClientErrorReport | null {
  const kind = CLIENT_ERROR_KINDS.find((k) => k === body.kind);
  const message = text(body.message, LIMITS.message);
  if (!kind || !message) return null;

  const report: ClientErrorReport = { kind, message, page: pagePath(body.page) };
  const stack = typeof body.stack === "string" ? body.stack.trim().slice(0, LIMITS.stack) : "";
  if (stack) report.stack = stack;
  const source = text(body.source, LIMITS.source);
  if (source) report.source = source.split(/[?#]/)[0];
  const line = count(body.line);
  if (line !== undefined) report.line = line;
  const col = count(body.col);
  if (col !== undefined) report.col = col;
  const digest = text(body.digest, LIMITS.digest);
  if (digest) report.digest = digest;

  if (body.context && typeof body.context === "object" && !Array.isArray(body.context)) {
    const context: Record<string, string | number | boolean> = {};
    for (const [key, value] of Object.entries(body.context as Record<string, unknown>)) {
      if (Object.keys(context).length >= LIMITS.contextKeys) break;
      const k = key.slice(0, LIMITS.contextKey);
      if (typeof value === "string") context[k] = value.slice(0, LIMITS.contextValue);
      else if (typeof value === "number" && Number.isFinite(value)) context[k] = value;
      else if (typeof value === "boolean") context[k] = value;
    }
    if (Object.keys(context).length) report.context = context;
  }
  return report;
}

/** Errors that are not ours to fix: extensions, opaque cross-origin "Script error.",
 * ResizeObserver's benign loop warning, and requests aborted by navigating away. */
export function isNoise(r: { message?: string; stack?: string; source?: string }): boolean {
  const message = r.message ?? "";
  const where = `${r.stack ?? ""} ${r.source ?? ""}`;
  if (/-extension:\/\/|safari-web-extension:/.test(where)) return true;
  if (/^Script error\.?$/.test(message.trim()) && !r.stack) return true;
  if (/^ResizeObserver loop/.test(message)) return true;
  if (/AbortError|The user aborted a request|signal is aborted/i.test(message)) return true;
  return false;
}

const MAX_PER_PAGE_LOAD = 5;
const sent = new Set<string>();

/** Fire-and-forget report from the browser. Never throws and never reports itself.
 * Five reports per page load at most, each distinct message once. */
export function reportClientError(input: {
  kind: ClientErrorKind;
  message: string;
  stack?: string;
  source?: string;
  line?: number;
  col?: number;
  digest?: string;
  context?: Record<string, string | number | boolean>;
}): void {
  try {
    if (typeof window === "undefined" || isNoise(input)) return;
    const key = `${input.kind}|${input.message}`;
    if (sent.has(key) || sent.size >= MAX_PER_PAGE_LOAD) return;
    sent.add(key);
    void fetch("/api/client-errors", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...input, page: window.location.pathname }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Reporting must never become the error.
  }
}
