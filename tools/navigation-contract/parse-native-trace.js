// Parse the latest run only. A historic success cannot cover a later incomplete run.
// Receipt parsing never attests fresh compilation, trace authenticity or gameplay release approval.
const fs=require('node:fs'),path=require('node:path');
function parse(text,source){
 const starts=[...text.matchAll(/^FocusedTestRunId navigation-contract Start: ([^\r\n]+)\r?$/gm)];
 if(!starts.length)throw Error('No native start marker');
 const start=starts.at(-1),runId=start[1];
 const tail=text.slice(start.index+start[0].length),lines=tail.split(/\r?\n/);
 const end=lines.indexOf('FocusedTestRunId navigation-contract Complete: '+runId);
 if(end<0)throw Error('Latest native run is incomplete or has a mismatched completion marker');
 const body=lines.slice(0,end).join('\n');
 for(const [label,expected] of [['SceneNavigationTest Tests Passed',null],['SceneNavigationTest Tests Failed',0],['GroundNavigationTest Tests Passed',null],['GroundNavigationTest Tests Failed',0],['NavigationFrameBench Cases',10],['NavigationFrameBench Failed',0]]){
  const matches=[...body.matchAll(new RegExp('^'+label+': ([0-9]+)$','gm'))];
  if(matches.length!==1||(expected===null?Number(matches[0][1])<=0:Number(matches[0][1])!==expected))throw Error('Missing, duplicate or unsuccessful receipt: '+label);
 }
 const rebind=body.split('\n').filter(l=>l.startsWith('NAV516_REBIND_RESULT '));
 if(rebind.length!==1||rebind[0]!=='NAV516_REBIND_RESULT Passed: 2 Failed: 0')throw Error('Rebinding receipt missing or failed');
 const cases=body.split('\n').filter(l=>l.startsWith('NAV516_PERF ')).map(line=>{
  const row={};
  for(const pair of line.slice(12).trim().split(/\s+/)){
   const i=pair.indexOf('=');if(i<1)throw Error('Malformed performance key');
   const key=pair.slice(0,i),v=pair.slice(i+1);if(Object.hasOwn(row,key))throw Error('Duplicate performance key');
   row[key]=/^-?\d+(\.\d+)?$/.test(v)?Number(v):v;
  }
  return row;
 });
 const expected=['open','zigzag'].flatMap(m=>[1,4,12,24,48].map(n=>m+'_'+n));
 if(cases.length!==10||new Set(cases.map(c=>c.case)).size!==10||expected.some(n=>!cases.some(c=>c.case===n)))throw Error('Performance matrix is incomplete or duplicated');
 for(const c of cases){
  const numeric=['requests','frames','pump_frames','interval_samples','work_total','work_peak','hit_total','hit_peak','expanded_total','expanded_peak','point_alloc_total','point_alloc_peak','path_array_total','path_array_peak','grid_builds','peak_queue','max_wait_frames','ready','terminal_failures','timeout','budget_failures','clock_failures',...['pump','interval'].flatMap(p=>['p50','p95','p99','max'].map(q=>p+'_ms_'+q))];
  if(numeric.some(k=>typeof c[k]!=='number'||!Number.isFinite(c[k])||c[k]<0))throw Error('Missing or invalid numeric performance evidence');
  if(c.result!=='PASS'||c.requests!==Number(c.case.split('_')[1])||c.ready!==c.requests||c.terminal_failures!==0||c.timeout!==0||c.budget_failures!==0||c.clock_failures!==0||c.work_peak>128||c.pump_frames<1||c.frames!==c.pump_frames+1||c.interval_samples!==c.pump_frames)throw Error('Performance case failed or contradicts its receipt');
 }
 return {schema:'cfn516-native-micro-receipt-v1',runId,source,cases,nativeMicro:'RECEIPT_PRESENT',freshCompilerReceipt:'VERIFY_SEPARATELY',actualGameplay:'NOT_ATTESTED',caveats:['Receipt parsing does not attest trace authenticity','getTimer has millisecond resolution','pump timings and frame intervals do not measure full game CPU or GC','P50/P95/P99 acceptance needs paired baseline runs and the handoff thresholds']};
}
if(require.main===module){
 const input=process.argv[2],output=process.argv[3];
 if(!input)throw Error('Usage: node tools/navigation-contract/parse-native-trace.js flashlog.txt [output.json]');
 const result=parse(fs.readFileSync(input,'utf8'),path.resolve(input));
 const rendered=JSON.stringify(result,null,2)+'\n';if(output)fs.writeFileSync(output,rendered);else process.stdout.write(rendered);
}
module.exports={parse};
