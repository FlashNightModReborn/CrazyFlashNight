#!/usr/bin/env -S npx tsx
import { readBusinessCopy, exportCandidate } from './candidate.js';
import { readOptions, run } from './cli.js';
import { loadDict } from './dict-loader.js';
import { planRepair, applyRepair } from './repair.js';
import { renderMarkdown, renderJson } from './report.js';
import { scan } from './scan.js';

run(() => {
  const args = readOptions('text');
  const input = readBusinessCopy(args.file);
  const plan = planRepair(input.snapshot, loadDict(args.root));
  if (!args.output) {
    console.log(args.json ? JSON.stringify(renderJson(plan), null, 2) : renderMarkdown(plan));
    return;
  }
  if (!plan.scan.total) throw new Error('nothing_to_repair');
  if (plan.manualRequired) throw new Error('manual_review_required');
  const applied = applyRepair(input.snapshot, plan);
  if (scan(input.snapshot).total !== 0) throw new Error('unresolved_corruption');
  const review = renderJson(plan, applied);
  const exported = exportCandidate(input, args.output, review);
  if (args.json) console.log(JSON.stringify({ ...exported, review }, null, 2));
  else {
    console.log(renderMarkdown(plan, applied));
    console.log('未经验证的候选副本，须经 Host 导入审查，不得覆盖 saves。', exported.candidatePath);
    console.log('审查记录', exported.reportPath);
  }
});
