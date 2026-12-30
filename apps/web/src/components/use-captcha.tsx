import "client-only";
import { useRef, useState } from "react";
import { captchaToken } from "@/lib/captcha";

/**
 * The captcha for a form or button that starts a session or sends a sign-in email (ADR 0035, #23). Put `box` near the
 * button: it stays empty unless Cloudflare wants a click (`asking`). `check()` returns the token to send with the request, or undefined
 * with no site key (everywhere but production) or when the check fails or can't load. Send the request anyway: Supabase
 * refuses it with `captcha_failed` while its captcha is on, and lets it through when RG has switched it off.
 */
export function useCaptcha(siteKey: string | null) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [asking, setAsking] = useState(false);

  async function check(): Promise<string | undefined> {
    if (!siteKey || !boxRef.current) return undefined;
    try {
      return await captchaToken(boxRef.current, siteKey, setAsking);
    } catch (error) {
      console.warn("captcha:", error);
      return undefined;
    }
  }

  // Out of the flow until it's needed, so the empty box adds no gap.
  return { box: <div ref={boxRef} data-testid="captcha" className={asking ? "self-center" : "absolute"} />, asking, check };
}
