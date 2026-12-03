// Test users, one pair per Playwright worker, so tests can run in parallel (#163).
// Each worker signs in as its own users: Supabase allows one email per user per second, and a
// worker's tracks, share links and profile changes stay out of the other workers' way.
// TEST_PARALLEL_INDEX is set by Playwright in each worker (0 .. workers-1) and is stable for that slot.
// Global setup creates the users (`e2e/global-setup.ts`).
export const workerUsers = (i: number | string) => ({
  DEV: `dev-w${i}@example.test`,
  DEV2: `dev2-w${i}@example.test`, // a different workspace
});

const { DEV, DEV2 } = workerUsers(process.env.TEST_PARALLEL_INDEX ?? "0");
export { DEV, DEV2 };
