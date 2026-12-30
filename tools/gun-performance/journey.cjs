'use strict';
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const {randomBytes,createHash}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const batch=require('./batch32.json');
const {fixture,loadouts,racks}=require('./kit.cjs');
const registry=require('./trial.cjs');
const atlas=require('../../data/gun-atlas/atlas.v1.json').dressups;
async function run(root,seedSlot,group,spec){
  const deck=spec?registry.plan(spec):null;
  const artFiles=spec?[...new Set([...deck.long,...deck.side,deck.off].filter(Boolean).map(x=>x.library))]:[];
  if(spec){assert(typeof spec.name==='string' && /^[a-zA-Z0-9_-]{1,60}$/.test(spec.name));group=1;}
  assert(group>=1&&group<=loadouts.length&&Number.isInteger(group));
  root=path.resolve(root);
  const load=id=>require(path.join(root,'tools',id));
  const A=load('cf7-agent/harness-orchestrator'),guard=load('cf7-agent/player-save-guard');
  const C=load('workbench-live-e2e/lib/clone-save-guard'),G=load('workbench-live-e2e/kshop/generic-opener');
  const R=load('workbench-live-e2e/lib/runtime-guard');
  guard.assertAgentSlot(seedSlot);
  const appData=path.resolve(process.env.APPDATA);
  const ownedBaseRelative='tmp/workbench-live-e2e/gun-performance';
  const slot='cf7_agent_guns_'+randomBytes(6).toString('hex');
  const runDir=path.join(root,ownedBaseRelative,slot);
  const candidateRoot=path.resolve(root,JSON.parse(fs.readFileSync(path.join(root,'tmp/runtime-dev/active.v1.json'),'utf8')).candidateRelativePath);
  assert.equal(path.dirname(candidateRoot),path.join(root,'tmp/runtime-candidates/v2'));
  assert.equal(candidateRoot,path.resolve(A.resolveRuntimeExecutable(root,'isolated_candidate').deploymentRoot));
  const inputs=()=>Object.fromEntries(['data/weapon-animations/gun-performance.txt','scripts/asLoader.swf','scripts/asLoaderShared.swf','scripts/asLoaderLogic.swf','flashswf/arts/things.swf','flashswf/arts/new/变体武器.swf','flashswf/arts/things0.swf','flashswf/arts/things-new.swf',...Object.values(require('../things0/modules.json').modules).map(m=>m.path+'.swf'),'flashswf/arts/new/3XD的素材.swf','flashswf/arts/new/原体融合生物.swf','tools/gun-performance/kit.cjs','tools/gun-performance/batch32.json','tools/gun-performance/series.json','tools/gun-performance/trial.cjs','tools/gun-performance/trial-aliases.json','tools/gun-performance/coating-variants.json','tools/gun-performance/pilot-sources.json','data/gun-atlas/atlas.v1.json',...artFiles].map(f=>[f,createHash('sha256').update(fs.readFileSync(path.join(root,f))).digest('hex')]));
  const report={version:spec?.emitter?'special-view':spec?'series':'wave32',spec,group,slot,candidate:path.basename(candidateRoot),inputs:inputs(),passed:false,shots:[]};
  fs.mkdirSync(path.dirname(runDir),{recursive:true});fs.mkdirSync(runDir);
  const save=()=>fs.writeFileSync(path.join(runDir,'summary.json'),JSON.stringify(report,null,spec?0:2));
  const client=load('cf7-agent/harness-mcp').createMcpServer({projectRoot:root});
  async function call(name,args={}){
    const v=await client.dispatchTool('cf7_'+name,args);
    if(!v||v.ok===false||v.success===false)throw Error(name+' '+(v?.error||v?.note||'no receipt'));
    return v;
  }
  let lock,collateralBefore;
  const {identity,preparation}=R.resolveCandidateIdentityBeforeMutation({root,candidateRoot,assertNoRuntime:G.assertNoLauncherBeforeMutation,prepareClone(){
    lock=C.acquireCloneLock({root,slot,runDir,ownedBaseRelative});
    try{
      assert(!fs.readdirSync(path.join(root,'saves')).some(n=>n.startsWith(slot)));
      collateralBefore=G.captureSaveUniverse(root,appData,slot);
      return C.prepareDedicatedClone({root,slot,appData,runDir,ownedBaseRelative,lock,seedSlot,targetSlot:slot,
        validateSeed:G.isValidSaveData,validateTarget:G.isValidSaveData,transformId:'gun-performance-'+group,
        transformJson(d){
          if(spec)registry.fixture(d,spec);else fixture(d,group);
          if(spec?.bladeControl){
            assert(spec.machine && spec.ids.length===1 && spec.ids[0]==='枪-长枪-吉他喷火器');
            d.inventory.装备栏.刀={name:'消防斧',value:{level:1,mods:[]},lastUpdate:Date.now()};
          }
          d.lastSaved=G.formatLocalSaveTimestamp();return d;
        }});
    } catch(e){C.releaseCloneLock(lock);throw e;}
  }});
  const act=async (act,options={})=>{
    const r=await call('world_act',{act,...options});
    (report.commands??=[]).push({act,...options,mask:r.mask,frame:r.frame,until:r.untilFrame});
    return r;
  };
  const key=(key,durationFrames=3)=>act('tap_key',{key,durationFrames});
  const world=async()=>{const w=(await call('world_snapshot')).data;assert.equal(w.slot,slot);return w;};
  const row=w=>({frame:w.frame,mode:w.hero.attackMode,state:w.hero.state,paused:w.paused,ready:w.hero.gunPose?.ready,
    pos:w.hero.gunPose?.reloadPosition,spent:w.hero.gunPose?.mainSpent,off:w.hero.gunPose?.offSpent,
    rack:w.hero.gunRack,blade:w.hero.gunBlade,travel:w.hero.gunTravel,mem:w.hero.gunMemory,virtual:w.hero.virtualMask,
    drop:w.hero.magazineDrops,shots:w.hero.gunPose?.commits,reload:w.hero.reloading,art:w.hero.gunArt});
  async function wait(check,name,ms=14000){
    const end=Date.now()+ms; let v;
    while(Date.now()<end){v=await world();if(check(v))return v;await delay(24);}
    report.last=row(v);throw Error('timeout '+name+' '+JSON.stringify(report.last));
  }
  async function snap(name){
    try{await call('world_screenshot',{outputPath:path.join(runDir,name+'.png'),composite:true});}
    catch(e){(report.captureWarnings??=[]).push(String(e));}
  }
  async function swap(from,to,cell,slot='长枪'){
    // Use the normal workbench. Refuse an ambiguous selection or an old slot.
    // Equipment UI uses translated labels, world_snapshot uses XML identifiers.
    const label=n=>spec?n.label:batch.profiles['枪-长枪-'+n].displayName;
    const matches=(e,n)=>spec?String(e.data?.['focus-name']||'').includes(label(n)):e.data?.['focus-name']===label(n);
    const isSlot=e=>e.data?.['slot-id']===slot;
    async function find(predicate,description){
      const end=Date.now()+11500;
      let view;
      while(Date.now()<end){
        view=await call('web_snapshot',{maxElements:400});
        const hits=view.elements.filter(predicate);
        if(hits.length===1)return hits[0];
        await delay(65);
      }
      fs.writeFileSync(path.join(runDir,'equipment.json'),JSON.stringify(view.elements.filter(e=>isSlot(e)||e.tag==='article'||e.tag==='button'),null,2));
      throw Error('equip UI '+description+' '+JSON.stringify(view.elements.filter(e=>isSlot(e)||e.tag==='article').map(e=>e.text?.slice(0,35)).slice(0,8)));
    }
    const click=e=>call('web_act',{action:'click',ref:e.ref});
    await call('panel_open',{panel:'workbench',view:'build',profile:'battlebox'});
    try{
      const current=await find(e=>isSlot(e)&&e.data['candidate-count-state']==='known','current');
      assert(matches(current,from),'unexpected '+slot+' '+current.data['focus-name']+' expected '+label(from));
      await click(current);
      // The visible tile only renders the level badge. The clone places
      // the two remaining rifles in physical backpack cells 0 and 1.
      const entry=await find(e=>e.data?.['candidate-key']?.startsWith('backpack:'+cell+':') && !e.disabled,label(to));
      await click(entry);
      await click(await find(e=>e.tag==='button' && (e.text==='装备'||e.text==='装备到'+slot) && !e.disabled,'equip'));
      // RShG4Я also contains RShG4. An old focus label must not pass
      // while the equipment transaction still owns the panel.
      const collision=spec && label(from)!==label(to) && label(from).includes(label(to));
      await find(e=>isSlot(e)&&matches(e,to)&&(!collision||!matches(e,from)),'receipt '+label(to));
    }finally{await call('panel_close',{timeoutMs:14000});}
    await wait(w=>!w.paused&&(slot!=='长枪'||w.hero.combatResources?.longGun?.name===(spec?to.name:to)),'equipped '+label(to));
    await delay(280);
  }
  // Optional #559 blade check on the same isolated clone as its gun pair.
  // A state sample does not prove the pixels or the exact knife-tip path.
  async function exerciseBlade(){
    const expected='刀-Codex-'+spec.blade+'圣骸';
    const direction=spec.left?'左':'右';
    const ready=w=>!w.paused && w.hero.attackMode==='兵器' && w.hero.state==='兵器站立' &&
      w.hero.gunBlade?.held>0;
    const proof=report.bladeCheck=[];
    const record=async (name,w)=>{
      const {state,attackMode,gunBlade:b}=w.hero;
      assert(b?.equipped && b.canonical && !b.borrowed,name+' independent blade');
      assert.equal(b.item,spec.blade,name+' item');
      assert.equal(b.tier,'圣骸',name+' tier');
      assert.equal(b.id,expected,name+' appearance');
      if(name==='back')assert(b.tracked===1 && b.shown===1,name+' visible sheath');
      else assert(b.held>0,name+' missing active blade');
      proof.push({name,frame:w.frame,mode:attackMode,state,direction:w.hero.direction,blade:b});
      save();
      const key='blade-'+name;
      await snap(key);
      assert(fs.statSync(path.join(runDir,key+'.png')).size>0,key+' screenshot');
    };
    if((await world()).hero.attackMode!=='兵器')await key('key:50',5);
    await wait(ready,'blade ready');
    await key(spec.left?'left':'right',1);
    await record('held',await wait(w=>ready(w)&&w.hero.direction===direction,'blade direction'));
    await act('hold_keys',{keys:['attack'],durationFrames:12});
    try{
      await record('attack',await wait(w=>!w.paused && w.hero.attackMode==='兵器' &&
        w.hero.state.startsWith('兵器攻击') && w.hero.gunBlade?.held>0,'blade attack',4500));
    }finally{await act('release_all');}
    await wait(ready,'blade recovery');
    await key('key:52',5);
    await record('back',await wait(w=>!w.paused && w.hero.state==='长枪站立' &&
      w.hero.gunPose?.ready && w.hero.gunBlade?.shown===1,'blade on back'));
  }
  async function exercise(mode,index=0){
    const rifle=mode==='长枪',dual=mode==='双枪',code=rifle?'key:52':'key:51';
    if((await world()).hero.attackMode!==mode)await key(code,5);
    const ready=w=>!w.paused&&w.hero.state===mode+'站立'&&w.hero.gunPose?.ready&&!w.hero.reloading;
    const direction=spec&&spec.left?'左':'右';
    await wait(ready,mode+' ready');
    // Explicit re-entry exercises a held/holstered timeline transition.
    // Only challenge runs request this. Observe the current slot both ways.
    if(spec?.reenter && rifle){
      await key('key:51',5);
      await wait(w=>!w.paused&&w.hero.attackMode==='手枪'&&w.hero.state==='手枪站立','holster');
      await delay(360);
      await key('key:52',5);
      await wait(ready,'re-enter '+mode);
    }
    // Each press causes two frames of walking. Keep a long inspection
    // sequence within the room even with the fast level-99 fixture.
    await key(direction==='右'?'right':'left',spec?1:2);
    const st=await wait(w=>ready(w)&&w.hero.direction===direction,mode+' standing');
    await delay(260);
    if(spec?.machine){
      assert(rifle && deck.long[index].id==='枪-长枪-吉他喷火器');
      await key('weapon_transform',4);
      await delay(1400);
      await wait(ready,'deployed machine gun');
    }
    const initial=row(await world());
    const targets=spec ? (rifle?[deck.long[index]]:dual?[deck.side[index],deck.off]:[deck.side[index]]) : null;
    const test={mode,initial,items:targets?.map(t=>t.n),fire:[],reload:[]};report.shots.push(test);save();
    assert.equal(initial.art?.length,dual?2:1,JSON.stringify(initial));
    for(let i=0;i<initial.art.length;i++){
      if(spec){
        assert.equal(initial.art[i].id,targets[i].id);
        assert(initial.art[i].texture,'missing art '+targets[i].id+' '+JSON.stringify(initial.art[i]));
        if(registry.guns[targets[i].id].n>39 || spec.inspection){
          const field=({'加长弹匣':'extension','战术握把':'under','镭射瞄准具':'lamp','战术手电':'lamp',
            'KM型消声器':'muzzle','脉冲式惯性阻尼器':'muzzle','霰弹枪口收束器':'muzzle'})[targets[i].mods[0]];
          if(field)assert(initial.art[i][field],'missing '+field+' on '+targets[i].id);
        }
        continue;
      }
      const gun=group>5&&rifle ? racks[group-6].rifles[index] : loadouts[group-1][rifle?0:i+1];
      assert(initial.art[i].texture&&initial.art[i].id.endsWith(gun[0]+(gun[2]||'')),JSON.stringify(initial.art));
    }
    if(group>5){
      for(const art of initial.art){
        const profile=batch.profiles[art.id];
        assert(profile,art.id);
        const field=({'加长弹匣':'extension','战术握把':'under','镭射瞄准具':'lamp','战术手电':'lamp',
          'KM型消声器':'muzzle','脉冲式惯性阻尼器':'muzzle','霰弹枪口收束器':'muzzle'})[profile.sampleMods[0]];
        assert(field&&art[field],art.id+' missing '+field+' '+JSON.stringify(art));
      }
    }
    const prefix=spec?'g'+String(report.shots.length).padStart(2,'0'):group>5&&rifle?'rifle'+index:rifle?'long':'side';
    test.prefix=prefix;
    if(spec){
      assert(initial.mem?.isolated>0,'missing isolated replay frames');
      const poses=await world();
      test.placements=poses.hero.gunPlacements||[];
      assert(test.placements.every(p=>!p.dual),'two competing renderers for one placement');
      assert(initial.mem.live<=2 && initial.mem.live>=initial.art.length,
        'unexpected active texture count '+JSON.stringify(initial.mem));
      if(spec.lastRound)assert.equal(initial.spent,targets[0].capacity-1,'not at last round');
    }
    if(!spec||!spec.light)await snap(prefix+'-ready');
    const automatic=spec&&(spec.lastRound||targets.some(t=>t.capacity<=1));
    if(spec?.inspection){
      test.accessories=targets.map((t,i)=>({id:t.id,mods:t.mods,art:initial.art[i]}));
    }
    const through=spec?.lastRound?3:spec?.hold||((targets?.[0].capacity<=3)?3:7);
    const cooldown=spec?Math.max(380, Math.min(2150,Number(targets[0].interval)||0)-650):480;
    await act('hold_keys',{keys:dual?['attack','B']:['attack'],durationFrames:spec?through:group>5?(dual?9:7):dual?14:rifle&&group===3?23:9});
    const start=Date.now(); let gotShot=false,took=false;
    while(Date.now()-start<5000){
      const s=row(await world());test.fire.push(s);
      if(s.spent>initial.spent)gotShot=true;
      // A true firing receipt also covers script-driven guns which do not
      // mask the artwork. Capture before taking the automatic reload branch.
      const shown=s.art?.some(a=>a.moving && (!a.id.endsWith('Mossberg500') || a.pump<=112));
      if(!took&&(!spec||!spec.light)&&(spec?gotShot:shown)){
        took=true;
        test.triggerFrame=s.frame;
        test.maskedAtTrigger=!!shown;
        test.reloadAtTrigger=!!s.reload;
        await snap(prefix+'-fire');
      }
      if(automatic && s.reload){test.reload.push(s);break;}
      if(gotShot&&s.frame-test.fire[0].frame>Math.max(25,through+3))break;
      await delay(16);
    }
    await act('release_all');
    if(!automatic)await wait(ready,mode+' post shot');
    test.gotShot=gotShot;save();assert(gotShot,'firing failed');
    if(dual)assert(test.fire.some(s=>s.off>initial.off),'off hand did not fire');
    if(!automatic)await delay(cooldown);
    const ejects=t=>!t.noDrop&&(!t.roundGate||spec?.lastRound);
    const expected=spec?targets.filter(ejects).length:initial.art.filter(a=>!a.id.endsWith('Mossberg500')).length;
    const dockPair=spec&&dual&&targets.every(t=>['pistol_grip_mag','grip'].includes(t.mode));
    const prior={...initial.drop};
    assert(initial.drop && prior.active===0,'missing or non-quiescent drop observer');
    if(spec?.interrupt && index===0 && (rifle || dual)){
      assert(!automatic && expected===(dual?2:1) && !targets[0].roundGate);
      const before=row(await world());
      await key('reload',3);
      const loose=row(await wait(w=>w.hero.reloading&&w.hero.magazineDrops?.released===prior.released+1,
                           'old magazine released',4200));
      if(spec.atImpact){
        const hit=row(await wait(w=>w.hero.reloading&&w.hero.magazineDrops?.impacts===prior.impacts+1,
                                  'touch before ammo commit',4100));
        assert.equal(hit.drop.stamped,prior.stamped,'early decal before commit');
        assert.equal(hit.spent,before.spent,'unexpected commit before impact');
        test.atImpact=hit;
      }
      await act('hold_keys',{keys:[dual?'B':'attack'],durationFrames:4});
      const shot=row(await wait(w=>!w.hero.reloading&&w.hero.gunPose.commits>before.shots,'interrupt shot'));
      await act('release_all');
      await wait(w=>ready(w)&&w.hero.magazineDrops?.active===0,'interrupt settles');
      await delay(400);
      const settled=row(await world());
      test.interrupt={before,loose,shot,settled};save();
      if(dual) {
        assert(shot.off>before.off,'off hand did not interrupt');
        assert.equal(shot.spent,before.spent,'interrupt silently refilled primary');
      }else assert(shot.spent>before.spent,'interrupt must not silently refill');
      assert.equal(settled.drop.stamped,prior.stamped,'ghost stamp after cancellation');
      assert.equal(settled.drop.cancelled-prior.cancelled,1,'cancelled magazine was not retired');
      assert.equal(settled.drop.recycled-prior.recycled,1,'cancelled image still active');
      assert(!settled.reload && !settled.art[0].moving && settled.art[0].magVisible);
      await snap(prefix+'-cancel');
      // Treat the next completion as a separate transaction. Preserve both
      // original observations and the actual post-cancel state in the report.
      Object.assign(prior,settled.drop);
      // The interruption allows a short burst. Use the final observed
      // debit when deciding which hand the next reload input must service.
      test.fire.push(shot,settled);
    }
    if(!automatic||!test.reload.length)await key('reload',3);
    test.reloadInputs=automatic&&test.reload.length?0:1;
    // These two 99999-capacity sidearms have no physical currency stack
    // in the fixture. Wallet balances do not qualify as a reload item.
    // Require an actual shot and a rejected reload. Never count this as
    // a completed magazine change, even when the animation stayed idle.
    const currencyGun=spec&&!rifle&&(!dual || targets[1].name===targets[0].name)&&targets[0].capacity===99999&&
      ((targets[0].name==='退路'&&targets[0].ammo==='金币')||
       (targets[0].name==='Killer 7'&&targets[0].ammo==='K点'));
    if(currencyGun){
      assert(!automatic&&!test.reload.length&&!deck.required.has(targets[0].ammo));
      const first=test.fire.at(-1),startTime=Date.now();
      assert(first.spent>initial.spent && first.shots>initial.shots && !first.reload);
      if(dual)assert(first.off>initial.off && !deck.required.has(targets[1].ammo));
      let last;
      do{
        const w=await world();last=row(w);test.reload.push(last);
        const a=last.art[0],before=initial.art[0];
        assert(last.shots===first.shots && last.pos===first.pos);
        assert(ready(w)&&!last.reload&&last.spent===first.spent,'unexpected reload without currency stack');
        assert(a.id===before.id&&a.texture&&!a.moving&&!a.rack&&!a.cell&&a.shifted===before.shifted);
        if(dual){
          const alt=last.art[1],ref=initial.art[1];
          assert.equal(last.off,first.off,'offhand refilled without inventory');
          assert(alt.id===ref.id&&alt.texture&&!alt.moving&&!alt.rack&&!alt.cell&&alt.shifted===ref.shifted);
        }
        for(const counter of ['released','landed','stamped','active','limited','recycled'])
          assert.equal(last.drop[counter],prior[counter],counter+' on rejected reload');
        assert(Date.now()-startTime<6200,'insufficient rejection window');
        await delay(22);
      }while(last.frame-first.frame<45||test.reload.length<12);
      const b=last.art[0].bore;
      assert(b?.samples>(initial.art[0].bore?.samples||0)&&b.instances>(initial.art[0].bore?.instances||0));
      assert(b.bad===0&&b.birth<=0.25&&b.peak<=0.25&&b.flash<=0.25);
      if(dual){
        const alt=last.art[1].bore,base=initial.art[1].bore;
        assert(alt?.samples>(base?.samples||0) && alt.instances>(base?.instances||0));
        assert(alt.bad===0 && alt.birth<=.25 && alt.peak<=.25 && alt.flash<=.25);
      }
      Object.assign(test,{last,seen:false,started:false,finished:false,rejectedNoReserve:true});
      await snap(prefix+'-rejected');
      save();console.log('rejected-without-reserve',spec.name,targets[0].name,b.instances);return;
    }
    const reloadAt=Date.now();let seen=test.reload.length>0,started=test.reload.length>0,finished=false,shotCount=0; const captured=new Set();
    while(Date.now()-reloadAt<16000){
      const w=await world(),s=row(w);test.reload.push(s);
      if(s.mode!==mode){
        report.last=s;save();
        throw Error('unrequested mode change during reload '+mode+' -> '+s.mode+' frame '+s.frame);
      }
      if(s.reload)started=true;
      const part=s.art?.find(a=>a.moving);
      if(part){
        seen=true;
        const name=part.slot==='手枪2'?'off':'main';
        let aim='';
        // Taking a screenshot stalls sampling for several frames. With
        // twin grip magazines, capture each actual seat before other poses.
        if(dockPair)aim=part.atWaist&&part.rack&&part.fresh?name+'-seat':'';
        else if(part.shell)aim=name+'-shell';
        else if(part.atWaist)aim=name+'-seat';
        else if(s.drop.active && s.drop.released>prior.released && !(dual && (group===4 || batch.profiles[part.id]?.mechanism==='grip') && !captured.has(name+'-seat')))aim='fall-'+(s.drop.released-prior.released);
        else if(part.cover>49)aim='cover';
        else if(part.fresh)aim=name+'-new';
        if(!aim && spec && !expected && part.shifted>initial.art.find(a=>a.slot===part.slot)?.shifted)aim='action';
        if(aim && !captured.has(aim) && shotCount<(spec?(spec.light?1:3):5)){
          captured.add(aim);shotCount++;
          await snap(prefix+'-'+aim);
        }
      }
      if(started&&ready(w)&&s.art?.every(a=>!a.moving)){
        // WeaponStateManager ends a mixed pair after the first refill when
        // the other gun still has rounds. Verify the first transaction,
        // then send a second request only if the other hand still needs it.
        const waitingOff=spec&&dual&&targets[0].name!==targets[1].name&&
          s.spent<Math.max(...test.fire.map(x=>x.spent))&&s.off===Math.max(...test.fire.map(x=>x.off));
        if(dual && (group===5||waitingOff) && test.reloadInputs===1){
          assert(s.spent<Math.max(...test.fire.map(x=>x.spent)));
          assert.equal(s.off,Math.max(...test.fire.map(x=>x.off)));
          assert.equal(s.drop.released-prior.released,spec?(targets[0].noDrop||targets[0].roundGate?0:1):1);
          test.firstReload=s;save();
          await delay(380);
          await key('reload',3);test.reloadInputs++;started=false;
          continue;
        }
        finished=true;break;
      }
      await delay(18);
    }
    const observed=row(await world());
    Object.assign(test,{observed,seen,started,finished}); save();
    if(observed.drop?.active)await wait(w=>w.hero.magazineDrops?.active===0,'flight retirement',4500);
    const last=row(await world());
    if(!spec||!spec.light||shotCount===0)await snap(prefix+'-after');
    if(!spec)console.log('drops',JSON.stringify(last.drop));
    Object.assign(test,{last,seen,started,finished});
    assert(last.mode===mode && Array.isArray(last.art) && last.art.length===initial.art.length,
      'active gun placement lost before settlement at '+last.frame+' in '+last.mode);
    if(spec)console.log('tested',spec.name,mode,initial.art.map(a=>a.id).join('+'),last.drop.stamped,last.art.map(a=>a.bore?.peak));
    else console.log(mode,initial.art.map(a=>a.id),{gotShot,seen,started,finished,spent:last.spent,off:last.off,reloadFrames:test.reload.length});
    if(spec && !seen && started && finished && last.art?.some((v,i)=>v.shifted>initial.art[i].shifted)){
      test.seenByCounter=true;test.seen=seen=true;
    }
    save();assert(seen&&started&&finished,'missing reload stage');
    for(let i=0;i<last.art.length;i++){
      const a=last.art[i],b=initial.art[i];assert.equal(a.id,b.id);
      for(const k of ['magX','magY','pump','bolt','cover','belt','tilt']) assert(Math.abs(a[k]-b[k])<.11,'not restored '+k);
    }
    if(group===3&&!rifle){
      const onset=test.fire.find(s=>s.spent>initial.spent);
      const pump=test.fire.find(s=>s.art[0].pump<=112);
      const port=test.fire.find(s=>s.art[0].ports>0);
      assert(pump && port && port.frame-onset.frame>=2,'pump or ejection was not observed');
      assert(test.reload.some(s=>s.art[0].shell),'single round was not observed');
    }
    for(const k of ['released','stamped','landed','recycled'])
      assert.equal(last.drop[k]-prior[k],expected,mode+' '+k+' exact count');
    if(expected){
      assert(test.reload.some(s=>s.drop.active>0),'no independently flying image observed');
      if(rifle)assert.equal(last.drop.rifle-prior.rifle,1);
      else assert.equal(last.drop.primary-prior.primary,spec&&targets[0].noDrop?0:1);
    }
    if(dual){
      assert.equal(last.drop.secondary-prior.secondary,spec?(deck.off.noDrop?0:1):group===5?0:1);
      if(group===5 || (spec&&test.firstReload)){
        assert.equal(test.reloadInputs,2);
        assert.equal(last.spent,test.firstReload.spent,'primary disturbed by tube refill');
        if(!spec||targets[1].roundGate)assert(test.reload.some(s=>s.frame>test.firstReload.frame&&s.art?.[1].shell),'missing mixed tube refill');
        assert(test.reload.some(s=>s.frame>test.firstReload.frame&&s.art?.[1].moving),'missing second hand');
      }
      if(group===4 || (spec?dockPair:batch.profiles[initial.art[0].id]?.mechanism==='grip'))for(const hand of [0,1]){
        assert(test.reload.some(s=>s.art?.[hand].atWaist&&s.art[hand].fresh&&s.art[hand].rack)
          || (spec&&last.art[hand].seating>initial.art[hand].seating),
          'missing dock hand '+hand);
      }
    }
    if(group>5){
      for(let j=0;j<initial.art.length;j++){
        assert(test.reload.some(s=>s.art[j].moving && (s.art[j].fresh || !s.art[j].magVisible || s.art[j].discarded)), 'unobserved magazine '+j);
        assert(!last.art[j].moving && last.art[j].magVisible && !last.art[j].rack,'magazine did not return');
      }
      assert.equal(last.drop.limited,0);
    }
    if(spec){
      assert.equal(last.drop.limited-prior.limited,0);
      assert.equal(last.drop.impacts-prior.impacts,expected,'one first contact per approved discard');
      assert.equal(last.drop.cancelled-prior.cancelled,0,'unplanned interrupted discard');
      assert(last.mem.isolated>initial.mem.isolated,'replay lost input ownership');
      assert(last.travel && last.travel.count>0 && last.travel.last>initial.frame && !last.travel.bad,
        'missing live reload joint measurements '+JSON.stringify(last.travel));
      for(const [i,a] of last.art.entries()){
        assert(!a.moving && !a.rack && !a.cell,'stale movement '+a.id);
        const b=a.bore;
        if(!targets[i].native) {
          assert(b?.samples>(initial.art[i].bore?.samples||0),a.id+' no measured muzzle');
          assert(b.bad===0&&b.birth<=0.25&&b.peak<=0.25&&b.flash<=0.25,a.id+' muzzle '+JSON.stringify(b));
        }
        assert(test.reload.some(s=>s.art?.[i]?.moving)||a.shifted>initial.art[i].shifted,a.id+' missing moving parts');
        assert(a.shifted>initial.art[i].shifted,a.id+' no visible movement in the reload');
        if(spec.machine) {
          for (const snap of [initial,last]) {
            const blade=snap.blade;
            assert(blade?.equipped && blade.tracked===1,'missing blade observation '+JSON.stringify(blade));
            assert.equal(blade.borrowed,!spec.bladeControl,'blade alias identity');
            assert.equal(blade.canonical,!!spec.bladeControl,'independent weapon identity');
            assert.equal(blade.shown,spec.bladeControl?1:0,'aliased / real blade visibility');
          }
          assert.equal(a.casing,'加强弹壳','guitar conversion');
          assert(a.ports>initial.art[i].ports,'no machine gun ejection');
        } else if(atlas[a.id].classification.shellEjectionTiming==='none'){
          assert.equal(a.ports,initial.art[i].ports,a.id+' ejected while suppressed');
          assert.equal(a.casing,'none',a.id+' case policy missing');
        }
        if(b?.marked>0)assert(b.livePin<=.25 && b.liveBirth<=.25 && b.bad===0,a.id+' active barrel drift');
        // Native multi-emitter timelines need their own proof. Only compare
        // like-for-like on the calibrated standard route after the paint.
        if(b?.painted>0 && !targets[i].native)
          assert(b.postPin<=.25 && b.postFlash<=.25,a.id+' post-pose drift '+JSON.stringify(b));
        if(['枪-手枪-P90','枪-长枪-M4A1','枪-长枪-M249'].includes(a.id)){
          assert(b?.painted>(initial.art[i].bore?.painted||0),a.id+' missing display-position receipt');
        }
        assert(a.cupFrames>=0&&!a.supported,a.id+' holster not released');
        if(targets[i].roundGate && !targets[i].native && targets[i].capacity>1 && (!spec.lastRound||targets[i].noDrop))
          assert(a.loaded>initial.art[i].loaded,a.id+' no exposed round');
        if(!targets[i].noDrop&&!targets[i].roundGate)
          assert(a.entered>initial.art[i].entered,a.id+' missing replacement magazine');
      }
    }
    if(rifle&&group===3)assert(test.reload.some(s=>s.art?.[0]?.cover>45),'belt cover');
    assert(last.spent<Math.max(...test.fire.map(s=>s.spent)),'ammo not restored');
    if(dual)assert(last.off<Math.max(...test.fire.map(s=>s.off)),'off hand ammo not restored');
  }
  async function observeEmitter(mode,index){
    const gun=deck.long[index],name=gun.name;
    if((await world()).hero.attackMode!==mode)await key('key:52',5);
    const ready=w=>!w.paused&&w.hero.state==='长枪站立'&&w.hero.gunPose?.ready&&!w.hero.reloading;
    await wait(ready,'pose');
    await key('right',2);
    await wait(w=>ready(w)&&w.hero.direction==='右','turn');
    await delay(300);
    const xl=name.includes('XL2');
    if(xl && spec.ray){
      await key('weapon_transform',3);
      await delay(360);
    }
    const v=await world(),before=v.hero.combatResources;
    assert.equal(before.longGun.name,name);
    assert(v.hero.gunArt[0].texture);
    assert.equal(v.hero.gunArt[0].id,gun.id);
    if(xl)assert.equal(before.longGun.rayMode,!!spec.ray&&name==='XL2 死亡激光枪');
    assert(spec.emitter && mode==='长枪' && gun.native && name.match(/XL2|D-12|A-24/));
    assert(v.hero.gunMemory.isolated>0);
    const entry={name,slot:gun.id,before:before.longGun.shot,ray:!!before.longGun.rayMode,origin:[v.hero.x,v.hero.z],projectiles:[],beams:0,after:0};
    report.shots.push(entry);save();
    await snap('sam'+index+'-ready');
    const hold=xl?16:name.includes('D-12')?13:5;
    const seen=new Set();let snapped=false,done=false;
    await act('hold_mask',{mask:16,durationFrames:hold});
    try{
      const start=Date.now();
      while(Date.now()-start<8500){
        const w=await world(),d=w.hero.combatResources;
        assert.equal(d.longGun.name,name);
        entry.after=d.longGun.shot;
        entry.beams=Math.max(entry.beams,d.visibleBeams);
        for(const t of d.projectiles){
          if(seen.has(t.id))continue;
          seen.add(t.id);entry.projectiles.push({t:t.type,x:t.x,y:t.y,frame:d.gameFrame});
        }
        if(!snapped&&(d.visibleBeams||d.projectiles.length)){
          snapped=true;await snap('sam'+index+'-live');
        }
        if(d.gameFrame-before.gameFrame>hold+40&&!d.projectiles.length&&!d.visibleBeams){done=true;break;}
        await delay(12);
      }
    }finally{await act('release_all');}
    const paid=entry.after-entry.before;
    console.log(name,paid,'rounds',entry.projectiles.map(t=>t.t),'beams',entry.beams);
    save();assert(done&&paid>0);
    if(entry.ray)assert(entry.beams>0&&paid%2===0&&!entry.projectiles.some(t=>t.t==='XL2慢光脉冲弹'));
    else{
      if(xl){
        const pulses=entry.projectiles.filter(t=>t.t==='XL2慢光脉冲弹');
        assert(pulses.length>=2&&paid>=pulses.length);
        assert(pulses.some(t=>Math.abs(pulses[0].y-t.y)>2));
      }
      else assert(entry.projectiles.length>0);
    }
    await wait(ready,'post shot');
    await delay(450);
    await key('reload',3);
    await wait(w=>w.hero.reloading,'reload');
    await snap('sam'+index+'-reload');
    await wait(w=>ready(w)&&w.hero.combatResources.longGun.shot<entry.after,'ammo');
    entry.returned=true;
    save();
  }
  let entered=false,passed=false;
  try{
    console.log('run',spec?.name||group,slot,runDir);save();
    G.assertNoLauncherBeforeMutation();
    const start=await call('session_start',{slot,runtimeMode:'isolated_candidate',allowHeadlessFallback:true,bootTimeoutMs:80000,enterTimeoutMs:100000});
    entered=true;assert.equal(start.slot,slot);assert.equal(start.runtimeMode,'isolated_candidate');
    assert.equal(start.runtimeIdentity.processPath.toLowerCase(),identity.processPath.toLowerCase());
    for(const k of ['coreSha256','buildIdentity','payloadClosure']){assert.equal(start.runtimeIdentity[k]?.toUpperCase(),identity[k].toUpperCase());report[k]=identity[k];}
    const v=await world();report.gunData=v.hero.gunData;
    assert(report.gunData?.ready && report.gunData.count===417 && report.gunData.count===Object.keys(atlas).length && report.gunData.generation===1,'gun table was not installed exactly once');
    report.stage=v.scene.stageFlag;console.log('entered',report.stage,start.corePid);save();
    assert.equal(report.stage,'房间');await wait(w=>!w.paused&&w.frame>v.frame+65,'initial admission',24000);
    if(spec?.blade)await exerciseBlade();
    if(spec?.cycles){
      // Bounded real navigation in one isolated process. Query private
      // bytes of the verified core, not all players or the launcher UI.
      assert(Number.isSafeInteger(start.corePid)&&start.corePid>0);
      assert(Number.isSafeInteger(spec.cycles)&&spec.cycles>0&&spec.cycles<=16);
      const pid=start.corePid;
      const track=report.cycles=[];
      async function sample(scene,iteration,code,mode){
        if((await world()).hero.attackMode!==mode)await key(code,4);
        await wait(w=>w.scene.stageFlag===scene&&!w.paused&&w.hero.present&&
          w.hero.attackMode===mode && (mode==='空手'||w.hero.gunPose?.ready),mode+' in '+scene);
        await delay(mode==='空手'?900:470);
        const v=await world(),h=v.hero,m=h.gunMemory;
        const record={scene,iteration,mode,frame:v.frame,mem:m,art:h.gunArt,placements:h.gunPlacements};
        if(mode==='空手'){
          record.privateBytes=Number(require('node:child_process').execFileSync('powershell.exe',
            ['-NoProfile','-NonInteractive','-Command','(Get-Process -Id '+pid+' -ErrorAction Stop).PrivateMemorySize64'],
            {encoding:'utf8',windowsHide:true,timeout:12000}).trim());
          assert(Number.isSafeInteger(record.privateBytes)&&record.privateBytes>0);
        }
        track.push(record);save();
        assert.equal(v.scene.stageFlag,scene);
        assert.equal(h.attackMode,mode);
        assert(Number.isFinite(m.bytes) && m.live===m.created-m.freed);
        assert(m.live>=0&&m.live<=2 && m.bytes>=0,'bitmap retirement '+JSON.stringify(m));
        assert(record.placements.every(p=>!p.dual));
        if(mode==='空手'){assert.equal(m.live,0,'inactive bitmap '+JSON.stringify(m));assert.equal(m.bytes,0);}
        else {
          assert.equal(m.live,mode==='双枪'?2:1,'unexpected armed bitmap '+JSON.stringify(m));
          assert(record.art.every(p=>p.texture));
        }
        if(iteration===0 || iteration===spec.cycles)await snap('visit-'+iteration+'-'+code.slice(4));
      }
      for(let n=0;n<=spec.cycles;n++){
        const dest=n%2?'gym':'dormitory',scene=n%2?'健身房':'房间';
        if(n){
          await call('panel_open',{panel:'map',timeoutMs:12000});
          const end=Date.now()+14500;let spot;
          do{
            const matches=(await call('web_snapshot',{maxElements:460})).elements.filter(
              e=>e.tag==='button' && e.data?.['hotspot-id']===dest && !e.disabled);
            if(matches.length===1){spot=matches[0];break;}
            await delay(340);
          }while(Date.now()<end);
          if(!spot){await call('panel_close');throw Error('missing base selection '+dest);}
          await call('web_act',{action:'click',ref:spot.ref});
          const v=await wait(w=>w.scene.stageFlag===scene && !w.paused && w.hero.present,'arrive '+dest,22000);
          await wait(w=>w.scene.stageFlag===scene && !w.paused && w.frame>v.frame+69,'settle '+dest,18000);
        }
        await sample(scene,n,'key:52','长枪');
        await sample(scene,n,'key:51',deck.off?'双枪':'手枪');
        await sample(scene,n,'key:49','空手');
        // Leave while armed as well as after a cold return to the idle pose.
        await sample(scene,n,'key:52','长枪');
        console.log('cycle',n,scene,track.at(-1).mem.created,track.at(-1).mem.freed,track.at(-2).privateBytes);
      }
    }
    if(spec?.carry){
      // Never infer holstered visibility from a different equipment item.
      const moves=[];
      for(const [code,mode] of [['key:52','长枪'],['key:51',deck.off?'双枪':'手枪'],['key:49','空手'],['key:52','长枪']]){
        if((await world()).hero.attackMode!==mode)await key(code,4);
        await wait(w=>!w.paused && w.hero.attackMode===mode,'switch to '+mode);
        await delay(450);
        // attackMode changes before the new held clips exist. Verify
        // ownership only after the switch animation actually settled.
        const view=await wait(w=>!w.paused && w.hero.attackMode===mode && w.hero.state===mode+'站立' &&
          (mode==='空手' || w.hero.gunPose?.ready),'settle carried weapons '+mode);
        const mark='carry-'+(moves.length+1);
        moves.push({mode,state:view.hero.state,frame:view.frame,prefix:mark,mem:view.hero.gunMemory,
          art:view.hero.gunArt,placements:view.hero.gunPlacements||[]});
        report.carry=moves;save();await snap(mark);
      }
      for(const m of moves){
        assert(m.placements.every(p=>!p.dual),'static/dynamic overlap');
        assert(m.mem?.live<=2 && m.mem?.live>=0,'unretired held texture');
      }
      if(spec.inspection){
        for(const [i,t] of [deck.long[0],deck.side[0],deck.off].entries()){
          if(!t)continue;
          const slot=['长枪','手枪','手枪2'][i];
          const samples=moves.map(m=>m.placements.find(v=>v.visible && v.id===t.id &&
            (v.slot===slot+'_引用'||v.ref===slot+'_引用'||v.ref.startsWith(slot+'_引用#'))));
          // Independent publication of the two installations is essential
          // even when the primary and secondary use identical art IDs.
          for(const pose of [true,false]){
            assert(samples.some(v=>v&&v.draw&&v.dyn===pose&&v.equipped===t.mods.join('|')),
              slot+' '+(pose?'carried to active':'active to carried')+' attachment mismatch '+JSON.stringify(samples));
          }
        }
      }
      if(deck.long[0]?.mods.length)assert(moves.slice(1,3).some(x=>x.placements.some(v=>v.id===deck.long[0].id&&v.st&&v.draw)),
        'carried rifle missing static components');
      assert(moves[3].placements.some(v=>v.dyn && v.id===deck.long[0].id && v.mark),'active rifle did not retake ownership');
    }
    if(spec?.emitter){
      assert.equal(deck.side.length,0);
      await act('move_to',{x:192,z:397,run:true,tolerance:12});
      await wait(w=>!w.hero.navActive&&w.hero.x<220,'lane');
      await delay(400);
    }
    if(spec){
      for(const list of [deck.long,deck.side]){
        for(let j=0;j<list.length;j++){
          const x=list[j];
          if(j>0)await swap(list[j-1],x,deck.queue.indexOf(x),x.slot);
          if(spec.emitter)await observeEmitter(x.slot,j);
          else await exercise(x.slot==='手枪'&&deck.off?'双枪':x.slot,j);
        }
      }
    }else{
    await exercise('长枪');
    if(group>5){
      const guns=racks[group-6].rifles;
      for(let i=1;i<guns.length;i++){
        await swap(guns[i-1][0],guns[i][0],i-1);
        await exercise('长枪',i);
      }
    }
    await exercise(group>=4?'双枪':'手枪');
    }
    assert.deepEqual(inputs(),report.inputs);passed=true;
  }catch(e){report.failure=String(e).slice(0,1000);save();if(entered)await snap('stopped');throw e;}
  finally{
    try{
      if(entered){
        await act('release_all').catch(()=>{report.releaseUnconfirmed=true;});
        const end=await call('session_save_and_exit',{timeoutMs:45000});
        report.exit={clean:end.exitedCleanly,shadow:end.saveAndExitResult?.shadowConfirmed,protected:end.playerSaveIntegrity?.ok};
        assert(Object.values(report.exit).every(Boolean),'unverified exit');
      }else if(client.orchestrator.activeSession)await client.orchestrator.shutdownSession({forceOnTimeout:false});
      G.assertNoLauncherBeforeMutation();
      const end=G.releaseGenericClone({preparation,collateralBefore,appData,lock});
      assert(end.release.backupsVerified&&end.release.targetEnd.slot===slot&&preparation.targetBefore.artifacts.length===0);
      if(passed){
        G.assertNoLauncherBeforeMutation();
        assert(load('cf7-agent/save-manager').deleteAgentSave({projectRoot:root,slot}).ok);
        report.cloneDisposed=!fs.existsSync(path.join(root,'saves',slot+'.json'));
      }
      report.passed=passed&&report.cloneDisposed&&!report.releaseUnconfirmed;
    }finally{save();console.log('result',!!report.passed,report.exit);}
  }
  assert(report.passed);
}
module.exports={run};
if(require.main===module)(async()=>{
  if(process.argv[4]==='--series'){
    const tasks=JSON.parse(fs.readFileSync(process.argv[5],'utf8').replace(/^\uFEFF/,''));
    const failed=[];
    for(const spec of tasks){
      try{await run(process.argv[2],process.argv[3],1,spec);}
      catch(error){
        // Retain the failed receipt and slot. Every next session repeats
        // the runtime and save-universe guards before any mutation.
        failed.push([spec.name,error.message.slice(0,270)]);
        console.error('FAILED',failed.at(-1));
        if(!process.argv.includes('--continue'))throw error;
      }
    }
    console.log('complete',tasks.length,JSON.stringify(failed));
    if(failed.length)process.exitCode=1;
  }else for(const x of process.argv.slice(4))await run(process.argv[2],process.argv[3],Number(x));
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
