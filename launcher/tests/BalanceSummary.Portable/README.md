# 武器摘要生产消费者便携测试

运行同一份生产 `InventoryTask / ShopTask / CraftingTask / NpcShopTask / MercTask / PetTask / ItemUseTask`、共享 validator、pending tracker 与 Newtonsoft.Json，
复用 Windows `Launcher.Tests` 中的七组既有测试及摘要回归。它是普通 .NET 的协议执行证据，不是完整 Launcher、WebView2、AVM1 或存档落盘验收。

## 常驻命令

在仓库根安装平衡工具锁定依赖后运行：

```sh
npm ci --prefix tools/cf7-balance-tool --ignore-scripts
node tools/run-balance-summary-compatibility.js
```

使用仓库 `global.json` 的精确 SDK；SDK 不在 PATH 时传 `--dotnet <dotnet-executable>`。该命令从当前 XML/台账与源锚定 AS2 等价模型生成临时 corpus，
分别执行生产 Web 消费者、证据叶校验器、合成与商城恢复回归、原生验收计划/存档差分的纯测试和 Host 测试；缺依赖、producer 漂移或任一消费者拒绝均以非零退出，不静默跳过。默认日志在 `tmp/balance-summary-compatibility/`。

单独运行 Host 可用：

```sh
dotnet test launcher/tests/BalanceSummary.Portable/BalanceSummary.Portable.csproj -c Release
```

`CFN428_SUMMARY_CORPUS` 可指向本轮命令生成的 JSON，避免重复枚举；省略时数据测试会调用真实 producer CLI。不得拿旧 corpus 代签变化后的数据。
正式 Windows 交付仍按 `launcher/tests/run_tests.ps1` 全量串行执行，新测试也由原工程正常收录。

## 替身边界

- Task、validator、JSON serializer、pending tracker、Tooltip 数据类型均直接链接当前生产源文件，不复制业务校验。
- WinForms 类型无法在 Linux 加载，`extract-production.js` 每次编译从当前 `WebOverlayForm.cs` 提取纯 owner/envelope 方法，声明缺失、重复或不支持语法时失败。
  生成文件只在 `obj/`，附原源码 SHA-256；其余窗口代码不参与本工程。此方法不证明真实 Form 调度和原生窗口生命周期。
- `PlatformSurfaces.cs` 只替代外部 socket 与日志 I/O。测试调用生产构造函数的 transport delegates；误走真实 socket 构造器会抛异常，不提供伪成功。
  日志 sink 保留原测试行为，不证明文件日志和 UI 输出。
- 测试响应是明确的协议夹具；没有启动游戏，没有生成实机回执或修改玩家存档。

## 基线反证

`CF7ProtocolSourceRoot` MSBuild 属性仅供显式基线比较：将本轮项目所列生产源码从冻结提交导出到临时源目录，传
`-p:CF7ProtocolSourceRoot=<absolute-source-root>`。测试仍用同一候选回归用例，报告必须记录源提交与文件哈希；正常门禁不传该属性。
新增叶 helper 在旧基线不存在且无旧调用者时不会参与基线编译。旧整数绿灯、小数红灯与错误 double 写回的变异反证见 #428 云端报告。
