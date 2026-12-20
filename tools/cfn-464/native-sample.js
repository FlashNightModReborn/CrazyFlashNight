#!/usr/bin/env node
'use strict';

// Local Windows only. Uses public AgentHarness calls and an owned HWND capture.
// Neither source execution nor a WebView screenshot is native Flash evidence.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const readline = require('readline');
const { spawn, execFileSync } = require('child_process');
const BASE = '090146ec153209ebb09f4f8e026ba5a710e90b82';
const BASE_TREE = '879e636c748d3802fc55ea0617b6f785e0c62f7f';
const AGENT_SLOT = /^cf7_agent_[A-Za-z0-9_-]{1,64}$/;
const BOOK_SLOT = /^bookrun_[A-Za-z0-9_-]{1,128}$/;
const SHA = /^[a-f0-9]{40}$/;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const json = p => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
const writeJson = (p, v) => fs.writeFileSync(p, JSON.stringify(v, null, 2) + '\n', 'utf8');
const digest = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const unwrap = r => r && r.data && r.data.frame !== undefined ? r.data : r;
const checked = (r, label) => {
  if (!r || r.ok === false || r.success === false) throw new Error(`${label}: ${JSON.stringify(r)}`);
  return r;
};
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const finite = n => typeof n === 'number' && Number.isFinite(n);

function assertAgentSlot(slot) {
  if (!AGENT_SLOT.test(slot || '')) throw new Error('Only an existing cf7_agent_* isolated seed is accepted.');
}

function validatePlan(plan) {
  if (!plan || plan.schema !== 'cfn464-native-cases.v1' || !Array.isArray(plan.cases) || !plan.cases.length) throw new Error('Invalid cases schema.');
  const ids = new Set();
  for (const c of plan.cases) {
    if (!/^[a-z0-9-]{1,28}$/.test(c.id || '') || ids.has(c.id)) throw new Error('Unsafe or duplicate case id.');
    ids.add(c.id);
    if (!c.stage || !Number.isInteger(c.subStage) || c.subStage < 0 || !Number.isInteger(c.wave) || c.wave < 0) throw new Error(`Invalid target: ${c.id}`);
    if (!c.entry || !['stage-select', 'bookshelf'].includes(c.entry.kind)) throw new Error(`No supported real UI entry: ${c.id}`);
    if (c.maxSeconds < 10 || c.maxSeconds > 900) throw new Error('maxSeconds must be in 10..900.');
    for (const step of c.prepareSteps || []) {
      if (step.kind !== 'web-click' || (!step.id && !step.text && !step.data)) throw new Error('prepareSteps only accepts observed web-click id/text/data; no eval or arbitrary business call.');
      if (step.waitMs !== undefined && (!Number.isInteger(step.waitMs) || step.waitMs < 0 || step.waitMs > 10000)) throw new Error('Invalid UI wait.');
    }
  }
  return plan;
}

function bookRunFromSave(doc) {
  return doc && doc.ext && doc.ext.bookRun;
}

function verifySlot(root, slot, origin, allowedBooks) {
  assertAgentSlot(origin);
  if (slot === origin) return {kind:'agent', slot};
  if (!BOOK_SLOT.test(slot || '')) throw new Error(`Foreign slot rejected: ${slot}`);
  const file = path.join(root, 'saves', slot + '.json');
  if (!fs.existsSync(file)) throw new Error(`Cannot prove bookrun origin: ${file}`);
  const proofBytes=fs.readFileSync(file);
  const run = bookRunFromSave(JSON.parse(proofBytes.toString('utf8').replace(/^\uFEFF/,'')));
  if (!run || run.originSlot !== origin || (run.slot !== undefined && run.slot !== slot)) throw new Error(`Foreign bookrun origin rejected: ${slot}`);
  allowedBooks.add(slot);
  const enrollment={};
  for(const key of ['slot','originSlot','bookId','routeId','seed','planSeed','startedAt']) if(run[key]!==undefined) enrollment[key]=run[key];
  const proof={kind:'existing_bookrun_derivation',slot,originSlot:origin,
    proofSha256:crypto.createHash('sha256').update(proofBytes).digest('hex'),enrollment};
  Object.defineProperty(proof,'archiveBytes',{value:proofBytes,enumerable:false});
  return proof;
}

function checkpointProof(file, slot, mapId, enrollment) {
  const bytes=fs.readFileSync(file);
  if(bytes.length<67 || bytes.length>8*1024*1024+65 || bytes[64]!==10) throw new Error('checkpoint_length_or_header');
  const actual=crypto.createHash('sha256').update(bytes.subarray(65)).digest('hex').toUpperCase();
  if(bytes.subarray(0,64).toString('ascii')!==actual) throw new Error('checkpoint_digest');
  const doc=JSON.parse(bytes.subarray(65).toString('utf8'));
  const run=bookRunFromSave(doc.snapshot);
  if(!enrollment || !run || enrollment.bookId!=='cf6-sting' || !doc.entry || doc.entry.v!==1 || doc.entry.mapId!==mapId) throw new Error('checkpoint_entry');
  for(const key of ['slot','originSlot','bookId','routeId','seed','startedAt']) {
    if(run[key]!==enrollment[key] || (key==='slot' && run[key]!==slot)) throw new Error('checkpoint_enrollment_'+key);
  }
  if(enrollment.planSeed!==undefined && run.planSeed!==enrollment.planSeed) throw new Error('checkpoint_plan_seed');
  return {payloadSha256:actual,mapId};
}

function verifyProtectedFiles(baseline, after, ownedOrigins, ownedEvidence=new Map()) {
  const violations = [];
  const allowedCreated = [];
  for (const [p, prev] of Object.entries(baseline.files)) {
    const now = after.files[p];
    if (!now || prev.sha256 !== now.sha256 || prev.size !== now.size) violations.push({path:p, type:now ? 'modified' : 'deleted'});
  }
  for (const [p, now] of Object.entries(after.files)) {
    if (baseline.files[p]) continue;
    const name = path.basename(p),relative=path.relative(baseline.projectRoot,p).split(path.sep).join('/');
    const checkpoint=/^saves\/book-checkpoints\/(bookrun_[0-9a-f]{24})\/(TUTORIAL|A(?:0[1-9]|1[0-9]|20))\.ckpt$/.exec(relative);
    const match = /^(bookrun_[A-Za-z0-9_-]+)(?:\.json(?:\.previous-[A-Za-z0-9_.-]+)?|\.sol|\.tombstone)$/.exec(name);
    const slot = checkpoint ? checkpoint[1] : match && match[1];
    const origin = slot && ownedOrigins.get(slot);
    if (!origin) { violations.push({path:p, type:'created_without_exact_owned_origin'}); continue; }
    const proof = path.join(baseline.projectRoot, 'saves', slot + '.json');
    let run;
    try { run = bookRunFromSave(json(proof)); } catch (_) {}
    const archived=ownedEvidence.get(slot);
    if(!run && archived) run=archived.enrollment;
    if (!run || run.originSlot !== origin || !AGENT_SLOT.test(origin) || (run.slot !== undefined && run.slot !== slot)) {
      violations.push({path:p, type:'created_bookrun_provenance_missing'});
    } else {
      let extra={};
      try {
        if(checkpoint) extra=checkpointProof(p,slot,checkpoint[2],archived ? archived.enrollment : run);
        if(name===slot+'.tombstone') {
          if(relative!==`saves/${slot}.tombstone` || !archived) throw new Error('unarchived_tombstone');
          const parent=json(path.join(baseline.projectRoot,'saves',origin+'.json'));
          const shelf=parent.ext && parent.ext.bookshelf;
          if(bookRunFromSave(parent) || !shelf || shelf.lastRun!==slot || shelf.active!=null || !json(p).deletedAt) throw new Error('tombstone_missing_origin_settlement');
          extra={retiredByOrigin:true};
        }
        allowedCreated.push({path:p,sha256:now.sha256,slot,exactOrigin:origin,
          proofSha256:archived ? archived.proofSha256 : digest(proof),...extra});
      } catch(e) {violations.push({path:p,type:e.message});}
    }
  }
  return {ok:violations.length === 0, protectedExisting:Object.keys(baseline.files).length, allowedCreated, violations};
}

function sceneKey(w) {
  return `${w.scene && w.scene.stageName || ''}|${w.wave ? w.wave.subStage : '?'}|${w.slot || ''}`;
}
function targetScene(w, c) { return !!(w.scene && w.scene.stageName === c.stage && w.wave && w.wave.subStage === c.subStage); }
function enemies(w) { return (w.units || []).filter(u => u.faction === 'enemy' && u.hp > 0); }
function birthTransition(prev, now, c) {
  if (!targetScene(now, c) || now.wave.index !== c.wave) return null;
  const same = prev && sceneKey(prev) === sceneKey(now);
  const knownBefore = same && (prev.wave.index < c.wave || prev.wave.committed < now.wave.committed || enemies(prev).length === 0);
  const ids = new Set(same ? enemies(prev).map(u => u.id) : []);
  const born = enemies(now).filter(u => !ids.has(u.id));
  if (!born.length || (same && prev.wave.index === c.wave && prev.wave.committed === now.wave.committed && enemies(prev).length)) return null;
  return {targetFrame:now.frame, lowerFrame:knownBefore && finite(prev.frame) ? prev.frame + 1 : null,
    upperFrame:now.frame, observedIds:born.map(u => u.id), firstBirthBounded:!!knownBefore,
    reason:knownBefore ? 'birth between consecutive world observations' : 'target already populated at first observation; exact first birth unproved'};
}

function captureTiming(before, after, event) {
  const issues = [];
  const same = sceneKey(before) === sceneKey(after);
  if (!same) issues.push('scene_changed_during_capture');
  if (!finite(before.frame) || !finite(after.frame) || after.frame < before.frame) issues.push('game_frame_reset_or_missing');
  const skew = finite(before.frame) && finite(event.targetFrame) ? before.frame - event.targetFrame : null;
  const span = finite(before.frame) && finite(after.frame) ? after.frame - before.frame : null;
  if (skew !== 0 || span !== 0) issues.push('capture_not_at_single_target_game_frame');
  if (event.firstBirthBounded === false || event.lowerFrame === null || (finite(event.upperFrame) && event.upperFrame - event.lowerFrame > 0)) issues.push('transition_not_bounded_to_one_game_frame');
  return {targetGameFrame:event.targetFrame, beforeGameFrame:before.frame, afterGameFrame:after.frame,
    skewFrames:skew, captureSpanFrames:span, transitionLower:event.lowerFrame, transitionUpper:event.upperFrame,
    renderFrameExact:false, issues, grade:issues.length ? 'red' : 'amber',
    note:'gameFrame is the game timer; PrintWindow has no renderer fence. Even equal gameFrame is not proof of an exact Flash render frame.'};
}

function completeness(samples,c) {
  const required=['first-spawn','plus-15'];
  if(c.requireDialogue) required.push('dialogue-before-last-advance','dialogue-end');
  return required.filter(kind=>!samples.some(s=>s.kind===kind));
}

class WindowCapture {
  constructor(corePid, executable, out) {
    this.pending = new Map(); this.seq = 0;
    this.child = spawn('powershell.exe', ['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(__dirname,'native-window-capture.ps1'),
      '-CorePid',String(corePid),'-ExpectedExecutable',executable,'-OutputDirectory',out], {stdio:['pipe','pipe','pipe'],windowsHide:true});
    this.ready = new Promise((resolve, reject) => {
      this.readyReject = reject;
      const timer = setTimeout(() => reject(new Error('Owned-window capture startup timed out.')), 20000);
      this.child.once('error', reject);
      readline.createInterface({input:this.child.stdout}).on('line', line => {
        let r; try { r = JSON.parse(line.replace(/^\uFEFF/,'')); } catch (_) { return; }
        if (r.ready) { clearTimeout(timer); this.identity = r; resolve(r); return; }
        const p = this.pending.get(r.id);
        if(r.pixels){if(p?.onPixels)p.onPixels(r);return;}
        if (p) { clearTimeout(p.timer); this.pending.delete(r.id); r.ok ? p.resolve(r) : p.reject(new Error(r.error)); }
      });
      this.child.once('exit', code => {
        clearTimeout(timer); reject(new Error(`Owned-window capture exited: ${code}`));
        for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error('Capture process exited.')); }
        this.pending.clear();
      });
    });
    this.child.stderr.on('data', data => { this.lastError = String(data).slice(-4000); });
  }
  async take(basename,onPixels) {
    await this.ready;
    const id = String(++this.seq);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('Owned-window screenshot timed out.')); }, 15000);
      this.pending.set(id, {resolve,reject,timer,onPixels});
      this.child.stdin.write(JSON.stringify({id,basename}) + '\n');
    });
  }
  close() { if (!this.child.stdin.destroyed) this.child.stdin.end(JSON.stringify({action:'close'})+'\n'); }
}

function matchElement(e, spec) {
  if (e.disabled) return false;
  if (spec.id && e.id !== spec.id) return false;
  if (spec.text && e.text !== spec.text) return false;
  return Object.entries(spec.data || {}).every(([k,v]) => e.data && e.data[k] === v);
}
async function clickObserved(orch, spec, ms=15000) {
  const end = Date.now()+ms;
  let last;
  while (Date.now()<end) {
    last = await orch.webSnapshot({maxElements:500});
    const matches = (last.elements || []).filter(e => matchElement(e,spec));
    if (matches.length === 1) {
      const response=await orch.webAct({action:'click',ref:matches[0].ref});
      // The stage picker may re-render between a snapshot and click.
      // Re-resolve the exact, enabled control only after an explicit stale-ref rejection.
      if (spec.data?.difficulty && response?.success===false && response.error==='target_element_not_found'
        && response.activePanel==='stage-select' && last.activePanel==='stage-select') {
        await delay(180);
        continue;
      }
      return checked(response, 'web click');
    }
    if (matches.length > 1) throw new Error(`Ambiguous observed UI control: ${JSON.stringify(spec)}`);
    await delay(100);
  }
  throw new Error(`navigation_blocked: visible enabled control missing ${JSON.stringify(spec)}; panel=${last && last.activePanel}`);
}

async function enterCase(orch, c) {
  if (c.entry.kind === 'stage-select') {
    checked(await orch.worldAct({act:'open_panel',panel:'stage-select',frameLabel:c.entry.frameLabel,returnFrameLabel:c.entry.frameLabel}), 'stage selector');
    await clickObserved(orch, {data:{'stage-name':c.stage,'entry-kind':'difficulty'}});
    await delay(300);
    // The tracked renderer's programmatic click opens the inspector (MouseEvent.detail=0).
    await clickObserved(orch, {data:{'stage-name':c.stage,'difficulty':c.entry.difficulty}});
    // Newer focus layouts separate picking difficulty from entering. Only click an observed CTA.
    const web = await orch.webSnapshot({maxElements:500});
    const enter = (web.elements || []).find(e => e.id === 'stage-focus-enter' && !e.disabled);
    if (enter) checked(await orch.webAct({action:'click',ref:enter.ref}), 'stage enter');
  } else {
    checked(await orch.panelOpen({panel:'bookshelf'}), 'bookshelf open');
    await clickObserved(orch, {data:{tab:'adventures'}});
    await clickObserved(orch, {data:{adventure:c.entry.adventure}});
    await clickObserved(orch, {data:{'action-cmd':'play'}});
  }
  for (const step of c.prepareSteps || []) {
    await clickObserved(orch, step);
    if (step.waitMs) await delay(step.waitMs);
  }
}

async function returnToOrigin(orch, snapshot, origin, c) {
  let before=await snapshot();
  // A map request during scene reveal can defer indefinitely and retire presentation.
  // Wait for authored intro, combat or dialogue; only the observed comic may advance here.
  for(let i=0;i<100 && BOOK_SLOT.test(before.slot) && before.scene?.inCombat && !before.wave && !before.dialogue?.active;i++){
    if(i%5===0){
      const v=await orch.webSnapshot({maxElements:500});
      const next=(v.elements||[]).filter(e=>!e.disabled&&e.data?.comic==='continue');
      if(next.length===1)checked(await orch.webAct({action:'click',ref:next[0].ref}),'finish comic');
    }
    await delay(140);before=await snapshot();
  }
  if(BOOK_SLOT.test(before.slot)&&before.scene?.inCombat&&!before.wave&&!before.dialogue?.active)throw new Error('No map during scene reveal');
  if(before.slot===origin) return {ok:true,needed:false,slot:origin};
  if(!BOOK_SLOT.test(before.slot||'') || c.entry.kind!=='bookshelf') throw new Error('Cannot exit a non-owned/non-book scene.');
  checked(await orch.worldAct({act:'release_all'}),'release bookrun input');
  // BookshelfPanelService.openForAgent rejects in-run opens. Use the actual map
  // return control: _root.返回基地 -> BookRunService.requestReturn -> return UI.
  checked(await orch.panelOpen({panel:'map'}),'open ordinary map return');
  await clickObserved(orch,{id:'map-return-base'});
  const deadline=Date.now()+30000;
  let after,clickedReturn=false,selectedTab=false,selectedAdventure=false;
  while(Date.now()<deadline) {
    try {
      after=await snapshot();
    } catch(e) {
      // The owned file may be retired before Flash switches back to the origin.
      // Wait read-only. Mismatched proofs are always fatal.
      if (!e.message.startsWith('Cannot prove bookrun origin: ') ||
          path.basename(e.message.slice('Cannot prove bookrun origin: '.length))!==before.slot+'.json') throw e;
      await delay(200); continue;
    }
    if(after.slot===origin && after.worldPresent && after.hero && after.hero.present) {
      return {ok:true,needed:true,from:before.slot,to:origin,method:'observed_map_then_bookshelf_return',clickedReturn,after};
    }
    if (!after.slot || after.slot===origin) {await delay(100); continue;}
    if (after.slot!==before.slot) throw new Error('Book changed while returning to origin.');
    const web=await orch.webSnapshot({maxElements:500});
    const elements=(web.elements || []).filter(e=>!e.disabled);
    const returning=elements.filter(e=>e.data && e.data['action-cmd']==='return');
    if(!clickedReturn && returning.length===1) {
      checked(await orch.webAct({action:'click',ref:returning[0].ref}),'owned bookshelf return');clickedReturn=true;
    } else if(!clickedReturn && !selectedTab && after.slot===before.slot && Date.now()>deadline-24500) {
      const tab=elements.find(e=>e.data && e.data.tab==='adventures');
      if(tab) {checked(await orch.webAct({action:'click',ref:tab.ref}),'return adventures tab');selectedTab=true;}
    } else if(!clickedReturn && !selectedAdventure && after.slot===before.slot && Date.now()>deadline-23300) {
      const entry=elements.find(e=>e.data && e.data.adventure===c.entry.adventure);
      if(entry) {checked(await orch.webAct({action:'click',ref:entry.ref}),'return owned adventure');selectedAdventure=true;}
    }
    await delay(100);
  }
  throw new Error(`Return-to-origin not confirmed; current slot=${after && after.slot}`);
}

async function navigate(orch, w, c, counter,policy={},cfMaps=[]) {
  // Host-owned action: AgentHarnessController.HandleWorldActAsync intercepts this
  // before the general AS2 dispatch and invokes the real NativeDialogue Enter path.
  if (w.dialogue && w.dialogue.active) {
    const reply=checked(await orch.worldAct({act:'advance_dialogue',expectedSlot:w.slot}), 'advance dialogue');
    if(BOOK_SLOT.test(w.slot)&&reply.provedBookSlot!==w.slot) throw new Error('book dialogue proof mismatch');
    return reply;
  }
  // Comics are real visible controls; no arbitrary page script or business API calls.
  if (counter % 8 === 0) {
    const web = await orch.webSnapshot({maxElements:100});
    const next = (web.elements || []).find(e => e.data && e.data.comic === 'continue' && !e.disabled);
    if (next) return checked(await orch.webAct({action:'click',ref:next.ref}), 'comic continue');
  }
  if (!w.hero || !w.hero.present || !w.scene || !w.scene.inCombat) return;
  if (w.hero.hp <= 0) throw new Error('navigation_blocked: isolated hero died before target capture.');
  // Wait for a ready wave before acting. Book assistance is limited to setup waves below.
  const hero=w.hero, wave=w.wave, x=hero.x, z=hero.z;
  const act=(act,params={})=>orch.worldAct({act,...params}).then(r=>checked(r,act));
  const move=(tx,tz,tol=13,run=true)=>act('move_to',{x:tx,z:tz,tolerance:tol,run,maxFrames:45});
  const hold=(mask,durationFrames=11)=>act('hold_mask',{mask,durationFrames});
  if(!wave)return;
  if(c.id==='cf6-fixed' && wave.subStage===0 && !wave.finished)return;
  if (targetScene(w,c) && wave.index>=c.wave) return;
  if (wave.finished) {
    await act('release_all');
    if(c.id==='cf6-fixed') {
      const map=cfMaps[wave.subStage], mech=map?.mechanism;
      const gate=mech?.traversal?.depart?.gate || mech?.guidePoint;
      if(gate){
        if(Math.abs(x-gate.x)<30&&Math.abs(z-gate.z)<28){
          if(mech.guidePoint)return act('tap_key',{key:'right',durationFrames:12});
          return act('release_all');
        }
        return move(gate.x,gate.z,12);
      }
    }
    const ds=(w.doors||[]).filter(d=>finite(d.x)&&d.x>0).sort((a,b)=>b.x-a.x);
    const d=ds[0], tx=d?.x||w.bounds.xmax-10, tz=finite(w.bounds?.ymax)&&d?.y===w.bounds?.ymin?Math.min(w.bounds.ymax-16,Math.max(d.y+110,z)):d?.y||z;
    if(x>tx-45 && Math.abs(z-tz)<38) return act('tap_key',{key:'right',durationFrames:13});
    return move(tx,tz,13);
  }
  // Only prepare earlier book waves. Neither target wave nor normal park play is assisted.
  const fixed=c.id==='cf6-fixed' && wave.subStage>0 && wave.subStage<6;
  const campus=c.id==='campus-right' && wave.subStage===0 && wave.index===0;
  if (policy.assist===true && /^bookrun_[0-9a-f]{24}$/.test(w.slot) && w.scene.stageName===c.stage && (fixed||campus)) {
    const intent={expectedSlot:w.slot,expectedStage:w.scene.stageName,expectedSubStage:wave.subStage,expectedWave:wave.index};
    const assist=async kind=>{
      const res=await orch.worldAct({act:kind,...intent});
      policy.record?.({utc:new Date().toISOString(),act:kind,...intent,reply:res});
      if(res?.error==='assist_precondition_failed')return;
      checked(res,kind);
      if(res.provedBookSlot!==w.slot || res.wave.subStage!==wave.subStage || res.wave.index!==wave.index)
        throw new Error('assist receipt mismatch');
    };
    if(hero.hp<hero.maxHp*0.88)await assist('assist_heal');
    if(campus) {
      // Alternate the approach lane if contact repeatedly stops the run to the right.
      if (policy.bestX===undefined || x>policy.bestX+32) {
        policy.bestX=x; policy.laneFrame=w.frame;
      } else if(w.frame-policy.laneFrame>110) {
        policy.lowLane=!policy.lowLane; policy.laneFrame=w.frame; policy.bestX=x;
      }
      const safe=policy.lowLane ? Math.min(w.bounds.ymax-12,w.bounds.ymin+163) : w.bounds.ymin+12;
      if(x<480&&Math.abs(z-safe)>38)return move(x,safe,10);
      if(x<w.bounds.xmax-64)return move(w.bounds.xmax-28,safe,10);
      if(hero.navActive)await act('release_all');
    }
    if(enemies(w).length) return assist('assist_clear');
    // CF6 actors at zero HP can occupy quota until the next hit resolves death.
    if(fixed && w.frame-(policy.lastHit ?? -100)>11) {
      const pending=(w.units||[]).filter(u=>u.faction==='enemy' && u.hp<=0 && !/死/.test(u.state||''));
      const distance=u=>Math.abs(u.x-x)+2*Math.abs(u.z-z);
      const unit=pending.sort((a,b)=>distance(a)-distance(b))[0];
      if(!unit) return;
      policy.lastHit=w.frame;
      if(pending.length>=2 && w.frame-(policy.lastSkill ?? -300)>250) {
        policy.lastSkill=w.frame;
        return act('tap_key',{key:'quick_skill_8',durationFrames:6});
      }
      const right=unit.x>x;
      if(Math.abs(unit.x-x)>68 || Math.abs(unit.z-z)>24) return move(unit.x+(right?-26:26),unit.z,12);
      return hold(16 | (hero.direction===(right?'右':'左') ? 0 : right?2:1),13);
    }
    return;
  }
  const living=enemies(w).sort((a,b)=>Math.hypot(a.x-x,(a.z-z)*1.5)-Math.hypot(b.x-x,(b.z-z)*1.5));
  const right=c.position==='right'&&targetScene(w,c)&&wave.index<c.wave;
  if(right&&x<w.bounds.xmax-77)return move(w.bounds.xmax-28,z,10);
  if(!living.length)return;
  const u=living[0], dx=u.x-x, dz=u.z-z, far=Math.abs(dx), dzAbs=Math.abs(dz);
  const dir=dx<0?1:2, sameDir=hero.direction===(dx<0?'左':'右');
  const melee=/空手|刀|近战|格斗/.test(hero.attackMode||'');
  const reach=melee ? 68 : 430;
  const ztol=melee ? 24 : 18;
  if((far>reach&&!right)||dzAbs>ztol) {
    const tz=Math.min(w.bounds.ymax||1e6,Math.max(w.bounds.ymin||0,u.z));
    const tx=right?w.bounds.xmax-30:far>reach?u.x-Math.sign(dx)*(melee?32:195):x;
    return move(tx,tz,melee?10:12,far>180||dzAbs>72);
  }
  if(hero.navActive)await act('release_all');
  return hold(16|(sameDir?0:dir),sameDir?12:4);
}

function fingerprint(root, expected) {
  const git = args => execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
  const commit = git(['rev-parse','HEAD']);
  if (!SHA.test(expected || '') || commit !== expected) throw new Error(`Expected source commit ${expected}; checkout is ${commit}.`);
  const files = ['scripts/asLoader.swf','scripts/asLoaderShared.swf','scripts/asLoaderLogic.swf','data/stages/基地车库/摇滚公园.xml'];
  const payload = files.map(p => {
    const full=path.join(root,p);
    if (!fs.existsSync(full)) throw new Error(`Native publication closure missing: ${p}`);
    return {path:p,bytes:fs.statSync(full).size,sha256:digest(full)};
  });
  return {commit,tree:git(['rev-parse','HEAD^{tree}']),sourceStatus:git(['status','--short','--untracked-files=no']),payload,
    baselineCommit:BASE,baselineTree:BASE_TREE};
}

async function runAttempt(ctx, c, attempt) {
  const {root,out,seed,orch,guard,saveManager,runId,ownedOrigins} = ctx;
  const slot=`cf7_agent_c464_${runId}_${c.id.replace(/-/g,'')}_${attempt}`;
  assertAgentSlot(slot);
  const dir=path.join(out,`${c.id}-${attempt}`); fs.mkdirSync(dir,{recursive:true});
  const ownFile=path.join(root,'saves',slot+'.json');
  if (fs.existsSync(ownFile)) throw new Error('Refusing to replace an existing isolated slot.');
  saveManager.cloneSave({projectRoot:root,fromSlot:seed,toSlot:slot,patches:{}});
  const result={id:c.id,title:c.title,attempt,originSlot:slot,case:c,samples:[],status:'running',startedUtc:new Date().toISOString()};
  let capture,stop=false,monitor,navError,latest,prev,birth,dialogueEnd,dialogueSeen=false,lastNavigation=0,lastCounter=0;
  let dialogueAdvanceCount=0,lastAdvanceSample,nativeUiPending;
  result.nativeUiRequests=[];
  const allowedBooks=new Set();
  const cfMaps=c.id==='cf6-fixed' ? json(path.join(root,'data/stages/books/cf6-type61.json')).maps : [];
  const receipts=path.join(dir,'guide.jsonl');
  const policy={assist:false,record:r=>fs.appendFileSync(receipts,JSON.stringify(r)+'\n')};

  const observationPath=path.join(dir,'observations.jsonl');
  async function snapshot(deadline=Date.now()+8000) {
    const w=unwrap(checked(await orch.worldSnapshot({includePlayer:false}),'world snapshot'));
    if (!w || !finite(w.frame) || !w.scene) throw new Error('world.snapshot did not return the documented game frame/scene shape.');
    // Slot identity may temporarily be empty during world replacement. Never act/capture until proven.
    if (!w.slot) {latest=null;return w;}
    // Flash can acknowledge the switch before the first shadow JSON is durable.
    // Missing proof is a read-only wait. Wrong proof or changed enrollment still fails.
    if(/^bookrun_[0-9a-f]{24}$/.test(w.slot) && !allowedBooks.has(w.slot)
        && !fs.existsSync(path.join(root,'saves',w.slot+'.json')) && Date.now()<deadline) {
      latest=null;
      await delay(60);
      return snapshot(deadline);
    }
    const proof=verifySlot(root,w.slot,slot,allowedBooks);
    if (proof.kind==='existing_bookrun_derivation') {
      const wanted=c.entry.adventure==='remake:repair-campus' ? {bookId:'repair-campus'}
        : c.entry.adventure==='remake:cf6-type61' ? {bookId:'cf6-sting',routeId:'type61'}
        : c.entry.adventure==='remake:cf6-historical' ? {bookId:'cf6-sting',routeId:'historical'} : null;
      if(wanted && Object.entries(wanted).some(([k,v])=>proof.enrollment[k]!==v)) throw new Error('Observed bookrun route does not match the planned visible UI entry.');
      ownedOrigins.set(w.slot,slot);
      const archive=path.join(dir,'book-origin-'+w.slot+'-'+proof.proofSha256.slice(0,16)+'.json');
      if(!fs.existsSync(archive)) fs.writeFileSync(archive,proof.archiveBytes,{flag:'wx'});
      if(digest(archive)!==proof.proofSha256) throw new Error('Immutable bookrun evidence hash mismatch.');
      ctx.ownedEvidence.set(w.slot,{...proof,archive});
      result.bookEnrollments=[...allowedBooks].map(s=>ctx.ownedEvidence.get(s));
    }
    return w;
  }
  async function take(kind,event,beforeSample) {
    const before=beforeSample || await snapshot();
    if (!before.slot) throw new Error('Capture blocked during slot replacement.');
    let post;
    const shot=await capture.take(kind+'.png',()=>{post=snapshot();post.catch(()=>{});});
    const after=await (post||snapshot());
    const timing=captureTiming(before,after,event);
    if (shot.possibleBlank) {timing.issues.push('possibly_blank_native_capture');timing.grade='red';}
    const enemyRows=enemies(before).map(u=>({id:u.id,name:u.name,x:u.x,y:u.y,z:u.z,hp:u.hp,state:u.state,
      distanceToHeroXZ:before.hero.present ? Math.hypot(u.x-before.hero.x,u.z-before.hero.z) : null}));
    const sample={kind,event,timing,screenshot:shot,before,after,enemies:enemyRows,
      sessionIdentity:{corePid:result.launch.corePid,flashPid:result.sessionStatus.flashPid,sessionEpoch:result.launch.sessionEpoch,runtimeIdentity:result.launch.runtimeIdentity},
      viewport:{available:false,note:'Existing AgentHarness exposes map bounds, not HorizontalScroller viewport. Do not call bounds a viewport; inspect the owned native image.'}};
    result.samples.push(sample); writeJson(path.join(dir,'samples.json'),result.samples);
    return sample;
  }
  try {
    result.launch=checked(await orch.startSession({slot,runtimeMode:'isolated_candidate',fresh:false,allowHeadlessFallback:false,bootTimeoutMs:45000,enterTimeoutMs:60000}),'isolated candidate start');
    if(result.launch.runtimeMode!=='isolated_candidate' || path.resolve(result.launch.executable).toLowerCase()!==path.resolve(ctx.runtime.coreExe).toLowerCase()) {
      throw new Error('Candidate pointer changed or actual launched executable does not match the frozen descriptor.');
    }
    result.sessionStatus=await orch.status();
    // Optional book preparation is opt-in at both ends. Legacy hosts still use the UI wait.
    policy.assist=process.env.CF7_AGENT_TEST_ASSIST==='1' && result.sessionStatus.bookTestAssist===true
      && result.sessionStatus.bookDialogueProofVersion===1;
    result.bookPreparationEnabled=policy.assist;
    if (!result.sessionStatus.active || result.sessionStatus.desktopLocked) throw new Error('Owned session is unavailable or desktop locked; no native screenshot claim.');
    capture=new WindowCapture(result.launch.corePid,result.launch.executable,dir); result.captureIdentity=await capture.ready;
    monitor=(async()=>{
      while(!stop) {
        const w=await snapshot(); latest=w;
        fs.appendFileSync(observationPath,JSON.stringify({utc:new Date().toISOString(),world:w})+'\n');
        if (w.slot && targetScene(w,c)) {
          if(!result.targetObservationArmed) {
            checked(await orch.worldAct({act:'release_all'}),'stop preparatory navigation at target scene');
            result.targetObservationArmed={frame:w.frame,slot:w.slot};
          }
          const active=!!(w.dialogue && w.dialogue.active);
          if (active) dialogueSeen=true;
          if (!active && prev && targetScene(prev,c) && prev.dialogue.active && !dialogueEnd) {
            dialogueEnd={targetFrame:w.frame,lowerFrame:prev.frame+1,upperFrame:w.frame};
            if(lastAdvanceSample) {
              const prior={...lastAdvanceSample,kind:'dialogue-before-last-advance',derivedFrom:lastAdvanceSample.kind,
                hostPlaybackIndexAvailable:false,note:'Last image before a native advance preceding the observed end; AS2 v2 index is not the Host playback index.'};
              prior.timing={...prior.timing,grade:'red',issues:[...prior.timing.issues,'host_playback_index_unavailable']};
              result.samples.push(prior);
            }
            const endShot=await take('dialogue-end',dialogueEnd,w);
            const simultaneous=birthTransition(prev,w,c);
            if (!birth && simultaneous) {
              birth=simultaneous;
              const timing=captureTiming(endShot.before,endShot.after,birth);
              if (endShot.screenshot.possibleBlank) {
                timing.issues.push('possibly_blank_native_capture'); timing.grade='red';
              }
              result.samples.push({...endShot,kind:'first-spawn',derivedFrom:'dialogue-end',event:birth,timing});
              writeJson(path.join(dir,'samples.json'),result.samples);
            }
          }
          if (!birth) {
            const event=birthTransition(prev,w,c);
            if (event) {birth=event;await take('first-spawn',event,w);}
          } else if (w.wave.index===c.wave) {
            // Capture at most once per observation. Late samples retain the real skew.
            const approach=c.id==='campus-first' || c.id==='cf6-fixed';
            const offsets=approach ? [15,33,65,115,165] : [15,33,65];
            const next=offsets.find(n=>!result.samples.some(s=>s.kind==='plus-'+n));
            if (next && w.frame>=birth.targetFrame+next) {
              const targetFrame=birth.targetFrame+next;
              const shot=await take('plus-'+next,{targetFrame,lowerFrame:targetFrame,upperFrame:targetFrame},w);
              if (next===65 && approach && sceneKey(w)===sceneKey(shot.after) && shot.after.wave.index===c.wave) {
                const point=c.id==='campus-first' ? {x:1190,z:586,maxFrames:128} : {x:664,z:410,maxFrames:135};
                checked(await orch.worldAct({act:'move_to',...point,run:true,tolerance:25}),'approach after capture');
              }
              if (next===offsets.at(-1)) stop=true;
            }
          } else {
            throw new Error('Target wave changed before follow-up screenshots.');
          }
        }
        prev=w;
        await delay(w.wave && w.wave.subStage===c.subStage?4:24);
      }
    })().catch(e=>{navError=e;stop=true;});
    await enterCase(orch,c);
    const end=Date.now()+c.maxSeconds*1000;
    while(!stop && Date.now()<end) {
      if (latest?.dialogue?.active && BOOK_SLOT.test(latest.slot) && !latest.wave && Date.now()-lastNavigation<350) {
        await delay(30); continue;
      }
      if(latest && latest.slot && Date.now()-lastNavigation>=140) {
        const active=latest.dialogue && latest.dialogue.active;
        if(active && BOOK_SLOT.test(latest.slot) && result.sessionStatus.bookDialogueProofVersion!==1) {
          if(!nativeUiPending) {
            nativeUiPending={event:'pending_native_ui_enter',slot:latest.slot,exactOrigin:slot,
              corePid:result.launch.corePid,flashPid:result.sessionStatus.flashPid,sessionEpoch:result.launch.sessionEpoch,
              dialogue:latest.dialogue.snapshot,hostPlaybackIndexAvailable:false,
              deadlineUtc:new Date(Date.now()+ctx.nativeUiWaitMs).toISOString(),
              instruction:'Local Agent: use an already authorized ordinary native UI tool to advance this owned bookrun dialogue. This driver will not send private RPC/Win32 input or weaken Host guards.'};
            result.nativeUiRequests.push(nativeUiPending);writeJson(path.join(dir,'pending-native-ui.json'),nativeUiPending);
            console.log(JSON.stringify(nativeUiPending));
            await take('native-ui-pending-'+result.nativeUiRequests.length,{targetFrame:latest.frame,lowerFrame:latest.frame,upperFrame:latest.frame});
          }
          if(Date.now()>=Date.parse(nativeUiPending.deadlineUtc)) throw new Error('pending_native_ui_enter: existing Host refuses bookrun native advance; passive authorized UI wait expired.');
          // The monitor remains live while an independently authorized native UI tool acts.
        } else {
          nativeUiPending=null;
          if(active && targetScene(latest,c)) {
            await delay(440);if(!latest?.dialogue?.active) continue;
            // Host v2 advances lines locally; AS2 snapshot.index stays at its initial value.
            // Capture every real advance rather than pretending that index identifies the last line.
            lastAdvanceSample=await take('dialogue-before-advance-'+(++dialogueAdvanceCount),{targetFrame:latest.frame,lowerFrame:latest.frame,upperFrame:latest.frame});
          }
          if (stop || !latest?.slot) continue;
          try {
            await navigate(orch,latest,c,++lastCounter,policy,cfMaps);
          } catch(e) {
            // Re-evaluate the next live snapshot after a rejected input during a transition.
            // Never replay an action after timeout or uncertain dispatch.
            if(!/dialogue_not_ready|book_dialogue_unverified|^move_to: .*"error":"hero_missing"/.test(e.message)) throw e;
            policy.record({utc:new Date().toISOString(),retry:e.message});
          }
          lastNavigation=Date.now();
        }
      }
      await delay(35);
    }
    stop=true; await monitor;
    if(navError) throw navError;
    if(!birth || !result.samples.some(s=>s.kind==='plus-15')) throw new Error('navigation_blocked: target birth/+15 not reached before deadline; prepare the isolated route using existing UI and retry.');
    if(c.position==='right') {
      const first=result.samples.find(s=>s.kind==='first-spawn').before;
      result.rightEdgeProved=!!(first.hero.present && finite(first.bounds.xmax) && first.bounds.xmax-first.hero.x<=100);
    }
    result.dialogueSeen=dialogueSeen;
    result.missingRequiredSamples=completeness(result.samples,c);
    result.status=result.missingRequiredSamples.length || result.rightEdgeProved===false || result.samples.some(s=>s.timing.grade==='red') ? 'needs_native_review' : 'captured_needs_render_review';
  } catch(e) {
    result.status='blocked';result.error=e.message;
    if(capture && capture.identity && latest && latest.slot) {
      try {await take('blocked-last',{targetFrame:latest.frame,lowerFrame:latest.frame,upperFrame:latest.frame});} catch(e2) {result.captureError=e2.message;}
    }
  } finally {
    stop=true; if(monitor) await monitor;
    if(capture) capture.close();
    if(orch.activeSession) {
      try {checked(await orch.worldAct({act:'release_all'}),'release input');} catch (_) {}
      try {
        result.returnToOrigin=await returnToOrigin(orch,snapshot,slot,c);
        result.exit=await orch.saveAndExit({flushSave:true,closePanelsFirst:true,timeoutMs:20000});
      }
      catch(e) {result.exit={ok:false,error:e.message};}
      if(!result.exit.ok) {result.status='blocked';result.error=(result.error || '')+'; clean isolated save-and-exit unproved';}
    }
    result.allowedBookSlots=[...allowedBooks];result.finishedUtc=new Date().toISOString();
    result.protectedSaves=verifyProtectedFiles(ctx.protectedBaseline,guard.snapshotPlayerSaves(root),ownedOrigins,ctx.ownedEvidence);
    if(!result.protectedSaves.ok) {result.status='blocked';result.error='Protected save guard violation; stop this run and preserve evidence.';ctx.stopForGuard=true;}
    writeJson(path.join(dir,'result.json'),result);
  }
  return result;
}

function imageData(shot) {
  if(!shot || !shot.path || !fs.existsSync(shot.path)) return '';
  const b=fs.readFileSync(shot.path); if(b.length>16*1024*1024) throw new Error('Oversize screenshot.');
  if(b.subarray(0,8).toString('hex')!=='89504e470d0a1a0a') throw new Error('Screenshot is not a PNG.');
  return 'data:image/png;base64,'+b.toString('base64');
}
function chooseCase(run,id) {
  return (run.results || []).filter(r=>r.id===id).sort((a,b)=>{
    const score=r=>(r.status==='blocked'?100:0)+r.samples.filter(s=>s.timing.grade==='red').length*10+r.samples.reduce((n,s)=>n+Math.min(9,Math.abs(s.timing.skewFrames||0)),0);
    return score(a)-score(b);
  })[0];
}
function renderReport(runs) {
  const ids=[...new Set(runs.flatMap(r=>(r.results||[]).map(c=>c.id)))];
  const cols=runs.map(run=>`<th>${esc(run.label)}<br><code>${esc(run.fingerprint && run.fingerprint.commit)}</code></th>`).join('');
  const cells=(run,id)=>{
    const c=chooseCase(run,id); if(!c) return '<td class="red">未采集</td>';
    const kinds=['first-spawn','plus-15'];
    if(c.case.requireDialogue) kinds.unshift('dialogue-before-last-advance','dialogue-end');
    for (const k of ['plus-33','plus-65','plus-115','plus-165']) if(c.samples.some(s=>s.kind===k)) kinds.push(k);
    const shots=kinds.map(kind=>{
      const s=c.samples.find(x=>x.kind===kind);
      if(!s) return `<section class="red"><b>${kind}</b>：${kind.startsWith('dialogue') && !c.case.requireDialogue ? '本场景未要求对白节点' : '缺少证据'}</section>`;
      const data=imageData(s.screenshot);
      return `<section class="${s.timing.grade}"><b>${kind}</b> · target ${esc(s.timing.targetGameFrame)} / actual [${esc(s.timing.beforeGameFrame)}, ${esc(s.timing.afterGameFrame)}] · skew ${esc(s.timing.skewFrames)}<br>`+
        (data?`<a href="${data}" target="_blank"><img src="${data}" alt="${esc(id+' '+kind)}"></a>`:'<strong>截图文件缺失</strong>')+
        `<small>${esc(s.timing.issues.join(', ')||'gameFrame 相等；渲染帧仍未锁定')}<br>native HWND ${esc(s.screenshot.hwnd)}, ${esc(s.screenshot.width)}×${esc(s.screenshot.height)}; hero (${esc(s.before.hero.x)},${esc(s.before.hero.z)})</small>`+
        `<details><summary>坐标 / 距离 / 波次</summary><pre>${esc(JSON.stringify({wave:s.before.wave,enemies:s.enemies,viewport:s.viewport},null,2))}</pre></details></section>`;
    }).join('');
    return `<td><h3>${esc(c.title)} · ${esc(c.status)}</h3><p>${esc(c.error||'')}<br>attempt ${c.attempt}; isolated ${esc(c.originSlot)}; protected saves ${c.protectedSaves && c.protectedSaves.ok ? 'PASS':'UNPROVED'}${c.rightEdgeProved===false ? '; 靠右条件未满足':''}</p><details><summary>实际书中 seed / planSeed（不保证 A/B 相同）</summary><pre>${esc(JSON.stringify(c.bookEnrollments||[],null,2))}</pre></details>${shots}</td>`;
  };
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>CFN-464 原生对比</title><style>body{font:15px/1.5 system-ui;background:#101820;color:#e7edf4;margin:24px}h1{margin-bottom:8px}code{font-size:11px;overflow-wrap:anywhere}table{border-collapse:collapse;table-layout:fixed;width:100%}td,th{border:1px solid #445363;vertical-align:top;padding:12px}section{padding:8px;margin:8px 0;border-left:4px solid}img{width:100%;height:auto}small{display:block}.red{border-color:#ff7777;background:#331f25}.amber{border-color:#eab963;background:#2b2a19}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:11px}.notice{background:#382530;padding:14px}a{color:#a9d6ff}</style><h1>CFN-464 原生采样对比</h1><p class="notice">不是自动验收通过：现有 API 无 Flash 渲染栅栏 / 单帧步进。红色表示缺帧、时差、条件不符或阻断；黄色只表示 gameFrame 包络吻合，仍须看原生图。窗口 PrintWindow 也可能遗漏/复用 Flash 子窗画面。三姐妹可见弹出是已知未闭合项，PlayerX=400 只减少贴脸；不得据此宣称闪现已消失。</p><p>冻结 main <code>${BASE}</code> / tree <code>${BASE_TREE}</code>。原始运行 JSON 保存所有重采及失败，不隐藏异常。对比使用同分辨率、同 DPI、同角色 seed 和同路线；书中实际随机 seed / planSeed 逐局记录，未保证 A/B 相同。</p><table><thead><tr>${cols}</tr></thead><tbody>${ids.map(id=>'<tr>'+runs.map(r=>cells(r,id)).join('')+'</tr>').join('')}</tbody></table><h2>运行身份与发布文件哈希</h2>${runs.map(r=>`<details><summary>${esc(r.label)} · ${esc(r.status)} · ${esc(r.startedUtc)}</summary><pre>${esc(JSON.stringify({fingerprint:r.fingerprint,runtime:r.runtime,driver:r.driver,seed:r.seed,guard:r.protectedSaves},null,2))}</pre></details>`).join('')}</html>`;
}

function parseArgs(argv) {
  const args={command:argv[0]||'help'};
  for(let i=1;i<argv.length;i+=2) {
    if(!argv[i].startsWith('--') || argv[i+1]===undefined) throw new Error('Flags require values.');
    args[argv[i].slice(2)]=argv[i+1];
  }
  return args;
}
async function main(argv=process.argv.slice(2)) {
  const a=parseArgs(argv);
  if(a.command==='help' || a.command==='--help') {
    console.log('sample --repo <worktree> --expected-commit <40sha> --seed-slot <cf7_agent_*> --label baseline|candidate --out <new-dir> [--attempts 2] [--native-ui-wait-seconds 90] [--plan native-cases.json] [--cases rock-boss,rock-back,campus-first,campus-right,cf6-fixed]\ncompare --baseline <run.json> --candidate <run.json> --out <comparison.html>');return;
  }
  if(a.command==='compare') {
    const runs=[json(a.baseline),json(a.candidate)];
    if(runs.some(r=>r.schema!=='cfn464-native-run.v1')) throw new Error('Invalid run document.');
    fs.mkdirSync(path.dirname(path.resolve(a.out)),{recursive:true});fs.writeFileSync(a.out,renderReport(runs));console.log(path.resolve(a.out));return;
  }
  if(a.command!=='sample') throw new Error('Unknown command.');
  if(process.platform!=='win32') throw new Error('Native sample requires local Windows + candidate Flash host. Cloud only runs node --test; no synthetic native result is allowed.');
  const root=path.resolve(a.repo||path.join(__dirname,'../..')),out=path.resolve(a.out||'');
  if(!a.out || fs.existsSync(out)) throw new Error('--out must name a new evidence directory.');
  const evidenceBase=path.join(root,'tmp','cfn-464');
  const relativeEvidence=path.relative(evidenceBase,out);
  if(!relativeEvidence || relativeEvidence.startsWith('..') || path.isAbsolute(relativeEvidence)) throw new Error('Sample evidence must be a new subdirectory of <repo>/tmp/cfn-464.');
  if(!['baseline','candidate'].includes(a.label)) throw new Error('--label must be baseline or candidate.');
  assertAgentSlot(a['seed-slot']);
  const seedDoc=json(path.join(root,'saves',a['seed-slot']+'.json'));
  if(!Array.isArray(seedDoc['0']) || bookRunFromSave(seedDoc)) throw new Error('Seed must be a normal isolated origin role, outside a bookrun.');
  const attempts=Number(a.attempts||2);if(!Number.isInteger(attempts)||attempts<1||attempts>3) throw new Error('--attempts must be 1..3.');
  const nativeUiWaitSeconds=Number(a['native-ui-wait-seconds']||0);
  if(!Number.isInteger(nativeUiWaitSeconds)||nativeUiWaitSeconds<0||nativeUiWaitSeconds>600) throw new Error('--native-ui-wait-seconds must be 0..600.');
  const plan=validatePlan(json(a.plan||path.join(__dirname,'native-cases.json')));
  const ids=a.cases ? a.cases.split(',') : plan.cases.map(c=>c.id);
  if(ids.some(id=>!plan.cases.some(c=>c.id===id))) throw new Error('Unknown case id.');
  const {HarnessOrchestrator,resolveRuntimeExecutable}=require(path.join(root,'tools/cf7-agent/harness-orchestrator'));
  const guard=require(path.join(root,'tools/cf7-agent/player-save-guard'));
  const saveManager=require(path.join(root,'tools/cf7-agent/save-manager'));
  const runtime=resolveRuntimeExecutable(root,'isolated_candidate');
  const fp=fingerprint(root,a['expected-commit']);
  fs.mkdirSync(out,{recursive:true});
  const run={schema:'cfn464-native-run.v1',label:a.label,startedUtc:new Date().toISOString(),fingerprint:fp,runtime,
    driver:['native-sample.js','native-window-capture.ps1','native-cases.json'].map(p=>({path:path.join(__dirname,p),sha256:digest(path.join(__dirname,p))})),
    seed:{slot:a['seed-slot'],sha256:digest(path.join(root,'saves',a['seed-slot']+'.json'))},results:[],status:'running'};
  runtime.coreSha256=digest(runtime.coreExe);runtime.bootstrapSha256=digest(runtime.bootstrapExe);
  const ctx={root,out,seed:a['seed-slot'],orch:new HarnessOrchestrator(root),guard,saveManager,runtime,nativeUiWaitMs:nativeUiWaitSeconds*1000,
    runId:Date.now().toString(36)+crypto.randomBytes(2).toString('hex'),ownedOrigins:new Map(),ownedEvidence:new Map(),protectedBaseline:guard.snapshotPlayerSaves(root)};
  writeJson(path.join(out,'protected-baseline.json'),ctx.protectedBaseline);
  for(const c of plan.cases.filter(c=>ids.includes(c.id))) {
    for(let i=1;i<=attempts;i++) {
      const now=fingerprint(root,a['expected-commit']);
      if(JSON.stringify(now.payload)!==JSON.stringify(fp.payload)) throw new Error('Native publication closure changed during sampling.');
      if(digest(runtime.coreExe)!==runtime.coreSha256 || digest(runtime.bootstrapExe)!==runtime.bootstrapSha256) throw new Error('Isolated runtime binary changed during sampling.');
      const r=await runAttempt(ctx,c,i);run.results.push(r);
      writeJson(path.join(out,'run.json'),run);fs.writeFileSync(path.join(out,'index.html'),renderReport([run]));
      console.log(`${c.id} attempt ${i}: ${r.status}${r.error ? ' — '+r.error:''}`);
      if(ctx.stopForGuard || r.status==='blocked' || (r.exit && !r.exit.ok) || r.status==='captured_needs_render_review') break;
    }
    if(ctx.stopForGuard || run.results.some(r=>r.exit && !r.exit.ok)) break;
  }
  run.protectedSaves=verifyProtectedFiles(ctx.protectedBaseline,guard.snapshotPlayerSaves(root),ctx.ownedOrigins,ctx.ownedEvidence);
  run.finishedUtc=new Date().toISOString();run.status=run.results.some(r=>r.status==='blocked') || !run.protectedSaves.ok ? 'blocked_or_incomplete' : 'captured_requires_native_visual_review';
  writeJson(path.join(out,'run.json'),run);fs.writeFileSync(path.join(out,'index.html'),renderReport([run]));
  console.log(path.join(out,'index.html')); if(run.status==='blocked_or_incomplete') process.exitCode=2;
}

module.exports={assertAgentSlot,validatePlan,verifySlot,verifyProtectedFiles,checkpointProof,birthTransition,captureTiming,completeness,sceneKey,matchElement,returnToOrigin,navigate,renderReport,parseArgs,BASE,BASE_TREE};
if(require.main===module) main().catch(e=>{console.error(e.stack||e);process.exitCode=1;});
