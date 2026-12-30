import type { SupabaseClient, User } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

/** `name` is the studio name clients see (#80), null until the owner sets it. `role` is the user's own: only an owner may name the studio (ADR 0012). */
export type Workspace = { id: string; name: string | null; role: string };

/**
 * The studio of a signed-in user, or null: the one answer to "is this an engineer?" (ADR 0034 point 2, #1007), as
 * `private.is_engineer()` is in the database. A client account has a session and no studio. v1 assumes one studio per
 * user, their first. Pages and actions use `getStudio()` in `lib/auth.ts`; the proxy, which has its own Supabase
 * client, calls this.
 */
export async function readStudio(supabase: SupabaseClient<Database>, user: User): Promise<Workspace | null> {
  // A guest without an account never has a studio, so their pages skip the read.
  if (user.is_anonymous) return null;
  const { data, error } = await supabase
    .from("workspace_members")
    .select("role, workspace:workspaces (id, name)")
    .eq("user_id", user.id)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data && { ...data.workspace, role: data.role };
}
