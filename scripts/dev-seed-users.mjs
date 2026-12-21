// Creates the dev users in the LOCAL Supabase stack. Refuses to run against anything else.
// Invite-only is enforced by the database (ADR 0004): an email must be on the invite list before an
// account can exist, so each user is invited (service-role RPC) and then created (admin API).
// Extra users: `npm run db:users -- someone@example.test other@example.test`
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

// The current beta Terms version, read from the app's source (a .mjs script can't import its TypeScript cleanly).
const TERMS_VERSION = readFileSync(new URL("../apps/web/src/lib/terms.ts", import.meta.url), "utf8").match(
  /export const TERMS_VERSION = "([^"]+)"/,
)?.[1];
if (!TERMS_VERSION) throw new Error("TERMS_VERSION not found in apps/web/src/lib/terms.ts");

export const DEV_USERS = ["dev@example.test", "dev2@example.test"];

export function localSupabase() {
  let status;
  try {
    status = JSON.parse(
      execFileSync("npx", ["supabase", "status", "-o", "json"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }),
    );
  } catch {
    console.error("Local Supabase isn't running. Start it with `npm run db:start`.");
    process.exit(1);
  }
  const url = status.API_URL;
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url)) {
    throw new Error(`Refusing to seed non-local Supabase at ${url}`);
  }
  return { url, serviceKey: status.SERVICE_ROLE_KEY, anonKey: status.ANON_KEY };
}

/**
 * Headers for admin calls. Two key formats exist:
 * - legacy JWT keys (`eyJ…`): sent as `apikey` AND `Authorization: Bearer`, and must have role service_role;
 * - new secret keys (`sb_secret_…`): sent ONLY as `apikey` (Supabase reserves Authorization for user JWTs).
 */
export function adminHeaders(serviceKey) {
  if (serviceKey.startsWith("eyJ")) {
    let role;
    try {
      role = JSON.parse(Buffer.from(serviceKey.split(".")[1], "base64url").toString()).role;
    } catch {
      role = "unreadable";
    }
    if (role !== "service_role") {
      throw new Error(`That key has role "${role}", not "service_role". Use the service_role (secret) key.`);
    }
    return { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "content-type": "application/json" };
  }
  if (serviceKey.startsWith("sb_secret_")) return { apikey: serviceKey, "content-type": "application/json" };
  if (serviceKey.startsWith("sb_publishable_")) {
    throw new Error("That's the publishable (public) key. Use the secret key (sb_secret_…) or service_role.");
  }
  throw new Error("Unrecognised key format. Expected a service_role JWT (eyJ…) or a secret key (sb_secret_…).");
}

export async function inviteEmail({ url, serviceKey }, email) {
  const res = await fetch(`${url}/rest/v1/rpc/invite_user`, {
    method: "POST",
    headers: adminHeaders(serviceKey),
    body: JSON.stringify({ email }),
  });
  if (!res.ok) throw new Error(`Inviting ${email} failed: ${res.status} ${await res.text()}`);
}

export async function ensureUser({ url, serviceKey }, email) {
  await inviteEmail({ url, serviceKey }, email);
  const res = await fetch(`${url}/auth/v1/admin/users`, {
    method: "POST",
    headers: adminHeaders(serviceKey),
    body: JSON.stringify({ email, email_confirm: true }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok && !(res.status === 422 && /already/i.test(body.msg ?? body.message ?? ""))) {
    throw new Error(`Creating ${email} failed: ${res.status} ${JSON.stringify(body)}`);
  }
  return res.ok ? "created" : "exists";
}

/**
 * Records that a dev user accepted the current beta Terms (ADR 0032, #734), so dev and E2E users go straight to their
 * projects. Service role only: users accept through accept_terms(). A test of the first sign-in step makes its own user.
 */
export async function acceptTermsFor({ url, serviceKey }, email) {
  const users = await fetch(`${url}/auth/v1/admin/users?per_page=1000`, { headers: adminHeaders(serviceKey) });
  if (!users.ok) throw new Error(`Listing users failed: ${users.status} ${await users.text()}`);
  const user = (await users.json()).users.find((u) => u.email === email.toLowerCase());
  if (!user) throw new Error(`No user ${email}`);
  const res = await fetch(`${url}/rest/v1/terms_acceptances?on_conflict=user_id,version`, {
    method: "POST",
    headers: { ...adminHeaders(serviceKey), Prefer: "resolution=ignore-duplicates" },
    body: JSON.stringify({ user_id: user.id, version: TERMS_VERSION }),
  });
  if (!res.ok) throw new Error(`Accepting the Terms for ${email} failed: ${res.status} ${await res.text()}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const sb = localSupabase();
  const emails = [...DEV_USERS, ...process.argv.slice(2)];
  for (const email of emails) {
    const state = await ensureUser(sb, email);
    await acceptTermsFor(sb, email);
    console.log(`${email}: ${state}, beta Terms ${TERMS_VERSION} accepted`);
  }
}
