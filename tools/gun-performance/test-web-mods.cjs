'use strict';
// Compare the deployed Canvas path stream with direct static AS2 draws.
// Uses production matrix/holder resolution and synchronous image stand-ins.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),vm=require('node:vm');
const {recorder,target}=require('./build-web-mods.cjs');
const {dressups,visualMods}=require('../../data/gun-atlas/atlas.v1.json');
const manifest=require('../../launcher/web/assets/dressup/manifest.json');
const data=manifest.gunMods=JSON.parse(fs.readFileSync(target,'utf8'));
assert.deepEqual(Object.keys(data.skins).sort(),Object.keys(dressups).sort());
assert.deepEqual(Object.keys(data.models).sort(),visualMods.map(m=>m.name).sort());
assert.equal(Object.keys(data.frames).length,2);
for(const frame of Object.values(data.frames))assert.ok(fs.existsSync(path.join(path.dirname(target),frame.frames[0].uri)));

const unit=[1,0,0,1,0,0], mirrored=[-.68,.17,.23,.81,79,-43];
const point=([a,b,c,d,x,y],u,v)=>[a*u+c*v+x,b*u+d*v+y];
const multiply=([a,b,c,d,x,y],[p,q,r,s,u,v])=>[a*p+c*q,b*p+d*q,a*r+c*s,b*r+d*s,a*u+c*v+x,b*u+d*v+y];
const holder=(field,[a,b,c,d,tx,ty])=>({field,matrix:{a,b,c,d,tx,ty}});
const draw=[],images=[],stack=[],imageMatrices=[];
let matrix=unit,vertices=[];
const context={
    setTransform(){matrix=unit;},scale(){},translate(){},
    transform(...m){matrix=multiply(matrix,m);},
    save(){stack.push(matrix);},restore(){matrix=stack.pop();},
    clearRect(){draw.length=images.length=imageMatrices.length=0;},
    drawImage(img){images.push(img.src);imageMatrices.push(matrix);},
    beginPath(){vertices=[];},closePath(){},moveTo(x,y){vertices.push(...point(matrix,x,y));},
    lineTo(x,y){this.moveTo(x,y);},
    fill(){draw.push([parseInt(this.fillStyle.slice(1),16),0,...vertices]);},
    stroke(){draw.push([parseInt(this.strokeStyle.slice(1),16),this.lineWidth,...vertices]);}
};
const canvas={width:480,height:480,getContext:()=>context,getBoundingClientRect:()=>({width:480,height:480})};
const sandbox={Image:class {complete=true;naturalWidth=20;},URL,document:{baseURI:'https://fixture.invalid/'},
    window:{devicePixelRatio:1,performance:{now:()=>0},requestAnimationFrame:()=>1,cancelAnimationFrame(){}}};
vm.createContext(sandbox);
for(const file of ['asset-timeline.js','dressup-doll-renderer.js'])
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../../launcher/web/modules',file),'utf8'),sandbox);
const api=sandbox.DressupDollRenderer,capture=recorder();
const renderer=api.create(canvas,{manifest,animate:false});
const stats={skins:0,loadouts:0,commands:0,peak:0,paths:data.paths.length};
function expected(id,names,m) {
    const main=capture(id,names), result=[];
    for(const part of [main,...main.children]) {
        const a=(part._rotation||0)*Math.PI/180, scale=(part._xscale||100)/100;
        const c=Math.cos(a)*scale,s=Math.sin(a)*scale;
        const basis=multiply(m,[c,s,-s,c,part._x||0,part._y||0]);
        for(const [rgb,width,...v] of part.commands){
            const command=[rgb,width];
            for(let i=0;i<v.length-(width?0:2);i+=2)command.push(...point(basis,v[i],v[i+1]));
            result.push(command);
        }
    }
    return result;
}
function compare(state,commands,label){
    const result=renderer.render(state);
    assert.equal(result.failedImages,0,label);
    assert.equal(stack.length,0,label+' leaked transform');
    assert.equal(draw.length,commands.length,label+' command count');
    commands.forEach((v,i)=>{
        const got=draw[i];
        assert.equal(got[0],v[0],label+' colour');
        assert.equal(got.length,v.length,label+' vertices');
        for(let j=1;j<v.length;j++){
            const delta=Math.abs(got[j]-v[j]);
            assert.ok(delta<.005,label+' path '+i+' error '+delta);
            stats.peak=Math.max(stats.peak,delta);
        }
    });
    stats.loadouts++;
    stats.commands+=commands.length;
}
function state(slots) {
    const equipment={},equipmentAppearance={},holders=[];
    for(const [slot,id,mods,m] of slots){
        equipment[slot]=dressups[id].identity.primaryItem;
        equipmentAppearance[slot]={dressup:id,gunMods:mods};
        holders.push(holder(slot+'_装扮',m));
    }
    manifest.rig={genders:{男:{holders}}};
    return api.buildStateFromEquipment(manifest,{equipment,equipmentAppearance});
}
const rails=['战术导轨','手枪卡宾转换套件','战术鱼骨零件'];
const lowers=visualMods.filter(v=>v.tag==='下导轨').map(v=>v.name);
for(const [id,entry] of Object.entries(dressups)){
    const i=stats.skins++, slot=entry.identity.slotUse;
    const m=i%2?unit:mirrored;
    const jobs=[['加长弹匣','透镜','战术手电'],[rails[i%3],lowers[i%lowers.length],'小型液晶屏'],
        ['突击型光学瞄具','霰弹枪口收束器','骨约晨星'],['水冷机构','镭射瞄准具','KM型消声器']];
    for(const names of jobs){
        compare(state([[slot,id,names,m]]),expected(id,names,m),id+' '+names);
        if(data.frames[id] && draw.length)assert.ok(images.some(uri=>uri.endsWith(data.frames[id].frames[0].uri)),id+' equipment frame');
    }
}
const id='枪-手枪-M1911',primary=['手枪卡宾转换套件','透镜'],off=['矢量偏转枪盾'];
const both=state([['手枪',id,primary,unit],['手枪2',id,off,mirrored]]);
compare(both,[...expected(id,primary,unit),...expected(id,off,mirrored)],'same-name pistols');
both.keyMap['手枪_装扮']='枪-手枪-m9';
compare(both,expected(id,off,mirrored),'replacement after snapshot');
compare(state([['手枪',id,undefined,unit]]),[],'no previous gear');
compare(state([['手枪',id,['unknown','__proto__','constructor'],unit]]),[],'unknown attachments');
const conflict=state([['手枪','枪-手枪-m9',[],unit]]);
compare(conflict,[],'unmodified UI frame');
assert.ok(!images.some(uri=>uri.includes('/gun-equipment/')));

// Use the real standing rig here. Each basic limb has a nested attachment
// transform; palms are 34 units from the wrist, with the hand socket at 20.
const {GunAtlasPilot}=require('./test-visual-fixture.cjs').loadVisuals();
const fields=['身体','右手','左手','右下臂','左下臂','上臂','脸型','长枪_装扮'];
const values=m=>[m.a,m.b,m.c,m.d,m.tx,m.ty];
const inverse=([a,b,c,d,x,y])=>[d,-b,-c,a,c*y-d*x,b*x-a*y].map(n=>n/(a*d-b*c));
stats.shoulders=0;
stats.palmError=0;
for(const gender of ['男','女']) {
    const states=manifest.rigs.battle.genders[gender].states;
    for(const label of ['长枪站立','空手站立']) {
        const holders=states[label].holders, source=JSON.stringify(holders);
        for(const key of [...Object.keys(data.poses),'枪-长枪-M4A1']) {
            const equipped=api.buildStateFromEquipment(manifest,{
                gender,rig:'battle',stateLabel:label,drawFields:fields,strictFields:true,
                equipment:{长枪:dressups[key].identity.primaryItem},
                equipmentAppearance:{长枪:{dressup:key}}
            });
            const rows=label==='长枪站立' && data.poses[key];
            const expectedImages=[];
            const joints={};
            holders.forEach((h,i)=>{
                if(!fields.includes(h.field))return;
                const matrix=rows?rows.find(r=>r[0]===i).slice(2):values(h.matrix);
                if(h.field==='长枪_装扮')expectedImages.push(matrix);
                else if(h.fallbackBasic && h.basic)expectedImages.push(multiply(matrix,values(h.basic.matrix)));
                joints[h.field]=matrix;
            });
            renderer.render(equipped);
            assert.deepEqual(imageMatrices,expectedImages,gender+' '+label+' '+key);
            assert.equal(JSON.stringify(holders),source,'standing rig mutated');
            if(!rows)continue;
            if(key.includes('M202')) {
                const [a,b]=joints.长枪_装扮;
                assert.ok(a>0 && Math.abs(Math.atan2(b,a))<.001, key+' tilted bore');
                const blade=rows.find(r=>r[1]==='刀_装扮');
                assert.ok(blade && holders[blade[0]].field==='刀_装扮', key+' missing back blade');
                const rest=holders.find(h=>h.field==='身体');
                assert.notDeepEqual(joints.身体,values(rest.matrix),key+' unmoved torso');
            }
            const fit=GunAtlasPilot.tuning(key).fit;
            const grip=fit.grip||GunAtlasPilot.get(key).anchors.hands.offHandSupport;
            const gunInverse=inverse(joints.长枪_装扮);
            for(const [field,offset,pin] of [['左手',0,grip],['右手',-.45,fit.trigger||{x:3.61,y:-6.11}]]) {
                const [x,y]=point(multiply(gunInverse,joints[field]),14,offset);
                const delta=Math.hypot(x-pin.x,y-pin.y);
                assert.ok(delta<1,key+' '+field+' palm slip '+delta);
                stats.palmError=Math.max(stats.palmError,delta);
            }
            stats.shoulders++;
        }
    }
}
assert.equal(stats.shoulders,2*Object.keys(data.poses).length);
for(const suffix of ['M202火箭发射器','M202FLASH','M3 Rocket Launcher','AMML3','NLAW','RPG7V2','PF98A']) {
    const key='枪-长枪-'+suffix;
    assert.ok(data.poses[key],key+' missing static pose');
}
delete manifest.gunMods;
compare(state([['手枪',id,primary,unit]]),[],'optional table unavailable');
renderer.destroy();
console.log(JSON.stringify({passed:true,...stats,scope:'Static AS2 paths and Canvas commands, synthetic clip and image loaders'}));
