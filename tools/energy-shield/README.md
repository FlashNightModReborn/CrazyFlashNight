# 能量盾巡检

[工单 #481](https://github.com/FlashNightModReborn/CrazyFlashNight/issues/481) 以 [eeee735c30](https://github.com/FlashNightModReborn/CrazyFlashNight/commit/eeee735c30a9ee57f6ef27cf55460124c05661df) 为精算基准。这是 [405d3697](https://github.com/FlashNightModReborn/CrazyFlashNight/commit/405d3697d016f98cc217b4020c61cceae01a51d0) 的父提交。后者同时修改了技能、说明和原生测试，巡检独立保留旧基准。

在仓库根目录运行，使用 Node.js 和 Python 3 标准库。

```sh
node --test tools/energy-shield/behavior.test.cjs
node --test tools/energy-shield/new-energy-shield.test.cjs
node tools/energy-shield/baseline.cjs
```

- **旧能量盾释放、衰减**由 `behavior.test.cjs` 单独覆盖：玩家扣费、人形怪预战、技能帧许可、仅生成衰减护盾、容量、逐帧衰减和破盾；不再期待魔抗 Buff 或抗性数值变化，一次新开盾仅构造 1 个 Shield。计时结束当帧的容量浮点误差须小于 `1e-7`，下一帧须清空。
- **新能量盾**由 `new-energy-shield.test.cjs` 单独覆盖：扣除能量电池、全属性魔法抗性、固定容量 8000 点且不衰减、强度为 `30 + 技能等级 * 2`、初始解锁 SP 35 / 升级 SP 25，以及与抗性同步的限时护盾到期/破盾和 AI 提名限制。
- **强度与吸伤基准**按玩家和人形怪分别检查 1～10 级。强度为等级 × 10，单段和三段联弹分别输入 150、450 点，核实吸收量、容量扣除与立场加成。20 组均须通过，任一组偏离就返回非零。工作流摘要列出差值，`energy-shield` 附件保留逐项期望值和实测值 14 天。复现时可在第二条命令末尾加上 JSON 输出路径。

[工作流](../../.github/workflows/energy-shield.yml) 监听相关路径的主线推送、面向主线的 PR，并支持手动运行及每日北京时间 04:37 巡检。主线直推后的失败用于报警，不撤销提交。源码执行器运行 AS2 方法和两个 XFL 脚本片段，用测试环境提供背包、消息和帧调用。实际 SWF、Flash 帧率和端到端战斗仍需独立验证。
