// TEMPORARY mockup route for #94 (never committed to the app): real tokens and components, fake data.
import Link from "next/link";
import { Button, ButtonLink, Tag, Wordmark } from "@/components/ui";
import { ThemeSwitch } from "@/components/theme-switch";
import { FileIcon } from "@/components/file-icon";

const tracks = [
  ["Low Tide", "low_tide_master_gapless.wav", "3f9a…c21e", " · stands for approved v2"],
  ["Paper Lanterns", "paper_lanterns_mix2_brighter.wav", "81c0…7e44", ""],
  ["Glasshouse", "glasshouse_mix1.wav", "0d27…b913", ""],
  ["Northbound", "northbound_mix1.wav", "c4e8…19af", ""],
  ["Coda", "coda_mix3.wav", "5a10…d2e6", ""],
];

function Header() {
  return (
    <header className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-line pb-4">
      <Wordmark href="/projects" />
      <ThemeSwitch className="ml-auto" />
      <nav className="flex items-center gap-4 text-sm text-muted">
        <span>Profile</span>
        <span className="font-mono text-xs">dev-w0@example.test</span>
        <span className="underline underline-offset-4">Sign out</span>
      </nav>
    </header>
  );
}

function PaymentBlock({ paid }: { paid: boolean }) {
  return paid ? (
    <div className="mt-3 flex items-center justify-between gap-3 rounded-control border border-line bg-surface-raised px-4 py-3 max-sm:flex-col max-sm:items-start">
      <p className="flex flex-col gap-0.5 text-sm">
        <span className="flex items-center gap-2">
          <Tag tone="success">Paid</Tag>
          <span className="text-muted">Marked paid Dec 6, 15:10 by R.G.</span>
        </span>
        <span className="text-subtle">J.M. can download the files from the review link.</span>
      </p>
      <Button variant="link">Mark as unpaid…</Button>
    </div>
  ) : (
    <div className="mt-3 flex items-center justify-between gap-3 rounded-control border border-accent-line bg-accent-surface px-4 py-3 max-sm:flex-col max-sm:items-stretch">
      <p className="flex flex-col gap-0.5 text-sm">
        <span className="flex items-center gap-2">
          <Tag tone="accent">Waiting for payment</Tag>
        </span>
        <span className="text-muted">
          J.M. sees these files locked. Once the money is in (bank transfer, PayPal, cash), mark the delivery paid and
          they unlock on the review link.
        </span>
      </p>
      <Button variant="primary" className="shrink-0">
        Mark as paid
      </Button>
    </div>
  );
}

function Delivery({ paid, dialog }: { paid: boolean; dialog?: boolean }) {
  return (
    <main className="mx-auto flex w-full max-w-shell flex-col gap-6">
      <div className="flex flex-col gap-1">
        <Link href="#" className="text-sm text-subtle">← Paper Lanterns</Link>
        <h1 className="text-title font-semibold">Delivery</h1>
        <p className="text-sm text-subtle">The Hollow Pines · for J.M.</p>
      </div>
      <section className="flex flex-col rounded-card border border-line bg-surface p-5">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
          <Tag tone="success">Released</Tag>
          <span>Dec 6, 14:02 · Require payment · 5 tracks and 1 extra file, 2.1 GB</span>
        </p>
        <PaymentBlock paid={paid} />
        <ol className="mt-3 flex flex-col">
          {tracks.map(([t, f, h, a], n) => (
            <li key={t} className="flex items-center gap-4 border-t border-line py-3">
              <span className="w-6 shrink-0 font-mono text-sm text-subtle">{String(n + 1).padStart(2, "0")}</span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span>{t}</span>
                <span className="truncate font-mono text-xs text-subtle">{f}{a}</span>
              </span>
              <span className="shrink-0 font-mono text-xs text-subtle max-sm:hidden">sha {h}</span>
            </li>
          ))}
          <li className="flex items-center gap-4 border-t border-line py-3">
            <span className="flex w-6 shrink-0 text-subtle"><FileIcon /></span>
            <span className="min-w-0 flex-1 truncate font-mono text-sm">hollow_pines_stems.zip</span>
            <span className="shrink-0 font-mono text-xs text-subtle">1.9 GB</span>
            <span className="shrink-0 font-mono text-xs text-subtle max-sm:hidden">sha 9e02…41bd</span>
          </li>
        </ol>
        <p className="border-t border-line pt-3 text-xs text-subtle">
          Withdrawing ends this delivery. Files already downloaded stay with whoever took them; the record keeps both
          events.
        </p>
        <div className="mt-4 flex items-center justify-between gap-3 max-sm:flex-col-reverse max-sm:items-stretch">
          <Button variant="danger-link">Withdraw…</Button>
          <div className="flex gap-2 max-sm:flex-col">
            <ButtonLink href="#">Done</ButtonLink>
            <ButtonLink href="#">Release again…</ButtonLink>
          </div>
        </div>
      </section>
      {dialog && (
        <div className="fixed inset-0 flex items-center justify-center bg-scrim max-sm:items-end">
          <div className="w-[460px] max-w-[calc(100%-2rem)] rounded-card border border-line-strong bg-surface-raised p-5 shadow-popover max-sm:w-full max-sm:max-w-full max-sm:rounded-b-none">
            <div className="flex flex-col gap-3.5">
              <h2 className="text-heading font-semibold">Mark the delivery of Paper Lanterns as unpaid?</h2>
              <p className="text-sm text-muted">
                J.M.&apos;s downloads lock again until you mark it paid. Files already downloaded stay with them. The record
                keeps both changes.
              </p>
              <div className="flex items-center justify-between gap-3 max-sm:flex-col-reverse max-sm:items-stretch">
                <Button variant="link">Cancel</Button>
                <Button variant="danger">Mark as unpaid</Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

function ProjectHeader({ paid }: { paid: boolean }) {
  return (
    <main className="flex flex-col gap-6">
      <div className="flex items-end justify-between gap-4 max-sm:flex-col max-sm:items-start">
        <div className="flex flex-col gap-1">
          <span className="text-sm text-subtle">← Projects</span>
          <h1 className="text-title font-semibold">Paper Lanterns</h1>
          <p className="text-sm text-subtle">
            The Hollow Pines · 5 tracks<span className="text-foreground"> · 5 of 5 approved</span>
            <span className="ml-2 align-middle">
              {paid ? <Tag tone="success">Delivered Dec 6</Tag> : <Tag tone="accent">Delivered Dec 6 · waiting for payment</Tag>}
            </span>
          </p>
          <p className="text-sm text-subtle">Client: J.M.</p>
        </div>
        <div className="flex gap-2">
          <Button><span className="size-2 rounded-full bg-success" />Share</Button>
          <ButtonLink href="#">
            <span className={`size-2 rounded-full ${paid ? "bg-success" : "bg-primary"}`} />
            {paid ? "Delivered" : "Waiting for payment"}
          </ButtonLink>
          <ButtonLink href="#" variant="secondary">Add track</ButtonLink>
          <Button className="px-0! w-9">⋯</Button>
        </div>
      </div>
      <div className="flex h-40 items-center justify-center rounded-card border border-dashed border-line text-sm text-subtle">Player and track list as today</div>
    </main>
  );
}

export default async function Mock({ searchParams }: { searchParams: Promise<{ s?: string }> }) {
  const { s = "unpaid" } = await searchParams;
  return (
    <div className="mx-auto flex w-full max-w-wide flex-col gap-8 px-4 py-8 sm:px-6">
      <Header />
      {s === "unpaid" && <Delivery paid={false} />}
      {s === "paid" && <Delivery paid />}
      {s === "unmark" && <Delivery paid dialog />}
      {s === "header-unpaid" && <ProjectHeader paid={false} />}
      {s === "header-paid" && <ProjectHeader paid />}
    </div>
  );
}
