'use strict';
// node tools/gun-performance/test-paired-motion.cjs [--r2|--compare] [--full] [--json] [--frames=GG] [--pair="Glock 18|P90"]
// No outputs except stdout. Actual AS2 pose/sampling/clock bodies in #107 ports.
// User input, inventory, emission/physical drops, and Flash native clips are controlled fixtures.
const assert=require('node:assert/strict');
const path=require('node:path'), fs=require('node:fs'), cp=require('node:child_process');
const repo=path.resolve(__dirname,'../..');
const opts=process.argv.slice(2);
const opt=k=>opts.includes('--'+k);
const val=k=>opts.find(x=>x.startsWith('--'+k+'='))?.slice(k.length+3);
const R2='ec836a646c7',shoot='scripts/类定义/org/flashNight/arki/unit/Action/Shoot/';
const {environment}=require(path.join(repo,'tools/cfn-107/persistent-tests.js'));
const atlas=JSON.parse(fs.readFileSync(path.join(repo,'data/gun-atlas/atlas.v1.json'),'utf8')).dressups;
const frozen=new Map();
function getOld(source,filename){
    if(!filename.startsWith(shoot)||!['GunMechanismPose','PersistentGunRig','GunPoseMath','GunPoseTransition','GunRecoilState','GunReloadData','GunReloadDriver','PlayerGunPoseProfile','GunAtlasPilot','FireCadenceState'].includes(path.basename(filename,'.as')))return source;
    if(!frozen.has(filename))frozen.set(filename,cp.execFileSync('git',['show',R2+':'+filename],{cwd:repo,encoding:'utf8',maxBuffer:1<<24}).replace(/^\uFEFF/,''));
    return frozen.get(filename);
}
const point=(mc,x=0,y=0)=>{const p={x,y};mc.localToGlobal(p);return [p.x,p.y];};
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const angle=(a,b)=>Math.atan2(b[1]-a[1],b[0]-a[0])*180/Math.PI;
const turn=(a,b)=>(b-a+540)%360-180;
const fmt=n=>Math.round(1000*n)/1000;
const keys=['tip','marker','wrist','elbow','palm','angle','wristAngle','foreAngle','tipAccel','wristAccel'];
function snap(m,i){
    const gun=i?m.枪2:m.枪,skin=gun.枪.装扮;
    const v=atlas[skin.__gunAtlasId].anchors.muzzle.visualTip;
    const w=i?m.farHand:m.nearHand,el=i?m.farFore:m.nearFore;
    return {tip:point(skin,v.x,v.y),marker:point(skin.枪口位置),wrist:point(w),elbow:point(el),palm:point(w,34),
        angle:angle(point(skin),point(skin,100)),wristAngle:angle(point(w),point(w,100)),foreAngle:angle(point(el),point(el,100))};
}
function change(before,prev,now) {
    const q={};
    for(const k of keys) {
        if(k.endsWith('Accel')){
            const field=k.slice(0,-5);
            q[k]=!before?0:Math.hypot(...[0,1].map(i=>now[field][i]+before[field][i]-2*prev[field][i]));
        } else q[k]=Array.isArray(prev[k])?dist(prev[k],now[k]):Math.abs(turn(prev[k],now[k]));
        assert.ok(Number.isFinite(q[k]),k);
    }
    return q;
}
function environmentFor(old){
    const e=environment(old?getOld:undefined),{c,rt}=e;
    if(!old)for (const letter of 'ABCD') {const name=shoot+'GunAtlasWave'+letter+'.as';if(fs.existsSync(path.join(repo,name)))rt.load(name);}
    rt.load(shoot+'GunAtlasPilot.as');rt.load(shoot+'FireCadenceState.as');
    c.LongGunSubWeaponCore.hasSubweapon=()=>false;c.ShootCore.stopForReload=()=>{};
    const drops=[];
    const set=(name,obj)=>{c[name]=obj;rt.setPackage('org.flashNight.arki.unit.Action.Shoot.'+name,obj);};
    set('GunMagazineDrop',{release(unit,p,slot){drops.push(slot);return true;}});
    set('GunPartRig',{
        bind(unit,slot,skin){
            if(!skin.__withParts)return null;
            const id=skin.__gunAtlasId;
            const profile=c.GunAtlasPilot.get(id);
            if(!profile)return null;
            const p=skin.__gunParts={id,profile,owner:skin.__dressupPlacementIdentity,skin,active:false};
            for(const [role,x,y] of profile.cuts)p[role]={_x:x,_y:y,_rotation:0,_visible:true};
            if(p.pump)p.shell={_x:70,_y:-16,_rotation:0,_visible:false};
            return p;
        },
        pose(p,active){p.active=active;},windowLoad(){},release(skin){delete skin.__gunParts;},
        releaseOwned(p){p.active=false;}
    });
    return {e,drops};
}
function test(env,name,pair,kind='both',burden=100,mirror=false) {
    const {e,drops}=env,{c}=e;
    const f=e.fixture('双枪'),u=f.unit,m=f.man,d=m.__reloadDriver;
    const R=c.ReloadManager,notes=[];
    drops.length=0;
    c.TargetCacheManager.findHero=()=>u;
    u._matrix.a=mirror?-1:1;
    u.被动技能={枪械师:{启用:false}}; u.动作A=u.动作B=u.动作C=false;
    const slots=['手枪','手枪2'];
    for(let i=0;i<2;i++){
        const gun=i?m.枪2:m.枪,holder=gun.枪,skin=holder.装扮;
        const id='枪-手枪-'+pair[i];
        if(!atlas[id])throw Error('unknown dressup '+id);
        const pin=atlas[id].provenance.existingMarkers.枪口位置;
        holder._matrix.tx=i?0:28.5;holder._matrix.ty=i?0:-4.5;
        skin.枪口位置._x=skin.枪口位置._matrix.tx=pin.x;
        skin.枪口位置._y=skin.枪口位置._matrix.ty=pin.y;
        skin.__gunAtlasId=id;skin.__dressupPlacementIdentity={};skin.__withParts=kind!=='bare';
        u[slots[i]].name=pair[i];u[slots[i]+'_装扮']=id;
    }
    f.rig.syncPose();
    const attached=[!!m.枪.枪.装扮.__gunParts,!!m.枪2.枪.装扮.__gunParts];
    const handoff=[[],[]];
    if(name.startsWith('front-')){
        for(const [i,motion] of f.rig._mechanisms.entries()){
            const sample=motion.twoHandLoad;
            motion.twoHandLoad=function(rows,t){
                sample.call(this,rows,t);
                if(!(t>=0.39&&t<=0.60))return;
                const g=rows[this._id.gun],p=this._toGun;
                const x=p.tx+p.a*this._targetX+p.c*this._targetY;
                const y=p.ty+p.b*this._targetX+p.d*this._targetY;
                const grip=[g.tx+g.a*x+g.c*y,g.ty+g.b*x+g.d*y];
                const w=rows[i?this._id.nearHand:this._id.farHand];
                handoff[i].push({t,error:dist(grip,[w.tx+34*w.a,w.ty+34*w.b])});
            };
        }
    }
    const frames=[];
    function record(tick,label,usedHand){
        const row={tick,label,usedHand,hands:[snap(m,0),snap(m,1)]};
        if(frames.length)row.delta=row.hands.map((now,i)=>change(frames.at(-2)?.hands[i],frames.at(-1).hands[i],now));
        frames.push(row);
    }
    record(0,'bind',null);
    if(kind==='fire'){
        const lanes=slots.map(()=>new c.FireCadenceState());
        const due=[1,2];
        for(let tick=1;tick<=36;tick++){
            f.tick();
            let s='';
            for(let i=0;i<2;i++){
                if(tick!==due[i])continue;
                m.prepareStandardShotPose(i?'射击2':'射击');
                assert.ok(m.__gunPoseProbe.ready);
                m.commitGunPoseShot(slots[i],u[slots[i]],m.__gunPoseToken,1);
                const ms=Number(atlas['枪-手枪-'+pair[i]].gameplayFlags.interval);
                assert.ok(lanes[i].prepare(ms>0?ms:100,tick>2));
                lanes[i].commit();due[i]+=lanes[i].plannedFrames;s+=i?'B':'A';
            }
            record(tick,'f'+tick+s,s);
        }
        notes.push(m.__gunPoseProbe.commits);
    } else {
        m.主手换弹匣=m.副手换弹匣=()=>{
            notes.push(d.frameIndex);
            if(kind==='early')R.redirectReload(m,'换弹结束');
        };
        R.beginReloadInput(m,u);R.bumpReloadGeneration(m);
        m.换弹标签=true;m.startReloadPose(kind==='off'?'副手换弹匣':'主手换弹匣');
        let tail=0;
        for(let tick=1;tick<160;tick++){
            if(m.换弹标签)m.reloadBurden=burden;
            f.tick();
            if(!m.换弹标签)tail++;
            record(tick,tail?'exit'+tail:fmt(d.position),tail?null:d._hand);
            if(tail>=9)break;
        }
        assert.equal(tail,9,'reload did not exit');
        assert.deepEqual(notes,kind==='off'?[100]:kind==='early'?[76]:[76,100]);
    }
    const peaks=[0,1].map(i=>Object.fromEntries(keys.map(key=>{
        let best=-1,at='',tick=0;
        for(let j=1;j<frames.length;j++){
            const v=frames[j].delta[i][key];
            if(v>best){best=v;at=frames[j-1].label+'→'+frames[j].label;tick=j;}
        }
        return [key,{value:fmt(best),at,tick}];
    })));
    return {name,kind,pair,mirror,burden,attached,notes,drops:drops.slice(),peaks,frames,handoff};
}
const G='Glock 18',P='P90',M='Mossberg500';
const tests=[
    ['GG',[G,G]],['GP',[G,P]],['PG',[P,G]],['GM',[G,M]],['MG',[M,G]],['PM',[P,M]],['PP',[P,P]],['MM',[M,M]],
    ['GG-off',[G,G],'off'], ['GG-early',[G,G],'early'],['GG-fast',[G,G],'both',66],['GG-slow',[G,G],'both',150,true],
    ['GG-stock',[G,G],'bare'],['GG-fire',[G,G],'fire'],['GP-fire',[G,P],'fire'],['GM-fire',[G,M],'fire']
];
if (val('pair'))tests.push(['pair',val('pair').split('|')]);
if(opt('full'))for(const a of [G,P,M])for(const b of [G,P,M])for(const kind of ['both','off','early'])for(const burden of [66,100,127])tests.push([a+'/'+b+'-'+kind+burden,[a,b],kind,burden,burden===127]);
const output={units:'gameworld px/frame, degrees/frame, second difference px/frame^2',scope:'AS2 source execution, frozen receipt/transport/attachment ports. No AVM1, graphics or native timing proof.',runs:[]};
for(const mode of opt('compare')?['r2','current']:[opt('r2')?'r2':'current']){
    const env=environmentFor(mode==='r2');
    const group=tests.slice();
    if(mode==='current') for(const name of ['Mp5 pdw','M3SMG','Origin12','KHAOS 12']){
        group.push(['front-main-'+name,[name,G],'both',100,false]);
        group.push(['front-off-'+name,[G,name],'off',100,true]);
    }
    for(const spec of group){
        if(val('frames')&&val('frames')!==spec[0])continue;
        const result=test(env,...spec);
        if(mode==='current' && result.kind!=='bare'){
            assert.deepEqual(result.attached,[true,true]);
            if(result.name==='GG') {
                assert.deepEqual(result.drops,['手枪','手枪2']);
                for(const lane of result.peaks) {
                    assert.ok(lane.angle.value<6,'unexpected double dip');
                    assert.ok(lane.tip.value<9,'paired return jumped');
                }
            }
            if(result.name.startsWith('front-')){
                const i=result.name.startsWith('front-main-')?0:1;
                const contact=result.handoff[i];
                assert.ok(contact.length>=3,result.name+' missing support-hand transfer');
                assert.ok(contact.every(q=>Number.isFinite(q.error) && q.error<0.1),result.name+' target');
                assert.deepEqual(result.drops,i?['手枪2']:['手枪','手枪2']);
            }
            if(result.name==='PG')assert.ok(result.peaks[1].elbow.value<14,'folded support elbow');
            if(result.name==='GP')assert.ok(result.peaks[0].wristAngle.value<12,'borrowed wrist turned through grip');
            if(result.name==='PM')assert.ok(result.peaks[1].tip.value<23,'sling transfer jumped');
        }
        result.version=mode==='r2'?R2:'working-copy';
        if(!opt('json')){
            console.log(mode,spec[0],result.attached.map(Number).join(''),result.notes.join(','),...result.peaks.map((p,i)=>(i?'B':'A')+' '+['tip','wrist','elbow','angle','wristAngle'].map(k=>k+'='+p[k].value+'@'+p[k].at).join(' ')));
            if(val('frames'))for(const r of result.frames){
                console.log(r.tick,r.label,r.hands.map((h,i)=>[...h.tip,...h.wrist,...h.elbow,h.angle,h.wristAngle,...(r.delta?[r.delta[i].tip,r.delta[i].wrist,r.delta[i].elbow,r.delta[i].angle]:[])].map(fmt).join(',')).join('  |  '));
            }
        }
        if(!opt('full')&&!val('frames')&&!opt('traces'))delete result.frames;
        output.runs.push(result);
    }
}
if(opt('json'))console.log(JSON.stringify(output,(k,v)=>typeof v==='number'?fmt(v):v,2));
