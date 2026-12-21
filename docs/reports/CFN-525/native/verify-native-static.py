#!/usr/bin/env python3
"""Offline-only checks for the native handoff; never runs PowerShell or Flash."""
import hashlib,json,pathlib,re,subprocess,sys,tempfile
root=pathlib.Path(__file__).resolve().parent
checks=[]
def check(name,value):
 checks.append({'name':name,'passed':bool(value)})
 if not value:raise AssertionError(name)
for name in ('Aim525Geometry.as','AimNativeFixture.as','TestLoader.as.template'):
 raw=(root/name).read_bytes();check('single UTF-8 BOM '+name,raw[:3]==b'\xef\xbb\xbf' and raw[3:6]!=b'\xef\xbb\xbf')
 text=raw[3:].decode('utf-8');check('AS2 forbidden-syntax scan '+name,not re.search(r'\b(?:package|const|let|Promise)\b|Vector\.<',text))
template=(root/'TestLoader.as.template').read_text(encoding='utf-8-sig')
check('two focused placeholders',template.count('__FOCUSED_RUN_ID__')==2)
check('single suite call',len(re.findall(r'^org.flashNight.research.cfn525.AimNativeFixture.runAllTests\(\);$',template,re.M))==1)
wrapper=(root/'run-native.ps1').read_text(encoding='utf-8-sig')
pattern=r'(?m)^\[CFN525_BENCH\] workload=worst-fallback repeat=7 order=BA policy=2 baselineMs=[^\r\n]+\r?$'
check('wrapper contains exact terminal expression',"'"+pattern+"'" in wrapper)
check('no owned-host privilege added','OwnedReadOnlyHost=' not in wrapper and '-OwnedReadOnlyHost' not in wrapper)
check('no extra mutex acquired','Enter-Cf7HostMutex' not in wrapper)
check('unverified public copies and acceptance blocked',"artifact_binding='UNVERIFIED_POST_LOCK_COPY'" in wrapper and 'native_pass_eligible=$false' in wrapper)
check('dispatch bound to PID and exact target','$dispatch.ownerPid -eq $PID' in wrapper and '$dispatch.target -ceq $expectedTarget' in wrapper)
workloads=['idle','follow-no-fire','single-gun','overlap','continuous-fire','multi-consumer','worst-fallback']
run='525abc525abc525abc525abc525abc52'
lines=['FocusedTestRunId cfn525-aim-research Start: '+run,'[CFN525_MUZZLE] beforeX=0 beforeY=0 afterX=0 afterY=1']
for w in workloads:
 for i in range(8):
  lines.append('[CFN525_BENCH] workload='+w+' repeat='+str(i)+' order='+('AB' if i<4 else 'BA')+' policy='+str(i%2+1)+' baselineMs=4 candidateMs=5 calls=500')
lines+=['AimNativeFixture Checks Passed: 35','AimNativeFixture Checks Failed: 0','FocusedTestRunId cfn525-aim-research Complete: '+run]
full='\n'.join(lines)+'\n'
check('old broad terminal expression finds eight rows',len(re.findall(r'^\[CFN525_BENCH\] workload=worst-fallback ',full,re.M))==8)
check('new terminal expression finds exactly one row',len(re.findall(pattern,full))==1)
with tempfile.TemporaryDirectory(dir=root) as td:
 tmp=pathlib.Path(td);trace=tmp/'flashlog.txt';output=tmp/'parsed.json';receipt=tmp/'receipt.json'
 def probe(name,text,exit_code,receipt_data=None):
  trace.write_text(text,encoding='utf-8');args=[sys.executable,str(root/'parse-native.py'),'--trace',str(trace),'--out',str(output)]
  if receipt_data is not None:
   receipt.write_text(json.dumps(receipt_data),encoding='utf-8');args+=['--receipt',str(receipt)]
  result=subprocess.run(args,capture_output=True,text=True)
  check(name+' exit',result.returncode==exit_code)
  parsed=json.loads(output.read_text());check(name+' never upgrades native PASS',parsed['native_pass_eligible'] is False)
  return parsed
 probe('complete synthetic matrix',full,2)
 probe('missing terminal','\n'.join(lines[:-1])+'\n',1)
 probe('duplicate terminal anchor',full.replace(lines[-3],lines[-4]+'\n'+lines[-3]),1)
 probe('same-length duplicate repeat',full.replace('workload=worst-fallback repeat=7 order=BA policy=2','workload=worst-fallback repeat=6 order=BA policy=1'),1)
 probe('mixed runs',full+full.replace(run,'0'*32),1)
 probe('nonfinite timing',full.replace('baselineMs=4','baselineMs=NaN',1),1)
 good={'focused_run_id':run,'dispatch_binding':'BOUND_DISPATCH_ONLY','public_copies':[{'name':'flashlog.txt','sha256':hashlib.sha256(full.encode()).hexdigest()}],'native_pass_eligible':True}
 probe('matching dispatch cannot bind public archive',full,2,good)
 wrong=dict(good,focused_run_id='f'*32);probe('wrong dispatch',full,1,wrong)
 wrong_hash=dict(good,public_copies=[{'name':'flashlog.txt','sha256':'0'*64}]);probe('changed public copy',full,1,wrong_hash)
files={p.name:{'bytes':p.stat().st_size,'sha256':hashlib.sha256(p.read_bytes()).hexdigest()} for p in sorted(root.iterdir()) if p.is_file() and p.name!='static-check.json'}
report={'status':'OFFLINE_STATIC_AND_PARSER_CHECKS_PASSED','checks':checks,'check_count':len(checks),'powershell_execution':'NOT_RUN','compiler':'NOT_RUN','FP20':'NOT_RUN','files':files}
(root/'static-check.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(json.dumps({'status':report['status'],'checks':len(checks),'native':'NOT_RUN'}))
