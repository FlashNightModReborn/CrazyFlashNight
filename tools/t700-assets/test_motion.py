"""Read-only source checks for the two generated XFL banks. Native playback is checked separately."""
import json
import re
from pathlib import Path
from unittest import TestCase, main
from xml.etree import ElementTree as ET

ART = Path(__file__).resolve().parents[2] / "flashswf/arts"
THINGS = ART / "things1/LIBRARY"
STEEL = ART / "new/Codex终结者素材/LIBRARY/T600"


def load(path):
    root = ET.parse(path).getroot()
    for el in root.iter():
        el.tag = el.tag.rsplit("}", 1)[-1]
    return {layer.get("name"): {int(f.get("index"))+1: f for f in layer.find("frames")}
            for layer in root.iter("DOMLayer")}


def placement(f):
    return f.find("elements/DOMSymbolInstance")


def dual_banks():
    return [(THINGS / "终结者T700/双持瞄准.xml", 180)] + [
        (STEEL / skin / (skin + "-双持-攻击.xml"), 224) for skin in ("纯钢骨", "橡胶头", "织物伪装")]


def matrix(tracks, name, frame):
    m = placement(tracks[name][frame]).find("matrix/Matrix")
    return [float(m.get(k, 1 if k in ("a", "d") else 0)) for k in ("a", "b", "c", "d", "tx", "ty")]


def at(tracks, name, frame, x, y):
    a, b, c, d, tx, ty = matrix(tracks, name, frame)
    return complex(a*x+c*y+tx, b*x+d*y+ty)


class MotionContract(TestCase):
    def test_single_reloads(self):
        for root in (THINGS / "终结者T700/长枪瞄准.xml", STEEL / "纯钢骨/纯钢骨-G36瞄准.xml",
                     STEEL / "橡胶头/橡胶头-长枪瞄准.xml", STEEL / "织物伪装/织物伪装-长枪瞄准.xml"):
            with self.subTest(asset=root):
                tracks = load(root)
                scripts = {i: key.findtext("Actionscript/script", "")
                           for i, key in tracks["Script Layer"].items()}
                self.assertEqual([i for i in range(38, 84) if "换弹匣();" in scripts[i]], [53])
                self.assertIn("动画完毕()", scripts[84])
                for i in range(38, 84):
                    self.assertIn("this.枪.transform.matrix = this.reloadGuide.transform.matrix", scripts[i])
                mount = tracks["Layer 8"]
                self.assertEqual(float(placement(mount[85]).find("matrix/Matrix").get("b", 0)), 0)
                for i in (n for n in mount if 38 <= n <= 83):
                    key = tracks["换弹原位"][i]
                    self.assertEqual(placement(key).get("name"), "reloadGuide")
                    self.assertEqual(placement(key).find("matrix/Matrix").attrib,
                                     placement(mount[i]).find("matrix/Matrix").attrib)
                    for attr in ("duration", "tweenType"):
                        self.assertEqual(key.get(attr), mount[i].get(attr))

    def test_dual_arm_guides(self):
        # DualAim.as consumes these sockets in symbol-local coordinates.
        # Check guide registration against the art and the unposed donor.
        donor = load(THINGS / "终结者双持/攻击.xml")
        source = ART.parents[1] / "tools/t600-assets/DualAim.as"
        self.assertTrue(source.read_bytes().startswith(b"\xef\xbb\xbf"))
        for root, _ in dual_banks():
            with self.subTest(asset=root):
                tracks = load(root)
                self.assertIn(source.read_text("utf-8-sig").strip(),
                              tracks["as"][1].findtext("Actionscript/script", ""))
                for side, code, elbow_top, elbow_base, wrist in (
                        ("主", "A", (24.568, 94.3889), (9.7848, 11.9655), (10.5653, 67.3877)),
                        ("副", "B", (21.7373, 90.2885), (7.7035, 9.4929), (7.9073, 65.9671))):
                    for part, suffix in (("上臂", "Upper"), ("前臂", "Lower"), ("手", "Palm"), ("枪", "Gun")):
                        art = side + part
                        guide = art + "基准"
                        self.assertEqual(set(tracks[guide]), set(donor[art]))
                        for frame, key in tracks[guide].items():
                            self.assertEqual(placement(key).get("name"), "bind" + code + suffix)
                            self.assertEqual(matrix(tracks, guide, frame), matrix(donor, art, frame))
                            self.assertEqual(matrix(tracks, art, frame), matrix(donor, art, frame))
                    for frame in tracks[side + "上臂基准"]:
                        elbow = at(tracks, side + "上臂基准", frame, *elbow_top)
                        palm = at(tracks, side + "手基准", frame, 24.0545, 3.2142)
                        self.assertLess(abs(elbow-at(tracks, side + "前臂基准", frame, *elbow_base)), 0.001)
                        self.assertLess(abs(palm-at(tracks, side + "前臂基准", frame, *wrist)), 0.001)

    def test_deep_zone_t700_reach(self):
        # Use the authored sockets, not the bounding boxes. Neither wrist
        # should force the two-link solve to clamp to a straight line.
        tracks = load(THINGS / "终结者T700/双持瞄准.xml")
        script = tracks["as"][1].findtext("Actionscript/script", "")
        gate = re.search(
            r'this\.dualExtend = this\._parent\.单位编号 == (\d+) \|\| \(this\._parent\.兵种 == "([^"]+)"',
            script,
        )
        self.assertIsNotNone(gate)
        registry = json.loads((ART.parents[1] / "data/units/units.json").read_bytes())
        # The legacy ID is still in the donor timeline. Its current T600 uses a separate rig.
        legacy, = [u for u in registry if u["id"] == int(gate[1])]
        self.assertEqual((legacy["key"], legacy["spritename"]), ("终结者.T700.常规", "敌人-终结者T600纯钢骨"))
        heavy, = [u for u in registry if u["key"] == "天网.禁区T700.双机枪"]
        self.assertEqual((heavy["spritename"], heavy["height"]), (gate[2], 180))
        self.assertTrue((THINGS / (gate[2] + ".xml")).is_file())
        wrists = {}
        for side, lane, top, bottom in (("主", "A", (16.1637, 13.0163), (24.568, 94.3889)),
                                        ("副", "B", (13.4805, 7.4351), (21.7373, 90.2885))):
            for axis in ("X", "Y"):
                coords = re.search(r"this\.dual" + lane + r"\.reach" + axis
                                   + r" = this\.dualFarHeavy \? ([-.\d]+) : ([-.\d]+);", script)
                self.assertIsNotNone(coords)
                wrists[lane, axis] = tuple(map(float, coords.groups()))
            for frame in tracks[side + "上臂基准"]:
                if 18 <= frame <= 49:
                    continue
                shoulder = at(tracks, side + "上臂基准", frame, *top)
                elbow = at(tracks, side + "上臂基准", frame, *bottom)
                palm = at(tracks, side + "手基准", frame, 24.0545, 3.2142)
                length = abs(elbow - shoulder) + abs(palm - elbow)
                for x, y in zip(wrists[lane, "X"], wrists[lane, "Y"]):
                    reach = abs(complex(x, y))
                    self.assertGreater(reach, 0.96 * length)
                    self.assertLess(reach, length - 0.1)
        self.assertLess(wrists["A", "Y"][0], wrists["B", "Y"][0])
        self.assertGreater(wrists["A", "Y"][1], wrists["B", "Y"][1])

    def test_direct_entry_and_return(self):
        # All four banks embed the same frame script. Re-entry and a stride
        # jump must not restart an age-based interpolation on any of them.
        for root, _ in dual_banks():
            with self.subTest(asset=root):
                script = load(root)["as"][1].findtext("Actionscript/script", "")
                entry = script.split("this.dualFrame = this._currentframe;", 1)[1]
                entry = entry.split("this.dualReach =", 1)[0]
                self.assertNotIn("dualAge", entry)
                self.assertIn("var t:Number = 1;", entry)
                self.assertIn("this.dualFrame >= 17 && this.dualFrame <= 49", entry)
                self.assertIn("Math.max(0, (23-this.dualFrame)/6)", entry)

    def test_double_support(self):
        donor = load(THINGS / "终结者双持/攻击.xml")

        def socket(name, center):
            a, b, c, d, tx, ty = matrix(donor, name, 1)
            x, y = center.real-tx, center.imag-ty
            return ((x*d-y*c)/(a*d-b*c), (y*a-x*b)/(a*d-b*c))

        for root, height in dual_banks():
            with self.subTest(asset=root):
                tracks = load(root)
                frames = [1, 49, *range(50, 146)]
                feet = {}
                for side, start, h, k, a in (("近", 50, 69+84j, 65.3+127.4j, 60.3+168j),
                                              ("远", 66, 90.8+85.8j, 100+128.4j, 102.2+170j)):
                    upper, link, lower, shoe = [side + part for part in ("大腿", "腿连杆", "小腿", "脚")]
                    bind = ((upper, h), (link, h), (upper, k), (lower, k), (lower, a), (shoe, a))
                    anchors = [(name, socket(name, center)) for name, center in bind]
                    foot = feet[side] = {}
                    for f in frames:
                        hip = at(tracks, "躯干", f, h.real, h.imag)
                        thigh, rod, knee, shin, ankle, foot[f] = [at(tracks, name, f, *p) for name, p in anchors]
                        for left, right in [(hip, thigh), (hip, rod), (knee, shin), (ankle, foot[f])]:
                            self.assertLess(abs(left-right), 0.001, (side, f))
                        self.assertAlmostEqual(abs(hip-knee), abs(h-k), places=4)
                        self.assertAlmostEqual(abs(knee-ankle), abs(k-a), places=4)
                        self.assertLessEqual(foot[f].imag, a.imag + 0.001)
                    for i in range(17):
                        f = 50 + (start-50+i) % 32
                        self.assertAlmostEqual(foot[f].imag, a.imag, places=5)
                        shift = foot[f].real - foot[start].real
                        self.assertAlmostEqual(shift * 0.9702 * height / 175, i * 1.2, places=4)
                    self.assertLess(abs(foot[1] - foot[50]), 0.001)
                    self.assertLess(abs(foot[81] - foot[50]), 1.5)
                    free = 50 + (start-50+24) % 32
                    self.assertGreater(a.imag-foot[free].imag, 7)
                    # Both blend banks move toward the same world-space
                    # targets, including the single-key seam at the end.
                    for i in range(32):
                        delta = foot[50+i] - foot[1]
                        for bank, weight in ((82, 0.36), (114, 0.69)):
                            self.assertLess(abs(foot[bank+i] - foot[1] - weight*delta), 0.001)
                self.assertLess(feet["近"][50].real, feet["远"][50].real)
                self.assertGreater(feet["近"][66].real, feet["远"][66].real)
                waist = [at(tracks, "躯干", i, 79.9, 84.9) for i in (50, 58, 66, 74)]
                self.assertGreater(waist[3].real - waist[1].real, 4)
                self.assertGreater(waist[0].imag - waist[1].imag, 1.5)

    def test_melee_events(self):
        tracks = load(THINGS / "终结者T700近战.xml")
        labels = {f.get("name"): i for i, f in tracks["Labels Layer"].items() if f.get("name")}
        self.assertEqual(labels, {"a0": 2, "a1": 25, "a2": 51})
        self.assertEqual([i for i, f in tracks["Script Layer"].items()
                          if "动画完毕()" in f.findtext("Actionscript/script", "")], [24, 50, 77])
        self.assertEqual(sorted(i for track in tracks.values() for i, f in track.items()
                                for script in f.iter("script") if "_root.子弹区域shoot(" in (script.text or "")),
                         [15, 17, 35, 37, 62, 64])
        for layer, start, end in ((33, 18, 21), (47, 40, 44), (74, 65, 71)):
            track = tracks["Layer " + str(layer)]
            frames = [placement(track[i]).find("matrix/Matrix").get("tx") for i in range(start, end+1)]
            self.assertEqual(len(set(frames)), len(frames))


if __name__ == "__main__":
    main()
