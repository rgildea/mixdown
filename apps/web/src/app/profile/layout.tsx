import { getCurrentUser } from "@/lib/auth";
import { SiteHeader } from "@/components/site-header";

// Same shell as /songs. Layouts don't protect pages: the page checks the user itself.
export default async function ProfileLayout({ children }: LayoutProps<"/profile">) {
  const user = await getCurrentUser();

  return (
    <div className="mx-auto flex w-full max-w-shell flex-col gap-8 px-6 py-8">
      <SiteHeader user={user} />
      {children}
    </div>
  );
}
