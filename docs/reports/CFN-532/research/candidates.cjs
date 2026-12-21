'use strict';
// Research candidates only. No production caller or authority is installed.
const EPS=0.000001;
const NAMES=['baseline','axis_hold','box_front','reject','bounded_rebase'];
const clone=p=>p?JSON.parse(JSON.stringify(p)):null;
function choose(scene,name,port){
 const s=scene.pose,o=s.origin,a=s.aim,g=s.bore;
 const margin=(a.x-o.x)*g.x+(a.y-o.y)*g.y;
 const cost={gate:1,mul:2,add:3,compare:1,candidates:0,sqrt:0,div:0,
  extraPose:0,extraTransforms:0,extraBoxes:0,extraMap:0,sort:0,scan:0,allocations:0};
 if(name==='baseline')return {name,props:clone(s.props),origin:{...o},aim:{...a},margin,changed:false,cost:{...cost,gate:0,mul:0,add:0,compare:0},reason:'baseline'};
 if(!s.ready||![o.x,o.y,o.z,a.x,a.y,a.z,g.x,g.y,margin].every(Number.isFinite))
  return {name,props:null,origin:{...o},aim:{...a},margin,changed:true,cost,reason:'invalid-snapshot'};
 if(margin>EPS)return {name,props:clone(s.props),origin:{...o},aim:{...a},margin,changed:false,cost,reason:'normal-identity'};
 if(name==='reject')return {name,props:null,origin:{...o},aim:{...a},margin,changed:true,cost,reason:'pretransaction-refusal-required'};
 cost.candidates=1;
 let origin={...o},aim={...a};
 const dx=a.x-o.x,dy=a.y-o.y,dominant=Math.max(Math.abs(dx),Math.abs(dy)),speed=scene.profile.speed;
 if(name==='axis_hold'){
  // Preserve physical muzzle/bore, original dominant-axis ETA and target depth.
  // A miss is allowed. The depth/fallback policy still needs design approval.
  const axis=Math.max(Math.abs(g.x),Math.abs(g.y)),travel=Math.max(1,dominant)/axis;
  aim={x:o.x+g.x*travel,y:o.y+g.y*travel,z:a.z};
  Object.assign(cost,{mul:4,add:5,compare:6,div:1});
 }else if(name==='box_front'){
  // Exactly one same-target support point; no search or extra pose/box query.
  // Retaining the box already read by AimPointResolver is NOT implemented in
  // production. Offline fixtures supply it; this is a proposed data contract.
  const b=s.box,w=b.right-b.left,h=b.bottom-b.top;
  const ix=Math.min(4,w*.25),iy=Math.min(4,h*.25);
  aim={x:g.x<0?b.left+ix:b.right-ix,y:g.y<0?b.top+iy:b.bottom-iy,z:a.z};
  const support=(aim.x-o.x)*g.x+(aim.y-o.y)*g.y;
  Object.assign(cost,{mul:6,add:10,compare:6});
  if(!(support>EPS))return {name,props:null,origin,aim,margin,changed:true,cost,reason:'no-forward-interior-support'};
 }else if(name==='bounded_rebase'){
  // Risky comparator: flip target-to-muzzle direction with a one-frame cap.
  // No wall/first-touch/range safety waiver is implied by this cap.
  const length=Math.hypot(dx,dy);
  if(!(length>EPS))return {name,props:null,origin,aim,margin,changed:true,cost,reason:'coincident'};
  const shift=Math.min(length,speed*length/Math.max(EPS,dominant));
  origin={x:a.x+dx/length*shift,y:a.y+dy/length*shift,z:o.z};
  Object.assign(cost,{mul:7,add:7,compare:5,sqrt:1,div:3});
 }else throw Error('unknown candidate '+name);
 const props=port.project(origin,aim,speed,scene.profile.vertical,false,s.props?.__tacticalDepth);
 return {name,props,origin,aim,margin,changed:true,cost,reason:props?'candidate':'projection-degenerate'};
}
module.exports={EPS,NAMES,choose};
