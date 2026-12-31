// Host 是唯一可发布角色和生成存档身份的写入方。本工具只导出待复核的业务 JSON。
import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, parse, resolve } from 'node:path';

const MAX_BYTES = 16 * 1024 * 1024;
const PROTECTED = new Set([
  'saves', '.history', '.runtime-handoff', '.legacy-originals', '.repair-backups',
  '.writer.lock', 'settingswritejournal', 'sharedobjects', '#sharedobjects',
]);

export function readBusinessCopy(path: string) {
  const file = resolve(path);
  const stat = lstatSync(file);
  if (!stat.isFile() || !stat.size || stat.size > MAX_BYTES) throw new Error('invalid_input_file');
  const original = readFileSync(file);
  const text = new TextDecoder('utf-8', { fatal: true }).decode(original);

  // JSON.parse 会静默合并重复键。合法 JSON 的非字符串冒号数应等于解析后的对象属性总数。
  let keys = 0;
  const data: unknown = JSON.parse(text, (_, value: unknown) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) keys += Object.keys(value).length;
    if (typeof value === 'number' && (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))) {
      throw new Error('unsafe_json_number');
    }
    return value;
  });
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('invalid_snapshot');
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    if (quoted && text[i] === '\\') i++;
    else if (text[i] === '"') quoted = !quoted;
    else if (!quoted && text[i] === ':') keys--;
  }
  if (keys !== 0) throw new Error('duplicate_json_key');

  // 不验证、复制或修复 _store。业务回执与书架关联保留给 Host 独立审查。
  const snapshot = data as Record<string, unknown>;
  const removedStore = Object.hasOwn(snapshot, '_store');
  delete snapshot._store;
  return { file, original, snapshot, removedStore };
}

function checkDirectory(dir: string, fresh: boolean): void {
  const root = parse(dir).root;
  if (root.startsWith('\\\\') || dir.slice(root.length).includes(':')) throw new Error('invalid_export_path');
  for (let p = dir; ; p = dirname(p)) {
    const name = basename(p).toLowerCase();
    if (PROTECTED.has(name) || /[. ]$/.test(name)
        || (name === 'profile' && basename(dirname(p)).toLowerCase() === 'swf2es-dev')) {
      throw new Error('protected_export_path');
    }
    const stat = lstatSync(p, { throwIfNoEntry: false });
    if (p === dir && fresh) {
      if (stat) throw new Error('export_directory_exists');
    } else {
      if (!stat?.isDirectory() || stat.isSymbolicLink()) throw new Error('invalid_export_parent');
      if (lstatSync(join(p, '.writer.lock'), { throwIfNoEntry: false })) throw new Error('protected_export_path');
    }
    if (p === root) break;
  }
  // 拒绝 Windows 短路径或重解析点把表面普通的路径转向受保护目录。
  const parent = fresh ? dirname(dir) : dir;
  const canonical = realpathSync.native(parent);
  if (process.platform === 'win32' ? canonical.toLowerCase() !== parent.toLowerCase() : canonical !== parent) {
    throw new Error('aliased_export_path');
  }
}

export function exportCandidate(input: ReturnType<typeof readBusinessCopy>, directory: string, review: object) {
  const dir = resolve(directory);
  if (Object.hasOwn(input.snapshot, '_store')) throw new Error('bound_snapshot');
  const bytes = Buffer.from(JSON.stringify(input.snapshot));
  if (bytes.length > MAX_BYTES) throw new Error('candidate_too_large');
  checkDirectory(dir, true);
  if (!readFileSync(input.file).equals(input.original)) throw new Error('stale_input');
  // 只创建一个新叶目录。候选最后写入，两份文件均采用独占创建。
  mkdirSync(dir, { mode: 0o700 });
  checkDirectory(dir, false);
  const result = {
    status: 'unverified_candidate',
    hostImportRequired: true,
    removedStore: input.removedStore,
    candidatePath: join(dir, 'candidate.json'),
    reportPath: join(dir, 'review.txt'),
  };
  writeFileSync(result.reportPath, JSON.stringify({ ...result, source: input.file, review }, null, 2) + '\n',
    { flag: 'wx', mode: 0o600 });
  writeFileSync(result.candidatePath, bytes, { flag: 'wx', mode: 0o600 });
  return result;
}
