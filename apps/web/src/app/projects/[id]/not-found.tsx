import { ButtonLink, PageHeader } from "@/components/ui";

export default function ProjectNotFound() {
  return (
    <main className="flex flex-col gap-3">
      <PageHeader title="Project not found" />
      <p className="text-muted">It may have been deleted, or it belongs to another studio.</p>
      <ButtonLink href="/projects" variant="link" className="w-fit">
        Back to projects
      </ButtonLink>
    </main>
  );
}
