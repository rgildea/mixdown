import { after, type NextRequest } from "next/server";
import { drainEmail, workerKeyMatches } from "@/lib/email";

// POST /api/email/drain (ADR 0014, #116). Called every minute by pg_cron through pg_net on production, with the
// worker key from Vault. A missing or wrong key gets 401 at once: no RPC, nothing queued. With the right key it
// answers 202 straight away and drains in after(), so nothing depends on pg_net staying connected.

export const maxDuration = 240;

export async function POST(request: NextRequest) {
  if (!workerKeyMatches(request.headers.get("x-email-worker-key"))) {
    return Response.json({ ok: false }, { status: 401 });
  }
  after(async () => {
    try {
      const r = await drainEmail();
      if (r.sent || r.failed || r.skipped) console.log("email drain:", r);
    } catch (e) {
      console.error("email drain:", e);
    }
  });
  return Response.json({ ok: true }, { status: 202 });
}
