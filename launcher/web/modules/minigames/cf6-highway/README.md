# CF6 A07 公路突围（`cf6-highway`）

闪客快打 6 肉鸽（`cf6-sting`）A07 公路飙车战的 WebView2 生产面板，**史实线（`historical`）与 61 计划（`type61`）双路线同步接入**。

## 规则冻结与权威分工

- **AS2 业务权威**（`Cf6VehicleWebService.as` + `Cf6MapMechanism.as`）：
  - 等待 S4 漫画（`__stageIntroExecutionHeld`）结束且房间准入（`__combatAdmitted`）成立后，以 `PauseManager.lease(true, "cf6_highway_web")` 冻结自机血量/技能/药品/冷却并拉起 `cf6-highway` 面板。
  - 若 Socket 未连接或面板在 `prepared` 前失败/超时，自动回退旧原生 `Cf6VehicleService.as`；进入正式游玩后的异常关窗 fail-closed，绝不误授通关。
  - 完成（`complete`）或一键跳过（`skip`）时：先向 `BookRunClock.addExternalActiveMs` 回补 Host 单调活跃计时，再经 `PickUpManager.pickup` 一次性拾取史实线 A07 出生点 40,000 金币，随后进入既有 `StageManager.clearStage()`（61 计划由 `Cf6Type61Service` 拦截确认持久 checkpoint）与 `requestCf6VehicleAdvance` → S5 → A08。
  - 撤退（`retreat`）交由 `_root.返回基地()` 既有权威执行。
- **C# Host 边界**（`Cf6HighwayTask.cs`）：
  - 校验 `source == "cf6_a07"`、精确会话元组（`sessionId`、`slot`、`sceneId`、`routeId`）及自定义键位（`up/down/left/right/fire/boost`）。
  - 独占单调活跃计时器：仅在 Web 报告 `activity: true` 且主窗持有焦点时计时，暂停/损毁弹窗/失焦自动停表，终态封顶 `3,600,000 ms` 后随 `cf6HighwayFinish` 传回 AS2。
- **Web 演出与玩法**（`cf6-highway-*.js`）：
  - 独立 100 耐久车体、车毁免费重试本段、锁定生产车速倍率（146%）、无 `file://` BGM 请求（背景音乐沿用游戏原生音频，仅通过 Web Audio 播放本段车战音效并同步 `audioPrefs.sfxEnabled`）。
  - 标题页、暂停菜单（`Esc`）、损毁弹窗与加载失败界面均提供**一键跳过飙车战**及**撤退返回基地**。

## 模块结构

- `cf6-highway-keys.js`：AS2 VK 键码到 DOM `KeyboardEvent.code` 与键帽文案映射。
- `cf6-highway-audio.js`：纯 Web Audio 合成/采样音效控制器（含完整 `dispose()`）。
- `cf6-highway-sim.js`：无头 120 Hz 确定性车战仿真核心（支持 Node 直接单测）。
- `cf6-highway-render.js`：1440×810 Canvas 2D 渲染器（预烘焙渐变与 Path2D、低内存清理）。
- `cf6-highway-panel.js`：`Panels.register('cf6-highway', ...)` 与 `PanelScale` 适配壳。
- `assets/`：精简图集（101 张 WebP + `s5.jpg`，并直接复用 `assets/dressup/` 皮肤）与 13 份 SFX。

## 验证入口

```powershell
# 纯 Node 逻辑与资源完整性 QA
node launcher/tools/run-minigame-qa.js --game cf6-highway

# C# Host 权威与单调计时单测
powershell -NoProfile -InputFormat None -File launcher/tests/run_tests.ps1 -Filter "FullyQualifiedName~Cf6HighwayTaskTests"

# 本地独立交互与生产模拟 Harness
# 通过任意本地静态 HTTP 服务打开 launcher/web/modules/minigames/cf6-highway/dev/harness.html
```
