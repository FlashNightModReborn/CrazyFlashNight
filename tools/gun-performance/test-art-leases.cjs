'use strict';
// Source-port regression. BitmapData is counted here. Native pixels and
// removal of live AVM1 children are covered by GunPartPixelNativeTest.
const assert=require('node:assert/strict');
const {fixture,mount,c,install,ids,atlas,placeMarker}=require('./test-series-motion.cjs');
install();
const api=c.GunPartRig,stats=()=>api.counters();
const original=c.BitmapData;
let allocated=0,disposed=0,slots=0,worst=0,allBytes=0,legacy=0,legacyFull=0;
const starts=stats();
const watched=new Set(require('./texture-clocks.json'));
const sample={clockDriven:0,scripted:0,oldCopies:0,copies:0,oldPixels:0,pixels:0};
c.BitmapData=class extends original{
    constructor(w,h){super(w,h);allocated++;}
    dispose(){assert(!this.disposed,'double dispose');super.dispose();disposed++;}
};
for (const id of Object.keys(atlas)){
    const p=c.GunAtlasPilot.get(id);
    const vertices=p.cuts.flatMap(t=>[...t[3]]);
    const x=vertices.filter((_,i)=>!(i%2)),y=vertices.filter((_,i)=>i%2);
    const full=(Math.ceil(p.bounds.xMax)-Math.floor(p.bounds.xMin)+4)*(Math.ceil(p.bounds.yMax)-Math.floor(p.bounds.yMin)+4)*16;
    // Nominal parked camera, not all weapons simultaneously resident.
    const span=(v,origin)=>{
        const start=Math.floor(Math.min(...v));
        const gap=start-Math.floor(origin);
        return Math.ceil(Math.max(...v))-start+4+(!p.series && gap>0 && gap<=3?gap:0);
    };
    const size=vertices.length?span(x,p.bounds.xMin)*span(y,p.bounds.yMin)*16:4;
    if(!p.series){legacy+=size;legacyFull+=full;}
    allBytes+=size;worst=Math.max(worst,size);
}
assert(legacy<legacyFull*.25,'legacy texture volume');
for (const id of ids){
    const mode=atlas[id].identity.slotUse;
    const f=fixture(mode), [arm]=mount(f,mode,[id],false);
    const p=arm.parts,skin=arm.skin,lease=p.lease;
    assert(lease && lease.image===p.texture);
    assert.equal(lease.bytes,p.texture.width*p.texture.height*4);
    assert.equal(stats().live,1);
    assert.equal(f.unit.__gunArtSlots[mode],p);
    assert.equal(p.owner.__gunArt,p);
    assert(lease.bytes<=worst,id);
    const first=p.texture.reads;
    api.pose(p,true);
    const reads=p.texture.reads;
    for(let n=0;n<6;n++){
        api.pose(p,false);api.pose(p,true);
    }
    assert.equal(p.texture.reads,reads,id+' same-frame resample');
    if(p.profile.liveTexture && !p.drawnOnly && !p.profile.payloadOnly){
        assert.equal(reads,first+1,id);
        skin._currentframe+=1;
        api.pose(p,true);
        assert.equal(p.texture.reads,reads+1,id+' timeline advance');
        api.pose(p,false);p.sampleReload=true;api.pose(p,true);
        assert.equal(p.texture.reads,reads+2,id+' refresh reload');
        const known=watched.has(id);
        assert.equal(p.visualTuning.clockDriven===true,known,id);
        // Same texture, 44 more ticks, then a new child and same-tick
        // changes. The previous policy resampled the still frame 4 times.
        const timer=c._root.帧计时器, old=timer.当前帧数, now=p.copiedAt;
        const base=p.texture.reads;
        assert.ok(Number.isFinite(now),id+' needs a clock');
        for(let age=1;age<=44;age++){
            timer.当前帧数=now+age;api.pose(p,true);
        }
        const delta=p.texture.reads-base, pixels=p.texture.width*p.texture.height;
        assert.equal(delta,known?0:4,id+' heartbeat');
        sample[known?'clockDriven':'scripted']++;
        sample.copies+=delta+2;sample.oldCopies+=6;
        sample.pixels+=(delta+2)*pixels;sample.oldPixels+=6*pixels;
        if(known) {
            const prev=skin.弹匣;
            skin.弹匣={_currentframe:1,_visible:true,_alpha:100};
            api.pose(p,true);
            skin.弹匣._currentframe=2;api.pose(p,true);
            skin.弹匣._visible=false;api.pose(p,true);
            skin.弹匣={...skin.弹匣};api.pose(p,true);
            assert.equal(p.texture.reads,base+4,id+' child update');
            skin.弹匣=prev;
        }
        timer.当前帧数=old;
    }
    if (slots%2) api.releaseIdentity(p.owner); else f.unit.__gunArtSlots.retire(f.unit.__gunArtSlots);
    api.releaseOwned(p,true);
    assert.equal(lease.image,null);
    assert.equal(p.texture,null);
    assert.equal(p.owner.__gunArt,undefined);
    assert.equal(f.unit.__gunArtSlots[mode],undefined);
    assert.equal(stats().live,0);
    slots++;
}
// Same AVM1 path, different placements. Even a stale old release after a
// new binding at the same path cannot clear its mask, mark, root or bitmap.
const id='枪-长枪-HK416';
for(let i=0;i<30;i++){
    const f=fixture('长枪'),[arm]=mount(f,'长枪',[id],false);
    const {skin,parts:p}=arm;
    const first=p.lease;
    const marker=arm.tip;
    const native=arm.native;
    const root=p.root;
    if(i%2===0)api.releaseIdentity(p.owner);
    else {
        delete skin.__gunParts; delete skin.__dressupPlacementIdentity;
        placeMarker(marker,native);
    }
    const identity=skin.__dressupPlacementIdentity={};
    const next=api.bind(f.unit,'长枪',skin);
    assert(next && next!==p && next.owner===identity && next.texture);
    api.pose(next,true);
    api.releaseOwned(p,false);
    assert(!first.image);
    assert.equal(skin.__gunParts,next);
    assert.equal(next.root.__atlasOwner,identity);
    assert.equal(skin.mask,next.aperture);assert.equal(stats().live,1);
    api.release(skin);api.releaseOwned(next,true);assert.equal(stats().live,0);
}
// Reclaim without the skin and after a display path has been rebound.
{
    const f=fixture('双枪');
    f.unit._parent=c._root.gameworld;
    const pair=mount(f,'双枪',['枪-手枪-M1911','枪-手枪-M1911'],false);
    const pool=c._root.gameworld.__gunArtPool;
    assert.equal(pool.list.length,2);
    for(const lease of pool.list) assert(!lease.owner && !lease.root && !lease.skin);
    api.releaseOwned(pair[0].parts,true);
    assert.equal(pool.list[0].index,0);assert.equal(stats().live,1);
    pool.retire(pool);pool.retire(pool);
    assert.equal(pool.list.length,0);assert.equal(stats().live,0);
    api.releaseOwned(pair[1].parts,true);
}
assert.equal(allocated,disposed);
assert.equal(stats().bytes,starts.bytes);
assert.equal(stats().created,stats().freed);
console.log('PASS',JSON.stringify({slots,allocated,disposed,legacyFull,legacy,allBytes,worst,stats:stats()}));


assert(sample.clockDriven>0 && sample.scripted>0 && sample.copies<sample.oldCopies);
console.log('PASS idle + two dirty events, counted bitmap operations only',JSON.stringify(sample));
