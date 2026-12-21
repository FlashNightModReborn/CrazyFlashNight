// Frozen XFL nominal area parser. Display-tree/twip runtime behavior remains NOT_RUN.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
function readNormalGeometry(repo){
 const base='flashswf/arts/原版素材库-子弹/LIBRARY/',files=[];
 const read=p=>{files.push(base+p);return fs.readFileSync(path.join(repo,base+p),'utf8');};
 const attrs=s=>Object.fromEntries([...s.matchAll(/([\w:]+)="([^"]*)"/g)].map(m=>[m[1],m[2]]));
 function matrix(s){const x=s.match(/<Matrix\b([^>]*)\/?\s*>/),v=x?attrs(x[1]):{};return {a:+(v.a??1),b:+(v.b??0),c:+(v.c??0),d:+(v.d??1),tx:+(v.tx??0),ty:+(v.ty??0)};}
 const apply=(p,m)=>({x:m.a*p.x+m.c*p.y+m.tx,y:m.b*p.x+m.d*p.y+m.ty});
 const bullet=read('子弹-炮弹与爆炸组/普通子弹.xml');
 const area=[...bullet.matchAll(/<DOMSymbolInstance\b([^>]*)>([\s\S]*?)<\/DOMSymbolInstance>/g)].find(m=>attrs(m[1]).name==='area');
 assert.ok(area,'normal bullet area');
 const symbol=read(attrs(area[1]).libraryItemName+'.xml');
 const inner=symbol.match(/<DOMSymbolInstance\b([^>]*)>([\s\S]*?)<\/DOMSymbolInstance>/);assert.ok(inner);
 const leaf=read(attrs(inner[1]).libraryItemName+'.xml'),edge=leaf.match(/<Edge\b[^>]*\bedges="([^"]+)"/);assert.ok(edge);
 const re=/[!|]\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g;
 const ps=[...edge[1].matchAll(re)].map(m=>apply(apply({x:+m[1]/20,y:+m[2]/20},matrix(inner[2])),matrix(area[2])));
 assert.equal(edge[1].replace(re,'').trim(),'','unsupported curve; fail rather than guess');
 const box={left:Math.min(...ps.map(p=>p.x)),right:Math.max(...ps.map(p=>p.x)),top:Math.min(...ps.map(p=>p.y)),bottom:Math.max(...ps.map(p=>p.y))};
 assert.deepEqual(box,{left:-5,right:4.999847412109375,top:-5,bottom:4.999847412109375});
 return {box,files};
}
module.exports={readNormalGeometry};
