#!/usr/bin/env python3
"""Current source authority/asset closure. This is never a native artifact PASS.

The unchanged old audio carrier is quarantined until real FP20 stop/pause/audio
acceptance. Its presence is admitted only with no source consumer, exact frozen
bytes, complete replacement sources and an explicit NOT_RUN publication block.
"""
from pathlib import Path
import hashlib, json, re, runpy, xml.etree.ElementTree as ET

ROOT=Path(__file__).resolve().parents[2]
LEGACY=['CfxBoot','CfxSalvoPatch','CfxA24Patch','CfxXl2Patch','CfxRocketTrailPatch','CfxBeamLightningPatch','CfxSbcPatch','CfxSbcDiag']
NEW=['org.flashNight.arki.render.Sam4DisplayLayer','org.flashNight.arki.render.Sam4SbcFlameVisual','org.flashNight.arki.audio.Sam4SbcSoundVoice']
CARRIER='sounds/cfx/charge.swf'
CARRIER_SHA='829390cf57766a24c805273576f1d9080c9888df23533013ecc74066a4e1bfc1'
NATIVE_GATES=frozenset(['CS6ThreeModules','CS6Antigravity','CS6Things','freshArtifactOwnership',
    'focusedAVM1','localSoundVoices','eightWeaponsGameplay','eightWeaponsVisualAudio',
    'SbcCollisionContract','OverlayForeground','performanceABBA'])
AUDIO_GATES=('nativeAttach','nativeStop','nativePauseResume','audition','nativeArtifactRetirement')
PENDING='QUARANTINED_UNREACHABLE_NATIVE_PENDING'
RETIRED='RETIRED_AFTER_NATIVE'
PENDING_PUBLICATION='SOURCE_CANDIDATE_NATIVE_BLOCKED'
ACCEPTED_PUBLICATION='NATIVE_ACCEPTED_CANDIDATE'
FORBIDDEN=re.compile(r'\b(?:'+ '|'.join(LEGACY)+r'|CfxChargeSound|CfxChargeFull|CfxRollLoop)\b|sounds/cfx/charge\.swf|__cfxCharge')


def read(p):return (ROOT/p).read_text(encoding='utf-8-sig')
def demand(value,label):
    if not value:raise AssertionError(label)


def has_retired_consumer(text):
    # Vector-heavy XFLs are large. Reject impossible matches with native string
    # search before the word-boundary regexp; no result/file cache can go stale.
    return ('Cfx' in text or 'sounds/cfx/charge.swf' in text or '__cfxCharge' in text) and FORBIDDEN.search(text) is not None


def check_native_matrix(manifest,accepted=False):
    gates=manifest.get('nativeGates',{})
    demand(isinstance(gates,dict) and set(gates)==NATIVE_GATES,
           'native acceptance requires the exact eleven gates')
    demand(all(value in ('NOT_RUN','PASS','FAIL') for value in gates.values()),'invalid native gate status')
    if accepted:
        demand(manifest.get('nativeStatus')=='PASS' and all(gates[name]=='PASS' for name in NATIVE_GATES),
               'complete native acceptance before deletion')


def check_native_retirement(manifest):
    """Validate externally recorded acceptance and its exact current artifacts.

    This verifies an acceptance record; it does not execute or manufacture native
    tests. Both the source transition and artifact gate use this same function.
    """
    check_native_matrix(manifest,accepted=True)
    demand(manifest.get('state')==ACCEPTED_PUBLICATION,'native retirement requires NATIVE_ACCEPTED_CANDIDATE state')
    q=manifest['legacyAudio']
    demand(q.get('path')==CARRIER and q.get('sha256')==CARRIER_SHA,'exact frozen carrier identity')
    demand(q.get('state')==RETIRED,'native artifact acceptance requires RETIRED_AFTER_NATIVE')
    demand(not (ROOT/CARRIER).exists(),'native retirement must remove carrier')
    for field in AUDIO_GATES:
        demand(q.get(field)=='PASS','audio acceptance cannot be fabricated: '+field)
    outputs=[r['output'] for r in manifest['modules']+manifest['art']]
    demand(len(outputs)==len(set(outputs))==5,'native acceptance requires exactly five output identities')
    accepted=q.get('acceptedArtifacts',{})
    demand(isinstance(accepted,dict) and set(accepted)==set(outputs),
           'native acceptance records exactly five matching artifacts')
    for p,sha in accepted.items():
        artifact=ROOT/p
        demand(isinstance(sha,str) and re.fullmatch('[0-9a-f]{64}',sha) is not None,
               'invalid accepted native artifact hash '+p)
        demand(artifact.is_file() and hashlib.sha256(artifact.read_bytes()).hexdigest()==sha,
               'accepted native artifact changed '+p)
    return {'state':RETIRED,'nativeStatus':'PASS','gates':len(NATIVE_GATES),
            'acceptedArtifacts':accepted,'nativeExecutedByThisTool':False}


def production_sources(manifest):
    """Scope live AS, production XFL/config; omit tools/docs/tmp and native hosts."""
    paths={}
    for folder in ('scripts/类定义','scripts/逻辑','scripts/asLoaderManifest','scripts/asLoaderModuleRoots'):
        for p in (ROOT/folder).rglob('*.as'):
            if p.name.endswith('Test.as') or any(part.lower() in ('test','tests') for part in p.relative_to(ROOT/folder).parts[:-1]):
                continue
            paths[p]='as'
    # Module XFLs are live entry points. scripts/*NativeHost and TestLoader are
    # intentionally not scanned; their historical/negative fixtures are not shipped.
    owners={ROOT/Path(row['xfl']).parent for row in manifest['modules']}
    # All editable production art XFLs, including unchanged owners, may contain
    # frame scripts. The repository's diagnostic/export copies live under tmp.
    owners.update(p.parent for p in (ROOT/'flashswf').rglob('DOMDocument.xml'))
    for owner in owners:
        for p in owner.rglob('*.xml'):paths[p]='xflXml'
        for p in owner.rglob('*.as'):paths[p]='as'
    for p in (ROOT/'data').rglob('*'):
        if p.suffix.lower() in ('.xml','.json','.toml') and p.is_file():paths[p]='config'
    for name in ('config.xml','config.toml','scripts/asLoader.settings-compat.json'):
        p=ROOT/name
        if p.is_file():paths[p]='config'
    return paths


def check_audio_quarantine():
    manifest=json.loads(read('docs/issue-541/publication-closure.json'))
    q=manifest['legacyAudio']
    demand(q['path']==CARRIER and q['sha256']==CARRIER_SHA,'exact frozen carrier identity')
    demand(q['state'] in (PENDING,RETIRED),'carrier retirement is not falsely claimed')
    demand(manifest['releaseAllowed'] is False,'native gate cannot be waived')
    check_native_matrix(manifest)
    carrier=ROOT/CARRIER
    pending=q['state']==PENDING
    if pending:
        demand(manifest.get('state')==PENDING_PUBLICATION,'pending publication state must remain SOURCE_CANDIDATE_NATIVE_BLOCKED')
        demand(manifest['nativeStatus']=='NOT_RUN','native gate cannot be waived')
        demand(carrier.is_file() and hashlib.sha256(carrier.read_bytes()).hexdigest()==CARRIER_SHA,'keep carrier bytes until native acceptance')
    else:
        check_native_retirement(manifest)
    for field in AUDIO_GATES:
        demand(q[field]==('NOT_RUN' if pending else 'PASS'),'audio acceptance cannot be fabricated: '+field)
    counts={'as':0,'xflXml':0,'config':0}
    for p,kind in production_sources(manifest).items():
        text=p.read_text(encoding='utf-8-sig')
        demand(not has_retired_consumer(text),'retired runtime source consumer: '+str(p.relative_to(ROOT)))
        counts[kind]+=1
    for field in ['sourceAssembly','sourceManifest','voiceClass','anchorSource']:
        demand((ROOT/q[field]).is_file(),'replacement source exists: '+field)
    return {'state':q['state'],'sourceConsumers':0,'consumerScan':counts,
            'consumerScope':'literal retired identifiers in production AS/XFL/config; excludes test hosts, tests, tools, docs and tmp',
            'nativeStatus':manifest['nativeStatus'],'carrierBytesUnchanged':pending}


def check():
    checks=0
    def ok(v,label):
        nonlocal checks
        demand(v,label);checks+=1
    m=json.loads(read('docs/issue-541/publication-closure.json'));c=json.loads(read('tools/asloader-modules.json'))
    ok(m['baseline']=='18750bf6eb399d6aa5d4b982e82d984c2e31c8ec','frozen pickup baseline')
    ok(m['atomicAcceptance'] is True and m['releaseAllowed'] is False,'atomic native acceptance is mandatory')
    for name in LEGACY:
        ok(not (ROOT/('scripts/类定义/'+name+'.as')).exists(),'no retired source shell '+name)
        ok(all(name not in c[k]['classes'] for k in ['boot','shared','resident']),'no retired catalog '+name)
    ok(c['boot']['entryClass']=='CfxAncientBoot','retain declared independent turret boot')
    boot=read('scripts/类定义/CfxAncientBoot.as')
    ok(re.findall(r'(Cfx\w+)\.boot\(',boot)==['CfxAncientTurretPatch'],'turret entry has exactly one independent consumer')
    turret=read('scripts/类定义/CfxAncientTurretPatch.as')
    ok('patchSalvoHook' not in turret and 'CfxSalvoPatch' not in turret,'remove obsolete sender wrapper repair')
    for name in NEW:
        ok([k for k in ['resident','shared','boot'] if name in c[k]['classes']]==['shared'],'one shared owner '+name)
    bad_runtime=re.compile(r'\bSharedObject\b|\bsetInterval\s*\(|_root\.onEnterFrame\s*=|'
        r'(?:BulletFactory|HitUpdater|ImpactStateHandler|DodgeHandler|RayVfxManager)\.\w+\s*=\s*function|'
        r'_root(?:\.子弹区域shoot传递|\["子弹区域shoot传递"\])\s*=')
    for file in (ROOT/'scripts/类定义/org/flashNight').rglob('Sam4*.as'):
        if file.stem.endswith('Test'):continue
        ok(not bad_runtime.search(file.read_text(encoding='utf-8-sig')),'no new global wrapper or persistent diagnostic '+str(file.relative_to(ROOT)))
    module_names=[r['name'] for r in m['modules']]
    ok(sorted(module_names)==['boot','resident','shared'],'exactly three module outputs')
    for row in m['modules']:
        v=c[row['name']]
        ok(row['xfl']==v['xfl'] and row['output']==v['swf'],'current module output '+row['name'])
        ok(row['entry']=='scripts/publish-asloader-modules.ps1','standard module publisher')
    owners={r['owner'] for r in m['art']}
    ok(owners=={'flashswf/arts/new/Antigravity专用素材','flashswf/arts/things'} and len(m['art'])==2,'exactly two changed art source owners')
    for row in m['art']:
        owner=Path(row['owner']);doc=ROOT/owner/'DOMDocument.xml'
        ok(doc.is_file(),'real art source '+str(owner))
        profile=ET.fromstring(read(str(owner/'PublishSettings.xml')))
        swf=profile.findtext('.//PublishFormatProperties/flashFileName')
        ok(row['output']==str(owner.parent/swf),'publish profile supplies art output '+str(owner))
    audio=check_audio_quarantine();checks+=1
    # The WAV samples and native XFL media graph are verified from canonical data.
    mod=runpy.run_path(str(ROOT/'tools/issue541/assemble-audio.py'),run_name='audio_source_check')
    for p,data in mod['generated_files']().items():ok(p.is_file() and p.read_bytes()==data,'exact PCM/XFL assembly '+str(p.relative_to(ROOT)))
    turret_check=runpy.run_path(str(ROOT/'tools/issue541/recover-turrets.py'),run_name='turret_source_check')['check']()
    ok(turret_check['unresolved']==0,'four turret export dependency graphs are closed')
    source=read('scripts/类定义/org/flashNight/arki/audio/Sam4SbcSoundVoice.as')
    ok('Sam4SbcAudioAnchor' in source and 'attachSound' in source and '.stop(' in source,'real local Sound consumer')
    ok('loadMovie' not in source and 'loadSound' not in source and 'onEnterFrame' not in source,'no standalone carrier or polling driver')
    return {'status':'PASS','scope':'SOURCE_ONLY','checks':checks,'legacyClasses':8,'newSharedOwners':3,
            'artOwners':2,'audio':audio,'nativeStatus':m['nativeStatus'],'nativeExecutedByThisTool':False,'releaseAllowed':False,
            'artifactGate':'BLOCKED until fresh CS6 outputs and native acceptance' if m['nativeStatus']!='PASS' else 'SEPARATE_NATIVE_ARTIFACT_GATE_REQUIRED'}


if __name__=='__main__':print(json.dumps(check(),ensure_ascii=False,indent=2))
