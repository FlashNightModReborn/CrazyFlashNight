# CFN-438 R0：实际路径、静态几何与原生反证边界

冻结基线：`45dab34440d34a7e6b3aebd7f4ba86cc2d1d35d1`。本文路径/行号指该基线；候选删除代码后不沿用其行号。
原始反馈没有测试包身份、截图或可重放输入记录，本轮不宣称已经复演测试员现场。

## 1. H1 的生产源码链

1. `data/stages/基地门口/地铁站隧道.xml` 的五个投送项使用 `联合军.Pig.地铁站NPC`（基线行 138、255、404、539、694）。
2. `data/units/units.json` ID 484（行 8046 起）映射 `主角-男`，`NPC=true`、`is_hostile=false`、height=200，装扮为 Pig 专用头/上装/下装/手/脚。
3. `flashswf/arts/things0/LIBRARY/主角-男.xml` 的“按钮”层（行 216–274）在零基 index 0、duration 480 持有无名 Button；index 480 后为空。即一基帧 1–480 有实例，481–506 无实例。
4. Button 引用 `sprite/Symbol 79`，该定义明确 `symbolType="button"`，四状态各引用透明 Graphic `shape/Symbol 5`。`alpha=0` 是视觉属性，不是命中权退役证明。
5. 同文件独立“area”层（行 275 起）引用 `主角肢体素材/Symbol 6`，实例名 `area`。虽然它与 Button 采用相同矩阵，二者是不同实例/不同引用。候选删除按钮层，不删除 area。
6. Button 旧 press 攻击段已在注释内；有效脚本仍有全鼠标攻击光标与 `on(release)` 详细菜单赋值。`NativeMenuBridge.as` 行 125–141 对查看/修改详细菜单创建 `enabled:false` 的兼容对象；不能把 `NPC=true` 等同于该按钮承载真实 NPC 功能菜单。
7. 生产 Host 的 `launcher/src/Program.cs` 行 1081–1085 在普通非 `busOnly`、非 `arenaWorker` 入口建立 `SessionInputAuthority`；行 3713–3716 向 projector URL 添加 `cf7R1PassiveInput=1`。`SessionInputAuthority.cs` 行 162–165 发出 `I1|Bind`，`ServerManager.as` 行 689–706 验证能力后设置 `cell.passiveActive=true`。
8. `UI交互_fs_按键设定.as` 行 83–94 在 passiveActive 下不广播旧 `interactionMouseDown/Up`。`PickUpManager.as` 行 592–604 对每个掉落物设置 `hitArea=area`、原生 `onPress`；命中回调后才检查世界身份、pause、input admission 和当前控制实体。
9. 几何命中后调用 `pickup()`（行 139 起），才进入实体占用/actor/资产门、事务写入与领取收尾。上层 Button 若先取得原生命中，下层这些检查根本没有调用机会。

上述链支持“废弃原生命中对象”的施工资格；**实际显示深度、现场光标坐标、Button 是否为本次鼠标赢家仍须 FP20 观察**。不能用源码结论把 H2/H3/H4 排除为所有现场的原因。

## 2. 几何复算

`shape/Symbol 5` 的边为 500 twip，即 25×25 局部像素。Button instance 矩阵：

```text
a=2.11715698242188, d=5.48248291015625, b=c=0
tx=-26.45, ty=-126.5
```

因此主角原尺寸坐标范围约 X=[-26.45,26.47892456]、Y=[-126.5,10.56207275]，宽 52.92892456、高 137.06207275。
`UnitUtil.getHeightPercentage()`（行 73–75）为 `(heightCM*100/175)|0`，Pig 得 **114%**，不是未经截断的 200/175。`单位函数_fs_aka_玩家模板迁移.as` 行 2358–2361 将其用于 `_xscale/_yscale`。
朝右且没有其他父级缩放时，Pig 的 Button 为：

| 量 | 静态推导 |
|---|---:|
| 宽 | 60.3389739990 |
| 高 | 156.2507629395 |
| X 下界 / 上界 | -30.153 / 30.1859739990 |
| Y 下界 / 上界 | -144.21 / 12.0407629395 |

朝左需要镜像 X；世界/相机变换需再应用实际父矩阵。此表不是实际截图像素测量。

掉落物真源 `flashswf/arts/things/LIBRARY/可拾取物相关/可拾取物2.xml` 的 ground area（行 197–215）引用 `无AS链接/Symbol 13 → Symbol 12`。底层同为 25×25 透明矩形，instance `a=1.20001220703125,d=0.960556030273438,tx=-15,ty=-12`，约 **30.000305×24.013901**。该 area 在零基帧 0–5 存在；飞行/消失时间轴不能凭同一静态矩形代签。

只比较两个 Y 范围不能推出“必然全遮挡”。本地必须记录 X/Z 相对位置、朝向、当前帧、实际深度和光标点，区分完全重叠、局部重叠与前后错位。

## 3. 历史与生命周期反证

已比对 [620de04a 的父提交](https://github.com/FlashNightModReborn/CrazyFlashNight/tree/ebe40eafefc1bdfc16fa720b589908e1ea3ef64c) 和 [620de04a](https://github.com/FlashNightModReborn/CrazyFlashNight/commit/620de04a0aadfb0b1953e292c26964e7acea0d79) 的两个生产源：之前按键设定无条件广播鼠标事件，掉落物无条件订阅；之后 passiveActive 关闭广播，掉落物使用原生 onPress/hitArea，legacy 模式仍保留旧订阅。历史广播曾绕过上层 native Button 的命中选择，因此不能把“以前没反馈”作为 Button 无影响的证据。

[258aa972](https://github.com/FlashNightModReborn/CrazyFlashNight/commit/258aa97299e0741fcced51186806e01fe788cdc7) 明确保留原生鼠标入口，区分手动暂停与 claim/奖励等待等占用，并加强资产写入与键盘批量领取。现役 `PauseManager.blocksMousePickupByPause()` 及 `PickUpManager` 的实体/事务门继续原样保留；禁止回滚为旧全局广播修本单。

装扮刷新需修正旧探查的表述：当前 `_root.刷新人物装扮` 行 238 明确**不再进入“刷新装扮”帧**，而由 `finishOuterAfterState(...,safeFrame,...)` 返回安全状态。不能声称每次刷新必经零基 494 帧。仍须验证实际装备刷新、离开/返回原 Button 帧段、复活、卸载/同名重建等路径；源头物理删除不依赖某次运行时补刷。

## 4. 竞争假说与三个观察点

| 假说 | 本轮证据 | 本地可区分观察 |
|---|---|---|
| H1 废弃 Button 抢占命中 | 纯废弃实例、四状态透明 hit 图形、原生拾取入口均存在；候选物理删实例 | 同一点 B 有 Cover 事件且 Drop onPress=0；C 删实例后 Drop onPress>0 |
| H2 准入或暂停拒绝 | onPress 内有明确 world/actor/pause/admission 门，未被本单删除 | Drop onPress已进入、领域pickup未进入；记录具体门和 epoch/世界身份 |
| H3 资产资格/未知写拒绝 | pickup 内有实体占用、库存/事务与未知结果保护 | 领域已进入但无净到账；区分零效果拒绝、已有占用及未知写，不盲重放 |
| H4 有效交互/深度关系 | NPC、雇佣、宠物、门、箱体及混合自击 Button 保留 | 有效对象收到点击，后方物品同击不领取是预期；H1不能覆盖此类 |

三层观察为 **原生 Drop onPress → 领域 pickup 调用 → 实际库存/货币/一次性领取账本变化**。游戏验收不能仅以物品消失、提示文字、UI投影或某个布尔返回为通过。
E 键是同场对照，不是与鼠标完全相同的准入/排序管线；E 成功不能单独证明 H1。

## 5. 已交付反证与状态

[native-fixture](../../../tools/legacy-mouse-retirement/native-fixture/README.md) 包含真正四状态 Button 的 A 无覆盖 / B 旧 Button / C 删除实例 / D 有效业务 Button 四列，另有 E 键对照和三层计数。夹具只有合成内存账本，不冒充生产资产事务。

云端只完成生成/结构检查。当前未取得 CS6 `compiled`、FP20 `candidate_executed`、真实游戏 `e2e_verified` 或正式 `promoted/standard_entry_verified`。实际业务验收入口和预期见 [native-matrix.csv](native-matrix.csv)。
