#!/usr/bin/env python3
"""Current source authority/asset closure. This is never a native artifact PASS.

The unchanged old audio carrier is quarantined until real FP20 stop/pause/audio
acceptance. Its presence is admitted only with no source consumer, exact frozen
bytes, complete replacement sources and an explicit NOT_RUN publication block.
"""
from pathlib import Path
from functools import lru_cache
import ast, hashlib, json, posixpath, re, runpy, sys, xml.etree.ElementTree as ET

ROOT=Path(__file__).resolve().parents[2]
LEGACY=['CfxBoot','CfxSalvoPatch','CfxA24Patch','CfxXl2Patch','CfxRocketTrailPatch','CfxBeamLightningPatch','CfxSbcPatch','CfxSbcDiag']
NEW=['org.flashNight.arki.render.Sam4DisplayLayer','org.flashNight.arki.render.Sam4SbcFlameVisual','org.flashNight.arki.audio.Sam4SbcSoundVoice']
CARRIER='sounds/cfx/charge.swf'
CARRIER_SHA='829390cf57766a24c805273576f1d9080c9888df23533013ecc74066a4e1bfc1'
PATHS=runpy.run_path(str(Path(__file__).with_name('asset_paths.py')))
EVIDENCE=runpy.run_path(str(Path(__file__).with_name('native_evidence.py')))
NATIVE_GATES=EVIDENCE['NATIVE_GATES']
AUDIO_GATES=EVIDENCE['AUDIO_GATES']
PENDING='QUARANTINED_UNREACHABLE_NATIVE_PENDING'
RETIRED='RETIRED_AFTER_NATIVE'
PENDING_PUBLICATION='SOURCE_CANDIDATE_NATIVE_BLOCKED'
FORBIDDEN=re.compile(r'\b(?:'+ '|'.join(LEGACY)+r'|CfxChargeSound|CfxChargeFull|CfxRollLoop)\b|sounds/cfx/charge\.swf|__cfxCharge')
RETAINED_WRITERS={
    'scripts/逻辑/战斗系统/战斗系统_fs_lsy_aka_重写子弹生成逻辑.as':{'_root.子弹区域shoot传递'},
    'scripts/类定义/CfxAncientTurretPatch.as':{'_root.子弹区域shoot传递'},
    'scripts/类定义/org/flashNight/neur/Server/CombatMotionTelemetry.as':{'_root.子弹区域shoot传递'},
}
PROTECTED_CLASSES=frozenset(('BulletFactory','HitUpdater','ImpactStateHandler','DodgeHandler','RayVfxManager'))
TOKENS=re.compile(r'(?P<comment>//[^\n]*|/\*[\s\S]*?\*/)|(?P<string>"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\')|(?P<word>[\w$]+)|(?P<operator>===|!==|==|!=|\+=|-=|\S)')


def read(p):return (ROOT/p).read_text(encoding='utf-8-sig')
def demand(value,label):
    if not value:raise AssertionError(label)


def has_retired_consumer(text,kind='as'):
    # Vector-heavy XFLs are large. Reject impossible matches with native string
    # search before the word-boundary regexp; no result/file cache can go stale.
    if not ('Cfx' in text or 'charge.swf' in text or '__cfxCharge' in text):return False
    if kind=='xflXml':
        # A historical name in an artist comment is not a startup consumer.
        root=ET.fromstring(text)
        return any(has_retired_consumer(node.text or '') for node in root.iter()
            if node.tag.split('}')[-1]=='script')
    if kind=='config':
        # Config text remains a data-reference check; XML comments are omitted.
        if text.lstrip('\ufeff \t\r\n').startswith('<'):
            text=ET.tostring(ET.fromstring(text),encoding='unicode')
        return FORBIDDEN.search(text) is not None
    names=set(LEGACY)|{'CfxChargeSound','CfxChargeFull','CfxRollLoop'}
    return any((kind=='word' and (word in names or word.startswith('__cfxCharge')))
        or (kind=='string' and (word in names or str(word).replace('\\','/')==CARRIER))
        for kind,word in tokens(text))


def check_native_retirement(manifest, reference, current_inputs):
    """Explicit version acceptance only; the daily source gate never calls this."""
    q=manifest['legacyAudio']
    demand(q.get('path')==CARRIER and q.get('sha256')==CARRIER_SHA,'exact frozen carrier identity')
    demand(q.get('state')==RETIRED,'native artifact acceptance requires RETIRED_AFTER_NATIVE')
    demand(not (ROOT/CARRIER).exists(),'native retirement must remove carrier')
    outputs=[r['output'] for r in manifest['modules']+manifest['art']]
    return EVIDENCE['verify_acceptance'](ROOT,reference,expected_outputs=outputs,
        expected_inputs=current_inputs,compare_artifacts=True)


def tokens(source):
    result=[]
    for match in TOKENS.finditer(source):
        kind=match.lastgroup
        if kind=='comment':continue
        text=match.group()
        if kind=='string':
            try:text=ast.literal_eval(text)
            except (ValueError,SyntaxError):text=text[1:-1]
        result.append((kind,text))
    return result


def member_uses(source):
    """Token-level member calls/writes, insensitive to comments/quote style.

    This is a focused ownership check, not a general AS2 evaluator or proof
    against arbitrary aliases. Real startup/ordinary-route fixtures remain the
    behavioral gate. Strings that merely describe code are not executable uses.
    """
    stream=tokens(source)
    for index,(kind,word) in enumerate(stream):
        if kind!='word' or index+3>=len(stream):continue
        j=index+1
        if stream[j][1]=='.' and stream[j+1][0]=='word':
            name=stream[j+1][1];j+=2
        elif stream[j][1]=='[' and stream[j+1][0]=='string' and stream[j+2][1]==']':
            name=stream[j+1][1];j+=3
        else:continue
        if j<len(stream):yield word,name,stream[j][1],stream[j+1][1] if j+1<len(stream) else None


@lru_cache(maxsize=256)
def global_takeovers(source,method_policy):
    if not ('子弹区域shoot传递' in source or any(name in source for name in PROTECTED_CLASSES)):return frozenset()
    methods=set(method_policy)
    return frozenset(owner+'.'+name for owner,name,operation,rhs in member_uses(source)
        if operation in ('=','+=','-=') and (owner in PROTECTED_CLASSES and (rhs=='function' or (owner,name) in methods)
            or owner=='_root' and name=='子弹区域shoot传递'))


def xfl_takeovers(source,method_policy):
    # The fast filter avoids parsing most vector documents. Only actual frame
    # script text enters the AS tokenizer; XML geometry/comments are not code.
    if not ('子弹区域shoot传递' in source or any(name in source for name in PROTECTED_CLASSES)):return frozenset()
    result=set()
    for node in ET.fromstring(source).iter():
        if node.tag.split('}')[-1]=='script':result.update(global_takeovers(node.text or '',method_policy))
    return frozenset(result)


@lru_cache(maxsize=1)
def publisher_include_policy():
    # Reuse the live publisher's directive/path rules. This imports pure helpers;
    # it never plans, materializes, publishes or changes the shared toolchain.
    tools=Path(__file__).resolve().parents[1]
    sys.path.insert(0,str(tools))
    try:return runpy.run_path(str(tools/'asloader_incremental_inputs.py'),run_name='cfn541_include_policy')
    finally:sys.path.pop(0)


@lru_cache(maxsize=256)
def parsed_includes(raw):
    return tuple(publisher_include_policy()['includes'](raw))


def module_include_sources(manifest,root=ROOT):
    """Actual XFL frame/catalog class include closure, with publisher bases.

    Frame includes stay relative to the XFL project even when nested. Class
    includes also inspect their physical directory and source classpath root;
    all existing candidates are captured as in the current publisher. Generated
    mirror counterparts derive from these already-owned original class bytes.
    """
    root=Path(root).resolve();policy=publisher_include_policy();result=set();raws={}
    catalog=json.loads((root/'tools/asloader-modules.json').read_text(encoding='utf-8-sig'))
    def raw(rel):
        if rel not in raws:raws[rel]=policy['read_owned'](root,rel)
        return raws[rel]
    def directives(data):
        return parsed_includes(data) if b'#' in data and b'include' in data else ()
    for module in manifest['modules']:
        project=posixpath.dirname(PATHS['relative_name'](module['xfl']))
        visited=set();resolving=set()
        def walk(rel,class_context,include_target=True):
            if include_target:result.add(PATHS['source_file'](root,rel))
            key=(rel,class_context)
            demand(key not in resolving,'recursive production include '+rel)
            if key in visited:return
            resolving.add(key)
            for target in directives(raw(rel)):
                bases=[project]
                if class_context:bases.extend((posixpath.dirname(rel),'scripts/类定义'))
                candidates={policy['relative'](base,target) for base in bases}
                hits=sorted(name for name in candidates if PATHS['source_file'](root,name).is_file())
                demand(hits,'unresolved production include '+target+' from '+rel)
                for name in hits:walk(name,class_context)
            resolving.remove(key);visited.add(key)
        owner=PATHS['source_file'](root,project)
        for file in owner.rglob('*.xml'):
            data=file.read_bytes()
            if b'#' not in data or b'include' not in data:continue
            for node in ET.fromstring(data).iter():
                if node.tag.split('}')[-1]!='script':continue
                for target in directives((node.text or '').encode('utf-8')):
                    walk(policy['relative'](project,target),False)
        for name in catalog[module['name']]['classes']:
            walk('scripts/类定义/'+name.replace('.','/')+'.as',True,False)
    return result


def production_sources(manifest):
    """Scope live AS, production XFL/config; omit tools/docs/tmp and native hosts."""
    paths={}
    for folder in ('scripts/类定义','scripts/逻辑','scripts/macros','scripts/asLoaderManifest','scripts/asLoaderModuleRoots'):
        for p in (ROOT/folder).rglob('*.as'):
            if p.name.endswith('Test.as') or any(part.lower() in ('test','tests') for part in p.relative_to(ROOT/folder).parts[:-1]):
                continue
            paths[p]='as'
    # Module XFLs are live entry points. scripts/*NativeHost and TestLoader are
    # intentionally not scanned; their historical/negative fixtures are not shipped.
    owners={PATHS['source_file'](ROOT,row['xfl']).parent for row in manifest['modules']}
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
    # Include targets can live outside the broad class/logic inventories, e.g.
    # communication, engine, presentation, or any future author-owned directory.
    # Even a Test-named file becomes production if a real entry includes it.
    for p in module_include_sources(manifest):paths[p]='includedAs'
    return paths


def check_audio_quarantine(source_snapshot=None):
    manifest=json.loads(read('docs/issue-541/publication-closure.json'))
    q=manifest['legacyAudio']
    demand(q['path']==CARRIER and q['sha256']==CARRIER_SHA,'exact frozen carrier identity')
    demand(q['state'] in (PENDING,RETIRED),'carrier retirement is not falsely claimed')
    demand(manifest['releaseAllowed'] is False,'native gate cannot be waived')
    demand(manifest.get('nativeStatus')=='NOT_RUN','daily source checks cannot claim native PASS')
    demand(not manifest.get('nativeGates') and not any(field in q for field in AUDIO_GATES),
           'native acceptance belongs to a version receipt, not daily source flags')
    carrier=ROOT/CARRIER
    pending=q['state']==PENDING
    accepted=None
    if pending:
        demand(carrier.is_file() and hashlib.sha256(carrier.read_bytes()).hexdigest()==CARRIER_SHA,'keep carrier bytes until native acceptance')
        demand(q.get('retirementAcceptance') is None,'pending carrier has no completed retirement receipt')
    else:
        demand(not carrier.exists(),'retired carrier must remain absent')
        # Preserve the historical proof of the one-time deletion. A subsequent
        # author edit/rebuild is not compared to this old version's SWF hashes.
        accepted=EVIDENCE['verify_acceptance'](ROOT,q.get('retirementAcceptance'))
    counts={'as':0,'xflXml':0,'config':0}
    sources=source_snapshot.items() if source_snapshot is not None else (
        (p,(kind,p.read_text(encoding='utf-8-sig'))) for p,kind in production_sources(manifest).items())
    catalog=json.loads(read('tools/asloader-modules.json'))
    class_files={ROOT/('scripts/类定义/'+name.replace('.','/')+'.as')
        for module in ('resident','shared','boot') for name in catalog[module]['classes']}
    method_policy=[]
    for file in class_files:
        if file.stem in PROTECTED_CLASSES:
            method_policy.extend((file.stem,name) for name in re.findall(r'\bfunction\s+(\w+)\s*\(',file.read_text(encoding='utf-8-sig')))
    method_policy=tuple(sorted(method_policy))
    for p,(kind,text) in sources:
        demand(not has_retired_consumer(text,kind),'retired runtime source consumer: '+str(p.relative_to(ROOT)))
        if kind in ('xflXml','includedAs') or kind=='as' and (p in class_files or p.is_relative_to(ROOT/'scripts/逻辑')
                or p.is_relative_to(ROOT/'flashswf')
                or p.is_relative_to(ROOT/'scripts') and 'macros' in p.relative_to(ROOT/'scripts').parts):
            relative=PATHS['repository_name'](p,ROOT)
            writes=xfl_takeovers(text,method_policy) if kind=='xflXml' else global_takeovers(text,method_policy)
            forbidden=writes-RETAINED_WRITERS.get(relative,set())
            demand(not forbidden,'no new global wrapper '+relative+': '+','.join(sorted(forbidden)))
        counts['as' if kind=='includedAs' else kind]+=1
    for field in ['sourceAssembly','sourceManifest','voiceClass','anchorSource']:
        demand((ROOT/q[field]).is_file(),'replacement source exists: '+field)
    return {'state':q['state'],'sourceConsumers':0,'consumerScan':counts,
            'consumerScope':'literal retired identifiers in production AS/XFL/config; excludes test hosts, tests, tools, docs and tmp',
            'nativeStatus':'NOT_RUN','carrierBytesUnchanged':pending,'historicalRetirement':accepted,
            'currentArtifactsCompared':False}


def publication_inputs(manifest):
    """Capture current inputs only on an explicit native version operation."""
    paths=set(production_sources(manifest))
    paths.add(ROOT/'tools/asloader-modules.json')
    paths.add(ROOT/'tools/issue541/asset_paths.py')
    paths.update(ROOT/name for name in publisher_include_policy()['RECIPES'])
    paths.update(PATHS['source_file'](ROOT,row['entry']) for row in manifest['modules'])
    assembly=json.loads(read('tools/sam4-weapons-assets/assembly.json'))
    for folder in ('tools/sam4-weapons-assets',assembly['sourceDirectory']):
        paths.update(p for p in PATHS['source_file'](ROOT,folder).rglob('*') if p.is_file() and p.suffix.lower() in ('.json','.py','.svg'))
    for row in manifest['art']:
        owner=PATHS['source_file'](ROOT,row['owner'])
        paths.update(p for p in owner.rglob('*') if p.is_file() and p.suffix.lower() in ('.xml','.xfl','.wav','.png','.dat'))
        for tool in row['sourceTools']:paths.add(PATHS['source_file'](ROOT,tool))
    audio=runpy.run_path(str(ROOT/'tools/issue541/assemble-audio.py'),run_name='audio_snapshot')
    paths.add(ROOT/'tools/issue541/audio-sources.json')
    for row in audio['current_sounds']():paths.add(PATHS['source_file'](ROOT,row['path']))
    return {PATHS['repository_name'](p,ROOT):hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(paths)}


def check(source_snapshot=None):
    checks=0
    def ok(v,label):
        nonlocal checks
        demand(v,label);checks+=1
    m=json.loads(read('docs/issue-541/publication-closure.json'));c=json.loads(read('tools/asloader-modules.json'))
    ok(m.get('schema')=='cfn541-publication-closure.v2' and m.get('state')=='DAILY_SOURCE_CONTRACT','current source contract schema')
    ok(m['atomicAcceptance'] is True and m['releaseAllowed'] is False,'atomic native acceptance is mandatory')
    for name in LEGACY:
        ok(not (ROOT/('scripts/类定义/'+name+'.as')).exists(),'no retired source shell '+name)
        ok(all(name not in c[k]['classes'] for k in ['boot','shared','resident']),'no retired catalog '+name)
    ok(c['boot']['entryClass']=='CfxAncientBoot','retain declared independent turret boot')
    boot=read('scripts/类定义/CfxAncientBoot.as')
    ok([(owner,name) for owner,name,operation,rhs in member_uses(boot) if operation=='(' and name=='boot']
        ==[('CfxAncientTurretPatch','boot')],'turret entry has exactly one independent consumer')
    turret=read('scripts/类定义/CfxAncientTurretPatch.as')
    ok('patchSalvoHook' not in turret and 'CfxSalvoPatch' not in turret,'remove obsolete sender wrapper repair')
    for name in NEW:
        ok([k for k in ['resident','shared','boot'] if name in c[k]['classes']]==['shared'],'one shared owner '+name)
    bad_runtime=re.compile(r'\bSharedObject\b|\bsetInterval\s*\(|_root\.onEnterFrame\s*=|'
        r'(?:BulletFactory|HitUpdater|ImpactStateHandler|DodgeHandler|RayVfxManager)\.\w+\s*=\s*function|'
        r'_root(?:\.子弹区域shoot传递|\["子弹区域shoot传递"\])\s*=')
    # Specific new runtime roles, not a filename-prefix policy. Global protected
    # writes are checked across the actual module catalog/logic consumers below.
    for name in NEW:
        file=ROOT/('scripts/类定义/'+name.replace('.','/')+'.as')
        ok(not bad_runtime.search(file.read_text(encoding='utf-8-sig')),'no new global wrapper or persistent diagnostic '+str(file.relative_to(ROOT)))
    module_names=[r['name'] for r in m['modules']]
    ok(sorted(module_names)==['boot','resident','shared'],'exactly three module outputs')
    for row in m['modules']:
        v=c[row['name']]
        ok(PATHS['relative_name'](row['xfl'])==PATHS['relative_name'](v['xfl'])
            and PATHS['relative_name'](row['output'])==PATHS['relative_name'](v['swf']),'current module output '+row['name'])
        ok(row['entry']=='scripts/publish-asloader-modules.ps1','standard module publisher')
    owners={PATHS['relative_name'](r['owner']) for r in m['art']}
    ok(owners=={'flashswf/arts/new/Antigravity专用素材','flashswf/arts/things'} and len(m['art'])==2,'exactly two changed art source owners')
    for row in m['art']:
        owner=PATHS['relative_name'](row['owner']);doc=PATHS['source_file'](ROOT,owner)/'DOMDocument.xml'
        ok(doc.is_file(),'real art source '+str(owner))
        profile=ET.fromstring(read(owner+'/PublishSettings.xml'))
        swf=profile.findtext('.//PublishFormatProperties/flashFileName')
        ok(PATHS['relative_name'](row['output'])==PATHS['published_output'](owner,swf),'publish profile supplies art output '+str(owner))
    audio=check_audio_quarantine(source_snapshot);checks+=1
    # The WAV samples and native XFL media graph are verified from canonical data.
    mod=runpy.run_path(str(ROOT/'tools/issue541/assemble-audio.py'),run_name='audio_source_check')
    for p,data in mod['generated_files']().items():ok(p.is_file() and p.read_bytes()==data,'exact PCM/XFL assembly '+str(p.relative_to(ROOT)))
    turret_check=runpy.run_path(str(ROOT/'tools/issue541/recover-turrets.py'),run_name='turret_source_check')['check']()
    ok(turret_check['unresolved']==0,'four turret export dependency graphs are closed')
    source=read('scripts/类定义/org/flashNight/arki/audio/Sam4SbcSoundVoice.as')
    ok('Sam4SbcAudioAnchor' in source and 'attachSound' in source and '.stop(' in source,'real local Sound consumer')
    ok('loadMovie' not in source and 'loadSound' not in source and 'onEnterFrame' not in source,'no standalone carrier or polling driver')
    return {'status':'PASS','scope':'DAILY_SOURCE_ONLY','checks':checks,'legacyClasses':8,'newSharedOwners':3,
            'artOwners':2,'audio':audio,'nativeStatus':'NOT_RUN','nativeExecutedByThisTool':False,'releaseAllowed':False,
            'retainedGlobalWriters':list(RETAINED_WRITERS),
            'artifactGate':'EXPLICIT_VERSION_RECEIPT_REQUIRED; source PASS does not sign current artifacts'}


if __name__=='__main__':print(json.dumps(check(),ensure_ascii=False,indent=2,default=list))
