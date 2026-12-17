# 深入禁区 · Sector 24 室内试装

[关卡](../../data/stages/地下2层/深入禁区.xml) 的第六间采用 [#461](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/461) A01 首件作本地试装。构图、颜色与刷怪演出仍在评审。第五间的撤离信标允许提前结算。继续前进则穿过罐车断口，经室内右侧的 24 号门到[室外终战](../deep-zone-s06/README.md)。

## 画面与几何

- [八层母版](art/Sector24-A01.svg) 按原包保留。第 3 层的内门由 [24 号室内面](art/lock24-inside.svg) 接管，构建时只替换原有的 B03b-lock24-inner 门组。同层夕照和后续残骸仍取自母版。保留 [来源记录](art/sources.json)、[约定坐标](art/layout.json) 和 [输入摘要](art/manifest.json)。不要把六个评审用人物、行车线或图注装进背景。
- 世界 2048 × 680，原点在左上。脚点 X 60–1980、Z 320–640。档案柜、蜘蛛和倒车三个接地范围互相重叠，场景使用一个合并多边形。最深前缘 376，Z 405–640 允许横穿。其他装饰没有碰撞。
- 示意扫掠使用 380 × 62 的轴对齐矩形，左右极限恰好触边。机器人的实际转向、车辆滑行和角色遮挡必须在游戏中回看。宽跑道判断取实际视口世界宽度加 240，在 1 倍 1024 px 视口成立。
- 发射架与机械残骸保持静态。关卡在空槽前 (1635,449) 生成摩托，在 F1 出口前保留两个隐形出兵点。独立的双轨升降梯覆盖 F2、F1 的原滑门区域。

## 24 号门的两侧

室内出口在右边，保持完好并完全开启。卷帘藏在门楣内，门洞中能看见暖色街景。镜头切到室外后，[外门](../../flashswf/movies/禁区清洗/Shutter.as) 位于左侧，透过同一开口能看见冷色走廊。只有室外实例有落闸、受击和残片动画。室内不新增实例、光源或运行时贴图。

室外局部横坐标为 u，室内对应横坐标为 2048 − u。门楣高度为 102 − 0.52u，门槛为 370 − 0.52u，格栅横边与两者平行，叶片沿竖轨。门号在室内另做反向变换，保证两面正读。改内面只维护局部矢量和 manifest.json 的 insideGate 摘要，保留 A01 三个原始输入与 ZIP 摘要。

## 编排

1. 开局独立摩托和两台禁区 T700。仅该摩托带 `motoIndependent`，同阵营步兵不触发单车护卫。末战与斗兽维持默认组队规则。
2. 首波剩余数量要求为 1，允许留一个敌人转波。第二波从 F1 前分批补入四台 T700。两波共六台，均为 35 级。清空后从右门前进。
3. 第五间和室内都不挂 HK 实例或搜索灯。室内另关闭天空层。第七间沿用室外事件编号 6，入口落闸，清场后破门。提前撤离和进入室内时，额外三条奖励尚未解锁。

## 双轨投送

[升降梯](../../flashswf/movies/禁区升降梯/Lift.as) 将第二波四个单体条目依次送进场。第一对从 F2 下降，在 F1 等待。两侧向外持械，夹具锁住当前待机动作。夹具张开时踏板向前伸，井内冷光逐渐消退。导弹型的顶梁按身高抬高。空架回升再接第二对。

| 第二波条目序号 | 角色 | 准入帧 | 出生点 | 踏板终点 |
| --- | --- | --- | --- | --- |
| 0 | 步枪 | 24 | 0 | (486, 365) |
| 1 | 导弹 | 51 | 1 | (550, 395) |
| 2 | 喷火 | 78 | 0 | (486, 365) |
| 3 | 双持 | 114 | 1 | (550, 395) |

帧号按当前 XML 和时间轮计算。踏板提前两帧到点，等到角色确实交给刷怪器才回收。暂停与过场遵循关卡时钟。第一批停稳后停止重绘，第二批交接并收板后移除帧回调。

### 在其他演出里复用

[WaveSpawner](../../scripts/类定义/org/flashNight/arki/scene/WaveSpawner.as) 和 [WaveArrival](../../scripts/类定义/org/flashNight/arki/scene/WaveArrival.as) 管理入场。场景实例只提供坐标、朝向、缩放、遮罩和待机动作。角色、身高、等级、装备和正式出生规则仍取自同一个波次条目。以下是场景帧脚本的最小示例。

```actionscript
// 在场景自己的 onEnterFrame 中调用。this 是 gameworld 的直接子级。
var spawner:Object = _global.org.flashNight.arki.scene.StageManager.getInstance().spawner;
// 等外部元件加载完成再申请一次。波次、条目从 0 开始。
if (!this.requested && spawner.canPrepareArrival(this)) {
    this.requested = true;
    this.seat = spawner.prepareArrival(this, 1, 0, "敌人-终结者T700禁区型", "左");
}

// 在演出自己的时钟中移动。首帧装配完成前 ready 为 false。
if (this.seat && this.seat.ready && !this.seat.closed) {
    this.seat.lockIdle();
    this.seat.pose(483, 273, 0.79, this.aperture);
}
// 卸载或提前结束时调用 this.seat.cancel()。已经交接的角色不受影响。
```

- `canPrepareArrival` 用于等待场景接管。外部元件刚创建时只是加载占位，此时直接申请会返回空，既不生成角色也不占出兵名额。加载完成后再向同一条目申请即可。委托对象须由场景管理器登记，卸载、重载或同名替换后旧控制权失效。
- `pose` 使用世界脚点，比例 1 对应实际战斗身高，最后一个遮罩参数可省略。`lockIdle` 可省略，适合有可播放待机时间轴的机械夹具。演出结束前应将脚点与比例送至出生位置和 1。
- 在途使用真实角色及其装备实例，暂不初始化阵营、生命、碰撞、AI、名牌和目标缓存。准入时沿用原有出生票与限流，在同一实例上完成公共模板初始化。载具无需自己建怪、扣名额、赋血量或操纵战斗 AI。
- 适用范围为已核对使用公共敌人模板、站立时没有自行攻击逻辑的单体敌人。最后两个参数指定已确认的角色链接名和朝向。同模板换装备无需制作站姿图或修改角色 XFL。自定义首帧直接开战、具名剧情单位、多体条目、难度分支、事件触发、固定阵列和特殊首领需单独评估。返回空时保持原刷怪路径。
- [装配器](build-lift.cjs) 只组装机械结构、照明和排气。重建运行 `node tools/deep-zone-sector24/build-lift.cjs --write`。改动 Lift.as 后通过 CS6 发布升降梯 XFL。改动公共入场逻辑后用 `scripts/publish-asloader-modules.ps1` 成套发布。公共模板源码变动还应重新生成并检查波次容量测试夹具。

## 复核

在仓库根目录使用当前 Node 和 sharp。默认对照产物，改稿并更新 [摘要](art/manifest.json) 后才用 `node tools/deep-zone-sector24/build.cjs --write` 重建。CS6 按仓库的编译流程发布 XFL。

```powershell
node tools/deep-zone-sector24/build.cjs
node tools/deep-zone-sector24/build-lift.cjs
node tools/deep-zone-sector24/test-lift.cjs
node tools/deep-zone-sector24/test-wave-arrival.cjs
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/compile_test.ps1 -Target flashswf/backgrounds/deep-zone/gk24_sector24_BG/gk24_sector24_BG.xfl -PublishOnly -VerifySwf flashswf/backgrounds/deep-zone/gk24_sector24_BG.swf
python -B tools/deep-zone-sector24/check.py
python -B tools/deep-zone-route/check.py
python -B tools/deep-zone-s06/check.py
python -B tools/moto-terminator/build.py
python -B tools/t7t-spider/check-encounter.py
```

原生验收时核对投送前后的同一角色、身体、武器引用和脚点。双持需要检查左右两件。确认在途不进目标缓存，出生点满员时等候，提前结束和换图不会保留乘员。源码测试使用显示接口替身，不能代替游戏内复核。

回归时确认第 5 间撤离和继续两条路径、室内无残留后景或光柱、F1 两波不叠门、摩托从起步到有援军时的编队状态。靠近右门时检查上沿完整、格栅竖直、门牌正读。过门后玩家在室外左侧，先见完整开口，再见落闸。

## 矢量交付

可用[七图导出工具](../deep-zone-route/README.md#矢量母版与引擎拆分)直接取得换好内门的室内图和七个升降梯部件。工具调用正式装配器中的 interiorSvg 与 liftParts，输出仍有路径、渐变和注册点。材质调整应回到 art 中的原稿和 build-lift.cjs 的绘制函数，随后重建 XFL。
