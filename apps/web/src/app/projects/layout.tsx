import { getCurrentUser } from "@/lib/auth";
import { SiteHeader } from "@/components/site-header";

// Shows the user and redirects signed-out visitors. Layouts don't protect pages (see the songs layout): every page
// here calls getCurrentWorkspace() itself.
export default async function ProjectsLayout({ children }: LayoutProps<"/projects">) {
  const user = await getCurrentUser();
  return (
    <div className="mx-auto flex w-full max-w-shell flex-col gap-8 px-4 py-8 sm:px-6 print:p-0">
      <SiteHeader user={user} />
      {children}
    </div>
  );
}
