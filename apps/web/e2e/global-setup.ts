import { execFileSync } from "node:child_process";
import path from "node:path";
import type { FullConfig } from "@playwright/test";
import { workerUsers } from "./users";

export default async function globalSetup(config: FullConfig) {
  const root = path.resolve(__dirname, "../../..");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  if (url && !url.includes("127.0.0.1") && !url.includes("localhost")) {
    throw new Error(`E2E tests must target local Supabase, not ${url}`);
  }
  // One pair of users per worker (e2e/users.ts). The seed script refuses anything but the local stack.
  const emails = Array.from({ length: config.workers }, (_, i) => Object.values(workerUsers(i))).flat();
  try {
    execFileSync("node", ["scripts/dev-seed-users.mjs", ...emails], { cwd: root, stdio: "inherit" });
  } catch (e) {
    throw new Error("Seeding E2E users failed (output above). Is the local stack running? `npm run db:start`", { cause: e });
  }
}
