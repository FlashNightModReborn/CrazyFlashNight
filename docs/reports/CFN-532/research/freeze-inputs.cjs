'use strict';
// Build/verify the observed source closure. Git is needed only to BUILD a
// snapshot; verification and all replays work without .git or network access.
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
const COMMIT='7dec25f1acabc77ae7a2dad04075d83f9700a5bf',TREE='86002e46e162730961598399502d3df233e17bb6';
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const args={};for(let i=2;i<process.argv.length;i+=2)args[process.argv[i].replace(/^--/,'')]=process.argv[i+1];
if(!args['game-root']||!args.manifest)throw Error('Required --game-root /source --manifest /manifest.json; build additionally --trace-dir /traces [--copy-to /snapshot]; verify --verify true');
const root=path.resolve(args['game-root']),manifestPath=path.resolve(args.manifest);
function safe(p){if(path.isAbsolute(p)||p.split(/[\\/]/).includes('..'))throw Error('Unsafe path '+p);return p;}
if(args.verify){
 const m=JSON.parse(fs.readFileSync(manifestPath,'utf8'));let bytes=0;
 for(const f of m.files){const b=fs.readFileSync(path.join(root,safe(f.path)));if(hash(b)!==f.sha256||b.length!==f.size)throw Error('Input mismatch '+f.path);bytes+=b.length;}
 process.stdout.write(JSON.stringify({verified:m.files.length,bytes,commit:m.commit,tree:m.tree})+'\n');
}else{
 if(!args['trace-dir'])throw Error('Build requires --trace-dir');
 const traceDir=path.resolve(args['trace-dir']),names=new Set();
 for(const file of fs.readdirSync(traceDir).filter(f=>/^trace-.*\.json$/.test(f))){
  const t=JSON.parse(fs.readFileSync(path.join(traceDir,file),'utf8'));for(const f of t.files||[])names.add(safe(f.path));
 }
 const extra=[
  'AGENTS.md','LICENSE','scripts/引擎/引擎_fs_随机数引擎.as',
  'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Queue/BulletQueueProcessor.as',
  'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Chain/ChainUnitManager.as',
  'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Lifecycle/ChainObjectLifecycle.as',
  'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Utils/ShootingAngleCalculator.as',
  'scripts/类定义/org/flashNight/arki/bullet/Factory/BulletFactory.as',
  'scripts/逻辑/战斗系统/战斗系统_fs_lsy_aka_重写子弹生成逻辑.as',
  'data/items/武器_长枪_压制机枪.xml','data/items/equipment_mods/高等材料_枪械专用.xml',
  'data/stages/books/cowboy-test.json',
  'flashswf/arts/things/LIBRARY/1.枪械相关/长枪/枪-长枪-M134.xml',
  'flashswf/arts/things/LIBRARY/1.枪械相关/长枪/枪-长枪-M4A1.xml',
  'flashswf/arts/things/LIBRARY/1.枪械相关/长枪/枪-长枪-AK47.xml',
  'flashswf/arts/new/素材库-地图元件/LIBRARY/健身房沙袋.xml',
  'flashswf/arts/new/素材库-地图元件/LIBRARY/sprite/透明控件.xml',
  'flashswf/arts/new/素材库-地图元件/LIBRARY/shape/Symbol 482.xml'
 ];
 for(const p of extra)names.add(p);
 const git=(a)=>cp.execFileSync('git',a,{cwd:root,maxBuffer:64*1024*1024});
 const actual=git(['rev-parse',COMMIT+'^{tree}']).toString().trim();if(actual!==TREE)throw Error('Frozen tree mismatch');
 const blobs=new Map(git(['ls-tree','-r','-z',COMMIT]).toString('utf8').split('\0').filter(Boolean).map(x=>{
  const tab=x.indexOf('\t');return [x.slice(tab+1),x.slice(0,tab).split(' ')[2]];
 }));
 const files=[];
 for(const p of [...names].sort()){
  if(!blobs.has(p))throw Error('Observed nonbaseline file '+p);
  const b=git(['show',COMMIT+':'+p]),working=path.join(root,p);
  if(fs.existsSync(working)&&hash(fs.readFileSync(working))!==hash(b))throw Error('Working source changed '+p);
  if(args['copy-to']){const dest=path.join(path.resolve(args['copy-to']),p);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,b);}
  files.push({path:p,gitBlob:blobs.get(p),size:b.length,sha256:hash(b),role:extra.includes(p)?'static-or-asset-and-runtime-input':'observed-runtime-read'});
 }
 const m={schema:'cfn532-frozen-input-closure-v1',commit:COMMIT,tree:TREE,files,
  notes:['Source-only snapshot; no production SWF/FLA or executable game.','Recorded Node source-body ports are not an AVM1 emulator.','R0 and task-input records are research artifacts, not files from the baseline tree.']};
 fs.mkdirSync(path.dirname(manifestPath),{recursive:true});fs.writeFileSync(manifestPath,JSON.stringify(m,null,2)+'\n');
 process.stdout.write(JSON.stringify({files:files.length,bytes:files.reduce((a,f)=>a+f.size,0),manifestSha256:hash(fs.readFileSync(manifestPath))})+'\n');
}
