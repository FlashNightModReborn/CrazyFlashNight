'use strict';
const geom=require('./oracle.cjs');
const EPS=1e-6;
function dot(a,b){return a.x*b.x+a.y*b.y;}
function pointInWall(x,z,w){return geom.segmentPolygon({x,y:z},{x,y:z},w)!==null;}
function depth(props,t){const a=props.__tacticalDepth;
 return a?props.shootZ+Math.min(t,a.frames)*a.step:(props.shootY+props.速度Y*t)*props.ZY比例+props.Z偏移;}
function point(props,t){return {x:props.shootX+props.速度X*t,y:props.shootY+props.速度Y*t,z:depth(props,t)};}
// Continuous admissible above-ground interval. Source #525 authorizes only a
// first-step entry, never a blanket waiver for scopeGun after that crossing.
function groundWindow(p,maxT){
 const a=p.__tacticalDepth,below=p.shootY-p.shootZ;
 let start=0,entry=false;
 if(below>0){
  if(a?.scopeGun&&a.automatic&&p.速度Y>0&&a.frames>=1&&a.step-p.速度Y>below){
   start=below/(a.step-p.速度Y);entry=true;
  }else return {start:0,end:0,empty:true,entry:false};
 }
 const cuts=[start,maxT];if(a&&a.frames>start&&a.frames<maxT)cuts.push(a.frames);
 cuts.sort((x,y)=>x-y);let end=maxT;
 for(let i=0;i<cuts.length-1;i++){
  const lo=cuts[i],hi=cuts[i+1],u=point(p,lo),v=point(p,hi),h0=u.y-u.z,h1=v.y-v.z;
  if(h0>EPS){end=lo;break;}
  if(h1>0){end=lo+(hi-lo)*Math.max(0,-h0)/(h1-h0);break;}
 }
 return {start,end,empty:end<start,entry};
}
// Independent continuous centerline reference. Target boxes are unexpanded.
// The production 25x25 collision proxy is intentionally NOT this reference.
function reference(scene,result){
 const p=result.props;if(!p||![p.速度X,p.速度Y,p.shootX,p.shootY,p.shootZ].every(Number.isFinite))return {contacts:[],wall:null,ground:null,kind:'no-projection'};
 const vx=p.速度X,vy=p.速度Y,maxT=900/Math.max(Math.abs(vx),Math.abs(vy));
 const cuts=[0,maxT];if(p.__tacticalDepth&&p.__tacticalDepth.frames>0&&p.__tacticalDepth.frames<maxT)cuts.push(p.__tacticalDepth.frames);
 const window=groundWindow(p,maxT);
 cuts.sort((a,b)=>a-b);let wall=null;const contacts=[],intervals=[];
 for(let i=0;i<cuts.length-1;i++){
  const lo=cuts[i],hi=cuts[i+1],a=point(p,lo),b=point(p,hi),span=hi-lo;
  for(let wi=0;wi<scene.walls.length;wi++){
   const t=geom.segmentPolygon({x:a.x,y:a.z},{x:b.x,y:b.z},scene.walls[wi]);
   if(t!==null&&(!wall||lo+t*span<wall.t))wall={t:lo+t*span,index:wi};
  }
  for(const target of scene.targets){
   const hit=geom.segmentBox({x:a.x,y:a.y-a.z+target.z},{x:b.x,y:b.y-b.z+target.z},target.box);
   const zh=geom.segmentBox({x:0,y:a.z},{x:1,y:b.z},{left:0,right:1,top:target.z-25,bottom:target.z+25});
   if(!hit||!zh)continue;
   const enter=Math.max(hit.enter,zh.enter),exit=Math.min(hit.exit,zh.exit);
   if(enter>exit)continue;
   const t=lo+enter*span,q=point(p,t);
   // Strict Z boundary is a source rule. Numerical event times are approximate.
   const mid=point(p,lo+(enter+exit)*.5*span);
   if(!(Math.abs(mid.z-target.z)<25))continue;
   const end=lo+exit*span;
   intervals.push({target:target.id,start:t,end,
    startOpen:enter===zh.enter&&Math.abs(q.z-target.z)===25,
    endOpen:exit===zh.exit&&Math.abs(point(p,end).z-target.z)===25});
   if(!contacts.some(x=>x.target===target.id))contacts.push({target:target.id,t,point:q});
  }
 }
 contacts.sort((a,b)=>a.t-b.t||a.target.localeCompare(b.target));
 const ground=window.end<maxT||window.empty?window.end:null;
 const legal=[];
 for(const hit of intervals){
  if(window.empty)continue;
  const start=Math.max(hit.start,window.start),end=Math.min(hit.end,window.end,wall?wall.t:Infinity);
  const startOpen=(window.entry&&start===window.start)||(hit.startOpen&&start===hit.start);
  const endOpen=(!!wall&&end===wall.t)||(hit.endOpen&&end===hit.end);
  // Report the infimum and its openness, never manufacture an epsilon-sized
  // earliest contact when the legal interval starts just after gunEntry.
  if(start>end||(start===end&&(startOpen||endOpen)))continue;
  if(!legal.some(x=>x.target===hit.target))legal.push({target:hit.target,t:start,end,startOpen,endOpen,point:point(p,start)});
 }
 legal.sort((a,b)=>a.t-b.t||a.target.localeCompare(b.target));
 return {contacts,legal,intervals,wall,ground,window,maxT,kind:'continuous-centerline-unexpanded-box',
  limits:'exact intersection predicates; rounded event times; no proxy/armor/dodge/damage proof'};
}
function audit(scene,result,events,ref){
 const p=result.props;if(!p)return [];
 const issues=[],o=result.origin,physical=scene.pose.origin,g=scene.pose.bore;
 const vx=p.速度X,vy=p.速度Y,l2=vx*vx+vy*vy;
 const add=(kind,target='shot',detail={})=>issues.push({kind,target,...detail});
 if(vx*g.x+vy*g.y < -EPS)add('reverse-velocity');
 if(o.y>o.z&&(!ref.window||ref.window.empty||!ref.window.entry))add('below-ground-origin');
 if(scene.spec.actor!=='synthetic'&&o.x*(scene.spec.mirror?-1:1)<-EPS)add('behind-actor-origin');
 if(Math.hypot(o.x-physical.x,o.y-physical.y)>EPS){
  for(let wi=0;wi<scene.walls.length;wi++)if(geom.segmentPolygon({x:physical.x,y:physical.z},{x:o.x,y:o.z},scene.walls[wi])!==null)add('rebase-crosses-wall','shot',{wall:wi});
  for(const t of scene.targets){
   const hit=geom.segmentBox({x:physical.x,y:physical.y-physical.z+t.z},{x:o.x,y:o.y-o.z+t.z},t.box);
   const zh=geom.segmentBox({x:0,y:physical.z},{x:1,y:o.z},{left:0,right:1,top:t.z-25,bottom:t.z+25});
   if(hit&&zh){const lo=Math.max(hit.enter,zh.enter),hi=Math.min(hit.exit,zh.exit);
    if(lo<=hi&&Math.abs(physical.z+(o.z-physical.z)*(lo+hi)*.5-t.z)<25)add('rebase-skips-unit',t.id);
   }
  }
 }
 for(const e of events){
  const t=Math.max(0,((e.x-o.x)*vx+(e.y-o.y)*vy)/l2);
  if(ref.wall&&t>ref.wall.t+EPS)add('contact-beyond-continuous-wall',e.target,{wall:ref.wall.index,at:e.frame});
  if(ref.ground!==null&&t>ref.ground+EPS)add('contact-beyond-ground',e.target,{at:e.frame});
  if(ref.window?.entry&&t<=ref.window.start)add('contact-before-ground-entry',e.target,{at:e.frame});
  if(Math.max(Math.abs(e.x-physical.x),Math.abs(e.y-physical.y))>900+EPS)add('physical-range-extension',e.target,{at:e.frame});
 }
 const expected=ref.legal?.map(x=>x.target)||[],actual=[...new Set(events.map(x=>x.target))];
 // Compare relative order only for targets both representations really touch.
 const shared=actual.filter(x=>expected.includes(x)),exp=expected.filter(x=>shared.includes(x));
 if(shared.join('|')!==exp.join('|'))add('contact-order-divergence','shot',{actual:shared,expected:exp});
 const unique=new Map();for(const i of issues)unique.set([i.kind,i.target,i.wall??''].join(':'),i);
 return [...unique.values()];
}
function simulate(scene,result,port,options={}){
 const ref=reference(scene,result),p=result.props;
 if(!p||![p.速度X,p.速度Y].every(Number.isFinite))return {contact:false,ref,events:[],issues:[],reverse:false,refused:true,
  counters:{randomCalls:0,mapCalls:0,births:0,frames:0,unitVisits:0},trajectory:[],reason:result.reason};
 const map=(x,z)=>scene.walls.some(w=>pointInWall(x,z,w));
 const s=port.shot(p,scene.profile,scene.seed,map),events=[],trajectory=[];let frames=0,unitVisits=0,termination='frame-cap';
 // Explicit queue enumeration port preserves the source X-order direction.
 const targets=[...scene.targets].sort((a,b)=>a.box.left-b.box.left||a.id.localeCompare(b.id));
 if(p.速度X<0&&(scene.profile.half||scene.profile.pierce))targets.reverse();
 for(let frame=1;frame<=48;frame++){
  if(s.b.dead){termination='dead';break;}
  s.update();frames++;
  if(s.g?.halfPierce&&!s.g.halfPierce.started){
   if(s.shouldDestroy()){termination='birth-lifecycle';break;}s.g.halfPierce.started=true;
  }
  for(const t of targets){unitVisits++;const hit=s.contact(t,frame);if(hit)events.push(hit);}
  if(options.trace)trajectory.push({frame,parent:{x:s.b._x,y:s.b._y,z:s.b.Z轴坐标},count:s.g?.count||1,
   box:s.g?[s.g.盒x,s.g.盒y,s.g.盒宽,s.g.盒高]:null,units:s.g?s.g.单元体列表.map(u=>({x:u.x,y:u.y,rot:u.rot})):[]});
  // Queue settlement NOT_RUN. gunReachable is history-dependent, so extra
  // probes may change later 12px map sampling: this is NOT a hit-set superset.
  s.move();if(s.shouldDestroy()){termination='movement-lifecycle';break;}
 }
 const issues=audit(scene,result,events,ref),v={x:p.速度X,y:p.速度Y};
 const angle=Math.acos(Math.max(-1,Math.min(1,dot(v,scene.pose.bore)/Math.hypot(v.x,v.y))))*180/Math.PI;
 return {contact:events.some(e=>e.target==='locked'),events,ref,issues,termination,
  reverse:dot(v,scene.pose.bore)<-EPS,angle,refused:false,
  counters:{...s.counters(),frames,unitVisits},trajectory,
  evidence:'production geometry method bodies + declared queue/display ports; no-settlement contact history, NOT a hit-set superset'};
}
module.exports={simulate,reference,audit,pointInWall,depth,groundWindow};
