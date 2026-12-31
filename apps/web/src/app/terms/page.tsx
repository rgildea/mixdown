import type { Metadata } from "next";
import { Tag, Wordmark } from "@/components/ui";
import { ThemeSwitch } from "@/components/theme-switch";
import { TERMS_SHORT, TERMS_VERSION, termsUpdatedLabel } from "@/lib/terms";

// The basic beta Terms and privacy notice (#222), text approved by RG on 2026-11-27; client email lines added by #262 and #456; Sentry by #735; link opens by #727; plays by #454; Turnstile by #23; client accounts by #434. Public: no sign-in, no data.
// The full Terms of Service and privacy policy replace it before public beta (#146). Changing the text below means
// bumping TERMS_VERSION and TERMS_UPDATED, and a migration replacing private.terms_version() (ADR 0032).
export const metadata: Metadata = { title: "Terms and privacy · Mixdown" };

const CONTACT = "privacy@mixdown.audio";

const updated = termsUpdatedLabel();

function Section({ n, title, children }: { n: string; title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="text-base font-semibold">
        <span className="mr-2.5 font-mono text-sm font-medium text-subtle">{n}</span>
        {title}
      </h3>
      <div className="flex flex-col gap-2 text-muted">{children}</div>
    </div>
  );
}

function Part({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="flex scroll-mt-6 flex-col gap-5" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} className="text-heading font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

const Mono = ({ children }: { children: React.ReactNode }) => <span className="font-mono text-foreground">{children}</span>;

const STORED: [who: string, what: string][] = [
  [
    "Engineers",
    "Email address, display name and studio name; projects, mixes and file details (name, size, loudness, SHA-256 fingerprint); comments; the client names you note on projects (never shown to clients).",
  ],
  [
    "Anyone with a review link",
    "An anonymous session (no email or password); the name you type when you comment or submit a review; your comments, notes and approvals, with the time and version; when you told the studio you've paid for released files. If you ask for emails about new versions and files, the address you give and when you gave it. For each link, when it was first and last opened: not who opened it, or how often. For each mix version you play, how long you listened in all, and when you first and last did: not which parts.",
  ],
  [
    "Clients who make an account",
    "Everything above, and your email address, when you confirmed it and when you last signed in. An account is optional, and there's no password.",
  ],
  ["Your browser", "Sign-in cookies, an unsent review draft, the address you're waiting for a code at and whether you asked for emails there, the projects where you closed the offer of an account, your loudness-match setting and your theme (dark, light or your device's). No ad or analytics trackers."],
  ["Logs", "Our providers keep standard request logs (IP address, browser, time) for a limited time, for security and fixing problems."],
];

export default function TermsPage() {
  return (
    <main className="mx-auto flex w-full max-w-shell flex-col gap-7 px-4 py-10 sm:px-6">
      {/* The theme switch (#242 A) beside the mark, as in every header. */}
      <div className="flex items-center justify-between gap-4 print:hidden">
        <Wordmark href="/" />
        <ThemeSwitch />
      </div>
      {/* The one-column layout (#702): the 960 px column from the mark, text at a reading measure as on /help/stats. */}
      <div className="flex max-w-[680px] flex-col gap-7">
        <header className="flex flex-col gap-1.5">
          <h1 className="text-title font-semibold">Terms and privacy</h1>
          <p className="flex flex-wrap items-center gap-2 text-sm text-subtle">
            <Tag tone="accent">Beta</Tag>
            <span className="font-mono">Version {TERMS_VERSION}</span>
            <span aria-hidden="true" className="hidden sm:inline">·</span>
            <span>Last updated {updated}</span>
          </p>
        </header>

        <p className="rounded-card border border-line bg-surface px-4 py-3.5 text-sm text-muted">
          <strong className="font-semibold text-foreground">The short version.</strong> {TERMS_SHORT}
        </p>

        <nav aria-label="On this page" className="flex gap-4 border-b border-line pb-3 text-sm">
          <a href="#terms" className="text-muted hover:text-foreground">Terms</a>
          <a href="#privacy" className="text-muted hover:text-foreground">Privacy</a>
          <a href="#contact" className="text-muted hover:text-foreground">Contact</a>
        </nav>

        <Part id="terms" title="Terms">
          <p className="text-muted">
            These terms cover using Mixdown while it is in beta. Mixdown is run by Ryan Gildea Productions, LLC
            (&ldquo;we&rdquo;). By using Mixdown, or opening a review link, you agree to them.
          </p>
          <Section n="01" title="It's a beta">
            <p>
              Mixdown is free and still being built. Features may change, break or be removed, and there&apos;s no promise
              it will be available at any given time. Keep your own copies of every mix: don&apos;t use Mixdown as your only
              backup. The beta may change or end at any time.
            </p>
          </Section>
          <Section n="02" title="Your audio stays yours">
            <p>
              You own what you upload and write: mixes, comments, notes and reviews. You give Mixdown permission only to
              store, process and play them so the people you share them with can review them. Mixdown doesn&apos;t sell,
              publish or train AI models on your audio.
            </p>
          </Section>
          <Section n="03" title="Upload only what you may share">
            <p>
              Only upload audio you own or have permission to share. Don&apos;t upload anything unlawful, and don&apos;t try
              to break, overload or get around Mixdown&apos;s access controls.
            </p>
          </Section>
          <Section n="04" title="Review links are open to anyone who has them">
            <p>
              Anyone with a project&apos;s review link can listen to its mixes, read and leave comments, and submit a
              review. Mixdown doesn&apos;t check who they are. Share a link only with people who should hear the mixes, and
              revoke it when they shouldn&apos;t.
            </p>
          </Section>
          <Section n="05" title="Approvals are a record, not a contract">
            <p>
              A submitted review records what someone with the link said about a specific version, and when. Payment,
              delivery and anything else agreed between an engineer and a client stays between them.
            </p>
          </Section>
          <Section n="06" title="Access can be removed">
            <p>
              Mixdown may suspend or remove an account or a link that breaks these terms or puts the service or other
              people at risk. Engineers can revoke their own links at any time.
            </p>
          </Section>
          <Section n="07" title="Limits of liability">
            <p>
              Mixdown is provided as it is, without warranties. As far as the law allows, Mixdown isn&apos;t liable for
              lost files or data, lost work, or indirect losses. Nothing here limits liability that the law doesn&apos;t
              allow to be limited.
            </p>
          </Section>
          <Section n="08" title="Changes">
            <p>These terms may change. When they do, the version and date at the top change with them.</p>
          </Section>
        </Part>

        <Part id="privacy" title="Privacy">
          <Section n="01" title="What we store">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr>
                  <th scope="col" className="pb-2 pr-3 text-left text-xs font-medium text-subtle">Who</th>
                  <th scope="col" className="pb-2 text-left text-xs font-medium text-subtle">What</th>
                </tr>
              </thead>
              <tbody>
                {STORED.map(([who, what]) => (
                  <tr key={who} className="border-t border-line align-top">
                    <th scope="row" className="py-2 pr-3 text-left font-medium text-foreground sm:whitespace-nowrap">
                      {who}
                    </th>
                    <td className="py-2">{what}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>
          <Section n="02" title="Who can see it">
            <p>
              An engineer and their studio see everything on their projects. Anyone with a project&apos;s review link sees
              its mixes, comments and reviews, including the names people typed. An address you give for emails about new versions and files
              is seen only by you and the studio. The address on your account is seen only by you: the studio isn&apos;t shown it. When a review link was opened, and what was played, is seen only by the studio.
            </p>
          </Section>
          <Section n="03" title="What it's used for">
            <p>
              Only to run Mixdown: playing mixes, showing comments and reviews, sending the emails you&apos;d expect
              (sign-in links and codes, a client commented or said they&apos;ve paid, a new version or your files being ready, when you asked to hear about them), and fixing problems. Never for ads, and never sold.
            </p>
          </Section>
          <Section n="04" title="Who processes it">
            <ul className="flex list-disc flex-col gap-1 pl-5">
              <li><strong className="font-semibold text-foreground">Supabase</strong>: database and sign-in</li>
              <li>
                <strong className="font-semibold text-foreground">Cloudflare</strong>: audio storage (R2), and a check that
                you&apos;re not a bot (Turnstile)
              </li>
              <li><strong className="font-semibold text-foreground">Vercel</strong>: hosting</li>
              <li><strong className="font-semibold text-foreground">Resend</strong>: email</li>
              <li><strong className="font-semibold text-foreground">Sentry</strong>: error reports</li>
            </ul>
            <p>
              Turnstile runs when you first press Listen on a review link, or ask for a sign-in link or code. Cloudflare sees your IP
              address and details of your browser, and also uses them to get better at spotting bots:{" "}
              <a href="https://www.cloudflare.com/turnstile-privacy-policy/" className="underline hover:text-foreground">
                Cloudflare&apos;s Turnstile privacy notice
              </a>
              .
            </p>
            <p>These providers may store data outside your country.</p>
          </Section>
          <Section n="05" title="Deleting your data">
            <p>
              Engineers can delete tracks and projects themselves. A client can delete their account from the menu under their
              name: their address, their access to projects and the record of what they played go at once, and their
              comments and reviews stay under the name they gave. To delete an engineer&apos;s account, or anything you left
              through a review link, email <Mono>{CONTACT}</Mono>. An address for client emails is removed when you turn it off on the
              review link or unsubscribe from an email, when the studio removes it or revokes the link, or when the project is
              deleted. While a link is expired, its addresses are kept but get no email. When a link was opened is kept until its
              project is deleted, and what you played until that version is. Copies in provider backups expire on
              their own schedule.
            </p>
          </Section>
        </Part>

        <Part id="contact" title="Contact">
          <p className="text-muted">
            Questions, or a request about your data: <Mono>{CONTACT}</Mono>.
          </p>
        </Part>

        <p className="border-t border-line pt-3.5 text-sm text-subtle">
          This is a plain-language beta draft, not the final terms. Full Terms of Service and a privacy policy replace it
          before Mixdown opens to the public.
        </p>
      </div>
    </main>
  );
}
