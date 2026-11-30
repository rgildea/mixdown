import { getCurrentWorkspace } from "@/lib/workspace";
import { NewProjectForm } from "./new-project-form";

export default async function NewProjectPage() {
  await getCurrentWorkspace(); // authorizes (signed-in engineer with a studio)
  // The form draws the page, heading included: once created, it becomes the project's upload list (#328).
  return <NewProjectForm />;
}
