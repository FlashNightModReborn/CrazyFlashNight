# 书架原作 Host 边界的可移植复跑

复用实际 `BookshelfOriginalContent`、Steam/开发来源选择、资源 handler 与原有
`BookshelfOriginalContentTests`。只将 WinForms 日志输出替换为不写盘的空 sink；
不复制权限实现、不修改生产入口、不提供真实账号或商业资产。

```powershell
dotnet restore tools/swf2es-host-qualification/HostQualification.csproj --locked-mode
dotnet test tools/swf2es-host-qualification/HostQualification.csproj --no-restore --logger trx --results-directory <隔离输出目录>
```

SDK 由仓库 `global.json` 精确锁定，NuGet 版本继承 Launcher 的中央清单。
结果只证明合成请求下的准入、资源、身份与生命周期边界，不证明 Windows/WebView2
frame 事件、实际 Steam 所有权、DLC、键盘、音频或真实存储重启。完整 Host 交付门仍是
`launcher/tests/run_tests.ps1`；本工具不替代或放宽该门。

Windows 总接续入口为 `run-native-qualification.ps1`，参数
`-EvidenceRoot <全新仓外目录> -BrowserPath <Edge绝对路径> -CorpusCache <公开合成缓存>`。
所有子命令写独立日志；已知语义分歧仍是 FAIL，不代签玩家资格。
`measure-private-memory.ps1` 提供显式 opt-in 的 Host 后代进程 private/working set/CPU 采样，
不记录命令行、身份或存档，不强制 GC/context loss、不上传。
完整人工实机清单见 `docs/reports/CFN-526/native-handoff.md`。
