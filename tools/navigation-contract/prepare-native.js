// Generate the focused loader from canonical movement bodies, never a hand-maintained copy.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {assignment}=require('./as2-source');
const repo=path.resolve(process.argv[2]||path.join(__dirname,'../..'));
const input='scripts/逻辑/单位函数/单位函数_fs_aka_玩家模板迁移.as';
const source=fs.readFileSync(path.join(repo,input),'utf8');
let template=fs.readFileSync(path.join(repo,'scripts/test-runners/navigation-contract/TestLoader.as.template'),'utf8').replace(/^\uFEFF/,'');
const enemyInput='scripts/逻辑/单位函数/单位函数_lsy_敌人模板迁移.as';
const enemySource=fs.readFileSync(path.join(repo,enemyInput),'utf8');
const bodies=['_root.主角函数.移动','_root.主角函数.行走公共体'].map(n=>assignment(source,n)).join('\n')+'\n'+
  ['_root.敌人函数.移动','_root.敌人函数.行走','_root.敌人函数.状态改变'].map(n=>assignment(enemySource,n)).join('\n');
if(template.split('__CANONICAL_MOVEMENT__').length!==2)throw Error('Missing or repeated canonical movement marker');
template=template.replace('__CANONICAL_MOVEMENT__',bodies);
const out=path.join(repo,'tmp/navigation-contract');fs.mkdirSync(out,{recursive:true});
fs.writeFileSync(path.join(out,'TestLoader.as.template'),'\uFEFF'+template);
fs.writeFileSync(path.join(out,'native-input.json'),JSON.stringify({kind:'native_fixture_generated_NOT_RUN',inputs:{[input]:crypto.createHash('sha256').update(source).digest('hex'),[enemyInput]:crypto.createHash('sha256').update(enemySource).digest('hex')},templateSha256:crypto.createHash('sha256').update('\uFEFF'+template).digest('hex')},null,2)+'\n');
console.log('Generated tmp/navigation-contract/TestLoader.as.template from canonical movement. Native NOT_RUN.');
