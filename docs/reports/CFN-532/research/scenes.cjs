'use strict';
const PROFILES={
 rifle:{id:'rifle',vertical:false,split:1,period:5,spread:0,speed:50,pierce:false,half:false},
 half4:{id:'half4',vertical:true,split:5,period:4,spread:7,speed:50,pierce:false,half:true},
 half5:{id:'half5',vertical:true,split:5,period:5,spread:7,speed:50,pierce:false,half:true},
 pierce9:{id:'pierce9',vertical:true,split:5,period:9,spread:7,speed:50,pierce:true,half:false}
};
function rect(l,t,r,b){return {left:l,top:t,right:r,bottom:b};}
function wall(l,t,r,b){return [{x:l,y:t},{x:r,y:t},{x:r,y:b},{x:l,y:b}];}
function spec(actor,mirror,weapon,x,z,shape='sandbag',recoil=0){
 const xx=(mirror?-1:1)*x;
 const box=shape==='sandbag'?(mirror?rect(xx,z-158.8,xx+55.93986511230475,z+1.0140716552735):rect(xx-55.93986511230475,z-158.8,xx,z+1.0140716552735)):
  shape==='low'?rect(xx-18,z-24,xx+24,z):rect(xx-18,z-130,xx+18,z);
 return {actor,mirror,weapon,x:xx,z,box,recoil,shape};
}
function scenes(port,only){
 const out=[];
 function add(id,family,definition,profile,seed=532,extra={}){
  if(only&&!id.includes(only)&&!family.includes(only))return;
  const pose=extra.pose||port.pose(definition);
  out.push({id,family,spec:definition,pose,profile:{...profile},seed,
   targets:[{id:'locked',box:{...pose.box},z:pose.aim.z}],walls:[],holdout:false,...extra});
 }
 // Deterministic adversarial strata. Do not estimate gameplay frequency.
 for(const actor of ['persistent','cowboy'])for(const mirror of [false,true])for(const weapon of ['m134','rifle'])
 for(const x of [0,4,12,28,55,80,120,240,600,899,901])for(const z of [-170,-70,0,90,300])for(const shape of ['sandbag','low'])
  add(`E1/${actor}/${mirror?'L':'R'}/${weapon}/${x}/${z}/${shape}`,'E1',spec(actor,mirror,weapon,x,z,shape),weapon==='rifle'?PROFILES.rifle:PROFILES.half5);
 for(const actor of ['persistent','cowboy'])for(const mirror of [false,true])for(const x of [4,28,55,120])
  add(`E1/recoil/${actor}/${mirror?'L':'R'}/${x}`,'E1',spec(actor,mirror,'m134',x,-70,'sandbag',actor==='cowboy'?7.5:20),PROFILES.half5);
 // 64 seeds x three plans at the supplied station, two mirrored source rigs.
 for(const actor of ['persistent','cowboy'])for(const mirror of [true,false])for(const profile of [PROFILES.half4,PROFILES.half5,PROFILES.pierce9]){
  for(let seed=1;seed<=64;seed++)add(`E2/${actor}/${mirror?'L':'R'}/${profile.id}/seed${seed}`,'E2',spec(actor,mirror,'m134',28,-70),profile,seed);
  for(const x of [0,12,55,120,240])add(`E2/zero/${actor}/${mirror?'L':'R'}/${profile.id}/${x}`,'E2',spec(actor,mirror,'m134',x,-70),{...profile,spread:0});
 }
 function synthetic(id,o,bore,aim,box,extra={},profile=PROFILES.pierce9){
  const props=port.project(o,aim,profile.speed,profile.vertical);
  const s={actor:'synthetic',mirror:bore.x<0,weapon:profile.vertical?'m134':'rifle',x:aim.x,z:aim.z,shape:'analytic'};
  add(id,id.slice(0,2),s,profile,532,{pose:{origin:o,bore,aim,box,ready:true,plan:null,props,boxReads:0,source:'analytic-input/production-projection'},...extra});
 }
 const o={x:0,y:-60,z:0},a={x:100,y:-60,z:0},b={x:1,y:0},box=rect(90,-90,110,-30);
 const walls=[['thin-between-samples',wall(5.5,-10,6.5,10)],['thick',wall(36,-10,54,10)],
  ['origin',wall(-.5,-10,.5,10)],['before-target',wall(75,-10,78,10)],['after-contact',wall(130,-10,133,10)],
  ['diagonal',[{x:4,y:-9},{x:5,y:-9},{x:15,y:9},{x:14,y:9}]]];
 for(const [label,w] of walls)synthetic('E3/'+label,o,b,a,box,{walls:[w]});
 for(const [label,w] of [['real-origin',wall(59.5,-5,60.5,5)],['candidate-origin',wall(-.5,-5,.5,5)],
  ['skipped-interval',wall(9.5,-5,10.5,5)],['between-target-muzzle',wall(44,-5,46,5)],['after-target',wall(80,-5,82,5)]])
  synthetic('E3/rebase/'+label,{x:60,y:-60,z:0},b,{x:30,y:-60,z:0},rect(25,-80,35,-40),{walls:[w]});
 synthetic('E3/front-rear',o,b,{x:220,y:-60,z:0},rect(210,-85,230,-35),{targets:[{id:'front',box:rect(70,-85,90,-35),z:0},{id:'locked',box:rect(210,-85,230,-35),z:0},{id:'rear',box:rect(320,-85,340,-35),z:0}]});
 synthetic('E3/coincident-order',o,b,a,box,{targets:[{id:'front',box:rect(80,-85,100,-35),z:0},{id:'locked',box:rect(90,-90,110,-30),z:0}]});
 for(const x of [899,900,901,925])synthetic('E3/range/'+x,o,b,{x,y:-60,z:0},rect(x-2,-70,x+2,-50));
 synthetic('E3/large-depth',{x:0,y:-60,z:0},b,{x:100,y:-55,z:600},rect(95,445,105,605),{walls:[wall(5.5,30,6.5,42)]});
 synthetic('E3/ground-cross',{x:0,y:-2,z:0},{x:Math.SQRT1_2,y:Math.SQRT1_2},{x:50,y:48,z:0},rect(45,-2,55,50));
 synthetic('E3/rebase/z-shifted-unit',{x:60,y:-60,z:0},b,{x:30,y:-60,z:0},rect(25,-80,35,-40),{
  targets:[{id:'locked',box:rect(25,-80,35,-40),z:0},{id:'offset',box:rect(20,-45,40,-35),z:20}]});
 // Deliberately grant scopeGun only for this explicitly labelled #525 input.
 // Entry is at t=.4; after the depth cap the ray crosses ground again at t=6.
 const lowO={x:0,y:5,z:0},lowA={x:100,y:15,z:35};
 const lowP=port.project(lowO,lowA,50,true,false,{scopeGun:true});
 synthetic('E3/low-muzzle-entry-and-reexit',lowO,{x:10/Math.sqrt(101),y:1/Math.sqrt(101)},lowA,rect(95,0,105,30),{
  pose:{origin:lowO,bore:{x:10/Math.sqrt(101),y:1/Math.sqrt(101)},aim:lowA,box:rect(95,0,105,30),ready:true,props:lowP,boxReads:0,source:'explicit-scope-authorization/analytic'},
  targets:[{id:'locked',box:rect(95,0,105,30),z:35},{id:'below-later',box:rect(345,0,355,60),z:35}]});
 synthetic('E3/normal-left',{x:0,y:-60,z:0},{x:-1,y:0},{x:-200,y:-60,z:0},rect(-210,-80,-190,-40));
 for(const margin of [-1e-6,-1e-9,0,1e-9,1e-6,1e-6+1e-12])synthetic('E1/axis-margin/'+margin,o,b,{x:margin,y:-59,z:0},rect(-10,-80,10,-40));
 synthetic('E1/point-behind-area-forward',{x:0,y:-10,z:0},{x:Math.SQRT1_2,y:Math.SQRT1_2},{x:1.5,y:-12,z:0},rect(1,-16,2,-8));
 synthetic('E1/all-behind',o,b,{x:-10,y:-60,z:0},rect(-20,-70,-1,-50));
 synthetic('E1/inside-origin',o,b,{x:5,y:-60,z:0},rect(-20,-80,20,-40));
 synthetic('E2/subframe',o,b,{x:5,y:-60,z:0},rect(4,-65,6,-55));
 for(let frame=0;frame<30;frame++){
  const x=180-frame*12;
  add(`E4/approach-cross-leave/frame${frame}`,'E4',spec('persistent',x<0,'m134',Math.abs(x),-70),frame%2?PROFILES.half5:PROFILES.half4,532+frame,{eventFrame:frame,sequence:'fresh-start-facing-no-530'});
 }
 for(const p of Object.values(PROFILES))for(const [label,x,z] of [['normal',500,0],['low-muzzle',210,220],['within-box',55,0]])
  add(`E5/${label}/${p.id}`,'E5',spec('persistent',false,p.vertical?'m134':'rifle',x,z),p);
 // Locked validation partition. No threshold or candidate was fitted on it.
 let state=0x532e5b17;
 const rnd=()=>{state^=state<<13;state^=state>>>17;state^=state<<5;return (state>>>0)/4294967296;};
 for(let i=0;i<96;i++){
  const mirror=i%2===0,actor=i%3?'persistent':'cowboy',x=rnd()*125,z=-200+rnd()*450;
  add(`HOLDOUT/${i}`,'E1',spec(actor,mirror,'m134',x,z,i%4?'sandbag':'low'),Object.values(PROFILES)[1+i%3],0x532000+i,{holdout:true});
 }
 return out;
}
module.exports={scenes,PROFILES,rect,wall};
