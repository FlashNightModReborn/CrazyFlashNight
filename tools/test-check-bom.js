#!/usr/bin/env node
'use strict';
// Run the real CLI against isolated source trees. No production files are changed.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');
const cli = path.join(__dirname, 'check-bom.js');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cf7-bom-'));
const bom = '\uFEFF';
let count = 0;
function write(relative, contents) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive:true});
  fs.writeFileSync(file, contents);
}
function run(expected, scope = '--module-scope', match) {
  const result = spawnSync(process.execPath, [cli, '--root', root, scope], {encoding:'utf8'});
  assert.strictEqual(result.status, expected, result.stdout + result.stderr);
  if (match) assert.match(result.stdout + result.stderr, match);
  ++count;
}
try {
  const classes = {resident:['Resident'], shared:['TopShared'], boot:['TopBoot','pkg.Owned']};
  const catalog = {schema:'cf7-asloader-modules.v1'};
  for (const name of ['resident','shared','boot']) {
    const swf = name === 'resident' ? 'asLoader' : name === 'shared' ? 'asLoaderShared' : 'asLoaderLogic';
    catalog[name] = {swf:'scripts/'+swf+'.swf', classes:classes[name]};
    write('scripts/asLoaderModuleRoots/'+name+'.as', bom + classes[name].join(';\n') + ';\n');
    for (const fqn of classes[name]) write('scripts/类定义/'+fqn.replace(/\./g,'/')+'.as', bom+'class '+fqn+' {}\n');
  }
  write('tools/asloader-modules.json', JSON.stringify(catalog));
  write('scripts/asLoader/LIBRARY/asLoader.xml', '<script><![CDATA[#include "../entry.as"]]></script>');
  write('scripts/entry.as', bom+'#include "../nested.as"\n');
  write('scripts/nested.as', bom+'// included source\n');
  run(0);
  run(0, '--compile-scope');

  // The original blind spot: top-level production classes in every module.
  for (const fqn of ['Resident','TopShared','TopBoot']) {
    write('scripts/类定义/'+fqn+'.as', 'class '+fqn+' {}\n');
    run(1, '--module-scope', new RegExp(fqn+'\\.as'));
    run(1, '--compile-scope', new RegExp(fqn+'\\.as'));
    write('scripts/类定义/'+fqn+'.as', bom+'class '+fqn+' {}\n');
  }
  write('scripts/类定义/pkg/Owned.as', 'class pkg.Owned {}\n');
  run(1, '--module-scope', /pkg\/Owned\.as/);
  write('scripts/类定义/pkg/Owned.as', bom+'class pkg.Owned {}\n');
  write('scripts/类定义/TopBoot.as', bom+bom+'class TopBoot {}\n');
  run(1, '--module-scope', /重复 BOM/);
  write('scripts/类定义/TopBoot.as', bom+'class TopBoot {}\n');

  // Unowned scratch, backup and generated artifacts are not compile inputs.
  for (const relative of ['scripts/类定义/Scratch.as','scripts/类定义/backup/TopBoot.as',
      'tmp/asloader-modules/boot/types/Stale.as','scripts/unused/Old.as']) write(relative,'no BOM\n');
  run(0);
  fs.unlinkSync(path.join(root,'scripts/类定义/TopBoot.as'));
  run(1, '--module-scope', /TopBoot\.as/);
  // Retiring a class from the catalog must retire its BOM requirement too.
  catalog.boot.classes = ['pkg.Owned'];
  write('tools/asloader-modules.json', JSON.stringify(catalog));
  write('scripts/asLoaderModuleRoots/boot.as', bom+'pkg.Owned;\n');
  run(0);
  write('scripts/asLoaderModuleRoots/shared.as', 'TopShared;\n');
  run(1, '--module-scope', /asLoaderModuleRoots\/shared\.as/);
  write('scripts/asLoaderModuleRoots/shared.as', bom+'TopShared;\n');
  write('scripts/nested.as', 'no BOM\n');
  run(1, '--module-scope', /nested\.as/);
  write('scripts/nested.as', bom+'// included source\n');
  write('scripts/TestLoader.as', 'no BOM\n');
  run(0);
  run(1, '--compile-scope', /TestLoader\.as/);
  write('scripts/TestLoader.as', bom+'trace("suite");\n');
  run(0, '--compile-scope');
  catalog.boot.classes.push('TopShared');
  write('tools/asloader-modules.json', JSON.stringify(catalog));
  run(2, '--module-scope', /duplicate module class/);
  console.log('[PASS] check-bom real CLI: '+count+' isolated cases');
} finally {
  fs.rmSync(root, {recursive:true, force:true});
}
