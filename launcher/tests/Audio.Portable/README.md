# 音频可移植回归

直接编译并调用现役 `launcher/src/Audio` 与 `JukeboxPlaybackFeed`，复用原 xUnit 用例。
`PlatformSurfaces.cs` 只代替日志、PerfTrace 与不启动系统消息循环的 WinForms Timer；
音频业务逻辑没有第二份实现。测试主动调用采样入口，因此不证明 WinForms 调度、
真实 DLL / 音频设备、XMLSocket 或 Flash AVM1 行为。

从仓库根、使用仓库锁定的 .NET SDK 执行：

```sh
dotnet restore launcher/tests/Audio.Portable/Audio.Portable.csproj --locked-mode
dotnet test launcher/tests/Audio.Portable/Audio.Portable.csproj -c Release --no-restore
node tools/test-jukebox-lifecycle.js
```

AS2 命令执行的是实际生产方法体去除类型后的逻辑 oracle，另加载实际
`JukeboxLifecycleTest.as` 的测试方法。它不替代本机 `scripts/run-audio-v2-tests.ps1`
的 CS6 编译和本轮 AVM1 trace（既有 AudioBridge 212 条 + 本次 Jukebox 29 条）。

## 冻结基线反证

`CF7AudioSourceRoot` 显式指向另一份真实生产源码根；`CF7AudioTestScope`
为 `catalog` 时仅编译目录测试，为 `coordinator` 时仅编译播放协调器测试。
它们使同一批新增用例可在旧 API 上运行，未给旧生产源码补实现。

例如在 Linux / Git Bash 下从 #433 冻结提交导出源文件：

```sh
mkdir -p /tmp/cfn433-baseline
git archive 674ea5d7213d72da167f55bb6ee930c4975fe793 \
  launcher/src/Audio launcher/src/Guardian/JukeboxPlaybackFeed.cs \
  | tar -x -C /tmp/cfn433-baseline
dotnet test launcher/tests/Audio.Portable/Audio.Portable.csproj -c Release --no-restore \
  -p:CF7AudioSourceRoot=/tmp/cfn433-baseline/launcher/src -p:CF7AudioTestScope=catalog \
  --filter 'FullyQualifiedName~TransientProbe_|FullyQualifiedName~IncrementalRefresh_DoesNotInherit|FullyQualifiedName~UnavailableProbePort_|FullyQualifiedName~StableIncompatibility_|FullyQualifiedName~SupersededProbe_'
dotnet test launcher/tests/Audio.Portable/Audio.Portable.csproj -c Release --no-restore \
  -p:CF7AudioSourceRoot=/tmp/cfn433-baseline/launcher/src -p:CF7AudioTestScope=coordinator \
  --filter 'FullyQualifiedName~NaturalEnd_'
node tools/test-jukebox-lifecycle.js --source-ref 674ea5d7213d72da167f55bb6ee930c4975fe793
```

上述基线命令预期失败；查看行为断言，不能把编译错误当作红测。
完成反证后去掉两个 `-p:` 覆盖重新运行默认命令，回到当前生产源码。

Windows 上仍执行仓内 `launcher/tests/run_tests.ps1` 的完整串行套件；
跨目标 `dotnet build -p:EnableWindowsTargeting=true` 只说明编译通过。
