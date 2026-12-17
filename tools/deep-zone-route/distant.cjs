// 每一段的工业剪影单独置于 SpeedRate 2，HK 由战斗层脚本独立投影。
'use strict';
const {P,L,R,G,times,ink,glint,rect,panel,oval,random}=require('./drawing.cjs');
function smoke(x,y,s){
 return G(x,y,times(7,k=>G(26*Math.sin(k*.7)-k*15,82-k*21,
  P('M-28 10l-9 -12 15 -18 12 4 10 -9 31 8 14 18 -19 11 -13 7 -29 -2Z','#30343c','none',0,.32-k*.03),
  'scale('+(1+k*.18)+') rotate('+(k*7)+')')),'scale('+s+')');
}
function stack(x,y,scale){
 return G(x,y,P('M-8 151L-4 0H4L9 151Z','#444045','#282a31')+R(-3,1,2,80,'#7b7065')+R(-6,0,12,3,'#313037')+
  times(3,i=>R(-4,6+9*i,8,4,'#865044'))+rect(-9,24,18,3,'#484346')+R(7,16,1,9,ink)+R(-8,16,1,9,ink)+L('M-8 16h15',ink)+
  glint(0,0,10,9,'red',.48)+R(-1.5,-1,3,1.5,'#ff9f73'),'scale('+scale+')');
}
function refinery(){
 return G(487,78,P('M0 118V29L18 18H42V9H62V15H79L88 4H102L113 16H143L159 26V118Z','#47414a','#302d33',1.4)+
  rect(10,26,142,36,'#605459','#322f37')+L('M23 24V13H38M109 14H135V7H150V26','#36323a',2)+
  rect(3,27,151,5,'#766564')+times(7,k=>G(14+19*k,36,rect(0,0,15,8,'#343239')+R(1,1,6,3,k%3===1?'#da8855':'#8d7e74')+R(3,9,4,15,'#413d44')))+
  L('M20 58H157M9 64H164M10 21V62M70 19V66M134 21V65','#38373d',3)+
  P('M20 64L47 54H83L107 60L112 56L162 53L192 69H-26Z','#36343b'));
}
function mast(x,y,s){
 return G(x,y,L('M-16 93L-2 0H2L16 93M0 0V-14M-13 70L10 52L-7 34L6 17L-2 4M13 70L-10 52L7 34L-6 17L2 4M-19 38H19M-24 56H24M-10 24H9','#30353c',1.75)+
  L('M-16 92L-29 189M29 189L16 92M-12 70L17 93H-17L13 70M-17 93L21 128M17 93L-21 128','#343840',1.8)+
  rect(-6,28,12,6,'#525861')+R(-1,-15,2,3,'#ffe1b0')+glint(0,-14,17,12,'red',.7),'scale('+s+')');
}
// 水平雾带和破损的次轮廓。灭灯的楼面优先成块，灯窗只在檐口与楼道分组出现。
const shade='#323740',hot='#eda46c';
function skyline(n){
 const rnd=random(40891+n*203);
 const colors=[[],['#4a555c','#3a444e','#797e7c','#84b6c2'],['#634f4a','#43393c','#938271','#ffb680'],
  ['#514c54','#393944','#887877','#c48057'],['#464552','#303440','#83706d','#ff9d69']][n];
 const [facade,side,light,bulb]=colors;
 return times(26,i=>{
  const x=i*72-30,y=101+Math.floor(rnd()*39),w=51+Math.floor(47*rnd()),a=5+Math.floor(rnd()*11);
  const outline=`M0 118V0H${w}L${w+a} 9V118Z`;
  let b=P(outline,facade)+P(`M${w} 0l${a} 9V118h-${a}Z`,side)+
   R(0,1,w,2,light,.52)+R(3,2,3,90,side,.6)+R(w-5,2,3,60,light,.21);
  b+=times(3,k=>G(11,9+k*13,times(Math.floor((w-14)/9),j=>R(j*9,0,5,5,rnd()>.915?bulb:side,rnd()*.37+.42))));
  if(rnd()<.6)b+=R(11,-6,w*.4,6,side)+R(17,-7,w*.4-8,1,light,.7);
  if(i%5===n)b+=L('M11 0V-19M6 -11H22M15 -8H23',side,1.3)+R(3,-1,28,1.4,side);
  return G(x,y,b,rnd()<.18?'rotate('+Math.round(rnd()*12-6)+')':'');
 });
}
function apron(x,y,s){
 return G(x,y,
  P('M-103 106V38L-38 14H51L110 35V107Z','#424d57',shade,1.5)+
  P('M-107 37L-37 10H51L113 34L113 40H-107Z','#35414e','#2d343e')+
  L('M-105 37L-36 11H50L111 34M-25 14V34M-21 14V34M43 13V33','#889193',1.4)+
  times(17,i=>R(-98+12*i,44,9,8,'#273540')+R(-97+12*i,45,6,i%3===0?5:2,i%5===3?'#dbac79':'#73858b'))+
  R(-78,55,153,50,'#26313b')+L('M-97 57H101M0 56V100','#66777a',2)+
  times(7,i=>R(-73,59+i*6,140,3,'#3b4753'))+
  R(-95,54,5,57,shade)+R(87,54,5,57,shade)+R(-55,60,28,2,'#d6a056'),
  'scale('+s+')');
}
function controlTower(x,y,s){
 return G(x,y,
  P('M-24 230L-13 32H14L25 230Z','#495461',shade)+
  P('M-2 40H12L22 224H-4Z','#30404a')+
  L('M-17 108V42M-11 25V-14M-16 -8H-3M2 0V-21M-1 -11H7M14 5V-7',shade,1.5)+
  P('M-30 0H30L22 26L11 41H-13L-25 27Z','#344450','#27323d',2)+
  P('M-33 0L-17 -6H18L33 0V5H-33Z','#52616c',shade,1.6)+
  P('M-27 7H26L20 19H-21Z','#829391',shade)+
  L('M-18 5L-14 20M-8 6L-7 19M1 4V20M10 4L9 20M19 6L15 20',shade,2)+
  L('M-34 19V24H33V19M-34 15V13H33V17M-12 46H9',shade,1.4)+
  L('M-21 9H-3M0 16H7M12 8H24','#e6b681',1.2)+
  R(-6,25,20,2,'#899293')+R(0,-22,4,2,'#ffaca0')+glint(2,-21,16,14,'red',.64),'scale('+s+')');
}

function crane(x,y,s){
 return G(x,y,L('M-24 118L-10 14H4L18 118M-7 10V-10H-2L11 13M-62 19L-6 -6L109 19',shade,2.4)+
  L('M-14 39L8 56L-18 70L13 89L-23 105M7 39L-16 55L11 72L-20 89L16 105',shade,2)+
  R(-65,12,182,3,shade)+R(-67,24,191,4,shade)+times(11,i=>G(-63+i*16,14,L('M0 10L9 0L16 10',shade,1.5)))+
  R(-65,18,29,17,'#3b383c')+P('M-9 4H15L23 17H-11Z','#67534c',shade,2)+R(3,8,10,5,hot)+
  L('M74 28V64H80V28M76 65V70Q74 76 81 73',shade,1.5)+
  L('M-65 30H-37M-62 13H-18M-7 13H76','#b79273',1)+glint(-3,-9,10,10,'red',.6)+R(-4,-10,2,2,hot),
  'scale('+s+')');
}
function manifold(x,y,s){
 return G(x,y,times(3,i=>G(i*43,0,P('M0 126V17Q8 -10 36 9L43 17V126Z','#68574f',shade,1.6)+
  R(5,15,6,53,'#a88b75')+R(26,17,15,53,'#483f41')+
  L('M0 22H43M0 50H43M1 14H42M18 6V-2H49V9',shade,1.6)))+
  L('M-25 34H145V48H199M-37 40H132V55H177',shade,4)+L('M-26 33H145M-35 39H130','#b6967b',1.3)+
  times(5,i=>G(3+i*31,29,L('M-3 0V17M2 0V17M-4 4H3',shade,1.6))),'scale('+s+')');
}
function network(){
 let s='';
 const pts=[[56,66,.71],[553,37,1.09],[893,79,.55],[1348,49,.89],[1661,26,1.3]];
 for(const [i,[x,y,k]]of pts.entries()){
  const [u,v,j]=pts[i+1]||[1960,27,.74];
  for(const a of [24,38,56]){
   const h=y+k*a,end=v+j*a,distance=u-x;
   const drop=(h+end)/2+distance*(a===24?.155:.182);
   const d=`M${x} ${h}Q${(u+x)/2} ${drop} ${u} ${end}`;
   s+=L(d,'#282d38',1.25,.82);
   if(a===56)s+=G(0,4,L(d,'#1e2531',.9,.88));
  }
 }
 return s+pts.map(p=>mast(...p)).join('')+
  times(6,i=>G(294+i*33,119,P('M-6 47V7H6V47Z','#3d3c43',shade)+R(-10,23,22,12,'#585261')+
   L('M0 -9V11M-5 -4H6M-5 0H6M-4 3H5M-6 25H10',shade,2.1)))+
  L('M235 153H583M246 146H518M240 147V178M514 145V190','#383440',4);
}
function approachRamp(){
 const comp=P('M-80 86L1780 171V234L-84 119Z','#383944',shade,2)+
  L('M-80 87L1780 172','#897976',3)+L('M-77 94L1780 180M-90 73L1780 158','#343847',3.4)+
  times(24,i=>G(-10+79*i,76+3.63*i,L('M0 1V13M4 1V14','#333440',2)+R(1,4,4,2,hot)))+
  times(7,i=>G(-44+283*i,113+16*i,P('M0 0L20 19L27 130H64L68 18L87 3Z','#333841')+
   L('M5 3L28 18H65M33 20V106','#796562',2)+L('M66 22V90','#212933',3)));
 return comp+times(9,i=>G(84+i*213,80+i*9.7,L('M0 1V-47L8 -56H32',shade,2.4)+
  P('M10 -57H39V-54H0Z',shade)+L('M21 -54H35',hot,2)+glint(29,-54,30,13,'fire',i%3===1?0:.46)));
}

function district(i){
 const key=['','apron','refinery','grid','ramp'][i];
 let s='';
 if(i===1){
  s+=smoke(1103,44,.67)+apron(315,89,.88)+apron(1221,93,1.13)+apron(1447,77,.89)+
   controlTower(108,45,.81)+controlTower(970,70,.74)+mast(1409,62,.62)+
   L('M-35 12Q31 77 89 69M119 72Q235 112 327 45M1389 89Q1255 121 1153 70',shade,1.25);
 }else if(i===2){
  s+=smoke(535,-18,.51)+smoke(614,0,.47)+smoke(1352,16,.73)+crane(125,42,.83)+crane(1060,49,.73)+
   stack(581,31,.84)+stack(607,45,.68)+stack(537,24,1)+refinery()+
   stack(38,64,.75)+stack(58,72,.69)+manifold(257,86,.94)+manifold(673,86,1.27)+
   G(749,-17,stack(603,42,.82)+stack(598,72,.64)+refinery())+manifold(1387,96,.76)+
   mast(377,58,.62)+L('M373 77Q449 120 537 58M381 89Q450 136 537 66',shade,1.4);
 }else if(i===3){
  s+=smoke(830,26,.88)+apron(766,108,.75)+network();
 }else{
  s+=smoke(620,49,.58)+mast(642,65,.61)+mast(1169,52,.66)+approachRamp();
 }
 return panel('second-row',skyline(i),.94)+panel(key,s)+
  glint(i===1?187:588,105,866,132,i===1?'ice':'fog',i===1?.12:.19)+
  glint(1466,124,578,100,i===2?'fire':'fog',.16);
}
module.exports={district};
