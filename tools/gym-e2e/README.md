# 健身训练隔离候选验收

`run-candidate.js` 每次生成独立的 `cf7_agent_gym_<随机标识>` 测试槽。只读校验来源角色后发布未绑定业务快照，训练只在克隆槽进行；运行前必须显式指定唯一隔离候选、来源槽、build identity 与 payload closure。它通过 `agent_control openGym` 调用正式 AS2 木人桩入口，再用候选页面的可见按钮和 CDP Input 触发操作；不能从 HTTP、脚本或 DOM 直接发送训练业务命令。

训练前后和重启时，账本只接受 `saves/slots-v1/<slot>.json` 中带 Host 绑定的角色。保留在 `saves/<slot>.json` 的导入输入不参与训练成果判定。

先执行 `node tools/gym-e2e/self-test.js` 和只读预检：

```powershell
node tools/gym-e2e/preflight.js --candidate-root '<候选绝对路径>' --seed-slot '<来源槽名>' --allow-read-only-live-seed --expected-build-identity '<64位SHA256>' --expected-payload-closure '<64位SHA256>'
```

只开关候选面板、不点击训练按钮：

```powershell
node tools/gym-e2e/run-candidate.js --candidate-root '<候选绝对路径>' --seed-slot '<来源槽名>' --allow-read-only-live-seed --expected-build-identity '<64位SHA256>' --expected-payload-closure '<64位SHA256>' --execute-isolated-candidate --observe-only
```

完整付费旅程需要另外显式授权测试槽写入的开关：

```powershell
node tools/gym-e2e/run-candidate.js --candidate-root '<候选绝对路径>' --seed-slot '<来源槽名>' --allow-read-only-live-seed --expected-build-identity '<64位SHA256>' --expected-payload-closure '<64位SHA256>' --execute-isolated-candidate --allow-clone-training-writes
```

完整旅程固定为：开始木人桩金币项目并在完成前选择切换，面板只预备显式确认且健身业务字段零变化；确认切换后核验会话取消与字段零变化；重新开始并完成金币永久空攻加成，核验金币、加成和经验。完成 K 点技能点项目后核验 K 点和技能点。两笔训练各自核对当前会话对应的 Host `asset` 提交、磁盘身份、余额与版本递增。以新 PID 重启后，要求 JSON 字节和提交身份都不变，期间 SOL 不应变化。被动观察器检查当前候选进程身份、CDP 端口归属、实际加载 Web 脚本摘要、可信页面点击及 AS2 完成回执。所有截图、哈希链 transcript 与报告写在 `tmp/workbench-live-e2e/gym/<run>/`。成功收尾会保留独立测试槽，并清理其克隆锁和恢复记录；不会回写来源槽。

中断后保留本次槽名对应的 `tmp/workbench-live-e2e/locks/` 和 `manual-recovery/` 文件。先确认无 Launcher/Flash 进程，再按[离线处置说明](../workbench-live-e2e/lib/README.md)检查。只允许清理未启动且归属、内容可证的原始种子。运行过或出现异常变化的测试槽必须保留。
