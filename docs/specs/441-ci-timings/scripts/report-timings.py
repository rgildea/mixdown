"""Per-file times, the idle tail and the UI share setup, from a Playwright HTML report (#441).

Usage: python3 report-timings.py <playwright-report/index.html>
Reads the report's embedded data (report.json plus one JSON per spec file). Counts passed first attempts only.
"""
import base64, io, json, os, re, statistics as st, sys, zipfile
from collections import defaultdict
from datetime import datetime


def ts(x):
    return datetime.fromisoformat(x.replace("Z", "+00:00")).timestamp() if isinstance(x, str) else x / 1000


html = open(sys.argv[1]).read()
z = zipfile.ZipFile(io.BytesIO(base64.b64decode(re.search(r"data:application/zip;base64,([A-Za-z0-9+/=]+)", html).group(1))))
report = json.loads(z.read("report.json"))
t0 = ts(report["startTime"])
loc = lambda s: os.path.basename((s.get("location") or {}).get("file") or "")
per_file, spans, setup = defaultdict(float), [], defaultdict(list)

for name in z.namelist():
    if name == "report.json":
        continue
    data = json.loads(z.read(name))
    for test in data["tests"]:
        for r in test["results"]:
            if r["status"] == "skipped":
                continue
            start = ts(r["startTime"]) - t0
            spans.append((start, start + r["duration"] / 1000))
            if r["status"] != "passed" or r["retry"]:
                continue
            per_file[data["fileName"]] += r["duration"] / 1000
            steps = r["steps"]
            # The share setup (engineerShares, or the same steps inline) ends with createProjectLink in share.ts.
            link = [i for i, s in enumerate(steps) if loc(s) == "share.ts" and s["title"] == 'Expect "toHaveValue"']
            upload = [i for i, s in enumerate(steps) if s["title"] == "Set input files"]
            if not link or not upload or upload[0] > link[0]:
                continue
            end = link[0]
            while end + 1 < len(steps) and loc(steps[end + 1]) == "share.ts":
                end += 1
            u = upload[0] - 1  # the title's Fill
            m = next((i for i in range(u, end + 1) if loc(steps[i]) == "share.ts" and steps[i]["title"] == 'Expect "toMatch"'), None)
            if m is None:
                continue
            secs = lambda part: sum(s["duration"] for s in part) / 1000
            setup["whole"].append(secs(steps[: end + 1]))
            setup["sign in"].append(secs([s for s in steps[:u] if loc(s) == "mailpit.ts"]))
            setup["new project, Add track"].append(secs([s for s in steps[:u] if loc(s) == "projects.ts"]))
            setup["upload, wait for track"].append(secs(steps[u:m]))
            setup["share link"].append(secs(steps[m : end + 1]))

end = max(e for _, e in spans)
work = sum(e - s for s, e in spans)
print(f"wall {end:.0f}s, worker time {work:.0f}s, 3 workers packed perfectly {work / 3:.0f}s")
print("\nfiles, worker seconds:")
for f, v in sorted(per_file.items(), key=lambda x: -x[1])[:15]:
    print(f"  {v:6.1f}  {f}")
print(f"\nshare setup: {len(setup['whole'])} tests, {sum(setup['whole']):.0f} worker seconds")
for k, v in setup.items() if setup["whole"] else ():
    print(f"  {k}: median {st.median(v):.2f}s")
