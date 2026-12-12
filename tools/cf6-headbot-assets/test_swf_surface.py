"""After both CS6 publishes, verify reachable actor palettes and negative controls."""
from pathlib import Path
from unittest import TestCase, main

import build
import swf_surface


ROOT = Path(__file__).resolve().parents[2]
SCANNER = build.module('cf6_surface_scan', ROOT/'tools/swf-audit/swfscan.py')
CASES = {
    '大头机器人': ['敌人-CF6大头机器人'],
    '老头': ['敌人-CF6老头人形', '敌人-CF6老头机器人'],
}


class PublishedSurfaces(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.frames = {}
        for family, actors in CASES.items():
            owner = ROOT/'flashswf/arts/new'/('Codex' + family + '素材')
            bodies = swf_surface.read_swf(owner.with_suffix('.swf'), SCANNER, actors)
            for actor in actors:
                source = swf_surface.read_source(owner/'LIBRARY/Codex'/family, actor)
                cls.frames[actor] = source, bodies[actor]

    def test_exported_body_palette(self):
        for actor, (source, native) in self.frames.items():
            with self.subTest(actor=actor):
                report = swf_surface.compare(actor, source, native)
                self.assertEqual(report['standingFrames'], source[1])
                self.assertGreater(report['sourceColours'], 0)

    def test_swapped_skin_is_rejected_even_with_correct_clocks(self):
        for actor, (source, native) in self.frames.items():
            with self.subTest(actor=actor):
                other = next(v[1] for k, v in self.frames.items() if k != actor)
                swapped = (native[0], native[1], other[2], native[3])
                with self.assertRaisesRegex(ValueError, 'palette'):
                    swf_surface.compare(actor, source, swapped)

    def test_empty_placeholder_and_truncated_clocks_are_rejected(self):
        for actor, (source, native) in self.frames.items():
            for slot in (0, 1, 3):
                control = list(native)
                control[slot] = 0 if slot == 3 else 1
                with self.subTest(actor=actor, slot=slot), self.assertRaisesRegex(ValueError, 'body'):
                    swf_surface.compare(actor, source, control)


if __name__ == '__main__':
    main()
