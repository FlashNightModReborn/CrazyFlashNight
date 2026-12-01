---
paths:
  - "launcher/src/**/*.cs"
---

- 游戏准入、文本 lease、指针票据与撤销回执由 `SessionInputAuthority` 统一裁决，新增消费端接入既有权威。
- 不新增向 Flash HWND 主动 `SetFocus` 或反复抢焦点的恢复路径；输入恢复依赖对应身份与回执。
- 既有 `SetFocus(IntPtr.Zero)` 仅用于文本框结束编辑时释放自身线程焦点，不等于向游戏交接，不扩大用途。
- `UnifiedInputHost` 是独立 backend assembly probe；生产入口仍为 `GuardianForm`，不恢复旧候选启动开关。
- 改 owner 交接时沿命中域核对 session、epoch、endpoint / instance，覆盖替换、撤销及迟到回执。
- `SessionInputAuthority` 锁内不做 socket 写入或 V8 调用，保持既有串行输出顺序。
- 局部改动只选命中 focused tests；跨层扩展条件见 [Host 验证](../../agentsDoc/testing-guide.md#host)。
