"use server";

import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/auth";
import { getCurrentWorkspace } from "@/lib/workspace";
import { checkDisplayName, checkStudioName } from "@/lib/profile-rules";
import { saveDisplayName, saveStudioName } from "@/lib/profile";

// A Server Action is a public endpoint: it authorizes itself (engineers only), and RLS allows a user to
// write only their own profile (ADR 0011, #70).

export type SaveProfileState = { ok: boolean; message: string | null; name: string; studio: string };

/**
 * Profile's one Save (#700, S17): the display name, and the studio name when the form sends one (only the owner's
 * does). Both are checked before either is written; only the studio's owner can change its name (`saveStudioName`).
 * An empty studio name clears it.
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

  const error = await saveDisplayName(user.id, n.name);
  if (error) {
    console.error("saveProfile:", error.code, error.message);
    return { ok: false, message: "Couldn't save your profile. Try again.", ...kept };
  }

  if (s && !(await saveStudioName((await getCurrentWorkspace()).id, s.name))) {
    revalidatePath("/profile");
    return { ok: false, message: "Saved your name, but couldn't save the studio name. Try again.", ...kept };
  }
  revalidatePath("/profile");
  return { ok: true, message: "Saved.", ...kept };
}
