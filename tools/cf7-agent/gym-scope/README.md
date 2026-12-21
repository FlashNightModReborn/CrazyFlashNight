# 健身房战术目镜回归

在本地隔离候选运行 [#531 长帧复测](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/531)，并为 [#532 贴身射击](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/532) 提供同靶的距离对照。通过现有 cf7_harness 打开地图、进入健身房、步行、开镜、连射和换枪。无需系统键鼠注入，不改变正式运行时、输入焦点策略或游戏结算。

## 准备和启动

在 Windows 工程根目录使用 PowerShell、Node 20+ 和 Python 3.10+。退出其他游戏实例。准备一个可正常进入房间的 `cf7_agent_*` 测试种子，保留默认武器键 4 和 3，第三快捷技能格为空，尚未学习战术目镜，有两个空技能位和一个背包空格。确保已编译要验证的三个加载包和相关素材。开发候选只按当前目录的 active 指针选择，换版本或代码后先重新准备。

```powershell
.\automation\dev.ps1 -BuildOnly
$seed = Read-Host '输入已有 cf7_agent_ 测试种子名，不带扩展名'
.\tools\cf7-agent\gym-scope\Run-Gym.ps1 -SeedSlot $seed -Variant pierce -Profile full
.\tools\cf7-agent\gym-scope\Run-Gym.ps1 -SeedSlot $seed -Variant normal -Profile contact
```

| 选项 | 覆盖 |
|---|---|
| `pierce`（默认） / `normal` | 磁稳贯穿弹 M134 / 原装 M134，两者都配双手 Glock 18 |
| `full`（默认） | 不开镜、开镜连射跨自然到期、持续主攻时切双枪、到期后再切双枪 |
| `short` | 仅跑前两段，适合快速验证 |
| `contact` | 一次主动目镜内先在约 280 个世界单位处建立正伤害基线，收火走到约 76 个单位处再开火。读取两个阶段实际坐标、枪姿原因、扣弹变化和沙袋伤害。只覆盖从左向右、近同 Z 的一个切片 |

种子只用于创建随机隔离槽。夹具在克隆内准备装备、弹药和技能。脚本校验候选路径、Core、构建身份、载荷闭包及游戏输入指纹，按槽位检查游戏快照。收尾要核对退出、影子存档、其他槽保护和克隆所有权。若中断，先检查当前会话和本次目录，不要覆盖玩家存档或盲目删除槽位。不要同时启动两个实例。需要在外部目录复跑时，可显式指定 `-GameRoot`。

## 如何判断

- 查看命令打印的 `gym-session` 编号。结果位于 `tmp/workbench-live-e2e/cfn531/session-<编号>/`。操作记录为 `summary.json`，帧率和伤害对照为 `measurements/journey.json`。旁边有窗口、宿主和渲染事件 CSV。只读进程采样写入本次目录的 `process.csv`。请勿提交运行目录、存档或完整原始日志。
- `passed` 表示动作和收尾满足所选流程的条件。普通阶段要求看到沙袋新增正伤害。贴身探索允许 `near.contact` 为 `NO_POSITIVE_DAMAGE`，必须保留这个反例。零伤害不等同于弹体从未接触，正伤害也不能证明正向出弹。核对 `events` 的实际站位与状态。#532 还需单独验证枪轴、遮挡、首触、穿刺续段与画面。
- 沙袋会回血，且可能不出现在普通单位列表。每段起止在计时区间外读取同场景的伤害账本，只累计序号晚于本段基准且目标为沙袋的正伤害记录。读数最多四页，遇到跨代、漏页、重复、溢出或翻页期间账本变化会失败。伤害段数不等于发射弹数或命中率，切枪段含两种武器的结果。
- 性能单独看 `windowsAvailable`、`overall` 和每个阶段的 `perf`。只纳入完整落在对应时间范围的渲染窗口。平均 FPS 按总帧数除以累计时长，`lowest` 是最低窗口均值，`long` 是超过 100 ms 的帧数，`maxMs` 是最长间隔。核对 `ready`、`quality`、`resize`、`presentationAdvanced` 和 `cpuSamples`。进程 CPU 按一个逻辑核折算。日志轮转或采样缺失时保留未知。专用入口运行不代替玩家在前景使用物理键鼠的复测。
- `measurements/summary.json` 的 `signals` 用宿主每秒记录筛查持续低帧。要求同一场景与连接、前景、未暂停、画面就绪，连续至少三个约一秒的区间收到的帧速率均低于 13。它仅是筛查条件。

## 不启动游戏的检查

```powershell
node --test tools/cf7-agent/tests/gym-scope.test.js
python -B tools/cf7-agent/gym-scope/test_metrics.py
```
