"""Static tests for the elder's native surfaces, phase and heavy-beam turn."""
import json
import math
import re
import unittest
from collections import Counter
from lxml import etree as E

import build
import verify


LIBRARY = build.OWNER / 'LIBRARY' / build.PREFIX
# Local coordinates of the existing R7 feet, heads and torsos, in twips.
BOUNDS = {
    961: (-696, -196, 1499, 1212), 982: (-711, -216, 1499, 1209),
    963: (-503, -1476, 935, 431), 989: (-448, -1485, 932, 415),
    958: (-1482, -4011, 1530, 430), 978: (-2862, -5150, 1534, 433),
}


def placed_parts(tree, frame):
    names = []
    for key in tree.findall('.//{*}DOMFrame'):
        start = int(key.get('index', '0'))
        if start <= frame-1 < start + int(key.get('duration', '1')):
            for instance in key.findall('./{*}elements/{*}DOMSymbolInstance'):
                name = instance.get('libraryItemName')
                if name.startswith(build.PREFIX + '分件/'):
                    names.append(int(name.split('/')[-1]))
    return Counter(names)


class ElderArt(unittest.TestCase):
    def test_parts_and_anchors(self):
        manifest = json.loads((build.HERE/'native-manifest.json').read_text(encoding='utf8'))
        parts = {row['id']: row['nativeContours'] for row in manifest['parts'] if 'nativeContours' in row}
        self.assertEqual(set(parts), {cid for form in build.FORMS.values() for cid in form['parts']})
        for cid, counts in parts.items():
            with self.subTest(cid=cid):
                tree = E.parse(str(LIBRARY/f'分件/{cid}.xml'))
                self.assertFalse(tree.findall('.//{*}DOMLayer[@layerType="mask"]'))
                self.assertFalse(tree.findall('.//{*}BitmapFill'))
                self.assertFalse(tree.findall('.//{*}Actionscript'))
                edges = [x.get('edges') for x in tree.findall('.//{*}Edge')]
                self.assertEqual(counts['after'], sum(s.count('|') for s in edges))
                self.assertEqual(counts['toleranceTwips'], 1)
                if cid in BOUNDS:
                    pts = [tuple(map(int, point)) for s in edges for point in re.findall(r'[!|](-?\d+) (-?\d+)', s)]
                    xs, ys = zip(*pts)
                    self.assertEqual((min(xs), min(ys), max(xs), max(ys)), BOUNDS[cid])
        for form, budget in [('human', 87452), ('robot', 120631)]:
            pose = E.parse(str(LIBRARY/f"{form}/动作/{build.FORMS[form]['stand']}.xml"))
            instances = placed_parts(pose, 1)
            # 484 is an unchanged original curve drawing outside the clipped set.
            edges = sum(count * parts[cid]['after'] for cid, count in instances.items() if cid != 484)
            self.assertLess(edges, budget / 2)

    def test_transformation(self):
        phase = E.parse(str(LIBRARY/'变身/角色演出.xml'))
        for frame in range(1, 94):
            parts = placed_parts(phase, frame)
            self.assertEqual(parts[963], int(frame < 18))
            self.assertEqual(parts[989], int(frame >= 18))
            self.assertEqual(parts[958], int(frame < 28))
            self.assertEqual(parts[978], int(frame >= 28))
            self.assertEqual(parts[986], int(frame >= 49))
            self.assertEqual(parts[961], 2 if frame < 55 else 0)
            self.assertEqual(parts[982], 2 if frame >= 55 else 0)
        handoff = [x for x in phase.findall('.//{*}DOMFrame')
                   if 'elderSpawnRobot(this)' in ''.join(x.itertext())]
        self.assertEqual([x.get('index') for x in handoff], ['92'])

    def test_turn_shapes_and_material(self):
        entries = {}
        keys = build.beam_motion.turn_plates(build.native, entries)
        self.assertEqual(len(keys), 174)
        name = build.PREFIX + '重束/转面画稿'
        new = (build.OWNER/'LIBRARY'/(name+'.xml')).read_bytes()
        baseline = build.native.xml_bytes(entries[name])
        # Keep every outline and every isolated paint in its authored order.
        def neutral(data):
            return re.sub(rb'(<SolidColor color=")#[0-9A-Fa-f]{6}', rb'\1#000000', data)
        build.surface.update_turn_colors(entries[name], build.beam_motion.ART/'turn-plates.svgz')
        indexed = build.native.xml_bytes(entries[name])
        self.assertNotEqual(baseline, indexed)
        self.assertEqual(neutral(baseline), neutral(indexed))
        before = E.fromstring(indexed).findall('.//{*}DOMFrame')
        shape = entries[name]
        build.turn_r9.apply(shape, keys, build.beam_motion.ART/'turn-r9.svg', build.native)
        r9 = E.fromstring(build.native.xml_bytes(shape)).findall('.//{*}DOMFrame')
        build.r10_head.apply_art(shape, keys, build.beam_motion.ART/'turn-r10-head.svg', build.turn_r9)
        self.assertEqual(build.native.xml_bytes(shape), new)
        after = E.fromstring(new).findall('.//{*}DOMFrame')
        self.assertEqual(len(after), 174)
        changed_heads = {i for i, (a, b) in enumerate(zip(r9, after, strict=True))
                         if E.tostring(a) != E.tostring(b)}
        self.assertEqual(changed_heads, {keys[k] for k in build.r10_head.REDRAW})
        for old, changed in zip(before, after, strict=True):
            self.assertEqual(old.attrib, changed.attrib)
            self.assertEqual(build.turn_r9.bounds(old), build.turn_r9.bounds(changed))
            self.assertNotEqual(neutral(E.tostring(old)), neutral(E.tostring(changed)))
            self.assertTrue(all(x.get('isDrawingObject') == 'true' for x in changed.iterfind('.//{*}DOMShape')))
        poses = build.beam_motion.load()['frames']
        self.assertEqual(len(poses), 205)
        self.assertEqual(sum(any(isinstance(p[1], str) for p in pose['parts']) for pose in poses), 79)

        # Every perspective key must land on its own plate, including
        # mirrored equipment and poses with two copies of the same leg.
        actual = [Counter() for _ in poses]
        for child in ('core', 'gun', 'upper', 'hand'):
            tree = E.parse(str(LIBRARY/f'重束/{child}.xml'))
            frames = tree.findall('.//{*}DOMFrame')
            self.assertEqual(len(frames), 205)
            for i, f in enumerate(frames):
                self.assertEqual(int(f.get('index', '0')), i)
                for inst in f.iterfind('.//{*}DOMSymbolInstance'):
                    ref = inst.get('libraryItemName')
                    if ref == name:
                        self.assertEqual(inst.get('loop'), 'single frame')
                        actual[i][int(inst.get('firstFrame', '0'))] += 1
        expected = [Counter(keys[p[1]] for p in pose['parts'] if isinstance(p[1], str)) for pose in poses]
        self.assertEqual(expected, actual)
        self.assertEqual(sum(actual, Counter()).keys(), set(range(174)))

    def test_turn_rig(self):
        # Compare all four 205-key timelines plus the parent occlusion stack,
        # including each registration, signed matrix, colour and firstFrame.
        parts = {cid: build.PREFIX+'分件/'+str(cid)
                 for cid in build.FORMS['robot']['parts']}
        generated = {}
        data = build.sweep_motion()
        self.assertEqual(data['banks'], {'side': [107, 126], 'front': [127, 152],
                                         'sky': [153, 179], 'far': [180, 205]})
        build.beam_motion.pose_libraries(build.native, generated, parts, data)
        for slot in ('core', 'gun', 'upper', 'hand', '姿势架'):
            with self.subTest(slot=slot):
                key = build.PREFIX+'重束/'+slot
                expected = build.native.xml_bytes(generated[key])
                saved = (LIBRARY/'重束'/(slot+'.xml')).read_bytes()
                if slot == 'core':
                    rear = build.beam_motion.ART/'rear.svg'
                    plain = build.rear_r9.strip_verified(E.fromstring(saved, build.PARSER), rear,
                                                         build.native, build.turn_r9)
                    self.assertEqual(build.native.xml_bytes(plain), expected)
                    self.assertEqual(set(build.rear_r9.POSES), set(range(188, 198)))
                    build.rear_r9.apply(generated[key], rear, build.native, build.turn_r9)
                    self.assertEqual(saved, build.native.xml_bytes(generated[key]))
                else:
                    self.assertEqual(saved, expected)
        rig = generated[build.PREFIX+'重束/姿势架']
        self.assertEqual([layer.get('name') for layer in rig.iterfind('.//{*}DOMLayer')],
                         ['gun', 'hand', 'upper', 'core', 'rearGun'])

    def test_sweep_tracks(self):
        old = build.beam_motion.load()
        new = build.sweep_motion()
        self.assertEqual(old['frames'][:106], new['frames'][:106])
        self.assertEqual(old['banks'], new['banks'])
        lower = set()
        for key, (a, b) in enumerate(zip(old['frames'], new['frames'], strict=True), 1):
            self.assertEqual(a['depth'], b['depth'])
            self.assertEqual(a['guide'][:6], b['guide'][:6])
            self.assertTrue(0 <= b['guide'][6] <= 1)
            for x, y in zip(a['parts'], b['parts'], strict=True):
                self.assertEqual(x[:2], y[:2])
                if x[0] in (978, 986, 987, 988) or (key <= 126 and x[0] == 982):
                    self.assertEqual(x, y)
            if 107 <= key <= 126:
                lower.add(tuple(tuple(p) for p in b['parts'] if 979 <= p[0] <= 983))
        self.assertEqual(len(lower), 20)

    def test_sweep_arcs(self):
        poses = build.sweep_motion()['frames']

        def parts(key, pid):
            return [p for p in poses[key-1]['parts'] if p[0] == pid]

        # Check within each bank. K152 -> K153 is not a playback transition.
        for start, end in ((119, 124), (133, 134), (139, 145), (184, 204)):
            for k in range(start, end):
                a, b = [parts(n, 984)[0] for n in (k, k+1)]
                diff = math.atan2(b[3], b[2]) - math.atan2(a[3], a[2])
                self.assertLess(abs(math.remainder(diff, math.tau)), math.radians(45), k)
        for k in (133, 142, 187, 189, 198):
            a, b = [parts(n, 985)[0] for n in (k, k+1)]
            self.assertLess(math.dist(a[6:], b[6:]), 7, k)
        for start in (138, 191):
            # Both the front and the rear step keep the same support boot.
            swing = [min(foot[6] for foot in parts(i, 982)) for i in range(start, start+6)]
            self.assertTrue(all(a > b for a, b in zip(swing, swing[1:])))
        knees = [(-r[6], r[7]) for r in parts(114, 983)]
        for k in (152, 179, 205):
            self.assertEqual([tuple(r[6:]) for r in parts(k, 983)], knees)

    def test_optics(self):
        verify.check_beam_optics()


if __name__ == '__main__':
    unittest.main()
