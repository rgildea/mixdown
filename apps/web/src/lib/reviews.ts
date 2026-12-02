import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { RecordRow, ReviewStatusRow } from "@/lib/review-rules";

/** The answer of the review Route Handlers: the project's fresh status, or why nothing changed. */
export type ReviewResult =
  | { ok: true; status: ReviewStatusRow[] }
  | { ok: false; error: string; staleSongId?: string; /** Tracks whose Request changes has no reason (#292). */ unexplained?: string[] };

/**
 * Review status of every track of a project the current user can access (project_review_status, ADR 0020): members
 * and guests with a live grant. Display names only. Empty for anyone else.
 */
export async function getReviewStatus(projectId: string): Promise<ReviewStatusRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("project_review_status", { p_project_id: projectId });
  if (error) throw error;
  return data as ReviewStatusRow[];
}

/**
 * The approval record of a project the current user can access (project_approval_record, #235): every approval and
 * change request, oldest first, a withdrawal folded into its approval. Display names only. Empty for anyone else.
 */
export async function getApprovalRecord(projectId: string): Promise<RecordRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("project_approval_record", { p_project_id: projectId });
  if (error) throw error;
  return data as RecordRow[];
}
