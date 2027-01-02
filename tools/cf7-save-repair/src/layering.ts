// 字段层级规则（单源真相：launcher/contracts/save-snapshot.v3.json → layering.generated.ts）
//
// L0：阻塞修复，必须人工介入
//   - $[0][N] 角色固定槽位（含等级/累计经验/SP/身价；禁止 splice 移位）
//   - $.lastSaved（时间戳）与 $.ext（含回执、书架和未知业务数据）
// L1：字典对齐；命中即修，不命中保留占位 + 提示人工
//   - $.inventory.{背包,装备栏,药剂栏,仓库,战备箱}.*.name
//   - $.inventory.{背包,装备栏,药剂栏,仓库,战备箱}.*.value.mods[*]（mod 名）
//   - $.inventory.{背包,装备栏,药剂栏,仓库,战备箱}.*.value.emergencyInjection.itemKey
//   - $.inventory.装备栏.<slot>（槽位 key）
// L2：字典对齐；命中即修，不命中静默丢弃（非关键引用）
//   - $.tasks.tasks_finished[<key>]
//   - $.tasks.task_chains_progress[<key>]（key 是 taskChain 名）
//   - $.others.击杀统计.byType[<key>]
//   - $[5][N][0] 技能名
//   - $[1][N] 发型/外观
//   - $.collection.{材料,情报}[<key>]
// L3：静默丢弃，下次玩自动重建
//   - $.others.物品来源缓存.{discoveredEnemies,discoveredQuests,completedChallengeQuests,discoveredStages}[N]
//   - $.others.设置.<键>（自由命名，无关 gameplay 状态）
//   - $[5][N][3] 技能模式 / $[0][10][N][0..1] 键位标签

import {
  CONTRACT_FINGERPRINT,
  DEFAULT_FIELD_RULE,
  FIELD_LAYERING_RULES,
  type DropMode,
  type FieldKind,
  type FieldRule,
  type GeneratedFieldLayeringRule,
  type Layer,
} from './layering.generated.js';

export { CONTRACT_FINGERPRINT, type DropMode, type FieldKind, type FieldRule, type Layer };

function matchesRule(path: string[], spec: GeneratedFieldLayeringRule): boolean {
  if (spec.exactLength ? path.length !== spec.minLength : path.length < spec.minLength) {
    return false;
  }
  for (let i = 0; i < spec.segmentChoices.length; i++) {
    const choices = spec.segmentChoices[i];
    if (choices === null) continue;
    if (!choices.includes(path[i]!)) return false;
  }
  return true;
}

export function classifyField(path: (string | number)[]): FieldRule {
  const strPath = path.map(String);
  for (const spec of FIELD_LAYERING_RULES) {
    if (matchesRule(strPath, spec)) return spec.rule;
  }
  return DEFAULT_FIELD_RULE;
}
