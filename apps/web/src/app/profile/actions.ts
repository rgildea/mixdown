"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/auth";
import { getCurrentWorkspace } from "@/lib/workspace";
import { checkDisplayName, checkStudioName } from "@/lib/profile-rules";

// A Server Action is a public endpoint: it authorizes itself (engineers only), and RLS allows a user to
// write only their own profile (ADR 0011, #70).

export type SaveProfileState = { ok: boolean; message: string | null; name: string; studio: string };

/**
 * Profile's one Save (#700, S17): the display name, and the studio name when the form sends one (only the owner's
 * does). Both are checked before either is written. RLS and a column grant let only the studio's owner change the
 * workspace's `name`, and nothing else in the row; a refused update returns no rows rather than an error, so that is
 * checked too. An empty studio name clears it.
 */
export async function saveProfile(_prev: SaveProfileState, form: FormData): Promise<SaveProfileState> {
  const user = await getCurrentUser();
  const rawName = form.get("displayName");
  const rawStudio = form.get("studioName");
  const typed = {
    name: typeof rawName === "string" ? rawName : "",
    studio: typeof rawStudio === "string" ? rawStudio : "",
  };
  const n = checkDisplayName(rawName);
  if ("error" in n) return { ok: false, message: n.error, ...typed };
  const s = rawStudio === null ? null : checkStudioName(rawStudio);
  if (s && "error" in s) return { ok: false, message: s.error, ...typed };
  const kept = { name: n.name, studio: s?.name ?? "" };

  const supabase = await createClient();
  // Only display_name is writable (user_id always defaults to the caller), so no upsert: rename the row if
  // there is one, otherwise create it.
  const updated = await supabase
    .from("profiles")
    .update({ display_name: n.name })
    .eq("user_id", user.id)
    .select("user_id");
  const { error } =
    updated.error || updated.data.length > 0
      ? updated
      : await supabase.from("profiles").insert({ display_name: n.name });
  if (error) {
    console.error("saveProfile:", error.code, error.message);
    return { ok: false, message: "Couldn't save your profile. Try again.", ...kept };
  }

  if (s) {
    const workspace = await getCurrentWorkspace();
    const { data, error } = await supabase.from("workspaces").update({ name: s.name }).eq("id", workspace.id).select("id");
    if (error || data.length === 0) {
      if (error) console.error("saveProfile (studio name):", error.code, error.message);
      revalidatePath("/profile");
      return { ok: false, message: "Saved your name, but couldn't save the studio name. Try again.", ...kept };
    }
  }
  revalidatePath("/profile");
  return { ok: true, message: "Saved.", ...kept };
}
