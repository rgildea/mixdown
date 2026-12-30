import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ButtonLink, Tag, Wordmark, buttonClasses } from "@/components/ui";
import { ClientMenu } from "@/components/client-menu";
import { SiteHeader } from "@/components/site-header";
import { ThemeSwitch } from "@/components/theme-switch";
import { getSessionUser, isEngineer } from "@/lib/auth";
import { displayName } from "@/lib/comments";
import { pageTitle } from "@/lib/project-rules";
import meters from "./home-meters.jpg";

export const metadata: Metadata = { title: pageTitle("Mix review and approval") };

// The source, in one place so it's easy to hide if the repo goes private again (#378).
const REPO = "github.com/rgildea/mixdown";

// A made-up project: the page reads no data.
const TRACKS = [
  { title: "Low Tide", version: "v2", length: "3:41", approved: true },
  { title: "Paper Lanterns", version: "v4", length: "4:12", approved: true },
  { title: "Glasshouse", version: "v2", length: "2:58", approved: true },
  { title: "Slow Motor", version: "v3", length: "5:06", approved: false },
];

const POINTS = [
  { title: "One review, one email", text: "Your client goes through the whole project and sends it once." },
  {
    title: "Louder doesn't win",
    text: "Versions play at matched loudness, so the mix gets judged and not the level.",
  },
  { title: "A record of every yes", text: "Who approved which file, and when, on a page you both can see." },
];

const LINKS = [
  { title: "The source", text: REPO, path: "", mono: true },
  {
    title: "How it's built",
    text: "One page: the parts, and how a review moves through them",
    path: "/blob/main/docs/architecture.md",
  },
  {
    title: "Decisions",
    text: "Every architecture choice, what else was considered, and why",
    path: "/tree/main/docs/adr",
  },
  { title: "What went wrong", text: "A note for each story that broke or surprised", path: "/tree/main/notes" },
];

const gutter = "px-5 md:px-14";
const sectionTitle = "text-[30px] leading-[34px] font-semibold tracking-[-0.02em] text-balance md:text-display md:leading-[44px]";
const lead = "text-[17px] leading-[26px] text-balance text-muted md:text-[19px] md:leading-[29px]";

/**
 * The public home page (#846, design D; replaced #378's): what Mixdown is, Sign in for invited engineers, an example
 * project, and the way to the source for developers. A signed-in engineer gets the same page with Your projects; no
 * redirect, because a review-link client is signed in too and `/projects` isn't theirs. A client with an account (#434) sees
 * that they're signed in, with their menu.
 */
export default async function Home() {
  const user = await getSessionUser();
  const engineer = (await isEngineer()) && user;
  const footerLink = buttonClasses({ variant: "subtle-link", size: "sm" });

  return (
    <>
      <div className={`on-photo relative z-10 bg-photo text-foreground ${gutter}`}>
        {engineer ? (
          <div className="pt-6">
            <SiteHeader user={{ id: user.id, email: user.email ?? null }} />
          </div>
        ) : (
          <header className="flex h-16 items-center justify-between gap-4 md:h-20">
            <Wordmark />
            <div className="flex items-center gap-5">
              {!user?.email && <span className="text-xs md:text-sm">Private beta, invite only</span>}
              <ThemeSwitch />
              {user?.email && <ClientMenu name={displayName(user)} email={user.email} />}
            </div>
          </header>
        )}
      </div>
      <main>
        <Hero engineer={!!engineer} clientEmail={user?.email} />
        <ExampleProject />
        <ul className={`grid gap-8 pt-8 pb-14 md:grid-cols-3 md:gap-14 md:pt-12 md:pb-24 ${gutter}`}>
          {POINTS.map((p) => (
            <li key={p.title}>
              <h2 className="mb-2 text-[24px] leading-[30px] font-semibold tracking-[-0.02em]">{p.title}</h2>
              <p className="text-[16px] leading-[24px] text-balance text-muted">{p.text}</p>
            </li>
          ))}
        </ul>
        <BuiltInTheOpen />
      </main>
      <footer className={`flex flex-wrap gap-x-6 gap-y-2 border-t border-line py-6 text-sm text-subtle ${gutter}`}>
        <span>Mixdown beta</span>
        <a href={`https://${REPO}/blob/main/LICENSE.md`} className={footerLink}>
          License (FSL-1.1-MIT)
        </a>
        <Link href="/terms" className={footerLink}>
          Terms and privacy
        </Link>
      </footer>
    </>
  );
}

/**
 * The headline, Sign in and the photo, dark in both themes. The photo sits at the bottom and runs up behind the text,
 * fading into the background. The space under the text grows with the photo, so the meters never reach the text.
 */
function Hero({ engineer, clientEmail }: { engineer: boolean; clientEmail?: string }) {
  return (
    <section
      aria-labelledby="home-title"
      className="on-photo relative overflow-hidden bg-photo pb-[330px] text-foreground md:pb-[max(380px,35vw)]"
    >
      <div className="absolute inset-x-0 bottom-0 h-[560px] md:h-[56.25vw]">
        {/* On a phone the photo is cropped from 996 px wide. */}
        <Image
          src={meters}
          alt=""
          fill
          preload
          sizes="(max-width: 767px) 996px, 100vw"
          className="object-cover object-[63%_100%] md:object-bottom"
          data-testid="home-photo"
        />
        <span aria-hidden="true" className="absolute inset-x-0 top-0 h-[260px] bg-linear-to-b from-photo to-transparent md:h-40" />
      </div>
      <div className={`relative ${gutter}`}>
        <h1
          id="home-title"
          className="max-w-[7em] pt-5 text-[19vw] leading-[.9] font-semibold tracking-[-0.055em] text-balance md:pt-7 md:text-[min(10.6vw,190px)] md:leading-[.92]"
        >
          Know when the mix is done.
        </h1>
        <div className="grid items-start gap-6 pt-6 md:grid-cols-2 md:gap-14 md:pt-8">
          <p className="text-[18px] leading-[27px] text-balance md:text-[22px] md:leading-[32px]">
            Send one link. Your client listens in full quality, comments on the exact moment, and approves each track. No
            account, no app.
          </p>
          {engineer ? (
            <ButtonLink href="/projects" variant="primary" size="xl" className="w-fit">
              Your projects
            </ButtonLink>
          ) : clientEmail ? (
            <div className="text-[17px] leading-[26px] text-pretty">
              <p>
                You&apos;re signed in as <span className="font-medium wrap-anywhere">{clientEmail}</span>.
              </p>
              <p className="text-muted">To listen, open the review link your engineer sent you.</p>
            </div>
          ) : (
            <div className="flex flex-col items-start gap-4 lg:flex-row lg:items-center lg:gap-6">
              <ButtonLink href="/login" variant="primary" size="xl">
                Sign in
              </ButtonLink>
              <div className="max-w-100 text-sm leading-[20px] text-pretty text-muted">
                <p>Engineers sign in with the address they were invited with.</p>
                <p>Got a link from your engineer? Open it from their message. No account needed.</p>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

/** A made-up project partway through review: what an engineer sees once a client has answered. */
function ExampleProject() {
  return (
    <section aria-labelledby="example" className={`pt-13 pb-6 md:pt-22 md:pb-10 ${gutter}`}>
      <div className="mb-5 flex flex-col gap-2 md:mb-7 md:flex-row md:items-end md:justify-between md:gap-6">
        <h2 id="example" className={sectionTitle}>
          3 of 4 approved. 1 needs changes.
        </h2>
        <p className="shrink-0 text-subtle">An example project, as you&apos;d see it</p>
      </div>
      <ol>
        {TRACKS.map((t, i) => (
          <li
            key={t.title}
            className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 border-t border-line-strong py-3.5 lg:grid-cols-[72px_1fr_70px_90px_190px] lg:gap-4 lg:py-4.5"
          >
            <span aria-hidden="true" className="hidden font-mono text-subtle lg:block">
              {String(i + 1).padStart(2, "0")}
            </span>
            <h3 className="col-span-2 text-[36px] leading-[40px] font-semibold tracking-[-0.035em] lg:col-span-1 lg:text-[64px] lg:leading-[70px]">
              {t.title}
            </h3>
            <span className="font-mono text-accent-text">{t.version}</span>
            <span className="hidden font-mono text-subtle lg:block">{t.length}</span>
            <Tag
              tone={t.approved ? "success" : "danger"}
              className="justify-self-end max-lg:min-h-6.5 max-lg:px-2 lg:min-h-8 lg:px-3 lg:text-[14px]"
            >
              {t.approved ? "✓ Approved" : "Changes requested"}
            </Tag>
          </li>
        ))}
      </ol>
      <p className="flex items-center gap-5 border-t border-line-strong pt-6 text-[17px] leading-[26px] text-muted">
        <span className="rounded-control border border-accent-line bg-accent-surface px-[7px] py-px font-mono text-sm text-accent-text">
          2:20
        </span>
        <span>
          <span className="font-semibold text-foreground">J.M.</span> on Slow Motor: &quot;Bass is swallowing the kick from
          here on.&quot;
        </span>
      </p>
    </section>
  );
}

/** For developers and portfolio reviewers: the source and the reasoning behind it. */
function BuiltInTheOpen() {
  return (
    <section
      aria-labelledby="built"
      className={`grid gap-8 border-t border-line py-14 md:grid-cols-[5fr_7fr] md:gap-18 md:py-22 ${gutter}`}
    >
      <div>
        <h2 id="built" className={`mb-4 ${sectionTitle}`}>
          Built in the open
        </h2>
        <p className={lead}>
          Mixdown is a working product and a portfolio piece: designed and built by one person with AI tools, with the
          reasoning written down as it happened.
        </p>
      </div>
      <ul>
        {LINKS.map((l) => (
          <li key={l.title}>
            <a
              href={`https://${REPO}${l.path}`}
              className="grid grid-cols-[1fr_auto] items-baseline gap-x-3 gap-y-0.5 border-t border-line-strong py-4.5 hover:text-accent-text lg:grid-cols-[180px_1fr_auto] lg:gap-4"
            >
              <span className="text-heading font-semibold">{l.title}</span>
              <span
                className={`text-muted max-lg:col-span-2 max-lg:row-start-2 ${l.mono ? "font-mono text-[14px]" : "max-md:text-[14px]"}`}
              >
                {l.text}
              </span>
              <span aria-hidden="true">→</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
