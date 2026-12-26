'use strict';
// node tools/gun-performance/test-series-projection.cjs
// Exercise the real AS2 binding, attachment drawing and shot-coordinate methods.
// Matrix/clip APIs and mod eligibility are controlled inputs. No AVM1 timing,
// native pixels, projectile spawning or legal-loadout claim.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {environment} = require('../cfn-107/persistent-tests');
const {dressups, visualMods} = require('../../data/gun-atlas/atlas.v1.json');
const records = {
    ...require('./pilot-sources.json'),
    ...require('./batch32.json').profiles,
    ...require('./series.json').profiles
};
const shoot = 'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/';
const lengths = {'KM型消声器':68, '脉冲式惯性阻尼器':36, '霰弹枪口收束器':26};
const registry = Object.fromEntries(visualMods.map(m => [m.name, {tagValue:m.tag}]));
const counts = {skins:0, native:0, slots:0, released:0, shots:0, mirrored:0, extended:0, peak:0};
const noop = () => {};

// AVM1 reads an absent clip's child as undefined. JS would throw on the bare gun.
const {c, rt, clip} = environment((src, file) => file.endsWith('GunPartRig.as')
    ? src.replace('=p.modLayer.muzzleDevice;', '=p.modLayer == null ? null : p.modLayer.muzzleDevice;')
    : src);
c.Vector = function() { this.x = this.y = 0; };
c.Matrix.prototype.createGradientBox = noop;
c.BitmapData = class {
    constructor(width,height) { Object.assign(this, {width,height}); }
    draw() {} dispose() {} fillRect() {}
};
c.BaseItem = {readInstalledMods: list => Array.from(list)};
c.ModRegistry = {getModDict: () => registry, activeMods: (item,list) => list};
rt.setPackage('org.flashNight.arki.item.BaseItem', c.BaseItem);
rt.setPackage('org.flashNight.arki.item.equipment.ModRegistry', c.ModRegistry);
for (const file of fs.readdirSync(path.resolve(__dirname, '../..', shoot))) {
    if (/^GunSeriesPage[A-Z]+\.as$/.test(file)) rt.load(shoot+file);
}
for (const name of ['GunAtlasWaveA','GunAtlasWaveB','GunAtlasWaveC','GunAtlasWaveD',
    'GunSeries','GunAtlasPilot','GunSupplyArt','GunAtlasMods','GunPartRig','WeaponFireCore']) {
    rt.load(shoot+name+'.as');
}

function matrix(x,y,sx=1,sy=1,degrees=0) {
    const a = degrees*Math.PI/180, co = Math.cos(a), sn = Math.sin(a);
    return new c.Matrix(sx*co, sx*sn, -sy*sn, sy*co, x, y);
}

// Synchronize the display properties written by GunAtlasMods with transform.matrix.
function layer(name,parent,initial=matrix(0,0)) {
    const mc = clip(name,parent,initial);
    let depth=0, sx=1, sy=1, angle=0;
    function update() { mc._matrix = matrix(mc._x,mc._y,sx,sy,angle); }
    Object.defineProperties(mc, {
        _x: {get:()=>mc._matrix.tx, set(v){mc._matrix.tx=v;}},
        _y: {get:()=>mc._matrix.ty, set(v){mc._matrix.ty=v;}},
        _xscale: {get:()=>sx*100, set(v){sx=v/100; update();}},
        _yscale: {get:()=>sy*100, set(v){sy=v/100; update();}},
        _rotation: {get:()=>angle, set(v){angle=v; update();}}
    });
    mc.getNextHighestDepth = () => depth+1;
    mc.createEmptyMovieClip = (key,z) => { depth=Math.max(depth,z); return layer(key,mc); };
    mc.vertices = [];
    mc.moveTo = mc.lineTo = (x,y) => mc.vertices.push([x,y]);
    mc.curveTo = mc.lineStyle = mc.beginFill = mc.endFill = mc.setMask = noop;
    mc.beginGradientFill = mc.beginBitmapFill = noop;
    return mc;
}

// Independent oracle stops before applying the camera. WeaponFireCore uses
// localToGlobal then gameworld.globalToLocal, with a non-identity camera.
const world = c._root.gameworld = layer('world',null,matrix(-216.3,88.1,1.27,.935,9));
function project(node,x,y) {
    for (; node!==world; node=node._parent) {
        const m=node._matrix;
        [x,y]=[x*m.a+y*m.c+m.tx,x*m.b+y*m.d+m.ty];
    }
    return [x,y];
}
function checkPoint([x,y],actualX,actualY,label) {
    const error=Math.hypot(actualX-x,actualY-y);
    assert.ok(error<1e-6,label+' expected '+[x,y]+' got '+[actualX,actualY]);
    counts.peak=Math.max(counts.peak,error);
}

function exercise(id,r,slot) {
    const {identity,anchors,provenance}=dressups[id];
    const [ox,oy,zoom]=r.registration;
    const base=anchors.muzzle.visualTip;
    const tip=r.tipPx ? [(r.tipPx[0]-ox)/zoom,(r.tipPx[1]-oy)/zoom] : [base.x,base.y];
    const pin=r.marker || provenance.existingMarkers.枪口位置;
    const socket=anchors.modSockets.muzzleDevice;
    const name=r.item || identity.primaryItem;
    const scale=r.mechanism==='grip' || name==='Glock 18' || name==='P90' ? .82 : 1;
    const theta=(socket.angleDeg || 0)*Math.PI/180;

    const unit=layer('hero',world), body=layer('man',unit,matrix(11,9,.91,1.04,-6));
    const gun=layer(slot==='手枪2'?'枪2':'枪',body), holder=layer('枪',gun,matrix(8,1,1,1,5));
    const skin=layer('装扮',holder,matrix(-1.7,2.5,.88,.94,-2));
    Object.assign(skin,{__gunAtlasId:id,__dressupPlacementIdentity:{},手电口:{},激光发射器:{},
        getBounds:()=>c.GunAtlasPilot.get(id).bounds});
    unit.Z轴坐标=389;
    unit[slot+'_引用']=skin;
    unit[slot]={name,value:{mods:[]}};
    const marker=layer(r.secondaryPivotCheck?'枪口位置0':'枪口位置',skin,matrix(pin.x,pin.y));
    if (r.secondaryPivotCheck) {
        const q=r.secondaryPivotCheck;
        layer('枪口位置1',skin,matrix(q.x,q.y));
        skin.枪口位置=marker;
    }
    if (r.idleNode==='skin.动画' || r.nativeBelt) layer('动画',skin);

    // Equal-length replacements, removal and final release with a device fitted.
    let parts;
    for (const model of [null,'KM型消声器','脉冲式惯性阻尼器',null,'霰弹枪口收束器']) {
        const label=id+' '+slot+' '+(model || 'bare');
        const previous=parts?.modLayer;
        unit[slot].value.mods=model?[model]:[];
        const bound=c.GunPartRig.bind(unit,slot,skin);
        assert.ok(bound && (!parts || parts===bound),label+' binding');
        if (previous) assert.ok(previous.removed,label+' stale device layer');
        parts=bound;
        const device=parts.modLayer?.muzzleDevice;
        const fitted=!!model && !!socket.supported && !socket.builtInSuppressor && !r.nativeBore;
        assert.equal(!!device,fitted,label+' device eligibility');
        assert.equal(skin.枪口位置,marker,label+' native marker replaced');
        let end=0;
        if (device) {
            // Determine the physical end independently from the recorded drawing.
            end=Math.max(...device.vertices.map(p=>p[0]));
            assert.equal(end,lengths[model],label+' drawn length');
            assert.equal(device.__boreLength,end,label+' reported length');
        }
        const expected=r.nativeBore ? [pin.x,pin.y]
            : [tip[0]+end*scale*Math.cos(theta),tip[1]+end*scale*Math.sin(theta)];
        checkPoint(expected,marker._x,marker._y,label+' local');
        for (const facing of [-1,1]) for (const rotation of [-41,0,33]) {
            unit.transform.matrix=matrix(502,360,facing*1.18,.93,18*facing);
            gun.transform.matrix=matrix(31,-82,.36,.36,rotation);
            const shot={};
            c.WeaponFireCore.updateMuzzlePosition(unit,skin.枪口位置,shot);
            const display=device ? project(device,end,0) : project(skin,...expected);
            checkPoint(display,shot.shootX,shot.shootY,label+' facing='+facing+' rotation='+rotation);
            assert.equal(shot.shootZ,unit.Z轴坐标,label+' Z');
            counts.shots++;
            if (facing<0) counts.mirrored++;
            if (device) counts.extended++;
        }
    }
    counts.slots++;
    const last=parts.modLayer;
    c.GunPartRig.release(skin);
    assert.ok(!skin.__gunParts && last.removed && parts.root.removed,id+' release');
    assert.equal(skin.枪口位置,marker,id+' marker ownership');
    checkPoint([pin.x,pin.y],marker._x,marker._y,id+' original bore');
    counts.released++;
}

assert.deepEqual(Object.keys(records).sort(),Object.keys(dressups).sort(),'missing projection coverage');
for (const [id,r] of Object.entries(records)) {
    const slot=dressups[id].identity.slotUse;
    exercise(id,r,slot);
    if (slot==='手枪') exercise(id,r,'手枪2');
    counts.skins++;
    if (r.nativeBore) counts.native++;
}
assert.ok(counts.native && counts.extended && counts.mirrored*2===counts.shots);
assert.equal(counts.slots,counts.released);
console.log('Gun series projection (controlled source port)',counts);
