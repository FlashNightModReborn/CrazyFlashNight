# 原序 D-12 棱堡链炮 · 纯矢量权威源稿归档

本目录保存 `D-12 棱堡链炮`（原序（Elementa）设计局 × 星际联盟 Astra 设计局 · 61 号共同计划第 12 号重型阵地压制子项）的纯矢量 SVG 元件库与组装清单，作为 `tools/d12-bastion-assets/build.py` 向 `flashswf/arts/new/Antigravity专用素材/Antigravity专用素材.xfl` 生成原生 Flash 元件的唯一上游源。

## 归档边界

- 共 76 份 Flash 原生 `M/L/Q/Z` 路径 SVG，另附 `data/flash_xfl_blueprint.json`、`data/shield_deploy_matrices.json` 和 `source-manifest.json`。其中 `symbols/SYM_mount.svg` 提供前提把、后托座、反光、读数和两枚战技图标。
- `symbols/SYM_heavy_blast.svg` 提供常规爆闪、退焰和反光。`symbols/SYM_bastion_gate.svg` 提供盾内暖焰、六边形交点、盾外冷焰和沿盾缘散开的两拍余光。两者通过 `tools/d12-bastion-assets/build.py` 装入独立的停帧元件。
- `symbols/SYM_turret_blast.svg` 提供炮台的上下两束亮芯和两组飞散光。在 `炮焰` 的六个姿态中与原有零星火花一起装配。
- **不含**任何第三方参考模型/贴图或离线预览栅格图（PNG/GIF）。

## 装配与校验

```powershell
python -B -X utf8 tools/d12-bastion-assets/build.py
python -B -X utf8 tools/d12-bastion-assets/build.py --check
python -B -X utf8 scripts/tools/xfl/audit.py flashswf/arts/new/Antigravity专用素材
```
