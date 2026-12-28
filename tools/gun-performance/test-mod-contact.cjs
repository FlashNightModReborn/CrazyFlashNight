'use strict';
// Drawing port for test-mod-contact.py. Inputs are the active XML extracted by
// the cadence tests. No writes, game launch or asset extraction. Each case
// uses the first successful installation path, including any required rail.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Keep the .cjs entry point runnable by the project's test enumerator.
// Only the Python caller sends XML over stdin, never read a user's terminal.
if (process.argv[2]!=='--draw') {
    const python=process.env.PYTHON || (process.platform==='win32'?'python':'python3');
    const args=['-X','utf8','-B',path.join(__dirname,'test-mod-contact.py'),...process.argv.slice(2)];
    const child=require('node:child_process').spawnSync(python,args,{stdio:'inherit'});
    if (child.error) throw child.error;
    process.exit(child.status??1);
}
const root = path.resolve(__dirname, '../..');
const shoot = path.join(root, 'scripts/类定义/org/flashNight/arki/unit/Action/Shoot');
const {dressups,visualMods} = require('../../data/gun-atlas/atlas.v1.json');
const {profiles} = require('./coating-profiles.cjs');
const {loadSourceRuntime,effectiveProfiles} = require('../fire-cadence/balance-scan');
const {loadStaticClass} = require('../cf6-soldier-assets/offline/as2-source');
const input = JSON.parse(fs.readFileSync(0,'utf8'));
const {context:c,calc,availability} = loadSourceRuntime(root,input);
const items = new Map(input.items.map(row=>[row.item.name,row]));
const tags = new Map(visualMods.map(m=>[m.name,m.tag]));
const rails = ['战术导轨','战术鱼骨零件','手枪卡宾转换套件'];
const candidates = [
    '透镜','小型液晶屏','突击型光学瞄具',
    '战术握把','M203榴弹发射器','下挂霰弹枪','下挂冲锋枪',
    '下挂镇暴装置','下挂喷火器','下挂微型导弹发射器','下挂转轮霰弹枪',
    '下挂金属风暴榴弹发射器','下挂铁血肩炮','矢量偏转枪盾',
    '骨芯颅印','骨誓铭牌','骨约晨星','加长弹匣',
    '战术手电','镭射瞄准具','水冷机构',
    'KM型消声器','脉冲式惯性阻尼器','霰弹枪口收束器',...rails
];

loadStaticClass(c,path.join(root,'scripts/类定义/org/flashNight/arki/item/equipment/TierSystem.as'),
    'TierSystem',['BaseItem']);
// Keep the cadence VM's own BaseItem, ModRegistry and installed-mod arrays.
const {GunAtlasPilot,GunModSockets}=require('./test-visual-fixture.cjs').loadVisuals();
Object.assign(c,{GunAtlasPilot,GunModSockets});
loadStaticClass(c,path.join(shoot,'GunAtlasMods.as'),'GunAtlasMods');

// Retain fills, not strokes. Transparent holes in a silhouette stay holes.
// Only the target clip may be transformed below the neutral, unscaled cut.
class Clip {
    constructor(parent,key,x=0,y=0) {
        this._parent=parent;
        this._name=key;
        this._x=x;
        this._y=y;
        this._rotation=0;
        this._xscale=this._yscale=100;
        this.fills=[];
        this.depth=0;
    }
    getNextHighestDepth() { return this.depth+1; }
    createEmptyMovieClip(name,depth) {
        assert.ok(depth>this.depth && !this[name],name+' duplicate carrier');
        this.depth=depth;
        return this[name]=new Clip(this,name);
    }
    beginFill() { this.fills.push(this.current=[]); }
    lineStyle() {}
    moveTo(x,y) { this.lineTo(x,y); }
    lineTo(x,y) {
        assert.ok(Number.isFinite(x) && Number.isFinite(y),'non-finite drawing point');
        if (this.current) this.current.push([x,y]);
    }
    endFill() { this.current=null; }
}

function geometry(node,root) {
    if (!node?.fills?.length) return null;
    let x=node._x,y=node._y;
    for (let group=node._parent;group!==root;group=group._parent) {
        assert.ok(group && group._xscale===100 && group._yscale===100 && group._rotation===0,
            'unexpected neutral carrier transform');
        x+=group._x;
        y+=group._y;
    }
    const angle=node._rotation*Math.PI/180, co=Math.cos(angle), sn=Math.sin(angle);
    const sx=node._xscale/100, sy=node._yscale/100;
    assert.ok(sx>0 && sy>0 && Number.isFinite(x+y+angle),'invalid neutral transform');
    return node.fills.map(loop=>loop.map(([u,v])=>[x+sx*u*co-sy*v*sn,y+sx*u*sn+sy*v*co]));
}

// The few deliberately preserved native emitters remain visible in the report.
// Unexpected silence fails the test even if all remaining samples are attached.
function omission(profile,tag) {
    const s=profile.anchors.modSockets;
    const id=profile.dressupId;
    if (tag==='下导轨') {
        if (s.underbarrelRail.hasBuiltInSubweapon) return 'occupied lower rail';
        if (id==='枪-长枪-wa90变形款' || id==='枪-长枪-天使铳') return 'no fixed clearance';
    } else if (tag==='弹匣') {
        if (id==='枪-手枪-圣诞糖果枪') return 'integral ribbon';
        if (profile.nativeBore || profile.nativeFire) return 'sealed moving feed';
    } else if (tag==='枪口') {
        if (profile.nativeBore || (!s.muzzleDevice.supported && profile.nativeFire))
            return 'native muzzle';
    } else if (tag==='侧导轨') {
        if (profile.nativeBore && s.sideRail.hasBuiltInLaserOrLight) return 'native light';
    } else if (tag==='瞄具') {
        if (!s.opticRail.supported && (profile.nativeBore || profile.nativeFire)) return 'moving upper';
    } else if (tag==='枪管外设' && profile.nativeBore && !s.barrelPeripheral.supported) {
        return 'native barrel';
    }
    return null;
}

function draw(item,profile,names) {
    const holder=new Clip(null,'holder'),skin=new Clip(holder,'skin');
    skin.__dressupPlacementIdentity={};
    const root=new Clip(holder,'root');
    const parts=skin.__gunParts={
        id:profile.dressupId,profile,skin,owner:skin.__dressupPlacementIdentity,
        root,inside:new Clip(root,'inside')
    };
    for (const [piece,x,y] of profile.cuts) parts[piece]=new Clip(root,piece,x,y);
    const installed=vm.runInContext('[]',c);
    installed.push(...names);
    const unit={[item.use]:{name:item.name,value:{mods:installed}},[item.use+'_引用']:skin};
    c.GunAtlasMods.sync(unit,item.use,skin,profile);
    const key=names.at(-1),tag=tags.get(key),frames=parts.frames;
    const rule=c.GunModSockets.resolve(profile);
    const main=parts.modLayer;
    const lower=frames?.[rule.lower]||main;
    const upper=parts.modCover||main;
    const sockets=profile.anchors.modSockets;
    let node,base;
    if (tag==='导轨基座') {
        const carriers=new Set([upper,lower]);
        const hardware=[];
        for (const carrier of carriers) {
            const fills=geometry(carrier,root)||[];
            for (const ring of fills) {
                // Each rail or vent panel begins with a black outer shoe.
                // Check the shoes individually even on a shared receiver.
                const xs=ring.map(point=>point[0]),ys=ring.map(point=>point[1]);
                const w=Math.max(...xs)-Math.min(...xs), h=Math.max(...ys)-Math.min(...ys);
                if (w>10 && (Math.abs(h-6)<1e-6 || Math.abs(h-10)<1e-6)) hardware.push([ring]);
            }
        }
        assert.ok(hardware.length,profile.dressupId+' missing '+key+' rail');
        if(key==='手枪卡宾转换套件') {
            const frame=geometry(main.carbineFrame,root);
            assert.ok(frame && frame.length>=8,profile.dressupId+' open carbine frame');
            assert.equal(upper._parent,root,profile.dressupId+' fixed conversion rail');
            hardware.push(frame);
        }
        return {key,tag,fills:hardware.flat(),hardware};
    }
    switch (tag) {
    case '瞄具':
        node=upper?.sight||upper?.opticGlass;
        // A factory optic is colored in place. It is not a second scope.
        if (!node && sockets.opticRail.builtInOptic) node=upper;
        else if (names.length>1) base=upper;
        break;
    case '下导轨':
        node=main?.lower||lower?.lower||lower?.gripPad||lower?.aheadOfGrip||lower?.deflector;
        if (names.length>1) base=lower;
        assert.ok(!node || !sockets.underbarrelRail.hasBuiltInSubweapon,'covered integrated launcher');
        if(node && key!=='战术握把' && key!=='矢量偏转枪盾') {
            assert.equal(main.__subWeapon,key);
            assert.equal(main.__subStamp,parts.modStamp);
            assert.equal(main.__subPort?._parent,node,profile.dressupId+' module ejection parent');
            assert.equal(node._parent.__gunGearOwner,parts.modStamp);
        } else assert.ok(!main?.__subPort);
        break;
    case '弹匣': node=parts.modExtra; break;
    case '枪口':
        node=main?.muzzleDevice;
        assert.ok(!node || (!profile.nativeBore && !sockets.muzzleDevice.builtInSuppressor),
            'unauthorized muzzle extension');
        if (!node && main?.retainingRing) {
            node=main.retainingRing;
            assert.ok(!node.__boreLength && !profile.nativeBore,'visual ring cannot extend the muzzle');
        }
        break;
    case '侧导轨': node=main?.illuminator||frames?.[rule.side]?.emitterTrim; break;
    case '挂饰': node=frames?.[rule.charm]?.pendant||main?.pendant; break;
    case '枪管外设': node=main?.cooler; break;
    default: throw new Error('unknown tag '+tag);
    }
    const fills=geometry(node,root);
    if (fills && tag==='下导轨' && key!=='战术握把') {
        const end=Math.max(...fills.flat().map(pt=>pt[0]));
        assert.ok(end < profile.anchors.muzzle.visualTip.x,profile.dressupId+' '+key+' past muzzle');
    }
    const omitted=fills?null:omission(profile,tag);
    assert.ok(fills || omitted,profile.dressupId+' missing '+key+' on '+names.join('+'));
    return {key,tag,model:node?._name,fills,omitted,installed:omitted?names:undefined,plate:geometry(base,root)};
}

const rows={};
for (const [id,art] of Object.entries(dressups)) {
    const name=profiles[id]?.item||art.identity.primaryItem;
    const source=effectiveProfiles(items.get(name)).find(r=>r.profile.data.dressup===id);
    assert.ok(source,id+' missing XML source');
    const item=structuredClone(source.raw);
    const tier=Object.keys(input.tiers).find(t=>input.tiers[t]===source.profileKey)||'';
    c.TierSystem.applyTierData(item,tier,{tierNameToKeyDict:input.tiers});
    assert.equal(item.data.dressup,id);
    const profile=c.GunAtlasPilot.get(id);
    assert.equal(profile.dressupId,id);
    const empty=calc(item,[]);
    const allowed=(names,m,current)=>availability(source.raw,item,names,m,current)===1;
    const bases=[{list:[],data:empty}];
    for (const rail of rails) {
        if (allowed([],rail,empty)) bases.push({list:[rail],data:calc(item,[rail])});
    }
    const cases=[];
    for (const key of candidates) {
        const route=bases.find(base=>(!rails.includes(key) || !base.list.length) && allowed(base.list,key,base.data));
        if (route) cases.push(draw(item,profile,[...route.list,key]));
    }
    rows[id]={name,tier,cases,mag:profile.cuts.filter(piece=>piece[0]==='mag').map(piece=>piece[3])};
}
process.stdout.write(JSON.stringify(rows));
