import type { Metadata } from "next";
import { Wordmark } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { isUuid } from "@/lib/comment-rules";
import { UnsubscribeForm } from "./unsubscribe-form";

export const metadata: Metadata = { title: "Unsubscribe · Mixdown", robots: { index: false } };

// The unsubscribe link in a client's new-version email (#262, ADR 0014 point 10, mockup 262-unsub). No sign-in. Opening
// it only shows the button, so a mail scanner that opens every link can't unsubscribe anyone. It names the project and
// the address, nothing else.
export default async function UnsubscribePage({ params }: PageProps<"/unsubscribe/[token]">) {
  const { token } = await params;
  let found: { project_title: string; email: string | null } | null = null;
  if (isUuid(token)) {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("version_email_by_token", { p_token: token }).maybeSingle();
    if (error) throw error;
    found = data;
  }
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
      <Wordmark />
      {found ? (
        <>
          <h1 className="text-title font-semibold">Stop emails about {found.project_title}?</h1>
          <p className="break-words text-muted">
            You&apos;ll stop getting emails about new versions and files of{" "}
            <b className="font-medium text-foreground">{found.project_title}</b> at <span className="font-mono">{found.email}</span>.
          </p>
          <UnsubscribeForm token={token} />
        </>
      ) : (
        <>
          <h1 className="text-title font-semibold">This unsubscribe link no longer works</h1>
          <p className="text-muted">Use the link in your latest email, or turn emails off on your review link.</p>
        </>
      )}
    </main>
  );
}
