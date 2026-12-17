// 街区和天际线各自独立栅格化，只共享画笔和材料。
'use strict';
const ink='#151d24', dark='#202a31', edge='#56626a';
const teal='#92e8ed',gold='#ffb05d';
const times=(n,f)=>Array.from({length:n},(_,i)=>f(i)).join('');
const P=(d,fill,stroke='none',width=1,opacity=1)=>'<path d="'+d+'" fill="'+fill+'" stroke="'+stroke+'" stroke-width="'+width+'" opacity="'+opacity+'"/>';
const L=(d,c=ink,w=1,a=1)=>P(d,'none',c,w,a);
const R=(x,y,w,h,c,a=1)=>'<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" fill="'+c+'" opacity="'+a+'"/>';
const G=(x,y,content,tail='')=>'<g transform="translate('+x+' '+y+') '+tail+'">'+content+'</g>';
const rect=(x,y,w,h,fill,trim=ink)=>P('M'+x+' '+y+'h'+w+'v'+h+'h-'+w+'Z',fill,trim);
const radial=(id,c)=>'<radialGradient id="'+id+'"><stop stop-color="'+c+'"/><stop offset=".42" stop-color="'+c+'" stop-opacity=".42"/><stop offset="1" stop-color="'+c+'" stop-opacity="0"/></radialGradient>';
function wash(id,a,b,horizontal=false){
 return '<linearGradient id="'+id+'" x1="0" x2="'+(horizontal?1:0)+'" y1="0" y2="'+(horizontal?0:1)+'"><stop stop-color="'+a+'"/><stop offset="1" stop-color="'+b+'"/></linearGradient>';
}
const glint=(x,y,rx,ry,id,a)=>'<ellipse cx="'+x+'" cy="'+y+'" rx="'+rx+'" ry="'+ry+'" opacity="'+a+'" fill="url(#'+id+')"/>';
const bolt=(x,y)=>G(x,y,'<circle r="2.6" fill="#11191f"/><circle r="1.65" cy="-.5" fill="#657076"/>'+L('M-1 -1h2','#a5a598',.7));
function lamp(x,y,w,cold=true,active=true){
 const c=cold?teal:gold;
 return G(x,y,rect(-6,-5,w+12,11,dark)+rect(-3,-3,w+6,7,'#10171b')+(active?
    glint(w/2,0,w*1.15,28,cold?'ice':'fire',.36)+R(0,-1.6,w,3.2,c,.94)+R(2,-.7,w-4,1.3,'#fffbe1') :R(0,-1,w,2,'#354146')));
}
function hatch(x,y,w,c='#c39853'){
 return G(x,y,rect(0,0,w,10,'#263037')+times(Math.floor((w-2)/16),k=>G(k*16,0,P('M1 1h8l6 8H7Z',c))));
}
// 与 24 号出口相同的工业数字和单向箭头，不依赖机器字体。
function mark(x,y,s,c){
 return G(x,y,P('M0 0H21V14H5V20H21V25H0V9H16V5H0ZM28 0H33L29 14H38V0H43V14H46V19H43V25H38V19H23Z',c)+
    times(3,k=>P('M'+(61+16*k)+' 4h8l7 9 -7 9h-8l7 -9Z',c,'none',0,.89-k*.12)),'scale('+s+')');
}
const defs=[radial('signal','#72ffbc'),radial('fire','#fd9e46'),radial('ice','#64f6ff'),radial('fog','#eec6a1'),radial('soot','#15191e'),radial('red','#f75236'),
  wash('girder','#475259','#242d32'),wash('wall','#14222a','#37464c'),wash('post','#37464d','#252d34',true),
  wash('beam','#445057','#273238',true),wash('sill','#3c4b51','#18242a')].join('');
function cable(d,w=2){
 return L(d,'#121a20',w+1)+L(d,'#394044',Math.max(.5,w-1));
}
const panel=(id,body,a=1)=>'<g id="'+id+'" opacity="'+a+'">'+body+'</g>';
const oval=(x,y,rx,ry,fill,stroke='none',w=1)=>'<ellipse cx="'+x+'" cy="'+y+'" rx="'+rx+'" ry="'+ry+'" fill="'+fill+'" stroke="'+stroke+'" stroke-width="'+w+'"/>';
// 固定序列，保证同一扇窗、同一块碎石每次装配都落在同一点。
function random(seed){
 let state=seed>>>0;
 return ()=>((state=(Math.imul(1664525,state)+1013904223)>>>0)/4294967296);
}
module.exports={ink,dark,edge,teal,gold,times,P,L,R,G,rect,radial,wash,glint,bolt,lamp,hatch,mark,defs,cable,panel,oval,random};
