import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { Play } from "@/lib/play-rules";

/** What clients played of a project's versions, by version id (project_plays, #454). Empty for anyone but its studio. */
export async function getProjectPlays(projectId: string): Promise<Map<string, Play[]>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("project_plays", { p_project_id: projectId });
  if (error) throw error;
  return new Map(data.map((r) => [r.version_id, r.plays as Play[]]));
}
