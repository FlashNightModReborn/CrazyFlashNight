// B03b 离线美术 → CS6 XFL。SWF 只由 compile_test.ps1 发布。
'use strict';
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto');
const assert=require('node:assert/strict');
const {profile,media,ns,layer,bitmap}=require('../lib/deep-zone-xfl.cjs');
const sharp=require('sharp');
const ROOT=path.resolve(__dirname,'../..'), art=path.join(__dirname,'art');
const write=process.argv.includes('--write');
const read=(p)=>fs.readFileSync(path.join(art,p));
const json=(p)=>JSON.parse(read(p));
const hash=(b)=>crypto.createHash('sha256').update(b).digest('hex');
const source=json('manifest.json'), plan=json('plans/Layers.json'), flight=json('plans/Flight.json');
const [W,H]=plan.stage_ref, order=plan.order_back_to_front;
const manifest={art:source.archiveSha256,world:[W,H],horizon:plan.Horizon,sharp:sharp.versions.sharp,
 vips:sharp.versions.vips,rsvg:sharp.versions.rsvg,xfl:{}};
function emit(file,data) {
 if(!Buffer.isBuffer(data))data=Buffer.from(data);
 if(write) {
  fs.mkdirSync(path.dirname(file),{recursive:true});
  if(!fs.existsSync(file)||!data.equals(fs.readFileSync(file)))fs.writeFileSync(file,data);
 }else assert.ok(fs.existsSync(file)&&data.equals(fs.readFileSync(file)),'XFL drift '+file);
}
const timeline=layers=>'<timeline><DOMTimeline name="body"><layers>\n'+layers+'</layers></DOMTimeline></timeline>';
const numeric=x=>+x.toFixed(8);
async function project(name,png,kind,depth=0){
 const world=kind==='world',moving=kind==='flight';
 const dir='flashswf/'+(world?'backgrounds/':'skybox/')+name;
 const dst=path.join(ROOT,dir),files={};
 function output(file,content){
  emit(path.join(dst,file),content);
  files[file]={bytes:Buffer.byteLength(content),sha256:hash(content)};
 }
 const asset=name+'.png', bin='M 1 1797200000.dat',id=hash(Buffer.from(name)).slice(0,8);
 const {bytes,w,h}=await media(png);
 const pivot=world?0:-plan.Horizon;
 let as='stop();', layers='', symbols='';
 if(world)as+='\n_root.贴背景图();';
 if(moving){
  const pivotA=flight.symbol_origin_on_152x84;
  output('LIBRARY/flyer.xml','<DOMSymbolItem '+ns+' name="flyer" itemID="'+id+'-00000002" symbolType="movie clip">'+
   timeline(layer('机体',bitmap(asset,-pivotA[0],-pivotA[1])))+'</DOMSymbolItem>\n');
  symbols='<symbols><Include href="flyer.xml" itemIcon="1" loadImmediate="false" itemID="'+id+'-00000002"/></symbols>';
  const [right,left]=flight.runway,span=right-left;
  as+='\n// 后景只负责本层内的飞行。摄像机视差由天空盒统一处理。\nthis.onEnterFrame=function():Void {\n    if(_root.暂停 || !_root.启用后景)return;\n';
  flight.instances.forEach(({x,local_y:y,r,s,opacity,loop_frames_at_30fps:frames},index)=>{
   const cos=numeric(s*Math.cos(r*Math.PI/180)),sin=numeric(s*Math.sin(r*Math.PI/180));
   const n='f'+index;
   layers=layer(n,'<DOMSymbolInstance libraryItemName="flyer" name="'+n+'"><matrix><Matrix a="'+cos+'" b="'+sin+'" c="'+(-sin)+'" d="'+cos+'" tx="'+x+'" ty="'+y+'"/></matrix><color><Color alphaMultiplier="'+opacity+'"/></color></DOMSymbolInstance>')+layers;
   // 按帧相位取绝对位置，避免 _x 累加的 twip 量化漂移。
   as+='    this.'+n+'._x='+right+'-(('+numeric(right-x)+'+this.phase*'+span+'/'+frames+')%'+span+');\n';
  });
  as='stop();\nthis.phase=1;'+as.slice(7)+'    this.phase++;\n};';
 }else layers=layer(kind,bitmap(asset,0,pivot));
 // HorizontalScroller 为底栏预留 64 px。低镜头下由最远天空层垫色，保持跑道和贴图尺寸。
 if(kind==='light'){
  const top=(H-plan.Horizon-1)*20,bottom=top+65*20;
  const rect='!0 '+top+'|'+w*20+' '+top+'|'+w*20+' '+bottom+'|0 '+bottom+'|0 '+top;
  layers+=layer('底栏底色','<DOMShape><fills><FillStyle index="1"><SolidColor color="#14181E"/></FillStyle></fills>'+
   '<strokes/><edges><Edge fillStyle1="1" edges="'+rect+'"/></edges></DOMShape>');
 }
 const root='<DOMDocument '+ns+' width="'+(world?W:1024)+'" height="'+(world?H:576)+'" frameRate="30" currentTimeline="1" xflVersion="2.2" creatorInfo="Adobe Flash Professional CS6" platform="Windows" majorVersion="12" buildNumber="481" nextSceneIdentifier="2">\n'+
  '<media><DOMBitmapItem name="'+asset+'" itemID="'+id+'-00000001" sourceExternalFilepath="./LIBRARY/'+asset+'" externalFileSize="'+png.length+'" allowSmoothing="'+(moving?'true':'false')+'" useImportedJPEGData="false" compressionType="lossless" originalCompressionType="lossless" href="'+asset+'" bitmapDataHRef="'+bin+'" frameRight="'+w*20+'" frameBottom="'+h*20+'"/></media>\n'+symbols+
  '<timelines><DOMTimeline name="场景 1"><layers>\n'+layer('脚本','',as)+layers+'</layers></DOMTimeline></timelines></DOMDocument>\n';
 output('LIBRARY/'+asset,png);output('bin/'+bin,bytes);output(name+'.xfl','PROXY-CS5');
 output('DOMDocument.xml',root);output('PublishSettings.xml',profile.replaceAll('CF6_A01_BG',name));
 manifest.xfl[name]={dir,pixels:[w,h],depth,files};
}
// HK 与远处的承台共用城市视差，不能再烘进静止的战斗地面。近处的高架和护栏自然遮住它们。
async function cityWithWrecks(city) {
 const placement=read(source.supplement.placement);
 const distant=await sharp(placement).ensureAlpha()
  .linear([.74,.70,.71,1],[25,23,25,0]).png().toBuffer({resolveWithObject:true});
 const {width,height}=await sharp(city).metadata();
 assert.deepEqual([distant.info.width,distant.info.height],[width,height]);
 return sharp(city).composite([{input:distant.data,left:0,top:0}]).png({compressionLevel:9}).toBuffer();
}
async function render(){
 for(const [name,sha] of Object.entries(source.files))assert.equal(hash(read(name)),sha,name);
 assert.deepEqual([W,H,plan.world_canvas[0]-W,order.length],[2688,680,128,16]);
 const sky=order.slice(0,4),world=order.slice(4), names=['light','oxide','flight','city'];
 assert.equal(sky[3].file,source.supplement.host);
 const raster=(p)=>sharp(read(p),{density:72}).ensureAlpha().png({compressionLevel:9}).toBuffer();
 for(let i=0;i<4;i++){
  const p=sky[i],part=i===2?'parts/03a-HK-Aerial.svg':p.file;
  assert.equal(32-p.SpeedRate,p.depth);
  const image=await raster(part);
  await project('gk24_6_'+names[i],part===source.supplement.host?await cityWithWrecks(image):image,names[i],p.depth);
 }
 const layers=[];
 for(const p of world){
  assert.deepEqual(p.native_viewbox_xywh,[0,0,...plan.world_canvas]);
  const input=await sharp(read(p.file)).extract({left:0,top:0,width:W,height:H}).ensureAlpha().png().toBuffer();
  layers.push({input,left:0,top:0});
 }
 const png=await sharp({create:{width:W,height:H,channels:4,background:'#00000000'}})
  .composite(layers).png({compressionLevel:9}).toBuffer();
 await project('gk24_6_BG',png,'world');
 emit(path.join(__dirname,'xfl-manifest.json'),JSON.stringify(manifest,null,2)+'\n');
 console.log(write?'assembled':'checked',Object.keys(manifest.xfl),[W,H]);
}
render().catch(e=>{console.error(e);process.exitCode=1});
