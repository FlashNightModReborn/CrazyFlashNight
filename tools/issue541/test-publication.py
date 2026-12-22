#!/usr/bin/env python3
"""Exercise real publication gates with explicit pending/retired state fixtures.

The current candidate is checked first with unchanged production constants.
State fixtures use a synthetic carrier identity only inside their loaded gate
instance, so both states remain reproducible after the real carrier is deleted.
No fixture changes the checkout or creates native acceptance evidence.
"""
from pathlib import Path
import copy, hashlib, io, json, re, runpy, sys, time, xml.etree.ElementTree as ET
from contextlib import redirect_stdout
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[2]
GATE=ROOT/'tools/issue541/source-closure.py'
NATIVE=ROOT/'tools/issue541/check-native-artifacts.py'
TURRET=ROOT/'tools/issue541/recover-turrets.py'
MANIFEST=ROOT/'docs/issue-541/publication-closure.json'
CATALOG=ROOT/'tools/asloader-modules.json'
VOICE=ROOT/'scripts/类定义/org/flashNight/arki/audio/Sam4SbcSoundVoice.as'
TEST_SOURCE=ROOT/'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4SbcCannonTest.as'
CARRIER=ROOT/'sounds/cfx/charge.swf'
ART_DOC=ROOT/'flashswf/arts/new/Antigravity专用素材/DOMDocument.xml'
MODULE_DOC=ROOT/'scripts/asLoader/DOMDocument.xml'
TURRET_DOC=ROOT/'flashswf/arts/things/DOMDocument.xml'
SOURCE_MAP=ROOT/'data/items/asset_source_map.xml'
PENDING='QUARANTINED_UNREACHABLE_NATIVE_PENDING'
RETIRED='RETIRED_AFTER_NATIVE'
REQUIRED_NATIVE=('CS6ThreeModules','CS6Antigravity','CS6Things','freshArtifactOwnership',
    'focusedAVM1','localSoundVoices','eightWeaponsGameplay','eightWeaponsVisualAudio',
    'SbcCollisionContract','OverlayForeground','performanceABBA')
AUDIO_FIELDS=('nativeAttach','nativeStop','nativePauseResume','audition','nativeArtifactRetirement')
FIXTURE_CARRIER=b'cfn541 publication state fixture; never a production SWF'
FIXTURE_SHA=hashlib.sha256(FIXTURE_CARRIER).hexdigest()
read_text=Path.read_text;read_bytes=Path.read_bytes;exists=Path.exists;is_file=Path.is_file
parse=ET.parse;run_path=runpy.run_path
m=json.loads(read_text(MANIFEST));c=json.loads(read_text(CATALOG));cases=[]
artifact_hashes={row['output']:hashlib.sha256(read_bytes(ROOT/row['output'])).hexdigest() for row in m['modules']+m['art']}
watched=[MANIFEST,CATALOG,VOICE,TEST_SOURCE,ART_DOC,MODULE_DOC,TURRET_DOC,SOURCE_MAP]
baseline_hashes={str(p):hashlib.sha256(read_bytes(p)).hexdigest() for p in watched}
suite_start=time.perf_counter()


def state_fixture(phase):
    value=copy.deepcopy(m)
    if phase=='actual':return value
    accepted=phase=='retired'
    value['state']='NATIVE_ACCEPTED_CANDIDATE' if accepted else 'SOURCE_CANDIDATE_NATIVE_BLOCKED'
    value['nativeStatus']='PASS' if accepted else 'NOT_RUN'
    value['nativeGates']={name:'PASS' if accepted else 'NOT_RUN' for name in REQUIRED_NATIVE}
    q=value['legacyAudio'];q['state']=RETIRED if accepted else PENDING;q['sha256']=FIXTURE_SHA
    for field in AUDIO_FIELDS:q[field]='PASS' if accepted else 'NOT_RUN'
    q.pop('acceptedArtifacts',None)
    if accepted:q['acceptedArtifacts']=dict(artifact_hashes)
    return value


def probe(label,phase='pending',manifest=None,catalog=None,edits=None,suffix='',old_source=False,
          carrier_present=None,corrupt_carrier=False,corrupt_artifact=None,target='source',expected=None):
    started=time.perf_counter();candidate_m=state_fixture(phase);candidate_c=copy.deepcopy(c)
    changed=False
    for action,value in ((manifest,candidate_m),(catalog,candidate_c)):
        if action:
            before=copy.deepcopy(value);action(value)
            assert before!=value,'NO_OP_MUTATION '+label
            changed=True
    edits=dict(edits or {})
    if suffix:edits[VOICE]=read_text(VOICE)+suffix
    for p,value in edits.items():
        assert value!=read_text(p),'NO_OP_FILE_MUTATION '+label
        changed=True
    if carrier_present is not None:
        assert phase!='actual' and carrier_present!=(phase=='pending'),'NO_OP_CARRIER_MUTATION '+label
        changed=True
    changed=changed or old_source or corrupt_carrier or corrupt_artifact is not None
    assert not expected or changed,'negative control must actually mutate its fixture: '+label
    gate=run_path(str(GATE),run_name='gate_mutation')
    if phase!='actual':
        # An explicit file-identity port, not a production constant/file change.
        gate['check'].__globals__['CARRIER_SHA']=FIXTURE_SHA
        gate['CARRIER_SHA']=FIXTURE_SHA
    def text(p,*a,**kw):
        if p==MANIFEST:return json.dumps(candidate_m,ensure_ascii=False)
        if p==CATALOG:return json.dumps(candidate_c,ensure_ascii=False)
        if p in edits:return edits[p]
        return read_text(p,*a,**kw)
    def present(p):
        if old_source and p==ROOT/'scripts/类定义/CfxA24Patch.as':return True
        if p==CARRIER and phase!='actual':return phase=='pending' if carrier_present is None else carrier_present
        return exists(p)
    def file_(p):
        if p==CARRIER and phase!='actual':return present(p)
        return is_file(p)
    def bytes_(p,*a,**kw):
        if p in edits:return edits[p].encode('utf-8')
        if p==CARRIER and phase!='actual':return FIXTURE_CARRIER+(b'changed' if corrupt_carrier else b'')
        value=read_bytes(p,*a,**kw)
        return value+b'changed' if corrupt_artifact and p==ROOT/corrupt_artifact else value
    def xml(source,*a,**kw):
        if isinstance(source,(str,Path)) and Path(source) in edits:
            return ET.ElementTree(ET.fromstring(edits[Path(source)]))
        return parse(source,*a,**kw)
    result=None
    try:
        with patch.object(Path,'read_text',text),patch.object(Path,'read_bytes',bytes_), \
             patch.object(Path,'exists',present),patch.object(Path,'is_file',file_), \
             patch.object(ET,'parse',xml),redirect_stdout(io.StringIO()):
            if target=='source':result=gate['check']()
            elif target=='retirement':result=gate['check_native_retirement'](candidate_m)
            elif target=='turret':result=run_path(str(TURRET),run_name='turret_mutation')['check']()
            elif target=='native':
                native=run_path(str(NATIVE),run_name='artifact_mutation');captured={}
                def load(p,*a,**kw):
                    return gate if Path(p)==GATE else run_path(p,*a,**kw)
                def write(p,value,*a,**kw):
                    captured.update(json.loads(value));return len(value)
                with patch.object(runpy,'run_path',load),patch.object(Path,'write_text',write), \
                     patch.object(sys,'argv',[str(NATIVE)]):
                    native['main']()
                # Require the shared-retirement failure, not unrelated old-SWF errors.
                raise AssertionError('; '.join(captured['errors']))
            else:raise ValueError(target)
    except AssertionError as error:
        if not expected or expected not in str(error):raise
        cases.append({'case':label,'fixture':phase,'target':target,'result':'KILLED','reason':str(error),
                      'seconds':round(time.perf_counter()-started,3)})
    else:
        if expected:raise AssertionError('MUTANT_SURVIVED '+label)
        row={'case':label,'fixture':phase,'target':target,'result':'PASS','seconds':round(time.perf_counter()-started,3)}
        if target=='source':row['consumerScan']=result['audio']['consumerScan']
        cases.append(row)


probe('actual current checkout',phase='actual')
probe('legal pending state fixture')
probe('legal retired state fixture',phase='retired')
probe('legacy source shell',old_source=True,expected='no retired source shell')
probe('legacy catalog class',catalog=lambda d:d['boot']['classes'].append('CfxSbcPatch'),expected='no retired catalog')
probe('missing independent turret entry',catalog=lambda d:d['boot'].update(entryClass='BootSequencer'),expected='independent turret boot')
probe('duplicate shared owner',catalog=lambda d:d['boot']['classes'].append('org.flashNight.arki.render.Sam4DisplayLayer'),expected='one shared owner')
probe('missing module',manifest=lambda d:d['modules'].pop(),expected='exactly three module outputs')
probe('missing art owner',manifest=lambda d:d['art'].pop(),expected='exactly two changed art source owners')
probe('wrong art output',manifest=lambda d:d['art'][0].update(output='flashswf/arts/things0.swf'),expected='publish profile supplies')
probe('release flag cannot bypass source gate',manifest=lambda d:d.update(releaseAllowed=True),expected='atomic native acceptance')
probe('unrecognized carrier state',manifest=lambda d:d['legacyAudio'].update(state='RETIRED'),expected='carrier retirement is not falsely claimed')
probe('pending cannot claim native PASS',manifest=lambda d:d.update(nativeStatus='PASS'),expected='native gate cannot be waived')
probe('pending cannot claim accepted publication state',manifest=lambda d:d.update(state='NATIVE_ACCEPTED_CANDIDATE'),expected='pending publication state must remain')
probe('pending cannot claim audio stop',manifest=lambda d:d['legacyAudio'].update(nativeStop='PASS'),expected='audio acceptance cannot be fabricated')
probe('pending carrier bytes changed',corrupt_carrier=True,expected='keep carrier bytes')
probe('pending carrier removed early',carrier_present=False,expected='keep carrier bytes')
for phase in ('pending','retired'):
    probe('empty native matrix',phase=phase,manifest=lambda d:d.update(nativeGates={}),expected='exact eleven gates')
    probe('missing native gate',phase=phase,manifest=lambda d:d['nativeGates'].pop('SbcCollisionContract'),expected='exact eleven gates')
    probe('unknown native gate',phase=phase,manifest=lambda d:d['nativeGates'].update(Other='PASS'),expected='exact eleven gates')
probe('retired cannot regress native status',phase='retired',manifest=lambda d:d.update(nativeStatus='NOT_RUN'),expected='complete native acceptance')
probe('retired cannot retain blocked publication state',phase='retired',manifest=lambda d:d.update(state='SOURCE_CANDIDATE_NATIVE_BLOCKED'),expected='native retirement requires NATIVE_ACCEPTED_CANDIDATE state')
probe('retired retains one NOT_RUN gate',phase='retired',manifest=lambda d:d['nativeGates'].update(OverlayForeground='NOT_RUN'),expected='complete native acceptance')
probe('retired retains failed gate',phase='retired',manifest=lambda d:d['nativeGates'].update(performanceABBA='FAIL'),expected='complete native acceptance')
probe('retired missing audio stop',phase='retired',manifest=lambda d:d['legacyAudio'].update(nativeStop='NOT_RUN'),expected='audio acceptance cannot be fabricated')
probe('retired carrier still present',phase='retired',carrier_present=True,expected='native retirement must remove carrier')
one_artifact=next(iter(artifact_hashes))
probe('retired missing accepted artifact',phase='retired',manifest=lambda d:d['legacyAudio']['acceptedArtifacts'].pop(one_artifact),expected='exactly five matching artifacts')
def corrupt_hash(d):
    hashes=d['legacyAudio']['acceptedArtifacts'];old=hashes[one_artifact]
    hashes[one_artifact]=('1' if old[0]=='0' else '0')+old[1:]
probe('retired artifact acceptance hash changed',phase='retired',manifest=corrupt_hash,expected='accepted native artifact changed')
probe('retired actual artifact bytes changed',phase='retired',corrupt_artifact=one_artifact,expected='accepted native artifact changed')
probe('native artifact gate reuses exact matrix',phase='retired',target='native',manifest=lambda d:d.update(nativeGates={}),
      expected='native retirement evidence rejected: native acceptance requires the exact eleven gates')
probe('native artifact gate reuses accepted hashes',phase='retired',target='native',manifest=corrupt_hash,
      expected='native retirement evidence rejected: accepted native artifact changed')
probe('native artifact gate reuses accepted publication state',phase='retired',target='native',manifest=lambda d:d.update(state='SOURCE_CANDIDATE_NATIVE_BLOCKED'),
      expected='native retirement evidence rejected: native retirement requires NATIVE_ACCEPTED_CANDIDATE state')

probe('AS carrier loader',suffix='\nloadMovie("sounds/cfx/charge.swf", holder);\n',expected='retired runtime source consumer')
for label,code in [('factory','BulletFactory.createBullet = function() {};'),
                   ('hit','HitUpdater.update = function() {};'),
                   ('sender','_root["子弹区域shoot传递"] = function() {};'),
                   ('persistent diagnostics','SharedObject.getLocal("sam4diag");')]:
    probe('global '+label,suffix='\n'+code+'\n',expected='no new global wrapper')
def frame_loader(p):
    text=read_text(p)
    return re.sub(r'(<DOMFrame\b[^>]*>)',r'\1<Actionscript><script><![CDATA[loadMovie("sounds/cfx/charge.swf", holder);]]></script></Actionscript>',text,count=1)
probe('production art XFL frame loader',edits={ART_DOC:frame_loader(ART_DOC)},expected='retired runtime source consumer')
probe('production module XFL frame loader',edits={MODULE_DOC:frame_loader(MODULE_DOC)},expected='retired runtime source consumer')
map_text=read_text(SOURCE_MAP);end=map_text.rfind('</')
probe('production configuration carrier path',edits={SOURCE_MAP:map_text[:end]+'<asset id="testLegacy" swf="sounds/cfx/charge.swf" symbolName="x"/>'+map_text[end:]},expected='retired runtime source consumer')
probe('historical diagnostic test is excluded',edits={TEST_SOURCE:read_text(TEST_SOURCE)+'\n// historical test spelling: CfxSbcPatch\n'})

doc=read_text(TURRET_DOC)
probe('turret media native-data pointer broken',target='turret',edits={TURRET_DOC:doc.replace('bitmapDataHRef="sam4-混沌使者-图标.dat"','bitmapDataHRef="missing.dat"',1)},expected='turret media dataHref mismatch')
probe('turret media editable-file pointer broken',target='turret',edits={TURRET_DOC:doc.replace('href="远古炮台/混沌使者-图标.png"','href="远古炮台/missing.png"',1)},expected='turret media href mismatch')
include=re.search(r'^.*<Include href="远古炮台/[^\n]+\n',doc,re.M).group()
probe('duplicate turret Include',target='turret',edits={TURRET_DOC:doc.replace(include,include+include,1)},expected='duplicate or missing turret Include')
media=re.search(r'^.*<DOMBitmapItem name="远古炮台/[^\n]+\n',doc,re.M).group()
probe('duplicate turret media',target='turret',edits={TURRET_DOC:doc.replace(media,media+media,1)},expected='duplicate or missing turret media')

for p,digest in baseline_hashes.items():
    assert hashlib.sha256(read_bytes(Path(p))).hexdigest()==digest,'negative control changed disk'
inputs=[GATE,NATIVE,TURRET,Path(__file__).resolve(),MANIFEST]
print(json.dumps({'suite':'issue541-publication-negative-controls','status':'PASS','cases':cases,
    'mutationsKilled':sum(row['result']=='KILLED' for row in cases),'positiveCases':sum(row['result']=='PASS' for row in cases),
    'elapsedSeconds':round(time.perf_counter()-suite_start,3),
    'fixtureBoundary':'Synthetic pending/retired carrier identity and acceptance records are memory-only. Actual checkout uses unchanged production constants. Neither fixture is native evidence.',
    'inputs':[{'path':str(p.relative_to(ROOT)),'sha256':hashlib.sha256(read_bytes(p)).hexdigest()} for p in inputs],
    'native':'NOT_RUN'},ensure_ascii=False,indent=2))
