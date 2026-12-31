'use strict';
// Production TS repair chain, using Node's built-in type erasure and temporary .mjs copies.
// No model implementation of classification, scan, plan or apply is used here.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process');
const crypto=require('node:crypto'),assert=require('node:assert/strict');
const {stripTypeScriptTypes}=require('node:module');
const {pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'../..'),base='9ea2a04af6b508eedc337e793954f28b1d137cc8';
const sourceDir='tools/cf7-save-repair/src',names=['repair','scan','layering','matcher','dict-loader'];
const dict={schemaVersion:1,generated:{at:'2026-12-19T00:00:00Z'},items:['黑色功夫装'],mods:[],enemies:[],hairstyles:[],skills:[],taskChains:[],stages:[]};
const results=[],sources=[];
function fixture(){return {version:'3.0',lastSaved:'2026-12-19 00:00:00',
    0:['fixture','男',1000,40,40000000,175,123,'无',40000,0,[],0,[],''],
    inventory:{装备栏:{上装装备:{name:'黑色功夫装',value:{mods:[],level:1}}},背包:{}},
    others:{击杀统计:{byType:{}},物品来源缓存:{discoveredEnemies:[]}},collection:{材料:{},情报:{}}};}
function check(name,fn){try{fn();}catch(error){error.message=name+': '+error.message;throw error;}results.push({name,status:'passed'});}
async function main(){
    const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'cfn488-repair-'));
    async function load(kind){
        const dir=path.join(temporary,kind);fs.mkdirSync(dir);
        for(const name of kind==='baseline'?[...names,'timestamp']:names){
            const relative=sourceDir+'/'+name+'.ts';
            const bytes=kind==='baseline'?cp.execFileSync('git',['show',base+':'+relative],{cwd:root}):fs.readFileSync(path.join(root,relative));
            if(kind==='candidate') sources.push({path:relative,sha256:crypto.createHash('sha256').update(bytes).digest('hex')});
            const js=stripTypeScriptTypes(bytes.toString('utf8'),{mode:'strip'}).replace(/(from\s+['"]\.\/[^'"]+)\.js(['"])/g,'$1.mjs$2');
            fs.writeFileSync(path.join(dir,name+'.mjs'),js);
        }
        return import(pathToFileURL(path.join(dir,'repair.mjs')).href);
    }
    try{
        const legacy=await load('baseline'),candidate=await load('candidate');
        let negative;
        check('frozen_repair_gender_splices_and_moves_xp',()=>{
            const data=fixture();data[0][1]='�';const before=data[0][4];
            const plan=legacy.planRepair(data,dict);assert.equal(plan.decisions[0].action.kind,'drop_value');
            legacy.applyRepair(data,plan);assert.equal(data[0].length,13);assert.equal(data[0][4],175);
            negative={inputXp:before,afterRepairXpColumn:data[0][4],afterRepairLevelColumn:data[0][3],length:data[0].length};
        });
        for(let i=0;i<14;i++)check('fixed_character_slot_'+i,()=>{
            const data=fixture();data[0][i]='4�0';const before=JSON.stringify(data[0]);
            const plan=candidate.planRepair(data,dict);assert.equal(plan.manualRequired,1);
            assert.equal(plan.decisions[0].action.kind,'manual_required');
            const result=candidate.applyRepair(data,plan);assert.equal(result.applied,0);assert.equal(result.skippedManual,1);
            assert.equal(data.lastSaved,'2026-12-19 00:00:00');assert.equal(JSON.stringify(data[0]),before);assert.equal(data[0].length,14);
        });
        check('nested_keys_and_equipment_still_repair_without_growth_change',()=>{
            const data=fixture();data[0][10]=[['上�','上�',87]];data.inventory.装备栏.上装装备.name='黑色�夫装';
            data.others.物品来源缓存.discoveredEnemies=['unbroken','broken�'];
            const plan=candidate.planRepair(data,dict);assert.equal(plan.manualRequired,0);candidate.applyRepair(data,plan);
            assert.deepEqual([data[0][3],data[0][4],data[0][6],data[0][8]],[40,40000000,123,40000]);
            assert.equal(data[0].length,14);assert.deepEqual(data[0][10],[['','',87]]);
            assert.equal(data.lastSaved,'2026-12-19 00:00:00');
            assert.equal(data.inventory.装备栏.上装装备.name,'黑色功夫装');
            assert.deepEqual(data.others.物品来源缓存.discoveredEnemies,['unbroken']);
        });
        const evidence={schema:'cfn488.repair-conservation.v1',baseline:base,passed:results.length,failed:0,
            boundary:'Executed production TypeScript scan/plan/apply with built-in type erasure. C# mirror tests are tracked but require .NET native runner.',negativeControl:negative,sources,results};
        const idx=process.argv.indexOf('--json');if(idx>=0)fs.writeFileSync(path.resolve(process.argv[idx+1]),JSON.stringify(evidence,null,2)+'\n');
        process.stdout.write(JSON.stringify(evidence,null,2)+'\n');
    }finally{fs.rmSync(temporary,{recursive:true,force:true});}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
