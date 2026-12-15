# AS2 反幻觉约束

## Quick Sheet（速查）

- **.as 产物**：新建或修改后检查首部恰好一份 UTF-8 BOM：前 3 字节为 `EF BB BF`，随后不得再有一份 BOM；class 与 FLA `#include` 帧脚本同样适用，后者丢 BOM 可静默产出空 DoAction。
- **禁止 `package`**：AS2 无此关键字，类名需全路径 `class org.flashNight...ClassName {}`
- **帧脚本 import**：必须通配符 `import org.flashNight.xxx.*`，禁止具体类导入
- **类型**：无 `int`/`uint`（用 `Number`）、无 `Vector.<T>`（用 `Array`）、无 `const`（用 `var`/`static var`）
- **事件**：无 `addEventListener`，用回调赋值 `mc.onPress = handler`
- **显示对象**：无 AS3 `Sprite` / `DisplayObject`；核心是 `MovieClip`，原生顶层静态 `Stage` 可读舞台尺寸。
- **语言事实**：无原生 `JSON.parse`（用 `LiteJSON`）、`Promise`、模板字符串或解构；Flash 8 已有全局 `setTimeout` / `clearTimeout`。
- **计时策略**：战斗、技能、Buff、AI 等游戏逻辑用 `_root.帧计时器`；墙钟定时仅用于启动握手等帧外协议边界，并配对清理。
- **保留字陷阱**：`eq/ne/lt/gt/le/ge/and/or/not/add/on/native` 等保留字不可作参数名；对象属性用 `obj["native"]`。AS2 对象字面量不用带引号的键名，保留字属性在创建对象后用方括号赋值。
- **字典对象**：仅限封闭内部字典可 `obj.__proto__ = null`；凡会泄露到模块边界的数据/配置对象保持普通 `Object`
- **proto-null 判空**：对断原型对象禁用 `== null` / `!= null` / `== undefined` / `!= undefined`
- **NUL 被吞**：`String.fromCharCode(0)` 在字符串拼接中被 AVM1 吞掉（`"A\x00"+x` 退化为 `"A"+x`)——哈希/HMAC 的 0x00 分隔符必须以 code unit 直喂（2026-09-04 KAT 实锤，K 店行指纹 FNV lane 因此全域偏移）
- **`try...catch`**：热路径禁用，测试中允许。持久写、预览恢复与持久确认后的通知边界允许隔离异常；不得降级已确认事实或解除未知写锁。
- **`#include` 路径**：基准是 `.fla` 类路径（`scripts/`），引用宏统一用 `#include "../macros/XXX.as"`

---

## 0. 文件编码：UTF-8 with BOM（最高优先级）

`.as` 文件必须使用 **UTF-8 with BOM** 编码。BOM 头丢失的三种后果（按可见性排序）：

1. class 文件 BOM 丢失：编译报错或中文乱码（**明显**，IDE 会报）
2. **被 FLA 帧脚本 `#include` 的 `.as` 丢 BOM**：编译器**静默跳过**其全部内容，生成 SWF 的对应 DoAction 为 0 字节，**compiler_errors 仍报 `0 个错误`**，smoke 链路无法捕获。诊断步骤见 [`scripts/FlashCS6自动化编译.md`](../scripts/FlashCS6自动化编译.md) §8 "marker 已生成但 flashlog.txt 为空"
3. 中文字符串 BOM 缺失 + 多字节序列被工具截断：运行时显示 fffd

### Agent 操作 .as 文件的安全流程

1. 新建、复制或整文件重写均可；落盘后验证文件首部恰好一份 BOM：前 3 字节严格为 `EF BB BF`，紧随的 3 字节不得再次为 `EF BB BF`。不以编辑器或 `file` 显示的编码名称代替字节检查。
2. Windows PowerShell 5.1 的 `-Encoding UTF8` 写 UTF-8 BOM；PowerShell 7+（`pwsh`）默认 `utf8NoBOM`。跨版本脚本可显式使用 `[System.Text.UTF8Encoding]::new($true)`；整文件重写后仍须核对字节头。
3. 原始字节经 `UTF8.GetString` 解码时，开头 BOM 会成为字符串首个 `U+FEFF`；若随后手工拼接 `GetPreamble()`，先只移除该首字符，再编码正文，避免写成 `EF BB BF EF BB BF`。也可使用会消费 BOM 的文本读取器；不要无条件再前置 BOM 或批量删正文字符。
4. `TestLoader.as` 等被 FLA `#include` 的帧脚本也必须验头；Compiler `0 errors` 不能证明这些脚本已进入 DoAction，测试还要有本轮 suite 行为证据。

单文件首部检查（替换参数为本次文件）：

```sh
node -e "const b=require('fs').readFileSync(process.argv[1]);if(b.subarray(0,3).toString('hex')!=='efbbbf'||b.subarray(3,6).toString('hex')==='efbbbf')process.exit(1)" scripts/TestLoader.as
```

该检查只判定缺失或紧邻双 BOM。把 BOM 按错误编码读成 `ï»¿` 再写回会产生不同的正文污染，例如 `C3 AF C2 BB C2 BF`；需对照原始字节和 diff 排查，不能把首部检查通过当作全文编码正确。

### 定时器的语言能力与项目策略

Flash 8 全局 `setTimeout` / `clearTimeout` 是语言运行时能力。现役 `neur/Server/BootstrapHandshake.as` 用它们设置和清理启动握手超时。
战斗、技能、Buff、AI 等受帧率与暂停管辖的逻辑使用 `_root.帧计时器`，沿对应游戏时钟推进；不要把墙钟与暂停中的玩法时间混用。
仅帧外协议边界可用墙钟，完成、取消和卸载路径须释放同一计时器；闭包存活还需遵守下文帧卸载约束。

---

## 1. AS2 vs AS3 关键差异

### 类声明与包系统
- AS2 无 `package` 关键字，类的包路径由文件系统目录结构决定
- AS2 类声明：`class org.flashNight.arki.bullet.Factory.BulletFactory { }`
- AS3 幻觉：~~`package org.flashNight.arki.bullet.Factory { class BulletFactory {} }`~~
- AS2 导入：`import org.flashNight.arki.bullet.Factory.BulletFactory;`
- AS2 支持通配符导入：`import org.flashNight.arki.bullet.Factory.*;`
- **通配符 import 已覆盖某包时，禁止再对该包的类加显式 import**：`import pkg.*` 已解析包内所有类（含**会话期新建的同包类**——2026-06-24 实测经 wildcard 即解析，未触发 stale-index）；若再叠加 `import pkg.SomeClass`，编译报 **"叶名称已解析为导入的类"**（重复导入）。显式具体 import 仅用于**无 wildcard 覆盖**该包的 class 文件（同包短名仍以真实编译解析为准；新增静态服务未解析时使用 FQN，或在无 wildcard 覆盖的 class 文件中显式 import）。
- **非 class 的 .as 文件（帧脚本等）必须使用通配符导入**：这些文件通过 `#include` 拼接为巨型上下文，明确导入具体 class 可能与其他一起 `#include` 的 .as 文件产生导入冲突，只能使用 `.*` 通配符形式
- **新增同包静态服务的短名须真实编译**：2026-10-21 Issue 152 中，`NpcShopAccessService.canAccess` 的同包短名在 CS6 报“没有名为 NpcShopAccessService 的方法”；无 item wildcard 的 class 文件补显式 import 后重新编译 `0/0`。不要仅凭目录同包认定裸类名已解析，也不要向已有 wildcard 的上下文重复加具体 import。
- **把类本身赋给 `Object` 时显式解析名称**：测试中 `var api:Object = BulletQueueProcessor` 这类裸类值引用，CS6 不一定按同包规则解析。使用完整限定名，或在没有对应 wildcard 的 class 文件中明确 import；不要把类型注解 / `new` 的解析规则外推到裸类值。

### 类型系统
- AS2 类型注解使用冒号后置：`var x:Number = 0;`
- AS2 无 `int`/`uint` 类型，只有 `Number`
- AS2 无 `Vector.<T>` 泛型，只有 `Array`
- AS2 函数返回类型：`function foo():String { }` 或 `function foo():Void { }`
- **AS2 类型系统只做编译期检查，不做运行时约束**。运行时可以给任何变量赋任何类型的值
  - 工程契约：除非有明确理由，**必须按强类型编写**，将错误提前到编译期
  - 测试场景：使用 mock 对象时可能因类型不匹配导致编译不过，此时可用无类型（省略类型注解）绕过编译

### 事件系统
- AS2 **不存在** `addEventListener` / `removeEventListener`
- AS2 事件处理使用回调赋值：`mc.onPress = function() { }`
- AS2 事件处理使用 `on()` / `onClipEvent()` 块（帧脚本中）
- 本项目自定义事件系统位于：`org.flashNight.neur/`（参阅 game-systems.md）

### 显示对象
- AS2 无 AS3 的 `Sprite`、`DisplayObject` 类；原生顶层静态 `Stage` 存在，不是可实例化的显示对象。
- `Stage.width` / `Stage.height` 的现役用例见 `arki/camera/HorizontalScroller.as`；不要把 AS3 `flash.display.Stage` 的类型模型套到这里。
- AS2 核心显示对象是 `MovieClip`
- 创建子 MC：`parentMC.createEmptyMovieClip("name", depth)`
- 附加库元件：`parentMC.attachMovie("linkageId", "name", depth)`
- WorldY 只管理 gameworld 直接子级的 Y 排序。固定层与创建地址由每个世界的 WorldDepthSpace 预约，子容器内部各有局部深度。静态资产在开始帧声明策略，兼容 hook 只服务仍调用已审计 Y 参数的移动对象。参见 [世界深度合同](../scripts/类定义/org/flashNight/gesh/depth/DepthManager.md)。
- **MovieClip 引用不能作为跨卸载的实例身份**：AVM1 在旧剪辑被删除、同路径新建之后，会让旧引用重新指向新剪辑，`oldWorld === newWorld` 仍可为 true。转场、异步回调和缓存恢复应在剪辑存活时捕获独立普通对象身份或不可复用的 generation；不得在消费迟到回调时重新读取剪辑属性补身份。2026-09-11 任务返回 U3 的真实 CS6 MovieClip 回归已复现；普通 Object mock 不能证明此边界。对应契约见 [关卡结果 ADR §0E](../docs/关卡结果与基地结算-CSharp-Web-ADR-2026-08-27.md#0e-2026-09-11-明确任务选择单次返回与到达确认隔离候选)。
- **`gotoAndStop`/`gotoAndPlay` 可能触发当前时间轴对象卸载**，不要依赖跳帧后原 MovieClip 的执行上下文继续存活。
  - 卸载与事件派发不等于调用返回时已经完成。[FP20 时序记录](as2-load-timing.md#264-综合判定)中的 T19–T21 显示 placed object 的销毁可延后到 phase gate；不要仅凭方法返回或 `_parent` 仍存在判定销毁状态。
  - 本项目解决方案：`__stateTransitionJob` 作业机制，帧跳转后统一调度（参见 `scripts/引擎/引擎_fs_路由基础.as`）
  - **编码规则**：帧跳转后不要写依赖当前 MC 存活的逻辑

---

## 2. AS2 vs JavaScript 易混淆点

### 空值访问与判空
- AS2 `undefined.prop` 返回 `undefined` 不崩溃。普通对象的纯字段读取可直接用 `a.b.c.d`，不要仅为防崩溃逐级判空。
- 末端正向条件已拒绝缺失值时可去掉重复祖先检查，例如 `meta.segmentKind == "fork"` 或 `typeof view.refresh == "function"`。
- 不能机械删除存在性门：`obj != null && obj.disabled !== true`、双缺失值相等、NaN 比较、proto-null 字典，以及身份/权限/epoch、一次性动作、带副作用调用须逐点保留语义；函数调用仍须保持 receiver。性能与回归边界见 [判空分类](as2-performance.md#null-guards)。

### 作用域与 this
- AS2 `var` 有函数作用域（类似 JS），无 `let`/`const`
- AS2 方法中 `this` 指向调用者，但回调中 `this` 容易丢失
- 绑定 `this` 的方式：`org.flashNight.neur.Event.Delegate` 可用，但实践中闭包更常用（`var self = this;`）
- 将 `_root` 定义的函数赋给单位后，调用者虽是该单位，裸标识符仍可能取定义作用域。单位字段明确使用 `this.等级`、`this.方向`、`this.状态`、`this.myxscale`；不要靠根对象恰好具有同值掩盖错误。共享初始化与方向切换应以根对象和多个单位持有不同值的真实AVM1用例验证。
- `MovieClipLoader.loadClip` 完成后，加载前设置的外部 `setMask` 绑定可能已被清除；在 `onLoadInit` 核对目标与遮罩归属后重绑。像素验证同时检查颜色/纹理与窗口外透明，只有alpha非零会把遮罩自身的纯黑填充误判为正常背景。

### 帧脚本闭包陷阱（asLoader 架构）
- boot 包帧脚本通过 `#include` 注入临时 as链接影片剪辑；handoff 后该 MovieClip 被 `removeMovieClip()` 移除，不能把 resident 包的常驻性套给它
- **移除后帧脚本的 activation object 被回收**，闭包捕获的所有局部变量变为 `undefined`
- **禁止**：在帧脚本中创建需要持久存在的闭包（`addProperty` / `setTimeout` / `EventBus` 回调）并捕获局部变量
- **正确做法**：将需要持久闭包的逻辑放在 class 方法中（class 方法的 activation object 独立于 MovieClip 生命周期），帧脚本只做同步初始化调用
- 示例：`ws.setupLegacyBridge()` 在 class 方法内用 `var self = this` 创建 `addProperty` 闭包，而非在帧脚本中用局部变量 `ws` 创建
- 现役 asLoader 按 `tools/asloader-modules.json` 分为 resident `scripts/asLoader.swf`、shared `scripts/asLoaderShared.swf` 与 boot `scripts/asLoaderLogic.swf`。
  三包由 `scripts/publish-asloader-modules.ps1` 统一生成、编译与核验；定义装载分包不改变 boot 临时 MovieClip 的卸载边界。
  `BootSequencer` 仍以 class 和挂 `_root` 的 tick clip 承接异步初始化；帧脚本只做同步接线。架构导览见 [asLoader README](../docs/asLoader-README.md)。

### AVM1 静默失败陷阱（塌缩暴露：编译 0 错但运行时坏）
- **异步局部变量捕获仍须看实际产物**：2026-09-07 的 `MapPanelService` 中，外层局部 `callId` 被 CS6 编为 `StoreRegister 1`，内层回调却以 `GetVariable("callId")` 读取；结果 wire 静默省略编号，Host 已收到数据仍等到超时。该写法改为独立回调工厂的形参后，发布字节码将参数分配到 activation scope（register 0）；fresh CS6 测试从 5 项回包断言失败转为 26/26。不要据此笼统认定所有局部闭包都坏，或只凭“放在 class 中”认定捕获必定有效；跨回调请求身份须以延迟／乱序 wire 回读验证。入口见 `scripts/run-map-domain-tests.ps1` 与[地图工作台说明](../tools/map-workbench/README.md)。
- **「未定义类.方法()」静默返回 `undefined` 不抛错**：eager 自单例 `public static var instance:X = new X();` 在**类注册期**就构造；若构造里调用**另一尚未注册的类**（如 `Delegate.create1(...)`），AVM1 静默返回 undefined → 该字段变 undefined、其余构造照跑（极隐蔽，无报错，只在很久后表现为功能缺失）。**通用律：eager 自单例构造勿做跨类调用**；改在首次真正使用时（晚于 boot）惰性绑定。实例 = 刀光渐隐 bug（`VectorAfterimageRenderer._fadeCallback`），详 [BootSequencer 构建标准 §0](../docs/asLoader-BootSequencer-构建标准-2026-06-16.md)。
- **AVM1 单函数体 ≤64KB**：`DefineFunction2.codeSize` 是 UI16。把大段帧脚本 wrap 进单个 `function(){}` 超限会**编译 0 错却静默产坏函数**（从不执行）；帧脚本 DoAction 是 UI32 无此限。`tools/swf-function-sizes.js` 只能拦尚未越墙的近墙值；已经超过 65,535 B 的函数会把 UI16 `codeSize` 回绕成小值，编译后无法区分。因此真正护栏是源端单函数 / chunk 传递闭包预算，编译后 `codeSize` 与新鲜行为证据只作联合门。

### 原型链
- AS2 类底层基于原型链继承
- `__proto__` 可访问和修改（本项目有原型链注入的性能研究）
- AS2 的 `extends` 编译后等价于原型链设置
- **仅当对象被当作内部字典/哈希表使用时，才断开原型链**（`obj.__proto__ = null`），否则 `for...in` 会遍历到原型属性，属性查找也会沿原型链上溯产生意外命中
- **凡会泄露到模块边界的数据结果禁止默认断链**：包括 JSON 解析结果、配置对象、加载器返回值、跨模块传递对象；必须保持普通 `Object`，兼容 `:Object` 形参、`!= null`、`hasOwnProperty`、`constructor` 等工程约定
- **需要 proto-null 字典时在消费端显式创建**，不要让解析器为所有对象统一断链；`LiteJSON.parse()` 返回普通对象
- **`proto-null` 对象的 loose equality 会退化**：实测 `obj == null` 与 `obj == undefined` 都可能返回 `true`（包括 `MovieClip.getBounds()` 等原生 C++ 返回的无原型属性袋，`mc.getBounds(...) != null` 恒为 `false`），但 `===` 仍正常，自有属性（如 `b.xMax - b.xMin`）与 `for...in` 仍可用；详见 [AS2 中 proto-null 对象的相等性退化与工程边界](../scripts/优化随笔/AS2%20中%20proto-null%20对象的相等性退化与工程边界.md)
- **`for...in` 遍历顺序是稳定的**（Ruffle 项目验证）：原型链属性优先 → 自身属性按 reverse insertion order → DisplayObject 子对象按 depth 降序。删除属性后顺序仍稳定

### 对象字面量与键名
- 不用 JavaScript 直觉推定字面量内表达式的求值顺序；将数组拆成标量前用真实 CS6 或字节码核对。HUD 的护盾数组实测先读 maximum 再读 capacity；涉及属性访问器时保持当次值与调用顺序，见 [只读展示采样](as2-performance.md#display-sampling)。
- 字面量键名使用**未加引号的合法标识符**：`{name: "sword", damage: 10}`。不要将生成器的 JSON 对象文本直接拼入 AS2 源码；CS6 对 `{"name": ...}` 会报“需要标识符”。动态键或保留字键先创建对象，再用 `obj[key] = value` 赋值；字符串值仍须正确加引号和转义。
- 保留字/特殊字符键名用括号记法：`obj["lt"] = 5`（点记法 `obj.lt` 会被解析为运算符而报错，详见「Flash 4 遗留保留字」）

### 不存在的语法/API
- `===` / `!==` **存在**（勿误标为不存在）
- SWF v15 / AVM1 的 `>=` / `<=` 可编为严格比较再取反。`NaN >= x`、`x <= undefined` 因比较结果为 `undefined`，取反后得到 `true`；带这种条件的循环或拒绝门可能持续命中。
  #386 的 `press <= 自机.__comboBPressConsumed` 即为未初始化消费序号反例：`ActionGreater` 后接 `ActionNot`，首按被拒绝；修复见 commit `b246f48f1ea20971b9a5e5dca8069863d91c2fa0`。
  比较前按业务域初始化或校验操作数；该序号域约定缺失与零都表示未消费，因此可用 `|| 0`。其他字段须单独确定默认值和 NaN 处理，不能照搬；需要保留相等语义时，不要机械把 `<=` 改成 `<`。
- `NaN == NaN`（同一变量）返回 **true**（违反 IEEE 754）。`x != x` 不能用作 NaN 检测。用 `isNaN(x)` 或 `(x - x) != 0`（后者同时检测 Infinity，且性能更优~39ns vs ~184ns）
- `Number(null)` / `Number("")` / `Number(" ")` 返回 **NaN**（标准 JS 返回 0），`isNaN(null)` 返回 true
- `null == undefined` 为 true（与 JS 一致），`if (x != null)` 可同时排除 null 和 undefined
- 无原生 `Array.forEach`/`map`/`filter`/`reduce`（需手写循环）。`gesh.array.ArrayUtil` 提供类似方法，**仅限测试套件使用**
- 无原生 `JSON.parse`/`JSON.stringify`。本项目三套实现（`scripts/类定义/` 下）：`JSON.as`（通用）、`FastJSON.as`（带缓存）、**`LiteJSON.as`**（当前使用，最精简）、`IJSON.as`（接口）
- `LiteJSON` 的 `parse` / `stringify` / `stringifySafe` 是实例方法。先 `var codec:LiteJSON = new LiteJSON()`，再 `codec.stringifySafe(value)`；不要把上面的类名说明写成静态调用。
- **`LiteJSON.stringify` 不做任何转义**：字符串值含 `"` 会产出畸形 JSON 并被 Host 端静默丢弃（材料详情曾因描述含引号整单无响应）。凡把自由文本放上对 Host/Web 的 wire，必须在发送收口处用 `LiteJSON.stringifySafe()`（标准转义）；其输出不能用 `LiteJSON.parse` 本地回读（parse 保持纯 `indexOf('"')` 扫描契约）。固定枚举、数字和 opaque token 组成的结构性请求只有在封闭 validator 证明不含自由文本时才可继续用 `stringify()`。2026-08-15 起已迁移领域的 `split('"').join("'")` / `join("&quot;")` 变通均已移除，新增变通写法视为回归
- 无原生 `Promise`/`async`/`await`。`aven.Promise.Promise` 尚未完工，暂勿使用
- `try...catch...finally` 存在；热路径禁用。持久写、预览恢复和确认后的通知边界可隔离异常，保留已确认与未知写语义；测试中允许。
- 无模板字符串，只能用 `+` 拼接（**不要用 `Array.join()`**，远慢于 `+`）
- 无 `Number.toFixed()` 等，需手写：`Math.round(x * 100) / 100`
- 无解构赋值、无原生展开运算符 `...args`
- 无 `System.totalMemory`/`System.freeMemory`：内存自省是 AS3 `flash.system.System` 独有；AVM1 的 `System` 只有 `capabilities`/`security`/`setClipboard` 等，**运行时读不到内存占用**（实测：写 `System.totalMemory` 直接编译报错）

### Flash 4 遗留保留字（命名陷阱）

AS1/Flash 4 时代的运算符关键词在 AS2 中仍是**保留字**，用作变量名、函数名、属性名会导致编译报错。这些词看起来像普通英文缩写，极易踩坑：

**10 个运算符关键词**（全部小写）：

| 保留字 | Flash 4 原义 | AS2 替代 |
|--------|-------------|---------|
| `eq` | 字符串相等 | `==` |
| `ne` | 字符串不等 | `!=` |
| `lt` | 字符串小于 | `<` |
| `gt` | 字符串大于 | `>` |
| `le` | 字符串小于等于 | `<=` |
| `ge` | 字符串大于等于 | `>=` |
| `and` | 逻辑与 | `&&` |
| `or` | 逻辑或 | `\|\|` |
| `not` | 逻辑非 | `!` |
| `add` | 字符串拼接 | `+` |

**2 个废弃语句关键词**：`tellTarget`、`ifFrameLoaded`

**规避方式**：命名时避开上述 12 个词（如用 `greaterThan` 代替 `gt`）；括号记法 `obj["lt"]` 可绕过编译器

---

## 3. AS2 在本项目中的惯用法

### _root 与全局访问
- `_root` 指向主时间轴，是 AS2 项目的全局入口
- 本项目中 `_root` 级挂载函数与 class 类并存：需要提供给子资源 SWF 使用的功能**必须通过 `_root` 挂载**，这是子 SWF 全局访问主 SWF 功能的唯一途径
- **挂载建议**：新增挂载函数应通过二级属性分组（如 `_root.服务器.发布服务器消息`），避免直接在 `_root` 上堆积大量一级属性导致索引膨胀
- `_global` 用于真正的全局变量

### 文件包含与宏
- `#include "path/to/file.as"` — 预处理器指令，编译时源码级内联（非 `import`）
- **宏文件位置**：`scripts/macros/`
- **⚠ #include 路径基准**是 `.fla` 类路径（`scripts/`），**非当前文件路径**。引用宏统一用 `#include "../macros/XXX.as"`（一层 `../`），勿按文件系统层级计算

### 调试
- **`trace()`**：发布设置勾选「省略 trace 语句」后零开销（编译产物完全剔除），可在热路径中自由使用
- **`_root.发布消息(...)`**（轻量）/ **`_root.服务器.发布服务器消息(...)`**（服务器日志）：有运行时开销，热路径测试完毕后**必须注释掉**

---

## 4. 常见幻觉速查表

| 幻觉写法 | 正确 AS2 写法 |
|-----------|--------------|
| `addEventListener("click", handler)` | `mc.onPress = handler` |
| `new Sprite()` | `mc.createEmptyMovieClip(name, depth)` |
| `package { }` | 无，路径由目录结构决定 |
| `const X:int = 1` | `var X:Number = 1`（或 `static var`） |
| `array.push(...items)` | `array.push(item)` 逐个添加 |
| `for (var i of arr)` | `for (var i = 0; i < arr.length; i++)` |
| `obj?.prop` | 直接 `obj.prop`（AS2 不崩溃） |
| `JSON.parse(str)` | 自定义解析或 XML 解析 |
| 用墙钟驱动战斗、技能、Buff、AI | 用 `_root.帧计时器`；原生定时器仅用于帧外协议边界并配对清理 |
| `var gt:Number` / `obj.lt` | 避开 Flash 4 保留字（§2 详述） |
| `n.toFixed(2)` | `Math.round(n * 100) / 100` |
| `{"key": value}` | `{key: value}`；保留字键用 `obj["key"]` |

> 注：AVM1 性能相关的编码惯例（布尔转数值快速路径、StoreRegister 副作用压行、偏移寻址展开等）见 [as2-performance.md](as2-performance.md) 优化决策快查表。

---

## 5. 实测档案与持续更新

AS2/AVM1 是冷门运行时，官方语言参考停在 Flash 8 且不再更新，模型训练数据稀薄、
常常过时。**凡 LLM 易凭训练数据臆断、而真相只能靠实测确定的运行时黑箱细节，
沉淀为独立实测档案**——这类档案对本项目的工程价值高于一般文档，因为它是该话题
唯一可靠的信源。本文只留指针：

- [AS2 / AVM1 BitmapData 尺寸上限与 API 黑箱实测](../scripts/优化随笔/AS2-BitmapData-尺寸上限实测.md)
  —— `BitmapData` 无 2880 / 8191 / 16,777,215 硬墙（官方文档过时），约束是内存；
  失败形态分「挂死」与「clean null」，`null` 检查挡不住 OOM；
  `getPixel32` 有符号、alpha=0 fillColor 致 setPixel 失效；`getColorBoundsRect`
  对 mask/color 形式敏感，不能概括为恒空或恒全图。非底色裁剪参照 `Cf6BladebotBeamRenderTest`
  的完整 ARGB 调用（`0xffffffff, 0xffe8e6e2, false`），其原生 68 项回归验证了内部边界；
  更换遮罩或底色必须重新验证，不能省略界外像素完整性检查。
- [AS2 中 proto-null 对象的相等性退化与工程边界](../scripts/优化随笔/AS2%20中%20proto-null%20对象的相等性退化与工程边界.md)
  —— 见上文 §2「原型链」。

发现新幻觉模式或验证 AS2 行为差异时：颗粒小的结论直接补进本文对应章节；
成体系的实测专题另开档案、并在本节登记指针。流程见 [self-optimization.md](self-optimization.md)。
