"""Revalidate the XFL dependencies of every opt-in clock-driven texture."""
from pathlib import Path
import xml.etree.ElementTree as et

from gun_source import ROOT as repo, read_json


def clock_valid(meta):
    path = meta.get("xmlEntry")
    if not path or "LIBRARY/" not in path:
        return False
    parent = repo / path.split("LIBRARY/", 1)[0] / "LIBRARY"
    seen = set()

    def check(p, depth, watched):
        if not p.is_file() or depth > 11:
            return False
        key = p, watched
        if key in seen:
            return True
        seen.add(key)
        tree = et.parse(p)
        frames = tree.findall(".//{*}DOMFrame")
        if not watched and any(int(f.get("index", "0")) + int(f.get("duration", "1")) > 1 for f in frames):
            return False
        for script in tree.findall(".//{*}script"):
            code = "".join((script.text or "").split())
            if code == "stop();":
                continue
            # One-time visibility setup on a freshly bound placement.
            if not code.startswith("onClipEvent(load){") or "this._visible=" not in code or any(
                    x in code for x in ["enterFrame", "goto", "._alpha=", "play(", "function",
                                        "remove", "attach", "_x=", "_y=", "_rotation=", "_scale=",
                                        "draw", "onEnter", "update"]):
                return False
        for child in tree.findall(".//{*}DOMSymbolInstance"):
            name = child.get("libraryItemName", "")
            clock = depth == 0 and child.get("name") in ("动画", "弹匣")
            if not check(parent / (name + ".xml"), depth + 1, clock):
                return False
        return True

    return check(repo / path, 0, True)


if __name__ == "__main__":
    atlas = read_json(repo / "data/gun-atlas/atlas.v1.json")["dressups"]
    clocks = read_json(Path(__file__).with_name("texture-clocks.json"))
    profiles = read_json(Path(__file__).with_name("series.json"))["profiles"]
    for key in clocks:
        if not profiles[key].get("liveTexture") or not clock_valid(atlas[key]["provenance"]):
            raise ValueError("remove from texture-clocks.json or verify revised dependencies: " + key)
    print("PASS texture XFL dependencies", len(clocks))
