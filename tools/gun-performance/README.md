# 枪械战斗演出与分组试玩

仅在玩家常驻持枪姿态按当前装扮代次绑定。M4A1、M4A1 狱火、AK47、Glock 18、P90、M249 和 Mossberg500 为已试玩通过的七个外观。另按 batch32.json 的四批分件接入 24 款长枪和 8 款手枪槽武器。其他外观、旧姿态和非玩家 AI 保留原表现。静态图标、纸娃娃和原生美术库不随试点改写。

## 数据与画面

1. 先按 [枪械图谱](../gun-atlas/README.md) 维护原始标注和修订。图谱提供几何位置。装备是否生效仍由 ModRegistry 和现役装备系统决定。
2. 使用同一外观首帧 PNG 的像素坐标在 build_pilot.py 描述移动轮廓。pilot-sources.json 固定美术摘要和注册点。换图应重审轮廓。生成器统一变换到装扮空间并检查方向，生成 GunAtlasPilot.as 与 GunAtlasWaveA 至 D。运行时不加载这些 PNG。
3. GunPartRig 只为匹配的装扮创建同级图层，从本机正在显示的原生影片剪辑取得两倍纹理。运动时用反向轮廓在原画开孔，以同一纹理填充活动件并露出补画的内构。静止时摘除遮罩并隐藏活动件画稿。插件可固定在枪身、弹匣或顶盖。动态余弹和弹链在动作开始时重新采样。装扮更换按持有者身份清理。
4. GunMechanismPose 按原版换弹位置采样每只手的位移、转动和抓放。击发位移只跟随持枪系统的真实提交。单持沿用副手触碰轨。双 Glock 交替以枪柄下压腰侧备匣，闲手警戒。双持中的前置盒匣、P90、Mossberg500 先把非装填枪暂挂于侧面，再腾出手操作。手动下挂换弹不播放主弹匣动作。原版弹药、提交帧、射速、射线与打断仍由现役驱动决定。
5. ShellSystem 按持枪实例将抛壳窗和可见端面投射到游戏空间。Mossberg500 以三游戏帧延迟跟随泵动，P90 下抛使用 AS2 弹壳池。保留原发射点、弹种和无壳策略。光束继续走原有照明控制器。

## R2 运动与落地

- 连发全程保持握把抓点，限制伸直临界点的肘角变化。Mossberg500 单持使用预持姿态，泵把和前手共同运动。M249 按实际射击回执叠加 16 帧缓释曲线。准备发射时读取原始枪口，枪口火光与弹壳投射按显示偏移补偿，成功提交后恢复最终显示。
- 每个换弹段拥有一个释放凭据。只在完整姿态提交后触发，一手一段最多一次，轨迹采样、同帧重复、切皮重绑不重复丢匣。提前换弹同样直接丢匣，不更改弹药经济。P90 的旧弹匣窗按本次余量绘制，弹链箱有独立落地速度和低回弹，管仓无弹匣。手动下挂沿用原分支。
- GunMagazineDrop 冻结旧弹匣和附加件的独立位图，按原缩放、倾角和左右朝向在当前地图运动。出生后不依赖武器引用，冻结当时角色 Z 作为地面。落地用 add2map4 全矩阵写入当前 deadbody 第 2 层并回收。换图清理，暂停不推进。最多 8 个活动物、每个 96 × 96 区域 8 笔、每地图 256 笔。视觉效果关闭、不可用的地图图层或超预算按装饰处理，不阻塞换弹。

当前为战斗倍率样片。手位按二维投影做接触，轮廓在绑定后由现有原图采样。手部细分、近景放大、极端角度、切换时复位和高负荷掉帧仍需人工复核。

## 首批扩展与双持节奏

batch32.json 固定四批各八个装扮、原图 SHA、注册点、活动轮廓、匣口、拉柄、底部挂点、底板半宽和试玩插件。先在实际首帧图上分清固定机匣与活动部件。图谱的 topSeat 有时位于枪内，演出配置用外露接缝作为移动原点，保留图谱原文和装备逻辑。脚本按配置生成 4 个独立 AS2 类，GunAtlasPilot 按装扮懒加载并缓存。生成后核对原生像素与实机两部分证据。

带独立抛壳窗的款式开火时只移动窗内机件，拉柄留给装填。随动机件按每把枪的有效行程运动。五把带固定前握把的武器沿用自己的支撑点。扩容件作为弹匣的子件一起脱落。试配用于验证可见部件，未穷举全部改装组合。

双持引用首帧上身基准，进出仍走 GunPoseTransition。每手沿真实换弹段推进。握把供弹的武器单手斜收、下压腰夹并提回警戒，另一只手保持朝前。前置弹匣和顶置、管仓武器临时挂低另一把枪，由腾出的手跟随装填。提前换弹避免多做一遍拉柄动作。混合双持沿用异枪的原有补弹规则，若两手均有余弹，须等第一手完成后再次请求换弹。

## 生成与验证

从仓库根执行。去掉 build_pilot.py 的 --check 参数可重新生成全部 39 个外观的配置。

```powershell
python -X utf8 -B tools/gun-atlas/compile_atlas_deliverables.py --check
python -X utf8 -B tools/gun-atlas/test_atlas_integrity.py
python -X utf8 -B tools/gun-performance/build_pilot.py --check
python -X utf8 -B tools/gun-performance/build-pixel-probes.py
node tools/gun-performance/test-motion.js
node tools/gun-performance/test-wave-motion.cjs
node tools/gun-performance/test-paired-motion.cjs --json
node tools/gun-performance/test-fire-r2.cjs
node tools/gun-performance/test-drop-r2.cjs
node tools/gun-performance/test-mods.cjs
node tools/cfn-107/persistent-tests.js
node tools/cfn-107/reload-tests.js
node tools/cfn-107/test-tactical-fire.js
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/run-gun-part-pixels.ps1
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/publish-asloader-modules.ps1 -TimeoutSeconds 900 -QuitFlashAfterPublish
```

原生测试使用真实共享资源，验证六个基础外观的 14 个移动轮廓、原位开孔、移位图色、复原、动态子件和换装释放，还检查 7 次实际掉匣贴地、管仓拒绝及跨世界清理，再运行原姿态、指针与持续持枪夹具。32 款新增武器另用三包原始资源检查 82 处轮廓和 6 次掉匣。狱火来自另一资源包，在隔离游戏里单独验证。前后证据分别保留。

## 试玩与回归

按 automation/README.md 选择匹配的本地开发候选。关闭其他游戏实例。只选已有 99 级、能进房间的 cf7_agent_ 测试模板，测试只写全新随机隔离槽。不要把真实角色作为种子。需要时按 tools/cf7-agent/README.md 仅在当前进程解析 DOTNET_ROOT 和 DOTNET_ROOT_X64。

```powershell
node tools/gun-performance/journey.cjs . <测试模板名> 1 2 3 4 5
node tools/gun-performance/journey.cjs . <测试模板名> 6 7 8 9 10 11 12 13
```

原 1–5 组为 M4A1 与 Glock 18、AK47 与 P90、M249 与 Mossberg500、M4A1 狱火与双 Glock 18、无附件 M4A1 与 P90 / Mossberg500 混合双持。每组均从装备状态开始，切换枪态、真实击发、换弹、检测独立掉匣、一次贴地、分手腰插、复位并保存退出。自动化结果在 tmp/workbench-live-e2e/gun-performance 下，成功后仅释放本轮自动化克隆。失败记录和未确认退出的槽位须保留。

扩展测试 6–13 分别对应试玩菜单 1–8。每组从第一款长枪开始，通过装备界面依次切换第二和第三款，再实际使用双持。试玩组号 9 和 0 分别为原 4、5 组。分组与器材取自 kit.cjs 的 racks。每组第二级选项 1–3 为三款长枪加双持，4–6 为同样长枪加单持。其余同组长枪保留在背包里。

open-pilot.cjs 是同配装的人验入口。需要绑定明文候选清单、组号及本机测试模板。它使用启动器已经支持的 normal 交互测试槽，每次启动新建隔离档，保留已经试玩过的测试角色。不提供自动签收或正式发布。
