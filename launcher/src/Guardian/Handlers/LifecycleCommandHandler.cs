// BMH 拆分：ready / ping / cancel_launch。
// 零行为改动，纯搬运。

using System;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Guardian.Handlers
{
    internal static class LifecycleCommandHandler
    {
        /// <summary>
        /// Phase D Step D9: 冷启动 prewarm 触发. Prewarm() 内部 session-level latch
        /// (_prewarmTriggered) 保证一次 launcher 生命周期仅尝试一次 — bootstrap.html
        /// reload / 双 rAF 导致 ready 多发也 no-op.
        /// </summary>
        internal static void HandleReady(GameLaunchFlow launchFlow)
        {
            if (launchFlow != null)
            {
                try { launchFlow.Prewarm(); }
                catch (Exception ex) { LogManager.Log("[BMH] Prewarm invoke error: " + ex.Message); }
            }
        }

        internal static void HandlePing(BootstrapPanel bootForm, JToken payload)
        {
            BootstrapCommandHelpers.PostPong(bootForm, payload);
        }

        // Idle may still own a pending character or settings inspection.
        internal static void HandleCancelLaunch(GameLaunchFlow launchFlow) =>
            launchFlow?.Reset(null, "user_cancel");

    }
}
