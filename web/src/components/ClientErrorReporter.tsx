"use client";

import { useEffect } from "react";
import { reportClientError } from "@/lib/client-errors";

/** Reports uncaught errors and unhandled promise rejections on every page of the
 * app (see lib/client-errors.ts). Resource load failures (a 404 image) do not
 * bubble to window and are not reported. */
export function ClientErrorReporter() {
  useEffect(() => {
    const onError = (e: ErrorEvent) => {
      reportClientError({
        kind: "error",
        message: e.message || String(e.error ?? "error"),
        stack: e.error instanceof Error ? e.error.stack : undefined,
        source: e.filename || undefined,
        line: e.lineno || undefined,
        col: e.colno || undefined,
      });
    };
    const onRejection = (e: PromiseRejectionEvent) => {
      const reason = e.reason;
      reportClientError({
        kind: "unhandledrejection",
        message: reason instanceof Error ? reason.message : String(reason),
        stack: reason instanceof Error ? reason.stack : undefined,
      });
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
  return null;
}
