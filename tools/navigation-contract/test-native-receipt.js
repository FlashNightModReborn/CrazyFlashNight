// Parser controls use invented traces. They are never native execution evidence.
const assert=require('node:assert/strict'),{parse}=require('./parse-native-trace');
const rows=['open','zigzag'].flatMap(map=>[1,4,12,24,48].map(n=>{
 const row={case:map+'_'+n,requests:n,result:'PASS',frames:2,pump_frames:1,interval_samples:1,work_total:1,work_peak:1,hit_total:1,hit_peak:1,expanded_total:0,expanded_peak:0,point_alloc_total:2,point_alloc_peak:2,path_array_total:1,path_array_peak:1,grid_builds:0,peak_queue:n,max_wait_frames:0,ready:n,terminal_failures:0,timeout:0,budget_failures:0,clock_failures:0};
 for(const p of ['pump','interval'])for(const q of ['p50','p95','p99','max'])row[p+'_ms_'+q]=1;
 return 'NAV516_PERF '+Object.entries(row).map(([k,v])=>k+'='+v).join(' ');
}));
const trace=['FocusedTestRunId navigation-contract Start: invented-test-only','SceneNavigationTest Tests Passed: 25','SceneNavigationTest Tests Failed: 0','GroundNavigationTest Tests Passed: 1','GroundNavigationTest Tests Failed: 0','NAV516_REBIND_RESULT Passed: 2 Failed: 0',...rows,'NavigationFrameBench Cases: 10','NavigationFrameBench Failed: 0','FocusedTestRunId navigation-contract Complete: invented-test-only'].join('\n');
assert.equal(parse(trace,'INVENTED_NOT_NATIVE').cases.length,10);
assert.equal(parse(trace.replaceAll('\n','\r\n'),'INVENTED_NOT_NATIVE').runId,'invented-test-only');
const invalid=[
 ['new incomplete run',trace+'\nFocusedTestRunId navigation-contract Start: newer'],
 ['mismatched completion',trace.replace('Complete: invented-test-only','Complete: another-run')],
 ['failed suite',trace.replace('GroundNavigationTest Tests Failed: 0','GroundNavigationTest Tests Failed: 1')],
 ['missing rebind',trace.replace('NAV516_REBIND_RESULT Passed: 2 Failed: 0','')],
 ['duplicate case',trace.replace('case=zigzag_48','case=open_48')],
 ['declared success with timeout',trace.replace('timeout=0','timeout=1')],
 ['missing work evidence',trace.replace('work_peak=1','')],
 ['duplicate success receipt',trace.replace('NavigationFrameBench Failed: 0','NavigationFrameBench Failed: 0\nNavigationFrameBench Failed: 0')],
 ['contradictory count',trace.replace('ready=1','ready=0')],
 ['nonfinite timing',trace.replace('pump_ms_p95=1','pump_ms_p95=NaN')]
];
for(const [name,text]of invalid)assert.throws(()=>parse(text,'INVENTED_NOT_NATIVE'),undefined,name);
console.log(JSON.stringify({schema:'cfn516-native-receipt-parser-controls-v1',positive:2,negative:invalid.map(x=>x[0]),status:'PASS',native:'NOT_RUN'}));
