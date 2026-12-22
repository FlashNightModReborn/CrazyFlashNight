# 地图原生前景

关卡通过 `SubStage/BasicInformation/Foreground` 选择演出。未配置的房间沿用原画面。只有下列关卡名、从零开始的子关编号、相对背景路径和样式全部匹配，合成器才接受请求。

| 关卡 | 子关编号 | 样式 | 背景（相对 flashswf/backgrounds/） | 主信号 |
| --- | ---: | --- | --- | --- |
| 摇滚公园 | 4 | concert | gk15_5_BG.swf | 吉他、主唱、键盘存活，以及 BGM 电平 |
| 堕落城的骚动 | 0 | riot | gk15_5_BG.swf | 波次开始、警示灯和飘带 |
| 深入禁区 | 3 | overpass | deep-zone/gk24_dz_4_BG.swf | 摄像机位移、吊灯摆动 |

## 接入约束

* 新房间需要同时补 XML、`MapCue.Read` 的身份校验和 `MapForegroundTests`。背景同名或复用不能作为开启条件。前景只能观察战斗，不参与人物、碰撞、出生点、灯位判定或结算。
* StageManager 在当前世界记录配置，WaveSpawner 在实际开波和最终结束时更新状态。WorldLightingBridge 复用世界光照消息投影状态。乐手来自已绑定的 Boss 血条，电平来自宿主播放中的 BGM，约每秒采样 12 次，无音频时保留基础动作。电平没有提供曲谱或节拍位置。
* C# 按逻辑时钟、相机和完整帧身份产生可见图元。以 1024×576 为坐标系，每帧最多 512 个矩形，每个 16 个 float。前景的原图采样不依赖 Flash 内部渲染高度。D3D11 复用八帧历史，以画面标签精确配对。缺失对应帧时跳过，禁止猜测邻帧。暂停、转场、面板或新场景不得延续旧场景的动作。
* 原生通道按需初始化。普通材质参与世界调色和局部光，自发光可独立混合。输出在天气、震屏和 HUD 下方。图集检查失败或缺少可选导出时仅停用装饰。将环境变量 `CF7_FOREGROUND_OFF=1` 传给本次启动即可关闭整层，无须修改地图。
* `CF7_FOREGROUND_DIAGNOSTICS=1` 开启低频异步查询。在 launcher.log 中按 `event=map_foreground_` 筛选。每 15 次提交请求一次采样，首次读数没有完成样本。按 samples 递增去重，visible 是产生像素的采样数，gpuUs 仅覆盖前景绘制，不能当作整帧成本。成绩应注明设备、画面尺寸、是否同时采集画面和战斗阶段。

## 重建与验证

使用 Node 和 sharp 0.35.6。在仓库根目录执行，默认只检查，`--write` 才会重建图集。矢量母版与透明区裁切在 build.cjs，产物为 data/environment/foreground/atlas.png 及 atlas.json。

```text
node tools/map-foreground/build.cjs --write
node tools/map-foreground/build.cjs
python -B -X utf8 tools/deep-zone-route/check.py
python -B -X utf8 tools/derive-stage-select-intel.py --check
node tools/validate-world-presentation-presets.js --check
```

使用项目固定的 .NET SDK 运行 `Launcher.Tests.csproj` 的 MapForegroundTests、WorldCompositorTests、SceneLightTests 和 FrameTask 相关测试。AS2 变更按仓库 asLoader 分模块发布流程编译，原生端走 `automation/dev.ps1 -BuildOnly` 的隔离候选。用根目录的 `本地开发启动.cmd` 试玩。

实测优先观察第五图开场、击倒不同乐手、仅剩一人、原生 HUD 可读性、降分辨率和暂停恢复。委托在基地一层找学生妹选择「获得任务」。后台测试独占绑定 cf7_agent_ 槽后，可在同场使用 world_act 的 open_panel，panel 为 npc-dungeon，target 为学生妹，expectedStage 为堕落城的骚动，expectedSlot 必须与当前槽一致。它只申请 NPC 当前的委托面板，进入仍需点击面板按钮。正式角色试玩注意委托契约金。
