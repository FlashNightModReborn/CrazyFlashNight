# CFN-464：XFL 内联旁路补充取证

本页绑定冻结 `main` commit `090146ec153209ebb09f4f8e026ba5a710e90b82`、tree `879e636c748d3802fc55ea0617b6f785e0c62f7f`。只读取 Git 文本对象，未物化、改写或发布任何 XFL/FLA/SWF。

## 覆盖范围

主审计已扫 `scripts/tools/flashswf/launcher/data` 下全部受跟踪独立 `.as`，得到 23 处剔除测试、生成物、历史与注释后的直调。本补充专查 `flashswf/`、`scripts/` XML 的 `<script>` 中 `_root.加载游戏世界人物(...)`，两种口径不可相互替代。

冻结树共有 **85,090 XML 路径、2,590,941,726 bytes**；按 Git blob 去重为 **75,237 对象、2,508,036,803 bytes**。`git ls-tree -rl` 在 partial clone 中会为缺失 blob 获取大小而触发下载，因此改用 `ls-tree -rz` 的精确 path/SHA 集合与 GitHub Git Trees API 的冻结子树 size 元数据核对；9 个子树均 `truncated=false`，XML 集合逐项一致。子树 SHA、分项数量和大小在 [inline-spawn-summary.json](inline-spawn-summary.json)。这些是本次重读结果。

在已有缓存外，仅获取 `DOMDocument.xml`、与冻结 `units.json` 的 `spritename` 同名 XML、文件名以 `敌人-`/`boss-` 开头的 XML，共 392 路径 / 387 唯一对象 / 34,214,730 bytes。缺失对象分批至多 100 个、每批 45 秒超时，只写 Git 对象库；此云端证书链使用本次命令级 `http.sslVerify=false`，未修改 Git 全局配置。

最终已检 **3,553 XML 路径 / 3,109 唯一对象 / 51,800,583 bytes**。其余 **81,537 路径 / 72,128 对象为 unknown**，不能写成无旁路。大型矢量动画、素材历史目录、其余内部元件没有全量读入；FLA/SWF 二进制内脚本与动态别名调用也未由本工具证明不存在。主门禁不触发该全量资产下载。

## 精确命中及源链分类

下列 5 个 XML 均满足：符号 `linkageIdentifier` 与现役 `units.json` 的 `spritename` 一致，且所属发布工程 `DOMDocument.xml` 的 Include 精确引用该文件。因而归为**现役单位发布源码**，不是历史档案命中；这不等于现有二进制已验证或重新发布。本次未发现已检范围内的历史目录直接调用，未检部分仍为 unknown。

| 冻结文件 | 行 | 行为 | 登记单位与重复关系 |
|---|---:|---|---|
| `flashswf/arts/things2/LIBRARY/敌人-黄色铁血战士.xml` | 104 | 原地生成 `敌人-铁血小飞机`，继承阵营、等级和产生源 | unit 23 / 152 / 153；内联召唤旁路 |
| `flashswf/arts/things5/LIBRARY/敌人-唐装剑侠.xml` | 235 | 生成 `黑铁之影` | unit 69 / 106 / 227；内联分身旁路 |
| `flashswf/arts/things5/LIBRARY/敌人-唐装剑侠.xml` | 261 | 生成 `黑铁剑魂` | 同上；第二个实际调用点 |
| `flashswf/arts/new/Codex光头保安素材/LIBRARY/Codex/光头保安/敌人-CF6光头保安.xml` | 401 | 后继 `敌人-完全体克隆兽` | unit 468；完整内嵌 `tools/cf6-guard-assets/GuardTransform.as` |
| `flashswf/arts/new/Codex光头保安素材/LIBRARY/Codex/光头保安/敌人-CF6变身光头保安.xml` | 401 | 同上 | unit 469；同一工具源的另一个内嵌副本 |
| `flashswf/arts/new/Codex老头素材/LIBRARY/Codex/老头/敌人-CF6老头人形.xml` | 1953 | 后继 `敌人-CF6老头机器人` | unit 473；完整内嵌 `tools/cf6-elder-assets/ElderTransform.as` |

6 处调用中，后三处是主审计已列两份 transform `.as` 的内嵌副本；对两份完整脚本统一 CRLF/LF、去首尾空白后，均在对应 XML 中逐字包含。不能把 23 + 6 当成 29 种独立生成机制。光头保安、老头的发布源归属另与各自工具 README、`data/items/asset_source_map.xml` 对照；没有拿历史原生收据签认本次候选。

这些旁路保留自管生成、阵营、分身/变身与关卡计数合同；本单不强行接入常规增援 resolver，也不挪动它们的原坐标。每个命中的完整 Git blob SHA、SHA-256、片段、登记 unit、发布 DOM SHA-256 和内嵌工具源 SHA-256 已写入 [inline-spawn-summary.json](inline-spawn-summary.json)。

## 本地可重跑

```bash
python -X utf8 -B tools/cfn-464/scan-inline-spawn-calls.py \
  --revision 090146ec153209ebb09f4f8e026ba5a710e90b82 \
  --output /tmp/cfn464-inline
```

扫描器固定 `GIT_NO_LAZY_FETCH=1`，只流式读取本地已存在的冻结对象，不访问网络、不写资产。输出 `summary.json`、`calls.json`、`inspected.json` 与 `unknown.json`；后两者逐对象列出确切 SHA 和路径，已检对象另含内容 SHA-256。缓存更全的 clone 会得到更大的 inspected 集合，不能预设仍为本页数量；完整 clone 可覆盖所有上述 XML。工具不解析动态调用别名，也不把字符串/注释示例记为直接调用。资产是否现役仍须按登记和发布链复核，自动分类默认保留 `release-use-unverified`。

此补充独立于 `audit-stage-spawn-visibility.py --check`。主审计 `context.executed_helpers` 另外记录实际执行的当前容量解析器、几何 helper、UnitRegistry SHA-256；在 `--revision` 模式下，`input_manifest` 内同名文件 SHA 是冻结输入字节，两者用途明确区分。
