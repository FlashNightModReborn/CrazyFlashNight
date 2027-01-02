// 字段分层规则（由 launcher/contracts/save-snapshot.v3.json 生成至 SaveSnapshotContract.Generated.cs，
// 与 tools/cf7-save-repair/src/layering.ts 同源）
//
// L0：阻塞修复，必须人工介入（C2-α 不动）
//   - $[0][N] 角色固定槽位（含等级/累计经验/SP/身价；禁止 splice 移位）
//   - $.ext.** 扩展命名空间（成就/书架/废城招募/奖励暂存/设置回执等；禁止自动丢弃）
//   - $.lastSaved（时间戳）
// L1：字典对齐；命中即修，未命中保留占位 + 提示人工
//   - $.inventory.{背包,装备栏,药剂栏,仓库,战备箱}.*.name
//   - $.inventory.{背包,装备栏,药剂栏,仓库,战备箱}.*.value.mods[*]（mod 名）
//   - $.inventory.{背包,装备栏,药剂栏,仓库,战备箱}.*.value.emergencyInjection.itemKey
//   - $.inventory.装备栏.<slotKey>
// L2：字典对齐；命中即修，未命中静默丢弃（非关键引用）
//   - $.tasks.tasks_finished[<key>]
//   - $.tasks.task_chains_progress[<key>]
//   - $.others.击杀统计.byType[<key>]
//   - $[5][N][0] 技能名 / $[5][N][3] 技能模式
//   - $[1][N] 发型/外观
//   - $.collection.{材料,情报}[<key>]
// L3：静默丢弃，下次玩自动重建
//   - $.others.物品来源缓存.*[N]
//   - $.others.设置.<键>
//   - $[0][10][N][0..1] 键位标签

using System;

namespace CF7Launcher.Save
{
    public enum SaveFieldLayer
    {
        L0,
        L1,
        L2,
        L3,
    }

    public enum SaveFieldKind
    {
        Item,
        Mod,
        Enemy,
        Skill,
        Hairstyle,
        Stage,
        TaskChain,
        QuestId,
        FreeText,
        /// <summary>
        /// inventory.装备栏 下的槽位 key (头部装备 / 上装装备 / 颈部装备 / 长枪 / 手枪 / 手枪2 /
        /// 手部装备 / 下装装备 / 脚部装备 / 刀 / 手雷). AS2 内部强约定 11 个名称, 字典硬编码,
        /// 损坏 key 走 anchor subsequence 命中即自动 RenameKey (不再走 ManualRequired).
        /// </summary>
        EquipmentSlot,
        Unknown,
    }

    public enum SaveFieldFallback
    {
        /// <summary>L1 未命中：保留占位 '[损坏 待修复]'</summary>
        Preserve,
        /// <summary>L2/L3：静默丢弃</summary>
        Drop,
        /// <summary>L0 / L1 槽位 key：阻塞，人工介入</summary>
        Manual,
    }

    /// <summary>drop 时的具体方式（splice 数组 / 设空串保 tuple 形状 / 删 object key）。</summary>
    public enum SaveFieldDropMode
    {
        Splice,
        Clear,
        Key,
    }

    public class SaveFieldRule
    {
        public readonly SaveFieldLayer Layer;
        public readonly SaveFieldKind Kind;
        public readonly SaveFieldFallback Fallback;
        public readonly SaveFieldDropMode DropMode;

        public SaveFieldRule(SaveFieldLayer layer, SaveFieldKind kind, SaveFieldFallback fallback, SaveFieldDropMode dropMode)
        {
            Layer = layer;
            Kind = kind;
            Fallback = fallback;
            DropMode = dropMode;
        }
    }

    public static class SaveFieldLayering
    {
        public static SaveFieldRule Classify(string[] path)
        {
            return SaveSnapshotContract.ClassifyFieldRule(path);
        }
    }
}
