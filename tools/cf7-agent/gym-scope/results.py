"""Join one finished, local isolated run to the existing Host and WGC streams."""

from pathlib import Path
import sys
import csv
import json
from cfn531 import parse, epoch, rows


def csvrows(path):
    if not path.exists():
        return []
    with path.open(encoding="utf-8-sig") as f:
        return list(csv.DictReader(f))


def metrics(wins, events, first, last):
    w = [x for x in wins if first <= int(x["unixMs"]) - int(x["ms"]) and int(x["unixMs"]) <= last]
    if not w:
        return None
    frames = sum(int(x["frames"]) for x in w)
    ms = sum(int(x["ms"]) for x in w)
    ev = [e for e in events if first <= int(e["unixMs"]) <= last]
    cp = [
        int(e["presented"])
        for e in ev
        if e["event"] == "world_compositor_frame" and e.get("presented", "").isdigit()
    ]
    result = dict(
        windows=len(w),
        frames=frames,
        ms=ms,
        fps=round(frames * 1000 / ms, 2),
        lowest=min(float(x["fps"]) for x in w),
        long=sum(int(x["longFrames"]) for x in w),
        maxMs=max(int(x["maxMs"]) for x in w),
        ready=sum(x.get("gate") == "ready" for x in w),
        quality=sorted(set(x.get("quality", "") for x in w)),
        presentationSamples=len(cp),
        presentationAdvanced=len(cp) > 1 and cp[-1] > cp[0],
        resize=sum(e["event"] == "world_render_resize" for e in ev),
        impactsSampleMax=max([int(e["impacts"]) for e in ev if e.get("impacts")] + [0]),
    )
    return result


def analyze(project, src, out):
    root = Path(project)
    p = Path(src)
    run = json.loads(p.read_text(encoding="utf-8"))
    if not (run["passed"] and run["exitedCleanly"] and run["cloneDisposed"]):
        raise ValueError("Unverified run")
    valid = []
    for file in (root / "logs/perf-sessions").glob("*-" + str(run["pid"]) + "-*.jsonl"):
        first = next(rows(file), None)
        if (
            first
            and first.get("pid") == run["pid"]
            and first.get("buildIdentity") == run["buildIdentity"]
            and run["runId"] <= epoch(first["utc"]) <= run["events"][0]["at"]
        ):
            valid.append(file)
    if len(valid) != 1:
        raise ValueError("Cannot match a unique performance session")
    dest = Path(out)
    if dest.exists():
        raise ValueError("Choose a fresh output directory")
    cpu = p.with_name("process.csv")
    raw = parse(valid[0], [root / "logs/launcher.log.1", root / "logs/launcher.log"], cpu, dest)
    win = csvrows(dest / "render.csv")
    ev = csvrows(dest / "events.csv")
    report = {k: v for k, v in run.items() if k not in ["pid", "runId"]}
    for item in run["phases"]:
        item["perf"] = metrics(win, ev, item["from"], item["to"])
    report["overall"] = metrics(win, ev, run["events"][0]["at"], run["events"][-1]["at"])
    report["cpuSamples"] = raw["cpuRows"]
    report["windowsAvailable"] = bool(
        raw["logStartMatched"] and report["overall"] and all(x["perf"] for x in run["phases"])
    )
    print(
        "columns: windows ready frames ms fps lowest long maxMs presentationAdvanced | damage segments | contact"
    )
    (dest / "journey.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    for row in [dict(name="all", perf=report["overall"])] + run["phases"]:
        k = row["perf"]
        print(
            row["name"],
            [
                k[x]
                for x in [
                    "windows",
                    "ready",
                    "frames",
                    "ms",
                    "fps",
                    "lowest",
                    "long",
                    "maxMs",
                    "presentationAdvanced",
                ]
            ]
            if k
            else "NOT_RUN",
            row.get("ledger", {}).get("segments"),
            row.get("contact", ""),
        )


if __name__ == "__main__":
    analyze(*sys.argv[1:])
