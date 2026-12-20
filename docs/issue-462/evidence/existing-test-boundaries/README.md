# 旧套件失败的冻结 / 候选对照

本目录记录 **3 个仍失败的旧套件**。`auditComplete: true` 只表示失败取证完成，不表示这些套件通过；summary 明确 `suitesPassed: 0`、`existingFailedSuites: 3`。

## 重现命令

在仓库根执行：

```text
node tools/issue462/audit-existing-test-boundaries.cjs
```

工具对每个旧套件独立启动 baseline / candidate 两个 Node 子进程，保留真实退出码、原始 stdout / stderr、SHA256 和实际输入清单。没有修改旧测试、生产方法、断言或错误处理，也没有传 `--expect-baseline` 将失败改成预期通过。

冻结侧通过只读 preload 在 `fs.readFileSync` 和 `Module._compile` 的文件字节边界，提供 `git show 2cfc5a737b7247e07d3fb9bcf817cb05bb4a8d95:<path>` 的原字节。覆盖实际读取的 tracked 业务源码、旧测试自身及原始适配器，未取完整仓库归档。文件名、`__dirname` 和模块解析路径保留同一候选检出；清单单独证明两侧实际输入路径相同，冻结输入的 Git blob ID 全部匹配。

候选侧只观察原读取字节与原 `_compile` 参数，未替换代码。候选与冻结的实际输入差异只允许以下两个适配器，所有其他读取的生产 / 夹具文件必须与冻结 blob 字节一致：

- `tools/cfn-396/as2-source-runtime.js`
- `tools/cf6-soldier-assets/offline/as2-source.js`

两个适配器的冻结 / 候选 SHA256 在 summary 中；每个子进程仅记录自己实际加载到的适配器。旧 fixture 原样打印的 `source: working-tree` 是其原始标签，实际证据模式由同名 `.inputs.json` 和 summary 标识，不篡改 stdout 来伪装冻结模式。

## 实际结果

| 旧套件 | 冻结输入 / 原适配器 | 候选输入 / 新适配器 | 实际边界 |
|---|---|---|---|
| `tools/cfn-396/test-execution.js` | exit 1；46 个输入 | exit 1；46 个输入 | StaticDeinitializer 对 fixture 中缺失的 eventWorld 读取 `__stageReturnWorldIdentity`，抛相同 TypeError |
| `tools/test-firearm-lifecycle.js` | exit 1；25/26；9 个输入 | exit 1；25/26；9 个输入 | `accepted state replacement cancels deferred fire before goto` 缺 `ComboExecution` 包端口 |
| `tools/fire-cadence/shoot-tests.js` | exit 1；2/33；13 个输入 | exit 1；2/33；13 个输入 | 31 个用例在现役 WeaponFireCore 读取装备绑定槽位前，fixture 缺对应结构；长枪/手枪/手枪2/副武器错误签名一致 |

比较器同时核对已知错误类型 / 用例数量 / 通过和失败数量、失败签名、输入集合、冻结 blob 一致性与候选变更范围；不同失败不能自动归为既有问题。原始 stack 均保留于各 `.stderr.log`，未因适配器包装多出一层 stack 而丢弃真实错误位置。

这证明上述具体夹具失败在冻结源码与原适配器下已经存在，不能据此宣称旧套件通过，也不能据此跳过原生验收。本轮不修这些夹具，不扩为无关战斗系统施工。
