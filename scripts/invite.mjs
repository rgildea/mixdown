// Invite someone to Mixdown: allowlists the email AND creates the account in one step (ADR 0004),
// so there is never an invited-but-unregistered email that someone else could claim first.
//
//   npm run invite -- a@b.com             # local stack
//   npm run invite -- --remote a@b.com    # hosted; needs SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY
//                                         # in the environment, e.g. via 1Password:
//   op run --env-file=.env.invite -- npm run invite -- --remote a@b.com
//
// Then it emails the person their first sign-in link, in the invite's words (#733): the Magic Link template
// (supabase/templates/magic_link.html) shows them while the account's `invite` flag is set, which is only for that
// one send. The account is made confirmed first, so `/signup` can never claim it (ADR 0004). Running it again re-sends
// until the person first signs in; after that it sends nothing and says so.
import { adminHeaders, ensureUser, localSupabase } from "./dev-seed-users.mjs";

const args = process.argv.slice(2);
const remote = args.includes("--remote");
const emails = args.filter((a) => a !== "--remote");
if (emails.length === 0) {
  console.error("Usage: npm run invite -- [--remote] someone@example.com [...]");
  process.exit(1);
}

let target;
if (remote) {
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    console.error("--remote needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment.");
    process.exit(1);
  }
  target = { url: url.replace(/\/$/, ""), serviceKey };
} else {
  target = localSupabase();
}

/** The account for `email`, which `ensureUser` has just made sure exists. */
async function findUser({ url, serviceKey }, email) {
  const res = await fetch(`${url}/auth/v1/admin/users?filter=${encodeURIComponent(email)}`, { headers: adminHeaders(serviceKey) });
  if (!res.ok) throw new Error(`Looking up ${email} failed: ${res.status} ${await res.text()}`);
  const user = (await res.json()).users.find((u) => u.email === email);
  if (!user) throw new Error(`No account for ${email} after creating it`);
  return user;
}

async function setInviteFlag({ url, serviceKey }, id, invite) {
  const res = await fetch(`${url}/auth/v1/admin/users/${id}`, {
    method: "PUT",
    headers: adminHeaders(serviceKey),
    body: JSON.stringify({ user_metadata: { invite } }),
  });
  if (!res.ok) throw new Error(`Setting the invite flag for ${id} failed: ${res.status} ${await res.text()}`);
}

/** Allowlists and creates the account (ADR 0004's one step), then emails the first sign-in link as the invite. */
async function invite(target, email) {
  const made = await ensureUser(target, email);
  const user = await findUser(target, email);
  if (user.last_sign_in_at) {
    if (user.user_metadata?.invite) await setInviteFlag(target, user.id, null); // left over from a run that failed
    return "has signed in before, so no email was sent; they can get a link at /login";
  }
  await setInviteFlag(target, user.id, true);
  try {
    // The same request the login form makes; the link goes to the Site URL (/auth/callback).
    const res = await fetch(`${target.url}/auth/v1/otp`, {
      method: "POST",
      headers: adminHeaders(target.serviceKey),
      body: JSON.stringify({ email, create_user: false }),
    });
    if (!res.ok) throw new Error(`the account ${made === "created" ? "was created" : "already existed"}, but the email failed: ${res.status} ${await res.text()}`);
  } finally {
    await setInviteFlag(target, user.id, null);
  }
  return made === "created" ? "invite email sent" : "invite email sent again";
}

try {
  for (const email of emails) {
    console.log(`${email}: ${await invite(target, email.trim().toLowerCase())} (${remote ? "hosted" : "local"})`);
  }
} catch (e) {
  console.error(`Invite failed: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
}
