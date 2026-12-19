// Plain-text finding references for the Claude review comment (#801). The review model sometimes names its own
// findings "#1", "#2" ("Previous #1 [low] ... fixed"), and GitHub links those to issues #1 and #2. These rules turn a
// reference to a finding into plain text ("Previous finding 1 [low]") and leave real issue and PR references alone.
// The review workflow's post job runs the base branch's copy before it renders the comment.

/** A finding's number after one of these words is a finding reference: "finding #2", "Previous #1", "low #3". */
const LEAD = /\b(findings?|previous|earlier|prior|high|medium|low)(\s+)#(\d+)\b((?:\s*(?:,|and|or|&)\s*#\d+\b)*)/gi;
/** A number with a severity tag right after it: "#1 [low]", "#2 (medium)". */
const TAGGED = /(^|[^\w&/])#(\d+)(?=\s*[[(](?:high|medium|low)[\])])/gi;

/** Rewrites the finding references in one piece of review text to plain text. */
export function plainFindingRefs(text: string): string {
  return text
    .replace(LEAD, (_m, word: string, space: string, first: string, more: string) => {
      const many = more.length > 0;
      const noun = /^findings?$/i.test(word) ? "" : many ? "findings " : "finding ";
      return `${word}${space}${noun}${first}${more.replace(/#(\d+)/g, "$1")}`;
    })
    .replace(TAGGED, (_m, before: string, n: string) => `${before}finding ${n}`);
}

/** The review's structured result, as the workflow's JSON schema returns it. */
export type ReviewResult = {
  summary: string;
  findings: { title: string; detail: string; fix: string; [key: string]: unknown }[];
  resolved: string[];
  checked: string[];
  not_checked: string[];
};

/** The result with every free-text field rewritten by `plainFindingRefs`. */
export function plainResult(r: ReviewResult): ReviewResult {
  const p = plainFindingRefs;
  return {
    ...r,
    summary: p(r.summary),
    findings: r.findings.map((f) => ({ ...f, title: p(f.title), detail: p(f.detail), fix: p(f.fix) })),
    resolved: r.resolved.map(p),
    checked: r.checked.map(p),
    not_checked: r.not_checked.map(p),
  };
}
