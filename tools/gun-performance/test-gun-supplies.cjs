'use strict';

// node tools/gun-performance/test-gun-supplies.cjs
// Exercises the actual AS2 row decoder, drawings and supply trajectories.
// Does not advance a SWF, inspect pixels or grant ammunition.
const assert = require('node:assert/strict');
const {install, c, profiles, ids, fixture, mount, atlas} = require('./test-series-motion.cjs');
install();
const eps = (a,b,why) => assert.ok(Math.abs(a-b)<.001,why+' '+a+' vs '+b);
const stats = {profiles:0, noDrop:0, drawings:0, shotFrames:0, reloadFrames:0,
    rotary:0, fixedMotors:0, manual:0, launchers:0, fronts:0, sealed:0, equipmentSources:0,
    recesses:0, p50Samples:0, chargeLoops:0, liveValves:0};
const roles = 'shell bolt port pump mag cover lever cylinder secondary hammer barrel belt'.split(' ');
const row = c.GunSeries.get;
let calls=0;
c.GunSeries.get=function(id) {calls++;return row.call(c.GunSeries,id);};

function paint(name) {
    const finite=(...v)=>assert.ok(v.every(Number.isFinite),name+' non-finite vertex');
    return {_name:name,_x:0,_y:0,_xscale:100,_yscale:100,_visible:false,
        colours:[],points:[],lineStyle(){},endFill(){},
        moveTo(x,y){finite(x,y);this.points.push([x,y]);},
        lineTo(x,y){this.moveTo(x,y);},
        curveTo(a,b,x,y){this.moveTo(a,b);this.moveTo(x,y);},
        beginGradientFill(mode,palette){this.colours.push(...palette);},
        beginFill(colour,a){finite(colour,a);this.colours.push(colour);},
        createEmptyMovieClip(key) {
            assert.ok(!this[key],name+' duplicate drawing '+key);
            const clip=paint(key);clip._parent=this;return this[key]=clip;
        },
        setMask(mask){this.mask=mask;}};
}

function reset(parts) {
    for (const k of roles) {
        Object.assign(parts[k],{x:0,y:0,angle:0,visible:k!=='shell'});
    }
}

function placed(cut, motion) {
    const [,x,y,p]=cut, a=motion.angle*Math.PI/180;
    const c0=Math.cos(a),s0=Math.sin(a),result=[];
    for(let i=0;i<p.length;i+=2) {
        const u=p[i]-x,v=p[i+1]-y;
        result.push([x+motion.x+u*c0-v*s0,y+motion.y+u*s0+v*c0]);
    }
    return result;
}

function crosses(left,right) {
    const side=([a,b],[u,v],[x,y])=>(u-a)*(y-b)-(v-b)*(x-a);
    function inside([x,y],p) {
        let result=false;
        for(let i=0,j=p.length-1;i<p.length;j=i++) {
            const [a,b]=p[i],[u,v]=p[j];
            if ((b>y)!==(v>y) && x<a+(u-a)*(y-b)/(v-b)) result=!result;
        }
        return result;
    }
    if(inside(left[0],right)||inside(right[0],left)) return true;
    for (let i=0;i<left.length;i++) {
        const a=left[i],b=left[(i+1)%left.length];
        for(let j=0;j<right.length;j++) {
            const u=right[j],v=right[(j+1)%right.length];
            if(side(a,b,u)*side(a,b,v)<0 && side(u,v,a)*side(u,v,b)<0) return true;
        }
    }
    return false;
}

function p50() {
    const id='枪-手枪-Kel-Tec-P50', slot=profiles[id].slot;
    const f=fixture(slot), [arm]=mount(f,slot,[id],false);
    const m=f.rig._mechanisms[0];
    const cuts=Object.fromEntries(arm.profile.cuts.map(q=>[q[0],q]));
    assert.ok(cuts.mag&&cuts.cover&&cuts.bolt,id+' separate top assembly');
    for (const empty of [false,true]) {
        m._empty=empty;
        let cover=0,pull=0;
        for(let j=0;j<=500;j++) {
            m.clearOffsets();
            m.magazine({},j/500);
            cover=Math.max(cover,m._lid.angle);
            // A cocking ear travels *with* the top. Measure only relative motion.
            const a=m._lid.angle*Math.PI/180;
            const dx=m._bolt.ox+m._bolt.x-m._lid.ox;
            const dy=m._bolt.oy+m._bolt.y-m._lid.oy;
            const stroke=m._bolt.ox-m._lid.ox-dx*Math.cos(a)-dy*Math.sin(a);
            pull=Math.max(pull,stroke);
            if (m._lid.angle>0.01) eps(stroke,0,id+' pull while open');
            if (!m._mag.visible) continue;
            const mag=placed(cuts.mag,m._mag);
            for (const [key,part] of [['cover',m._lid],['bolt',m._bolt]]) {
                assert.ok(!crosses(mag,placed(cuts[key],part)),id+' crosses '+key+' @ '+j);
            }
            stats.p50Samples++;
        }
        eps(cover,42,id+' cover travel');
        eps(pull,empty?profiles[id].travel:0,id+' pull after closure');
    }
    c.GunPartRig.release(arm.skin);
}

const section={start:0,loop:5,gate:25,limit:86,commit:100};
function checkSupply(id,profile,entry) {
    const a=profile.anchors, f=a.magazine.wellCenter;
    const art=paint('root'), s=art.createEmptyMovieClip('shell');
    s._x=f.x;s._y=f.y;
    const p={id,profile,root:art,shell:s,skin:{},cases:0};
    const parts=Object.fromEntries(roles.map(k=>[k,{ox:0,oy:0}]));
    for(const [k,x,y] of profile.cuts) {
        const part=k==='cylinder2'?'secondary':k;
        if(!p[k]) p[k]=art.createEmptyMovieClip(k);
        Object.assign(parts[part],{ox:x,oy:y,clip:p[k]});
    }
    Object.assign(parts.shell,{ox:f.x,oy:f.y,clip:s});
    if (profile.mechanism==='rotary' && p.mag) c.GunSupplyArt.links(p,paint('lips'));
    c.GunSupplyArt.draw(p,s);
    const name=profile.supplyKind;
    assert.equal(name,entry.supplyKind,id+' physical supply class');
    assert.equal(profile.noRound,!!entry.noRound,id+' loose-round policy');
    if (profile.noRound) assert.equal(s.colours.length,0,id+' invisible spare must have no ink');
    else {
        assert.ok(s.colours.length>=4,id+' blank prop');
        assert.ok(s._xscale>0 && s._yscale===s._xscale,id+' uniform scale');
        stats.drawings++;
    }
    const width=()=>Math.max(...s.points.map(x=>x[0]))-Math.min(...s.points.map(x=>x[0]));
    if (name==='grenade'||name==='lead') {
        assert.ok(width()>=35 && !s.colours.includes(0x9e281c),id+' grenade profile');
    }
    if (name==='panel') assert.ok(profile.noRound && p.port && !p.mag,id+' native panel only');
    if (name==='core')
        assert.ok(s.colours.includes(0x175c39) && s.colours.includes(0xe7b44b),id+' missing cartridge aperture');
    if (profile.supplyFinish==='frag' && name==='grenade')
        assert.ok(s.colours.includes(0xb42920),id+' missing grenade cap');
    if (profile.supplyFinish==='silver' && (name==='brass'||name==='loader'))
        assert.ok(s.colours.includes(0x8d909b),id+' missing magnum case');
    if (!profile.noDrop) return;
    stats.noDrop++;
    const kind=profile.mechanism;
    const launcher=kind==='pod'||kind==='rocket';
    if (launcher) {
        stats.launchers++;
        assert.ok(profile.nativeFire||profile.reloadOnly,id+' launcher bolt cycle enabled');
        if (profile.noRound && !p.mag) stats.sealed++;
    }
    const action=new c.GunSeriesAction(p,parts);
    for(let age=0;age<=13;age++) {
        reset(parts);
        parts.shell.visible=true; // explicit cancellation even after a visible refill
        action.cycle(age);
        assert.equal(parts.shell.visible,false,id+' loose load flashed while firing');
        if(entry.ventStroke) {
            assert.equal(parts.mag.x,0,id+' cell unlatched on firing');
            assert.equal(parts.mag.y,0,id+' cell popped on firing');
            assert.ok(parts.mag.visible,id+' missing seated cell');
            if (age===0) {
                eps(parts.port.x,entry.ventStroke[0],id+' valve travel x');
                eps(parts.port.y,entry.ventStroke[1],id+' valve travel y');
                const pin=atlas[id].anchors.ejectionPort;
                eps(profile.anchors.ejectionPort.x,pin.x,id+' original ejection x');
                eps(profile.anchors.ejectionPort.y,pin.y,id+' original ejection y');
                stats.liveValves++;
            }
            if(age>=3) {
                eps(parts.port.x,0,id+' valve reset x');
                eps(parts.port.y,0,id+' valve reset y');
            }
        }
        if (launcher) for (const key of ['port','bolt','cover','mag']) {
            assert.equal(parts[key].x,0,id+' firing moved tube');
            assert.equal(parts[key].angle,0,id+' firing opened closure');
        }
        if (profile.manualBolt) {
            if (age===3) eps(parts.bolt.angle,-20,id+' bolt lift');
            if (age===5) eps(parts.bolt.x,-entry.travel,id+' open action');
            if (age===13) eps(parts.bolt.angle,0,id+' close action');
        }
        stats.shotFrames++;
    }
    const ticket={slot:'case',empty:true,loops:0,casesDone:true};
    const unit={case:{value:{shot:9}}};
    let loaded=0,empty=0,links=0,boxTravel=0;
    const front=name==='heat'||name==='sleeve';
    if(front) {
        stats.fronts++;
        p.skin.弹头={_visible:false,_parent:p.skin};
        assert.ok(width()>90 && s.mask===art.supplyLip,id+' warhead cross section');
    }
    for(let tick=0;tick<=100;tick++) {
        reset(parts);
        action.reload(tick,section,false,ticket);
        action.approved(unit,ticket);
        stats.reloadFrames++;
        for(const k of roles) {
            const v=parts[k];
            assert.ok(Number.isFinite(v.x+v.y+v.angle),id+' '+k+' invalid transform');
        }
        assert.ok(Number.isFinite(action.tx+action.ty+action.reach+action.transfer),id+' hand target');
        if(parts.shell.visible) {
            loaded++;
            assert.ok(!profile.noRound && !p.mag,id+' double load');
            if (profile.shellRack) assert.equal(parts.port.visible,false,id+' duplicate rack round');
            if(front) {
                assert.ok(Math.abs(parts.shell.angle)<=12 && parts.shell.x>=0,id+' inverted warhead');
                if(tick>=44) eps(parts.shell.angle,0,id+' insertion angle');
                if(tick>=71) eps(parts.shell.x,0,id+' tip locked');
            }
            if(name==='rocket') {
                assert.ok(s.mask===art.supplyLip,id+' rear lip');
                if(tick>=44) eps(parts.shell.angle,0,id+' rear load axis');
            }
        }
        if (profile.noRound && launcher && !p.mag && tick<=32) {
            eps(action.tx,f.x,id+' invented rear reach');
            eps(action.ty,f.y,id+' invented loose-round arc');
        }
        if (!parts.mag.visible) empty++;
        if (p.linkedRounds?._visible) {
            assert.ok(tick>50 && parts.mag.visible && parts.mag.y>5,id+' floating belt');
            links++;
        }
        if (parts.mag.visible) boxTravel=Math.max(boxTravel,Math.hypot(parts.mag.x,parts.mag.y));
        if (launcher && p.cover && tick===42) {
            assert.ok(parts.cover.angle>0,id+' cover folds through tube');
            eps(parts.cover.angle,entry.coverAngle,id+' hinge stop');
        }
    }
    assert.equal(loaded===0,profile.noRound,id+' inert supply unexpectedly absent/present');
    if (kind==='rotary') {
        stats.rotary++;
        const belt=profile.payloadOnly?s:p.linkedRounds;
        if (profile.payloadOnly) {
            stats.fixedMotors++;
            assert.ok(!p.mag && !links && !empty && boxTravel===0 && loaded>40,id+' fixed motor, independent belt');
        } else {
            assert.equal(id,'枪-手枪-XM556-H-Stinger');
            assert.ok(links>5 && empty>5 && boxTravel>30,id+' real box replacement');
        }
        assert.ok(belt.colours.includes(0xbd9149),id+' brass links');
        assert.equal(belt.colours.includes(0x079bd4),profile.supplyFinish==='du',id+' belt ammunition');
        const forward=belt.points.filter(([x])=>x===0);
        assert.ok(forward.some(([,y])=>y===0) && Math.min(...belt.points.map(([x])=>x))<=-36,id+' full horizontal leader');
    }
    if (front) {
        p.skin.弹头._visible=true;
        reset(parts);action.reload(54,section,false,ticket);
        assert.equal(parts.shell.visible,false,id+' native head already visible');
    }
    for (const name of ['secondRound','stripRounds']) {
        if(!p[name])continue;
        reset(parts);action.reload(13,section,true,{...ticket,empty:false});
        action.approved(unit,ticket);
        assert.equal(p[name]._visible,false,id+' double-fed single insert');
    }
    if (profile.flint) {
        assert.ok(p.grains && profile.externalBolt,id+' missing primer or backing');
        let seen=false;
        for(let j=0;j<100;j++) {
            reset(parts);action.reload(j,section,false,ticket);
            action.approved(unit,ticket);
            if (p.grains._visible) {
                seen=true;
                assert.ok(parts.shell.visible && parts.bolt.angle>15,id+' priming closed pan');
            }
        }
        assert.ok(seen,id+' never primed');
    }
    if (profile.rounds>=2 && !profile.tube && ['tube','pump','gate','cylinder'].includes(kind)
        && !profile.doubleDrum && name!=='drum') {
        let count=0,seen=false;
        for(let j=0;j<100;j++) {
            reset(parts);action.reload(j,section,false,{...ticket,empty:false,spent:1});
            if(parts.shell.visible && !seen) count++;
            seen=parts.shell.visible;
        }
        assert.equal(count,1,id+' one spent round');
        stats.chargeLoops++;
    }
    assert.equal(unit.case.value.shot,9,id+' supply mutated ammunition');
}

for (const id of ids) {
    const before=calls, entry=profiles[id], p=c.GunAtlasPilot.get(id);
    assert.equal(c.GunAtlasPilot.get(id),p,id+' cache identity');
    assert.equal(calls,before+1,id+' duplicate fallback');
    if(entry.sourceOverride) {
        stats.equipmentSources++;
        const [u,v,z]=entry.registration;
        for (const [key,[x,y]] of Object.entries(entry.socketPx)) {
            const mount=p.anchors.modSockets[key].mountPoint;
            eps(mount.x,(x-u)/z,id+' '+key+' registration X');
            eps(mount.y,(y-v)/z,id+' '+key+' registration Y');
        }
    }
    if(p.manualBolt) stats.manual++;
    if(entry.recessPx) {
        const [x,y,z]=entry.registration;
        assert.equal(p.recessFor,entry.recessFor,id+' backing role');
        assert.equal(p.recess.length,entry.recessPx.length);
        p.recess.forEach((v,i)=>eps(v,(entry.recessPx[i]-(i%2?y:x))/z,id+' backing'));
        stats.recesses++;
    }
    if (p.noDrop||p.tube) checkSupply(id,p,entry);
    stats.profiles++;
}
// Unknown IDs now stop at the external index, before the series decoder.
const record=c.GunVisualData.record, before=calls;
let misses=0;
c.GunVisualData.record=id=>{misses++;return record(id);};
for(let i=0;i<2;i++)assert.equal(c.GunAtlasPilot.get('枪-长枪-__unknown'),null);
c.GunVisualData.record=record;
assert.equal(misses,2,'do not retain unknown user keys');
assert.equal(calls,before,'no decoder for unknown user keys');
assert.equal(stats.rotary,6);
assert.equal(stats.fixedMotors,5);
assert.equal(stats.launchers,18);
assert.equal(stats.fronts,3);
assert.equal(stats.sealed,9);
assert.equal(stats.manual,19);
assert.equal(stats.equipmentSources,4);
assert.equal(stats.recesses,9);
assert.equal(stats.liveValves,15);
p50();
console.log(JSON.stringify({passed:true,stats,scope:'AS2 drawings and local motion, no Flash player'}));
