#!/usr/bin/env python3
"""Diagnose a copied trace; never grant native acceptance to post-lock artifacts.
Exit 1: malformed/mismatched evidence. Exit 2: structurally valid, unverified archive.
"""
import argparse,collections,hashlib,json,math,pathlib,re
DOMAIN='cfn525-aim-research'
WORKLOADS=['idle','follow-no-fire','single-gun','overlap','continuous-fire','multi-consumer','worst-fallback']
p=argparse.ArgumentParser();p.add_argument('--trace',required=True);p.add_argument('--out',required=True)
p.add_argument('--receipt',help='Optional wrapper run-receipt.json; binds dispatch ID, never SWF/trace origin')
a=p.parse_args();raw=pathlib.Path(a.trace).read_bytes();s=raw.decode('utf-8-sig',errors='replace')
errors=[];receipt=json.loads(pathlib.Path(a.receipt).read_text(encoding='utf-8-sig')) if a.receipt else None
starts=re.findall(r'^FocusedTestRunId '+DOMAIN+r' Start: ([0-9a-f]{32})\r?$',s,re.M)
ends=re.findall(r'^FocusedTestRunId '+DOMAIN+r' Complete: ([0-9a-f]{32})\r?$',s,re.M)
run=starts[0] if len(starts)==1 else None
if len(starts)!=1 or len(ends)!=1 or run!=ends[0]:errors.append('Expected exactly one matching Start/Complete; mixed or duplicate runs rejected')
block=re.search(r'^FocusedTestRunId '+DOMAIN+r' Start: ([0-9a-f]{32})\r?\n(?P<body>.*?)^FocusedTestRunId '+DOMAIN+r' Complete: \1\r?$',s,re.M|re.S)
if not block:errors.append('No single ordered focused block')
body=block.group('body') if block else ''
failed=re.findall(r'^AimNativeFixture Checks Failed: (\d+)\r?$',body,re.M)
passed=re.findall(r'^AimNativeFixture Checks Passed: (\d+)\r?$',body,re.M)
if failed!=['0'] or len(passed)!=1 or int(passed[0])<1:errors.append('Missing, duplicate or failed check summary')
if '[CFN525_FAIL]' in body or '[FAIL]' in body or '[TEST_FAIL]' in body:errors.append('Failure sentinel present')
rows=[];frames=[]
for line in body.splitlines():
 try:
  if line.startswith('[CFN525_BENCH] '):rows.append(dict(v.split('=',1) for v in line.split()[1:]))
  if line.startswith('[CFN525_FRAME] '):
   d=dict(v.split('=',1) for v in line.split()[1:]);value=float(d['intervalMs'])
   if not math.isfinite(value) or value<0:errors.append('Invalid frame timing')
   else:frames.append(value)
 except (ValueError,KeyError):errors.append('Malformed data row')
try:
 expected={(w,str(i),'AB' if i<4 else 'BA',str(i%2+1)) for w in WORKLOADS for i in range(8)}
 keys=[(r['workload'],r['repeat'],r['order'],r['policy']) for r in rows]
 if len(rows)!=56 or len(set(keys))!=56 or set(keys)!=expected:errors.append('Expected unique seven-workload × eight-repeat matrix')
 for r in rows:
  if any(not math.isfinite(float(r[k])) or float(r[k])<0 for k in ('baselineMs','candidateMs')):errors.append('Invalid benchmark timing')
except (KeyError,ValueError):errors.append('Incomplete benchmark fields')
anchor=r'^\[CFN525_BENCH\] workload=worst-fallback repeat=7 order=BA policy=2 baselineMs=[^\r\n]+\r?$'
if len(re.findall(anchor,body,re.M))!=1:errors.append('Terminal benchmark anchor must occur exactly once')
if len(re.findall(r'^\[CFN525_MUZZLE\] ',body,re.M))!=1:errors.append('Missing or duplicate muzzle record')
trace_hash=hashlib.sha256(raw).hexdigest();receipt_match=None;hash_match=None
if receipt:
 receipt_match=receipt.get('focused_run_id')==run and receipt.get('dispatch_binding')=='BOUND_DISPATCH_ONLY'
 if not receipt_match:errors.append('Trace ID does not match uniquely bound dispatch receipt')
 copies=[x for x in receipt.get('public_copies',[]) if x.get('name')==pathlib.Path(a.trace).name]
 hash_match=len(copies)==1 and copies[0].get('sha256','').lower()==trace_hash
 if not hash_match:errors.append('Trace bytes differ from recorded unverified copy')
def quantile(values,q):
 v=sorted(values)
 if not v:return None
 x=(len(v)-1)*q;l=int(x);r=min(l+1,len(v)-1);return v[l]+(v[r]-v[l])*(x-l)
groups=collections.defaultdict(list)
for r in rows:
 if all(k in r for k in ('workload','policy','baselineMs','candidateMs','order')):groups[r['workload']+'/policy'+r['policy']].append(r)
stats={}
for k,v in groups.items():
 try:
  if any(not math.isfinite(float(x[f])) for x in v for f in ('baselineMs','candidateMs')):continue
  stats[k]={'pairs':len(v),'orders':[x['order'] for x in v],'baselineMs':[float(x['baselineMs']) for x in v],
  'candidateMs':[float(x['candidateMs']) for x in v],'pairedDeltaMs':[float(x['candidateMs'])-float(x['baselineMs']) for x in v]}
 except ValueError:pass
result={'status':'TRACE_REJECTED' if errors else 'TRACE_SHAPE_VALID_UNVERIFIED_ARTIFACTS','errors':errors,
 'run_id':run,'terminal_shape_valid':not errors,'bench_rows':len(rows),'trace_sha256':trace_hash,
 'receipt_id_matches':receipt_match,'unverified_capture_hash_matches':hash_match,
 'artifact_binding':'UNVERIFIED_POST_LOCK_COPY','native_pass_eligible':False,
 'scope':'diagnostic only; current focused interface supplies no locked trace/SWF export for this domain',
 'compiler_0_0':'NOT_VERIFIED_BY_TRACE_PARSER','swf_identity':'UNBOUND','game_e2e':'NOT_RUN','actual_m134':'NOT_RUN','native_gc':'NOT_OBSERVED',
 'microbench':stats,'fixture_frame_intervals_ms':{'n':len(frames),'p50':quantile(frames,.5),'p95':quantile(frames,.95),'p99':quantile(frames,.99)},
 'warning':'Dispatch proves a request, not execution closure. A private console success cannot bind subsequently copied public trace/SWF bytes. No native PASS is granted.'}
pathlib.Path(a.out).write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
raise SystemExit(1 if errors else 2)
