// 单独交付可拆的矢量稿和未来引擎的分辨率试烘。运行时不依赖此工具。
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {routeSvg,tones}=require('./approach.cjs');
const {surface,cut}=require('./depth.cjs');
const {station}=require('./field-radio.cjs');
const {interiorSvg}=require('../deep-zone-sector24/build.cjs');
const {liftParts}=require('../deep-zone-sector24/build-lift.cjs');
const layout=require('./layout.json'),sector=require('../deep-zone-sector24/art/layout.json');
const last=path.resolve(__dirname,'../deep-zone-s06/art');
const plan=require('../deep-zone-s06/art/plans/Layers.json');
const flight=require('../deep-zone-s06/art/plans/Flight.json');
const {supplement}=require('../deep-zone-s06/art/manifest.json');
const digest=s=>crypto.createHash('sha256').update(s).digest('hex');
const read=(dir,file)=>fs.readFileSync(path.join(dir,file),'utf8');
const hashColor=([r,g,b,a,c,d])=>[r,g,b].map((m,i)=>'<feFunc'+'RGB'[i]+
 ' type="linear" slope="'+m+'" intercept="'+([a,c,d][i]/255)+'"/>').join('');

// 外层使用世界坐标。内层保持作者原有 viewBox，让偏心注册点和负坐标在放大后不动。
function place(id,source,x,y,tone){
 const svg=source.slice(source.indexOf('<svg')).trim();
 assert.ok(svg.startsWith('<svg') && svg.endsWith('</svg>'),id);
 const scoped=svg.replace(/(\bid=["']|(?:xlink:)?href=["']#|url\(#)([^"')\s]+)/g,'$1'+id+'-$2')
     .replace('<svg ','<svg x="'+x+'" y="'+y+'" ');
 const lookup=tone?'<defs><filter id="tone-'+id+'" color-interpolation-filters="sRGB" x="0" y="0" width="100%" height="100%">'+
   '<feComponentTransfer>'+hashColor(tone)+'</feComponentTransfer></filter></defs>':'';
 return lookup+'<g id="'+id+'"'+(tone?' filter="url(#tone-'+id+')"':'')+'>'+scoped+'</g>';
}
function sheet(width,height,layers){
 return '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="'+width+
  '" height="'+height+'" viewBox="0 0 '+width+' '+height+'">\n'+layers.join('\n')+'\n</svg>\n';
}
function collect(){
 const files=new Map(),parts=[],masters=[],base=[];
 function add(group,name,src,meta={}){
  assert(!files.has(name),name);
  const x=src.toString();
  assert(!/<(?:[\w.-]+:)?(?:image|feImage|foreignObject|text|script)\b|data:|@import\b/i.test(x),'Non-vector source: '+name);
  files.set(name,x);
  group.push({file:name,...meta,sha256:digest(x)});
  return x;
 }
 for(const room of layout.rooms){
  const number=room.room,dir='layers/0'+number+'/',size=room.world||layout.world;
  const decor=add(parts,dir+'approach.svg',routeSvg(number),{xy:[-64,0]});
  const layers=[place('approach',decor,-64,0)];
  base.push({room:number,xy:[layout.plate.left,layout.plate.top],argb:room.baseArgb,tint:tones[number],cropTop:cut[number]});
  for(const layer of room.layers){
   const tone=number===5?[.607,.70,.775,3,14,21]:null;
   const page=add(parts,dir+layer.file,read(path.join(__dirname,'art'),layer.file),{xy:layer.position,tint:tone});
   assert.equal(digest(page),layer.sha256,layer.file);
   layers.push(place(path.parse(layer.file).name,page,...layer.position,tone));
  }
  add(masters,'rooms/0'+number+'.svg',sheet(...size,layers),{size,originalPlateOmitted:true});
 }
 // 天际线用独立画布和移动率。共享城市只出一份，不能把视差烘死在房间稿上。
 for(let i=0;i<=4;i++){
  const {name,size,rate,svg}=surface(i);
  add(masters,'sky/'+name+'.svg',svg,{size,rate,xy:[0,0],rooms:i===0?[1,2,3,4]:[i]});
 }
 add(masters,'rooms/06.svg',interiorSvg(),{size:sector.basis.world_size_px});
 for(const [name,source,x,y]of liftParts())add(masters,'lift/'+name+'.svg',source,{xy:[x,y],displayScale:.5});
 const world=[];
 for(const [i,row] of plan.order_back_to_front.entries()){
  const f=path.basename(row.file),src=add(parts,'layers/07/'+f,read(last,row.file),{xy:row.top_left_xy_if_using_full_export});
  if(i>=4){
   world.push(place('scene-'+i,src,0,0));
  }else if(i===2){
   add(masters,'sky/03a-HK-Aerial.svg',read(last,'parts/03a-HK-Aerial.svg'),{pivot:flight.symbol_origin_on_152x84});
  }else if(row.file===supplement.host){
   const wreck=add(parts,'layers/07/05b-hk-line.svg',read(last,supplement.placement),{xy:row.top_left_xy_if_using_full_export});
   const size=row.native_viewbox_xywh.slice(2);
   add(masters,'sky/'+f,sheet(...size,[place('city',src,0,0),place('bridge',wreck,0,0,[.74,.70,.71,25,23,25])]),
      {size,xy:row.top_left_xy_if_using_full_export});
  }else add(masters,'sky/'+f,src,{xy:row.top_left_xy_if_using_full_export});
 }
 add(masters,'rooms/07.svg',sheet(...plan.stage_ref,world),{size:plan.stage_ref});
 return {files,manifest:{version:1,base,station,horizon:plan.Horizon,flight,masters,parts}};
}
async function exportVectors(dest,scale){
 assert.ok(!scale || Number.isInteger(scale)&&scale>=1&&scale<=4);
 const sharp=scale?require('sharp'):null;
 const {files,manifest}=collect();
 if(dest){
  assert(!fs.existsSync(dest),'Choose a new output directory');
  for(const [file,svg]of files){
   const f=path.join(dest,file);
   fs.mkdirSync(path.dirname(f),{recursive:true});
   fs.writeFileSync(f,svg,{flag:'wx'});
  }
  if(scale){
   for(const {file}of manifest.masters){
    const name='bake-'+scale+'x/'+file.replace(/\.svg$/,'.png');
    const f=path.join(dest,name);
    fs.mkdirSync(path.dirname(f),{recursive:true});
    // 从矢量曲线和色阶重新采样，不放大 CS6 的 1x 贴图。
    const {width,height}=await sharp(Buffer.from(files.get(file)),{density:72*scale}).png().toFile(f);
    console.log(file,width+'x'+height);
   }
  }
  fs.writeFileSync(path.join(dest,'layout.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
 }
 console.log(files.size+' SVGs, '+manifest.masters.length+' independent surfaces, '+manifest.base.length+' legacy plates excluded');
}
if(require.main===module){
 const argv=process.argv.slice(2),dest=argv.find(s=>s.startsWith('--out='))?.slice(6);
 const scale=argv.find(s=>s.startsWith('--scale='))?.slice(8);
 if(argv.some(x=>!/^--(?:out=.+|scale=[1-4])$/.test(x))||scale&&!dest)
  throw new Error('Usage: node export-vectors.cjs [--out=<new directory> [--scale=1..4]]');
 exportVectors(dest,Number(scale)||0).catch(e=>{console.error(e);process.exitCode=1});
}
module.exports={collect};
