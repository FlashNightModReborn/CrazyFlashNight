// 只在烘焙时接合原版路面。保持地面和脚点的世界坐标。
'use strict';
const {P,L,R,G,panel,times,oval,glint,random,wash,hatch,bolt,lamp,cable,ink,rect}=require('./drawing.cjs');
const cut=[0,266,298,308,302,0];


const {wayside}=require('./wayside.cjs');
const {canister}=require('./canister.cjs');
const railInk='#20232a';
const concrete=['#645e59','#534f4c','#746b61','#5a5b5b','#49505a'];
const stone=['#30333a','#3a393a','#484749','#3c4249','#4a4543'];
// 断缘用不等长的折线和外露钢筋，锯口随实例翻转。每层单独可选。
function abutment(x,y,s,flip=false){
 const rods=L('M18 13L11 -7L17 -26L13 -35M30 20L39 3L45 1L53 -20L67 -24M53 35L66 17L83 13 M55 4L63 -9L57 -23','#272831',2.7)+
  L('M10 -6L17 -26M38 4L44 2L53 -18M67 16L82 12','#aa805b',.9);
 const form=P('M-8 107V11L0 0L22 4L29 16L38 13L47 31L64 33L74 49L68 61L92 72L98 90L129 95L142 116L125 125H0Z','#454850',railInk,2.5)+
  P('M-8 11L0 0L15 5L20 23L41 30L57 59L53 69L79 84L87 103L115 105L129 121H-8Z','#5e5e5d',railInk,1.5)+
  P('M0 0L22 4L29 16L38 13L47 31L64 33L74 49L68 61L92 72L98 90L129 95L138 108L91 102L77 83L56 69L57 59L41 30L20 23L15 5Z','#8a8074',railInk,1.3)+
  P('M16 6L22 6L31 16L27 21L35 23L41 19L45 28L26 24ZM43 32L60 36L56 45L61 53L50 43ZM70 69L82 74L94 88L84 85Z','#514e4c')+
  L('M-5 11L1 2L12 7L18 24L39 32L54 59L52 68L75 84M99 103L113 106','#bea88a',1.4)+
  L('M2 33L24 37L34 49L28 63L38 76L48 77L53 91L69 98M29 62L15 66L9 82M20 66L25 58M36 49L46 50','#292d34',1.5)+
  P('M-2 92L13 84L20 99L34 95L35 110L61 107L71 119H-2ZM12 66L22 63L16 71L12 69ZM25 36L39 50L31 45Z','#414248')+
  P('M-17 12L-9 10L-8 115H-22L-25 100L-18 83Z','#31363d',railInk,2)+L('M-14 14V83M-18 83L-22 99','#83817a',1.5);
 return G(x,y,rods+form,'scale('+(flip?-s:s)+' '+s+')');
}
function rubble(seed,x,y,length,height,base,amount){
 const rnd=random(seed);
 const count=Math.round(length/amount),rim='#a49b8c';
 const px=i=>Math.floor(i*length/count);
 const elevation=i=>height*(.65+.33*Math.sin(i*.87+.3)+.14*Math.cos(i*1.5));
 let body='';
 for(let k=0;k<count;k++){
  const w=(.8+rnd()*1.6)*amount,h=(.48+rnd()*.55)*elevation(k)+3;
  const top=base?concrete[Math.floor(rnd()*5)]:stone[Math.floor(rnd()*5)];
  const light=k%4===1?'#ba9263':rim;
  const shape=k%2===0?'M-8 3L9 -42L44 -97L71 -88L96 -40L115 4Z':'M-12 2L12 -60L49 -101L88 -55L93 -18L110 0Z';
  const rock=P(shape,top,railInk,Math.min(9,120/w))+
   P('M0 -6L21 -36L47 -46L61 -17L81 -19L101 2L-7 4Z',base?'#393c41':'#232830')+
   P('M11 -53L45 -94L66 -77L53 -76L31 -49L23 -48Z',light,'none',1,.67)+
   L('M26 -65L50 -71L74 -46M12 -19L40 -30L67 -12',railInk,3,.8);
  body+=G(px(k),-Math.floor(rnd()*5),rock,'scale('+(w/100)+' '+(h/100)+')');
 }
 return G(x,y,body);
}

function guard(x,y,s,damage){
 let body=oval(103,46,117,6,'#1e252c')+times(4,i=>G(63*i+8,0,P('M-4 -7H5V46H-4Z','#3d4245',railInk,1.9)+
  R(-2,-5,2,46,'#8c8b7f')+bolt(1,-2)+P('M-8 38H9L13 47H-10Z','#444346',railInk)));
 const beam=P('M-8 0H213V3L208 8L213 13V20H-8L-1 11Z','#494b50',railInk,1.8)+
  L('M-2 2H210M-3 14H211','#988e7d',1.9)+L('M0 8H209M-4 18H211','#282d34',2)+
  times(4,i=>G(63*i+8,0,bolt(0,7)+bolt(1,14)))+
  G(38,2,P('M-9 -3H17V17H-9Z','#2b2e32',railInk)+
   P('M-4 1H2L7 7L2 13H-4L1 7ZM4 1H10L15 7L10 13H4L9 7Z','#c18c4a'));
 return G(x,y,body+(damage?G(0,4,beam,'rotate(9)'):beam),'scale('+s+')');
}
function wireFence(x,y,w,h,fault){
 let mesh='';
 for(let k=-h;k<w;k+=10){
  const x0=Math.max(0,k),x1=Math.min(w,k+h),a=x0-k,b=x1-k;
  mesh+='M'+x0+' '+a+'L'+x1+' '+b+'M'+x0+' '+(h-a)+'L'+x1+' '+(h-b);
 }
 const post=P('M-4 3L-12 -10H-8L3 2V66H-3Z','#373940','#25272c',1.6)+L('M0 1V62','#817e77',.95)+bolt(0,13);
 return G(x,y,L(mesh,'#1b1f29',.85,.82)+L('M0 1H'+w+'V'+h+'H0Z','#1a1c26',2)+
  L('M-9 -8q'+w*.5+' 12 '+w+' 0 M-7 -4q'+w*.5+' 10 '+w+' 0','#272a32',1.2)+
  G(0,-2,post)+G(w,-2,post),fault?'rotate(-6)':'');
}
function kerb(i,y){
 const hue=['','#404752','#504944','#484249','#383e48'][i];
 const rnd=random(317+i);
 const foot=cut[i],ht=foot-y;
 const transitions='<defs><linearGradient id="spill" x2="0" y2="1"><stop offset="0" stop-color="'+hue+'"/>'+
  '<stop offset="1" stop-color="'+hue+'" stop-opacity="0"/></linearGradient></defs>';
 return transitions+R(-65,y,1890,ht+1,hue)+R(-65,foot,1890,35,'url(#spill)')+
  times(12,j=>G(-108+j*174,y,
   P('M0 0H175V18H0Z','#22252a',railInk,1.5)+
   P('M-6 12L1 0H173L169 12Z','#545456',railInk)+L('M-3 10L1 2H171','#86817a',1.65)+
   L('M4 16H165','#303137',2.1)+L('M2 18L-22 43','#2b2c2e',1.3,.83)+
   (j%3===0?hatch(61,3,53,'#a18455'):R(22,5,68,4,'#2b3037'))+
   P('M39 3L49 4L41 9H28Z M141 10L155 10L151 6L139 7Z','#373b40')))+
  times(163,k=>{
   const x=-65+Math.floor(rnd()*1888),v=y+14+rnd()*(ht-5),d=1+Math.floor(rnd()*10);
   return G(x,v,P('M-1 0L'+d+' -2L'+(d+6)+' 1H1Z',k%4===1?'#b1a086':'#101b25','none',0,k%3===0?.32:.21));
  })+
  times(13,j=>G(-23+151*j,foot-4,L('M-23 0H6M9 -1H43M58 3H104','#a7a29a',.92,.22)));
}

function retainingWall(i,y){
 const t=[null,['#6a6b6a','#42484c'],['#746458','#453f3e'],['#665856','#433d42'],['#47505b','#353742']][i];
 return G(0,y,R(-65,1,1890,76,t[1])+times(13,k=>G(-99+157*k,0,
  P('M0 76V9L10 0H149L157 7V76Z',t[0],railInk,2)+
  P('M0 26L69 22L95 13L119 19L151 20V67H0Z',t[1])+
  L('M4 10L10 3H148L155 9','#b4a38c',1.7,.72)+
  L('M1 12H155M5 22L55 21L77 14M119 16L153 14','#35323b',1.85)+
  L('M106 15L119 25L111 29L114 42M120 25H131L141 32','#292a31',1.45)+
  P('M8 9L19 8L28 3L35 6L25 6L29 10ZM123 2L130 2L140 9L132 8Z','#403f42')+
  R(30,8,11,3,'#2d2c32')+R(116,8,11,3,'#2c2c31')+
  (k%3===1?G(56,5,L('M0 0H46',railInk,10)+L('M3 0H42','#c58e52',3)):'')+
  (k%2?L('M22 57L21 35M26 59L24 39M40 62L34 27','#252834',1,.68):''))));
}
function verge(i){
 const ridge=[0,151,165,122,128][i],foot=[0,228,248,248,255][i];
 const rnd=random(512+i);
 let art=retainingWall(i,ridge)+
  glint(386,ridge,443,45,i===1?'ice':i===4?'soot':'fog',.14)+
  R(-65,ridge+59,1890,foot-ridge-58,'#2b3036')+rubble(711+i,-65,ridge+66,1888,41,false,42);
 art+=wayside(i);
 if(i===1){
  art+=wireFence(-21,112,158,68,false)+wireFence(123,121,143,61,true)+
   guard(12,173,.98,false)+abutment(30,123,.80)+abutment(1653,123,.77,true)+
   wireFence(1476,99,154,64,false)+guard(1546,173,1,false);
 }else if(i===2){
  art+=guard(103,174,1.1,true)+guard(305,196,.81,false)+
   abutment(10,157,.78)+abutment(460,138,.84,true)+
   wireFence(1550,125,144,64,false)+abutment(1697,108,1.07,true);
 }else if(i===3){
  art+=abutment(-19,158,.74)+
   guard(165,193,.96,true)+guard(366,187,1,false)+
   abutment(1568,139,.79,true)+guard(1492,191,1,false);
 }else{
  art+=guard(73,179,1.12,true)+abutment(10,170,.69)+
   wireFence(1443,115,134,58,true)+guard(1544,187,1.05,false)+abutment(1722,127,1.03,true);
 }
 art+=kerb(i,foot)+times(16,j=>glint(22+j*114,foot-4,112,22,'soot',.71))+
  rubble(337+i,-65,foot,174,51,true,36)+rubble(90+i,120,foot+5,271,19,false,21)+
  rubble(630+i,329,foot+1,209,51,true,39)+rubble(381+i,695,foot+1,247,36,false,32)+
  rubble(17+i,1280,foot+2,332,32,true,36)+rubble(989+i,1574,foot+1,250,53,true,44)+
  rubble(24+i,1539,foot+8,205,18,false,16)+rubble(706+i,57,foot+11,83,26,false,18);
 // 小碎片不挡路。避开等距栅格，远处爆裂物面积小于相邻混凝土块。
 for(let k=0;k<47;k++){
  const x=Math.floor(rnd()*1834)-61,y=foot+18+Math.floor(rnd()*23),s=.22+rnd()*.7;
  art+=G(x,y,oval(7,1,16,2.4,'#22272e')+P('M-4 0L1 -7L7 -6L14 -3L15 1Z','#424346',railInk,1.4)+
   L('M-2 -1L1 -6L7 -5','#9d9480',1.6),'scale('+s+')');
 }
 return panel('street-verge',art);
}
function street(i){return verge(i)+(i===2?canister():'');}
module.exports={cut,street};
