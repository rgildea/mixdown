// Counts a sprint for its review (#709), so no one counts by hand: the milestone's closed issues by type and shape
// label, the PRs merged during the sprint, what is still open in it, and the three "needs" triage filters. Prints
// Markdown ready to paste into the sprint summary.
//
//   node .claude/skills/sprint-review/sprint-counts.mts "Sprint 15"     (a milestone's title or number)
//
// REST only (`gh api`): cloud sessions can't use GraphQL. The repo is the checkout's `origin`.
// The sprint runs from the close of the milestone closed last before it (its review) to this one's close, or now
// while it's open, so each PR counts in one sprint. With no earlier closed milestone it stops instead of guessing.
import { execFileSync } from "node:child_process";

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
const to = milestone.closed_at ?? new Date().toISOString();
// The previous sprint is the milestone closed last before this one closed (or before now, while it's open).
const previous = milestones
  .filter((m) => m !== milestone && m.closed_at && m.closed_at < to)
  .sort((a, b) => b.closed_at!.localeCompare(a.closed_at!))[0];
if (!previous) throw new Error(`no milestone closed before ${milestone.title}, so its start is unknown`);
const from = previous.closed_at!;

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
];
console.log(out.join("\n"));
