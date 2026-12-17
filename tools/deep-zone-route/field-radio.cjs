// 放在墙根的野战电台。底片按世界坐标布置，互动距离按人物脚点计算。
'use strict';
const {graffiti}=require('./paint.cjs');
const station={x:858,y:254};
function equipment({G,P,L,R,times,glint}){
 const outline='#10161a',edge='#b6b7a0',brass='#c89e55';
 const box=(path,fill,w=1.5)=>P(path,fill,outline,w);
 const dot=(x,y,r,c,o=1)=>'<circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="'+c+'" opacity="'+o+'"/>';
 const tube=(d,w,c)=>L(d,outline,w+2)+L(d,c,w)+L(d,'#bfcebd',.65,.58);
 const clasp=(x,y)=>G(x,y,box('M0 1h9v13L6 16H2L0 13Z','#313937',1)+
  R(2,1,5,10,'#838477')+R(2,1,5,1,edge)+R(2,4,5,3,outline)+R(3,10,3,2,'#a6a58c'));
 // Long whip, second stub aerial and insulated elbow. The cable runs behind the transit box.
 const aerial=tube('M35 -76L41 -126',2,'#546362')+tube('M41 -126L46 -158',1,'#94998a')+
  box('M44 -163l5 1 -1 6 -5 -1Z','#d5914c',1)+
  box('M31 -80l4 -23 6 1 -2 23Z','#3a4848')+times(5,k=>L('M'+(35-.35*k)+' '+(-100+k*3)+'l6 1','#171e22',1.35))+
  tube('M-34 -82l-3 -21',3,'#39403e')+R(-41,-106,7,5,outline)+R(-40,-105,5,1,edge);
 const lead='M-50 -55C-93 -48 -58 -25 -89 -16S-125 6 -79 2S-98 -11 -115 -3S-127 15 -67 8Q-38 5 -33 -2';
 const base=glint(4,2,149,19,'soot',.83)+glint(8,0,114,9,'soot',.95)+
  P('M-84 -6L56 -15 110 -4 80 1 -41 5 -65 1Z','#0d151a','none',0,.64)+tube(lead,2.3,'#30373a')+
  L('M-100 -11Q-95 -14 -91 -14M-119 8l11 1','#a98659',1.7);
 // Stamped storage case, hinged lid, straps and canvas pack.
 const casework=box('M-50 -37L-37 -46H57L65 -40V-8L55 0H-49L-53 -6V-32Z','#4c5343',2.2)+
  box('M-49 -37L-37 -46H59L65 -40 53 -33H-53Z','#777c63')+
  box('M53 -33L65 -40V-8L53 0Z','#303934')+L('M59 -31V-10L55 -7','#171e22',3)+
  box('M-51 -33H52V-2H-51Z','#535943')+R(-49,-29,99,4,'#373d32')+R(-48,-31,96,1,'#afb396')+
  R(-51,-25,103,1.8,outline)+R(-50,-23,102,1,'#9d9c7c')+
  box('M-36 -21H37V-5H-36Z','#414934',1)+L('M-35 -5H37V-20','#8e9371')+
  times(4,k=>G(-33+19*k,-20,P('M0 0H5L15 13H10Z','#2d352c')+L('M6 1l9 11','#888b6b')))+
  times(2,k=>G(-48+89*k,-32,R(-1,0,8,30,'#22292a')+R(0,0,5,30,'#3f4945')+R(0,1,1,28,'#879080')+dot(2,25,1,outline)))+
  clasp(-38,-31)+clasp(30,-31)+box('M-15 -22H16V-7H-15Z','#303b3a')+tube('M-10 -16v4H10v-4',2.6,'#8a8c7c')+
  P('M10 -29H24V-26H10Z',brass)+R(12,-28,6,1,'#61472a')+
  box('M-55 -28L-66 -30 -78 -27 -83 -20 -83 -6 -79 -3 -56 -2 -50 -7Z','#554e3b')+
  box('M-83 -20L-80 -27 -66 -31 -56 -28 -53 -21 -58 -16 -76 -14Z','#84775b')+
  L('M-82 -19L-78 -22 -57 -24M-79 -10l12 2M-59 -15l6 1','#a49676')+
  R(-73,-29,6,25,'#3b3930')+R(-72,-28,1,23,'#948261')+clasp(-75,-19)+
  P('M-20 -2L-13 -4 -9 -3 -6 -5 2 -4 14 -6 17 -3 28 -3 34 -1Z','#242b26');
 const handle=tube('M-26 -79L-22 -91 -19 -93H18L21 -90 23 -80',4,'#65716b')+
  box('M-17 -96H15L17 -90H-17Z','#3d4843')+L('M-14 -95h27','#869786')+
  times(6,i=>R(-11+i*4,-94,1,4,'#17201e'));
 const screen=box('M-31 -73H6V-49H-31Z','#8e9987')+R(-30,-72,35,22,outline)+
  R(-28,-70,31,17,'#103132')+R(-28,-70,31,8,'#244443')+
  times(4,i=>R(-28,-69+4*i,31,.65,'#548379',.46))+
  L('M-27 -61h4l2 -3 2 6 3 -9 2 13 2 -7h5l2 -4 2 7 2 -3H2','#9cffe1',1.35)+
  glint(-12,-62,39,23,'signal',.22)+R(-24,-56,4,1,'#75e6bb')+R(-18,-56,2,1,'#75e6bb')+
  L('M-30 -52V-72H4','#b4cfbc',.85);
 const control=times(2,i=>G(14+13*i,-66,dot(0,0,6,outline)+dot(0,0,4.5,'#87918c')+
  dot(0,.5,3.8,'#333e41')+L(i?'M1 0l1 -4':'M-3 -3L0 0','#f4cf85',1.1)))+
  R(9,-58,23,10,'#151f22')+times(10,k=>R(11+4*(k%5),-57+4*Math.floor(k/5),2.6,2,k===9?'#ef7645':'#a5b6a9'))+
  R(9,-45,23,4,'#222a2a')+R(10,-44,8,2,'#ffc858')+R(20,-44,11,2,'#656459')+
  R(-31,-46,35,4,'#171f22')+times(9,i=>R(-30+4*i,-45,1,2,'#82897c'));
 // Reinforced receiver, olive enamel, captive side microphone with orange push-to-talk switch.
 const body=box('M-44 -78L-35 -86H40L49 -81V-44L41 -36H-42L-46 -42Z','#424d3c',2.2)+
  box('M-44 -78L-35 -86H40L49 -81 40 -76Z','#899074')+
  box('M40 -77L49 -81V-44L40 -36Z','#283331')+
  box('M-43 -78H39L42 -75V-39L39 -36H-43Z','#696f53')+L('M-42 -39V-77H38','#c3c49c',1.4)+
  R(-36,-75,70,36,'#212b2d')+R(-35,-74,68,34,'#404b44')+screen+control+
  times(2,i=>G(-43+78*i,-79,box('M0 0h6v44H0Z','#374541',1)+L('M1 2v38','#859386',1.4)+dot(3,4,1.5,outline)+dot(3,38,1.5,outline)))+
  times(2,i=>G(-37+i*57,-84,box('M0 0H14L10 5H-3Z','#49564b',1)+L('M1 0h12',edge)))+
  L('M-13 -82h14M-8 -77h11M14 -77h4','#ecdcab',1)+
  tube('M-43 -43Q-41 -30 -52 -34Q-65 -40 -54 -51',2,'#242e2e')+
  G(-50,-64,box('M-8 -8L-4 -11H6L9 -7 8 3 4 7V14H-5V7L-9 1Z','#394041')+
   L('M-7 -2l1 -6h10','#98a399')+times(4,i=>R(-4,-6+2.6*i,9,1.6,outline))+
   R(-9,-5,3,7,'#fa7645')+R(-4,8,5,4,'#a48556'),'rotate(-12)');
 return '<g id="field-radio">'+G(station.x,station.y,base+aerial+casework+handle+body)+'</g>';
}
function lettering({G,P,L,R,times,glint,bolt,lamp}){
 const bone='#eee5bf',red='#ff7856',brick='#c94731';
 const paint=(x,y,d,c,w)=>G(x,y,L(d,c,w,.82)+L(d,c,.85,.87));
 const plate=G(604,66,
  P('M-14 12H526L510 35V142H-1V35Z','#1a242a','#10171c',3)+
  R(0,17,509,119,'#314044')+
  times(2,i=>G(1+255*i,17,P('M0 0h251v110l-5 6H7L0 109Z',i?'#343d40':'#334247','#151e24',2)+
    L('M2 109V2H248M3 113H247','#606767',1.25)+R(5,4,243,9,'#121d24',.29)+
    P('M4 13L133 3H225L232 22H243V29L232 33L244 69L92 99L63 94L8 103Z','#25353b','none',0,.48)+
    L('M27 111H108M164 107h53M6 98V79M237 54l3 4M36 15l9 -2M118 77l3 2','#818581',1,.4)+
    bolt(9,9)+bolt(243,9)+bolt(9,107)+bolt(243,107)))+
  R(4,114,494,3,'#1f2a30')+L('M0 119H504','#677075')+
  times(26,i=>R(9+((i*29)%483),18,1+i%3,5+i*i%23,'#151b1c',.14))+
  times(7,i=>L('M'+(15+i*70)+' 129l8 -8h36l-8 8Z','#69726c',1,.53))+
  L('M14 134h473','#192126',2));
 const sign=G(815,66,P('M0 3H84V69L75 78H10L0 69Z','#1c292f','#10191f',2)+
   P('M4 6H80V66L73 72H11L4 66Z','#33464b','#687677',1)+
   P('M11 19H39V37H18V45H39V51H11V31H33V25H11ZM48 19H55L50 37H63V19H70V37H74V43H70V51H63V43H42Z','#98bcbc')+
   bolt(9,10)+bolt(74,10)+bolt(9,63)+bolt(74,63)+lamp(18,63,48,true)+
   P('M17 66H68L116 191H-47Z','url(#ice)','none',0,.13));
 const cast=glint(703,126,180,98,'soot',.43)+glint(1007,143,158,75,'soot',.43);
 const writing=graffiti('A兵团要的资料',626,95,23.5,bone,-3)+graffiti('都在电台里',647,126,24,bone,-3.4)+
  paint(639,155,'M0 0Q52 -10 119 -9M66 -4L97 -5',bone,2)+
  P('M781 126Q797 136 801 157L804 146L808 146 805 169 785 157 787 154 798 159Q792 139 777 130Z',bone)+
  graffiti('别再往前！',950,88,27.5,red,2.7,2.6)+graffiti('天网重炮封路',929,122,22.7,'#ff9169',1.2,2.25)+
  paint(924,149,'M0 1Q79 -3 151 4M25 4L84 2',brick,3)+
  P('M925 91L937 113H911Z','none',red,2.7)+L('M925 99l-1 7M924 108v2',red,2.4);
 const wear=times(28,i=>G((i%2?922:636)+((i*31)%146),94+(i*i*3)%63,
    P('M0 0l'+(i%5+1)+' -1 1 1 -2 1Z',i%2?red:bone,'none',0,.49)))+
  L('M933 147l1 13M948 149l-1 7M1005 152v13M1008 150l-1 8M1054 150l-1 11M1047 115v7',brick,1.3,.78)+
  L('M647 153l-1 6M708 148v10M801 165v5M680 115l-1 5',bone,1,.7);
 return '<g id="retreat-wall">'+plate+cast+sign+'<g id="squad-note" opacity=".94">'+writing+wear+'</g></g>';
}
module.exports={station,equipment,lettering};
