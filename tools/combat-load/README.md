# 超重与战斗节奏

玩家的有效装备重量先由装备、套装、Buff 结算，再由 `CombatLoad` 按角色等级采样。公式为 `B = 12 + floor(等级 × 0.6)`，`O = clamp((重量 - 2B) / (2B), 0, 1)`。只在当前受控玩家的真实对象上生效。物品表、背包内容和旧存档均不保存倍率。统一开关和五项系数位于 `scripts/类定义/org/flashNight/arki/unit/CombatLoad.as`。

- 技能、战技和用药从原时长计算，封顶分别增加 12%。在同步释放和药效执行前取样，仅在既有成功提交点启动。带本地计时的战技复用本次释放倍率。独立调用缺少快照时按当前重量采样。AVM1 会把部分带空值的比较编译为反向判断，因此先验证数字类型和有限性，再判断倍率范围。D-12、死者之手延迟到退出结算。旧炮塔只能回收自己启动的那次冷却。
- 普通换弹按每次动作身份保留倍率，双枪换手、逐发换分支不重采。武器、插件和被动结算及原有取整后，最终负担封顶增加 15%。固定尾段和射击许可照旧。统合 61 式的后台整备不进入换弹驱动。
- 地面普攻封顶增加 8% 耗时。空手、兵器从成功挂载的普通连招入口接入。默认播放仍由 Flash 推进，`BasicAttackClock` 仅在应付的等待拍暂停和归还播放权。未超重时不安装观察器。动作身份用普通对象校验，避免同路径新片接到旧回调。
- 原生时间轴按实际经过帧累计有符号余量，按累计时长就近量化。取消不追补跳过的后摇。快接保留余量，连续 15 个可操作空闲帧后清理。普通时间轴在主动落地等待、命中顿帧和暂停期间不积累追赶量。逐帧移动在驻留拍跳过，输入检查继续。火凤五段用自己的 tick 推进，沿用原有的命中顿帧、取消窗口和桥接语义，只按累计余量扣拍。

## 动作编辑

仍然在 CS6 原有平 A 容器上编辑图层、连招标签、出弹和变招窗口。逐帧移动可继续使用已有的后退、按键四向及斜向移动等方法。程序新增路由时同步检查 `RoutingFieldMap` 的字段名与 `BasicAttackClock.MOVE`，别名也要覆盖。时间轴不读取本目录下任何帧号表。新增自控播放、逐帧移动、多帧子元件或同帧切换时，程序侧可以用下列扫描命令复查。报告用 CS6 显示的 1 起始帧号。

```powershell
python -X utf8 tools/combat-load/scan.py --output tmp/combat-load-scan.json
```

`retime.py` 仅由原生测试入口调用。它复制默认空手和相关图元到临时测试工程，插入两帧，不改变生产 XFL、图层脚本或共享库。新增或修改动作时应复查停留期间的出弹序列、变招、位移以及落地。

## 回归

在项目根目录运行以下源码用例。

```powershell
node tools/combat-load/timing.cjs
node tools/combat-load/cooldowns.cjs
node tools/combat-load/deferred.cjs
node tools/combat-load/stats.cjs
node tools/cfn-107/reload-tests.js
node tools/test-context-control-lifecycle.js
node tools/cfn-396/test-execution.js
```

CS6 用例使用工程既有的锁、临时 TestLoader 和真实发布资源。先按项目流程生成并发布与当前源码配套的 asLoader 三个模块。下列分模块测试读取已安装的 resident 和 shared，加载完成后在第二帧初始化测试所需的其余类。修改共享类后先重编模块，旧 SWF 的结果不能证明新源码正确。

```powershell
python -B -X utf8 tools/build-asloader-modules.py
powershell.exe -NoProfile -NonInteractive -InputFormat None -ExecutionPolicy Bypass -File scripts/publish-asloader-modules.ps1 -TimeoutSeconds 1200
powershell.exe -NoProfile -NonInteractive -InputFormat None -ExecutionPolicy Bypass -File scripts/run-combat-load-tests.ps1
powershell.exe -NoProfile -NonInteractive -InputFormat None -ExecutionPolicy Bypass -File scripts/run-player-manual-input-tests.ps1 -UseSharedModules -TimeoutSeconds 900
powershell.exe -NoProfile -NonInteractive -InputFormat None -ExecutionPolicy Bypass -File scripts/run-skill-container-transition-tests.ps1 -BasicAttackClock -TimeoutSeconds 900 -AsyncBehaviorTimeoutSeconds 360
powershell.exe -NoProfile -NonInteractive -InputFormat None -ExecutionPolicy Bypass -File scripts/run-huofeng-contract-tests.ps1 -UseSharedModules -TimeoutSeconds 900
powershell.exe -NoProfile -NonInteractive -InputFormat None -ExecutionPolicy Bypass -File scripts/run-huofeng-native-tests.ps1 -UseSharedModules -TimeoutSeconds 1200
powershell.exe -NoProfile -NonInteractive -InputFormat None -ExecutionPolicy Bypass -File scripts/run-shoot-reload-timeline-tests.ps1 -UseSharedModules -TimeoutSeconds 900
```

常规模组的 `PaceRow` 两行使用同一重量，分别关闭和开启普攻通道。核对源路径、出弹帧、弹种、弹数、威力、水平位移、结束状态和额外等待。高级精通与普通分支分别验证。长按可回到首段的动作在首次循环后松开，因此两组比较同一输入行为。实机游戏仍需验证真实角色、切装、射击与控制手感。源码用例或测试夹具不能代替玩家验收。

超重专项在独立测试影片中隔离装备许可、演出和调度，使用真实冷却、换弹和技能入口。检查无快照时的火凤本地截止帧、退出时的战技快照、旧炮塔计时和新冷却的归属、用药前取样、双枪换手及逐发换弹。火凤专项另在 35 级 66、67 与 132 kg 对照无硬直和带硬直标记的五段动作，逐拍核对位移、脉冲与取消窗口。
