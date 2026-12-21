#!/usr/bin/env node
'use strict';
// CFN-532 E2: source-method execution of births and half-pierce accounting.
// Scripted contacts are inputs to the budget. No BQP, HP, damage, dodge or map
// settlement is asserted. Native rendering, frame order and AVM1 cost: NOT_RUN.
const fs=require('node:fs'), path=require('node:path'), vm=require('node:vm');
const assert=require('node:assert/strict'), crypto=require('node:crypto');
const PREFIX='scripts/类定义/org/flashNight/';
const CHAIN=PREFIX+'arki/bullet/BulletComponent/Chain/';
const RNG=PREFIX+'naki/RandomNumberEngine/';
const LOGIC='scripts/逻辑/战斗系统/战斗系统_fs_联弹管理.as';
const ENGINE='scripts/引擎/引擎_fs_随机数引擎.as';
const DEFAULT_SEED=0x53205320;
const plain=value=>JSON.parse(JSON.stringify(value));

function makeRuntime(gameRoot) {
  const read=relative=>fs.readFileSync(path.join(gameRoot,relative),'utf8');
  const {createRuntime}=require(path.join(gameRoot,'tools/cfn-396/as2-source-runtime.js'));
  const {functionBody,eraseTypes}=require(path.join(gameRoot,'tools/cf6-soldier-assets/offline/as2-source.js'));
  const rt=createRuntime({transformSource(source,relative){
    source=source.replace(/#include\s+"\.\.\/macros\/([^"]+)"/g,
      (_,leaf)=>read('scripts/macros/'+leaf).replace(/^\uFEFF/,''));
    // Type annotation bridge only: make the existing parser see the untyped field.
    if(relative.endsWith('/ChainGroup.as'))source=source.replace('public var bullet;','public var bullet:Object;');
    return source;
  }});
  for(const relative of [RNG+'BaseRandomNumberEngine.as',RNG+'LinearCongruentialEngine.as',
    CHAIN+'HalfPierceBudget.as',CHAIN+'ChainGroup.as',
    PREFIX+'arki/unit/Action/Shoot/FireCadenceState.as',
    PREFIX+'arki/bullet/BulletComponent/Movement/LinearBulletMovement.as'])rt.load(relative);
  const c=rt.context,r=c._root;
  rt.setPackage('org.flashNight.arki.render.ChainVisualBridge',{addUnit(){}});
  c.ChainUnitManager={acquireUnitData:()=>({}),acquireUnit:()=>({}),
    initializeAggregateUnit(){},beginNativeStep(){},
    updateVerticalAggregate(){throw Error('aggregate is outside this fixture');}};
  c.ShotgunPattern={MAX_AGE:180};
  c.EnhancedCooldownWheel={I:()=>({每帧毫秒:1000/30})};
  r.联弹系统={};r.collisionLayer={hitTest(){throw Error('map collision is NOT_RUN');}};
  const source=read(LOGIC);
  for(const name of ['生成单元体','渲染组','纵向联弹更新','纵向联弹组装']){
    const normalized=source.replace(new RegExp('_root\\.联弹系统\\.'+name+'\\s*=\\s*function\\('),'\nentry=function(');
    r.联弹系统[name]=vm.runInContext('('+eraseTypes(functionBody(normalized,'entry'),
      ['ChainGroup','ChainUnitData','HalfPierceBudget'])+')',c,{filename:LOGIC+':'+name});
  }
  const lcg=new c.LinearCongruentialEngine(),half=c.HalfPierceBudget;
  const logs={offsets:[],words:[]};
  const sourceWord=half.nextWord;
  half.nextWord=function(){
    const before=half.randomState,word=sourceWord();
    logs.words.push({before,word,after:half.randomState});return word;
  };
  r.随机偏移=function(range){
    const before=lcg.captureState(),value=lcg.randomOffset(range);
    logs.offsets.push({range,before,value,after:lcg.captureState()});return value;
  };
  function seed(value){
    assert.equal(lcg.restoreState(value),true);half.seed(value);
    logs.offsets.length=0;logs.words.length=0;
  }
  function snapshot(){return {offsetCalls:logs.offsets.length,halfWords:logs.words.length,
    lcgState:lcg.captureState(),halfState:half.randomState};}
  return {rt,c,r,half,lcg,logs,seed,snapshot};
}

function run({gameRoot,seed=DEFAULT_SEED,caseFilter=null}){
  if(!gameRoot||!path.isAbsolute(gameRoot))throw Error('--game-root must be absolute');
  const env=makeRuntime(gameRoot),{c,r,half}=env,cases=[];
  function test(id,body){
    if(caseFilter&&caseFilter!==id)return;
    try{cases.push({id,status:'PASS',evidence:body()});}
    catch(error){cases.push({id,status:'FAIL',error:error.stack});}
  }
  function planned(interval,count){
    const phase=new c.FireCadenceState(),frames=[];
    for(let i=0;i<count;i++){
      assert.equal(phase.prepare(interval,i>0),true);phase.commit();frames.push(phase.plannedFrames);
    }
    return frames;
  }
  function births(period,pierce,noop,depleteAtBirth=false){
    env.seed(seed);
    const bullet={_x:0,_y:0,_rotation:0,_xscale:100,_yscale:100,_alpha:100,_visible:true,
      shootX:0,shootY:0,shootZ:0,Z轴坐标:0,速度X:50,速度Y:0,xmov:50,ymov:0,ZY比例:0,
      baseAsset:'纵向机枪联弹',子弹种类:pierce?'纵向机枪联弹-次级穿刺子弹':'纵向机枪联弹-强化子弹',
      flags:pierce?6:66,continuationChance:pierce?0:50,霰弹值:5,子弹散射度:7,
      武器扩散倍率:1,发射间隔毫秒:pierce?300:150,发射计划帧数:period,
      removeMovieClip(){this.dead=true;}};
    const update=r.联弹系统.纵向联弹更新;
    const group=new c.ChainGroup(null,bullet,noop?g=>update(g):update,r.联弹系统.渲染组);
    Object.assign(group,{isObject:true,nativeGroupOwned:true,aggregate:false,
      盒x:7,盒y:-5,盒宽:10,盒高:10,盒固有半宽:12.5,盒固有半高:12.5});
    bullet.chainGroup=group;
    const movement=c.LinearBulletMovement.create(50,0,0,0);
    r.联弹系统.纵向联弹组装(group);
    let scriptedBirthContact=null;
    if(depleteAtBirth){
      // Contact outcome is an explicit input port. Source settle computes the
      // grant; only the caller's live-count assignment is modeled here.
      const live=bullet.霰弹值,granted=group.halfPierce.settle({id:'first-unit-miss'},live,1,1);
      bullet.霰弹值=live-1+granted;
      scriptedBirthContact={spent:1,misses:1,granted,remaining:bullet.霰弹值,damage:'NOT_RUN'};
    }
    const frames=[];
    function record(frame,previous){frames.push({frame,born:group.count-previous,totalBorn:group.count,
      liveBudget:bullet.霰弹值,accumulator:group.补弹累计,denominator:group.补弹分母,
      halfBirthTotal:group.halfPierce==null?null:group.halfPierce.birthTotal,
      halfCarry:group.halfPierce==null?null:group.halfPierce.carry,...env.snapshot()});}
    record(0,0);
    for(let frame=1;frame<=period+2;frame++){
      const previous=group.count;movement.updateMovement(bullet);group.update(group);record(frame,previous);
    }
    return plain({period,profile:pierce?'magnetic-M134-full-pierce':'original-M134-half-pierce',frames,
      birthFrames:frames.flatMap(row=>Array(row.born).fill(row.frame)),
      offsets:env.logs.offsets,halfWords:env.logs.words,
      scriptedBirthContact,
      finalUnits:group.单元体列表.map(unit=>({x:unit.x,y:unit.y,rot:unit.rot})),
      final:env.snapshot(),halfBound:group.halfPierce!=null,
      ports:['pool allocation','native render sink','frame driver uses move then group update']});
  }
  function singleLedger(noop=false,extraWord=false){
    env.seed(seed);const a={id:'front'},b={id:'rear'};
    const budget=new half(5,50,false);let live=5;
    const events=[];
    function contact(target,spent,misses){
      const before={live,carry:budget.carry,locked:budget.lockedCarry(target),...env.snapshot()};
      if(extraWord)half.nextWord(); // Deliberately bad candidate, only in the negative control.
      const call=noop?((...args)=>budget.settle(...args)):(...args)=>budget.settle(...args);
      const granted=call(target,live,spent,misses);
      live=live-spent+granted;
      const after={live,carry:budget.carry,locked:budget.lockedCarry(target),...env.snapshot()};
      events.push({target:target.id,spent,misses,granted,before,after});
      assert.ok(live>=0&&budget.carry<=live);
    }
    contact(a,5,0);
    const carry=budget.carry;
    assert.equal(budget.lockedCarry(a),carry);assert.equal(budget.lockedCarry(b),0);
    if(carry>0)contact(b,carry,0);
    assert.equal(live,0);assert.equal(budget.carry,0);
    return plain({events,words:env.logs.words,final:env.snapshot(),live,
      damage:'NOT_RUN',contactInputs:'scripted admissible spend/miss tuples, not BQP output'});
  }

  test('B01-real-cadence-and-birth-pairs',()=>{
    const ordinary=planned(150,6),magnetic=planned(300,3);
    assert.deepEqual(ordinary,[5,4,5,4,5,4]);assert.deepEqual(magnetic,[9,9,9]);
    const pairs=[];
    for(const [period,pierce,expected]of [[4,false,[0,1,2,3,4]],
      [5,false,[0,2,3,4,5]],[9,true,[0,3,5,7,9]]]){
      const baseline=births(period,pierce,false),candidate=births(period,pierce,true);
      assert.deepEqual(candidate,baseline);assert.deepEqual(baseline.birthFrames,expected);
      assert.equal(baseline.final.offsetCalls,9);assert.equal(baseline.final.halfWords,0);
      assert.equal(baseline.halfBound,!pierce);
      assert.equal(baseline.frames.at(-1).totalBorn,5);
      pairs.push({period,baseline,candidate,addedBirths:[],lostBirths:[]});
    }
    return {cadence150ms:ordinary,cadence300ms:magnetic,pairs,
      scope:'real source arithmetic and method calls; same-tick native queue order NOT_RUN'};
  });
  test('B02-same-seed-noop-first-carry',()=>{
    const baseline=singleLedger(),candidate=singleLedger(true);
    assert.deepEqual(candidate,baseline);
    assert.equal(baseline.events[0].before.carry,0);
    assert.equal(baseline.events[0].after.halfWords,1);
    if(baseline.events.length>1){assert.equal(baseline.events[1].granted,0);
      assert.equal(baseline.events[1].after.halfWords,1);}
    return {baseline,candidate,addedBudgetEvents:[],lostBudgetEvents:[],
      invariant:'carry consumed on a different target does not acquire another continuation chance'};
  });
  test('B03-mixed-first-carry-partial-miss',()=>{
    const rows=[];
    for(const misses of [1,4]){
      env.seed(seed);const a={id:'prior'},b={id:'next'};
      const budget=new half(5,50,false);
      // Establish a legal mixed ledger by executing source grantCarry. The
      // precondition is explicit; it is not attributed to a simulated damage hit.
      budget.grantCarry(a,2);
      const before={live:5,carry:budget.carry,lockedA:budget.lockedCarry(a),...env.snapshot()};
      const granted=budget.settle(b,5,4,misses);
      const after={live:1+granted,carry:budget.carry,lockedA:budget.lockedCarry(a),
        lockedB:budget.lockedCarry(b),...env.snapshot()};
      assert.equal(after.lockedA,1);assert.equal(after.lockedB,granted);
      assert.equal(after.carry,1+granted);assert.ok(granted>=0&&granted<=3);
      assert.equal(after.halfWords,misses===1?2:0);
      if(misses===4)assert.equal(granted,0);
      rows.push({precondition:'source grantCarry(prior,2); 3 fresh + 2 carry',
        spent:4,misses,firstUsed:3,secondUsed:1,granted,before,after,words:plain(env.logs.words)});
    }
    return {rows,damage:'NOT_RUN',misses:'supplied counts; no Dodge call'};
  });
  test('B04-50-percent-word-batches-and-trim',()=>{
    const samples=[];
    for(const count of [0,1,5,31,32,33,64]){
      env.seed(seed);const granted=half.sample(count,50);
      assert.equal(env.logs.words.length,Math.ceil(count/32));
      assert.ok(granted>=0&&granted<=count);
      samples.push({count,percent:50,granted,...env.snapshot(),words:plain(env.logs.words)});
    }
    env.seed(seed);assert.equal(half.sample(5,100),5);assert.equal(env.logs.words.length,0);
    const target={id:'prior'},budget=new half(5,100,false);
    const granted=budget.settle(target,5,5,0);assert.equal(granted,5);
    budget.trimTo(3);assert.equal(budget.carry,3);assert.equal(budget.lockedCarry(target),3);
    return {samples,percent100Words:env.logs.words.length,
      trim:{startingLive:5,remainingLive:3,carry:budget.carry},damage:'NOT_RUN'};
  });
  test('B05-negative-control-extra-half-word',()=>{
    const baseline=singleLedger(),mutated=singleLedger(false,true);
    const detected=JSON.stringify(baseline)!==JSON.stringify(mutated);
    assert.equal(detected,true);assert.ok(mutated.final.halfWords>baseline.final.halfWords);
    return {negativeControl:'KILLED',mutation:'extra HalfPierceBudget.nextWord before settle',
      detector:'paired word consumption/state and ledger mismatch',baseline,mutated};
  });
  test('B06-distinct-source-random-streams',()=>{
    env.seed(seed);const before=env.snapshot();const offsets=[];
    for(const range of [0,7,7,13])offsets.push({range,value:r.随机偏移(range)});
    const afterOffset=env.snapshot();assert.equal(afterOffset.halfState,before.halfState);
    const granted=half.sample(5,50),afterHalf=env.snapshot();
    assert.equal(afterHalf.lcgState,afterOffset.lcgState);
    assert.equal(afterOffset.offsetCalls,4);assert.equal(afterHalf.halfWords,1);
    assert.ok(offsets.every(x=>Number.isInteger(x.value)&&Math.abs(x.value)<=x.range));
    assert.equal(env.logs.offsets[0].value,0);
    assert.notEqual(env.logs.offsets[0].after,env.logs.offsets[0].before);
    return {before,offsets,offsetTransitions:plain(env.logs.offsets),afterOffset,granted,afterHalf,
      finding:'even range=0 consumes one actual LCG transition; half-pierce is a distinct state'};
  });
  test('B07-live-depletion-does-not-cancel-planned-births',()=>{
    const rows=[];
    for(const period of [4,5]){
      const full=births(period,false,false),depleted=births(period,false,false,true);
      assert.deepEqual(depleted.birthFrames,full.birthFrames);
      assert.equal(depleted.frames[0].liveBudget,0);
      assert.equal(depleted.frames.at(-1).totalBorn,5);
      assert.equal(depleted.frames.at(-1).liveBudget,4);
      assert.equal(depleted.frames.at(-1).halfBirthTotal,5);
      assert.equal(depleted.final.halfWords,0);
      rows.push({period,depleted,addedBirths:[],lostBirths:[]});
    }
    return {rows,contactCaller:'modeled live-count assignment after actual source settle; no BQP damage'};
  });
  if(caseFilter&&!cases.length)throw Error('Unknown --case '+caseFilter);
  const moreSources=[LOGIC,ENGINE];
  return {schema:'CFN-532-budget-v1',frozenCommit:'7dec25f1acabc77ae7a2dad04075d83f9700a5bf',seed:seed>>>0,
    evidenceLevel:'AS2_SOURCE_METHOD_EXECUTION_WITH_SCRIPTED_CONTACT_INPUTS',
    replay:'node docs/reports/CFN-532/research/budget.cjs --game-root <absolute-source-root> --out <absolute-results.json> --seed '+(seed>>>0),
    executed:['FireCadenceState.prepare/commit','ChainGroup constructor/bindVerticalGun',
      '纵向联弹组装/更新/生成单元体/渲染组','LinearBulletMovement','HalfPierceBudget methods',
      'LinearCongruentialEngine.randomOffset/captureState/restoreState'],
    ports:['pool and native render sink','move-then-update frame driver','scripted admissible contact spend/miss tuples'],
    notRun:['BulletFactory','BulletQueueProcessor','Damage/HP/armor/dodge/hit/death settlement',
      'native MovieClip/map.hitTest','native same-frame ordering','AVM1 frame time','full-game shared RNG interleaving'],
    randomSemantics:{
      scatter:'production _root.随机偏移 binds LinearCongruentialEngine.randomOffset; integer offsets and Number multiply/modulo retained',
      half:'production independent HalfPierceBudget.seed/nextWord; one word per <=32 trials at 50%, zero for pure carry and all MISS',
      isolation:'both streams reset to the provided seed for each pair; this is not a captured live game stream',
      rootSourcePortReview:'continuous xorshift scatter is a synthetic port, not production randomOffset; use source LCG or label that limitation. Do not substitute Math.imul for Number arithmetic.'},
    sources:[...env.rt.sources,...moreSources.map(relative=>({path:relative,
      sha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(gameRoot,relative))).digest('hex')}))],
    cases,summary:{cases:cases.length,passed:cases.filter(c=>c.status==='PASS').length,
      failed:cases.filter(c=>c.status==='FAIL').length,
      negativeControlsKilled:cases.filter(c=>c.status==='PASS'&&c.evidence.negativeControl==='KILLED').length}};
}

function main(){
  const args=process.argv.slice(2),options={};
  for(let i=0;i<args.length;i+=2){
    if(!['--game-root','--out','--seed','--case'].includes(args[i])||args[i+1]==null)throw Error('Invalid arguments');
    options[args[i]]=args[i+1];
  }
  if(!options['--game-root']||!options['--out']||options['--seed']==null)
    throw Error('Required: --game-root <absolute root> --out <absolute json> --seed <uint32>');
  if(!path.isAbsolute(options['--out']))throw Error('--out must be absolute');
  const seed=Number(options['--seed']);
  if(!Number.isSafeInteger(seed)||seed<0||seed>0xffffffff)throw Error('--seed must be uint32');
  const result=run({gameRoot:options['--game-root'],seed,caseFilter:options['--case']});
  fs.mkdirSync(path.dirname(options['--out']),{recursive:true});
  fs.writeFileSync(options['--out'],JSON.stringify(result,null,2)+'\n');
  console.log(JSON.stringify(result.summary));if(result.summary.failed)process.exitCode=1;
}
if(require.main===module){try{main();}catch(error){console.error(error.stack);process.exitCode=1;}}
module.exports={run};
