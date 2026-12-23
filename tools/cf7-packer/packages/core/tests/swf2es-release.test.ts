import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config-loader.js';
import { filterFiles } from '../src/filter.js';
import { addSwf2esFixture } from './swf2es-fixture.js';
// @ts-expect-error The production Node helper intentionally has no generated declarations.
import { auditSwf2esConsumers } from '../../../scripts/swf2es-byte-contracts.mjs';

const config = loadConfig(path.resolve(import.meta.dirname, '../../../pack.config.yaml'));
const stageFiles = ['LICENSES.txt', 'codegen.wasm', 'runner.html', 'runner.js'];
const bookRoot = 'launcher/web/modules/bookshelf/original/swf2es/';
const bookFiles = ['LICENSES.txt', 'backend.js', 'codegen.wasm', 'cf1-cn.mjs', 'manifest.json'];

describe('swf2es 消费者发行闭包', () => {
  it('每日 selector 收入两个消费者的完整正式运行资产', () => {
    const required = [...stageFiles.map(p => 'flashswf/_swf2es/' + p), ...bookFiles.map(p => bookRoot + p)];
    expect(filterFiles(required, config).included.map(p => p.path)).toEqual(required);
  });
  it('过场目录不泛化为任意生成代码或 npm 产物白名单', () => {
    const refused = ['flashswf/_swf2es/cf6-private.mjs', 'flashswf/_swf2es/package.json', 'flashswf/_swf2es/new.js'];
    expect(filterFiles(refused, config).included).toEqual([]);
  });
  it('保留现役 Ruffle 后端随包的上游许可原件', () => {
    const licenses = ['flashswf/_ruffle/LICENSE_APACHE', 'flashswf/_ruffle/LICENSE_MIT'];
    expect(filterFiles(licenses, config).included.map(p => p.path)).toEqual(licenses);
  });
  it('已生成的两消费者源闭包能通过实际 post-copy 审计', () => {
    const root = path.resolve(import.meta.dirname, '../../../../..');
    expect(auditSwf2esConsumers(root, root)).toMatchObject({ checkedFiles: 26, failures: [] });
  });
  it.each(['missing-wasm', 'corrupted-js', 'private-aot', 'swapped-manifest', 'wrong-movie', 'symlink', 'absent-consumer'])
  ('拒绝损坏或越界运行闭包：%s', fault => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cfn526-package-'));
    const source = path.join(root, 'source'), payload = path.join(root, 'payload');
    try {
      addSwf2esFixture(source, true); addSwf2esFixture(payload);
      expect(auditSwf2esConsumers(payload, source).failures).toEqual([]);
      const stage = path.join(payload, 'flashswf/_swf2es'), book = path.join(payload, bookRoot);
      if (fault === 'missing-wasm') fs.unlinkSync(path.join(stage, 'codegen.wasm'));
      if (fault === 'corrupted-js') fs.appendFileSync(path.join(stage, 'runner.js'), 'damage');
      if (fault === 'private-aot') fs.writeFileSync(path.join(book, 'cf6-private.mjs'), 'private');
      if (fault === 'swapped-manifest') fs.appendFileSync(path.join(book, 'manifest.json'), ' ');
      if (fault === 'wrong-movie') fs.appendFileSync(path.join(payload, 'flashswf/originals/crazy-flasher-1.swf'), 'other');
      if (fault === 'absent-consumer') fs.rmSync(book, { recursive: true });
      if (fault === 'symlink') {
        fs.renameSync(stage, stage + '-real');
        fs.symlinkSync(stage + '-real', stage, process.platform === 'win32' ? 'junction' : 'dir');
      }
      expect(auditSwf2esConsumers(payload, source).failures.length).toBeGreaterThan(0);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
});
