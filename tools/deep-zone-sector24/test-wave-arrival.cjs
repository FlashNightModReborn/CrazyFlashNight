'use strict';
// 执行正式 WaveSpawner、WaveArrival、WaveSpawnLedger。显示列表和装备图层是替身，
// 首帧执行顺序、同名重绑定、真实装扮与 AI 接管由 CS6 和游戏内复核。
const assert=require('node:assert/strict');
const {createFixture}=require('../cfn-451-452/source-fixture');
const base='scripts/类定义/org/flashNight/arki/';
function trial() {
    const f=createFixture(),{c,r,rt,world,sp,entry,wave,start,facts}=f;
    rt.load(base+'unit/UnitUtil.as');
    rt.load(base+'unit/Cf6BodyScaleRules.as');
    rt.load(base+'scene/WaveArrival.as');
    c.DressupInitializer={prepareArrivalAppearance(u){u.prop={};}};
    r.敌人函数={状态改变(){}};
    let armed=0,destroyed=0;
    Object.assign(c.SceneManager.instance,{
        declareDepth(clip,policy){clip.__dmOwner={policy};},
        captureWorldClip(clip){return clip.__dmOwner;},
        renameWorldClip(clip,name){
            if(world[name])return;
            delete world[clip._name];clip._name=name;world[name]=clip;
            return clip;
        },
        destroyWorldClip(clip,handle){
            assert.equal(handle,clip.__dmOwner);
            assert.equal(world[clip._name],clip);
            delete world[clip._name];delete clip._parent;destroyed++;
        }
    });
    facts.onBirth=u=>{
        u.man={_totalframes:12,stop(){this.held=true;},play(){this.held=false;}};
        u.人物文字信息={_visible:true};
        u.gotoAndStop=function(label){this.poseFrame=label;};
        u.setMask=function(mask){this.mask=mask;};
    };
    r.初始化敌人模板=function(){
        assert(this.__waveSpawnTicket.reserved);
        assert.equal(this.__waveArrival,undefined);
        this.hp=100;armed++;
    };
    const carrier=world.carrier={_name:'carrier',_parent:world,__dmOwner:{}};
    const row=entry({x:310,y:349,Parameters:{攻击模式:'长枪',身高:175}});
    start([wave([row,entry({Quantity:2}),entry({InstanceName:'named'})])]);
    function hold(seat){
        const u=seat.unit;
        assert(c.WaveArrival.hold(u));
        seat.lockIdle();seat.pose(100,200,.8,carrier);
        assert.equal(u.man.held,true);assert.equal(u.mask,carrier);
        assert.deepEqual([u._x,u._y,u._xscale,u._yscale],[100,200,-80,80]);
        assert.equal(u.人物文字信息._visible,false);
        for(const k of ['__waveSpawnTicket','hp','是否为敌人','cf6SpawnWave','攻击模式'])assert.equal(u[k],undefined,k);
        return u;
    }
    return {...f,carrier,hold,request:(i=0)=>sp.prepareArrival(carrier,0,i,'enemy','左'),
        birth:()=>sp.spawn(row.Attribute,1,0,1,0),tally:()=>[facts.births.length,armed,destroyed,world.地图.僵尸型敌人场上实际人数]};
}
{
    const f=trial(),{carrier,world,sp,hold,request,birth,tally}=f;
    assert.equal(request(1),null);assert.equal(request(2),null);
    assert.equal(request(-1),null);assert.equal(request(0.5),null);assert.equal(request(3),null);
    assert.equal(sp.prepareArrival(carrier,1,0,'enemy','左'),null);
    assert.equal(sp.prepareArrival(null,0,0,'enemy','左'),null);
    assert.equal(sp.prepareArrival(carrier,0,0,'wrong','左'),null);
    const handle=carrier.__dmOwner;
    for(const h of [undefined,{loading:{}},{mode:'retiring'}]){
        carrier.__dmOwner=h;
        assert.equal(sp.canPrepareArrival(carrier),false);
        assert.equal(request(),null);
        assert.deepEqual(tally(),[0,0,0,0]);
    }
    carrier.__dmOwner=handle;
    assert.equal(sp.canPrepareArrival(carrier),true);
    const first=request();assert.equal(first,request());
    const rival=world.rival={_name:'rival',_parent:world,__dmOwner:{}};
    assert.equal(sp.prepareArrival(rival,0,0,'enemy','左'),null);
    const u=hold(first),prop=u.prop,body=u.man;
    assert.deepEqual(tally(),[1,0,0,0]);
    assert(birth());assert.equal(world['敌人_0_1_1'],u);
    assert.equal(u.prop,prop);assert.equal(u.man,body);assert.equal(body.held,false);
    assert.equal(u.mask,null);assert.equal(u.攻击模式,'长枪');
    assert.deepEqual([u._x,u._y,u.产生源,u.cf6SpawnOrdinal,u.__waveSpawnTicket.committed],[310,349,'地图',0,true]);
    first.cancel();first.pose(1,1,1);assert.equal(u._x,310);
    assert.deepEqual(tally(),[1,1,0,1]);
    assert(f.c.WaveSpawnLedger.releaseUnit(u,false));assert.deepEqual(tally(),[1,1,0,0]);
    sp.close();
}
for(const why of ['cancel','ownerGone','ownerRebound','reloading','retiring','notReady','closed','wrongWorld']){
    const f=trial(),seat=f.request(),u=seat.unit;
    if(why!=='notReady')f.hold(seat);
    if(why==='cancel'){seat.cancel();seat.cancel();}
    if(why==='ownerGone')delete f.world.carrier;
    if(why==='ownerRebound')f.carrier.__dmOwner={};
    if(why==='reloading')f.carrier.__dmOwner.loading={};
    if(why==='retiring')f.carrier.__dmOwner.mode='retiring';
    if(['ownerGone','ownerRebound','reloading','retiring'].includes(why)){
        seat.pose(60,50,1); assert.equal(u._x,100);
    }
    if(why==='closed'){
        f.sp.close();assert.deepEqual(f.tally(),[1,0,1,0]);continue;
    }
    if(why==='wrongWorld'){
        f.world.__stageReturnWorldIdentity={};seat.cancel();
        assert.deepEqual(f.tally(),[1,0,0,0]);continue;
    }
    assert(f.birth());assert.equal(seat.closed,true);
    assert.notEqual(f.world['敌人_0_1_1'],u);
    assert.deepEqual(f.tally(),[2,0,1,1]);
    f.sp.close();
}
{
    const f=trial(),old=f.request(),orphan=f.hold(old);
    old.cancel();
    const current=f.request(),u=f.hold(current);
    assert.equal(orphan._name,u._name);
    old.cancel();old.pose(42,1,1);
    assert.equal(u._x,100);
    assert(f.birth());assert.equal(f.world['敌人_0_1_1'],u);
    assert.deepEqual(f.tally(),[2,1,1,1]);
    f.sp.close();
}
console.log('Wave arrival OK. Single admission, attachment continuity, ownership, cancellation, fallback and retirement.');
