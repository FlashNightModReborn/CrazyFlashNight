"""Read-only current recipe audit and fully version-bound historical evidence.

--candidate-only: current editable source -> current generated XFL, no Git history.
Default: additionally replay the frozen build and all its inputs in a managed
minimal snapshot. No current SVG/helper/reference/library file enters that run.
"""
from pathlib import Path
import hashlib, json, runpy, subprocess, sys, tempfile, time

ROOT=Path(__file__).resolve().parents[2]
BASE='2cfc5a737b7247e07d3fb9bcf817cb05bb4a8d95'
BUILD='tools/sam4-weapons-assets/build.py'
CONFIG='tools/sam4-weapons-assets/assembly.json'
SBC='flashswf/arts/new/Antigravity专用素材/LIBRARY/Antigravity/英雄萨姆4/SBC穿刺铀制炮弹.xml'

def frozen(relative):
    return subprocess.check_output(['git','show',BASE+':'+relative],cwd=ROOT)

def candidate():
    module=runpy.run_path(str(ROOT/BUILD),run_name='sbc_candidate_asset_audit')
    symbols,report=module['generate']()
    differences=module['install'](symbols,check=True)
    assert differences==[],differences
    return {**report,'changed':len(differences),'differences':differences,
            'authority':'current author recipe and editable inputs; no historical numeric lock'}

def baseline():
    config=json.loads(frozen(CONFIG))
    paths=[BUILD,CONFIG,'tools/tesla-map-assets/native_vector/__init__.py',
        'tools/tesla-map-assets/native_vector/svg_to_xfl_legacy.py',
        'tools/ak47-fire-kylin-assets/build.py','tools/ak47-fire-kylin-assets/assembly.json',
        'tools/asset-metrology/xfl_geometry.py',config['owner']+'/DOMDocument.xml',
        'flashswf/arts/原版素材库-子弹/LIBRARY/子弹-炮弹与爆炸组/重型火箭弹.xml']
    paths += [config['sourceDirectory']+'/'+name for name in config['sources']]
    # install/validate_closure also reads every non-owned library XML's first
    # element for itemID/export collisions. Those frozen XML bytes are required;
    # owner caches, preview PNGs, media and publish profiles are not read here.
    library=config['owner']+'/LIBRARY'
    names=subprocess.check_output(['git','ls-tree','-rz','--name-only',BASE,'--',library],cwd=ROOT)
    paths += [name.decode() for name in names.split(b'\0') if name.endswith(b'.xml')]
    paths += ['flashswf/arts/new/Codex专用素材/LIBRARY/'+p+'.xml' for p in
              ('Codex/接口/枪口标记','Codex/接口/枪口标记图形','Codex/图标/24像素遮罩','Codex/图标/24像素底影')]
    fetch_started=time.monotonic()
    # cat-file reads these exact Git blobs. git archive additionally evaluates
    # repository-wide archive attributes in a partial clone and may fetch an
    # unrelated .gitattributes blob; none of those attributes affect build inputs.
    entries=subprocess.check_output(['git','ls-tree','-rz',BASE,'--',*paths],cwd=ROOT)
    blobs=[]
    for entry in entries.split(b'\0'):
        if not entry:continue
        metadata,name=entry.split(b'\t',1);mode,kind,oid=metadata.split()
        assert mode in (b'100644',b'100755') and kind==b'blob','historical input must be a regular file'
        blobs.append((name.decode(),oid.decode()))
    assert {name for name,_ in blobs}==set(paths),'all explicit frozen inputs must exist'
    contents=subprocess.check_output(['git','cat-file','--batch'],
        input=('\n'.join(oid for _,oid in blobs)+'\n').encode(),cwd=ROOT)
    materialize_seconds=time.monotonic()-fetch_started
    inputs=[]
    with tempfile.TemporaryDirectory(prefix='cfn541-frozen-sam4-') as temporary:
        root=Path(temporary)
        position=0
        for name,oid in blobs:
            end=contents.index(b'\n',position)
            header=contents[position:end].split()
            assert len(header)==3 and header[:2]==[oid.encode(),b'blob'],'complete frozen blob response'
            size=int(header[2]);position=end+1;data=contents[position:position+size];position+=size
            assert len(data)==size and contents[position:position+1]==b'\n','complete frozen input bytes'
            position+=1;destination=root/name
            assert destination.resolve().is_relative_to(root),'unexpected frozen input path'
            destination.parent.mkdir(parents=True,exist_ok=True);destination.write_bytes(data)
            inputs.append((name,hashlib.sha256(data).hexdigest()))
        assert position==len(contents),'no unexplained frozen blob output'
        # New process keeps imported Python helper modules version-bound too.
        script="import runpy,json,sys; m=runpy.run_path(sys.argv[1]); s,r=m['generate'](); d=m['install'](s,check=True); print(json.dumps({'report':r,'differences':d}))"
        replay_started=time.monotonic()
        out=subprocess.check_output([sys.executable,'-B','-X','utf8','-c',script,str(root/BUILD)],
                                    cwd=root,encoding='utf-8',timeout=120)
        replay_seconds=time.monotonic()-replay_started
        result=json.loads(out)
    expected=['flashswf/arts/new/Antigravity专用素材/LIBRARY/Antigravity/英雄萨姆4/'+name+'.xml'
              for name in ('枪-长枪-Antigravity-XPML21','萨姆地狱火箭弹')]
    assert sorted(result['differences'])==sorted(expected),result['differences']
    return {'ref':BASE,'changed':len(result['differences']),'differences':result['differences'],
        'inputFiles':len(inputs),'inputsSha256':hashlib.sha256(json.dumps(sorted(inputs),ensure_ascii=False).encode()).hexdigest(),
        'generatorSha256':hashlib.sha256(frozen(BUILD)).hexdigest(),
        'manifestSha256':hashlib.sha256(frozen(CONFIG)).hexdigest(),
        'materializeSeconds':round(materialize_seconds,3),'replaySeconds':round(replay_seconds,3),
        'explanation':'Frozen build and every source/helper/reference/library input replayed at the same version; two pre-existing author edits remain historical evidence.'}

def main():
    result={'suite':'issue462-sbc-assets','nativeExecuted':False,'candidate':candidate()}
    if '--candidate-only' not in sys.argv:result['baseline']=baseline()
    else:result['baseline']={'status':'SKIPPED_HISTORY','reason':'explicit current-only audit'}
    print(json.dumps(result,ensure_ascii=False,indent=2))
if __name__=='__main__':main()
