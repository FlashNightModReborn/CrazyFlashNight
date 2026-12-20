// 深入禁区专用。绘制会烘入底图的空气、地标和下穿段，不在运行时创建对象。
'use strict';
const {equipment,lettering}=require('./field-radio.cjs');
const {coolant}=require('./coolant.cjs');
const {ink,dark,edge,times,P,L,R,G,rect,glint,bolt,lamp,hatch,mark,defs,cable,panel}=require('./drawing.cjs');
const {street}=require('./street.cjs');
const height=[0,323,365,339,361,940];
// 仅调节原黑白底片的色彩。A03 原画保留独立色彩与遮挡。
const tones=[null,[.76,.80,.86,11,15,21],[.86,.79,.72,20,16,17],
 [.76,.74,.72,23,20,24],[.69,.70,.73,17,22,27],[.62,.70,.77,8,15,18]];
function yard(i){
 const c=[null,'#7891a9','#b46e49','#79747b','#425269'][i];
 const fade='<defs><linearGradient id="air" x2="0" y2="1"><stop stop-color="'+c+'" stop-opacity=".13"/><stop offset="1" stop-color="'+c+'" stop-opacity="0"/></linearGradient></defs>';
 let z=fade+R(-64,0,1888,204,'url(#air)')+glint(805,121,1460,155,i===1?'ice':i===4?'soot':'fog',i===1?.12:i===4?.22:.21);
 z+=street(i);
 if(i===4){
  z+=panel('underpass-sign',G(1366,-1,P('M-140 0H462V59H0L-56 42Z','url(#girder)',ink,3)+
    P('M122 53H230L201 87V201H148V87Z','url(#post)',ink,3)+L('M148 84h53M153 97v82M160 92h31v91',edge,2)+
    P('M147 182H202L217 209V231H135V209Z','#35414b',ink,3)+
    hatch(142,205,66)+R(135,220,83,9,'#202b34')+bolt(155,194)+bolt(195,194)+glint(181,233,110,13,'soot',.65)+
    times(7,k=>G(k*84-85,3,rect(0,0,81,38,'#293238')+L('M3 33L40 3L76 33','#50585a',4)+bolt(6,7)+bolt(74,7)))+
    R(-3,46,400,10,ink)+hatch(97,46,131)+lamp(12,50,48,false)+lamp(287,50,48,false)+
    rect(87,3,147,40,'#222c32')+mark(102,10,1.03,'#d4bd90')+cable('M-20 47Q70 112 130 64M-16 48Q78 130 147 61M219 63Q339 155 424 41')+
    glint(213,105,212,196,'soot',.25)+glint(51,77,73,73,'fire',.14)));
 }
 // 路肩的薄雾压低远景对比，标牌和残骸仍在天际线前方。
 z+=glint(114,164,495,116,'fog',i===4?.12:.14)+glint(1511,163,430,104,i<3?'fire':'fog',.15);
 return z;
}
function pier(x){
 return G(x,0,P('M-69 66H69V82L42 98V185L56 210V229H-55V211L-42 188V99L-69 82Z','#151f26',ink,2)+
  P('M-60 68H59V79L35 94V190L49 211V220H-47V211L-35 188V94L-60 79Z','url(#beam)',edge,1.3)+
  P('M-23 88H23V186L33 204H-33L-23 186Z','#1c2930',ink,2)+R(-17,94,34,94,'#2d3a40')+
  times(8,k=>G(0,100+k*10,L('M-12 1h24','#576168',1.5)+L('M-12 0h24','#162328',3)))+
  hatch(-40,197,81)+bolt(-30,107)+bolt(30,107)+bolt(-30,184)+bolt(30,184)+lamp(-19,90,38,true)+
  L('M-47 211h94M-31 99v89','#778083',1)+R(-51,219,101,7,'#202729'));
}
function lintel(x,i){
 return G(x,0,R(0,1,267,47,'url(#girder)')+rect(5,5,255,33,'#19242c')+
  times(4,k=>G(7+62*k,5,P('M1 1H61V32H1Z','#233137')+L(k%2?'M3 32L51 2':'M8 2L57 32','#526169',6)+bolt(6,6)+bolt(54,26)))+
  rect(0,39,267,6,'#485159')+rect(0,46,267,31,'url(#girder)')+
  R(3,50,263,3,'#657074')+L('M18 60h63l6 6h84l6 -6h72','#18242b',4)+
  times(6,k=>bolt(9+k*49,69))+lamp(94,64,79,i%3!==0,i!==1)+R(0,76,267,8,'#101b21'));
}
function vent(x,y){
 return G(x,y,rect(0,0,153,89,'#203038')+rect(5,6,143,77,'#13242a')+
  times(8,j=>R(9,10+j*9,135,4,'#304149')+R(9,10+j*9,135,1,'#647277'))+
  R(18,6,3,77,ink)+R(129,6,3,77,ink)+bolt(5,4)+bolt(147,83));
}
function underpass(){
 let z=R(-64,0,1888,230,'url(#wall)')+R(-64,80,1888,9,ink);
 for(let k=0;k<12;k++){
  const x=-42+162*k;
  z+=G(x,0,rect(0,86,162,134,'url(#wall)')+vent(5,99)+hatch(7,195,146,'#867453')+
   L('M6 96h150M6 209h150','#52646b')+lamp(53,94,56,k%3===0,k%4!==2));
 }
 z+=R(-64,211,1888,15,'url(#sill)')+R(-64,222,1888,7,ink);
 for(let j=0;j<8;j++)z+=lintel(-54+267*j,j);
 z+=cable('M-62 60Q82 164 208 77M498 73Q594 126 731 71M513 76Q571 159 711 80M853 74Q935 177 1121 73M1055 80Q1212 159 1381 72M1418 70Q1482 121 1518 67',2);
 const piers=[70,560,1158,1570];
 const brush={G,P,L,R,times,glint,bolt,lamp};
 for(const x of piers)z+=pier(x);
 z+=lettering(brush);
 z+=L('M-65 12H1824M-65 25H1824','#131f25',9)+L('M-65 11H1824M-65 24H1824','#3e4d52',5)+
  times(15,i=>G(-21+136*i,0,rect(0,-4,13,38,'#26343c')+bolt(6,8)+bolt(6,25)));
 // 只有右侧通道保留原片的罐车断面，左侧风墙连续。
 const gaps='M-65 -1H1830V245H-65Z M1282 245L1286 137L1309 111L1326 108L1344 89L1362 84L1411 81L1430 95L1435 140L1515 156L1580 181V245Z';
 z='<defs><clipPath id="docks"><path clip-rule="evenodd" d="'+gaps+'"/></clipPath></defs><g clip-path="url(#docks)">'+z+'</g>';
 // 引导线藏在车辙之下，让低机位仍然能读到通道的方向。
 z+=G(582,435,L('M-320 -39H104M-289 31H91M410 -39H920M438 31H900','#9da398',3,.12)+
  '<g opacity=".20">'+mark(117,-29,2.93,'#bdc6b1')+'</g>','skewX(-22) scale(1 .48)')+
  times(4,k=>glint(piers[k],244,102,25,'soot',.55))+
  L('M9 570H712M754 567H1230M-61 580H688M750 577H1236','#9ca396',2,.13);
 // 路肩落阴及底部检修沟。第五间可看到 y=900，低镜头也不能透出未绘制区域。
 z+=glint(890,233,580,53,'soot',.53)+glint(712,206,389,136,'ice',.10)+glint(57,184,231,145,'fire',.12)+glint(1110,236,166,20,'soot',.6)+
   glint(547,337,564,66,'ice',.055)+R(-64,683,1888,260,'#151f27')+R(-64,682,1888,6,'#39454c')+
   times(10,i=>G(-59+197*i,686,rect(0,0,196,37,'url(#sill)')+hatch(4,6,61)+hatch(130,6,62)+lamp(77,12,36,i%2===0,i%3!==0)+
   R(0,26,197,5,'#111920')+rect(2,34,192,168,'#1b262e')+vent(21,58)+R(0,210,197,4,'#3d4a4f')))+R(-64,716,1888,5,'#0e171e');
 return z+coolant(brush)+equipment(brush);
}
function routeSvg(i){
 return '<svg xmlns="http://www.w3.org/2000/svg" width="1888" height="'+height[i]+'" viewBox="-64 0 1888 '+height[i]+'" stroke-linejoin="round"><defs>'+defs+'</defs>'+(i===5?underpass():yard(i))+'</svg>';
}
async function atmosphere(i){
 const sharp=require('sharp');
 return sharp(Buffer.from(routeSvg(i))).png({compressionLevel:9}).toBuffer();
}
module.exports={atmosphere,routeSvg,tones};
