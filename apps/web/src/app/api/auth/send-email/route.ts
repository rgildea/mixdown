import type { NextRequest } from "next/server";
import { serverEnv } from "@/lib/env";
import { hookSignatureOk, type SignInEmailRequest } from "@/lib/send-email-hook-rules";
import { sendSignInEmail } from "@/lib/sign-in-email";

// POST /api/auth/send-email (ADR 0035 points 9 to 12, #976): Supabase Auth's Send Email hook. Supabase waits 5 seconds
// at most. A refusal is a 200 with an `error` in the body: that's how a hook gives the caller its status.

export async function POST(request: NextRequest) {
  const body = await request.text();
  if (!hookSignatureOk(serverEnv("SEND_EMAIL_HOOK_SECRET"), request.headers, body, Date.now())) {
    return Response.json({ ok: false }, { status: 401 });
  }
  const result = await sendSignInEmail(JSON.parse(body) as SignInEmailRequest);
  return Response.json(result.ok ? {} : { error: { http_code: result.status, message: result.message } });
}
