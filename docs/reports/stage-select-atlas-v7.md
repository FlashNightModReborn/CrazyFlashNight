# 三维选关七期建模源与恢复方法

七期覆盖废城、堕落城、黑铁会总部和荒漠的 56 个三维入口。游戏通过 WebView2 按需读取 `launcher/web/assets/stage-diorama/atlas/`。该目录共 170,609,653 字节，含 190 份压缩模型、三张地表图和一份清单。游戏运行、拉取主仓或安装每日包都无需下载下列附件。

下载前可在[证据仓发布页](https://github.com/FlashNightModReborn/cf7-evidence/releases/tag/stage-select-atlas-v7)选择附件。请用 [SHA256SUMS.txt](https://github.com/FlashNightModReborn/cf7-evidence/releases/download/stage-select-atlas-v7/SHA256SUMS.txt) 核对下载内容，清单自身的 SHA-256 为 `0932a8061a5bb445359f5590bce6ea15b69606832fc661b5a4098834eed280fb`。[FILES.tsv](https://github.com/FlashNightModReborn/cf7-evidence/releases/download/stage-select-atlas-v7/FILES.tsv) 列出包内逐件哈希，[provenance.json](https://github.com/FlashNightModReborn/cf7-evidence/releases/download/stage-select-atlas-v7/provenance.json) 记录工具版本、Blender 复开结果与游戏资源指纹。

| 附件 | 字节 | 用途 |
|---|---:|---|
| [atlas-v7-scenes.zip](https://github.com/FlashNightModReborn/cf7-evidence/releases/download/stage-select-atlas-v7/atlas-v7-scenes.zip) | 175,341,730 | 已审定的 191 份 GLB、贴图、原始清单和装配脚本。快速还原只需此包。 |
| [atlas-v7-authoring.zip](https://github.com/FlashNightModReborn/cf7-evidence/releases/download/stage-select-atlas-v7/atlas-v7-authoring.zip) | 488,522,249 | 造型脚本、原画索引、参考图、镜头数据、对照样本和重建入口。 |
| [atlas-v7-bakes.zip](https://github.com/FlashNightModReborn/cf7-evidence/releases/download/stage-select-atlas-v7/atlas-v7-bakes.zip) | 261,217,383 | 229 份烘焙中间产物，供场景装配和模型继续编辑。 |
| [atlas-v7-library.zip](https://github.com/FlashNightModReborn/cf7-evidence/releases/download/stage-select-atlas-v7/atlas-v7-library.zip) | 241,774,856 | Blender 5.2.1 编辑工程，159 个集合、970 个对象、290 张内嵌贴图。按工作台排列，地理位置以装配清单为准。 |
| [atlas-v7-vehicles.zip](https://github.com/FlashNightModReborn/cf7-evidence/releases/download/stage-select-atlas-v7/atlas-v7-vehicles.zip) | 37,895,276 | 猛虎、犀牛、磁暴和吉普的可动 Blender 工程、节点表、11 份 GLB、试车场和接入说明。可单独取用。 |
## 恢复场景

在已包含七期实装的游戏仓根目录打开 PowerShell。下面以 Python 3.12 和一个空的短路径工作目录为例，假设所需附件已放入该目录。使用历史镜头或验证旧数据时，原始关卡依据见[实装前的游戏版本](https://github.com/FlashNightModReborn/CrazyFlashNight/tree/8732dac386fbf80f82ad93064a85897060c9e318)。

只还原游戏资源时，解压场景包并生成导入所需的中间文件。脚本会在 `work/audit` 内写入统计。

```powershell
$env:CFN_REPO = (Get-Location).Path
$art = 'C:\CF7Art7'
Expand-Archive -LiteralPath "$art\atlas-v7-scenes.zip" -DestinationPath $art
New-Item -ItemType Directory -Force -Path "$art\work\audit" | Out-Null
python -B -X utf8 "$art\work\runtime7.py"
```

要编辑造型或重建离线审图页，改用全新的目录，设置同样的 `CFN_REPO` 和 `$art`，将三个包按原目录结构合并。已验收的烘焙结果和计时样本可以直接复用。复验环境为 Python 3.12.10、NumPy 2.4.2、Pillow 12.2.0、SciPy 1.18.1 和 embreex 4.4.0.post1。

```powershell
foreach ($part in 'scenes','bakes','authoring') {
    Expand-Archive -LiteralPath "$art\atlas-v7-$part.zip" -DestinationPath $art
}
python -B -X utf8 "$art\work\rebuild7.py"
```

两种路径都生成 `outputs/本机选关预览·七期/`。下面第一条命令会写入当前工作树，仅在需要重新导入时执行。日常完整性检查单独执行第二条即可。

```powershell
python -B -X utf8 tools/import-stage-select-atlas.py --source "$art\outputs\本机选关预览·七期"
python -B -X utf8 tools/import-stage-select-atlas.py --check
```

## 范围与复验

- 两条路径各在空目录恢复，重新导出的 194 个运行文件逐件相同。模型库和四台可动车的公开副本清除了编辑器文件浏览目录，逐个复开核对网格、动作、集合和贴图。
- 造型脚本在 `work/models/`，场地组合见 `work/make7.py`。归档内的预览适配器和画面用于复核当时的美术结果。现役界面和加载逻辑在游戏仓 `launcher/web/modules/stage-select/`，不要把历史预览脚本覆盖到游戏中。
- 审图清单含 147 个视角，正式选关提供 133 个，其中 27 个读取通关记录。仅供对照的 14 个视角及其独占模型不随游戏分发。后续屏幕导航、地下研究所标记和视角控制由主仓维护。回归入口见[选关验证](../../agentsDoc/testing-details.md#suite-stage)。
