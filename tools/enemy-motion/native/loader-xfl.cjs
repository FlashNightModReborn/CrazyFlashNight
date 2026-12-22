'use strict';
const {fs,path,sha256}=require('./common.cjs');
const escape=text=>text.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;');
function prepareLoaderXfl(repo,out){
  const canonical=path.join(repo,'scripts/TestLoader'),destination=path.join(out,'contract-xfl');
  fs.mkdirSync(destination,{recursive:true});
  let dom=fs.readFileSync(path.join(canonical,'DOMDocument.xml'),'utf8');
  dom=dom.replace(/\bwidth="[^"]*"/,'width="1024"').replace(/\bheight="[^"]*"/,'height="576"')
    .replace(/\bcurrentTimeline="[^"]*"/,'currentTimeline="0"').replace(/\sframeRate="[^"]*"/,'');
  dom=dom.replace('<DOMDocument ','<DOMDocument frameRate="30" ')
    .replace(/<symbols>[\s\S]*?<\/symbols>/,'<symbols/>')
    .replace(/<elements>[\s\S]*?<\/elements>/g,'<elements/>');
  const include=path.relative(destination,path.join(repo,'scripts/TestLoader.as')).replaceAll('\\','/');
  if((dom.match(/#include\s+"\.\.\/TestLoader\.as"/g)||[]).length!==1)throw Error('Canonical loader include shape changed');
  dom=dom.replace(/#include\s+"\.\.\/TestLoader\.as"/,'#include "'+include+'"');
  const swf=path.join(out,'TestLoader.swf');
  let settings=fs.readFileSync(path.join(canonical,'PublishSettings.xml'),'utf8');
  settings=settings.replace(/<flashFileName>[\s\S]*?<\/flashFileName>/,'<flashFileName>'+escape(swf.replaceAll('\\','/'))+'</flashFileName>')
    .replace(/<defaultNames>1<\/defaultNames>/,'<defaultNames>0</defaultNames>').replace(/<flashDefaultName>1<\/flashDefaultName>/,'<flashDefaultName>0</flashDefaultName>')
    .replace(/<PackagePaths>[\s\S]*?<\/PackagePaths>/,'<PackagePaths>'+escape(path.join(repo,'scripts/类定义').replaceAll('\\','/'))+';</PackagePaths>')
    .replace(/<html>1<\/html>/,'<html>0</html>').replace(/<OmitTraceActions>[^<]*<\/OmitTraceActions>/,'<OmitTraceActions>0</OmitTraceActions>');
  const files={'DOMDocument.xml':Buffer.from(dom),'PublishSettings.xml':Buffer.from(settings),
    'EnemyMotionNative.xfl':fs.readFileSync(path.join(canonical,'TestLoader.xfl'))};
  const identities=[];for(const [name,bytes]of Object.entries(files)){const file=path.join(destination,name);fs.writeFileSync(file,bytes);identities.push({path:path.relative(repo,file).replaceAll('\\','/'),sha256:sha256(bytes)});}
  // CS6 resolves class #include "../macros/..." against the FLA directory.
  // Recreate that relative path and bind every generated source to this run.
  const macroDir=path.join(out,'macros'),source=path.join(repo,'scripts/macros');
  fs.mkdirSync(macroDir);
  // BulletInitializer also includes STATE_LOCK_SHOOTER from its component-local folder.
  const component=path.join(repo,'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/macros');
  for(const directory of [source,component])for(const entry of fs.readdirSync(directory).filter(name=>name.endsWith('.as')).sort()){
    const bytes=fs.readFileSync(path.join(directory,entry)),file=path.join(macroDir,entry);
    if(fs.existsSync(file)){
      if(!fs.readFileSync(file).equals(bytes))throw Error('Conflicting relative macro: '+entry);
      continue;
    }
    fs.writeFileSync(file,bytes);
    identities.push({path:path.relative(repo,file).replaceAll('\\','/'),sha256:sha256(bytes)});
  }
  return {target:path.relative(repo,path.join(destination,'EnemyMotionNative.xfl')).replaceAll('\\','/'),
    swf:path.relative(repo,swf).replaceAll('\\','/'),width:1024,height:576,frameRate:30,files:identities,status:'PREPARED_NOT_RUN'};
}
module.exports={prepareLoaderXfl};
