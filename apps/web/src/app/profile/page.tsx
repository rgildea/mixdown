import type { Metadata } from "next";
import { getCurrentUser } from "@/lib/auth";
import { getProfileName } from "@/lib/profile";
import { Card, PageHeader } from "@/components/ui";
import { ProfileForm } from "./profile-form";

export const metadata: Metadata = { title: "Profile · Mixdown" };

// The engineer's profile (ADR 0011, #70). Pages authorize themselves: anonymous clients are sent to /login.
export default async function ProfilePage() {
  const user = await getCurrentUser();
  const name = await getProfileName(user.id);

  return (
    <main className="flex flex-col gap-6">
      <PageHeader title="Profile" meta="How you appear to clients." />
      <Card aria-label="Name" className="max-w-md">
        <ProfileForm name={name} />
      </Card>
    </main>
  );
}
