// Opt-in build experiment. Writes only to the explicit output directory; the
// production JIT bundle/CSP remain unchanged. Only the admitted CF7 films enter.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { strict as assert } from 'node:assert';
import { build } from 'esbuild';
import { readCatalog } from './catalog.mjs';
const here=fileURLToPath(new URL('.',import.meta.url)), repo=path.resolve(here,'../..');
const outArg=process.argv.indexOf('--out');
assert(outArg>0 && process.argv[outArg+1],'usage: node qualify-aot.mjs --out <isolated directory>');
const out=path.resolve(process.argv[outArg+1]);
assert(out!==repo && !out.startsWith(repo+path.sep),'AOT experiment output must be outside the repository');
const version=JSON.parse(fs.readFileSync(path.join(here,'node_modules/@swf2es/player/package.json'),'utf8')).version;
const qualification=path.resolve(here,'../swf2es-consumer-qualification');
for(const name of ['cli','player-hosts','player','codegen','format'])
    assert.equal(JSON.parse(fs.readFileSync(path.join(qualification,'node_modules/@swf2es',name,'package.json'),'utf8')).version,version,'mixed AOT toolchain: '+name);
const lockHash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const require=createRequire(new URL('../swf2es-consumer-qualification/package.json',import.meta.url));
const cli=path.join(path.dirname(require.resolve('@swf2es/cli')),'main.js');
const host=require.resolve('@swf2es/player-hosts/precompiled');
const rows=readCatalog(), records=[], started=performance.now();
fs.mkdirSync(out,{recursive:true});
for(let i=0;i<rows.length;i++) {
    const row=rows[i], movie=path.join(repo,'flashswf/movies',row.key+'.swf');
    assert.equal(createHash('sha256').update(fs.readFileSync(movie)).digest('hex'),row.sha256,'admitted asset identity');
    const dir=path.join(out,'aot',String(i)), start=performance.now();
    const args=[cli,movie,'-o',dir,'--quiet'];
    if(row.key==='前线基地过场动画_AS3')args.push('--emit-libraries');
    const result=spawnSync(process.execPath,args,{encoding:'utf8',timeout:120000});
    assert.equal(result.status,0,result.stderr || String(result.error || 'AOT failed'));
    const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json'),'utf8'));
    const files=fs.readdirSync(dir).sort().map(file=>{
        const bytes=fs.readFileSync(path.join(dir,file));
        return {file,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
    });
    records.push({...row,compileMs:performance.now()-start,compiler:manifest.compiler,files});
}
const cacheImport="import {precompiledModules} from '"+host.replace(/\\/g,'/')+"';\n";
// Each admitted movie has its own closed manifest, including the AS3 libraries.
// Avoid fetching unrelated manifests on a cold start to make the comparison fair.
const caches=rows.map((row,i)=>'['+JSON.stringify(row.key)+",precompiledModules('https://cfn-assets.local/_swf2es/aot/"+i+"/manifest.json',{importModules:true})]");
const original=fs.readFileSync(path.join(here,'runner.js'),'utf8');
assert.equal((original.match(/\.\.\.options,url:movieUrl\(/g)||[]).length,3,'runner option injection drift');
const source=cacheImport+'const aotCaches=new Map(['+caches.join(',')+']);\n'+original
    .replaceAll('...options,url:movieUrl(glitch)','...options,moduleCache:aotCaches.get(glitch),url:movieUrl(glitch)')
    .replaceAll('...options,url:movieUrl(movie)','...options,moduleCache:aotCaches.get(movie),url:movieUrl(movie)');
await build({stdin:{contents:source,resolveDir:here,sourcefile:'runner-aot-experiment.js'},
    outfile:path.join(out,'runner.js'),bundle:true,format:'iife',platform:'browser',target:'es2022',minify:true,legalComments:'eof'});
fs.copyFileSync(path.join(here,'node_modules/@swf2es/codegen/dist/codegen.wasm'),path.join(out,'codegen.wasm'));
const html=fs.readFileSync(path.join(here,'runner.html'),'utf8').replace("'unsafe-eval' blob:","'wasm-unsafe-eval'");
assert(!html.includes("'unsafe-eval'"),'strict CSP');
fs.writeFileSync(path.join(out,'runner.html'),html);
const report={schema:1,status:'BUILT_NOT_EXECUTED',source:path.relative(repo,here),
    playerVersion:version,toolchain:{version,stageLockSha256:lockHash(path.join(here,'package-lock.json')),
        qualificationLockSha256:lockHash(path.join(qualification,'package-lock.json'))},
    javascriptEval:false,wasmCompilation:true,totalBuildMs:performance.now()-started,records};
fs.writeFileSync(path.join(out,'build-report.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({output:out,films:records.length,buildMs:report.totalBuildMs,generatedBytes:records.flatMap(r=>r.files).reduce((n,f)=>n+f.bytes,0)}));
