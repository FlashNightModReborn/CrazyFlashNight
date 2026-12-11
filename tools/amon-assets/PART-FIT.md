# 部件替换尺寸/位置验收规范

用途：换皮时把新部件灌进原符号后，确认它的**大小和位置**与原件一致。适用于头部、四肢、武器等任何“原符号内容替换”的部件；不做整帧换皮。

## 判定口径

1. **同一符号坐标系比较**：原件和新件都在各自 XFL 的 LIBRARY 符号里，父级实例矩阵不变，所以直接比较符号内部内容即可。不要拿屏幕截图或不同缩放的两张图比较。
2. **核心轮廓优先**：新部件常带火焰、鬃毛、角等装饰。用 `--exclude` 排除装饰色（阿蒙头排除 `#E87606,#F89607,#FFC22A,#FFE08A`），只比较“头骨/本体”的包围盒、面积、质心。全轮廓只能做参考。
3. **位置看连接枢轴**：头部看脖子接点（符号原点/颈部），四肢看关节，不强制质心重合；缩放围绕枢轴进行，保证挂点不漂移。质心差只记录，不作为门禁。
4. **宽度优先**：头部高度容易被角/鬃毛拉长，面积容易被镂空/描边影响；以核心轮廓宽度比作为主指标。`--axis height|area` 只用于确实以高/面积为尺寸定义的部件。
5. **必须过全身目检**：数值通过后，编译 SWF、导出全身帧，放大看脖子是否接上、有没有悬空/穿插；以目检为准。

## 工具

`tools/amon-assets/part_fit.py`：递归读取符号（跳过 mask 层），把原件和新件栅格化到同一坐标系，输出 bbox/面积/质心、建议缩放和红/青/黄叠加图；宽度比超出容差（默认 ±12%）时退出码 1。

```sh
# 阿蒙一阶段头（原件 = 完全体克隆兽头部）
python -B tools/amon-assets/part_fit.py \
  --donor "flashswf/arts/new/Codex专用素材/LIBRARY/Codex/γECHO克隆兽/完全体/分件/头部.xml" \
  --repl "flashswf/arts/new/魔神阿蒙/LIBRARY/阿蒙/一阶段/分件/头部.xml" \
  --exclude "#E87606,#F89607,#FFC22A,#FFE08A" --axis width --no-centroid-gate --name p1-head

# 阿蒙二阶段头（原件 = 硬化僵尸 Symbol 252）
python -B tools/amon-assets/part_fit.py \
  --donor "flashswf/arts/things4/LIBRARY/Symbol 252.xml" \
  --repl "flashswf/arts/new/魔神阿蒙/LIBRARY/阿蒙/二阶段/Symbol 252.xml" \
  --exclude "#E87606,#F89607,#FFC22A,#FFE08A" --axis width --no-centroid-gate --name p2-head
```

输出在 `tmp/amon-src/part-fit/<name>-overlay.png`：红=原件、青=新件、黄=重合。颜色对不上时先看叠加图，再看 JSON。

## 应用与复验

1. 把建议缩放写进 `tools/amon-assets/build.py` 的 `HEAD_FIT`（以后其他部件用同类 `*_FIT` 配置），围绕符号原点缩放，不要围绕质心；需要额外平移时另加 transform，优先保连接点。
2. 重建：`python -B tools/amon-assets/build.py`，再 `--check` 和 `scripts/tools/xfl/audit.py`。
3. 复跑 `part_fit.py`，宽度比应回到 `1.00 ± 0.05`；质心差可忽略（枢轴已固定）。
4. 编译：`scripts/compile_test.ps1 -Target 'flashswf/arts/new/魔神阿蒙/' -PublishOnly -VerifySwf ...`。
5. FFDec 导全身帧：`tools/ffdec/ffdec-cli.exe -format sprite:png -export sprite <outdir> <swf>`，重点看脖子接点，其次看头与身体比例、朝向。

## 阿蒙当前结果（2026-12-07）

- 一阶段头宽度比 1.186 → `HEAD_FIT=1.186` 后复测 1.009；二阶段 1.229 → `HEAD_FIT=1.229` 后复测 1.000。
- 缩放围绕符号原点（颈部/下颌铰点），全身帧目检脖子已接上；编译产物 `魔神阿蒙.swf` 353,313 字节。
- 局限：原件若主要靠粗描边/遮罩成形，工具的面/面积会偏小，此时只信宽度并务必目检；描边暂未计入轮廓栅格。
