#!/usr/bin/env python3
"""Execute #541 source gates plus all inherited Sam4 gates; no native/SWF writes."""
from pathlib import Path
import argparse, hashlib, json, os, runpy, subprocess, sys, time
ROOT=Path(__file__).resolve().parents[2]
REPORTING=runpy.run_path(str(ROOT/'tools/issue462/run-cloud-checks.py'),run_name='sam_gate_reporting')
command_line=REPORTING['command_line']
failure_excerpt=REPORTING['failure_excerpt']


def metadata(name):
    domain='SAM';contracts=['engineering']
    repair='Repair the named current source relationship or transaction; author values are inputs, not historical constants.'
    if name=='inherited-25':
        domain='INHERITED_SEPARATE_DOMAINS';contracts+=['evolving-content','fixed-fixtures']
        repair='Read inherited/summary.json for the exact SAM/adjacent/format/infrastructure failure and its single-gate command.'
    elif name=='adjacent-context-control':
        domain='ADJACENT'
        repair='Reproduce the real fixture; preserve #535/#539 ownership and teardown. Non-SAM governance belongs to #552.'
    elif name=='working-tree-whitespace':
        domain='GLOBAL_FORMAT'
        repair='Fix the named whitespace delta in its owning change; keep all SAM regressions enabled.'
    elif name in ('transactions','accepted-fire-cooldown','author-content','author-assets','rendering','sbc','asset-interfaces-and-native-fixtures'):
        contracts+=['evolving-content','fixed-fixtures']
    elif name in ('audio-pcm','audio-xfl','turret-true-source'):
        contracts+=['evolving-content']
        repair='Use current editable source and its existing assembly tool; historical PCM/matrix hashes are not new author settings.'
    elif name=='publication-negative-controls':
        contracts+=['versioned-qualification-fixtures']
        repair='Check the named missing/mixed/duplicate evidence or export. Synthetic acceptance tests do not authorize native PASS.'
    return domain,contracts,repair


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--candidate-only',action='store_true')
    ap.add_argument('--output',default='tmp/issue541-ci')
    ap.add_argument('--only',action='append',default=[],metavar='GATE',help='Run one named gate; repeat to select several. Unselected gates are not credited.')
    ap.add_argument('--list',action='store_true',help='List exact gates and commands without running them.')
    args=ap.parse_args()
    out=(ROOT/args.output).resolve();out.mkdir(parents=True,exist_ok=True)
    inherited=[sys.executable,'tools/issue462/run-cloud-checks.py','--output',str(out/'inherited')]
    if args.candidate_only:inherited.append('--candidate-only')
    tests=[('inherited-25',inherited),
        ('source-closure',[sys.executable,'tools/issue541/source-closure.py']),
        ('publication-negative-controls',[sys.executable,'tools/issue541/test-publication.py']),
        ('audio-pcm',[sys.executable,'tools/issue541/recover-audio.py','--source-only']),
        ('audio-xfl',[sys.executable,'tools/issue541/assemble-audio.py','--check']),
        ('turret-true-source',[sys.executable,'tools/issue541/recover-turrets.py']),
        ('asset-interfaces-and-native-fixtures',[sys.executable,'tools/issue541/check-assets-and-fixtures.py']),
        ('transactions',['node','tools/issue541/test-transactions.cjs','--output',str(out/'transactions')]),
        ('accepted-fire-cooldown',['node','tools/issue541/test-r7-transactions.cjs','--output',str(out/'accepted-fire-cooldown')]),
        ('author-content',['node','tools/issue541/test-r7-author-content.cjs']),
        ('author-assets',[sys.executable,'tools/issue541/test-r7-author-assets.py','--output',str(out/'author-assets.json')]),
        ('rendering',['node','tools/issue541/test-rendering.cjs']),
        ('sbc',['node','tools/issue541/test-sbc.cjs']),
        ('adjacent-context-control',['node','tools/test-context-control-lifecycle.js','--stage','candidate']),
        ('working-tree-whitespace',['git','diff','--check'])]
    if args.candidate_only:
        for name,command in tests:
            if name in ['transactions','accepted-fire-cooldown','author-content','author-assets','rendering','sbc']:command.append('--candidate-only')
    all_names=[name for name,_ in tests]
    if set(args.only)-set(all_names):ap.error('unknown gate(s): '+', '.join(sorted(set(args.only)-set(all_names))))
    if args.only:tests=[(name,cmd) for name,cmd in tests if name in args.only]
    if args.list:
        for name,cmd in tests:
            domain,contracts,_=metadata(name)
            print(name+': ['+domain+'] ['+', '.join(contracts)+'] '+command_line(cmd))
        return 0
    env={**os.environ,'PYTHONIOENCODING':'utf-8','PYTHONUTF8':'1','CFN541_RENDER_OUTPUT':str(out/'rendering')}
    rows=[]
    for name,cmd in tests:
        start=time.perf_counter()
        try:
            # A Windows checkout resolves >80k XFL paths in each full scan.
            # Keep the same assertions and the Linux CI budgets.
            timeout=400 if name=='inherited-25' else 180
            if os.name=='nt' and name in ('source-closure','publication-negative-controls'):
                timeout=1200
            result=subprocess.run(cmd,cwd=ROOT,env=env,capture_output=True,timeout=timeout)
            data=result.stdout+(b'\n[stderr]\n'+result.stderr if result.stderr else b'');code=result.returncode
        except subprocess.TimeoutExpired as e:
            data=(e.stdout or b'')+b'\nTIMEOUT\n'+(e.stderr or b'');code=124
        (out/(name+'.log')).write_bytes(data)
        domain,contracts,repair=metadata(name)
        rows.append({'name':name,'command':cmd,'domain':domain,'contracts':contracts,
                     'status':'PASS' if code==0 else 'FAIL','exitCode':code,
                     'seconds':round(time.perf_counter()-start,3),'log':name+'.log','sha256':hashlib.sha256(data).hexdigest(),
                     'reproduce':command_line(cmd),'repairHint':repair})
        print(rows[-1]['status']+' ['+domain+'] '+name+' ('+str(rows[-1]['seconds'])+'s)',flush=True)
        if code:
            rows[-1]['failureExcerpt']=failure_excerpt(data)
            print(rows[-1]['failureExcerpt']+'\nRepair: '+repair+'\nReproduce: '+rows[-1]['reproduce']+'\nFull log: '+str(out/(name+'.log')),flush=True)
            if name=='inherited-25' and (out/'inherited/summary.json').is_file():
                for child in json.loads((out/'inherited/summary.json').read_text(encoding='utf-8'))['results']:
                    if child['exitCode']:
                        print('  '+child.get('domain','INHERITED')+': '+child['name']+'\n  '+child.get('failureExcerpt','')+'\n  Reproduce: '+child.get('reproduce',command_line(child['command'])),flush=True)
    changed=subprocess.check_output(['git','diff','HEAD','--name-only','-z'],cwd=ROOT)
    untracked=subprocess.check_output(['git','ls-files','--others','--exclude-standard','-z'],cwd=ROOT)
    inputs={}
    for path in sorted({x.decode() for x in (changed+untracked).split(b'\0') if x}):
        if path.startswith(('tmp/','docs/issue-541/evidence/')):continue
        f=ROOT/path;inputs[path]=hashlib.sha256(f.read_bytes()).hexdigest() if f.is_file() else None
    summary={'schema':'cfn541-cloud-checks.v2','mode':'candidate-only' if args.candidate_only else 'historical-and-candidate',
             'passed':sum(r['status']=='PASS' for r in rows),'failed':sum(r['status']!='PASS' for r in rows),'results':rows,
             'completeSuite':not args.only,'availableGates':all_names,
             'notSelected':[name for name in all_names if args.only and name not in args.only],
             'checkoutHead':subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip(),
             'checkoutTree':subprocess.check_output(['git','rev-parse','HEAD^{tree}'],cwd=ROOT,text=True).strip(),
             'scope':'production AS2 source bodies with declared host ports, source assets and publication gates',
             'contractLayers':{'engineering':'executed','evolvingContent':'current inputs plus legal variation controls',
                               'historicalFixtures':'NOT_SELECTED' if args.candidate_only else 'selected explicit Git anchors',
                               'oneTimeNativeQualification':'NOT_RUN'},
             'changedInputs':inputs,'native':'NOT_RUN','productionSwfWrites':0,'releaseAllowed':False}
    (out/'summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(json.dumps({'passed':summary['passed'],'failed':summary['failed'],'completeSuite':summary['completeSuite'],'summary':str(out/'summary.json'),'native':'NOT_RUN'}))
    return bool(summary['failed'])


if __name__=='__main__':raise SystemExit(main())
