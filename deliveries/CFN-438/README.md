# #438 云端候选交付：CFN-438-PRO-R0R6

**R0–R6 云端施工已完成，按精确 patch 交付。#438 保持 Open；CS6/FP20、正式运行库发布与关单由开发机/维护者验收。**

本分支是交付材料分支，不能把它当完整候选源码分支检出后直接编译。完整生产源码、25 个 FLA 的二进制差分、XFL、测试、工具、原生 fixture 和全部机器证据都在补丁里。应用后才形成实际候选工作树。

## 文件与身份

- [完整施工报告](report.md)
- [开发机原生交接](native-handoff.md)
- [完整候选补丁（gzip）](CFN-438-candidate.patch.gz)
- [身份和全部改动文件摘要](manifest.json)
- [精确 40+3 SWF 闭包 CSV](swf-closure.csv) / [JSON](swf-closure.json)
- [38 项原生验收矩阵](native-matrix.csv)
- [完整 Button 分类 CSV](asset-buttons.csv) / [作者工程 CSV](asset-projects.csv)
- [覆盖统计](coverage-summary.json) / [非目标结构与 ZIP 等价](asset-equivalence.json)
- [20 组云端检查](cloud-checks.json) / [既有 XFL 问题对照](xfl-audit-comparison.json)
- [R0 证据](r0-evidence.md) / [AS2 裁决](as2-review.md) / [生成链](generator-review.md)

| 身份 | 值 |
|---|---|
| 冻结 main | `45dab34440d34a7e6b3aebd7f4ba86cc2d1d35d1` |
| 云端最终候选 commit | `9379ef64c0e8a2d3c10d9802775c084b0312ed89` |
| 候选 tree（补丁还原必须相同） | `478b728062059a1537003ce79447f44eca397b2c` |
| 改动文件 | 166，其中生产资产源 70 |
| gzip 大小 | 2929161 bytes |
| gzip SHA-256 | `255c7128fb1947c7468c1bdb4a5b26a4a22be60a1b4b08a9766a2a80803ae920` |
| 解压 patch SHA-256 | `43155f0a63c3c783304c5646dedd40c3995ef4c3b54b8ba883ac15ae9d9f5ae6` |

候选 commit 是云端隔离源码树的身份，不是本材料分支 HEAD，也不声称可从远端直接 fetch 该 commit。用 patch 接手后，本地可作自己的候选提交；**tree 必须一致**。展示用报告链接已适配本目录，原版报告/全部日志/完整 JSON 普查在补丁内保留仓库布局。

## 接手命令（PowerShell）

将本目录的 `CFN-438-candidate.patch.gz` 和 `manifest.json` 下载到一个绝对路径目录，例如 `D:/CFN438-delivery`。下载二进制使用浏览器 Download raw 或 `Invoke-WebRequest -OutFile`；不要用旧 PowerShell 的文本重定向保存 gzip。

在已有完整仓库中创建隔离工作树；若同名分支或目录存在，先确认归属，再选新名字，不覆盖：

```powershell
git fetch origin main
git -c core.autocrlf=false -c core.eol=lf worktree add -b cfn438-native-candidate ../CFN438-candidate 45dab34440d34a7e6b3aebd7f4ba86cc2d1d35d1
Set-Location ../CFN438-candidate
$handoff = 'D:/CFN438-delivery'
$receipt = Get-Content -LiteralPath (Join-Path $handoff 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if ((Get-FileHash -LiteralPath (Join-Path $handoff 'CFN-438-candidate.patch.gz') -Algorithm SHA256).Hash.ToLowerInvariant() -cne $receipt.compressed_patch.sha256) { throw 'gzip SHA-256 mismatch' }
python -c "import gzip,pathlib,sys; p=pathlib.Path(sys.argv[1]); (p/'CFN-438-candidate.patch').write_bytes(gzip.decompress((p/'CFN-438-candidate.patch.gz').read_bytes()))" $handoff
if ((Get-FileHash -LiteralPath (Join-Path $handoff 'CFN-438-candidate.patch') -Algorithm SHA256).Hash.ToLowerInvariant() -cne $receipt.patch.sha256) { throw 'patch SHA-256 mismatch' }
git -c core.autocrlf=false -c core.eol=lf apply --index --check --binary (Join-Path $handoff 'CFN-438-candidate.patch')
if ($LASTEXITCODE -ne 0) { throw 'Patch preflight failed' }
git -c core.autocrlf=false -c core.eol=lf apply --index --binary (Join-Path $handoff 'CFN-438-candidate.patch')
if ($LASTEXITCODE -ne 0) { throw 'Patch application failed' }
$tree = (git write-tree).Trim()
if ($LASTEXITCODE -ne 0 -or $tree -cne $receipt.candidate_tree) { throw 'Candidate tree differs' }
git diff --cached --check
if ($LASTEXITCODE -ne 0) { throw 'Whitespace gate failed' }
git commit -m '接收 #438 云端候选，等待 CS6/FP20 原生验收'
python tools/legacy-mouse-retirement/run_cloud_checks.py
```

云端已在单独 index 中实际执行 `git apply --cached --check` 和应用，并确认最终 tree 一致、166 个改动 blob 均存在。云端使用部分克隆，只在生成 tree 时用 `--missing-ok` 避免下载未改资源；这不跳过任何改动对象，也不改变 tree。开发机完整仓库按上面的普通 `git write-tree` 即可。

接下来先读 `docs/reports/CFN-438/native-handoff.md`，执行默认 plan，再按实际目标串行 CS6 发布、协调三包发布与原生矩阵。不要对本材料分支直接 cherry-pick；那只会添加材料目录，不会应用生产候选。

## 本轮已完成

- 枚举 219 XFL、434 FLA；430 ZIP-FLA 可解析，4 OLE 非生产样例单列。严格 XML Button 计数 1179→1173；另有 E 类损坏导出的 1 个历史 Button 通过内存属性投影单列，未冒充解析成功。
- A6/B103/C626/D47/E397：6 个纯废弃实例与6层物理删除，103 个混合实例保留有效自击并退役旧职责，28 处嵌入脚本治理。
- 70 个资产源文件、40 个作者工程实际修改；4 个生产 AS2 源收敛。运行时扫描/监听新增0。
- 25 FLA 中 13988 条未改 ZIP local record 原字节保留；从冻结源回放70文件逐字节相同；碰撞、绘制、有效时间轴、导出和非目标结构等价。
- T600203文件、蛮蛮117文件确定性重建匹配，修正真实 donor 和复制入口；原生 fixture 源已交付。
- 20组云端门通过；73/73源行为、49/49嵌入行为、20/20资产、10/10guard、101/101资源过图、13/13门输入。冻结反例19和30项按预期失败。
- 15个XFL第九项归零，前八项既有问题没有新增；3个工程仍保留旧审计失败，未改写成通过。
- 5个闭包绑定AS2文件的 Windows autocrlf 字节身份验证通过。

## 必须保留的边界

1. **缺源 D：军阀火焰兵.swf** 在生产导入图中且含旧 Button，未找到编辑真源；没有当前关卡实例化证据。原 SWF 没改，不能算已退役，也不猜源覆盖。
2. B 类自击通过 `#change:兵种名` 可达，因此保留 native Button；不承诺它们鼠标穿透。真实 NPC/雇佣/战宠/门/箱体命中语义保留。
3. `全鼠标控制=false`、NativeMenuBridge 占位及主时间轴现存消费者继续保留，依据在报告中。现役拾取、资产事务、暂停和输入权威没有被重写。
4. **40资产SWF + asLoader协调三包 =43产物** 待开发机真实编译。fixture另算；main/things/things-new没有本单源改动，不默认重编。
5. compiled、candidate_built（SWF）、candidate_executed、e2e_verified、promoted、standard_entry_verified均未由云端签收；38项矩阵全部pending_native。没有合并main、发布正式运行库或关闭issue。
