'use strict';
// node tools/gun-performance/test-series-motion.cjs
// Runs the production lazy loader, binding, pose, clocks and event gates.
// Drawing, mods, ammo and physics are observation ports. No CS6 pixel claim.
const assert = require('node:assert/strict');
const {loadVisuals} = require('./test-visual-fixture.cjs');
const {environment} = require('../cfn-107/persistent-tests');
const {profiles} = require('./coating-profiles.cjs');
const atlas = require('../../data/gun-atlas/atlas.v1.json').dressups;
const ids = Object.keys(profiles);
const shoot = 'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/';
const counts = {profiles:ids.length, indexed:0, decoded:0, cuts:0, placements:0,
    shots:0, reloads:0, commits:0, samples:0, drops:0, held:0, gates:0, cancels:0, nativeGuards:0, heldGates:0, doubleDrums:0, service:0, liveRefs:0, dualBores:0, nativeTubes:0, drumLoops:0,
    payloadOnly:0, guardCases:0, restricted:0, reloadOnly:0, drawnOnly:0, nativeSwaps:0};
const kinds = {};
const dominator='枪-手枪-dominator', iron='枪-长枪-铁枪', guitar='枪-长枪-吉他喷火器';
const chaos='枪-长枪-混沌使者', shark='枪-长枪-怒海狂鲨';
const d12='枪-长枪-Antigravity-D12棱堡链炮', thor='枪-长枪-双面雷神';
const thorPins={18:{x:309.9,y:-48.35},32:{x:245,y:-48.35}};
const {c,rt,fixture,clip} = environment();
const events = {drops:[], held:[], gates:[]};
const R = c.ReloadManager;
const near = (a,b,label) => assert.ok(Math.abs(a-b)<0.00051, label+' '+a+' vs '+b);

function install() {
    loadVisuals(rt);
    c.Matrix.prototype.createGradientBox=function(w,h,r,x,y) {
        assert.ok(w>0 && h>0 && Number.isFinite(w+h+r+x+y));
        this.gradientBox=true;
    };
    for (const file of ['GunSupplyArt','GunSeriesAction','GunPartRig'])
        rt.load(shoot+file+'.as');
    c.BitmapData = class {
        constructor(width,height) { Object.assign(this,{width,height,reads:0,clears:0}); }
        draw() {this.reads++;} fillRect() {this.clears++;} dispose() {this.disposed=true;}
    };
    c.GunAtlasMods = {
        sync(u,slot,skin) { skin.__gunParts.modLayer={}; },
        release() {}
    };
    c.GunMagazineDrop = {release(u,p,slot) {
        assert.ok(p===u[slot+'_引用'].__gunParts && p.active && p.mag._visible,p.id+' drop owner');
        assert.ok(!p.profile.noDrop && Number.isFinite(p.mag._x+p.mag._y+p.mag._rotation));
        const pin = p.profile.anchors.magazine.topSeat;
        assert.ok(Math.hypot(p.mag._x-pin.x,p.mag._y-pin.y)>5,p.id+' clear of seat');
        if (p.column) assert.ok(p.column._visible && p.column._yscale===100,p.id+' whole column');
        if (p.drawnOnly) checkColumn(p,true);
        events.drops.push([slot,p.id]);
        counts.drops++;
        return true;
    }};
    c.ShellSystem = {releaseHeld(u,p) {
        assert.ok(p.profile.holdCase && p.cases>0 && p.active,p.id+' held case ticket');
        const slot = u.man.__reloadDriver._magTicket.slot;
        assert.ok(u[slot+'_引用'].__gunParts===p,p.id+' case owner');
        events.held.push([slot,p.id]);
        p.cases=0;
        counts.held++;
    }};
    c.LongGunSubWeaponCore.hasSubweapon=()=>false;
    c.ShootCore.stopForReload=()=>{};
    // Observe one repeat and one exit at the actual tube gate without touching inventory.
    R.commitRoundGate=(man,slot)=>{
        const driver=man.__reloadDriver;
        assert.equal(driver.position,driver._section.gate);
        events.gates.push(slot);
        counts.gates++;
        // A held empty reload selects per-round only at the first gate.
        // Observe two actual insertion cycles after that choice as well.
        const again=driver._magTicket.loops<(man.reloadHeldMode?2:1);
        R.redirectReload(man,again?man.reloadLoopBackFrame:man.reloadEndFrame);
    };
}

// Multiple contours may share a clip, with a single pivot and a single event.
function validate() {
    const api = c.GunAtlasPilot, store = c.GunVisualData;
    counts.indexed=store.inspect().count;
    assert.equal(counts.indexed,Object.keys(atlas).length);
    const series=[];
    for (const id of Object.keys(atlas)) {
        const row=store.record(id);
        assert.ok(row && row===store.record(id),id+' indexed row');
        assert.deepEqual(Object.keys(row).sort(),['body','cases','kind','mount','tuning'],id+' cold row');
        assert.ok(Object.values(row).every(v=>typeof v==='string'),id+' lazy fields');
        if(row.kind!=='S')continue;
        series.push(id);
        // Observe actual reads by the production decoder. A cache hit must
        // neither materialize the body again nor touch a neighbouring row.
        const body=row.body;
        Object.defineProperty(row,'body',{get(){counts.decoded++;return body;}});
    }
    assert.ok(ids.length);
    assert.deepEqual(series.sort(),ids.slice().sort(),'series index');
    assert.equal(api.get('枪-长枪-no-such-series-entry'),null);
    assert.equal(counts.decoded,0,'no eager reads');
    for (const id of ids) {
        const entry=profiles[id], raw=atlas[id], before=counts.decoded;
        const p=api.get(id);
        assert.ok(p && p.series && p.dressupId===id,id+' dispatch');
        assert.ok(p===api.get(id) && p===c.GunSeries.get(id),id+' cache');
        assert.equal(counts.decoded,before+1,id+' one row read');
        assert.equal(p.mechanism,entry.mechanism,id);
        assert.equal(p.noDrop,!!entry.noDrop,id);
        assert.equal(p.holdCase,raw.classification.shellEjectionTiming==='on_reload',id);
        assert.equal(p.tube,raw.gameplayFlags.reloadType==='tube',id);
        assert.equal(p.rounds,Math.max(1,+raw.gameplayFlags.capacity||1),id);
        assert.equal(p.hiddenLength,entry.hiddenLength||0,id);
        assert.equal(p.nativeFire,!!entry.nativeFire,id);
        assert.equal(p.reloadOnly,!!entry.reloadOnly,id);
        if (p.reloadOnly) counts.reloadOnly++;
        assert.equal(p.axial,!!entry.axial,id);
        assert.equal(p.shellRack,!!entry.shellRack,id);
        assert.equal(p.flint,!!entry.flint,id);
        assert.equal(p.nativeBelt,!!entry.nativeBelt,id);
        assert.equal(p.idleFrame,entry.idleFrame??1,id);
        assert.equal(p.otherFrame,entry.otherFrame??-1,id);
        assert.equal(!!p.childClock,entry.idleNode==='skin.动画',id);
        assert.equal(!!p.dualBore,!!entry.secondaryPivotCheck,id);
        assert.equal(!!p.doubleDrum,!!entry.secondaryPivotCheck && p.mechanism==='cylinder',id);
        assert.equal(!!p.service,!!entry.serviceLatch,id);
        assert.equal(!!p.payloadOnly,!!entry.payloadOnly,id);
        if (p.payloadOnly) {
            assert.equal(p.cuts.length,0,id+' payload carries no gun art');
            counts.payloadOnly++;
        }
        if (p.service) {
            near(p.serviceDy,entry.serviceDy||0,id+' service offset');
            counts.service++;
        }
        if (entry.localBoundsWithMarker) {
            const b=p.bounds;
            [b.xMin,b.yMin,b.xMax,b.yMax].forEach((v,i)=>near(v,entry.localBoundsWithMarker[i],id+' library bounds'));
        }
        near(p.coverAngle,entry.coverAngle??-48,id+' hinge travel');
        kinds[p.mechanism]=(kinds[p.mechanism]||0)+1;
        const [ox,oy,z]=entry.registration, a=p.anchors;
        const dx=entry.idleOffsetX||0,dy=entry.idleOffsetY||0;
        function vertices(actual,source,label,shift=true) {
            assert.equal(actual.length,source.length,id+' '+label);
            for (let i=0;i<actual.length;i++) {
                const offset=shift?(i%2?dy:dx):0;
                near(actual[i],(source[i]-(i%2?oy:ox))/z+offset,id+' '+label+' '+i);
            }
        }
        function pin(pt,pixels) { vertices([pt.x,pt.y],pixels,'pin'); }
        const markers=raw.provenance.existingMarkers;
        const primary=p.dualBore?markers.枪口位置0:entry.marker;
        near(p.pivotCheck.x,primary.x,id+' marker x');
        near(p.pivotCheck.y,primary.y,id+' marker y');
        if (p.dualBore) {
            near(p.pivot2.x,markers.枪口位置1.x,id+' secondary x');
            near(p.pivot2.y,markers.枪口位置1.y,id+' secondary y');
            counts.dualBores++;
        }
        if (p.doubleDrum) {
            pin(p.feed2,entry.secondaryFeedPx);
            assert.ok(entry.secondaryLipPx && entry.paths.cylinder && entry.paths.cylinder2,id+' double contours');
            counts.doubleDrums++;
        }
        // First-frame origin and outlet are independent of the idle-frame cutouts.
        vertices([a.muzzle.visualTip.x,a.muzzle.visualTip.y],entry.tipPx,'tip',false);
        assert.equal(!!p.idleMarker,!!entry.idleMarker,id+' idle registration');
        if (entry.idleMarker) {
            assert.ok(p.nativeFire && p.nativeBore,id+' retain native shot');
            near(p.idleOffsetX,dx,id+' rest frame dx');
            near(p.idleOffsetY,dy,id+' rest frame dy');
            near(p.idleMarker.x,entry.idleMarker.x,id+' idle marker x');
            near(p.idleMarker.y,entry.idleMarker.y,id+' idle marker y');
            pin(a.hands.reloadHandTarget,entry.feedPx);
            pin(a.ejectionPort,entry.portPx);
            if (p.mechanism==='rocket'||p.mechanism==='pod') counts.nativeTubes++;
        }
        pin(a.chargingHandle,entry.handlePx);
        near(a.chargingHandle.pullTravelPx,entry.travel,id+' travel');
        pin(a.magazine.topSeat,entry.lipPx);
        pin(a.magazine.bottomTip,entry.footPx || entry.lipPx);
        pin(a.magazine.wellCenter,entry.feedPx || entry.lipPx);
        if (entry.axis!=null && !['up','top'].includes(p.mechanism))
            near(a.magazine.insertDirDeg,entry.axis,id+' axis');
        const paths = Object.entries(entry.paths);
        assert.equal(p.cuts.length,paths.length,id+' contours');
        for (const [i,[key,source]] of paths.entries()) {
            const [role,x,y,points]=p.cuts[i];
            const separate=p.doubleDrum && key==='cylinder2';
            assert.equal(role,separate?key:key.replace(/[23]$/,''),id+' part');
            const pivot = {bolt:entry.handlePx,hammer:entry.handlePx,cover:entry.coverPx||entry.handlePx,
                cylinder2:entry.secondaryLipPx,belt:entry.beltPx,port:entry.portPx}[role];
            if (role!=='port'||pivot) vertices([x,y],pivot||entry.lipPx,role+' pivot');
            vertices(points,source,role);
            counts.cuts++;
        }
        assert.equal(p.bridges.length,entry.bridgePx?.length||0);
        p.bridges.forEach((points,i)=>vertices(points,entry.bridgePx[i],'bridge'));
    }
}

function drawingClip(name,depth) {
    const noop=()=>{};
    function point(x,y) { assert.ok(Number.isFinite(x+y),'finite drawing coordinates'); }
    return this[name]={_name:name,_parent:this,_visible:true,_x:0,_y:0,_rotation:0,
        transform:{},getDepth:()=>depth,createEmptyMovieClip:drawingClip,
        clear:noop,fills:0,curves:0,bitmaps:0,moveTo:point,lineTo:point,endFill:noop,lineStyle:noop,
        beginBitmapFill(){this.bitmaps++;},
        beginFill(colour){assert.ok(Number.isFinite(colour));this.fills++;},
        curveTo(a,b,x,y){point(a,b);point(x,y);this.curves++;},
        beginGradientFill(type,colours,alpha,ratios,matrix) {
            assert.equal(type,'radial');
            assert.ok(matrix.gradientBox && colours.length===alpha.length && alpha.length===ratios.length);
            this.gradient=true;
        },
        setMask(mask){this.mask=mask;},
        removeMovieClip(){delete this._parent[this._name];}};
}
function placeMarker(tip,pin) {
    tip._x=tip._matrix.tx=pin.x;
    tip._y=tip._matrix.ty=pin.y;
}
function nativeOwner(u,slot,skin,id,mirror) {
    u.version=37;
    if (id===chaos) {
        const registry=u.__ancientTurret={},binding={};
        registry[slot]={自机:u,版本号:u.version,ancientRegistry:registry,ancientSlot:slot,ancientDispatcher:u.dispatcher,
            ancientMode:'chaos',item:u[slot],gunBinding:binding,ancientBinding:binding,state:'idle'};
    } else if (id===guitar) {
        const clock=skin.动画;
        clock._currentframe=mirror?13:15;
        u.__rockQueenRefs={guitar:{rockAlive:true,自机:u,rockItem:u[slot],改变武器类型许可:false,
            改变武器类型计数:-1,animFrame:clock._currentframe,weaponMode:mirror?'机枪':'喷火器'}};
    } else if (id===dominator) {
        u._parent=c._root.gameworld;
        u.__playerStatBody={};u.__dominatorItem=u[slot];
        u['武器类型:dominator']=mirror?'击杀模式':'麻醉模式';
        u.dominator动画帧=mirror?50:1;
        const identity=skin.__dressupPlacementIdentity;
        Object.assign(identity,{key:slot,actor:u,item:u[slot],body:u.__playerStatBody,world:u._parent});
        u.dressupRegistry[slot]={identity};
    } else if (id===shark) u.长枪射击ing=false;
}
function mount(f,mode,list,mirror) {
    const u=f.unit,m=f.man;
    c.TargetCacheManager.findHero=()=>u;
    u._matrix.a=mirror?-1:1;
    u.被动技能={枪械师:{启用:false}};
    u.动作A=u.动作B=u.动作C=false;
    const arms=list.map((id,i)=>{
        const slot=mode==='双枪'?(i?'手枪2':'手枪'):mode;
        const holder=(i?m.枪2:m.枪).枪,skin=holder.装扮,tip=skin.枪口位置;
        const profile=c.GunAtlasPilot.get(id), pin=profile.pivotCheck;
        assert.equal(!!skin && skin===u[slot+'_引用'],true,id+' binding');
        assert.equal(atlas[id].identity.slotUse,slot==='手枪2'?'手枪':slot);
        holder._matrix.tx=slot==='手枪2'?0:slot==='手枪'?28.5:44.95;
        holder._matrix.ty=slot==='手枪2'?0:slot==='手枪'?-4.5:-5.5;
        holder.getNextHighestDepth=()=>10;
        holder.createEmptyMovieClip=drawingClip;
        skin.maskCalls=0;
        skin.setMask=mask=>{
            skin.maskCalls++;
            assert.ok(!profile.payloadOnly || !mask,id+' unexpectedly masked live art');
            skin.mask=mask;
        };
        skin.__dressupPlacementIdentity={};
        const bounds=profiles[id].localBoundsWithMarker;
        skin.getBounds=target=>{
            assert.ok(target===skin,id+' local bounds');
            if (!bounds) return {...profile.bounds};
            return {xMin:bounds[0],yMin:bounds[1],xMax:bounds[2],yMax:bounds[3]};
        };
        skin._totalframes=profiles[id].frameCount||atlas[id].provenance.frameCount;
        skin._currentframe=profile.childClock?1:profile.idleFrame;
        if (profile.nativeFire) {
            const child=clip('动画',skin,new c.Matrix(0.9,0,0,1.1,12,15));
            child._visible=profile.childClock || !mirror;
            child._currentframe=profile.childClock?profile.idleFrame:(profile.nativeBelt || profile.childClock===false?2:1);
            child._totalframes=profile.childClock?Math.max(4,profile.idleFrame+1,profile.otherFrame):4;
        }
        placeMarker(tip,profile.idleMarker && mirror?profile.idleMarker:pin);
        u[slot].name=profiles[id].item;
        u[slot+'_装扮']=skin.__gunAtlasId=id;
        u[slot+'属性'].reloadType=atlas[id].gameplayFlags.reloadType;
        u[slot+'弹匣容量']=profile.rounds;
        u[slot].value.shot=profile.rounds;
        nativeOwner(u,slot,skin,id,mirror);
        if (id===d12) {
            u.__d12Bastion={[slot]:{自机:u,item:u[slot],版本号:u.version,d12Slot:slot,
                activeSkill:0,phase:0,disposed:false}};
        }
        if (profile.dualBore) {
            const q=profile.pivot2;
            tip._name='枪口位置0';
            skin.枪口位置0=tip;
            clip('枪口位置1',skin,new c.Matrix(1,0,0,1,q.x,q.y));
            skin.枪口位置=mirror?skin.枪口位置1:skin.枪口位置0;
            if (profile.childClock) skin.动画._currentframe=mirror?15:(id===iron?41:1);
        }
        const restricted=id===dominator && mode!=='手枪';
        const arm={slot,id,skin,tip:skin.枪口位置,profile,restricted,native:profile.dualBore && mirror?profile.pivot2:pin};
        if (id===thor) {
            // Deliberately offer a valid port on the wrong native frame first.
            arm.idle=mirror?32:18;
            arm.native=thorPins[arm.idle];
            skin._currentframe=mirror?18:32;
            placeMarker(tip,arm.native);
        }
        return arm;
    });
    f.tick();
    for (const arm of arms) {
        const {id,slot,skin,tip,profile}=arm;
        if (id===thor) {
            const pending=skin.__pendingGunArt;
            assert.ok(!skin.__gunParts && pending?.owner===skin.__dressupPlacementIdentity,id+' mismatched frame deferred');
            f.rig.syncPose();
            assert.ok(skin.__pendingGunArt===pending,id+' no repeated bind on the same frame');
            skin._currentframe=arm.idle;
            f.tick();
            assert.ok(!skin.__pendingGunArt && f.rig._mechanisms[0],id+' stable frame re-adopted');
        }
        const p=skin.__gunParts;
        assert.ok(p && p.profile===profile && c.GunPartRig.bind(u,slot,skin)===p,id+' installed');
        if (profile.idleMarker) {
            const initial=mirror?profile.idleMarker:profile.pivotCheck;
            near(tip._x,initial.x,id+' first bind x');
            near(tip._y,initial.y,id+' first bind y');
            arm.native=id===guitar && !mirror?profile.pivotCheck:profile.idleMarker;
            placeMarker(tip,arm.native);
            assert.ok(c.GunPartRig.bind(u,slot,skin)===p,id+' idle rebind');
        }
        const exit=profile.nativeBore?arm.native:profile.anchors.muzzle.visualTip;
        if (profile.doubleDrum) {
            assert.ok(p.cylinder && p.cylinder2 && p.cylinder!==p.cylinder2,id+' independent rotating clips');
        }
        if (profile.guardBounds) {
            const original=skin.getBounds;
            skin.getBounds=target=>({...original(target),xMin:profile.bounds.xMin-12});
            assert.ok(c.GunPartRig.bind(u,slot,skin)==null,id+' same marker in wrong library');
            skin.getBounds=original;
        }
        if (profile.dualBore) {
            assert.ok(skin.枪口位置===tip && skin.枪口位置0!==skin.枪口位置1,id+' muzzle alias');
            const second=skin.枪口位置1;
            skin.枪口位置=mirror?skin.枪口位置0:second;
            assert.ok(c.GunPartRig.bind(u,slot,skin)===p,id+' native port switch keeps attachment');
            skin.枪口位置=tip;
            delete skin.枪口位置1;
            assert.ok(c.GunPartRig.bind(u,slot,skin)==null,id+' missing sibling port');
            skin.枪口位置1=second;
            assert.ok(c.GunPartRig.bind(u,slot,skin)===p,id+' native ports restored');
        }
        near(tip._x,exit.x,id+' outlet x');
        near(tip._y,exit.y,id+' outlet y');
        const origin={x:0,y:0},forward={x:1,y:0};
        skin.localToGlobal(origin);skin.localToGlobal(forward);
        assert.ok((forward.x-origin.x)*(mirror?-1:1)>0,id+' world facing');
        assert.equal(!!p.shell,profile.noDrop||profile.tube,id+' load payload');
        arm.parts=p;
        if (profile.nativeBelt) {
            assert.ok(p.beltArt===skin.动画,id+' native belt child');
            arm.beltVisible=p.beltArt._visible;
        }
        arm.roles=[...new Set(Array.from(profile.cuts,q=>q[0]))];
        if (p.shell) arm.roles.push('shell');
        arm.initial=layers(arm);
        const drawnOnly=profile.hiddenLength>0 && profile.cuts.length===1 &&
            profile.cuts[0][0]==='mag' && profile.cuts[0][3].length===0;
        assert.equal(!!p.drawnOnly,drawnOnly,id+' pure vector path');
        if (p.drawnOnly) {
            counts.drawnOnly++;
            assert.ok(p.texture.width===1 && p.texture.height===1 && !p.aperture,id+' placeholder only');
            checkColumn(p,false);
        }
        if (profile.payloadOnly) {
            assert.ok(p.texture.width===1 && p.texture.height===1,id+' empty texture lifetime');
            if (profile.mechanism==='rotary') {
                assert.ok(!p.mag && !p.linkedRounds && !p.aperture && !p.shell.mask,id+' native motor stays fixed');
                assert.ok(p.shell.fills>=36 && !profile.noRound && profile.nativeFire && profile.nativeBore,id+' independent belt');
            } else {
                assert.ok(p.shell.curves>=16 && p.shell.fills>=6,id+' drawn contact prop');
                if (profiles[id].supply==='sbc')
                    assert.ok(p.shell.gradient && p.shell.mask===p.root.supplyLip && p.shell.mask,id+' masked ball');
                else assert.ok(!p.shell.mask && p.shell.fills>=15,id+' unmasked cartridge');
            }
        }
        counts.placements++;
    }
    return arms;
}
function layers(arm) {
    return arm.roles.map(key=>{
        const q=arm.parts[key];
        return [q._x,q._y,q._rotation,q._visible];
    });
}
function checkColumn(p,shown) {
    assert.ok(!p.skin.maskCalls && !p.texture.reads && !p.texture.clears && !p.mag.plate.bitmaps,
        p.id+' vector path cannot sample or mask the skin');
    assert.ok(p.column && p.column._parent===p.mag && p.mag._parent===p.root && p.column.fills>0,
        p.id+' actual column geometry');
    const visible=p.column._visible && p.column._yscale>0 && p.mag._visible && p.root._visible;
    assert.equal(visible,shown,p.id+' visible column through its parent chain');
}
function rest(arm) {
    const {parts:p,id,skin}=arm;
    assert.ok(!p.active && !skin.mask && !p.column?._visible && !p.caddy?._visible,id+' original visible');
    assert.deepEqual(layers(arm),arm.initial,id+' at rest');
    if (p.drawnOnly) {
        assert.ok(!p.mag.plate._visible && !p.follower._visible,id+' no insert in rest pose');
        checkColumn(p,false);
    }
    if (arm.profile.dualBore) {
        assert.ok(skin.枪口位置===arm.tip,id+' current muzzle preserved');
        for (const [tip,pin] of [[skin.枪口位置0,arm.profile.pivotCheck],[skin.枪口位置1,arm.profile.pivot2]]) {
            near(tip._x,pin.x,id+' original muzzle x');
            near(tip._y,pin.y,id+' original muzzle y');
        }
    }
    if (p.beltArt) {
        const m=p.beltArt.transform.matrix;
        for (const key of ['a','b','c','d','tx','ty']) near(m[key],p.beltBind[key],id+' belt reset');
    }
}
function fire(f,arms) {
    const m=f.man;
    for (const [hand,arm] of arms.entries()) {
        const {slot,id,parts:p,profile:r}=arm;
        const before=m.__gunPoseProbe.commits;
        m.prepareStandardShotPose(hand?'射击2':'射击');
        assert.ok(m.__gunPoseProbe.ready,id+' ready');
        m.commitGunPoseShot(slot,f.unit[slot],{},1);
        assert.equal(m.__gunPoseProbe.commits,before,id+' stale ticket');
        rest(arm);
        m.commitGunPoseShot(slot,f.unit[slot],m.__gunPoseToken,1);
        assert.equal(m.__gunPoseProbe.commits,before+1,id+' receipt');
        if (r.nativeFire || r.reloadOnly) rest(arm);
        else {
            assert.ok(p.active && p.skin.mask===p.aperture,id+' active shot');
            if (p.mag) near(p.mag._x,r.anchors.magazine.topSeat.x,id+' retained mag');
            if (p.bolt && !r.noDrop && r.mechanism!=='bolt') {
                const h=r.anchors.chargingHandle;
                const cycle=c.GunAtlasPilot.tuning(id)?.cycleMode;
                const moves=cycle==null?r.reciprocates:cycle==='reciprocating';
                near(p.bolt._x,h.x-(moves?h.pullTravelPx:0),id+' shot stroke');
            }
            if (r.flint) {
                near(p.lever._rotation,r.anchors.chargingHandle.pullTravelPx,id+' flint strike');
                near(p.bolt._rotation,18,id+' flash pan');
            }
            assert.ok(!p.shell?._visible,id+' no ammunition prop on firing');
        }
        if (arms.length===2) rest(arms[1-hand]);
        // Skip quiescent frames: the shot clock is absolute.
        const motion=f.rig._mechanisms[hand];
        motion.showFire(c._root.帧计时器.当前帧数+=3);
        if (r.nativeFire || r.reloadOnly) rest(arm);
        else {
            const kind=r.mechanism,travel=r.anchors.chargingHandle.pullTravelPx;
            if (kind==='pump') near(p.pump._x,r.anchors.magazine.topSeat.x-travel,id+' pump');
            if (kind==='lever') near(p.lever._rotation,r.flint?0:-travel,id+' lever');
            if (kind==='bolt' || r.manualBolt) {
                near(p.bolt._rotation,-20,id+' unlocked');
                assert.equal(r.delayEject,5,id+' case timing');
                motion.showFire(c._root.帧计时器.当前帧数+=2);
                near(p.bolt._x,r.anchors.chargingHandle.x-travel,id+' rear stop');
                if (p.port) near(p.port._x,r.anchors.ejectionPort.x-12,id+' open port');
            }
        }
        motion.showFire(c._root.帧计时器.当前帧数+=(r.mechanism==='bolt'||r.manualBolt) ? 8 : 4);
        rest(arm);
        counts.shots++;
    }
}
function sample(f,arm,progress) {
    const {parts:p,profile:r,id}=arm;
    const m=f.man;
    if (arm.restricted) {
        rest(arm);
        progress.rejected=true;
        return;
    }
    assert.ok(p.active && (r.payloadOnly||p.drawnOnly?!p.skin.mask:p.skin.mask===p.aperture),id+' active reload');
    if (p.drawnOnly) {
        assert.ok(p.mag.plate._visible,id+' column layer active');
        if (p.newMag && p.mag._visible && p.column._yscale>0.5) {
            checkColumn(p,true);
            progress.freshColumn=true;
        } else if (!p.mag._visible) checkColumn(p,false);
    }
    for (const part of [m.nearHand,m.farHand,m.nearFore,m.farFore,m.枪,m.枪2]) {
        if (!part) continue;
        const a=part._matrix;
        assert.ok(Number.isFinite(a.tx+a.ty+a.a+a.b+a.c+a.d) && Math.abs(a.a*a.d-a.b*a.c)>0.01,
            id+' finite arm or gun basis');
    }
    for (const [i,key] of arm.roles.entries()) {
        const mc=p[key],[x,y]=arm.initial[i];
        const d=Math.hypot(mc._x-x,mc._y-y,mc._rotation);
        assert.ok(Number.isFinite(d),id+' '+key+' transform');
        if (mc._visible) progress[key]=Math.max(progress[key]||0,d);
    }
    if (p.cover && p.bolt && r.mechanism==='top') {
        // On the hinged receiver, the latch follows the lid. Resolve stroke
        // in the lid basis before deciding whether the chamber was cycled.
        const a=p.cover._rotation*Math.PI/180;
        const x=p.bolt._x-p.cover._x,y=p.bolt._y-p.cover._y;
        const closed=r.anchors.chargingHandle;
        near(-Math.sin(a)*x+Math.cos(a)*y,closed.y-p.cover._y,id+' lid-local bolt height');
        const slide=closed.x-p.cover._x-(x*Math.cos(a)+y*Math.sin(a));
        assert(slide>=-0.01&&slide<=closed.pullTravelPx+0.01,id+' latch on lid');
        progress.latchStroke=Math.max(progress.latchStroke||0,slide);
    }
    if (p.mag) {
        if (r.noDrop && ['energy','canister','rocket','pod','custom'].includes(r.mechanism)) {
            const mag=r.anchors.magazine, axis=mag.insertDirDeg*Math.PI/180;
            const dx=p.mag._x-mag.topSeat.x,dy=p.mag._y-mag.topSeat.y;
            assert.ok(dx*Math.cos(axis)+dy*Math.sin(axis)<=0.001,id+' outward removal');
        }
        progress.hidden ||= !p.mag._visible;
        progress.fresh ||= p.mag._visible && p.newMag;
    }
    if (r.supplyKind==='drum') {
        assert.ok(!p.shell._visible,id+' no front disc over side artwork');
        progress.drumOff ||= !p.cylinder._visible;
        progress.drumBack ||= progress.drumOff && p.cylinder._visible;
    }
    if (r.nativeBelt) {
        const b=p.beltArt, m=b.transform.matrix;
        assert.ok(b._visible===arm.beltVisible && b._currentframe===2,id+' preserve native belt');
        near(m.a*m.d-m.b*m.c,0.99,id+' belt scale');
        if (Math.abs(m.ty-p.beltBind.ty)>1) progress.nativeBelt=true;
    }
    if (p.column?._visible) {
        assert.ok(p.mag._visible && p.column._yscale>0 && p.column._yscale<=100,id+' hidden column');
        progress.exposed=true;
    }
    if (p.shell?._visible) {
        progress.payload=true;
        if (r.doubleDrum) {
            const middle=(p.cylinder._x+p.cylinder2._x)/2;
            progress[p.shell._x<middle?'rear':'front']=true;
        }
    }
    if (r.service) {
        const handle=r.anchors.chargingHandle;
        const stroke=handle.x-p.bolt._x;
        assert.ok(!p.shell?._visible,id+' no extra cartridge on a native latch');
        near(p.bolt._y-handle.y,stroke*r.serviceDy/handle.pullTravelPx,id+' latch axis');
        progress.latch=Math.max(progress.latch||0,stroke);
    }
    const heldTube=['rocket','pod'].includes(r.mechanism) && r.nativeFire && !r.nativeBore;
    if (heldTube) {
        const tip=r.anchors.muzzle.visualTip;
        assert.equal(arm.skin._currentframe,1,id+' held tube');
        near(arm.tip._x,tip.x,id+' held aperture x');
        near(arm.tip._y,tip.y,id+' held aperture y');
        assert.ok(!p.shell?._visible,id+' no second native payload');
    }
    if (r.idleMarker) {
        near(arm.tip._x,arm.native.x,id+' live idle x');
        near(arm.tip._y,arm.native.y,id+' live idle y');
        assert.ok(!p.shell?._visible,id+' no duplicate launcher round');
    }
    if (id===chaos) {
        const lifted=p.mag._y-r.anchors.magazine.topSeat.y;
        near(p.mag._rotation,-9*lifted/24,id+' hinged feed drum');
        progress.lowered=Math.max(progress.lowered||0,lifted);
    }
    if (r.payloadOnly && p.shell._visible) {
        const f=r.anchors.magazine.wellCenter;
        const dx=p.shell._x-f.x,dy=p.shell._y-f.y;
        progress.carried ||= r.mechanism==='rotary' ? dy>=0.95*r.supplyTravel && dx<-20 : dy>40;
        if (profiles[id].supply==='sbc') {
            progress.clear ||= dx>25 && dy>0;
            progress.seated ||= dx<0 && Math.abs(dy)<0.01;
        } else progress.seated ||= Math.hypot(dx,dy)<0.01;
    }
    if (!progress.repeated && (id===chaos || r.service || r.idleMarker || heldTube || r.noRound || p.shell?._visible || p.discarded || (p.mag && !p.mag._visible))) {
        const before=layers(arm),num=events.held.length+events.drops.length;
        f.rig.syncPose();
        assert.deepEqual(layers(arm),before,id+' repeated sample');
        assert.equal(events.held.length+events.drops.length,num,id+' repeated event');
        progress.repeated=true;
    }
    counts.samples++;
}
function checkStroke(arm,t,perRound,tactical) {
    const {parts:p,id,profile:r}=arm;
    const kind=r.mechanism;
    if (arm.restricted) {
        assert.ok(t.rejected && !t.payload && !t.hidden,id+' only primary single pistol admitted');
        counts.restricted++;
        return;
    }
    if (r.payloadOnly) {
        assert.ok(t.payload && t.carried && t.seated,id+' insert into feed');
        if (profiles[id].supply==='sbc') assert.ok(t.clear,id+' ball clears rim');
        if (kind==='rotary') assert.ok(!p.mag && !p.texture.reads && !p.aperture,id+' no motor readback or cutout');
    } else if (id===chaos) {
        near(t.lowered,24,id+' lowered drum');
        assert.ok(t.mag>=24 && t.bolt>10 && !t.payload && !t.hidden,id+' retained drum and latch');
    } else if (r.service) {
        near(t.latch,r.anchors.chargingHandle.pullTravelPx,id+' full latch stroke');
        assert.ok(!t.payload && !t.hidden,id+' latch only');
    } else if (perRound && r.tube && !r.noDrop) {
        // XM25 / TTI retain their magazines when feeding at the tube gate.
        assert.ok(t.payload && !t.hidden && !t.fresh,id+' feed without box swap');
        near(t.mag,0,id+' box remains seated');
    } else if (!r.noDrop) {
        assert.ok(t.mag>5 && t.hidden && t.fresh,id+' magazine replacement');
        if (r.hiddenLength>0) assert.ok(t.exposed,id+' exposed column');
        if (p.drawnOnly) assert.ok(t.freshColumn,id+' incoming magazine has visible geometry');
        if (p.belt) assert.ok(t.belt>4,id+' links');
        if (r.nativeBelt) assert.ok(t.nativeBelt,id+' lift native links');
        if (p.cover) assert.ok(t.cover>5,id+' cover');
        if (p.bolt && r.anchors.chargingHandle.pullTravelPx>0) {
            const stroke=(p.cover && kind==='top')?t.latchStroke:t.bolt;
            if (tactical) near(stroke,0,id+' chamber retained');
            else assert.ok(stroke>r.anchors.chargingHandle.pullTravelPx*0.5,id+' rack');
        }
    } else {
        const rocket=kind==='rocket'||kind==='pod';
        if (r.noRound||p.mag) assert.ok(!t.payload,id+' no duplicate loose payload');
        else assert.ok(t.payload,id+' payload');
        if (['energy','canister','custom','rocket','pod'].includes(kind)) {
            if (p.mag) assert.ok(t.mag>5 && t.hidden,id+' tethered cell exchange');
            if (p.cover) assert.ok(t.cover>5,id+' charge cover');
            if (p.bolt && r.anchors.chargingHandle.pullTravelPx>0) assert.ok(t.bolt>0,id+' charge bolt');
            if (p.port && r.anchors.chargingHandle.pullTravelPx>0) assert.ok(t.port>0,id+' charge valve');
        }
        if (kind==='rotary') {
            assert.equal(id,'枪-手枪-XM556-H-Stinger',id+' only windowed box moves');
            assert.ok(t.mag>16 && t.hidden && !t.payload,id+' lifted, exchanged and re-seated real feed box');
            assert.ok(p.linkedRounds && p.linkedRounds.fills>5,id+' replacement feed tongue');
        }
        if (r.supplyKind==='drum') assert.ok(t.drumOff && t.drumBack,id+' swap one side-view drum');
        if (r.shellRack) assert.ok(t.port>5 && t.payload,id+' strip from side rack');
        if (r.flint) assert.ok(t.lever>5,id+' open pan');
        if (r.doubleDrum && perRound) {
            // The alias points at the *next* shot. Top off the other drum.
            const rear=arm.tip===arm.skin.枪口位置1;
            assert.equal(!!t.rear,rear,id+' rear loader');
            assert.equal(!!t.front,!rear,id+' front loader');
            assert.ok(t[rear?'cylinder':'cylinder2']>1,id+' unlock spent drum');
            near(t[rear?'cylinder2':'cylinder'],0,id+' retain other drum');
            assert.ok(t.gateSeek,id+' observed return to first insertion frame');
        } else {
            if (p.cylinder) assert.ok(t.cylinder>1,id+' open cylinder');
            if (r.doubleDrum) {
                assert.ok(t.cylinder2>1,id+' open second cylinder');
                assert.ok(t.rear && t.front,id+' both loader locations');
            }
        }
        if (p.barrel) assert.ok(t.barrel>1,id+' opening stroke');
        if (kind==='internal') assert.ok(t.bolt>1,id+' open action');
        if (!perRound && ['pump','lever'].includes(kind)) {
            if (tactical && !r.flint) near(t[kind]||0,0,id+' retained chamber does not cycle');
            else assert.ok(t[kind]>1,id+' feed stroke');
        }
    }
    assert.ok(t.repeated,id+' resample');
}
function begin(f,offOnly) {
    const m=f.man;
    R.beginReloadInput(m,f.unit);
    R.bumpReloadGeneration(m);
    m.换弹标签=true;
    m.startReloadPose(f.unit.攻击模式==='双枪'?(offOnly?'副手换弹匣':'主手换弹匣'):'换弹匣');
}
function reload(f,arms,mirror,offOnly=false,perRound=false,held=false) {
    const m=f.man,driver=m.__reloadDriver,commits=[];
    const active=offOnly?arms.slice(1):arms;
    const stats=arms.map(()=>({}));
    const tactical=offOnly && active[0].profile.rounds>1;
    if (tactical && active[0].profile.tube) perRound=true;
    for (const log of Object.values(events)) log.length=0;
    for (const arm of active) {
        arm.parts.cases=arm.profile.holdCase?1:0;
        f.unit[arm.slot].value.shot=!held && (tactical || perRound)?1:arm.profile.rounds;
    }
    m.换弹匣=m.主手换弹匣=m.副手换弹匣=()=>commits.push(driver.frameIndex);
    f.unit.动作C=held;
    begin(f,offOnly);
    assert.equal(m.perRoundReload,perRound && !held);
    // Advance every gate and sound frame. Pose only on the release, exchange,
    // seating and cocking beats to keep the all-skin matrix grid inexpensive.
    const beats=arms.map(a=>{
        if (a.id===chaos) return [0.40,0.55,0.79,0.84];
        if (a.profile.service) return [0.34,0.50,0.67,0.83];
        if (a.profile.doubleDrum) return [0.36,0.43,0.55,0.62,0.83];
        if (a.parts.cover && ['belt','top'].includes(a.profile.mechanism))
            return [0.22,0.36,0.43,0.55,0.75,0.83,0.907,0.92];
        return [a.profile.mechanism==='grip'?0.27:0.34,0.43,0.55,0.83];
    });
    for (let n=0;n<150 && m.换弹标签;n++) {
        m.reloadBurden=mirror && !perRound?119:100;
        driver.advance(++c._root.帧计时器.当前帧数);
        if (!m.换弹标签) {f.rig.syncPose();break;}
        const hand=driver._hand,s=driver._section;
        if (perRound) {
            if (held && !m.perRoundReload) continue;
            const seek=arms[hand].profile.doubleDrum && driver.position===s.loop;
            const extracting=arms[hand].profile.shellRack && driver.position>s.loop && driver.position<s.loop+3;
            if (!seek && !extracting && ![s.loop+3,s.loop+4,s.loop+6,s.limit].includes(driver.position)) continue;
        } else if (!arms[hand].profile.payloadOnly && !arms[hand].profile.shellRack) {
            const t=(driver.position-s.start)/(s.commit-s.start);
            if (!beats[hand].length || t<beats[hand][0]) continue;
            beats[hand].shift();
        }
        f.rig.syncPose();
        sample(f,arms[hand],stats[hand]);
        if (perRound && arms[hand].profile.doubleDrum) {
            const beat=stats[hand],motion=f.rig._mechanisms[hand];
            if (driver.position===s.gate-1) beat.last=[motion._targetX,motion._targetY];
            if (driver.position===s.loop && beat.last) {
                const gap=Math.hypot(motion._targetX-beat.last[0],motion._targetY-beat.last[1]);
                assert.ok(gap<32,arms[hand].id+' wrist target jumped '+gap+' on gate seek');
                beat.gateSeek=true;
                counts.drumLoops++;
            }
        }
        if (arms.length===2) rest(arms[1-hand]);
    }
    assert.equal(m.换弹标签,false,'stalled load');
    f.unit.动作C=false;
    if (held) counts.heldGates++;
    const receipt=arm=>[arm.slot,arm.id];
    assert.deepEqual(events.drops,active.filter(a=>!a.profile.noDrop && !perRound).map(receipt),'physical magazine owner');
    assert.deepEqual(events.held,active.filter(a=>a.profile.holdCase).map(receipt),'case draining');
    const expectedGates=perRound?Array(held?3:2).fill(active[0].slot):[];
    assert.deepEqual(events.gates,expectedGates,'round gate redirects');
    const expected=arms.length===2?(offOnly?[100]:[76,100]):[f.unit.攻击模式==='长枪'?74:72];
    // Long-gun tube exit seeks directly to the commit frame. No whole-magazine callback there.
    assert.deepEqual(commits,perRound && f.unit.攻击模式==='长枪'?[]:expected);
    for (const a of arms) {
        rest(a);
        const shots=!held && (tactical || perRound) && active.includes(a)?1:a.profile.rounds;
        assert.equal(f.unit[a.slot].value.shot,shots,a.id+' pose changed ammo');
    }
    for (const a of active) checkStroke(a,stats[arms.indexOf(a)],perRound,tactical);
    counts.reloads++;
    counts.commits+=commits.length;
}
const cancelled = new Set();
function cancel(f,arm) {
    const kind=arm.profile.mechanism;
    if (cancelled.has(kind)) return;
    const m=f.man;
    m.换弹匣=()=>assert.fail('interrupted reload committed');
    begin(f,false);
    for (let n=0;n<13;n++) f.tick();
    const total=counts.held+counts.drops;
    R.cancelReload(m,true);
    f.tick();
    assert.equal(m.换弹标签,false);
    assert.equal(counts.held+counts.drops,total,'no orphan release');
    rest(arm);
    cancelled.add(kind);
    counts.cancels++;
}
function nativeGuard(f,arm,mirror) {
    const {skin,id,profile:r}=arm;
    if (!r.nativeFire) return;
    const child=r.childClock;
    const moving=child?skin.动画:skin;
    if (moving._totalframes<=1) return;
    const idle=r.dualBore||id===guitar?moving._currentframe:(mirror && r.otherFrame>0?r.otherFrame:r.idleFrame);
    const busy=Array.from({length:moving._totalframes},(_,i)=>i+1)
        .find(n=>n!==r.idleFrame && n!==r.otherFrame);
    if (!busy) return;
    const total=counts.drops+counts.held;
    moving._currentframe=busy;
    if (id===thor) placeMarker(arm.tip,r.pivotCheck);
    begin(f,false);
    for (let i=0;i<14;i++) {
        f.tick();
        rest(arm);
    }
    assert.equal(counts.drops+counts.held,total,id+' native action owns frame');
    assert.equal(moving._currentframe,busy,id+' live timeline');
    moving._currentframe=idle;
    if (id===thor) placeMarker(arm.tip,arm.native);
    f.rig.syncPose();
    assert.ok(arm.parts.active,id+' idle frame reacquired');
    if (id===thor) {
        // Flash can replace the native marker, leaving the gun placement intact.
        const opposite=idle===18?32:18,pin=thorPins[opposite],drops=counts.drops;
        moving._currentframe=opposite;
        const other=clip('枪口位置',skin,new c.Matrix(1,0,0,1,pin.x,pin.y));
        assert.ok(c.GunPartRig.bind(f.unit,arm.slot,skin)===arm.parts,id+' opposite outlet admitted');
        f.rig.syncPose();
        assert.ok(arm.parts.active && skin.枪口位置===other,id+' original transformed skin');
        near(other._x,pin.x,id+' alternate x');near(other._y,pin.y,id+' alternate y');
        moving._currentframe=busy;
        f.rig.syncPose();
        rest(arm);
        skin.枪口位置=arm.tip;
        moving._currentframe=idle;
        assert.ok(c.GunPartRig.bind(f.unit,arm.slot,skin)===arm.parts,id+' original outlet restored');
        f.rig.syncPose();
        assert.ok(arm.parts.active && skin.枪口位置===arm.tip,id+' original restored skin');
        assert.equal(counts.drops,drops,id+' no duplicate on frame switch');
        counts.nativeSwaps++;
    }
    if (r.idleMarker) {
        for (const axis of ['_x','_y']) {
            arm.tip[axis]+=1;
            f.rig.syncPose();
            rest(arm);
            placeMarker(arm.tip,arm.native);
            f.rig.syncPose();
            assert.ok(arm.parts.active,id+' idle marker restored');
        }
        skin._visible=false;
        f.rig.syncPose();
        rest(arm);
        skin._visible=true;
        f.rig.syncPose();
        assert.ok(arm.parts.active,id+' launcher visible');
    }
    if (r.dualBore && !r.doubleDrum) {
        moving._currentframe=mirror?(id===iron?41:1):15;
        f.rig.syncPose();
        rest(arm);
        moving._currentframe=idle;
        f.rig.syncPose();
        assert.ok(arm.parts.active,id+' native state and barrel agree');
    }
    if (child) {
        moving._parent={};
        f.rig.syncPose();
        rest(arm);
        moving._parent=skin;
        f.rig.syncPose();
        assert.ok(arm.parts.active,id+' child belongs to skin');
    }
    if (id===d12) {
        const refs=f.unit.__d12Bastion,ref=refs[arm.slot];
        for (const key of ['自机','item','版本号','d12Slot','activeSkill','phase','disposed','missing']) {
            const bad={自机:{},item:{},版本号:f.unit.version+1,d12Slot:'手枪',activeSkill:1,phase:1,disposed:true};
            refs[arm.slot]=key==='missing'?null:{...ref,[key]:bad[key]};
            f.rig.syncPose();
            rest(arm);
            refs[arm.slot]=ref;
            f.rig.syncPose();
            assert.ok(arm.parts.active,id+' live ref restored after '+key);
            counts.liveRefs++;
        }
    }
    R.cancelReload(f.man,true);
    f.tick();
    rest(arm);
    counts.nativeGuards++;
}
// Mutate a single field, ask the real presentation guard, and restore it.
// No native controller or combat lifecycle is constructed by these fixtures.
function guardOwnership(f,arm) {
    const {slot,id,skin,parts:p}=arm, u=f.unit;
    if (![chaos,dominator,iron,shark,guitar].includes(id)) return;
    const allowed=()=>c.GunSeriesAction.permitted(u,slot,p);
    assert.equal(allowed(),!arm.restricted,id+' admission');
    if (arm.restricted) return;
    function deny(object,changes) {
        for (const [key,value] of Object.entries(changes)) {
            const old=object[key];
            object[key]=value;
            assert.equal(allowed(),false,id+' rejected '+key);
            object[key]=old;
            assert.equal(allowed(),true,id+' restored '+key);
            counts.guardCases++;
        }
    }
    deny(skin,{_visible:false});
    if (id===chaos) {
        const refs=u.__ancientTurret;
        deny(refs[slot],{disposed:true,自机:{},版本号:0,ancientRegistry:{},ancientSlot:'手枪',
            ancientDispatcher:{},ancientMode:'king',item:{},gunBinding:{},ancientBinding:null,
            turretOn:true,ending:true,state:'return',backPending:true,graceActivation:{},
            handGraceUntilMs:1,silenceUntilMs:c.getTimer()+1000,art:skin});
        deny(refs,{[slot]:null});
    } else if (id===dominator) {
        deny(u,{dominator动画帧:94,'武器类型:dominator':'分解模式',__dominatorItem:{},__playerStatBody:{}});
        deny(skin.__dressupPlacementIdentity,{actor:{},world:{},item:{}});
        deny(u.dressupRegistry[slot],{identity:{}});
    } else if (id===guitar) {
        deny(u,{__rockQueenCast:{active:true}});
        deny(u.__rockQueenRefs.guitar,{rockAlive:false,自机:{},rockItem:{},改变武器类型许可:true,
            改变武器类型计数:0,animFrame:99,weaponMode:'转换'});
        deny(skin.动画,{_visible:false});
    } else if (id===iron) deny(skin.动画,{_visible:false});
    else deny(u,{长枪射击ing:true});
}
function exercise(mode,list,mirror) {
    try {
        const f=fixture(mode),arms=mount(f,mode,list,mirror);
        for (const arm of arms) guardOwnership(f,arm);
        fire(f,arms);
        if (arms.length===1) nativeGuard(f,arms[0],mirror);
        reload(f,arms,mirror);
        if (mode==='双枪') {
            if (mirror) reload(f,arms,mirror,true);
        } else {
            cancel(f,arms[0]);
            if (arms[0].profile.tube && arms[0].profile.rounds>1) {
                reload(f,arms,mirror,false,true);
                if (!arms[0].profile.noDrop || arms[0].profile.doubleDrum)
                    reload(f,arms,mirror,false,true,true);
            }
        }
        for (const arm of arms) {
            const texture=arm.parts.texture;
            c.GunPartRig.release(arm.skin);
            assert.ok(!arm.skin.__gunParts && !arm.parts.texture && texture.disposed,arm.id+' released');
            if (arm.parts.drawnOnly) assert.equal(arm.skin.maskCalls,0,arm.id+' release did not change mask');
            near(arm.tip._x,arm.native.x,arm.id+' restored marker x');
            near(arm.tip._y,arm.native.y,arm.id+' restored marker y');
        }
    } catch (error) {
        throw new Error(mode+' '+list.join(' / ')+' mirror='+mirror,{cause:error});
    }
}

// The transition suite shares these observation ports. It owns its own
// calls to install() and fixture(), with no command-line grid on import.
module.exports={fixture,mount,fire,reload,rest,layers,c,rt,counts,profiles,ids,atlas,R,begin,events,install,clip,placeMarker,drawingClip};

if (require.main===module) {
    install();
    validate();
    const pistols=ids.filter(id=>profiles[id].slot==='手枪');
    for (const mirror of [false,true]) {
        for (const id of ids) exercise(profiles[id].slot,[id],mirror);
        for (const [i,id] of pistols.entries()) {
            exercise('手枪2',[id],mirror);
            exercise('双枪',[id,pistols[(i+1)%pistols.length]],mirror);
        }
    }
    assert.equal(counts.decoded,ids.length);
    assert.equal(counts.shots,counts.placements);
    console.log(JSON.stringify({passed:true,counts,kinds,scope:'AS2 source only, drawing, physics and inventory mocked'}));
}
