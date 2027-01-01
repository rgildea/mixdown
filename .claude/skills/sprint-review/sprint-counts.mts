// Counts a sprint for its review (#709), so no one counts by hand: the milestone's closed issues by type and shape
// label, the PRs merged during the sprint, what is still open in it, and the three "needs" triage filters. Then
// how long CI took and how often it failed, against the three sprints before, and each flaky test by name (#841).
// Prints Markdown ready to paste into the sprint summary.
//
//   node .claude/skills/sprint-review/sprint-counts.mts "Sprint 15"     (a milestone's title or number)
//
// REST only (`gh api`): cloud sessions can't use GraphQL. The repo is the checkout's `origin`.
// The sprint runs from the close of the milestone closed last before it (its review) to this one's close, or now
// while it's open, so each PR counts in one sprint. With no earlier closed milestone it stops instead of guessing.
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";

type Label = { name: string };
type Issue = {
  number: number;
  title: string;
  state: string;
  state_reason: string | null;
  labels: Label[];
  pull_request?: unknown;
};
type Milestone = {
  number: number;
  title: string;
  state: string;
  created_at: string;
  closed_at: string | null;
  due_on: string | null;
};
type Job = {
  id: number;
  name: string;
  head_sha: string;
  run_attempt: number;
  conclusion: string | null;
  started_at: string;
  completed_at: string | null;
  steps: { name: string; conclusion: string | null }[];
};
type Run = { id: number; event: string; run_attempt: number; conclusion: string | null; html_url: string };
type Annotation = { title: string | null; message: string };
type Sprint = { title: string; from: string; to: string };
type Pull = { number: number; title: string; merged_at: string | null; updated_at: string };

const repo = /github\.com[:/]([^/]+\/[^/]+?)(\.git)?$/.exec(
  execFileSync("git", ["remote", "get-url", "origin"], { encoding: "utf8" }).trim(),
)?.[1];
if (!repo) throw new Error("origin is not a GitHub remote");

const api = <T,>(path: string): T =>
  JSON.parse(execFileSync("gh", ["api", `repos/${repo}/${path}`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));

/** Every page of a list endpoint (`--paginate` can stop after the first page). */
function all<T>(path: string, stop?: (page: T[]) => boolean): T[] {
  const out: T[] = [];
  for (let page = 1; ; page++) {
    const items = api<T[]>(`${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`);
    out.push(...items);
    if (items.length < 100 || stop?.(items)) return out;
  }
}

const arg = process.argv[2];
if (!arg) throw new Error('usage: sprint-counts.mts <milestone title or number>, e.g. "Sprint 15"');
const milestones = all<Milestone>("milestones?state=all");
const milestone = milestones.find((m) => m.title === arg || String(m.number) === arg);
if (!milestone) throw new Error(`no milestone titled or numbered ${arg}`);
/** The sprint a milestone covers, and the milestone closed last before it, which is where it starts. */
function sprintOf(m: Milestone): { sprint: Sprint; previous: Milestone } | undefined {
  const to = m.closed_at ?? new Date().toISOString();
  const previous = milestones
    .filter((other) => other !== m && other.closed_at && other.closed_at < to)
    .sort((a, b) => b.closed_at!.localeCompare(a.closed_at!))[0];
  return previous && { sprint: { title: m.title, from: previous.closed_at!, to }, previous };
}
const reviewed = sprintOf(milestone);
if (!reviewed) throw new Error(`no milestone closed before ${milestone.title}, so its start is unknown`);
const { from, to } = reviewed.sprint;

const has = (i: Issue, name: string) => i.labels.some((l) => l.name === name);
const names = (i: Issue) => i.labels.map((l) => l.name);
const refs = (list: { number: number }[]) => list.map((i) => `#${i.number}`).join(", ");

const inMilestone = all<Issue>(`issues?milestone=${milestone.number}&state=all`).filter(
  (i) => !i.pull_request && !has(i, "epic"),
);
const closed = inMilestone.filter((i) => i.state === "closed");
const done = closed.filter((i) => i.state_reason !== "not_planned");
const notPlanned = closed.filter((i) => i.state_reason === "not_planned");
const open = inMilestone.filter((i) => i.state === "open");

function tally(issues: Issue[], keys: string[]): string {
  return keys.map((k) => `${k} ${issues.filter((i) => has(i, k)).length}`).join(", ");
}
const TYPES = ["type:feature", "type:bug", "type:chore", "type:docs", "type:spike"];
const SHAPES = ["ryan:adr", "ryan:design", "ryan:checks", "radius:migration", "radius:wide", "unplanned"];
const HEAVY = ["type:spike", "ryan:adr", "ryan:design"];
const untyped = closed.filter((i) => !TYPES.some((t) => has(i, t)));
const heavy = closed.filter((i) => HEAVY.some((h) => has(i, h)));

// A merged PR was last updated at or after its merge, so the newest-updated pages are enough.
const pulls = all<Pull>("pulls?state=closed&sort=updated&direction=desc", (page) =>
  page.some((p) => p.updated_at < from),
)
  .filter((p) => p.merged_at && p.merged_at >= from && p.merged_at <= to)
  .sort((a, b) => a.number - b.number);

// The triage filters of docs/plan.md, over every open issue.
const openIssues = all<Issue>("issues?state=open").filter((i) => !i.pull_request);
const filters: [string, Issue[]][] = [
  ["Needs type", openIssues.filter((i) => !has(i, "epic") && !TYPES.some((t) => has(i, t)))],
  ["Needs priority", openIssues.filter((i) => !has(i, "epic") && !["p1", "p2", "p3"].some((p) => has(i, p)))],
  [
    "Bugs without a severity",
    openIssues.filter((i) => has(i, "type:bug") && !["sev:high", "sev:medium", "sev:low"].some((s) => has(i, s))),
  ],
];

// CI times (#841). One attempt of a CI run counts when it ran all of E2E and wasn't cancelled. Its time is what a PR
// waits: from its first job's start to its last job's end. Up to Sprint 18 that was one job; since #766 E2E runs in two
// parallel jobs between two short ones. A re-run of only one part isn't a full run, so it isn't in the table, but a test
// that flaked in it is still listed. #916 added a job that runs some of the tests in WebKit. Since #914 a third job repeats a PR's new and changed tests. It shares the parts'
// steps but skips "E2E", so it's left out by name; any other new job with that step stops the script.
const SLOW_MIN = 10;
const E2E_JOBS = ["Checks, build, pgTAP and E2E", "Checks, pgTAP and E2E part 1", "E2E part 2", "E2E in WebKit"];
const OTHER_JOBS = ["Full-size preview encodes", "Repeat new and changed E2E tests", "Comment on flaky E2E tests"];
type Attempt = { full: boolean; green: boolean; minutes: number; flaky: string[]; url: string };

const execGh = promisify(execFile);
const apiAsync = async <T,>(path: string): Promise<T> =>
  JSON.parse((await execGh("gh", ["api", `repos/${repo}/${path}`], { maxBuffer: 64 * 1024 * 1024 })).stdout);

/** `fn` over every item, 16 at a time (GitHub limits concurrent requests). */
async function inParallel<T, R>(items: T[], fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: 16 }, worker));
  return out;
}

/** "file: title" of each flaky test in a job, from the summary Playwright's `github` reporter leaves on the run. */
async function flakyTests(job: Job): Promise<string[]> {
  const notes = await apiAsync<Annotation[]>(`check-runs/${job.id}/annotations?per_page=100`);
  const found = notes.flatMap((n) => {
    const list = /^ *\d+ flaky\n((?: {4}.*(?:\n|$))+)/m.exec(n.message)?.[1] ?? "";
    return [...list.matchAll(/^ {4}\[[^\]]+\] › (.+?):\d+:\d+ › (.+?) *$/gm)].map(([, file, title]) => `${file}: ${title}`);
  });
  if (!found.length && notes.some((n) => n.title === "Flaky E2E"))
    throw new Error(`job ${job.id} has a "Flaky E2E" warning, but no flaky test could be read from its annotations`);
  return found;
}

async function attemptsOf(run: Run): Promise<Attempt[]> {
  const { jobs } = await apiAsync<{ jobs: Job[] }>(`actions/runs/${run.id}/jobs?filter=all&per_page=100`);
  const out: Attempt[] = [];
  const seen = new Set<string>();
  for (let attempt = 1; attempt <= run.run_attempt; attempt++) {
    const listed = jobs.filter((j) => j.run_attempt === attempt && !OTHER_JOBS.includes(j.name));
    const unknown = listed.find((j) => j.steps.some((s) => s.name === "E2E") && !E2E_JOBS.includes(j.name));
    if (unknown) throw new Error(`${run.html_url}: "${unknown.name}" has an E2E step; add it to E2E_JOBS or OTHER_JOBS`);
    // A re-run lists the jobs it didn't run again too, with their first start time.
    const key = (j: Job) => `${j.name} ${j.head_sha} ${j.started_at}`;
    const fresh = listed.filter((j) => !seen.has(key(j)));
    fresh.forEach((j) => seen.add(key(j)));

    const ranE2E = (j: Job) =>
      j.steps.some((s) => s.name === "E2E" && (s.conclusion === "success" || s.conclusion === "failure"));
    const tested = fresh.filter(ranE2E);
    if (!tested.length || fresh.some((j) => !j.completed_at || j.conclusion === "cancelled")) continue;
    out.push({
      full: listed.filter((j) => j.steps.some((s) => s.name === "E2E")).every((j) => tested.includes(j)),
      green: fresh.every((j) => j.conclusion === "success"),
      minutes:
        (Math.max(...fresh.map((j) => Date.parse(j.completed_at!))) -
          Math.min(...fresh.map((j) => Date.parse(j.started_at)))) /
        60_000,
      flaky: (await Promise.all(tested.map(flakyTests))).flat(),
      url: `${run.html_url}/attempts/${attempt}`,
    });
  }
  return out;
}

async function ciOf(sprint: Sprint) {
  const runs: Run[] = [];
  for (let page = 1; ; page++) {
    const { total_count, workflow_runs } = await apiAsync<{ total_count: number; workflow_runs: Run[] }>(
      `actions/workflows/ci.yml/runs?created=${sprint.from}..${sprint.to}&per_page=100&page=${page}`,
    );
    if (total_count > 1000) throw new Error(`${sprint.title} has ${total_count} CI runs; GitHub lists only 1,000`);
    runs.push(...workflow_runs);
    if (workflow_runs.length < 100) break;
  }
  // Manual runs are experiments: a branch can cut ci.yml down to one test (#798), or repeat a run to time it (#766).
  // Drafts are skipped, and a cancelled run's only attempt was replaced by a newer push.
  const finished = runs.filter(
    (r) =>
      r.event !== "workflow_dispatch" &&
      (r.run_attempt > 1 || !["skipped", "cancelled"].includes(r.conclusion ?? "")),
  );
  const attempts = (await inParallel(finished, attemptsOf)).flat();
  const full = attempts.filter((a) => a.full);
  const green = full.filter((a) => a.green);
  const times = green.map((a) => a.minutes).sort((a, b) => a - b);
  const middle = times.length / 2;
  const median = times.length ? (times[Math.floor(middle)] + times[Math.ceil(middle) - 1]) / 2 : undefined;
  const cells = [
    sprint.title,
    median === undefined ? "no green runs" : `${median.toFixed(1)} min`,
    `${times.filter((t) => t > SLOW_MIN).length} of ${green.length}`,
    `${full.length - green.length} of ${full.length}`,
    `${green.filter((a) => a.flaky.length).length} of ${green.length}`,
  ];
  return { attempts, median, row: `  | ${cells.join(" | ")} |` };
}

// Oldest first, the reviewed sprint last.
const sprints = [reviewed.sprint];
for (let earlier = sprintOf(reviewed.previous); earlier && sprints.length < 4; earlier = sprintOf(earlier.previous))
  sprints.unshift(earlier.sprint);
const ci = [];
for (const sprint of sprints) ci.push(await ciOf(sprint));
const { attempts, median } = ci[ci.length - 1];

const flaked = new Map<string, string[]>();
for (const a of attempts) for (const test of new Set(a.flaky)) flaked.set(test, [...(flaked.get(test) ?? []), a.url]);

const day = (iso: string) => iso.slice(0, 10);
const line = (i: Issue) => `  - #${i.number} ${i.title} (${names(i).join(", ") || "no labels"})`;
const out = [
  `## ${milestone.title}: counts (${day(from)} to ${day(to)}${milestone.state === "open" ? ", still open" : ""})`,
  `- **Closed:** ${closed.length} issues (epics left out): ${done.length} done, ${notPlanned.length} not planned${
    notPlanned.length ? ` (${refs(notPlanned)})` : ""
  }.`,
  `  - By type: ${tally(closed, TYPES)}${untyped.length ? `; no type: ${refs(untyped)}` : ""}.`,
  `  - By shape: ${tally(closed, SHAPES)}.`,
  `  - Heavy work for the lead (${HEAVY.join(", ")}): ${heavy.length}${heavy.length ? ` (${refs(heavy)})` : ""}.`,
  `- **PRs merged:** ${pulls.length}${
    pulls.length ? ` (#${pulls[0].number}-#${pulls[pulls.length - 1].number}): ${refs(pulls)}` : ""
  }.`,
  `- **Still open in the milestone${milestone.state === "open" ? "" : " (slipped)"}:** ${open.length || "none"}`,
  ...open.map(line),
  ...filters.flatMap(([name, list]) => [`- **${name}:** ${list.length || "empty"}`, ...list.map(line)]),
  `- **CI:** PR and main runs with all of E2E, by sprint.`,
  "",
  `  | Sprint | Median green run | Green runs over ${SLOW_MIN} min | Failed runs | Green runs that needed a flaky retry |`,
  "  |---|---|---|---|---|",
  ...ci.map((c) => c.row),
  "",
  ...(median !== undefined && median > SLOW_MIN
    ? [`- **CI is slow:** ${milestone.title}'s median is over ${SLOW_MIN} minutes. This review must pick a fix.`]
    : []),
  `- **Flaky tests** (failed, then passed on retry; red runs included): ${flaked.size || "none"}`,
  ...[...flaked]
    .sort(([, a], [, b]) => b.length - a.length)
    .map(([test, urls]) => `  - ${test}: ${urls.length} run${urls.length > 1 ? "s" : ""} ([one](${urls[0]}))`),
];
console.log(out.join("\n"));
