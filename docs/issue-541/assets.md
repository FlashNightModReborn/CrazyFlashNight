# #541 美术、声音与实际真源

## 取证范围与限制

审计锚点包括正式合入93a94c57、正式后续演进7dec25f1、恢复前父提交10ce2304、恢复91138f40、首帧修复97abd7f3、冻结18750bf6，以及候选工作树。`audit.py` 对五个实际变化载体解析SWF头、tags、导出、sprite/具名placement、动作、class-init和Sound；完整元数据按内容hash去重保存。结构hash包含引用ID，差异只用于定位，不等于像素或行为变化。

两个恢复提交之间存在其他提交，工具分别列出各自父→提交的文件清单，并另列整个区间；竞技场并行更改不归因于Sam4恢复，也没有被本候选回滚。完整索引在 [inventory-summary.json](evidence/inventory-summary.json)。

| 载体 | 实际发现 | 候选真源/处理 |
|---|---|---|
| scripts/asLoaderLogic.swf | 八旧类恢复；第一恢复定义位于首个ShowFrame之后，首帧修复移到frame0 | 删除八源类及catalog引用，正式三包生成；旧SWF保持未改 |
| Antigravity专用素材.swf | 六Sam4枪壳中四个具名placement与源不同；另有四个无消费者`__old__`炮台导出 | 现有generator recipe显式记录恢复placement；新增独立音频namespace；旧炮台副本不搬回源 |
| things.swf | 两炮台枪体/图标四导出缺少可维护源；后续44px图标调整只在二进制 | 从冻结实际二进制恢复四导出的闭合依赖，补asset_source_map |
| things0.swf | 恢复相对父提交234条结构export差、曾移除四持枪容器导出，后续已演进 | 全量索引并保持现役源/产物；不整包回退，不将结构差当行为差 |
| sounds/cfx/charge.swf | 两段专用PCM和旧类；其他同名近似声音非逐样本相等 | 提取标准WAV及原生XFL声音真源；旧carrier隔离直到原生签收 |

真实首帧指令解码另由 `audit-startup.cjs` 执行，区别类登记、class-init与root调用。实际CfxAncientBoot.main在evolved/preRestore/restore/baseline各frame0一次；首帧修复版本出现两次。不能只用字符串出现或catalog登记推定一次正确启动。候选实际生产入口测试调用Boot.main，只注册独立炮台。

## 四个枪壳：恢复实际挂点，不回退作者动画

修改 `tools/sam4-weapons-assets/assembly.json` 的具体variant，`build.py` 消费 `restoredPlacement`；原始SVG、内部动画/帧、命名接口、stop脚本、linkage保留。已实际生成XFL，完整六分量矩阵由独立golden检查。

| 枪壳 | 枪口(x,y) | 动画(a,b,c,d,tx,ty) | placement实际长度 |
|---|---|---|---|
| XPML21 | 309.6,-53.85 | .399993896484375,0,0,.399993896484375,-59.4,-112.2 | 353.861 |
| XPML21制导 | 309.6,-53.85 | 同上 | 353.861 |
| A24毁灭者 | 233.3,-31 | .3284759521484375,0,0,.3284759521484375,-71,-99 | 293.329 |
| SBC大炮 | 201.75,-44.65 | .34637451171875,0,0,.34637451171875,-117.75,-126.75 | 306.657 |

报告将配置标称长度与实际visibleLength分开。实际源grip经矩阵后的投影并非全部为(0,0)：XPML约(-8.201,.598)，A24约(-.706,-8.998)，SBC约(.017,.023)。不能用“长度已回填”代签握持、近距出弹和内部像素等价。XL2两壳既有placement与恢复二进制一致，不改其作者比例。

## 炮台：补入可编辑的闭合依赖

`tools/issue541/recover-turrets.py --recover` 读取冻结Git blob，由 **JPEXS FFDec 21.1.1 / xfl:cs6** 输出隔离临时工程，只选四导出的传递闭包。实际已完整复跑一次；重复安装保持确定性。默认无参数是当前源检查，不要求历史Git/Java。

落盘owner仍是 `flashswf/arts/things`，namespace `远古炮台`：12个XML符号、2张原有图标PNG及2个配套native bitmap DAT。两枪体总装各1612/1573个DOMShape，含两个图标shape合计3187；保留原矩阵、帧、矢量几何、地面frame2与现役44px图标像素。只有四个stop帧脚本，没有旧补丁或新玩法动作。原始Symbol编号、各规范源hash、bitmap-data对应关系见 [turret-source-provenance.json](../../tools/issue541/turret-source-provenance.json)。

这是从现役合法素材恢复可维护矢量/位图真源，不宣称恢复原作者图层命名、工作历史或未经CS6往返的无损发布。源门验证引用闭合、Include唯一、media href/dataHref、文件hash和导出所有者；真正的CS6导入、frame2、枪口/握持和像素往返留本地。

整个things工程已有15个不在Include中的旧Symbol文件，其A-class仍名为Symbol NNN导致全工程audit为exit1/一个错误类别；[精确基线比对](evidence/things-preexisting-debt.json)证明15文件字节未变且冻结DOM中也未Include；本次四导出闭包没有缺失引用/重复linkage。不得把局部源检查PASS写成全things工程所有历史问题CLEAN。历史/当前二进制还有法外狂徒/超级跟班四个重复export名：静态审计以两份不同bytes版本统计共8条错误记录，其中冻结版本仍包含4条；它们不是本次恢复的两炮台导出，也没有静默删除。

## 音频：保留精确PCM，实际装配XFL

`recover-audio.py` 从97abd7f3的charge.swf解析DefineSound，写标准RIFF PCM。已有 `Cannon_Charging_04_Long.wav` 虽也为2.15s，PCM不同，不用于冒充原音。

| 标准真源 | 样本数/时长 | 正式linkage |
|---|---|---|
| sounds/export/武器/Sam4_Cannon_Charge_Full.wav | 94,815 / 2.15s | Sam4CannonChargeFull |
| sounds/export/武器/Sam4_Cannon_Roll_Loop.wav | 35,280 / .8s | Sam4CannonRollLoop |

两者均44.1kHz、mono、PCM16。逐样本和WAV哈希见 [audio-provenance.json](../../tools/issue541/audio-provenance.json)。`recover-audio.py --check` 比较历史carrier；`--source-only`验证已保存真源，不依赖旧SWF。

`assemble-audio.py` 已实际生成Antigravity的DOMSoundItem、WAV库文件、native raw PCM DAT、空白stop声音anchor，以及DOMDocument的media/symbol/folder。DAT布局以真实FFDec的CS6导出观察为依据；保持 `OverrideSounds=0` 和每声音PCM导出设置。音频namespace在原Sam4武器generator负责区之外，重建武器不会删声音。

`Sam4SbcSoundVoice` 从同一素材域的anchor创建owner-local Sound，使用attachSound/start/stop，不使用Sound.loadSound加载WAV，不伪装SFX全局停止语义。缺linkage输出明确BLOCKED，不自动加载旧carrier。原生夹具实际load新Antigravity、再从unit及炮弹owner验证attach/暂停位置/恢复/stop/失败，而不是仅替换Sound构造器。

## SBC冲突必须分层签收

恢复版SBC `area`为136×136、ball/fire为3.4倍，正式XFL为40×40、1倍。恢复版还将vanish缩为.65/Z160，并以旧全局运行补偿；候选保留正式vanish1/Z240，在局部visual中恢复可见体型/火衣，不改逻辑root/area。两套碰撞表现不能同时声称完全等价，需同场景命中宽度、首触、穿透、落地与爆炸轨迹决定最终正式合同。

XPML的恢复爆炸mapEffect为空而正式有XPML21火箭爆炸；候选保留正式明确映射，需原生录制确认只有一次有效爆炸视觉。A24 area32×9和XL2 area31×7.6的对照未要求新碰撞调整。

## 可复现的边界

源重建/检查入口已经写好并运行；三个XFL owner合计Include均可解析。需要重新发布的实际owner仅Antigravity与things，加正式resident/shared/boot三包。things0/things-new/main/launcher保持冻结后现役内容，没有趁机撤销其他专项。

**当前没有fresh CS6五产物，没有原生音画签收。** `publication-closure.json` 保持releaseAllowed=false/all native NOT_RUN。本地完成五产物、8武器、声音/碰撞/空间/性能后才能填写真实回执、删除确切旧carrier，再通过artifact门。不能把现役旧二进制配上新源码称为完成可复现发布。
