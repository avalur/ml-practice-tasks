import assert from "node:assert/strict";
import { test } from "node:test";

import { cleanClientError, isNoise } from "../src/lib/client-errors.ts";

test("a report needs a known kind and a message", () => {
  assert.equal(cleanClientError({}), null);
  assert.equal(cleanClientError({ kind: "error" }), null);
  assert.equal(cleanClientError({ kind: "error", message: "   " }), null);
  assert.equal(cleanClientError({ kind: "warning", message: "x" }), null);
  assert.equal(cleanClientError({ kind: "error", message: 42 }), null);
  assert.deepEqual(cleanClientError({ kind: "boundary", message: "boom" }), {
    kind: "boundary",
    message: "boom",
    page: null,
  });
});

test("one report stays one log line, and every field is capped", () => {
  const r = cleanClientError({
    kind: "error",
    message: "line one\nline two\r\n\u0000" + "x".repeat(1000),
    stack: "s".repeat(5000),
    source: "https://www.mlpractice.com/_next/static/chunks/app.js?dpl=abc#frag",
    digest: "d".repeat(500),
  });
  assert.ok(!/[\n\r\u0000]/.test(r.message), r.message);
  assert.ok(r.message.startsWith("line one line two"));
  assert.equal(r.message.length, 500);
  assert.equal(r.stack.length, 2000);
  assert.equal(r.source, "https://www.mlpractice.com/_next/static/chunks/app.js");
  assert.equal(r.digest.length, 100);
});

test("the page is a path on this site, without query or hash", () => {
  const page = (p) => cleanClientError({ kind: "error", message: "m", page: p }).page;
  assert.equal(page("/problems/numpy_basics/pairwise_distances"), "/problems/numpy_basics/pairwise_distances");
  assert.equal(page("/reset-password?token=secret#x"), "/reset-password");
  assert.equal(page("https://evil.example/"), null);
  assert.equal(page("//evil.example/x"), null);
  assert.equal(page("javascript:alert(1)"), null);
  assert.equal(page(7), null);
  assert.equal(page("/" + "a".repeat(1000)).length, 300);
});

test("line and column must be non-negative integers", () => {
  const r = cleanClientError({ kind: "error", message: "m", line: 12, col: 0 });
  assert.equal(r.line, 12);
  assert.equal(r.col, 0);
  const bad = cleanClientError({ kind: "error", message: "m", line: -1, col: 1.5 });
  assert.equal(bad.line, undefined);
  assert.equal(bad.col, undefined);
});

test("context keeps at most ten scalar entries", () => {
  const context = { nested: { a: 1 }, list: [1], nan: Number.NaN, fn: "ok", flag: true, n: 3 };
  for (let i = 0; i < 20; i++) context[`k${i}`] = "v".repeat(300);
  const r = cleanClientError({ kind: "report", message: "m", context });
  const keys = Object.keys(r.context);
  assert.equal(keys.length, 10);
  assert.ok(!("nested" in r.context) && !("list" in r.context) && !("nan" in r.context));
  assert.equal(r.context.fn, "ok");
  assert.equal(r.context.flag, true);
  assert.equal(r.context.n, 3);
  assert.equal(r.context.k0.length, 200);

  assert.equal(cleanClientError({ kind: "report", message: "m", context: ["a"] }).context, undefined);
  assert.equal(cleanClientError({ kind: "report", message: "m", context: {} }).context, undefined);
});

test("noise is what we cannot fix", () => {
  assert.ok(isNoise({ message: "Script error." }));
  assert.ok(!isNoise({ message: "Script error.", stack: "at foo (app.js:1:1)" }));
  assert.ok(isNoise({ message: "ResizeObserver loop completed with undelivered notifications." }));
  assert.ok(isNoise({ message: "x is undefined", stack: "@moz-extension://abc/content.js:1:1" }));
  assert.ok(isNoise({ message: "boom", source: "chrome-extension://abc/inject.js" }));
  assert.ok(isNoise({ message: "AbortError: The operation was aborted." }));
  assert.ok(!isNoise({ message: "Cannot read properties of undefined (reading 'map')" }));
  assert.ok(!isNoise({ message: "Upload refused: path traversal detected." }));
});
