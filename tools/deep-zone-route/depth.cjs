// 既有天空盒的坐标以地平线为 Y=0，SVG 作者坐标以场景左上为零点。
// 每层都是独立、单帧、透明的矢量原稿。缩放时只重烘原稿。
'use strict';
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),crypto=require('node:crypto');
const {defs}=require('./drawing.cjs');
const {district}=require('./distant.cjs');
const {cut}=require('./street.cjs');
const width=1792,height=272,horizon=130;
const keys=['city','apron','refinery','grid','ramp'];
const titles=['远城','坠机街区','精炼厂','输电站','运输高架'];
function city(){
 // B03b 的同一座城。只取远楼、倾斜建筑、烟囱与雾。旧电塔、桥面和 HK 残骸留在 07。
 const src='../deep-zone-s06/art',key='parts/04-city.svg';
 const bytes=fs.readFileSync(path.join(__dirname,src,key));
 const sha=crypto.createHash('sha256').update(bytes).digest('hex');
 assert.equal(sha,require(src+'/manifest.json').files[key]);
 const original=bytes.toString('utf8');
 const start=original.indexOf('<defs>'),end=original.indexOf('<g transform="translate(599,249) rotate(-10)');
 assert.ok(start>0 && end>start && original.slice(start,end).includes('fill="url(#dz_04_city_DZ_Light)"'));
 const skyline=original.slice(start,end).replace('translate(-105,-130)','translate(-66 16) scale(.714 .618)');
 assert.ok(skyline.includes('id="dz_04_city_city"')&&skyline.includes('scale(.714 .618)'));
 return skyline+'</g></g>';
}
function surface(n){
 assert.ok(Number.isInteger(n)&&n>=0&&n<keys.length);
 const svg=`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" stroke-linejoin="round" stroke-linecap="round">`+
  (n===0?city():'<defs>'+defs+'</defs>'+district(n))+'</svg>\n';
 return {name:'gk24_dz_'+keys[n],label:titles[n],size:[width,height],rate:n===0?3:2,svg};
}
const surfaces=room=>[surface(0),surface(room)];
module.exports={horizon,cut,surfaces,surface};
