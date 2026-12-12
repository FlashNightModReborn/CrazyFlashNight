"""Offline structural checks for the edited R11 body and its unchanged attachments."""
import hashlib
import json
import unittest
from lxml import etree as E
import build as b


def owned(name):
    return b.OWNER/'LIBRARY'/(name+'.xml')


def read(name):
    return E.parse(str(owned(name)), b.PARSER).getroot()


def matrix(node):
    item = node.find('x:matrix/x:Matrix', b.NS)
    return b.vector.geo.matrix(item.attrib if item is not None else {})


class BladebotArtTests(unittest.TestCase):
    def test_projection_and_timeline_identity(self):
        b.native.guard_overwrite_allowed(False)
        symbols, _, stats = b.build_symbols()
        b.audio.apply(symbols,b.OWNER,b.native.make_sparse_layer)
        original = json.loads((b.HERE/'native-manifest.json').read_text('utf8'))
        self.assertEqual(original['parts'], stats)
        self.assertEqual(original['r11Art'], b.art.receipt())
        for name, document in symbols.items():
            with self.subTest(symbol=name):
                self.assertEqual(hashlib.sha256(b.native.xml_bytes(document)).hexdigest(), b.sha(owned(name)))
        self.assertEqual(len(symbols)+1,len(original['outputs']))

    def test_graphics_only(self):
        for cid in (*b.art.BODY,*b.art.FRAGMENTS):
            name = b.art.part_name(b,cid)
            document = read(name)
            self.assertEqual(len(document.findall('.//x:DOMFrame',b.NS)),1)
            self.assertIsNone(document.find('.//x:DOMLayer[@layerType="mask"]',b.NS))
            self.assertIsNone(document.find('.//x:DOMSymbolInstance',b.NS))
            self.assertIsNone(document.find('.//x:script',b.NS))
            self.assertTrue(document.findall('.//x:Edge',b.NS))
        for leaf, expected in b.art.EFFECTS.items():
            self.assertEqual(b.sha(owned(b.PREFIX+'机械爆裂/'+leaf)),expected)

    def test_actions_and_planted_tips(self):
        tips = {'890':(-3,204), '894':(2.55,203.45)}
        for cid, point in tips.items():
            doc = read(b.PREFIX+'分件/'+cid)
            points = [segment[-1] for edge in doc.findall('.//x:Edge',b.NS)
                      for segment in b.vector.geo.segments(edge.get('edges'))]
            self.assertIn(point, points)
            self.assertEqual(max(y for x,y in points),point[1])
            occlusion = E.parse(str(b.ARCHIVE/'parts'/(cid+'.svg'))).find('.//{*}clipPath/{*}path')
            old = [s[-1] for _, segments, _ in b.vector.base.primitive(occlusion) for s in segments]
            self.assertIn(point,old)
        root = read(b.PREFIX+b.LINKAGE)
        bodies = {item.get('libraryItemName'):item for item in
                  root.findall('.//x:DOMSymbolInstance[@name="man"]',b.NS)}
        self.assertEqual(len(bodies),10)
        live = {b.art.part_name(b,cid) for cid in (*b.art.BODY,*b.art.FRAGMENTS)}
        total = 0
        for name, placement in bodies.items():
            body = read(name)
            frames = body.findall('.//x:DOMFrame',b.NS)
            length = max(int(k.get('index'))+int(k.get('duration','1')) for k in frames)
            total += length
            contents = [set() for _ in range(length)]
            feet = [[] for _ in range(length)]
            for key in frames:
                begin = int(key.get('index'))
                end = begin + int(key.get('duration','1'))
                for item in key.findall('x:elements/x:DOMSymbolInstance',b.NS):
                    ref = item.get('libraryItemName')
                    if ref not in live:
                        continue
                    cid = ref.rsplit('/',1)[-1]
                    m = b.vector.base.mul(matrix(placement),matrix(item))
                    if abs(m[0]*m[3]-m[1]*m[2]) < 1e-8:
                        continue
                    for i in range(begin,end):
                        contents[i].add(cid)
                        if cid in tips:
                            feet[i].append(b.vector.base.point(tips[cid],m)[1])
            self.assertTrue(all(contents),name)
            if name == b.PREFIX+'动作/站立':
                self.assertEqual(length,20)
                # R8 moves the closest foot by 0.0511 logical pixels over its
                # authored breathing cycle. Match all original placements,
                # rather than forcing a flat y=0 and altering that motion.
                prior = E.parse(str(b.R8_BAKED/'act__站立.xml'))
                reference = [[] for _ in range(length)]
                root_matrix = (1,0,0,1,22.5,-120.582516)
                self.assertEqual(matrix(placement),root_matrix)
                for key in prior.findall('.//x:DOMFrame',b.NS):
                    begin = int(key.get('index'))
                    end = begin + int(key.get('duration','1'))
                    for item in key.findall('x:elements/x:DOMSymbolInstance',b.NS):
                        cid = item.get('libraryItemName').rsplit('/',1)[-1]
                        if cid in tips:
                            m = b.vector.base.mul(root_matrix,matrix(item))
                            for i in range(begin,end):
                                reference[i].append(b.vector.base.point(tips[cid],m)[1])
                self.assertTrue(all(len(points)==4 for points in feet))
                self.assertEqual(feet,reference)
        self.assertEqual(total,356)


if __name__=='__main__':
    unittest.main()
