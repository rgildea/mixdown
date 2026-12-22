"use server";

import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { checkDisplayName, checkStudioName } from "@/lib/profile-rules";
import { saveDisplayName, saveStudioName } from "@/lib/profile";
import { getOwnWorkspace } from "@/lib/workspace";

// A Server Action is a public endpoint: it authorizes itself (engineers only, getCurrentUser), and the database records
// the acceptance for the caller only, at its own time, for the current version only (accept_terms, ADR 0032, #734).

export type WelcomeState = { error: string | null; name: string; studio: string };

/**
 * The first sign-in step's one button, Agree and continue (#734, mockup B of #537): saves the name and the studio
 * name when the form sends them (both optional: an empty field saves nothing), then accepts the Terms version the page
 * showed, then opens the engineer's projects, with the New project dialog open on a first sign-in (`?new`, #833).
 * Names are checked before anything is written.
 */
export async function acceptTerms(_prev: WelcomeState, form: FormData): Promise<WelcomeState> {
  const user = await getCurrentUser();
  const rawName = form.get("displayName");
  const rawStudio = form.get("studioName");
  const version = form.get("version");
  const typed = {
    name: typeof rawName === "string" ? rawName : "",
    studio: typeof rawStudio === "string" ? rawStudio : "",
  };
  const n = typed.name.trim() === "" ? null : checkDisplayName(rawName);
  if (n && "error" in n) return { error: n.error, ...typed };
  const s = typed.studio.trim() === "" ? null : checkStudioName(rawStudio);
  if (s && "error" in s) return { error: s.error, ...typed };

  if (n) {
    const error = await saveDisplayName(user.id, n.name);
    if (error) {
      console.error("acceptTerms (name):", error.code, error.message);
      return { error: "Couldn't save your name. Try again.", ...typed };
    }
  }
  if (s && !(await saveStudioName((await getOwnWorkspace()).id, s.name))) {
    return { error: "Couldn't save the studio name. Try again.", ...typed };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("accept_terms", { p_version: typeof version === "string" ? version : "" });
  if (error) {
    // MX409: the Terms changed while the page was open. Reload it, so they read and agree to the new version.
    if (error.code === "MX409") redirect("/welcome?changed=1");
    console.error("acceptTerms:", error.code, error.message);
    return { error: "Couldn't save that you agreed. Try again.", ...typed };
  }
  // Only the first sign-in's form asks for a name: after a Terms bump they go back to their projects as they were.
  redirect(rawName === null ? "/projects" : "/projects?new");
}
