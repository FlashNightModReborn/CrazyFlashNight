"""Check the scalable masters. The five old Flash background captures and generated XFL caches are separate."""
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory
import xml.etree.ElementTree as ET


HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
ARTS = ROOT / "flashswf/arts"
SOURCE = ARTS / "new/Codex素材源稿"
SCENES = (HERE, HERE.parent / "deep-zone-sector24", HERE.parent / "deep-zone-s06")
SHEETS = ("T600-R02", "天网T7T蜘蛛机甲-R01", "终结者猎杀摩托-怪物版", "天网重型机械-R01")
BAD = {"image", "feimage", "script", "foreignobject", "text", "video", "audio", "iframe"}
DRAWN = {"path", "rect", "circle", "ellipse", "line", "polygon", "polyline", "use"}


def local(tag):
    return tag.rsplit("}", 1)[-1].lower()


def validate(source, label):
    """Every visible item must survive copying the SVG alone, without fonts or external links."""
    text = source.decode("utf-8-sig")
    assert not re.search(r"data\s*:|@import\b|<!ENTITY\b|<\?xml-stylesheet\b|@font-face", text, re.I), label
    svg = ET.fromstring(source)
    assert local(svg.tag) == "svg", label
    ids, refs = [], set()
    draws = Counter()
    for node in svg.iter():
        kind = local(node.tag)
        assert kind not in BAD, (label, kind)
        if kind in DRAWN:
            draws[kind] += 1
        if node.get("id"):
            ids.append(node.get("id"))
        for name, value in node.attrib.items():
            attr = local(name)
            if attr in ("href", "src"):
                assert value.startswith("#"), (label, value[:100])
                refs.add(value[1:])
            assert not attr.startswith("on"), (label, attr)
        for value in [*node.attrib.values(), node.text or ""]:
            for url in re.findall(r"url\(([^)]*)\)", value, re.I):
                target = url.strip(" \t\r\n'\"")
                assert target.startswith("#"), (label, target[:100])
                refs.add(target[1:])
    assert draws and len(set(ids)) == len(ids) and not refs.difference(ids), label
    return draws["path"]


def verify_art():
    total = Counter()
    for folder in [*(p / "art" for p in SCENES), *(SOURCE / p for p in SHEETS)]:
        files = sorted(folder.rglob("*.svg"))
        assert files, folder
        for file in files:
            total["paths"] += validate(file.read_bytes(), file)
            total["sources"] += 1
    for tool in SCENES:
        for f in (tool / "art").rglob("*"):
            assert f.suffix.lower() not in (".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp"), f
    return total


def generated():
    with TemporaryDirectory(prefix="dz-vectors-") as parent:
        d = Path(parent) / "export"
        subprocess.run(["node", str(HERE / "export-vectors.cjs"), "--out=" + str(d)], check=True)
        catalog = json.loads((d / "layout.json").read_text("utf-8"))
        assert [base["room"] for base in catalog["base"]] == [1, 2, 3, 4, 5]
        assert Counter(row["file"].split("/")[0] for row in catalog["masters"]) == {
            "rooms": 7, "sky": 9, "lift": 7}
        assert [b["cropTop"] for b in catalog["base"]] == [266, 298, 308, 302, 0]
        sky = json.loads((HERE / "xfl-manifest.json").read_text("utf-8"))["sky"]
        panes = [m for m in catalog["masters"] if m["file"].startswith("sky/gk24_dz_")]
        assert len(panes) == len(sky) == 5
        for n, entry in enumerate(panes):
            src = sky[Path(entry["file"]).stem]
            assert entry["size"] == [1792, 272] and entry["xy"] == [0, 0]
            assert entry["sha256"] == src["sourceSha256"]
            assert entry["rooms"] == ([1, 2, 3, 4] if not n else [n])
            assert entry["rate"] == src["rate"] == (3 if not n else 2)
        for item in catalog["masters"] + catalog["parts"]:
            svg = (d / item["file"]).read_bytes()
            assert sha256(svg).hexdigest() == item["sha256"]
            validate(svg, item["file"])
        stage = ET.parse(ROOT / "data/stages/地下2层/深入禁区.xml")
        signal = stage.findall("./SubStage")[4].find("BasicInformation/EarlyExtraction")
        x, y = [int(signal.findtext(k)) for k in ("x", "y")]
        assert catalog["station"] == {"x": x, "y": y}
        page = ET.parse(d / "layers/05/approach.svg")
        case = page.find(".//*[@id='field-radio']")
        assert case[0].get("transform").startswith(f"translate({x} {y})")
        assert page.find(".//*[@id='squad-note']") is not None
        for layer in ("coolant-bay", "pressure-vessel", "saddles", "end-valve", "service-trench"):
            assert page.find(f".//*[@id='{layer}']") is not None
        assert ET.parse(d / "layers/02/approach.svg").find(".//*[@id='overturned-cargo']") is not None
        assert "B03b-lock24-inner" not in (d / "rooms/06.svg").read_text("utf-8")
        assert (d / "sky/04-city.svg").read_text("utf-8").count('href="#bridge-wreck"') == 3


def native():
    # things1 also contains unrelated older UI bitmaps. Only follow the T700 symbols used here.
    lib = ARTS / "things1/LIBRARY"
    pending = ["敌人-终结者T700禁区型", "敌人-终结者T700半截"]
    visited = set()
    while pending:
        name = pending.pop()
        if name in visited:
            continue
        visited.add(name)
        for item in ET.parse(lib / (name + ".xml")).iter():
            kind = local(item.tag)
            assert kind not in ("dombitmapinstance", "bitmapfill", "dombitmapitem"), name
            if kind == "domsymbolinstance":
                pending.append(item.get("libraryItemName"))
    for bank in ["Codex终结者素材", "Codex猎杀摩托素材", "Codex蜘蛛机甲素材", "Codex天网重型素材", "禁区清洗"]:
        directory = ROOT / "flashswf/movies" if bank == "禁区清洗" else ARTS / "new"
        assert not ET.parse(directory / bank / "DOMDocument.xml").findall(".//{*}DOMBitmapItem"), bank
    actors = [lib / "敌人-终结者T700禁区型.xml", lib / "敌人-终结者T700.xml"]
    actors += [ARTS / "new/Codex终结者素材/LIBRARY" / ("敌人-终结者T600" + tier + ".xml")
               for tier in ("纯钢骨", "橡胶头", "织物伪装")]
    severed = [lib / "敌人-终结者T700半截.xml"] + [p.with_name(p.stem + "半截.xml") for p in actors[2:]]
    for file in actors + severed:
        owner, = [f for f in ET.parse(file).findall(".//{*}DOMFrame")
                  if f.find("./{*}elements/{*}DOMSymbolInstance[@name='人物文字信息']") is not None]
        assert owner.get("index") == "0" and owner.get("duration") == ("142" if file in actors else "120"), file
        label = owner.find("./{*}elements/{*}DOMSymbolInstance[@name='人物文字信息']")
        assert label.find("./{*}color/{*}Color").get("alphaMultiplier") == "0", file
    return len(visited)


if __name__ == "__main__":
    data = verify_art()
    generated()
    count = native()
    print(f"OK. {data['sources']} SVG sources / {data['paths']} paths, {count} T700 symbols and 9 transparent nameplate anchors.")
