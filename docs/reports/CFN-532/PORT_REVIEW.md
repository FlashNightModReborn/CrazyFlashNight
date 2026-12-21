# CFN-532 离线端口独立审阅

**文档角色：** R0 封存后的源码对照、最小反例与端口复核记录。R0 的先验隔离意见继续保存在 [R0-independent-review.md](R0-independent-review.md)，本文件不回写其判断。

## 结论与证据等级

已独立定位并复核 `flatDepth`、真实组 AABB 宽相、整数重叠中心、half5 首帧零宽盒、纵深元数据、跨靶 Z 投影以及合法区间端点等端口差异。主代理修正后，**11 项定点行为检查均达到列明期望**。

另有 **2 个保留的候选反例**：cowboy 左右两侧普通长枪的发射阶段会把准备好的瞄准点回退到另一点。准备点的前向余量为正，最终速度仍沿枪管后半平面；候选共用的提前返回门没有拦住。此结果否决“直接复用 prepare 快照即可保护最终发射”的完整性主张，不通过修改 EPS 或测试样本消除。

执行范围是 **Node 中的生产 AS2 方法体、声明的显示/队列适配与独立几何参照**。没有执行 BQP 伤害结算，没有验证 HP、闪避、护甲、伤害事件或真实 AVM1 时序，也没有改动生产文件或执行 Git 操作。

### 本轮核对的工具字节

11 项定点检查执行前后，下列文件哈希保持一致；两项发射权威反例也在同一端口版本复跑。

| 文件 | SHA-256 |
|---|---|
| [source-port.cjs](research/source-port.cjs) | `bdd5fc4f73d587ad9547644564a361184f379b41366101992d5f5dbeb3ff4431` |
| [replay.cjs](research/replay.cjs) | `544619749ee46a80253956d2e3bd07af00aec77a820254c4c1827e70df348c56` |
| [candidates.cjs](research/candidates.cjs) | `ba0c9cb8fc3ab784fd9cafffbe71667ea602088f28a0cccb858f9891f5e00e56` |
| [oracle.cjs](research/oracle.cjs) | `f1cd1fcf438f2afe3b3372182ceab4a79b0d7007bd070f835ce255f54f2edd53` |
| [scenes.cjs](research/scenes.cjs)（两项权威反例） | `770a59037aec0891766aa44f96d843e714ccae7a03a912f8e95b6cffefa92ae1` |

这些是本次观察的工具身份，不替代主代理冻结的游戏源码身份。若后续继续修改工具，本表只能证明本轮字节。

## 1. 与冻结源码对齐的关键分支

本节主要对照 [ChainGroup.as](../../../scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Chain/ChainGroup.as)、[联弹管理](../../../scripts/逻辑/战斗系统/战斗系统_fs_联弹管理.as)、[ChainUnitManager.as](../../../scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Chain/ChainUnitManager.as)、[AABBCollider.as](../../../scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Collider/AABBCollider.as)、[PolygonCollider.as](../../../scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Collider/PolygonCollider.as)、[BulletQueueProcessor.as](../../../scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Queue/BulletQueueProcessor.as)、[LinearBulletMovement.as](../../../scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Movement/LinearBulletMovement.as) 与 [NormalBulletLifecycle.as](../../../scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Lifecycle/NormalBulletLifecycle.as)。

### F1：水平半穿刺必须按当前目标计算接触 Z

生产 `flatDepth` 分支先取 **组 AABB 与当前目标的重叠 X 中心**，再调用 `gunContactZ`。多边形分支才取组盒中心。最初端口统一使用组中心，会把可接触目标误拒，也可能放行错误深度。

定点输入：枪口 `(0,-60,0)`，目标投影 `(200,-60,400)`，速度 `50`，`split=5/period=4/spread=0/seed=532`。一次组更新后：

- 组 AABB 为 `[-1,50] × [-60,-50]`。
- 受检目标为 `x=[1.25,3.75], y=[-59.25,-50.25], Z=5`。
- 真实 `flatDepth` 接触 Z 为 `5`，错误的组中心 Z 为 `49`，差值足以改变严格 `|ΔZ|<25` 门。
- 修正后观察到接触 `{x:2,y:-55,z:5}`，符合源码局部分支。

### F2：25×25 OBB 不能替代真实组 AABB 的前置过滤

同一水平组 AABB `[-1,50] × [-60,-50]`，受检目标为 `x=[22.5,26.5], y=[-66,-63], Z=0`。

直接调用生产 `PolygonCollider.checkCollision` 得到 `isColliding=true`，因为固有 25×25 代理向组盒外伸出；但 BQP 的组 AABB 宽相已在 Y 上拒绝该目标。因此完整接触端口必须返回 `null`。修正后观察值正是 `null`。

这不是缩小或放大目标框，而是保留原有“组宽相 → 固有代理窄相”的两级判定。

### F3：不能给水平分支偷偷增加正面积门

纵向模板初始 `盒x=7`，组装将 `最小盒宽` 设为 `-14`。`split=5/period=5` 的第一次更新尚不补弹，单颗的 X 极差为零，因而得到组 AABB `x=[50,50], y=[-60,-50]`。

目标 `x=[49,51], y=[-60,-50], Z=0` 在生产队列中通过扫描窗口、X/Y 宽相和 `gunReachable`；水平分支随后直接填写重叠中心。端口最初追加的 `r>l` 检查与此不等价。

- 修正前版本 `source-port SHA=8c74e374cda2f059b57cf0d6c94fa702b93545d97ad7533fcfdf66ab344debbb`：源局部门全部通过，端口返回 `null`，已实跑复现。
- 本轮修正后：返回 `{x:50,y:-55,z:0}`。

这里只重放现存源码行为，不把这个零宽盒特例解释为一般几何公理，也不顺手修改生产判定。

### F1 同时覆盖整数接触中心

BQP 水平分支使用 `(l+r)>>1`、`(top+bottom)>>1`。原端口的 `/2` 会改变 `gunReachable` 的末次地图采样位置和边界结果。

F1 的未量化中心为 `(2.5,-54.75)`，源语义结果为 `(2,-55)`；本轮端口返回后者。

### F4–F5：组更新顺序与 Z 仿射

`ChainUnitManager.tick` 先更新组与 AABB，BQP 再处理接触，正常收尾才移动父弹。补弹期间，组更新会把父弹重新锚回出生点。`half5/spread=0` 的实跑序列是：

| 阶段 | 父弹 X | 第一颗本地 X | 已出生数 |
|---|---:|---:|---:|
| 组装后 | 0 | 0 | 1 |
| 第一次组更新后／接触时 | 0 | 50 | 1 |
| 第一次父弹移动后 | 50 | 50 | 1 |
| 第二次组更新后 | 0 | 100 | 2 |

这里的父弹锚点与可见单元位置不同，不能把父弹位置直接当成命中代理的位置。

另用普通线性弹验证非零 Z 仿射偏移：出生 `(0,-60,10)`，瞄准 `(100,-10,40)`，速度 `50`；源码给出 `ZY比例=0.6`、`Z偏移=46`，一步后为 `(50,-35,25)`。端口观察相符。

### F6–F7：纵深快照的资格字段属于输入合同

[WeaponFireCore.as](../../../scripts/类定义/org/flashNight/arki/unit/Action/Shoot/WeaponFireCore.as) 只在满足真实锁定、`session.clipLowMuzzle`、纵向机枪和低枪口条件时授予 `scopeGun`。它不是所有自动纵向弹的默认标记。

修正后的 `project` 只继承已有 `sourceDepth.scopeGun`，并要求新原点仍低于其 Z；未授权合成输入不会因此获得该资格。

输入枪口 `(0,10,0)`、瞄准 `(100,20,50)`：

| 快照 | `gunEntry` | 首次组更新后的 `shouldDestroy` |
|---|---:|---|
| 没有既有 `scopeGun` | 0 | true |
| 显式给定已有资格 | 25.124689052802225 | false |

这些是夹具对资格字段后果的验证，不证明真实游戏已向任意场景授予资格。

`ground=true` 还必须携带落点 X。修正后，枪口 `(0,-60,0)` 指向地面 `(100,0,0)`，两次运动后得到 `(100,0.05,0)`；不会再把 `_x` 写成 `undefined`。这只验证落点字段与运动方法，没有扩大为手动射击全链验收。

## 2. 连续安全参照的修正与边界

### F8：换起点跨靶检查必须同时投影 Z 并执行严格 Z 门

旧起点 `(60,-60,0)` → 新起点 `(0,-60,0)`，中间目标 `Z=20`、框 `x=[20,40], y=[-45,-35]`。

按源碰撞坐标关系，路径用于目标框检测的屏幕 Y 是 `y-z+targetZ=-40`，且 `|0-20|<25`。原始屏幕 Y `-60` 不穿框；直接用它会漏报跳过目标。修正后的 `audit` 返回 `rebase-skips-unit`。

审阅中提出过 `targetZ=100` 的草拟例，该例会被严格 Z 门拒绝，不是有效反例；正式记录采用上述 `Z=20` 输入。

### F9：首步入地裁剪不能变成全程地面豁免

仍取枪口 `(0,10,0)`、瞄准 `(100,20,50)`、速度 `50` 和已有 `scopeGun`。连续路径的有效地面区间为：

`t ∈ (0.5, 8]`

起始半帧之前低于地面；到达目标纵深后，Z 停在 50，屏幕 Y 继续增长，于 `t=8` 再次接地。修正后的 `groundWindow` 返回 `start=0.5,end=8,entry=true`，并会否决后续再次入地后的接触。

为了检查“框可达”而非“首个点可达”，加入目标 `Z=10`、框 `x=[20,40], y=[5,15]`：原交集为 `[0.4,0.75]`，裁剪后的合法交集是 **`(0.5,0.75]`**。

旧参照只保存首次进入 `t=0.4` 再过滤，会把整个目标丢弃。修正后保留完整交集，并记录 `t=0.5,end=0.75,startOpen=true`。这里 `t` 是下确界，不是声称端点已经可以命中；没有人为添加小 epsilon 制造“最早点”。

向审计器注入一个 `t=10` 的测试事件 `(500,60,50)`，观察到 `contact-beyond-ground`。这是检查否决器的合成事件，**不是声称生产端口实际产生了这次伤害**。

### F10：严格 Z 门也需要开放端点

枪口 `(0,-60,0)`、瞄准 `(100,-60,50)`，目标 `Z=50`、框 `x=[40,80], y=[-50,-30]`。合法交集为 `(1,1.6]`。

在 `t=1`，Z 差恰为 `-25`，现役严格门拒绝。修正后的记录为 `t=1,end=1.6,startOpen=true`，与之相符。

## 3. F11：无结算接触历史不是实际命中集合的上界

`gunReachable` 持有 `checkedTravel` 和 `blockedTravel`。它每次从上次检查终点继续按 12px 推进，因而查询顺序会改变之后的采样相位。

固定水平路径、`Z=0`，地图阻挡仅位于 `x∈[16.9,17.1]`。直接调用同一个生产方法体，观察如下：

| 查询序列 | 实际地图采样 X | 远点 25 的返回 |
|---|---|---|
| 只查询远点 25 | 12, 24, 25 | true |
| 先查询近点 5，再查询远点 25 | 5, 17 | false |

生产 BQP 的部分资格、同目标续存和预算门位于 `gunReachable` 之前。无结算回放会执行真实链可能跳过的查询，额外查询既可能增加也可能减少后续接触。即便方法体逐式来自源码，也不能据此把回放命中集合称为真实结算的数学上界。

本研究因此采用 **“无结算接触历史”** 的表述。F11 用于限定证据强度，没有修改生产的地图采样步长或历史状态。

## 4. F12–F13：准备点与最终发射点的权威分歧

主代理全矩阵发现后，本审阅以新建端口独立重跑以下两个非 holdout 场景：

- `E1/cowboy/R/rifle/80/-70/low`
- `E1/cowboy/L/rifle/80/-70/low`

| 字段 | 右向 | 左向 |
|---|---|---|
| 枪口 | `(77.59351096440875,-90.6885141374021,0)` | `(-77.59351096440875,-90.6885141374021,0)` |
| 枪管单位方向 | `(0.9614240678333458,0.2750704669548916)` | `(-0.9614240678333458,0.2750704669548916)` |
| prepare 瞄准点 | `(80,-90,-70)` | `(-80,-90,-70)` |
| WFC 实际传给投影的点 | `(80,-145,-70)` | `(-80,-145,-70)` |
| prepare 点前向余量 | `+2.503046383074723` | `+2.503046383074723` |
| 最终速度 | `(2.2154512966920135,-50)` | `(-2.2154512966920135,-50)` |
| 最终速度与枪管点积 | `-11.623535149992286` | `-11.623535149992286` |
| 实跑 `axis_hold` 结果 | `normal-identity, changed=false` | `normal-identity, changed=false` |

原因与 [WeaponFireCore.as](../../../scripts/类定义/org/flashNight/arki/unit/Action/Shoot/WeaponFireCore.as) 的近水平跨 Z 回退一致：prepare 点相对枪口的 `|dy|<1`，旧瞄准点 `|dy|≥1`，纵深差超过攻击范围，于是发射阶段采用 `legacyX/legacyY`。枪管姿态仍对应准备阶段的点。

端口的 `finalAim` 通过临时观察 `projectAimPoint` 的输入获取，并在 `finally` 恢复方法；它不替换投影算式。本次直接跑了 `axis_hold`。其他研究候选共用相同的 `margin>EPS` 提前返回，不能将其未经触发的分支视为已经修复这个问题。

这个反例发生在普通长枪控制组，不能据此宣称 M134 的具体症状已由同一分支解释。但它已足以否决一个跨这些弹型使用旧 prepare 快照的通用安全门。差异量级远大于浮点末位漂移，调 EPS 不是合理修复。

## 5. 剩余盲区与禁止升级的结论

- **运行时与显示。** Node 源方法执行器不模拟 AVM1 的全部 null/NaN/作用域、MovieClip 卸载和帧事件行为。显示区域为 identity 仿射；普通单弹的 25×25 AABB 是明确代用，不能作为真实弹体资产的几何验收。
- **结算。** 未执行完整 BQP、HP、闪避、护甲、效果与一次性事务链。独立 HalfPierceBudget 账本回归只能证明被调用的账本方法，不能补签“接触 → 消费 → 回收 → 后续接触”全过程。
- **连续参照的对象。** 参照检查的是不膨胀目标框上的连续中心线；它不等于组 OBB、每颗散布单元的连续视觉路径或实际伤害路径。仅有中心线检查通过，不能证明所有可见单元都没有穿过遮挡。
- **数值边界。** oracle 的交集有无和前向谓词对所给有限 binary64 输入采用精确有理数计算；返回的参数仍舍入为 Number。上层再次组合 XY/Z 区间、排序和 epsilon 判据不因此成为实数上的形式化证明。极近事件、相同下确界及开放边界不得自动判为“已证安全”。
- **目标资格与排序。** 本轮只提供固定目标列表。hp、同目标续存、动态移除、完整队列过滤以及同 X 键稳定排序没有端到端重演；F11 证明这些省略可能反过来影响地图查询历史。
- **性能。** 候选 cost 表是拟议运算预算，不是 Node 运行对象分配计数，更不是 AVM1 opcode 或真实帧时间测量；不能据此声称生产正常路径已经实现零额外变换、取框或分配。
- **复放身份。** 缓存 rig 的批量运行与新建 rig 单例可能有末位数值差异。本审阅只证明列出的完整数值输入及签名，不承诺只凭 scene ID/seed 能位级复现所有批量历史；严格复放须绑定完整 double 快照。

## 6. 定点复跑命令

在游戏仓根目录运行。以下命令只读取文件并执行离线方法，不写生产资源，不执行 BQP settle。

```bash
node <<'JS'
const assert = require('node:assert/strict');
const {createPort} = require('./docs/reports/CFN-532/research/source-port.cjs');
const rep = require('./docs/reports/CFN-532/research/replay.cjs');
const port = createPort(process.cwd());
const base = {vertical:true,split:5,period:4,spread:0,speed:50,pierce:false,half:true};
const o = {x:0,y:-60,z:0}, east = {x:1,y:0};
const project = (aim={x:200,y:-60,z:0}) => port.project(o,aim,50,true);
const scene = (origin,targets) => ({pose:{origin,bore:east},spec:{actor:'synthetic'},targets,walls:[]});
function bounds(s,frame) {
  port.context._root.帧计时器.当前帧数=frame;
  port.context.AABBCollider.zoneFrame=frame;
  const box=new port.context.AABBCollider();box.updateFromChainObject(s.b);return box;
}
const flat=port.shot(project({x:200,y:-60,z:400}),base,532);flat.update();
const f=flat.contact({id:'locked',z:5,box:{left:1.25,right:3.75,top:-59.25,bottom:-50.25}},2001);
assert.deepEqual([f.x,f.y,f.z],[2,-55,5]);
const narrow=port.shot(project(),{...base,pierce:true,half:false},532);narrow.update();
const nb=bounds(narrow,2002),cx=(nb.left+nb.right)/2;
const nt={id:'locked',z:0,box:{left:cx-2,right:cx+2,top:nb.top-6,bottom:nb.top-3}};
const poly=new port.context.PolygonCollider();poly.updateFromChainObject(narrow.b);
assert.equal(poly.checkCollision({getAABB(){return nt.box;}},0).isColliding,true);
assert.equal(narrow.contact(nt,2002),null);
const first=port.shot(project(),{...base,period:5},532);first.update();
assert.equal(first.g.盒宽,0);
assert.equal(first.contact({id:'locked',z:0,box:{left:49,right:51,top:-60,bottom:-50}},2003).x,50);
const order=port.shot(project(),{...base,period:5},532),states=[];
const save=()=>states.push([order.b._x,order.g.单元体列表[0].x]);
save();order.update();save();order.move();save();order.update();save();
assert.deepEqual(states,[[0,0],[0,50],[50,50],[0,100]]);
const affine=port.shot(port.project({x:0,y:-60,z:10},{x:100,y:-10,z:40},50,false),
  {...base,vertical:false,half:false,split:1},532);
affine.move();assert.equal(affine.b.Z轴坐标,25);
const low={x:0,y:10,z:0},aim={x:100,y:20,z:50};
const unauthorized=port.project(low,aim,50,true);
const authorized=port.project(low,aim,50,true,false,{scopeGun:true});
assert.equal(unauthorized.__tacticalDepth.scopeGun,undefined);
assert.equal(authorized.__tacticalDepth.scopeGun,true);
const bad=port.shot(unauthorized,base,532);bad.update();assert.equal(bad.shouldDestroy(),true);
const good=port.shot(authorized,base,532);good.update();assert.equal(good.shouldDestroy(),false);
const ground=port.shot(port.project(o,{x:100,y:0,z:0},50,true,true),
  {...base,vertical:false,half:false,split:1},532);
ground.move();ground.move();assert.deepEqual([ground.b._x,ground.b._y,ground.b.Z轴坐标],[100,.05,0]);
const intervening={id:'between',z:20,box:{left:20,right:40,top:-45,bottom:-35}};
const rs=scene({x:60,y:-60,z:0},[intervening]),rr={origin:o,props:project()};
assert.ok(rep.audit(rs,rr,[],rep.reference(rs,rr)).some(x=>x.kind==='rebase-skips-unit'));
const target={id:'locked',z:10,box:{left:20,right:40,top:5,bottom:15}};
const gs=scene(low,[target]),gr={origin:low,props:authorized},ref=rep.reference(gs,gr);
assert.deepEqual([ref.window.start,ref.window.end],[.5,8]);
assert.deepEqual([ref.legal[0].t,ref.legal[0].end,ref.legal[0].startOpen],[.5,.75,true]);
assert.ok(rep.audit(gs,gr,[{x:500,y:60,z:50,target:'far',frame:10}],ref)
  .some(x=>x.kind==='contact-beyond-ground'));
const zt={id:'locked',z:50,box:{left:40,right:80,top:-50,bottom:-30}};
const zr=rep.reference(scene(o,[zt]),{origin:o,props:project({x:100,y:-60,z:50})});
assert.deepEqual([zr.legal[0].t,zr.legal[0].end,zr.legal[0].startOpen],[1,1.6,true]);
function phase(near) {
  const samples=[];
  const s=port.shot(project(),{...base,pierce:true,half:false},532,(x,z)=>{
    samples.push([x,z]);return x>=16.9&&x<=17.1;
  });
  if(near)s.g.gunReachable(s.b,{x:5,y:-60});
  return {result:s.g.gunReachable(s.b,{x:25,y:-60}),samples};
}
assert.deepEqual(phase(false),{result:true,samples:[[12,0],[24,0],[25,0]]});
assert.deepEqual(phase(true),{result:false,samples:[[5,0],[17,0]]});
console.log('F1-F11 expected behavior confirmed; not BQP settlement.');
JS
```

两侧发射权威反例：

```bash
node <<'JS'
const assert=require('node:assert/strict');
const {createPort}=require('./docs/reports/CFN-532/research/source-port.cjs');
const {scenes}=require('./docs/reports/CFN-532/research/scenes.cjs');
const {choose}=require('./docs/reports/CFN-532/research/candidates.cjs');
for(const face of ['R','L']) {
  const port=createPort(process.cwd()),id=`E1/cowboy/${face}/rifle/80/-70/low`;
  const sc=scenes(port,id).find(x=>x.id===id),s=sc.pose,r=choose(sc,'axis_hold',port);
  const prepared=(s.aim.x-s.origin.x)*s.bore.x+(s.aim.y-s.origin.y)*s.bore.y;
  const final=r.props.速度X*s.bore.x+r.props.速度Y*s.bore.y;
  assert.ok(prepared>1e-6);assert.ok(final<0);
  assert.equal(r.reason,'normal-identity');assert.equal(r.changed,false);
  console.log({id,prepared,final,preparedAim:s.aim,finalAim:s.finalAim});
}
JS
```

独立几何模块自身可另用 `node docs/reports/CFN-532/research/oracle.cjs` 复跑，封存版本结果为 55 项自测通过。

## 7. F14：`spread=0` 的左右分歧发生在真实组 AABB 宽相

最后一次定点追查针对：

- `E2/zero/persistent/R/half5/55`
- `E2/zero/persistent/L/half5/55`

同为 `seed=532`、`split=5/period=5/spread=0`。独立复跑确认 baseline 两侧均有接触；`box_front` 为 R 无接触、L 有接触。**第一处分歧在第 1 帧的组 AABB Y 宽相，早于多边形窄相和 `gunReachable`，不归因于随机。**

### 模板常量有真实来源，非任意代用

[联弹管理](../../../scripts/逻辑/战斗系统/战斗系统_fs_联弹管理.as) 的实际注册调用是：

`注册对象化模板("纵向机枪联弹", 7, -5, 10, 10, 纵向联弹更新, 纵向联弹组装)`

端口组装前两侧实读都是 `(盒x,盒y,盒宽,盒高)=(7,-5,10,10)`。组装保存最小盒高 `10`，第一次更新后依源码 `盒y=y_min`、`盒高=max(y_max-y_min,最小盒高)`，单颗零角度单元使局部 Y 盒变为 **`[0,10]`**，不是以零为中心的 `[-5,5]`。

第 1 次更新还没有补第二颗；两侧实读完全相同：

```text
localBox = [60.402187012893876, 0, 0, 10]
units    = [{x:60.402187012893876, y:0, rot:0}]
births   = 1
randomCalls = 1
randomFinal = 4028595987
mapCalls before contact = 0
```

这一次随机调用只用于角散射，输入为零。后续补弹确有另外的轴向偏移，但本例分类差异已经在它执行之前出现。

### 从源渲染矩阵直接解释第一处分歧

这里 R/L 是场景的人物朝向标签。`box_front` 实际生成的速度分别为 `(-33.888407987697,-50)` 与 `(33.888407987697,-50)`。

单位缩放下，源渲染矩阵的屏幕 Y 关系是：

`worldY = parentY + sin(rotation) × localX + cos(rotation) × localY`

两侧第一颗的轴上屏幕 Y 相同，为 `-229.2449250084422`；目标顶边为 `-228.8`。R 的余弦为负，局部 `+Y` 厚度继续向屏幕上方展开；L 的余弦为正，局部 `+Y` 向下进入目标。对照真实 AABB 与 Polygon 方法体得到：

| 首帧字段 | R | L |
|---|---:|---:|
| `cos(rotation)` | -0.5610460425954938 | 0.5610460425954935 |
| 组 AABB top | -234.85538543439714 | -229.2449250084422 |
| 组 AABB bottom | -229.2449250084422 | -223.63446458248728 |
| 目标 top | -228.8 | -228.8 |
| `bottom <= target.top` | true，拒绝 | false，通过 |
| 接触 Z / 目标 Z | -70 / -70 | -70 / -70 |
| 固有 25px 代理中心 X | 52.1262943389373 | -43.84844837463033 |
| 固有 25px 代理中心 Y | -232.0501552214197 | -226.43969479546473 |
| 单独调用多边形窄相 | true | true |
| 窄相重叠率 | 0.22721064673080707 | 0.5541644567402698 |
| 完整端口接触 | null | `(-44.41559458954039,-221.39415661835164,-70)` |

R 的组盒与目标顶边之间有约 `0.444925` 像素间隔，明显大于已观察的 rig 末位漂移。虽然其 25px 代理自身与目标相交，生产队列的前置组 AABB 已经拒绝，不能用窄相结果覆盖宽相。

因此，对这组固定输入，**源公式中的非居中局部盒与纯旋转映射足以解释分歧，且已排除端口把初始盒常量随意写错的解释**。这不是散射归因，也没有调整候选或生产盒。

**原生结论仍为 `NOT_PROVEN`：** 本轮没有运行真实 AVM1/CS6，也未独立重放整个 BulletFactory、显示层及 BQP。这里证明的是所列输入在抽取源方法和声明适配下的第一处分歧，不宣称已排除所有原生显示/时序端口差异。

最小复跑命令如下，端口哈希仍为本报告表中的 `bdd5fc4f…`：

```bash
node <<'JS'
const assert=require('node:assert/strict');
const {createPort}=require('./docs/reports/CFN-532/research/source-port.cjs');
const {scenes}=require('./docs/reports/CFN-532/research/scenes.cjs');
const {choose}=require('./docs/reports/CFN-532/research/candidates.cjs');
const {simulate}=require('./docs/reports/CFN-532/research/replay.cjs');
const p=createPort(process.cwd()),all=scenes(p,'E2/zero/persistent');
for(const face of ['R','L']) {
  const id=`E2/zero/persistent/${face}/half5/55`,sc=all.find(x=>x.id===id);
  assert.equal(simulate(sc,choose(sc,'baseline',p),p).contact,true);
  const r=choose(sc,'box_front',p),s=p.shot(r.props,sc.profile,sc.seed);
  assert.deepEqual([s.g.盒x,s.g.盒y,s.g.盒宽,s.g.盒高],[7,-5,10,10]);
  s.update();
  const c=p.context,g=s.g,b=s.b,target=sc.targets[0];
  c._root.帧计时器.当前帧数=3001;c.AABBCollider.zoneFrame=3001;
  const a=new c.AABBCollider();a.updateFromChainObject(b);
  const poly=new c.PolygonCollider();poly.updateFromChainObject(b);
  const z=g.gunContactZ(b,g.盒x+g.盒宽*.5),off=z-target.z;
  const raw=poly.checkCollision({getAABB(d){return {...target.box,
    top:target.box.top+d,bottom:target.box.bottom+d};}},off);
  assert.equal(raw.isColliding,true);
  assert.equal(g.count,1);assert.equal(g.单元体列表[0].rot,0);
  assert.deepEqual([g.盒y,g.盒宽,g.盒高],[0,0,10]);
  const counters=s.counters(),reject=a.bottom<=target.box.top+off;
  assert.equal(counters.randomCalls,1);assert.equal(counters.randomFinal,4028595987);
  assert.equal(reject,face==='R');
  const hit=s.contact(target,3001);assert.equal(hit!==null,face==='L');
  console.log({face,localBox:[g.盒x,g.盒y,g.盒宽,g.盒高],cos:g.rcos,
    top:a.top,bottom:a.bottom,targetTop:target.box.top,reject,hit,counters});
}
JS
```
