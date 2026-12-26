'use strict';
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const {randomBytes,createHash}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const batch=require('./batch32.json');
const {fixture,loadouts,racks}=require('./kit.cjs');
async function run(root,seedSlot,group){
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
  const inputs=()=>Object.fromEntries(['scripts/asLoader.swf','scripts/asLoaderShared.swf','scripts/asLoaderLogic.swf','flashswf/arts/things.swf','flashswf/arts/new/变体武器.swf','flashswf/arts/things0.swf','flashswf/arts/new/3XD的素材.swf','flashswf/arts/new/原体融合生物.swf','tools/gun-performance/kit.cjs','tools/gun-performance/batch32.json'].map(f=>[f,createHash('sha256').update(fs.readFileSync(path.join(root,f))).digest('hex')]));
  const report={version:'wave32',group,slot,candidate:path.basename(candidateRoot),inputs:inputs(),passed:false,shots:[]};
  fs.mkdirSync(path.dirname(runDir),{recursive:true});fs.mkdirSync(runDir);
  const save=()=>fs.writeFileSync(path.join(runDir,'summary.json'),JSON.stringify(report,null,2));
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
        transformJson(d){fixture(d,group);d.lastSaved=G.formatLocalSaveTimestamp();return d;}});
    } catch(e){C.releaseCloneLock(lock);throw e;}
  }});
  const act=(act,options={})=>call('world_act',{act,...options});
  const key=(key,durationFrames=3)=>act('tap_key',{key,durationFrames});
  const world=async()=>{const w=(await call('world_snapshot')).data;assert.equal(w.slot,slot);return w;};
  const row=w=>({frame:w.frame,mode:w.hero.attackMode,state:w.hero.state,paused:w.paused,ready:w.hero.gunPose?.ready,
    pos:w.hero.gunPose?.reloadPosition,spent:w.hero.gunPose?.mainSpent,off:w.hero.gunPose?.offSpent,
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
  async function swap(from,to,cell){
    // Use the normal workbench. Refuse an ambiguous selection or an old slot.
    // Equipment UI uses translated labels, world_snapshot uses XML identifiers.
    const label=n=>batch.profiles['枪-长枪-'+n].displayName;
    const isSlot=e=>e.data?.['slot-id']==='长枪';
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
      assert.equal(current.data['focus-name'],label(from));
      await click(current);
      // The visible tile only renders the level badge. The clone places
      // the two remaining rifles in physical backpack cells 0 and 1.
      const entry=await find(e=>e.data?.['candidate-key']?.startsWith('backpack:'+cell+':') && !e.disabled,to);
      await click(entry);
      await click(await find(e=>e.tag==='button' && (e.text==='装备'||e.text==='装备到长枪') && !e.disabled,'equip'));
      await find(e=>isSlot(e)&&e.data['focus-name']===label(to),'receipt '+to);
    }finally{await call('panel_close');}
    await wait(w=>!w.paused&&w.hero.combatResources?.longGun?.name===to,'equipped '+to);
    await delay(280);
  }
  async function exercise(mode,index=0){
    const rifle=mode==='长枪',dual=mode==='双枪',code=rifle?'key:52':'key:51';
    if((await world()).hero.attackMode!==mode)await key(code,5);
    const ready=w=>!w.paused&&w.hero.state===mode+'站立'&&w.hero.gunPose?.ready&&!w.hero.reloading;
    await wait(ready,mode+' ready');await key('right',2);
    const st=await wait(w=>ready(w)&&w.hero.direction==='右',mode+' standing');
    await delay(260);
    const initial=row(await world());
    const test={mode,initial,fire:[],reload:[]};report.shots.push(test);save();
    assert.equal(initial.art?.length,dual?2:1,JSON.stringify(initial));
    for(let i=0;i<initial.art.length;i++){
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
    const prefix=group>5&&rifle?'rifle'+index:rifle?'long':'side';
    test.prefix=prefix;await snap(prefix+'-ready');
    await act('hold_keys',{keys:dual?['attack','B']:['attack'],durationFrames:group>5?(dual?9:7):dual?14:rifle&&group===3?23:9});
    const start=Date.now(); let gotShot=false,took=false;
    while(Date.now()-start<5000){
      const s=row(await world());test.fire.push(s);
      if(s.spent>initial.spent)gotShot=true;
      if(!took&&s.art?.some(a=>a.moving && (!a.id.endsWith('Mossberg500') || a.pump<=112))){took=true;await snap(prefix+'-fire');}
      if(gotShot&&s.frame-test.fire[0].frame>25)break;
      await delay(16);
    }
    await act('release_all');
    await wait(ready,mode+' post shot');
    test.gotShot=gotShot;save();assert(gotShot,'firing failed');
    if(dual)assert(test.fire.some(s=>s.off>initial.off),'off hand did not fire');
    await delay(480);
    const expected=initial.art.filter(a=>!a.id.endsWith('Mossberg500')).length;
    const prior=initial.drop;
    assert(prior && prior.active===0,'missing or non-quiescent drop observer');
    await key('reload',3);
    test.reloadInputs=1;
    const reloadAt=Date.now();let seen=false,started=false,finished=false,shotCount=0; const captured=new Set();
    while(Date.now()-reloadAt<16000){
      const w=await world(),s=row(w);test.reload.push(s);
      if(s.reload)started=true;
      const part=s.art?.find(a=>a.moving);
      if(part){
        seen=true;
        const name=part.slot==='手枪2'?'off':'main';
        let aim='';
        if(part.shell)aim=name+'-shell';
        else if(part.atWaist)aim=name+'-seat';
        else if(s.drop.active && s.drop.released>prior.released && !(dual && (group===4 || batch.profiles[part.id]?.mechanism==='grip') && !captured.has(name+'-seat')))aim='fall-'+(s.drop.released-prior.released);
        else if(part.cover>49)aim='cover';
        else if(part.fresh)aim=name+'-new';
        if(aim && !captured.has(aim) && shotCount<5){
          captured.add(aim);shotCount++;
          await snap(prefix+'-'+aim);
        }
      }
      if(started&&ready(w)&&s.art?.every(a=>!a.moving)){
        // WeaponStateManager ends a mixed pair after the first refill when
        // the other gun still has rounds. Request the tube separately.
        if(dual && group===5 && test.reloadInputs===1){
          assert(s.spent<Math.max(...test.fire.map(x=>x.spent)));
          assert.equal(s.off,Math.max(...test.fire.map(x=>x.off)));
          assert.equal(s.drop.released-prior.released,1);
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
    await snap(prefix+'-after');
    console.log('drops',JSON.stringify(last.drop));
    Object.assign(test,{last,seen,started,finished});
    console.log(mode,initial.art.map(a=>a.id),{gotShot,seen,started,finished,spent:last.spent,off:last.off,reloadFrames:test.reload.length});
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
      else assert.equal(last.drop.primary-prior.primary,1);
    }
    if(dual){
      assert.equal(last.drop.secondary-prior.secondary,group===5?0:1);
      if(group===5){
        assert.equal(test.reloadInputs,2);
        assert.equal(last.spent,test.firstReload.spent,'primary disturbed by tube refill');
        assert(test.reload.some(s=>s.frame>test.firstReload.frame&&s.art?.[1].shell),'missing mixed tube refill');
      }
      if(group===4 || batch.profiles[initial.art[0].id]?.mechanism==='grip')for(const hand of [0,1]){
        assert(test.reload.some(s=>s.art?.[hand].atWaist&&s.art[hand].fresh&&s.art[hand].rack),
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
    if(rifle&&group===3)assert(test.reload.some(s=>s.art?.[0]?.cover>45),'belt cover');
    assert(last.spent<Math.max(...test.fire.map(s=>s.spent)),'ammo not restored');
    if(dual)assert(last.off<Math.max(...test.fire.map(s=>s.off)),'off hand ammo not restored');
  }
  let entered=false,passed=false;
  try{
    console.log('run',group,slot,runDir);save();
    G.assertNoLauncherBeforeMutation();
    const start=await call('session_start',{slot,runtimeMode:'isolated_candidate',allowHeadlessFallback:true,bootTimeoutMs:80000,enterTimeoutMs:100000});
    entered=true;assert.equal(start.slot,slot);assert.equal(start.runtimeMode,'isolated_candidate');
    assert.equal(start.runtimeIdentity.processPath.toLowerCase(),identity.processPath.toLowerCase());
    for(const k of ['coreSha256','buildIdentity','payloadClosure']){assert.equal(start.runtimeIdentity[k]?.toUpperCase(),identity[k].toUpperCase());report[k]=identity[k];}
    const v=await world();report.stage=v.scene.stageFlag;console.log('entered',report.stage,start.corePid);save();
    assert.equal(report.stage,'房间');await wait(w=>!w.paused&&w.frame>v.frame+65,'initial admission',24000);
    await exercise('长枪');
    if(group>5){
      const guns=racks[group-6].rifles;
      for(let i=1;i<guns.length;i++){
        await swap(guns[i-1][0],guns[i][0],i-1);
        await exercise('长枪',i);
      }
    }
    await exercise(group>=4?'双枪':'手枪');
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
  for(const x of process.argv.slice(4))await run(process.argv[2],process.argv[3],Number(x));
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
