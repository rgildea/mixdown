import { PageHeader } from "@/components/ui";
import { getCurrentWorkspace } from "@/lib/workspace";
import { NewProjectForm } from "./new-project-form";

export default async function NewProjectPage() {
  await getCurrentWorkspace(); // authorizes (signed-in engineer with a studio)
  return (
    <main className="flex flex-col gap-6">
      <PageHeader title="New project" back={{ href: "/projects", label: "Projects" }} />
      <NewProjectForm />
    </main>
  );
}
