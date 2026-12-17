// 吊具只包含机械件和蒸汽。乘员由 WaveSpawner 按第二波的真实条目提供。
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..'), name='禁区升降梯',dir='flashswf/movies/'+name;
const write=process.argv.includes('--write');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const files={};
function put(file,b){
 if(!Buffer.isBuffer(b))b=Buffer.from(b);
 if(write){
  fs.mkdirSync(path.dirname(file),{recursive:true});
  if(!fs.existsSync(file)||!fs.readFileSync(file).equals(b))fs.writeFileSync(file,b);
 }else assert.ok(fs.existsSync(file)&&fs.readFileSync(file).equals(b),'Drift: '+file);
}
function output(rel,b){
 files[rel]=hash(b);
 put(path.join(root,dir,rel),b);
}
const ink='#10191e',seam='#52626a',steel='#344047',amber='#efb354',mint='#7ddee5';
const P=(d,f=steel,s=ink,w=1)=>'<path d="'+d+'" fill="'+f+'" stroke="'+s+'" stroke-width="'+w+'"/>';
const R=(x,y,w,h,c,a=1)=>'<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" fill="'+c+'" opacity="'+a+'"/>';
const L=(d,c=ink,w=1)=>P(d,'none',c,w);
const G=(x,y,s,t='')=>'<g transform="translate('+x+' '+y+') '+t+'">'+s+'</g>';
const repeat=(n,f)=>Array.from({length:n},(_,i)=>f(i)).join('');
const C=(x,y,r,f,s=ink)=>'<circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="'+f+'" stroke="'+s+'"/>';
const bolt=(x,y)=>C(x,y,1.6,'#46535a')+L('M'+(x-.8)+' '+(y-.6)+'h1.5','#a5aaa7',.7);
const stripe=(x,y,n)=>G(x,y,repeat(n,k=>P('M'+(k*10)+' 0h5l4 5h-5Z','#d2ac60','none')));
const grad=(id,a,b)=>'<linearGradient id="'+id+'" x2="0" y2="1"><stop stop-color="'+a+'"/><stop offset="1" stop-color="'+b+'"/></linearGradient>';
const glow=(id,c)=>'<radialGradient id="'+id+'"><stop stop-color="'+c+'"/><stop offset="1" stop-color="'+c+'" stop-opacity="0"/></radialGradient>';
const defs=grad('bay','#0c161d','#21444c')+grad('steel','#52636b','#242f38')+grad('edge','#9fa59d','#45535a')+
 glow('cold','#61ebff')+glow('hot','#ff9029')+glow('mist','#d1faff');
function svg(w,h,content){
 return Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="'+w*2+'" height="'+h*2+
  '" viewBox="0 0 '+w+' '+h+'" stroke-linejoin="round"><defs>'+defs+'</defs>'+content+'</svg>');
}
function floor(n){
 return P('M0 0h6v2H2v1.5h4v2H2V9H0Z'+(n===1?'M8 0h4v9h-2V2H8Z':'M8 0h7v5H10v2h5v2H8V3h5V2H8Z'),'#a6b6ae','none');
}
function bay(){
 let s=R(0,0,202,215,ink)+R(2,1,198,212,'url(#bay)');
 for(const x of [54,149]){
  s+=G(x,0,repeat(11,i=>G(0,i*20,L('M-41 18H40','#394a51',3)+L('M-41 20H40',ink,2)+
   L('M-43 19L-20 0M43 19L20 0','#223340',3)))+
   repeat(5,k=>G(-26+13*k,0,R(-3,0,6,212,'#0e191f')+R(-1,0,1.5,212,'#46575d')))+
   repeat(2,k=>G(k?32:-32,0,R(-5,0,10,211,'#1c2a32')+R(-2,0,4,211,'#50626b')+
    R(-.75,0,1.5,211,'#9daba6')+repeat(5,j=>G(0,13+j*42,R(-4,0,8,6,'#364850')+bolt(0,3)))))+
   R(-45,117,90,98,'url(#cold)',.16));
 }
 for(const x of [1,91,186]){
  s+=G(x,0,R(0,0,x===91?20:15,212,'#16232c')+
    R(1,0,2,212,seam)+R(4,0,8,212,steel)+R(6,0,2,212,'#1e333c')+
    repeat(4,k=>G(0,2+53*k,R(3,0,9,41,ink)+R(6,2,3,36,mint,.73)+
      R(-5,-6,24,57,'url(#cold)',.27)+bolt(7,46))));
 }
 for(const y of [83,211]){
  s+=G(0,y,R(0,-3,202,6,ink)+stripe(4,-2,19));
 }
 for(const y of [12,151]){
  s+=G(89,y,P('M1 1H21V20H1Z','#243640',ink,1.6)+L('M2 2h18',seam)+G(4,6,floor(y===12?2:1)));
 }
 return svg(202,215,s);
}
function rack(){
 const rail=G(0,0,P('M1 7H12L15 18V133L10 144H2Z','url(#steel)',ink,1.6)+
  R(4,16,6,117,ink)+R(6,18,2,110,'#99b4b7')+R(7,20,1,104,'#e9f1dc')+
  repeat(3,j=>G(0,8+j*59,R(1,0,12,9,steel)+bolt(4,4)+bolt(10,4)))+stripe(1,137,1));
 const s=P('M12 3H64L73 13V143H4V12Z','#102129',ink,1.6)+
  R(13,8,50,129,'#152c35')+R(15,9,46,127,'#0a131b')+
  R(17,16,2,103,'#325961')+R(57,16,2,103,'#325961')+
  R(20,9,36,125,'url(#cold)',.10)+R(3,110,70,42,'url(#cold)',.32)+rail+G(76,0,rail,'scale(-1 1)')+
  P('M2 13L11 2H65L74 12V17H50L46 13H25L21 17H2Z','url(#steel)',ink,1.5)+
  R(16,5,44,6,ink)+stripe(18,5,4)+bolt(9,11)+bolt(67,11)+
  R(19,12,37,1.6,'#adf7fb')+R(6,5,61,33,'url(#cold)',.20)+
  P('M5 139H71V148H5Z','url(#steel)')+R(17,142,42,2,mint);
 return svg(76,160,G(0,0,s)+P('M2 133L12 137V153H64V137L74 133V158H2Z','url(#steel)')+
  R(7,152,62,3,ink)+R(17,152,42,2,mint));
}
function jaw(){
 return svg(27,39,P('M2 2H12L15 9V28L10 36H1Z','url(#steel)',ink,1.4)+
  P('M4 9L9 6H22L26 11V23L22 27H10L5 23Z','url(#steel)',ink,1.5)+L('M9 8H21L24 11',seam)+
  R(18,11,6,11,ink)+R(18,13,4,6,'#51555a')+C(10,16,5.5,'#35464c')+C(10,16,3,'#7a8280')+
  L('M8 16h4','#303940',1.5)+R(4,28,6,3,amber));
}
function deck(){
 return svg(84,21,P('M1 6L10 1H74L83 6V15L78 19H6L1 15Z','url(#steel)',ink,1.6)+
  L('M3 6H81','#9db2ae',1.2)+R(7,8,70,7,ink)+stripe(9,9,2)+stripe(55,9,2)+
  R(29,9,26,5,'#24424a')+R(32,10,20,2,mint)+R(24,4,36,15,'url(#cold)',.26)+
  bolt(4,11)+bolt(80,11));
}
const lights=svg(74,30,R(0,0,26,30,'url(#hot)',.8)+R(8,13,10,3,'#ffdf80')+
 R(48,0,26,30,'url(#hot)',.8)+R(56,13,10,3,'#ffdf80'));
const contacts=svg(138,71,R(1,32,136,28,'url(#cold)',.65)+R(9,38,120,11,'url(#mist)',.51)+
 repeat(9,k=>G(8+(k*71)%96,11+(k*11)%15,R(0,0,32+k,19+2*(k%5),'url(#mist)',.58)))+
 R(14,49,110,20,'url(#cold)',.25));
const vapor=svg(126,47,repeat(9,k=>G(1+(k*59)%86,5+(k*11)%13,R(0,0,35+k,18+2*(k%4),'url(#mist)',.41))));
const object=(ref,id,x=0,y=0,a=1,d=a)=>'<DOMSymbolInstance libraryItemName="'+ref+'" name="'+id+
 '"><matrix><Matrix a="'+a+'" d="'+d+'" tx="'+x+'" ty="'+y+'"/></matrix></DOMSymbolInstance>';
function liftParts(){
 return [['Shaft',bay(),0,0],['Rack',rack(),-38,-157],
   ['Grip',jaw(),-1,-16],['Board',deck(),-42,-4],['Warning',lights,-37,-15],['Steam',vapor,-63,-23],['Contact',contacts,-69,-47]];
}
async function main(){
 const sharp=require('sharp');
 const {profile,media,ns,layer,bitmap}=require('../lib/deep-zone-xfl.cjs');
 const id=i=>'7cf70106-'+i.toString(16).padStart(8,'0');
 let symbols='',items='',counter=0;
 function symbol(key,layers){
  const ref=id(++counter);
  output('LIBRARY/'+key+'.xml','<DOMSymbolItem '+ns+' name="'+key+'" itemID="'+ref+'" symbolType="movie clip">'+
   '<timeline><DOMTimeline name="'+key+'"><layers>'+layers+'</layers></DOMTimeline></timeline></DOMSymbolItem>\n');
  symbols+='<Include href="'+key+'.xml" itemIcon="1" loadImmediate="false" itemID="'+ref+'"/>';
 }
 for(const [key,src,x,y] of liftParts()){
  // 5/6、13/14 曾是乘员与假眼灯，保留后续机械件在 CS6 库中的原编号。
  if(key==='Grip'||key==='Steam')counter+=2;
  const png=await sharp(src).png({compressionLevel:9}).toBuffer();
  const {bytes,w,h}=await media(png);
  const asset=key+'.png',bin='M '+(++counter)+' 1797435000.dat';
  output('LIBRARY/'+asset,png);output('bin/'+bin,bytes);
  items+='<DOMBitmapItem name="'+asset+'" itemID="'+id(counter)+'" sourceExternalFilepath="./LIBRARY/'+asset+
   '" externalFileSize="'+png.length+'" allowSmoothing="true" useImportedJPEGData="false" compressionType="lossless" originalCompressionType="lossless" href="'+
   asset+'" bitmapDataHRef="'+bin+'" frameRight="'+w*20+'" frameBottom="'+h*20+'"/>';
  symbol(key,layer(key,bitmap(asset,x,y).replace('<Matrix ','<Matrix a="0.5" d="0.5" ')));
 }
 const unit=layer('落地',object('Contact','mist'))+layer('泄压',object('Steam','steam',0,-7))+
   layer('联锁',object('Warning','warning',0,-150))+layer('踏板',object('Board','board'))+
   layer('右钳',object('Grip','rightGrip',37,-107,-1,1))+layer('左钳',object('Grip','leftGrip',-37,-107))+
   layer('导轨',object('Rack','rack'));
 symbol('Car',unit);
 const layers=layer('调度','','stop();\n#include "Lift.as"')+layer('右笼',object('Car','rightCar',578,36))+
  layer('左笼',object('Car','leftCar',483,36))+layer('井道',object('Shaft','rail',429,52));
 output('DOMDocument.xml','<DOMDocument '+ns+' width="1024" height="576" frameRate="30" currentTimeline="1" xflVersion="2.2" creatorInfo="Adobe Flash Professional CS6" platform="Windows" majorVersion="12" buildNumber="481" nextSceneIdentifier="2">\n'+
  '<media>'+items+'</media><symbols>'+symbols+'</symbols>\n<timelines><DOMTimeline name="场景 1"><layers>\n'+
  layers+'</layers></DOMTimeline></timelines></DOMDocument>\n');
 output(name+'.xfl','PROXY-CS5');
 output('PublishSettings.xml',profile.replaceAll('CF6_A01_BG',name));
 put(path.join(__dirname,'lift-manifest.json'),JSON.stringify({dir,files},null,2)+'\n');
 console.log((write?'Built':'Verified')+' lift, '+Object.keys(files).length+' XFL files, live passengers');
}
module.exports={liftParts};
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
