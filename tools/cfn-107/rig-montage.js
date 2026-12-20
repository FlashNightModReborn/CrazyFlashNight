'use strict';
// Repeatable geometry comparison from the production rig source port. This is
// not a render of author artwork and cannot sign off CS6 layer order or anatomy.
const fs=require('node:fs');
const path=require('node:path');
const {environment}=require('./rig-tests');
const destination=process.argv[2];
if(!destination)throw Error('Usage: node tools/cfn-107/rig-montage.js <output.svg>');
const e=environment(),width=1440,height=670;
const panels=[];
const format=x=>Math.round(x*100)/100;
function panel(angle,mirror,kick,index){
 const f=e.fixture();e.c.goal=angle;
 f.unit._matrix.a=mirror?-1:1;
 f.rig.applyPose();
 if(kick)f.man.commitGunPoseShot('长枪',f.unit.长枪,f.man.__gunPoseToken,1);
 const col=index%5,row=Math.floor(index/5),ox=col*284+24,oy=row*270+115;
 const flip=mirror?-1:1,scale=1.45;
 const pt=(x,y)=>[format(ox+125+x*scale*flip),format(oy+115+(y+100)*scale)];
 const line=(x1,y1,x2,y2,color,w=6)=>{const a=pt(x1,y1),b=pt(x2,y2);return `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="${color}" stroke-width="${w}" stroke-linecap="round"/>`;};
 const circle=(x,y,r,color)=>{const p=pt(x,y);return `<circle cx="${p[0]}" cy="${p[1]}" r="${r}" fill="${color}"/>`;};
 let svg=`<rect x="${ox-7}" y="${oy-36}" width="274" height="252" rx="12" fill="#182438"/><text x="${ox+8}" y="${oy-11}" class="panel">${angle}° · ${mirror?'镜像':'正向'}${kick?' · 提交后坐':''}</text>`;
 const body=f.man.身体._matrix;
 svg+=line(body.tx,body.ty+20,body.tx,body.ty-15,'#6d809b',18);
 svg+=circle(f.man.头._matrix.tx,f.man.头._matrix.ty-8,15,'#6d809b');
 for(const [arm,solved,color] of [[f.rig._leftArm,f.rig._leftSolve,'#b885f4'],[f.rig._rightArm,f.rig._rightSolve,'#4fc3d9']]){
  svg+=line(arm.sx,arm.sy,solved.elbowX,solved.elbowY,color);
  svg+=line(solved.elbowX,solved.elbowY,solved.wristX,solved.wristY,color);
  svg+=circle(arm.sx,arm.sy,4,'#fff')+circle(solved.elbowX,solved.elbowY,4,'#fff');
 }
 const muzzle={x:0,y:0};f.skin.枪口位置.localToGlobal(muzzle);f.man.globalToLocal(muzzle);
 const gun=f.man.枪._matrix;
 svg+=line(gun.tx,gun.ty,muzzle.x,muzzle.y,'#f0bb57',7)+circle(muzzle.x,muzzle.y,4,'#fff');
 const bore=(f.man.__gunAimBasis.bindBoreAngle+f.man.__gunAimBasis.appliedAngle*Math.PI/180);
 svg+=line(muzzle.x,muzzle.y,muzzle.x+16*Math.cos(bore),muzzle.y+16*Math.sin(bore),'#f0bb57',2);
 const shifted=Math.hypot(f.rig._shared.dx,f.rig._shared.dy);
 svg+=`<text x="${ox+8}" y="${oy+201}" class="note">共享握点平移 ${format(shifted)} px · ready ${f.man.__gunPoseProbe.ready}</text>`;
 return svg;
}
for(const [index,angle] of [-55,-30,0,30,55].entries())panels.push(panel(angle,false,false,index));
for(const [i,angle] of [-55,-30,0,30,55].entries())panels.push(panel(angle,true,true,i+5));
const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><style>text{font-family:Arial,'Noto Sans CJK SC',sans-serif;fill:#e5edf8}.panel{font-size:16px;font-weight:600}.note{font-size:11px;fill:#b4c2d6}</style><rect width="100%" height="100%" fill="#101827"/><text x="32" y="36" font-size="23">CFN-107 Cowboy 连续姿态 · 生产方法体离线几何对照</text><text x="32" y="65" font-size="14" fill="#b4c2d6">青色主臂 / 紫色支撑臂 / 金色枪与枪口。两手固定同枪握点，有限骨长；镜像不改变局部解。</text>${panels.join('')}<text x="32" y="651" font-size="13">证据等级：AS2 原方法体 + 显式 Matrix / MovieClip 端口。非真实美术渲染，非 CS6 / FP20、层序或人体观感通过。</text></svg>`;
fs.mkdirSync(path.dirname(path.resolve(destination)),{recursive:true});fs.writeFileSync(destination,svg);
console.log(JSON.stringify({artifact:destination,width,height,evidence:'production-source geometry port; not native artwork'}));
