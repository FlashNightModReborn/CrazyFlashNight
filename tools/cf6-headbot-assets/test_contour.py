"""Offline geometry / current-library checks. No CS6 or package writes."""
from pathlib import Path
from xml.etree import ElementTree as ET
import json
import unittest

import contour


ROOT = Path(__file__).resolve().parent
LIBRARY = ROOT.parents[1] / 'flashswf/arts/new/Codex大头机器人素材/LIBRARY/Codex/大头机器人'


def rectangle(x, y, w, h):
    return [(x, y), (x+w, y), (x+w, y+h), (x, y+h), (x, y)]


class Geometry(unittest.TestCase):
    def test_one_twip_limit_and_winding(self):
        rect = [(0, 0), (3, 0), (5, 1), (7, 0), (13, 0), (17, 0), (20, 0),
                (20, 20), (0, 20), (0, 0)]
        for path in (rect, rect[::-1]):
            out, = contour.simplify([path])
            self.assertLess(len(out), len(path))
            self.assertNotIn((5, 1), out)
            self.assertGreater(contour._area2(out) * contour._area2(path), 0)
        rect[2] = (5, 2)
        out, = contour.simplify([rect])
        self.assertIn((5, 2), out)

    def test_nested_hole_and_shared_boundary(self):
        ring = [(0,0), (5,0), (10,1), (15,0), (30,0), (40,0), (40,40), (0,40), (0,0)]
        inner = rectangle(7, 6, 20, 7)[::-1]
        a, b = contour.simplify([ring, inner])
        self.assertEqual(inner, b)
        self.assertLess(len(a), len(ring))
        self.assertTrue(contour._inside(inner[0], a))
        for shape in (rectangle(4,-5,3,6), rectangle(12,8,14,32), rectangle(26,-6,3,6)):
            self.assertEqual(contour.simplify([ring, shape]), [ring, shape])

    def test_tiny_or_open_contours(self):
        ring = [(0,0), (3,0), (5,1), (6,0), (7,0), (9,0), (10,0), (10,1), (0,1), (0,0)]
        self.assertEqual(contour.simplify([ring]), [ring])
        self.assertEqual(contour.simplify([ring[:-1]]), [ring[:-1]])

    def test_curve_rejected_before_edit(self):
        draw = ET.fromstring('<root><DOMShape><edges><Edge edges="!0 0[4 4 5 8" fillStyle0="1"/></edges></DOMShape></root>')
        with self.assertRaises(ValueError):
            contour.reduce_symbol(draw)


class NativeParts(unittest.TestCase):
    def test_art_and_debris(self):
        manifest = json.loads((ROOT/'native-manifest.json').read_text(encoding='utf8'))
        rows = {}
        for row in manifest['parts']:
            if 'nativeContours' in row:
                prefix = '死亡碎片' if 941 <= row['id'] <= 950 else '分件'
                rows[f"{prefix}/{row['id']}"] = row['nativeContours']
            for piece in row.get('pieces', []):
                rows[piece['piece'].removeprefix('Codex/大头机器人/')] = piece['nativeContours']
        self.assertEqual(len(rows), 26)
        colors = {}
        for name, stats in rows.items():
            tree = ET.parse(LIBRARY/(name + '.xml'))
            self.assertEqual(tree.getroot().get('name'), 'Codex/大头机器人/' + name)
            self.assertFalse(tree.findall('.//{*}DOMSymbolInstance'))
            self.assertFalse(tree.findall('.//{*}BitmapFill'))
            self.assertFalse(tree.findall('.//{*}DOMLayer[@layerType="mask"]'))
            self.assertEqual(stats['toleranceTwips'], 1)
            self.assertLessEqual(stats['after'], stats['before'])
            self.assertEqual(stats['after'], sum(e.get('edges').count('|') for e in tree.findall('.//{*}Edge')))
            colors[name] = {el.get('color') for el in tree.findall('.//{*}GradientEntry') + tree.findall('.//{*}SolidColor')}
        self.assertTrue({'#CEB57F', '#F81113', '#E9BB4F'} <= colors['分件/929'])
        self.assertTrue({'#CEB57F', '#F81113', '#E9BB4F'} <= set.union(*(v for k,v in colors.items() if k.startswith('躯干分裂/'))))
        for name in ('分件/939', '分件/940'):
            self.assertIn('#8A7048', colors[name])
        standing = sum(rows['分件/' + str(i)]['after'] for i in (928, 928, 929, 930, 931, 932))
        self.assertLess(standing, 58490 * .60)  # R3 standing artwork, depth-expanded once per placement


if __name__ == '__main__':
    unittest.main()
