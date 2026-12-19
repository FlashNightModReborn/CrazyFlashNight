# #499 设置错误语义与恢复便携回归

从仓库根运行：

```sh
dotnet test tools/cfn499/Semantics.Portable/Semantics.Portable.csproj -p:RestoreLockedMode=true --logger 'console;verbosity=normal'
```

直接链接现役 `SettingsTask`、pending tracker、v2 parser、journal、canonical、cold recovery、raw reader、`DurableFileWriter` 和对应 xUnit 测试。不复制业务实现，也不把测试输出用作正式产物兼容证明。平台替身仅屏蔽进程日志与未使用的 native socket 构造入口；测试使用现役注入的 transport delegate，journal 在自有临时目录执行真实文件读写。raw SOL reader 测试使用其原有 parser 夹具，不证明真实 Rust/Flash 解析或 SharedObject 持久化。

Windows 全量 Launcher、真实 CS6/FP20、socket/WebView、四方向候选混搭和真实重启读回仍走现役原生入口，不能用本项目代签。
