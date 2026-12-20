# #475 每日包云端施工交付

2026-12-18｜`CFN-DAILY-RELEASE-PRO-R0R6`｜本报告记录云端交付时的 **NO-GO**。后续 r7 实装结果见[本机验收记录](issue475-local-handoff.md)。

已完成配置、输入治理、双向资源闭包、字节策略、安装校验及薄交接入口；实际生成并核验完整 Linux 资源输出。没有将静态验证、资源目录或 bootstrap verify-only 当作 Windows ZIP 安装后真实游戏通过。入口：[本机交接与 60 分钟路线](issue475-local-handoff.md)。

## 1. 冻结与身份

| 身份 | 值 |
|---|---|
| 领取时远端 main | `68bc44be588dd42e735ce3a078ad14bdcc0d2a24` |
| 冻结 tree | `14770cb701f75f30a3c1947734074a62505448e6` |
| 历史比较基线 | `d512245666d2c0bbddc3aff3649f708655f31415` |
| 实际完整打包/收口校验代码 commit | `2ef975ba30c41427dcf7cbe43aab41fffb794b97` |
| 该代码 tree | `b65454b8223fa2e57ff7e7f6d1787a8593052504` |
| 分支 | `codex/issue475-daily-release-r0r6`；后续提交仅补交付文档 |
| 环境 | Linux；Node 24.24.0、npm 11.21.3、Packer 0.1.0、Packer TypeScript 5.9.3；Warlord 独立锁定 5.8.3 |

领取时工作区干净，始终单检出。未改 Native Runtime、bootstrap、consensus 或 asLoader 三包字节；没有晋升、合并、正式发包或接触真实玩家存档。

现役 Runtime 43 个 file 记录共 373,072,113 B，Linux 逐文件大小/SHA256、精确集合及 manifest/consensus 五身份一致。此为静态比对，非官方 Windows verifier 或签名资格复验：

```text
manifestSha256  967acdc7fe5ba9e3483e1eb6f4631e3f7bb1282ffbed37b9de3a7da09709455c
buildIdentity   213A46423240AADA5F419A28523BF48D65B8A574FC88DAF2FD7A7C83519CF647
payloadClosure  873FFAB11F13CE2E535BF903873E51FB311D1C95678AAAA7CA103DA1E85AB77B
```

交付前观察到 main 为 `14b46c2fb7b0b3d8a02cdf5f24b811cd70d353d0`：与冻结树差 20 个文件，与本候选直接改动交集为 0；其中 8 个属于发行输入，包括 Tooltip/装备数据与三包。保持领取基线不漂移；本机整合时读取最新 main、复核交集和来源证据，并从最终整合 commit 重出 ZIP。云端输出仅证明上述已测候选。

## 2. R0–R6 结果与路线裁剪

| 阶段 | 已完成结果 |
|---|---|
| R0 | 冻结 commit/tree、正式 Runtime 身份与工具版本；严格 dry-run 通过；未读 887 个提交正文。 |
| R1 | 全量 NUL 安全 Git tree/diff 与 production selector 归类。冻结树 125,729 路径；相对历史树 A 7,951 / M 11,292 / D 9,449；初筛发行交集 1,826 项，最终候选为 1,829 项，而非 Compare API 前 300 项。 |
| R2 | 配置排除开发归属；审计复用同一 selector 查两向集合；选中输入必须已提交、存在、普通文件且无漂移，复制后验原始字节；Windows 名称/大小写冲突及真实输出/安装/备份路径前检。 |
| R3 | 每日 JSON/XML 默认原样复制；保留通用工具显式 minify 能力。书架、Tooltip、字体、转场及 Warlord 按真实契约验证，未重写摘要迁就打包变换。 |
| R4 | 新增正反例、生产者控制输入清洁门、安装后全部文件大小/SHA256 校验；保留 Runtime、ZIP 解压字节验证、事务回滚和玩家数据保护。 |
| R5 | 最终 Packer 234 PASS / 25 Windows SKIP；Warlord 204 PASS；实际完整资源包重出并核验。官方 Windows 与游戏硬门保留为待本机。 |
| R6 | 原 builder + `prepare-player-acceptance.ps1` + 薄交接；自动回执、全新 clean/upgrade 副本、实际 ZIP 安装器、保护哨兵、60 分钟路线、现役 MCP 参数及明确 GO/NO-GO。 |

关键异构线索裁决：

- **确认误收**：冻结树中 530 个既有文件、111,892,450 B，含 371 份 Codex/Antigravity 源稿、Warlord src/tests/tools、CF6 编译输入及审计/控制文件。最终候选树按旧策略比较为 531 项，额外一项是本次新增的 Warlord `.gitattributes`（263 B），不虚增既有污染量。
- **证伪 node_modules 数量结论**：现役 collector 已硬排除 node_modules；没有复验到“额外删掉 43.91 MB”。globalExclude 只是防御统一，ignored/untracked 仍对实际选中项严格拒绝。
- **避免误杀**：`cowboy-test.json` 是 Bookshelf 真实可玩注册；CF6 preparation/props、Ruffle、AVIF/WebM、音频、运行脚本及 hotkey_guard 保留。所谓 VectorCandidate/Diagnostic、cursor review 现场条目不在冻结 tracked 树，不按关键词清理未知现场。
- **整包验证发现漏收**：旧 `modules/**/dev/**` 误删 Warlord 清单内 `runtime/dev/quickBattle.js` 和 `.map`（共 10,105 B）。收敛到模块入口 dev，新增全 131 条 manifest 都被 selector 收录的回归。
- **派生物真问题**：Warlord 一个 manifest 记录陈旧。以锁定 TS 5.8.3 运行原生成器，全部生成 JS 与 tracked 字节相等，仅对应 size/hash 改正；增加 LF 约束，原 verifier 支持 `--root` 检包。没有更改运行实现或放宽清单。
- **派生物假阳性**：choice rewards 缺 type61 fragment、Arena catalog 缺两份 XFL 来源时原检查报 stale；补齐真实 Git 源后原 `--check` 通过，未覆盖派生物。Arena 仅做已定位最小来源复验，非 37,785 份 XML 全量内容复审。
- **消费者语义修正**：boy/king/pig 在 Windows 实际命中 Boy/King/Pig.swf；审计按目标路径语义解析，不添加三条“缺图”豁免。阶段注册按 folder → `__list__.xml` → Name.xml 收口，仅既有 `基地门口/突围.xml` 保留精确 unavailable 告警，源码补齐后即失去豁免。
- **退役孤儿配置**：两个历史树均无 `Zenitsu Theme V3 (Godlike Speed).mp3`；完整标题仅出现在 BGM 注册。点歌器可拒绝，但场景专辑随机未过滤 unavailable，不能假称完整 fallback。仅删除该 159 B 注册块，专辑其余 11 条均实存；没有改音频/播放器或猜测替换曲目。

## 3. 致密化 A/B

以最终 selector、旧配置的 minify 策略，对每个 JSON/XML 分别做 DEFLATE level 6；不是 Windows ZIP 整包实测。

| 项目 | 原样 | 旧致密化策略 |
|---|---:|---:|
| JSON/XML 总字节（755 文件） | 36,667,633 | 26,781,655 |
| 逐文件 DEFLATE 字节 | 3,984,828 | 3,746,919 |

净省 **237,909 B，约 232.3 KiB**；615 文件字节变化，2 个 JSON 按旧实现原样回退，单次致密化约 410 ms。书架三个 JSON 会各丢 1 B 尾换行，破坏已有摘要。为这一压缩收益长期维护变换例外、摘要与 XML 空白风险没有净收益，故关闭每日默认致密化。未把未压缩减重冒称 ZIP 减重。

## 4. 实际验证与边界

| 验证 | 结果 |
|---|---|
| `npm run validate-config`、`npm run typecheck` | PASS |
| `npm test` | 28 文件 PASS，234 tests PASS；25 个 Windows tests SKIP |
| Warlord `npm test`、原 verifier | 204/204；131 文件/2,180,078 B；独立 runtime/vendor 副本正例、同大小损坏负例成立 |
| 书架原 importer `--check` | PASS：1,227 页、28 章；实际包内 897 个发行引用全部验证 |
| Tooltip 随包派生/receipt | 实际包 123 个引用/输出验证通过；3 个派生输出不读取旧工作区副本 |
| choice rewards、collapsed frame、五项 arena `--check` | PASS；缺源假阳性按上一节处理 |
| PS 语法与 scoped producer helper | 官方 PS7 Linux AST 3 文件 PASS；真实临时 Git 上 4 个 helper 正反例 PASS；不代签 PS5.1/Windows 安装 |
| 严格 dry-run | 首轮 12,958/12,958 PASS；后续发现的两项漏收由最终整包重验 |
| 最终实际 Packer 输出 | **12,960 文件，2,838,096,845 B**；29,264 ms 为 Packer 复制/派生/复核阶段，不含前置输入快照；无硬链接替代 |
| 最终输出独立核对 | 12,957 个原样文件逐项大小/SHA256 相等；3 个受控派生合法；missing=0 / unexpected=0；无 checkout/开发工具标记 |
| 完整 closure 命令 | **exit 1**，只剩 `spawnSync powershell.exe ENOENT`；其余资源引用、清单、字节契约无失败。官方强门未跳过、未伪造替身 |

完整资源输出的非官方证据摘要（排除 `.cf7-packer-output`；按排序后的 `path\tbytes\tsha256\n` UTF-8 串求 SHA256）为 `f8e49351bb90d47014ed9a781e7eecd7852ab512b34e432eb1f234e35f92f104`。它与 Native Runtime payloadClosure、最终 ZIP SHA 是三种不同身份。

未测：真实 Windows PS5.1 全量 ZIP/安装事务、官方 Runtime verifier、bootstrap、CS6 源新鲜 origin、Steam/Core/Flash/WebView2、旧档保存重启、视觉/物理输入/音频/RAG。asLoader 快照和类归属通过并不证明 AS 已由真实 CS6 编入；本机必须执行交接中的 PlanOnly/必要 canonical publish，不用 Git 同次提交代签。

通用 git-tag 路线仍有既有 50 MiB 单文件缓冲限制，现 .NET installer 可触发；本单保留每日 builder 的强制 worktree 路线，不把 tag 当作替代出包入口。严格输入增加顺序 I/O，当前源快照实测约 24 s / Node 峰值约 290 MiB；无整媒体文件多份 Buffer。Windows builder 空间预算应覆盖两份资源树、ZIP、外部终端及余量。

## 5. 本机立即接手

按 [issue475-local-handoff.md](issue475-local-handoff.md) 备齐可信 Steam 底座、代表性正常旧每日副本与匹配终端；机械构建/CS6/解压不占 60 分钟主动验收。仍使用现役：

```powershell
& .\tools\cf7-packer\sfx\build-windows-zip.ps1 -Version $version -RagExe $rag
& .\tools\cf7-packer\sfx\prepare-player-acceptance.ps1 `
    -ZipPath $zip -CleanSteamRoot $cleanBase -OldDailyRoot $oldDaily -SandboxRoot $sandbox
```

builder 自动绑定最终 commit/tree、ZIP/终端/Unity/Runtime 身份；prepare 调用 ZIP 内实际安装器，只建立新副本并保留保护哨兵与日志，状态最高为 `INSTALLED_AWAITING_GAME`。标准入口旅程须用专用 Windows 测试用户/系统快照：独立目录不能隔离全局 UserPrefs/SOL，不触碰真实玩家状态。

**GO**：两条真实安装路径及最终 ZIP 全部强门成立，标准 EXE/Steam 外壳、新建/旧档保存重启、关键 UI/书架/Ruffle/沙盘、两类战斗转场、音频/RAG 全部通过并绑定同一最终 ZIP。**NO-GO**：启动/读档/持久化/资产字节/严重输入转场结算失败，或缺真实旧包/旧档/标准入口/关键旅程。未测明确 NOT RUN；改包内字节必须重出 ZIP、重装和重跑受影响旅程。当前只交云端候选，Issue 保持打开。
