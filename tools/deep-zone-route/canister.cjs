// 精炼厂的罐体连同断裂的货架整个滑到路中。最低点与原碰撞 (610,365) 对齐。
'use strict';
const {P,L,R,G,oval,glint,bolt,times,panel}=require('./drawing.cjs');
const steel='#29272c',shade='#171921',sun='#f8cb87';
function endCap(){
 const disk=(rx,ry,c,k=steel,t=1.6)=>oval(0,0,rx,ry,c,k,t);
 return G(598,263,
  disk(69,98,'#39383a',shade,3)+disk(66,95,'#7d766b')+disk(59,87,'url(#tanker-face)',shade,2.4)+
  L('M-58 4Q-59 -63 -15 -81L3 -85M25 -75Q46 -60 53 -29',sun,2.4,.65)+
  P('M-50 27L-40 -31L-25 -59L-21 -38L-34 9L-37 45Z M40 9L41 38L16 65L-2 78L10 51Z','#514f4d')+
  disk(45,69,'none','#4c4949')+
  times(16,n=>{const a=n*Math.PI/8;return bolt(62.7*Math.sin(a),91.7*Math.cos(a));})+
  G(-3,0,disk(32,45,'#545252',steel,2.2)+disk(27,40,'#777168',shade,1.8)+disk(23,34,'#2a2a30')+
   disk(18,28,'url(#tanker-face)',steel,1.8)+times(6,k=>bolt(24*Math.cos(k*Math.PI/3),35*Math.sin(k*Math.PI/3)))+
   P('M-21 -7L-4 -16L6 -11L9 10L-1 15L-15 16Z','#6c685f',shade,1.7)+
   oval(-14,2,10,16,'#3c3737',shade,2)+oval(-16,1,6,11,'#25252b','#827362',1.3)+
   L('M-8 -9L5 -11M-6 -5V9','#c9ac80',1.6))+
  P('M-55 24L-17 41L45 43L45 51L9 53L-25 48L-53 38Z','#574c42',steel,1.7)+
  L('M-52 27L-20 41L43 44','#dc974c',2)+bolt(-43,36)+bolt(39,48)+
  L('M22 -64L6 -54L20 -57L12 -51L18 -51L26 -61M-28 60L-23 55L-24 59L-16 57',steel,1.4)+
  P('M6 -51L18 -59L10 -51L14 -49L19 -52L12 -46Z','#d2be9b'),
  'rotate(-8)');
}
function strap(x,y,s){
 const band='M0 0L16 -4C87 9 111 101 76 157L48 179L28 185C98 138 76 32 0 0Z';
 return G(x,y,
  G(9,1,P(band,'#261f27','none',0,.64))+
  P(band,'url(#tanker-rib)',shade,2.6)+
  L('M7 1L16 -2Q53 6 72 44M85 83Q99 143 48 175','#aa9878',1.7)+
  L('M18 7Q83 49 72 112M64 144L53 161',steel,2.3)+
  P('M61 53L80 47L88 53L94 81L89 87L70 93L65 89L58 60Z','#645e53',shade,2.2)+
  L('M63 57L78 53M65 59L71 85L87 80','#bfb498',1.4)+
  P('M65 64L86 58L90 73L69 79Z','#28262a',shade)+bolt(72,70)+bolt(82,67),
  'scale('+s+')');
}

function canister(){
 const materials='<defs><linearGradient id="tanker-face" x2="1" y2=".45">'+
  '<stop stop-color="#454346"/><stop offset=".33" stop-color="#82796c"/><stop offset=".77" stop-color="#655f58"/><stop offset="1" stop-color="#444345"/></linearGradient>'+
  '<linearGradient id="tanker-paint" gradientUnits="userSpaceOnUse" x1="650" y1="148" x2="696" y2="332">'+
  '<stop stop-color="#524b42"/><stop offset=".13" stop-color="#a69177"/><stop offset=".24" stop-color="#928270"/><stop offset=".52" stop-color="#665f59"/><stop offset=".74" stop-color="#494344"/><stop offset=".91" stop-color="#2a2a30"/><stop offset="1" stop-color="#49444a"/></linearGradient>'+
  '<linearGradient id="tanker-rib" x1=".13" x2=".53" y2="1"><stop stop-color="#27282c"/><stop offset=".25" stop-color="#605950"/><stop offset=".43" stop-color="#39383b"/><stop offset="1" stop-color="#222429"/></linearGradient></defs>';
 const spill=glint(688,305,234,70,'soot',.91)+
  P('M478 298L520 281L795 247L890 270L844 293L749 312L642 357L595 364L555 356L542 341Z','#131820','none',0,.76)+
  L('M618 344L785 301L828 280L912 276M518 303L481 312L395 309','#181c23',3,.6)+
  L('M818 310L870 306L893 297L888 290M535 341L511 332L499 333L463 317','#272529',1.6);
 // 货架屈曲后露出的两根工字梁、扭断的固定爪与软管。
 const cradle=P('M487 268L502 213L541 165L547 151L580 143L629 168L614 190L552 198L522 278Z','#4e4742',shade,2.6)+
  P('M495 267L511 216L544 173L550 171L537 201L508 270Z','#24262b',steel)+
  L('M489 264L504 214L541 168M550 152L579 144L590 154','#a98d68',2)+
  P('M501 209L511 199L522 205L514 221L500 219Z','#494649',shade,1.8)+bolt(509,210)+
  P('M540 154L579 136L585 137L602 143L743 110L752 104L797 96L811 103L823 102L837 124L791 146L551 196Z','#353439',shade,2.3)+
  L('M544 155L577 141L592 147L744 114L754 108L794 101L809 108','#bda487',1.65)+
  L('M570 158L782 111L806 126','#1f2128',5)+L('M575 159L776 115','#6f6455',1.6)+
  P('M740 126L721 111L735 85L739 91L748 87L746 101L765 113Z','#403e40',shade,2.4)+
  L('M687 129Q710 64 749 85L759 98M726 106L730 94Q720 90 714 67L727 53',shade,3.2)+
  L('M688 126Q711 63 749 84','#a98e6b',1.25);
 const tank=P('M578 166L777 119C812 110 864 154 861 223L856 250L836 279L626 352Z','url(#tanker-paint)',shade,3)+
  L('M592 166L782 121Q825 114 848 174','#e0b97f',2.2,.72)+
  P('M629 173L784 137L801 143L798 151L750 160L733 158L698 169L641 187Z','#f2d7a0','none',0,.24)+
  L('M626 189L731 164M747 163L813 147M685 238L858 190','#b8a489',1.25)+
  L('M657 243L857 191M692 254L782 226L779 214M836 212L851 210','#424044',2)+
  P('M659 300L722 271L743 272L853 232L850 254L835 275L642 343Z','#27272e','none',0,.64)+
  L('M658 321L727 295M736 300L817 273','#695c50',1.7)+
  P('M687 159L706 173L724 209L740 272L738 303L748 299L750 266L735 203L718 167L702 155Z','#ba7437','none',0,.86)+
  L('M701 158L717 169L728 197M742 230L748 265','#e8ba79',1.3)+
  P('M737 203L741 199L742 185L748 190L767 182L757 193L773 196L759 198L759 202L748 200L745 205L743 209Z','#282629')+
  L('M740 203L752 192L744 199L753 201M750 193L765 184','#e99755',1.25)+
  glint(748,194,26,18,'fire',.43)+strap(603,157,1.032)+strap(708,133,.955)+strap(766,119,.862);

 const loose=L('M716 215Q743 251 721 292L693 308L668 311Q652 314 654 333L682 340L715 329Q742 324 757 336',shade,5.2)+
  L('M715 214Q742 250 721 291L693 307L668 310Q652 313 654 332L682 339L715 328Q742 323 757 335','#766454',1.7)+
  P('M744 333L752 328L765 336L762 343L757 344Z','#494648',shade,1.8)+
  P('M507 310L523 299L540 305L544 316L527 320L502 316Z M831 293L842 277L862 276L874 290L857 294Z','#484246',shade,2)+
  L('M510 310L522 301L535 305M840 283L847 278H860','#ad9064',1.7)+
  L('M525 334H541M566 352H588M795 318H815M818 307H831',shade,2);
 return panel('overturned-cargo',materials+spill+cradle+tank+endCap()+loose+glint(654,150,154,40,'fire',.12));
}
module.exports={canister};
