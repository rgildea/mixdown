import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { readStudio } from "@/lib/studio";

export type CurrentUser = { id: string; email: string | null };

/**
 * Any signed-in user, clients (guests, or accounts without a studio) included, or null. For client-facing pages.
 * `getUser()` validates the session with Supabase Auth. Deduplicated per request, so calling it from both a layout and
 * a page costs one round-trip.
 */
export const getSessionUser = cache(async () => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user;
});

/** The session's own studio, or null for a client or a signed-out visitor. Deduplicated per request. */
export const getStudio = cache(async () => {
  const user = await getSessionUser();
  return user && readStudio(await createClient(), user);
});

/** Is the session an engineer's? An engineer is someone with a studio, not anyone with an account (ADR 0034 point 2). */
export const isEngineer = async () => (await getStudio()) !== null;

/** Data Access Layer entry point: the verified current ENGINEER, or a redirect to /login. */
export const getCurrentUser = cache(async (): Promise<CurrentUser> => {
  const user = await getSessionUser();
  if (!user || !(await isEngineer())) redirect("/login");
  return { id: user.id, email: user.email ?? null };
});
