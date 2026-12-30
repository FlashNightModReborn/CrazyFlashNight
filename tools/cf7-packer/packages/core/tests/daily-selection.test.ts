import { describe, expect, it } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { loadConfig } from '../src/config-loader.js';
import { filterFiles } from '../src/filter.js';
import { stageFixture } from './stage-motion-fixture.js';
// @ts-expect-error The stage admission helper is also used directly by Node.
import { verifyStageMotion } from '../../../../stage-motion/catalog.mjs';
// @ts-expect-error Node audit helper intentionally has no separate generated declarations.
import { compareReleaseSelection, auditStageRegistrations, resolveListRegistration } from '../../../scripts/release-selection.mjs';

const config = loadConfig(path.resolve(import.meta.dirname, '../../../pack.config.yaml'));
const runtime = [
  'launcher/web/modules/minigames/warlord/warlord-panel.js',
  'launcher/web/modules/minigames/warlord/runtime/main.js',
  'launcher/web/modules/minigames/warlord/runtime/data/new-catalog.json',
  'launcher/web/modules/minigames/warlord/runtime/dev/quickBattle.js',
  'launcher/web/modules/minigames/warlord/runtime/dev/quickBattle.js.map',
  'launcher/web/modules/minigames/warlord/vendor/three.core.min.js',
  'launcher/web/modules/minigames/warlord/runtime-manifest.json',
  'flashswf/_ruffle/core.new.wasm', 'flashswf/arts/new/new-production.swf',
  'flashswf/arts/things0.swf', 'flashswf/arts/new/things0_skills.swf',
  ...['runner.html', 'runner.js', 'codegen.wasm', 'LICENSES.txt'].map(name => 'flashswf/_swf2es/' + name),
  'flashswf/originals/crazy-flasher-1.swf', 'flashswf/backgrounds/cf6/preparation/CF6_Transport1868.swf',
  'data/stages/books/cowboy-test.json', 'data/stages/books/cf6-sting.runtime.json',
  'data/combat_visuals/bullet_styles.v2.json', 'data/combat_visuals/bullets-atlas.v2.png',
  'launcher/web/assets/bookshelf/comic/new-page.avif', 'launcher/web/assets/new-scene.webm',
  'sounds/new-album/new-track.opus', 'fonts/permanent/runtime/new-font.woff2',
  'launcher/web/assets/cursor/native/manifest.json',
];
const development = [
  'flashswf/arts/things0.html', 'flashswf/arts/new/things0_skills.html', 'flashswf/arts/new/nested/preview.html',
  'flashswf/_swf2es/private.mjs', 'flashswf/_swf2es/extra.js', 'flashswf/_swf2es/dev.wasm',
  'flashswf/arts/new/Codex素材源稿/new.png', 'flashswf/arts/new/Antigravity素材源稿/new.swf',
  'flashswf/UI/玩家信息界面.html', 'data/stages/books/cf6-sting-source/maps.fragment.json',
  'data/books/sources/guardian-index.json',
  'launcher/web/modules/map/dev/preview.html',
  'launcher/web/modules/minigames/warlord/dev/sandbox.html',
  'launcher/web/modules/minigames/warlord/src/main.ts',
  'launcher/web/modules/minigames/warlord/tests/new.test.ts',
  'launcher/web/modules/minigames/warlord/tools/build-runtime.mjs',
  'launcher/web/modules/minigames/warlord/.test-dist/new.js',
  'launcher/web/modules/minigames/warlord/artifacts/screenshot.png',
  'launcher/web/modules/minigames/warlord/node_modules/runtime/index.js',
  'launcher/web/modules/minigames/warlord/package-lock.json',
  'launcher/web/modules/minigames/warlord/tsconfig.runtime.json',
  'launcher/web/assets/cursor/native/review/contact.png',
  'launcher/web/assets/book-comic/cf6/integrity-audit.json',
  'launcher/web/assets/stage-diorama/desert-region/export-report.json',
  'data/environment/.gitattributes', 'launcher/web/modules/stage-select/.gitignore',
  'data/task/agent_tasks.json', 'data/task/text/agent_text.json', 'data/rag/state.json',
];

describe('每日发行目录归属与双向闭包', () => {
  it.each(['missing', 'same-size', 'extra', 'movie', 'timeline', 'manifest'])('过场闭包拒绝 %s', fault => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cf7-stage-'));
    const source = path.join(root, 'repo'), target = path.join(root, 'payload');
    try {
      stageFixture(source, target);
      expect(verifyStageMotion(target, source).assets).toHaveLength(21);
      const player = path.join(target, 'flashswf/_swf2es');
      const tools = path.join(source, 'tools/stage-motion');
      if (fault === 'missing') fs.unlinkSync(path.join(player, 'codegen.wasm'));
      if (fault === 'same-size') fs.writeFileSync(path.join(player, 'runner.js'), 'Fixture-runner.js');
      if (fault === 'extra') fs.writeFileSync(path.join(player, 'debug.html'), 'unexpected');
      if (fault === 'movie') fs.copyFileSync(path.join(target, 'flashswf/movies/片段_3.swf'),
        path.join(target, 'flashswf/movies/片段_2.swf'));
      if (fault === 'timeline') {
        const file = path.join(tools, 'runner.js');
        fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('[2,"', '[99,"'));
      }
      if (fault === 'manifest') {
        const file = path.join(tools, 'runtime-manifest.json');
        const data = JSON.parse(fs.readFileSync(file, 'utf8'));
        data.assets.pop();
        fs.writeFileSync(file, JSON.stringify(data));
      }
      expect(() => verifyStageMotion(target, source)).toThrow();
    } finally { fs.rmSync(root, {recursive: true, force: true}); }
  });
  it('自动承接运行资产，保留名称含 test/preparation 的实际消费者', () => {
    expect(filterFiles([...runtime, ...development], config).included.map(e => e.path)).toEqual(runtime);
  });
  it('保留 CF6 关卡成品，排除同目录的矢量候选和诊断文件', () => {
    const dir = 'flashswf/backgrounds/cf6/';
    const shipped = [dir + 'CF6_A01_BG.swf', dir + 'preparation/CF6_Transport1868.swf'];
    const previews = ['CF6_A01_VectorCandidate01.swf', 'CF6_A03_GlowDiagnostic01.swf',
      'CF6_A05_PartsDiagnostic02.swf'].map(file => dir + file);
    expect(filterFiles([...shipped, ...previews], config).included.map(e => e.path)).toEqual(shipped);
  });
  it('Warlord 生成清单的完整 runtime/vendor 字节闭包均由每日 selector 收入', () => {
    const manifestPath = path.resolve(import.meta.dirname,
      '../../../../../launcher/web/modules/minigames/warlord/runtime-manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as { files: { path: string }[] };
    const required = manifest.files.map(entry => 'launcher/web/modules/minigames/warlord/' + entry.path);
    expect(required.length).toBeGreaterThan(0);
    expect(filterFiles(required, config).included.map(entry => entry.path)).toEqual(required);
  });
  it('合法新文件自动收入；漏掉同一 selector 选中的必需文件立即失败', () => {
    expect(compareReleaseSelection(config, runtime, runtime)).toMatchObject({ missing: [], unexpected: [] });
    expect(compareReleaseSelection(config, runtime, runtime.slice(1)).missing).toEqual([runtime[0]]);
  });
  it('已知开发目录、玩家状态和未选择文件误入均报错', () => {
    const actual = [...runtime, ...development, 'unknown/extra.bin'];
    expect(compareReleaseSelection(config, [...runtime, ...development], actual).unexpected)
      .toEqual([...development, 'unknown/extra.bin']);
  });
  it('受控生成物必须实际存在，只有Packer所有权标记可额外存在', () => {
    const generated = ['data/tooltip/tooltip-catalog.json'];
    expect(compareReleaseSelection(config, runtime, runtime, generated).missing).toEqual(generated);
    expect(compareReleaseSelection(config, runtime, [...runtime, ...generated, '.cf7-packer-output'], generated))
      .toMatchObject({ missing: [], unexpected: [] });
  });
  it('list.xml 按 Windows 文件名语义闭合，缺少打包目标时区分漏收与无源', () => {
    const files = new Set(['flashswf/portraits/Boy.swf'].map(relative => relative.toLowerCase()));
    const empty = new Set<string>();
    expect(resolveListRegistration('flashswf/portraits/list.xml', 'boy', files, files)).toBe('payload');
    expect(resolveListRegistration('flashswf/portraits/list.xml', 'boy', empty, files)).toBe('repo');
    expect(resolveListRegistration('flashswf/portraits/list.xml', 'boy', empty, empty)).toBe('none');
  });
  it('关卡目录存在不能替代被消费的 __list__.xml 文件', () => {
    const directory = new Set(['data/stages/基地门口']);
    const registry = new Set(['data/stages/基地门口/__list__.xml']);
    expect(resolveListRegistration('data/stages/list.xml', '基地门口', directory, directory)).toBe('none');
    expect(resolveListRegistration('data/stages/list.xml', '基地门口', registry, registry)).toBe('payload');
    expect(resolveListRegistration('data/stages/list.xml', '基地门口', directory, registry)).toBe('repo');
  });
  it('关卡注册逐级闭合；无源废弃关卡静默跳过，有源缺失或非废弃缺失失败', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cfn-stage-release-'));
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'cfn-stage-repo-'));
    const stage = path.join(root, 'data/stages/基地门口');
    const repoStage = path.join(repo, 'data/stages/基地门口');
    try {
      fs.mkdirSync(stage, { recursive: true });
      fs.mkdirSync(repoStage, { recursive: true });
      fs.writeFileSync(path.join(root, 'data/stages/list.xml'), '<root><stages>基地门口</stages></root>');
      fs.writeFileSync(path.join(stage, '__list__.xml'), '<root>' +
        '<StageInfo><Type>初期关卡</Type><Subtype>废弃关卡</Subtype><Name>突围</Name></StageInfo>' +
        '<StageInfo><Type>初期关卡</Type><Subtype>主线关卡</Subtype><Name>新关卡</Name></StageInfo>' +
        '<StageInfo><Type>外交地图</Type><Subtype>友方据点</Subtype><Name>基地</Name></StageInfo></root>');
      const missing = auditStageRegistrations(root, repo);
      expect(missing.warnings).toEqual([]);
      expect(missing.failures).toEqual(['关卡注册目标缺失: data/stages/基地门口/新关卡.xml']);
      fs.writeFileSync(path.join(stage, '新关卡.xml'), '<stage/>');
      expect(auditStageRegistrations(root, repo)).toEqual({ failures: [], warnings: [] });
      // Once source XML exists for a deprecated stage, payload must still include it.
      fs.writeFileSync(path.join(repoStage, '突围.xml'), '<stage/>');
      expect(auditStageRegistrations(root, repo).failures).toEqual(['关卡注册目标缺失: data/stages/基地门口/突围.xml']);
      fs.unlinkSync(path.join(repoStage, '突围.xml'));
      // The consumer trims folder names, but does not trim Name or Type.
      fs.writeFileSync(path.join(stage, '__list__.xml'), '<root><StageInfo><Type>初期关卡</Type><Name> 新关卡 </Name></StageInfo></root>');
      expect(auditStageRegistrations(root, repo).failures).toEqual(['关卡注册目标缺失: data/stages/基地门口/ 新关卡 .xml']);
      fs.writeFileSync(path.join(stage, '__list__.xml'), '<root><StageInfo><Type> 初期关卡 </Type><Name>新关卡</Name></StageInfo></root>');
      expect(auditStageRegistrations(root, repo).failures[0]).toContain('未知 Type');
      fs.unlinkSync(path.join(stage, '__list__.xml'));
      expect(auditStageRegistrations(root, repo).failures[0]).toContain('缺少关卡目录');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });
});
