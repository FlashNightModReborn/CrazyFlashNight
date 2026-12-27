'use strict';

// Run with node tools/gun-performance/test-recoil-motion.cjs.
// Drive the production AS2 pose adapter, including failed post-prepare edges
// in both ShootCore lanes. Host drawing, ammunition and projectiles are ports.
const assert=require('node:assert/strict');
const {all,equip,dispose,convert,frame,step,distance}=require('./test-kinematic-motion.cjs');
const {c,rt}=require('./test-series-motion.cjs');
const shoot='scripts/类定义/org/flashNight/arki/unit/Action/Shoot/';
const family={}, peaks={};
const count={guns:0,shots:0,manual:0,burst:0,exits:0};
const fields=['nearHand','nearFore','farHand','farFore','枪'];
function limits(key,n,cap,label){
    assert.ok(Number.isFinite(n) && n<=cap,label+' '+key+' '+n+' exceeds '+cap);
    peaks[key]=Math.max(peaks[key]||0,n);
}
function matrix(q){return [q.a,q.b,q.c,q.d,q.tx,q.ty];}
function pose(m){return fields.map(k=>matrix(m[k]._matrix));}
function local(clip,x,y,skin){
    const p={x,y};
    clip.localToGlobal(p);
    skin.globalToLocal(p);
    return [p.x,p.y];
}
function dryRuns(){
    // Exercise both real ShootCore callbacks with an isolated cadence port.
    // The tests do not schedule tasks or create gameplay projectiles.
    const core=rt.load(shoot+'ShootCore.as');
    c.Dictionary={getStaticUID:p=>p===core.primaryParams?101:102};
    for(const key of ['removeStoredTask','setLaneRecoil','finishCadence','exposeCadence',
        'scheduleRecoil','updateAggregateRecoil'])core[key]=()=>{};
    core.getCadence=()=>({stopAfterCommit:false});
    core.prepareCadence=()=>true;
    core.resolveMagazineRemaining=()=>1;
    rt.setPackage('org.flashNight.arki.unit.Action.Shoot.TacticalAimController',
        Object.assign(c.TacticalAimController,{held:()=>true}));
    for(const context of [false,true])for(const style of ['veto','empty','delegated','accepted','exception']){
        const {m,f,u}=equip(['枪-长枪-RShG4Я'],context);
        const why=(context?'secondary ':'primary ')+style;
        // Leave a small moving kick so the sampled axis and visible
        // posture really differ when the fire callback declines the shot.
        u.动作A=true;
        m.prepareStandardShotPose('射击');
        m.commitGunPoseShot('长枪',u.长枪,m.__gunPoseToken,1);
        f.tick();
        u.动作A=false;
        const before=pose(m);
        const probe=m.__gunPoseProbe;
        const draws=probe.commits, solves=probe.samples;
        const clock=c._root.帧计时器.当前帧数;
        const attr={ammoCost:1,固定枪口方向:style==='veto'};
        u.hp=100;
        m.子弹属性=m.副武器子弹属性=attr;
        u.动作A=!context && style!=='veto';
        u.动作B=context && style!=='veto';
        if(style==='veto')u.__tacticalAimSession={};
        let emissions=0;
        const abort=new Error('sender rejected');
        const fire=()=>{
            emissions++;
            assert.notDeepEqual(pose(m),before,why+' must sample the raw launch transform');
            if(style==='exception')throw abort;
            if(style==='accepted')m.commitGunPoseShot('长枪',u.长枪,m.__gunPoseToken,1);
            return style==='accepted'||style==='delegated';
        };
        u.长枪射击=u.长枪副武器射击=fire;
        const ctx={params:core.subweaponParams,weaponType:'长枪副武器',fireMethodName:'长枪副武器射击',interval:100};
        const start=()=>context?core.continuousShootAs(u,ctx,100,true):
            core.continuousShoot(u,'长枪',100,core.primaryParams,100,true,null);
        if(style==='exception')assert.throws(start,e=>e===abort,why);
        else assert.equal(start(),style==='accepted'||style==='delegated',why+' result');
        assert.equal(emissions,style==='veto'?0:1,why+' no duplicate fire');
        assert.equal(probe.samples,solves+1,why+' no resample');
        assert.equal(probe.commits,draws+(style==='accepted'?1:0),why+' no false receipt');
        assert.equal(c._root.帧计时器.当前帧数,clock,why+' no new tick');
        assert.deepEqual(pose(m),before,why+' failed to restore hold');
        m.restoreGunPresentation();
        assert.deepEqual(pose(m),before,why+' replay drift');
        u.__tacticalAimSession=null;
        dispose(f);
        count.exits++;
    }
}

// A few art registrations have a substantial offset between the texture
// origin and the trigger. These anchors are in deployed skin coordinates.
const holds={
    '枪-长枪-RShG4Я':[[52,17],[199,26]],
    '枪-长枪-RShG4':[[69,17],[216,22]],
    '枪-长枪-M134':[[-89,3],[96,-16]],
    '枪-长枪-RPG':[[57,12],[-4,1]],
    '枪-手枪-P90':[null,[44,7]],
    '枪-手枪-MP40':[null,[58,-11]]
};
function check(id,mirror,goal){
    const {f,m,u,mode,arms:[arm]}=equip([id],mirror);
    const p=arm.parts,q=f.rig._mechanisms[0],r=arm.profile;
    const name=q._stance?.family || id.slice(5);
    const legacy=(id==='枪-长枪-M249' || id==='枪-手枪-Mossberg500') && p.outlet;
    const why=id+' @'+goal;
    u[mode].value.shot=0;
    c.goal=goal;
    u.动作A=true;
    f.tick();
    const inlet=m.枪.枪.装扮.枪口位置;
    const deployed=id==='枪-长枪-RShG4Я' && arm.skin._currentframe>4;
    const outlet=p.outlet || (deployed?r.idleMarker:null);
    const v=outlet || r.anchors.muzzle.visualTip;
    function data(){
        const values=frame(m);
        values.push(convert(arm.skin,v.x,v.y));
        return values;
    }
    function hold(){
        if(!holds[id] || goal!==0)return;
        for(const [i,want] of holds[id].entries()){
            if(!want)continue;
            const palm=local(i?m.farHand:m.nearHand,34,0,arm.skin);
            limits('restContact',distance(palm,want),1,why);
        }
    }
    hold();
    const rest=data();
    let previous=rest,last;
    const raw=q.support;
    let sampled;
    q.support=function(rows,frameNumber,preparing,back,angle){
        if(preparing)sampled=matrix(rows[this._id.gun]);
        return raw.call(this,rows,frameNumber,preparing,back,angle);
    };
    const list=q._manual||q._pump||q._kind==='pump'?[0]:[0,3,6,9];
    if(list.length>1)count.burst++;
    let travel=0;
    for(let age=0;age<37;age++){
        f.tick();
        if(list.includes(age)){
            sampled=null;
            const n=m.__gunPoseProbe.commits;
            m.prepareStandardShotPose('射击');
            assert.ok(sampled && m.__gunPoseProbe.ready,why+' launch sample');
            if(!legacy) {
                const axis=outlet?4:6;
                assert.deepEqual(matrix(m.枪._matrix).slice(0,axis),sampled.slice(0,axis),why+' presentation changed the bore');
            }
            const birth=convert(arm.skin,v.x,v.y);
            const projection=convert(arm.skin,v.x+p.displayDx,v.y+p.displayDy);
            m.commitGunPoseShot(mode,u[mode],m.__gunPoseToken,1);
            assert.equal(m.__gunPoseProbe.commits,n+1,why+' commit count');
            assert.equal(m.枪.枪.装扮.枪口位置,inlet,why+' marker changed');
            limits('projection',distance(projection,convert(arm.skin,v.x,v.y)),1e-6,why);
            if(outlet)limits('outlet',distance(birth,convert(arm.skin,v.x,v.y)),1e-6,why);
            const final=pose(m);
            m.restoreGunPresentation();
            assert.deepEqual(pose(m),final,why+' restore repeated a receipt');
            count.shots++;
        }
        const here=data();
        const [w,e,h,j,tip]=step(previous,here);
        limits('triggerStep',w,38,why+' trigger '+age);
        limits('elbowStep',e,38,why+' elbow '+age);
        limits('helperStep',h,40,why+' support '+age);
        limits('helperElbow',j,40,why+' support elbow '+age);
        limits('tipStep',tip,5,why+' muzzle '+age);
        travel=Math.max(travel,distance(here[4],rest[4]));
        if(q._manual && age===(q._kind==='lever'?3:5)){
            const pivot=r.anchors.chargingHandle;
            let x=pivot.x+q._bolt.x,y=pivot.y;
            if(q._kind==='lever'){
                const lever=p.lever;
                const a=lever._rotation*Math.PI/180;
                const dx=pivot.x-lever._x,dy=pivot.y-lever._y;
                x=lever._x+Math.cos(a)*dx-Math.sin(a)*dy;
                y=lever._y+Math.sin(a)*dx+Math.cos(a)*dy;
            }
            const hand=local(m.nearHand,34,0,arm.skin);
            limits('manualContact',distance(hand,[x,y]),3.1,why+' operating palm');
            count.manual++;
        }
        previous=last=here;
    }
    limits('settle',Math.max(...step(rest,last)),1e-5,why+' return');
    assert.ok(travel>0.2,why+' frozen recoil');
    hold();
    if(!goal){family[name]=(family[name]||0)+1;count.guns++;}
    c.goal=NaN;
    dispose(f);
}
for(const [index,id] of all.entries())check(id,!!(index%2),0);
for(const key of [...Object.keys(holds),'枪-长枪-M16A1','枪-长枪-AWP','枪-长枪-DTA SRS',
    '枪-长枪-Marlin1895','枪-手枪-SPAS12','枪-手枪-战术版莫斯伯格590'])
    for(const angle of [16,-18])check(key,angle>0,angle);
assert.ok(count.guns===all.length && count.manual>=20 && Object.keys(family).length>=10);
dryRuns();
console.log(JSON.stringify({passed:true,count,family,peaks,
    scope:'Source-level pose, wrist/arm steps in actor coordinates, tips in fixture world units. Renderer and projectile ports.'}));
