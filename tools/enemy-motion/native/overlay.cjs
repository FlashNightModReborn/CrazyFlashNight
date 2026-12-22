'use strict';
const {fs,path,sha256,frozenFile,listFiles,inside}=require('./common.cjs');
const {closing}=require('../source-adapter.cjs');
const {buildLocalMinimumBody}=require('../local-minimum.cjs');

// Preserve unrelated XML bytes and authored CDATA. Track frame/layer nesting;
// repeated frame indices in unrelated layers are different consumers.
function scripts(xml){const stack=[],result=[];let pos=0;
  while(pos<xml.length){const start=xml.indexOf('<',pos);if(start<0)break;
    if(xml.startsWith('<![CDATA[',start)){const end=xml.indexOf(']]>',start+9);if(end<0)throw Error('Unclosed CDATA');
      if(stack.at(-1)?.name==='script'){const frame=[...stack].reverse().find(x=>x.name==='DOMFrame'),layer=[...stack].reverse().find(x=>x.name==='DOMLayer');
        result.push({start:start+9,end,body:xml.slice(start+9,end),frame0:frame?.index,layer:layer?.layer});}pos=end+3;continue;}
    if(xml.startsWith('<!--',start)){const end=xml.indexOf('-->',start+4);if(end<0)throw Error('Unclosed comment');pos=end+3;continue;}
    let quote='',end=start+1;for(;end<xml.length;end++){const c=xml[end];if(quote){if(c===quote)quote='';}else if(c==='"'||c==="'")quote=c;else if(c==='>')break;}
    if(end>=xml.length)throw Error('Unclosed XML tag');const tag=xml.slice(start,end+1),match=/^<\/?([\w:.-]+)/.exec(tag);
    if(match){if(tag[1]==='/'){const popped=stack.pop();if(popped?.name!==match[1])throw Error('XML nesting mismatch');}
      else if(!/\/\s*>$/.test(tag)){const frame=/\bindex="(\d+)"/.exec(tag),layer=/\bname="([^"]*)"/.exec(tag);
        stack.push({name:match[1],index:frame?Number(frame[1]):undefined,layer:layer?.[1]});}}pos=end+1;}
  if(stack.length)throw Error('Unclosed XML element');return result;}
function instrumentXml(xml,asset,variant){const expected=new Set(asset.frames0),matches=scripts(xml).filter(row=>expected.has(row.frame0)
  &&(variant!=='candidate'?/移动距离\s*=\s*Math\.abs/.test(row.body)&&/Z轴坐标\s*=/.test(row.body):/GroundTargetMotion\.followEnemyAxes\s*\(/.test(row.body)));
  const counts=new Map(),changes=[];for(const row of matches){counts.set(row.frame0,(counts.get(row.frame0)||0)+1);
    const calls=[...row.body.matchAll(/onClipEvent\s*\(\s*load\s*\)\s*\{/g)];const direct=variant==='candidate'&&calls.length===0;if(!direct&&calls.length!==1)throw Error('Expected one load event at '+asset.path+':'+row.frame0);
    const open=direct?-1:row.body.indexOf('{',calls[0].index),end=direct?row.body.length:closing(row.body,open,'{','}');
    const label=path.basename(asset.path,'.xml').replace(/[^A-Za-z0-9_-]/g,'_')+':'+row.frame0;
    const before='\n   var __emDiagnosticAction:MovieClip = '+(direct?'this':'_parent')+';\n'+
      '   _global.org.flashNight.neur.Server.CombatMotionTelemetry.observeEnemyMotion("raw-entry:'+label+'",__emDiagnosticAction,__emDiagnosticAction.enemyMotionOwner,undefined);\n   try {\n';
    const after='\n   } finally {\n'+
      '      _global.org.flashNight.neur.Server.CombatMotionTelemetry.observeEnemyMotion("raw-exit:'+label+'",__emDiagnosticAction,__emDiagnosticAction.enemyMotionOwner,undefined);\n   }\n';
    const originalBody=row.body.slice(open+1,end);
    const executedBody=variant==='local-guard'?buildLocalMinimumBody(originalBody):originalBody;
    const body=row.body.slice(0,open+1)+before+executedBody+after+row.body.slice(end);
    changes.push({...row,replacement:body,label,originalScriptSha256:sha256(row.body),instrumentedScriptSha256:sha256(body)});}
  for(const frame of expected)if(counts.get(frame)!==1)throw Error('Consumer cardinality is not one: '+asset.path+':'+frame+' found '+(counts.get(frame)||0));
  let output=xml;for(const change of [...changes].sort((a,b)=>b.start-a.start))output=output.slice(0,change.start)+change.replacement+output.slice(change.end);
  scripts(output);return {output,consumers:changes.map(({frame0,layer,label,originalScriptSha256,instrumentedScriptSha256})=>({frame0,layer,label,originalScriptSha256,instrumentedScriptSha256}))};}
function prepareOverlay(repo,out,p0,variant){if(!['baseline','candidate','local-guard'].includes(variant))throw Error('Unsupported integration variant');
  const root=path.join(out,'overlay'),assets=[];for(const asset of p0.assets){const bytes=variant!=='candidate'?frozenFile(repo,p0.baseline,asset.path):fs.readFileSync(path.join(repo,asset.path));
    const expected=variant!=='candidate'?asset.source_before_sha256:asset.source_after_sha256;
    if(sha256(bytes)!==expected)throw Error('P0 manifest/source drift: '+asset.path);
    const result=instrumentXml(bytes.toString('utf8'),asset,variant),destination=path.join(root,asset.path);
    if(!inside(root,destination))throw Error('Escaping overlay path');fs.mkdirSync(path.dirname(destination),{recursive:true});fs.writeFileSync(destination,result.output);
    assets.push({path:asset.path,sourceSha256:sha256(bytes),overlaySha256:sha256(Buffer.from(result.output)),consumers:result.consumers});}
  return {status:'PREPARED_NOT_RUN',variant,consumerCount:assets.reduce((sum,x)=>sum+x.consumers.length,0),assets};}
function materializeXfl(repo,out){const relative='flashswf/arts/things5',source=path.join(repo,relative),dest=path.join(out,'xfl/things5'),swf=path.join(out,'enemy-motion-things5.swf');
  const files=listFiles(source),missing=[];if(!files.length||!fs.existsSync(path.join(source,'DOMDocument.xml')))throw Error('Full things5 XFL project unavailable');
  fs.mkdirSync(dest,{recursive:true});for(const file of files){const rel=path.relative(source,file),target=path.join(dest,rel);fs.mkdirSync(path.dirname(target),{recursive:true});
    const patched=path.join(out,'overlay',relative,rel);fs.copyFileSync(fs.existsSync(patched)?patched:file,target);}
  if(!fs.existsSync(path.join(dest,'things5.xfl')))missing.push('things5.xfl');
  const dom=fs.readFileSync(path.join(dest,'DOMDocument.xml'),'utf8');
  for(const m of dom.matchAll(/<Include\b[^>]*\bhref="([^"]+)"/g)){const decoded=m[1].replaceAll('&amp;','&').replaceAll('&quot;','"');if(!fs.existsSync(path.join(dest,'LIBRARY',decoded)))missing.push('LIBRARY/'+decoded);}
  for(const m of dom.matchAll(/\b(?:bitmapDataHRef|soundDataHRef|videoDataHRef)="([^"]+)"/g)){const decoded=m[1].replaceAll('&amp;','&');if(!fs.existsSync(path.join(dest,'bin',decoded)))missing.push('bin/'+decoded);}
  const settings=path.join(dest,'PublishSettings.xml');if(!fs.existsSync(settings))missing.push('PublishSettings.xml');else{
    const xml=fs.readFileSync(settings,'utf8').replace(/<flashFileName>[\s\S]*?<\/flashFileName>/,'<flashFileName>'+swf.replaceAll('\\','/').replaceAll('&','&amp;').replaceAll('<','&lt;')+'</flashFileName>')
      .replace(/<defaultNames>1<\/defaultNames>/,'<defaultNames>0</defaultNames>').replace(/<flashDefaultName>1<\/flashDefaultName>/,'<flashDefaultName>0</flashDefaultName>').replace(/<html>1<\/html>/,'<html>0</html>');fs.writeFileSync(settings,xml);}
  return {status:missing.length?'BLOCKED_MISSING_XFL_INPUTS':'PREPARED_NOT_RUN',directory:dest,target:path.join(dest,'things5.xfl'),swf,missing,
    files:listFiles(dest).map(file=>({path:path.relative(dest,file).replaceAll('\\','/'),sha256:sha256(fs.readFileSync(file))})),productionConsumerClosure:'NOT_RUN'};}
module.exports={scripts,instrumentXml,prepareOverlay,materializeXfl};
