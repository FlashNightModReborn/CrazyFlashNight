// 深入禁区静景与天空盒共用 CS6 的位图格式、位置和发布模板。
'use strict';
const fs=require('node:fs'), path=require('node:path'), zlib=require('node:zlib');
const sharp=require('sharp');
const ROOT=path.resolve(__dirname,'../..');
const profile=fs.readFileSync(path.join(ROOT,'flashswf/backgrounds/cf6/CF6_A01_BG/PublishSettings.xml'),'utf8')
 .replace(/\r\n/g,'\n').replace(/<TemplateFileName>[^<]*<\/TemplateFileName>/,'<TemplateFileName></TemplateFileName>');
// XFL 的无损位图缓存与 LIBRARY 同源，存预乘 ARGB。每块最多 2048 字节。
async function media(png){
 const {data,info:{width:w,height:h}}=await sharp(png).ensureAlpha().raw().toBuffer({resolveWithObject:true});
 const head=Buffer.alloc(26); head[0]=3; head[1]=5;
 head.writeUInt16LE(w*4,2); head.writeUInt16LE(w,4); head.writeUInt16LE(h,6);
 head.writeUInt32LE(w*20,12);head.writeUInt32LE(h*20,20);head[25]=1;
 for(let i=0;i<data.length;i+=4){
  const a=data[i+3];if(a<255)head[24]=1;
  data[i+3]=Math.round(data[i+2]*a/255);data[i+2]=Math.round(data[i+1]*a/255);
  data[i+1]=Math.round(data[i]*a/255);data[i]=a;
 }
 const compressed=zlib.deflateSync(data,{level:9}),chunks=[head];
 for(let i=0;i<compressed.length;i+=2048) {
  const chunk=compressed.subarray(i,i+2048),size=Buffer.alloc(2);size.writeUInt16LE(chunk.length);
  chunks.push(size,chunk);
 }
 chunks.push(Buffer.alloc(2));
 return {bytes:Buffer.concat(chunks),w,h};
}
const ns='xmlns="http://ns.adobe.com/xfl/2008/"';
const layer=(name,elements,as='')=>'  <DOMLayer name="'+name+'" color="#5599BB"><frames><DOMFrame index="0" duration="1" keyMode="9728">'+
 (as?'<Actionscript><script><![CDATA['+as+']]></script></Actionscript>':'')+
 '<elements>'+elements+'</elements></DOMFrame></frames></DOMLayer>\n';
const bitmap=(asset,x,y)=>'<DOMBitmapInstance libraryItemName="'+asset+'"><matrix><Matrix tx="'+x+'" ty="'+y+'"/></matrix></DOMBitmapInstance>';

module.exports={profile,media,ns,layer,bitmap};
