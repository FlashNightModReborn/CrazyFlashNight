// Vector master for the optional world foreground. All coordinates use three texels per stage unit.
'use strict';
const fs=require('node:fs'),path=require('node:path'),sharp=require('sharp');
const {createHash}=require('node:crypto');
const root=path.resolve(__dirname,'../../data/environment/foreground');
const write=process.argv.includes('--write');
if(write)fs.mkdirSync(root,{recursive:true});
function emit(file,data){
 const p=path.join(root,file),b=Buffer.from(data);
 if(fs.existsSync(p)){
  const previous=fs.readFileSync(p);
  if(previous.equals(b) || (file.endsWith('.json') &&
      previous.toString('utf8').replace(/\r\n/g,'\n')===b.toString('utf8')))return;
 }
 if(!write)throw new Error('Foreground asset drift: '+file);
 fs.writeFileSync(p,b);
}
const a=[],S=3,W=2048,H=1024;
let ax=6,ay=6,rh=0,svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+W+'" height="'+H+'"><defs>'+
'<linearGradient id="metal" x1="0" y1="0" x2="1" y2=".1"><stop stop-color="#0b1019"/><stop offset=".21" stop-color="#272e39"/><stop offset=".29" stop-color="#46505a"/><stop offset=".34" stop-color="#22232a"/><stop offset=".68" stop-color="#0c1016"/><stop offset=".88" stop-color="#242d35"/><stop offset="1" stop-color="#71362b"/></linearGradient>'+
'<linearGradient id="glass" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#71140c"/><stop offset=".42" stop-color="#fd4417"/><stop offset=".65" stop-color="#fe8b25"/><stop offset="1" stop-color="#8b1008"/></linearGradient>'+
'<radialGradient id="bloom"><stop stop-color="#fff9b4" stop-opacity=".98"/><stop offset=".12" stop-color="#ff9725" stop-opacity=".78"/><stop offset=".34" stop-color="#ff4112" stop-opacity=".37"/><stop offset="1" stop-color="#ff4817" stop-opacity="0"/></radialGradient></defs>';
function tile(w,h,b){
 if(ax+w*S+6>W){ax=6;ay+=rh+12;rh=0}
 if(ay+h*S+6>H)throw Error('atlas full');
 svg+='<g transform="translate('+ax+' '+ay+') scale('+S+')">'+b+'</g>';
 let id=a.length;a.push([ax,ay,w*S,h*S]);ax+=w*S+12;rh=Math.max(rh,h*S);return id;
}
function pathline(d,c,w){return '<path fill="none" stroke="'+c+'" stroke-width="'+w+'" d="'+d+'"/>'}
function dot(x,y,r,c){return '<circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="'+c+'"/>'}
const cable=tile(356,83,pathline('M1 8 Q175 137 355 7','#080d14',7)+
 pathline('M1 6 Q175 135 355 5','#32333c',1.6)+pathline('M2 11 Q175 140 354 10','#82422d',.85)+
 pathline('M2 10 Q172 102 354 4','#10111b',2.1)+pathline('M1 4 Q176 145 355 6','#171524',1.5)+
 [0.19,.2,.44,.76].map(t=>{let x=2+352*t,y=8+258*t*(1-t);return '<g transform="translate('+x+' '+y+') rotate('+(1-2*t)*39+')"><path d="M-3 -5H3V6H-3Z" fill="#070b11"/><path d="M-2 -4H1V5H-2Z" fill="#6d5e4a"/></g>'}).join(''));
const wire=tile(310,52,pathline('M1 3 Q139 90 309 1','#110f19',2.3)+pathline('M1 1 Q142 66 309 6','#1e1d26',1.4));
const grip=tile(40,25,'<path d="M1 2L38 1V10L30 14L27 22H13L10 15L2 12Z" fill="url(#metal)" stroke="#060a10" stroke-width="1.8"/><path d="M4 12H36M12 18H28M16 21H25" stroke="#804534" stroke-width="1.35"/>'+dot(8,7,3,'#0b111b')+dot(8,6,1.7,'#525867')+dot(31,7,2.3,'#333c4a'));
const cord=tile(8,44,'<path d="M1 0H7V44H1Z" fill="url(#metal)"/><path d="M2 2H6M2 5H6M2 38H6M2 41H6" stroke="#0a0a13" stroke-width="2"/>');
const lamp=tile(42,55,'<path d="M17 1H25V8L30 12V16H35L40 24H2L6 16H12V12L17 8Z" fill="url(#metal)" stroke="#090d15" stroke-width="1.7"/><path d="M8 25H34L32 42L28 47H14L10 42Z" fill="url(#glass)" stroke="#230f15" stroke-width="2"/><path d="M13 38V27H16V40Z" fill="#ffb551"/><path d="M7 24L10 44L15 49H27L33 43L36 24M9 32H34M10 41H32M17 25L18 47M26 25L25 47" fill="none" stroke="#151421" stroke-width="1.8"/><path d="M12 46H30L28 51L24 53H18L14 51Z" fill="url(#metal)" stroke="#0b1217" stroke-width="1.6"/><path d="M4 23H38M9 19H24" stroke="#bf5130" stroke-width="1.35"/>');
const glow=tile(86,86,dot(43,43,42,'url(#bloom)')+'<path d="M9 43L43 41L77 43L43 45Z" fill="#ffd772" opacity=".6"/>');
const spar=tile(122,52,'<path d="M1 1H121V20H102L84 36H52L39 51H11L1 41Z" fill="#0b1019"/><path d="M2 3H119V16H98L84 31H5Z" fill="url(#metal)"/><path d="M6 30H83L98 16H118" stroke="#56403a" fill="none" stroke-width="2"/>'+Array.from({length:5},(_,i)=>'<path d="M'+(10+i*15)+' 18h8l-6 9h-8Z" fill="#a56a28"/>').join('')+dot(23,37,6,'#2a2c3a')+dot(23,37,4,'#0b0f18')+dot(32,38,2,'#686273'));
const ribbon=tile(55,12,'<path d="M0 0L55 2L49 6L55 11L0 10Z" fill="#9e5423"/><path d="M9 1L15 1L8 10H2ZM22 1L28 1L21 10H15ZM35 2L41 2L34 10H28Z" fill="#141626"/><path d="M0 1L52 3" stroke="#e6b153" stroke-width=".9"/>');
const spark=tile(8,8,dot(4,4,3.5,'url(#bloom)')+dot(4,4,1.3,'#ffc46b'));
ax-=8;
const sign=tile(137,68,
'<path d="M8 4H120L133 12V53L126 63H7L2 58V10Z" stroke="#080b11" stroke-width="3" fill="url(#metal)"/>'+
'<path d="M10 8H119L129 14V50L123 59H11L6 55V12Z" fill="#282d34" stroke="#716654" stroke-width="1.5"/>'+
'<path d="M13 10H42L27 54H10V17Z" fill="#b75c21"/>'+
'<path d="M18 11L14 23L26 11ZM32 11L10 34V45L37 16ZM32 32L11 54H21L28 46Z" fill="#1e2029"/>'+
'<path d="M47 13H72L77 18V30L71 35H54V42H77V50H45V31L50 27H68V21H45V15ZM87 13H96L89 30H103V13H112V30H118V38H112V50H103V38H80V31Z" fill="#d2c3a2"/>'+
pathline('M39 54H120M15 8H48M62 7H114','#97846b',.9)+
'<path d="M33 48L66 40L53 46L74 45L40 53ZM82 18L116 23L98 23Z" fill="#282d34" opacity=".55"/>'+
[12,122].map(x=>dot(x,14,2.4,'#070b12')+dot(x,13,1.7,'#808080')+dot(x,53,2.2,'#0f101a')).join('')+
'<path d="M33 2H45V11H33ZM97 2H109V11H97Z" fill="#131720"/>'+pathline('M34 4H43M98 4H107','#77654b',2));
const hook=tile(14,18,'<rect x="3" y="1.8" width="8.5" height="14" rx="4" fill="none" stroke="#0b0e19" stroke-width="3.5"/>'+pathline('M3 12V6Q3 3 7 3','#555562',1.2)+pathline('M11 9V13L9 15','#9d5b36',1.1));
const broken=tile(26,43,'<path d="M7 1H19V23H7Z" fill="url(#metal)" stroke="#070c13"/><path d="M4 6H22V16H4Z" fill="#1b202d" stroke="#060710" stroke-width="1.7"/>'+pathline('M6 9H20M6 12H20','#525963',1.8)+pathline('M8 23L7 32L2 38M14 20L17 35L24 31M11 20L12 30L10 41','#17171d',2)+pathline('M7 32L2 38M19 34L24 31M12 34L10 41','#da7241',1.3));
const glint=tile(70,60,'<defs><radialGradient id="cold"><stop stop-color="#f2ffff"/><stop offset=".12" stop-color="#93e8ff" stop-opacity=".98"/><stop offset=".4" stop-color="#488aff" stop-opacity=".4"/><stop offset="1" stop-color="#2398ff" stop-opacity="0"/></radialGradient></defs>'+dot(35,30,29,'url(#cold)')+'<path d="M1 30L33 28L35 17L36 29L68 30L36 31L35 39L33 31Z" fill="#ddfaff"/>');
const arc=tile(29,25,pathline('M2 4L8 12L13 9L23 19L19 11L27 4','#42c4ff',2.8)+pathline('M2 4L8 12L13 9L23 19L19 11L27 4','#f0ffff',1.1));
// Truss, line arrays, moving heads, haze, LED marks and foil. Cold metal is
// color graded by the world. White lenses and fog get tinted per fixture.
const repeat=(n,f)=>Array.from({length:n},(_,i)=>f(i)).join('');
const metalStroke=(d,w)=>pathline(d,'#080c17',w+2.4)+pathline(d,'#303546',w)+pathline(d,'#606679',w*.32);
const truss=tile(198,33,
 repeat(8,i=>metalStroke('M'+(4+i*24)+' 27l12 -22l12 22',2.7))+
 metalStroke('M1 5H197M1 27H197',5)+
 repeat(5,i=>'<path fill="url(#metal)" stroke="#080915" stroke-width="1" d="M'+(1+i*48)+' 1h5v30h-5z"/>')+
 repeat(8,i=>dot(16+i*24,5,2,'#949baa')+dot(16+i*24,5,1,'#10141d')));
const speaker=tile(69,92,
 '<defs><radialGradient id="cone"><stop stop-color="#161725"/><stop offset=".3" stop-color="#181729"/><stop offset=".75" stop-color="#343444"/><stop offset=".9" stop-color="#070917"/><stop offset="1" stop-color="#252634"/></radialGradient></defs>'+
 '<path d="M2 6L11 1H57L67 7V81L54 90H9L2 85Z" fill="url(#metal)" stroke="#070811" stroke-width="2"/>'+
 '<path d="M6 7H56V87H6Z" fill="#181825" stroke="#0b0b13" stroke-width="2"/>'+
 '<path d="M59 11L64 13V77L59 81Z" fill="#12111c"/>'+
 '<path d="M11 11H51L43 29H19Z" fill="#050712" stroke="#474756"/>'+
 '<path d="M14 13H48L40 18H22Z" fill="#393b48"/>'+
 repeat(4,i=>pathline('M'+(20+i*7)+' 13v12','#121322',1))+
 dot(31,55,23,'#080813')+dot(31,55,21,'url(#cone)')+dot(31,55,7,'#090915')+
 pathline('M18 41Q33 29 45 42M8 85H54M57 8V79','#626579',.9)+
 repeat(4,i=>dot(9+44*(i%2),10+72*(i>>1),1.35,'#777687'))+
 '<path d="M29 78l2 2 3-2-3 6Z" fill="#e8c28b"/>');
const head=tile(54,48,
 '<path d="M8 3H46V10H33V16L46 24V32H8V23L21 16V10H8Z" fill="url(#metal)" stroke="#070b14" stroke-width="2"/>'+
 '<path d="M13 24L7 31V39Q27 52 47 39V31L41 24Z" fill="#1e202f" stroke="#070a14" stroke-width="2"/>'+
 '<ellipse cx="27" cy="38" rx="19" ry="7" fill="#121525" stroke="#727587" stroke-width="1.5"/>'+
 pathline('M10 28H44M14 24H40M17 20H37','#505367',1.25)+dot(14,7,2,'#a0917d')+dot(40,7,2,'#a0917d'));
const beam=tile(86,146,
 '<defs><linearGradient id="mist" x2="0" y2="1"><stop stop-color="white" stop-opacity=".94"/><stop offset=".32" stop-color="white" stop-opacity=".44"/><stop offset="1" stop-color="white" stop-opacity="0"/></linearGradient></defs>'+
 repeat(12,i=>'<path d="M'+(34+i*.65)+' 1h'+(18-1.3*i)+'L'+(85-2.8*i)+' 145H'+(1+2.8*i)+'Z" fill="url(#mist)" opacity=".10"/>')+
 '<path d="M36 1H39L25 138H17ZM46 1H50L74 145H59Z" fill="url(#mist)" opacity=".24"/>');
const flare=tile(80,64,
 '<defs><radialGradient id="halo"><stop stop-color="#fff"/><stop offset=".15" stop-color="#fff" stop-opacity=".78"/><stop offset=".46" stop-color="#fff" stop-opacity=".23"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>'+
 dot(40,32,31,'url(#halo)')+'<path d="M1 32L38 30L40 13L42 30L79 32L42 34L40 51L38 34Z" opacity=".74" fill="white"/>');
// Pack small pieces under the truss. The cone sets the shelf height.
const edge=ax, shelf=ay;
ax=12; ay+=120;
const lens=tile(32,12,'<ellipse cx="16" cy="6" rx="15" ry="5" fill="#fff"/>');
const pixel=tile(10,7,'<rect x="1" y="1" width="8" height="5" rx="1.2" fill="#fff"/>');
const foil=tile(10,18,'<path d="M3 1L9 3L6 10L8 17L1 14L2 7Z" fill="#fff"/><path d="M2 7L6 10L8 17L1 14Z" fill="#a0abc4"/>');
const diode=tile(38,38,'<circle cx="19" cy="19" r="17" fill="none" stroke="white" stroke-width="1.3" stroke-dasharray="6 2"/>'+dot(19,19,5,'url(#halo)'));
ax=edge; ay=shelf;
const badge=tile(60,52,'<path d="M2 7L12 2H48L58 8V31L30 50L2 31Z" fill="#11101c" stroke="#060812" stroke-width="2"/>'+
 '<path d="M5 9L14 5H46L55 9V29L30 46L5 29Z" fill="none" stroke="#797276" stroke-width="1.4"/>'+
 '<path d="M11 13L24 24L30 8L36 24L49 13L42 32H18Z" fill="#efe1bc"/><path d="M23 35H37L30 40Z" fill="#c78347"/>'+dot(11,12,2,'#ebae64')+dot(49,12,2,'#ebae64'));
const pennant=tile(26,79,'<path d="M1 1H25L22 77L13 64L3 75Z" fill="#dcdfe6"/><path d="M4 4L22 5L19 66L13 56L6 63Z" fill="#181729"/><path d="M15 10L6 35L13 34L10 50L21 26L14 27Z" fill="#fff"/>');
const ray=tile(9,146,'<path d="M4 1H5L9 145H0Z" fill="url(#mist)" opacity=".4"/>'+
 '<path d="M4 1H5L5.8 145H3.2Z" fill="url(#mist)"/>');
const spot=tile(46,38,'<g transform="translate(23 19) scale(1.15 1)">'+dot(0,0,18,'url(#halo)')+'</g>');
svg+='</svg>';
const indices={cable,wire,grip,cord,lamp,glow,spar,ribbon,spark,sign,hook,broken,glint,arc,truss,speaker,head,beam,flare,lens,pixel,foil,diode,badge,pennant,ray,spot};
for(let i=0;i<a.length;i++)for(let j=0;j<i;j++){
 const [x,y,w,h]=a[i],[u,v,r,t]=a[j];
 if(!(x+w+3<=u||u+r+3<=x||y+h+3<=v||v+t+3<=y))throw Error('Overlapping sprites '+i+'/'+j);
}
(async()=>{
 const png=await sharp(Buffer.from(svg)).png({compressionLevel:9}).toBuffer();
 const rgba=await sharp(png).ensureAlpha().raw().toBuffer();
 const sprites={};
 for(const [name,i] of Object.entries(indices)){
  const [x,y,w,h]=a[i], n=i===cable?18:i===wire?16:1;
  const slices=[];
  for(let j=0;j<n;j++){
   const l=Math.round(j*w/n),r=Math.round((j+1)*w/n);
   let top=h,bottom=0;
   for(let yy=0;yy<h;yy++)for(let xx=Math.max(0,l-2);xx<Math.min(w,r+2);xx++){
    if(rgba[((yy+y)*W+x+xx)*4+3]){top=Math.min(top,yy);bottom=Math.max(bottom,yy+1)}
   }
   if(!bottom)continue;
   const t=Math.max(0,top-3),b=Math.min(h,bottom+3);
   slices.push([l,t,r-l,b-t]);
  }
  if(!slices.length)throw Error('Empty sprite '+name);
  sprites[name]={box:a[i],slices};
 }
 const digest=createHash('sha256').update(png).digest('hex');
 emit('atlas.png',png);
 emit('atlas.json',JSON.stringify({version:1,width:W,height:H,sha256:digest,sprites},null,2)+'\n');
 console.log('foreground atlas',W,H,Object.keys(sprites).length,png.length,digest);
})().catch(e=>{console.error(e);process.exitCode=1});
