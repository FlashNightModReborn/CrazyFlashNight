'use strict';
// Reversible local fault injection. Never runs during packing or publication.
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process'), {createHash}=require('node:crypto');
const root=__dirname, payload=path.resolve(root,'../../flashswf/_swf2es');
function run(file,args=[]) {return spawnSync(process.execPath,[file,...args],{cwd:root,encoding:'utf8',timeout:60000});}
function good(result) {assert.equal(result.status,0,result.stderr||result.stdout);}
function hashes() {return Object.fromEntries(fs.readdirSync(payload).sort().map(name=>[name,createHash('sha256').update(fs.readFileSync(path.join(payload,name))).digest('hex')]));}
const results=[];
function replace(file,edit,action) {const original=fs.readFileSync(file);try{fs.writeFileSync(file,edit(original));action();}finally{fs.writeFileSync(file,original);}}
good(run('verify.mjs'));const initial=hashes();
replace(path.join(root,'node_modules/@swf2es/format/package.json'),bytes=>{
    const p=JSON.parse(bytes);p.version='0.0.0';return JSON.stringify(p);
},()=>{
    const result=run('build.mjs');assert.notEqual(result.status,0);assert.match(result.stderr,/mixed swf2es closure/);
    assert.deepEqual(hashes(),initial);results.push({name:'mixed-installed-release',status:'PASS',observation:'rejected before payload mutation'});
});
const mixer=path.join(root,'node_modules/@swf2es/player/dist/media/sounds.js'), unavailable=mixer+'.cfn526-negative';
assert(!fs.existsSync(unavailable));
fs.renameSync(mixer,unavailable);
try {const result=run('build.mjs');assert.notEqual(result.status,0);assert.deepEqual(hashes(),initial);results.push({name:'private-mixer-missing',status:'PASS',observation:'build refused'});}
finally {fs.renameSync(unavailable,mixer);}
replace(path.join(root,'runtime-manifest.json'),bytes=>{
    const manifest=JSON.parse(bytes);manifest.assets[0].sha256='0'.repeat(64);return JSON.stringify(manifest);
},()=>{assert.notEqual(run('verify.mjs').status,0);results.push({name:'payload-hash-mismatch',status:'PASS',observation:'read-only verifier refused'});});
replace(path.resolve(root,'../../launcher/web/modules/cutscene-test.js'),bytes=>Buffer.from(bytes.toString().replace('"movie_avp_1_14": 210','"movie_avp_1_14": 211')),
    ()=>{assert.notEqual(run('verify.mjs').status,0);results.push({name:'preview-catalog-drift',status:'PASS',observation:'read-only verifier refused'});});
const manifestFile=path.join(root,'runtime-manifest.json'), savedManifest=fs.readFileSync(manifestFile);
try {
    replace(path.join(root,'package-lock.json'),bytes=>{
        const lock=JSON.parse(bytes);for(const [name,pkg] of Object.entries(lock.packages))if(name.startsWith('node_modules/@swf2es/'))delete pkg.license;
        return JSON.stringify(lock,null,2)+'\n';
    },()=>{
        good(run('verify.mjs',['--write']));good(run('verify.mjs'));
        assert(JSON.parse(fs.readFileSync(manifestFile)).dependencies.every(dep=>dep.license===null));
        results.push({name:'legacy-lock-missing-license',status:'PASS',observation:'explicit null survives JSON round trip; payload hashes remain checked'});
    });
} finally {fs.writeFileSync(manifestFile,savedManifest);}
good(run('build.mjs'));good(run('verify.mjs'));assert.deepEqual(hashes(),initial);
good(run('build.mjs'));good(run('verify.mjs'));assert.deepEqual(hashes(),initial);
results.push({name:'two-rebuilds-identical',status:'PASS',hashes:initial});
console.log(JSON.stringify({suite:'stage-motion-build-closure',results},null,2));
