# 终结者专属动画-R02（工业重机械定型源稿）

- **关联工单**：#443（母 Epic #24；关联 #418）
- **接入契约真源**：`docs/终结者专属动画-R02-资产清单与接入契约-2026-12-12.md`
- **规模**：36 个主 XFL 元件（合计 1406 帧 @ 30fps）+ 12 个拆段预览 XFL，独立直读 QA 与 3/4 左右腿层序校验全部 0 告警通过。
- **证据状态**：`offline_xfl_preview_verified`（尚未合入 `flashswf/arts/things1`、尚未经 Flash CS6 编译与游戏实机验证）。

## 目录结构
- `xfl/{终结者动作,终结者兵器,终结者手枪,终结者战技,终结者半截}/`：可直接合入 `things1/LIBRARY/` 的标准 Flash CS6 XFL 元件。
- `xfl_segments/`：多段招式拆段独立 XFL（便于逐招验收与微调）。
- `workbench/`：0.00px 校准运动学骨架编译器 `xfl_rig.py` 与直读渲染体检器 `xfl_render.py`。
- `sources/`：全部 8 路可复现运动学 Python 源码 `build_anims.py`。
- `master_audit.json`：全量 48 元件帧数、标签、打击框、落地高度与层序体检清单。
