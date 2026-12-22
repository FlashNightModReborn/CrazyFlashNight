'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),cp=require('node:child_process');
const sha256=data=>crypto.createHash('sha256').update(data).digest('hex');
function readJson(file){return JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));}
function writeJson(file,value){fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n');}
function options(argv,allowed){const result={};for(let i=0;i<argv.length;i++){const key=argv[i];
  if(!allowed.includes(key)||i+1>=argv.length||argv[i+1].startsWith('--'))throw Error('Unknown or incomplete argument: '+key);
  if(Object.hasOwn(result,key.slice(2)))throw Error('Repeated argument: '+key);result[key.slice(2)]=argv[++i];}return result;}
function bom(data,label){if(data.subarray(0,3).toString('hex')!=='efbbbf'||data.subarray(3,6).toString('hex')==='efbbbf')throw Error('Expected exactly one UTF-8 BOM: '+label);}
function listFiles(root){const out=[];if(!fs.existsSync(root))return out;
  for(const entry of fs.readdirSync(root,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name,'en'))){const full=path.join(root,entry.name);
    if(entry.isSymbolicLink())throw Error('Refuse symlink input: '+full);if(entry.isDirectory())out.push(...listFiles(full));else if(entry.isFile())out.push(full);}return out;}
function inside(root,target){const rel=path.relative(root,target);return rel!==''&&!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel);}
function frozenFile(repo,revision,relative){return cp.execFileSync('git',['show',revision+':'+relative],{cwd:repo,env:{...process.env,GIT_NO_LAZY_FETCH:'1'},maxBuffer:32*1024*1024});}
function gitHead(repo){return cp.execFileSync('git',['rev-parse','HEAD'],{cwd:repo,encoding:'utf8'}).trim();}
function identity(repo,relative){const bytes=fs.readFileSync(path.join(repo,relative));return {path:relative.replaceAll('\\','/'),bytes:bytes.length,sha256:sha256(bytes)};}
function inputDigest(inputs){return sha256(Buffer.from(inputs.map(x=>x.path+'\t'+x.bytes+'\t'+x.sha256).join('\n')+'\n'));}
function assertInputIdentity(repo,manifest){const changed=[];for(const row of manifest.inputs){try{const actual=identity(repo,row.path);
  if(actual.sha256!==row.sha256||actual.bytes!==row.bytes)changed.push(row.path);}catch{changed.push(row.path+' (missing)');}}
  if(changed.length)throw Error('Prepared input identity changed: '+changed.slice(0,12).join(', '));
  if(inputDigest(manifest.inputs)!==manifest.inputDigest)throw Error('Manifest input digest mismatch');}
module.exports={fs,path,cp,sha256,readJson,writeJson,options,bom,listFiles,inside,frozenFile,gitHead,identity,inputDigest,assertInputIdentity};
