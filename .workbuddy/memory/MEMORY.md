# 项目记忆导航

**文档角色**：受限导航与术语提示；工程权威和操作权限见 [AGENTS.md](../../AGENTS.md)。
**核对基线**：`258aa97299e0741fcced51186806e01fe788cdc7`（2026-12-01，活跃导航与历史索引边界）。

## 按任务定位

| 任务 | 当前依据 |
| --- | --- |
| 编译目标、环境、异常恢复 | [验证选择矩阵](../../agentsDoc/testing-guide.md#as2)、[CS6 操作合同](../../scripts/FlashCS6自动化编译.md)、[CS6 4G 地址墙取证](../../docs/flash-cs6-va-exhaustion-and-host-profile-2026-11-14.md) |
| AS2 语义、BOM、跨 SWF 生命周期 | [反幻觉约束](../../agentsDoc/as2-anti-hallucination.md)、[加载时序](../../agentsDoc/as2-load-timing.md) |
| 数据、数值与派生物 | [数据归属](../../agentsDoc/data-schemas.md#data-entry)、[游戏设计](../../agentsDoc/game-design.md) |
| XFL、linkage、图标 | [美术装配](../../agentsDoc/art-asset-assembly.md)、[Linkage Scanner](../../tools/linkage_scanner/README.md) |
| Host / Web / 原生对话 | [源码地图](../../launcher/README.md#source-map)、[本地开发入口](../../automation/README.md) |
| 独立研究工具、大样本与迁移 | [研究工具与证据归属](../../agentsDoc/documentation-governance.md#optional-research-artifacts) |
| 协作、范围与经验归属 | [Agent harness](../../agentsDoc/agent-harness.md)、[记忆治理](../../agentsDoc/documentation-governance.md#agent-memory) |

本入口只提供定位信息。执行依据从当前源码、对应合同和当前任务授权取得；
日期日志、历史实测、旧机器路径和过去用户要求不能替代这些依据。

## 术语提示

本项目 Git 操作语境中的“暂存”指 Git 暂存区，不指 stash。
这条提示只消除词义歧义，不授予暂存、提交或其他 Git 操作权限。

## 敌人元件命名（2026-12-15 用户确认）

- **先有 XML 数值（`data/enemy_properties/` 的 key 即命名源头）→ 再做元件（linkage/文件名 = 该 key）→ 最后登记 `units.json`**。
  不要按 displayname 自造元件名，也不要为迁就元件名去改 XML。
- 元件名不带阵营前缀，除非有重名或本来就叫：`敌人-火精灵`、`敌人-伊芙利特`（用户定「芙」）、`敌人-炎骷髅`…；
  保留 `敌人-阿蒙眷属单刀/双刀`、`敌人-阿蒙-本体`、`敌人-阿蒙地形灼烧`（已实装 linkage）。

## 联网操作顺序（2026-12-02 用户明确约定）

所有联网操作（git fetch/pull/push/ls-remote 等）按以下顺序执行：

1. **先恢复宿主存根**：`git checkout -- flashswf/gk-1-s.swf`（Steam 授权存根，运行时写入，不纳入提交）。
2. **清除沙箱代理变量，走 Watt Toolkit 本地反代**：命令前加前缀
   `env -u http_proxy -u https_proxy -u HTTP_PROXY -u HTTPS_PROXY -u all_proxy -u ALL_PROXY`
   并加 `-c http.version=HTTP/1.1`。沙箱代理 `127.0.0.1:58238` 会绕过反代、导致 schannel 中断。
   反代识别：`Steam++.Accelerator` 监听 `0.0.0.0:443`，hosts 中 github.com 指向 127.0.0.1（前提：用户已开启 Watt Toolkit + DoH）。
3. **反代不通再走其他方法**（如直连、手动推送等），并在回复中说明。

此约定只规定网络通道选择顺序，不改变各操作的授权边界；工程权威仍见 AGENTS.md。

## 点阵成图 → SVG → XFL 元件（2026-12-14 定型，脚本在 tmp/ifrit-probe/）

流程：千年 `EnemyDot####.aar` 解帧 → 拼成整套动作参考图 → qwen 出图 → 切格 → 描 SVG → 装 XFL。

- **切格按版式几何，不按颜色**：参考图是自己导出的固定版式（格子等分 + 左上角 `#N` +
  外侧 1px 框线），qwen 会原样复刻；只抹这两处，内部装饰（十字/菱形/地面条）是原图本来就有的，保留。
- **描图别用大模糊**：放大 4 倍 → `UnsharpMask(3, 90, 0)` → 共用色板最近邻量化 +
  `medianBlur(3)` → vtracer `mode='polygon'`（4 倍下看不出锯齿，体积只有 spline 的 1/3.6）。
  高斯 sigma≥4 会把 1~2px 五官抹平——糊图就是这么来的。
- **色板要手动补**：近黑 `#221410` + 近白 `#FDF8EC` 必加；灰阶按亮度分档补（脸/角是低彩度主体）；
  冷色只在 `b-r>30` 处补一个（蓝眼睛），判据放松会把淡灰边吸成蓝灰。
- **去白边**：PNG 是浅底合成，轮廓最外一圈抗锯齿混了背景色。只对「亮度>165 且饱和度<22」的
  最外圈像素强制走深色；整圈压深会把脸、高光、爪子一起压死。
- **XFL**：`DOMFolderItem name="阿蒙/火精灵"` + `Include href="阿蒙/火精灵/man-X.xml"`，
  DOMSymbolItem 的 `name` 必须与文件路径一致。CS6 保存后若出现 `阿蒙/火精灵/阿蒙/火精灵/…`
  嵌套与空壳，用 `tmp/ifrit-probe/flatten_library.py` 归位。
- 时序读 `.aod` 尾部 `(累计tick, 式子)` 表，表尾 `(总tick,0)` 是循环点；`frameRate="30"` 时 1 tick = 1 帧。

## 历史调查索引

日期日志与 topics 已退出 Git 索引；本机副本只作调查线索，不作为活跃导航依赖。
需要追溯时查 Git 历史或下列既有归档，当前操作仍从上方任务入口定位。

- [整理前完整原文](../../docs/裁决存档/workbuddy-memory-cfb1952e-2026-11-03.txt)（含原始 BOM，原字节保存）
- [本轮可信度审计与裁决](../../docs/agent-memory-trust-audit-2026-11-03.md)
