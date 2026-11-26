import { redirect } from "next/navigation";

// Projects replaced the song list as the engineer's home (#199). Old bookmarks land there.
export default function SongsPage() {
  redirect("/projects");
}
