"""Read only - local CFN developer perf-session timeline joiner. Python 3.10+."""

import argparse
import base64
import csv
import json
import datetime as dt
import re
import math
import bisect
from pathlib import Path


def rows(path):
    with path.open(encoding="utf-8-sig", errors="ignore") as f:
        for line in f:
            try:
                yield json.loads(line)
            except ValueError:
                continue


def epoch(s):
    return int(round(dt.datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp() * 1000))


def local(t):
    return dt.datetime.fromtimestamp(t / 1000).strftime("%H:%M:%S.%f")[:12]


def writecsv(p, seq):
    if not seq:
        return
    with p.open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(dict.fromkeys(x for row in seq for x in row)))
        w.writeheader()
        w.writerows(seq)


def load_host(path):
    items = list(rows(path))
    if not items or items[0].get("event") != "session_start":
        raise ValueError("Missing session header")
    start, end = epoch(items[0]["utc"]), epoch(items[-1]["utc"])
    if not 0 <= end - start < 86400000:
        raise ValueError("Use a single session shorter than 24h")
    host = []
    for e in items:
        if e.get("event") != "perf_sample":
            continue
        t = epoch(e["utc"])
        q = {"local": local(t), "unixMs": t}
        for k in (
            "hostFrameOrdinal",
            "connectionGeneration",
            "sourceScene",
            "sourceSampleSequence",
            "frameIngressAgeMs",
            "transportAgeMs",
            "inboundCount",
            "sourceFps",
            "paused",
            "foreground",
            "surfaceGate",
            "connected",
        ):
            v = e.get(k)
            if isinstance(v, float) and math.isfinite(v):
                v = round(v, 3)
            q[k] = v if isinstance(v, (float, int, bool)) else None
        host.append(q)
    return start, end, host, items[0].get("buildIdentity", "")


def detect(host):
    threshold = 13
    found = []
    buf = []

    def end():
        if len(buf) >= 4:
            x, y = buf[0], buf[-1]
            elapsed = y["unixMs"] - x["unixMs"]
            frames = y["hostFrameOrdinal"] - x["hostFrameOrdinal"]
            found.append(
                dict(
                    start=x["local"],
                    end=y["local"],
                    frames=frames,
                    ms=elapsed,
                    hostHz=round(frames * 1000 / elapsed, 2),
                    distinctSourceWindows=len({q["sourceSampleSequence"] for q in buf}),
                    scene=x["sourceScene"],
                )
            )
        buf.clear()

    for a, b in zip(host, host[1:]):
        elapsed = b["unixMs"] - a["unixMs"]
        if (
            750 < elapsed < 1500
            and a["sourceScene"] is not None
            and a["sourceScene"] == b["sourceScene"]
            and a["connectionGeneration"] == b["connectionGeneration"]
            and all(
                x["connected"]
                and x["foreground"]
                and x["surfaceGate"]
                and x["paused"] is False
                and x["hostFrameOrdinal"] is not None
                for x in (a, b)
            )
            and 0 <= (b["hostFrameOrdinal"] - a["hostFrameOrdinal"]) * 1000 / elapsed < threshold
        ):
            if not buf:
                buf.append(a)
            buf.append(b)
        else:
            end()
    end()
    return found


def parse(session, paths, cpufile, out):
    start, end, host, identity = load_host(session)
    day = dt.datetime.fromtimestamp(start / 1000).date()
    out.mkdir(parents=True, exist_ok=True)
    costs = []
    times = []
    if cpufile and cpufile.exists():
        with cpufile.open(encoding="ascii") as f:
            for row in csv.DictReader(f):
                try:
                    row = {k: int(v) for k, v in row.items()}
                except (ValueError, TypeError):
                    continue
                if start <= row["unixMs"] <= end:
                    costs.append(row)
                    times.append(row["unixMs"])
    for x in host:
        i = bisect.bisect_right(times, x["unixMs"]) - 1
        if i < 1 or x["unixMs"] - times[i] > 850:
            continue
        j = max(0, i - 2)
        duration = times[i] - times[j]
        if not 375 <= duration <= 1900:
            continue
        x["cpuEndAgeMs"] = x["unixMs"] - times[i]
        x["cpuWindowMs"] = duration
        for who in ["flash", "core"]:
            x[who + "PctOfCore"] = round(
                (costs[i][who + "Ms"] - costs[j][who + "Ms"]) * 100 / duration, 1
            )
            x[who + "PrivateMiB"] = round(costs[i][who + "PrivateKiB"] / 1024, 1)
            x[who + "WorkingMiB"] = round(costs[i][who + "WorkingKiB"] / 1024, 1)
            x[who + "Handles"] = costs[i][who + "Handles"]
    select = {
        "render_sample": "scene seq frames ms fps longFrames maxMs",
        "world_render_resize": "sourceHeight waitGpuMs resizeMs repaintMs handoffMs",
        "render_schedule_request": "command height stage",
        "render_schedule_presented": "command",
        "combat_fx_frame": "casings muzzles impacts lights dropped impactDropped lightDropped",
        "bullet_visual_native_frame": "frame normal chain overflow",
        "world_compositor_frame": "received presented ageMs submitMs presentMs sourceHeight",
        "r1_probe_rejected": "",
    }
    byseq = {(r["sourceScene"], r["sourceSampleSequence"]) for r in host}
    raw = {}
    windows = {}
    bound = False
    enabled = False
    for path in paths:
        if not path.exists():
            continue
        with path.open(encoding="utf-8-sig", errors="ignore") as stream:
            for line in stream:
                if not re.match(r"^\d\d:\d\d:\d\d\.\d{3} ", line):
                    continue
                if "[Guardian] Early file log ready" in line[:64]:
                    r = round(
                        dt.datetime.combine(day, dt.time.fromisoformat(line[:12])).timestamp() * 1000
                    )
                    enabled = (
                        min(abs(r - start), abs(r + 86400000 - start), abs(r - 86400000 - start)) <= 3000
                    )
                    if enabled:
                        raw.clear()
                        windows.clear()
                        bound = True
                    continue
                if not enabled:
                    continue
                if not any(c in line[:27] for c in ["event=", "[Frame:UI]", "[Activation]"]):
                    continue
                event = line[13:].split(" ", 1)[0].replace("event=", "")
                if event not in select and event not in ["[Frame:UI]", "[Activation]"]:
                    continue
                t = round(dt.datetime.combine(day, dt.time.fromisoformat(line[:12])).timestamp() * 1000)
                if t < start:
                    t += 86400000
                if not start <= t <= end:
                    continue
                d = {"local": local(t), "unixMs": t, "event": event}
                if event == "[Frame:UI]":
                    if " pi:" not in line:
                        continue
                    try:
                        q = json.loads(base64.b64decode(line.split(" pi:")[1].split()[0] + "==="))[
                            "groups"
                        ]
                        if "cooldowns" in q:
                            vals = q["cooldowns"][3]
                            if len(vals) == 3 and all(isinstance(x, int) for x in vals):
                                d.update(slot3Ready=vals[0], slot3Progress=vals[1], slot3Total=vals[2])
                        mode = q.get("combat", {}).get("mode")
                        if mode in ["空手", "长枪", "双枪", "手枪", "手枪2", "近战武器"]:
                            d["hudMode"] = mode
                        if len(d) <= 3:
                            continue
                    except (ValueError, IndexError, KeyError, TypeError, AttributeError):
                        continue
                elif event == "[Activation]":
                    d["foreground"] = int("] gained" in line)
                else:
                    pieces = dict(re.findall(r"\b(\w+)=([^\s]+)", line))
                    for k in select[event].split():
                        v = pieces.get(k, "")
                        if re.fullmatch(r"-?\d+(?:\.\d+)?", v):
                            d[k] = float(v) if "." in v else int(v)
                    if pieces.get("gate") in ("held", "ready", "surface", "paused", "inactive"):
                        d["gate"] = pieces["gate"]
                    if pieces.get("quality") in ("HIGH", "MEDIUM", "LOW", "BEST"):
                        d["quality"] = pieces["quality"]
                if event == "render_sample":
                    if d.get("ms", 0) <= 0 or not all(
                        k in d for k in ("frames", "fps", "maxMs", "scene", "seq", "longFrames")
                    ):
                        continue
                    d["hostAlsoObserved"] = int((d["scene"], d["seq"]) in byseq)
                    windows[t] = d
                else:
                    raw[(t, event)] = d
    peaks = detect(host)
    writecsv(out / "host.csv", host)
    writecsv(out / "render.csv", [windows[t] for t in sorted(windows)])
    writecsv(out / "events.csv", [raw[k] for k in sorted(raw)])
    result = {
        "build": identity if re.fullmatch("[A-Fa-f0-9]{64}", str(identity)) else None,
        "logStartMatched": bound,
        "hostRows": len(host),
        "observedWindows": len(windows),
        "cpuRows": len(costs),
        "signals": peaks,
    }
    (out / "summary.json").write_text(json.dumps(result, indent=2), encoding="utf8")
    print(json.dumps(result, ensure_ascii=False)[:650])
    return result


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("session", type=Path)
    ap.add_argument("out", type=Path)
    ap.add_argument("logs", type=Path, nargs="+")
    ap.add_argument("--cpu", type=Path)
    args = ap.parse_args()
    parse(args.session, args.logs, args.cpu, args.out)
