# 点阵/参考图逐帧描矢量工具（dot-frame-tracer）

**文档角色**：把千点阵（EnemyDot####.aar）整套动作的 qwen 重绘参考图切成逐帧 SVG 的长期工具。
负责「切格 → 去混色 → 放大锐化 → 量化 → vtracer」这一段；**不写 XFL/SWF**，装元件与 CS6 发布仍按
[美术资产装配](../../agentsDoc/art-asset-assembly.md) 与任务脚本执行。

## 依赖

Python 3.10 + `numpy` / `pillow` / `opencv-python` / `vtracer`（本机 `py -3.10`）。
`svg_preview`（纯 Python 渲染预览）在 `tmp/amon-src/head/svg_preview.py`，仅审阅用，不是依赖。

## 流程（三步）

1. **导出参考图**（已有前段工具，tmp 里）：`anim_sheet2` 把 `.aod` 时序帧拼成 1024 整版
   （4 列等分、1px 外框、左上角 `#N`）；qwen 重绘后仍带这套版式。
   - 提示词要短：只要求「完全参考原图形状/动作，改硬黑线矢量色块风格」+ 一两句形象描述。
   - 一阶段/二阶段这类多形态怪必须分开出图（如赤龙：0194 飞行 / 0195 落地）。
2. **切格** `slice_sheet.py`：
   ```bash
   py -3.10 tools/dot-frame-tracer/slice_sheet.py <参考图.png> <cols> <rows> <输出目录> <prefix>
   ```
   按前景覆盖度峰值自动定位真实格线（qwen 行线会漂移，如 253/510/760，不能按 256 等分，
   否则跨行动画纵向跳 3~9px）；按真实格线 ±inset=4 裁格；只抹左上角 13%×9% 的 `#N` 序号；
   **只把与格边连通的本底色当透明**（内部火心/白高光虽近底色但被前景包围，必须保留，否则出黑洞）。
   输出 `<prefix>-cNN.png`（二进制 alpha）+ `<prefix>-meta.json`（每帧 bbox/尺寸、格线坐标）。
3. **描 SVG** `trace_frames.py`：
   ```bash
   py -3.10 tools/dot-frame-tracer/trace_frames.py <切格目录> <prefix> --colors 32 [--outdir 目录]
   ```
   产出每帧 `<prefix>-cNN.svg`（viewBox = 单格×4，用于 XFL `shapes_of(svg, matrix)` 缩放装配）
   和 `-flat.png`（量化图，排查用）。

## 参数与踩坑（2026-12-15 赤龙定稿，全部来自对照实测）

| 环节 | 做法 | 踩过的坑 |
|---|---|---|
| 放大 | LANCZOS ×4，`UnsharpMask(3, 90, 0)` 只锐 RGB | 大高斯 sigma≥4 会把 1~2px 五官抹平；再高倍数不增信息 |
| 去混色 | 轮廓最外 1px 圈（`band`）：按亮度估覆盖率 `a`，能反混合回暗描边色，`a<0.30` 丢弃 | 整圈压深/整图阈值会把米色翼膜、浅色高光一起吃掉；只动 band |
| 透明填充 | 透明区 RGB 用最近前景色填充后再 LANCZOS | 否则 LANCZOS/锐化把浅底色拉进轮廓，出灰白边 |
| 共用色板 | MEDIANCUT(colors-2) + 强制 `#221410`/`#FDF8EC` + 灰阶 3 档 + 冷色强调（b-r>30） | 只给 22 色会把脸/角/眼并掉 |
| 帧内补色 | 每帧离共用板 ΔRGB>55 的成片色（≥40px）再聚 6 色追加 | 火焰这类只出现在 1~2 帧的颜色会被共用色板丢掉，量化成米色/黑块 |
| 量化 | 最近邻映射到色板 + `medianBlur(3)` | — |
| vtracer | `mode='polygon'`, `filter_speckle=4`, `layer_difference=1`, `length_threshold=4`, `corner_threshold=45`, `splice_threshold=35` | **`filter_speckle=18` 是糊图元凶**：只留 234 paths/72KB，脸/鳞/爪全被删；改 4 后 2445 paths/236KB。此前火精灵/伊夫利特的旧档也用过 18，后续若返工可按本工具重描 |

**体积账**：高保真是拿体积换的。赤龙 33 帧 SVG 合计 9.6MB → XFL 展开约 27MB → 2026-12-15 CS6 实测
SWF 从 2.8MB 涨到 4.6MB（0 错 0 警，VA 峰值 42%）。要让体积回退，优先把
`filter_speckle` 调到 5~6 或 `length_threshold` 调到 6，别降色数（降色脸部先崩）。

## 边界

- 只读输入图，只写你指定的输出目录（一般是 `tmp/<项目>/...`）；不碰 XFL、不发布 SWF。
- 参考图版式假设：外框 1px、左上角序号、格子数 = 参数 rows/cols；行线可漂移。
- 角色默认朝向沿用点阵原图（朝左）；工程 man 元件如默认朝右，由装配脚本决定是否镜像。
- 元件装配（Layer 10、判定框、图层注入、DOMDocument 登记）参数因怪而异，见 `tmp/ifrit-probe/`
  的 `dragon_build.py` / `build_symbols.py` 等任务脚本与当日记忆，不属本工具职责。
