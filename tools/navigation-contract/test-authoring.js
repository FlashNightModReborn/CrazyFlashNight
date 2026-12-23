// Isolated authored-input mutations. No production data or AS2 executor is changed.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const cp = require('node:child_process'), assert = require('node:assert/strict');
const mapDir = 'flashswf/levels/基地场景合集/LIBRARY/地图';
const envPath = 'data/environment/scene_environment.xml';
const documentPath = 'flashswf/levels/基地场景合集/DOMDocument.xml';

function syntheticInputs(mutation) {
  const room = {id:'authoring-room', file:'authoring-room.xml', doors:[{name:'出口', x:270, z:90, to:'authoring-peer', door:'回门'}]};
  const peer = {id:'authoring-peer', file:'authoring-peer.xml', doors:[{name:'回门', x:270, z:90, to:room.id, door:'出口'}]};
  if (mutation === 'move') room.doors[0].x += 1;
  if (mutation === 'add') room.doors.push({name:'新门', x:270, z:135, to:peer.id, door:'回门'});
  if (mutation === 'rename') { room.doors[0].name = '重命名出口'; peer.doors[0].door = '重命名出口'; }
  if (mutation === 'remove') room.doors = [];
  if (mutation === 'disable') { room.doors = []; peer.doors[0].door = ''; }
  if (mutation === 'reference') peer.doors[0].door = '不存在的门';
  if (mutation === 'duplicate') room.doors.push({...room.doors[0]});
  if (mutation === 'courtyard') { room.doors[0].x = 95; room.doors[0].z = 50; }
  const inputs = {}, environments = [];
  for (const scene of [room, peer]) {
    const wall = mutation === 'wall' && scene === room
      ? '<Collision><Point>130,0</Point><Point>170,0</Point><Point>170,180</Point><Point>130,180</Point></Collision>'
      : mutation === 'courtyard' && scene === room
        ? '<Collision><Point>10,10</Point><Point>90,10</Point><Point>90,90</Point><Point>10,90</Point></Collision>' : '';
    const [width, height] = mutation === 'courtyard' && scene === room ? [100,100] : [300,180];
    const refresh = mutation === 'disable' && scene === room ? '<Initial>0</Initial><Entrance>0</Entrance>' : '<Initial>1</Initial>';
    environments.push(`<Environment><BackgroundURL>${scene.id}</BackgroundURL><Xmin>0</Xmin><Ymin>0</Ymin><Xmax>${width}</Xmax><Ymax>${height}</Ymax>${wall}<MercenaryRefresh>${refresh}</MercenaryRefresh></Environment>`);
    inputs[mapDir + '/' + scene.file] = `<DOMSymbolItem linkageIdentifier="基地场景-${scene.id}"><DOMTimeline><DOMLayer><DOMFrame index="0"><elements>` +
      scene.doors.map(d => `<DOMSymbolInstance libraryItemName="sprite/场景门" name="${d.name}"><Matrix tx="${d.x}" ty="${d.z}"/><Actionscript><script><![CDATA[是否从门加载主角 = true; 切换场景("${d.door}","${d.to}","",0);]]></script></Actionscript></DOMSymbolInstance>`).join('') +
      '</elements></DOMFrame></DOMLayer></DOMTimeline></DOMSymbolItem>';
  }
  inputs[envPath] = '<EnvironmentSettings>' + environments.join('') + '</EnvironmentSettings>';
  inputs[documentPath] = '<DOMDocument><symbols>' + [room,peer].map(s=>`<Include href="地图/${s.file}"/>`).join('') + '</symbols></DOMDocument>';
  if (mutation === 'missing-source') delete inputs[mapDir + '/' + room.file];
  return {inputs, expectedDoors:room.doors};
}
function historicalMutation(text, mutation) {
  const instance = [...text.matchAll(/<DOMSymbolInstance libraryItemName="sprite\/场景门"[^>]*>[\s\S]*?<\/DOMSymbolInstance>/g)]
    .find(m => /是否从门加载主角\s*=\s*true/.test(m[0]) && !/name="出生地"/.test(m[0]));
  assert(instance, 'frozen medical counterexample needs its historical exit');
  if (mutation === 'move') return text.replace(instance[0], instance[0].replace(/tx="([^"]+)"/, (_, x) => `tx="${Number(x) + 1}"`));
  if (mutation === 'add') return text.replace(instance[0], instance[0] + instance[0].replace(/\bname="([^"]+)"/, 'name="新增门552"'));
  return text;
}
function installInputHook(spec) {
  const read = fs.readFileSync;
  const fixture = syntheticInputs(spec.mutation), cache = new Map();
  const relative = file => typeof file === 'string' ? path.relative(spec.repo, file).split(path.sep).join('/') : '';
  fs.readFileSync = function(file, options) {
    const rel = relative(file);
    let content;
    if (spec.mode === 'synthetic') {
      content = fixture.inputs[rel];
      if (content === undefined && rel.startsWith(mapDir + '/')) {
        const error = new Error('missing synthetic map ' + rel); error.code = 'ENOENT'; throw error;
      }
    } else if (/^(scripts|data|flashswf)\//.test(rel)) {
      if (!cache.has(rel)) cache.set(rel, cp.execFileSync('git', ['show', spec.baseline + ':' + rel], {cwd:spec.repo, encoding:'utf8', maxBuffer:16*1024*1024}));
      content = cache.get(rel);
      if (rel === mapDir + '/医务室.xml') content = historicalMutation(content, spec.mutation);
    }
    if (content === undefined) return read.call(fs, file, options);
    return typeof options === 'string' || options?.encoding ? content : Buffer.from(content);
  };

}

function run() {
  const argv = process.argv.slice(2), options = {};
  for (let i = 0; i < argv.length; i += 2) {
    assert(['--repo','--baseline','--output'].includes(argv[i]) && argv[i+1], 'Usage: node tools/navigation-contract/test-authoring.js [--repo dir] [--baseline sha] [--output dir]');
    options[argv[i].slice(2)] = argv[i+1];
  }
  const repo = path.resolve(options.repo || path.join(__dirname, '../..'));
  const output = options.output && path.resolve(options.output);
  if (output) fs.mkdirSync(output, {recursive:true});
  const summary = {kind:'NODE_SOURCE_BODY_AUTHORED_INPUT_CONTROLS', native:'NOT_RUN', cases:[]};
  function execute(entry, spec, name) {
    const started = performance.now();
    const child = cp.spawnSync(process.execPath, ['--require', __filename, entry, repo], {cwd:repo, encoding:'utf8', timeout:60000,
      env:{...process.env, CFN_NAVIGATION_TEST_INPUT:JSON.stringify({...spec,repo})}, maxBuffer:16*1024*1024});
    assert(!child.error, `${name}: child environment failure: ${child.error}`);
    if (output) {
      fs.writeFileSync(path.join(output, name + '.stdout'), child.stdout || '');
      fs.writeFileSync(path.join(output, name + '.stderr'), child.stderr || '');
    }
    const diagnostic = ((child.stderr || '').split('\n').find(line => line.startsWith('AssertionError')) || '').slice(0,1600);
    return {status:child.status, seconds:Number(((performance.now()-started)/1000).toFixed(3)), diagnostic,
      result:child.status === 0 ? JSON.parse(child.stdout) : null, stderr:child.stderr};
  }
  const chain = path.join(__dirname, 'test-chain.js');
  for (const [mutation, accepted, error] of [
    ['move',true], ['add',true], ['rename',true], ['disable',true], ['courtyard',true],
    ['remove',false,/no enabled exit door|references missing door/], ['reference',false,/references missing door/],
    ['duplicate',false,/duplicate enabled door/], ['missing-source',false,/registered map source missing/],
    ['wall',false,/must reach a current exit.*lifetime-timeout/]
  ]) {
    const r = execute(chain, {mode:'synthetic',mutation}, 'candidate-' + mutation);
    assert.equal(r.status === 0, accepted, mutation + ': unexpected result\n' + r.stderr);
    if (accepted) {
      const expected = Object.fromEntries(syntheticInputs(mutation).expectedDoors.map(d => [d.name,[d.x,d.z]]));
      assert.deepEqual(r.result.liveScenes['authoring-room'].doors, expected, 'mutated authored doors must actually be consumed');
    } else assert.match(r.stderr, error, mutation + ': failure must identify the intended engineering defect');
    summary.cases.push({mutation,expected:accepted?'ACCEPT':'REJECT',status:'PASS',seconds:r.seconds,diagnostic:r.diagnostic});
  }
  if (options.baseline) {
    const baseline = cp.execFileSync('git', ['rev-parse','--verify',options.baseline+'^{commit}'], {cwd:repo,encoding:'utf8'}).trim();
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cfn-navigation-baseline-'));
    try {
      for (const file of ['test-chain.js','as2-source.js']) fs.writeFileSync(path.join(directory,file),
        cp.execFileSync('git',['show',baseline+':tools/navigation-contract/'+file],{cwd:repo,maxBuffer:16*1024*1024}));
      const oldEntry = path.join(directory,'test-chain.js');
      const control = execute(oldEntry,{mode:'frozen',baseline,mutation:'none'},'baseline-control');
      assert.equal(control.status,0,'historical baseline must first pass unchanged: '+control.stderr);
      summary.baseline = {commit:baseline,controlScenarios:control.result.scenarios.length,comparisons:[]};
      for (const mutation of ['move','add']) {
        const before = execute(oldEntry,{mode:'frozen',baseline,mutation},'baseline-'+mutation);
        const after = execute(chain,{mode:'frozen',baseline,mutation},'candidate-historical-'+mutation);
        assert.notEqual(before.status,0,'historical legal-change counterexample no longer reproduces');
        assert.match(before.stderr,mutation==='move'?/463\.5|464\.5/:/"doors":24/,'must fail at the original content lock');
        assert.equal(after.status,0,'same frozen inputs must pass candidate: '+after.stderr);
        const doors=after.result.liveScenes['医务室'].doors;
        if(mutation==='move') assert.deepEqual(doors['门1'],[464.5,512.1]);
        else assert.deepEqual(doors['新增门552'],[463.5,512.1]);
        summary.baseline.comparisons.push({mutation,before:'REJECT',after:'ACCEPT',beforeSeconds:before.seconds,afterSeconds:after.seconds,diagnostic:before.diagnostic});
      }
    } finally { fs.rmSync(directory,{recursive:true,force:true}); }
  }
  if(output) fs.writeFileSync(path.join(output,'summary.json'),JSON.stringify(summary,null,2)+'\n');
  console.log(JSON.stringify(summary,null,2));
}
if (process.env.CFN_NAVIGATION_TEST_INPUT) installInputHook(JSON.parse(process.env.CFN_NAVIGATION_TEST_INPUT));
else if (require.main === module) run();
