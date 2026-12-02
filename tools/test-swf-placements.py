"""First displayed frame, extraction identity and the published Crimson Queen sample."""
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest

from PIL import Image
import swf_placements


def load_baker(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(f"bake-{name}-offline.py"))
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


dressup = load_baker("dressup")
icons = load_baker("icons")


def place(depth, child, tx=0):
    return (f'<item type="PlaceObject2Tag" depth="{depth}" characterId="{child}" placeFlagHasCharacter="true" '
            f'placeFlagHasMatrix="true"><matrix translateX="{tx}"/></item>')


def move(depth, tx):
    return (f'<item type="PlaceObject2Tag" depth="{depth}" placeFlagMove="true" '
            f'placeFlagHasMatrix="true" characterId="0" placeFlagHasCharacter="false">'
            f'<matrix translateX="{tx}"/></item>')


def sprite(sprite_id, count, tags):
    return (f'<item type="DefineSpriteTag" spriteId="{sprite_id}" frameCount="{count}">'
            f'<subTags>{tags}<item type="ShowFrameTag"/></subTags></item>')


class PlacementTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "input.xml"
        self.stripped = Path(folder.name) / "base.xml"

    def fixture(self, tags, frame_count=1):
        self.path.write_text("<swf>" + sprite(10, frame_count, tags) + sprite(4, 3, "")
                             + sprite(5, 2, "") + "</swf>", encoding="utf-8")

    def test_effective_frame_and_selected_depth_removal(self):
        replacement = '<item type="PlaceObject2Tag" depth="8" placeFlagMove="true" placeFlagHasCharacter="true" characterId="5"/>'
        self.fixture(place(2, 4) + move(2, 200) + place(4, 4) + '<item type="RemoveObject2Tag" depth="4"/>'
                     + place(8, 4, 80) + replacement + place(9, 5, 160))
        for baker in (dressup, icons):
            state = baker.parse_sprite_graph(self.path)[10]["childInstances"]
            self.assertEqual([(x["depth"], x["characterId"], x["generation"], x["matrix"].tx) for x in state],
                             [(2, 4, 1, 10), (8, 5, 2, 4), (9, 5, 1, 8)])
        with self.assertRaisesRegex(swf_placements.PlacementError, "stale"):
            swf_placements.remove_direct_layer_children(self.path, self.stripped, {(10, 8, 1, 4)})
        swf_placements.remove_direct_layer_children(self.path, self.stripped, {(10, 8, 2, 5)})
        state = dressup.parse_sprite_graph(self.stripped)[10]["childInstances"]
        self.assertEqual([(item["depth"], item["characterId"]) for item in state], [(2, 4), (9, 5)])

    def test_duplicate_instances_keep_depth_order_and_distinct_effects(self):
        self.fixture(place(1, 1) + place(17, 4, 160) + place(15, 4, 80) +
                     '<item type="PlaceObject3Tag" depth="13" characterId="4" placeFlagHasCharacter="true" '
                     'placeFlagHasVisible="true" visible="0"/>')
        graph = dressup.parse_sprite_graph(self.path)
        playback = {"nestedAnimation": {"autoPlayingDescendants": dressup.animated_descendants(graph, {}, 10)}}
        layers, _, removed, unsupported, _ = dressup.nested_layer_plans(graph, playback)
        self.assertEqual([layer["placementPath"][-1]["depth"] for layer in layers], [13, 15, 17])
        self.assertEqual([layer["matrix"]["tx"] for layer in layers], [0, 4, 8])
        self.assertEqual([layer["drawOrder"] for layer in layers], ["over"] * 3)
        self.assertEqual(removed, {(10, depth, 1, 4) for depth in (13, 15, 17)})
        self.assertFalse(unsupported)
        self.assertEqual([x["placementEffects"] for x in graph[10]["childInstances"] if x["characterId"] == 4],
                         [["HasVisible"], [], []])
        with self.assertRaisesRegex(swf_placements.PlacementError, "multiple depths"):
            icons.first_frame_instance(icons.parse_sprite_graph(self.path), 10, 4)

    def test_unknown_or_cross_frame_state_refuses_extraction(self):
        for tags, frames, message in [
            (move(2, 200), 1, "empty depth"),
            (place(2, 4) + '<item type="PlaceObject3Tag" depth="2" placeFlagMove="true" placeFlagHasFilterList="true"/>', 1, "flags"),
            (place(2, 4) + '<item type="ShowFrameTag"/>' + move(2, 100), 2, "later frames"),
            ('<item type="PlaceObject2Tag" depth="1" characterId="1" placeFlagHasClipDepth="true" clipDepth="3"/>' + place(2, 4), 1, "mask"),
        ]:
            with self.subTest(tags=tags):
                self.fixture(tags, frames)
                graph = dressup.parse_sprite_graph(self.path)
                with self.assertRaisesRegex(swf_placements.PlacementError, message):
                    swf_placements.frame1_instances(graph, 10, 4)

    def test_interleaved_static_depth_refused(self):
        self.fixture(place(1, 1) + place(2, 4) + place(3, 3))
        graph = dressup.parse_sprite_graph(self.path)
        with self.assertRaisesRegex(swf_placements.PlacementError, "interleaves"):
            dressup.nested_layer_plans(graph, {"nestedAnimation": {"autoPlayingDescendants":
                                       dressup.animated_descendants(graph, {}, 10)}})

    def test_crimson_unknown_source_refused_before_render(self):
        with self.assertRaisesRegex(ValueError, "Unreviewed Crimson Queen"):
            dressup.crimson_parent_space_frames(None, None, None, None, 812, "changed", [], 2, 10)

    def test_published_crimson_queen(self):
        root = Path(__file__).resolve().parents[1]
        manifest = json.loads((root / "launcher/web/assets/dressup/manifest.json").read_bytes())
        layers = manifest["skinKeys"]["刀-绯红女皇"]["export"]["nestedAnimation"]["layers"]
        self.assertEqual([l["placementPath"] for l in layers],
                         [[{"parent": 812, "depth": d, "generation": 1, "child": 811}] for d in (13, 15, 17)])
        self.assertEqual([(l["matrix"]["tx"], l["matrix"]["ty"]) for l in layers],
                         [(-71.25, 29.35), (-65.75, 67.6), (-66.75, 101.6)])
        self.assertEqual([l["drawOrder"] for l in layers], ["over"] * 3)
        self.assertEqual([l["frames"] for l in layers], [layers[0]["frames"]] * 3)
        self.assertEqual(len(layers[0]["frames"]), 15)
        for layer in layers:
            self.assertEqual(layer["parentSpaceRaster"]["recipe"], "crimson-filtered-placement-v1")
            source = layer["parentSpaceRaster"]["sourceMatrix"]
            self.assertEqual((source["a"], source["d"]), (0.458954, 0.258682))
            self.assertEqual((layer["matrix"]["a"], layer["matrix"]["d"]), (1.0, 1.0))
        uris = [frame["uri"] for frame in layers[0]["frames"]]
        self.assertEqual(len(set(uris)), 8)
        self.assertEqual(uris[:-1:2], uris[1::2])
        for uri in set(uris):
            with Image.open(root / "launcher/web/assets/dressup" / uri) as image:
                left, top, right, bottom = image.convert("RGBA").getchannel("A").getbbox()
                self.assertTrue(0 < left < right < image.width and 0 < top < bottom < image.height)


if __name__ == "__main__":
    unittest.main()
