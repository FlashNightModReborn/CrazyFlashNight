// 选关界面 inventory 单一真值（golden baseline）。
// 凡新增 / 删除 / 重分类 stageButton、navButton、decoration，或补登 stageNames，
// 必须同批更新本文件 expected 计数与 provenance，然后跑：
//   node tools/audit-stage-select-layout.js --json
//   node tools/run-stage-select-harness.js --browser edge
// tools/audit-stage-select-layout.js 与 dev/qa-suite.js 均消费本文件；
// 文档（testing-guide / 选关界面-webview迁移路线图 / launcher README）引用本文件路径，
// 不再各自手抄计数。
var StageSelectGolden = {
    schema: 'stage-select-golden-inventory-v1',
    updated: '2026-12-19',
    expected: {
        labels: 16,
        // 冻结 .fla 源统计，退役后恒定不变。
        sourceStageButtonInstances: 182,
        // 运行时渲染实例 = 164（.fla 渲染基线）+ 3（web 手写新增：隧道据点 + 据点M + 地下研究所）。
        stageButtonInstances: 169,
        // entryKind != 'difficulty' 的直达入口（外交绿点 + 副本任务）。
        directStageButtonInstances: 17,
        // entryKind == 'map'（外交地图绿点直达）。
        mapStageButtonInstances: 11,
        // entryKind == 'task'（副本任务 → Web tasks 面板 dungeon 视图）。
        taskStageButtonInstances: 6,
        decorationInstances: 2,
        navButtons: 28,
        // 165 个原有目标，加两处重复节点改绑后接入的关卡。
        uniqueStageNames: 169
    },
    // .fla 退役后 Web 新增入口和改绑目标的来源记录。
    provenance: [
        {
            id: 'stage_0_15',
            stageName: '外交-隧道据点',
            frameLabel: '基地门口',
            entryKind: 'map',
            note: '.fla 退役后首个纯 web 手写据点（无 .fla 源），确立「手改 SOT + 上调基线」模式'
        },
        {
            id: 'stage_10_18',
            stageName: '据点M',
            frameLabel: '基地车库',
            entryKind: 'difficulty',
            note: '情报支线半成品（commit 9f7584b3cb「创建交互管理器，并上传做到一半的情报支线关卡」），UnlockCondition 75；2026-08-16 P0 真值闭环时补登 stageNames 与计数基线'
        },
        {
            id: 'stage_0_16',
            stageName: '外交-地下研究所',
            frameLabel: '基地门口',
            entryKind: 'map',
            note: 'commit fbf4006e54 新增废城外交据点入口（RootFadeTransitionFrame: 地图-研究所接待处），同步补登 web SOT 与 3D 沙盘锚点'
        },
        {
            id: 'stage_72_5',
            stageName: '终结者决战之地',
            frameLabel: '诺亚前线基地深处第二层',
            entryKind: 'difficulty',
            note: '#429 左侧重复节点接入已注册的终结者决战之地'
        },
        {
            id: 'stage_85_0',
            stageName: '终结者占领的雪原防御带',
            frameLabel: '雪山第二层',
            entryKind: 'difficulty',
            note: '#429 左侧重复节点接入已注册的雪原防御带'
        }
        ,{
            id: 'stage_25_14',
            stageName: '阿蒙Lv16',
            frameLabel: '地下2层',
            entryKind: 'task',
            note: '2026-12-19 实装魔神阿蒙 Lv16 副本入口，位于菲尼克斯Lv16与锡蒙利Lv16之间（锡蒙利下移一格）'
        },
        {
            id: 'stage_25_15',
            stageName: '阿蒙Lv10',
            frameLabel: '地下2层',
            entryKind: 'task',
            note: '2026-12-19 实装魔神阿蒙 Lv10 副本入口，位于菲尼克斯Lv10与锡蒙利Lv10之间（锡蒙利下移一格）'
        }
    ]
};
