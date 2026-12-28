'use strict';
// node tools/gun-performance/test-drop-r2.cjs
// Run the live AS2 drop and stamp methods with an affine scene and an instrumented
// BitmapData. This checks coordinates and lifetime. The CS6 pixel suite owns
// actual texture, aperture, AVM1 clip identity and rasterization assertions.
const assert = require('node:assert/strict');
const {createRuntime} = require('../cfn-396/as2-source-runtime');
const rt = createRuntime();
const c = rt.context;
const root = c._root;
const base = 'scripts/类定义/org/flashNight/arki/';
const shoot = base + 'unit/Action/Shoot/';
const near = (a,b) => assert(Math.abs(a-b) < 1e-6, a + ' vs ' + b);

class Matrix {
    constructor(a=1,b=0,cc=0,d=1,tx=0,ty=0) {
        Object.assign(this,{a,b,c:cc,d,tx,ty});
    }
    clone() { return Object.assign(new Matrix(),this); }
    point(p) {
        const {x,y} = p;
        p.x=this.a*x+this.c*y+this.tx;
        p.y=this.b*x+this.d*y+this.ty;
    }
    concat(next) {
        const {a,b,c,d,tx,ty} = this;
        this.a=next.a*a+next.c*b; this.c=next.a*c+next.c*d;
        this.b=next.b*a+next.d*b; this.d=next.b*c+next.d*d;
        this.tx=next.a*tx+next.c*ty+next.tx;
        this.ty=next.b*tx+next.d*ty+next.ty;
    }
    invert() {
        const {a,b,c,d,tx,ty} = this;
        const det = a*d-b*c;
        this.a=d/det; this.d=a/det; this.b=-b/det; this.c=-c/det;
        this.tx=(c*ty-d*tx)/det; this.ty=(b*tx-a*ty)/det;
    }
}
function imageBounds(clip, basis) {
    const plane = clip.art.matrix.clone();
    plane.concat(basis);
    const ink = clip.art.image.ink;
    const points = [];
    for (const x of [ink.x,ink.x+ink.width]) for(const y of [ink.y,ink.y+ink.height]) {
        const p={x,y}; plane.point(p); points.push(p);
    }
    const xs=points.map(p=>p.x), ys=points.map(p=>p.y);
    return {xMin:Math.min(...xs),xMax:Math.max(...xs),yMin:Math.min(...ys),yMax:Math.max(...ys)};
}
let allocated=0, disposed=0;
class Snapshot {
    constructor(w,h) { this.width=w; this.height=h; allocated++; }
    draw(source,matrix) {
        assert.equal(source.role,'mag', 'source must be the complete outgoing magazine');
        const b=source.box;
        const p={x:b.xMin,y:b.yMin}, q={x:b.xMax,y:b.yMax};
        matrix.point(p); matrix.point(q);
        this.ink={x:p.x,y:p.y,width:q.x-p.x,height:q.y-p.y};
        this.extended=source.extended;
    }
    getColorBoundsRect() { return this.ink; }
    dispose() { assert(!this.dead); this.dead=true; disposed++; }
}
class Clip {
    constructor(parent,name,matrix=new Matrix()) {
        this._parent=parent;
        this._name=name;
        this.matrix=matrix;
        this._visible=true;
        this._xscale=this._alpha=100;
        this.depth=0;
        const self=this;
        this.transform={
            get matrix(){return self.matrix.clone();},
            set matrix(m){self.matrix=m.clone();}
        };
        if(parent) parent[name]=this;
    }
    createEmptyMovieClip(name,depth){this.depth=depth;return new Clip(this,name);}
    getNextHighestDepth(){return this.depth+1;}
    attachBitmap(image){this.image=image;}
    global() {
        const m=this.matrix.clone();
        for(let p=this._parent;p;p=p._parent) m.concat(p.matrix);
        return m;
    }
    localToGlobal(p){this.global().point(p);}
    globalToLocal(p){const m=this.global();m.invert();m.point(p);}
    getBounds(body){
        if(this.role==='mag') return this.box;
        const m=this.global(), inv=body.global();
        inv.invert();m.concat(inv);
        return imageBounds(this,m);
    }
    removeMovieClip(){
        if(this._parent[this._name]===this) delete this._parent[this._name];
        this._parent=null;
    }
}
const bus=new c.EventDispatcher();
c.Matrix=Matrix;
c.ColorTransform=class {constructor(red){this.redMultiplier=red;}};
c.BitmapData=Snapshot;
c.EventBus={getInstance:()=>bus};
const sounds=[];
c.AudioBridge={playSound:id=>{assert.match(id,/^Metal Hits[0-3]\.mp3$/);sounds.push(id);}};
c.WorkerProjectionPolicy={isNone:()=>false};
rt.setPackage('org.flashNight.arki.render.WorkerProjectionPolicy',c.WorkerProjectionPolicy);
rt.load(base+'scene/StageReturnFlow.as');
const renderer=rt.load(base+'corpse/DeathEffectRenderer.as');
root.add2map4=renderer.renderExactCorpse;
const pilot=require('./test-visual-fixture.cjs').loadVisuals(rt).GunAtlasPilot;
const drop=rt.load(shoot+'GunMagazineDrop.as');
const stats=()=>drop.inspect(root.gameworld);

function mapLayer() {
    return {
        width:1200,height:720,draws:[],
        draw(clip,matrix,tint) {
            assert(!clip.art.image.dead);
            assert(tint.redMultiplier>0 && tint.redMultiplier<1);
            this.draws.push({bounds:imageBounds(clip,matrix),extended:clip.art.image.extended});
        }
    };
}
function makeWorld(){
    const world=root.gameworld=new Clip(new Clip(null,'root'),'gameworld',new Matrix(0.78,0,0,0.78,22,35));
    new Clip(world,'效果',new Matrix(1.25,0,0,0.9,15,10));
    new Clip(world,'deadbody',new Matrix(1,0,0,1,-60,-45)).layers=[null,null,mapLayer()];
    root.server.gameFrame=0;root.server.gameFrameAdvanced=true;
    root.暂停=false;root.是否视觉元素=true;
    return world;
}
function bind(name,side=1,slot='长枪',extended=false) {
    const world=root.gameworld;
    const id='枪-'+(slot==='长枪'?'长枪':'手枪')+'-'+name;
    const profile=pilot.get(id);
    const unit=new Clip(world,'actor',new Matrix(side,0,0,1,450,145));
    unit.Z轴坐标=410;
    unit._xscale=side*100;
    unit[slot]={name,value:{shot:2,mods:extended?['加长弹匣']:[]}};
    const holder=new Clip(unit,'holder',new Matrix(.65,.08,-.15,.56,20,-15));
    const skin=unit[slot+'_引用']=new Clip(holder,'skin');
    const layer=new Clip(holder,'parts');
    const owner=skin.__dressupPlacementIdentity=layer.__atlasOwner={};
    const p=skin.__gunParts={active:true,profile,modOwner:unit[slot],modSlot:slot,skin,root:layer,id,owner};
    const cut=profile.cuts.find(a=>a[0]==='mag');
    if(cut) {
        const [,x,y,points]=cut;
        const mag=p.mag=new Clip(layer,'mag',new Matrix(.98,.17,-.17,.98,x+12,y+33));
        const xs=points.filter((_,i)=>!(i%2)), ys=points.filter((_,i)=>i%2);
        mag.role='mag';
        mag.plate={_visible:true};mag.extended=extended;
        mag.box={xMin:Math.min(...xs)-x,xMax:Math.max(...xs)-x,
            yMin:Math.min(...ys)-y,yMax:Math.max(...ys)-y+(extended?15:0)};
    }
    return {unit,p,release:ticket=>drop.release(unit,p,slot,ticket)};
}
function clock(n) {
    root.server.gameFrame=n;
    bus.publish('frameUpdate',n);
}
function finish() {
    for(let f=1;f<=90;f++) clock(f);
    assert.equal(stats().active,0);
    assert.equal((bus.events.frameUpdate||[]).length,0);
}

let cases=0;
const drifts={};
for(const name of ['M4A1','M4A1狱火','AK47','Glock 18','P90','M249']) {
    for (const side of [1,-1]) {
        const world=makeWorld();
        const slot=['P90','Glock 18'].includes(name)?'手枪':'长枪';
        const {unit,p,release}=bind(name,side,slot,true);
        const value=JSON.stringify(unit[slot].value);
        assert(release());
        const start=stats();
        assert.equal(start.active,1);assert.equal(start.released,1);
        const detached=world.效果[start.clipName];
        const b=p.mag.box,point={x:b.xMin,y:b.yMin};
        p.mag.localToGlobal(point);
        const ink=detached.art.image.ink,pin={x:ink.x,y:ink.y};
        detached.art.localToGlobal(pin);
        near(pin.x,point.x);near(pin.y,point.y);
        // Moving the actor and disposing its rig must not drag the old clip.
        unit.matrix.tx=920;unit.Z轴坐标=580;unit.removeMovieClip();
        p.mag.plate=null;p.mag=null;p.skin.__gunParts=null;
        root.暂停=true; clock(1);near(stats().y,start.y);
        root.暂停=false;root.server.gameFrameAdvanced=false;clock(1);near(stats().y,start.y);
        root.server.gameFrameAdvanced=true;clock(2);const first=stats();clock(2);near(stats().x,first.x);
        assert.equal(first.y<start.y,name==='P90','only the lifted top magazine rises');
        const old=world.deadbody.layers[2];
        world.deadbody.layers[2]=mapLayer();
        finish();
        assert.equal(JSON.stringify(unit[slot].value),value);
        const end=stats();
        assert.equal(old.draws.length,0);
        assert.equal(end.landed,1);assert.equal(end.stamped,1);assert.equal(end.recycled,1);
        const [draw]=world.deadbody.layers[2].draws;
        assert.equal(draw.extended,true);
        near(draw.bounds.yMax,410+45);
        const dx=end.x-start.x;
        assert(dx*side<0);
        if(side===1) drifts[name]=dx;
        else near(dx,-drifts[name]);
        assert.equal(detached._parent,null);
        cases++;
        drop.reset();
    }
}
assert(Math.abs(drifts.M249)<Math.abs(drifts.M4A1));
assert(Math.abs(drifts.P90)>Math.abs(drifts.M249));

// Independent hands. A pause or repeated read cannot generate a second drop.
{
    const world=makeWorld();
    assert(bind('Glock 18',1,'手枪').release());
    assert(bind('Glock 18',1,'手枪2').release());
    assert.equal(stats().primary,1);assert.equal(stats().secondary,1);assert.equal(stats().rifle,0);
    finish();
    const stamps=world.deadbody.layers[2].draws;
    assert.equal(stamps.length,2);
    assert((stamps[0].bounds.xMin-stamps[1].bounds.xMin)**2>25);
    drop.reset();
}
// Dropped stamp eligibility must not retain an airborne object or claim ink.
for(const mode of ['disabled','missing','disposed','off-map']) {
    const w=makeWorld();
    assert(bind('M4A1').release());
    if(mode==='disabled') renderer.isEnabled=false;
    if(mode==='missing') delete w.deadbody.layers;
    if(mode==='disposed') w.deadbody.layers[2].width=-1;
    if(mode==='off-map') w.deadbody.matrix.tx=8000;
    finish();
    assert.equal(stats().landed,1);assert.equal(stats().stamped,0);assert.equal(stats().recycled,1);
    renderer.isEnabled=true;
    drop.reset();
}
{
    makeWorld();
    assert(!bind('Mossberg500',1,'手枪').release());
    const {unit,p,release}=bind('AK47');
    p.mag._visible=false;assert(!release());p.mag._visible=true;
    root.是否视觉元素=false;assert(!release());root.是否视觉元素=true;
    c.WorkerProjectionPolicy.isNone=()=>true;assert(!release());c.WorkerProjectionPolicy.isNone=()=>false;
    unit.长枪={};assert(!release());unit.长枪=p.modOwner;
    p.skin.__dressupPlacementIdentity={};assert(!release());
    assert.equal(stats().released,0);
}
{
    const old=makeWorld();
    for(let i=0;i<8;i++) assert(bind('M4A1').release());
    assert(!bind('M4A1').release());
    assert.equal(stats().active,8);assert.equal(stats().limited,1);
    const stale=bus.events.SceneRuntimeReset[0];
    const next=makeWorld();
    drop.step(next,1);
    assert.equal(stats().released,0);
    assert(!Object.keys(old.效果).some(s=>s.startsWith('__gunMagazine')));
    assert.equal(old.deadbody.layers[2].draws.length,0);
    assert(bind('P90',1,'手枪').release());
    stale.fn.call(stale.scope);
    assert.equal(stats().active,1);
    bus.publish('SceneRuntimeReset');
    assert.equal(stats().released,0);
    assert.equal(next.deadbody.layers[2].draws.length,0);
}
// Keep the outgoing clip in front until its own hand commits. A cancelled
// operation must never leave a permanent impression, even AFTER settling.
for(const delay of [2,30,115])for(const accept of [false,true]) {
    const world=makeWorld(),ticket={},other={},pair=bind('Glock 18',-1,'手枪');
    const heard=sounds.length;
    assert(pair.release(ticket)); assert.equal(ticket.decal.state,0);
    assert.deepEqual(Object.keys(ticket.decal),['state']);
    for(let n=1;n<=delay;n++) clock(n);
    assert.equal(stats().active,1);assert.equal(stats().stamped,0);
    if(delay>20)assert.equal(sounds.length-heard,1);
    ticket.decal.state=accept?1:-1;
    for(let n=delay+1;n<delay+75;n++) clock(n);
    assert.equal(stats().active,0);assert.equal(stats().stamped,accept?1:0);
    assert.equal(stats().cancelled,accept?0:1);
    assert.equal(world.deadbody.layers[2].draws.length,accept?1:0);
    assert.equal(stats().recycled,1);
    assert(sounds.length-heard<=1);
    drop.reset();
}
{
    const world=makeWorld(),one={},two={};
    assert(bind('Glock 18',1,'手枪').release(one));
    assert(bind('Glock 18',1,'手枪2').release(two));
    for(let n=1;n<=40;n++)clock(n);
    one.decal.state=1;two.decal.state=-1;
    for(let n=41;n<=65;n++)clock(n);
    assert.equal(stats().landed,1);assert.equal(stats().cancelled,1);
    assert.equal(stats().stamped,1);assert.equal(stats().recycled,2);
    drop.reset();
}
assert.equal(allocated,disposed,'detached bitmap leak');
console.log(JSON.stringify({result:'PASS',scope:'source-affine-mock',cases,allocated,disposed}));
