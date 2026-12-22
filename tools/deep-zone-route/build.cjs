// 只装配 XFL。由 CS6 发布，绝不改写原版背景或已发布的 SWF。
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const sharp = require('sharp');
const {profile, media, ns, layer, bitmap} = require('../lib/deep-zone-xfl.cjs');
const layout = require('./layout.json');
const {atmosphere,tones} = require('./approach.cjs');
const {horizon,cut,surface} = require('./depth.cjs');
const write = process.argv.includes('--write');
const rawArg = process.argv.find(a => a.startsWith('--capture-dir='));
const rawDir = rawArg && rawArg.slice('--capture-dir='.length);
const root = path.resolve(__dirname, '../..');
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const index = {source: layout.archiveSha256, sharp: sharp.versions.sharp, xfl: {}, sky: {}};
const plateSize = room => [layout.plate.width,room.plateHeight ?? layout.plate.height];
const delta = (a,b) => Math.round((a-b)*20)/20;
const png = {compressionLevel: 9};

function output(file, value) {
    const bytes = Buffer.from(value);
    if (fs.existsSync(file) && fs.readFileSync(file).equals(bytes)) return;
    if (!write) throw Error('XFL drift: '+file);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, bytes);
}

// 旧图只提供 SWF。保留 Flash Player 原生光栅化的透明底片及校验值，天空仍由游戏绘制。
async function plate(room, file) {
    const [width,height] = plateSize(room);
    if (!rawDir || !fs.existsSync(path.join(rawDir, room.room+'.argb'))) {
        const bytes = fs.readFileSync(file);
        const {data:rgba,info} = await sharp(bytes).ensureAlpha().raw().toBuffer({resolveWithObject:true});
        assert.deepEqual([info.width,info.height],[width,height]);
        // 压缩格式可能变化，冻结的是 Flash 返回的 ARGB 像素。
        for (let p=0; p<rgba.length; p+=4) {
            const a = rgba[p+3];
            rgba[p+3] = rgba[p+2]; rgba[p+2] = rgba[p+1];
            rgba[p+1] = rgba[p]; rgba[p] = a;
        }
        assert.equal(hash(rgba), room.baseArgb, file);
        return bytes;
    }
    const pixels = fs.readFileSync(path.join(rawDir, room.room+'.argb'));
    assert.equal(hash(pixels), room.baseArgb);
    assert.equal(pixels.length, width*height*4);
    for (let p=0; p<pixels.length; p+=4) {
        const a = pixels[p];
        pixels[p] = pixels[p+1]; pixels[p+1] = pixels[p+2];
        pixels[p+2] = pixels[p+3]; pixels[p+3] = a;
    }
    return sharp(pixels, {raw:{width,height,channels:4}}).png(png).toBuffer();
}

// 关卡底片与透明的天空盒使用同一个 CS6 位图模板。只有街景执行贴背景图。
function project(name,dir,[W,H],[px,py],sky) {
    const dst = path.join(root,dir);
    const id = hash('deep-zone/'+name).slice(0,8);
    const files = {}, placements = [];
    let assets='', levels='', symbols='';
    function emit(rel,bytes) {
        output(path.join(dst,rel),bytes);
        files[rel]={bytes:Buffer.byteLength(bytes),sha256:hash(bytes)};
    }
    async function add(label, file, data, x, y, tint) {
        const i = placements.length+1;
        const bin = 'M '+i+' 1797200000.dat';
        const {bytes,w,h}=await media(data);
        const tx=delta(x,px), ty=delta(y,py);
        emit('LIBRARY/'+file,data);
        const cache='bin/'+bin;
        emit(cache,bytes);
        // 若解包顺序让 PNG 晚于其缓存，CS6 会重导半透明边缘。仅在装配模式重写滞后的缓存。
        const cacheFile=path.join(dst,cache);
        if(write && fs.statSync(cacheFile).mtimeMs < fs.statSync(path.join(dst,'LIBRARY',file)).mtimeMs){
            fs.writeFileSync(cacheFile,bytes);
        }
        assets+='<DOMBitmapItem name="'+file+'" itemID="'+id+'-'+String(i).padStart(8,'0')+
            '" sourceExternalFilepath="./LIBRARY/'+file+'" externalFileSize="'+data.length+
            '" allowSmoothing="false" useImportedJPEGData="false" compressionType="lossless" originalCompressionType="lossless" href="'+file+
            '" bitmapDataHRef="'+bin+'" frameRight="'+w*20+'" frameBottom="'+h*20+'"/>\n';
        let item=bitmap(file,tx,ty);
        if (tint) {
            const [r,g,b,u,v,t]=tint;
            const color='<color><Color redMultiplier="'+r+'" greenMultiplier="'+g+'" blueMultiplier="'+b+
                '" redOffset="'+u+'" greenOffset="'+v+'" blueOffset="'+t+'"/></color>';
            // CS6 会静默丢弃直接带 color 的 DOMBitmapInstance。只给容器调色，保留原片像素。
            const key=i===1?"CityPlate":"CrossingPlate", ref=id+(i===1?"-00000010":"-00000011");
            emit('LIBRARY/'+key+'.xml','<DOMSymbolItem '+ns+' name="'+key+'" itemID="'+ref+'" symbolType="movie clip">'+
                '<timeline><DOMTimeline name="'+key+'"><layers>'+layer('原始底片',bitmap(file,0,0))+
                '</layers></DOMTimeline></timeline></DOMSymbolItem>\n');
            symbols+='<Include href="'+key+'.xml" itemIcon="1" loadImmediate="false" itemID="'+ref+'"/>';
            item='<DOMSymbolInstance libraryItemName="'+key+'"><matrix><Matrix tx="'+tx+'" ty="'+ty+'"/></matrix>'+
                color+'</DOMSymbolInstance>';
        }
        levels=layer(label,item)+levels;
        placements.push({file,bin,xy:[x,y],size:[w,h],tint});
    }
    function finish() {
        const xml='<DOMDocument '+ns+' width="'+W+'" height="'+H+'" frameRate="30" currentTimeline="1" xflVersion="2.2" creatorInfo="Adobe Flash Professional CS6" platform="Windows" majorVersion="12" buildNumber="481" nextSceneIdentifier="2">\n'+
            '<media>\n'+assets+'</media>\n<symbols>'+symbols+'</symbols>\n<timelines><DOMTimeline name="场景 1"><layers>\n'+
            layer('脚本','',sky?'stop();':'stop();\n_root.贴背景图();')+levels+'</layers></DOMTimeline></timelines></DOMDocument>\n';
        emit('DOMDocument.xml',xml);
        emit(name+'.xfl','PROXY-CS5');
        emit('PublishSettings.xml',profile.replaceAll('CF6_A01_BG',name));
        const entry={dir,placements,files};
        if (sky) {
            entry.rate=sky.rate;
            entry.horizon=py;
            entry.sourceSha256=hash(sky.svg);
            index.sky[name]=entry;
        } else index.xfl[name]=entry;
    }
    return {add,emit,finish};
}

async function background(room) {
    const [W,H] = room.world ?? layout.world;
    // 上级目录是原版底片来源。新版单独命名，不能据输出名反查原片。
    const source = 'gk24_'+room.room+'_BG.swf';
    const name = 'gk24_dz_'+room.room+'_BG';
    const dir = 'flashswf/backgrounds/deep-zone/'+name;
    const dst = path.join(root,dir);
    const original = fs.readFileSync(path.join(root,'flashswf/backgrounds',source));
    assert.equal(hash(original), room.baseSwf, '旧景已有变化，需要重新核对原生底片');
    const {add,emit,finish}=project(name,dir,[W,H],layout.parent);
    const raw=await plate(room,path.join(dst,'LIBRARY','plate.png'));
    // 原始 ARGB 始终由 plate() 校验。只裁派生贴图，贴回同一个世界坐标。
    const y=cut[room.room];
    if(y){
        emit('LIBRARY/plate.png',raw);
        const [width,height]=plateSize(room);
        const road=await sharp(raw).extract({left:0,top:y,width,height:height-y}).png(png).toBuffer();
        await add('原景路面','street.png',road,layout.plate.left,layout.plate.top+y,tones[room.room]);
    }else{
        await add('原景','plate.png',raw,layout.plate.left,layout.plate.top,tones[room.room]);
    }
    await add(room.room===5?'货运下穿道':'沿途地标','approach.png',await atmosphere(room.room),-64,0);
    for (const part of room.layers) {
        assert.ok(part.file.endsWith('.svg'), '战损必须从矢量原稿生成');
        const bytes = fs.readFileSync(path.join(__dirname,'art',part.file));
        assert.equal(hash(bytes),part.sha256);
        const [x,y]=part.position;
        const {data,info}=await sharp(bytes).ensureAlpha().raw().toBuffer({resolveWithObject:true});
        let left=Infinity, top=Infinity, right=-Infinity, bottom=-Infinity;
        for (let i=3; i<data.length; i+=4) {
            if (!data[i]) continue;
            const u=x+(i>>>2)%info.width, v=y+Math.floor((i>>>2)/info.width);
            left=Math.min(left,u); top=Math.min(top,v);
            right=Math.max(right,u+1); bottom=Math.max(bottom,v+1);
        }
        assert.deepEqual([left,top,right,bottom],part.bounds,part.file);
        // 只去掉全透明边及画面上方出血，保留原比例。补片先于车体绘制。
        top=Math.max(top,0);
        const tile=await sharp(bytes).extract({left:left-x,top:top-y,width:right-left,height:bottom-top}).png(png).toBuffer();
        const label=room.door?'履带通道':part===room.layers.at(-1)?'战损':'墙脚阴影';
        await add(label,part.file.replace(/\.svg$/,'.png'),tile,left,top,
            // 下穿道的暖褐车辙和上下两片断壳共用一张透明片。匹配顶灯，保留漆线与暗纹。
            room.room===5 ? [.607,.70,.775,3,14,21] : undefined);
    }
    finish();
}

async function skyLayer(n) {
    const art=surface(n);
    const {add,finish}=project(art.name,'flashswf/skybox/'+art.name,[1024,576],[0,horizon],art);
    const {data,info}=await sharp(Buffer.from(art.svg)).png(png).toBuffer({resolveWithObject:true});
    assert.deepEqual([info.width,info.height],art.size);
    await add(art.label,art.name+'.png',data,0,0);
    finish();
}

(async()=>{
    for (const room of layout.rooms) await background(room);
    for (let n=0;n<=4;n++) await skyLayer(n);
    output(path.join(__dirname,'xfl-manifest.json'),JSON.stringify(index,null,2)+'\n');
    console.log(write?'Assembled':'Verified',[...Object.keys(index.xfl),...Object.keys(index.sky)].join(', '));
})().catch(err=>{console.error(err);process.exitCode=1;});
