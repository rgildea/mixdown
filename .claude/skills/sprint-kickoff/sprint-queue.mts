// Prints a sprint's story queue for its kickoff (#709): the sprint epic's sub-issues in their order, each open one
// flagged where it falls short of the Definition of Ready (no type, no priority, no shape label, a gate label, `ready`
// beside a gate label, a missing or empty What, Out of scope or Done when, an empty Done when box, not `ready`), the
// next story an agent would take, and any milestone issue missing from the order. Bugs and spikes have their
// own shapes, so only stories from the Feature / task template get the body checks (#818).
//
//   node .claude/skills/sprint-kickoff/sprint-queue.mts "Sprint 16"     (a milestone's title or number)
//
// REST only (`gh api`): cloud sessions can't use GraphQL. The repo is the checkout's `origin`. The sprint epic is the
// milestone's issue labelled `epic`; its sub-issues hold the story order (docs/plan.md, kickoff step 4).
import { execFileSync } from "node:child_process";

type Label = { name: string };
type Issue = {
  number: number;
  title: string;
  state: string;
  labels: Label[];
  body: string | null;
  pull_request?: unknown;
};
type Milestone = { number: number; title: string; due_on: string | null };

const repo = /github\.com[:/]([^/]+\/[^/]+?)(\.git)?$/.exec(
  execFileSync("git", ["remote", "get-url", "origin"], { encoding: "utf8" }).trim(),
)?.[1];
if (!repo) throw new Error("origin is not a GitHub remote");

const api = <T,>(path: string): T =>
  JSON.parse(execFileSync("gh", ["api", `repos/${repo}/${path}`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));

/** Every page of a list endpoint (`--paginate` can stop after the first page). */
function all<T>(path: string): T[] {
  const out: T[] = [];
  for (let page = 1; ; page++) {
    const items = api<T[]>(`${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`);
    out.push(...items);
    if (items.length < 100) return out;
  }
}

const arg = process.argv[2];
if (!arg) throw new Error('usage: sprint-queue.mts <milestone title or number>, e.g. "Sprint 16"');
const milestone = all<Milestone>("milestones?state=all").find((m) => m.title === arg || String(m.number) === arg);
if (!milestone) throw new Error(`no milestone titled or numbered ${arg}`);

const inMilestone = all<Issue>(`issues?milestone=${milestone.number}&state=all`).filter((i) => !i.pull_request);
const has = (i: Issue, name: string) => i.labels.some((l) => l.name === name);
const epics = inMilestone.filter((i) => has(i, "epic"));
if (epics.length !== 1)
  throw new Error(`${milestone.title} has ${epics.length} issues labelled epic (${epics.map((e) => `#${e.number}`)})`);
const epic = epics[0];
const queue = all<Issue>(`issues/${epic.number}/sub_issues`);

const TYPES = ["type:feature", "type:bug", "type:chore", "type:docs", "type:spike"];
const SHAPES = ["type:spike", "ryan:adr", "ryan:design", "ryan:checks", "radius:migration", "radius:wide", "unplanned"];
const HEAVY = ["type:spike", "ryan:adr", "ryan:design"];
const GATES = ["needs-design", "needs-adr", "blocked"];

/** A `## <name>` section of the issue template, without its template comments; "" when missing or empty. */
function section(i: Issue, name: string): string {
  const text = new RegExp(`^## ${name}[ \\t]*$([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, "m").exec(i.body ?? "")?.[1] ?? "";
  return text.replace(/<!--[\s\S]*?-->/g, "").trim();
}

function flags(i: Issue): string[] {
  const f: string[] = [];
  if (!TYPES.some((t) => has(i, t))) f.push("no type");
  if (!["p1", "p2", "p3"].some((p) => has(i, p))) f.push("no priority");
  if (!SHAPES.some((s) => has(i, s))) f.push("no shape label");
  for (const gate of GATES)
    if (has(i, gate)) f.push(has(i, "ready") ? `ready but ${gate}` : gate);
  if (!has(i, "type:bug") && !has(i, "type:spike")) {
    for (const name of ["What", "Out of scope", "Done when"]) if (!section(i, name)) f.push(`no ${name}`);
    if (/^- \[ \][ \t]*$/m.test(section(i, "Done when"))) f.push("empty Done when box");
  }
  if (has(i, "watching")) f.push("watching (skipped)");
  else if (!has(i, "ready")) f.push("not ready");
  return f;
}

const open = queue.filter((i) => i.state === "open");
const next = open.find((i) => has(i, "ready") && !has(i, "watching") && !GATES.some((g) => has(i, g)));
const heavy = open.filter((i) => HEAVY.some((h) => has(i, h)));
const ordered = new Set(queue.map((i) => i.number));
const outside = inMilestone.filter((i) => i !== epic && i.state === "open" && !ordered.has(i.number));

const out = [
  `## ${milestone.title} queue (epic #${epic.number}${milestone.due_on ? `, due ${milestone.due_on.slice(0, 10)}` : ""})`,
  ...queue.map((i, n) => {
    const labels = i.labels.map((l) => l.name).join(", ") || "no labels";
    if (i.state === "closed") return `${n + 1}. #${i.number} ${i.title}: done`;
    const f = flags(i);
    return `${n + 1}. #${i.number} ${i.title} (${labels})${f.length ? `: **${f.join(", ")}**` : ""}`;
  }),
  "",
  `- **Next story:** ${next ? `#${next.number} ${next.title}` : "none ready: ask the lead"}`,
  `- **Heavy items still open** (${HEAVY.join(", ")}): ${heavy.length ? heavy.map((i) => `#${i.number}`).join(", ") : "none"}`,
  `- **In the milestone but not in the order:** ${outside.length || "none"}`,
  ...outside.map((i) => `  - #${i.number} ${i.title} (${i.labels.map((l) => l.name).join(", ") || "no labels"})`),
];
console.log(out.join("\n"));
