# Wings 原生素材与战斗接入

**文档角色**：Wings 的源文件归属、确定性装配、验证入口和本轮证据边界。
**代码起点**：`8a0e79a1b3b09e3c7320f88fbc0b96dc804479d6`。

Wings 使用兵种 `464`，按用户指定的阶段 `7`、档次 `8` 从怪物公式生成属性。显示名为 `「翼」型克隆特工`，linkage 为 `敌人-CF6Wings`，写入共同属性表 [CF6重制敌人.xml](../../data/enemy_properties/CF6重制敌人.xml)。原版 `兵种373 / 敌人-闪6特工` 保持独立。

## 身体分件与动作衔接

十二个通用分件仍存于 [CF6Wings-R5/parts](../../flashswf/arts/new/Codex素材源稿/CF6Wings-R5/parts/)，沿用 R3 的 viewBox、注册点和动作矩阵。髋、膝、踝、肩、肘保留闭合底色，交接处另画开放轮廓。站立时 851 覆盖 850，行走时顺序相反。调整时应同时检查两个方向的接色和外侧剪影。A06、A08 场景版由站姿和独立玫红色表派生。

空手攻击时近侧支撑腿有横向偏移。[屈膝分件](../../flashswf/arts/new/Codex素材源稿/CF6Wings-R5/poses/850-combo.svg) 只替换 sprite 861 第 9–23、24–29、30–32、45–47 帧中的四个静态关键帧引用。补间、另一条腿和所有其他动作保留通用件。库共 41 个元件。用 `build.py --import-approved` 局部重建，无需重挂共享库。

`test_vector.py` 核对 R3 转换、原生分件与屈膝引用范围。十二个通用件合计 1,184 段、126 个 DOMShape，另有屈膝分件 44 段、6 个 DOMShape，均无新增遮罩。每个近侧小腿位置只绘制一个分件。编辑源段数和实际绘制耗时分别核验。

## 编辑源与运行链

- 原始交付为 `cf6-wings-redraw-r3`；十二个身体／枪刃 SVG、动作数据和审阅元数据保存在 [CF6Wings-R3](../../flashswf/arts/new/Codex素材源稿/CF6Wings-R3/)。`archive-origin.json` 记录原 ZIP 与逐文件 SHA-256；原 ZIP 未改写。
- R3 是材质重绘，提供的原 CF6 动作时间轴没有新增动画优化。CF7 已增强的跑步、连斩、后空翻、射击和受击框架来自 `素材库-诺亚新敌人/LIBRARY/闪6特工`，不覆盖该供体。
- 本地唯一原生编辑源为 [CodexWings素材](../../flashswf/arts/new/CodexWings素材/)。[build.py](build.py) 装配原生 Shape／Graphic／MovieClip；[native-manifest.json](native-manifest.json) 绑定输入、供体、四十一个库元件及四个工程文件。未匹配已有 manifest 的人工编辑会阻止覆盖。
- 发布目标为 `CodexWings素材.swf`，只导出单位与独立库锚点。`things-new.fla` 第四帧引入锚点，`things-new.swf` 与 `asset_source_map.xml` 承接运行加载；不需要为该私有帧脚本重编 `asLoader.swf`。

[vector.py](vector.py) 局部扩展已有矢量转换器，支持 R3 使用的 `objectBoundingBox` 线性／径向渐变、SVG 默认圆心半径、仿射椭圆和描边渐变；不改变其他单位的生成器。`test_vector.py` 对独立矩阵、默认值、透明度及不支持的偏心焦点拒绝行为作回归，再转换全部十二件真实输入。身体和双枪刃均为原生矢量，本库不嵌位图；这不代表原始交付整个素材集没有位图。

## 动作与私有 AI

### 蓝 Wings 的空手行走

兵种 464 使用独立的 40 帧循环，共四步。原生编辑源为本库 `LIBRARY/Codex/Wings/` 下的 `CF7/闪6特工/MovieClip/sprite 855.xml` 和 `分件/` 下编号 847、848、858、860 的四个 `-走姿.xml`。每帧保留 17 个分件，行走子元件不执行脚本。装配时从现有受保护的工程读取这五件，不从诺亚克隆人复制行走动作。两个角色的 `sprite 855` 可以独立迭代。

走姿沿用原 40 帧的位置、层序和取帧规则。头部直接引用 854，替代变换矩阵为单位矩阵的旧遮罩内件。躯干保留 20 个变形帧，按动作帧的 firstFrame 选取。三个手臂走姿件使用独立的元件名。

[WingsWalk.as](WingsWalk.as) 在单位初始帧接入模板的等级初始化函数。按原横向走速的 `5.2 / 7` 配步，同时补偿奔跑倍率，再由模板缓存速度派生值。59 级、无增减速时，横向每步 10 帧、52 像素，跑速为 14 像素／帧。低等级、增减速或缩放改变时，固定帧动画与实际步距可能有偏差。回归时同时看空手行走、切跑和循环接缝。兵种 373 不加载这段脚本。

### 其他动作

站立保留 R3 的十五帧。CF7 的二十四帧跑步、四十九帧推进连斩、八十三帧技能组合及受击／倒地接入继续使用原有骨架与伤害时点。技能保留四发射击，以及后空翻六段近战、五发不同角度射击和后续斩击／射击；普通连斩保留十四段近战与六次推进。近战与射击均按下节的能量属性伤害结算；近战击倒率 `2`、不硬直，射击仍为穿刺子弹、速度 `25`、击倒率 `10`。没有追加蛮蛮的击溃机制或新的全程霸体。

[WingsAI.as](WingsAI.as) 是单位首帧的私有脚本，不扩展引擎类权威：

- 根据水平距离、纵深、目标高度、动作冷却选择连斩、翻转、斩击或射击；远处接近，纵深不齐时先对齐。
- 每次动作持有自己的 token；受击换状态、死亡、换动作及暂停后，旧动作不能继续出伤害或位移。动画完成只由当前 owner 收尾。
- 后空翻接招重新核对目标存活、纵深和距离；不满足时结束动作。
- 枪口来自真实枪刃元件的嵌套矩阵。静态翻转姿势首帧尚未执行子层脚本时，复用同一单帧枪刃的已观测局部注册点，再应用当前实例矩阵；不缓存旧实例或世界坐标。找不到有效枪口时不发弹并留下计数。
- `baseline` 仅在 `_arenaCalibrationUnit === true` 的实验单位上允许；普通单位固定 `enhanced`。对照保留供体传感器／通用 AI，材质、动作、面板和伤害时点与候选相同。

死亡使用 CF6 的完整一百三十二帧，分支起点为 `a0=1 / a1=59 / a2=96`。以髋部对齐 CF7 站姿坐标，整个死亡动作应用同一父层矩阵；不逐个缩放身体部件。左右朝向均以同一父坐标系检查宽高、落点和水平位置。原 CF6 血液辅助素材不重复导入，死亡结算和血液入口仍归 CF7。

接地影子由根单位直接持有 `wingsShadow`，覆盖初始化到死亡的全部状态，在“消失”帧结束。原供体只覆盖前七十九帧，并把直接子层误按两级父层登记，初次接入未纠正这一点。当前副本保留原椭圆材质和尺寸，以单位的 `Z轴坐标` 投影地面，抵消腾空与根旋转，并动态跟随阴影开关；不把这件根层影子交给假定 `233.05` 基线的玩家飞行脚本。只在数值变化时写显示属性。

## 属性环境定位

2026-11-08按用户确认将普通Wings特化为属性环境精英。唯一配置源为[environment-role.source.json](environment-role.source.json)：基础及热、冷、电、波、蚀、毒、冲、能抗性均为88.5；生命、物理防御、等级成长和原类别抗性保持既有值。近战和射击统一为`魔法 / 能`，威力取空手攻击力的0.45倍，毒为0。动作命中次数、移动与冷却沿用原AI。

标定使用59、60级实际XML面板及正式`UniversalDamageHandle`：纯属性伤害下，普通Wings等效生命约为未持盾教官的1.01、1.00倍；物理伤害下约为其13%。比较不包含暴击、状态伤害、类别增伤、持盾或混合弹种；破击、真伤、纳米等独立机制保持各自合同。该标定不等于所有属性枪的玩家击杀时间相同。

终战原有两名Wings继续保留2.5倍生命与攻击的特殊强化，采用同一属性抗性。没有为使终战回到普通版本生存量而下调抗性，也未改写终战非固定增援。真实CS6专项同时检查能量伤害载荷、正式伤害分支、实际XML抗性、普通版本物理速杀空间及原有32个时间轴用例；整章初始化测试另检查发布素材的真实敌人属性投影。历史斗兽记录仍绑定当时的旧素材，不作为此属性版本的胜率证明。

本次实际59/60级出生数据、终战强化与验证边界见[扩展验证记录](../../docs/reports/cf6-firepower-extension-2026-11-08.json)。

## 生成与验证

完整复核使用 `verify.py`，其中包含数值检查。若只需读取现有 SWF 的链接、形状和共享入口，在本目录执行 `python -X utf8 -B -c "import verify; print(verify.readback())"`。此诊断不检查数值，也不能判断 SWF 是否来自最新源稿。2026-12-12 核对时，`balance.py` 从旧特工继承的攻防偏置为 2.5 和 1.8，Wings 现役值为 3.2 和 3，历史血防回执也与当前公式不同。完整数值校验仍在属性比较处失败。此次仅换美术，保留正式数值和历史回执。

```powershell
python -X utf8 -B tools/cf6-wings-assets/test_vector.py
python -X utf8 -B tools/cf6-wings-assets/build.py --check
python -X utf8 -B tools/cf6-wings-assets/balance.py
python -X utf8 -B tools/cf6-wings-assets/verify.py
```

重新装配美术时执行 `build.py --import-approved`，再单独编译 Wings。替换慢步时，在独立 XFL 副本中完成修改和审阅，将 `--walk-source <该副本的工程目录>` 附加到装配命令。原工程须与清单一致。共享库已挂载时只读校验各成员的 CRC 和第四帧引用，挂载未变时无需重新发布共享库。

下列命令按改动范围选用。仅当公式、标识和当前属性表已核对一致且确实要写数值时才使用 `balance.py --write`。美术修改保留现役数值。

```powershell
python -X utf8 -B tools/cf6-wings-assets/build.py --import-approved
python -X utf8 -B tools/cf6-wings-assets/balance.py --write
powershell -ExecutionPolicy Bypass -File scripts/compile_test.ps1 -Target "flashswf/arts/new/CodexWings素材/CodexWings素材.xfl" -PublishOnly -VerifySwf "flashswf/arts/new/CodexWings素材.swf" -TimeoutSeconds 300
powershell -ExecutionPolicy Bypass -File scripts/compile_test.ps1 -Target "flashswf/arts/things-new.fla" -PublishOnly -VerifySwf "flashswf/arts/things-new.swf" -TimeoutSeconds 300
python tools/linkage_scanner/scan_linkage.py --xml-only
node tools/derive-arena-unit-catalog.js
node tools/derive-arena-unit-catalog.js --check
```

原生素材必须由真实 CS6 编译，要求本轮目标 SWF 刷新与 Compiler `0/0`。`verify.py` 另核对独立库 export、共享库 import、FLA 锚点、零位图、单位登记、公式及 AS2 单一权威。只改属性 XML 不要求重编 SWF。

```powershell
powershell -ExecutionPolicy Bypass -File scripts/run-cf6-wings-asset-tests.ps1
powershell -ExecutionPolicy Bypass -File scripts/run-cf6-wings-asset-tests.ps1 -Capture
powershell -ExecutionPolicy Bypass -File scripts/run-cf6-wings-asset-tests.ps1 -ShadowCapture
python tools/cf6-wings-assets/decode-native-capture.py <本轮完整trace> <新的图像目录>
python tools/cf6-wings-assets/decode-native-capture.py <影子专项trace> <新的影子图像目录> --shadows-only
```

三十二个实际时间轴用例覆盖左右朝向的连斩、射击、斩击、后空翻与两种接招、受击、倒地、三种死亡和中断。检查每个伤害时点、枪口镜像及首次静态姿势装入，不把模拟子弹接收器当作真实伤害证明。另检查十四种状态的左右影子、开关重启，以及三十二个动作运行中的连续影子和腾空／镜像／旋转／缩放后的接地。

身体八图固定 `2×` 比例，带动作父层矩阵；影子整单位图按原生比例绘制，右下角单元另施加 `1.6×`、镜像、旋转和腾空压力条件，保留地面线并隐藏测试名称占位。黄色条为夹具内的旧血条，不是游戏界面验收。禁止逐姿态自动适配画布。`-Capture` 输出九图，`-ShadowCapture` 只输出整单位影子图，两者默认等待 `600` 秒；超时、迟到完成和恢复记录分别保留。

## 隔离实战

[arena-plan.js](arena-plan.js) 接受 JSON 配置，必须显式提供新 `experimentId`、`mode`、绝对 `projectRoot`、`candidateRoot` 和只读测试 `seedPath`。运行根应为本任务独占 Git 工作树，候选先通过正常开发构建与身份验证。Worker 运行期间冻结数据与 SWF。

`spawnDistance` 默认 `650`，允许 `360..1000`，遵循斗兽 manifest 的最小间距。本轮另用 `360` 的新计划缩短开场距离；更小间距被 schema 拒绝，不改规则绕过。贴身逐帧交锋仍需真人对战复核。改变开场条件必须使用新 experimentId，不改写已冻结 manifest。

- `pilot`：30 级同 Wings 面板、不同 AI 的换边对照，以及与原版闪6特工换边比较。
- `ai`：指定 `levels` 的同 Wings AI 换边对照；双方实际 `startMaxHp` 必须相等。
- `integration`：指定等级与原版特工比较，另有双方各一名 Wings 加一名原版特工的纵深错位混战。

```powershell
node tools/cf6-wings-assets/arena-plan.js <explicit-config.json>
node tools/arena-calibration/run-worker-experiment.js --plan <experiment-plan.json>
python -X utf8 -B tools/cf6-wings-assets/verify.py --runtime-root <本任务资源工作树>
```

计划绑定 Wings SWF、AI 与属性表 SHA-256；协调器绑定实际候选 identity／closure、主 SWF、asLoader 与资源闭包，保护主工作区及 Worker 存档和真实 SharedObjects。每组结束核对独占进程回收和非目标存档；超时保留为超时，不重抽胜负。原版特工比较包含阶段／档次与素材差异，不能用于声称纯 AI 增益。小样本胜率不构成强度认证。

本轮证据集中于 [evidence/20261015](evidence/20261015/)；原始失败、迟到截图与私有运行材料另原样保存在本机 `tmp/cf6-wings-20261015`。动作测试、候选实战、人类画面／对战手感和正式 runtime 部署分别陈述；机器测试不代替人类验收。

2026-10-15 初次接入的 [动作与装配记录](evidence/20261015/summary.json) 为真实 CS6 三十二个时间轴用例、二百一十六项断言全部通过，八张身体截图齐全；它没有检查根层影子，不能据此称影子完整。[实战记录](evidence/20261015/combat-summary.json) 包含十六场自然结束：八场同面板 AI 换边、六场原版特工比较和两场混战；四个隔离实验全部通过身份、资源、进程回收和存档保护核验。候选一侧十六场均胜，较短间距的同面板场剩余约 79%～89% 血量，混战最低剩余约 7%。远程先手较强，不能把这一小样本写成玩家难度或整体平衡已验收。影子修复保留独立前后证据，旧实战仍绑定修复前的 SWF，不改写为新版实测。

[影子修复记录](evidence/20261015-shadow/summary.json) 保留旧二进制上 `224 passed / 165 failed` 的复现及新版 `389 passed / 0 failed` 的完整 CS6 运行。新版只改变根层影子覆盖和影子自身脚本两个元件，战斗 AI 源码及属性不变；附完整单位截图，避免再次因只截 `man` 而漏检根层表现。
