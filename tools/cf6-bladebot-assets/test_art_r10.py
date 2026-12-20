"""Offline structural checks for the edited R11 body and its unchanged attachments."""
import hashlib
import re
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

    def test_a06_leaf_selection(self):
        for cid in b.zodiac.IDS:
            selector = read(b.PREFIX+'分型/星轨_'+str(cid))
            frames = selector.findall('.//x:DOMFrame',b.NS)
            modes = ('delta','gamma','beta','alpha','XIII',*b.zodiac.EXTRA.get(cid,()))
            self.assertEqual(len(frames),len(modes))
            for skin,frame in zip(modes,frames):
                uses_skin = skin == 'XIII' or skin in modes[5:] or (
                    skin=='gamma' and cid in (892,897) or skin=='alpha' and cid in (892,899)
                    or skin=='beta' and (cid==898 or cid>=916))
                expected = (b.PREFIX+'黄道分件/'+skin+'_'+str(cid) if uses_skin
                            else b.PREFIX+('分件/' if cid<=900 else '死亡碎片/')+str(cid))
                self.assertEqual(frame.find('.//x:DOMSymbolInstance',b.NS).get('libraryItemName'),expected)
                self.assertTrue(owned(expected).is_file())
                self.assertIn('stop()',frame.find('.//x:script',b.NS).text)
        for path in (b.OWNER/'LIBRARY'/b.PREFIX/'动作').glob('*.xml'):
            doc = E.parse(str(path),b.PARSER)
            self.assertFalse(doc.findall('.//x:filters',b.NS),path)
            refs = [e.get('libraryItemName') for e in doc.findall('.//x:DOMSymbolInstance',b.NS)]
            self.assertEqual(sum(r.endswith('/牙通牙') for r in refs),int(path.stem=='横扫'))
            is_beam = path.stem == '波属性光束'
            self.assertEqual(any(r.endswith('/分件/903') for r in refs), is_beam, path)
            self.assertEqual(any(r.endswith('/特效/元件 6') for r in refs), is_beam, path)
            self.assertFalse(any(r.endswith(('/掠刃','/回旋风痕')) for r in refs))
            self.assertFalse(any(n.get('name') in ('bladeOuter','bladeWake')
                                 for n in doc.findall('.//x:DOMSymbolInstance',b.NS)))
            self.assertFalse(any('/死亡碎片/' in r or re.search('/分件/(89[0-9]|900)$',r) for r in refs))
        beam = read(b.PREFIX+'分件/905')
        b_frames = beam.findall('./x:timeline/x:DOMTimeline/x:layers/x:DOMLayer/x:frames/x:DOMFrame',b.NS)
        self.assertEqual(len(b_frames),2)
        cyan_colors = {e.get('color') for e in b_frames[0].findall('.//x:GradientEntry',b.NS)}
        red_colors = {e.get('color') for e in b_frames[1].findall('.//x:GradientEntry',b.NS)}
        self.assertIn('#F6FFFF',cyan_colors)
        self.assertIn('#38E8FF',cyan_colors)
        self.assertIn('#FFF9EE',red_colors)
        self.assertIn('#FF1C3A',red_colors)
        self.assertNotIn('#FF0066',cyan_colors | red_colors)
        wrapper = read(b.PREFIX+'分件/可瞄准光束')
        w_layers = list(b.art.layers(wrapper,b.NS))
        self.assertEqual([l.get('name') for l in w_layers],['枪口爆闪','螺旋与激波','主光柱'])
        self.assertEqual(len(w_layers[0].findall('./x:frames/x:DOMFrame',b.NS)),24)
        self.assertEqual(len(w_layers[2].findall('./x:frames/x:DOMFrame',b.NS)),24)
        charge = read(b.PREFIX+'特效/光束蓄力')
        self.assertEqual(len(charge.findall('./x:timeline/x:DOMTimeline/x:layers/x:DOMLayer/x:frames/x:DOMFrame',b.NS)),24)

    def test_original_blade_trajectory_and_inks(self):
        def track(layer):
            return [(int(f.get('index')),matrix(n)) for f in layer.findall('./x:frames/x:DOMFrame',b.NS)
                    for n in f.findall('./x:elements/x:DOMSymbolInstance',b.NS)]

        spin = read(b.PREFIX+'特效/旋转刀光')
        source = E.parse(str(b.R8_BAKED/'ext__特效__旋转刀光.xml'),b.PARSER).getroot()
        layers = b.art.layers(spin,b.NS)
        self.assertEqual([n.get('name') for n in layers],
                         ['外弧残影','贴刀残影','刀身残影','外弧刀光','贴刀光','图层_2'])
        for layer,old in zip(layers,list(b.art.layers(source,b.NS))):
            self.assertEqual(track(layer),track(old))
        self.assertEqual({e.get('libraryItemName') for e in spin.findall('.//x:DOMSymbolInstance',b.NS)},
                         {b.PREFIX+'分型/星轨_899',b.PREFIX+'特效/刀光',b.PREFIX+'特效/刀光残影',
                          b.PREFIX+'特效/刀身残影',b.PREFIX+'特效/刀光外弧',b.PREFIX+'特效/刀光外弧残影'})
        self.assertFalse(spin.findall('.//x:filters',b.NS))
        for sym_name, count, blank_first in [
            ('特效/刀光',3,False),('特效/刀光残影',3,False),('特效/刀身残影',3,False),
            ('特效/刀光外弧',5,True),('特效/刀光外弧残影',5,True),('特效/旋冲气流',7,True),
        ]:
            sym = read(b.PREFIX+sym_name)
            self.assertFalse(sym.findall('.//x:filters',b.NS),sym_name)
            flist = sym.findall('./x:timeline/x:DOMTimeline/x:layers/x:DOMLayer/x:frames/x:DOMFrame',b.NS)
            self.assertEqual(len(flist),count,sym_name)
            if blank_first:
                self.assertFalse(flist[0].findall('x:elements/*',b.NS),sym_name)
        heavy = read(b.PREFIX+'分件/909').findall('./x:timeline/x:DOMTimeline/x:layers/x:DOMLayer/x:frames/x:DOMFrame',b.NS)
        self.assertEqual(len(heavy),9)
        cleave = read(b.PREFIX+'动作/重劈')
        chops = cleave.findall('.//x:DOMSymbolInstance[@name="bladeChop"]',b.NS)
        self.assertEqual([int(c.getparent().getparent().get('index')) for c in chops],[19,20,21])
        for name in ('特效/刀光','特效/刀光外弧','特效/刀光外弧残影','特效/旋冲气流','特效/属性外沿',
                     '特效/光束蓄力','分件/可瞄准光束','特效/元件 6','分件/903','分件/909'):
            doc = read(b.PREFIX+name)
            for fr in doc.findall('.//x:DOMFrame',b.NS):
                shapes = fr.findall('x:elements/x:DOMShape',b.NS)
                if len(shapes) > 1:
                    self.assertTrue(all(s.get('isDrawingObject')=='true' for s in shapes),name)
        # Guard against AVM1 isScriptMoved matrix freeze on rotating spin clips.
        phase_src = (b.HERE/'BladebotPhase.as').read_text('utf-8-sig')
        self.assertNotRegex(phase_src, r'\b(?:arc|arcG|edge|ghost|bg)\._(?:alpha|x|y|xscale|yscale|rotation)\s*=')
        for name in ('特效/掠刃','特效/回旋风痕','特效/刀光·青','特效/刀光·绯','特效/光束枪口'):
            self.assertFalse(owned(b.PREFIX+name).exists(),name)

    def test_vortex_source_frames_and_render_budget(self):
        key = '特效/特效与子弹/牙通牙/牙通牙'
        wind = read(b.PREFIX+key)
        source = E.parse(str(b.R8_BAKED/('ext__'+key.replace('/','__')+'.xml')),b.PARSER)
        sweep = read(b.PREFIX+'动作/横扫')
        inst, = sweep.findall('.//x:DOMSymbolInstance[@name="bladeWind"]',b.NS)
        origin = E.parse(str(b.R8_BAKED/'act__横扫.xml'),b.PARSER)
        orig, = [el for el in origin.findall('.//x:DOMSymbolInstance',b.NS)
                 if el.get('libraryItemName')==b.PREFIX+key]
        self.assertEqual(matrix(inst),matrix(orig))
        frame = inst.getparent().getparent()
        self.assertEqual((frame.get('index'),frame.get('duration')),('15','65'))
        self.assertFalse(wind.findall('.//x:GlowFilter',b.NS))
        self.assertEqual(wind.findall('.//x:script',b.NS)[0].text,'stop();')
        for el in wind.findall('.//x:Color',b.NS):
            # Flash CS6 silently ignores alphaMultiplier when paired with tintMultiplier.
            self.assertFalse(el.get('tintMultiplier') and el.get('alphaMultiplier'))
        for el in wind.findall('.//*[@blendMode]',b.NS):
            self.assertEqual(el.get('symbolType'),'movie clip')
        def placements(root):
            frames = {}
            for f in root.findall('.//x:DOMFrame',b.NS):
                for node in f.findall('x:elements/x:DOMSymbolInstance',b.NS):
                    self.assertEqual(f.get('duration','1'),'1')
                    frames.setdefault(int(f.get('index')),[]).append(node)
            return frames
        old, new = placements(source),placements(wind)
        self.assertNotIn(0,new)
        self.assertEqual(set(new),{i-3 for i in old} | {i-3+65 for i in old})
        for index, nodes in new.items():
            self.assertLessEqual(len(nodes),20)
            self.assertLessEqual(sum(len(n.findall('x:filters/*',b.NS)) for n in nodes),1)
            src_idx = index+3 if index<=65 else index-65+3
            valid_refs = set()
            for n in old[src_idx]:
                name = n.get('libraryItemName')
                leaf, = read(name).findall('.//x:DOMSymbolInstance',b.NS)
                valid_refs.add(name)
                valid_refs.add(leaf.get('libraryItemName'))
            for n in nodes:
                self.assertIn(n.get('libraryItemName'),valid_refs)

    def test_element_signals_use_blank_defaults(self):
        lamp = read(b.PREFIX+'特效/属性外沿')
        flist = lamp.findall('./x:timeline/x:DOMTimeline/x:layers/x:DOMLayer/x:frames/x:DOMFrame',b.NS)
        self.assertEqual(len(flist),32)
        self.assertFalse(flist[0].findall('x:elements/*',b.NS))
        for frame in flist[1:]:
            self.assertTrue(frame.findall('x:elements/*',b.NS))
            self.assertFalse(frame.findall('.//x:filters',b.NS))
        for label,hit,sides,dur in [('横扫',76,'FB',20),('旋刃冲刺',50,'F',17),('重劈',23,'F',20)]:
            body = read(b.PREFIX+'动作/'+label)
            lamps = [n for n in body.findall('.//x:DOMSymbolInstance',b.NS)
                     if n.get('name','').startswith('bladeLamp')]
            self.assertEqual(sorted(n.get('name')[-1] for n in lamps),sorted(sides))
            for lamp in lamps:
                key = lamp.getparent().getparent()
                self.assertEqual((int(key.get('index'))+1,int(key.get('duration'))),(hit-12,dur))

    def test_routes_and_star_slots(self):
        source = (b.ROOT/'scripts/类定义/org/flashNight/gesh/string/Cf6NameRandomizer.as').read_text('utf-8-sig')
        slots = {key:list(map(int,values.split(','))) for key,values in
                 re.findall(r'(A\d+_\d+):\[([\d,]+)\]',source)}
        self.assertEqual(sorted(code for row in slots.values() for code in row),
                         [100*phase+sign for phase in range(1,5) for sign in range(12)])
        for route in ('sting','type61'):
            book = json.loads((b.ROOT/f'data/stages/books/cf6-{route}.runtime.json').read_text('utf-8-sig'))
            regular, elite = {}, []
            for m in book['maps']:
                if not any(tag in str(m) for tag in ('兵种465','兵种482')):
                    continue
                for num,wave in enumerate(m['stage']['Wave']['SubWave'],1):
                    key = m['id']+'_'+str(num)
                    entries = (wave.get('EnemyGroup') or {}).get('Enemy') or []
                    for entry in ([entries] if isinstance(entries,dict) else entries):
                        if entry.get('Type')=='兵种465':
                            regular[key]=regular.get(key,0)+int(entry['Quantity'])
                        if entry.get('Type')=='兵种482':
                            elite.extend([key]*int(entry['Quantity']))
            self.assertEqual(regular,{k:len(v) for k,v in slots.items()},route)
            self.assertEqual(elite,['A20_5'])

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
        live = {b.PREFIX+'分型/星轨_'+str(cid): str(cid) for cid in b.zodiac.IDS}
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
                    cid = live[ref]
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
