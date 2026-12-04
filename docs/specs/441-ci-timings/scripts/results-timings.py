"""Per-project wall time, per-file worker time and the slowest tests, from Playwright's JSON results (#499).

Usage: python3 results-timings.py [--github] <results.json> [<results.json> ...]
CI uploads the file on every E2E run as the e2e-results-<attempt> artifact (apps/web/test-results/results.json).
Wall time per project runs from its first test's start to its last test's end, retries included, so `serial` is the
time it adds after chromium. File and test times count passed first attempts only. Given several runs, it ends with
the median of each project's wall time. --github also prints one GitHub notice per project, which CI shows on the
run and the check-runs annotations API returns without downloading the artifact.
"""
import json, statistics as st, sys
from collections import defaultdict
from datetime import datetime


def ts(x):
    return datetime.fromisoformat(x.replace("Z", "+00:00")).timestamp()


def specs(suite):
    for spec in suite.get("specs", []):
        yield spec
    for child in suite.get("suites", []):
        yield from specs(child)


github = sys.argv[1:2] == ["--github"]
paths = sys.argv[2:] if github else sys.argv[1:]
walls = defaultdict(list)
for path in paths:
    report = json.load(open(path))
    s = report["stats"]
    spans, per_file, tests = defaultdict(list), defaultdict(float), []
    for top in report["suites"]:
        for spec in specs(top):
            for test in spec["tests"]:
                project = test["projectName"]
                for r in test["results"]:
                    if r["status"] == "skipped":
                        continue
                    start = ts(r["startTime"])
                    spans[project].append((start, start + r["duration"] / 1000))
                    if r["status"] == "passed" and not r["retry"]:
                        per_file[(project, spec["file"])] += r["duration"] / 1000
                        tests.append((r["duration"] / 1000, project, f"{spec['file']}: {spec['title']}"))
    print(f"{path}: {s['duration'] / 1000:.0f}s, {s['expected']} passed, {s['flaky']} flaky, "
          f"{s['unexpected']} failed, {s['skipped']} skipped")
    for project, sp in sorted(spans.items(), key=lambda x: min(a for a, _ in x[1])):
        wall = max(e for _, e in sp) - min(a for a, _ in sp)
        walls[project].append(wall)
        work = sum(e - a for a, e in sp)
        print(f"  {project}: wall {wall:.0f}s, worker time {work:.0f}s, {len(sp)} results")
        if github:
            print(f"::notice title=E2E timings::{project}: wall {wall:.0f}s, worker time {work:.0f}s, {len(sp)} results")
    print("  files, worker seconds:")
    for (project, f), v in sorted(per_file.items(), key=lambda x: -x[1])[:15]:
        print(f"    {v:6.1f}  {f} ({project})")
    print("  slowest tests:")
    for secs, project, name in sorted(tests, reverse=True)[:10]:
        print(f"    {secs:6.1f}  {name} ({project})")
    print()

if len(paths) > 1:
    print(f"median wall over {len(paths)} runs:")
    for project, v in walls.items():
        print(f"  {project}: {st.median(v):.0f}s (from {', '.join(f'{x:.0f}' for x in v)})")
