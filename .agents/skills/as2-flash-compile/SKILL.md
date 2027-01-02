---
name: as2-flash-compile
description: 核验 CrazyFlashNight 的 AS2 BOM、选择 Flash CS6 编译目标、成套发布 asLoader 并恢复异常编译现场。用于 .as 或 XFL 改动需要编译验证时；纯文档、数据修改不触发。
---

# AS2 编译与恢复

从仓库根执行。先按 diff 确定编译归属；完整参数和异常处理只查 [CS6 编译说明](../../../scripts/FlashCS6自动化编译.md) 的命中节。

## 1. 写后检查 BOM

对每个改动的 `.as`（含类和 `#include` 帧脚本）执行这一行，末尾替换为实际路径：

```sh
node -e "const f=require('fs'),p=process.argv[1],b=f.readFileSync(p);if(b.subarray(0,3).toString('hex')!=='efbbbf'||b.subarray(3,6).toString('hex')==='efbbbf')throw Error('Missing or repeated BOM: '+p)" scripts/TestLoader.as
```

首部须恰好一份 `EF BB BF`；不要用编译器零错误代替字节检查。双写成因与正文误解码另见 [编码规则](../../../agentsDoc/as2-anti-hallucination.md#0-文件编码utf-8-with-bom最高优先级)。编译闭包 BOM 门仍由现役发布脚本执行，不据此假定它已检查重复 BOM。

## 2. 选择目标

真实编译在已配置 CS6 的 Windows 节点进行，先确认无冲突编译和未恢复 marker。PowerShell 先 `chcp.com 65001`；非交互调用加 `-InputFormat None`。仓库与机器级锁支持有界排队（`-LockWaitSeconds`，默认 `300` 秒，可用 `CF7_FLASH_LOCK_WAIT_SECONDS` 覆写），并在空闲且旧工作树无未决标记时自动跨工作树同步 `flash_project_path.cfg`。

- 逻辑注入、跨图引导或转场：执行成套入口，产物为 `scripts/asLoader.swf`、`scripts/asLoaderLogic.swf`、`scripts/asLoaderShared.swf`。若同轮还需跑 focused `TestLoader`，**先跑 `TestLoader`，再跑 `publish-asloader-modules.ps1`**（Overlay 隔离工作区会令主仓 `.aso` 失效，反向执行会拖慢首次全量 TestLoader 链接）。

```powershell
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/publish-asloader-modules.ps1 -TimeoutSeconds 900
```

需强制三包重编时加 `-ForceFull`；普通迭代保留脚本的增量判断。`compile_test.ps1 -Target publish` 是现役三包兼容入口。Python 解释器由共享 `Resolve-Cf7Python` 自动探测（含非登录子 shell 常见安装路径与注册表 `Path`），不必手工修改 `PATH`。

- 测试：优先使用命中业务的 `scripts/run-*-tests.ps1`，由它安装 tracked suite 并恢复 scratch；`run-focused-testloader.ps1` 对重型 `TestLoader.xfl` 强制应用 `1200s` 超时下限（`CF7_TESTLOADER_MIN_TIMEOUT_SECONDS` 可覆写，`0` 关闭）。已准备好明确 suite 的 TestLoader 才直接运行：

```powershell
powershell -NoProfile -InputFormat None -ExecutionPolicy Bypass -File scripts/compile_test.ps1 -Target test -TimeoutSeconds 1200
```

- 主工程用 `compile_test.ps1 -Target main`。独立资源可传精确 FLA/XFL 或唯一直属 XFL 的工程目录，加 `-PublishOnly -VerifySwf <实际SWF路径>`。从发布设置核对产物。冷启动探针（`120s / 12` 次）在空编辑器就绪时即登记 `cold.owner` 并挂接宿主守卫，首轮编译异常时仍可自动识别并轮换干净自动化宿主；自动化冷启且全为干净自动化文档的宿主会自动清旧播放器并按 VA 水位安全轮换，也支持 `-QuitOwnedTestHost` / `-QuitFlashAfterPublish`；若目标或编辑器由人工打开/含未保存文档，工具链 fail-closed，由编辑器使用者先保存关闭。

核对本轮 Compiler `0/0` 与目标产物/脚本复用证据；TestLoader 另须唯一新鲜 suite 行为、零失败与 runner 规定的重试判据。publish 无 trace 属正常。长编译每 60 秒打印 VA/CPU/Responding 心跳，超时回执亦附带峰值 VA 与响应状态。

## 3. 异常时恢复原现场

1. 保留 `compile_state_uncertain.marker`、`testloader_scratch_inflight.marker`、cfg 和本轮诊断；先确认 Flash、计划任务及旧播放器已静止，核对迟到产物。
2. 若存在 scratch marker，按其中 `backup_path/original_sha256/had_runner` 恢复并逐字节验证原 `TestLoader.as`；沿用编译说明的复核与 exact-match 清理，不直接删锁、marker 或备份。
3. 若三包发布留下 `tmp/asloader-artifact-set/pending.json`，满足上述恢复前提后运行 `python -B tools/asloader_artifact_set.py recover --root .`，再回到成套发布入口；第三方字节冲突保留现场。

Linux 上只报告完成的源码/静态检查；CS6 编译和真实 Flash 行为待目标节点验证。
