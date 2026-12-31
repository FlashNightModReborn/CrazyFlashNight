#!/usr/bin/env -S npx tsx
import { readBusinessCopy, exportCandidate } from './candidate.js';
import { readOptions, run } from './cli.js';
import { applyDuplicateSkillRepair, planDuplicateSkillRepair, scanDuplicateSkills } from './skill-duplicates.js';

function renderReport(savePath: string, scan: ReturnType<typeof scanDuplicateSkills>): string {
  const lines = [
    '# 重复技能行扫描',
    '',
    `- 存档：${savePath}`,
    `- 技能表长度：${scan.tableLength}`,
    `- 重复技能数：${scan.groups.length}`,
    '',
  ];
  for (const group of scan.groups) {
    lines.push(`## ${group.skillKey}`, '');
    for (let i = 0; i < group.rowIndices.length; i++) {
      lines.push(`- 行 ${group.rowIndices[i]}：\`${JSON.stringify(group.rows[i])}\``);
    }
    lines.push('');
  }
  if (scan.groups.length === 0) lines.push('未发现重复技能行。', '');
  lines.push(
    '导出前请人工比较每行等级、类型和启用状态；工具不会自动合并字段。',
    '每组使用一个 `--keep-row <index>` 明确保留行，其余重复行将原位置空。',
  );
  return lines.join('\n');
}

run(() => {
  const args = readOptions('skills');
  const input = readBusinessCopy(args.file);
  const scan = scanDuplicateSkills(input.snapshot);
  if (!args.output) {
    console.log(args.json ? JSON.stringify(scan, null, 2) : renderReport(input.file, scan));
    return;
  }
  const plan = planDuplicateSkillRepair(input.snapshot, args.keepRows);
  if (!plan.removals.length) throw new Error('no duplicate skill rows to repair');
  const result = applyDuplicateSkillRepair(input.snapshot, plan);
  const exported = exportCandidate(input, args.output, { plan, result });
  console.log(JSON.stringify({ ...exported, result }, null, 2));
});
