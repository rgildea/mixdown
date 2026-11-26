import { redirect } from "next/navigation";

// New project replaced New song (#199): a single is a project with one track.
export default function NewSongPage() {
  redirect("/projects/new");
}
