# 深入禁区动作音效

游戏从 `sounds/export/特效/dz_*.wav` 载入 35 个动作音效和 4 个敌方枪声短版，共约 1.45 MiB。沿用 `_root.播放音效`、音效开关、音量和原生播放队列。战斗脚本不另开播放器，不依赖计时器或常驻循环。

## 素材与重建

`masters/` 存放四条 8 秒、24 kHz、16 位单声道 PCM 工作母带。2026-12-17 用 Google Flow 生成不含人物、对白或音乐的机械场景，分别截取摩托引擎与制动、飞行掠过、持续切割、液压机与撞击的音轨，文件名为 `moto`、`fly`、`beam`、`press`。只使用声音。动效画面仍由本项目的矢量资产与脚本提供。母带保留在工具目录，原视频无须进包。

[build.py](build.py) 对片段裁切、重采样、叠加包络与固定种子噪声，混入现有武器库的 Laser_Fire_01、G1 炮命中、量子爆弹、高压爆炸和导弹飞行 2。[bank.json](bank.json) 记录 13 个源文件和全部导出物的 SHA-256 及帧数。只凭仓库里的音频即可重建。每段首尾归零，按最响的 80 毫秒窗口调平。

另有四条枪声母带来自本仓库的 `sounds/export/武器`。原文件虽以 `.wav` 结尾，内容是 MP3。为稳定复现，用 FFmpeg 解码到 24 kHz 单声道浮点，按下表截取，乘 0.5 后转成 16 位 PCM 保留在 `masters/`。重建时应用 5750 Hz 低通，分别整理收尾和音量。

| 短版 | 项目原声 | 截取范围 |
| --- | --- | --- |
| vulcan | m134_6连发_2.wav | 36–340 毫秒 |
| rifle | re_Rifle_g36.wav | 35–390 毫秒 |
| smg | re_SMG_P90.wav | 90–390 毫秒 |
| tube | re_GL_M3rocket.wav | 35–810 毫秒 |

在仓库根运行。声音重建使用 Python 3 和 NumPy，两个载具的 XFL 装配另需 lxml。

```powershell
python -B tools/t7t-spider/audio/build.py
python -B tools/moto-terminator/build.py
python -B tools/t7t-spider/build.py
node tools/t7t-spider/audio/test-vehicles.cjs
node tools/t7t-spider/test-hk-stage.cjs
node tools/t7t-spider/test-hk-tank.cjs
node tools/deep-zone-sector24/test-lift.cjs
python -B tools/t7t-spider/check-encounter.py
```

有意调整声音配方后给第一条命令加 `--write`，复听再跑默认检查。只改声音内容且 ID 不变时，新进程会重载。改载具动作表、事件帧或公用 AS 后，先给对应 XFL 装配命令加 `--write`，再按 [CS6 编译说明](../../../scripts/FlashCS6自动化编译.md) 发布对应素材库。改地图火力或货梯脚本时分别发布「禁区清洗」或「禁区升降梯」。改电台交互脚本时成套发布 asLoader。最后一条检查从实际 SWF 回读声音 ID，核对脚本、清单和导出文件。

## 触发规则

- 无人机首图只掠过。快扫每两发用一段双脉冲，十发共五组，重弹逐发播放。锁定、发射、接地分开计时。第三图 HK 仅有一次履带声，第五图不装载载具。
- 第二至第四图用 `publishStageEvent` 通知 [地图实例](../../../flashswf/movies/禁区清洗/Encounter.as) 登记敌方 T600。元件晚于波次加载时补查一次。只在单位的 `processShot` 中替换上述四种枪声，双持两侧各自生效。武器库、装备数据、弹量、伤害、射击间隔不变。主角、友军、战宠和其他关卡保留原声。清场后停止登记增援，原有单位保留同一混音至卸载，避免最后一梭突然变响。
- HK 双炮有两次独立发射和扩散。首炮和光束起炮前 10 个有效帧补一声短预告，覆盖低帧率下长充能声已经结束的空隙。光束第 9 帧起每 12 帧交替续播两段 0.8 秒的切割声。暂停或退场时不再续播，短尾自然结束。过载时按实际追击和命中触发导弹与落点。闸门在进入时落闸、锁死，终战结束后蓄能、开火、破门各一次。
- 第五图电台只在撤离交互成功时响。第六图电梯按第一批乘员实际交接时刻计算回升和停靠。乘员就绪才播放解锁声。T700 和僵尸沿用原有的时间轴及武器音效。
- 两套载具共用 [VehicleSound.as](../VehicleSound.as)，仅在实际战场触发可见动作声。离屏发射、屏内落弹时按落点判定。按世界、声音和逻辑帧去重，避免多辆同时入场或多弹同帧叠响。
- [vehicle_fx.py](../vehicle_fx.py) 读取原稿 `combat-events.json` 的声音事件。摩托 8 个，蜘蛛 22 个，其中 2 个在未装配的「空手跑」。六次锯齿接触用一段连续钻切声。行走反放时声音跟随实际画面帧。枪口、破盾、解体等由实际动作触发。只登记有声音的帧。
