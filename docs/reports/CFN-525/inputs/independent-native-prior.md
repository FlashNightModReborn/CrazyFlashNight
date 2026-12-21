# CFN-525 原生独立预测（先验展开前冻结）

输入：main 7ecf4872aba7fe6f4a1333c6ab707042e0e33e1e。仅阅读生产代码与原生runner规范；未阅读工单第6节、文末先验、可选领单包。

| 竞争解释 | 原生最小反例 | 推翻判据 |
|---|---|---|
| getRect得到当前真实投影几何，但缓存可能旧 | area原位移动后，在未调用updateFromUnitArea时读取缓存，再显式刷新 | 同一缓存版本的4边若自动跟随变换而变化，则旧框机制不成立 |
| 浮空高度被重复减 | 令unit._y已经上移，area也随之上移，同时填浮空高度；比较targetPoint与getRect中心 | 若生产更新证实_y永远保存地面投影，则该例不代表生产 |
| 偏心框/翻转让原点瞄点落框外 | area局部范围[30,100]×[-50,-10]，翻转unit._xscale | 若实际可接触范围仍覆盖原点高度且深度容差足够，纯取点不是根因 |
| 姿态改变真实枪口让预览解过期 | rotate枪Clip后localToGlobal枪口，再世界globalToLocal，与旧枪口解比较 | 若出射入口在姿态之后重新取枪口且相同瞄点重解，预览差不形成出射差 |
| 旧MovieClip引用在同名重建时重定向 | remove旧target后同name createEmptyMovieClip，保留普通object identity与旧引用对照 | 若身份检查仅靠引用仍能拒绝新实例，AVM1重定向风险未复现 |
| AS2比较/数值语义与Node转写有差 | invalid center、Infinity、getRect返回原生属性袋；断言finite并不靠!=null | 若源码所有入口已拒绝异常且原生与Node一致，则该差不是失误来源 |
| 多消费者同帧重复getRect/临时分配造成尾成本 | 1/8消费者×未射/每帧射，ABBA原生批次+真实帧间隔 | 若全链路P95/P99持平则无需为理论成本引入跨帧缓存 |
| 准星对齐不保证姿态许可 | 同点、近切线、后方目标调用生产GunPoseMath.aimAngle | 如果输出valid且limited为false仍无真实出射，需回到射击事务/枪口而非角限制 |

隔离设计：新测试类只在本地接手时临时安装到既有类路径；模板经过现役run-focused-testloader.ps1的TestLoader事务、仓库锁和机器锁。不启用OwnedReadOnlyHost未登记域，不改白名单，不绕锁。使用真实MovieClip与原生getRect/localToGlobal；生产公开方法AABBCollider.updateFromUnitArea、TacticalAimController.targetPoint和GunPoseMath.aimAngle可直接调用。离线检查只能验证BOM/模板/源结构，compiled、FP20行为与整帧预算均NOT_RUN。
