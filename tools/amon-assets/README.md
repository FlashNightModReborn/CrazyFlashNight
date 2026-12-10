# 魔神阿蒙素材库

**文档角色**：阿蒙两阶段私有素材库的确定性构建入口。源单位只读，产物是新 XFL 与两个新 linkage。

## 输入与产物

| 项 | 值 |
| --- | --- |
| 一阶段源 | `flashswf/arts/new/Codex专用素材/LIBRARY` 的 `Codex/γECHO克隆兽/完全体/敌人-完全体克隆兽` 闭包（76 符号） |
| 二阶段源 | `flashswf/arts/things4/LIBRARY` 的 `敌人-硬化僵尸` 闭包（199 符号） |
| 产物 XFL | `flashswf/arts/new/魔神阿蒙/`（273 符号，含 DOMDocument/LIBRARY/PublishSettings） |
| 发布 SWF | `flashswf/arts/new/魔神阿蒙.swf`（CS6 `compile_test.ps1 -PublishOnly` 发布） |
| 一阶段 linkage | `敌人-阿蒙-一阶段`（符号 `阿蒙/敌人-阿蒙-一阶段`） |
| 二阶段 linkage | `敌人-阿蒙-二阶段`（符号 `阿蒙/敌人-阿蒙-二阶段`） |

复制时所有符号改名到 `阿蒙/一阶段/…`、`阿蒙/二阶段/…` 私有命名空间，`libraryItemName` 同步改写，内部 linkage 全部移除；原单位不被修改。

## 构建

```powershell
chcp.com 65001 | Out-Null
python -X utf8 -B tools/amon-assets/build.py
python -X utf8 -B tools/amon-assets/build.py --check
python scripts/tools/xfl/audit.py flashswf/arts/new/魔神阿蒙
```

构建脚本同时执行美术处理：

- 一阶段头部替换为描图头；二阶段头部优先使用人工调整符号源（见下节），否则用描图头；一阶段两枚头部遮罩符号退休。
- 调色：一阶段皮肤 `#844A49 → #5A1826`、鬃毛 `#F2F2F2/#B2B2B2 → #FFB32B/#E8480C`；二阶段 `#A46C5B → #5A1826`、`#643E33 → #3A0F18`、红色发光转橙红；一阶段眼部白/红转黄/橙。
- 一阶段爪手/脚掌的爪尖单独映射为骨色（见“美术调整”）。

`--check` 只读核对：符号名/itemID/引用闭包/两个 linkage/Includes；不证明 CS6 可发布。

## 头部重绘与转矢量（qwen-image → SVG）

头部换皮走本地 ComfyUI 的 qwen-image-2.1 图生图，再描成纯色 SVG：

1. **参考图只传该件自己的原元件图（image_1）**，目标特征全部写进提示词；不要同时传第二张形象参考。`denoise=1.0`。多符号部件按游戏遮挡顺序合成参考图（P2 下颌在下、头在上）。
2. 生成图用 `tmp/amon-src/headgen/build_head_svgs.py` 去背景、量核心宽度，再用 `tmp/amon-src/qwen/trace_head.py`（vtracer 1.0）描 SVG。
3. **vtracer 用 stacked 分层 + 固定调色板**：`hierarchical='stacked'`、`mode='polygon'`、`filter_speckle=16`、`length_threshold=6.0`、`palette=<15 色>`。stacked 的每层是包含上层区域的完整剪影，相邻色块的简化误差不会露出背景；固定 palette 保证输出颜色不漂移（不传 palette 会聚出 400+ 色）。
4. 不要用“按颜色独立描边 + Chaikin 平滑”：色块会各自向内收缩、细节被丢弃，SVG 自身就带空隙。
5. 预览必须按 even-odd 填充（vtracer 用子路径挖洞），`tmp/amon-src/head/svg_preview.py` 已支持；和位图对照无空缺才可接入。

当前头部源：

- 一阶段：`art/amon-head-p1.svg`（vtracer 描自 `amon_head_p1_v2_fix_00001_.png`）。
- 二阶段：CS6 人工微调过头部符号后，以 `art/amon-head-p2-adjusted.xml` 为该阶段头部的构建源（`ADJUSTED_HEAD_ART`，整段 timeline 原样复制，优先于 `amon-head-p2.svg`）；调整前版本仍保留在 `art/amon-head-p2.svg`。

## 美术调整

- 一阶段爪手/脚掌的爪尖由映射后的火焰黄改为骨色（`CLAW_PALETTE`，只作用于 `CLAW_SYMBOLS`；鬃毛等其它部位仍保留火焰色）。
- 二阶段前拳 `Symbol 253/254` 按同一 qwen → vtracer 流程重绘为张开的骨爪，保持符号根部（腕部）对齐；生成参考与脚本在 `tmp/amon-src/headgen/`。
  - 参考图：把两个拳头符号以 8× 渲染到 2048 参考表，裁出 `p2-253-ref.png`（600×500）和 `p2-254-ref.png`（720×860）。
  - 生成：同一个拳头提示词先试“握拳带短爪”，游戏内爪尖不显眼；改用 `gen_claws_open.py` 的“完全张开的兽爪”提示词（四根分开的指头、长而弯的骨色利爪、腕部不可移动），只传部件自身参考图，denoise 1.0。
  - 映射：qwen 输出保留参考构图，按“参考裁切 → 符号坐标”的同一仿射写回 SVG（253 原点 (550.05,1449.93)，254 原点 (1500,1450)，8×），因此腕部根部按原位置对齐；描图/写回脚本 `build_claw_svgs.py`。
  - 对齐核验：`part_fit.py --no-centroid-gate` 比较原拳头与新爪的包围盒，根部（顶边）253 -28.8 对原 -27.8、254 -49.6 对原 -49.6；整体宽度按爪形收窄属预期。
  - 产物：`art/amon-claw-p2-253.svg`、`art/amon-claw-p2-254.svg`，由 `PART_ART` 替换符号时间轴。

## 边界

- 当前只是素材真源：没有 units.json 条目、没有 asset_source_map 注册、没有关卡接线、没有数值脚本。
- 两阶段顶层仍保留各源单位的脚本作为占位；接线前必须替换成阿蒙自己的初始化与阶段控制。
