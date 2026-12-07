"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { checkJourney } = require("../lib/follow-motion-evidence");
const { telemetryReader, plannedInputs } = require("../follow-motion-e2e");

const gate = {actor:"hero",actorUID:"-9",epoch:8,inputFrame:100,gameFrame:80,seq:40};
const skills = ["追踪五连","兽王崩拳"];
function rows(skill, scenario) {
  const base = {actor:"hero",actorUID:"-9",action:"man",actionUID:"-17",owner:-17,skill,controlled:"true",keyboardEpoch:8};
  const events=[];
  const row = (kind, phase, result, details={}) => {
    const i=events.length+1;
    events.push({...base,seq:40+i,gameFrame:80+i,inputFrameSeq:100+i,kind,phase,result,...details});
  };
  const sel=(p,uid,e,shift,prior) => row("selectFollowPhase",p,"LOCKED",{
    eDown:e,shiftDown:shift,tracking:!shift,target:"e"+uid,localTarget:"e"+uid,targetUID:uid,targetHp:200,
    priorUID:prior,nearestUID:-11,highestUID:"-22",note:e ? "血量/倒序" : "距离/顺序"});
  const move=(p,u)=>row("followAxes",p,"MOVED",{targetUID:u,startX:100,startZ:100,endX:150,endZ:100});
  const hit=(p,u,dead)=>row("settlement",p,"HIT",{targetUID:u,hitCount:1,beforeHp:200,targetHp:dead?0:100,damage:dead?200:100});
  if(scenario==="death") {
    sel("p1",-11,false,false); move("p1",-11); hit("p1",-11,true);
    row("advanceFollowCandidate","p1","TARGET_DEAD",{targetUID:-11,targetHp:0});
    row("advanceFollowCandidate","p1","RECOVERED",{targetUID:-22,targetHp:200,candScanned:1});
    sel("p2",-22,false,false,-22); move("p2",-22);hit("p2",-22,false);
  } else if(scenario==="shift-e") {
    sel("p1",-11,false,true);sel("p2",-22,true,false,-11);move("p2",-22);hit("p2",-22,false);
  } else {
    sel("p1",-22,true,false);move("p1",-22);hit("p1",-22,false);sel("p2",-22,false,true,-22);
  }
  row("actionEnd","p2","COMPLETED");return events;
}
for(const skill of skills) for(const scenario of ["death","shift-e","e-shift"]) {
  test(skill+" "+scenario+" requires one complete owned journey",()=>{
    const plan={skill,scenario};
    const [gesture] = plannedInputs(plan);
    const trigger = skill === "追踪五连" ? "f" : "space";
    assert.equal(gesture.key, scenario === "death" ? "qseq:"+trigger+"@180"
      : scenario === "shift-e" ? "qseq:shift+"+trigger+"@350;e@1600" : "qseq:e+"+trigger+"@350;shift@1600");
    assert.equal(checkJourney(rows(skill,scenario),gate,plan).status,"PASS");
    // Original review counterexample: valid-looking modifiers on an unrelated NPC, no target, movement or damage.
    const npc=rows(skill,scenario).map(e=>({...e, controlled:false,actor:"unrelated_npc",
      kind:"selectFollowPhase",phase:"p1",result:"SELECT_NONE",targetUID:null,hitCount:0}));
    assert.notEqual(checkJourney(npc,gate,plan).status,"PASS");
    for(const change of [
      e=>({...e,skill:"other"}), e=>({...e,keyboardEpoch:7}), e=>({...e,inputFrameSeq:100}),
      e=>e.phase==="p2"?{...e,actionUID:23,owner:23}:e,
      e=>e.kind==="settlement"?{...e,result:"MISS",damage:0}:e,
      e=>e.result==="MOVED"?{...e,endX:e.startX,endZ:e.startZ}:e,
      e=>e.kind==="actionEnd"?{...e,result:"INTERRUPTED"}:e,
      e=>e.phase==="p2"?{...e,shiftDown:!e.shiftDown}:e
    ]) assert.notEqual(checkJourney(rows(skill,scenario).map(change),gate,plan).status,"PASS");
  });
}
test("cursor continuity distinguishes an evicted observed event, missing sequences and ingress rejection", async()=>{
  const snapshots=[
    [255,[255],0,0],[256,[256],0,0],[257,[257],1,0],[259,[259],3,1],
  ];
  const session={async readCombatTelemetry(){
    const [latestSeq,seqs,evictedCount,rejectedCount]=snapshots.shift();
    return {schema:"cf7.combat-telemetry.v1", enabled:true,latestSeq,receivedCount:latestSeq,
      droppedCount:evictedCount+rejectedCount,evictedCount,rejectedCount,
      events:seqs.map(seq=>({kind:"other",seq}))};
  }};
  const reader=telemetryReader(session,{scene:{},tier2:{}},[]);
  await reader.read("base",true); await reader.read("256"); await reader.read("257");
  assert.equal(reader.gaps,0);assert.equal(reader.rejectedCount,0);assert.equal(reader.droppedCount,1);
  await reader.read("gap");assert.equal(reader.gaps,1);assert.equal(reader.rejectedCount,1);
});
