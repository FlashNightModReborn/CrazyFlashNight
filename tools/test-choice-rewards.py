"""Authoring failures that could make a choice impossible or misleading in game."""
import copy
import collections
import json
import unittest
import importlib.util
from unittest.mock import patch
import xml.etree.ElementTree as ET
from choice_reward_catalog import ROOT, SOURCE, load, validate, validate_loadout, item_catalog, runtime_catalog, resolve_book_choices, merge_catalogs


class ChoiceCatalogTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.catalog = validate(json.loads(SOURCE.read_text(encoding='utf-8')))

    def generated_outputs(self, catalog=None):
        spec = importlib.util.spec_from_file_location('choice_reward_builder', ROOT/'tools/build-choice-rewards.py')
        builder = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(builder)
        if catalog is None:
            return builder, builder.outputs()
        with patch.object(builder, 'load', return_value=catalog):
            return builder, builder.outputs()

    def test_runtime_projection_equals_authoritative_rows(self):
        builder, outputs = self.generated_outputs()
        expected = runtime_catalog(load())
        self.assertEqual(json.loads(outputs[builder.RUNTIME]), expected)
        self.assertEqual(len(expected), 28)
        self.assertEqual(outputs[builder.XML], builder.XML.read_bytes())
        self.assertEqual(outputs[builder.MERGED], builder.MERGED.read_bytes())
        self.assertLess(len(outputs[builder.AS2]), 4096)

    def test_runtime_projection_preserves_escaped_text(self):
        catalog = copy.deepcopy(load())
        catalog['pools'][0]['title'] = '中文 "quoted" \\ path\nnext line'
        builder, outputs = self.generated_outputs(catalog)
        self.assertEqual(json.loads(outputs[builder.RUNTIME]), runtime_catalog(catalog))

    def fragment(self):
        return {'schema':'choice-rewards.v1', 'bundles':[
            {'id':'cf6.supply.'+str(i), 'name':'TEST '+str(i), 'title':'TEST', 'description':'TEST ONLY',
             'grade':'low', 'items':[{'itemName':'普通hp药剂','quantity':i+1}]} for i in range(3)],
            'pools':[{'id':'cf6.supply', 'version':1, 'title':'TEST ONLY', 'itemName':'CF6 TEST ONLY',
                      'scope':{'kind':'book','bookId':'cf6-sting'}, 'maxItemLevel':60, 'chooseCount':1,
                      'rerolls':0, 'groups':[{'id':'supplies','draw':2,'entries':[
                          {'bundleId':'cf6.supply.'+str(i),'weight':1} for i in range(3)]}]}]}

    def test_explicit_chapter_merge_preserves_legacy_rows_and_runtime(self):
        merged = merge_catalogs(self.catalog, [('cf6-sting', self.fragment())])
        self.assertEqual(merged['bundles'][:len(self.catalog['bundles'])], self.catalog['bundles'])
        self.assertEqual(runtime_catalog(merged)[:len(self.catalog['pools'])], runtime_catalog(self.catalog))
        self.assertEqual(runtime_catalog(merged)[-1]['scope'], {'kind':'book','bookId':'cf6-sting'})
        validate(load())

    def test_chapter_merge_rejects_foreign_scope_namespace_and_price(self):
        for mutate in [lambda f:f['pools'][0]['scope'].update(bookId='repair-campus'),
                       lambda f:f['pools'][0].update(id='campus.supply'),
                       lambda f:f['bundles'][0].update(kCost=300),
                       lambda f:f['pools'][0].update(itemName='普通hp药剂'),
                       lambda f:f['pools'][0].update(itemName=self.catalog['pools'][0]['itemName'])]:
            fragment=self.fragment();mutate(fragment)
            with self.assertRaises(ValueError): merge_catalogs(self.catalog,[('cf6-sting',fragment)])

    def test_chapter_merge_rejects_duplicate_fragment(self):
        with self.assertRaises(ValueError):
            merge_catalogs(self.catalog,[('cf6-sting',self.fragment()),('cf6-sting',self.fragment())])

    def reject(self, mutate):
        data = copy.deepcopy(self.catalog)
        mutate(data)
        with self.assertRaises(ValueError):
            validate(data)

    def test_current_book_checkpoints_resolve_only_their_pool(self):
        book = resolve_book_choices(json.loads((ROOT/'data/stages/books/repair-campus.json').read_text('utf-8')))
        self.assertEqual(len(book['buildChoices']), 2)
        for checkpoint, pool in zip(book['buildChoices'], self.catalog['pools']):
            self.assertEqual(checkpoint['choiceItem'], pool['itemName'])
            self.assertEqual(len(checkpoint['options']), 4)
            self.assertTrue(3 <= sum(g['draw'] for g in pool['groups']) <= 4)

    def test_revive_coin_is_a_single_advanced_candidate_not_legacy_crafting(self):
        pools = runtime_catalog(self.catalog)
        coins = [(i, option) for i,p in enumerate(pools) for g in p['groups'] for option in g['entries']
                 if any(e['itemName']=='复活币' for e in option['entries'])]
        self.assertEqual(len(coins),1)
        self.assertEqual(coins[0][0],1)
        self.assertEqual(coins[0][1]['entries'],[{'itemName':'复活币','quantity':1}])
        book = resolve_book_choices(json.loads((ROOT/'data/stages/books/repair-campus.json').read_text('utf-8')))
        self.assertEqual(sum(1 for c in book['buildChoices'] if c['poolId']==pools[1]['id']),1)
        self.assertTrue(all('items' not in option for c in book['buildChoices'] for option in c['options']))

    def test_runtime_supplies_include_real_underbarrel_ammunition(self):
        pools = runtime_catalog(self.catalog)
        option = next(e for g in pools[0]['groups'] for e in g['entries'] if e['id'] == 'campus.initial.2')
        contents = {e['itemName']: e['quantity'] for e in option['entries']}
        self.assertEqual(contents['M203榴弹发射器'], 1)
        self.assertEqual(contents['榴弹弹药'], 6)

    def test_short_gun_loadouts_deliver_two_independent_weapons(self):
        items = item_catalog()
        cards = {e['id']: e for p in runtime_catalog(self.catalog) for g in p['groups'] for e in g['entries']}
        for bundle in self.catalog['bundles']:
            if 'weapon' not in bundle or items[bundle['weapon']].findtext('use') != '手枪': continue
            entries = cards[bundle['id']]['entries']
            guns = [e for e in entries if e['itemName'] == bundle['weapon']]
            self.assertEqual([e['quantity'] for e in guns], [1, 1])
            self.assertIsNot(guns[0], guns[1])
            for name in bundle['mods']:
                self.assertEqual(next(e['quantity'] for e in entries if e['itemName'] == name), 2)
        self.assertEqual(next(e['quantity'] for e in cards['campus.initial.1']['entries'] if e['itemName'] == '冲锋枪通用弹药'), 24)
        self.assertEqual(next(e['quantity'] for e in cards['campus.advanced.2']['entries'] if e['itemName'] == '榴弹弹药'), 24)

    def test_weapon_count_cannot_substitute_for_enhancement_or_half_a_pair(self):
        for count in [1, 0, 3, True]:
            self.reject(lambda d: d['bundles'][0].update(weaponCount=count))
        self.reject(lambda d: d['bundles'][1].update(weaponCount=2))

    def test_cf6_historical_pools_keep_wide_sampling_without_later_forms(self):
        import importlib.util
        path=ROOT/'tools/cf6-roguelike-content/build-sting-fragments.py'
        spec=importlib.util.spec_from_file_location('cf6_fragments',path)
        module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
        fragment=module.build_choice_fragment(module.load_item_index(),set(),[])
        merged=merge_catalogs(self.catalog,[('cf6-sting',fragment)])
        self.assertLessEqual(len(merged['bundles']),256)
        self.assertTrue(all(p['groups'][0]['draw']==3 and 3<len(p['groups'][0]['entries'])<=32 for p in fragment['pools']))
        allowed=set(module.weapon_pools.source()['historicalPolicy']['acceptedWeaponNames'])
        self.assertTrue(all(b['weapon'] in allowed and 'weaponTier' not in b for b in fragment['bundles'] if 'weapon' in b))
        technical=module.weapon_pools.instances()
        self.assertEqual(sum('weaponTier' in row for row in technical),35)
        self.assertTrue(any(row['weapon']=='钛合金QJZ171' for row in technical))
        self.assertFalse(any(b.get('weapon') in {'钛合金QJZ171','远古诛神枪','T181C','RShG4','战术版MGL'} for b in fragment['bundles']))

    def test_no_rerolls_or_multiple_selections(self):
        for key, value in [('rerolls',1), ('chooseCount',2), ('chooseCount',True)]:
            self.reject(lambda d: d['pools'][0].update({key:value}))

    def test_positive_integer_weights_only(self):
        for value in [0,-1,0.5,True,10001]:
            self.reject(lambda d: d['pools'][0]['groups'][0]['entries'][0].update(weight=value))

    def test_no_duplicate_options_across_groups(self):
        self.reject(lambda d: d['pools'][0]['groups'][1]['entries'][0].update(bundleId='campus.initial.4'))

    def test_no_overdraw(self):
        self.reject(lambda d: d['pools'][0]['groups'][0].update(draw=len(d['pools'][0]['groups'][0]['entries']) + 1))

    def test_no_unknown_bundle(self):
        self.reject(lambda d: d['pools'][0]['groups'][0]['entries'][0].update(bundleId='missing'))

    def test_pool_level_rejects_unusable_weapons(self):
        self.reject(lambda d: d['pools'][0].update(maxItemLevel=1))

    def test_wrong_weapon_plugin_is_rejected(self):
        self.reject(lambda d: d['bundles'][0].update(mods=['M203榴弹发射器']))

    def test_missing_underbarrel_ammunition_is_rejected(self):
        self.reject(lambda d: d['bundles'][1]['consumables'].pop())

    def test_mutual_plugin_tags_are_rejected(self):
        self.reject(lambda d: d['bundles'][2]['mods'].append('脉冲式惯性阻尼器'))

    def test_shotgun_ammunition_is_an_alternative_not_two_installed_mods(self):
        self.reject(lambda d: d['bundles'][2]['mods'].append('八门金锁镇暴弹'))

    def test_level_thirteen_dual_blade_cannot_fit_three_mods(self):
        self.reject(lambda d: next(b for b in d['bundles'] if b['id'] == 'campus.advanced.4')['mods'].append('手柄皮'))

    def test_underbarrel_cards_have_compatible_book_guns_and_correct_ammo(self):
        book = json.loads((ROOT / 'data/stages/books/repair-campus.json').read_text('utf-8'))
        shop = json.loads((ROOT / 'data/shops/npcs/书中-迷之盔甲君.json').read_text('utf-8'))
        items = item_catalog()
        directory = ROOT / 'data/items/equipment_mods'
        mods = {m.findtext('name'): m for e in ET.parse(directory / 'list.xml').findall('items')
                for m in ET.parse(directory / e.text).findall('mod')}
        advanced = runtime_catalog(self.catalog)[1]
        cards = {o['id']: o for g in advanced['groups'] for o in g['entries']}
        for suffix in ['flame', 'storm', 'missile', 'revolver']:
            card = cards['campus.advanced.' + suffix]
            entries = {e['itemName']: e['quantity'] for e in card['entries']}
            plugin = next(n for n in entries if n in mods)
            ammo = mods[plugin].findtext('subweapon/reserveName')
            self.assertIn(ammo, entries)
            self.assertIn(ammo, shop['catalog'].values())
            self.assertTrue(1 <= entries[ammo] <= 6)
            option = dict(weapon='M4A1', mods=[plugin], consumables=[
                dict(name='突击步枪通用弹药', count=1), dict(name=ammo, count=entries[ammo])])
            self.assertIn('M4A1', book['maps'][3]['equipment'])
            validate_loadout(option, 13, items, mods)
            option['consumables'].pop()
            with self.assertRaises(ValueError): validate_loadout(option, 13, items, mods)
        battery_cards = [o for p in runtime_catalog(self.catalog) for g in p['groups'] for o in g['entries']
                         if any(e['itemName'] == '能量电池' for e in o['entries'])]
        self.assertEqual([o['id'] for o in battery_cards], ['campus.rifle.missile', 'campus.advanced.missile'])
        self.assertEqual(next(e['quantity'] for e in battery_cards[0]['entries'] if e['itemName'] == '能量电池'), 1)
        self.assertNotIn('能量电池', [e['name'] for e in book['ammoBundle']['contents']])

    def test_six_deliveries_and_free_complete_rifle_before_students(self):
        book = json.loads((ROOT/'data/stages/books/repair-campus.json').read_text('utf-8'))
        self.assertEqual({0: 1, 1: 2, 2: 2, 3: 2, 4: 2, 5: 2},
                         dict(collections.Counter(c['afterMap'] for c in book['buildChoices'] + book['minorChoices'] + book['styleChoices'])))
        rifle = runtime_catalog(self.catalog)[0]['groups'][0]
        self.assertEqual(rifle['draw'], 1)
        for option in rifle['entries']:
            self.assertEqual(option['kCost'], 0)
            self.assertIn('AK47', [e['itemName'] for e in option['entries']])
            self.assertTrue(option['id'].startswith('campus.rifle.'))
        styles = [p for p in self.catalog['pools'] if p['id'].startswith('repair-campus.style.')]
        self.assertEqual([6, 9, 11, 13, 14, 15], [p['skillUnlockCeiling'] for p in styles])
        self.assertTrue(all(p['respectSkillUnlock'] for p in styles))
        self.assertEqual([g['id'] for g in styles[0]['groups']], ['fist', 'blade', 'gun', 'general'])

    def test_style_progression_compensates_single_level_skills(self):
        pools = {p['id']: p for p in self.catalog['pools'] if p['id'].startswith('repair-campus.style.')}
        bundles = {b['id']: b for b in self.catalog['bundles']}
        style_grants = [grant['skillKey'] for b in self.catalog['bundles'] if b['id'].startswith('campus.style.')
                        for grant in b.get('skills', [])]
        self.assertNotIn('觉醒霸体', style_grants)
        self.assertTrue(all(b['id'].startswith('campus.style.fist.') for b in self.catalog['bundles']
                            if any(grant['skillKey'] == '波动拳' for grant in b.get('skills', []))))
        skill_levels = {s.findtext('Name'): int(s.findtext('MaxLevel'))
                        for s in ET.parse(ROOT / 'data/skills/skills.xml').findall('Skill') if s.findtext('Name')}
        skill_unlock = {s.findtext('Name'): int(s.findtext('UnlockLevel') or 0)
                        for s in ET.parse(ROOT / 'data/skills/skills.xml').findall('Skill') if s.findtext('Name')}
        orders = {}
        for style in ('fist', 'blade'):
            late = next(g for g in pools['repair-campus.style.2']['groups'] if g['id'] == style)
            orders[style] = [bundles[row['bundleId']]['skills'][0]['skillKey'] for row in late['entries']]
        for stage in range(6):
            groups = {g['id']: g for g in pools[f'repair-campus.style.{stage}']['groups']}
            compensated = 0
            for style, count in [('fist', 14), ('blade', 21)]:
                entries = groups[style]['entries']
                self.assertEqual(len(entries), count)
                order = orders[style]
                for index, row in enumerate(entries):
                    skills = bundles[row['bundleId']]['skills']
                    first, second = order[index], order[(index + 1) % len(order)]
                    if stage < 2 and skill_levels[first] > 1:
                        self.assertEqual(skills, [{'skillKey': first, 'level': 2}])
                    else:
                        self.assertEqual(skills, [{'skillKey': first, 'level': 1}, {'skillKey': second, 'level': 1}])
                        compensated += stage < 2
            if stage < 2:
                self.assertEqual(compensated, 16)
            for row in groups['gun']['entries']:
                skills = bundles[row['bundleId']]['skills']
                if skill_levels[skills[0]['skillKey']] > 1:
                    self.assertEqual(len(skills), 1)
                    self.assertEqual(skills[0]['level'], 2)
                else:
                    self.assertEqual(len(skills), 2)
                    self.assertTrue(all(s['level'] == 1 and skill_levels[s['skillKey']] == 1 for s in skills))
            ceiling = pools[f'repair-campus.style.{stage}']['skillUnlockCeiling']
            eligible_gun = [
                row['bundleId'] for row in groups['gun']['entries']
                if all(skill_unlock[s['skillKey']] <= ceiling for s in bundles[row['bundleId']]['skills'])
            ]
            if stage < 2:
                self.assertGreaterEqual(len(eligible_gun), 3)
            if stage < 2:
                general = [bundles[row['bundleId']]['skills'][0]['skillKey'] for row in groups['general']['entries']]
                self.assertEqual(set(general), {'气动波', '聚气', '霸体', '震地', '地震'})
                self.assertTrue(all(bundles[row['bundleId']]['title'].startswith('通用·')
                                    for row in groups['general']['entries']))
            else:
                self.assertNotIn('general', groups)

    def test_skill_prices_and_scope_are_authoritative(self):
        for bad in [-1, True, 1201]:
            self.reject(lambda d: next(b for b in d['bundles'] if b.get('skills')).update(kCost=bad))
        self.reject(lambda d: next(b for b in d['bundles'] if b.get('skills'))['skills'][0].update(level=1000))
        self.reject(lambda d: d['pools'][2].update(scope={'kind':'character'}))
        rows = [o for p in runtime_catalog(self.catalog) for g in p['groups'] for o in g['entries'] if o['skills']]
        self.assertTrue(rows)
        self.assertTrue(all(not o['entries'] for o in rows))

    def test_book_cannot_reference_another_runs_pool(self):
        data = copy.deepcopy(self.catalog)
        data['pools'][0]['scope']['bookId'] = 'other-book'
        book = json.loads((ROOT/'data/stages/books/repair-campus.json').read_text('utf-8'))
        with self.assertRaises(ValueError): resolve_book_choices(book, data)

    def test_ordinary_character_scope_is_supported(self):
        data = copy.deepcopy(self.catalog)
        data['pools'][0]['scope'] = {'kind':'character'}
        self.assertEqual(validate(data)['pools'][0]['scope'], {'kind':'character'})

    def test_future_schema_and_unknown_fields_are_rejected(self):
        self.reject(lambda d: d.update(schema='choice-rewards.v2'))
        self.reject(lambda d: d['pools'][0].update(clientSeed=123))

    def test_generic_medical_bundle_does_not_require_a_weapon(self):
        data = copy.deepcopy(self.catalog)
        bundle = data['bundles'][0]
        for key in ('weapon','weaponCount','mods','consumables'): bundle.pop(key, None)
        bundle['items'] = [{'itemName':'普通hp药剂','quantity':5}]
        validate(data)
        rows = [e for g in runtime_catalog(data)[0]['groups'] for e in g['entries']]
        self.assertEqual(next(e for e in rows if e['id'] == bundle['id'])['entries'], bundle['items'])
        bundle['items'] = [{'itemName':'UZI','quantity':2}]
        with self.assertRaises(ValueError): validate(data)


if __name__ == '__main__': unittest.main(verbosity=2)
