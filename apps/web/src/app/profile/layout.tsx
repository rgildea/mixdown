import { getCurrentUser } from "@/lib/auth";
import { SiteHeader } from "@/components/site-header";

// Same shell as /projects. Layouts don't protect pages: the page checks the user itself.
export default async function ProfileLayout({ children }: LayoutProps<"/profile">) {
  const user = await getCurrentUser();

  return (
    <div className="mx-auto flex w-full max-w-shell flex-col gap-8 px-4 py-8 sm:px-6">
      <SiteHeader user={user} />
      {children}
    </div>
  );
}
