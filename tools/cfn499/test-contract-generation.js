'use strict';
// Execute the existing generator in a disposable tree; never edit the candidate outputs.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const cp=require('node:child_process'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'cfn499-contract-'));
const contract='launcher/contracts/settings-authority.v2.json';
const outputs=['launcher/src/Save/SettingsCanonical.Schema.cs',
    'scripts/类定义/org/flashNight/neur/Server/SettingsCanonicalSchema.as'];
const results=[];
function run(...args){return cp.spawnSync(process.execPath,[path.join(temp,'tools/generate-settings-authority-schema.js'),...args],{encoding:'utf8'});}
function write(value){fs.writeFileSync(path.join(temp,contract),JSON.stringify(value,null,2));}
try{
    for(const file of ['tools/generate-settings-authority-schema.js',contract,...outputs]){
        const target=path.join(temp,file);fs.mkdirSync(path.dirname(target),{recursive:true});
        fs.copyFileSync(path.join(root,file),target);
    }
    assert.equal(run('--check').status,0);results.push('actual_generated_outputs_match_current_contract');
    const original=JSON.parse(fs.readFileSync(path.join(temp,contract),'utf8'));
    const before=outputs.map(file=>fs.readFileSync(path.join(temp,file)));
    write(Object.fromEntries(Object.entries(original).reverse()));
    assert.equal(run().status,0);
    const norm=b=>Buffer.from(b.toString('utf8').replace(/\r\n/g,'\n'));
    outputs.forEach((file,i)=>assert(norm(fs.readFileSync(path.join(temp,file))).equals(norm(before[i]))));
    results.push('JSON_object_order_and_formatting_do_not_change_identity');
    const reordered=JSON.parse(JSON.stringify(original));
    [reordered.keys[0],reordered.keys[1]]=[reordered.keys[1],reordered.keys[0]];
    write(reordered);assert.notEqual(run('--check').status,0);assert.equal(run().status,0);
    const after=fs.readFileSync(path.join(temp,outputs[0]),'utf8');
    const fingerprint=text=>text.match(/ContractFingerprint = "([a-f0-9]{64})"/)[1];
    assert.notEqual(fingerprint(after),fingerprint(before[0].toString()));
    assert.equal(after.match(/CanonicalSchema = (\d+)/)[1],before[0].toString().match(/CanonicalSchema = (\d+)/)[1]);
    results.push('same_version_key_order_drift_invalidates_fingerprint_and_check');
    const missing={...original};delete missing.digestSchema;write(missing);
    assert.notEqual(run().status,0);results.push('missing_existing_digest_contract_fails_closed');
    console.log(JSON.stringify({passed:results.length,failed:0,results},null,2));
}finally{fs.rmSync(temp,{recursive:true,force:true});}
