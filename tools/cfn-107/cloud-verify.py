#!/usr/bin/env python3
"""Read-only CFN-107 source verification. Never connects to a native machine."""
from __future__ import annotations
import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time

ROOT=Path(__file__).resolve().parents[2]
BASE='68bc44be588dd42e735ce3a078ad14bdcc0d2a24'
def git(*args):
    return subprocess.check_output(['git',*args],cwd=ROOT)
def digest(data):
    return hashlib.sha256(data).hexdigest()
def snapshot():
    paths=set(git('diff','--name-only','-z',BASE).decode().split('\0'))
    paths.update(git('ls-files','--others','--exclude-standard','-z').decode().split('\0'))
    # Actual suites also report their own unchanged source dependencies. This is
    # a conservative change freeze, not a claim of OS-level read tracing.
    rows=[]
    for name in sorted(paths- {''}):
        p=ROOT/name
        rows.append({'path':name,'sha256':digest(p.read_bytes()) if p.is_file() else None})
    return {'head':git('rev-parse','HEAD').decode().strip(),
            'tree':git('rev-parse','HEAD^{tree}').decode().strip(),
            'branch':git('branch','--show-current').decode().strip(),
            'statusSha256':digest(git('status','--porcelain=v1','-z')),'changedInputs':rows}
def structured(text):
    try:return json.loads(text)
    except ValueError:pass
    lines=text.splitlines()
    for i in range(len(lines)-1,-1,-1):
        if not lines[i].lstrip().startswith('{'):continue
        try:
            # Suites may print progress followed by a pretty JSON report.
            value=json.loads('\n'.join(lines[i:]))
            if isinstance(value,dict):return value
        except ValueError:pass
    return None
def run(job,out,timeout):
    name,cmd,kind=job
    started=time.monotonic()
    print(json.dumps({'event':'start','job':name},ensure_ascii=False),flush=True)
    try:
        p=subprocess.run(cmd,cwd=ROOT,env={**os.environ,'PYTHONDONTWRITEBYTECODE':'1'},
                         stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=timeout)
        stdout=p.stdout.decode('utf-8','replace');stderr=p.stderr.decode('utf-8','replace')
        result=structured(stdout)
        ok=p.returncode==0 and not (isinstance(result,dict) and
            (result.get('passed') is False or result.get('unexpected',0)>0 or result.get('failed',0)>0))
        code=p.returncode
    except Exception as error:
        stdout='';stderr=str(error);result=None;ok=False;code=None
    (out/'logs'/f'{name}.stdout.log').write_text(stdout,encoding='utf-8')
    (out/'logs'/f'{name}.stderr.log').write_text(stderr,encoding='utf-8')
    row={'id':name,'command':cmd,'evidence':kind,'passed':ok,'exitCode':code,
         'seconds':round(time.monotonic()-started,3),'report':result}
    print(json.dumps({'event':'end','job':name,'passed':ok},ensure_ascii=False),flush=True)
    return row
def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--output',type=Path,required=True)
    p.add_argument('--jobs',type=int,default=3,choices=range(1,5))
    p.add_argument('--timeout-seconds',type=int,default=240,
                   help='per-job limit, increase for full Windows XFL inventories on slow storage')
    args=p.parse_args();out=args.output.resolve()
    if not 1 <= args.timeout_seconds <= 3600: p.error('--timeout-seconds must be 1..3600')
    if out==ROOT or ROOT in out.parents: p.error('--output must be outside the checkout')
    if out.exists() and (not out.is_dir() or any(out.iterdir())):p.error('--output must be new or empty')
    (out/'logs').mkdir(parents=True,exist_ok=True)
    before=snapshot()
    node=os.environ.get('NODE','node');python=sys.executable
    def n(name,file,*extra):return (name,[node,file,*extra],'production-source-with-explicit-ports')
    # Prepare only an ignored XFL test fixture, using the existing native-host
    # recipe. This never invokes Flash or writes a SWF. Its check depends on it.
    preparation=[
      ('native-host-source',[python,'-B','tools/cfn-107/prepare-native-host.py'],'isolated-test-XFL-source-generation'),
      ('native-host-check',[python,'-B','tools/cfn-107/prepare-native-host.py','--check'],'isolated-test-XFL-source-consistency')
    ]
    jobs=[
      ('modules',[python,'tools/build-asloader-modules.py','--check'],'generator-consistency'),
      ('module-projects',[python,'tools/build-asloader-modules.py','--check-projects'],'generator-consistency'),
      ('collapsed',[node,'tools/assemble-collapsed-frame.js','--check'],'generator-consistency'),
      ('asset-build',[python,'tools/cfn-107/build-persistent-assets.py','--check'],'XFL-generated-source-consistency'),
      ('cowboy-author-guides',[python,'-B','flashswf/arts/new/cowboy_utils/build_long_gun_author_guides.py','--check','--self-test'],'author-timeline-guide-source-and-negative-controls'),
      ('asset-negatives',[python,'tools/cfn-107/test-persistent-assets.py'],'XFL-source-and-negative-controls'),
      ('gun-swf-placements',[python,'-B','tools/cfn-107/check-gun-assets.py','--self-test'],'published-weapon-placements'),
      ('asset-inventory',[python,'tools/cfn-107/inventory-assets.py','--output',str(out/'inventory')],'source-inventory-with-coverage-limit'),
      n('rig','tools/cfn-107/rig-tests.js'),n('persistent','tools/cfn-107/persistent-tests.js'),
      n('tactical-fire','tools/cfn-107/test-tactical-fire.js'),
      n('aim-rig-integration','tools/cfn-107/test-aim-rig-integration.js'),
      n('source-costs','tools/cfn-107/source-costs.js'),
      n('world-aim','tools/cfn-107/test-world-aim.js','--negative-controls'),
      n('native-probe-oracle','tools/cfn-107/test-native-probe.js'),
      n('as2-preflight','tools/cfn-107/source-preflight.js'),
      n('shoot-cadence','tools/fire-cadence/shoot-tests.js'),
      n('timer','tools/fire-cadence/timer-tests.js'),
      n('warmup','tools/fire-cadence/warmup-tests.js'),
      n('spread-consumers','tools/fire-cadence/consumer-tests.js'),
      n('firearm-lifecycle','tools/test-firearm-lifecycle.js'),
      n('firearm-frozen','tools/test-firearm-lifecycle.js','--source-ref',BASE),
      n('combo-focused','tools/cfn-396/test-focused-source.js'),
      n('dressup-rear','tools/test-dressup-rear-attachments.js'),
      ('dressup-visible',[python,'tools/test-dressup-initial-visibility.py'],'source-guard'),
      n('door-input','tools/test-battle-door-input.js'),
      n('legacy-mouse','tools/legacy-mouse-retirement/tests_as2.js'),
      n('world-drag','tools/input-authority-review/world-drag-resume-transcript.cjs'),
      ('window-topology',[node,'tools/validate-window-topology.js','--base',BASE],'source-topology-and-growth-admission'),
      ('window-negatives',[node,'--test','tools/test-window-topology.js'],'source-topology-negative-controls'),
      ('diff-check',['git','diff','--check',BASE],'patch-hygiene'),
      ('doc-governance',[node,'tools/validate-doc-governance.js','--doc-only'],'existing-doc-gate')
    ]
    reports=[run(job,out,args.timeout_seconds) for job in preparation]
    with ThreadPoolExecutor(max_workers=args.jobs) as pool:
        futures=[pool.submit(run,job,out,args.timeout_seconds) for job in jobs]
        for f in as_completed(futures):reports.append(f.result())
    after=snapshot();stable=before==after
    report={'schema':'cfn107-cloud-verification.v1','capturedAt':datetime.now(timezone.utc).isoformat(),
      'baselineCommit':BASE,'baselineTree':git('rev-parse',BASE+'^{tree}').decode().strip(),
      'testedSources':before,'sourceStableDuringRun':stable,'jobTimeoutSeconds':args.timeout_seconds,
      'passed':stable and all(r['passed'] for r in reports),'jobs':sorted(reports,key=lambda r:r['id']),
      'native':{k:'not-executed' for k in ['freshCS6Compiler','candidateSWF','FP20Timing','HostXunit','HostMouseE2E','nativePerformance','humanVisual','runtimePromotion']}}
    (out/'report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(json.dumps({'suite':'cfn107-cloud-verification','passed':report['passed'],
      'jobs':len(reports),'failedJobs':[r['id'] for r in reports if not r['passed']],
      'sourceStableDuringRun':stable,'report':str(out/'report.json')},ensure_ascii=False),flush=True)
    return 0 if report['passed'] else 1
if __name__=='__main__':sys.exit(main())
