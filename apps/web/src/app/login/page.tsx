import type { Metadata } from "next";
import { captchaKey } from "@/lib/env";
import { pageTitle } from "@/lib/project-rules";
import { Alert } from "@/components/ui";
import { TermsNote } from "@/components/terms-note";
import { ReviewHeader } from "@/components/review-header";
import { getSessionUser } from "@/lib/auth";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: pageTitle("Sign in") };

const LINK_ERROR = "That sign-in link is invalid or has expired. Request a new one.";

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { next, error } = await searchParams;

  return (
    // The link pages' header (#700, S19): the wordmark and the theme switch, as every other page has.
    <div className="mx-auto flex min-h-screen w-full max-w-wide flex-col px-4 py-8 sm:px-6">
      {/* A signed-in client gets their account menu; the proxy sends an engineer on. */}
      <ReviewHeader user={await getSessionUser()} />
      <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 py-10">
        <h1 className="text-title font-semibold">Sign in to Mixdown</h1>
        {error && <Alert tone="danger">{LINK_ERROR}</Alert>}
        <LoginForm next={typeof next === "string" ? next : undefined} captchaKey={captchaKey()} />
        <TermsNote action="signing in" />
      </main>
    </div>
  );
}
