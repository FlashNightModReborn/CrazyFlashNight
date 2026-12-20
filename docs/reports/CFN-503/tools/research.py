#!/usr/bin/env python3
"""CFN-503 single entry: offline prepare/check; separately authorized Windows native B; evidence review."""
from __future__ import annotations
import argparse,json,sys
from pathlib import Path
from common import PACKAGE,BASELINE,TREE,check_package,baseline_guard,read_json,write_json
from prepare import prepare,select_cases
from analyze import analyze_run
from decide import decide_runs

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo',default=str(PACKAGE.parents[2]),help='repository root (all output is under repo/tmp/cfn-503)')
    subs=parser.add_subparsers(dest='command',required=True)
    subs.add_parser('check');subs.add_parser('plan')
    for name in ['prepare','run-native']:
        p=subs.add_parser(name);p.add_argument('--lane',choices=['micro','production','gear'],required=True);p.add_argument('--scope',choices=['smoke','p0','full'],default='smoke');p.add_argument('--output',required=True)
        p.add_argument('--resources',help='optional v1 resource-map JSON under repo/tmp/cfn-503; path/hash binding only, not source qualification')
        if name=='run-native':
            p.add_argument('--player',required=True);p.add_argument('--authorization-ref',required=True);p.add_argument('--timeout',type=int,default=300)
    p=subs.add_parser('analyze');p.add_argument('--run',required=True);p.add_argument('--output')
    p=subs.add_parser('decide');p.add_argument('--runs',nargs='*',default=[]);p.add_argument('--attestations');p.add_argument('--output')
    args=parser.parse_args();repo=Path(args.repo).resolve()
    try:
        if args.command=='check':
            result=check_package();result['identity']=baseline_guard(repo);code=1 if result['errors'] else 0
        elif args.command=='plan':
            result={'baseline_commit':BASELINE,'baseline_tree':TREE,'entry':'run-native.ps1',
                'first_batch':[{'lane':lane,'scope':'smoke','cases':len(select_cases(lane,'smoke')),'compile_targets':1} for lane in ['micro','production','gear']],
                'full_batch':[{'lane':lane,'scope':'full','cases':len(select_cases(lane,'full')),'compile_targets':1} for lane in ['micro','production','gear']],
                'native_run':'NOT_RUN','stage_B_requires_separate_authorization':True,'production_authorized':False};code=0
        elif args.command=='prepare':
            result=prepare(repo,args.output,args.lane,args.scope,resources=args.resources);result={'manifest':str(Path(args.output)/'manifest.json'),'identity':result['identity'],'cases':len(result['cases']),'build':result['build'],'resource_map':result.get('resource_map'),'native_executed':False};code=0
        elif args.command=='run-native':
            from native import run_native
            result=run_native(repo,args.lane,args.scope,args.player,args.output,args.authorization_ref,args.timeout,resources=args.resources);code=0 if result.get('native_completed') else 2
        elif args.command=='analyze':
            result=analyze_run(args.run,repo);code=0 if result['native_qualified'] else 2
            write_json(args.output or Path(args.run)/'analysis.json',result)
        else:
            result=decide_runs(args.runs,repo,args.attestations);code=0
            if args.output:write_json(args.output,result)
        print(json.dumps(result,ensure_ascii=False,indent=2));return code
    except Exception as e:
        print(json.dumps({'status':'INCONCLUSIVE','error':type(e).__name__+': '+str(e),'production_authorized':False},ensure_ascii=False),file=sys.stderr);return 2
if __name__=='__main__':sys.exit(main())
