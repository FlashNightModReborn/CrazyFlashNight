# 能量盾巡检

[工单 #481](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/481) 后续反向门槛：能量盾 10 级（满级）护盾强度必须为 **50**，防止强度回退到旧的 `10×技能等级`（满级 100）曲线。

在仓库根目录运行，使用 Node.js 和 Python 3 标准库。

```sh
node --test tools/energy-shield/behavior.test.cjs
node --test tools/energy-shield/strength.test.cjs
```

- **释放、抗性与衰减**检查玩家扣费、人形怪预战、技能帧许可、八项抗性、容量、逐帧衰减和破盾。八项抗性齐全时，一次新开盾至自然失效最多构造 16 个 PodBuff（含管理器副本）、1 个 MetaBuff、1 个计时器和 1 个 Shield。计时结束当帧的容量浮点误差须小于 `1e-7`，下一帧须清空。
- **满级护盾强度**读取 `data/skills/skills.xml` 中的 `MaxLevel`（须为 10），分别对玩家与人形怪释放 10 级能量盾，断言衰减护盾强度严格等于 50；任一角色偏离即返回非零。
- 源码执行器运行生产 AS2 方法和两个 XFL 脚本片段，用测试环境提供背包、消息和帧调用。实际 SWF、Flash 帧率和端到端战斗仍需独立验证。

[工作流](../../.github/workflows/energy-shield.yml) 监听相关路径的主线推送、面向主线的 PR，并支持手动运行及每日北京时间 04:37 巡检。
