'use strict';

// node tools/gun-performance/build-web-mods.cjs [--check] [--equipment <FFDec manifest>]
// Compile static display lists only. AS2 selects a particular item's active
// attachments at runtime. Neither the compiler nor Canvas grants eligibility.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {createRuntime,ROOT} = require('../cfn-396/as2-source-runtime');
const {loadVisuals} = require('./test-visual-fixture.cjs');
const {dressups,visualMods} = require('../../data/gun-atlas/atlas.v1.json');
const {profiles} = require('./coating-profiles.cjs');
const dir = path.join(ROOT,'launcher/web/assets/dressup');
const target = path.join(dir,'gun-mods.json');
const groups = ['导轨基座','瞄具','枪口','枪管外设','下导轨','侧导轨','弹匣','挂饰'];
const digest = data => crypto.createHash('sha256').update(data).digest('hex');
const round = x => {
    if (!Number.isFinite(x)) throw Error('non-finite gun geometry');
    return Math.round(x*1000)/1000;
};

class Clip {
    constructor(parent,name) {
        this._parent=parent;
        this._name=name;
        this._x=this._y=this._rotation=0;
        this._xscale=this._yscale=100;
        this.depth=0;
        this.children=[];
        this.commands=[];
    }
    getNextHighestDepth() { return this.depth+1; }
    createEmptyMovieClip(name,depth) {
        assert.ok(depth>this.depth && !this[name],name+' unexpected layer replacement');
        this.depth=depth;
        const child=new Clip(this,name);
        this.children.push(child);
        return this[name]=child;
    }
    flush() {
        if(this.current) {
            assert.ok(this.current.length>=6,'incomplete path');
            this.commands.push(this.current);
            this.current=null;
        }
    }
    lineStyle(width,colour,alpha=100) {
        this.flush();
        assert.equal(alpha,100);
        this.style=width===undefined?null:[colour,width];
    }
    beginFill(colour,alpha=100) {
        assert.equal(alpha,100);
        assert.ok(!this.current);
        this.style=[colour,0];
    }
    moveTo(x,y) { this.flush();this.current=[...this.style,x,y]; }
    lineTo(x,y) { this.current.push(x,y); }
    endFill() { this.flush();this.style=null; }
}

function recorder() {
    const runtime=createRuntime();
    const c=loadVisuals(runtime);
    const registry=Object.fromEntries(visualMods.map(m=>[m.name,{tagValue:m.tag}]));
    c.ModRegistry={getModDict:()=>registry,activeMods:(_,list)=>list};
    c.BaseItem={readInstalledMods:list=>list};
    const mods=runtime.load('scripts/类定义/org/flashNight/arki/unit/Action/Shoot/GunAtlasMods.as');
    return (id,list)=>{
        const profile=c.GunAtlasPilot.get(id);
        const owner={}, skin={__dressupPlacementIdentity:owner};
        const p={id,profile,owner,skin,carried:true,root:new Clip({},'root')};
        const item={name:dressups[id].identity.primaryItem,value:{mods:list}};
        mods.drawStatic(p,item,dressups[id].identity.slotUse);
        const main=p.modLayer;
        if(!main) return {commands:[],children:[]};
        assert.ok(!main.__subPort && main._parent===p.root && main._x===0 && main._y===0);
        for(const node of main.children) {
            assert.ok(!node.children.length && node._xscale===node._yscale && !node.current,node._name);
        }
        return main;
    };
}

// Two UI linkages share their names with different equipment symbols.
// Keep alternate frames local to the equipped gun, never replace global art.
function equipmentFrames(manifest,exportPath,check) {
    const frames={};
    const sources=exportPath && JSON.parse(fs.readFileSync(exportPath,'utf8')).exports;
    for(const [id,row] of Object.entries(profiles)) {
        if(!row.sourceOverride || manifest.skinKeys[id].asset.swf===row.library) continue;
        const uri='gun-equipment/gun-'+row.sha256.slice(0,20)+'.png';
        const filename=path.join(dir,uri);
        if(!check && sources) {
            const entry=sources[id];
            assert.equal(entry.swf,row.library);
            assert.equal(entry.librarySha256,row.librarySha256);
            assert.equal(entry.characterId,row.characterId);
            assert.deepEqual(entry.registration,row.registration);
            const buffer=fs.readFileSync(path.resolve(path.dirname(exportPath),entry.pngUri));
            assert.equal(digest(buffer),row.sha256);
            fs.mkdirSync(path.dirname(filename),{recursive:true});
            if(!fs.existsSync(filename))fs.writeFileSync(filename,buffer,{flag:'wx'});
        }
        if(!fs.existsSync(filename))throw Error(id+' requires --equipment <verified manifest.json>');
        const bytes=fs.readFileSync(filename);
        assert.equal(digest(bytes),row.sha256);
        const [originX,originY,zoom]=row.registration;
        const width=bytes.readUInt32BE(16),height=bytes.readUInt32BE(20);
        frames[id]={covered:true,export:{format:'png',zoom,width,height,frameCount:1,playback:'static'},
            frames:[{uri,width,height,originX,originY,frame:1,sourceFrame:1}]};
    }
    return frames;
}

function indexer(table) {
    const map=new Map();
    return row=>{
        const key=JSON.stringify(row);
        if(!map.has(key)){map.set(key,table.length);table.push(row);}
        return map.get(key);
    };
}

// Bake a settled two-hand pose, including the torso, arms, head and weapon.
// The battle rig's nested dressup sockets have their own pivots. Carry those
// offsets through the same parent-bone motion as the game, without resizing art.
function shoulderPoses(manifest) {
    const {fixture,mount,c,install}=require('./test-series-motion.cjs');
    if(!c.GunAtlasPilot)install();
    const bind=c.PlayerGunPoseProfile.get('长枪');
    const multiply=([a,b,c,d,x,y],[u,v,w,z,s,t])=>
        [a*u+c*v,b*u+d*v,a*w+c*z,b*w+d*z,a*s+c*t+x,b*s+d*t+y];
    function invert([a,b,c,d,x,y]) {
        const det=a*d-b*c;
        assert.ok(Math.abs(det)>1e-6);
        return [d,-b,-c,a,c*y-d*x,b*x-a*y].map(n=>n/det);
    }
    const values=m=>[m.a,m.b,m.c,m.d,m.tx,m.ty];
    const holders=gender=>manifest.rigs.battle.genders[gender].states['长枪站立'].holders;
    const parts={身体:['body'],刀_装扮:['backBlade'],上臂:['farUpper','nearUpper'],左下臂:['farFore'],左手:['farHand'],右下臂:['nearFore'],
        右手:['nearHand'],长枪_装扮:['枪'],脸型:['head'],发型:['head'],面具:['head']};
    const joints=[];
    holders('男').forEach(({field,matrix},index)=>{
        if(!Object.hasOwn(parts,field))return;
        const other=holders('女')[index];
        assert.equal(other.field,field);
        assert.deepEqual(other.matrix,matrix);
        const bone=parts[field].shift(), source=bind.bind[bind.names.indexOf(bone)];
        assert.ok(source,'missing long gun joint '+field);
        const relative=multiply(invert(multiply(bind.unitBind,source)),values(matrix));
        joints.push({index,field,bone,relative});
    });
    assert.ok(Object.values(parts).every(a=>!a.length));

    // Empty entries use the exact settled combat pose. Only the portrait
    // gets extra clearance for high sights, handles or native opening clips.
    // All entries keep the original weapon sockets and use the combat IK.
    const preview={
        '枪-长枪-M202火箭发射器':{},'枪-长枪-M202FLASH':{},
        '枪-长枪-M3 Rocket Launcher':{},'枪-长枪-AMML3':{},
        '枪-长枪-NLAW':{},'枪-长枪-战术版FIM92':{},'枪-长枪-RPG7V2':{},
        '枪-长枪-Antigravity-SBC大炮':{},
        '枪-长枪-RPG':{stock:{headLift:4}},
        '枪-长枪-PF98A':{roll:0,lift:12,stock:{y:-18,headLift:12}},
        '枪-长枪-王国毁灭者':{roll:-11.5},
        '枪-长枪-FSC7':{roll:-9.5},
        '枪-长枪-RShG4':{rest:139,lift:64},
        '枪-长枪-RShG4Я':{rest:132,lift:70},
        '枪-长枪-RPG28':{lift:18,stock:{headLift:12}}
    };
    // Some weapons use the authored wrist bind, with its palm 34 units past the
    // wrist pivot. Compute that contact before moving the arm or receiver.
    const gun=holders('男').find(h=>h.field==='长枪_装扮');
    const hand=multiply(bind.unitBind,bind.bind[bind.names.indexOf('nearHand')]);
    const [a,b,,,x,y]=multiply(invert(values(gun.matrix)),hand);
    const boundTrigger={x:x+34*a,y:y+34*b};
    const poses={};
    for(const [id,{stock,...adjust}] of Object.entries(preview)) {
        const tuning=c.GunAtlasPilot.tuning(id),fit=tuning.fit;
        const f=fixture('长枪'), m=f.man;
        try {
            tuning.fit={...fit,...adjust};
            if(stock)tuning.fit.stock={...fit.stock,...stock};
            const [{skin}]=mount(f,'长枪',[id],false);
            f.unit.长枪.value.shot=0;
            for(let i=0;i<12;i++)f.tick();
            assert.equal(f.rig.rejected,0,id+' rejected pose');
            const grip=f.rig._mechanisms[0]._stance.grip;
            for(const [hand,target] of [[m.nearHand,fit.trigger||boundTrigger],[m.farHand,grip]]) {
                const p={x:34,y:0};
                hand.localToGlobal(p);skin.globalToLocal(p);
                assert.ok(Math.hypot(p.x-target.x,p.y-target.y)<1,id+' disconnected hand');
            }
            poses[id]=joints.map(({index,field,bone,relative})=>{
                const matrix=multiply(multiply(bind.unitBind,values(m[bone]._matrix)),relative);
                return [index,field,...matrix.map(n=>Number(n.toFixed(6)))];
            });
        } finally {
            tuning.fit=fit;
            f.rig.dispose();
        }
    }
    return poses;
}

function compile(exportPath,check=false) {
    const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json'),'utf8'));
    const frames=equipmentFrames(manifest,exportPath,check);
    const capture=recorder();
    const palette=[],paths=[],shapes=[],placements=[[]],skins={},models={};
    const colour=indexer(palette),geometry=indexer(paths),shape=indexer(shapes),place=indexer(placements);
    for(const [index,{name,tag}] of visualMods.entries()){
        const order=groups.indexOf(tag);
        assert.ok(order>=0 && !Object.hasOwn(models,name),name+' unsupported tag '+tag);
        models[name]=[index,order];
    }
    function layer(commands,x,y,scale,rotation,behind) {
        let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
        const offsets=[];
        const ox=behind?commands[0][2]:0,oy=behind?commands[0][3]:0;
        for(const [rgb,width,...vertices] of commands) {
            assert.ok(Number.isInteger(rgb) && rgb>=0 && rgb<=0xffffff && width>=0);
            const brush=[colour('#'+rgb.toString(16).padStart(6,'0')),round(width)];
            const u=vertices[0],v=vertices[1],pad=width*.5;
            for(let i=0;i<vertices.length;i+=2) {
                minX=Math.min(minX,vertices[i]-ox-pad);
                minY=Math.min(minY,vertices[i+1]-oy-pad);
                maxX=Math.max(maxX,vertices[i]-ox+pad);
                maxY=Math.max(maxY,vertices[i+1]-oy+pad);
                if(i>0) brush.push(round(vertices[i]-u),round(vertices[i+1]-v));
            }
            if(!width) {
                assert.deepEqual(brush.slice(-2),[0,0]);
                brush.length-=2;
            }
            offsets.push(geometry(brush),round(u-ox),round(v-oy));
        }
        const index=shape([...[minX,minY,maxX,maxY].map(round),...offsets])+1;
        // Negative shape IDs draw behind the carrier's child clips.
        const draw=[behind?-index:index,round(x+ox),round(y+oy)];
        if(scale!==100 || rotation)draw.push(round(scale));
        if(rotation)draw.push(round(rotation));
        return draw;
    }
    function encode(clip,base) {
        const list=[];
        const direct=clip.commands.slice(base?base.commands.length:0);
        if(direct.length)list.push(layer(direct,0,0,100,0,true));
        for(const child of clip.children.slice(base?base.children.length:0)){
            if(child.commands.length)list.push(layer(child.commands,child._x,child._y,child._xscale,child._rotation,false));
        }
        return list.length?place(list):0;
    }
    const rail='战术导轨';
    for(const id of Object.keys(dressups).sort()) {
        assert.ok(manifest.skinKeys[id],id+' missing doll art');
        const base=capture(id,[rail]);
        skins[id]=visualMods.map(({name,tag})=>{
            const plain=encode(capture(id,[name]));
            if(!['下导轨','侧导轨','瞄具'].includes(tag))return plain;
            const fitted=encode(capture(id,[rail,name]),base);
            return fitted===plain?plain:[plain,fitted];
        });
    }
    return {schema:'cf7-gun-mods-v1',models,palette,paths,shapes,placements,skins,frames,poses:shoulderPoses(manifest)};
}

if(require.main===module) {
    const args=process.argv.slice(2);
    const check=args.includes('--check');
    const i=args.indexOf('--equipment');
    if(i>=0 && !args[i+1])throw Error('--equipment requires a manifest path');
    const data=compile(i<0?null:args[i+1],check);
    const image=Buffer.from(JSON.stringify(data));
    if(!fs.existsSync(target)||!image.equals(fs.readFileSync(target))){
        if(check)throw Error('Stale '+target+'; run node tools/gun-performance/build-web-mods.cjs');
        fs.writeFileSync(target,image);
    }
    console.log(JSON.stringify({bytes:image.length,sha256:digest(image),
        counts:Object.fromEntries(Object.entries(data).slice(1).map(([k,v])=>[k,Object.keys(v).length]))}));
}
module.exports={compile,recorder,target};
