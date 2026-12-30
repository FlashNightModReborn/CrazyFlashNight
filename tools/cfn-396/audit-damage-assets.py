#!/usr/bin/env python3
"""#396 focused, read-only XFL audit and reproducible baseline comparison.

Runs the existing audit.py twice on identical paths, supplying frozen git bytes
only for the three changed CDATA files in the baseline run. No source file is
temporarily overwritten. This does not prove native CS6 compilation.
"""
import argparse
import contextlib
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import sys
import xml.etree.ElementTree as ET
from html import unescape

ROOT = Path(__file__).resolve().parents[2]
XFL = ROOT / "flashswf/arts/new/things0_skills"
ASSETS = XFL / "LIBRARY/容器/技能容器"
MODIFIED = [ASSETS / ("技能容器-" + name + ".xml")
            for name in ("一瞬千击", "径庭拳-黑闪", "觉醒震地")]
NS = {"x": "http://ns.adobe.com/xfl/2008/"}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline", required=True)
    parser.add_argument("--output", default="tmp/cfn-396-r3")
    args = parser.parse_args()
    subprocess.run(["git", "cat-file", "-e", args.baseline + "^{commit}"],
                   cwd=ROOT, check=True, capture_output=True)
    changed = subprocess.check_output(
        ["git", "diff", "--name-only", "-z", args.baseline, "--", "flashswf/arts/new/things0_skills"], cwd=ROOT)
    changed = {name.decode("utf8") for name in changed.split(b"\0") if name}
    expected = {p.relative_to(ROOT).as_posix() for p in MODIFIED}
    assert changed == expected, "Audit overlay requires exactly the three recorded, non-renamed CDATA edits"

    module_dir = ROOT / "scripts/tools/xfl"
    sys.path.insert(0, str(module_dir))
    import _common
    spec = importlib.util.spec_from_file_location("cfn396_xfl_audit", module_dir / "audit.py")
    audit = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(audit)
    originals = {p.resolve(): subprocess.check_output(
        ["git", "show", args.baseline + ":" + p.relative_to(ROOT).as_posix()], cwd=ROOT).decode("utf-8-sig")
        for p in MODIFIED}
    live_read = _common.read_text

    def baseline_read(path, limit=None):
        text = originals.get(Path(path).resolve())
        return live_read(path, limit) if text is None else text if limit is None else text[:limit]

    def run(reader):
        _common.read_text = audit.read_text = reader
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            code = audit.main(["audit.py", str(XFL)])
        return code, output.getvalue()

    try:
        candidate_code, candidate = run(live_read)
        baseline_code, baseline = run(baseline_read)
    finally:
        _common.read_text = audit.read_text = live_read
    assert candidate_code == baseline_code and candidate == baseline, "Candidate introduces a new XFL audit finding"

    index = _common.index_library(str(XFL / "LIBRARY"))
    mapping = index["name_to_file"]
    dom = ET.fromstring((XFL / "DOMDocument.xml").read_bytes())
    media = {node.attrib["name"] for tag in ("DOMBitmapItem", "DOMSoundItem", "DOMVideoItem")
             for node in dom.findall(".//x:" + tag, NS) if "name" in node.attrib}
    includes = {unescape(node.attrib["href"]) for node in dom.findall(".//x:Include", NS)}
    source_map = ET.fromstring((ROOT / "data/items/asset_source_map.xml").read_bytes())
    asset_map = {node.attrib["id"]: node.attrib["swf"] for node in source_map.iter("asset")}
    closures = []
    for name in ("一瞬千击", "龟派气功", "径庭拳-黑闪", "觉醒震地"):
        path = ASSETS / ("技能容器-" + name + ".xml")
        symbol = ET.fromstring(path.read_bytes())
        assert path.relative_to(XFL / "LIBRARY").as_posix() in includes
        assert asset_map[symbol.attrib["linkageIdentifier"]] == "flashswf/arts/new/things0_skills.swf"
        pending, seen, missing = [symbol.attrib["name"]], set(), set()
        while pending:
            current = pending.pop()
            if current in seen or current in media:
                continue
            if current not in mapping:
                missing.add(current)
                continue
            seen.add(current)
            text = live_read(XFL / "LIBRARY" / mapping[current])
            pending.extend(unescape(ref) for ref in _common.LIB_REF_RE.findall(text))
        assert not missing, name + " has missing references: " + repr(sorted(missing))
        closures.append({"symbol": symbol.attrib["name"], "linkage": symbol.attrib["linkageIdentifier"],
                         "transitiveSymbolCount": len(seen), "missing": sorted(missing),
                         "sha256": hashlib.sha256(path.read_bytes()).hexdigest()})

    report = {"baseline": args.baseline, "method": "actual audit.py; frozen three-file read overlay; no disk source mutation",
              "baselineExit": baseline_code, "candidateExit": candidate_code,
              "identical": candidate == baseline, "nativeCompiled": False,
              "closures": closures}
    output_dir = ROOT / args.output
    output_dir.mkdir(parents=True, exist_ok=True)
    (output_dir / "xfl-audit-baseline.txt").write_text(baseline, encoding="utf8")
    (output_dir / "xfl-audit-candidate.txt").write_text(candidate, encoding="utf8")
    (output_dir / "xfl-audit-comparison.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf8")
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
