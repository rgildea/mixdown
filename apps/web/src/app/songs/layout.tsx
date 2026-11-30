import { getCurrentUser } from "@/lib/auth";
import { SiteHeader } from "@/components/site-header";

// Shows the user and redirects signed-out visitors. NOTE: layouts don't protect pages
// (they render in parallel and don't re-run on client navigation). Every page that reads
// data must call getCurrentUser() itself and/or rely on RLS.
export default async function SongsLayout({ children }: LayoutProps<"/songs">) {
  const user = await getCurrentUser();

  return (
    <div className="mx-auto flex w-full max-w-shell flex-col gap-8 px-4 py-8 sm:px-6">
      <SiteHeader user={user} />
      {children}
    </div>
  );
}
