# 刀剑 / 拳脚 / 枪械被动与搓招技能图标装配

本工具将 38 张 128×128 RGBA 技能图标（12 枚原有被动技能超分 + 24 枚搓招技能图标 + 2 枚搓招开关图标）装配进现役共享图标库 `flashswf/arts/素材库-物品技能图标/素材库-物品技能图标.xfl`，并从编译后的 SWF 校验导出且派生 Web 无损 `.webp` 图标与 `launcher/web/icons/manifest.json`。逐项 SHA-256、CRC32、itemID 与 `.dat` 缓存编号见 `manifest.json`。

## 源稿与流派配色

- 源稿保存于 `flashswf/arts/素材库-物品技能图标/LIBRARY/技能相关/位图/<技能名>.png`（128×128 RGBA PNG）。
- 流派底板着色（`技能相关/图标素材/技能背景`）：
  - 刀剑系（16 枚）：`tintMultiplier=0.63`, `tintColor=#4CDDFF`，浅灰白底（`#F2F5F8`）配圆形冷蓝/深藏青剑气风格。
  - 拳脚系（12 枚）：`tintMultiplier=0.63`, `tintColor=#006666`，深炭灰底（`#232629`）配灰/白圆环及纯白极简剪影。
  - 枪械系（10 枚）：`tintMultiplier=0.44`, `tintColor=#00DBFF`，纯白底（`#FFFFFF`）配纯黑高反差扁平剪影。

## 重建与验证

需要 Python 3、Pillow、NumPy 及 `tools/cooking-icon-assets/build.py`、`tools/cf2-boss-assets/bitmap.py`。在仓库根目录运行：

1. 写入 XFL 位图 `.dat` 缓存、`DOMDocument.xml` 与 38 个图标包装元件：

```powershell
python -B -X utf8 tools/skill-icon-assets/build.py --build-xfl
python -B -X utf8 scripts/tools/xfl/audit.py "flashswf/arts/素材库-物品技能图标"
```

2. 使用真实 Flash CS6 GUI 发布共享库 SWF（遵循 `scripts/FlashCS6自动化编译.md`）：

```powershell
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/compile_test.ps1 -Target "flashswf/arts/素材库-物品技能图标/素材库-物品技能图标.xfl" -PublishOnly -VerifySwf "flashswf/arts/素材库-物品技能图标.swf" -TimeoutSeconds 180
```

3. 刷新道具与技能 linkage 映射表，并从编译后 SWF 校验且派生 Web 无损 `.webp`：

```powershell
python -B -X utf8 tools/linkage_scanner/scan_linkage.py --xml-only
python -B -X utf8 tools/skill-icon-assets/build.py --bake-web
python -B -X utf8 tools/skill-icon-assets/build.py --check
```
