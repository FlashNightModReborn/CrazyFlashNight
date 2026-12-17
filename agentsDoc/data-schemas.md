# XML 数据体系

<a id="data-entry"></a>

装备和配方的 Tooltip 直接消费本次工作区的数据。配方用物品内部名登记，只有显示名时可先在 `data/items` 对照 `displayname` 与 `name`，再在 `data/crafting` 查对应条目。日常编辑 XML/JSON 后按普通流程提交、更新并重启即可。发行打包从实际交付文件生成注释目录和启动页装备索引。配方错误会在日志中指出文件、配方及字段。

**数据入口**：XML 加载链与隐式类型规则集中在 §1–3（loader 组件分工、`XMLParser` 同名节点合并为数组、自动类型转换、XML 编写规范），各数据目录归属与 list.xml 主从模式见 §4。数据改动后应执行哪些验证由 [测试选择矩阵的数据行](testing-guide.md#data) 决定，具体 validator 与 runner 命令见 [测试正文的数据段](testing-details.md#data)；本文只承载数据规范本身，不复制这两处清单。

---

## 1. 加载基础设施

| 组件 | 位置 | 职责 |
|------|------|------|
| `XMLLoader` | `org.flashNight.gesh.xml.XMLLoader` | 底层异步加载（封装 `XML.load()`，`ignoreWhite = true`） |
| `XMLParser` | `org.flashNight.gesh.xml.XMLParser` | XMLNode → AS2 Object，自动类型转换 + 同名节点合并 + HTML 实体解码 |
| `BaseXMLLoader` | `org.flashNight.gesh.xml.LoadXml.BaseXMLLoader` | 抽象基类：单例 + 数据缓存 + 加载状态 + PathManager 路径解析 |
| `PathManager` | `org.flashNight.gesh.path.PathManager` | 环境检测（browser/Steam）→ 解析相对路径为绝对 file:// URL |

---

## 2. XMLParser 隐式行为

### 同名节点自动合并为数组

多个同名子节点 → Array，仅一个 → 单值。**同一字段的类型取决于 XML 中出现几次**。

```xml
<root><items>苹果</items></root>                         <!-- items = "苹果"（String） -->
<root><items>苹果</items><items>香蕉</items></root>       <!-- items = ["苹果","香蕉"]（Array） -->
```

**对策**：语义上「一定是列表」的字段，消费侧必须归一化：

```actionscript
var list:Array = XMLParser.configureDataAsArray(parsed.items);
// 或：if (!(data.items instanceof Array)) { data.items = [data.items]; }
```

### 递归解析 + 自动类型转换

所有子节点递归解析为嵌套 Object，叶节点值自动转换：`"100"` → `100`，`"true"`/`"false"` → Boolean。

**陷阱**：
- 纯数字编号被转为 Number（`"007"` → `7`）→ 需保留字符串时显式 `String()` 转回
- Boolean vs Number 不一致 → 消费侧以 truthy/falsy 判断，不要用 `=== true` 或 `=== 1`

---

## 3. XML 编写规范

- 声明：`<?xml version="1.0" encoding="UTF-8"?>`
- 缩进：4 空格，属性值双引号，添加中文注释说明参数用途
- **注释保护**：代码处理 XML 时必须检查中文注释是否被保留（许多解析器/序列化器默认丢弃注释）

---

## 4. 数据目录结构

以下目录均为**运行时加载，重启生效**：

| 目录 | 用途 |
|------|------|
| `data/stages/` | 关卡定义 |
| `data/items/` | 物品配置 |
| `data/units/` | 单位数据 |
| `data/dialogues/` | 对话脚本 |
| `data/environment/` | 场景、关卡环境与世界表现预设 |
| `data/weapon-animations/` | 按装备需求读取的具名姿态JSON；格式、派生和缓存归 [武器动画工具](../tools/weapon-animation/README.md#m7-常驻总装与外置姿态) |
| `data/config/` | 运行时配置 |
| `data/map/` | WebView 地图面板配置（`map_panel.xml` 单文件） |
| `data/intelligence/` | 情报详情 legacy txt 文本；保留为 AS2 旧界面和 H5 迁移来源 |
| `data/intelligence_h5/` | Launcher Web 情报面板 H5 JSON 组件树正文 |
| `data/glossary/` | 情报面板「专有名词」词条（`glossary_index.json` + 每条 `<termName>.json`） |
| `data/subway/` | 地铁站点与线路介绍 JSON 真源；由 `tools/export-subway-art.py` 同步到 Web 资源并校验身份闭包 |
| `data/shops/` | NPC 金币商店清单、逐 NPC 商品目录与开发者分组 |
| `data/arena/` | 竞技场标准/隐藏卡与标准佣兵装备掉落 XML 真源、势力元数据 JSON 真源与关卡派生 roster |
| `config/` | 系统配置 |

大多数采用 **list.xml 主从模式**：

```
data/items/list.xml          → 引用 54 个物品分类文件 + item_sets.xml 套装中心表
data/enemy_properties/list.xml → 引用 14 个敌人定义文件
data/dialogues/list.xml       → Launcher 读取静态 NPC 对白，按存档合并覆盖，再按进度返回给 Flash
data/environment/             → scene_environment.xml、stage_environment.xml、color_engine_preset.xml、presentation_presets.v1.json
                               scene_lights.v1.json 提供场景灯预设，Lights/Light 保存逐场景覆盖
data/stages/                  → 按地点组织的关卡数据
data/dictionaries/            → 材料/情报字典
data/intelligence/            → 按情报名称存放的 legacy txt 正文
data/intelligence_h5/         → 按情报名称存放的 H5 JSON 组件树正文
data/shops/list.xml           → 引用 data/shops/npcs/*.json（每个 NPC 一个文件）
data/arena/arena_config.xml   → 标准/隐藏挑战卡运行时真源
data/arena/arena_drop_rules.xml → 标准佣兵装备掉落、概率与玩家可见来源分类真源
data/arena/arena_factions.json → 势力 benchLevel/scale/enabled/units 手作真源
data/arena/meta_teams.json    → 从 data/stages/** 派生的 roster/merc 生成物
data/arena/arena_calibrated_rosters.json → 已完成人机门的精确怪物组合到标准卡档位目录
```

### 单位身份与可读引用

`data/units/units.json` 是单位身份唯一真源：`id` 为不可重排、不可复用的数字身份；可选 `key` 为稳定的策划引用；`name` 是允许重名的展示名；`spritename` 是素材 linkage。不要用展示名或素材名推断注册身份，也不合并仅因属性相同的旧记录。

语义键由两个以上点分段组成，支持中文（例如 `cf6.特种兵.二阶段`、`堕落城.左轮`）；精确区分大小写，不隐式修剪或生成别名。语法、长度与唯一性由 [单位注册表工具](../tools/unit-registry/README.md) 的共享用例和解析器维护。新增单位必须显式分配 key 和大于既有最大值的新 ID；旧空缺不回填。已有 key 不随显示名、面板或装备更新改写。

普通关卡的显式 `Enemy.Type` 经 `StageInfo` 解析为原 `兵种N`，书籍的受支持刷怪字段在生成边界规范化；现有 Host/竞技场传输、阵容码、击杀统计与素材身份保持各自原合同。只在独立索引中解析 key，不向 `_root.兵种库` 添加第二组枚举别名。缺省或空 Type 的内联单位/对白属性仍受支持；显式未知引用必须报错，不能退成空属性。条件 Type 仅在原 XML 选择分支后解析，不增加随机抽取。

配表生成器重建单位记录时保留目标 ID 已登记的 key，不能继承克隆模板的 key；新记录必须提供显式新 key。迁移关卡引用时，同时核对元战队、单位参数预设、选关情报和数值工具的消费者。旧记录可暂时没有 key，覆盖率不代替引用正确性。命令及 Flash 验证边界见 [单位注册表工具](../tools/unit-registry/README.md)。

### 敌人固有攻击属性

`data/enemy_properties/*.xml` 可在兵种节点内用 `<攻击属性>` 成对声明 `伤害类型` 和 `魔法伤害属性`。`初始化敌人模板` 将有效配表项映射到实例的固有攻击属性，敌方、友军和战宠共用兵种模板。子弹应用常规发射者属性后，仅在类型和属性都空缺时才成对读取这项默认值。武器槽的权威投影、招式显式属性与派生弹的锁定快照优先。目标的 `魔法抗性` 仍由受击端计算使用。

### CF6 重制敌人属性归组

CF6 重制单位按系列归入 `data/enemy_properties/CF6重制敌人.xml`，由 `list.xml` 登记一次；不随每个新角色增加单独属性文件。现有 CF7 单位仍按原内容归属保留，不能仅因原型来自 CF6 就迁走或覆盖。属性表合并不合并美术编辑源：各角色继续拥有独立源稿、XFL、装配工具和验证。角色配表工具只能更新自己的唯一敌人节点，保留其他节点、注释和格式；历史实战回执继续保留当时文件路径与身份，不回填成新文件。

### 敌人战报外观

`data/enemy_properties/*.xml` 的敌人类型可声明 `<battleRecordAppearance>fixed</battleRecordAppearance>`，明确其使用固定模板外观。`UnitBattleRecord` 优先读取该声明，生成固定头像引用和按类型聚合的击杀记录；友军仍保留逐单位死亡事实，由 Web 按状态归并展示。该字段不改变 `hasDressup`、装备数值、武器、技能或单位初始化。

未声明时保留兼容行为：`hasDressup===true` 或 `主角-*` 类型生成纸娃娃与装备快照，并保留个体记录。终结者 T800、二足型机器人和 Codex 黑仔已声明固定外观；共用模板的终结者各兵种配置自动继承。该规则只用于新生成的快照，不重写已冻结、已持久化战报或其 fingerprint。

### SubStage 波次友军共享容量

`BasicInformation/AllyQuantityMax` 是可选非负整数，缺省或 `0` 保持不限量；正数让该子图各波次的普通友军共享在场预算。
波次 `Enemy/AllyCapacityExempt=true` 只豁免这一共享预算，仍受数字出生点局部容量约束；名字、保护 HUD 和死亡事件不隐式豁免。
字段位置、`CaseSwitch`、事件演员边界及校验/普查命令由 [关卡作者说明](../data/stages/README.md#波次友军共享容量) 维护。

### GameStage 跨 SubStage 计时池

`data/stages/**/*.xml` 可在一个 `GameStage` 内声明会话级 `TimePools`，并由任意 `SubStage` 直接引用零到多个池。未声明 `TimePools` 的旧关卡保持原行为；计时状态不写存档或 `tasks_to_do`，离开、失败、完成、重开或返回基地时清空。

```xml
<GameStage>
    <TimePools>
        <TimePool>
            <Id>route_a</Id>
            <DurationSeconds>600</DurationSeconds>
            <DisplayName>章节 A</DisplayName>
            <TimeoutResult>FailStage</TimeoutResult>
        </TimePool>
    </TimePools>
    <SubStage id="0">
        <TimePoolRef>route_a</TimePoolRef>
        <!-- 其余关卡数据 -->
    </SubStage>
</GameStage>
```

- `Id` 必须匹配 `[a-z][a-z0-9_-]{0,31}`；每个 `GameStage` 最多 16 个池，每个 `SubStage` 最多同时引用 4 个池，定义必须至少被引用一次，引用必须已定义且同图不得重复。
- `DurationSeconds` 是 `1..3600` 的整数；`DisplayName` 为 1..32 字符，禁止首尾空白、控制符和 `|`；v1 的 `TimeoutResult` 只允许 `FailStage`。计时域禁止 `CaseSwitch`，避免运行时条件投影造成池身份漂移。
- 相邻或不相邻子图引用同一池都会延续剩余时间；未引用的中间图暂停该池。一个子图引用 A+B 时两池独立扣时、独立展示，任一到期即按 `FailStage` 裁决。
- 只在有效战斗帧按 30 FPS 扣时；暂停、对话和转场不计入。同帧先执行 `WaveSpawner.tick()`，已完成关卡时通关优先于到期。
- AS2 `StageTimePoolController` 是时间与失败裁决权威；Launcher 的 `T` 快车道只显示 keyed HUD。静态门为 `powershell -File tools/validate-stage-time-pools.ps1`，行为门为 `powershell -File scripts/run-stage-time-pool-tests.ps1`。
- 首批配置：`残垣断壁`前两图共享 600 秒、遇到键盘后停止；`核电站`四图共享 600 秒；`挑战战斗天才`单图 300 秒。

### SubStage 清场后自动进入下一图

`data/stages/**/*.xml` 的每个 `SubStage` 可独立声明 `<AutoAdvanceOnClear>true</AutoAdvanceOnClear>`。现有目标链完成并调用 `StageManager.clearStage()` 后，该子图等待 1 秒（30 个游戏帧），再通过同一 `nextStage()` 和标准淡出进入下一子图；消灭全部敌人只是现有清场条件的一种，不新增第二套目标计数。

```xml
<SubStage id="0">
    <AutoAdvanceOnClear>true</AutoAdvanceOnClear>
    <!-- BasicInformation、Wave 等其余关卡数据 -->
</SubStage>
```

- 缺省或填写 `false` 保持原行为：清场后开门，由玩家移动到门处并操作过图。只有 XML 解析后的布尔 `true` 启用自动转场。
- 自动模式下清场后仍保持 `允许通行=false`，不绑定普通门、不显示清场箭头，并拒绝 CF6 门/载具编排骨架的手动前进，避免与延迟回调冲突。
- 每个延迟任务都绑定当前世界普通对象身份和子图序号；手动 `nextStage()`、离场或场景替换会使未触发回调失效。明确未提交的淡出拒绝会再等 30 帧重试，异常结果不盲重放，重复清场不会叠加任务。
- 最后一图仍走原有 `StageFinished` 与关卡结算，该字段不额外创建下一张图，也不改变各图自身目标、奖励和结束动画。
- 行为回归由 `scripts/run-map-loot-tests.ps1` 的 `StageRunSessionTest` 覆盖；逻辑注入层改动另需发布 `scripts/asLoader.swf`。

### 关卡事件存活敌人数门槛

`GameStage` 的 `Event` 可声明 `<MinAliveEnemies>1</MinAliveEnemies>`。`StageEvent` 在事件名和参数匹配后、执行事件前检查存活敌人数；缺失、无法转换为数字或值不大于 0 时不限制。

- 计数以当前控制目标为观察方读取敌人缓存，剔除地图元件、已移除剪辑和 `hp <= 0` 的单位；无法取得控制目标或缓存时放行。
- 人数不足只跳过本次触发，事件仍在列表中；不会自动重试。`WaveFinished` 只发布一次时，跳过就不再触发，不能把它当作持续等待条件。
- 当前配置入口是 `data/stages/副本任务/挑战混沌王.xml`。维护时同时核对 `StageEvent.as` 与 `StageEventHandler.as`，避免把条件改成全局波次规则。

### NPC 支线解锁与临时单位参数

关卡 `Instances.Instance` 通过 `Identifier` 附加的 NPC，若首帧会缓存商店、技能或默认对白，可显式设置 `InitializeParametersBeforeAttach: true`。
`SceneManager.addInstance` 只对严格布尔 `true` 在附加前提供隔离副本的 `Parameters`，并以实例的 `x/y` 作为首帧坐标；随后仍执行原参数接线。省略、`false` 或字符串 `"true"` 保持旧行为，外部 `url` 加载不使用该初始化对象。
CF6 章节商人用该字段让首帧读取本章商店与空默认对白，避免先缓存普通 NPC 目录或发起无关对白查询；实际 AVM1 初始顺序由 `scripts/run-cf6-prototype-tests.ps1` 的元件挂载夹具覆盖，真实商店打开与购买另做隔离游戏验证。

NPC 元件可设置 `任务需求支线 = [任务ID, ...]`；`_root.初始化NPC` 在主线条件之后，要求列表中每个可转换为数字的 ID 都满足 `_root.tasks_finished[String(ID)] >= 1`。任一未完成时停止并隐藏元件，本次不继续初始化；省略或空数组不增加限制，无法转为数字的条目跳过。

走 `真九命猫妖初始化` 的单位还支持以下实例参数，来源优先级均为单位属性（含关卡 `Parameters` / 修改器）高于装备 `initParam`：

- `声库攻击`、`声库中招`、`声库击倒`：用 `|` 分隔文件名；空字符串清空对应声库。默认三库为空，由玩家和敌人模板的空库守卫静音；不要在文件名列表中使用 `Parameters` 保留的逗号或冒号。
- `退场时间`：正数毫秒，使用帧计时器折算，且每个单位只启动一次。到期后清零复活上限、设置 `respawn=false` 并进入“血腥死”状态；单位已移除时直接返回。它不是通用关卡计时池，也不覆盖其他兵种的生命周期。

以上为关卡/NPC 配置契约；实例入口在地图元件脚本，临时单位消费在 `scripts/逻辑/装备函数/九命猫妖.as`。

### 关卡敌人屏外尸体保留参数

`data/stages/**/*.xml` 的 `SubStage/Wave/SubWave/EnemyGroup/Enemy/Parameters` 支持实例级布尔参数 `保留屏外尸体`。当前关卡使用子节点，旧式参数串仍支持 `保留屏外尸体:true`。该值随当前敌人实例的初始化对象传入。

```xml
<Enemy>
    <Type>黑铁会.火凤</Type>
    <Quantity>1</Quantity>
    <Parameters>
        <称号>火凤堂赤旌</称号>
        <保留屏外尸体>true</保留屏外尸体>
    </Parameters>
</Enemy>
```

- 省略或写 `false`：单位原点在视口及其 60 像素余量内直接落图。原点越过余量时，检查落图帧的渲染包围盒；与实际视口相交就把整帧写入地图，完全在外才跳过。
- 写 `true`：只在死亡贴图事务内绕过离屏拒绝，并在单位已被常规可见性剔除时临时设为可见；同步绘制结束后立即恢复原隐藏状态。
- 该参数不关闭单位存活期的屏外剔除，不覆盖 `DeathEffectRenderer.isEnabled` 总开关，也不改变死亡音效、变身阈值或伤害结算。
- 只应用于少量需要死亡结果可追溯的重要实例；不要给成群杂兵批量标记，避免同帧多次矢量 `draw()` 形成尖峰。

当前代表验收点是 `黑铁会总部/黑铁会总堂.xml` 第二图首波的火凤。修改渲染器或该参数后，运行 `tools/test-offscreen-corpse-retention.ps1`；需要 Flash 行为证据时再运行 `scripts/run-offscreen-corpse-retention-tests.ps1`。

### 竞技场 P5 权威配置

- `arena_config.xml` 是标准卡与隐藏警报卡的运行时真源。`Cards/Card` 的 `id/index/countMin/countMax/levelMin/levelMax/exprTemplate` 和 `HiddenChallenges/HiddenChallenge` 的 offset、人数、mixed 要求与经济倍率由 C# `ArenaAuthorityCatalog` 启动期严格解析；损坏、重复 ID、倒置范围或模板与数字字段不一致会让竞技场 fail-closed，不回退 Web 硬编码。
- `arena_factions.json` 是势力卡手作元数据真源，schemaVersion 固定为 1；每个 faction 必须命中 meta roster，`benchLevel` 只能为正整数或 null，`scale` 只能为 `small|large|coalition`，`enabled` 为布尔，`units` 为 null 或不重复的 `兵种N` 白名单。`launcher/web/modules/arena-factions.js` 由 `tools/derive-arena-factions.js` 生成，禁止手改。
- `meta_teams.json` 与 `launcher/web/modules/arena-meta-rosters.js` 由 `tools/derive-arena-meta-teams.js` 从 `data/stages/**` 同步派生；`--check` 会 exact 比较 tracked 字节。release prepare 会先重建 meta/faction 投影，再重建 custom presets、unit catalog 和 parameter presets；任何 stale 输出必须非零失败。
- `teams[]` 保留关卡原始组合供溯源与定制测试，成员的兵种或关卡参数带 `NPC` 保护时投影 `npc:true`；自动势力/爬升 `rosters` 排除这些成员，Web 自动整队与人形回退采样也排除保护成员。`is_hostile:false` 仍只是阵营标签，不代替 NPC 保护判断；过滤后的等级带与经济沿用现有公式派生。
- `arena_calibrated_rosters.json` 只承载通过机器完成门、低 timeout/error、side-swap 复核及明确人类锚点的**精确组合**，不把单元格边推断成势力常数，也不写 `benchLevel`。`active=false` 时必须为空且不影响旧抽取；`active=true` 时每条 roster 必须绑定标准 `tierId`、组合成员/参数顺序、来源单元格、样本与 timeout/error 审计、side-swap 状态、生产物理 profile 和 `catalogHash`。非人单位还必须形成 `requiredKnownEnemies` 闭包，未知图鉴不会投影给玩家。
- 正式启用只能由 `build-production-recommendation.js` 生成 `baseSha256 + replacementSha256 + dry-run diff + implementationClosure + rollback` 的 exact bundle，再由人类批准精确 `bundleHash` 后调用 `apply-production-recommendation.js`。apply 对 base/revision/消费者闭包做 CAS，启用后运行 Host/Web/文档门，任一失败恢复原始字节；禁止手抄组合、跳过验证或直接修改 Web 生成物。
- 运行时 snapshot 的 `arenaAuthority.sourceDigest` 覆盖上述 XML、meta-team JSON、faction JSON、calibrated-roster JSON 与 `data/units/units.json` 的原始字节；Host 还会以 unit ID + spritename 精确验证每个目录成员及 humanoid 分类。标准怪物卡命中标定目录时，Web 展示 snapshot 中的 canonical 组合并只回传 session `cardId/cardIndex/calibratedRosterId`；Host 按同一 session 与 tier 反查原始 roster，拒绝未知单位、伪造 ID、跨档位 ID 或同时夹带的 client roster。未命中时保留既有 roster 抽取路径；C# 继续重建经济、表达式与爬升池，AS2 在写入前独立复算。完整协议与验证入口见 [Launcher README](../launcher/README.md)、[测试矩阵数据行](testing-guide.md#data) 与 [测试正文数据段](testing-details.md#data)。

### 竞技场标准佣兵装备掉落

`data/arena/arena_drop_rules.xml` 是 `_root.加载敌方人物` 标准佣兵分支的装备掉落与玩家可见来源分类真源；它不属于 `arena_config.xml` 的卡片、赛程与经济权威。`ArenaDropRulesLoader` 在启动 S9 严格解析后写入 `_root.竞技场掉落规则`，缺文件、未知字段、重复 ID、非法概率、槽位覆盖不完整或来源投影不完整都会终止启动，不回退代码内默认值。

- `Profile/Rule` 的物理顺序就是裁决顺序；命中 `stopOnMatch=true` 后停止后续规则。触发器与装备名单均按物品名称 exact 匹配，不做前缀、后缀或品类模糊扩张。
- `Drop` 表达逐件独立概率；`SlotLottery` 先按 `Choice.weight` 选槽位，再在该槽位的 `EligibleItem` 中按当前穿戴名称判定是否掉落。现役角斗规则冻结头/上装/下装/手/脚各权重 1、空结果权重 2，并保持武器 25%、被选中防具 100% 的旧语义。
- 仅 `standard_merc` 使用该目录。roster、自定义 PvE、mixed 与爬升模式继续显式清空掉落，不得因目录存在而获得标准佣兵奖励。
- 加载成功时，`ItemObtainIndex` 把每个可达装备投影为静态 `dropType="arena"` 来源记录，并保留规则级 `carrierScope`。共享 `TooltipComposer` 只显示两类稳定入口：`carrier` →“竞技场：携带该装备的佣兵”，`specific_carrier` →“竞技场：携带该装备的特定佣兵”。
- 物品 tooltip 不显示佣兵名单、项链条件或掉率；`arenaId/ruleId/triggers/chanceModel/conditionalChancePercent` 等结构化字段继续保留，供竞技场界面以后解释“特定佣兵”和概率明细，避免两处维护自由文本。

修改该文件、解析器、场景消费或来源提示时，固定运行 `node tools/validate-arena-drop-rules.js`、`powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-arena-drop-rule-tests.ps1 -TimeoutSeconds 240` 与 `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-boot-sequencer-tests.ps1 -TimeoutSeconds 240`；发布注入层时再运行 `scripts/compile_test.ps1 -Target publish -VerifySwf scripts/asLoader.swf`。Launcher release policy 同时把 XML 列为 required asset 并执行同一 validator，打包范围由 `tools/cf7-packer/pack.config.yaml` 的 `data/**` 覆盖。

### 关卡地图资源箱声明

`data/stages/**/*.xml` 中六类地图箱（保险柜、生存箱、装备箱、资源箱、纸箱、隐藏资源点）的 `row/col` 是行为契约，不是宽松展示参数：

- `row > 0 && col > 0` 表达 Web 战利品意图；当前能力上限为 `col <= 8 && row * col <= 64`，超界或非整数 fail-closed。
- 只有精确 `row == 0 && col == 0` 表达直接地面掉落。负数、单边为零、正负混合、只缺一维或显式坏值都是配置错误，禁止静默降级为直投。
- 掉落规则的 `最小数量/最大数量` 必须同时省略或同时给出。两者同时省略时按明确默认 `1/1`；只缺一端、不可解析、非正、非整数、倒置或超出安全跨度均 fail-closed。该契约由 Web 物化、精确 `0×0` 直投和攻击破碎共用同一个运行时校验器，静态审计覆盖全部六类箱声明。
- 攻击破碎是独立玩法语义：在尚未建立 Web authority 时直接地面掉落；已 reservation/active/suspended/pending 的箱必须先由统一 break guard 截住，不能重复发奖。

改动关卡箱声明后运行 `tools/test-audit-stage-chests.ps1`；改箱体 XFL/回调时再追加 `tools/test-map-loot-wiring.ps1` 与对应独立 XFL 发布验证。完整权威、状态机与人工代表场见 [地图资源箱实施与验收基线](../docs/地图资源箱-Web战利品工作台与开锁流程-前期调研-2026-07-17.md)。

### NPC 商店准入来源

`data/shops/remote-access.json` 使用 `npc-shop-access.v1`，只为材料与配方来源涉及的商店声明 `placement`（显式 `placements`）、`fixed`（现役平板联系人）、`book` 或 `local`。它不替代商品目录和地图条件；规则归地图域、当前书中/现场上下文与交易归 AS2。配置及所引用的商店、联系人输入进入地图内容摘要，生产消费与角色切换边界见 [店级资格合同](as2-web-panel-migration.md#npc-商店的店级资格issue-152)。

### NPC 商店 `npc-shop.v2`

`data/shops/list.xml` 中每个 `<shops>` 指向一个独立 NPC JSON。运行时加载器把 v2 文档归一化回 `_root.shops[shopId] = catalog`，因此旧 NPC 对目录对象的引用与 `catalogIndex` 协议身份不变；展示配置进入 `_root.shopLayouts[shopId]`。

```json
{
  "schema": "npc-shop.v2",
  "shopId": "冷兵器商人",
  "title": "冷兵器商人",
  "catalog": { "0": "爪刀", "38": { "name": "旧世残篇", "requiredInfo": "符线溯源笔记", "purchaseLimit": 20 } }
}
```

- `catalog` 键必须是稳定的非负整数索引；值只能是物品名字符串或 `{name,requiredInfo,purchaseLimit}`。`purchaseLimit` 可省略，存在时必须为 `1..999999` 整数；它是策划显式设置的单笔设计配额，而不是统一默认限额。未配置时，装备以背包技术容量为上限，堆叠物品使用 `999999` 技术护栏，情报再与当前剩余持有容量取最小值。预览与提交必须复用同一动态上限；不得先按请求量扣款、再依赖收集栏 clamp 截断入账。
- `sections` 可省略；省略时 Web 从物品现有字段构建互斥分类树：一级 `type=武器/防具/消耗品/收集品`，二级使用 `use`，武器三级以刀的 `actiontype` 或枪械的 `weapontype` 细分。未知值进入“其他”，不会隐藏商品；AS2 snapshot 只透传这些现有展示字段，不改变物品 XML 权威。
- `sections` 存在时完整替代自动分类，必须覆盖目录内全部索引，`all` 为 Web 隐式保留分组。当前生产目录不启用人工分组；配置规则与示例见 [`data/shops/README.md`](../data/shops/README.md)。
- 空目录合法，用于显式停用但仍需保留身份的 NPC。
- 套装元数据单一权威为 `data/items/item_sets.xml`，由 `data/items/list.xml/<itemSets>` 声明入口。中心表每个 `<set>` 必须含唯一的 `<id>ascii_snake</id>`、唯一中文 `<name>` 与唯一整数 `<order>`；`order` 控制所有 Web / 库存投影的套装分组顺序。
- 物品根节点只可选声明 `<setId>ascii_snake</setId>` 表达成员归属，不得重复写 `setName/setOrder`。运行时只信显式 `setId`，不得用名称、描述、`dressup` 或配方猜测归属；同槽变体也必须逐物品人工决定是否标注。当前经人工复核的高置信度基线为 66 套 / 327 件，升级版、同槽变体与缺槽套仅在人工确认后纳入；NPC 版及归属不确定成员仍不得自动纳入。
- 头部装备根节点可选声明 `<hairAbove>true</hairAbove>`，仅对 `use=头部装备` 且非遮发（无 `<helmet>true</helmet>`）的装备有意义：声明后该装备的装扮层叠在发型之下（发型压面具），缺省保持历史顺序（面具压发型）。XMLParser 会把根节点原样映射进 `itemData.hairAbove`（自动转 Boolean），不写 `false`；与 `helmet` 的遮发语义正交，`helmet=true` 时发型不挂载、本字段无效。该标记经 bake 透传到 `manifest.items[name].hairAbove`，游戏内 Flash 装扮与 Web 纸娃娃共用同一真源；是否标记由逐件视觉验收决定，不得按品类批量推断。
- `ItemDataLoader` 并行加载物品分类文件与中心套装表；`ItemUtil.loadItemData()` 在构建 `_root.物品套装索引` 前按 `setId` 注入 `setName/setOrder`，因此 AS2 → Host → Web 的既有逐物品协议保持不变。Web 共享筛选模型把“套装”作为与“类别”并列的分支。库存类界面使用 `{branch:"set",setId:"..."}` 请求 AS2 对完整权威容器筛选，省略 `setId` 表示全部显式标注物品，不能用当前 Web 页做汇总。
- **效果扩展**：`item_sets.xml` 以可选 `<effects>/<effect_N>` 承载声明式属性表项、routine 门控和必需组件 manifest；成员的 init/tier/bullet 等完整配置留在物品 `<lifecycle>/<attr_N>`，只用 `setGate/effectId/componentId` 引用中心效果，不复制参数树。没有 `effects` 的套装继续只作展示分组。一期 `SetEffectController` 已消费 `member_components` routine 与 `resistance_entry`：gated init 在 commit 内登记可回滚资源，`finalize` 统一排序 context/子周期并最后写入 `魔法抗性`。该字段存在会开启对应定向特攻破击，属于负向暴露而非普通 Buff；仅开放 `add`，字段缺失时使用 `baseIfMissing`，写入层不钳制。剑圣固定 `baseIfMissing=10/value=75`，无其他来源时最终为 85。字段闭集、事务接线与验收以 [套装系统设计](../docs/套装系统-设计与剑圣一期验收-2026-07-14.md) 为真源。
- 改动后运行 `node tools/validate-item-sets.js` 与 `node tools/validate-npc-shops.js`；前者校验每个物品 `setId` 命中中心表、中心 ID/名称/排序唯一、仅装备可入套、每套至少两个成员且中心表无零成员套装，后者校验商品映射与自动分类 fallback。`launcher/build.ps1` Step 1h3 同样 fail-fast 执行两项门禁。

### 配置文件索引

**config/ 目录**：`PIDControllerConfig.xml`（PID 参数）、`WeatherSystemConfig.xml`（天气/昼夜/光照）

**根目录配置**：
- `./config.toml` — 运行时配置（Flash/SWF 路径等）。注意 `automation/config.toml` 是自动化脚本配置，二者用途不同
- `config.xml` — 游戏主配置
- `crossdomain.xml` — Flash 跨域策略

---

## 5. 加载流程（以 ItemDataLoader 为例）

```
PathManager.initialize()  →  检测运行环境
        ↓
ItemDataLoader.getInstance().load(onSuccess, onError)
        ↓
BaseXMLLoader 检查缓存 → 命中则直接回调
        ↓ 未命中
XMLLoader 异步加载 data/items/list.xml
        ↓
XMLParser.parseXMLNode() 解析 → { items: ["消耗品_货币.xml", "武器_刀_默认.xml", ...] }
        ↓
递归加载每个子文件 → 逐一解析 → 合并为单一数组
        ↓
回调返回合并数据 → 存入 _root.物品属性列表（按名称索引）/ _root.物品属性数组（顺序访问）
```

---

## 6. 专用加载器（均继承 BaseXMLLoader，单例模式）

**高频加载器**：

| 加载器 | 数据路径 | 说明 |
|--------|---------|------|
| `ItemDataLoader` | `data/items/list.xml` | 并行加载 54 个物品分类文件与 `item_sets.xml`；合并数组附带中心套装元数据 |
| `ArenaDropRulesLoader` | `data/arena/arena_drop_rules.xml` | 严格加载标准佣兵装备掉落规则，并为 `ItemObtainIndex` 提供静态竞技场来源投影 |
| `EnemyPropertiesLoader` | `data/enemy_properties/list.xml` | 敌人属性（14 文件合并，按名称索引） |
| `BulletsCasesLoader` | `data/items/bullets_cases.xml` | 弹药数据；联弹支持「模板×单元体」双层配置（`<chainTemplate>` + `<chainUnit>`，加载期由 `ChainBulletConfigResolver` 派生合并，显式条目优先）；`<bullet>` 可选声明 `<displayname>` 作为 Tooltip 默认弹药展示名（联弹单元体默认向各模板组合继承，显式条目及装备/插件 `<bulletrename>` 优先） |
| `MissileConfigLoader` | `data/items/missileConfigs.xml` | 投射物配置 |
| `StageInfoLoader` | `data/stages/list.xml`（级联子目录） | 关卡元信息 |
| `SceneEnvironmentLoader` | `data/environment/scene_environment.xml` | 场景环境 |
| `InputCommandRuntimeConfigLoader` | `data/config/InputCommandRuntimeConfig.xml` | 指令 DFA 运行时参数 |
| `MapDomainBridge`（非 XML loader） | `data/map/map_definition.json` v2 + 原任务 JSON，由 C# 统一读取 | 静态 bootstrap 与有限事实经仅 XMLSocket 的 `map_domain`；C# 投影地图、人物驻点、任务端点与 HUD。AS2 执行前复核新鲜度与生命周期。旧 XML／catalog／NPC registry／HUD sidecar 已退役，缺少新域时不回退旧地图规则。 |
| `InformationDictionaryLoader` | `data/dictionaries/information_dictionary.xml` | 情报条目元数据；Launcher Web 情报面板由 C# `IntelligenceTask` 读取同一 XML，并按字典白名单读取 `data/intelligence_h5/<itemName>.json` |

> 完整列表见 `org/flashNight/gesh/xml/LoadXml/`。另有 `BaseStageXMLLoader`（按路径加载单个关卡 XML）和 `StageXMLLoader`（非单例，支持 CaseSwitch 条件值解析）。

### 关卡进度门控与一次性拾取

`data/stages/**.xml` 的地图元件 `Instances.Instance.Parameters` 与直接拾取物 `Pickups.Pickup.Parameters` 共用 `ProgressValidator` 门控。所有已配置条件按 AND 合取：

- `最小主线进度` / `最大主线进度`：既有主线闭区间门控。
- `任务链名称` + `最小任务链进度` / `最大任务链进度`：读取 `_root.task_chains_progress[任务链名称]`；配置任一任务链区间但漏写链名时失败关闭。
- `要求进行中任务ID`：仅当 `_root.tasks_to_do` 中存在该任务 ID 时通过；用于区分首次剧情行动与任务完成后的副本复盘。
- `一次性领取ID`：仅用于可拾取物。成功进入背包后写入 `_root._saveExt.一次性领取[ID]` 并标记存档为脏；生成前若已领取则不再创建。背包满、未实际拾取或仅进入关卡不会消耗领取资格。`_saveExt` 由 `SaveManager` 透传，无需扩展存档主体或 `save_repair_dict.json`。

首次剧情遗物推荐同时使用任务门控和一次性领取：前者控制时间线与复盘显示，后者阻止玩家在任务交付前退出重进重复领取。
一次性领取 ID 标识奖励位；调整该位置配发的物品时沿用既有 ID，避免已领取存档再次获得奖励。

```xml
<Pickups>
    <Pickup>
        <Name>HKSL8</Name>
        <Value>1</Value>
        <x>1200</x>
        <y>500</y>
        <Parameters>
            <任务链名称>铁枪会</任务链名称>
            <最小任务链进度>1</最小任务链进度>
            <最大任务链进度>1</最大任务链进度>
            <要求进行中任务ID>70002</要求进行中任务ID>
            <一次性领取ID>iron_spear_70002_veteran_type56r</一次性领取ID>
        </Parameters>
    </Pickup>
</Pickups>
```

<a id="projectile-continuation"></a>
### 子弹首次有效命中后的续穿概率 `<continuationChance>`

在 `data/items/bullets_cases.xml` 的 `<bullet><attribute>` 内填写百分数，允许值为 `0`、`25`、`50`、`75`、`100`。缺省或填 `0` 表示关闭续穿。其他值在加载时按关闭处理，专项测试会报告数据中的非法配置。联弹模板的 `attributeOverride` 使用相同的五档规则。普通直射弹和已对象化的枪式横纵联弹消费此字段；枪式联弹按最终全名使用既有的模板与单元体属性派生，显式组合属性优先。换弹种的配件和技能以发射时的最终弹种为准。

每个有效首击段按概率保留一次命中其他目标的机会。护盾吸收计入有效首击，全 MISS 与无敌不发放续段。续段沿原剩余射程、地图碰撞和命中回调继续执行，命中使用原伤害管线。同一段最多续一次。专用穿刺弹的 `pierceLimit` 另由原生命周期处理。运行与配装回归入口为 `scripts/run-half-pierce-tests.ps1`。

### 实际命中终结 `<actualTerminal>`

`data/items/bullets_cases.xml` 的 `<attribute><actualTerminal>true</actualTerminal>` 是极少数“完成实际命中分类后立即终结目标”的声明式能力。`AttributeLoader` 会在 MovieClip 创建前把它投影为子弹的 `实际命中强制击杀`，因此普通显示子弹、透明弹和无 MovieClip 的 settlement bullet 使用同一权威；素材时间轴不得再重复声明该能力或用通用 `击中时触发函数` 模拟。

该能力仍执行暴击、通用分类、闪避/格挡与联弹分段判定，因此会消费这些分类器原本使用的随机数；这是从旧“伤害计算前无条件置零”迁移到 actual-only 合同的显式兼容边界。全段 MISS 只生成伤害数字；无敌、`man.无敌标签` 与 NPC 仍返回 `DamageResult.NULL`，均不得终结。至少一段真实命中才置目标 HP 为 0，并在护盾、纳米毒性、吸血、击溃、斩杀及普通扣血前结束。结果保留 actual 身份与空数字列表，使既有 `hit → kill/death → enemyKilled` 和命中后特效继续成立。

### 射线子弹 `<rayConfig>`

`data/items/bullets_cases.xml` 的 `<attribute><rayConfig>` 会由 `TeslaRayConfig.fromXML()` 解析，并自动把子弹标记为射线类型。`rayMode` 现支持 `single | chain | pierce | fork | flame`；`flame` 是连续喷火模式：每帧重扫沿线目标，以第 `pierceLimit` 个有效目标作为阻挡长度，`flameGrowSpeed/flameRetractSpeed` 控制当前长度追随目标长度，`flameTickInterval` 控制伤害脉冲帧间隔，`flameLifetime` 控制单发喷火束存活帧数。喷火常用的段数/预算字段：`flamePulseCount`（单发伤害脉冲段数）、`flameHotPulseStart/flameHotPulseCount`（热属性段窗口）、`flameHotDamageType/flameHotMagicType`（热段临时覆盖伤害属性）、`flameTotalHitBudget`（单发总伤害结算预算，0 为不限）、`flameMaxHitsPerTarget`（同一目标单发内最多吃几段，0 为不限）。`flameUseWeaponVelocity=true` 时，喷火束会按发射武器 `<velocity>` 缩放 `flameGrowSpeed/flameRetractSpeed`；`flameVelocityBase` 是基准速度，`flameVelocityMinScale/flameVelocityMaxScale` 是钳制范围，用于避免低速配置让火束完全爬不出去或高速配置退化为瞬时射线。`flameReuseMaxOriginDist` 控制同喷口连续火束视觉复用允许的起点偏移半径（默认 32px），只影响显示对象复用与淡出刷新，不改变命中扫描或伤害结算。

喷火视觉风格使用 `vfxStyle=flame_stream` / `vfxPreset=flame_stream`，常用字段包括 `rayLength`、`rayWidthFactor`、`damageFalloff`、`thickness`、`waveAmp`、`waveLen`、`waveSpeed`、`tongueCount`、`tipBloomScale`、`smokeColor`、`visualDuration`、`fadeOutDuration`。`rayWidthFactor>0` 时运行时走带宽射线碰撞，半宽由 `Z轴攻击范围 * rayWidthFactor * 0.5` 计算；视觉宽度仍由 `thickness/waveAmp` 等字段独立控制。

### 消耗品药效 `<effects>` 与持续效果域

两套61五甲（`统合61式胸甲`、`钛合金61式胸甲`）的应急注射配置保存在各自胸甲物品实例的 `item.value.emergencyInjection = {version:1, enabled:boolean, physicalSlot:-1..7, itemKey:string}`（不再写入玩家全局 `mydata.ext.emergencyInjection`），不提升主体存档 3.0 或 `drugLoadout` 版本；存档修复分层规则将 `inventory/*/value/emergencyInjection/itemKey` 划为 `L1 / Item / Preserve / Clear`。缺失默认关闭；显式开启须绑定现存物理槽及药名，关闭写 `-1/空串`；仅当前穿戴的 61 胸甲安装库存观察者并在换物时即时撤权记脏，背包内 61 胸甲各自记忆所选槽位，若期间对应药槽换成不同物品，只读投影报告 `item_changed` 并在下次穿戴刷新时立即撤权记脏；同名耗尽与补充保留授权。未知配置版本原样透传、失败关闭；`drugLoadout` 原槽亲和不是授权。唯一读写入口为 `EmergencyInjectionService`，随物品 `value` 序列化保存并由既有脏标记提交；危机记忆只存在当前读档会话，穿戴切换不重置同次危机。玩法与边界见[钛合金ADR §9](../docs/钛合金61式装甲套装-玩法设计-ADR-2026-07-27.md#9-应急自动注射器)。

`data/items/消耗品_药剂*.xml` 的 `<effects>` 按物理顺序执行。现有基础类型为 `heal / regen / state / purify / buff / playEffect / message / grantItem / global`；九龙批次新增四个封闭类型：

- `buffDomain domain="meal|enhancer"`：必须位于持续效果之前；移除同域旧药剂登记的 Buff，再登记本次 `buff`、`regen` 和专用 Buff 的真实返回 ID。`meal` 与 `enhancer` 各保留一个槽且可以并存，即时医疗效果不占槽。
- `resistanceBuff value mult_positive property duration buffId`：对 `魔法抗性.电/热/冷/波/蚀/毒/冲/基础` 八个叶子路径施加同值增益（默认已含 `基础`）；不得把 `魔法抗性` 对象交给普通数值 Buff。`value` 为固定点数，`mult_positive` 为乘区倍率（参数名与 `BuffEffect` 的 `calc` 取值一致，2.2 即 ×2.2），二者至少给一个、可同时给出并共用同一 MetaBuff；`property` 指定单一抗性时只作用于该路径。Tooltip 中 `基础` 一律显示为 `能量`。
- `resistanceBuff` 正负双向：游戏存在负抗性设定，抗性为负即易伤（伤害 × `(100 - 抗性) / 100`）。`value > 0` → `ADD_POSITIVE`、`value < 0` → `ADD_NEGATIVE`；`mult_positive > 1` → `MULT_POSITIVE`、`mult_positive < 1` → `MULT_NEGATIVE`（`0` 表示抗性归零，负值表示抗性反转）。正向与负向分属两个乘区，可同时生效。`value=0` 与 `mult_positive=1` 视为未提供，不再当作无效值拦截。
- `toughnessBuff value duration buffId`：`value` 使用装备 XML 的 `toughness` 点数口径；运行时添加 `基础韧性系数 × value / 100`，不得对已含装备值的最终韧性系数再次乘算。
- `restoreToughness`：同时清零 `remainingImpactForce` 与 `impactDecayBaseForce` 并刷新派生显示；不改 `lastHitTime`，不撤销已进入的控制状态。

域注册表只保存 `BuffManager.addBuff()` 返回的外部 ID，不能保存 MetaBuff 内部 ID。完整参数、顺序与 Tooltip 约束见 [`data/items/消耗品_药剂.md`](../data/items/消耗品_药剂.md)。上述三个新战斗数值路径在 Flash 旅程通过前必须保持 `runtime-test-pending`。

### 礼包 `<rewardPack>` 与物品使用

`data/items/消耗品_礼包.xml` 是现役礼包目录；礼包必须声明 `type=消耗品`、`use=礼包`，并只在 `<data><rewardPack>` 描述领取内容，不再携带手雷投掷字段。普通自动抽取的 `<mode>` 支持三种值：`fixed` 逐项生成，`chooseOne` 按正整数 `<weight>` 选择一项，`independent` 按每项正整数 `chanceNumerator/chanceDenominator` 独立检定。每个 `<entry>` 必须有目录中真实存在的 `itemName`，并满足 `1 <= quantityMin <= quantityMax`；缺失物品直接删除，不得静默换成近似名称或货币。

礼包只能从角色构筑的背包总览显式“打开”。运行时先完成随机结果与 64 occurrence 待领取容量预检，再以同一事务消耗一个来源礼包、追加不可变领取批次、记录 `operationId` 回执并刷盘；未知写结果只按同一 `operationId` 查询，不重放打开。礼包产出若仍是礼包，只作为普通待领取物品交付，不递归自动打开。旧在线奖励按钮与 5 分钟任务已封存；圣诞树恢复旧系统“每次 Flash 运行可领五档”的会话语义，改用 `_root.帧计时器` 的本次运行帧时间，在 10–20、20–40、40–60、60–120 与 `>=120` 分钟五个窗口中分别幂等投送在线补给包Ⅰ–Ⅴ，并继续要求主线进度 `>28`。成功投送并强制存盘后，圣诞树必须用 strict `panel_request {panel:"loot",source:"reward_inbox",initData:<authority>}` 请求现役领取页；面板拒绝不回滚批次，玩家仍可从角色构筑的“待领取”入口继续。持久 `supplyKeys` 只保留当前进程 token 的最多五个窗口键，存盘切换不丢本会话幂等性，新运行首次成功投送时才以事务替换旧会话索引；token 的毫秒时间必须先拆为 AVM1 int32 安全段再编码，禁止直接对时间戳调用 `Number.toString(36)` 而把所有现代日期饱和成同一键。`#supplytime:<minutes>` 只调整该在线补给域的会话偏移，不改全局帧数、冷却或调度，也不清除本会话已经领取的档位。`node tools/validate-reward-packs.js` 固定校验 mode/字段形状、数量与概率边界、物品目录闭包、在线补给帧时间/五窗口/幂等探针闭包及旧手雷定义已迁空。

`playerChoice` 为玩家自选模式，`rewardPack` 只能含 `mode` 和 `poolId`，池内容来自 [随机自选礼包配置](../data/rewards/README.md)，不允许在 XML 内混入 entries。首次开包扣物并冻结候选，选定后才将物资写入 v2 暂存；两步分别复用同一持久事务与未知结果核对。当前只支持单包打开、2–4 选 1、无重抽；不会套用旧 v1 的 64 occurrence 批次上限。

### 平衡记录 `<balance>`

`<balance>` 不是战斗数据源，也不得形成第二份人工数值。武器只记录 XML `<data>` 中没有的公式输入与最小展示门，不复制 `level/weight/defence/hp/mp/damage/power/interval`；药剂则允许同步器写入派生输出和 `marketPrice` 对账副本，但禁止手工修改。AS2 战斗逻辑不消费它；展示层只允许从严格验证的武器 profile 生成最小 `balanceSummary`，不能让 Web 自行读取审计原文或推断状态。

**枪械 / 武器**：尚未上线的契约统一为严格 `formulaFamily=weapon + schemaVersion=1`，不兼容此前平铺/v2 或 runtime SHA 开发草案。item 根 `<balance>` 只保留容器身份、数字 `workbookVersion` 和 `<profiles>`；完整 SHA 只在工具注册表、规则表与外部审计台账保存一次。`data/data_*` 每个静态形态都要有独立完整 profile，保存八个公式输入、`status/displayEligible/inputDigest/auditRef`，缺 profile 禁止回退基础形态。条款、证据、预算和可选短备注存入不由 ItemDataLoader 加载的 `tools/cf7-balance-tool/records/weapon-balance-audit.xml`，runtime profile 必须由台账机械同步并逐字段对账。完整 schema、digest 和施工流程以 `tools/cf7-balance-tool/docs/agent-balance-record-design.md` 为准，取值判据及条款 ID 以 `tools/cf7-balance-tool/docs/weapon-balance-rulebook.md` 为准。公式最高权威仍是 `0.说明文件与教程/武器-技能数值-价格-合成表填写的参考公式（修改后请勿上传git）.xlsx`。

**药剂 / 食品**：使用 `formulaFamily=potion + schemaVersion=1 + formulaVersion=2` 的提案记录。人工真源是 `records/potion-balance-plan.xml`；工具必须从实际 `<effects>` 重建输入，生成 `records/potion-balance-audit.xml` 和 item 根最小 `<balance>`，并对来源等级上限、全量覆盖、工作簿快照、input/source digest 做反向检查。当前工作簿尚未正式登记 v2，所有记录必须保留 `authorityStatus=workbook-registration-pending`，不得提升为确认值。公式、产品域、数值表和退出条件见 [`potion-balance-rulebook.md`](../tools/cf7-balance-tool/docs/potion-balance-rulebook.md)。

**防具**：属于另一公式族，不因武器 v1 的不兼容决定而迁移。不要沿用枪械字段；防具平衡表的核心额外输入是 `extraWeightLayers`，`armorType` 仅在不能从装备位/用途稳定推断时填写，合法值为 `standard | glove | necklace`。

```xml
<balance>
  <armorType>standard</armorType>        <!-- 可选：常规/攻击手套/项链映射 -->
  <extraWeightLayers>1</extraWeightLayers>
  <formula>1</formula>
  <rationale>WL=1：合成装备，配方见 data/crafting/...</rationale>
</balance>
```

### 怪物标识 `<标识>`

`data/enemy_properties/*.xml` 每个敌人模板根层的 `<标识>` 是设计侧标注，运行时不消费，不进入战斗结算，也不能替代 `<data>` 里的面板数值。十个子字段 `阶段/档次系数/成长系数/攻速系数/攻击倍率/段数系数/速度系数/高攻低血防系数/霸体系数/高防低血系数` 一一对应 `0.说明文件与教程/武器-技能数值-价格-合成表填写的参考公式（修改后请勿上传git）.xlsx》《怪物大致面板》的 C~L 列：正算引擎是 `tools/cf7-balance-tool/packages/core/src/formulas/monsters.ts`，逆问题求解在 `monster-solve.ts`（**档次系数/成长系数/高攻低血防系数/高防低血系数 四项由 空手攻击、HP、防御 六项面板联立拟合**，经验两项只复算不判定），普查与写回走 `monster-flags` CLI，逐行查验与改数走 `data/monster-flag-table.csv` 全量表 + `monster-flags-table-apply`（改动只到数据 XML，不触发 SWF 重编）。
**速度系数 按移动速度区间定档、攻速系数/攻击倍率/段数系数/霸体系数 四项按动画与元件实测，这五项都不由面板反推**；阶段由首次出场关卡反查或人工判定。档次系数可由工具写盘，但人工权威优先 —— **人工权威里的格一律不覆盖**（普查与候选生成这条通道不覆盖；人工在下、走 `monster-flags-table-apply` 的表读回照改，落盘后那格改算工具自写）。观测五项（速度/攻速/倍率/段数/霸体）现在全部出自实测或定义档：2026-10-07 第十四批把最后一批人工标注的观测值按对照表 `data/monster-flag-human-recheck.csv` 换成实测值并重解其余四项，`阶段` 一列没动，所以人工权威剩下的主要是阶段，要让某格继续算人工只能手填台账 `claims`。人工权威 = `git show HEAD:data/enemy_properties/*.xml` 里已提交的 `<标识>` 过标识来源台账 `tools/cf7-balance-tool/data/monster-flag-ledger.json`（逐格摘掉工具自己写过的格 —— 反推写回与全量表读回写回**都算工具侧**，从表上搬回 XML 的系数不会把自己洗成永久人工权威；再并上台账 `claims` 里制作组手填点名的人工批次，`claims` 不由工具登记）∪ `data/monster-census.json` 的 `humanTierFactors` 点名的档次；只按 HEAD 判会自指 —— 工具写盘一旦提交，HEAD 里就全是工具自己的数，每行都像人工已打标（2026-10-07 塌表事故）。人工权威里那颗档次被同配置 `estimatedTierTemplates` 点名为当初的**预估**时，只摘 `档次系数` 这一项放回联立重算并写回，同一行其余人工权威标识（含 `阶段`）照旧钉住；判定「无需标识」的模板登在同配置的 `noFlagTemplates`。霸体系数 的观测判据（`击倒`/`倒地` 两段各自都有**生效**击飞代码且该段摆了元件才判可击飞，元件名与注释里的代码都不算；`被击` 的击退时长定长短，见 rulebook 第 10 节；整数档之上按面板 `韧性系数` 带小数位 —— 高于 20 时每 20 点加 0.1、上限 0.5，即工作簿 H34）。取值判据、阶段归属规则、四张查验表（全量 / 超范围 / 偏差大 / 人工表）、命令与写回格式合同以 [`monster-flag-rulebook.md`](../tools/cf7-balance-tool/docs/monster-flag-rulebook.md) 为准，当前完备度快照见 [怪物标识普查与面板反推可行性](../docs/怪物标识普查与面板反推可行性-2026-10-01.md)。魔神图的怪不需要标识，不为其补写。

### 装备插件条件战技

`data/items/equipment_mods/*.xml` 的插件支持根层 `<skillSwitch>`（与 `<skill>`、`<stats>` 同级），用于按宿主装备 `use` / `weapontype` 切换主动战技。命中分支时优先使用分支技能，未命名 `<use>` 是 default 分支，仅在无命名分支命中时使用；多个分支同时匹配时按 XML 顺序取第一个。根层 `<skill>` 仍可作为兼容回退，但有条件战技映射时建议把默认技能也写进 `skillSwitch` 的 default 分支，避免 tooltip 表达成多个可同时装载的战技。`skillSwitch` 只决定技能，不应用属性，条件数值仍走 `<stats><useSwitch>...</useSwitch></stats>`。完整写法与示例见 `data/items/equipment_mods/README.md`。

### 装备插件基础选档与确定性覆盖

`<stats><baseSwitch path="data.*">` 在 tier/强化结算后、任何插件尚未应用时读取宿主基础数据，只应用第一个命中的命名 `<value>`，无命名 `<value>` 为 default。它用于石英磨刀石这类“按改质前伤害类型补偿”的配额，其他插件的 `override` 不得反向影响其选档。`softOverride`、`override`、`lockOverride` 构成三层浅覆盖：前者覆盖宿主原值但让位于普通覆盖，后者在普通覆盖与 `merge` 后最终重申锁定值；因此低优先级暴击基线和高优先级物理锁定均不依赖插件槽遍历顺序。完整运算顺序、Tooltip 语义与 XML 示例见 `data/items/equipment_mods/README.md`。

近战切手技的运行时可配置面是武器 `data.switchstrike` 数值对象，现役字段为 `weightCoefficient` 与 `impactMultiplier`。插件通过 `merge` 写入，`SwitchStrikeCore` 以封闭形态表解释；XFL 时间轴只传定位器与形态名，禁止在 XML/XFL 重复公式或配置任意函数名。

`useSwitch` / `skillSwitch` 的无前缀 `name` 继续匹配宿主 `use` 与 `weapontype` 的联合集合。需要消除同名歧义时可写 `use:值` 或 `weapontype:值`：例如 `weapontype:手枪` 只命中精确子类，不会命中仅因 `use=手枪` 而共用装备槽的冲锋手枪和大威力手枪。`grantsUse` 同时进入无前缀集合与 `use:` 限定集合。Tooltip 必须隐藏内部限定符，显示为“装备类型：…”或“武器子类：…”。`stats.useSwitch.use` 分支除数值运算符外还可声明 `provideTags` 与 `requireTags`：前者仅在分支命中时提供结构，后者仅在分支命中时并入根层安装前置，并必须同时用于候选过滤、安装检查、缺失标签提示与拆卸依赖判定。

### 独头弹与双态霰弹枪

弹药插件通过 `stats.lockOverride.ammoConversion=slug` 选择独头弹，内置双态枪在根层 `slugForm` 声明独头外观，实例的 `value.slugMode` 保存目标形态。两者都按当前进阶的单丸基础威力 × 原分弹数 ÷ 4 取整，并把独头基础弹速提升至至少 80，再照常结算强化和配件。人物加成由射击流程处理。双态枪由武器变形键独立切换，开火即结束过渡，战技槽可安装其他插件。弹管、膛内弹和付费备弹继续归原长枪实例管理。专项回归见 `scripts/run-dual-870-tests.ps1`。

### 声明式子弹命中行为 `<hitBehavior>`

钛合金专用行为：`titaniumFireControl`使用`peak/durationFrames`刷新目标易伤，直接伤害固定为单段100基础物伤；`titaniumBloodPact`由所属战技动作生成`directPower/crumble/execute`快照，保留联弹段数，允许人物固定增伤，隔离毒、吸血、暴击及其他百分比附伤。击溃和斩杀仍各按一次有效目标结算，不按霰弹数循环；二者继续执行真实命中与敌方盾强门槛。参数与玩法约定见[钛合金施工记录](../docs/钛合金61反馈调整-施工与验收-2026-09-10.md)。

钛合金胸甲`lifecycle/attr_0/init/initParam`的`bloodCrumblePercent`、`bloodExecutePercent`采用百分数值（0.09表示0.09%）；`bloodPulsePowerRatio`是强化后固有生命负担的倍率（1表示100%），三项由`TitaniumSetRuntime`读取。常态血剑攻击仅在有效五甲专属盾破裂时投射，战技由自身动作身份提供资格。

武器运行时数据可包含 `<hitBehavior>` 对象；插件通过 `<stats><merge><hitBehavior>...</hitBehavior></merge></stats>` 写入。`ShootInitCore.generateBulletProps` 将该对象透传到子弹，`BulletQueueProcessor.settleHit` 仅在实际伤害结算成功且至少一个分段真实命中时按封闭 `type` 分发；联弹分段模型中 `scatterMissCount >= actualScatterUsed` 的全 MISS/直感结果不得挂载行为。该字段表达游戏行为，不得与既有视觉命中特效字段混用，也不得存任意 AS2 函数名或可执行字符串。

当前正式类型为 `grayGooPrimer`（读取端仍接受旧名 `toughnessVulnerabilityPrimer`）。字段为：`stackGroup`、`profileId`、`decayDelay`（停火后开始衰减的帧数）、`decayInterval`（逐格衰减间隔）、`maxStacks`、`hitStacks`、`breakStacks`、`milestoneInterval`、`damagePerStack`（小数倍率）、`crumblePerMilestone`（击溃的原始百分比数值）、`executeAtMax`（斩杀的原始百分比数值）与 `sameSourceOnly`。同一 `stackGroup` 内按 `(sourceUID, profileId)` 保存候选，最终易伤只取完整候选的 MAX，不跨 profile 拼接字段。命中在伤害管线前预测是否跨过节点，临时配给击溃/斩杀并重选 `DamageManager`；`DamageResult.hasActualHit()` 在击溃、斩杀和后置叠层三处统一排除普通 MISS 与联弹全段 MISS/直感，只有至少一段真实命中才兑现节点并实际增加层数。

灰蛊裂隙弹使用 18 格、6/12/18 三个节点、每格 1% 全队易伤；冲锋枪/大威力手枪/普通手枪每次有效命中分别增加 1/2/3 格，真实破韧追加一次本 profile 等价命中。基础档仅由冲锋枪完整使用，参数为 `decayDelay=90/decayInterval=10/crumblePerMilestone=1/executeAtMax=8`；大威力手枪分支显式锁定为 `90/10/0.1/5`，防止继承冲锋枪的自建自吃补偿；普通手枪是 `150/15/0.3/8`。节点分别在衰减到 0/6/12 格时重新武装。`ToughnessBroken` 只表示非刚体真实破韧；刚体越阈仅清槽、不发布。层数变化发布 `GrayGooStacksChanged(target, stacks, maxStacks, profileId)`，并同步写入 `target.grayGooStackCount/grayGooMaxStacks`。`useSwitch.merge.hitBehavior` 是深度 merge；追猎射击的六个发射点也必须从两把手枪属性透传该对象。

### 枪械水平击退速度 `<knockback>` 与枪种默认分档

武器 `<data>`（或形态层 `<data_*>`）可显式声明非负数字 `<knockback>`，用于控制发射子弹的 `水平击退速度`（即 `ImpactStateHandler` 在目标受击进入 `被击` 滑行态或倒地追击时传给 `_root.敌人函数.被击移动` 的水平初速度 `kb`）。它与控制韧性槽削减效率的 `<impact>`（击倒率，数值越小越容易破韧）完全正交。

`ShootInitCore.generateBulletProps` 通过 `ShootInitCore.calculateWeaponKnockback(weaponData, weaponType, extraParams)` 解析每发子弹的 `水平击退速度`，优先级如下：

- **显式覆盖优先**：若调用方 `extraParams.水平击退速度 >= 0`、`extraParams.knockback >= 0` 或武器 `weaponData.knockback >= 0`，直接使用该显式值（仅改 XML `<knockback>` 重启即生效，无需重编 SWF）。
- **枪种默认分档（未声明 `<knockback>` 时）**：
  - **手枪槽手枪弹系（默认 `14`）**：`use`（运行时 `weaponType`）为 `手枪` 或 `手枪2`，且武器子类 `weapontype` 为 `手枪`、`大威力手枪`、`冲锋枪`、`压制冲锋枪`、`特殊` 或未声明子类时，默认 `水平击退速度 = 14`。借用手枪槽的 `霰弹枪`、`突击步枪`、`发射器`、`压制机枪`、`反器材武器` 排除在外，保持默认 `10`。
  - **长枪槽冲锋枪系（默认 `12`）**：`use` 为 `长枪` 且 `weapontype` 为 `冲锋枪` 或 `压制冲锋枪` 时，默认 `水平击退速度 = 12`。
  - **其余长枪与非手枪弹系（默认 `10`）**：保持默认 `水平击退速度 = 10`。

该分档只作用于枪械射击属性生成层，近战刀剑（`BladeShootCore`）、切手技（`SwitchStrikeCore`）、手雷与技能子弹不经此函数，也不修改 `ImpactStateHandler` 或 `被击移动` 公共基建。对群共线挤压多判、穿刺顺风车多段与调参红线见 [冲锋枪错位竞争与双枪插件设计备忘](../docs/冲锋枪错位竞争与双枪插件-设计备忘-2026-07-13.md#17-手枪弹武器水平击退速度分档与对群挤压穿刺边界issue-195)；行为回归套件为 `powershell -ExecutionPolicy Bypass -File scripts/run-handgun-knockback-combat-tests.ps1`。

### 装备插件格展示词典

装备根层可用 `<allowedModTags>` 声明允许的插件挂点类别（逗号分隔）。缺省沿原规则；显式空值、畸形值、未列出的类别和无 `tag` 插件均拒绝，`blockedTags` 仍可进一步拒绝。目录筛选与安装提交共同使用 `TagManager` 的这条规则，不靠展示文案或列举当前黑名单推断“封闭改装”。`inherentTags` 只提供结构前置，不授予额外安装权限。

统合61五件和已有封闭改装规则的21件战术版武器仅允许 `等级校正`，并内置 `电力`；现役对应电脑芯片（等级需求−3）和成长的勋章（−10），同类别与单槽规则保持。Origin12、AA12、Vepr12战术版及零槽KING专用品保持原规则。`scripts/run-closed-mod-policy-tests.ps1` 从当前XML生成隔离夹具，核对完整插件目录、菜单/安装一致性和真实等级计算，不写真实存档或自动剥离历史配件。

`data/items/equipment_mods/*.xml` 的插件定义是档级、用途与定位的业务元数据单源。每个 `list.xml/<items>` 子文件根层必须显式声明 `<modGrade>low|medium|high|special</modGrade>` 与 `<catalogScope>armor|firearm|blade|fist|universal|underbarrel</catalogScope>`；文件名前缀只服务人类导航，运行时禁止据此推断。`catalogScope` 只用于 Web 目录分组，精确安装权限仍由每个 `<mod>` 的 `use/weapontype/excludeWeapontype` 与 `EquipmentUtil` 决定。

`data/items/equipment_mods/ui_presentation.xml` 是上述 ID 的受控标签/色号词典，以及插件格角色→符号、`tag`→默认角色的展示词典；它不得重新分配单个插件的档级或目录用途。`EquipModListLoader` 并行加载词典与子文件，向 `EquipmentUtil.modDict` 投影 `modGrade/catalogScope/uiGradeLabel/uiGradeColor/uiScopeLabel/uiRole/uiRoleLabel/uiSymbol`。角色符号采用 `形状-solid|outline` 受控 token；单个插件仅在 `tag` 默认角色不准确时声明 `<uiRole>` 覆盖，禁止填写任意 Unicode/HTML 符号。`EquipmentTuningService.modCandidates[]` 暴露档级/用途/定位/受控符号供候选树和紧凑瓦片展示，未知符号由 Web 白名单回退；`InventoryPanelService` 对松散插件材料附加 `modMeta`，安装规则和提交权威仍由 AS2 持有；wire 只携可用性 Boolean、数量、替换关系和有界原因文本，详见[装备配件规则](../docs/equipment-plugin-rules.md)。

`data/items/收集品_材料_插件.xml` 与 `收集品_材料.xml` 只维护库存、经济、图标和说明，不复制档级/用途/定位。构建门 `node tools/validate-equipment-mod-ui.js` 校验全部 mod、四档、六种 scope、全部现役 `tag`/角色/符号，并要求每个 mod 名称在 `data/items/list.xml` 引用的物品文件中恰好出现一次；其中插件材料文件的所有条目必须全部映射到 mod。特殊档原图错色视为美术流程问题，不参与运行时取色或兼容逻辑。

### 材料档案 authored catalog 与 legacy 字典

`data/dictionaries/material_catalog.xml` 是全量材料档案顺序、base type、受控直接用途、旧 UI 可见性与编辑摘要的 authored SOT。根节点 schemaVersion 固定为 `1`，并直接包含重复的 `<DirectPurpose>` 与 `<Material>`；加载方必须把 XMLParser 可能产生的 scalar/Array 两种形状统一归一为数组。

- `<DirectPurpose>` exact 子键为 `id/label/order/consumerEvidence`。当前受控 registry 包含 `system:equipment_tuning / 装备改装 / 0 / EquipmentTuningService` 与 `system:infrastructure_upgrade / 基建升级 / 1 / InfrastructureUpgradeUI`。未知 ID、重复 ID/order、非连续物理顺序或 consumer evidence 漂移均失败关闭。
- `<Material>` exact 子键以 `Name/typeId/legacyVisible` 开头；`typeId` 只允许 `equipment_mod|food|general`。只有 `legacyVisible=true` 才必须带 `legacyInformation`，反之必须省略；`authoredDirectPurposeId` 可重复且必须命中同文件 registry。字段缺失必须保持省略，禁止序列化为字符串 `undefined`。
- `<Material>` 物理位置就是 `archiveOrder`，不在 authored XML 重复保存第二个 order 字段。初始迁移严格保持旧字典 58 项原序，再追加 `data/items/list.xml` 中尚未出现的 166 项材料载入序；新材料追加在末尾以保留已发布的档案顺序。新增、删除或重排都必须先显式修改 catalog，不能由 Web、对象枚举或本地化名称自动决定。
- `equipment_mod` 当前精确等于 `data/items/equipment_mods/list.xml` 的 mod identity；食材来自 `消耗品_材料_食材.xml`，其余为 `general`。装备改装用途由 runtime mod metadata 机器派生，不在 catalog 重复 authored；只有 `强化石 / 二阶复合防御组件 / 三阶复合防御组件 / 四阶复合防御组件 / 墨冰战术涂料 / 狱火战术涂料 / 黑爪战术涂料` 七个经现役 consumer 证明的非 mod-metadata 例外 authored 同一个 `system:equipment_tuning`，且不得因此伪造 mod facets 或 `equipment_mod` type。
- `system:infrastructure_upgrade` 的材料集合只以 `data/infrastructure/infrastructure.xml` 中各级 `<Material><Name>` 为真源；当前为 81 个需求 occurrence、21 个 unique material identity。catalog 中这 21 项的 `authoredDirectPurposeId` 只是由 generator exact-check 约束的分类投影：集合必须与 XML 去重结果完全相等，所有 identity 必须命中材料 exact-set；连同装备改装七例外，当前 authored direct-purpose refs 总数为 28、registry 总数为 2。`flashswf/UI/平板电脑界面/LIBRARY/基建内容整体.xml` 只作为 `InfrastructureUpgradeUI` consumer evidence。sidecar 当前 schema 为 `cf7.material-dictionary-generated.v2`、producer 为 `material-catalog-producer.v2`；其顶层 `infrastructure` exact 为 `{path,consumerEvidencePath,materialOccurrenceCount,materialCount}`，并把两个输入的 digest 纳入闭包。
- 含该 direct purpose 的 v2 `materialDetail` 条件增加 `infrastructureUses[]`；其他材料及历史不含该 registry 的 v2 response 必须省略此键。项目 exact 为 `{infrastructureName,projectOrder,currentLevel,maximumLevel,levels}`，等级 exact 为 `{levelIndex,targetLevel,required,owned,missing,status}`，其中 `status` 只允许 `completed|current|future`。配置与物理顺序在 catalog snapshot 时从已就绪的 `_root.基建系统.nameList/dict` 冻结，缺失或不闭合时局部失败关闭；`levelIndex/targetLevel=levelIndex+1` 只认 `Level[]` 数组位置，不信任历史 XML `id`。详情读取 live `infrastructure[name]`，只投影已有自有键的已发现项目；未发现项目不得泄露名称。`owned` 沿用材料 snapshot，完成级 `missing=0`，当前/后续级为 `max(required-owned,0)`。Web 用这些数据替换重复的泛化“基建升级”行，显示逐项目、逐等级需求与缺口；仍为纯只读信息，不提供“前往基建”。
- 配方 category 的 authored order 仍只来自 `data/crafting/list.xml` 的物理 `<list>` 顺序，catalog 不复制第二真源。生成 sidecar 会绑定并列出该顺序，运行时 loader 必须在 keyed merge 前保存它。
- 配方所属菜谱/图谱：AS2 默认取 `materials` 里首个以"配方"结尾的物品名（如"基础家常菜配方""炉具料理配方"），烹饪面板据此把配方分到左列可抽出的菜谱条。仅当菜谱书本身不作为材料出现时，才显式声明可选 `book` 字段覆盖；正常不要在 `materials` 与 `book` 里重复写同一个菜谱名。
- 配方可选 `infrastructure`：基建等级门槛，**不参与消耗**。取值 `"设施名#所需等级"`（如 `"烹饪用具#3"` 表示烹饪用具已完工级数 ≥3，即烤炉可用），或同形字符串数组/`{name, level}` 对象。判定语义与 `_root.基建系统.检查基建等级` 一致；AS2 在 buildPlan 里逐条投影 `{name, appliance, required, current, met}`，`appliance` 取 `基建系统.dict[设施].Level[required-1].Description`，不满足时以 `infrastructure_locked` 阻断预览与提交（提交侧经 stateSignature + deepEqual 复核兜底）。快照配方行额外携带 `book` 与 `infrastructure` 数组，预览/acceptedPlan 携带同形 `infrastructure` 数组；这两个字段是增量投影——旧 asLoader 不回传时 Web 端按缺省降级放行（参照 hairdresser `portrait` 惯例），出现则必须严格合法。

`material_dictionary.xml` 现在是只投影 `legacyVisible=true` 的 `{Name,Information}` generated compatibility artifact；当前 58 条摘要、顺序和历史末尾无换行字节保持不变。`material_dictionary.generated.json` 是 manifest-last 审计 sidecar，绑定 generator 版本/哈希、全部逻辑输入、source digest、catalog/type/purpose/category 计数与 legacy 输出 SHA-256。

```powershell
# 只有维护者明确接受 generated diff 时才写；依次原子替换 dictionary、sidecar。
python tools/derive-material-catalog.py derive

# 发布、CI 与日常验证只执行纯读 exact-byte 检查，stale 时非零失败。
python tools/derive-material-catalog.py --check
python tools/test-material-catalog.py
powershell -ExecutionPolicy Bypass -File tools/test-material-catalog-release-policy.ps1
```

producer 对材料 exact-set、重复/未知 identity、未知 type/purpose、缺 legacy summary、legacy 58 前缀/摘要字节、mod/食材分类、六例外、基建 `67 occurrence / 21 unique` exact membership、category order、双次确定性与 tracked stale 输出全部 fail closed；focused test 另把初迁移的 `58+166` 具体顺序钉死，并证明后续非 legacy 条目的显式 authored 重排会按 catalog 物理序保留而不被 manifest/名称悄悄重排。任何接受的重排都必须同时审阅 catalog diff、更新迁移 ratchet 并显式 `derive`。producer 不解析自由文本生成用途，也不把动态来源回写摘要；发布流程不得先运行 `derive` 来掩盖 stale authored/generated diff。

### 长枪副武器 `<subweapon>`

长枪下挂 / 内置副武器使用根层 `<subweapon>`，与普通 `<skill>` 共享长枪特殊槽，不能并存。`EquipmentCalculator` 会把配件根层 `subweapon` 写入宿主 `itemData.subweapon`；`DressupInitializer` 装载长枪时读取 `subweapon` 并交给 `LongGunSubWeaponCore`，不会装入普通主动战技。

最小字段：`name`、`cd`、`power`、`capacity`、`reserveName`、`bullet`、`consumeMode`、`consumeTiming`。常用字段：`sound`、`split`、`diffusion`、`velocity`、`range`、`impact`、`damageType`、`magicType`、`powerMultiplier`、`initialLoaded`、`manualReloadAnimation`、`manualReloadBurden`、`clipCostPerLoad`、`fireCost`、`mp`、`hp`。

当前迁移语义：`consumeMode=onLoadGroup + consumeTiming=onReloadCommit` 表示 1 份 `reserveName` 支持一组 `capacity` 发；首仓由 `initialLoaded` 表达预装；R 联动补装与 F 快装都在换弹提交帧扣组弹药。逐发消耗武器使用 `consumeMode=onFire + consumeTiming=onFire + fireCost`。

重锤打桩机的内置联动模块由其唯一生命周期 `initParam.flamethrower` 声明，根层仍只保留一个锁定战技。控制器依据 Q 的实际机械阶段，在同一个运行态特殊槽中切换副武器补装与过载；这不开放普通配件的双特殊槽。模块复用 `LongGunSubWeaponCore` 的唯一已装弹药与物品镜像，枪锤联动只能经核对宿主/状态身份的 `consumeLoadedAmmo` 消费已付费组弹药，不能复制一份私有油量或绕过逐发库存/MP/HP成本。副射击阶段许可在请求与提交点复核，卸载只清理本人持有的状态和槽位。数值与具体玩法见[打桩机模型](../tools/cf7-balance-tool/models/pilebunker/README.md)。

### 分来源装填 `<overload>`

武器 `data.overload` 显式声明结构资格。`chamber` 是留膛发数（当前 0–2）；`ghost` 是原生幽灵配额（当前 0–2）；`reward` 为技能奖励超装开关，其上限随有效普通弹容变化。缺省为零，`reloadType=tube` 本身不授予超装资格。普通 `capacity` 不包含这三种来源，先按既有插件与取整规则求值。

插件只通过 `merge.overload.ghostLimit` 提高已有资格枪械的幽灵上限；运行时取 `max(ghost, ghostLimit)`、硬上限 2，并独立要求冲击连携启用。内构套件单独安装不能授予资格或替代技能。留膛、幽灵、奖励各占自己的配额；拆装或技能失效只收缩相应来源。装备注释由 `GunStatsBuilder` 在普通弹容数字后插入 `WeaponAmmoInfoBuilder` 生成的彩色 `+N`，按留膛青色、幽灵黄色、奖励紫色展示最终合成后的条件上限；不读取当前弹药或玩家技能状态，不逐件重复机制正文。技能要求与散布代价归「冲击连携」，完整规则与颜色图例归游戏帮助「基本操作」的装填章节。插件 `merge.overload` 保留简短上限及资格说明，不能输出原始对象或把合并值相加。具体名单以武器 XML 为准，改动后执行 `python tools/validate-weapon-ammo.py` 及 `scripts/run-weapon-ammo-data-tests.ps1`，覆盖真实 XMLParser、插件合并和运行时消费者。

`value.ammoState` 是 AS2 持久化弹药状态，`shot=capacity-实际总弹数` 继续兼容旧消费者，合法超装可令 `shot` 为负。状态分别记录留膛、幽灵、奖励、付费普通/留膛计数和原弹种拆包余额。旧 tube `reloadCount` 仅迁移一次，随后该字段只承载非 tube 枪械师战术回收；不可用它覆盖付费余额。HUD 只读投影，不修复或迁移业务状态。机制及散射口径见[散射度规范](../data/items/weapon-diffusion-guidelines.md)。

钛合金五甲合成弹药时，武器`data.ammoSynthesisMpPerRound`可声明固定正整数MP成本；当前仅钛合金P90声明3，仍受套装最低3MP与合法弹药包校验。其他枪械按当前弹药包基础价和改装后普通弹容折算，取整、储备与两槽调度归[套装ADR §6.2](../docs/钛合金61式装甲套装-玩法设计-ADR-2026-07-27.md#62-基础蓝弹守恒与p90额外发电)。该字段不改变弹容、库存换弹或射击返蓝。

### 联弹双层配置与补弹参数（2026-06-12 起）

联弹子弹名格式为 `"{模板前缀}-{单元体}"`（如 `横向联弹-普通子弹`），其弹壳/属性配置在 `bullets_cases.xml` 按全名查表。组合配置由两层声明在加载期派生（`ChainBulletConfigResolver`，挂在 `InfoLoader` 聚合之后、回调分发之前）：

- **模板层** `<chainTemplate>`：`prefix`（联弹前缀）+ 可选 `shell`（`xOffset`/`yOffset`/`simulationMethod` + `casingMap` 的 `entry: material→casing` 矩阵，弹壳按**武器机匣**决定：机枪系→重机枪弹壳族、手枪系→手枪弹壳族，横/纵散布方向不影响弹壳）+ 可选 `attributeOverride`（**仅替换单元体已声明的键**，如横向系霰弹式发射 pierceLimit 特判 2）。
- **单元体层**：在单元体自身 `<bullet>` 条目内声明 `<chainUnit><material>能量|加强|普通|无壳</material></chainUnit>`；材质未命中模板 casingMap（如 `无壳`）则该组合不派生弹壳。只需派生属性时可写 `<chainUnit/>`，例如冰冷、烈焰普通子弹。实际挂载的 `单元体-…` 由素材库导出。
- **合并契约**：显式 `"模板-单元体"` 条目始终优先，派生仅补缺（shellData/attributeData 按各自键独立判断）；movement 配置不可派生，必须显式（如 `横向拖尾追踪联弹-普通无壳子弹`）。
- **审计**：物品+配件数据就绪后，递归扫描全部 `bullet` 键（覆盖 `data`/`data_ice`/`data_fire` 等变体、lifecycle、skill、配件 stats/skill），未声明模板/单元体或弹壳未解析发服务器告警。**边界**：AS2 代码内嵌子弹名不在审计范围（新增时人工核对）；配件词缀经 `PropertyOperators.mergeString` 前缀保留拼接动态合成组合——后缀必须是已声明单元体，任意已声明模板组合即被全量派生覆盖。
- **武器补弹参数** `<fillrate>`（武器 `<data>` 内，可选；2026-06-12 起普及化为默认行为）：**缺省/`auto` = 默认**——纵向联弹按本次实际射击间隔（含枪械师点按/连按修正、配件改装后的运行时射速）生成整数分数 `分子=霰弹值-1`、`分母=ceil(间隔毫秒/每帧毫秒)`，通过 Bresenham 累加器在调度器有效间隔的第 `分母` 个更新 tick 补完；同 tick 内与下一发调度的先后顺序不作保证。高射速（有效间隔 1 tick，如 XM214）一帧补完；低射速（如磁稳贯穿弹改装后 interval 300ms+）率<1 隔帧补弹，2,3,2,… 的不均匀帧分布是预期行为。**正数 = 显式每帧补弹率**：允许小数，执行时向上定点化为 `ceil(fillrate×4096)/4096`，最小有效正数为 `1/4096`；低于该精度的配置仍按 `1/4096` 执行。技能等不经 WeaponFireCore 的直调路径无间隔戳 → 回退每帧 1 发旧行为。

#### 近战长枪联弹约束

`<use>长枪</use>` 且 `weapontype=近战|压制近战` 的武器，每个有效 `data*` 配置在继承基础 `<data>` 后，只要 `split>1`，有效 `bullet` 必须精确为 `近战联弹`。`data_fire*` / `data_ice*` 等变体缺失 `split` 或 `bullet` 时按基础配置继承后再判定。

该约束保证子弹工厂只创建一个联弹结算对象，避免 `近战子弹 + split=N` 被展开成 N 个独立对象、逐对象初始化并结算淬毒。它只把同一目标的一次多段命中从逐段满额毒收敛为一份满额毒，不改变 `近战联弹` 现有 `FLAG_NORMAL` 所对应的 100% 单次毒系数。静态门：`node tools/validate-melee-longgun-chain.js`。

### 情报字典、legacy txt 与 H5 JSON

`data/dictionaries/information_dictionary.xml` 维护情报条目的名称、排序、分页解锁值、加密等级与替换/截断规则。legacy txt 位于 `data/intelligence/<Name>.txt`，使用 `@@@PageKey@@@` 分隔分页正文；H5 正文位于 `data/intelligence_h5/<Name>.json`，每个 JSON 必须包含 `schemaVersion:1`、`itemName`、`skin`、`pages[]`，且 `pages[].pageKey` 必须与字典中的 `Information PageKey` 完全一致。

Launcher Web 情报面板不开放 WebView2 对 `data/` 或项目根的 fetch 权限，而是由 C# `IntelligenceTask` 精确命中字典项后读取固定目录 JSON，并校验最终 full path 仍在 `data/intelligence_h5/` 下。正式 runtime 入口通过 AS2 `intelligenceState` 只回每条情报收集值、解密等级和玩家名，C# 合并本地 catalog 后返回 `state` 小包；Web 点击目录项时再请求 `snapshot(itemName)`，H5 snapshot 返回 `contentMode:"h5"`、`skin` 与 `pages[].blocks`，锁定页不下发 blocks。H5 JSON 只允许白名单组件树和 inline token，内容中不得包含任意 HTML、脚本或事件属性；组件完整语义、逐篇手工创作流程和 KimiCode 使用边界见 [情报 H5 组件创作交接](../docs/情报H5组件创作交接.md)。

H5 数据门禁：示范/迁移期可运行 `node tools/validate-intelligence-h5.js --allow-missing`，正式全量门禁使用 `node tools/validate-intelligence-h5.js --strict`。批量迁移给 KimiCode 的自包含 prompt 由 `node tools/generate-intelligence-h5-prompts.js --batch-size 10` 生成；该工具只产出 `tmp/intelligence-h5-prompts/`，实际施工范围限定在 `data/intelligence_h5/`。创作层表达增强可用 `node tools/enhance-intelligence-h5-expression.js` 重新应用当前人工固化的示范组合；`幻层残响` 当前刻意保持生成基线，避免额外组件稀释原文本高信息密度。

### 专有名词词条（`data/glossary/`）

情报面板右侧「专有名词」tab 的数据源，随情报物品收集进度逐步揭示词条与词条页。所有解锁条件都写成 `requires` 条件数组（全部满足即成立，AND 关系）：

| 条件形态 | 含义 |
|---|---|
| `{ "item": "<物品名>", "minValue": n }` | 该情报物品收集进度 ≥ n（`minValue` 缺省 1 表示"已发现"，即 value>0） |
| `{ "minCollectedItems": n }` | 已发现的情报物品总数 ≥ n |
| `{ "decryptLevel": n }` | 玩家解密等级 ≥ n |

目录 `glossary_index.json` 是数组，每项形如 `{ "termName", "displayName", "requires" }`；`requires` 缺省或空数组时词条恒可见。前端把 `{name: value}` 的物品进度表与解密等级发给 `glossary_catalog`，后端按各条目的 `requires` 过滤，返回 `items` 与 `lockedCount`（不满足条件的词条被隐藏，前端只显示"另有 N 个名词待解锁"的聚合提示，不泄露名字）。

每个词条是独立 `<termName>.json`：`{ "schemaVersion":1, "termName", "displayName", "skin", "writerVoice?", "pages":[] }`。`pages[]` 每项含 `pageKey`、`requires`（同前述条件 DSL）与 `blocks`（与情报 H5 相同的白名单组件树，但当前由后端透传、不走 intelligence_h5 严格校验，创作时必须自觉只写白名单组件）。`glossary_snapshot` 返回所有已解锁页 `pages[]` 与 `lockedPageCount`（未解锁页数）。页按数组序渲染、可翻页；当一个物品不满足时其依赖页隐藏——多个条件可分别绑定不同物品，由此组成"交叉解锁"。

建议写作惯例：第 1 页 `requires` 为空、写"传闻级"短释义；物品专属条件在补录页使用；跨物品的交叉解锁用于深层/终局页。校验：`node tools/validate-glossary.js` 会核对物品名注册表、`minValue ≤ maxvalue`、每个词条至少一页免门槛。

### map_definition.json v2：地图内容与有限领域规则

人工真源为 `data/map/map_definition.json`；制作入口、完整约束和恢复语义见[地图内容工作台](../tools/map-workbench/README.md)。C# `MapDomainDefinition / MapRuleEvaluator / MapDomainService` 是同一验证与投影入口；Web 的数据 API 只是内存适配。旧 `map_panel.xml / map_catalog.json / task_npc_registry.json / map_hud_data.json` 及其加载、DataCache、生成步骤已退役；不能继续按旧 schema 制作或恢复旧加载器。

- `pages / pageOrder` 保存页面、图块、分层、头像和表现矩形；最多 32 页，没有固定四页准入。
- `locations` 保存稳定物理地点、唯一 `sceneName`、启用状态及 `visibleWhen / enterWhen`；页面的 `hotspots[].locationId` 只引用地点，不保存第二份场景名。复制页面重建表现 ID、复用地点／人物／驻点。
- `npcs` 保存稳定身份、显示名、现场检索名／历史别名与 `placementPolicy`；`placements` 保存人物、地点、`presenceWhen` 和可选真实实例绑定。地图头像不等于可交互 NPC。
- `rules` 保存有界条件树：`always / all / any / rule / chain / task / infra / flag`。任务／链／基建必须来自现役目录；目前世界 flag 注册集合为空，不能编造 `_root` 事实。未知事实不放行，循环、超深和越界拒绝。
- `assets` 记录真实解码后的静态 WebP 摘要、像素尺寸、格式、编码与来源。图块／头像可有最多 16 条按顺序命中的 `variants`；更靠前的条件未知时隐藏，不跳过未知分支猜测后续图片。
- `sceneBinding / worldBinding.runtime` 由作者内核根据真实 XFL／FLA 和已发布 SWF 来源闭包生成。运行时只验证发布 SWF，不依赖制作源文件。

任务端点仍只写该任务原有 JSON，不另建地图 taskBindings：

```json
{
  "get_endpoint": { "mode": "followCurrent", "npcId": "npc_example" },
  "finish_endpoint": { "mode": "fixed", "npcId": "npc_example", "placementId": "place_example" }
}
```

同一 role 迁移后删除旧 `get_npc / get_npc_hotspot` 或 `finish_npc / finish_npc_hotspot`；未迁移 role 保留原字段。固定驻点不在场时不可达；跟随必须在当前事实下唯一且真实实例就绪。旧任务空 hotspot 保留“任意同名现场”语义，不强行固定；已填写的 hotspot 按同一物理地点解析。任务增删、ID、前置、奖励、对白、`finish_remote` 均不属于地图编辑范围。显示名与旧头像检索名分别由同一 C# 人物身份生成，不把显示名当图片身份。

AS2 `MapFactsSampler` 提供链进度、正历史次数、按现役 `taskCompleteCheck` 采样的活动／交付状态、有限可接取状态、基建等级、四源场景和生命周期阻止原因；`tasks_finished > 0` 不代表可交付，链最大序号不代表之前全部完成。C# 通过仅 XMLSocket 的 `map_domain` 返回 snapshot v4；会话／内容／事实 revision／scene epoch 及 AS2 执行前同帧复核共同拒绝迟到导航。纯内容应用后重启。C# `StageAdmissionCatalog` 读取关卡 XML，`StageAdmissionTask` 根据当前角色事实裁决显示与进关。

同一 `StageInfo` 可沿用旧 `UnlockCondition` 与 `AltUnlockCondition` 的任选一条语义，或使用只有一个根条件的 `<UnlockRule version="1">`。新旧字段混写会使目录加载失败，空字段也算混写。`stageCleared` 按关卡和难度读取已成功结算的记录。地铁和彩蛋入口的目的地和固定难度由 `data/stages/entry-policies.xml` 指定。

委托任务可在任务 JSON 声明 `"require_stage_unlock": true`，使实际进图与选关地图共用目的地的解锁规则。非挑战模式下的选关修改器可以放开地图门槛，委托自身的等级和契约金条件仍在进图时检查。

`node tools/audit-map-taskmarkers.js`、`node tools/audit-map-avatar-visibility.js` 和 task catalog 的端点校验均调用同一 C# `validate-content`，不各自保存名称、别名、阈值副本。

### task-catalog.json schema（派生产物，禁手改；WS6 事件日志/任务树）

`launcher/web/modules/tasks/task-catalog.json` 仍由 `tools/derive-task-catalog.js` 从 **`data/task/*.json` + `data/task/text/*.json`** 派生，`prepare-launcher-release-assets.ps1` 自动执行。端点引用校验与 NPC 显示名调用同一 C# 地图域；不再读取 NPC registry。它是原任务源的只读展示投影，消费方仍为 Web 任务面板“事件日志”tab（`fetch('modules/tasks/task-catalog.json')`），不是运行时任务／导航权威。

静态任务目录与成就的任务引用闭包固定排除 `agent_tasks.json` / `agent_text.json`：两者是玩家/Agent 运行数据，文件存在、缺失或损坏均不参与发布派生，也不能覆盖正式文本或补齐正式任务引用。地图端点校验走 `validate-static-content` / `MapTaskCatalog.LoadStatic` 的相同范围。运行时 `MapTaskCatalog.Load` 与 AS2 的共享/按存档增量加载保留原有语义；存在但损坏的运行源仍由运行时验证，不创建空占位文件，也不把历史运行任务转为正式任务。

形状：`{ version, taskCount, tasks:{ "<id>":{ id, chain:[name,seq|null], type, title, description, npcName, stageReq, itemReqs, rewards, req:[前置id...], hasGetConv, hasFinishConv } }, chains:{ name:[id...按seq升序] }, chainsUnsequenced:{ name:[id...] } }`。`req`=get_requirements（前置任务 id），供图表视图画前置依赖连线 + 算拓扑深度（约 +3KB；多数任务 0-1 个前置）。

**不含**：对话文本本体（留 AS2，catalog 仅持 `hasGetConv/hasFinishConv` 布尔；点「接取/完成对话」时 `replayDialogue` 按需回传【单任务】对话文本行 `lines:[{speaker,sub,text}]`，web 内联展开纯文本、不关面板）、`finish_remote`（写路径权威字段留 AS2）、`conditions`（cur 是运行态读数须 AS2 现算，detail 回 `conditions:[{label,cur,target}]`；catalog 不带）。

**任务接取优先级 `priority`（可选）**：默认 `0`。同一 NPC 在同一时刻存在多个可接任务时，运行时按 `priority` 降序选择；优先级相同则保持 `data/task/list.xml` 合并后的加载顺序。该字段只影响 NPC 点击接取顺序，不改变 `get_requirements`、任务链进度或 Web catalog 拓扑。

**场景调度板字段（可选，运行时权威）**：`dispatch_board` 为字符串或字符串数组，声明任务归属的调度板 ID；`dispatch_order` 为板内升序权重，缺省 `9999`；`dispatch_kind` 为表现分类，当前正式使用值为 `story`；`dispatch_replayable:true` 允许任务完成后以“已结案·复盘案例”继续留在板上。复盘进入关卡不重新 AddTask，因此不会重复触发任务奖励和完成对白，关卡内常规收益仍按关卡自身规则处理。这些字段由 AS2 `TaskPanelService` 直接读取，不进入派生 `task-catalog.json`。调度板 snapshot 只暴露已接取、当前可接取或已完成且可复盘的归属任务；进入关卡时必须再次校验任务仍归属该板，并满足“任务进行中”或“已完成且可复盘”之一及首个关卡完成需求有效。`contract` / `mode` 等长期玩法分类仅保留设计空间，未实现前不得只靠改数据启用。

**任务对白分层字段 `mission_briefing`（可选）**：用于关卡入口反复播放的战前简报，与一次性 `get_conversation` 和结果型 `finish_conversation` 隔离。内容只能描述目标、路线、限制、撤离规则和已公开威胁，不应包含关卡中才揭示的伤亡、背叛、首领或结局。调度板任务不会回退读取 `get_conversation`，缺字段时显示“暂无任务简报”；既有委托副本为兼容旧数据，暂时按 `mission_briefing` 优先、`get_conversation` 回退。`tools/derive-task-catalog.js` 对 `$` 引用执行同等文本闭包校验，但不把对白本体写入 catalog。

**任务 `conditions` 字段（可选，2026-06-11 判定层共享）**：`[{type, params, target, label, sinceAccept?}]`——与成就共享 `ObjectiveEvaluator.rawOf` 的 9 类指标（枚举单源 `tools/lib/objective-types.js`，两 derive 共用）；`label` 必填（面板直显）；`sinceAccept:true` 仅限单调类型（killTotal/economyCount），AddTask 拍基线进 `requirements.condBase` 走窗口语义；derive-task-catalog build gate 全量校验（economyCount 白名单单源 / taskFinished 闭包+禁自引用 / 布尔型 taskFinished·itemOwned 的 `target` 必须=1（rawOf 返 0/1，>1 永不可达）/ itemOwned `count`≥1（count=0 时 containTaskItems 恒真=错误达成）/ chainProgress 引用须为**有序号链**且 `target`≤链最大 seq（无序号链永不写 `task_chains_progress`）/ **条件死锁=单调 AND-OR 不动点**——按运行时真实语义建模（`taskAvailable` 接取门控只查 `get_requirements`，链序号不约束完成顺序）：任务可完成 ⇔ get_requirements 全可完成 ∧ taskFinished 引用可完成 ∧ 每个 chainProgress 存在**任一** seq≥target 候选可完成（析取，环检测表达不了 OR）；基线集与带条件集之差 = 条件死锁，逐任务报阻塞条件；只证无结构性死锁不证可完成。回归矩阵：`node tools/test-derive-task-conditions.js`（23 合成用例）。与老字段（关卡/交物/持有/特殊）合取判定，缺省零成本。**运行态回包**：`taskDetail` 实时回 `conditions:[{label,cur,target}]` + 权威 `satisfied`（web 详情缓存只固化静态字段，conditions/satisfied/finishNavigable 在缓存命中时后台复查就地修补，防旧进度/按钮态永久陈旧）。设计：docs/任务成就-判定层共享-设计-2026-06-11.md。

`replayDialogue` 防剧透硬门控（服务端权威，AS2 `TaskPanelService.handleReplayDialogue`，不依赖前端隐藏按钮）：接取对话仅 active(`tasks_to_do`)/finished(`tasks_finished>0`) 才回，完成对话仅 finished 才回，否则回 `error:"locked"`（绝不吐对话本体）。web 渲染对话行经 `PanelTooltip.convertAS2Html` 真·标签+属性白名单清洗（DOM 重建，丢弃未知标签/事件属性，防 `$PC`→存档角色名等玩家可控输入造成 XSS）。图表视图同口径只画已接取节点、未接取详情遮罩（防剧透）。

派生时校验（失败 → build exit 1）：`title/description/get_conversation/finish_conversation` 的 `$` 引用必须命中文本全集，任务 ID 不重复、链序号不冲突；地图条件和结构化端点调用同一 C# 检查。旧空 hotspot 保留任意同名现场，不强迫所有多驻点人物固定选址。干跑：`node tools/derive-task-catalog.js --check`。
**进度叠加**（哪些已完成/进行中）不在本目录——走只读命令 `taskTreeState` 实时读 `_root.task_chains_progress`/`tasks_finished`/`tasks_to_do`（存档态可变，绝不缓存进目录）。详见 [task 系统 AS2 内存驻留审计](../docs/web-task-panel-WS6-事件日志任务树-设计-2026-06-09.md)。

### 地图头像的表现坐标

v2 的人工坐标位于 `pages.<pageId>.staticAvatars / dynamicAvatars`，每项包含稳定表现 ID、`placementId`、`hotspotId`、`relX / relY / w / h`、`visibleWhen`，静态头像另有 `assetUrl`。位置相对地点表现矩形左上角；图块变更由 C# 重算关联 hotspot 并集，头像随地点移动。室友的 `kind:"roommateGender"` 保留动态事实适配，未知性别不猜测图片。

`avatarSources` 中的原 XFL crop／symbol 信息只作导入来源参考，不拥有另一套现役坐标。`map-avatar-source-data.js` 是薄 API，由 C# 启动投影重建所需源记录；不要直接编辑该 JS。普通地图只渲染，工作台通过同一内核维护坐标和素材。

`MapManifest.markers[*].rect` 不作为生产位置权威；实际渲染从 slot 的显式尺寸／偏移与当前 hotspot 矩形计算。导出检查可使用 `node tools/export-map-manifest.js`，该工具先取得同一 C# Web 投影，再加载生产展示 API，不发布数据副本。既有理科教授／文科老师的跨边界视觉债务仍保留在生产 QA，不能通过放宽地图规则掩盖。

### 怪物头像 Pilot 审计 schema（非生产）

`tmp/portrait-pilot/*/source-choice-data.json` 使用 `cf7.enemy-portrait-source-choice-candidates.v1`。每行键为 `portraitRef::source`，每个 duplicate/conflict 来源使用由 `portraitRef + swf + symbolName + orphan` 派生的稳定 `sourceCandidateKey`；来源候选仍是同一身份的替代真源，不是 `variantKey`。可定位候选绑定 `rootCharacterId / renderCharacterId / renderStrategy`、FFDec XML/GIF 与代表帧 artifact；无 symbolName orphan 固定 `renderable=false / unrenderableReason=orphan_without_symbol_name`。

人类导出 `cf7.enemy-portrait-source-choice-decisions.v1`：每行 exact `{status,sourceCandidateKey,notes,updatedAt}`。`selected` 必须绑定一个 `renderable=true` 候选；`manual_maintenance` 必须令 `sourceCandidateKey=null` 且备注非空。验证回执为 `cf7.enemy-portrait-source-choice-receipt.v1`，不写生产资产，选中项后续仍投影为 `portraitRef + default`。

已由人类确认的换皮复用使用 `cf7.portrait-pilot-identity-alias-receipt.v1`。回执必须同时绑定来源身份的人审决定、目标身份已验证的 framing-guidance 与无模型高分辨率 render，记录稳定 `sourceReviewKey / targetReviewKey`、复用原因、目标 frame/crop、显式排除项和 controller/artifact 摘要；来源与目标不能相同，目标必须已有冻结的人类选择。该回执只证明后续 consumer 可把来源 `portraitRef` 显式指向目标身份，固定 `productionReady=false / productionWrites=false`，不得直接修改 XML、生产 manifest 或把未列入复用关系的来源异常一并吞掉。

`tmp/portrait-pilot/*/representative-closure.json` 使用 `cf7.enemy-portrait-representative-closure.v1`，只汇总冻结的人审回执、高分辨率人工框选直渲染和异常队列摘要。`representative_visuals_resolved_source_choices_pending` 要求代表集 12/12 eligible 有可追溯视觉结果，同时 3 个 source blocker 继续不可签名；该状态不授权全量 campaign、consumer resolver 或 promotion。

`tmp/portrait-pilot/*/portrait-inventory.json` 使用 `cf7.enemy-portrait-campaign-inventory.v1`。先逐 consumer 应用敌人可选 `portraitRef` / 战宠可选 `PortraitRef`，默认分别取 enemyId / `Identifier`，排除战宠占位 Identifier `默认`，再按最终 `portraitRef` 合并 `enemyIds / petIds / petIdentifiers`。每个 identity 记录 `variantKeys`、原始 `sourceClassification`、`sourceResolution=unique|human_selected|manual_maintenance|source_choice_required|missing`、全部来源和唯一 `selectedSource`；duplicate/conflict 的 `human_selected` 必须绑定冻结的 source-choice receipt，仍不生成产品 variant。`inventoryDigest` 覆盖完整 inventory，`sourceDigest` 覆盖 consumer XML、资产映射、选源决定/回执、代表集 closure 和 controller 源码。

全量有界 shard 继续使用 `cf7.enemy-portrait-feature-refinement-candidates.v2 / P3_FEATURE_REFINEMENT`，并增加 `sourceEnvelope.mode=bounded_full_campaign_shard` 与 `campaign`。`campaign` 固定记录 inventory digest、确定性选择策略、shard/source-group 大小、已选 identity、排除集合、`resolutionAnomalies` 和预期 A/B job 数；review key 仍为 `portraitRef::default`。可运行行必须精确命中 linkage 根首帧唯一命名 `man`，`linkage_root_fallback` 在 campaign 中非法。`unclassified` 只表示由视觉模型从像素推理人形头部或非人身份特征，不允许按文件名或几何中心猜测。当前 profile 的高分辨率合同为最小 1024 真源裁切、最多 4096 保留母版、最大 16384 中间全帧；它不授权生产写入。

没有 ExportAssets linkage、但能从 FLA/XFL 装载时间轴与 SWF `PlaceObject` 的帧号及 twip 平移精确对应到怪物根时，使用 `cf7.portrait-pilot-xfl-embedded-source-closure.v1`。该闭包必须继续定位根首帧唯一实例名 `man` 并直接渲染它，记录 XFL/SWF 双映射和 receipt；外层怪物根、血条/等级层和 root fallback 均禁止。若素材只存在内部零件命名空间、没有可实例化敌人根，则不得把零件或相似单位头像冒充来源。

campaign profile 的几何合同还必须满足可实现性不等式：对每个 framing mode，`minimumRenderedFeatureLongAxisOccupancy` 与 `minimumRenderedFeatureShortAxisOccupancy` 均不得大于 `1 - 2 × mustIncludeSafeMargin`。原因是 `mustIncludeBox` 必须包含 `featureBox`，而 crop 又在 must-include 外保留该安全边距；超过这个上限时任何模型坐标都无法通过。该矛盾必须在 `prepare-shard/check-shard` 阶段拒绝，不能消耗模型重试后再发现；失败 profile 与 attempt 只作工程负例，不进入人类偏好 atlas。

人审反馈校准的当前累计版本为 `cf7.portrait-pilot-human-feedback-calibration.v9`，并保留 v2–v8 控制器闭包供历史报告复验。它绑定原 `review-data`、完整 decisions、human-review receipt、已验证 framing-guidance、确定性重渲染、方向修正与 supersession 证据，并保留原始备注、真实框选几何和扩容估算。当前闭包为 203 条当前人类偏好（86 pass / 116 adjustment / 1 source）和 112 条按 `reviewKey` 确定性去重的几何框选；内部主体 17 项最终为 11 pass / 6 guided adjustment，`敌人-dude` 的旧 C06 `wrong_subject` 只保留为负例，后续 C03 pass 是唯一当前决定。`adaptiveScaling.humanReviewPageLimit` 继续为 `null`；最近 35 个同类首轮身份为 27 pass / 8 revision，在 `expectedRevisionBudget=6` 下下一批建议 26 项、预计复议 `5.942857`，不能继续沿用上一轮 96 项估计。身份规模调整不自动提高进程并发：selection-only 当前基线 Luna Max / Fast6，精确 localization 为 Luna Max / Fast3，两者单进程 600 秒；并发 8 未授权。

累计偏好图当前使用 `cf7.portrait-pilot-human-preference-atlas.v9`：在 v8 完整图后追加 17 项最终人类接受面板，闭合 203 条当前标签、112 条框选几何和 C06→C03 supersession 负例。v8 的 compact retrieval 只覆盖 186 条旧状态，v9 manifest 已移除 `modelAtlas / modelAtlasRetrieval`，禁止继续发送该过期紧凑图；下一次模型施工前必须从 v9 完整 atlas 重新确定性派生 compact retrieval，并再次证明 patch 严格减少、当前候选与历史偏好分开发送以及父 atlas/controller/artifact 哈希闭合。

最终来源排除使用 `cf7.portrait-pilot-source-exclusion-closure.v1`，只允许把 inventory 的真实 missing 集合与运行时可实例化证据逐项对账。当前 221 个 consumer identity 中 219 个有来源；`敌人-Serpent` 只有 enemy property 与 save-repair allowlist，`units.json`、`asset_source_map.xml`、FLA/SWF ExportAssets 均无可实例化敌人根，FLA 中 `Serpent/*` 仅是 ArmsArius 使用的内部肢体零件；`敌人-不知火舞` 有“不考虑实装”注释且命名素材只位于 `flashswf/unused`。两项均固定为“实现前排除、未来实装后重新做来源与人审”，不得复用 ArmsArius 或 unused FLA 冒充成品。该闭包只把 `actionableMissingSourceCount` 降为 0，仍固定 `productionReady=false / productionWrites=false`。

缺失命名 `man` 的来源救援使用 `cf7.enemy-portrait-internal-subject-rescue-candidates.v1`。每个 `reviewKey=portraitRef::variantKey` 必须绑定怪物 linkage 根、精确 SWF/XML、内部 `DefineSprite` 的 sprite/frame、分层复杂度、显示路径与预览 artifact；复杂度固定为 `candidate_recall_prior_only`，已知 UI 路径硬排除，根 MovieClip fallback、提前矢量导出和生产写入均为 false。Luna A/B 输出 `cf7.enemy-portrait-internal-subject-rescue-selection.v1`：逐行闭合 `select|none`、候选白名单、`subjectLikeness`、连贯单位、UI/特效/武器否定标记、1–5 个可见身份特征、置信度与理由；模型报告 `cf7.enemy-portrait-internal-subject-rescue-model-report.v1` 必须保留不同 PID/role prompt、进程退出与 artifact，并固定 `automaticPromotion=false`。人审输入为 `cf7.enemy-portrait-internal-subject-rescue-review-data.v1`，不得应用模型预选；最终 `cf7.enemy-portrait-internal-subject-human-decisions.v1` 要求每个身份显式选择白名单 candidateId 或 `none + null`，同时绑定 source/manifest/model/review digest。该人工决定只冻结内部主体 sprite/frame，仍不授权 SVG、头像构图或 production promotion。

若更晚人工复确认需要替换同一 canonical 内部主体决定，旧批次不得假装仍指向当前文件。必须保留字节完全一致的旧决定归档，并用 `cf7.enemy-portrait-internal-subject-reconfirmation-receipt.v1` 同时绑定 `decisionsBefore`、新 canonical、归档副本、旧/新 candidateId 和未变更行数；后续反馈闭包只允许对该精确路径做哈希等价 supersession。当前 `敌人-dude` 为 C06（仅下肢）→ C03（完整紫色人形）的实证；旧 C06 继续作为 negative evidence，但只有 r194 C03 pass 可进入 production。

缺失 `man` 的后续来源解析按“外围根帧只作身份参考 → 内部 MovieClip 分层召回和视觉对应 → MovieClip 全失败后才检查根帧实际放置的 Graphic”执行。复杂度只能提高召回率；多模态判定至少要确认候选与参考主体对应、构成连贯可识别单位并排除 UI/武器/特效。Graphic 不得通过全库裸 Shape 相似度猜测，必须绑定根帧 `DOMSymbolInstance/PlaceObject` 路径、帧号与矩阵，并以编译 Shape/连通主体证据复核后送真人验收。定位适配器允许在人工决定之后拒绝“近乎纯色且近满填充的实心矩形”这一客观非主体类型，但不得据此自动采用 Luna 候选；必须用单项复核器保留其余决定并要求真人重新点击。

锁帧定位的方向输出使用 `cf7.portrait-pilot-feature-selection-orientation.v2`。它在原 `featureLabel / framingMode / featureBox / mustIncludeBox` 之外逐行闭合 `orientationAction=keep|flip_x`、`orientationReason` 与 `orientationConfidence`；当前 canonical 方向为主体朝右。坐标始终属于未翻转的锁定候选，`flip_x` 只能由版本化 renderer 在 crop 后、512/80/48/32/WebP 派生前执行。方向渲染仍使用 `cf7.portrait-pilot-render-report.v4`，但必须增加 `renderer.orientationPolicy`、逐行方向字段、`orientationSummary`，并同时绑定基础 renderer、版本化 wrapper 和模型报告 artifact；A/B 可各自决定方向，分歧不得静默合并。A/B 方向一致也不等于方向正确：若人类证明源图已朝 canonical 方向而两路仍共同 `flip_x`，后续反馈必须记录为 `model_flip_false_positive`。ArmsArius `e19-c01/f1` 是当前实证，r129 的二次镜像只恢复原方向，不能反推源图本来朝左。

`wrong_pose` 人工重选帧数据使用 `cf7.enemy-portrait-frame-reselection-candidates.v1`，决定与回执分别使用 `cf7.enemy-portrait-frame-reselection-decisions.v1` / `cf7.enemy-portrait-frame-reselection-receipt.v1`。数据必须精确绑定父 candidate/model/render/review/decisions/human receipt、所有 PNG/SVG 候选和 reviewer 闭包；父轮所选 candidateId 进入 `rejectedCandidateIds` 并在 UI/verifier 双重禁选。`selected` 决定绑定 candidate PNG hash、SVG hash 与 frame；`expand_search` 必须清空候选并写备注。若扩帧后由人类指定 `动作标签 → 库元件 → man`，`prepare_action_frame_reselection.py` 必须先验证扩帧回执，再把 FLA 标签层的动作帧与人物层同帧 `DOMSymbolInstance[name=man]` 对齐，并以 SWF XML 的 `FrameLabelTag + named placement + DefineSprite` 独立复核角色 ID 和帧数；数据新增绑定 FLA/SWF/XML、FFDec 版本/命令、动作路径及全部旧候选，旧候选整组否决时须全部进入 `rejectedCandidateIds`。禁止只信 FLA 库名、退回首帧 `man`/linkage root，或复用旧几何。回执只接受人工帧选择，固定 `modelGeometryDiscarded=true / localizationRerunRequired=true / productionWrites=false`，不能把新帧与旧 featureBox 拼接。

维护者给出“动作状态 + 精确内部库元件 + 内部帧”时，可由 `prepare_exact_action_frame_directive_v1.py` 处理没有实例名 `man` 的内部时间轴，但这不是一般性放宽。controller 必须从 linkage root 同时验证 XFL 动作标签起帧、该帧的唯一目标库元件、库元件到 SWF `DefineSprite` 的映射、SWF `FrameLabelTag` 起帧、XFL/SWF 内部总帧数一致和目标帧范围，并绑定 exact PNG/SVG 与全部旧候选；任一映射不唯一即 fail-closed。后续 `prepare_frame_reselection_localization_directive_v2.py` 仍输出标准 P3 manifest/localization view，只在 `intentPolicy.orientationDirective` 记录 `source=verified_human_exact_action_frame_directive`、`action=keep|flip_x`、`applyAfterOriginalSpaceCrop=true`。人类方向不得被 Luna A/B 共识覆盖；`cf7.portrait-pilot-human-orientation-conformance.v1` 必须绑定 manifest/model/render 与 controller，证明 proposal、independent-review 和 renderer 均服从该动作，固定 `productionWrites=false`。

真人选帧后的定位适配仍复用标准 P3 candidate manifest、`cf7.portrait-pilot-localization-views.v1`、方向模型报告与 render report，不引入可绕过验证的新 schema。`prepare_frame_reselection_localization_v1.py` 的输出必须逐项绑定已验证重选回执、所选 candidate PNG/SVG、精确 SWF 帧、控制器和累计 `humanPreferenceCalibration`；唯一 review row 必须与 receipt 的 `reviewKey/candidateId/frame` 一致，并写明 `oldModelGeometryConsumed=false`。定位 view 只从所选高分辨率帧生成，旧 proposal/independent-review 的 `featureBox/mustIncludeBox` 不得进入新 manifest、prompt 或 renderer。

人类明确“当前帧可用，问题仅是黑底需转透明”时，不得伪造 `wrong_pose` 换帧；独立后处理使用 `cf7.enemy-portrait-black-matte-candidates.v1`，决定与回执分别为 `cf7.enemy-portrait-black-matte-decisions.v1` / `cf7.enemy-portrait-black-matte-receipt.v1`。数据必须绑定父 candidate/model/render/review/decisions/human receipt、proposal/independent-review 的原始 4096px supersample、源 SVG、版本化 controller/reviewer 和每个输出 hash。当前 v1 公式固定为 `v=max(R,G,B)/255; m=v^gamma; A'=A*m; RGB'=RGB/m (m>0)`，只能使用记录的 gamma 候选，在 4096px 层处理后以 LANCZOS 派生 512/80/48/32；逐候选必须记录黑底预乘 RGB 的 mean/max absolute error，最大值不得超过 `2/255`。人类 `selected` 决定同时绑定 candidateDigest、4096px 与 512px hash；`refine` 必须清空候选并填写调参备注。该支路固定 `currentFrameRetained=true / noModelCall=true / productionWrites=false`，人审通过也不等于 production promotion。

人工先框选再改朝向使用 `cf7.portrait-pilot-guided-orientation-render-report.v1`。它必须同时绑定原 human-review receipt、framing-guidance receipt 和 `cf7.portrait-pilot-human-framing-render-report.v1`，只允许对冻结框选的高分辨率 supersample 执行明确人工备注授权的 `flip_x_after_human_crop`；重新派生 512/80/48/32/WebP，并以最终 master 对人工框选 master 的水平镜像做预乘 RGBA MAE。方向变换不得退回模型初框，不重复计算一条人类 adjustment，也不授权生产写入。

视觉校准派生 shard 不改变候选身份或模型 schema，而是在 `sourceEnvelope.humanPreferenceCalibration` 增加人类偏好图谱。历史 `cf7.portrait-pilot-human-preference-atlas.v1..v7` 依次绑定动态多轮 receipt、guided orientation、supersession 与分阶段并发；当前 v8 再追加最新五条 pass。`coverage.statusCounts`、`passAnchorCount / guidedCorrectionCount / orientationOnlyCorrectionCount / guidedOrientationCount / anomalyCount` 必须逐键闭合；更晚的人类决定构成当前状态，被取代的错误决定只能作为单独的负例证据可视化，不能继续计入当前标签。guided orientation 只替换同一 guided correction 的最终图，不能把同一 adjustment 重复计数；`source / wrong_pose / wrong_subject / variant_mismatch` 也不能丢弃。atlas 区域不是候选，不得提供当前行 candidateId 或坐标，也不构成模型训练声明。

当完整 atlas 的纵长视觉输入造成明显超时或注意力稀释时，可由版本化 compact controller 派生 `cf7.portrait-pilot-model-atlas-retrieval.v1..v3`。它不得删除或改写完整 atlas 闭包：全部原始 receipt/render/controller artifact、当前累计标签统计、supersession 证据和 source digest 继续保留；新增 `modelAtlas` 只作为单次模型调用的确定性检索视图。当前 v3 规则固定为“全部 pass 锚点 + 最新已解析人审状态的 adjustment + 全部 anomaly + superseded negative evidence + 全量标签聚合统计”，并要求 `latestResolvedStateIncluded=true`。`modelAtlasRetrieval` 必须绑定父 manifest、最新回执、完整/紧凑 atlas 尺寸与 32×32 patch 计数，证明 patch 严格减少、示例不是当前候选、完整 atlas 不随每个模型请求重复发送、`productionWrites=false`。r118-v2 绑定 144 标签，将 20,709 个 patch 减为 6,313，并确定性选择 45 个 review key。运行时附件 1 必须是脱离历史合成图的当前四行候选，附件 2 才是该检索视图；不得把一个角色切成头/身多个无上下文碎片来规避视觉输入限制。

两阶段 campaign 的逐行锁帧使用 `cf7.portrait-pilot-selection-lock.v1`。它必须同时绑定候选 manifest、完整 A/B model report、controller 与每个锁定候选 artifact；确定性规则顺序固定为“非 `none` 风险标记更少 → confidence 更高 → proposal 稳定并列规则”。锁帧只接受 candidateId，不接受第一阶段的 feature/must-include 几何，也不得读取当前留出集真人目标坐标。第二阶段观察窗使用 `cf7.portrait-pilot-localization-views.v1`：逐行绑定 selection lock、源 review-data、所选 `sourceHighResolution`、候选 hash、真实像素裁切和最多 2048px 的 `0.1` 归一化网格图；`normalizedCoordinatesMatchCandidate=true`、`humanTargetGeometryExcluded=true` 与 `productionWrites=false` 缺一不可。localization 模型只能沿用锁定 candidateId，最终仍需独立 A/B、确定性高分辨率 render 与真人 reviewer。

若完整第二阶段运行失败，但每个 role/batch 的 attempt-1 最终消息均已 transport-complete、schema-valid、锁定 candidate 闭合，且拒绝原因只有最终 feature occupancy，可用 first-answer recovery 生成 `cf7.portrait-pilot-feature-model-report.v1` 的受限人审输入。控制器必须按最早首答确定性取证，禁止按结果挑选；保留 `strictFeatureOccupancyAccepted=false`，逐项列出 occupancy violation，并区分 `fullProcessExitAndOrphanEvidenceAvailable` 与已绑定的部分进程证据。该报告只能供版本化 human-review renderer 生成真人候选；不得冒充严格模型运行成功、不得自动接受艺术结果，也不得改变全局 profile。r121 的实证为 12/12 首答、24/24 锁帧、23/24 方向一致，7 个 role-row / 5 个 identity 只因 occupancy 进入人审，且 3/12 缺完整进程退出证据。

标准高分辨率渲染触发 MAE 失败后，隔离诊断使用当前 `cf7.portrait-pilot-feature-fidelity-diagnostic.v2`，历史 v1 只保留复验。诊断必须覆盖当前 shard 的全部 proposal/independent-review 路径，绑定 manifest、model report、基础 renderer、alpha policy、任何 occupancy human-review recovery 与版本化诊断 controller，逐行保留真实 MAE、半透明占比、实体核心 IoU、重心距离和是否满足表示差条件；状态固定为 `diagnostic_only / productionReady=false`。诊断只负责定位差异，不能自行放宽全局 MAE，也不能替代后续 render report 或人审。

若超限不是二值 GIF alpha 表示差，只允许额外生成 `cf7.portrait-pilot-near-threshold-rasterization-evidence.v1`。它必须精确绑定 `reviewKey + candidateId + frame + roles`，全局 MAE 仍为 8，单行只允许不超过 8.25，并同时满足 alpha MAE≤2、alpha bbox 坐标差≤1px、alpha≥128 核心 IoU≥0.98、归一化核心重心差≤0.002、双向 1px edge recall≥0.99；所有阈值和真实值写入 report。该证据只证明矢量/栅格形状对应并允许送真人评价，不证明像素门全局通过或艺术接受。r124 只绑定独狼 `e22-c01/frame 1` 的 A/B 两路。

高分辨率报告仍使用 `cf7.portrait-pilot-render-report.v4`。默认每行必须通过绑定候选回缩后的预乘 RGBA MAE；若 FFDec GIF 的二值 alpha 无法表示精确选帧 PNG 的源半透明，报告可增加 `fidelityComparison.representationException`；若使用上述近阈值证据，则必须在 `fidelitySummary.exceptionPolicy/exceptionRows` 逐项复制精确 binding、阈值和实测形状指标。first-answer occupancy 人审恢复必须另写 `occupancyRecoverySummary`，只允许模型报告中已列明的 role-row，其他行仍走严格 occupancy。精确帧像素量超过 Pillow 默认阈值时不得设为无限；当前适配器把轴向上限钳到 `maximumSourceFrameDimension≤16384`，另以 `maximumSourceFramePixels=min(maximumSourceFrameDimension², 240,000,000)` 约束面积；`renderer` 记录 `maximumSourceFrameDimension`、`maximumSourceFramePixels` 与 `pillowDecompressionBombLimit`，基础 renderer 调用期间还会临时包住共享 `Image.open`，在 `.convert()` / `.load()` 前按图像头尺寸拒绝超限帧，并在 `finally` 恢复 opener 与 Pillow 阈值。所有例外都只证明候选对应并允许打开真人页，不是艺术通过、全局阈值放宽或 production promotion；r125 的 48 行中 41 行严格 occupancy、7 行精确人审 occupancy 恢复，46 行主 MAE、2 行独狼近阈值对应。

### 共享头像资产（通用 promotion 包 / Team 与 Arena 消费者）

敌人 consumer 的默认 `portraitRef` 是 `data/enemy_properties` 中敌人节点本身的稳定名称；只有多个 consumer 明确共享同一身份时，才用可选 `<portraitRef>` 覆盖。战宠同理以 `Identifier` 为默认值、可选 `PortraitRef` 覆盖。因而“15 个 XML 文件没有重复写 `<portraitRef>` 子节点”不是缺失；inventory 必须按这套默认/覆盖规则派生并把最终 `portraitRef + variantKey` 写入证据。

`launcher/web/assets/enemy-portraits/manifest.json` 当前使用 `cf7.enemy-portrait-manifest.v1`，主键为 `entries[portraitRef].variants[variantKey]`。只有 `variant.status=human_accepted` 可暴露 `subject.svg / subject.pngFallback`；`pending_human_review`、`excluded_unimplemented` 与 `identity_alias` 都不得指向未签名的新主体。`aliases` 只接受已验证的 identity-alias receipt，并必须防止环；别名 entry 只登记目标，resolver 从清单顶层别名表跳转到目标的 `human_accepted` variant，调用方显式 variant 优先于 alias 的 `variantKey`。每个现代 variant 绑定透明裁切 SVG、精确人审 512px PNG、原图回退与决定/render/vector 来源；文件名按内容哈希生成，清单 `manifestDigest` 闭包全部条目和来源。`subject.preferredFormat=svg|png` 是首选格式顺序的唯一显式权威；promotion/checker 必须从 SVG 字节重算 `embeddedRasterCount/isRasterHeavy` 并拒绝字段漂移。纯矢量保持 SVG-first；任何含嵌入栅格的包装 SVG 一律 PNG-first，`isRasterHeavy` 只记录其体积/数量风险而不另行决定顺序，不能用“扩展名是 SVG”冒充矢量收益。

当前冻结通用包由 `promote-enemy-portraits-v1.py` 的 subjects-first / manifest-last 全量入口与 `promote-arena-portrait-supplement-v1.py` 的基础摘要绑定增量入口共同验证；manifest 单文件替换是唯一运行时权威切换，不宣称整目录或多文件事务原子。随仓 immutable evidence 由 353 条显式 artifact path、211 条 digest-bound selected-master 派生记录和一个逐 blob 校验的 25 项 raw sidecar 组成；显式与派生合计 564 条（560 条 `tmp/portrait-pilot` 生产证据 + 4 条 tracked controller provenance），supplement 又把基础 manifest/receipt 的原始字节压缩内嵌到 closure，避免 clean checkout 依赖 ignored tmp。`test-evidence-only-full-build-v1.py` 必须在 base exact-fileset 清理、pack/materialized cache 清空并改用 base-cleaned basis root 后仍完成 supplement，且进程内 promotion build/check 路径 564/564 全消费、不触达 live tmp；它显式跳过四个历史 verifier 子进程，因为父进程 audit hook 不会继承，后者由真实 normal supplement promotion 与 standalone checks 独立覆盖。subjects fileset 只允许 runtime 引用与 runtime manifest 的 17 条显式 preserved evidence（12 条 orientation-only + 5 条 SVG reconstruction basis；后 5 条与最终 runtime SVG 重叠）；evidence pack 的 `preservedSubjects` 只含前 12 条。最终 442 个唯一 runtime 引用与 preserved 的 exact union 为 454，disk/tracked 也为 454，extra/missing 均为 0，未声明 stale/orphan 会被清理或拒绝。设置 `CF7_PORTRAIT_EVIDENCE_ONLY=1` 后执行两级 `check` 必须在没有 tmp provenance 的情况下通过。manifest digest `EFDBD928…06E5`、receipt digest `17FC0D9B…0EDF`、supplement closure digest `C70B03A8…8AD3`、base manifest digest `EED4D8DC…01D0`：226 identity / 227 variant / 221 个全 variant 已接受 identity / 222 个 `human_accepted` variant / 2 个 `pending_human_review` / 1 个 `excluded_unimplemented` / 2 个回执别名。两个 pending 精确为 `敌人-Serpent`、`敌人-黑无常索命`；内部主体 17 项已全部进入现代 SVG/PNG 路径。新增 Arena 五项保留逐项人审与方向来源，`敌人-锡蒙利范围光环发生器` 只以签名 alias 指向 `敌人-锡蒙利::default`，不得复制或伪造主体。它完整保留原 98 identity / 99 variant 的 Team 子集，其中 98 个 variant 已接受、`不知火舞` 仍明确未实装。每个现代 variant 的 `provenance.orientationAction=keep|flip_x` 必须与 `subject.svg.flipX`、SVG 内部变换标记及 `subject.pngFallback` 的真实像素朝向一致；不得只翻 SVG 或 PNG 其中一路。FFDec 源若含自闭合空 `<filter/>`，promotion 必须剥离对应引用并在 `subject.svg.compatibilityTransforms` 与 provenance 中登记，否则 Chromium 会把有效 `<use>` 画成透明；resolver 还会在 SVG onload 后做小尺寸透明像素检查，全空时顺序降级到 PNG。

promotion 的基础方向解析区分 `direct_model_orientation`、`explicit_correction_orientation`、`explicit_human_post_crop_flip`、`selected_model_orientation_inherited_after_human_crop` 与 `legacy_orientation_unassessed`。普通 `cf7.portrait-pilot-human-framing-render-report.v1` 只冻结未翻转源空间中的人工 crop，本身没有 `orientationAction`；若该 adjustment 选中了 proposal / independent-review，就必须继承所选模型行的方向并在人工 crop 之后执行，不能把“人类重新框选”误解为 `keep`。显式 guided-orientation 继续优先于继承值。全量方向复核闭合后，最终生产 provenance 只允许 `production_visual_audit_model_verified_keep` 与 `explicit_production_orientation_human_audit`，并在 `orientationAudit` 中保留源生产动作和相对变换。`cf7.portrait-orientation-propagation-audit.v1` 必须逐项验证 action、SVG 与 512px PNG 三者闭合；基础 r210 digest `0D6B0C7F…22C3` 覆盖当时 217/217，三类 mismatch 均为 0，`legacyVisualAuditRequired=0`；r220 digest `1A10ECD4…DC2A` 是后续 222 项历史快照。当前 r221 绑定最终 production manifest 与当前 promotion controllers，digest `DDC843A4…0576` 覆盖 222/222：178 个模型闭合保持、39 个真人方向裁决、4 个尾批真人 pass 与家用机器人 1 项显式 `flip_x`，三类 mismatch 与 legacy 仍全部为 0。新增项不伪装成 r210 已审对象，r210/r220 均不得继续冒充 current。

生产包方向全量视觉复核使用 `cf7.production-portrait-orientation-visual-audit-manifest.v1` 与 `cf7.production-portrait-orientation-visual-model-report.v1`。输入只能是最终 production 512px PNG，canonical 目标为主体视觉轴朝 viewer-right；武器、特效和留白不得覆盖可见解剖朝向。控制器把 217 项分成最多 8 项的 28 组，以 Luna Max / Fast6 执行 A/B 两套独立盲审并保留 56 个完整进程回执。只有 A/B 都建议 `keep` 且最低 confidence 至少 `0.75` 才可记为 `model_verified_keep`；双 flip、方向分歧、ambiguous 或低置信度都必须进入真人页，模型报告固定禁止生产写入。当前 report digest `CB6EF3AE…68F4`：178 项模型一致保持、11 项 A/B 一致建议镜像、28 项分歧/含混/低置信度。

方向真人页使用 `cf7.portrait-orientation-human-review-data.v1`，只包含上述 39 个风险项，并把完全相同的 production PNG 同时展示为“保持当前”和 CSS 水平镜像的 512px / 80px 对照；不得预选。导出 `cf7.portrait-orientation-human-decisions.v1` 必须精确绑定 `batchId/sourceDigest/modelReportDigest/reviewDigest`，包含 39 个唯一 `reviewKey` 的 `keep|flip_x`、逐项时间及 `complete=true`。r204 review digest `D4555C91…1FA0` 已由回执 `15828B45…243` 闭合为 34 keep / 5 relative `flip_x`；相对镜像精确作用于 `ArmsArius`、`忍者BOSS`、`忍者兵`、`汽车炸弹`、`重盾骑士` 的当前生产像素，不能解释成覆盖底层绝对动作。promotion 必须保留旧审计的 434 个素材绑定 / 432 个唯一文件；r202 控制器或 live manifest 已演进时，只能显式提供 artifact-supersession receipt `12D8EF1F…865D` 使用字节相同的冻结副本，禁止静默跳过历史哈希门。

消费者使用 `portraitRef + portraitVariant`；无显式 variant 时取 alias `variantKey` 或 `defaultVariant`。武装 JK 必须同时提供 `orange / white`，Host/AS2 稳定 `portraitVariant` 优先于旧 snapshot 的本地化 `schemeStatus` 兼容桥。`portrait-resolver.js` 对外以 `EnemyPortraits` 为消费者无关入口，并保留 `PortraitResolver` 同实例兼容别名；当前生产真源为 `cf7.enemy-portrait-manifest.v1`，同时只读兼容历史 `cf7.team-enemy-portrait-manifest.v1`。schema 切换只能由 promotion/controller 完成，消费者不得就地改写 manifest。加载链先按 `subject.preferredFormat` 排 SVG/PNG，再尝试另一主体格式、调用方旧图和一次性 `pet_locked.png`；旧 manifest 缺首选字段时，仅对 `SVG≥2MiB 且至少为 PNG 8 倍`的主体采用 PNG-first。manifest transport 每次调用至多一个 in-flight；失败清 Promise 并按 250/500/1000/2000/4000ms 封顶退避，冷却内 fail-soft，不把一次瞬时失败永久缓存为 null。dev harness 只可通过 `CF7_PORTRAIT_ROOT / CF7_PORTRAIT_LEGACY_ROOT / CF7_PORTRAIT_LOCKED_URL` 投影文档根，异步结果必须用 DOM request token 拒绝过期回写。边框、氛围底色、地面光晕与 theme 属于 `entity-portrait-art` Web presentation，不写入透明主体或 provenance manifest；`team-portrait-art` 仅是 Team 兼容 class。

佣兵不伪装成怪物 `portraitRef`。`merc-portrait-renderer.js` 对外暴露 `MercPortraits`，只消费只读外观投影 `id/gender/height/face/hair/equips` 与 `assets/dressup/manifest.json`，固定从战斗 rig 的 `空手站立` 生成胸像快照；旧 Host 缺字段时按 AS2 兼容规则归一为女、女性默认脸型、空发型和空装备，显式男值仍保持男。快照 key 使用规范化 face/hair、去强化后缀并映射槽位的 equipment 与渲染参数；LRU 默认同时受 96 条和估算 12MiB 双上限约束。同 key 的并发请求共享一个 job、每个 mount 持有独立活订阅；最后订阅者释放即取消排队或活动 renderer，任一异步 tick 异常都必须销毁 renderer、释放并发槽并 settle。`clear` 先作废 DOM token/订阅再显示回退，迟到结果不得复活旧卡；加载或渲染失败显示领域无关剪影，不得生成或回写佣兵战斗权威。

Arena 定制赛目录以 `units.json.spritename` 作为消费身份，按 exact case-sensitive identity 去重；标准、堕落、爬升卡片及右侧对手明细中的怪物同样按 roster `type/spritename` 进入 `EnemyPortraits`，佣兵进入 `MercPortraits`。定制目录中的 `主角-*` 不是怪物 manifest 债务：派生目录 v2 从各单位 `data.gender/face/hairstyle` 与 11 个装备字段生成只读 `portrait.kind=dressup` 投影，目录和已选阵容行均按单位 ID 进入 `MercPortraits`。当前 450 条单位记录形成 217 个唯一消费身份，其中 3 个主角模板全部可走纸娃娃，余下 214 个怪物身份全部命中通用包，因此合计 217/217 ready、0 显式回退；通用包另核对 222 个已接受 variant 的 444 个 SVG/PNG 绑定（442 个唯一文件）。旧 `敌人-lady` 已统一为具有人审资产的 exact identity `敌人-Lady`，不再计作素材缺口；`敌人-锡蒙利范围光环发生器` 通过签名 alias 解析到 `敌人-锡蒙利::default`。隐藏警报卡不得挂载或预取对手头像，避免从 DOM/网络泄露身份；完整密度固定为每排 2 张识别卡，并在卡内按实际阵容顺序展示最多 4 个单位小头像，超出部分用 `+N` 表意；紧凑密度为每排 3 张速览卡，仅显示同一头像组首项。密度切换只改变可见投影，不得重新抽取阵容或发起 Host preview；两态都保留对手数、等级与经济语义。该 `217/217` 只证明当前目录与资产路由闭包；目录增长必须同步审计基线，素材增长必须继续绑定真人接受与 manifest provenance。

### 使用模式

```actionscript
// 异步加载
ItemDataLoader.getInstance().load(
    function(data:Object):Void {
        // data 为合并后的物品数组
    },
    function():Void { trace("加载失败"); }
);

// 已加载后直接获取缓存
if (loader.isLoaded()) {
    var data:Object = loader.getData();
}
```

---

## 7. 军阀 vNext 契约与 Slice 1～6

`launcher/web/modules/minigames/warlord/src/strategy/**` 现包含 TypeScript `MapDefinition / WarlordScenario / MapVisualDefinition / OrganizationDefinition / EncounterDefinition` v1 的归一化、严格静态/语义校验、索引、拓扑指标和摘要。它不是 `data/warlord/` 的正式 XML schema；Demo 1 九节点教程与 Demo 2 八十节点候选均由受校验 Map/Scenario/Visual 配置驱动 `createGame`、地图访问、AI、Three/DOM 和 replay adapter，Organization 与目标节点 Encounter sidecar 继续分别冻结编制和实际交战距离。

- Map/Node/Edge/EncounterProfile 引用使用最长 160 字符的 opaque string ID；合法字符为 ASCII 字母、数字、`.`、`_`、`~`、`-`，不得把 `"007"` 数值化。
- `nodes` / `edges` 接受单项或数组输入，归一化后才校验；未知字段、未知 schemaVersion、重复 ID、无向重复边、自环、未知节点、空图、断图及 `attackWidth > garrisonCapacity` 全部 fail closed。
- 失败只返回稳定 `{reasonCode,path,params}`，不把开发者错误句子直接显示给玩家。
- 规则定义不含 `x/y`、theme 或模型锚点；规则与 presentation 分别生成 SHA-256 digest，MapVisualDefinition 以 nodeRef 严格闭合地图节点。
- 9 节点 Demo 1 与 `demo2-thick-x-80` 都进入通用 parser/index 和运行时地图选择；约 24 节点桥接及 96/128 节点压力夹具仍只证明各自的解析/拓扑合同，不把合成夹具冒充产品地图或真人性能证据。
- Scenario schema 保存 opaque faction 引用、固定 turnOrder、初始控制与驻军；Slice 4 的 `GameState` 已泛化为 N 阵营，并保存对称 `allied / neutral / hostile` 关系矩阵、VictoryGroup 与 Commander。Demo 2 固定四阵营、三个胜利组、四名指挥官：玩家使用真实主角；`boss-pact-a = 吴豫 / Itinerant / cardId 111`，`boss-independent = 袁望 / Surveyor / cardId 113`，`boss-pact-b = 阎凝儿 / Gazer / cardId 112`。吴豫与阎凝儿同盟；袁望是政治独立势力，但本局与其余三方关系均为 hostile。
- Demo 2 地图由四角各 14 个本土节点、16 个争夺臂节点和中央 8 节点工业环组成。导航按中文搜索/告警和六节点窗口投影，Three 使用三级 LOD、路线批处理与 overview instancing；AI 只经受预算约束的局部命令枚举器生成候选，不扫描整图笛卡尔命令集。

Slice 3 的 `src/data/organization-manifest.json` 是当前 Web runtime 的编制真源，构建时与 `src/data/organization.ts` 规范化结果逐字节摘要闭合：

- UnitTemplate、TaskGroupTemplate、FormationProfile 均 exact-key；未知字段、ID/引用、非安全整数、负值或非法 divisor 全部 fail closed。
- 当前 OrganizationDefinition 共 11 个 UnitTemplate：8 张普通兵卡继续进入底栏和生产目录，cardId `111/112/113` 是三张唯一指挥官卡，只能由 Commander ledger 重建，不能普通排产。实现常量固定为 `CARD_IDS=11`、`PRODUCTION_CARD_IDS=8`；当前 `organizationConfigDigest` 为 `sha256:7FBBFE6B24592A7356B6AC9CACB14D49803FBA2214D8A9FFBD71599211114DA3`。
- `data/merc/pets.xml` 的军阀分类同步登记 `111=吴豫/敌人-Itinerant`、`112=阎凝儿/敌人-Gazer`、`113=袁望/敌人-Surveyor`；Height 分别取登场单位数据 `175/180/180`，三者 `KPrice=12000`、`IncreasePrice=0`、`Unique=true`。它们是卡牌与 AS2 roster 的合法战宠投影目录项，不因此获得普通排产权。
- 每个存活 member 恰好属于一个 active CommandElement；TaskGroup 只保存 member 引用和 Formation，不复制 `PieceState`、HP、身份或位置权威。
- Demo 1 member 的 `commandLoad/deploymentSize/apContribution=1`，TaskGroup `commandLoadDivisor=1`，以保持 Host v1 `pieceIds.Count` 与新三量一致。非 1 divisor 在 Host wire 升级前不得用于产品场景。
- `line/column/wedge/shield/grid` 复用既有战斗阵型语义引用与 slotRoles，不保存像素、Three 坐标或 AS2 出生坐标；当前 fresh Action 产品桥仍按每方统一阵型投影，逐成员 DeploymentPlan 属于后续扩展。
- runtime manifest 与 replay 都必须绑定 `organizationConfigDigest`；旧 replay 缺摘要拒绝，旧 frozen state 只有在整个 organization 缺失时才可确定性补 singleton，畸形 present sidecar 不迁移。

Slice 3.1 的 `src/data/encounter-manifest.json` 是三档距离真源，身份固定为 `demo1-encounter-distance / warlord.encounter-distance.v1`，规范 LF 字节 SHA-256 固定为 `sha256:6D94E0ABCA11BE5AE1574219D30E4E8E1E3890293496FB2192E081AB24DFE29E`：

- profile catalog 只允许 `encounter.near / near / 180`、`encounter.medium / medium / 360`、`encounter.far / far / 650`；未知 profile、重复档位、数值越界或 profile/档位/数值错配全部 fail closed。
- MapDefinition 必须以 `encounterDefinitionRef` 绑定定义，每个节点必须有 `encounterProfileRef`；构建出的节点同时保存解析后的 `distanceBand/spawnDistance`，但作者配置不在每个节点重复写裸数值。
- Demo 1 九节点精确覆盖为总部 near、双方补给/经济 medium、中央三节点 far；目标节点决定交战距离，起点、Formation 与兵种不改写它。
- Demo 2 复用同一冻结 profile catalog；其 80 个 runtime 节点逐一保存 `encounterProfileRef/distanceBand/spawnDistance`。Host 按独立 exact 目标目录重算，未知节点、缺 sidecar 或 profile/档位/距离错配均在启动 AS2 前拒绝。
- GameState encounter sidecar 精确保存 `definitionId/rulesVersion/configDigest`；尚无稳定 config digest 的仅是 Demo 2 Scenario/Map 战略 authoring，不包括已稳定的 Organization 与 Encounter 定义。其临时 Host 权限边界是 exact `scenarioRef + rulesVersion + mapId`，不得冒用 Demo 1 digest，也不得把浏览器自报摘要称为已验证。
- 旧 v1 只有在整个 encounter sidecar 与所有节点 encounter 字段都缺失时兼容为 `far/650`；任一新字段 present 后的缺失、未知、错配或摘要漂移必须拒绝，不能半迁移。
- 本纵切不包含通用 `scenePoolRef/directorRef/EncounterBudget`；这些字段与正式 XML 映射保留为后续扩展，不属于本轮 Slice 5 fresh-world 产品桥放行范围。

Slice 1 已允许一种窄 GameStage 形状：根仍直接包含 `SubStage`，不增加 `<SubStages>` wrapper；文件必须只含一个 `<SubStage id="..." driver="Warlord" scenarioRef="..." />`，三个属性必须是 exact own-key set，opaque 值匹配 `^[A-Za-z0-9][A-Za-z0-9._~-]{0,159}$`。该 Warlord SubStage 不得出现 `TimePools`、`TimePoolRef`、`BasicInformation` 或其他 Action 字段。Host 当前只接受 catalog 中的 `warlord_tutorial_v1` 与 `warlord_demo_02_v1`，两者各有独立 GameStage XML；AS2 `StageInfo` 内部索引包含两关，但默认 Web Stage Select 不暴露它们。Slice 6 只允许固定 `catalogId=warlord-game-stage-test` 的测试菜单目录选择 Demo 1/2，未知值回落生产目录；正式入口留给 Slice 7。无 `driver` 的旧 SubStage 继续按 Action 解释；混合 Action/Warlord、未知 driver 与多个 Warlord 均 fail closed。

外层 wire 使用 exact 六键 binding：`schema=warlord.stage-outer-binding.v1` 加 `runId/subStageId/scenarioRef/callId/revision`；terminal 与 attempt 分别使用独立 schema，且未知字段一律拒绝。outer `not_started` 是本父 GameStage 的吸收性启动失败，后续 terminal/attempt 都按 late event 拒绝，不得保留 binding 重试或创建 revision+1/new callId。Suspended/Unknown 只保留冻结诊断事实，同样不可复活。这里不得与 inner Action `battle_start` 的 definitively `not_started` 混淆：后者仍允许玩家回到原战略态重新选兵，AI 只收束一次。

Slice 5 的 inner Action 合同不修改战略 battle request，也不再建立 lease。Host→AS2 命令 exact own-key set 为 `task/action/binding/encounter`，其中 `task=cmd`、`action=warlord_action_encounter_start`；binding 使用 `schema=warlord.action-encounter-binding.v2`，exact keys 为 `schema/outerRunId/encounterId/requestId/inputDigest`。`warlord.action-encounter-control.v2` 的 roster 以 `projectionKind=player_avatar|pet_projection` 分流；真实玩家主角固定为 `commander.player / character.player-avatar / player / cardId 83`，控制侧只允许 `blue|red|none`，三名 Boss 仍经 `pets.xml` 投影。主角头像另由 Host 绑定 `warlord.player-avatar-portrait.v1` tuple，只允许 `gender/face/hair` 与 `head/body/hand/leg/foot/neck` 六个装备槽；Web 经共享 `MercPortraits` 消费，拒绝 URL、战斗属性或浏览器自报外观。战斗快照另冻结 `encounterProjectionKind=player_avatar|pet_projection`，结算 presenter 必须据此保留真实主角/纸娃娃身份，不能由 cardId 83 重建为精锐狙击。AS2→Host terminal message 的 exact own-key set 为 `task/payload`，其中 `task=warlord_action_encounter_terminal`；payload 使用 `schema=warlord.action-encounter-terminal.v2`，exact keys 为 `schema/outerRunId/encounterId/requestId/inputDigest/status/reasonCode/result`，status 仅 `completed|not_started|unknown`；`completed` 必须带 object result，其余两态必须 `result=null`。binding/terminal 均无 `leaseGeneration/leaseToken/worldGeneration/worldToken/teardown`，任一未知字段拒绝；Host 只校验、关联和幂等，不能改写 terminal，Web 只消费 accepted terminal 做一次战略提交。若父退出时存在 active Action slot，AS2 仍可独立发送 exact `{task:"warlord_action_encounter_cancelled",payload}`；payload 为 `schema=warlord.action-encounter-cancellation.v1`，exact keys 为 `schema/actionBinding/stageOuterBinding/reasonCode`，reasonCode 只允许 `parent_return_base|parent_restart|stage_exit`，且 `actionBinding.outerRunId` 必须等于 `stageOuterBinding.runId`。它只退休 Action correlation 并吸收匹配的晚到 Action terminal；不得借此退休 outer owner。

r12 新增的 admission 也是 exact `{task,payload}`，其中 `task=warlord_action_encounter_admitted`；payload 使用 `schema=warlord.action-encounter-admission.v1`，exact keys 为 `schema/binding/disposition/phase`。`binding` 必须逐字段等于请求的 v2 binding；`disposition` 只允许 `accepted|duplicate`；`phase` 只允许 `prepared|entering|activating|active|returning|terminal`。Host 在 exact close 后只捕获一次 ready socket generation；首次发送加重试总计最多 4 次、间隔 1 秒，且每次必须使用同一 binding 和 generation。只有 exact admission 或 matching terminal 才确认 AS2 已接纳，本地 socket write/flush 不构成 receipt；耗尽后只 fence 捕获的 generation。AS2 对同 binding duplicate 不建立第二个临时 `StageInfo`，已冻结 terminal 优先于 admission；新 binding B 已 active 时晚到的旧 A 会由 `encounter_active` 分支作为 stale 丢弃，既不生成 A terminal，也不改变 B 的 pending/absorbing terminal。

Web handoff 中的 `state` 是当前战斗复验所需的有界投影，不是完整 replay：`battles=[]`、`commandHistory=[]`、`eventLog` 最多保留末尾 32 条、`casualtyLedger` 只保留未结算项，同时保留 round/command/battle 等单调身份计数。软门按序列化后的真实 UTF-8 字节数计算，最大 `384 KiB`；超过时不得发送。由于历史被有意裁剪，replay 只有在命令历史从 1 连续覆盖当前 `commandSequence` 时才可导出，否则 fail closed，不能用等长但断裂的数组伪装完整历史。

父 GameStage 的唯一 outer 退役消息是 exact `{task:"warlord_stage_outer_cancelled",payload}`。payload exact keys 为 `schema/binding/reasonCode`，其中 `schema=warlord.stage-outer-cancellation.v1`，`binding` 必须是上文完整六键 outer binding，`reasonCode` 必须是 opaque ID。`StageManager` 在 clear、返回基地、restart、reinitialize 与 setup/admission/calibration failure 中先发送该消息，再 dispose runner；它不依赖 Action slot。Host 只按 exact binding 幂等退休当前 outer owner，foreign/late/duplicate 不污染 fresh run；不生成或回送业务 terminal，不裁决场景/战略，也不与通用 `stage_outcome` 或 Action cancellation 耦合。

Slice 4 与 Slice 6 地图/规则仍保留既有机器证据；初始至 r12 候选均固定为 `FAILED / SUPERSEDED / NOT_DEPLOYED`。2026-09-02 的外部审查结论 `APPROVE_COLLAPSE / PREFER_B` 冻结 `StageManager + 临时普通 StageInfo + 标准 wuxianguotu_1/frame209` 独占场景生命周期，`SceneManager` 只做物理 init/remove，`StageRunSession` 只拥有父 GameStage，`WarlordSubStageRunner` 只拥有 outer binding/result，service 只拥有战斗事实；复杂度预算为 `owners=4 / clocks=1 / leases=0 / terminal rewrites=0`。r12 已通过既有 Web/Host/Flash 门并能完成 Action terminal，但真人 7/7 结算暴露固定高度裁掉 controls，播放期间还反复唤醒被 modal 遮挡的沙盘，现场 Intel 核显约 `93%`。r13 不改变 wire/schema：只把编队列表改为内部滚动，并在 battle modal 期间暂停沙盘 rAF/update；fresh Web `199/199`、Edge/CDP `26/26` 后，隔离 candidate `warlord-s6-settle-r13` 已由根入口启动至 Ready。准确状态为 `R13_SOURCE_MACHINE_VERIFIED / R13_CANDIDATE_EXECUTED / HUMAN_ACCEPTANCE_PENDING / NOT_DEPLOYED`；持续战斗、结算操作可达性与 GPU 仍待维护者验收，正式 runtime 未改变。

整局 recovery/retry/revision+1 协议已删除：Host 不再发送 `warlordStageRecoverySync/v1`，TaskRegistry 不再注册 `warlord_stage_recovery`，Native HUD 不再展示“重试演习/恢复演习”，`stageOutcomeAction v2` 也不再承载 Warlord restore intent。`stage_outcome v1` 保持通用关卡/HUD 投影职责，但它是 best-effort 且没有 owner-retirement ACK，不能用来释放 Warlord outer owner。耐久 checkpoint/continue 仍是后续独立能力，不得借冻结诊断态恢复当前父 run。

独立 GameStage 入口 XML 已存在，但 `Scenario/Map/Organization/Profile/Asset/Help` 的正式数据归属、引用完整性和 XML→对象映射仍需另轮冻结。当前 Demo 1、Demo 2 与 Organization 是 Web module 内的严格 JSON/TypeScript 配置，不冒充正式战略 XML。ADR 中旧 `<SubStages>` wrapper 不得在未同步 loader、fixture 与 TimePool 校验器时单独落盘；稳定 `stageId` 仍需与现役本地化 `StageInfo.Name` 分离。

## 8. 新增数据文件流程

### data/merc/pets.xml 战队分类

每个 `/Pets/Pet` 必须在 `Identifier` 后声明 `<RosterType>`，合法值为 `partner | pet | mechanical`。该字段是战队界面伙伴 / 战宠 / 机械分类的运行时权威；三类仍共享宠物池、槽位、出战配额和存档结构。

分类按角色的独立心智和编制定位填写。有自主心智的智慧异族和人造个体可归伙伴，受程序或指令中枢控制的机械兵器归机械，受本能、感染、虫巢意识或洗脑控制的生物单位归战宠。

敌人属性中的 `魔法抗性/机械` 与 `魔法抗性/人类` 仅用于审计推导，优先级为机械、人类、其他归战宠。人工校对允许显式分类与推导不同。构建门禁 `tools/audit-pet-roster-types.ps1` 严格跟随 `data/enemy_properties/list.xml`：缺失或非法字段、损坏引用为错误；显式分类差异与 Identifier 未匹配为警告。

`PetCatalogLoader` 将 `rosterType` 投影到 `pet_lib` 和 `adopt_list`。类型化 `adopt_list` 请求可带 `rosterType` 与原始 `categoryIndex`，回包分类形状为 `{index,name,count}` 并带 `selectedCategoryIndex`；未传 `rosterType` 时保留旧兼容形状。

`RosterType` 只决定战队名册与商店筛选类型，不会让宠物自动进入领养目录。需要由玩家领养获得的宠物，还必须被 `/Pets/PetStore/Category/List` 至少引用一次；否则定义虽能进入 `pet_lib`，但未拥有的玩家在 Web 战队界面没有获得入口。类型筛选后若请求的原始分类索引不可用，Host 必须回退到该类型第一个非空分类，并通过 `selectedCategoryIndex` 告知 Web；不得假定任一类型都从索引 `0` 开始。真实目录关键宠物应以仓库数据回归同时锁定“定义存在、商店可达、默认分类回退后可投影”。

#### `宠物信息[i][5].托管长枪` 运行态存档扩展

T800（`petId=66`）的玩家供枪不写回 `pets.xml`，而作为单只战宠的持久属性保存：

```text
{
  version: 1,
  item: <BaseItem.toObject() 的完整深克隆>
}
```

- `item` 是交付时权威，包含弹耗、强化、插件、tier 与 `lastUpdate`；出战单位只能使用它的再克隆副本。
- 取回不合并战斗期 `item.value` 变化；返还的始终是交付快照，因此 AI 免费换弹不能成为玩家免费补弹通道。
- 未知 `version`、缺 `item` 或无法重建 `BaseItem` 时必须 fail-closed：禁止新交付覆盖，禁止取回和删除该宠物。
- Web `petSnapshot.promotions` 不得序列化该对象；对外只提供 `managedLongGun` 的白名单安全投影。
- `managedLongGun.candidates` 可以投影背包中的全部 `use=长枪`，但每行必须携带 Host/AS2 计算后的 `eligible/lockReason`。Web 默认“兼容”过滤不可交付项，显式“背包”只负责展示完整集合与原因，不得把不可交付行改成可提交。
- 当前托管/预设武器的完整注释必须从冻结权威或默认物品实例重建；候选注释必须重新复证 `{containerId,slot,expectedLease}` 且只接受背包 `use=长枪`。Web 不得根据快照摘要自行拼装备属性，也不得以名称回查替代 exact lease。

1. 确认数据类型对应的目录
2. 参照该类型现有文件的 XML 结构
3. 使用 UTF-8 编码，添加中文注释说明用途
4. 参阅 `agentsDoc/game-design.md` 确认数值平衡参考

