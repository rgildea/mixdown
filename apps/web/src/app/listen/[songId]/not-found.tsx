import { ReviewMessagePage } from "@/components/review-header";

export default function ListenNotFound() {
  return (
    <ReviewMessagePage className="gap-4">
      <h1 className="text-title font-semibold">This mix isn&apos;t available</h1>
      <p className="text-muted">
        The link may have been revoked. Open the share link you were sent again, or ask for a new one.
      </p>
    </ReviewMessagePage>
  );
}
