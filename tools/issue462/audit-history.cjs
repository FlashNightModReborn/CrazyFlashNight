#!/usr/bin/env node
'use strict';
// Read-only archaeology. Reads Git objects; never writes or patches SWF bytes.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const {execFileSync} = require('child_process');
const {parseSwf} = require('../swf-metadata');
const root = path.resolve(__dirname,'../..');
const baseline = '2cfc5a737b7247e07d3fb9bcf817cb05bb4a8d95';
const historical = 'c0b2748a4a22589760204827cf523fb4f994d877';
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const git = (...args) => execFileSync('git',args,{cwd:root,maxBuffer:32*1024*1024});
function read(ref,file) { return git('show',ref+':'+file); }
function cstring(buf,p) {
  const end=buf.indexOf(0,p);
  if(end<0) throw Error('Unterminated string');
  return {value:buf.toString('utf8',p,end),next:end+1};
}
function rootActions(raw) {
  const body=raw.toString('ascii',0,3)==='CWS'?zlib.inflateSync(raw.subarray(8)):raw.subarray(8);
  const rows=[];
  let off=Math.ceil((5+(body[0]>>3)*4)/8)+4,frame=0;
  while(off<body.length) {
    const h=body.readUInt16LE(off);off+=2;const code=h>>6;let size=h&63;
    if(size===63){size=body.readUInt32LE(off);off+=4;}
    if(off+size>body.length) throw Error('Invalid tag bounds');
    if(code===12) rows.push({frame,offset:off,bytes:body.subarray(off,off+size)});
    off+=size;if(code===1) ++frame;if(code===0) break;
  }
  return rows;
}
// Symbolic inspection of straight-line root actions only. Functions are skipped,
// unsupported opcodes invalidate the stack. This is not an AVM1 runtime emulator.
function rootCalls(buf) {
  let off=0,pool=[],stack=[],reads=[],calls=[],listing=[];
  const pop=()=>stack.length?stack.pop():{unknown:true};
  while(off<buf.length) {
    const at=off,code=buf[off++];if(!code) break;
    let rec=Buffer.alloc(0);
    if(code>=128){const len=buf.readUInt16LE(off);off+=2;rec=buf.subarray(off,off+len);off+=len;}
    let detail;
    if(code===0x88){pool=[];let p=2;for(let i=0;i<rec.readUInt16LE(0);i++){const s=cstring(rec,p);pool.push(s.value);p=s.next;}detail=pool;}
    else if(code===0x96){let p=0;detail=[];while(p<rec.length){const type=rec[p++];let value;
      if(type===0){const s=cstring(rec,p);value=s.value;p=s.next;}
      else if(type===8)value=pool[rec[p++]];
      else if(type===9){value=pool[rec.readUInt16LE(p)];p+=2;}
      else if(type===7){value=rec.readInt32LE(p);p+=4;}
      else if(type===1){value=rec.readFloatLE(p);p+=4;}
      else if(type===2)value=null;
      else if(type===3)value={undefined:true};
      else if(type===4){value={register:rec[p++]};}
      else if(type===5)value=!!rec[p++];
      else if(type===6){value={doubleBytes:rec.subarray(p,p+8).toString('hex')};p+=8;}
      else throw Error('Unknown push type '+type);
      stack.push(value);detail.push(value);
    }}
    else if(code===0x1c){const value=pop();stack.push({variable:value});if(typeof value==='string'&&/^Cfx/.test(value))reads.push({at,name:value});}
    else if(code===0x4e){const name=pop(),owner=pop();stack.push({owner,member:name});}
    else if(code===0x17)pop();
    else if(code===0x87){detail={register:rec[0]};}
    else if(code===0x52){const method=pop(),receiver=pop(),count=pop();let args=[];
      if(Number.isInteger(count)&&count>=0&&count<20) for(let i=0;i<count;i++)args.push(pop());
      if(receiver&&typeof receiver.variable==='string'&&/^Cfx/.test(receiver.variable)) calls.push({at,receiver:receiver.variable,method,count,args});
      stack.push({call:true});detail={receiver,method,count};
    }
    else if(code===0x8e||code===0x9b){let p=cstring(rec,0).next;const n=rec.readUInt16LE(p);p+=code===0x8e?5:2;
      for(let i=0;i<n;i++){if(code===0x8e)++p;p=cstring(rec,p).next;}
      off+=rec.readUInt16LE(p);stack.push({function:true});
    }
    else stack=[];
    if(buf.length<256) listing.push({at,opcode:'0x'+code.toString(16),detail});
  }
  return {cfxReads:reads,cfxCalls:calls,smallBlockDisassembly:listing};
}
function artifact(ref,file) {
  const raw=read(ref,file),meta=parseSwf(raw);
  return {ref,path:file,sha256:meta.sha256,bytes:meta.bytes,signature:meta.signature,
    cfxClasses:meta.classes.filter(c=>/^Cfx/.test(c.fqn)),maxFunction:meta.functions[0],
    rootDoActions:rootActions(raw).map(a=>({frame:a.frame,bodyOffset:a.offset,bytes:a.bytes.length,
      sha256:hash(a.bytes),...rootCalls(a.bytes)}))};
}
if (require.main === module) {
const classes=['CfxBoot','CfxSalvoPatch','CfxA24Patch','CfxXl2Patch','CfxRocketTrailPatch','CfxBeamLightningPatch','CfxSbcPatch','CfxSbcDiag'];
const inventory=classes.map(name=>{
  const file='scripts/类定义/'+name+'.as',raw=read(baseline,file),text=raw.toString('utf8').replace(/^\uFEFF/,'');
  const matches=[...text.matchAll(/(?:public\s+|private\s+)?(?:static\s+)?function\s+([\w\u0080-\uffff]+)\s*\(/g)];
  return {name,path:file,sha256:hash(raw),bytes:raw.length,lines:text.split('\n').length,
    staticFields:[...text.matchAll(/static\s+var\s+([^;\n]+)/g)].map(m=>m[1]),
    methods:matches.map((m,i)=>{const end=i+1<matches.length?matches[i+1].index:text.length,body=text.slice(m.index,end);
      return {name:m[1],line:text.slice(0,m.index).split('\n').length,lastLine:text.slice(0,end).split('\n').length,
        bytes:Buffer.byteLength(body),uses:{root:/_root/.test(body),global:/_global/.test(body),
        frameDriver:/onEnterFrame/.test(body),wallClock:/getTimer|setInterval/.test(body),
        movieClip:/createEmptyMovieClip|attachMovie|removeMovieClip/.test(body),
        sound:/Sound|sound|Audio/.test(body),persistentWrite:/SharedObject|\.flush\(/.test(body)}};})};
});
const artifacts=[artifact(historical,'scripts/asLoaderLogic.swf'),artifact(baseline,'scripts/asLoaderLogic.swf')];
const result={schema:'cfn462-history.v1',baseline,baselineTree:git('rev-parse',baseline+'^{tree}').toString().trim(),historical,
  scope:'read_only_git_source_and_avm1_structure; not runtime execution; compiler invocation not reconstructed',inventory,artifacts};
const output=process.argv[2];
if(output){fs.mkdirSync(path.dirname(path.resolve(output)),{recursive:true});fs.writeFileSync(output,JSON.stringify(result,null,2)+'\n');}
console.log(JSON.stringify({baseline,classes:inventory.length,methods:inventory.reduce((n,c)=>n+c.methods.length,0),
  artifacts:artifacts.map(a=>({ref:a.ref,sha256:a.sha256,bytes:a.bytes,cfxClasses:a.cfxClasses.length,
    cfxRootCalls:a.rootDoActions.flatMap(x=>x.cfxCalls)}))},null,2));

}
module.exports = {rootActions, rootCalls};
