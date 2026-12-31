'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const path=require('node:path'),os=require('node:os'),fs=require('node:fs'),crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {verify,scenarios}=require('./prepare-acceptance-saves');

test('the old fixed slots cannot be provisioned',()=>{
  const child=spawnSync(process.execPath,[path.join(__dirname,'prepare-acceptance-saves.js'),'--prepare'],{encoding:'utf8'});
  assert.equal(child.status,1);assert.match(child.stderr,/已停用 --prepare/);
});
test('only the five historical seeds are checked without consulting a live slot',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'issue152-frozen-'));
  t.after(()=>{
    assert.equal(path.dirname(path.resolve(root)),path.resolve(os.tmpdir()));
    assert(path.basename(root).startsWith('issue152-frozen-'));fs.rmSync(root,{recursive:true});
  });
  fs.mkdirSync(path.join(root,'seeds'));
  const write=(file,data)=>{
    const bytes=Buffer.from(JSON.stringify(data));
    fs.writeFileSync(file,bytes);
    return crypto.createHash('sha256').update(bytes).digest('hex').toUpperCase();
  };
  const file=ref=>path.join(root,'seeds',ref.slot+'.json');
  const slots=scenarios.map(ref=>{
    const role=Array(14).fill(0);role[0]=ref.name;role[2]=500000;role[9]=1000;
    const data={version:'3.0',lastSaved:'2026-10-21 00:00:00',0:role,1:Array(28).fill(0),3:ref.main,
      4:[[],0],5:[['解密',5,false,'',true]],7:Array(5).fill(0),inventory:{背包:{}},
      collection:{材料:{},情报:{黑龙令:4}},infrastructure:{摩托车:ref.motorcycle,自行车:0,越野车:0},
      tasks:{tasks_finished:{21:1,28:Number(ref.main>=29),68:Number(ref.main>=69)},
        task_chains_progress:{主线:ref.main},tasks_to_do:[]},
      pets:{宠物信息:Array(5).fill([]),宠物领养限制:2},shop:{商城购物车:[],商城已购买物品:[]},ext:{}};
    return {...ref,sha256:write(file(ref),data)};
  });
  const manifest={schema:'issue152-human-acceptance.v1',candidate:'tmp/runtime-candidates/v2/c-issue152-20261021',slots};
  write(path.join(root,'manifest.json'),manifest);
  const result=verify(root);
  assert.equal(result.currentSlotsInspected,false);assert.equal(result.slots.length,5);
  assert.deepEqual(fs.readdirSync(root).sort(),['manifest.json','seeds']);
  const data=JSON.parse(fs.readFileSync(file(slots[0]),'utf8'));
  slots[0].sha256=write(file(slots[0]),{...data,_store:{}});
  assert.throws(()=>verify(root),/冻结种子变动/);
  write(path.join(root,'manifest.json'),manifest);
  assert.throws(()=>verify(root),/绑定存档/);
  slots[0].sha256=write(file(slots[0]),{...data,3:99});
  write(path.join(root,'manifest.json'),manifest);
  assert.throws(()=>verify(root),/99/);
});
