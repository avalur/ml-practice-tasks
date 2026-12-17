import { test, expect, type Page, type Request } from "@playwright/test";

/* The error beacon: a browser error becomes a POST to /api/client-errors, which
 * the server writes to its log as one `[client-error]` line. The log line itself
 * is not visible from here; what is checked is that the page sends a report,
 * that the report is what the route accepts, and that the route refuses what it
 * should. */

const beacon = (page: Page) =>
  page.waitForRequest((r) => r.url().endsWith("/api/client-errors") && r.method() === "POST");

const body = (r: Request) => r.postDataJSON() as Record<string, unknown>;

/** The reporter is a client component: listen only once the page has hydrated. */
async function hydrated(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
}

test("an uncaught error on a page is reported, without the query string", async ({ page }) => {
  await hydrated(page, "/problems?from=e2e#top");
  const sent = beacon(page);
  await page.evaluate(() => {
    setTimeout(() => {
      throw new Error("e2e beacon: uncaught");
    });
  });
  const request = await sent;
  const report = body(request);
  expect(report.kind).toBe("error");
  expect(report.message).toContain("e2e beacon: uncaught");
  expect(report.page).toBe("/problems");
  expect((await request.response())?.status()).toBe(204);
});

test("an unhandled rejection is reported too", async ({ page }) => {
  await hydrated(page, "/");
  const sent = beacon(page);
  await page.evaluate(() => {
    void Promise.reject(new Error("e2e beacon: rejected"));
  });
  const report = body(await sent);
  expect(report.kind).toBe("unhandledrejection");
  expect(report.message).toContain("e2e beacon: rejected");
});

test("the route accepts a report and refuses everything else", async ({ request, baseURL }) => {
  const ok = await request.post("/api/client-errors", {
    data: { kind: "report", message: "e2e beacon: direct", page: "/x", context: { component: "e2e" } },
  });
  expect(ok.status()).toBe(204);

  for (const data of [{}, { kind: "nope", message: "x" }, { kind: "error" }]) {
    const bad = await request.post("/api/client-errors", { data });
    expect(bad.status(), JSON.stringify(data)).toBe(400);
  }

  // Noise is accepted and dropped, so a browser extension cannot fill the log.
  const noise = await request.post("/api/client-errors", {
    data: { kind: "error", message: "ResizeObserver loop limit exceeded" },
  });
  expect(noise.status()).toBe(204);

  const foreign = await request.post("/api/client-errors", {
    headers: { origin: "https://evil.example" },
    data: { kind: "report", message: "e2e beacon: cross-site" },
  });
  expect(foreign.status()).toBe(403);

  const same = await request.post("/api/client-errors", {
    headers: { origin: new URL(baseURL!).origin },
    data: { kind: "report", message: "e2e beacon: same-origin" },
  });
  expect(same.status()).toBe(204);
});
