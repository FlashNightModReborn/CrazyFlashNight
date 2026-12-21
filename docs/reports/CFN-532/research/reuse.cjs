'use strict';
// E5: execute frozen production bodies through the existing real-rig Node
// fixture. No consumer is patched, no new skill entry is fabricated.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const BASELINE='7dec25f1acabc77ae7a2dad04075d83f9700a5bf';
const EXPECTED_INPUTS={
  "tools/cfn-107/test-aim-rig-integration.js": "350c4a989735b7672e263703a7d809d323a21479dd8cad476666e14fcc1a121e",
  "tools/cfn-107/rig-tests.js": "52c67a3ad497922b9455e5c50e78d74dab526b7d72a01d87481acbc39b202525",
  "tools/cfn-107/persistent-tests.js": "b7d14af98884dfd1bbba1038b50d9091fa63eded83381ebc1efe77230a22aa8b",
  "scripts/类定义/org/flashNight/arki/unit/Action/Shoot/TacticalAimController.as": "c4bc42140f9dc8500e6533849aa21310d36274ae28ccd3e6f973b2d0cbeb8182",
  "scripts/类定义/org/flashNight/arki/unit/Action/Shoot/GunPoseMath.as": "a774c5ab33cfa85af1f92b202bcc520d8fb52d961f2ab32f9671c987477d86ed",
  "scripts/类定义/org/flashNight/arki/unit/Action/Shoot/PersistentGunRig.as": "a66d99fcbca7d41edf06c25781ef3ce75ba770281c9e5586fed4ce4102e1b8fd",
  "scripts/类定义/org/flashNight/arki/unit/Action/Shoot/CowboyLongGunRig.as": "0e87033f2238900bd13ab29b29eefaee390b0477384e8d1d4d2c8b0866459921"
};
const SOURCE='scripts/类定义/org/flashNight/arki/unit/Action/Shoot/';

function run(gameRoot){
  gameRoot=path.resolve(gameRoot);
  const previous=process.cwd();
  process.chdir(gameRoot);
  try{
    for(const [file,expected] of Object.entries(EXPECTED_INPUTS)){
      const digest=crypto.createHash('sha256').update(fs.readFileSync(path.join(gameRoot,file))).digest('hex');
      assert.equal(digest,expected,'frozen E5 source changed: '+file);
    }
    const fixture=require(path.join(gameRoot,'tools/cfn-107/test-aim-rig-integration.js'));
    const results=[];
    let assertions=0;
    function check(value,message){assertions++;assert.ok(value,message);}
    function exact(actual,expected,message){assertions++;assert.deepEqual(actual,expected,message);}
    function point(p){return p ? {x:p.worldX,y:p.worldY,z:p.worldZ,source:p.source} : null;}
    function test(id,kind,mirror,body){
      const before=assertions;
      try{results.push({id,family:'E5',actor:kind,mirror,status:'PASS',assertions:0,evidence:body()});}
      catch(error){results.push({id,family:'E5',actor:kind,mirror,status:'FAIL',assertions:0,error:error.message});}
      results.at(-1).assertions=assertions-before;
    }
    for(const kind of ['hero','cowboy'])for(const mirror of [false,true]){
      const suffix=kind+'-'+(mirror?'left':'right');
      test('E5-rifle-authority-'+suffix,kind,mirror,()=>{
        const e=fixture.equippedRifle(kind,mirror);
        const {u,c,m,pose,aim,dir,world}=e;
        const input={x:400*dir,y:60,turn:0,trigger:1,secondary:0};
        let polls=0,hoverQueries=0;
        c.ServerManager.instance.sampleWorldAim=(owner,w,out)=>{
          polls++;Object.assign(out,input);return true;
        };
        c._root.Ymin=-500;c._root.Ymax=600;
        u.动作A=false;u.动作B=false;
        c.TargetCacheManager.getCachedEnemy=()=>{hoverQueries++;return [];};
        const beforePose=hoverQueries;
        pose();
        exact(hoverQueries,beforePose,'pose-only must not query manual target depth');
        const ground=point(aim.manualShotPoint(u,m,'长枪'));
        exact(ground,{x:input.x,y:input.y,z:input.y,source:'mouse-ground'},'empty ground preserves raw XY and ground Z');
        const hover={_name:'hover',_x:dir*410,_y:50,Z轴坐标:220,hp:100,
          aabbCollider:{left:Math.min(dir*380,dir*420),right:Math.max(dir*380,dir*420),top:40,bottom:80}};
        world.hover=hover;
        c.TargetCacheManager.getCachedEnemy=()=>{hoverQueries++;return [hover];};
        const oldLock=u.攻击目标;
        const beforeBorrowPose=hoverQueries;
        pose();
        exact(hoverQueries,beforeBorrowPose,'preparing borrowed-depth shot still does not query targets');
        const borrowed=point(aim.manualShotPoint(u,m,'长枪'));
        exact(borrowed,{x:input.x,y:input.y,z:220,source:'mouse-target'},'borrow only target Z, never snap raw XY');
        exact(u.攻击目标,oldLock,'manual hover does not replace active selected target');
        exact(u.__tacticalAimSession.hoverName,'hover','depth provider recorded independently');
        u.自瞄中=c.scopeLive=true;
        aim.begin(u);pose();
        const activeManual=point(aim.manualShotPoint(u,m,'长枪'));
        exact(activeManual,borrowed,'active scope cannot steal pressed manual intent');
        exact(u.攻击目标,oldLock,'scope lock survives manual override without rewriting');
        input.trigger=0;pose();
        const released=point(u.__tacticalAimSession.point);
        exact(released.source,'scope-auto','released mouse returns to the still-valid scope intent');
        exact(aim.manualShotPoint(u,m,'长枪'),null,'manual gate cannot consume the scope point');
        input.trigger=1;u.动作A=true;pose();
        const keyboard=point(u.__tacticalAimSession.point);
        exact(keyboard.source,'scope-auto','existing same-lane keyboard priority remains');
        exact(aim.manualShotPoint(u,m,'长枪'),null,'mouse cannot bypass keyboard lane priority');
        u.动作A=false;pose();
        check(aim.manualShotPoint(u,m,'长枪')!==null,'fresh mouse intent recovers');
        c._root.暂停=true;
        exact(aim.manualShotPoint(u,m,'长枪'),null,'paused session cannot project stale manual point');
        return {ground,borrowed,activeManual,released,keyboard,polls,hoverQueries,
          unchangedSelectedTarget:oldLock,frameTiming:'NOT_RUN',settlement:'NOT_RUN'};
      });
      test('E5-rifle-behind-muzzle-'+suffix,kind,mirror,()=>{
        const e=fixture.equippedRifle(kind,mirror),{u,c,m,pose,aim,xy,tip,dir,skin}=e;
        const initial=xy(tip);
        const input={x:20*dir,y:initial.y,turn:0,trigger:1,secondary:0};
        u.动作A=false;u.动作B=false;
        c.ServerManager.instance.sampleWorldAim=(owner,w,out)=>{Object.assign(out,input);return true;};
        pose();
        const mouth=xy(tip),axisEnd=xy(skin,tip._x+256,tip._y);
        const ax=axisEnd.x-mouth.x,ay=axisEnd.y-mouth.y;
        const margin=((input.x-mouth.x)*ax+(input.y-mouth.y)*ay)/Math.hypot(ax,ay);
        const manual=aim.manualShotPoint(u,m,'长枪');
        check(input.x*dir>0,'counterexample is in actor front');
        check(margin<0,'counterexample is behind the actual prepared bore');
        exact(manual,null,'existing manual post-muzzle gate rejects');
        exact(u.__tacticalAimSession.lastReason,'manual-behind-muzzle','specific existing gate, not a general pose failure');
        return {input,mouth,axisEnd,margin,manual,reason:u.__tacticalAimSession.lastReason,
          rayTrace:'NOT_RUN',actualDamage:'NOT_RUN'};
      });
    }
    for(const cowboy of [false,true])for(const mode of ['手枪','手枪2','双枪'])for(const mirror of [false,true]){
      const kind=cowboy?'cowboy':'hero';
      test('E5-pistol-guard-'+kind+'-'+mode+'-'+(mirror?'left':'right'),kind,mirror,()=>{
        const e=fixture.pistolFixture(mode,cowboy,mirror),{u,m,input,pose,aim,xy}=e;
        const main=mode==='双枪'?'手枪':mode;
        input.trigger=1;input.secondary=0;pose();
        const first=point(aim.manualShotPoint(u,m,main));
        check(first!==null,'legal primary manual slot admitted');
        exact(aim.manualShotPoint(u,m,'长枪'),null,'long-gun slot cannot borrow pistol intent');
        let offhand=null,origins=null;
        if(mode==='双枪'){
          exact(aim.manualShotPoint(u,m,'手枪2'),null,'non-shared-trigger offhand requires secondary input');
          input.secondary=1;pose();
          const primary=point(aim.manualShotPoint(u,m,'手枪'));
          offhand=point(aim.manualShotPoint(u,m,'手枪2'));
          check(primary!==null && offhand!==null,'two independent input lanes admit their own shots');
          exact([primary.x,primary.y],[offhand.x,offhand.y],'two hands keep the same raw pointer');
          origins=[xy(m.枪.枪.装扮.枪口位置),xy(m.枪2.枪.装扮.枪口位置)];
          check(Math.hypot(origins[0].x-origins[1].x,origins[0].y-origins[1].y)>0.01,'offhand uses independent muzzle geometry');
        }else{
          exact(aim.manualShotPoint(u,m,mode==='手枪'?'手枪2':'手枪'),null,'single-pistol slot cannot leak to the other slot');
        }
        u.__手枪搓招方向守卫={};pose();
        exact(aim.manualShotPoint(u,m,main),null,'combo direction ownership suspends manual projection');
        delete u.__手枪搓招方向守卫;pose();
        check(aim.manualShotPoint(u,m,main)!==null,'removing combo guard allows a fresh manual solve');
        u.__手枪搓招输入={};pose();
        exact(aim.manualShotPoint(u,m,main),null,'combo input ownership also suspends manual projection');
        delete u.__手枪搓招输入;pose();
        check(aim.manualShotPoint(u,m,main)!==null,'new sample recovers after combo input ends');
        m.换弹标签=true;
        exact(aim.manualShotPoint(u,m,main),null,'reload invalidates manual intent');
        return {mode,first,offhand,origins,
          fixtureTriggerPolicy:'independent-lanes; cowboy shared-trigger flag is not supplied by this fixture',
          multistrikeSupport:'NOT_INFERRED_FROM_FIXTURE',actualSkill:'NOT_RUN',actualSettlement:'NOT_RUN'};
      });
    }
    const transactionPath=path.join(gameRoot,'docs/reports/CFN-532/evidence/transactions.json');
    let delegated={status:'NOT_RUN',reason:'delegated transaction evidence not present'};
    if(fs.existsSync(transactionPath)){
      const tx=JSON.parse(fs.readFileSync(transactionPath,'utf8'));
      const row=tx.cases.find(x=>x.id==='T11-multistrike-actual-single-mode-gate');
      if(row)delegated={status:row.status,source:'evidence/transactions.json#T11-multistrike-actual-single-mode-gate',
        gate:row.evidence.actualSourceGate,
        caveat:'This reuses the separate source-body result; the skill is not executed here. Other equipment/learning/ownership gates remain required.'};
    }
    const inputs=['tools/cfn-107/test-aim-rig-integration.js','tools/cfn-107/rig-tests.js','tools/cfn-107/persistent-tests.js',
      SOURCE+'TacticalAimController.as',SOURCE+'GunPoseMath.as',SOURCE+'PersistentGunRig.as',SOURCE+'CowboyLongGunRig.as'];
    const hashes=Object.fromEntries(inputs.map(file=>[file,crypto.createHash('sha256').update(fs.readFileSync(path.join(gameRoot,file))).digest('hex')]));
    return {schema:'cfn532.reuse.v1',frozenCommit:BASELINE,seed:'deterministic-fixtures-no-RNG',
      evidenceLevel:'real production method bodies executed in Node through existing source fixture',
      methods:['PersistentGunRig.prepare via installed man.prepareStandardShotPose','CowboyLongGunRig installed man.prepareStandardShotPose',
        'TacticalAimController.begin/end/sampleAngle/samplePoint/eligible/hover/manualShotPoint',
        'GunPoseMath.planLongAim/planHandAim via actual rigs; TacticalAimController.handPlan'],
      ports:['JavaScript MovieClip matrix adapter, not AVM1','synthetic Host pointer/trigger sample',
        'synthetic TargetCache candidate list and AABB','fixture scope BuffManager and frame clock','no game fire/settlement'],
      notRun:['actual multistrike execution','actual damage/consumption/cadence','real authored character rendering',
        'native MovieClip transforms','AVM1 frame time','cowboy shared-trigger routing'],
      hashes,baselineBinding:'critical source SHA-256 verified; transitive fixture/assets also require parent freeze manifest',cases:results,multistrikeDelegated:delegated,
      summary:{cases:results.length,passed:results.filter(x=>x.status==='PASS').length,failed:results.filter(x=>x.status==='FAIL').length,assertions},
      findings:[
        'Active scope and pressed manual input preserve existing priority; manual hover borrows Z without moving XY or changing selected target.',
        'Manual shooting already rejects points in actor front but behind the prepared muzzle.',
        'Pistol fixtures admit both manual lanes, but the actual multi-strike entry excludes dual-gun mode.',
        'Do not hoist an unconditional selected-target solver into manual/combo consumers; share only explicitly contracted scalar geometry.',
        'Pistol fixture does not exercise cowboy shared-trigger routing; that branch remains NOT_RUN here.'
      ]};
  }finally{process.chdir(previous);}
}
if(require.main===module){
  const args=process.argv.slice(2),options={};
  for(let i=0;i<args.length;i+=2){
    if(!['--game-root','--out'].includes(args[i])||!args[i+1])throw new Error('usage: node reuse.cjs --game-root <frozen game> --out <json>');
    options[args[i]]=path.resolve(args[i+1]);
  }
  if(!options['--game-root']||!options['--out'])throw new Error('both --game-root and --out are required');
  const result=run(options['--game-root']);
  fs.mkdirSync(path.dirname(options['--out']),{recursive:true});
  fs.writeFileSync(options['--out'],JSON.stringify(result,null,2)+'\n');
  console.log(JSON.stringify({schema:result.schema,summary:result.summary,multistrikeDelegated:result.multistrikeDelegated}));
  if(result.summary.failed)process.exitCode=1;
}
module.exports={run};
