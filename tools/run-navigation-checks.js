// Focused offline regression entry; native compilation and gameplay are separate gates.
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const args=process.argv.slice(2),options={};
for(let i=0;i<args.length;i++){if(!['--repo','--baseline','--output'].includes(args[i])||i+1===args.length)throw Error('Usage: node tools/run-navigation-checks.js [--repo dir] [--baseline ref] [--output dir]');options[args[i].slice(2)]=args[++i];}
const repo=path.resolve(options.repo||path.join(__dirname,'..'));
const output=path.resolve(options.output||path.join(repo,'tmp/navigation-contract-results'));
const baseline=options.baseline||'7dec25f1acabc77ae7a2dad04075d83f9700a5bf';fs.mkdirSync(output,{recursive:true});
const cases=[['budget',['tools/test-navigation-budget.js','--repo',repo,'--baseline',baseline,'--output',path.join(output,'budget.json')]],['ground',['tools/test-ground-navigation.js','--repo',repo,'--baseline',baseline,'--output',path.join(output,'ground.json')]],['chain',['tools/navigation-contract/test-chain.js',repo]],['authoring-controls',['tools/navigation-contract/test-authoring.js','--repo',repo,'--output',path.join(output,'authoring-controls')]],['existing-frame-pause',['tools/test-game-frame-pause.js']],['native-input',['tools/navigation-contract/prepare-native.js',repo]],['native-receipt-controls',['tools/navigation-contract/test-native-receipt.js']]];
const results=[];
for(const [name,argv] of cases){const r=cp.spawnSync(process.execPath,argv,{cwd:repo,encoding:'utf8',maxBuffer:16*1024*1024});fs.writeFileSync(path.join(output,name+'.log'),r.stdout||'');fs.writeFileSync(path.join(output,name+'.stderr'),r.stderr||'');if(name==='chain'&&r.status===0)fs.writeFileSync(path.join(output,'chain.json'),r.stdout);results.push({name,status:r.status===0?'PASS':'FAIL',exitCode:r.status,error:r.error?String(r.error):null});if(r.status!==0){process.stderr.write(r.stderr||String(r.error||''));break;}}
const summary={schema:'cfn516-offline-gate-v1',baseline,layer:'NODE_SOURCE_BODY_MODEL_AND_STATIC_INPUTS',results,native:{CS6:'NOT_RUN',FP20:'NOT_RUN',gameplay:'NOT_RUN',AVM1_frame_time:'NOT_RUN',GC:'NOT_RUN'}};
fs.writeFileSync(path.join(output,'summary.json'),JSON.stringify(summary,null,2)+'\n');console.log(JSON.stringify(summary));if(results.length!==cases.length||results.some(r=>r.status!=='PASS'))process.exitCode=1;
