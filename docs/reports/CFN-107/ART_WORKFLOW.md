# 在 Flash CS6 里修改持枪动作

编辑原始元件的关键帧、变换和补间。`CFN107` 元件与姿势表由工具生成，直接改动会在下次同步时被覆盖。改动作可以沿用现有 CS6 工程，不需要在脚本中填写矩阵。

## 从哪里改

| 想改什么 | 在库中打开 | 保留的约定 |
| --- | --- | --- |
| 主角举枪、握点、换弹、声音 | `things0.xfl` 的 `移动射击动画层/{长枪、手枪、手枪2、双枪}上身` | 保留枪和枪2实例、动作标签、声音与结算帧脚本。两个未命名上臂靠前的是近臂。单持二在接枪时要保留换手轨。 |
| 主角放松与收枪 | `sprite/手枪站立`，其余三态在 `主角动画层` 下的同名站立元件 | 采样站立原稿的放松姿势。收举过渡由 `GunPoseTransition` 在游戏中连接。 |
| 主角腿部与遮挡 | `移动射击动画层` 下的 `长枪-手枪2` 站立和行走右腿、`长枪-手枪` 站立和行走左腿 | 近腿遮胯，握枪手在腰带前。修改后对照正下方射击和双枪副手。 |
| 牛仔左轮与换手 | `素材库-牛仔支线.xfl` 的 `主角模板牛仔/动作/手枪上身` | 第 2 帧按头、身体、左右手和上下臂实例名绑定。两把枪的实例都叫手枪，保留「手枪」「手枪2」两个图层名。第 45 至 78 帧提供转枪关键姿势。 |
| 牛仔腿和姿态 | `主角模板牛仔/主角-牛仔` | 读取双枪站立、行走、蹲、跑四个标签。`持枪手枪`、`持枪手枪2`、`持枪双枪` 是连续三个自动生成帧，新增动作放在区间外，勿用一个关键帧跨过边界。 |
| 牛仔长枪 | `主角模板牛仔/动作/长枪上身`、`动作/长枪动作模板`、`牛仔素材-骨骼/身体` | 可重命名手臂和枪的图层。保留每帧骨骼实例名、`label` 层、肩部 MagnetTargets 及动作模板的身体、头轨。`__cowboyBodyAuthor` 和 `__cowboyHeadAuthor` 由工具同步。 |

主角工程位于 `flashswf/arts/things0`，牛仔工程位于 `flashswf/arts/new/素材库-牛仔支线`。主角的绑定矩阵从 `主角动画层/主角状态编排` 读取。编辑此编排后按 [动作分库流程](../../../tools/things0/README.md) 重新生成 `主角-男`，并保留四份静态站立原稿。表中帧号按 CS6 从 1 起算。画参考线或复制肢体作参照时请用引导层，避免被当作第二条同名动作轨。遇到缺件或重复实例时先检查原稿，再运行生成器。

## 同步和检查

只改 `things0` 时，先按以下顺序检查主角持枪体、换弹声音槽与动作路由。第一条仅核对主角工程和它的派生数据。如果预期中的稿件更新造成差异，先备份，再去掉第一条中的 `--check` 生成，核对差异后重新检查。换弹槽由 `reload_tracks.py` 维护。原上身 12 个内嵌音位置已改为已登记的帧脚本，生成的 2、3、5、6 槽仍对应原来的四种音。第 4 槽继续使用 `子弹上膛.wav`，第 1 槽只停帧。若打断后第一声复用上一次的槽，`GunReloadDriver` 先回静音槽再触发。不要把弹药、输入逻辑放进声音槽，不能直接改派生 XML。见[音频登记与发布规则](../../../tools/things0/README.md#音频边界)。

```powershell
python -B tools/cfn-107/build-persistent-assets.py --check
python -B tools/cfn-107/test-persistent-assets.py
node tools/cfn-107/reload-tests.js
python -B -m tools.things0.audio --inventory tmp/things0-audio.json
```

### 主角与牛仔联合检查

牛仔已使用统一双枪工程。以下旧联合入口在此布局下仍可能报告未生成的牛仔 `DOMDocument.xml` 或旧姿势测试不兼容。出现这些错误时保留原稿，勿用联合 `--apply` 尝试强制刷新。独立的主角检查不能代替牛仔工程验收。

保存并关闭这两个工程，在仓库根目录运行以下命令。需要 Python、lxml 和 PowerShell。

```powershell
python -B tools/cfn-107/build-gun-art.py --check
```

默认只检查。列出「待更新」并返回 1 表示有派生文件需同步。若出现错误栈，先修复源稿或工具环境。核对文件范围后，依次执行以下命令。

```powershell
python -B tools/cfn-107/build-gun-art.py --apply
python -B tools/cfn-107/build-gun-art.py --check
python -B tools/cfn-107/test-gun-art.py
python -B tools/cfn-107/test-persistent-assets.py
node tools/cfn-107/reload-tests.js
```

工具先在内存和临时目录里生成结果，再备份将被替换的文件到 `tmp/gun-art-backups/<时间戳>`，仅写入有变化的文件。第二次检查应无差异。要恢复某一项，先关掉工程，再从备份按相对路径取回原文件。备份不包含运行命令之前已保存的手绘修改。保存原稿时请另用版本控制保留历史。

## 交给程序编译

- 生成器只写源文件。主角 XFL 有改动时用 CS6 发布 `things0.xfl`。牛仔 XFL 或包含的 `CowboyLongGunPoseData.as` 有改动时发布 `素材库-牛仔支线.xfl`。
- `PlayerGunPoseProfile.as` 或 `GunReloadData.as` 有改动时，使用 `scripts/publish-asloader-modules.ps1` 成套编译。单纯重新生成清单不改变游戏画面。
- 修改时长、事件或层序后，在实机对照左右朝向、极端俯仰、收枪途中第一发、移动换弹、射击打断和副手换弹。单持一和二分别复核六个方向搓招。测试数据不能代替美术验收。
