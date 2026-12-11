#!/usr/bin/env python3
"""Derive candidate CS6 publish targets from the reviewed source mutation manifest.
No compiler/player is invoked and no SWF is created or changed.
"""
from __future__ import annotations
import argparse, collections, csv, gzip, hashlib, json, posixpath, subprocess
from pathlib import Path
import xml.etree.ElementTree as E

ROOT = Path(__file__).resolve().parents[3]
HERE = Path(__file__).resolve().parent
BASE = '45dab34440d34a7e6b3aebd7f4ba86cc2d1d35d1'
NS = {'x':'http://ns.adobe.com/xfl/2008/'}

def read_json(path):
    data = Path(path).read_bytes()
    if str(path).endswith('.gz'): data = gzip.decompress(data)
    return json.loads(data)

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def quote(value):
    return "'" + value.replace("'", "''") + "'"

def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--inventory', default=str(ROOT/'tools/legacy-mouse-retirement/inventories/projects.json'))
    ap.add_argument('--mutations', default=str(ROOT/'tools/legacy-mouse-retirement/inventories/asset-mutations.json'))
    ap.add_argument('--check', action='store_true')
    args = ap.parse_args()
    inv = read_json(args.inventory)
    projects = {x['project']:x for x in (inv['projects'] if isinstance(inv,dict) else inv)}
    mutation = read_json(args.mutations)
    reach = read_json(HERE/'swf-closure-reachability.json')
    raw_tree = subprocess.check_output(['git','-C',str(ROOT),'ls-tree','-rz',BASE]).split(b'\0')
    blobs = {}
    for row in raw_tree:
        if row:
            meta, path = row.split(b'\t',1)
            blobs[path.decode()] = meta.split()[2].decode()
    grouped = collections.defaultdict(list)
    for f in mutation['files']:
        if digest(ROOT/f['path']) != f['after_sha256']:
            raise SystemExit('Candidate source hash differs from reviewed manifest: '+f['path'])
        grouped[f['project']].append(f)
    # Includes all main RSL declarations (the separate graph intentionally only recurses art libraries).
    direct_main = []
    for p in (ROOT/'CRAZYFLASHER7MercenaryEmpire/LIBRARY').rglob('*.xml'):
        data = p.read_bytes()
        if b'linkageImportForRS="true"' not in data: continue
        r = E.fromstring(data)
        if r.get('linkageImportForRS') == 'true':
            direct_main.append({'consumer_project':'CRAZYFLASHER7MercenaryEmpire',
                'consumer_member':p.relative_to(ROOT/'CRAZYFLASHER7MercenaryEmpire').as_posix(),
                'symbol':r.get('name'),'linkage':r.get('linkageIdentifier'),
                'swf':r.get('linkageURL','').replace('\\','/')})
    incoming = collections.defaultdict(list)
    seen_edges = set()
    for edge in reach['declared_art_rsl_edges'] + direct_main:
        key = (edge['consumer_project'],edge['consumer_member'],edge['swf'])
        if key not in seen_edges:
            incoming[edge['swf']].append({k:edge[k] for k in ['consumer_project','consumer_member','symbol','linkage']})
            seen_edges.add(key)
    targets = []
    for project, files in sorted(grouped.items()):
        info = projects[project]
        name = (info['publish_filenames'] or {}).get('flashFileName')
        if not name or '/' in name or '\\' in name or ':' in name:
            raise SystemExit('Output path requires explicit profile review: '+project)
        output = posixpath.join(posixpath.dirname(project),name)
        if output not in blobs: raise SystemExit('No frozen runtime SWF at reviewed publish path: '+output)
        if info['format'] == 'XFL':
            entries = sorted((ROOT/project).glob('*.xfl'))
            if len(entries) != 1: raise SystemExit('Ambiguous XFL entry: '+project)
            entry = entries[0].relative_to(ROOT).as_posix()
            profile = project+'/PublishSettings.xml'
            profile_hash = digest(ROOT/profile)
        else:
            entry = project
            profile = project+'::PublishSettings.xml'
            profile_hash = None  # contained in the FLA whole-file SHA-256
        if output not in incoming: raise SystemExit('No main-reachable consumer for changed output: '+output)
        changes = [c for f in files for c in f['changes']]
        command = ('powershell -NoProfile -ExecutionPolicy Bypass -File scripts/compile_test.ps1 -Target '+quote(entry)
                   +' -PublishOnly -VerifySwf '+quote(output)+' -TimeoutSeconds 240')
        targets.append({'source_project':project,'format':info['format'],'compile_target':entry,
            'publish_settings':profile,'publish_settings_sha256':profile_hash,
            'profile_flashFileName':name,'actual_output':output,'verify_swf':output,
            'frozen_swf_git_blob':blobs[output],
            'source_files':[{'path':f['path'],'before_sha256':f['before_sha256'],'candidate_sha256':f['after_sha256']} for f in files],
            'changed_linkages':sorted({s for c in changes for s in ([c.get('owner_linkage')]+c.get('exported_consumers',[])) if s}),
            'actions':dict(sorted(collections.Counter(c['action'] for c in changes).items())),
            'consumers':incoming[output],
            'consumer_recompile_required':False,
            'consumer_reason':'RSL import URL, exported linkage and timeline interface are unchanged; rebuild this producer and restart/reload consumers for native validation.',
            'compile_command':command,'compile_status':'pending_CS6','native_status':'pending_FP20_Host',
            'candidate_swf_sha256':None,'compiler_evidence':None})
    if len({x['actual_output'] for x in targets}) != len(targets):
        raise SystemExit('Two authors would overwrite one SWF; explicit authority decision required')
    catalog = read_json(ROOT/'tools/asloader-modules.json')
    reviewed_logic = [
        ('scripts/引擎/引擎_lsy_常数.as','boot','asLoaderManifest/frame2.as -> definition frames -> boot'),
        ('scripts/逻辑/单位函数/单位函数_lsy_主角行走状态机.as','boot','asLoaderManifest/frame36.as -> definition frames -> boot'),
        ('scripts/类定义/org/flashNight/arki/scene/BattleDoorInput.as','shared','tools/asloader-modules.json shared.classes'),
        ('scripts/类定义/org/flashNight/arki/scene/StageManager.as','shared','tools/asloader-modules.json shared.classes')]
    logic_sources = []
    for path, owner, evidence in reviewed_logic:
        before = subprocess.check_output(['git','-C',str(ROOT),'show',BASE+':'+path])
        logic_sources.append({'path':path,'before_sha256':hashlib.sha256(before).hexdigest(),
            'candidate_sha256':digest(ROOT/path),'direct_owner':owner,'direct_output':catalog[owner]['swf'],
            'ownership_evidence':evidence})
        if owner == 'shared':
            fqn = path.split('类定义/',1)[1][:-3].replace('/','.')
            assert fqn in catalog[owner]['classes'], 'class ownership changed: '+fqn
    out={'schema':'cfn438.swf-closure.v1','frozen_main':BASE,
         'state':'source_candidate_only; CS6/FP20/Host NOT RUN; no official runtime promotion',
         'derivation':'Reviewed asset-mutations.json + PublishSettings.flashFileName + frozen Git SWF identity + main RSL source graph.',
         'artifact_count':len(targets)+3,'asset_producer_count':len(targets),'asset_source_files':len(mutation['files']),
         'asset_targets':targets,
         'logic_artifact_set':{
             'source_scope':'Reviewed AS2 production frame/class dependencies; see source_changes and as2-inventory.json.',
             'source_changes':logic_sources,
             'catalog_sha256':digest(ROOT/'tools/asloader-modules.json'),
             'entry':'scripts/publish-asloader-modules.ps1',
             'outputs':['scripts/asLoader.swf','scripts/asLoaderLogic.swf','scripts/asLoaderShared.swf'],
             'plan_command':'powershell -NoProfile -ExecutionPolicy Bypass -File scripts/publish-asloader-modules.ps1 -PlanOnly',
             'build_command':'powershell -NoProfile -ExecutionPolicy Bypass -File scripts/publish-asloader-modules.ps1',
             'rule':'Use the existing three-bundle publisher as one artifact set; do not publish a single catalog XFL independently.',
             'compile_status':'pending_CS6','candidate_set_identity':None},
         'no_source_change_no_rebuild':['CRAZYFLASHER7MercenaryEmpire.swf','flashswf/arts/things.swf','flashswf/arts/things-new.swf'],
         'source_missing_blockers':['flashswf/arts/new/军阀火焰兵.swf'],
         'source_parse_exceptions':reach.get('source_parse_exceptions',[]),
         'test_only_artifacts':[{
             'source':'scripts/类定义/org/flashNight/arki/scene/BattleDoorRuntimeTest.as',
             'candidate_sha256':digest(ROOT/'scripts/类定义/org/flashNight/arki/scene/BattleDoorRuntimeTest.as'),
             'runner':'scripts/run-battle-door-runtime-tests.ps1',
             'command':'powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-battle-door-runtime-tests.ps1',
             'output':'scripts/TestLoader.swf','production_artifact':False,
             'expected':'fresh compiled Resident/Shared loaded; Tests Passed: 58; Tests Failed: 0',
             'status':'pending_CS6_native_focused'}],
         'native_oracle':{
             'source':'tools/legacy-mouse-retirement/native-fixture/movie/NativeButtonOracle.xfl',
             'output':'tools/legacy-mouse-retirement/native-fixture/NativeButtonOracle.swf',
             'production_artifact':False,'compile_status':'pending_CS6','execution_status':'pending_FP20'}}
    data=(json.dumps(out,ensure_ascii=False,indent=2)+'\n').encode()
    dst=HERE/'swf-closure.json'
    if args.check:
        if not dst.exists() or dst.read_bytes()!=data: raise SystemExit('STALE swf-closure.json')
    else:
        dst.write_bytes(data)
        with (HERE/'swf-closure.csv').open('w',encoding='utf-8-sig',newline='') as f:
            writer=csv.writer(f);writer.writerow(['source_project','compile_target','publish_settings','profile_flashFileName','actual_output','VerifySwf','frozen_swf_git_blob','changed_linkages','consumers','compile_status','native_status','compile_command'])
            for t in targets:
                writer.writerow([t['source_project'],t['compile_target'],t['publish_settings'],t['profile_flashFileName'],t['actual_output'],t['verify_swf'],t['frozen_swf_git_blob'],';'.join(t['changed_linkages']),';'.join(x['consumer_project']+'::'+x['consumer_member'] for x in t['consumers']),t['compile_status'],t['native_status'],t['compile_command']])
    print('PASS exact closure:',len(targets),'asset producers + 3 coordinated AS2 outputs; no main/things/things-new rebuild; native NOT RUN')

if __name__=='__main__': main()
