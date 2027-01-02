# Git 测试版主片播放器 · swf2es 0.1.78

## 选用

Git 检出中，使用含本次主片宿主的同版运行时，从常规交互入口打开欢迎页。源码更新不能替代运行时的构建与部署。隔离候选通过根目录的本地开发启动入口复测，保留原有候选校验。独立过场由 tools/stage-motion 管理。

|选项|画面路径|适合复核|
|---|---|---|
|FP20（默认）|窗口捕获|现役行为、画质和性能基准|
|swf2es 0.1.78 窗口捕获|WGC 和现有原生合成器|开发版日常测试，世界特效、滚屏和调档|
|swf2es 0.1.78 直显（实验）|DirectComposition 世界与同树 HUD|显示、输入、交接、最小化恢复、画面反馈。世界特效尚未完整移植|

两个 swf2es 选项均关闭插帧。首次启动默认 FP20。切换时等待旧后端完全退出并重新校验。普通 Git 入口和同一检出下的候选入口共享选择，在新播放器预热握手或进入游戏就绪后记住。只记录 fp20、wgc 或 dcomp，按 Windows 用户和检出路径隔离，位置在 `%LOCALAPPDATA%\CF7FlashNight\GitRuntime\<项目根哈希>.v1`。启动中断留下 pending 标记，下次普通启动回到 FP20。若直显或切换异常，保留现场与退出日志，确认原进程退出后再启动。未确认写盘的场次应独立检查，避免重复操作。

- 候选的 `automation/dev.ps1` 省略 `-MainBackend` 或指定 `Auto` 均使用普通偏好。显式传入 `FP20`、`Swf2Es`、`Swf2EsDirect` 只对本次生效。自动化和试验槽不读写偏好，试验槽还会锁定切换。
- 需要临时安全启动时，在检出根目录的独立命令提示符中执行 `set "CF7_GIT_SAFE_FP20=1"`，再执行 `CRAZYFLASHER7MercenaryEmpire.exe`。关闭该命令提示符后恢复正常选择。

## 文件和写入边界

- 两个 swf2es 选项共用本检出的 `tmp/swf2es-dev/profile`，与 FP20 各自使用独立的 SOL。主片的角色进度通过 JSON 双向交接。请正常退出并等待退出完成，再切换到另一端读取同一槽位。角色 JSON 内的设置随进度交接。启动器偏好和旧作存档各自独立。
- 同槽存在两份独立进度或写入未确认时，启动器会暂停交接。请保留两端数据和启动日志，勿手动覆盖 SOL。复测请使用原档副本，性能对照应固定起始档和波次。
- 宿主只接受同会话的父 Core，宿主所在目录必须为该 Core 旁的 swf2es 子目录。WebView2 使用 Core 指定的固定版本。页面仅从本地白名单读取资源，端口和回环连接由 Core 提供。
- 同步存储拒绝未授权路径，对结果不明的写入不重复提交。退出先销毁播放器并检查存储，再记录请求 ID、clean、visualHudFault 和 exitCode。核验进程实际返回码。单次 clean 不能代替业务结算或重进比对。
- 启动后可在隔离目录的 projector-*.log 查主片版本、来源、逻辑步、实际缓冲、请求采样、资源错误与退出回执。反馈应附构建身份、场景、时间、屏幕缩放、实际分辨率和复现步骤。不要公开游戏存档。

## 呈现协议

两个方案共用舞台、输入、资源、脚本与动态栅格化逻辑。舞台坐标固定为 1024 × 576，画布按客户区内的 16∶9 区域和物理像素预算拟合。内部尺寸变更保留窗口与指针映射。带 renderHeight 的有序 paint 命令在重绘和核对 WebGL 实际缓冲后才确认，显示端仍须等待自己的有效画面。LOW、MEDIUM、其他分别请求 1、2、4 个样本，硬件可能限制实际采样数。

直显使用既有 texture-only 内部标识及每个进程独立的会话 ID，仅传递提交序号、缓冲尺寸与代次，不注册媒体导出流。HUD 通过只读合成表面句柄交接，重新绑定须核验身份、请求号与尺寸。保留现有输入窗口。直显从已发送的同一步 F5/Q2 数据投影普通弹道到同一画布。联弹 F8、动态照明和单位遮挡尚未齐备。一次视觉提交不代表物理显示，直显逻辑帧率不得直接与 WGC 新世界帧率排序。

## 构建与验证

运行时生产器传入空闲的 RuntimeDirectory。build.ps1 将受管源、播放器和锁文件复制到独立临时目录并统一换行，使用项目锁定的 .NET SDK 和 WebView2、Node 22.18 或以上、npm ci 与 esbuild，输出该运行时目录下的 swf2es 子目录。清单包括 7 个应用文件及 player 下 4 个资源，完整性由所属 Runtime v2 闭包负责。不要手工替换已部署文件。

不传 RuntimeDirectory 时只生成离线验证副本 tmp/swf2es-dev/bin。-ReuseOnly 校验该副本的输入与输出摘要，不能借此启动另一个 Core。离线测试可从本工具根目录执行以下命令。

~~~powershell
node --test player/*.test.mjs tests/*.test.mjs
dotnet run --project tests/HostChecks.csproj
powershell -NoProfile -ExecutionPolicy Bypass -File ./build.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File ./build.ps1 -ReuseOnly
~~~

启动页和试验槽测试依赖同一检出的 launcher 源。诊断测试不替代实机。冷启、切图、最小化、失焦输入撤销、旧会话退役、窗口大小改变、退出异常、隔离档重进与同波次战斗须另行复核。
