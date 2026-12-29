"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { ButtonLink, Button, ErrorText, Tag, cx } from "@/components/ui";
import { releaseDelivery } from "@/app/delivery-actions";
import {
  deliveryReason,
  unapprovedWarning,
  type DeliveryReason,
  type DeliveryVersion,
  type Payment,
  type TrackApproval,
} from "@/lib/delivery-rules";
import { nameList } from "@/lib/review-rules";
import { plural } from "@/lib/track-delete-rules";
import { BusyActions } from "@/components/busy-block";
import { FileHashes } from "@/components/file-hashes";
import { FileName } from "@/components/file-name";
import { fileInfoLine } from "@/lib/file-info-rules";
import { playedVersionLine } from "@/lib/play-rules";
import { formatBytes } from "@/lib/upload-rules";
import type { ClientAccess } from "@/lib/access-rules";
import { ExtraFiles, useExtrasUploading, type ListedFile } from "./extra-files";

/** A version on the release form, with who played it (playedLine, #988): null before the project is first shared. */
type ReleaseVersion = DeliveryVersion & { played: string | null };

/** A track on the release form: its versions (newest first), the default pick and what the review status says. */
export type ReleaseTrack = {
  id: string;
  number: string;
  title: string;
  versions: ReleaseVersion[];
  defaultId: string;
  approval: TrackApproval;
};

/**
 * Who played the pick (#988). The client reviewed the approved version, not its delivery render, so a render's line is
 * about that one.
 */
function playedOf(t: ReleaseTrack, picked: ReleaseVersion, reason: DeliveryReason): string | null {
  if (reason.kind !== "render") return picked.played;
  const approved = t.versions.find((v) => v.version_number === reason.forVersion);
  return approved?.played ? playedVersionLine(reason.forVersion, approved.played) : null;
}

// The release form (#103, mockup B): Tracks (the version that goes out, picked per track, with its file name, size,
// file details (#946), who played it (#988) and why it's the default, the SHA-256s behind Details (#700); an unapproved track warns, never blocks), Extra files (#358; Release
// waits until every one has finished uploading), then Payment. It starts on Require payment when the studio said Yes to
// "Get paid before files go out?" at Share (#928). Otherwise neither choice is picked and Release stays disabled until
// the studio picks one (ADR 0025: free is chosen, never a default).
export function ReleaseForm({
  projectId,
  tracks,
  clientName,
  replaces,
  cancelHref,
  access,
  paymentRequired,
  files,
}: {
  projectId: string;
  tracks: ReleaseTrack[];
  clientName: string | null;
  /** Releasing again: the new delivery replaces the active one. */
  replaces: boolean;
  cancelHref: string;
  /** What clients get before release (#427): Require payment is disabled on Open, and says so on Listen only. */
  access: ClientAccess;
  /** The answer to "Get paid before files go out?" at Share (#928): the payment choice starts from it. */
  paymentRequired: boolean;
  /** The project's extra files (#358), as stored. */
  files: ListedFile[];
}) {
  const router = useRouter();
  const [picked, setPicked] = useState<Record<string, string>>(() => Object.fromEntries(tracks.map((t) => [t.id, t.defaultId])));
  const [payment, setPayment] = useState<Payment | null>(paymentRequired ? "required" : null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const paymentId = useId();
  const who = clientName ?? "Your client";
  const uploading = useExtrasUploading(projectId);

  function release() {
    if (!payment || pending || uploading) return;
    start(async () => {
      setError(null);
      try {
        const r = await releaseDelivery({
          projectId,
          payment,
          versions: tracks.map((t) => ({ trackId: t.id, versionId: picked[t.id] })),
        });
        if (!r.ok) {
          setError(r.error);
          return;
        }
        router.replace(`/projects/${projectId}/delivery`);
      } catch {
        setError("Couldn't reach the server. Try again.");
      }
    });
  }

  return (
    <form
      aria-label="Release files"
      className="flex flex-col rounded-card border border-line bg-surface"
      onSubmit={(e) => {
        e.preventDefault();
        release();
      }}
    >
      <section aria-labelledby={`${paymentId}-tracks`} className="flex flex-col px-5 pt-5 pb-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line pb-3">
          <h2 id={`${paymentId}-tracks`} className="font-medium">
            Tracks
          </h2>
          <span className="text-xs text-subtle">The approved version of each, unless you pick another</span>
        </div>
        <ol className="flex flex-col">
          {tracks.map((t) => {
            const v = t.versions.find((x) => x.id === picked[t.id]) ?? t.versions[0];
            const reason = deliveryReason(t.versions, v, t.approval);
            const played = playedOf(t, v, reason);
            const selectId = `${paymentId}-v-${t.id}`;
            return (
              <li key={t.id} className="flex flex-col gap-2 border-b border-line py-3.5 last:border-b-0" data-testid="release-track">
                <div className="flex items-center gap-4 max-sm:flex-wrap">
                  <span className="w-6 shrink-0 font-mono text-sm text-subtle">{t.number}</span>
                  <label htmlFor={selectId} className="min-w-0 flex-1 truncate">
                    {t.title}
                  </label>
                  <select
                    id={selectId}
                    value={v.id}
                    onChange={(e) => setPicked((p) => ({ ...p, [t.id]: e.target.value }))}
                    disabled={pending}
                    className="h-control max-w-full cursor-pointer truncate rounded-control border border-line-active bg-surface px-3 font-mono text-sm text-foreground hover:border-subtle focus-visible:border-focus-ring focus-visible:outline-offset-0 max-sm:ml-10 max-sm:w-[calc(100%-2.5rem)] sm:max-w-[60%]"
                  >
                    {t.versions.map((x) => (
                      <option key={x.id} value={x.id}>
                        v{x.version_number} {x.name}
                      </option>
                    ))}
                  </select>
                </div>
                <FileName name={v.original_filename} className="pl-10 text-xs text-muted" data-testid="release-file-name" />
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pl-10 text-xs text-subtle">
                  {reason.kind === "render" && <Tag tone="accent">Delivery render of approved v{reason.forVersion}</Tag>}
                  {reason.kind === "approved" && (
                    <Tag tone="success">{reason.by ? `Approved by ${reason.by}` : `Approved v${reason.version}`}</Tag>
                  )}
                  <span className="font-mono">{formatBytes(v.size_bytes)}</span>
                  {/* Its own item, so on a phone it wraps whole, under the size. */}
                  <span className="font-mono" data-testid="file-info">
                    {fileInfoLine(v)}
                  </span>
                  {played && <span data-testid="release-played">{played}</span>}
                </div>
                {reason.kind === "unapproved" && (
                  <p className="ml-10 rounded-control border border-accent-line bg-accent-surface px-3 py-2 text-sm text-foreground" data-testid="unapproved-warning">
                    <span aria-hidden="true" className="mr-2 text-accent-text">
                      ⚠
                    </span>
                    {unapprovedWarning(reason, v.version_number, nameList)}
                  </p>
                )}
              </li>
            );
          })}
        </ol>
        <FileHashes
          files={tracks.map((t) => {
            const v = t.versions.find((x) => x.id === picked[t.id]) ?? t.versions[0];
            return { name: v.original_filename, sha256: v.sha256 };
          })}
        />
      </section>

      <ExtraFiles projectId={projectId} listed={files} disabled={pending} />

      <fieldset className="flex flex-col gap-2 border-t border-line px-5 py-5">
        <legend className="float-left mb-1 font-medium">Payment</legend>
        <PaymentChoice
          name={paymentId}
          value="free"
          checked={payment === "free"}
          onPick={setPayment}
          disabled={pending}
          title="Free download"
          detail={`${who} can download the files as soon as you release them.`}
        />
        <PaymentChoice
          name={paymentId}
          value="required"
          checked={payment === "required"}
          onPick={setPayment}
          disabled={pending}
          title="Require payment"
          detail={
            access === "open"
              ? "Clients can already download every track on this project."
              : access === "listen"
                ? "The files stay locked until you mark the delivery paid. On this project clients already hear full quality before they pay (Listen only)."
                : "The files stay locked until you mark the delivery paid."
          }
          // The database refuses it too (release_delivery, MX402, #427).
          unavailable={access === "open"}
        />
        {access === "open" && (
          <p className="text-xs text-subtle" data-testid="payment-open-hint">
            To require payment, turn off “Allow downloads before release” in{" "}
            <Link
              href={`/projects/${projectId}?share`}
              className="text-foreground underline decoration-line-active underline-offset-4 hover:decoration-foreground"
            >
              Share
            </Link>{" "}
            first.
          </p>
        )}
      </fieldset>

      <div className="border-t border-line px-5 py-4">
        <BusyActions step={pending ? { label: `Releasing ${plural(tracks.length, "track")}…` } : null}>
          <div className="flex items-center justify-between gap-4 max-sm:flex-col max-sm:items-stretch">
            <p className="text-xs text-subtle">
              {uploading
                ? "Release waits for the extra files to finish uploading."
                : `${replaces ? "This replaces the delivery you released before. " : ""}You can withdraw or release again later.`}
            </p>
            <div className="flex flex-col items-end gap-2">
              {error && <ErrorText>{error}</ErrorText>}
              {!payment && <p className="text-xs text-subtle">Choose Free download or Require payment to release.</p>}
              <div className="flex gap-2 max-sm:w-full max-sm:flex-col-reverse">
                <ButtonLink href={cancelHref}>Cancel</ButtonLink>
                <Button type="submit" variant="primary" disabled={!payment || uploading}>
                  {clientName ? `Release to ${clientName}` : "Release files"}
                </Button>
              </div>
            </div>
          </div>
        </BusyActions>
      </div>
    </form>
  );
}

function PaymentChoice({
  name,
  value,
  checked,
  onPick,
  disabled,
  title,
  detail,
  unavailable = false,
}: {
  name: string;
  value: Payment;
  checked: boolean;
  onPick: (p: Payment) => void;
  disabled: boolean;
  title: string;
  detail: string;
  /** Not a choice on this project (Require payment on Open, #427): shown, faint, and disabled. */
  unavailable?: boolean;
}) {
  return (
    <label
      className={cx(
        "flex gap-3 rounded-control border px-3 py-3",
        unavailable ? "border-line text-faint" : "cursor-pointer",
        !unavailable && (checked ? "border-accent-line bg-accent-surface" : "border-line-strong hover:border-line-active"),
      )}
    >
      <input
        type="radio"
        name={name}
        value={value}
        checked={checked}
        onChange={() => onPick(value)}
        disabled={disabled || unavailable}
        className="mt-0.5 size-4 shrink-0 accent-primary"
      />
      <span className="flex flex-col gap-0.5">
        <span className="font-medium">{title}</span>
        <span className={cx("text-sm", unavailable ? "text-faint" : "text-muted")}>{detail}</span>
      </span>
    </label>
  );
}
