import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy";

export async function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  // Everything except static assets, images and vendored scripts (the FLAC encoder's WASM, #305), and the zip download worker (#384).
  matcher: ["/((?!_next/static|_next/image|vendor/|zip-sw.js|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
