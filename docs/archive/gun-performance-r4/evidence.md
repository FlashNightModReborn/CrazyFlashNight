# R4 证据索引

此处包含题图的版本对应关系。复盘用，盲测时不要提供给被评者。

## 仓库内可复查

- 图谱首次固化 `6c847f98336`。用 `git show 6c847f98336:data/gun-atlas/svg-feasibility.v1.json` 查看当时的 `summary.rootTiers` 与 `summary.tiers`。发布版改用 `ca3f000b43c1`。
  静态标注、编辑增量和派生物各自有用途。
- 双持层次用 `git diff f25b0d602b8 2196f80d54e -- flashswf/arts/things0/LIBRARY/CFN107/持枪容器-双枪.xml`。
  折管用相同范围比较 `tools/gun-performance/series.json` 中的 `profiles[id].paths.barrel`，三处变化见 [K3](cases/mechanisms.md#edge)。
- [首发摘录](shots.csv)从 R4 的「首发角度.csv」筛选「回稳版」且「校准筒轴」的 r4-main、r4-up、r4-down 三个场景。保留原次序、单位与舍入，删除测试槽位列。每场景四款，共 12 行。
  原文件 SHA-256 为 `a45f66c8ce63dd577d8be6596939ebce0148341bfbc82b11d5d51440046f6460`。
- [枪械演出手册](../../../tools/gun-performance/README.md)给出现役测试入口。离线逻辑测试可以重跑今天的实现，不能据此复刻当时未提交的草案或已回收的实机候选。
- 部署身份读 `git show ca3f000b43c1:config/build/runtime-release-consensus.json`。
  [GitHub 审计](https://github.com/FlashNightModReborn/CrazyFlashNight/actions/runs/52139581779) 只证明发布链。
  标准入口范围见[发布边界](README.md#delivery)。

## 六张试排原图

来源为项目内角色构筑素材与离线骨架试排，用于比较握位、层次和剪影。均为 494 × 600 透明 PNG，从当时对照页同源样片中按字节保留，合计 680,775 字节。没有将影视参考照或外部游戏画面作为试题。两张历史对照页的内嵌 PNG 解码后，与各自样本的 SHA-256 相同。
只改文件名，未裁剪、重画或标注。静态图不能证明实机运动、开火帧或完整动作。

| 文件 | 对照页中的角色 | SHA-256 |
|---|---|---|
| [pose-14.png](blind/pose-14.png) | B 路线对照 · C 前托 | `208a389b037d70caf03b26ab2bbc065db2ef69a29c5c5b1a1a8d1f6e5d926874` |
| [pose-31.png](blind/pose-31.png) | B 路线对照 · R3 待机 | `a2aa2c6d868679c755532d046bd5a4a765a2f652ceb6f63746cae71f5b1e9f53` |
| [pose-36.png](blind/pose-36.png) | 枪线与肩位 · 锁端面调整肩线 | `ba908a427b1b4a50a345d6e62e0c74cfd1069942c20fbda59f14bf2b91f119c1` |
| [pose-58.png](blind/pose-58.png) | B 路线对照与枪线试排 · B+ | `2ea4db4c05d09a722a8cac73c2ab752baf514f6b99cc3e76c7f79907b47f245a` |
| [pose-77.png](blind/pose-77.png) | B 路线对照 · 原 B | `06c5c94bb81165eea27e322209c35ca6e0c9d600eec3dd8d1d5db9b600231266` |
| [pose-92.png](blind/pose-92.png) | 枪线与肩位 · 单绕扳机 | `bd7000caa4b38bafa5ace79b06fdc7ce6a87ea383b2278ae0c5b7c87344144bc` |

## 历史材料定位

下表是编写时核对的存档指纹，保留 SHA-256 前 16 位以便已有原件的维护者区分批次。现役构建与协作者查阅均无需原始会话。完整对话、外审原稿、玩家信息、大型回放和临时工程不放入本目录。外审的项目分期、建议与计数以[本地复核裁决](README.md#review-one)为准。

| 来源 | 定位指纹 | 支持的判断 |
|---|---|---|
| 反重力 · pilot12_calibration.md / gun_atlas_delivery_report.md | `1bf0470b2ebd7bac` / `d1ac05f8a59bfd06` | 首轮标点口径、范围与静态边界 |
| CF7-枪械图谱与演出评估.html | `40dd2bea3e518c78` | 源标记复验、试点选择 |
| 六枪实机验收.html / 六枪R2实机验收.html | `2a9b48b9a77606e4` / `97c32a60504699b4` | 配装、分手换弹、前后两轮观测范围 |
| R2 · test-fire-r2.cjs.log / 32枪实机验收.html | `ca70a0fac90f42fd` / `585e24fb702fbd50` | H1 取鼠标路径的相邻峰值、首批扩量结果 |
| 枪械演出验收说明.md | `6a387f705989c82d` | 386 款及 G3 带件、裸装对照 |
| 反重力 · gun_presentation_adversarial_review.md / 反重力复核二审.html | `af39311d61d5bdde` / `2d763f3b9e4f320c` | 第一次外审及接触、错类、坐标复算 |
| P0–P2 · 验收说明.md | `fbfe24eb7d58f59c` | 关节、回放、打断与覆盖边界 |
| 反重力 · p0_p2_incremental_cluster_review.md / 枪械演出二审与数据外置评估.html | `cde4e69895590f38` / `dba0a2238f7354b4` | 第二次外审与九组裁决 |
| 外置版 · 验收说明.md / 枪械演出验收复核.html | `36024e4d0dd27028` / `6f65e4d61a55583f` | 等价、#559、P99 改与 725 反馈 |
| R3 · 验收说明.md / 首发离线样本 angles.json | `6fc805fd3ac23ff6` / `1b1f8b64966dc64d` | R3、P3、筒轴与提交时点 |
| B路线-四款姿势对照.html / M202-枪线与肩位.html | `955f1337b8bdd700` / `2163c5479d30339c` | 试题原图和肩部投影测量 |
| R4 · 验收说明.md / 发布回执.md | `90fea39f52e6684e` / `4a64c46f3f88b1ba` | 最终抽样范围与正式入口 |
