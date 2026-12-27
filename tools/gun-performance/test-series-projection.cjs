'use strict';
// node tools/gun-performance/test-series-projection.cjs
// Exercise the real AS2 binding, attachment drawing and shot-coordinate methods.
// Matrix/clip APIs and mod eligibility are controlled inputs. No AVM1 timing,
// native pixels, projectile spawning or legal-loadout claim.
const assert = require('node:assert/strict');
const {loadVisuals} = require('./test-visual-fixture.cjs');
const {environment} = require('../cfn-107/persistent-tests');
const {profiles,expand} = require('./coating-profiles.cjs');
const tuned = expand(require('./mod-sockets.json'));
const {dressups, visualMods} = require('../../data/gun-atlas/atlas.v1.json');
const records = {
    ...require('./pilot-sources.json'),
    ...require('./batch32.json').profiles,
    ...profiles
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
loadVisuals(rt);
for (const name of ['GunSupplyArt','GunAtlasMods','GunModLayer','GunPartRig','WeaponFireCore']) {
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
    const small=(id.startsWith('枪-手枪-') || id.startsWith('枪-短枪-')) && tip[0]<105;
    const scale=r.mechanism==='grip' || name==='Glock 18' || name==='P90' ? .82 : small ? .7 : 1;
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
            if (id==='枪-手枪-M1911') {
                assert.ok(parts.innerBarrel && !parts.inside.__boreSleeve,label+' single internal barrel');
            }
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

// Production placement and registry operations. These use the same art and
// eligibility ports as the projection matrix above. A synthetic drawing
// request below exercises visibility only, never equipment installation.
const placements=c.DressupReferenceManager, mods=c.GunModLayer;
rt.load('scripts/类定义/org/flashNight/arki/unit/UnitComponent/Initializer/RuntimeEquipmentProjection.as');
const physical={carried:0,swaps:0,moving:0,restores:0,registered:0,forward:0};
function equip(id,names,mode,side='手枪') {
    const slot=dressups[id].identity.slotUse==='长枪'?'长枪':side;
    const unit=layer('carrier',world,matrix(33,-4,-.9,1.12,6));
    const body=layer('man',unit,matrix(-13,42,.93,1.05,23));
    unit.攻击模式=mode;
    unit.syncRefs={};unit.dressupRegistry={};
    unit[slot]={name:dressups[id].identity.primaryItem,value:{mods:names.slice()}};
    unit[slot+'_装扮']=id;
    if (mode) {
        body.__persistentGunMode=mode;
        body.__gunPoseToken=unit.__persistentGunToken={actor:unit,mode};
    }
    const addHolder=(name,scale=100)=>{
        const limb=layer(name,body,matrix(58,62,-1,1,name==='backLongGun'?-81:97));
        const mount=layer('枪',limb);
        mount.__dressupSkinScaleX=scale;
        mount.__dressupSkinScaleY=Math.abs(scale);
        mount.attachMovie=(symbol,key)=>{
            const skin=layer(key,mount,matrix(2,-4));
            const config=records[symbol];
            const pin=config.marker||dressups[symbol].provenance.existingMarkers.枪口位置;
            if (pin) layer('枪口位置',skin,matrix(pin.x,pin.y));
            skin.getBounds=()=>c.GunAtlasPilot.get(symbol).bounds;
            skin.手电口={};skin.激光发射器={};
            return skin;
        };
        return mount;
    };
    const attach=holder=>placements.attach(holder,id,'装扮',slot+'_引用');
    return {unit,body,slot,attach,addHolder,installed:unit[slot].value.mods};
}
// The persistent blade is registered under #backBlade and therefore
// cannot rely on an equipment script hiding only its canonical reference.
{
    const id='枪-长枪-吉他喷火器';
    const {unit,addHolder}=equip(id,[],'长枪');
    const holder=addHolder('backBlade');
    unit.version=51;
    unit.刀_装扮=id;
    const projection=c.RuntimeEquipmentProjection;
    assert(projection.beginCanonical(unit));
    const intent=projection.reserveEmptySlotAlias({自机:unit,版本号:51,装备类型:'长枪'},'刀');
    assert(intent && projection.commitSlotAlias(intent));
    const art=placements.attach(holder,id,'装扮','刀_引用');
    assert(art && !holder._visible && unit['刀_引用#backBlade']===art);
    placements.setPersistentRoleVisible(unit,'backBlade',true);
    assert(!holder._visible);
    placements.refreshAll(unit,'刀_装扮');
    assert(!holder._visible);
    // A live appearance refresh regenerates keys from the two slots.
    // The borrowed donor can now have different art without becoming real.
    holder.attachMovie=(symbol,key)=>{
        const mc=layer(key,holder);mc.art=symbol;return mc;
    };
    unit.刀_装扮='刀-桔色电子吉他';
    placements.refreshAll(unit,'刀_装扮');
    assert(holder.装扮.art==='刀-桔色电子吉他' && !holder._visible);
    projection.cancelSlotAlias(intent);
    unit.刀_装扮=id;
    unit.刀={name:'桔色电子吉他',value:{level:1}};
    placements.refreshAll(unit,'刀_装扮');
    assert(holder._visible,'independent blade with same art must remain visible');
    placements.setPersistentRoleVisible(unit,'backBlade',false);
    placements.refreshAll(unit,'刀_装扮');
    assert(!holder._visible,'ordinary role visibility still applies');
    placements.setPersistentRoleVisible(unit,'backBlade',true);
    assert(holder._visible);
}
function carried(id) {
    const long=dressups[id].identity.slotUse==='长枪';
    const names=['加长弹匣','透镜','战术手电','KM型消声器'];
    const f=equip(id,names,long?'手枪':'长枪');
    const {unit,slot}=f;
    const role=long?'backLongGun':'holsterPrimary';
    const holder=f.addHolder(role,-80);
    const before=c.GunPartRig.counters().created;
    const skin=f.attach(holder);
    const identity=skin.__dressupPlacementIdentity,p=identity.__staticGun;
    assert.ok(p && p.root._parent===holder && !skin.__gunParts,id+' carried holder');
    assert.equal(unit[slot+'_引用'],undefined,id+' no combat reference assigned');
    assert.ok(unit[slot+'_引用#'+role]===skin,id+' stored role');
    assert.ok(!skin.手电口?._parent && !skin.激光发射器?._parent,id+' synthetic outlet in storage');
    const pin=records[id].marker||dressups[id].provenance.existingMarkers.枪口位置;
    if (pin) checkPoint([pin.x,pin.y],skin.枪口位置._x,skin.枪口位置._y,id+' carried native marker');
    const point=project(p.root,12,-29);
    checkPoint(project(skin,12,-29),point[0],point[1],id+' matched storage matrix');
    if (tuned[id]?.mountPx) {
        checkSocket(id,skin,p,'carried');
    }
    const first=p.modLayer;
    mods.syncUnitSlot(unit,slot);
    assert.ok(p.modLayer===first,id+' no duplicate static build');
    placements.setPersistentRoleVisible(unit,role,false);
    assert.equal(holder._visible,false);
    f.installed[3]='脉冲式惯性阻尼器';
    placements.setPersistentRoleVisible(unit,role,true);
    assert.ok(holder._visible && first.removed && p.modLayer!==first,id+' update hidden holder on reveal');
    f.installed.length=0;
    mods.syncUnitSlot(unit,slot);
    assert.ok(!identity.__staticGun && !holder.__gunStaticMods,id+' empty loadout');
    assert.equal(c.GunPartRig.counters().created,before,id+' static bitmap allocation');
    physical.carried++;
}
function checkSocket(id,skin,p,lane) {
    const [ox,oy,zoom]=records[id].registration;
    const [x,y]=tuned[id].mountPx;
    assert.ok(p.modExtra?.vertices?.length,id+' lacks '+lane+' extension');
    const displayed=project(p.modExtra,0,0);
    checkPoint(project(skin,(x-ox)/zoom,(y-oy)/zoom),...displayed,id+' '+lane+' registered extension');
    physical.registered++;
}
function fittedExtension(id) {
    const f=equip(id,['加长弹匣'],dressups[id].identity.slotUse);
    const skin=f.attach(f.addHolder('枪'));
    const p=c.GunPartRig.bind(f.unit,f.slot,skin);
    assert.ok(p,id+' ready for extension');
    checkSocket(id,skin,p,'held');
    const extra=p.modExtra;
    const role=p.profile.mechanism==='top'?'mag':p.barrel?'barrel':null;
    if (role) {
        const before=project(extra,0,0);
        p[role]._x-=11;
        const after=project(extra,0,0);
        assert.ok(Math.hypot(after[0]-before[0],after[1]-before[1])>2,id+' extension follows '+role);
    }
    f.installed.length=0;
    mods.syncUnitSlot(f.unit,f.slot);
    assert.ok(extra.removed && !p.modExtra,id+' extension removal while moving');
    c.GunPartRig.release(skin);
}
function compactLauncher(id) {
    const f=equip(id,['战术导轨','M203榴弹发射器'],'长枪');
    const skin=f.attach(f.addHolder('枪'));
    const p=c.GunPartRig.bind(f.unit,f.slot,skin);
    const support=p.profile.anchors.hands.offHandSupport;
    const tip=p.profile.anchors.muzzle.visualTip;
    for (const variant of ['M203榴弹发射器','下挂冲锋枪','下挂霰弹枪']) {
        f.installed[1]=variant;
        mods.syncUnitSlot(f.unit,f.slot);
        const device=p.modLayer.aheadOfGrip;
        assert.ok(device && !p.modLayer.lower && p.grip.x===support.x && p.grip.y===support.y,
            id+' preserve fixed grip with '+variant);
        for (const [x] of device.vertices) {
            const disp=device._x+x*device._xscale/100;
            assert.ok(disp>support.x+9 && disp<tip.x,id+' short launcher bounds');
        }
        physical.forward++;
    }
    c.GunPartRig.release(skin);
}
function turnover() {
    const f=equip('枪-长枪-M4A1',['KM型消声器','战术手电','加长弹匣'],'长枪');
    const {unit,slot}=f;
    const hand=f.addHolder('枪'),back=f.addHolder('backLongGun');
    const skin=f.attach(hand),other=f.attach(back),owner=skin.__dressupPlacementIdentity;
    const held=owner.__staticGun,stored=other.__dressupPlacementIdentity.__staticGun;
    const tip=skin.枪口位置,ox=tip._x,oy=tip._y;
    assert.ok(held && stored && stored.modExtra && held.modExtra);
    // Failed registration must keep the prior static drawing alive.
    tip._x+=3;
    assert.ok(!c.GunPartRig.bind(unit,slot,skin));
    assert.ok(owner.__staticGun===held && held.root._parent===hand);
    tip._x=ox;
    const dynamic=c.GunPartRig.bind(unit,slot,skin);
    assert.ok(dynamic && dynamic.modExtra._parent===dynamic.mag && !owner.__staticGun && !hand.__gunStaticMods);
    assert.ok(skin.手电口.__gunAtlasOutlet && !other.手电口._parent);
    const previous=stored.modLayer;
    f.installed[0]='脉冲式惯性阻尼器';
    mods.syncUnitSlot(unit,slot);
    assert.ok(previous.removed && stored.modLayer!==previous && stored.modLayer.muzzleDevice.__boreLength===36);
    assert.equal(dynamic.modLayer.muzzleDevice.__boreLength,36);
    assert.equal(tip._x,dynamic.profile.anchors.muzzle.visualTip.x+36);
    const originalItem=unit[slot];
    unit[slot]={name:'M4A1',value:{mods:['透镜']}};
    mods.syncUnitSlot(unit,slot);
    assert.ok(!dynamic.modLayer && !skin.手电口 && !other.__dressupPlacementIdentity.__staticGun,
        'a pre-commit replacement must not inherit the active mod draw');
    unit[slot]=originalItem;
    mods.syncUnitSlot(unit,slot);
    const refreshed=other.__dressupPlacementIdentity.__staticGun;
    assert.ok(refreshed && refreshed!==stored && stored.root==null && refreshed.modLayer!==previous);
    assert.equal(refreshed.modLayer.muzzleDevice.__boreLength,36);
    c.GunPartRig.release(skin);
    assert.ok(owner.__staticGun && !skin.__gunParts && !skin.手电口);
    checkPoint([ox,oy],tip._x,tip._y,'return native marker after downgrade');
    physical.restores++;
    const priorRoot=owner.__staticGun.root;
    placements.refreshAll(unit,'长枪_装扮');
    const current=hand.装扮,now=current.__dressupPlacementIdentity;
    assert.ok(now!==owner && !owner.__gunWear && priorRoot.removed);
    // AVM1 can re-target an obsolete clip to the very same display path.
    const next=now.__staticGun;
    owner.__staticGun={stamp:{},root:next.root};
    mods.forget(owner);
    mods.restore(skin);
    assert.ok(hand.__gunStaticMods===next.root && !next.root.removed);
    const rebound=c.GunPartRig.bind(unit,slot,current);
    const token=unit.__persistentGunToken;
    token.retired=true;
    c.GunPartRig.release(current);
    assert.ok(rebound.retired && !now.__staticGun,'retirement must not restore storage art');
    placements.retirePersistentMan(unit,token);
    assert.ok(!hand.__gunStaticMods && !back.__gunStaticMods && !now.__gunWear);
    physical.swaps++;
}
function removedBeforeReplace() {
    // A timeline can remove the named skin while leaving its holder and the
    // sibling display list alive. No later refresh is required for cleanup.
    for (const held of [false,true]) {
        const f=equip('枪-长枪-M4A1',['战术手电','加长弹匣'],'长枪');
        const mount=f.addHolder('枪');
        const skin=f.attach(mount),old=skin.__dressupPlacementIdentity;
        const before=c.GunPartRig.counters().live;
        const art=held ? c.GunPartRig.bind(f.unit,f.slot,skin) : old.__staticGun;
        const root=art.root;
        skin.removeMovieClip();
        const next=f.attach(mount);
        const owner=next.__dressupPlacementIdentity;
        assert.ok(owner!==old && owner.__staticGun && root.removed,'old holder art retired immediately');
        assert.ok(!old.__staticGun && !old.__gunArt && !old.__gunWear && !art.texture);
        assert.equal(c.GunPartRig.counters().live,before,'same holder leaked an image');
        mods.forget(old);
        assert.ok(mount.__gunStaticMods===owner.__staticGun.root,'old release cannot affect successor');
        placements.retirePersistentMan(f.unit,f.unit.__persistentGunToken);
        assert.ok(!mount.__gunStaticMods && !owner.__gunWear);
    }
}
function reusedHolder() {
    const f=equip('枪-手枪-Glock 18',['透镜'],null,'手枪2');
    const mount=f.addHolder('legacy');
    const backup=f.attach(f.addHolder('waist'));
    const old=f.attach(mount), owner=old.__dressupPlacementIdentity;
    assert.ok(f.unit.手枪2_引用===backup && f.unit['手枪2_引用#1']===old);
    old.removeMovieClip();
    f.unit.长枪={name:'M4A1',value:{mods:['KM型消声器']}};
    f.unit.长枪_装扮='枪-长枪-M4A1';
    const rifle=placements.attach(mount,f.unit.长枪_装扮,'装扮','长枪_引用');
    assert.ok(!owner.__staticGun && !owner.__gunWear && !f.unit['手枪2_引用#1']);
    assert.ok(!f.unit.dressupRegistry['手枪2_引用#1@装扮'] && f.unit.手枪2_引用===backup);
    assert.ok(f.unit.长枪_引用===rifle && rifle.__dressupPlacementIdentity.__staticGun.modLayer.muzzleDevice);
    placements.refreshAll(f.unit,'手枪2_装扮');
    assert.ok(f.unit.长枪_引用===rifle,'refresh may not reclaim the reused holder');
    f.unit.长枪.value.mods=[];
    f.installed.length=0;
    mods.syncUnitSlot(f.unit,f.slot);
    mods.syncUnitSlot(f.unit,'长枪');
    assert.ok(!mount.__gunStaticMods);
}
function closedSecondary() {
    const f=equip('枪-手枪-Glock 18',['KM型消声器','加长弹匣'],'双枪','手枪2');
    const holster=f.addHolder('holsterSecondary',-80);
    const initial=f.attach(holster);
    assert.ok(!holster._visible && !initial.__dressupPlacementIdentity.__staticGun);
    f.installed[0]='脉冲式惯性阻尼器';
    placements.refreshAll(f.unit,'手枪2_装扮');
    const replacement=holster.装扮;
    assert.ok(replacement!==initial && !holster._visible && !holster.__gunStaticMods);
    placements.setPersistentRoleVisible(f.unit,'holsterSecondary',true);
    const plate=replacement.__dressupPlacementIdentity.__staticGun;
    assert.ok(holster._visible && plate?.modLayer.muzzleDevice.__boreLength===36);
    assert.ok(f.unit['手枪2_引用#holsterSecondary']===replacement && !f.unit.手枪2_引用);
    placements.retirePersistentMan(f.unit,f.unit.__persistentGunToken);
    assert.ok(!holster.__gunStaticMods && !f.unit['手枪2_引用#holsterSecondary']);
}
function legacy() {
    const f=equip('枪-手枪-Glock 18',['加长弹匣','战术手电','KM型消声器'],null,'手枪2');
    const spare=f.addHolder('waist'),hand=f.addHolder('legacy');
    const a=f.attach(hand),b=f.attach(spare);
    const a1=a.__dressupPlacementIdentity,b1=b.__dressupPlacementIdentity;
    assert.ok(a1.__staticGun && b1.__staticGun && f.unit.手枪2_引用===a && f.unit['手枪2_引用#1']===b);
    f.installed.length=0;
    mods.syncUnitSlot(f.unit,f.slot);
    assert.ok(!a1.__staticGun && !b1.__staticGun);
    f.unit[f.slot]='普通敌人旧式装备';
    const x=f.attach(spare);
    assert.ok(!x.__dressupPlacementIdentity.__staticGun);
    const merc=equip('枪-长枪-AK47',['战术鱼骨零件','战术握把'],null);
    const gun=merc.attach(merc.addHolder('rifle'));
    const stored=placements.attach(merc.addHolder('spare'),'枪-长枪-AK47','装扮','长枪_背负_引用');
    assert.ok(merc.unit.长枪_引用===gun && merc.unit.长枪_背负_引用===stored,'distinct mercenary holders');
    assert.ok(stored.__dressupPlacementIdentity.__staticGun.modLayer.lower);
    placements.refreshAll(merc.unit,'长枪_装扮');
    assert.ok(merc.unit.长枪_背负_引用.__dressupPlacementIdentity.__staticGun.modLayer.lower);
}
function followPart(id,modsList,role,accessory,kind) {
    const f=equip(id,modsList,'长枪');
    const skin=f.attach(f.addHolder('枪'));
    const p=c.GunPartRig.bind(f.unit,f.slot,skin);
    assert.ok(p,id+' rig');
    const hold=p[role],original=skin.枪口位置;
    const px=original._x,py=original._y;
    const piece=kind==='sight'?p.modCover?.sight:p.modLayer[accessory];
    assert.ok(piece && piece._parent._parent===hold,id+' mounted on '+role);
    const here=project(piece,0,0);
    hold._x-=17;hold._y+=8;hold._rotation=31;
    c.GunAtlasMods.follow(p);
    const there=project(piece,0,0);
    assert.ok(Math.hypot(here[0]-there[0],here[1]-there[1])>2,id+' follows parent');
    checkPoint([px,py],original._x,original._y,id+' visual stroke cannot move gameplay marker');
    if (kind==='light') {
        const outlet=skin.手电口;
        const q=project(outlet,0,0);
        checkPoint(project(piece,20,0),q[0],q[1],id+' moving light');
    }
    const prior=piece._parent;
    f.installed.length=0;
    mods.syncUnitSlot(f.unit,f.slot);
    assert.ok(prior.removed && !p.modLayer && !p.modCover && !p.modMoving,id+' remove in motion');
    c.GunPartRig.release(skin);
    physical.moving++;
}
for (const id of Object.keys(records)) carried(id);
for (const [id,rule] of Object.entries(tuned)) if (rule.mountPx) fittedExtension(id);
for (const id of ['ASH12.7','CAR','UMP','Codex-UMP墨冰','Codex-UMP狱火','Codex-UMP黑爪','Codex-UMP圣骸'])
    compactLauncher('枪-长枪-'+id);
turnover();
removedBeforeReplace();
reusedHolder();
closedSecondary();
legacy();
followPart('枪-手枪-Kel-Tec-P50',['透镜'],'cover','sight','sight');
followPart('枪-长枪-逻辑工作室一型',['透镜'],'bolt','sight','sight');
for(const id of ['M60E3','MG42','MK48','NEGEV','PKM机枪'])
    followPart('枪-长枪-'+id,['透镜'],'cover','sight','sight');
for(const id of ['Glock 18','M1911','WaltherP99C'])
    followPart('枪-手枪-'+id,['透镜'],'bolt','sight','sight');
// Independent point-in-polygon test. An optic sitting inside a moving slide
// should never stay behind when its artwork is pulled back.
for (const [id,r] of Object.entries(records)) {
    if (r.mechanism!=='grip' || id==='枪-手枪-M1911' || id==='枪-手枪-WaltherP99C') continue;
    const p=c.GunAtlasPilot.get(id),rail=p.anchors.modSockets.opticRail;
    if (!rail.supported || rail.builtInOptic) continue;
    const {x,y}=rail.mountPoint;
    const mounted=Array.from(p.cuts).some(([role,,,v])=>{
        if (role!=='bolt') return false;
        let hit=false;
        for (let i=0,j=v.length-2;i<v.length;j=i,i+=2) {
            if ((v[i+1]>y)!==(v[j+1]>y) &&
                    x < v[i]+(v[j]-v[i])*(y-v[i+1])/(v[j+1]-v[i+1])) hit=!hit;
        }
        return hit;
    });
    if (mounted) followPart(id,['透镜'],'bolt','sight','sight');
}
for(const [id,role] of [['枪-长枪-OPDW17EXL','mag'],['枪-手枪-OPDW17EXS','mag'],['枪-手枪-转换者','bolt']]) {
    const f=equip(id,['透镜'],dressups[id].identity.slotUse);
    const skin=f.attach(f.addHolder('枪'));
    const p=c.GunPartRig.bind(f.unit,f.slot,skin);
    const piece=p[role], sight=p.modLayer.sight;
    assert.ok(piece && sight && sight._parent._parent===p.root,id+' fixed front shoe');
    const spot=project(sight,0,0),tip=project(skin.枪口位置,0,0);
    piece._x-=17;piece._y+=8;piece._rotation=31;piece._visible=false;
    c.GunAtlasMods.follow(p);
    checkPoint(spot,...project(sight,0,0),id+' sight independent of '+role);
    checkPoint(tip,...project(skin.枪口位置,0,0),id+' muzzle unchanged');
    const owner=sight._parent;
    f.installed.length=0;
    mods.syncUnitSlot(f.unit,f.slot);
    assert.ok(owner.removed && !p.modLayer,id+' remove fixed sight');
    c.GunPartRig.release(skin);
}
for(const id of ['枪-长枪-勃朗宁725双管霰弹枪','枪-手枪-Webley','枪-长枪-单管霰弹枪'])
    followPart(id,['霰弹枪口收束器'],'barrel','muzzleDevice','muzzle');
for(const id of ['雷明登870','雷明登870急速型','雷明登870警用型','ZUX197'])
    followPart('枪-长枪-'+id,['战术导轨','战术握把'],'pump','lower','lower');
followPart('枪-长枪-雷明登870急速型',['战术导轨','战术手电'],'pump','illuminator','light');
followPart('枪-长枪-DBHshotgun',['战术导轨','战术手电'],'barrel','illuminator','light');
assert.equal(c.GunPartRig.counters().live,0,'all placement leases retired');
console.log('Carried, transition and moving attachment probes',physical);
