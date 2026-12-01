"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/auth";
import { getCurrentWorkspace } from "@/lib/workspace";
import { checkDisplayName, checkStudioName } from "@/lib/profile-rules";

// A Server Action is a public endpoint: it authorizes itself (engineers only), and RLS allows a user to
// write only their own profile (ADR 0011, #70).

export type SaveProfileState = { ok: boolean; message: string | null; name: string };

export async function saveProfile(_prev: SaveProfileState, form: FormData): Promise<SaveProfileState> {
  const user = await getCurrentUser();
  const raw = form.get("displayName");
  const c = checkDisplayName(raw);
  if ("error" in c) return { ok: false, message: c.error, name: typeof raw === "string" ? raw : "" };

  const supabase = await createClient();
  // Only display_name is writable (user_id always defaults to the caller), so no upsert: rename the row if
  // there is one, otherwise create it.
  const updated = await supabase
    .from("profiles")
    .update({ display_name: c.name })
    .eq("user_id", user.id)
    .select("user_id");
  const { error } =
    updated.error || updated.data.length > 0
      ? updated
      : await supabase.from("profiles").insert({ display_name: c.name });
  if (error) {
    console.error("saveProfile:", error.code, error.message);
    return { ok: false, message: "Couldn't save your profile. Try again.", name: c.name };
  }
  revalidatePath("/profile");
  return { ok: true, message: "Saved.", name: c.name };
}

export type SaveStudioState = { ok: boolean; message: string | null; name: string };

// The studio name clients see (#80). RLS and a column grant let only the studio's owner change `name`, and nothing else
// in the row; an empty field clears it. A refused update returns no rows rather than an error, so that is checked too.
export async function saveStudioName(_prev: SaveStudioState, form: FormData): Promise<SaveStudioState> {
  const workspace = await getCurrentWorkspace(); // authenticates (redirects if signed out)
  const raw = form.get("studioName");
  const c = checkStudioName(raw);
  if ("error" in c) return { ok: false, message: c.error, name: typeof raw === "string" ? raw : "" };

  const supabase = await createClient();
  const { data, error } = await supabase.from("workspaces").update({ name: c.name }).eq("id", workspace.id).select("id");
  if (error || data.length === 0) {
    if (error) console.error("saveStudioName:", error.code, error.message);
    return { ok: false, message: "Couldn't save the studio name. Try again.", name: c.name ?? "" };
  }
  revalidatePath("/profile");
  return {
    ok: true,
    message: c.name ? "Saved. Clients see it on their next visit." : "Saved. Clients see no studio name.",
    name: c.name ?? "",
  };
}
