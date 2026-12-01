---
paths:
  - "scripts/**/*.as"
---

- 每个 `.as` 写后核对首字节 `EF BB BF`，类文件和 `#include` 帧脚本适用同一检查。
- AVM1 的 `<=` / `>=` 可能由严格比较后取反；比较前按业务域处理 `undefined` / NaN，不机械替换运算符。
- 消费序号缺失的默认值由该序号合同决定，不把 `|| 0` 泛化到所有数值字段。
- 若帧跳转会卸载当前 MovieClip，先完成依赖其存活的工作；不要依赖 `gotoAndPlay` / `gotoAndStop` 后续语句。
- 跨卸载异步回调捕获独立身份或 generation，不以同路径 MovieClip 引用证明同一实例。
- 受暂停和帧率管辖的逻辑用 `_root.帧计时器`；墙钟仅限帧外协议边界并配对清理。
- 编译与 marker 恢复按需使用 [AS2 编译技能](../../.agents/skills/as2-flash-compile/SKILL.md)，语义疑点查 [反幻觉约束](../../agentsDoc/as2-anti-hallucination.md)。
