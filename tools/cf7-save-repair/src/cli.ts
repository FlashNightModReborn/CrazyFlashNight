import { parseArgs } from 'node:util';

const CONFIRM = 'DUPLICATE-SKILL-ROWS';

export function readOptions(kind: 'text' | 'skills') {
  const args = process.argv.slice(2);
  if (args.includes('--apply')) throw new Error('已停用 --apply。仅可用 --export-dir <全新目录> 导出待审查副本。');
  const { values, positionals, tokens } = parseArgs({ args, tokens: true, allowPositionals: true, options: {
    'project-root': { type: 'string' },
    'export-dir': { type: 'string' },
    'keep-row': { type: 'string', multiple: true },
    confirm: { type: 'string' },
    json: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
  } });
  if (values.help) {
    console.log(kind === 'text'
      ? 'scan <save.json> --project-root <dir> [--json] [--export-dir <new-dir>]'
      : 'repair-skill-duplicates <save.json> [--json] [--export-dir <new-dir> --keep-row <index> ... --confirm ' + CONFIRM + ']');
    console.log('默认只扫描。导出的候选未经验证，须通过 Host 导入审查，不得直接覆盖 saves。');
    process.exit(0);
  }
  const seen = new Set<string>();
  for (const token of tokens) {
    if (token.kind !== 'option' || token.name === 'keep-row') continue;
    if (seen.has(token.name)) throw new Error('duplicate option --' + token.name);
    seen.add(token.name);
  }
  if (positionals.length !== 1 || !positionals[0]) throw new Error('expected one input JSON file');
  const output = values['export-dir'];
  if (output !== undefined && !output.trim()) throw new Error('--export-dir requires a new directory');
  if (kind === 'text' && !values['project-root']) throw new Error('--project-root is required');
  if (kind === 'skills' && values['project-root'] !== undefined) throw new Error('unexpected --project-root');
  if (kind === 'skills' && output) {
    if (values.confirm !== CONFIRM) throw new Error('export requires --confirm ' + CONFIRM);
  } else if (values['keep-row'] || values.confirm !== undefined) {
    throw new Error('skill selection requires --export-dir');
  }
  const keepRows = (values['keep-row'] ?? []).map(raw => {
    if (!/^(0|[1-9]\d*)$/.test(raw) || !Number.isSafeInteger(Number(raw))) throw new Error('invalid --keep-row');
    return Number(raw);
  });
  return { file: positionals[0], output, root: values['project-root'] ?? '', keepRows, json: !!values.json };
}

export function run(entry: () => void): void {
  try { entry(); }
  catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
