#!/usr/bin/env python3
"""Execute #541 source gates plus all inherited Sam4 gates; no native/SWF writes."""
from pathlib import Path
import argparse, hashlib, json, os, subprocess, sys, time
ROOT=Path(__file__).resolve().parents[2]


def main():
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('--candidate-only',action='store_true');ap.add_argument('--output',default='tmp/issue541-ci');args=ap.parse_args()
    out=(ROOT/args.output).resolve();out.mkdir(parents=True,exist_ok=True)
    inherited=[sys.executable,'tools/issue462/run-cloud-checks.py','--candidate-only','--output',str(out/'inherited')]
    tests=[('inherited-25',inherited),
        ('source-closure',[sys.executable,'tools/issue541/source-closure.py']),
        ('publication-negative-controls',[sys.executable,'tools/issue541/test-publication.py']),
        ('audio-pcm',[sys.executable,'tools/issue541/recover-audio.py','--source-only']),
        ('audio-xfl',[sys.executable,'tools/issue541/assemble-audio.py','--check']),
        ('turret-true-source',[sys.executable,'tools/issue541/recover-turrets.py']),
        ('asset-interfaces-and-native-fixtures',[sys.executable,'tools/issue541/check-assets-and-fixtures.py']),
        ('transactions',['node','tools/issue541/test-transactions.cjs','--output',str(out/'transactions')]),
        ('rendering',['node','tools/issue541/test-rendering.cjs']),
        ('sbc',['node','tools/issue541/test-sbc.cjs']),
        ('adjacent-context-control',['node','tools/test-context-control-lifecycle.js','--stage','candidate']),
        ('working-tree-whitespace',['git','diff','--check'])]
    if args.candidate_only:
        for name,command in tests:
            if name in ['transactions','rendering','sbc']:command.append('--candidate-only')
    env={**os.environ,'PYTHONIOENCODING':'utf-8','PYTHONUTF8':'1','CFN541_RENDER_OUTPUT':str(out/'rendering')}
    rows=[]
    for name,cmd in tests:
        start=time.perf_counter()
        try:
            result=subprocess.run(cmd,cwd=ROOT,env=env,capture_output=True,timeout=400 if name=='inherited-25' else 180)
            data=result.stdout+(b'\n[stderr]\n'+result.stderr if result.stderr else b'');code=result.returncode
        except subprocess.TimeoutExpired as e:
            data=(e.stdout or b'')+b'\nTIMEOUT\n'+(e.stderr or b'');code=124
        (out/(name+'.log')).write_bytes(data)
        rows.append({'name':name,'command':cmd,'status':'PASS' if code==0 else 'FAIL','exitCode':code,
                     'seconds':round(time.perf_counter()-start,3),'log':name+'.log','sha256':hashlib.sha256(data).hexdigest()})
        print(rows[-1]['status']+' '+name,flush=True)
    changed=subprocess.check_output(['git','diff','HEAD','--name-only','-z'],cwd=ROOT)
    untracked=subprocess.check_output(['git','ls-files','--others','--exclude-standard','-z'],cwd=ROOT)
    inputs={}
    for path in sorted({x.decode() for x in (changed+untracked).split(b'\0') if x}):
        if path.startswith(('tmp/','docs/issue-541/evidence/')):continue
        f=ROOT/path;inputs[path]=hashlib.sha256(f.read_bytes()).hexdigest() if f.is_file() else None
    summary={'schema':'cfn541-cloud-checks.v1','mode':'candidate-only' if args.candidate_only else 'historical-and-candidate',
             'passed':sum(r['status']=='PASS' for r in rows),'failed':sum(r['status']!='PASS' for r in rows),'results':rows,
             'checkoutHead':subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip(),
             'scope':'production AS2 source bodies with declared host ports, source assets and publication gates',
             'changedInputs':inputs,'native':'NOT_RUN','productionSwfWrites':0,'releaseAllowed':False}
    (out/'summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps({'passed':summary['passed'],'failed':summary['failed'],'summary':str(out/'summary.json'),'native':'NOT_RUN'}))
    return bool(summary['failed'])


if __name__=='__main__':raise SystemExit(main())
