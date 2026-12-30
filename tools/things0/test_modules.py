"""Small isolated drift, ownership, negative-control and media tests; no Adobe process."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from .layout import BASE, MODULES, checked, module_for
from .sync import sync
from .xfl import projected, semantic, uid, parse, closure, URL


class Mirrors(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.rel = 'LIBRARY/人体/手.xml'
        self.src = self.root / BASE / self.rel
        self.src.parent.mkdir(parents=True)
        self.src.write_bytes((f'<DOMSymbolItem xmlns="{URL}" name="人体/手" itemID="abc-00000001" '
                              'linkageExportForAS="true" linkageIdentifier="hand"><test tx="5"/>'
                              '<script><![CDATA[stop();]]></script></DOMSymbolItem>').encode())
        self.plan = self.root/'actions.json'
        self.copies = {}
        specs = {}
        for key in ('unarmed','skills'):
            self.copies[key] = dest = self.root/MODULES[key]['path']/self.rel
            dest.parent.mkdir(parents=True)
            dest.write_bytes(projected(self.src.read_bytes(),uid(key+'/copy/人体/手')))
            specs[key]={'mirrors':{self.rel:semantic(dest.read_bytes())}}
        self.plan.write_text(json.dumps(dict(schema=1,modules=specs)),encoding='utf-8')

    def test_idempotent_and_no_public_copy(self):
        self.assertEqual(sync(self.root)['updated'],0)
        for dest in self.copies.values():
            self.assertNotIn(b'linkage',dest.read_bytes())
            self.assertIn(b'<![CDATA[stop();]]>',dest.read_bytes())
        self.assertNotEqual(*[parse(d.read_bytes()).get('itemID') for d in self.copies.values()])

    def test_owner_change_is_explicit_and_scoped(self):
        self.src.write_bytes(self.src.read_bytes().replace(b'tx="5"',b'tx="8"'))
        with self.assertRaisesRegex(ValueError,'stale'):
            sync(self.root)
        result=sync(self.root,'skills',True)
        self.assertEqual(result['republish'],['skills'])
        self.assertIn(b'tx="5"',self.copies['unarmed'].read_bytes())
        self.assertEqual(sync(self.root,write=True)['republish'],['unarmed'])
        self.assertEqual(sync(self.root,write=True)['updated'],0)

    def test_never_overwrite_artist(self):
        self.src.write_bytes(self.src.read_bytes().replace(b'tx="5"',b'tx="8"'))
        s = self.copies['skills']
        s.write_bytes(s.read_bytes().replace(b'stop();', b'play();'))
        with self.assertRaisesRegex(ValueError,'local change'):
            sync(self.root,write=True)
        self.assertIn(b'play();',s.read_bytes())
        self.assertIn(b'tx="5"',self.copies['unarmed'].read_bytes())

    def test_missing_copy(self):
        self.copies['unarmed'].unlink()
        with self.assertRaisesRegex(ValueError,'stale'):
            sync(self.root)
        self.assertEqual(sync(self.root,write=True)['updated'],1)

    def test_failed_recipe_restores_all_copies(self):
        from .sync import atomic
        originals = {p:p.read_bytes() for p in [self.plan,*self.copies.values()]}
        self.src.write_bytes(self.src.read_bytes().replace(b'tx="5"',b'tx="9"'))
        def fail(path, data):
            if path == self.plan:
                raise PermissionError('recipe locked')
            atomic(path,data)
        with patch('tools.things0.sync.atomic',fail), self.assertRaises(PermissionError):
            sync(self.root, write=True)
        self.assertEqual(originals, {p:p.read_bytes() for p in originals})

    def test_no_unregistered_target(self):
        with self.assertRaisesRegex(ValueError,'Unregistered'):
            sync(self.root,'codex')

    def test_shared_media(self):
        body=json.loads(self.plan.read_text())
        child=self.root/MODULES['unarmed']['path']/'bin/test.dat'
        src=self.root/BASE/'bin/test.dat'
        from .xfl import sha
        for p in [src,child]:
            p.parent.mkdir()
            p.write_bytes(b'authored')
        body['modules']['unarmed']['mirrors']['bin/test.dat']=sha(b'authored')
        self.plan.write_text(json.dumps(body))
        src.write_bytes(b'revised')
        self.assertEqual(sync(self.root,write=True)['republish'],['unarmed'])
        self.assertEqual(child.read_bytes(),src.read_bytes())

    def test_one_owner(self):
        for key,s in MODULES.items():
            for prefix in s['roots']:
                self.assertEqual(module_for(prefix+'sample'),key)
        for bad in ('','/../outside','./symbol','C:/tools','../../file','a\\b'):
            with self.assertRaises(ValueError):
                checked(bad)
        self.assertEqual(closure({'a':{'b'},'b':{'c'},'c':{'b'}},{'a'}),{'a','b','c'})


class NativeContracts(unittest.TestCase):
    def test_published_audio_identity(self):
        from .sounds import compare
        old = [dict(name='sound',sha256='original'),dict(name='',sha256='event')]
        new = [old[1],old[0],dict(name='extra',sha256='new')]
        compare(old,new,allow_new=True)
        with self.assertRaisesRegex(ValueError,'DefineSound'):
            compare(old,new)
        for corrupted in ([old[0]], [dict(name='renamed',sha256='original'),old[1]],
                          [old[0],dict(name='',sha256='recompressed')]):
            with self.assertRaisesRegex(ValueError,'DefineSound'):
                compare(old,corrupted,allow_new=True)

    def test_compilation_references_are_private(self):
        from .references import inputs, original
        from .sync import projection
        for key in ('arts','skills'):
            for alias,source in inputs(key).items():
                path='LIBRARY/'+alias+'.xml'
                self.assertEqual(original(key,path),'LIBRARY/'+source+'.xml')
                art=(f'<DOMSymbolItem xmlns="{URL}" name="{source}" itemID="123-456" symbolType="graphic">'
                     f'<timeline><DOMTimeline name="{source.split("/")[-1]}"/></timeline></DOMSymbolItem>').encode()
                clone,_=projection(key,path,art)
                self.assertEqual(parse(clone).get('name'),alias)
                self.assertEqual(parse(clone).find('.//{*}DOMTimeline').get('name'),alias)
                with self.assertRaisesRegex(ValueError,'timeline'):
                    projection(key,path,art.replace(b'DOMTimeline name="',b'DOMTimeline name="old-'))
                self.assertNotEqual(parse(clone).get('itemID'),'123-456')
                with self.assertRaises(ValueError):
                    projection(key,path,art.replace(b'graphic',b'movie clip'))

    def test_held_pose_and_authored_events(self):
        from .layout import library
        from .locomotion import SCORE, PLAYER, FAMILIES, segments, track, generate
        base=library('base')
        source=(base/(SCORE+'.xml')).read_bytes()
        authored=parse(source)
        original=(base/(PLAYER+'.xml')).read_bytes()
        player=parse(original)
        fresh,rows=generate(base,source,player.get('itemID'))
        self.assertEqual(len(rows),9)
        for name,value in fresh.items():
            self.assertEqual(semantic(value),semantic((base/(name+'.xml')).read_bytes()),name)
        for name in ('Labels Layer','Script Layer','刚体控制器','暂时刚体控制器','ai','行走状态机',
                     '持枪下身上层','持枪下身下层','人物文字信息','area'):
            from .xfl import ET
            self.assertEqual(ET.tostring(track(authored,name)),ET.tostring(track(player,name)),name)
        actual=track(player,'动画层')
        for family in FAMILIES:
            group=segments(base,authored,family)
            live=[f for f in actual if group[0]['index'] <= int(f.get('index')) < group[-1]['end']]
            self.assertEqual(len(live),1)
            self.assertEqual(int(live[0].get('duration')),group[-1]['end']-group[0]['index'])
            instance,=live[0].findall('./{*}elements/{*}DOMSymbolInstance')
            self.assertEqual(instance.get('name'),'man')
            code=instance.findtext('./{*}Actionscript/{*}script')
            self.assertEqual(code.count('enterFrame'),int(family=='手雷'))
            self.assertNotIn('attachMovie',code)
            self.assertIn('__selectGait',code)

    def test_unchanged_external_placements(self):
        from .locomotion import SCORE, PLAYER, track
        from .layout import library
        from .xfl import ET
        def other_poses(n):
            raw=(library('base')/(n+'.xml')).read_bytes()
            return {int(f.get('index')):ET.tostring(f) for f in track(parse(raw),'动画层')
                    if int(f.get('index')) not in (2,9,19,289,298,308,407,416,426)}
        self.assertEqual(other_poses(SCORE),other_poses(PLAYER))


class ArtistSession(unittest.TestCase):
    def setUp(self):
        from .edit import begin
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.folder = self.root/MODULES['unarmed']['path']
        self.folder.joinpath('LIBRARY').mkdir(parents=True)
        (self.root/'actions.json').write_text(json.dumps(dict(schema=1,modules={
            'unarmed':dict(exports=['rear'],mirrors={})})), encoding='utf-8')
        (self.folder/'things0_unarmed_gun.xfl').write_bytes(b'PROXY-CS5')
        (self.folder/'DOMDocument.xml').write_text(
            f'<DOMDocument xmlns="{URL}"><symbols><Include href="action.xml" itemID="a"/>'
            '<Include href="hand.xml" itemID="b"/></symbols><timelines/></DOMDocument>',encoding='utf-8')
        self.dest = self.folder/'LIBRARY/action.xml'
        self.hand = self.folder/'LIBRARY/hand.xml'
        self.dest.write_text(f'<DOMSymbolItem xmlns="{URL}" name="action" itemID="a" '
                             'linkageExportForAS="true" linkageIdentifier="rear">'
                             '<placement libraryItemName="hand" tx="3"/></DOMSymbolItem>',encoding='utf-8')
        self.hand.write_text(f'<DOMSymbolItem xmlns="{URL}" name="hand" itemID="b" />',encoding='utf-8')
        self.old = self.dest.read_bytes()
        receipt = begin('rear',self.root)
        self.token = receipt['id']
        self.revised = Path(receipt['open']).parent/'LIBRARY/action.xml'
        self.revised.write_bytes(self.old.replace(b'tx="3"',b'tx="8"'))

    def test_selected_action_only(self):
        from .edit import collect
        hand = self.hand.read_bytes()
        local_hand = self.revised.with_name('hand.xml')
        local_hand.write_bytes(hand.replace(b' />',b' lastModified="7"/>'))
        review = collect(self.token,root=self.root)
        self.assertEqual(review['otherRewrittenSymbols'],1)
        self.assertFalse(review['written'])
        self.assertEqual(self.dest.read_bytes(), self.old)
        self.assertTrue(collect(self.token,True,self.root)['written'])
        self.assertFalse(collect(self.token,True,self.root)['written'])
        self.assertEqual(self.dest.read_bytes(),self.revised.read_bytes())
        self.assertEqual(self.hand.read_bytes(),hand)
        self.assertEqual(Path(review['backup']).read_bytes(),self.old)
        self.assertNotEqual(self.hand.read_bytes(),local_hand.read_bytes())

    def adjust_hand(self):
        local = self.revised.with_name('hand.xml')
        local.write_bytes(self.hand.read_bytes().replace(b' />',b' type="new"/>'))
        return local

    def test_private_change_report_and_explicit_replay(self):
        from .edit import collect
        hand = self.hand.read_bytes()
        local = self.adjust_hand()
        review = collect(self.token,root=self.root)
        self.assertEqual(review['privateReview'],['hand'])
        self.assertEqual(review['otherSymbolChanges'][0]['affectedExports'],['rear'])
        with self.assertRaisesRegex(ValueError,'Private edits'):
            collect(self.token,True,self.root)
        self.assertEqual(self.dest.read_bytes(), self.old)
        self.assertEqual(self.hand.read_bytes(),hand)
        result = collect(self.token,True,self.root,include=['hand'])
        self.assertEqual(result['writtenSymbols'],['hand','action'])
        self.assertEqual((Path(result['backup']).parent/'private-originals/hand.xml').read_bytes(),hand)
        self.assertEqual(self.hand.read_bytes(),local.read_bytes())
        replay = collect(self.token,True,self.root,include=['hand'])
        self.assertFalse(replay['written'])
        self.assertEqual(replay['alreadyApplied'],['hand'])

    def test_only_private_and_preserve_others(self):
        from .edit import collect
        self.revised.write_bytes(self.old)
        local = self.adjust_hand()
        with self.assertRaisesRegex(ValueError,'Only changed'):
            collect(self.token,True,self.root,include=['action','hand'])
        self.assertFalse(collect(self.token,True,self.root,root_only=True)['written'])
        self.assertNotEqual(local.read_bytes(),self.hand.read_bytes())
        self.assertEqual(collect(self.token,True,self.root,include=['hand'])['writtenSymbols'],['hand'])

    def test_private_concurrent_or_write_error(self):
        from .edit import collect, atomic
        self.adjust_hand()
        hand = self.hand.read_bytes()
        self.hand.write_bytes(hand.replace(b' />',b' tx="2"/>'))
        with self.assertRaisesRegex(ValueError,'concurrent edit'):
            collect(self.token,True,self.root,include=['hand'])
        self.assertEqual(self.dest.read_bytes(),self.old)
        self.hand.write_bytes(hand)
        def fail(path,raw):
            if path == self.dest:
                raise PermissionError('master locked')
            atomic(path,raw)
        with patch('tools.things0.edit.atomic',fail), self.assertRaises(PermissionError):
            collect(self.token,True,self.root,include=['hand'])
        self.assertEqual(self.hand.read_bytes(),hand)
        self.assertEqual(self.dest.read_bytes(),self.old)

    def test_reject_another_artists_edit(self):
        from .edit import collect
        other = self.old.replace(b'tx="3"',b'tx="4"')
        self.dest.write_bytes(other)
        with self.assertRaisesRegex(ValueError,'outside this edit'):
            collect(self.token,True,self.root)
        self.assertEqual(self.dest.read_bytes(),other)

    def test_reject_changed_registration_and_missing_input(self):
        from .edit import collect
        for start, end in [(b'="rear"',b'="new"'),(b'="hand"',b'="missing"'),(b'itemID="a"',b'itemID="b"')]:
            self.revised.write_bytes(self.old.replace(start,end))
            with self.assertRaises(ValueError):
                collect(self.token,True,self.root)
            self.assertEqual(self.dest.read_bytes(),self.old)

    def test_no_unregistered_clip_or_edit_path(self):
        from .edit import begin, collect
        with self.assertRaises(ValueError):
            begin('hand',self.root)
        for value in ('../edits/','.',str(self.folder),'00000000000/'):
            with self.assertRaises(ValueError):
                collect(value,True,self.root)


class SoundContract(unittest.TestCase):
    def test_cue_inventory(self):
        from .audio import plan, cue_script
        p = plan()
        self.assertEqual(sum(map(len,p['media'].values())),41)
        self.assertEqual(sum('export' in row for group in p['media'].values() for row in group.values()),5)
        self.assertEqual(sum('sfx' in e for e in p['events']),29)
        self.assertEqual(sum(e.get('reload',False) for e in p['events']),16)
        self.assertEqual(sum(len(e['frames']) for e in p['repairs']),24)
        for e in p['events']:
            self.assertIn(e['sfx'],p['external'])
            body = cue_script(e['sfx'], reload=e.get('reload',False))
            self.assertIn('!_root.暂停',body)
            self.assertEqual('this === _parent.man' in body, not e.get('reload',False))
        self.assertEqual(len(p['external']),14)
        self.assertEqual(p['reloadRack']['sfx'], '子弹上膛.wav')
        self.assertEqual(p['media']['base']['sound/sound641.mp3']['export'], '9mmclip2.wav')
        self.assertNotIn('9mmclip2.wav',p['external'])
        with self.assertRaises(ValueError):
            cue_script('bad"file')

    def test_scripts_are_not_inferred_from_comments_or_string_contents(self):
        from .audio import script_references
        sample = ('// _root.播放音效("unused.wav");\nvar s = \'_root.播放音效("not code.wav")\';\n'
                  '声音_2 = _parent.声音; var m = {声音:""}; _parent.跑步音效(1);\n'
                  '_root.播放音效("a"+n); _root.播放音效("a.wav", who);\n'
                  '男_攻击呐喊_库 = ["x.wav","y.wav"];')
        self.assertCountEqual([(k,v) for k,v,_ in script_references(sample)],
                              [('script',None),('script','a.wav'),('property',None),('property',''),
                               ('step',None),('voice','x.wav'),('voice','y.wav')])

    def test_timestamp_skew_requires_reviewed_source_and_cache(self):
        import os
        from .xfl import sha
        from .audio import ensure_times
        with TemporaryDirectory() as d:
            src = Path(d).resolve()/'sound.wav'
            cache = src.with_suffix('.dat')
            src.write_bytes(b'source')
            cache.write_bytes(b'cache')
            pairs = [(src,cache,dict(sourceSHA=sha(b'source'),cacheSHA=sha(b'cache')))]
            def backdate():
                t = src.stat().st_mtime_ns - 2_000_000_000
                os.utime(cache, ns=(t,t))
            backdate()
            before = cache.stat().st_mtime_ns
            self.assertEqual(ensure_times(pairs),[src.name])
            self.assertEqual(cache.stat().st_mtime_ns,before)
            self.assertEqual(ensure_times(pairs,True),[src.name])
            self.assertEqual(ensure_times(pairs,True),[])
            self.assertEqual(cache.read_bytes(),b'cache')
            for file in (cache,src):
                previous = file.read_bytes()
                file.write_bytes(b'revised')
                backdate()
                before = cache.stat().st_mtime_ns
                with self.assertRaisesRegex(ValueError,'Unreviewed'):
                    ensure_times(pairs,True)
                self.assertEqual(cache.stat().st_mtime_ns,before)
                self.assertEqual(file.read_bytes(),b'revised')
                file.write_bytes(previous)

    def test_verified_output_and_event_frames(self):
        from .layout import ROOT
        from .audio import plan
        from .sounds import check, event_tracks, expected_tracks, script_tracks
        f = ROOT/(BASE+'.swf')
        for key, path in (('base', BASE), ('arts', MODULES['arts']['path'])):
            raw = (ROOT/(path+'.swf')).read_bytes()
            self.assertFalse(event_tracks(raw))
            self.assertEqual(script_tracks(raw,plan()),expected_tracks(plan(),key))
        sounds = check(ROOT,['base'],swf=f)['base']
        self.assertEqual(len(sounds),5)
        self.assertTrue(all(row['name'] for row in sounds))
        changed = plan()
        next(r for r in changed['events'] if r.get('reload'))['frame'] += 1
        self.assertNotEqual(script_tracks(f.read_bytes(),changed),expected_tracks(changed,'base'))
        with self.assertRaisesRegex(ValueError,'DefineSound'):
            check(ROOT,['base'],swf=ROOT/(MODULES['arts']['path']+'.swf'))

    def test_repeated_slot_metadata_and_wrong_cue_are_detected(self):
        from .audio import plan
        from .sounds import expected_tracks
        changed = plan()
        original = expected_tracks(changed,'base')
        changed['reloadRack']['locations'][0]['frame'] += 1
        self.assertNotEqual(original,expected_tracks(changed,'base'))
        changed = plan()
        slot = next(r for r in changed['events'] if r['symbol']=='CFN107/ReloadSounds' and r['frame']==2)
        slot['sfx'] = 'things0_换弹_05.wav'
        self.assertNotEqual(original,expected_tracks(changed,'base'))

    def test_reload_receipt_rejects_missing_restart_and_duplicate_delivery(self):
        from .signals import check_reload
        from .audio import plan
        ids = {e['frame']:e['sfx'] for e in plan()['events'] if e['symbol']=='CFN107/ReloadSounds'}
        ids[4] = '子弹上膛.wav'
        rows = []
        for label,pins,commits in [
            ('长枪',[(51,2),(56,3),(64,4)],'74'),
            ('手枪',[(40,2),(56,5),(64,6)],'72'),
            ('手枪2',[(40,2),(56,5),(64,6)],'72'),
            ('双枪',[(65,6),(71,5),(90,2),(96,5)],'76/100'),
            ('副手',[(90,2),(96,5)],'100'),
        ]:
            cues = [pins[0]] + pins
            calls = '/'.join(f'{1 if i==0 else 2}:{n}:{key}:{ids[key]}'
                             for i,(n,key) in enumerate(cues))
            delivered = '/'.join(ids[key] for n,key in cues)
            for amount in (20,100,315):
                rows.append(','.join([label,str(amount),'play',calls,delivered,commits,str(pins[-1][1])]))
        mute = rows[4].split(',')
        mute[2],mute[4] = 'mute',''
        partial = rows[1].split(',')
        partial[2],partial[3],partial[4],partial[6] = 'partial',partial[3].rsplit('/',1)[0],partial[4].rsplit('/',1)[0],'3'
        rows += [','.join(mute), ','.join(partial), rows[1].replace(',play,',',empty,')]
        late = partial.copy()
        late[2],late[6] = 'latePause','4'
        rows.append(','.join(late))
        ok = dict(passed=19, details=';'.join(rows))
        self.assertEqual(check_reload(ok)['delivered'],70)
        with self.assertRaisesRegex(ValueError,'Unexpected reload'):
            check_reload(dict(ok,details=';'.join(rows[:-1]+[rows[1].replace(',play,',',latePause,')])))
        for part,repl in (('2:51:2:', '1:51:2:'), (',mute,', ',play,'), (',74,4', ',74/74,4'),
                          (',things0_换弹_02.wav/', ',things0_换弹_02.wav/things0_换弹_02.wav/')):
            changed = ok['details'].replace(part,repl,1)
            self.assertNotEqual(changed,ok['details'])
            with self.assertRaisesRegex(ValueError,'Unexpected reload'):
                check_reload(dict(ok,details=changed))

    def test_removed_skill_cannot_supply_a_successor_cue(self):
        from .signals import check_cue_edges
        from .audio import plan, service_cues, cue_script
        receipt = dict(passed=11,details=(
            'seek25,0,0;seek26,0,0;remove26,0,0;direct26,0,0;blade25,0,1;blade26,0,1;'
            'walk25,0,0;walk26,1,0;live26,1,0;coldBlade,0,0;bladeLive,1,0'))
        self.assertEqual(check_cue_edges(receipt)['requests'],5)
        for new in ['blade26,0,2', 'blade26,0,0', 'blade26,1,0']:
            with self.assertRaisesRegex(ValueError, 'Unexpected routed'):
                check_cue_edges(dict(receipt,details=receipt['details'].replace('blade26,0,1',new)))
        calls = [e for e in service_cues(plan(),'base') if e['sfx']=='子弹上膛.wav']
        self.assertEqual({(e['symbol'],e['frame']) for e in calls if e.get('reload')},
                         {('CFN107/ReloadSounds',4),('移动射击动画层/长枪上身',64)})
        self.assertEqual([x['symbol'] for x in calls if x.get('existing')],['sprite/攻击模式切换'])
        self.assertIn('this.getDepth() === 0',cue_script('voice.wav',routed=True))
        self.assertNotIn('getDepth',cue_script('hit.wav'))
        with self.assertRaises(ValueError):
            cue_script('voice.wav',routed=True,reload=True)

    def test_missing_or_shadowed_external_sound(self):
        from .audio import external_checks
        from .xfl import sha
        with TemporaryDirectory() as d:
            root = Path(d).resolve()
            sample = {'external':{'f.wav':{'pack':'武器','sha256':sha(b'real')}}}
            for pack in ('人物','武器'):
                (root/'sounds/export'/pack).mkdir(parents=True)
            sound = root/'sounds/export/武器/f.wav'
            duplicate = root/'sounds/export/人物/f.wav'
            with self.assertRaisesRegex(ValueError,'Missing'):
                external_checks(root,sample,['f.wav'])
            sound.write_bytes(b'real')
            external_checks(root,sample,['f.wav'])
            duplicate.write_bytes(b'old')
            with self.assertRaisesRegex(ValueError,'shadowed'):
                external_checks(root,sample,['f.wav'])


class AnchorFrames(unittest.TestCase):
    def test_only_an_empty_stopped_anchor_runs(self):
        from .check import check_mount_frames
        def layer(element):
            return ('<DOMTimeline><layers><DOMLayer><frames><DOMFrame index="0">'
                    '<Actionscript><script>stop();</script></Actionscript><elements>'+element+
                    '</elements></DOMFrame></frames></DOMLayer></layers></DOMTimeline>')
        placement = '<DOMSymbolInstance libraryItemName="entry"/>'
        root = f'<doc xmlns="{URL}"><timelines>'+layer(placement)+'</timelines></doc>'
        symbol = f'<symbol xmlns="{URL}"><timeline>'+layer('')+'</timeline></symbol>'
        def run(a,b):
            check_mount_frames(parse(a.encode()),parse(b.encode()),'entry')
        run(root,symbol)
        for stage,item in [(root.replace('entry','unexpected'),symbol),
                           (root.replace('stop();','play();'),symbol),
                           (root,symbol.replace('stop();','')),
                           (root,symbol.replace('<elements>', '<elements>'+placement))]:
            with self.assertRaises(ValueError):
                run(stage,item)



class ContainerOwnerReview(unittest.TestCase):
    def test_asset_map_requires_one_active_owner(self):
        import runpy
        import xml.etree.ElementTree as ET
        root = Path(__file__).resolve().parents[2]
        lookup = runpy.run_path(str(root/'tools/cfn-396/audit-eligibility.py'))['published_assets']
        owners, bad = lookup(ET.parse(root/'data/items/asset_source_map.xml').getroot())
        self.assertEqual(owners['兵器攻击容器-棍棒1连招']['swf'], 'flashswf/arts/new/things0_weapon.swf')
        fixture = ET.fromstring('<map>'
            '<asset id="V" swf="a.swf"/>'
            '<duplicate id="D"><source swf="a.swf" orphan="true"/><source swf="b.swf"/></duplicate>'
            '<duplicate id="M"><source swf="a.swf"/><source swf="b.swf"/></duplicate>'
            '<duplicate id="O"><source swf="old.swf" orphan="true"/></duplicate>'
            '<conflict id="C"><source swf="a.swf"/></conflict>'
            '<asset id="X" swf="a.swf"/><asset id="X" swf="b.swf"/></map>')
        owners, bad = lookup(fixture)
        self.assertEqual({k:v['swf'] for k,v in owners.items()}, {'V':'a.swf','D':'b.swf'})
        self.assertEqual(bad, {'M','C','X'})

    def test_donor_media_is_local_and_conflicts_are_detected_before_copy(self):
        import runpy
        root = Path(__file__).resolve().parents[2]
        media = runpy.run_path(str(root/'tools/former-sheriff-assets/media_inputs.py'))
        with TemporaryDirectory() as d:
            a, b, out = [Path(d)/n for n in ('base','skills','owner')]
            for p in (a,b):
                (p/'bin').mkdir(parents=True)
                (p/'DOMDocument.xml').write_text(
                    f'<DOMDocument xmlns="{URL}"><media><DOMBitmapItem name="skin" '
                    'bitmapDataHRef="shared.dat" href="optional.png"/></media></DOMDocument>', 'utf8')
            (a/'bin/shared.dat').write_bytes(b'base')
            asset = media['index'](b)['skin']
            with self.assertRaisesRegex(ValueError,'actual donor'):
                media['media_files'](b,asset)
            (b/'bin/shared.dat').write_bytes(b'local')
            planned = media['plan_copies'](out, {'B':asset}, {'B':b})
            self.assertEqual(planned[out/'bin/shared.dat'], b/'bin/shared.dat')
            with self.assertRaisesRegex(ValueError,'collision'):
                media['plan_copies'](out,{'A':media['index'](a)['skin'],'B':asset},{'A':a,'B':b})
            self.assertFalse(out.exists())
            with self.assertRaisesRegex(ValueError,'copied media'):
                media['plan_copies'](out, {'B':asset}, {'B':b}, check=True)
            (out/'bin').mkdir(parents=True)
            (out/'bin/shared.dat').write_bytes(b'hand-edited')
            with self.assertRaisesRegex(ValueError,'collision'):
                media['plan_copies'](out,{'B':asset},{'B':b})
            self.assertEqual((out/'bin/shared.dat').read_bytes(),b'hand-edited')


class FilterReview(unittest.TestCase):
    def setUp(self):
        from .filters import IDENTITY
        self.prefix = bytes([2, 1, 11, 0, 21, 0])  # HasCharacter, HasFilterList, depth, character
        self.blur = bytes.fromhex('01 00001000 00000000 08')
        self.before = self.prefix + bytes([2]) + IDENTITY + self.blur
        self.after = self.prefix + bytes([1]) + self.blur

    def test_exact_identity_removal(self):
        from .filters import _placement
        _placement(self.before, self.after)
        for pos in [0, 1, 2, 4, 6, 7, 8, 86, 88, 91, -1]:
            damaged = bytearray(self.before)
            damaged[pos] ^= 1
            with self.subTest(pos=pos), self.assertRaises(ValueError):
                _placement(bytes(damaged), self.after)
        with self.assertRaises(ValueError):
            _placement(self.before, self.after[:-1] + bytes([16]))

    def test_reject_sole_or_inactive_filter(self):
        from .filters import IDENTITY, _placement
        with self.assertRaises(ValueError):
            _placement(self.prefix + bytes([1]) + IDENTITY, self.prefix + bytes([0]))
        for inactive in (bytes([1]) + bytes(8) + bytes([8]), self.blur[:-1] + bytes([0])):
            with self.assertRaises(ValueError):
                _placement(self.before[:-10] + inactive, self.after[:-10] + inactive)

    def test_reject_reordering_and_script_edits(self):
        from collections import Counter
        from tools.skill_catalog.swf import _Reader
        from .filters import IDENTITY, _placement, _compare
        with self.assertRaises(ValueError):
            _placement(self.prefix + bytes([2]) + self.blur + IDENTITY, self.after)
        # One DoAction with a stop or a play opcode, followed by End.
        with self.assertRaises(ValueError):
            _compare(_Reader(bytes.fromhex('02 03 07 00 00 00')),
                     _Reader(bytes.fromhex('02 03 06 00 00 00')), Counter(), 1)

    def test_expanded_requires_active_blur_and_forbids_color_transform(self):
        from .filters import IDENTITY, _placement
        soft = bytes.fromhex('01 00000100 00000000 08')
        for stack in (IDENTITY + soft, soft + IDENTITY):
            before = self.prefix + bytes([2]) + stack
            after = self.prefix + bytes([1]) + soft
            _placement(before, after, expanded=True)
            with self.assertRaises(ValueError):
                _placement(before, after)
            with self.assertRaises(ValueError):
                _placement(before, after[:-1] + bytes([16]), expanded=True)
        with self.assertRaises(ValueError):
            _placement(self.before[:-10]+bytes([1])+bytes(8)+bytes([8]),
                       self.after[:-10]+bytes([1])+bytes(8)+bytes([8]), expanded=True)
        # Even a neutral CXFORMWITHALPHA is outside the reviewed placement type.
        prefix = bytes([10]) + self.prefix[1:] + bytes([0])
        with self.assertRaises(ValueError):
            _placement(prefix+self.before[6:], prefix+self.after[6:], expanded=True)

    def test_expanded_source_excludes_weapons_hit_areas_and_extra_changes(self):
        from .filters import source_delta
        before = (f'<DOMSymbolItem xmlns="{URL}" linkageExportForAS="true" linkageIdentifier="action">'
                  '<DOMLayer><frames><DOMFrame><elements><DOMSymbolInstance libraryItemName="主角肢体素材/右手">'
                  '<filters><BlurFilter blurX="2"/><AdjustColorFilter/></filters>'
                  '</DOMSymbolInstance></elements></DOMFrame></frames></DOMLayer></DOMSymbolItem>')
        after = before.replace('<AdjustColorFilter/>','')
        self.assertEqual(source_delta(before.encode(), after.encode()), ('action', 1))
        for old, new in [('右手','刀-主手'),('右手','手枪2'),('右手','area'),
                         ('<DOMSymbolInstance ', '<DOMSymbolInstance name="area" '),
                         ('<DOMFrame>', '<DOMFrame tweenType="motion">'),
                         ('<DOMLayer>', '<DOMLayer layerType="mask">'),
                         ('<filters>', '<color/><filters>'), ('<filters>', '<Actionscript/><filters>'),
                         ('blurX="2"', 'blurX="0"'), ('blurX="2"', 'blurX="NaN"'),
                         ('<AdjustColorFilter/>','<AdjustColorFilter hue="1"/>')]:
            with self.subTest(change=new), self.assertRaises(ValueError):
                source_delta(before.replace(old,new).encode(), after.replace(old,new).encode())
        with self.assertRaises(ValueError):
            source_delta(before.encode(), after.replace('blurX="2"','blurX="3"').encode())


class GaitRangeReview(unittest.TestCase):
    def test_invalid_gait_ranges_rejected_at_generation(self):
        from .locomotion import controller
        for index,end in [(0,0),(-1,5),(10,8),(None,3),(0,float('nan')),(1,3.5),(1,65536)]:
            with self.subTest(start=index,last=end), self.assertRaisesRegex(ValueError,'range'):
                controller('兵器',[dict(index=index,end=end)])
