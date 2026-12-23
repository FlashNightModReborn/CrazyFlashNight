#!/usr/bin/env python3
"""Run real source/asset/evidence gates with isolated author and version fixtures.

One full current-source scan precedes targeted in-memory source mutations. Small
asset/Git fixtures live in a temporary directory; no production source or SWF is
mutated. Synthetic PASS receipts exercise validation only: AVM1/CS6 is NOT_RUN.
"""
from pathlib import Path, PureWindowsPath
from contextlib import redirect_stdout
from unittest.mock import patch
import copy, hashlib, io, json, re, runpy, struct, subprocess, tempfile, time
import xml.etree.ElementTree as ET

ROOT=Path(__file__).resolve().parents[2]
TOOLS=ROOT/'tools/issue541'
GATE=TOOLS/'source-closure.py'
MANIFEST=ROOT/'docs/issue-541/publication-closure.json'
CATALOG=ROOT/'tools/asloader-modules.json'
VOICE=ROOT/'scripts/类定义/org/flashNight/arki/audio/Sam4SbcSoundVoice.as'
TEST_SOURCE=ROOT/'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4SbcCannonTest.as'
ART_DOC=ROOT/'flashswf/arts/new/Antigravity专用素材/DOMDocument.xml'
MODULE_DOC=ROOT/'scripts/asLoader/DOMDocument.xml'
SOURCE_MAP=ROOT/'data/items/asset_source_map.xml'
BOOT=ROOT/'scripts/类定义/CfxAncientBoot.as'
OTHER_CLASS=ROOT/'scripts/类定义/org/flashNight/arki/component/Effect/EffectSystem.as'
MACRO=ROOT/'scripts/macros/FLAG_GRENADE.as'
COMM=ROOT/'scripts/通信/通信_fs_帧计时器.as'
CARRIER=ROOT/'sounds/cfx/charge.swf'
read_text=Path.read_text;read_bytes=Path.read_bytes;exists=Path.exists;is_file=Path.is_file;parse=ET.parse
load=lambda name:runpy.run_path(str(TOOLS/name),run_name='publication_fixture_'+name.replace('-','_'))
gate=load('source-closure.py');evidence=load('native_evidence.py');native=load('check-native-artifacts.py')
turret=load('recover-turrets.py');paths=load('asset_paths.py');audio=load('assemble-audio.py');audit=load('audit.py')
manifest=json.loads(read_text(MANIFEST,encoding='utf-8-sig'));catalog=json.loads(read_text(CATALOG,encoding='utf-8-sig'))
FIXTURE_CARRIER=b'SYNTHETIC quarantine identity; never a native SWF'
FIXTURE_SHA=hashlib.sha256(FIXTURE_CARRIER).hexdigest()
cases=[];suite_start=time.perf_counter();source_texts={};source_paths={}


def sha(data):return hashlib.sha256(data).hexdigest()
def text(path):
    if path not in source_texts:source_texts[path]=read_text(path,encoding='utf-8-sig')
    return source_texts[path]


def case(label, action, expected=None):
    start=time.perf_counter()
    try:result=action()
    except (AssertionError,ValueError,KeyError,OSError) as error:
        if not expected or expected not in str(error):raise AssertionError(label+': '+str(error)) from error
        cases.append({'case':label,'result':'KILLED','reason':str(error),'seconds':round(time.perf_counter()-start,4)})
        return None
    if expected:raise AssertionError('MUTANT_SURVIVED '+label)
    cases.append({'case':label,'result':'PASS','detail':result,'seconds':round(time.perf_counter()-start,4)})
    return result


def must(value,label):
    assert value,label


def source_probe(label, *, phase='pending', edit_manifest=None, edit_catalog=None, edits=None,
                 old_source=False, carrier_present=None, corrupt_carrier=False, reference=None,
                 target='source', expected=None):
    candidate=copy.deepcopy(manifest);current_catalog=copy.deepcopy(catalog)
    candidate['nativeStatus']='NOT_RUN';candidate['state']='DAILY_SOURCE_CONTRACT'
    q=candidate['legacyAudio'];q['state']=gate['PENDING'] if phase=='pending' else gate['RETIRED']
    q['sha256']=FIXTURE_SHA if phase=='pending' else gate['CARRIER_SHA']
    q['retirementAcceptance']=None if phase=='pending' else reference
    changed=old_source or carrier_present is not None or corrupt_carrier
    for mutation,value in ((edit_manifest,candidate),(edit_catalog,current_catalog)):
        if mutation:
            before=copy.deepcopy(value);mutation(value);assert value!=before,'NO_OP_MUTATION '+label;changed=True
    edits=dict(edits or {})
    for file,value in edits.items():assert value!=text(file),'NO_OP_FILE_MUTATION '+label
    assert not expected or changed or edits,'negative control must mutate its fixture: '+label
    snapshot={p:(source_paths.get(p,'config' if p.is_relative_to(ROOT/'data') else 'xflXml' if p.suffix=='.xml' else 'as'),value)
        for p,value in edits.items() if not p.name.endswith('Test.as')}
    def read(p,*args,**kwargs):
        if p==MANIFEST:return json.dumps(candidate,ensure_ascii=False)
        if p==CATALOG:return json.dumps(current_catalog,ensure_ascii=False)
        return edits[p] if p in edits else read_text(p,*args,**kwargs)
    def present(p):
        if old_source and p==ROOT/'scripts/类定义/CfxA24Patch.as':return True
        if p==CARRIER:return phase=='pending' if carrier_present is None else carrier_present
        return exists(p)
    def file_(p):return present(p) if p==CARRIER else is_file(p)
    def bytes_(p,*args,**kwargs):
        if p==CARRIER:return FIXTURE_CARRIER+(b'changed' if corrupt_carrier else b'')
        return edits[p].encode('utf-8') if p in edits else read_bytes(p,*args,**kwargs)
    def xml(p,*args,**kwargs):
        if isinstance(p,(str,Path)) and Path(p) in edits:return ET.ElementTree(ET.fromstring(edits[Path(p)]))
        return parse(p,*args,**kwargs)
    def run():
        with patch.dict(gate['check'].__globals__,CARRIER_SHA=FIXTURE_SHA if phase=='pending' else gate['CARRIER_SHA']), \
             patch.object(Path,'read_text',read),patch.object(Path,'read_bytes',bytes_), \
             patch.object(Path,'exists',present),patch.object(Path,'is_file',file_),patch.object(ET,'parse',xml), \
             redirect_stdout(io.StringIO()):
            result=gate['check'](snapshot) if target=='source' else gate['check_audio_quarantine'](snapshot)
        return {'scope':'changed sources against one verified baseline','native':'NOT_RUN',
            'state':result.get('audio',result).get('state'),'historical':result.get('audio',result).get('historicalRetirement')}
    return case(label,run,expected)


def frame_script(file,code):
    return re.sub(r'(<DOMFrame\b[^>]*>)',lambda m:m[1]+'<Actionscript><script><![CDATA['+code+']]></script></Actionscript>',text(file),count=1)


def put(root,name,data):
    path=paths['source_file'](root,name);path.parent.mkdir(parents=True,exist_ok=True)
    path.write_bytes(data if isinstance(data,bytes) else data.encode('utf-8'));return path


def document(root,name,value):
    raw=(json.dumps(value,ensure_ascii=False,sort_keys=True,indent=2)+'\n').encode('utf-8')
    put(root,name,raw);return {'path':name,'sha256':sha(raw)}


def swf_tag(code,body=b''):
    size=len(body)
    return struct.pack('<H',(code<<6)|min(size,63))+(struct.pack('<I',size) if size>=63 else b'')+body


def export_swf(names,marker=b'', *, defined=True, definition_tag=39, duplicate_definition=False):
    # Real SWF tag parser input; no CS6 bytecode/pixel/native claim.
    body=b'\x08\x00'+struct.pack('<HH',24*256,1)
    if defined:
        for index in range(1,len(names)+1):
            definition=(struct.pack('<HH',index,1)+swf_tag(1)+swf_tag(0)) if definition_tag==39 else struct.pack('<HBI',index,62,1)+b'\0\0'
            body+=swf_tag(definition_tag,definition)
        if duplicate_definition:body+=swf_tag(39,struct.pack('<HH',1,1)+swf_tag(1)+swf_tag(0))
    exports=struct.pack('<H',len(names))+b''.join(struct.pack('<H',index if defined else 998+index)+name.encode('utf-8')+b'\0' for index,name in enumerate(names,1))
    body+=swf_tag(56,exports)+(swf_tag(77,marker+b'\0') if marker else b'')+swf_tag(1)+swf_tag(0)
    return b'FWS\x08'+struct.pack('<I',8+len(body))+body


# One genuine full repository scan. Subsequent source mutants replace only their
# changed text in memory; unchanged asset/contract checks still run normally.
watched=[MANIFEST,CATALOG,VOICE,TEST_SOURCE,ART_DOC,MODULE_DOC,SOURCE_MAP,COMM]
watched+= [ROOT/r['output'] for r in manifest['modules']+manifest['art']]
before={p:sha(read_bytes(p)) for p in watched}
actual=case('actual current checkout full daily source gate',lambda:gate['check']())
source_paths=gate['production_sources'](manifest)
actual_inputs=gate['publication_inputs'](manifest)
included_examples=[COMM,ROOT/'scripts/asLoaderBootstrap.as',ROOT/'scripts/引擎/引擎_aka_作弊码.as',
    ROOT/'scripts/展现/UI交互/UI交互_aka_健身房训练.as',ROOT/'scripts/逻辑系统分区/任务系统_WebView.as']
def include_membership():
    for path in included_examples:
        name=paths['repository_name'](path,ROOT)
        assert source_paths.get(path)=='includedAs','actual published include missing from daily scan: '+name
        assert actual_inputs.get(name)==sha(path.read_bytes()),'actual published include missing from version inputs: '+name
    return {'actualExamples':len(included_examples),'transitiveIncludeSources':sum(kind=='includedAs' for kind in source_paths.values())}
case('actual published includes belong to daily scan and version hash inputs',include_membership)
source_probe('legal pending daily state')
source_probe('legacy source shell',old_source=True,expected='no retired source shell')
source_probe('legacy catalog class',edit_catalog=lambda d:d['boot']['classes'].append('CfxSbcPatch'),expected='no retired catalog')
source_probe('missing independent turret entry',edit_catalog=lambda d:d['boot'].update(entryClass='BootSequencer'),expected='independent turret boot')
source_probe('duplicate shared owner',edit_catalog=lambda d:d['boot']['classes'].append(gate['NEW'][0]),expected='one shared owner')
source_probe('missing module',edit_manifest=lambda d:d['modules'].pop(),expected='exactly three module outputs')
source_probe('missing art owner',edit_manifest=lambda d:d['art'].pop(),expected='exactly two changed art source owners')
source_probe('wrong art output',edit_manifest=lambda d:d['art'][0].update(output='flashswf/arts/things0.swf'),expected='publish profile supplies')
source_probe('release flag',edit_manifest=lambda d:d.update(releaseAllowed=True),expected='atomic native acceptance')
source_probe('unrecognized carrier state',edit_manifest=lambda d:d['legacyAudio'].update(state='RETIRED'),expected='carrier retirement is not falsely claimed')
source_probe('daily cannot claim native PASS',edit_manifest=lambda d:d.update(nativeStatus='PASS'),expected='daily source checks cannot claim native PASS')
source_probe('daily cannot self-promote publication',edit_manifest=lambda d:d.update(state='NATIVE_ACCEPTED_CANDIDATE'),expected='current source contract schema')
source_probe('native flags are not daily authority',edit_manifest=lambda d:d.update(nativeGates={'CS6Things':'PASS'}),expected='native acceptance belongs to a version receipt')
source_probe('audio flags are not daily authority',edit_manifest=lambda d:d['legacyAudio'].update(nativeStop='PASS'),expected='native acceptance belongs to a version receipt')
source_probe('pending carrier bytes changed',corrupt_carrier=True,expected='keep carrier bytes')
source_probe('pending frozen carrier identity cannot be rewritten',edit_manifest=lambda d:d['legacyAudio'].update(sha256='0'*64),expected='exact frozen carrier identity')
source_probe('pending carrier removed early',carrier_present=False,expected='keep carrier bytes')
source_probe('pending cannot invent archived retirement',edit_manifest=lambda d:d['legacyAudio'].update(retirementAcceptance={'path':'invented.json','sha256':'0'*64}),expected='pending carrier has no completed retirement receipt')
source_probe('AS carrier loader',edits={VOICE:text(VOICE)+'\nloadMovie("sounds/cfx/charge.swf", holder);\n'},target='audio',expected='retired runtime source consumer')
for label,code in [('factory',"BulletFactory [ 'createBullet' ] = replacement;"),('hit','HitUpdater.update = function() {};'),
    ('sender',"_root [ '子弹区域shoot传递' ] = replacement;"),('new protected method','RayVfxManager.anotherEntry = function() {};')]:
    source_probe('non-prefixed compiled class '+label,edits={OTHER_CLASS:text(OTHER_CLASS)+'\n'+code+'\n'},target='audio',expected='no new global wrapper')
source_probe('persistent diagnostics in current new role',edits={VOICE:text(VOICE)+'\nSharedObject.getLocal("sam4diag");\n'},expected='no new global wrapper or persistent diagnostic')
source_probe('production include macro cannot add a method takeover',edits={MACRO:text(MACRO)+'\nBulletFactory.createBullet = replacement;\n'},target='audio',expected='no new global wrapper')
source_probe('real communication include cannot reintroduce carrier',edits={COMM:text(COMM)+'\nloadMovie("sounds/cfx/charge.swf",holder);\n'},target='audio',expected='retired runtime source consumer')
source_probe('real communication include cannot add a global method takeover',edits={COMM:text(COMM)+'\nBulletFactory.createBullet = replacement;\n'},target='audio',expected='no new global wrapper')
for label,file in [('art',ART_DOC),('module',MODULE_DOC)]:
    source_probe('production '+label+' frame carrier loader',edits={file:frame_script(file,'loadMovie("sounds/cfx/charge.swf",holder);')},target='audio',expected='retired runtime source consumer')
    source_probe('production '+label+' frame protected method overwrite',edits={file:frame_script(file,"BulletFactory['createBullet']=function(){};")},target='audio',expected='no new global wrapper')
raw=text(SOURCE_MAP);end=raw.rfind('</')
source_probe('production configuration carrier path',edits={SOURCE_MAP:raw[:end]+'<asset id="fixture" swf="sounds/cfx/charge.swf" symbolName="x"/>'+raw[end:]},target='audio',expected='retired runtime source consumer')
source_probe('historical diagnostic test stays excluded',edits={TEST_SOURCE:text(TEST_SOURCE)+'\nloadMovie("sounds/cfx/charge.swf",holder);\n'})
source_probe('ordinary comments and descriptions do not create consumers',edits={OTHER_CLASS:text(OTHER_CLASS)+'\n// CfxSbcPatch; BulletFactory.createBullet = fake;\nvar note:String="historical CfxSbcPatch / BulletFactory.createBullet = fake";\n'},target='audio')
source_probe('legal mutable static counter is not a method takeover',edits={OTHER_CLASS:text(OTHER_CLASS)+'\nBulletFactory.count = BulletFactory.count + 1;\n'},target='audio')
source_probe('boot whitespace and comment edit',edits={BOOT:re.sub(r'CfxAncientTurretPatch\s*\.\s*boot\s*\(', 'CfxAncientTurretPatch /* author comment */ . boot (',text(BOOT))})
source_probe('XFL description text is not executable script',edits={ART_DOC:text(ART_DOC).replace('</DOMDocument>','<!-- BulletFactory.createBullet = function(){}; CfxSbcPatch -->\n</DOMDocument>')},target='audio')

def windows_manifest(d):
    for row in d['modules']+d['art']:
        for key in ('xfl','output','owner'):
            if key in row:row[key]=row[key].replace('/','\\')
source_probe('Windows repository manifest separators',edit_manifest=windows_manifest)
case('Windows media name and publish output use portable names',lambda:must(
    paths['repository_name'](PureWindowsPath('C:/repo/flashswf/arts/things/LIBRARY/作者/icon.png'),PureWindowsPath('C:/repo'))=='flashswf/arts/things/LIBRARY/作者/icon.png'
    and paths['published_output']('flashswf\\arts\\things','things.swf')=='flashswf/arts/things.swf','Windows names differ'))
for bad in ('../escape.xml','C:\\escape.xml','/escape.xml','folder/../../escape','folder\nname.xml'):
    case('reject escaped or ambiguous path '+repr(bad),lambda bad=bad:paths['relative_name'](bad),'path')

# The real ExportAssets parser must retain evidence of overwritten duplicate names.
for names,label in [(turret['EXPORTS'],'four unique actual ExportAssets'),(turret['EXPORTS']+['unrelated','unrelated'],'unrelated duplicate is outside four-export scope')]:
    case(label,lambda names=names:must(not native['check_turret_exports'](audit['swf_inventory'](export_swf(names)),turret['EXPORTS']),'target export incorrectly rejected'))
for name in turret['EXPORTS']:
    for duplicate in (False,True):
        names=turret['EXPORTS']+[name] if duplicate else [n for n in turret['EXPORTS'] if n!=name]
        def reject(names=names,name=name):
            errors=native['check_turret_exports'](audit['swf_inventory'](export_swf(names)),turret['EXPORTS'])
            assert not errors,'; '.join(errors)
        case(('duplicate ' if duplicate else 'missing ')+'actual things export '+name,reject,'exactly once: '+name)

for label,options,expected in [('undefined IDs',{'defined':False},'not an attachable Sprite'),
        ('Sound definitions',{'definition_tag':14},'not an attachable Sprite'),
        ('duplicate target definition',{'duplicate_definition':True},'duplicate definitions')]:
    def reject_targets(options=options):
        inventory=audit['swf_inventory'](export_swf(turret['EXPORTS'],**options))
        if options.get('defined') is False:assert all(row['definition'] is None for row in inventory['exports']),'fixture did not create dangling export IDs'
        if options.get('definition_tag')==14:assert all(row['definition']['tag']==14 for row in inventory['exports']),'fixture did not create real Sound targets'
        errors=native['check_turret_exports'](inventory,turret['EXPORTS']);assert not errors,'; '.join(errors)
    case('actual things parser rejects '+label,reject_targets,expected)


def exercise_include_closure(root):
    small={'modules':[{'name':'boot','xfl':'scripts/Loader/Loader.xfl'}]}
    document(root,'tools/asloader-modules.json',{'boot':{'classes':['fixture.Root']}})
    put(root,'scripts/Loader/DOMDocument.xml','<DOMDocument><script><![CDATA[#include "../新编译域/nested/first.as"]]></script></DOMDocument>')
    put(root,'scripts/新编译域/nested/first.as','#include "../新编译域/second.as"\n')
    second=put(root,'scripts/新编译域/second.as','// #include "../comment-not-code.as"\nthis.stop();\n')
    put(root,'scripts/类定义/fixture/Root.as','class fixture.Root {\n#include "../macros/fixture.as"\n}\n')
    put(root,'scripts/macros/fixture.as','var marker:Number=1;\n')
    def members():return {paths['repository_name'](p,root) for p in gate['module_include_sources'](small,root)}
    case('real include walker follows XFL base and classpath fallback without directory list',lambda:must(members()=={
        'scripts/新编译域/nested/first.as','scripts/新编译域/second.as','scripts/macros/fixture.as'},'include resolution differs from publisher'))
    second.write_text('#include "../另一创作域/added.as"\n',encoding='utf-8')
    put(root,'scripts/另一创作域/added.as','this.play();\n')
    case('new author include directory enters the same closure automatically',lambda:must('scripts/另一创作域/added.as' in members(),'new author include omitted'))
    second.write_text('#include "../missing.as"\n',encoding='utf-8')
    case('missing production include is rejected',members,'unresolved production include')
    second.write_text('#include "../新编译域/nested/first.as"\n',encoding='utf-8')
    case('recursive production include is rejected',members,'recursive production include')


def turret_fixture(root,windows=False):
    owner=root/'flashswf/arts/things';portable=lambda name:name.replace('/','\\') if windows else name
    includes=[];mappings=[]
    for index,linkage in enumerate(turret['EXPORTS']):
        name='作者/炮台'+str(index);item='fixture-'+str(index)
        put(owner,'LIBRARY/'+name+'.xml','<DOMSymbolItem name="'+portable(name)+'" itemID="'+item+'" linkageIdentifier="'+linkage+'"><timeline><DOMFrame index="0"><elements><DOMBitmapInstance libraryItemName="'+portable('作者/icon')+'"/></elements></DOMFrame></timeline></DOMSymbolItem>')
        includes.append('<Include href="'+portable(name+'.xml')+'" itemID="'+item+'"/>')
        mappings.append('<asset id="'+linkage+'" swf="'+portable('flashswf/arts/things.swf')+'" symbolName="'+portable(name)+'"/>')
    put(owner,'DOMDocument.xml','<DOMDocument><symbols>'+''.join(includes)+'</symbols><media><DOMBitmapItem name="'+portable('作者/icon')+'" itemID="icon" href="'+portable('作者/icon.png')+'" bitmapDataHRef="icon.dat"/></media></DOMDocument>')
    put(root,'data/items/asset_source_map.xml','<assets>'+''.join(mappings)+'</assets>')
    put(owner,'LIBRARY/作者/icon.png',b'SYNTHETIC editable bitmap fixture');put(owner,'bin/icon.dat',b'SYNTHETIC native bitmap pointer fixture')
    return owner


def exercise_turret(root):
    owner=turret_fixture(root)
    case('current turret graph accepts author-owned names without historical manifest',lambda:turret['check'](root))
    first=owner/'LIBRARY/作者/炮台0.xml';original=first.read_text()
    first.write_text(original.replace('<elements>','<elements><DOMShape edges="changed geometry"/>').replace('index="0"','index="2"'))
    case('current turret legal geometry and timeline author change',lambda:turret['check'](root));first.write_text(original)
    original_doc=(owner/'DOMDocument.xml').read_text()
    put(owner,'LIBRARY/作者/新层.xml','<DOMSymbolItem name="作者/新层" itemID="new-layer"><timeline/></DOMSymbolItem>')
    (owner/'DOMDocument.xml').write_text(original_doc.replace('</symbols>','<Include href="作者/新层.xml" itemID="new-layer"/></symbols>'))
    first.write_text(original.replace('<elements>','<elements><DOMSymbolInstance libraryItemName="作者/新层"/>'))
    case('current turret legal dependency growth is not locked to twelve symbols',lambda:must(turret['check'](root)['symbols']==5,'new dependency rejected'))
    (owner/'DOMDocument.xml').write_text(original_doc);first.write_text(original)
    snapshots={p:p.read_bytes() for p in root.rglob('*') if p.is_file()}
    def mutant(label,change,expected):
        change();case(label,lambda:turret['check'](root),expected)
        for p,raw in snapshots.items():p.write_bytes(raw)
    doc=owner/'DOMDocument.xml'
    replacements=[('missing Include','<Include href="作者/炮台0.xml" itemID="fixture-0"/>','', 'duplicate or missing turret export'),
        ('duplicate Include','<Include href="作者/炮台0.xml" itemID="fixture-0"/>','<Include href="作者/炮台0.xml" itemID="fixture-0"/>'*2,'duplicate or missing turret export'),
        ('broken Include identity','itemID="fixture-0"','itemID="mismatch"','Include identity mismatch'),
        ('missing editable media','href="作者/icon.png"','href="作者/missing.png"','media href mismatch'),
        ('missing native media','bitmapDataHRef="icon.dat"','bitmapDataHRef="missing.dat"','media dataHref mismatch')]
    for label,old,new,expected in replacements:
        mutant('current turret '+label,lambda old=old,new=new:doc.write_text(original_doc.replace(old,new,1)),expected)
    media=re.search(r'<DOMBitmapItem\b[^>]+/>',original_doc).group()
    mutant('current turret duplicate media',lambda:doc.write_text(original_doc.replace(media,media+media)),'duplicate or missing turret dependency')
    mutant('current turret unresolved dependency',lambda:first.write_text(original.replace('作者/icon','作者/missing')),'duplicate or missing turret dependency')
    mapping=root/'data/items/asset_source_map.xml';mapping_raw=mapping.read_text()
    mutant('current turret wrong source-map consumer',lambda:mapping.write_text(mapping_raw.replace('symbolName="作者/炮台0"','symbolName="作者/wrong"')),'source-map symbol mismatch')
    windows=root/'windows';turret_fixture(windows,True)
    case('Windows XFL Include, symbol, media and source-map separators',lambda:turret['check'](windows))


def exercise_art_interfaces():
    expected=native['current_interfaces']();sounds=audio['current_sounds']();inventory={'exports':[],'soundTags':[],'unresolved':[]}
    for index,(linkage,instances) in enumerate(expected.items(),1):
        inventory['exports'].append({'name':linkage,'characterId':index,'placements':[{'name':n,'frame':0,'matrix':dict(m)} for n,m in instances.items()]})
    inventory['exports'].append({'name':'Sam4SbcAudioAnchor','characterId':100})
    for index,row in enumerate(sounds,101):
        inventory['exports'].append({'name':row['linkage'],'characterId':index})
        inventory['soundTags'].append({'characterId':index,'format':3,'rateCode':3,'bits':row['sampleBits'],'channels':row['channels'],'samples':row['samples'],'payloadSha256':row['pcmSha256']})
    def verify(inv=inventory,exp=expected,snd=sounds):
        errors=native['check_art_interfaces'](inv,exp,snd);assert not errors,'; '.join(errors)
    case('current XFL interfaces and PCM are accepted independently of old hashes',verify)
    changed=copy.deepcopy(inventory);changed['exports'][0]['placements'][0]['matrix']['b']+=.2
    case('native complete matrix catches a changed shear component',lambda:verify(changed),'source matrix mismatch')
    changed=copy.deepcopy(inventory);changed['exports'][0]['placements'].append(copy.deepcopy(changed['exports'][0]['placements'][0]))
    case('native named interface duplicate',lambda:verify(changed),'named interface must appear exactly once')
    changed=copy.deepcopy(inventory);changed['soundTags'][0]['payloadSha256']='0'*64
    case('native audio payload must match current author PCM',lambda:verify(changed),'current PCM export missing/different')
    exp=copy.deepcopy(expected);linkage=next(iter(exp));exp[linkage]['枪口位置']['tx']+=12
    inv=copy.deepcopy(inventory);inv['exports'][0]['placements'][0]['matrix']['tx']+=12
    case('native later author placement accepted against its current XFL',lambda:verify(inv,exp))
    snd=copy.deepcopy(sounds);snd[0]['samples']+=100;snd[0]['pcmSha256']='1'*64
    inv=copy.deepcopy(inventory);inv['soundTags'][0].update(samples=snd[0]['samples'],payloadSha256=snd[0]['pcmSha256'])
    case('native later audio metadata accepted against its current source',lambda:verify(inv,expected,snd))


def exercise_versions(root):
    def git(*args):return subprocess.check_output(['git',*args],cwd=root,stderr=subprocess.PIPE).decode('utf-8').strip()
    root.mkdir();git('init','-q');git('config','user.name','CFN541 Synthetic Fixture');git('config','user.email','cfn541-fixture@example.invalid')
    git('config','commit.gpgsign','false');git('config','core.autocrlf','false');git('config','core.hooksPath',str(root/'no-hooks'))
    outputs=[r['output'] for r in manifest['modules']+manifest['art']]
    comm_name=paths['repository_name'](COMM,ROOT);source_names=('src/weapon.as','assets/pose.xml',comm_name)
    def current_inputs():return {name:sha((root/name).read_bytes()) for name in source_names}
    def build(version):
        for name in source_names:
            data=COMM.read_bytes()+('\n// SYNTHETIC version '+version+'\n').encode('utf-8') if name==comm_name else 'SYNTHETIC author source '+version+' '+name+'\n'
            put(root,name,data)
        for name in outputs:put(root,name,export_swf(['fixture'],('SYNTHETIC '+version+' '+name).encode()))
        git('add','--all');git('commit','-qm','synthetic source and five artifacts '+version)
    def receipt(version):
        value={'schema':'cfn541-native-acceptance.v2','scope':evidence['SCOPE'],'templateOnly':False,'nativeStatus':'PASS','releaseAllowed':False,
            'runId':'SYNTHETIC-'+version,'machine':'fixture; no native execution','flashPlayerExactVersion':'SYNTHETIC NOT_RUN','cs6ExactVersion':'SYNTHETIC NOT_RUN',
            'candidateCommit':git('rev-parse','HEAD'),'candidateTree':git('rev-parse','HEAD^{tree}'),
            'sourceInputs':current_inputs(),'artifacts':{name:sha((root/name).read_bytes()) for name in outputs},
            'legacyAudio':{'state':gate['RETIRED'],'path':gate['CARRIER'],'sha256':gate['CARRIER_SHA']}}
        value['bindingSha256']=evidence['binding'](value)
        for section,names,prefix in (('nativeGates',evidence['NATIVE_GATES'],'native:'),('audio',evidence['AUDIO_GATES'],'audio:')):
            value[section]={}
            for name in sorted(names):
                capture='evidence/'+version+'/'+prefix.replace(':','-')+name+'.txt'
                raw=('SYNTHETIC observation fixture, not CS6/AVM1 evidence\nversion='+version+'\ngate='+prefix+name+'\nobserved test-port event sequence\n').encode()
                put(root,capture,raw)
                observation={'schema':'cfn541-native-observation.v1','bindingSha256':value['bindingSha256'],'gate':prefix+name,
                    'status':'PASS','observation':'Synthetic protocol exercise only; native NOT_RUN','files':[{'path':capture,'sha256':sha(raw)}]}
                ref=document(root,'evidence/'+version+'/'+prefix.replace(':','-')+name+'.json',observation)
                value[section][name]={'status':'PASS','reviewer':'SYNTHETIC automated verifier fixture','evidence':[ref]}
        return value,document(root,'receipts/'+version+'.json',value)
    def verify(ref,inputs=None):return evidence['verify_acceptance'](root,ref,expected_outputs=outputs,expected_inputs=inputs or current_inputs(),compare_artifacts=True)
    build('A');a,ref_a=receipt('A');old_bytes=(root/ref_a['path']).read_bytes()
    result_a=case('version A complete source/artifact/observation protocol',lambda:verify(ref_a))
    git('add','--all');git('commit','-qm','archive A acceptance metadata without changing source inputs')
    case('later receipt-only commit avoids Git identity self-reference',lambda:verify(ref_a))
    repo_ref_a={'path':paths['repository_name'](root/ref_a['path'],ROOT),'sha256':ref_a['sha256']}
    source_probe('legal retired daily state uses small historical receipt only',phase='retired',reference=repo_ref_a)
    source_probe('retired cannot keep carrier',phase='retired',reference=repo_ref_a,carrier_present=True,expected='retired carrier must remain absent')
    source_probe('retired requires an archived receipt',phase='retired',reference=repo_ref_a,edit_manifest=lambda d:d['legacyAudio'].update(retirementAcceptance=None),expected='requires a path and SHA256')
    # No archived videos/logs are a permanent dependency of daily source editing.
    saved={p:p.read_bytes() for p in (root/'evidence/A').rglob('*') if p.is_file()}
    for p in saved:p.unlink()
    case('historical daily check does not reread large native attachments',lambda:evidence['verify_acceptance'](root,ref_a))
    source_probe('daily retired gate works without historical media installed',phase='retired',reference=repo_ref_a,target='audio')
    case('explicit version acceptance requires actual observations',lambda:verify(ref_a),'native evidence')
    for p,data in saved.items():p.write_bytes(data)
    build('B');b,ref_b=receipt('B')
    result_b=case('version B complete rebuild protocol has its own evidence',lambda:verify(ref_b))
    # Context capture uses the actual current Git identity, never fabricates a
    # native result, and cannot overwrite an earlier run context.
    put(root,'docs/issue-541/native-acceptance-template.json',read_bytes(ROOT/'docs/issue-541/native-acceptance-template.json'))
    artifact_rows=[{'path':name,'sha256':sha((root/name).read_bytes())} for name in outputs]
    def capture(name='contexts/B.json'):
        with patch.dict(native['capture_context'].__globals__,ROOT=root):
            return native['capture_context'](root/name,'SYNTHETIC-context',manifest,current_inputs(),artifact_rows)
    def context_positive():
        result=capture();value=json.loads((root/result['path']).read_text())
        assert result['nativeStatus']=='NOT_RUN' and value['nativeStatus']=='NOT_RUN' and value['templateOnly'] is True,'snapshot invented native PASS'
        return {'nativeStatus':value['nativeStatus'],'templateOnly':value['templateOnly']}
    case('capture creates a new NOT_RUN context only',context_positive)
    def duplicate_context():
        try:capture()
        except FileExistsError as error:raise AssertionError('existing context is never overwritten') from error
    case('capture cannot overwrite an old run context',duplicate_context,'existing context is never overwritten')
    source_before=(root/source_names[0]).read_bytes();(root/source_names[0]).write_bytes(source_before+b'edit')
    case('capture rejects uncommitted source identity',lambda:capture('contexts/dirty.json'),'source revision differs')
    (root/source_names[0]).write_bytes(source_before)
    comm_before=(root/comm_name).read_bytes();(root/comm_name).write_bytes(comm_before+b'\n// isolated author change\n')
    case('changing real included communication source makes old receipt reject',lambda:verify(ref_b),'accepted native source inputs changed')
    (root/comm_name).write_bytes(comm_before)
    case('old A archive remains a history record after B',lambda:evidence['verify_acceptance'](root,ref_a))
    case('A cannot sign current B source and artifacts',lambda:verify(ref_a),'accepted native source inputs changed')
    case('two versions preserve old receipt byte for byte',lambda:must((root/ref_a['path']).read_bytes()==old_bytes and ref_a['sha256']!=ref_b['sha256'],'old acceptance rewritten'))
    # Every mutant receives a new correctly hashed receipt. A failure must come
    # from the changed semantic condition, not a stale outer receipt checksum.
    serial=0
    def mutant(label,change,expected,rebind=False,inputs=None):
        nonlocal serial
        value=copy.deepcopy(b);change(value);assert value!=b,'NO_OP_RECEIPT_MUTATION '+label
        if rebind:value['bindingSha256']=evidence['binding'](value)
        serial+=1;ref=document(root,'mutants/'+str(serial)+'.json',value)
        case(label,lambda:verify(ref,inputs),expected)
    mutant('fake PASS flags without observations',lambda d:d.update(nativeGates={n:'PASS' for n in evidence['NATIVE_GATES']}),'complete native acceptance required')
    mutant('missing native matrix',lambda d:d.update(nativeGates={}), 'exact nativeGates matrix')
    mutant('missing native gate',lambda d:d['nativeGates'].pop('SbcCollisionContract'),'exact nativeGates matrix')
    mutant('unknown native gate',lambda d:d['nativeGates'].update(Other={}), 'exact nativeGates matrix')
    mutant('missing audio gate',lambda d:d['audio'].pop('nativeStop'),'exact audio matrix')
    for section,name in (('nativeGates','OverlayForeground'),('audio','nativeStop')):
        mutant('remaining NOT_RUN '+name,lambda d,s=section,n=name:d[s][n].update(status='NOT_RUN'),'complete native acceptance required')
        mutant('missing reviewer '+name,lambda d,s=section,n=name:d[s][n].update(reviewer=''),'native evidence reviewer missing')
        mutant('missing evidence '+name,lambda d,s=section,n=name:d[s][n].update(evidence=[]),'missing native evidence')
    mutant('release flag cannot self-authorize publication',lambda d:d.update(releaseAllowed=True),'cannot self-authorize publication')
    mutant('unfilled template',lambda d:d.update(templateOnly=True),'filled version-scoped native receipt')
    mutant('retirement carrier identity changed',lambda d:d['legacyAudio'].update(sha256='0'*64),'exact retired carrier')
    mutant('five artifacts cannot be reduced',lambda d:d['artifacts'].pop(outputs[0]),'exactly 5 entries')
    mutant('Windows artifact alias cannot duplicate one file',lambda d:d['artifacts'].update({outputs[0].replace('/','\\'):d['artifacts'][outputs[0]]}),'duplicate normalized path')
    mutant('one artifact from A mixed into B',lambda d:d['artifacts'].update({outputs[0]:a['artifacts'][outputs[0]]}),'accepted native artifact changed',rebind=True)
    mutant('source input hash changed',lambda d:d['sourceInputs'].update({source_names[0]:'0'*64}),'accepted native source inputs changed',rebind=True)
    wrong_inputs=copy.deepcopy(b);wrong_inputs['sourceInputs'][source_names[0]]='0'*64
    wrong_inputs['bindingSha256']=evidence['binding'](wrong_inputs)
    wrong_ref=document(root,'mutants/standalone-input-hash.json',wrong_inputs)
    case('standalone explicit verifier reads actual input hashes',lambda:evidence['verify_acceptance'](root,wrong_ref,expected_outputs=outputs,compare_artifacts=True),'accepted native source inputs changed')
    mutant('binding cannot be reused after a run-id change',lambda d:d.update(runId='SYNTHETIC-relabel'),'run binding changed')
    mutant('new run-id cannot reuse old observations',lambda d:d.update(runId='SYNTHETIC-another-run'),'another run/version/gate',rebind=True)
    mutant('fabricated Git commit',lambda d:d.update(candidateCommit='0'*40),'Git identity is unavailable',rebind=True)
    mutant('wrong Git tree',lambda d:d.update(candidateTree='f'*40),'candidate tree does not match',rebind=True)
    mutant('old Git commit cannot borrow B source hashes',lambda d:d.update(candidateCommit=a['candidateCommit'],candidateTree=a['candidateTree']),'source revision differs',rebind=True)
    extra='src/uncommitted.as';put(root,extra,'SYNTHETIC untracked source\n');extra_inputs=current_inputs();extra_inputs[extra]=sha((root/extra).read_bytes())
    mutant('source absent from declared commit',lambda d:d['sourceInputs'].update({extra:extra_inputs[extra]}),'source input missing from the declared Git commit',rebind=True,inputs=extra_inputs)
    (root/extra).unlink()
    gate_name='CS6Things';base_observation=b['nativeGates'][gate_name]['evidence'][0]
    observation=json.loads((root/base_observation['path']).read_text())
    def observation_mutant(label,edit,expected):
        changed=copy.deepcopy(observation);edit(changed);assert changed!=observation,'NO_OP_OBSERVATION_MUTATION'
        ref=document(root,'mutants/observation-'+str(len(cases))+'.json',changed)
        mutant(label,lambda d:d['nativeGates'][gate_name].update(evidence=[ref]),expected)
    bare='mutants/bare-status.txt';put(root,bare,b'PASS')
    mutant('a PASS text file is not an observation',lambda d:d['nativeGates'][gate_name].update(evidence=[{'path':bare,'sha256':sha(b'PASS')}]),'bound observation record')
    observation_mutant('observation bound to another gate',lambda d:d.update(gate='native:OverlayForeground'),'another run/version/gate')
    observation_mutant('observation with no captured files',lambda d:d.update(files=[]),'requires captured files')
    observation_mutant('observation with missing captured file',lambda d:d['files'][0].update(path='missing/capture.txt'),'captured native file')
    observation_mutant('captured file hash mismatch',lambda d:d['files'][0].update(sha256='0'*64),'missing/changed bytes')
    observation_mutant('bare PASS capture is not native evidence',lambda d:d.update(files=[{'path':bare,'sha256':sha(b'PASS')}]),'bare status is not captured native evidence')
    mutant('duplicate observation reference',lambda d:d['nativeGates'][gate_name]['evidence'].append(copy.deepcopy(base_observation)),'duplicate native evidence')
    old=(root/outputs[0]).read_bytes();(root/outputs[0]).write_bytes(old+b'changed')
    case('actual installed artifact changed after receipt',lambda:verify(ref_b),'accepted native artifact changed');(root/outputs[0]).write_bytes(old)
    (root/ref_a['path']).write_bytes(old_bytes+b' ')
    case('archived receipt byte/hash mutation rejected by daily check',lambda:evidence['verify_acceptance'](root,ref_a),'missing/changed bytes')
    source_probe('daily gate rejects altered old receipt hash',phase='retired',reference=repo_ref_a,edit_manifest=lambda d:d['legacyAudio'].update(deleteAfter='fixture detects changed archived bytes'),target='audio',expected='missing/changed bytes')
    (root/ref_a['path']).write_bytes(old_bytes)
    return {'kind':'SYNTHETIC_PROTOCOL_FIXTURE_NOT_NATIVE','versionA':{'receiptSha256':ref_a['sha256'],'bindingSha256':a['bindingSha256'],'capturedFilesVerified':result_a['capturedFiles']},
        'versionB':{'receiptSha256':ref_b['sha256'],'bindingSha256':b['bindingSha256'],'capturedFilesVerified':result_b['capturedFiles']},
        'oldReceiptPreserved':True,'productionSwfWrites':0,'native':'NOT_RUN'}


fixture_parent=ROOT/'tmp/issue541-r7-publication';fixture_parent.mkdir(parents=True,exist_ok=True)
with tempfile.TemporaryDirectory(prefix='isolated-',dir=fixture_parent) as directory:
    temporary=Path(directory)
    exercise_include_closure(temporary/'includes');exercise_turret(temporary/'turret');exercise_art_interfaces();versions=exercise_versions(temporary/'versions')
for file,checksum in before.items():assert sha(read_bytes(file))==checksum,'test modified shared checkout '+str(file.relative_to(ROOT))
inputs=[GATE,TOOLS/'native_evidence.py',TOOLS/'asset_paths.py',TOOLS/'check-native-artifacts.py',TOOLS/'recover-turrets.py',Path(__file__).resolve(),MANIFEST]
print(json.dumps({'suite':'issue541-publication-negative-controls','status':'PASS','cases':cases,
    'mutationsKilled':sum(r['result']=='KILLED' for r in cases),'positiveCases':sum(r['result']=='PASS' for r in cases),
    'elapsedSeconds':round(time.perf_counter()-suite_start,3),'fullSourceScans':1,'actualSourceScan':actual['audio']['consumerScan'],
    'sourceMutationBoundary':'One full actual scan, then changed source texts only. No shared source mutation; parser cache keys immutable text and current method policy.',
    'versionFixture':versions,'evidenceBoundary':'Synthetic temporary Git/artifact/observation files test validation, not human capture authenticity or actual CS6/AVM1 execution.',
    'inputs':[{'path':paths['repository_name'](p,ROOT),'sha256':sha(read_bytes(p))} for p in inputs],
    'native':'NOT_RUN','productionSwfWrites':0},ensure_ascii=False,indent=2))
