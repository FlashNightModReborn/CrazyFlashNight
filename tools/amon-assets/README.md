# 魔神阿蒙素材库

**文档角色**：阿蒙两阶段私有素材库的确定性构建入口。源单位只读，产物是新 XFL 与两个新 linkage。

## 输入与产物

| 项 | 值 |
| --- | --- |
| 一阶段源 | `flashswf/arts/new/Codex专用素材/LIBRARY` 的 `Codex/γECHO克隆兽/完全体/敌人-完全体克隆兽` 闭包（76 符号） |
| 二阶段源 | `flashswf/arts/things4/LIBRARY` 的 `敌人-硬化僵尸` 闭包（199 符号） |
| 产物 XFL | `flashswf/arts/new/魔神阿蒙/`（275 符号，含 DOMDocument/LIBRARY/PublishSettings） |
| 发布 SWF | `flashswf/arts/new/魔神阿蒙.swf`（CS6 发布，当前未编译） |
| 一阶段 linkage | `敌人-阿蒙-一阶段`（符号 `阿蒙/敌人-阿蒙-一阶段`） |
| 二阶段 linkage | `敌人-阿蒙-二阶段`（符号 `阿蒙/敌人-阿蒙-二阶段`） |

复制时所有符号改名到 `阿蒙/一阶段/…`、`阿蒙/二阶段/…` 私有命名空间，`libraryItemName` 同步改写，内部 linkage 全部移除；原单位不被修改。

## 构建

```powershell
chcp.com 65001 | Out-Null
python -X utf8 -B tools/amon-assets/build.py
python -X utf8 -B tools/amon-assets/build.py --check
python scripts/tools/xfl/audit.py flashswf/arts/new/魔神阿蒙
```

构建脚本同时执行首轮美术处理：

- 一阶段/二阶段头部各追加 `阿蒙角` 层（位于头部图层之后，头会盖住角根），角为原生矢量。
- 调色：一阶段皮肤 `#844A49 → #5A1826`、鬃毛 `#F2F2F2/#B2B2B2 → #FFB32B/#E8480C`；二阶段 `#A46C5B → #5A1826`、`#643E33 → #3A0F18`、红色发光转橙红；一阶段眼部白/红转黄/橙。

`--check` 只读核对：符号名/itemID/引用闭包/两个 linkage/Includes；不证明 CS6 可发布。

## 边界

- 当前只是素材真源：没有 units.json 条目、没有 asset_source_map 注册、没有关卡接线、没有数值脚本。
- 两阶段顶层仍保留各源单位的脚本作为占位；接线前必须替换成阿蒙自己的初始化与阶段控制。
- 头部统一目前只做到共用角形与配色，头型/鬃毛的进一步重绘待下一轮。
