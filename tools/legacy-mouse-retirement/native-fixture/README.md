# #438 原生 Button 最小反证

本夹具只回答：**四状态原生 Button 在视觉透明时，是否阻止后面的 MovieClip 收到原生 `onPress`；从时间轴移除 Button 后，回调是否恢复。**
它不加载游戏、存档、Host 或生产拾取类。`syntheticCredit` 是内存计数器，不能当作 #373/#381 的库存、货币或未知写结果验证。

## 云端可复跑

```sh
python tools/legacy-mouse-retirement/native-fixture/build_fixture.py --check
```

该检查核对生成文件逐字节一致、合法 XML、真正 `symbolType="button"`、Up/Over/Down/Hit 四帧、透明形状、2 个 Button/4 个 Drop 的结构与图层顺序、AS2 BOM 和字符串换行。**不执行 Flash，不能证明原生命中。**

`build_fixture.py` 是 XML/发布配置的唯一生成源，`movie/Probe.as` 是行为源。修改生成器后不带 `--check` 重新生成。没有运行 SWF 被纳入候选。

## 开发机编译与执行

从本候选工作树根目录调用现役编译事务：

```powershell
chcp.com 65001 | Out-Null
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/compile_test.ps1 -Target 'tools/legacy-mouse-retirement/native-fixture/movie/NativeButtonOracle.xfl' -PublishOnly -VerifySwf 'tools/legacy-mouse-retirement/native-fixture/NativeButtonOracle.swf' -TimeoutSeconds 180
```

XFL 工程在 `movie/`，SWF 发布到工程目录**上一级**。必须取得本轮新鲜 Compiler `0/0`、精确目标及更新后的 SWF SHA-256。之后用实际 FP20/projector 打开该 SWF；记录播放器身份、候选提交、SWF 路径/哈希、输入来源（人工或 SendInput）、缩放/DPI和截图。publish-only 不会自动运行播放器，也不会产生行为 trace。

支持的 Flash 编译入口仍是 `scripts/compile_test.ps1`；不直接运行内部 JSFL，不更改现有 TestLoader scratch。已有编译锁/未知状态按现役恢复合同处理。

## 原生操作与预期

画布为 1024×576、30 fps，`noScale`。四个金色 Drop 的中心为 `(140,280)`、`(380,280)`、`(620,280)`、`(860,280)`。透明 Cover 是 60×156，覆盖 Drop 的中心；本夹具构造确定的重叠，不把这组坐标冒充 Pig 的运行时位置。

| 用例 | 时间轴结构 | 中心单击后预期 |
|---|---|---|
| A | Drop，上方无 Button | Drop `onPress=1`，domain=1，syntheticCredit=1 |
| B | Drop，上方历史无业务 Button | Cover=1，Drop `onPress=0`，domain=0，credit=0 |
| C | 与 B 对应的退役候选：时间轴没有 Cover 实例 | 与 A 相同 |
| D | Drop，上方有效业务 Button | Cover=1，business=1，Drop `onPress=0`，domain=0，credit=0 |

按以下顺序执行，保留每一步观察：

1. 启动后记录 `CF438 ready` 与 reset epoch。分别单击 A/B/C/D 的中心，核对上表。
2. 再单击 A/C：原生回调和领域调用可再次发生，但 `syntheticCredit` 仍为 1，日志有 `duplicate-rejected`。这里只验证夹具的观察点，不代签生产的一次领取机制。
3. 按 `R` 复位。用 `1`～`4` 选择用例，再各按一次 `E`；四例均应进入合成领域并记一次 credit。B/D 的鼠标 Cover 不阻断本夹具的键盘入口。
4. 按 `R`，移动到 B/D 的透明覆盖边界内外，核对事件来自实际点击的对象；点击 Drop 中心与只点击覆盖框是不同刺激。
5. 重新打开同一 SWF，再跑一次 A/B/C/D。此步骤只核对夹具初始构造稳定，不代签游戏中的装扮刷新/换图/同名重建。

画面同时展示三层计数：`native-drop-onPress` → `domain-entry` → `synthetic-credit`，Cover 与真实业务模拟计数另列。日志带运行标识和 reset epoch；不要从不同运行或复位轮次拼出通过。

## 限制

- B/C 是结构对照，没有通过 `enabled=false`、删回调、透明化、`swapDepths` 或运行时遍历修复命中。
- D 的业务按钮刻意保持原生优先级；不能把后方 Drop 同次领取当作成功。
- 仅夹具使用 `Key.addListener` 驱动 `E/R/1..4`，并配对移除；生产输入管线不增加任何监听。
- 云端没有 CS6/FP20，当前状态为**源码/结构检查通过；compiled、candidate_executed、e2e_verified 均未取得**。
- 真实 Pig、混合自击按钮、NPC/雇佣/宠物/门/箱体、暂停与持久资产验收见 [本地交接矩阵](../../../docs/reports/CFN-438/native-matrix.csv)。
