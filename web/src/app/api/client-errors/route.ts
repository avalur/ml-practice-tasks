import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { cleanClientError, isNoise } from "@/lib/client-errors";
import { crossSite, jsonBody, rateLimited } from "@/lib/http";

/* Browser errors, one `[client-error]` log line each (see lib/client-errors.ts).
 * Anonymous visitors may report too: the solve pages need no account. The log is
 * the only sink; nothing is stored. A per-IP limit keeps one broken tab — or
 * someone scripting this route — from flooding it. */
export async function POST(req: Request) {
  if (crossSite(req)) {
    return new NextResponse(null, { status: 403 });
  }
  if (rateLimited(req, "client-errors", 30, 60_000)) {
    return new NextResponse(null, { status: 429 });
  }
  const body = await jsonBody(req);
  const report = body ? cleanClientError(body) : null;
  if (!report) {
    return NextResponse.json({ error: "not a client error report" }, { status: 400 });
  }
  if (isNoise(report)) {
    return new NextResponse(null, { status: 204 });
  }

  const session = await auth().catch(() => null);
  const userAgent = (req.headers.get("user-agent") ?? "").slice(0, 200);
  console.error(
    `[client-error] ${report.kind}: ${report.message}`,
    JSON.stringify({ ...report, userId: session?.user?.id ?? null, userAgent }),
  );
  return new NextResponse(null, { status: 204 });
}
