# NPC A3 历史入口已退役（#557）

现行命令为 `node tools/cf7-agent/npcshop --check`。隔离档实机、浏览器和异常恢复见 [NPC 商店回归](../../cf7-agent/npcshop/README.md)。

旧入口只返回 `NOT_ADMITTED` 和退出码 2，旧参数不会触发写入或产生新回执。历史 bundle 保持原有语义；需要追溯时按其原始提交查阅相应验证器。退役前的工具可在 Git 提交 `b21cdf64da3` 中查看。

[材料商店](../material-shop/README.md) 的现役依赖迁至 `../shop-shared/`。旧二级结算按钮、构建文件数量、脚本文本与测试名摘要不再作为当前直结交易的通过条件。
