# CFN-525 最终离线适配器独立审阅

## 结论

最终受审版本通过18项独立语义检查。前次发现的纵向机枪初始化盒、原装M134半穿刺出生前置门、真实整数RNG、普通弹名义area/显示朝向、左射目标顺序、X相切边界及缺框崩溃均已落实到本轮检查。

该结论只签收“冻结源码方法体与名义资产几何，在显式受控端口中的差分工具”。完整生产Factory/碰撞队列、Flash显示矩阵与twip量化、Host输入、MISS/HP/预算和AVM1性能仍为NOT_RUN。后续不应把几何接触机会升级为真实命中或最终伤害。

## 绑定版本

| 输入 | SHA256 |
|---|---|
| `docs/reports/CFN-525/lab/source_adapter.js` | `fe12cdc0e3ba4466bf2a9aa552a9a24d651d06c46227ad974533a78b1812c9bb` |
| `docs/reports/CFN-525/lab/normal_geometry.js` | `14a99af8e1ba8a8f2d3f60a25ae7751689db78cc51815c9f994a47536d7beba8` |

生产基线commit `7ecf4872aba7fe6f4a1333c6ab707042e0e33e1e`，tree `e46e486039ffbf140f887ae81b8c65bb781ee932`。若适配器代码再变，当前JSON仍是历史回执，需对新hash复跑。

## 关键检查结果

| 检查 | 实际观测 |
|---|---|
| 联弹注册与组装 | 模板(7,-5,10,10)；水平D9零抖动第一帧代理(50,205)，未误用固有25×25作组初值 |
| 原装M134低枪口 | 出生位置先返回HALF_PIERCE_BIRTH_GROUND，无单位接触；halfPierce初始化不再no-op |
| 联弹随机流 | 完整randomPrefix与独立提取的生产randomOffset逐项相等 |
| 真正无AABB | mouse-target中心fallback正常返回并标ambiguous；strict候选改为mouse-ground；两者都不崩且无伪造碰撞框 |
| 普通弹area | 名义局部[-5,4.999847412109375]²；来自三XFL，非25×25替身 |
| 普通弹随机消耗 | 正常开启随机的每shot恰1次source randomOffset；seed10、span7得到-7 |
| 水平普通弹 | 外观-7°，第一帧位置(50,200)，没有误把显示散射角写回显式运动 |
| 垂直普通弹 | 外观-7°，第一帧位置(0,250)，保留Factory速度X=0的fallback分支 |
| 对角普通弹 | 外观atan2(20,50)，但仍消耗1次RNG |
| 手动固定垂直 | fixedRotation90°加散射-7°，外观83°；运动仍垂直 |
| 左射目标顺序 | 原装halfPierce及磁稳pierce均按near→far处理受控目标，修正了只反转pierce的遗漏 |
| 右侧X相切 | 保留扫描窗unitLeft<=Rb与inline宽相的既有非对称边界，不额外用<=剔除 |
| 有界路径顺序 | 薄墙近先[true,true]、远先[false,true]；源12px缓存采样的顺序反例仍可复现 |

## 独立工具与原始输出

- `lab/adapter-final-audit.js` → `evidence/adapter-final-audit-results.json`：18项语义检查，保留前次adapter-audit.js/results不覆盖。
- `lab/path-order-control.js` → `evidence/path-order-control.json`：只读冻结ChainGroup与宏，完全不依赖root adapter；薄墙、厚墙、空地图各两种顺序，6项检查通过。
- `lab/normal-source-info.js` → `evidence/normal-source-info.json`：三段XFL及相关AS2共8个冻结blob；名义area、5个朝向例、bulletsize→ZRange映射。
- `lab/consumer-readonly.js` → `evidence/consumer-results.json`：G1111和追踪弹真实回调方法体，以及D4/D5/D9代数补弹对照。
- `evidence/rig-source-tests.log`：现役`test-aim-rig-integration.js`通过56 cases / 201680 checks。仅补齐该测试直接读取的CFN107-手枪/手枪2/双枪三个XFL。它运行真实Cowboy/Persistent/GunPoseMath/TacticalAimController方法体，display/Host仍为显式端口，not AVM1。

```bash
node lab/adapter-final-audit.js GAME_REPO GAME_REPO/docs/reports/CFN-525/lab/source_adapter.js OUTPUT_JSON
node lab/path-order-control.js GAME_REPO OUTPUT_JSON
node lab/normal-source-info.js GAME_REPO OUTPUT_JSON
node lab/consumer-readonly.js GAME_REPO OUTPUT_JSON
```

## 保留的适用边界

1. 目标对象与地图均受控。阵营/目标标记/UnitBullet容差/无敌或无限飞/取消反弹、世界边界，以及真正动态进出缓存的情况未整体移植。
2. 当前碰撞循环未消费伤害/续存/穿刺预算。firstContact只指第一处几何门通过；后续目标是“不发生结算副作用”的几何机会，不能据此签后排支付或遮挡语义。
3. native nonaggregate的beginNativeStep可作为几何端口no-op；其实际Host显示、聚合历史、暂停与帧成本不在证据内。
4. normalGeometry是冻结XFL的名义计算；加载库归属、最终导出资源、getRect原生量化与镜头/显示树必须由隔离原生夹具补齐。
5. 操作计数是设计/源码计数，不是Flash实测。Node时间或源码注释旧ns值不能换算本机AVM1帧预算。

在以上边界内，本轮未发现需要阻止研究工具交付的剩余错误；它不足以授权任何生产改动、合并或发布。
