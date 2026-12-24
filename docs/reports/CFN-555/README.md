# #555 源码候选与本机交接

> 下文保留云端候选交付时的证据。本机修订、故障注入结果及待验范围见[本机记录](LOCAL_RESULTS.md)。

本单执行 [CFN-555-STAGE-RETURN-PRO-V1](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/555#issuecomment-7997052208)。
交付状态为 **C# 源码候选，PR Draft，Issue Open，等待本机验收**。
本批没有修改 AS2、XFL、SWF、奖励事务、真实存档、正式 runtime 或发布工作流。

## 身份与提交拆分

| 项目 | 身份 |
| --- | --- |
| 领取基线 HEAD | `4d2a6f339fabb78f941365afe2b7fea2b3ef40fd` |
| 领取基线 tree | `47fa5564cc1d7ae18faac738ba9a49d786b56d1e` |
| 独立分支 | `pro/555-stage-return-20261223` |
| B：窄修接收规则及三层测试 | `3fe4e664c382cefa2e10255163d40225dd21dbef` |
| A：主动作、逐行交付及输入测试 | `8fe26434c455c2f640945297ba1767797276e910` |
| A+B 源码候选 tree（文档提交前） | `195b58fc354d97851a8ed2238ab95936a8c1c7a7` |
| 交付前 main 漂移核对 HEAD | `cc9d8ce63d311cc42e1a489226fe168c78043a78` |
| 上述 main tree | `72878d14afa5e82e6b6911393c12b8b1346421fe` |

最终含文档的 HEAD/tree 及 CI run 在 PR 和 Issue 交付评论回填，避免文档自引用自己的提交哈希。
这次 main 漂移包含 things0 素材发布和 #557 商店工具／指南更新，与本单修改文件无交集；已读增量指南。
保留领取时的冻结基线，不将无关素材或商店变更混入提交。

A 与 B 的测试分别随各自提交。A 的分页矩阵夹具修正作为后续独立测试提交，见 PR 提交列表。B 的控件反例不依赖 A 新增 helper 或文案。
通过临时独立 Git index 验证：A patch 可直接应用到领取基线；A 存在时也可单独反向应用 B patch。
这只证明补丁独立性，不代替拆分后的 Windows 执行。采用任一子提交时仍须按该组合复跑测试。

## 实际改动与首个反例

### A：普通返回保持稳定，交付需要明确点击

基线在候选出现后，把主动作、Enter 和选中任务绑定；相同 UI 区域的含义可随候选改变。
旧测试明确保护默认首项和 Enter 交付，现已改写成普通返回合同；现场玩家当次点击／按键仍未确认。

- 普通存活胜利且 `settlement=none`、无返回失败时，标题恒为“关卡已突破”。
  主按钮“结算并返回”只发 `return_base`。同一视口／缩放／标头下，候选、状态、分页和键帽不改变命中框。
- Enter 在原有资格与 700 ms 布防成立后，只选普通返回。被动 loading／error、空表、多项及旧版选择入口均如此。
  确认在途或未知送达继续互斥；刷新和旧选择入口保留为底栏显式动作。
- 列表最多三行，逐行“前往交付”按准确 choiceId 一次发 `confirm_return`。
  正文吸收鼠标点击；无默认勾选、先选后确认或根据目录／首项猜落点。
  任务名、地点、交付人分别显示，地点过长不吞掉交付人。
- 保留 run／revision／token／choiceId／页码／动作的按下释放身份核对，InputBoundaryTick、未知只查询和共享在途锁。
  鼠标新点击不等待键盘布防；游戏移动和拾取键不被控件接管。
- 右栏日常交付不变，关卡兼容入口统一文案并增加五字返回按钮宽度。书架、死亡、复活、待领、失败及遮挡优先级保留。
  Web 战报“完成结算”的原义不变。两份 ADR 更新当前候选规则，保留历史验收边界。

### B：奖励暂存后失败仍可恢复

同一真实解析器测试集分别运行候选与基线：候选 **49/49**；基线 **22 失败、27 通过、0 跳过**。
新增正例覆盖 v2–v5 的“胜利 → stashed 零剩余 → transition_failed”，基线确实以 `invalid_message` 拒收。

新规则只接收非 active、零剩余、无新复活或交付权限的 stashed 失败；原因限于生产可达的
`transition_failed`、`return_base_failed`、显式保存 resolve 后仍保留的 `save_failed`。
仅最后一种允许生产端短暂的 reviving 投影，控件在复活中仍不提供动作。
没有放宽其它终态、非零剩余、未知原因或字段／类型规则，也没有把 stashed 变回 prepared。
正常暂存仍隐藏；非复活中的失败只显示“重试返回”，仅 `canReturnBase=true` 时启用和绑定 Enter。

覆盖解析器、真实 `StageOutcomeTask.Handle` 接收链、中枢和兼容控件；校验递增版本、非法后续投影拒绝、旧回调失效及零自动发命令。

### C：选路受理边界只交诊断

详见 [return-acceptance-diagnosis.md](return-acceptance-diagnosis.md)。
源码存在“安装任务目的地后，正规返回未受理即拒绝”的窗口：可能残留 selected，内嵌 Host 可能停在 confirming。
已受理后失败必须保留原计划、冻结战报和 settlementId；未知结果只能查询。
`!canRetryReturnBase()` 不证明未受理，不能据此或在普通返回入口统一清计划。
本批提供最小注入、反证条件及本机断言，没有运行原生 Flash 注入，也没有把它定为玩家首次回酒吧的根因。

## 云端实际验证

| 检查 | 本容器实际结果 | 证据边界 |
| --- | --- | --- |
| 全 Launcher.Tests 跨目标编译 | Release，0 errors／110 warnings（引用冲突与测试分析器） | SDK 10.0.300；Linux 编译，未执行 WinForms |
| 真实解析器候选测试 | 49 passed，0 failed，0 skipped | 直接链接生产解析器和既有 xUnit 源码；无模拟解析器 |
| 同测试换基线解析器 | 27 passed，22 failed，0 skipped | 正例反证成立；失败逐项见 JSON |
| window topology | 150 source sites，28 classified groups，通过 | 既有 Node 静态检查，不代表原生窗口实测 |
| git diff --check | 通过 | 空白及补丁检查 |
| 变更文档链接差分 | 0 新增问题；旧 ADR 两处历史发布锚点在基线已失效 | 既有检查器函数，Git tree 补充 sparse 路径，不扩张为全仓通过 |
| Windows Host 首轮完整串行回归 | 10,313 passed / 6 failed / 47 skipped；6 项均为新增矩阵夹具的错误页码假定 | 已修测试输入／断言，复跑结果在 PR 回填；未以失败结果签发全绿 |
| Flash／真实 Launcher 业务 | 未执行 | 本机隔离档验收 |

解析器逐项结果、输入 SHA-256 和命令摘要见 [cloud-validation.json](cloud-validation.json)。
首次窗口拓扑检查因 sparse 未物化两个 native 文件报 stale inventory，补齐文件后按原命令通过。
`validate-doc-governance.js --doc-only` 在 sparse 中因根 README 未物化提前退出，未称全量通过；
本次仅对变更文档执行既有链接检查函数，使用 Git tree 确认未物化链接目标。
与基线对照保留两个旧发布锚点失效（2026-09-08、2026-09-11），新增段落和两份交接文档没有新失效链接。

现有 `capture-recovery-tests.yml` 的 Windows job 在 PR 头提交上执行候选与完整 Launcher 串行回归，
最终 CI run、结论和 artifact 由 PR 交付评论绑定准确 HEAD；本单不修改工作流或降低已有门槛。

## 首轮 Windows 反例与夹具修正

[首轮 CI](https://github.com/FlashNightModReborn/CrazyFlashNight/actions/runs/51365413017)
实际运行于 `f6dba025e868ea59433830bd17337685a6c076b1`，
[原始 artifact](https://github.com/FlashNightModReborn/CrazyFlashNight/actions/runs/51365413017/artifacts/17676369660)
保留 TRX、输入指纹和 loaded-binaries 证明。定向 Host 安全回归为 1,047 passed／2 skipped；
完整串行 10,313 passed／6 failed／47 skipped，不是全量通过。

六项失败均为新 `OrdinaryReturnBoundsStayFixedAcrossListsPagesKeycapsAndPickupUpdates` 的视口／标头变体。
夹具在七项列表翻至第二页后，仅切换 blocked、递增 revision，仍保留同一 token；
生产逻辑正确保留当前页，下一次明确点击会前进到第三页，旧断言却错误期待第二页。
这是本批新增测试的错误，不能归为基线失败，也不能修改生产分页规则来迎合它。

修正使每个 status／count 有独立 token，而 blocked 的两种变体共用 token。
分别断言新列表回第一页、同 token 更新保页，并逐步发送 Move／Down／Up／Click：
Down 和 Up 不翻页，Click 恰加一页，无新 Down 的重复 Click 不再翻页。
几何、真实 Paint、普通返回命令计数与意图断言均保留。此次修正没有改变生产代码。
首轮其它相关套件已真实通过：解析器 49、接收端 21、右栏 65、键盘边沿 15；中枢为 34 通过／上述 6 失败。
最终复跑结论在 PR／Issue 交付评论绑定新 HEAD，不覆盖本段首轮事实。

## Windows 复跑

在完整检出、仓库要求的 .NET 10.0.300 和 Node／Python 依赖就绪的 Windows 环境，从仓库根执行。
使用原 runner，保持集合串行。不要把几个并行 dotnet test 共享同一构建输出。

```powershell
# A+B 定向（包含真实控件、键盘边沿和接收端）
powershell -NoProfile -File launcher/tests/run_tests.ps1 -Filter "StageHubWidgetTests|RightContextWidgetTests|StageOutcomeStateTests|StageOutcomeTaskTests|KeyboardHookStateTests|NativeHudOverlayTests" -ResultsDirectory tmp/issue555-tests/focused

# 正式交付 / 本机整合的完整串行回归
powershell -NoProfile -File launcher/tests/run_tests.ps1 -ResultsDirectory tmp/issue555-tests/full
```

定向用例包含：候选 0／1／多项与跨页、胜利后拾取导致 revision 更新、同地点不同任务、长文案、
800×450／1024×576／1600×900、标头有无、键帽／旧档占键、鼠标按下后列表换版、精准行身份、
确认与刷新互斥、两种未知送达、真实 KeyboardHook 边沿与排队回调、文本／对白优先级和移动键。
右栏字体容纳另外验证 1024×576 与 1536×864。不要将这些合成窗口测试记成 Flash 业务验收。

### Linux 解析器反证复跑

只需 .NET 10.0.300。以下临时工程直接链接本仓源码；不编译／运行 UI，也不替换生产工程。
将项目保存于仓库 `tmp/issue555-parser/Parser.Tests.csproj`，并保持下面的相对路径。

```xml
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
    <IsTestProject>true</IsTestProject>
    <EnableDefaultCompileItems>false</EnableDefaultCompileItems>
    <GenerateAssemblyInfo>false</GenerateAssemblyInfo>
    <StateSource Condition="'$(StateSource)' == ''">../../launcher/src/Guardian/StageOutcomeState.cs</StateSource>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.12.0" />
    <PackageReference Include="xunit" Version="2.9.2" />
    <PackageReference Include="xunit.runner.visualstudio" Version="2.8.2" />
    <PackageReference Include="Newtonsoft.Json" Version="13.0.3" />
    <Compile Include="$(StateSource)" Link="StageOutcomeState.cs" />
    <Compile Include="../../launcher/src/Guardian/TaskDestinationChoices.cs" Link="TaskDestinationChoices.cs" />
    <Compile Include="../../launcher/tests/Guardian/StageOutcomeStateTests.cs" Link="StageOutcomeStateTests.cs" />
  </ItemGroup>
</Project>
```

```sh
dotnet test tmp/issue555-parser/Parser.Tests.csproj --logger 'trx;LogFileName=candidate.trx'
git show 4d2a6f339fabb78f941365afe2b7fea2b3ef40fd:launcher/src/Guardian/StageOutcomeState.cs > tmp/issue555-parser/baseline-state.cs
dotnet test tmp/issue555-parser/Parser.Tests.csproj -p:StateSource=baseline-state.cs --logger 'trx;LogFileName=baseline.trx'
# 第二条 test 预期退出非零：22 个新正例失败，27 个通过。
dotnet build launcher/tests/Launcher.Tests.csproj -c Release -p:EnableWindowsTargeting=true
```

## 本机接手验收

使用隔离测试档，记录实际 Host／asLoader 身份与起点、runId、revision、return plan、settlementId。
任务 20048 可作酒保样例，不写入生产规则或固定清单。

| 场景 | 必验结果 |
| --- | --- |
| 实体车库出发，死亡竞赛胜利，有／无旧任务或新达成任务 | 普通按钮及真实 Enter 均回实际出发地；主按钮位置和命中框稳定 |
| 在酒吧远程选择车库目录再进入 | 普通返回由真实来源决定；选关目录名不替代物理起点 |
| 明确点击任意任务行“前往交付” | 一次结算，去准确任务目的地；同地点不同任务仍用各自 choiceId；到达后由玩家对话交付 |
| 在同一位置反复新点击；按下后拾取／列表刷新／翻页／换局 | 新手势准确；旧手势拒绝；正文不离场、不穿透；不产生重复请求 |
| Enter 提前按住、700 ms 边界、对白／Web／文本／SafeExit 遮挡、旧档占键 | 不连发、不捕获陈旧回调；正常移动拾取保留；无错误降级动作 |
| prepared／stashed 后淡出失败再明确重试 | 重试资格按权威；原计划、战报、settlementId 不变，奖励只结算一次；暂不可重试不绑定 Enter |
| 死亡／复活、书架、剧情 EndFrame、待领恢复 | 各自现役优先级和关闭权威不回归 |
| 选路后返回受理前拒绝／受理后失败／结果未知 | 按 C 文档分别注入并保留证据，不混为一种拒绝，不统一清计划 |
| 定制赛关闭 | 另核 `arenaReturnBase`，不以普通返回测试代签 |

若普通返回仍无故去酒吧，继续来源与转场调查，不能因 A/B 测试通过就关闭原帖。
本机验收前保持 Issue Open、PR Draft。按仓库收口技能保留此未合流候选 checkout 供本机接手；
没有合并 main、正式部署、真实存档操作或 Project 完成／归档动作。
