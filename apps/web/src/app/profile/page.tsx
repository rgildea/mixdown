import type { Metadata } from "next";
import { getCurrentUser } from "@/lib/auth";
import { getProfileName } from "@/lib/profile";
import { getCurrentWorkspace } from "@/lib/workspace";
import { studioUsage } from "@/lib/storage";
import { StorageCard } from "@/components/storage-usage";
import { Card, PageHeader } from "@/components/ui";
import { ProfileForm } from "./profile-form";

export const metadata: Metadata = { title: "Profile · Mixdown" };

// The engineer's profile (ADR 0011, #70) and their studio's name (#80), one form with one Save (#700). Pages authorize themselves: anonymous
// clients are sent to /login. Only the studio's owner names it (ADR 0012: studio settings); today everyone owns one.
// Every member sees the studio's storage (#573).
export default async function ProfilePage() {
  const user = await getCurrentUser();
  const [name, workspace] = await Promise.all([getProfileName(user.id), getCurrentWorkspace()]);
  const usage = await studioUsage(workspace.id);

  return (
    <main className="flex w-full max-w-shell flex-col gap-6">
      <PageHeader title="Profile" meta="How you and your studio appear to clients." />
      <Card aria-label="Profile details">
        <ProfileForm name={name} studio={workspace.role === "owner" ? workspace.name : undefined} />
      </Card>
      {usage && <StorageCard usage={usage} />}
    </main>
  );
}
