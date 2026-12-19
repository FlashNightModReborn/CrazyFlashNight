#!/usr/bin/env python3
"""Regression checks for CS6 source edits. Only temporary files are written."""
import importlib.util
from pathlib import Path
import tempfile
import subprocess
import unittest
from copy import deepcopy

from lxml import etree as ET


def load(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name+".py"))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


cow = load("build-cowboy-pistols")
art = load("build-gun-art")


class GunArtEditTest(unittest.TestCase):
    def test_named_parts_allow_new_guide_and_layer_order(self):
        before = cow.layers(cow.ACTOR/"动作/手枪上身.xml")
        after = deepcopy(before)
        guide = deepcopy(cow.pistol_parts(before)["nearHand"])
        guide.set("layerType", "guide")
        after.insert(0, guide)
        after.insert(3, after[-1])
        after.insert(1, next(x for x in after if x.get("name") == "手枪2"))
        old, new = cow.pistol_parts(before), cow.pistol_parts(after)
        for k in [1,44,50,67,77]:
            for role in cow.NAMES:
                self.assertEqual(cow.sample(old, role, k, False), cow.sample(new, role, k, False))
        after.append(deepcopy(new["nearHand"]))
        with self.assertRaisesRegex(ValueError, "重复"):
            cow.pistol_parts(after)
        after.remove(after[-1])
        after.remove(new["farUpper"])
        with self.assertRaisesRegex(ValueError, "缺少"):
            cow.pistol_parts(after)

    def test_reference_drawing_is_never_bound_as_a_second_arm(self):
        hero = load("build-persistent-assets")
        symbol = "移动射击动画层/手枪上身"
        original = hero.read_symbol(hero.ROOT, symbol)
        with tempfile.TemporaryDirectory() as d:
            file = Path(d)/hero.LIB/(symbol+".xml")
            file.parent.mkdir(parents=True)
            tracks = hero.layers(original)
            count = len(tracks)
            guide = deepcopy(next(t for t in tracks if t.find(".//"+cow.N+"DOMSymbolInstance") is not None))
            guide.set("layerType", "guide")
            tracks.insert(0, guide)
            file.write_bytes(ET.tostring(original, encoding="UTF-8"))
            self.assertEqual(len(hero.layers(hero.read_symbol(Path(d), symbol))), count)
            self.assertIn(b'layerType="guide"', file.read_bytes())

    def test_owned_span_retains_author_frames_and_scripts(self):
        # The generated three-frame segment need not be at the very end.
        prefix = '<DOMFrame duration="190" index="0"><elements/></DOMFrame>'
        suffix = '<DOMFrame index="193" name="新动作"><Actionscript><script><![CDATA[stop();]]></script></Actionscript></DOMFrame>'
        def render(duration):
            doc = '<DOMLayer xmlns="'+cow.NS+'"><frames>'+prefix
            doc += '<DOMFrame duration="'+duration+'" index="190"><elements/></DOMFrame>'+suffix+'</frames></DOMLayer>'
            new = '<DOMFrame index="190" duration="3" name="测试"/>'
            return cow.splice_frames(doc, [ET.fromstring(doc.encode())], [new], 190, True)
        guide = '<DOMLayer layerType="guide"><frames>'+prefix+'</frames></DOMLayer>'
        self.assertEqual(cow.splice_frames(guide, [ET.fromstring(guide.encode())], [None], 190, True), guide)
        result = render("3")
        self.assertIn(prefix, result)
        self.assertIn(suffix, result)
        self.assertIn('name="测试"', result)
        with self.assertRaisesRegex(ValueError, "重叠"):
            render("4")

    def test_rifle_instance_names_survive_layer_rename(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            for rel in ("动作/长枪上身.xml", "牛仔素材-骨骼/身体.xml"):
                path = root/"LIBRARY/主角模板牛仔"/rel
                path.parent.mkdir(parents=True)
                path.write_bytes((cow.ACTOR/rel).read_bytes())
            path = root/"LIBRARY/主角模板牛仔/动作/长枪上身.xml"
            doc = ET.parse(path)
            layers = doc.find("./{0}timeline/{0}DOMTimeline/{0}layers".format(cow.N))
            arm = next(l for l in layers if l.find(".//"+cow.N+"DOMSymbolInstance[@name='右上臂']") is not None)
            arm.set("name", "近侧上臂")
            layers.append(arm)
            guide = deepcopy(arm)
            guide.set("layerType", "guide")
            layers.insert(0, guide)
            doc.write(str(path), encoding="UTF-8")
            self.assertEqual(art.sample_rifle(root), (art.UTILS/"CowboyLongGunPoseData.as").read_bytes())
            guide.attrib.pop("layerType")
            doc.write(str(path), encoding="UTF-8")
            with self.assertRaises(subprocess.CalledProcessError):
                art.sample_rifle(root, stderr=subprocess.PIPE)

    def test_preview_and_backup(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            p = root/"画稿.xml"
            p.write_bytes(b"old")
            self.assertEqual(art.update({p: b"new"}, False, root), 1)
            self.assertEqual(p.read_bytes(), b"old")
            self.assertFalse((root/"tmp").exists())
            self.assertEqual(art.update({p: b"new"}, True, root), 1)
            self.assertEqual(p.read_bytes(), b"new")
            self.assertEqual(next((root/"tmp").rglob("画稿.xml")).read_bytes(), b"old")
            self.assertEqual(art.update({p: b"new"}, True, root), 0)


if __name__ == "__main__":
    unittest.main()
