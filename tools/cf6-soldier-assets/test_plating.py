"""Source-only R11 checks. These do not replace CS6 or gameplay validation."""
import json
import unittest
from lxml import etree as E
import atlas_clip
import build
import plating
import verify


class SoldierArtTests(unittest.TestCase):
    def test_all_graphic_parts_and_palettes(self):
        roles = plating.ROLES
        manifest = json.loads((build.HERE/'native-manifest.json').read_text('utf8'))
        self.assertEqual(manifest['r11Art']['precutParts'], list(atlas_clip.VARIANTS))
        palettes = {}
        for role in roles:
            for cid in (*plating.REGISTRATION, *atlas_clip.VARIANTS):
                name = plating.part_name(role, cid)
                with self.subTest(part=name):
                    document = E.parse(str(build.OWNER/'LIBRARY'/(name+'.xml')))
                    root = document.getroot()
                    self.assertEqual(root.get('name'), name)
                    self.assertEqual(root.get('symbolType'), 'graphic')
                    self.assertEqual(len(root.findall('.//x:DOMFrame', build.NS)), 1)
                    self.assertIsNone(root.find('.//x:DOMLayer[@layerType="mask"]', build.NS))
                    self.assertIsNone(root.find('.//x:DOMSymbolInstance', build.NS))
                    self.assertIsNone(root.find('.//x:script', build.NS))
                    self.assertTrue(root.findall('.//x:Edge', build.NS))
                    palettes[role,cid] = {n.get('color') for n in root.iter() if n.get('color')}
        gold = {'#D6A14A','#C68E39','#9B682B'}
        self.assertTrue(gold <= palettes['特种兵',487])
        self.assertFalse(gold & palettes['教官',487])
        for role in roles:
            self.assertIn('#C2C6A9', palettes[role,561])
            self.assertIn('#C2C6A9', palettes[role,575])
            self.assertIn('#C2C6A9', palettes[role,578])
            self.assertIn('#D2141E', palettes[role,488])
        self.assertIn('#B8453C', palettes['教官',561])
        self.assertNotIn('#B8453C', palettes['特种兵',561])

    def test_waist_material_and_masks(self):
        def load(name):
            return E.parse(str(build.OWNER/'LIBRARY'/(name+'.xml'))).getroot()

        for role in plating.ROLES:
            waist = plating.part_name(role, 489)
            base = load(waist)
            layer_names = [layer.get('name') for layer in base.findall('.//x:DOMLayer', build.NS)]
            self.assertEqual(layer_names, ['装备显隐', '按兵种携带投掷物', '保留空枪套与腰带',
                '近侧枪套范围', '主手腰挂', '腰部衣料', '远侧枪套范围', '副手腰挂'])
            role_colors = {'特种兵': ('#27313C', '#A47D43'), '教官': ('#30332F', '#524F46')}
            for group, (suffix, _) in plating.WAIST_GROUPS.items():
                name = waist+'-'+suffix
                graphic = load(name)
                _, refs = atlas_clip.contents(graphic)
                self.assertEqual([ref.get('libraryItemName') for ref in refs], [name+'-遮罩0'])
                mask, refs = atlas_clip.contents(load(name+'-遮罩0'))
                self.assertEqual(len(mask), 1)
                leaf = plating.waist_leaf(role, suffix)
                self.assertEqual([ref.get('libraryItemName') for ref in refs], [leaf])
                mask, paints = atlas_clip.contents(load(leaf))
                self.assertEqual(len(mask), 1)
                self.assertTrue(paints and all(el.tag == build.N+'DOMShape' for el in paints))
                colors = {color.get('color') for shape in paints for color in shape.iter(build.N+'SolidColor')}
                self.assertIn(role_colors[role][int(group == 'belt')], colors)
                self.assertIn('#0A090B', colors)

    def test_unchanged_mounts_and_sound(self):
        self.assertEqual(verify.verify_instructor_audio(), 9)
        self.assertTrue(all(verify.verify_instructor_melee_art().values()))
        self.assertEqual(verify.verify_library_index(), len(list((build.OWNER/'LIBRARY').rglob('*.xml'))))

    def test_six_exports_only_use_their_own_art(self):
        folder = build.OWNER/'LIBRARY'
        actions = set()
        frame_count = 0
        for role in plating.ROLES:
            waist = E.parse(str(folder/(plating.part_name(role,489)+'.xml')))
            masks = waist.findall('.//x:DOMLayer[@layerType="mask"]',build.NS)
            self.assertEqual([m.get('name') for m in masks], ['近侧枪套范围','远侧枪套范围'])
            self.assertEqual(len(waist.findall('.//x:script',build.NS)),1)
            for name in ['主手','副手','投掷物']:
                self.assertEqual(len(waist.findall('.//x:DOMSymbolInstance[@name="'+name+'"]',build.NS)),1)
        for link in (build.LINKAGE,build.SHIELD_LINKAGE,*build.elite.LINKAGES,*build.tactics.LINKAGES):
            role = '教官' if link in build.tactics.LINKAGES else '特种兵'
            prefix = 'Codex/'+role+'/'
            root = E.parse(str(folder/(prefix+link+'.xml')))
            for instance in root.findall('.//x:DOMSymbolInstance[@name="man"]',build.NS):
                name = instance.get('libraryItemName')
                self.assertTrue(name.startswith(prefix),name)
                if name in actions:
                    continue
                actions.add(name)
                doc = E.parse(str(folder/(name+'.xml')))
                keys = doc.findall('.//x:DOMFrame',build.NS)
                length = max(int(k.get('index'))+int(k.get('duration','1')) for k in keys)
                draws = [set() for _ in range(length)]
                for key in keys:
                    st = int(key.get('index'))
                    end = st + int(key.get('duration','1'))
                    for part in key.findall('x:elements/x:DOMSymbolInstance',build.NS):
                        target = part.get('libraryItemName')
                        if '/分件/' not in target:
                            continue
                        self.assertTrue(target.startswith(prefix),target)
                        code = target.rsplit('/',1)[-1].removeprefix('教官_')
                        if code.isdigit() and int(code) in plating.REGISTRATION:
                            for pose in draws[st:end]:
                                pose.add(int(code))
                self.assertTrue(all(draws),name)
                frame_count += length
        self.assertEqual((len(actions),frame_count),(38,2298))

    def test_deterministic_full_projection(self):
        symbols, _, _ = build.build_symbols()
        build.apply_audio(symbols)
        for name, symbol in symbols.items():
            with self.subTest(name=name):
                path = build.OWNER/'LIBRARY'/(name+'.xml')
                self.assertEqual(build.native.xml_bytes(symbol), path.read_bytes(), name)
        self.assertFalse(any('/共用矢量图集/' in key for key in symbols))


if __name__ == '__main__':
    unittest.main()
