// #461 八层母版保持原样。第 3 层的内门用本地完整开启稿替换，不叠加旧破口。
'use strict';
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto');
const assert=require('node:assert/strict');
const ROOT=path.resolve(__dirname,'../..'), name='gk24_sector24_BG';
const dir='flashswf/backgrounds/deep-zone/'+name, write=process.argv.includes('--write');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const src=p=>fs.readFileSync(path.join(__dirname,'art',p));
const source=JSON.parse(src('manifest.json'));
function put(file,buf){
  buf=Buffer.isBuffer(buf)?buf:Buffer.from(buf);
  if(write){
    fs.mkdirSync(path.dirname(file),{recursive:true});
    if(!fs.existsSync(file)||!fs.readFileSync(file).equals(buf))fs.writeFileSync(file,buf);
  }else assert.ok(fs.existsSync(file)&&fs.readFileSync(file).equals(buf),'Drift: '+file);
}
// 只换门组。保留同层的暖色投影和后续图层里压在门脚上的残骸。
function insideDoor(text){
  const gate=source.insideGate;
  const svg=src(gate.file);
  assert.equal(hash(svg),gate.sha256,gate.file);
  const layer=text.indexOf('<g id="layer-'+gate.layer+'"');
  const anchor='id="B03b-lock24-inner"';
  const pos=text.indexOf(anchor,layer);
  const begin=text.lastIndexOf('<g ',pos);
  const next=text.indexOf('<g id="layer-',layer+1);
  assert.ok(0<=layer && layer<begin && begin<pos && pos<next && text.lastIndexOf(anchor)===pos);
  const tags=/<\/?g\b[^>]*>/g;
  tags.lastIndex=begin;
  let depth=0,tag;
  while((tag=tags.exec(text)) && tag.index<next){
    if(tag[0].endsWith('/>'))continue;
    depth+=tag[0].startsWith('</')?-1:1;
    if(depth===0)return text.slice(0,begin)+svg.toString('utf8').trim()+text.slice(tags.lastIndex);
  }
  throw Error('No complete inner gate in '+gate.layer);
}
function interiorSvg(){ return insideDoor(src('Sector24-A01.svg').toString('utf8')); }
async function main(){
  const sharp=require('sharp');
  const {profile,media,ns,layer,bitmap}=require('../lib/deep-zone-xfl.cjs');
  for(const [file,sha] of Object.entries(source.files))assert.equal(hash(src(file)),sha,file);
  const text=interiorSvg();
  assert.ok(!text.includes('B03b-lock24-inner') && text.includes('id="lock24-inside"'));
  const layout=JSON.parse(src('layout.json'));
  assert.deepEqual(layout.basis.world_size_px,[2048,680]);
  assert.equal(layout.layers_back_to_front.length,8);
  assert.equal(/<(?:image|text|use|script|foreignObject)\b|(?:xlink:)?href\s*=/i.test(text),false);
  for(const l of layout.layers_back_to_front)assert.ok(text.includes('id="layer-'+path.basename(l.svg,'.svg')+'"'));
  const png=await sharp(Buffer.from(text),{density:72}).ensureAlpha().png({compressionLevel:9}).toBuffer();
  const {bytes,w,h}=await media(png);
  assert.deepEqual([w,h,bytes[24]],[2048,680,0]);
  const files={}, id=hash(Buffer.from(name)).slice(0,8)+'-00000001';
  function emit(n,b){
    put(path.join(ROOT,dir,n),b);
    files[n]={bytes:Buffer.byteLength(b),sha256:hash(b)};
  }
  const map=name+'.png',bin='M 1 1797380000.dat';
  const xml='<DOMDocument '+ns+' width="'+w+'" height="'+h+'" frameRate="30" currentTimeline="1" xflVersion="2.2" creatorInfo="Adobe Flash Professional CS6" platform="Windows" majorVersion="12" buildNumber="481" nextSceneIdentifier="2">\n'+
    '<media><DOMBitmapItem name="'+map+'" itemID="'+id+'" sourceExternalFilepath="./LIBRARY/'+map+'" externalFileSize="'+png.length+'" allowSmoothing="false" useImportedJPEGData="false" compressionType="lossless" originalCompressionType="lossless" href="'+map+'" bitmapDataHRef="'+bin+'" frameRight="'+w*20+'" frameBottom="'+h*20+'"/></media>\n'+
    '<timelines><DOMTimeline name="场景 1"><layers>\n'+layer('脚本','','stop();\n_root.贴背景图();')+
    layer('Sector 24',bitmap(map,0,0))+'</layers></DOMTimeline></timelines></DOMDocument>\n';
  emit('LIBRARY/'+map,png);emit('bin/'+bin,bytes);emit(name+'.xfl','PROXY-CS5');
  emit('DOMDocument.xml',xml);emit('PublishSettings.xml',profile.replaceAll('CF6_A01_BG',name));
  const manifest={source:source.archiveSha256,insideGate:source.insideGate.sha256,dir,pixels:[w,h],sharp:sharp.versions.sharp,
    rsvg:sharp.versions.rsvg,vips:sharp.versions.vips,files};
  put(path.join(__dirname,'xfl-manifest.json'),JSON.stringify(manifest,null,2)+'\n');
  console.log(write?'assembled':'checked',dir,[w,h],hash(png));
}
module.exports={interiorSvg};
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1});
