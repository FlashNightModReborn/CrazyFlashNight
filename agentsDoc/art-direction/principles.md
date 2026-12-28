# 第一层 · 枪械演出的工程边界

按症状只读有关小节。对应 R4，已对照 `c1d121d8598` 的枪械源码。数值和可用分支从当前源码确认。
本页给判断顺序，命令和参数详见[工具手册](../../tools/gun-performance/README.md)。测试名均相对于该工具目录。

<a id="source"></a>
## 先认宿主，再认外观

- 用**物品名、当前形态、实际槽位、装扮 ID、当前实例与代次**定位。共享外观不共享弹种、弹容和插件准入。装扮名中的「长枪」不能代替 `slotUse`。
- [原始标注与增量](../../tools/gun-atlas/README.md#权威输入与派生文件)重建图谱。先核战斗包、注册点、帧与嵌套子片，再看 PNG。局部 X 向右、Y 向下，原图像素先按倍率和注册点转到装扮空间。角色局部、世界坐标和截屏像素分别记录。
- 首帧相同仍要查子片、滤镜、脚本及同名来源。换图复核轮廓与摘要。只有确认同模才继承动作与挂点，纹理和实例分开。
  查 [涂装对照](../../tools/gun-performance/coating-variants.json) 与 [test-coating-variants](../../tools/gun-performance/test-coating-variants.cjs)。

<a id="hold"></a>
## 枪与手一起看

固定准星做单发、连发、松开和重新输入，分准备、成功提交、复进比较。记掌心相对握点的距离、相邻肘腕位移、枪口行程。手掌跳而枪口稳，先查抓点切换和伸直临界。枪口也跳，再查枪族基姿、曲线叠加与复位。
[持枪驱动](../../scripts/类定义/org/flashNight/arki/unit/Action/Shoot/PersistentGunRig.as)负责姿态推进，
[机构姿态](../../scripts/类定义/org/flashNight/arki/unit/Action/Shoot/GunMechanismPose.as)处理接触，
[后坐](../../scripts/类定义/org/flashNight/arki/unit/Action/Shoot/GunRecoilState.as)按结构分流。拒绝击发不应新增后坐。
首查 [test-fire-r2](../../tools/gun-performance/test-fire-r2.cjs)，覆盖鼠标与键盘两种顺序。

<a id="reload"></a>
## 分开处理旧件、库存和背景

以 [GunReloadDriver](../../scripts/类定义/org/flashNight/arki/unit/Action/Shoot/GunReloadDriver.as) 的真实分支和许可为准。空仓、余弹、逐发、混合供弹、拒绝与打断分开。插值经过某个位置不能替代许可。
XM25 与 TTI Gen 12 尤其要等实际分支。
旧匣在完整姿态提交后按手、换弹段释放一次，快照独立于枪。**首次触地和成功装填是两个条件**。只有两者都成立才允许常驻贴图，先触地也要等提交。取消未提交的旧匣淡出。暂停、换图、换皮、超预算和特效关闭不能破坏弹药逻辑。
查 [GunMagazineDrop](../../scripts/类定义/org/flashNight/arki/unit/Action/Shoot/GunMagazineDrop.as)、[掉匣](../../tools/gun-performance/test-drop-r2.cjs)与
[混合装填](../../tools/gun-performance/test-hybrid-gate.cjs)。事件次数、在场物体和地图写入分别验证。

<a id="dual"></a>
## 双持先判谁有空手

握把供弹可交替腰插。前置匣、顶置、管仓需要腾手时临挂另一枪。异枪有余弹时第二手可能需要再次请求。保留专属单持限制。
在 [GunMechanismPose](../../scripts/类定义/org/flashNight/arki/unit/Action/Shoot/GunMechanismPose.as) 查 `guardPair`、`dualDock` 和让手路径。入场、全接触、撤离各自量，别把撤手当脱手。
手位可信仍交叉，核对[双枪容器](../../flashswf/arts/things0/LIBRARY/CFN107/持枪容器-双枪.xml)的 `farFore` 与躯干、掌、枪的遮挡。对照左右向、两手先后及换装。
[配对夹具](../../tools/gun-performance/test-paired-motion.cjs)能查姿态，画面层次要看实际帧。

<a id="parts"></a>
## 结构和时间轴一起决定动作

先在原画上分清固定件、可动件、原生动画，再选相容机构。装填族是检索线索。击发随动、空仓后锁、开膛、实际装填和声音分开判断。
[GunPartRig](../../scripts/类定义/org/flashNight/arki/unit/Action/Shoot/GunPartRig.as)用在场纹理开孔并重绘活动件。残边沿旧轴就查孔，随件移动就查切片与枢轴。原画、贴图纹理、遮罩与内构逐层排除。

**双态 870 的反例**　切换弹型时装扮先抬起 12°。若分件在抬枪时绑定，放平后同级遮罩仍可能停在旧角度。实机对照中，静止时枪管完整，独头弹开火和切回霰弹后的泵动帧均会截短枪管。写入装扮局部变换后调用 `GunPartRig.syncSkinTransform`，用枪口点核对同一代次两层的世界坐标。要覆盖开火打断和自然复位两条路径。
对照 [机构](../../tools/gun-performance/mechanics.json)、[供弹动作](../../scripts/类定义/org/flashNight/arki/unit/Action/Shoot/GunSeriesAction.as)、
[道具](../../scripts/类定义/org/flashNight/arki/unit/Action/Shoot/GunSupplyArt.as)与[接触测试](../../tools/gun-performance/test-supply-contact.cjs)。换音先核实际事件，再试听完整动作。

<a id="fire"></a>
## 发射时刻要对齐五件事

1. 同一手、同一发，记出膛前的**实际出口、弹体出生、枪火、散布前方向、显示筒轴**。先判断点偏还是角偏。枪口件用自身局部轴投射末端。两侧、裸装和带件分测。
2. 校准款看可见端面，`nativeBore` 看当前帧原生标记。变形、双口和专用光束另取证。旧标记仅向同代同一实例复原。探针缺样单列。
   查[发射投影](../../tools/gun-performance/test-series-projection.cjs)和[实机探针](../../scripts/类定义/org/flashNight/arki/unit/Action/Shoot/GunReplayProbe.as)。
3. 主武器先核弹种、原 XML 和[例外](../../tools/gun-performance/case-overrides.json)。下挂与内置副武器按[身份、弹种与储备](../../tools/gun-performance/subweapon-cases.json)选随发、成功装填后退壳或无壳。
   看 [ShellSystem](../../scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Shell/ShellSystem.as) 与
   [LongGunSubWeaponCore](../../scripts/类定义/org/flashNight/arki/unit/Action/Shoot/LongGunSubWeaponCore.as)。一次发射可含多枚请求。请求、入池和可见像素不能相互代签。
   用[副武器专项](../../tools/gun-performance/test-subweapon-cases.cjs)再核主弹未扣。

<a id="axis"></a>
## 肩扛归正只改显示解

核对 `tuning.json` 的肩扛归属、专用姿态和原生展开。校准款的键盘方向用成功首发模板比较。左右朝向统一符号，保留后坐。手瞄、自瞄和原生机构分别测。
[alignShoulder 与 braceShoulder](../../scripts/类定义/org/flashNight/arki/unit/Action/Shoot/GunMechanismPose.as)固定实时出口，躯干、头与肩联动，再解握点。
[relaxShoulder](../../scripts/类定义/org/flashNight/arki/unit/Action/Shoot/PersistentGunRig.as)处理松键余势，检查重新瞄准、再发与换弹能否接管。
优先用 [test-shoulder-axis](../../tools/gun-performance/test-shoulder-axis.cjs) 查首发与回稳，
用 [test-web-shoulders](../../tools/gun-performance/test-web-shoulders.py) 对照纸娃娃。不要通过修改散布、弹道或伤害对齐画面。

<a id="mods"></a>
## 插件跟随谁，谁负责释放

先核装备实际生效结果，再查[挂点父层](../../tools/gun-performance/mod-sockets.json)。镜座应固定，扩容底板随匣，顶盖件跟盖。
背挂、腰挂、持枪、掉匣快照和[构筑预览](../../launcher/web/modules/dressup-doll-renderer.js)分别验证。
[GunModLayer](../../scripts/类定义/org/flashNight/arki/unit/Action/Shoot/GunModLayer.as)的静态层不接管枪口。检查同款异配、切枪收纳、换皮再换回和跨图。没有可靠装配位置时保留原画，记录覆盖缺口，不能反写装备属性。
查 [test-mod-contact](../../tools/gun-performance/test-mod-contact.cjs)、[test-art-leases](../../tools/gun-performance/test-art-leases.cjs) 与
[test-web-mods](../../tools/gun-performance/test-web-mods.cjs)。

<a id="data"></a>
## 编辑、生成、载入、消费

- 想改标签或相容的数值，先看[装备作者入口](../../tools/gun-performance/README.md#装备作者入口)和[动作字典](../../data/equipment/gun_motions.xml)。旧枪可省略 `gunMotion`。
  共享外观配置要一致，专用轨道和机构兼容性由[生成器](../../tools/gun-performance/gun_motion.py)检查。
- 要改轮廓、支点、纹理时钟、挂件或子件，按[调参和重载](../../tools/gun-performance/README.md#调参和重载)回到相应源。统一生成[运行表](../../data/weapon-animations/gun-performance.txt)，不手改派生行。
  先验等价再改行为，按原有夹具记录差异。
- [GunVisualData](../../scripts/类定义/org/flashNight/arki/unit/Action/Shoot/GunVisualData.as)启动建索引，装备按行解码。缺表、坏表、超时或迟到回调要测原生降级。表改后重启。运行表就绪不代表换弹成功。
  查 [test-visual-store](../../tools/gun-performance/test-visual-store.cjs) 和 [test-gun-motion](../../tools/gun-performance/test-gun-motion.py)。

[验证边界](../testing-guide.md#select)按实际变更选。离线逻辑、CS6 像素、实机动作、人工观感与发布分别给结论。已知分歧才扩读对应案例。
