"""Prepare disposable XFL/AS2 sources only; never writes or patches an SWF."""
from __future__ import annotations
import hashlib, importlib.util, json, os, re, shutil, uuid
from pathlib import Path
import xml.etree.ElementTree as ET
from common import PACKAGE, BASELINE, as2, baseline_guard, extract_assignment, sha256, write_as, write_json, read_json
NS='http://ns.adobe.com/xfl/2008/'
ET.register_namespace('',NS)
RESOURCE_KEYS={'flashswf/arts/things0.swf','flashswf/arts/things.swf'}

def _isolated_resource_path(repo,value,suffix,label):
    if not isinstance(value,str) or not value.strip():raise ValueError(label+'_PATH_REQUIRED')
    candidate=Path(value)
    if not candidate.is_absolute():candidate=repo/candidate
    allowed=repo/'tmp/cfn-503'
    # Reject obvious external paths before resolving symlinks/Windows network paths.
    if not candidate.is_relative_to(allowed):raise ValueError(label+'_OUTSIDE_RESEARCH_TMP')
    resolved=candidate.resolve()
    if not resolved.is_relative_to(allowed) or resolved==allowed:raise ValueError(label+'_OUTSIDE_RESEARCH_TMP')
    if resolved.suffix.lower()!=suffix:raise ValueError(label+'_EXTENSION_REQUIRED_'+suffix)
    return resolved

def load_resource_map(repo,resources=None):
    """Optional v1 path map; this declaration never supplies source qualification.

    {"schema_version":1,"baseline_commit":"<frozen main>","resources":{
      "flashswf/arts/things0.swf":{"path":"tmp/cfn-503/<build>/things0.swf","sha256":"<64 hex>"}}}
    Relative map/source paths are repository-relative. Only the two existing RSLs
    may be overridden, with both JSON and SWF files confined to research tmp.
    """
    if resources is None:return None
    repo=Path(repo).resolve()
    map_path=_isolated_resource_path(repo,str(resources),'.json','RESOURCE_MAP')
    if not map_path.is_file():raise ValueError('RESOURCE_MAP_MISSING')
    raw=map_path.read_bytes();value=json.loads(raw.decode('utf-8-sig'))
    if not isinstance(value,dict) or set(value)!={'schema_version','baseline_commit','resources'} or type(value.get('schema_version')) is not int or value['schema_version']!=1:
        raise ValueError('RESOURCE_MAP_SCHEMA_VERSION_1_REQUIRED')
    if value['baseline_commit']!=BASELINE:raise ValueError('RESOURCE_MAP_BASELINE_MISMATCH')
    mappings=value['resources']
    if not isinstance(mappings,dict) or not mappings or not set(mappings).issubset(RESOURCE_KEYS):raise ValueError('RESOURCE_MAP_LOGICAL_KEY_NOT_ALLOWED')
    resolved={}
    for logical,entry in mappings.items():
        if not isinstance(entry,dict) or set(entry)!={'path','sha256'}:raise ValueError('RESOURCE_MAP_ENTRY_REQUIRES_PATH_AND_SHA256')
        digest=entry['sha256']
        if not isinstance(digest,str) or re.fullmatch(r'[0-9a-fA-F]{64}',digest) is None:raise ValueError('RESOURCE_MAP_SHA256_INVALID')
        source=_isolated_resource_path(repo,entry['path'],'.swf','RESOURCE_SOURCE')
        if not source.is_file():raise ValueError('RESOURCE_SOURCE_MISSING: '+logical)
        if sha256(source)!=digest.lower():raise ValueError('RESOURCE_SOURCE_HASH_MISMATCH: '+logical)
        resolved[logical]={'path':source,'sha256':digest.lower()}
    return {'path':map_path,'raw':raw,'sha256':hashlib.sha256(raw).hexdigest(),'resources':resolved}

def module(path,name):
    spec=importlib.util.spec_from_file_location(name,path); mod=importlib.util.module_from_spec(spec); spec.loader.exec_module(mod); return mod
def select_cases(lane,scope):
    if lane not in ['micro','production','gear'] or scope not in ['smoke','p0','full']:raise ValueError('INVALID_LANE_OR_SCOPE')
    source=PACKAGE/'fixtures'/('micro' if lane=='micro' else 'production')/('E07_CASES.json' if lane=='gear' else 'cases.json')
    cases=read_json(source)
    if isinstance(cases,dict):cases=cases.get('cases',cases.get('experiments',[]))
    if scope=='smoke': cases=[r for r in cases if r.get('smoke') is True or r.get('profile')=='smoke']
    elif scope=='p0':cases=[r for r in cases if r.get('experiment',r.get('id','')) not in ['E08','E09']]
    if not cases:raise ValueError('EMPTY_CASE_SET '+lane+'/'+scope)
    return cases

def generate_host(repo,out,identity,lane,cases,resource_map=None):
    """Use the existing authored native RSL host, changing only its disposable copy."""
    classes=out/'classes'/'cfn503';classes.mkdir(parents=True)
    shutil.copyfile(PACKAGE/'fixtures/production/ProductionProbe.as',classes/'ProductionProbe.as')
    if lane=='gear':
        shutil.copyfile(PACKAGE/'fixtures/production/GearProbe.as',classes/'GearProbe.as')
        gear=module(PACKAGE/'fixtures/production/generate_gear.py','cfn503_gear')
        gear.generate(repo,out/'classes')
    source=repo/'scripts/Cf6ActorAppearanceNativeHost'
    host=out/'host';host.mkdir();shutil.copytree(source/'LIBRARY',host/'LIBRARY')
    shutil.copyfile(source/'Cf6ActorAppearanceNativeHost.xfl',host/'CFN503.xfl')
    dom=ET.parse(source/'DOMDocument.xml'); root=dom.getroot();root.set('width','1024');root.set('height','576')
    imports=re.findall(r'(?m)^import [^;]+;', (repo/'scripts/asLoaderManifest/_collapsed_frame.as').read_text(encoding='utf-8-sig'))
    entry='\n'.join(dict.fromkeys(imports))+'\n'
    entry+='_root.cfn503Identity='+as2(identity)+';\n_root.cfn503Cases='+as2(cases)+';\n'
    entry+=(PACKAGE/'fixtures/Sink.as').read_text(encoding='utf-8-sig')+'\n'
    def include(rel):return '#include '+json.dumps((repo/rel).as_posix(),ensure_ascii=False)+'\n'
    if lane=='gear':
        for path in ['scripts/逻辑/单位函数/单位函数_fs_aka_玩家模板迁移.as','scripts/逻辑/单位函数/单位函数_fs_装备生命周期配置.as','scripts/逻辑/单位函数/单位函数_lsy_主角射击函数.as']:
            entry+=include(path)
        entry+='_root.cfn503GearComplete=function():Void {_root.cfn503Flush();};\ncfn503.GearProbe.runAllTests();\n'
    else:
        src=(repo/'scripts/逻辑/单位函数/单位函数_fs_aka_玩家模板迁移.as').read_text(encoding='utf-8-sig')
        entry+='_root.主角函数={};\n'+extract_assignment(src,'_root.主角函数.根据模式重新读取武器加成 = function')+'\n'+extract_assignment(src,'_root.主角函数.动画完毕 = function')+'\n'
        src=(repo/'scripts/逻辑/单位函数/单位函数_aka_升空函数.as').read_text(encoding='utf-8-sig')
        entry+=extract_assignment(src,'_root.启动被击飞浮空 = function')+'\n'
        for path in ['scripts/逻辑/单位函数/单位函数_lsy_主角技能.as','scripts/逻辑/单位函数/单位函数_fs_空中控制器.as','scripts/引擎/引擎_fs_技能路由.as','scripts/引擎/引擎_fs_战技路由.as','scripts/引擎/引擎_fs_路由基础.as']:
            entry+=include(path)
        entry+='_root.获得父节点=function(mc:MovieClip,n:Number):MovieClip {for(var i:Number=0;i<n;i++)mc=mc._parent;return mc;};\ncfn503.ProductionProbe.runAllTests();\n'
    # DOM frame is UI32 DoAction; no giant wrapper function around production includes.
    script=root.find('.//{'+NS+'}Actionscript/{'+NS+'}script');script.text='stop();\n'+entry
    dom.write(host/'DOMDocument.xml',encoding='utf-8',xml_declaration=True)
    settings=ET.parse(source/'PublishSettings.xml')
    values={'defaultNames':'0','flashDefaultName':'0','flashFileName':str(out/'CFN503.swf').replace('\\','/'),
            'PackagePaths':';'.join([str(out/'classes').replace('\\','/'),str(repo/'scripts/类定义').replace('\\','/'),str(repo/'scripts').replace('\\','/')])+';',
            'OmitTraceActions':'0','UseNetwork':'0'}
    for tag,value in values.items():
        found=settings.getroot().find('.//'+tag)
        if found is None:raise ValueError('PUBLISH_SETTING_MISSING '+tag)
        found.text=value
    settings.write(host/'PublishSettings.xml',encoding='utf-8',xml_declaration=True)
    resources=[]
    for p in (host/'LIBRARY').rglob('*.xml'):
        tree=ET.parse(p);symbol=tree.getroot();url=symbol.get('linkageURL')
        if url:
            override=resource_map['resources'].get(url) if resource_map else None
            source_path=override['path'] if override else repo/url
            digest=sha256(source_path) if source_path.is_file() else None
            if override and digest!=override['sha256']:raise ValueError('RESOURCE_CHANGED_DURING_PREPARATION: '+url)
            symbol.set('linkageURL',os.path.relpath(source_path,out).replace('\\','/'))
            tree.write(p,encoding='utf-8',xml_declaration=True)
            resources.append({'repository_path':url,'logical_path':url,'path':str(source_path),'actual_path':str(source_path),
                'present':source_path.is_file(),'sha256':digest,'origin':'isolated-map' if override else 'repository',
                'source_binding_verified':False,
                'source_binding':'requires native resource-source receipt; binary hash alone is not source equivalence'})
    write_as(out/'Entry.as',entry)
    return {'xfl':str(host/'CFN503.xfl'),'swf':str(out/'CFN503.swf'),'resources':resources,'sources':[str(out/'Entry.as')]}

def prepare(repo,out,lane,scope,run_id=None,port=0,nonce=None,resources=None):
    repo=Path(repo).resolve();out=Path(out).resolve()
    allowed=repo/'tmp/cfn-503'
    if not out.is_relative_to(allowed) or out==allowed:raise ValueError('OUTPUT_MUST_BE_UNIQUE_CHILD_OF_REPO_TMP_CFN503')
    if out.exists():raise ValueError('OUTPUT_EXISTS: preserve original run; use a new run id')
    if lane=='micro' and resources is not None:raise ValueError('RESOURCE_MAP_NOT_APPLICABLE_TO_MICRO')
    resource_map=load_resource_map(repo,resources)
    identity=baseline_guard(repo);identity.update(run_id=run_id or uuid.uuid4().hex,build_id=uuid.uuid4().hex,lane=lane,scope=scope,collector_port=port,collector_nonce=nonce or uuid.uuid4().hex)
    cases=select_cases(lane,scope);out.mkdir(parents=True)
    identity['sink_as_path']=str(PACKAGE/'fixtures/Sink.as')
    if lane=='micro':identity['micro_profile']='smoke' if scope=='smoke' else 'full'
    write_json(out/'identity.json',identity);write_json(out/'cases.json',cases)
    if resource_map:(out/'resources-map.json').write_bytes(resource_map['raw'])
    if lane=='micro':
        gen=module(PACKAGE/'fixtures/micro/generate_micro.py','cfn503_micro')
        result=gen.generate_micro(repo,out/'micro',identity)
    else:result=generate_host(repo,out,identity,lane,cases,resource_map)
    result['swf_relative']=Path(result['swf']).relative_to(out).as_posix()
    manifest={'schema_version':1,'identity':identity,'lane':lane,'scope':scope,'cases':cases,'build':result,
              'native_executed':False,'production_authorized':False,'generated_inputs':[]}
    if resource_map:manifest['resource_map']={'source_path':str(resource_map['path']),'run_copy':'resources-map.json',
        'sha256':resource_map['sha256'],'source_qualification':False,'meaning':'isolated path selection only; independent native source review required'}
    for p in sorted(out.rglob('*')):
        if p.is_file() and p.suffix in ['.as','.xml','.xfl','.json']:
            manifest['generated_inputs'].append({'path':str(p.relative_to(out)),'sha256':sha256(p)})
    write_json(out/'manifest.json',manifest);return manifest
