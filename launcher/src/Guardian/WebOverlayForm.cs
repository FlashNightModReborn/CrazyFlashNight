using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Text;
using System.Threading;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using CF7Launcher.Bus;
using CF7Launcher.Diagnostic;
using CF7Launcher.Fonts;
using CF7Launcher.Guardian.Hud;
using CF7Launcher.Guardian.InputOwnership;
using CF7Launcher.Tasks;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Guardian
{
    /// <summary>
    /// WebView2 透明覆盖层窗口。
    /// 作为独立顶层窗口悬浮于 Flash HWND 之上，承载 HTML/CSS/JS 渲染的 UI。
    ///
    /// 透明度架构：
    /// - Form.TransparencyKey + WS_EX_LAYERED 实现像素级透明
    /// - TransparencyKey 颜色像素：视觉透明 + 点击穿透（无需轮询切换）
    /// - 非 TransparencyKey 像素（notch/toast）：可见 + 可点击
    /// </summary>
    public partial class WebOverlayForm : Form, IToastSink, INotchSink, IDisposable
    {
        private AssetWorkbenchTask _assetWorkbenchTask;
        private MapWorkbenchTask _mapWorkbenchTask;
        private JObject _mapFrozenDefinition;
        public void SetMapDomain(MapDomainTask domain)
        {
            _mapWorkbenchTask = new MapWorkbenchTask(_projectRoot, domain);
        }

        private async void HandleMapWorkbenchMessage(string json, string source)
        {
            if (!CanAcceptPanelDocumentMessages || _panelHost == null
                || !Uri.TryCreate(source, UriKind.Absolute, out var origin)
                || origin.Scheme != "https" || origin.Host != "overlay.local" || !origin.IsDefaultPort
                || !MapWorkbenchTask.TryReadRequest(json, _panelHost.ActivePanelName, _panelHost.ActivePanelInstanceId, out var message, out var request)) return;
            string instance = (string)message["panelInstanceId"];
            if ((string)message["cmd"] == "close") { TryCloseOrdinaryPanelExact(MapWorkbenchTask.Panel, instance); return; }
            _mapWorkbenchTask ??= new MapWorkbenchTask(_projectRoot);
            JObject response;
            if ((string)message["cmd"] == "asset-pick")
            {
                using var picker = new OpenFileDialog { Title = "选择地图图块或头像", Filter = "图片|*.png;*.webp;*.jpg;*.jpeg", Multiselect = false, CheckFileExists = true };
                response = picker.ShowDialog(this) == DialogResult.OK
                    ? await _mapWorkbenchTask.StageFileAsync(picker.FileName)
                    : new JObject { ["success"] = true, ["data"] = new JObject { ["cancelled"] = true } };
            }
            else response = await _mapWorkbenchTask.ExecuteAsync(request);
            if (IsDisposed || Disposing || _panelHost.ActivePanelName != MapWorkbenchTask.Panel || _panelHost.ActivePanelInstanceId != instance) return;
            if ((string)message["cmd"] == "open-source" && response.Value<bool>("success"))
            {
                try { Process.Start(new ProcessStartInfo((string)response["data"]["entry"]) { UseShellExecute = true }); }
                catch (Exception error) { response["success"] = false; response["error"] = "制作源已定位，但未能打开：" + error.Message; }
            }
            response["type"] = "panel_resp"; response["panel"] = MapWorkbenchTask.Panel; response["domain"] = MapWorkbenchTask.Domain;
            response["cmd"] = message["cmd"]; response["callId"] = message["callId"]; response["panelInstanceId"] = instance;
            PostToWeb(response.ToString(Newtonsoft.Json.Formatting.None));
        }

        private async void HandleAssetWorkbenchMessage(string json, string source)
        {
            if (!CanAcceptPanelDocumentMessages || _panelHost == null
                || !Uri.TryCreate(source, UriKind.Absolute, out var origin)
                || origin.Scheme != "https" || origin.Host != "overlay.local"
                || !origin.IsDefaultPort
                || !AssetWorkbenchTask.TryReadRequest(json, _panelHost.ActivePanelName,
                    _panelHost.ActivePanelInstanceId, out var message, out var request)) return;
            string instance = message.Value<string>("panelInstanceId");
            if (message.Value<string>("cmd") == "close")
            {
                TryCloseOrdinaryPanelExact(AssetWorkbenchTask.Panel, instance);
                return;
            }
            _assetWorkbenchTask ??= new AssetWorkbenchTask(_projectRoot);
            var response = await _assetWorkbenchTask.ExecuteAsync(request);
            if (IsDisposed || Disposing || _panelHost.ActivePanelName != AssetWorkbenchTask.Panel
                || _panelHost.ActivePanelInstanceId != instance) return;
            response["type"] = "panel_resp";
            response["panel"] = AssetWorkbenchTask.Panel;
            response["domain"] = AssetWorkbenchTask.Domain;
            response["cmd"] = message["cmd"];
            response["callId"] = message["callId"];
            response["panelInstanceId"] = instance;
            PostToWeb(response.ToString(Newtonsoft.Json.Formatting.None));
        }

        #region Win32

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter,
            int X, int Y, int cx, int cy, uint uFlags);

        [DllImport("user32.dll")]
        private static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);

        [DllImport("user32.dll")]
        private static extern int GetWindowLong(IntPtr hWnd, int nIndex);

        [DllImport("user32.dll")]
        private static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern IntPtr SetWindowsHookEx(int idHook, LowLevelMouseProc lpfn, IntPtr hMod, uint dwThreadId);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool UnhookWindowsHookEx(IntPtr hhk);

        [DllImport("user32.dll")]
        private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

        [DllImport("kernel32.dll", CharSet = CharSet.Auto)]
        private static extern IntPtr GetModuleHandle(string lpModuleName);

        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool IsChild(IntPtr hWndParent, IntPtr hWnd);

        private delegate IntPtr LowLevelMouseProc(int nCode, IntPtr wParam, IntPtr lParam);

        private static readonly uint _ourPid = (uint)System.Diagnostics.Process.GetCurrentProcess().Id;

        internal enum SessionForegroundKind
        {
            Null,
            Owner,
            OwnerTree,
            Overlay,
            OverlayTree,
            GuardianProcess,
            External
        }

        internal readonly struct SessionForegroundSnapshot
        {
            internal SessionForegroundSnapshot(
                IntPtr foregroundHwnd,
                uint foregroundPid,
                SessionForegroundKind kind)
            {
                ForegroundHwnd = foregroundHwnd;
                ForegroundPid = foregroundPid;
                Kind = kind;
            }

            internal IntPtr ForegroundHwnd { get; }
            internal uint ForegroundPid { get; }
            internal SessionForegroundKind Kind { get; }

            internal bool IsSessionOwned
            {
                get
                {
                    return Kind != SessionForegroundKind.Null
                        && Kind != SessionForegroundKind.External;
                }
            }

            internal string OwnershipLabel
            {
                get
                {
                    if (Kind == SessionForegroundKind.Null) return "null";
                    return IsSessionOwned ? "session" : "external";
                }
            }

            internal string KindLabel
            {
                get
                {
                    switch (Kind)
                    {
                        case SessionForegroundKind.Owner: return "owner";
                        case SessionForegroundKind.OwnerTree: return "owner_tree";
                        case SessionForegroundKind.Overlay: return "overlay";
                        case SessionForegroundKind.OverlayTree: return "overlay_tree";
                        case SessionForegroundKind.GuardianProcess: return "guardian_process";
                        case SessionForegroundKind.External: return "external";
                        default: return "null";
                    }
                }
            }
        }

        // Desktop cursor 的前台判定要覆盖两种同一游戏会话状态：
        // 1. Guardian/overlay/native cursor 等同进程窗口成为 foreground。
        // 2. 嵌入后的 Flash 子窗口仍短暂保留 foreground，PID 可能仍是 Flash 进程。
        // alt-tab 到外部程序时，PID 和 owner 子窗口树都会不匹配，cursor 应退场。
        internal static bool IsDesktopCursorSessionForeground(IntPtr ownerHwnd)
        {
            return IsDesktopCursorSessionForeground(ownerHwnd, IntPtr.Zero);
        }

        internal static bool IsDesktopCursorSessionForeground(
            IntPtr ownerHwnd,
            IntPtr overlayHwnd)
        {
            return CaptureSessionForegroundSnapshot(ownerHwnd, overlayHwnd)
                .IsSessionOwned;
        }

        internal static SessionForegroundSnapshot CaptureSessionForegroundSnapshot(
            IntPtr ownerHwnd,
            IntPtr overlayHwnd)
        {
            IntPtr fg = GetForegroundWindow();
            uint pid;
            pid = 0;
            if (fg != IntPtr.Zero)
                GetWindowThreadProcessId(fg, out pid);

            bool foregroundIsOwner = ownerHwnd != IntPtr.Zero && fg == ownerHwnd;
            bool foregroundInOwnerTree = ownerHwnd != IntPtr.Zero
                && fg != IntPtr.Zero && !foregroundIsOwner && IsChild(ownerHwnd, fg);
            bool foregroundIsOverlay = overlayHwnd != IntPtr.Zero && fg == overlayHwnd;
            bool foregroundInOverlayTree = overlayHwnd != IntPtr.Zero
                && fg != IntPtr.Zero && !foregroundIsOverlay && IsChild(overlayHwnd, fg);

            return ClassifySessionForeground(
                fg,
                pid,
                _ourPid,
                foregroundIsOwner,
                foregroundInOwnerTree,
                foregroundIsOverlay,
                foregroundInOverlayTree);
        }

        internal static SessionForegroundSnapshot ClassifySessionForeground(
            IntPtr foregroundHwnd,
            uint foregroundPid,
            uint guardianPid,
            bool foregroundIsOwner,
            bool foregroundInOwnerTree,
            bool foregroundIsOverlay,
            bool foregroundInOverlayTree)
        {
            SessionForegroundKind kind;
            if (foregroundHwnd == IntPtr.Zero)
                kind = SessionForegroundKind.Null;
            else if (foregroundIsOverlay)
                kind = SessionForegroundKind.Overlay;
            else if (foregroundInOverlayTree)
                kind = SessionForegroundKind.OverlayTree;
            else if (foregroundIsOwner)
                kind = SessionForegroundKind.Owner;
            else if (foregroundInOwnerTree)
                // 嵌入的 Flash HWND 仍可能属于 Flash 进程，但一定在 owner 树内。
                kind = SessionForegroundKind.OwnerTree;
            else if (foregroundPid != 0 && foregroundPid == guardianPid)
                kind = SessionForegroundKind.GuardianProcess;
            else
                kind = SessionForegroundKind.External;

            return new SessionForegroundSnapshot(
                foregroundHwnd,
                foregroundPid,
                kind);
        }

        internal static bool IsPanelFocusTargetForeground(IntPtr foregroundHwnd,
            IntPtr overlayHwnd, bool foregroundInOverlayTree)
        {
            return overlayHwnd != IntPtr.Zero
                && (foregroundHwnd == overlayHwnd || foregroundInOverlayTree);
        }

        internal static string ResolvePanelCloseGameCommand(string panel)
        {
            if (panel == "kshop") return "shopPanelClose";
            if (panel == "map") return "mapPanelClose";
            if (panel == "stage-select") return "stageSelectPanelClose";
            if (panel == "tasks") return "taskPanelClose";
            // team / arena / pets / mercs 故意留 null：普通关闭没有需要 AS2 清理的状态，
            // team 内宠物视图关闭不能调用 petPanelClose，否则会重建旧 Flash 战宠图标。
            // team 仍须走 exact Host-owned close；旧 pets / mercs close 信封在路由入口 fail-closed。
            // arena 的定制赛结算页例外：由 close 消息携带 returnBase=true，
            // 走 ShouldReturnBaseOnPanelClose() 的专用回基地命令，不污染普通 close 语义。
            return null;
        }

        internal static bool ShouldReturnBaseOnPanelClose(string panel, JObject parsed)
        {
            if (panel != "arena" || parsed == null) return false;
            return parsed.Value<bool?>("returnBase") ?? false;
        }

        internal static bool ShouldRejectForeignPanelClose(
            JObject parsed,
            string activePanel,
            bool characterBuildRecoveryBarrier)
        {
            if (parsed == null
                || !HasExactStringValue(
                    parsed["cmd"], "close"))
            {
                return false;
            }
            // Once the character-build visual has detached, no browser document owns its close
            // authority. Only the Host-only recovery response may release the retained pause.
            if (characterBuildRecoveryBarrier
                && !string.Equals(
                    activePanel,
                    "workbench",
                    StringComparison.Ordinal))
            {
                return true;
            }
            return !string.IsNullOrEmpty(activePanel)
                && !HasExactStringValue(
                    parsed["panel"],
                    activePanel);
        }

        internal enum PanelDomainRoute
        {
            Legacy,
            Close,
            Inventory,
            NpcShop,
            Crafting,
            Hairdresser,
            PlasticSurgery,
            GaragePurchase,
            Sleep,
            Bookshelf,
            BookComic,
            Cf6Highway,
            Gym,
            Settings,
            EquipmentTuning,
            ItemUse,
            Loadout,
            Skills,
            Tablet,
            Subway,
            EggStageSelect,
            Unsupported
        }

        /// <summary>close 始终优先；其余带 domain 的请求不得回落 legacy 全局 cmd 路由。</summary>
        internal static PanelDomainRoute ResolvePanelDomainRoute(string cmd, string domain)
        {
            if (cmd == "close") return PanelDomainRoute.Close;
            if (domain == null) return PanelDomainRoute.Legacy;
            if (domain.Length == 0) return PanelDomainRoute.Unsupported;
            if (domain == "inventory") return PanelDomainRoute.Inventory;
            if (domain == "npcshop") return PanelDomainRoute.NpcShop;
            if (domain == "crafting") return PanelDomainRoute.Crafting;
            if (domain == "hairdresser") return PanelDomainRoute.Hairdresser;
            if (domain == "surgery") return PanelDomainRoute.PlasticSurgery;
            if (domain == "garage") return PanelDomainRoute.GaragePurchase;
            if (domain == "sleep") return PanelDomainRoute.Sleep;
            if (domain == "bookshelf") return PanelDomainRoute.Bookshelf;
            if (domain == "book-comic") return PanelDomainRoute.BookComic;
            if (domain == "cf6-highway") return PanelDomainRoute.Cf6Highway;
            if (domain == "gym") return PanelDomainRoute.Gym;
            if (domain == "settings") return PanelDomainRoute.Settings;
            if (domain == "equipment_tuning") return PanelDomainRoute.EquipmentTuning;
            if (domain == "item_use") return PanelDomainRoute.ItemUse;
            if (domain == "loadout") return PanelDomainRoute.Loadout;
            if (domain == "skills") return PanelDomainRoute.Skills;
            if (domain == "tablet") return PanelDomainRoute.Tablet;
            if (domain == "subway") return PanelDomainRoute.Subway;
            if (domain == "egg_stage_select") return PanelDomainRoute.EggStageSelect;
            return PanelDomainRoute.Unsupported;
        }

        internal static PanelDomainRoute ResolvePanelDomainRouteFromEnvelope(
            string cmd,
            JObject parsed)
        {
            if (cmd == "close") return PanelDomainRoute.Close;
            JProperty property = parsed != null
                ? parsed.Property("domain")
                : null;
            if (property == null)
                return ResolvePanelDomainRoute(cmd, (string)null);
            if (property.Value == null
                || property.Value.Type != JTokenType.String)
            {
                return PanelDomainRoute.Unsupported;
            }
            return ResolvePanelDomainRoute(
                cmd,
                property.Value.Value<string>());
        }

        internal static bool IsStrictDomainlessPanelEnvelope(JObject parsed)
        {
            return parsed != null && parsed.Property("domain") == null;
        }

        /// <summary>
        /// Never serialize the generic minigame envelope at the routing boundary. Logging the raw
        /// JSON here would expose session payloads before game-specific handling can redact them.
        /// </summary>
        internal static string FormatPanelEnvelopeLog(string cmd, string json)
        {
            string redacted;
            return AuthorityLogFormatter.TryFormatPanelEnvelope(
                    cmd, json, out redacted)
                ? redacted
                : "[Panel] HandlePanelMessage: " + json;
        }

        internal static bool IsValidSkillCloseEnvelope(JObject parsed, string activePanel, string activePanelInstanceId)
        {
            if (parsed == null || activePanel != "skills"
                || string.IsNullOrEmpty(activePanelInstanceId)) return false;
            bool hasReason = parsed.Property("reason") != null;
            if (parsed.Count != (hasReason ? 5 : 4)) return false;
            foreach (JProperty property in parsed.Properties())
                if (property.Name != "type" && property.Name != "panel" && property.Name != "cmd"
                    && property.Name != "panelInstanceId"
                    && property.Name != "reason") return false;
            if (!HasExactStringValue(parsed["type"], "panel")
                || !HasExactStringValue(parsed["panel"], "skills")
                || !HasExactStringValue(parsed["cmd"], "close")
                || !HasExactStringValue(
                    parsed["panelInstanceId"],
                    activePanelInstanceId))
            {
                return false;
            }
            return !hasReason
                || HasExactStringValue(
                    parsed["reason"],
                    "navigate_character_build");
        }

        internal static bool IsValidPreparationChildReturnCloseEnvelope(
            JObject parsed,
            string activePanel,
            string activePanelInstanceId)
        {
            if (parsed == null
                || !LauncherCommandRouter
                    .IsPreparationChildPanelName(activePanel)
                || string.IsNullOrEmpty(activePanelInstanceId)
                || parsed.Count != 5)
            {
                return false;
            }
            foreach (JProperty property in parsed.Properties())
            {
                if (property.Name != "type"
                    && property.Name != "panel"
                    && property.Name != "cmd"
                    && property.Name != "panelInstanceId"
                    && property.Name != "reason")
                {
                    return false;
                }
            }
            return HasExactStringValue(
                    parsed["type"],
                    "panel")
                && HasExactStringValue(
                    parsed["panel"],
                    activePanel)
                && HasExactStringValue(
                    parsed["cmd"],
                    "close")
                && HasExactStringValue(
                    parsed["panelInstanceId"],
                    activePanelInstanceId)
                && HasExactStringValue(
                    parsed["reason"],
                    "navigate_character_build");
        }

        internal static bool IsValidWorkbenchCloseEnvelope(JObject parsed,
            string activePanel, string activePanelInstanceId)
        {
            if (parsed == null || activePanel != "workbench"
                || string.IsNullOrEmpty(activePanelInstanceId)) return false;
            bool hasReason = parsed.Property("reason") != null;
            if (parsed.Count != (hasReason ? 5 : 4)) return false;
            foreach (JProperty property in parsed.Properties())
                if (property.Name != "type" && property.Name != "panel" && property.Name != "cmd"
                    && property.Name != "panelInstanceId" && property.Name != "reason") return false;
            if (!HasExactStringValue(parsed["type"], "panel")
                || !HasExactStringValue(parsed["panel"], "workbench")
                || !HasExactStringValue(parsed["cmd"], "close")
                || !HasExactStringValue(parsed["panelInstanceId"], activePanelInstanceId))
                return false;
            if (!hasReason) return true;
            string reason = parsed["reason"].Type == JTokenType.String
                ? (string)parsed["reason"] : null;
            LauncherCommandRouter.CharacterBuildPreparationTarget
                preparationTarget;
            return reason == "mount_failed"
                || reason == "lazy_user_cancel" || reason == "lazy_cancel"
                || reason == "lazy_load_failed" || reason == "lazy_register_failed"
                || reason == "lazy_register_missing"
                || reason == "navigate_reward_inbox"
                || LauncherCommandRouter
                    .TryParseCharacterBuildPreparationCloseReason(
                        reason,
                        out preparationTarget);
        }

        internal static string
            BuildCharacterBuildPreparationRecoveryPayload(
                string panelInstanceId,
                bool preparationNavigationV1 = false)
        {
            if (string.IsNullOrEmpty(panelInstanceId))
                return null;
            string returnFocusAction;
            if (!LauncherCommandRouter
                    .TryNormalizeCharacterBuildReturnFocusAction(
                        preparationNavigationV1
                            ? "preparation-menu"
                            : "skills",
                        out returnFocusAction))
            {
                return null;
            }
            JObject initData =
                new JObject
                {
                    ["mode"] = "runtime",
                    ["profile"] = "battlebox",
                    ["view"] = "build",
                    ["source"] = "nativehud_equipment",
                    ["debug"] = false,
                    ["returnFocusAction"] =
                        returnFocusAction
                };
            if (preparationNavigationV1)
                initData["preparationNavigationV1"] = true;
            return PanelHostController.BuildPanelOpenPayload(
                "workbench",
                initData.ToString(
                    Newtonsoft.Json.Formatting.None),
                panelInstanceId);
        }

        private void RestoreCharacterBuildAfterPreparationArmFailure(
            string panelInstanceId,
            LauncherCommandRouter.CharacterBuildPreparationTarget
                target,
            string reason)
        {
            string payload =
                BuildCharacterBuildPreparationRecoveryPayload(
                    panelInstanceId,
                    _commandRouter != null
                        && _commandRouter.PreparationNavigationV1);
            bool restored =
                payload != null
                && TryPostToWeb(payload);
            PostToWeb(
                "{\"type\":\"toast\",\"text\":\"整备导航当前不可用，已返回角色构筑\"}");
            LogManager.Log(
                "event=character_build_preparation_navigation_preserved target="
                + target.ToString().ToLowerInvariant()
                + " panel_instance=" + panelInstanceId
                + " reason=" + (reason ?? "unknown")
                + " web_restored="
                + (restored ? "true" : "false"));
        }

        internal static string BuildPanelForceClosePayload(string activePanel,
            string activePanelInstanceId, string reason)
        {
            if (string.IsNullOrEmpty(reason)) return null;
            JObject payload = new JObject
            {
                ["type"] = "panel_cmd",
                ["cmd"] = "force_close",
                ["reason"] = reason
            };
            if (IsExactHostOwnedPanel(activePanel))
            {
                if (string.IsNullOrEmpty(activePanelInstanceId)) return null;
                payload["panel"] = activePanel;
                payload["panelInstanceId"] = activePanelInstanceId;
            }
            return payload.ToString(Newtonsoft.Json.Formatting.None);
        }

        internal static bool IsValidLootVisualCloseEnvelope(JObject parsed,
            string activePanel, string activePanelInstanceId, out string reason)
        {
            string panelInstanceId;
            if (!TryNormalizeLootVisualCloseEnvelope(parsed, out reason,
                    out panelInstanceId)
                || activePanel != "loot"
                || string.IsNullOrEmpty(activePanelInstanceId)) return false;
            return panelInstanceId == activePanelInstanceId;
        }

        internal static bool TryNormalizeLootVisualCloseEnvelope(JObject parsed,
            out string reason, out string panelInstanceId)
        {
            reason = null;
            panelInstanceId = null;
            if (parsed == null || parsed.Count != 5) return false;
            foreach (JProperty property in parsed.Properties())
                if (property.Name != "type" && property.Name != "panel"
                    && property.Name != "cmd" && property.Name != "reason"
                    && property.Name != "panelInstanceId") return false;
            reason = parsed.Value<string>("reason");
            panelInstanceId = parsed.Value<string>("panelInstanceId");
            bool reasonAllowed = reason == "terminal" || reason == "suspended"
                || reason == "invalid_init"
                || reason == "mount_failed" || reason == "lazy_load_failed"
                || reason == "lazy_register_failed"
                || reason == "lazy_register_missing";
            return reasonAllowed
                && LootPanelCoordinator.IsOpaque(panelInstanceId)
                && parsed.Value<string>("type") == "panel"
                && parsed.Value<string>("panel") == "loot"
                && parsed.Value<string>("cmd") == "close";
        }

        internal static string BuildLootPanelRecoveryCommand(
            LootPanelCoordinator.Binding binding, string reason, string recoveryNonce)
        {
            if (binding == null || !LootPanelCoordinator.IsOpaque(binding.ChestSessionId)
                || !LootPanelCoordinator.IsOpaque(binding.LootContainerId)
                || binding.ContainerEpoch < 1
                || binding.OpenAttemptSeq < 1
                || !LootPanelCoordinator.IsOpaque(recoveryNonce)
                || (reason != "web_mount_failed" && reason != "web_open_failed")) return null;
            var command = new JObject
            {
                ["task"] = "cmd",
                ["action"] = "lootPanelRecovery",
                ["chestSessionId"] = binding.ChestSessionId,
                ["lootContainerId"] = binding.LootContainerId,
                ["containerEpoch"] = binding.ContainerEpoch,
                ["openAttemptSeq"] = binding.OpenAttemptSeq,
                ["recoveryNonce"] = recoveryNonce,
                ["reason"] = reason
            };
            if (binding.SourceKind == LootPanelCoordinator.RewardInboxSource)
            {
                command["sourceKind"] =
                    LootPanelCoordinator.RewardInboxSource;
            }
            return command.ToString(Newtonsoft.Json.Formatting.None);
        }

        internal static bool IsActiveSkillPanel(string activePanel, string activePanelInstanceId)
        {
            return activePanel == "skills" && !string.IsNullOrEmpty(activePanelInstanceId);
        }

        internal static bool IsActiveStageSelectPanel(string activePanel, string activePanelInstanceId)
        {
            return activePanel == "stage-select" && !string.IsNullOrEmpty(activePanelInstanceId);
        }

        internal static bool IsActivePetPanelOwner(string activePanel,
            string activePanelInstanceId, JObject request)
        {
            return IsActiveTeamPanelOwner(
                "pets", activePanel, activePanelInstanceId, request);
        }

        internal static bool IsActiveMercPanelOwner(string activePanel,
            string activePanelInstanceId, JObject request)
        {
            return IsActiveTeamPanelOwner(
                "mercs", activePanel, activePanelInstanceId, request);
        }

        private static bool IsActiveTeamPanelOwner(string requestPanel,
            string activePanel, string activePanelInstanceId, JObject request)
        {
            return activePanel == "team"
                && !string.IsNullOrEmpty(activePanelInstanceId)
                && request != null
                && request.Value<string>("panel") == requestPanel
                && request.Value<string>("panelInstanceId") == activePanelInstanceId;
        }

        internal static bool ShouldRejectLegacyPetsClose(JObject parsed)
        {
            return parsed != null
                && HasExactStringValue(parsed["cmd"], "close")
                && HasExactStringValue(parsed["panel"], "pets");
        }

        internal static bool ShouldRejectLegacyMercsClose(JObject parsed)
        {
            return parsed != null
                && HasExactStringValue(parsed["cmd"], "close")
                && HasExactStringValue(parsed["panel"], "mercs");
        }

        internal static bool IsValidExactPanelCloseEnvelope(JObject parsed,
            string expectedPanel, string activePanel, string activePanelInstanceId)
        {
            return !string.IsNullOrEmpty(expectedPanel)
                && HasOnlyObjectKeys(
                    parsed, "type", "panel", "cmd", "panelInstanceId")
                && string.Equals(activePanel, expectedPanel, StringComparison.Ordinal)
                && !string.IsNullOrEmpty(activePanelInstanceId)
                && HasExactStringValue(parsed["type"], "panel")
                && HasExactStringValue(parsed["panel"], expectedPanel)
                && HasExactStringValue(parsed["cmd"], "close")
                && HasExactStringValue(
                    parsed["panelInstanceId"], activePanelInstanceId);
        }

        internal static bool IsActiveEquipmentTuningPanel(string activePanel,
            string activePanelInstanceId, JObject request)
        {
            return activePanel == "workbench"
                && !string.IsNullOrEmpty(activePanelInstanceId)
                && request != null
                && request.Value<string>("panel") == "workbench"
                && request.Value<string>("panelInstanceId") == activePanelInstanceId;
        }

        internal static bool IsActiveCharacterBuildPanel(string activePanel,
            string activePanelInstanceId, JObject request)
        {
            return activePanel == "workbench"
                && !string.IsNullOrEmpty(activePanelInstanceId)
                && request != null
                && request.Value<string>("panel") == "workbench"
                && request.Value<string>("panelInstanceId") == activePanelInstanceId;
        }

        internal static bool TryValidateCharacterBuildCandidateTooltipEnvelope(
            JObject parsed,
            string activePanel,
            string activePanelInstanceId,
            out JObject normalizedSource,
            out long sessionGeneration)
        {
            return TryValidateCharacterBuildCandidateSourceEnvelope(
                parsed,
                "tooltip",
                activePanel,
                activePanelInstanceId,
                out normalizedSource,
                out sessionGeneration);
        }

        internal static bool TryValidateCharacterBuildCandidateDiscardEnvelope(
            JObject parsed,
            string activePanel,
            string activePanelInstanceId,
            out JObject normalizedSource,
            out long sessionGeneration)
        {
            return TryValidateCharacterBuildCandidateSourceEnvelope(
                parsed,
                "discard",
                activePanel,
                activePanelInstanceId,
                out normalizedSource,
                out sessionGeneration);
        }

        private static bool TryValidateCharacterBuildCandidateSourceEnvelope(
            JObject parsed,
            string expectedCmd,
            string activePanel,
            string activePanelInstanceId,
            out JObject normalizedSource,
            out long sessionGeneration)
        {
            normalizedSource = null;
            sessionGeneration = 0;
            if (parsed == null
                || !HasOnlyObjectKeys(
                    parsed,
                    "type", "panel", "domain", "cmd", "callId",
                    "panelInstanceId", "payload")
                || activePanel != "workbench"
                || string.IsNullOrEmpty(activePanelInstanceId)
                || !HasExactStringValue(parsed["type"], "panel")
                || !HasExactStringValue(parsed["panel"], "workbench")
                || !HasExactStringValue(parsed["domain"], "inventory")
                || !HasExactStringValue(parsed["cmd"], expectedCmd)
                || !IsNonEmptyString(parsed["callId"])
                || !HasExactStringValue(
                    parsed["panelInstanceId"], activePanelInstanceId))
            {
                return false;
            }

            JObject payload = parsed["payload"] as JObject;
            JObject context = payload != null ? payload["context"] as JObject : null;
            if (!HasOnlyObjectKeys(payload, "v", "source", "context")
                || !IsBoundedInteger(payload["v"], 1, 1)
                || !HasOnlyObjectKeys(
                    context, "kind", "sessionGeneration")
                || !HasExactStringValue(
                    context["kind"], "character_build_candidate")
                || !IsBoundedInteger(
                    context["sessionGeneration"], 1, int.MaxValue)
                || !CharacterBuildProtocol.TryNormalizeBackpackSource(
                    payload["source"] as JObject, out normalizedSource))
            {
                return false;
            }
            sessionGeneration =
                context["sessionGeneration"].ToObject<long>();
            return true;
        }

        internal static bool TryValidateCharacterBuildCandidateReconcileSnapshotEnvelope(
            JObject parsed,
            string activePanel,
            string activePanelInstanceId,
            out long sessionGeneration)
        {
            sessionGeneration = 0;
            if (parsed == null
                || !HasOnlyObjectKeys(
                    parsed,
                    "type", "panel", "domain", "cmd", "callId",
                    "panelInstanceId", "payload")
                || activePanel != "workbench"
                || string.IsNullOrEmpty(activePanelInstanceId)
                || !HasExactStringValue(parsed["type"], "panel")
                || !HasExactStringValue(parsed["panel"], "workbench")
                || !HasExactStringValue(parsed["domain"], "inventory")
                || !HasExactStringValue(parsed["cmd"], "snapshot")
                || !IsNonEmptyString(parsed["callId"])
                || !HasExactStringValue(
                    parsed["panelInstanceId"], activePanelInstanceId))
            {
                return false;
            }

            JObject payload = parsed["payload"] as JObject;
            JObject context = payload != null ? payload["context"] as JObject : null;
            JArray requests = payload != null ? payload["requests"] as JArray : null;
            JObject singleRequest = requests != null && requests.Count == 1
                ? requests[0] as JObject : null;
            if (!HasOnlyObjectKeys(payload, "v", "requests", "context")
                || !IsBoundedInteger(payload["v"], 1, 1)
                || !HasOnlyObjectKeys(
                    context, "kind", "sessionGeneration")
                || !HasExactStringValue(
                    context["kind"], "character_build_candidate")
                || !IsBoundedInteger(
                    context["sessionGeneration"], 1, int.MaxValue)
                || singleRequest == null
                || !HasOnlyObjectKeys(singleRequest, "containerId", "offset", "limit")
                || !HasExactStringValue(singleRequest["containerId"], "背包")
                || !IsBoundedInteger(singleRequest["offset"], 0, 0)
                || !IsBoundedInteger(singleRequest["limit"], 50, 50))
            {
                return false;
            }
            sessionGeneration =
                context["sessionGeneration"].ToObject<long>();
            return true;
        }

        internal static bool HasInventoryPayloadContext(JObject parsed)
        {
            JObject payload = parsed != null ? parsed["payload"] as JObject : null;
            return payload != null && payload.Property("context") != null;
        }

        internal static bool IsInventoryOwnerPanel(string panel)
        {
            return panel == "workbench" || panel == "kshop"
                || panel == "npcshop" || panel == "crafting";
        }

        internal static bool IsExactHostOwnedPanel(string panel)
        {
            return IsInventoryOwnerPanel(panel)
                || panel == "loot" || panel == "skills" || panel == "stage-film";
        }

        internal static bool HasExactInventoryOwnerBinding(JObject parsed,
            string activePanel, string activePanelInstanceId)
        {
            return parsed != null
                && IsInventoryOwnerPanel(activePanel)
                && !string.IsNullOrEmpty(activePanelInstanceId)
                && HasExactStringValue(parsed["panel"], activePanel)
                && HasExactStringValue(
                    parsed["panelInstanceId"], activePanelInstanceId);
        }

        internal static bool HasExactPanelOwnerBinding(
            JObject parsed,
            string expectedPanel,
            string activePanel,
            string activePanelInstanceId)
        {
            return parsed != null
                && !string.IsNullOrEmpty(expectedPanel)
                && string.Equals(
                    activePanel,
                    expectedPanel,
                    StringComparison.Ordinal)
                && !string.IsNullOrEmpty(activePanelInstanceId)
                && HasExactStringValue(parsed["panel"], expectedPanel)
                && HasExactStringValue(
                    parsed["panelInstanceId"],
                    activePanelInstanceId);
        }

        /// <summary>
        /// Generic Inventory traffic is accepted only from the exact Host-owned panel
        /// document that created it. Loot and Character candidate tooltips keep their
        /// narrower, domain-specific validators and must never enter through this gate.
        /// </summary>
        internal static bool IsValidInventoryOwnerEnvelope(JObject parsed,
            string activePanel, string activePanelInstanceId)
        {
            return HasExactInventoryOwnerBinding(
                    parsed, activePanel, activePanelInstanceId)
                && HasOnlyObjectKeys(
                    parsed,
                    "type", "panel", "domain", "cmd", "callId",
                    "panelInstanceId", "payload")
                && HasExactStringValue(parsed["type"], "panel")
                && HasExactStringValue(parsed["domain"], "inventory")
                && IsNonEmptyString(parsed["cmd"])
                && IsNonEmptyString(parsed["callId"])
                && parsed["payload"] is JObject;
        }

        internal static bool IsValidInventoryOwnerCloseEnvelope(
            JObject parsed,
            string activePanel,
            string activePanelInstanceId)
        {
            if (!HasExactInventoryOwnerBinding(
                    parsed, activePanel, activePanelInstanceId))
            {
                return false;
            }
            if (activePanel == "workbench")
            {
                return IsValidWorkbenchCloseEnvelope(
                    parsed, activePanel, activePanelInstanceId);
            }
            bool hasReason = parsed.Property("reason") != null;
            if (!HasOnlyObjectKeys(
                    parsed,
                    hasReason
                        ? new[] { "type", "panel", "cmd", "panelInstanceId", "reason" }
                        : new[] { "type", "panel", "cmd", "panelInstanceId" })
                || !HasExactStringValue(parsed["type"], "panel")
                || !HasExactStringValue(parsed["cmd"], "close"))
            {
                return false;
            }
            if (!hasReason) return true;
            string reason = parsed["reason"].Type == JTokenType.String
                ? (string)parsed["reason"] : null;
            return reason == "mount_failed"
                || reason == "lazy_user_cancel"
                || reason == "lazy_cancel"
                || reason == "lazy_load_failed"
                || reason == "lazy_register_failed"
                || reason == "lazy_register_missing"
                || (activePanel == "npcshop"
                    && (reason == "button"
                        || reason == "escape"
                        || reason == "backdrop"
                        || reason == "toggle"))
                || (activePanel == "crafting"
                    && reason == "navigate_character_build");
        }

        /// <summary>
        /// Inventory operations issued from the embedded loot organizer remain inside the exact
        /// tracked loot lease. While loot owns PanelHost, a generic inventory envelope must not
        /// survive replacement of the document or panel instance that created it.
        /// </summary>
        internal static bool IsValidLootInventoryEnvelope(JObject parsed,
            string activePanel, string activePanelInstanceId)
        {
            if (parsed == null || parsed.Count != 7 || activePanel != "loot"
                || !LootPanelCoordinator.IsOpaque(activePanelInstanceId)) return false;
            foreach (JProperty property in parsed.Properties())
                if (property.Name != "type" && property.Name != "domain"
                    && property.Name != "panel" && property.Name != "cmd"
                    && property.Name != "callId" && property.Name != "panelInstanceId"
                    && property.Name != "payload") return false;
            return HasExactStringValue(parsed["type"], "panel")
                && HasExactStringValue(parsed["domain"], "inventory")
                && HasExactStringValue(parsed["panel"], "loot")
                && IsNonEmptyString(parsed["cmd"])
                && IsNonEmptyString(parsed["callId"])
                && HasExactStringValue(parsed["panelInstanceId"], activePanelInstanceId)
                && IsAllowedLootOrganizerInventoryPayload(
                    parsed.Value<string>("cmd"), parsed["payload"] as JObject);
        }

        private static bool IsAllowedLootOrganizerInventoryPayload(string cmd, JObject payload)
        {
            if (payload == null || !IsBoundedInteger(payload["v"], 1, 1))
                return false;
            if (cmd == "snapshot")
                return HasOnlyObjectKeys(payload, "v", "requests")
                    && IsExactLootOrganizerWindowSet(payload["requests"] as JArray);
            JObject source = payload["source"] as JObject;
            string sourceContainer;
            if (!TryReadLootOrganizerSource(source, out sourceContainer)) return false;
            if (cmd == "discard")
                return sourceContainer == "背包"
                    && HasOnlyObjectKeys(payload, "v", "source");
            if (cmd != "autoTransfer"
                || !HasOnlyObjectKeys(payload, "v", "source", "targetContainerId",
                    "policy", "windows")
                || !HasExactStringValue(payload["policy"], "mergeThenEmpty")
                || payload["targetContainerId"] == null
                || payload["targetContainerId"].Type != JTokenType.String) return false;
            string targetContainer = payload.Value<string>("targetContainerId");
            return ((sourceContainer == "背包" && targetContainer == "战备箱")
                    || (sourceContainer == "战备箱" && targetContainer == "背包"))
                && IsExactLootOrganizerWindowSet(payload["windows"] as JArray);
        }

        private static bool IsExactLootOrganizerWindowSet(JArray windows)
        {
            if (windows == null || windows.Count != 2) return false;
            bool hasBackpack = false;
            bool hasBattlebox = false;
            for (int i = 0; i < windows.Count; i++)
            {
                JObject window = windows[i] as JObject;
                if (window == null || !HasOnlyObjectKeys(window,
                        "containerId", "offset", "limit", "filterKey")
                    || !HasExactStringValue(window["filterKey"], "all")
                    || window["containerId"] == null
                    || window["containerId"].Type != JTokenType.String
                    || !IsBoundedInteger(window["offset"], 0, int.MaxValue)
                    || !IsBoundedInteger(window["limit"], 1, 100)) return false;
                string containerId = window.Value<string>("containerId");
                if (containerId == "背包" && !hasBackpack) hasBackpack = true;
                else if (containerId == "战备箱" && !hasBattlebox) hasBattlebox = true;
                else return false;
            }
            return hasBackpack && hasBattlebox;
        }

        private static bool TryReadLootOrganizerSource(JObject source, out string containerId)
        {
            containerId = null;
            if (source == null || !HasOnlyObjectKeys(source,
                    "containerId", "slot", "expectedLease")
                || source["containerId"] == null
                || source["containerId"].Type != JTokenType.String
                || !IsBoundedInteger(source["slot"], 0, int.MaxValue)
                || source["expectedLease"] == null
                || source["expectedLease"].Type != JTokenType.String
                || !LootPanelCoordinator.IsOpaque(source.Value<string>("expectedLease")))
                return false;
            containerId = source.Value<string>("containerId");
            return containerId == "背包" || containerId == "战备箱";
        }

        private static bool HasOnlyObjectKeys(JObject value, params string[] expected)
        {
            if (value == null || value.Count != expected.Length) return false;
            foreach (JProperty property in value.Properties())
            {
                bool found = false;
                for (int i = 0; i < expected.Length; i++)
                    if (property.Name == expected[i]) { found = true; break; }
                if (!found) return false;
            }
            return true;
        }

        private static bool IsNonEmptyString(JToken value)
        {
            return value != null && value.Type == JTokenType.String
                && !string.IsNullOrEmpty(value.Value<string>());
        }

        private static bool HasExactStringValue(JToken value, string expected)
        {
            return value != null && value.Type == JTokenType.String
                && string.Equals(value.Value<string>(), expected, StringComparison.Ordinal);
        }

        private static bool IsBoundedInteger(JToken value, int minimum, int maximum)
        {
            if (value == null || value.Type != JTokenType.Integer) return false;
            long candidate;
            try { candidate = value.ToObject<long>(); }
            catch { return false; }
            return candidate >= minimum && candidate <= maximum;
        }

        internal static bool IsBlackMarketSoftlockObservationEnabled(
            string setting)
        {
            return string.Equals(setting, "1", StringComparison.Ordinal);
        }

        internal static bool TryReadBlackMarketHeartbeat(
            JObject payload,
            string activePanelInstanceId,
            out JObject data)
        {
            data = null;
            if (!HasOnlyObjectKeys(payload, "game", "kind", "data")
                || !HasExactStringValue(payload["game"], "blackmarket")
                || !HasExactStringValue(payload["kind"], "heartbeat"))
            {
                return false;
            }
            data = payload["data"] as JObject;
            if (!HasOnlyObjectKeys(
                    data,
                    "panelInstanceId",
                    "documentGeneration",
                    "sequence",
                    "snapshotRevision",
                    "pending")
                || !HasExactStringValue(
                    data["panelInstanceId"],
                    activePanelInstanceId)
                || !IsBoundedInteger(
                    data["documentGeneration"], 1, int.MaxValue)
                || !IsBoundedInteger(data["sequence"], 1, int.MaxValue)
                || !IsBoundedInteger(
                    data["snapshotRevision"], 0, int.MaxValue)
                || data["pending"] == null
                || data["pending"].Type != JTokenType.Boolean)
            {
                data = null;
                return false;
            }
            return true;
        }

        internal static bool IsValidSkillManageSwitchEnvelope(JObject parsed, string activePanel, string activePanelInstanceId)
        {
            return IsValidSkillViewSwitchEnvelope(parsed, activePanel, activePanelInstanceId, "switch_manage");
        }

        internal static bool IsValidSkillTrainerSwitchEnvelope(JObject parsed, string activePanel, string activePanelInstanceId)
        {
            return IsValidSkillViewSwitchEnvelope(parsed, activePanel, activePanelInstanceId, "switch_trainer");
        }

        private static bool IsValidSkillViewSwitchEnvelope(JObject parsed, string activePanel,
            string activePanelInstanceId, string expectedCommand)
        {
            if (parsed == null || parsed.Count != 5 || activePanel != "skills") return false;
            foreach (JProperty property in parsed.Properties())
                if (property.Name != "type" && property.Name != "panel" && property.Name != "cmd"
                    && property.Name != "panelInstanceId" && property.Name != "payload") return false;
            JObject payload = parsed["payload"] as JObject;
            if (payload == null || payload.Count != 2) return false;
            foreach (JProperty property in payload.Properties())
                if (property.Name != "v" && property.Name != "focusSkillKey") return false;
            return parsed.Value<string>("type") == "panel"
                && parsed.Value<string>("panel") == "skills"
                && parsed.Value<string>("cmd") == expectedCommand
                && !string.IsNullOrEmpty(activePanelInstanceId)
                && parsed.Value<string>("panelInstanceId") == activePanelInstanceId
                && payload["v"] != null && payload["v"].Type == JTokenType.Integer && payload.Value<int>("v") == 1
                && payload["focusSkillKey"] != null && payload["focusSkillKey"].Type == JTokenType.String
                && LauncherCommandRouter.IsPresentationSkillKey(payload.Value<string>("focusSkillKey"));
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct POINT
        {
            public int X;
            public int Y;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct MSLLHOOKSTRUCT
        {
            public POINT pt;
            public uint mouseData;
            public uint flags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        private const int SW_HIDE = 0;
        private const int SW_SHOWNA = 8;
        private const int SW_SHOWNOACTIVATE = 4;
        private static readonly IntPtr HWND_TOP = new IntPtr(0);
        private const uint SWP_NOMOVE = 0x0002;
        private const uint SWP_NOSIZE = 0x0001;
        private const uint SWP_NOACTIVATE = 0x0010;

        private const int WS_EX_TOOLWINDOW = 0x00000080;
        private const int WS_EX_NOACTIVATE = 0x08000000;
        private const int WS_EX_TRANSPARENT = 0x00000020;
        private const int WS_EX_LAYERED = 0x00080000;
        private const int GWL_EXSTYLE = -20;
        private const uint SWP_FRAMECHANGED = 0x0020;
        private const uint SWP_SHOWWINDOW = 0x0040;
        private const uint SWP_NOZORDER = 0x0004;
        private static readonly IntPtr HWND_NOTOPMOST = new IntPtr(-2);
        private const int WM_DPICHANGED = 0x02E0;
        private const int WH_MOUSE_LL = 14;
        private const int HC_ACTION = 0;
        private const int WM_MOUSEMOVE = 0x0200;
        private const int WM_LBUTTONDOWN = 0x0201;
        private const int WM_LBUTTONUP = 0x0202;
        private const int WM_RBUTTONDOWN = 0x0204;
        private const int WM_RBUTTONUP = 0x0205;
        private const int WM_MBUTTONDOWN = 0x0207;
        private const int WM_MBUTTONUP = 0x0208;
        private const int WM_MOUSEWHEEL = 0x020A;
        private const int WM_XBUTTONDOWN = 0x020B;
        private const int WM_XBUTTONUP = 0x020C;

        #endregion

        /// <summary>
        /// TransparencyKey 颜色。选择极暗色 (1,1,1)：
        /// - 与 HTML 暗色背景 rgba(24,24,26) 反差小，抗锯齿边缘几乎无色差
        /// - 几乎不可能与实际内容颜色冲突
        /// </summary>
        private static readonly Color TRANSPARENT_COLOR = Color.FromArgb(1, 1, 1);

        private readonly Form _owner;
        private readonly Control _anchor;
        private readonly FlashCoordinateMapper _mapper;
        private WebView2 _webView;
        private static readonly System.Reflection.FieldInfo WebViewControllerField =
            typeof(WebView2).GetField("_coreWebView2Controller",
                System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic);
        private volatile bool _webReady;
        private bool _webReadyBeforeNavigation;
        private bool _webNavigationLoadedNewDocument;
        private ulong _webNavigationId;
        private int _webDocumentObservationGeneration;
        internal event Action DocumentAdvanced;
        internal event Action<JObject> TransitionReportPresented;
        private bool _shown;
        private bool _disposed;
        private readonly bool _lowEffectsMode;
        private readonly bool _disableCssAnimations;
        private readonly bool _disableVisualizers;
        private readonly int _frameRateLimit;
        private readonly bool _webView2DisableGpu;
        private readonly string _webView2AdditionalArgs;
        private readonly bool _webView2DeveloperMode;
        private readonly bool _panelTakeForeground;
        private readonly string _projectRoot;

        // NativeHud 转发目标：toast/notch 消息固定转发给 nativeHud（= IToastSink + INotchSink）。
        private IToastSink _toastFallback;
        private INotchSink _notchFallback;
        private bool _webFailed; // 初始化永久失败，后续 UiData 仅维护快照
        private System.Windows.Forms.Timer _webReadinessDeadline;

        // WebView 进程故障观测/有界恢复（STATUS_BREAKPOINT 类渲染进程退出曾让壳存活
        // 而 WebView 永久死亡）。恢复永远发生在 RetireDocumentOwnersForProcessLoss
        // 完成权威和解之后，且总次数/时间窗双封顶，耗尽即落 GDI+ fallback。
        private CoreWebView2Environment _webViewEnvironment;
        private string _webDir;
        private string _webBrowserVersion;
        private long _webBrowserProcessId;
        private int _webProcessRecoveryAttempts;
        private long _webProcessRecoveryWindowStartTick;
        private long _lastBrowserExitHandledTick;
        private uint _lastBrowserExitProcessId;
        private const int MaxWebProcessRecoveryAttempts = 3;
        private const long WebProcessRecoveryWindowMs = 120000;
        private const long BrowserExitDedupeWindowMs = 5000;

        // 宿主呈现事实：owner/anchor reveal、句柄重建、最小化往返都会推进
        // _hostPresentationGeneration；deferred loot/report open 以此做身份重校验。
        private int _hostPresentationGeneration;
        private long _cachedOwnerHandle;

        // UI 数据早期缓冲：WebView2 就绪前收到的状态数据，就绪后 flush
        private readonly List<string> _uiDataEarlyBuffer = new List<string>();
        // UI 数据最新值快照：按 type 去重，热重载后恢复完整状态
        private readonly Dictionary<string, string> _uiDataSnapshot = new Dictionary<string, string>();

        // InputShieldForm 引用（CDP 输入注入 + hitRects 转发）
        private InputShieldForm _inputShield;
        private INativeCursor _cursorOverlay;
        private bool _nativeHudIdleSuspendPending;
        private bool _webViewControllerReflectionWarned;
        private int _panelViewportRepairAttempts;
        private long _panelSessionGeneration;
        private Rectangle _committedPanelRect = Rectangle.Empty;
        private int _committedPanelGeometryGeneration;

        // 面板系统
        private ShopTask _shopTask;
        private InventoryTask _inventoryTask;
        private LootTask _lootTask;
        private LootPanelCoordinator _lootPanelCoordinator;
        private NpcShopTask _npcShopTask;
        private TabletTask _tabletTask;
        private CraftingTask _craftingTask;
        private MaterialShopNavigationCoordinator
            _materialShopNavigationCoordinator;
        private HairdresserTask _hairdresserTask;
        private PlasticSurgeryTask _plasticSurgeryTask;
        private GaragePurchaseTask _garagePurchaseTask;
        private SleepTask _sleepTask;
        private ModifierOverlay _modifierOverlay;
        private SubwaySelectTask _subwaySelectTask;
        private EggStageSelectTask _eggStageSelectTask;
        private BookComicTask _bookComicTask;
        private Cf6HighwayTask _cf6HighwayTask;
        public void SetBookComicTask(BookComicTask task)
        {
            _bookComicTask = task;
            task.SetPostToWeb(PostToWeb,
                a => { try { BeginInvoke(a); } catch {} },
                CloseBookComicPresentation);
        }

        public void SetCf6HighwayTask(Cf6HighwayTask task)
        {
            _cf6HighwayTask = task;
            task.SetPostToWeb(PostToWeb,
                a => { try { BeginInvoke(a); } catch {} },
                CloseCf6HighwayPresentation);
        }

        internal void CloseCf6HighwayPresentation(string instance)
        {
            if (_panelHost == null) return;
            _panelHost.TryClosePanelExact("cf6-highway", instance, true,
                delegate(bool closed)
                {
                    if (!closed) return;
                    CommitAcceptedPanelCloseEffects("cf6-highway", false, false);
                });
        }

        internal void CloseBookComicPresentation(string instance)
        {
            if (_panelHost == null) { _bookComicTask?.OnPresentationClosed(instance,false); return; }
            _panelHost.SceneTransition?.BeginIntroComicClose(instance);
            if (!_panelHost.TryClosePanelExact("book-comic", instance, true,
                delegate(bool closed)
                {
                    if (!closed) { _bookComicTask?.OnPresentationClosed(instance,false); return; }
                    // AS2 retires the comic claim before this callback. The ordinary Web
                    // panel claim remains ours until this exact native/Web surface is closed.
                    // Reuse the standard release so a following dialogue keeps its own claim.
                    CommitAcceptedPanelCloseEffects("book-comic", false, false);
                    _bookComicTask?.OnPresentationClosed(instance,true);
                    _panelHost.SceneTransition?.IntroComicClosed(instance,true);
                })) _bookComicTask?.OnPresentationClosed(instance,false);
        }
        private BookshelfTask _bookshelfTask;
        private BookshelfReturnPresentation _bookshelfReturn;
        private BookshelfOriginalContent _bookshelfOriginalContent;
        private GymTrainingTask _gymTrainingTask;
        private SettingsTask _settingsTask;
        private CF7Launcher.Guardian.HitNumbers.HitNumberPreviewSandbox _hitNumberPreviewSandbox;
        private EquipmentTuningTask _equipmentTuningTask;
        private ItemUseTask _itemUseTask;
        private CharacterBuildTask _characterBuildTask;
        private SkillTask _skillTask;
        private MapTask _mapTask;
        private StageSelectTask _stageSelectTask;
        private ArenaTask _arenaTask;
        private WarlordBattleTask _warlordBattleTask;
        private WarlordStageTask _warlordStageTask;
        private long _warlordPresentationProbeGeneration;
        private PetTask _petTask;
        private MercTask _mercTask;
        private TaskTask _taskTask;
        private IntelligenceTask _intelligenceTask;
        private MeridiansTask _meridiansTask;
        private BlackMarketTask _blackMarketTask;
        private const int BlackMarketObservationRecordLimit = 64;
        private string _blackMarketObservationPanelInstanceId;
        private string _blackMarketObservationIdentity;
        private int _blackMarketObservationRecordCount;
        private int _blackMarketObservationLastSequence;
        private GomokuTask _gomokuTask;
        private Action<bool> _onPanelStateChanged;
        private readonly PanelRequestOwnerLifecycle
            _panelRequestOwnerLifecycle =
                new PanelRequestOwnerLifecycle(IsInventoryOwnerPanel);
        private bool _pauseNeedsRestore;
        private int _lastSocketDisconnectGeneration;
        private int _lastSocketReadyGeneration;

        // 光照等级（静态 24h 数组，panel 模式下一次性推送给 JS）
        private int[] _lightLevels;

        // 游戏命令通道
        private XmlSocketServer _socketServer;

        private System.Windows.Forms.Timer _cursorTimer;
        private System.Windows.Forms.Timer _positionSettleTimer;
        private System.Windows.Forms.Timer _positionLongSettleTimer;
        private bool _syncPositionDeferredPending;
        private int _lastViewportWidth;
        private int _lastViewportHeight;
        private double _lastViewportZoom = -1.0;
        private string _pendingSyncReason = "unspecified";
        private string _cursorState = "normal";
        private bool _cursorDragging;
        private string _webCursorState = "normal";
        private bool _webCursorActive;
        private bool _cursorLastVisible;
        private bool _systemCursorHidden;
        private int _cursorLastX = Int32.MinValue;
        private int _cursorLastY = Int32.MinValue;
        private int _cursorLastScreenX = Int32.MinValue;
        private int _cursorLastScreenY = Int32.MinValue;
        private long _lastCursorDiagTick;
        private bool _cursorDiagForce;
        private string _cursorDiagReason = "init";
        private bool _nativeCursorMissingLogged;
        private IntPtr _cursorHook = IntPtr.Zero;
        private bool _cursorHookInstallPending;
        private bool _cursorHookPumpReady;
        private LowLevelMouseProc _cursorHookProc;
        private bool _cursorHookPostPending;
        private CF7Launcher.Diagnostic.InputLatencyProbe.Sample _cursorLatencyQueue;
        private int _cursorHookPendingX;
        private int _cursorHookPendingY;
        private int _cursorHookLastX = Int32.MinValue;
        private int _cursorHookLastY = Int32.MinValue;
        // native_interaction 探针（SetInteractionInputProbes 注入）：
        //   buttonProbe(x,y,message) 按下观察——不声明消费，可执行 UI 所有者的关闭/取消；
        //   wheelProbe(x,y,delta)→bool 滚轮消费——true 时钩子吞掉该滚轮事件。
        // 两者仍在本 Form UI 线程同步执行，应保持有界且不得同步等待；异常由钩子隔离。
        private volatile Action<int, int> _interactionMoveProbe;
        private volatile Action<int, int, int> _interactionButtonProbe;
        private volatile Func<int, int, int, bool> _interactionWheelProbe;
        private long _lastCursorHookPostTick;
        private int _cursorHookErrors;
        private string _cursorHookLastError;
        private long _cursorHookLastErrorFlush;
        private string _bgmTitle = ""; // 当前曲目标题（由 UiData bgm: 设置）
        private readonly JukeboxPlaybackFeed _jukeboxPlayback;

        // 音乐目录
        private CF7Launcher.Audio.MusicCatalog _musicCatalog;

        // P0 音频偏好同步：Host 侧 UserPrefs 是 sfxEnabled/ambientEnabled 的权威源
        private CF7Launcher.Config.UserPrefs _userPrefs;

        private static readonly JsonLoadSettings StrictJukeboxJsonSettings =
            new JsonLoadSettings
            {
                DuplicatePropertyNameHandling =
                    DuplicatePropertyNameHandling.Error
            };

        // Web 资源热重载：监听 webDir 文件变化，去抖后自动 Reload
        // 仅在 config.toml webOverlayHotReload=true 时启用；玩家版必须 false（素材工作台
        // 自身就会往 web/icons/ 写 PNG 引发 self-trigger，外加杀软扫描也会触发 reload）。
        private FileSystemWatcher _webWatcher;
        private System.Threading.Timer _reloadDebounce;
        private System.Threading.Timer _reloadTimeout;
        private readonly bool _hotReloadEnabled;
        private string _hotReloadExcludePrefix; // launcher/web/icons/ 全路径前缀，self-trigger 屏蔽

        private readonly OverlayCoordinateContext _coordinateContext = new OverlayCoordinateContext();
        private bool _missingMetricsWarned;
        private bool _dpiResolveWarned;
        private bool _interactiveRectShapeWarned;
        private long _lastHitRectLogTick;
        private long _lastOverlayContextLogTick;
        private int _lastLoggedDpiX = -1;
        private int _lastLoggedDpiY = -1;
        private IntPtr _lastLoggedMonitor = IntPtr.Zero;
        private double _lastLoggedScaleX = -1.0;
        private double _lastLoggedScaleY = -1.0;

        // 探针：合成成本 toggle。Ctrl+G 切换 opaque WebView2 + 隐藏 Flash 子窗口，
        // 观察任务管理器 GPU 占用变化。结果决定是否推进"panel 态切 opaque + 隐 Flash"方案。
        private bool _compositionProbeActive;
        private Color _probeOriginalWebBackColor = Color.Transparent;

        // Web→C# 任务桥：JS 端 Bridge.send({type:'task', task:'font_pack', callId, payload}) 透传到 MessageRouter，
        // 异步响应通过 PostToWeb 回送，前端按 callId 匹配。
        private CF7Launcher.Bus.MessageRouter _taskRouter;
        private long _webOverlayHwndForProbe;
        private IDisposable _freezeProbeHwndRegistration;

        public WebOverlayForm(Form owner, Control anchor, string webDir, string projectRoot,
            bool lowEffectsMode, bool disableCssAnimations, bool disableVisualizers,
            int frameRateLimit,
            bool webView2DisableGpu, string webView2AdditionalArgs,
            bool webView2DeveloperMode,
            bool panelTakeForeground, bool hotReloadEnabled,
            JObject mapDefinition = null)
        {
            _mapFrozenDefinition = mapDefinition == null ? null : (JObject)mapDefinition.DeepClone();
            _hotReloadEnabled = hotReloadEnabled;
            _owner = owner;
            _anchor = anchor;
            _webDir = webDir;
            _mapper = new FlashCoordinateMapper(anchor, 1024f, 576f);
            _webReady = false;
            _shown = false;
            _lowEffectsMode = lowEffectsMode;
            _disableCssAnimations = disableCssAnimations || lowEffectsMode;
            _disableVisualizers = disableVisualizers || lowEffectsMode;
            _jukeboxPlayback = new JukeboxPlaybackFeed(
                _disableVisualizers, Audio.AudioEngine.ReadBgmPlayback, PostToWeb);
            Audio.AudioEngine.BgmNaturalEnded += OnBgmNaturalEnded;
            _frameRateLimit = NormalizeFrameRateLimit(frameRateLimit);
            _webView2DisableGpu = webView2DisableGpu;
            _webView2AdditionalArgs = webView2AdditionalArgs ?? "";
            _webView2DeveloperMode = webView2DeveloperMode;
            _projectRoot = ResolveProjectRoot(webDir, projectRoot);

            _panelTakeForeground = panelTakeForeground;

            this.FormBorderStyle = FormBorderStyle.None;
            this.ShowInTaskbar = false;
            this.StartPosition = FormStartPosition.Manual;
            this.AutoScaleMode = AutoScaleMode.None;

            // 像素级透明：BackColor = TransparencyKey → 匹配像素视觉透明 + 点击穿透
            this.BackColor = TRANSPARENT_COLOR;
            this.TransparencyKey = TRANSPARENT_COLOR;

            this.Owner = owner;

            CreateHandle();
            Interlocked.Exchange(ref _webOverlayHwndForProbe, this.Handle.ToInt64());
            this.HandleCreated += delegate
            {
                if (this.IsHandleCreated)
                    Interlocked.Exchange(ref _webOverlayHwndForProbe, this.Handle.ToInt64());
            };
            this.HandleDestroyed += delegate
            {
                Interlocked.Exchange(ref _webOverlayHwndForProbe, 0);
            };
            _freezeProbeHwndRegistration = UiFreezeProbe.RegisterWebOverlayHwnd(
                () => new IntPtr(Interlocked.Read(ref _webOverlayHwndForProbe)));
            // World input must remain operational even if Web initialization never reaches JS ready.
            EnsureCursorTimer();
            ApplyHiddenWarmupBounds("ctor_warmup");

            // WebView2 控件
            _webView = new WebView2();
            _webView.Dock = DockStyle.Fill;
            this.Controls.Add(_webView);
            SyncWebViewViewportBounds(this.ClientSize.Width, this.ClientSize.Height, 1.0, "ctor_warmup", false);

            // Owner 跟随：Move/Resize → 同步位置
            owner.Move += delegate { ScheduleSyncPosition("owner_move"); };
            owner.Resize += delegate
            {
                ScheduleSyncPosition("owner_resize");
                // 从最小化恢复时重新显示（Win32 owned 窗口最小化时自动隐藏，
                // 但 ShowWindow(SW_SHOWNOACTIVATE) 创建的窗口可能不自动恢复）
                // 关键守卫：panel 态 / idle 冻结态不能重显——会把 SW_HIDE 的 WebView 拉回
                // 上次 panelRect 位置，导致 web HUD（#quest-row 等）漂浮在过时坐标。
                // Panel 态由 PanelHostController.ApplyOwnerLayoutChange 接管，全屏切换的真实
                // viewport 跟随走 FlashHostPanel.SizeChanged 路径。
                if (owner.WindowState != FormWindowState.Minimized && _shown && _webReady
                    && !_panelMode && !_frozenForIdle)
                {
                    ShowWindow(this.Handle, SW_SHOWNOACTIVATE);
                }
            };
            anchor.Resize += delegate { ScheduleSyncPosition("anchor_resize"); };

            // 宿主呈现变迁探针：reveal/句柄重建/最小化往返推进 _hostPresentationGeneration
            // 并唤醒可能停泊中的 deferred open。全部是无句柄副作用的事件读取，绝不抢前台。
            _cachedOwnerHandle = SafeHandle64(owner);
            owner.VisibleChanged += delegate { OnHostPresentationTransition("owner_visible"); };
            owner.HandleCreated += delegate { OnHostPresentationTransition("owner_handle_created"); };
            owner.HandleDestroyed += delegate { OnHostPresentationTransition("owner_handle_destroyed"); };
            owner.Resize += delegate { OnHostPresentationTransition("owner_resize_state"); };
            anchor.VisibleChanged += delegate { OnHostPresentationTransition("anchor_visible"); };
            anchor.HandleCreated += delegate { OnHostPresentationTransition("anchor_handle_created"); };
            anchor.HandleDestroyed += delegate { OnHostPresentationTransition("anchor_handle_destroyed"); };

            // 异步初始化 WebView2
            InitWebView2Async(webDir);
        }

        private static string ResolveProjectRoot(string webDir, string explicitProjectRoot)
        {
            if (!string.IsNullOrEmpty(explicitProjectRoot))
            {
                try { return System.IO.Path.GetFullPath(explicitProjectRoot).TrimEnd('\\', '/'); }
                catch { return explicitProjectRoot.TrimEnd('\\', '/'); }
            }

            try
            {
                if (!string.IsNullOrEmpty(webDir))
                {
                    string fullWebDir = System.IO.Path.GetFullPath(webDir).TrimEnd('\\', '/');
                    string launcherDir = System.IO.Path.GetDirectoryName(fullWebDir);
                    string root = System.IO.Path.GetDirectoryName(launcherDir);
                    if (!string.IsNullOrEmpty(root))
                        return root.TrimEnd('\\', '/');
                }
            }
            catch { }

            try
            {
                string baseDir = AppContext.BaseDirectory.TrimEnd('\\', '/');
                string parent = System.IO.Path.GetDirectoryName(baseDir);
                if (!string.IsNullOrEmpty(parent))
                    return parent.TrimEnd('\\', '/');
                return baseDir;
            }
            catch
            {
                return AppContext.BaseDirectory;
            }
        }

        /// <summary>注入 GDI+ fallback。WebView2 未就绪或失败时消息走这里。</summary>
        public void SetFallback(IToastSink toastFallback, INotchSink notchFallback)
        {
            _toastFallback = toastFallback;
            _notchFallback = notchFallback;
        }

        /// <summary>注入 MessageRouter，开放 Web→C# 通用 task 桥。</summary>
        public void SetTaskRouter(CF7Launcher.Bus.MessageRouter router)
        {
            _taskRouter = router;
        }

        private void TryRegisterGameAssetsVirtualHost(string trigger)
        {
            try
            {
                if (_webView == null || _webView.CoreWebView2 == null) return;
                string assetsDir = Path.Combine(_projectRoot, "flashswf");
                if (string.IsNullOrEmpty(assetsDir) || !Directory.Exists(assetsDir)) return;
                _webView.CoreWebView2.SetVirtualHostNameToFolderMapping(
                    "cfn-assets.local", assetsDir,
                    CoreWebView2HostResourceAccessKind.Allow);
                LogManager.Log("[WebOverlay] cfn-assets.local → " + assetsDir + " (" + trigger + ")");
            }
            catch (Exception ex)
            {
                LogManager.Log("[WebOverlay] cfn-assets.local mapping failed (" + trigger + "): " + ex.Message);
            }
        }

        private void TryRegisterLutLabVirtualHost(string trigger)
        {
            try
            {
                if (_webView == null || _webView.CoreWebView2 == null) return;
                string lutLabDir = Path.Combine(_projectRoot, "tmp", "lut-lab");
                Directory.CreateDirectory(lutLabDir);
                _webView.CoreWebView2.SetVirtualHostNameToFolderMapping(
                    LutLabTask.VirtualHost, lutLabDir,
                    CoreWebView2HostResourceAccessKind.Allow);
                LogManager.Log("[WebOverlay] cf7-lutlab → " + lutLabDir + " (" + trigger + ")");
            }
            catch (Exception ex)
            {
                LogManager.Log("[WebOverlay] cf7-lutlab mapping failed (" + trigger + "): " + ex.Message);
            }
        }

        /// <summary>注入 InputShieldForm 引用。若 WebView2 已就绪，立即补调 SetTargetWebView。</summary>
        public void SetInputShield(InputShieldForm shield)
        {
            _inputShield = shield;
            if (_inputShield != null)
            {
                _inputShield.SetPointerAuthorityBound(PointerAuthorityBound);
                _inputShield.SetCoordinateContext(_coordinateContext);
                _inputShield.SetZoomFactor(_zoomFactor);
                _inputShield.SetCursorSampleSink(UpdateCursorFromOverlayPoint);
            }
            // 防时序漏洞：如果 WebView2 已经 ready（先于 shield 注入），补调
            if (_webReady && _inputShield != null && _webView != null && _webView.CoreWebView2 != null)
                _inputShield.SetTargetWebView(_webView.CoreWebView2);
        }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                // TransparencyKey 变化会让 WinForms 重新应用 CreateParams，甚至重建 HWND。
                // 因此不能在这里无条件挂回 idle 样式：panel 打开后设置 Color.Empty 时，
                // 无条件 WS_EX_TRANSPARENT/NOACTIVATE 会把刚刚建立的 direct-hit 窗口重新变成穿透层。
                cp.ExStyle = NormalizeOverlayExStyle(cp.ExStyle, _panelMode, _panelTakeForeground);
                return cp;
            }
        }

        /// <summary>
        /// WebOverlay 顶层 HWND 的样式状态机。保留调用方携带的无关位，只归一化本类拥有的
        /// TOOLWINDOW/LAYERED/TRANSPARENT/NOACTIVATE 四个位。作为纯函数供回归测试锁定：
        /// WinForms 在 TransparencyKey/handle 生命周期中重新取 CreateParams 时，也必须遵守
        /// 当前 panel/idle 状态，不能把 panel 窗口悄悄拨回点击穿透。
        /// </summary>
        internal static int NormalizeOverlayExStyle(int exStyle, bool panelMode,
            bool panelTakeForeground)
        {
            exStyle |= WS_EX_TOOLWINDOW;
            if (panelMode)
            {
                exStyle &= ~(WS_EX_LAYERED | WS_EX_TRANSPARENT);
                if (panelTakeForeground)
                    exStyle &= ~WS_EX_NOACTIVATE;
                else
                    exStyle |= WS_EX_NOACTIVATE;
            }
            else
            {
                exStyle |= WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE;
            }
            return exStyle;
        }

        protected override bool ShowWithoutActivation
        {
            get { return true; }
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == 0x000F) // WM_PAINT
                UiActivityCounters.IncWebOverlayWmPaint();
            if (m.Msg == WM_DPICHANGED)
            {
                ScheduleSyncPosition("web_overlay_dpi_changed");
                RequestViewportMetrics("web_overlay_dpi_changed");
                DpiDiagnostics.LogWindow("WebOverlay.WM_DPICHANGED", this.Handle);
            }
            base.WndProc(ref m);
        }

        #region WebView2 初始化

        /// <summary>
        /// 聊天面板 iframe 所在的 WebView2 user data folder（构造参数，FixedWebViewRuntime
        /// 内部再加 fixed-版本子目录）。游戏内配置小窗用同一目录，同 origin 共享 localStorage。
        /// </summary>
        internal string SharedUserDataFolder
        {
            get
            {
                if (string.IsNullOrEmpty(_webDir)) return null;
                return Path.Combine(Path.GetDirectoryName(_webDir), "webview2_overlay_userdata");
            }
        }

        private async void InitWebView2Async(string webDir)
        {
            ArmWebReadinessDeadline();
            try
            {
                _webDir = webDir;
                WebViewFailureRecorder.Configure(_projectRoot);
                // UserData 目录放在 webDir 旁边，避免污染项目目录
                string userDataDir = Path.Combine(
                    Path.GetDirectoryName(webDir), "webview2_overlay_userdata");

                CoreWebView2EnvironmentOptions options = CreateWebView2EnvironmentOptions();
                CoreWebView2Environment env =
                    await FixedWebViewRuntime.CreateAsync(userDataDir, options);
                _webViewEnvironment = env;
                try { env.BrowserProcessExited += OnWebViewBrowserProcessExited; }
                catch (Exception hookEx)
                {
                    LogManager.Log("[WebOverlay] browser-exit observability hook failed: "
                        + hookEx.Message);
                }
                try { _webBrowserVersion = env.BrowserVersionString; } catch { }
                await _webView.EnsureCoreWebView2Async(env);
                FixedWebViewRuntime.ValidateCore(_webView.CoreWebView2);
                try { _webBrowserProcessId = (long)_webView.CoreWebView2.BrowserProcessId; }
                catch { }
                SyncWebViewViewportBounds(this.ClientSize.Width, this.ClientSize.Height,
                    1.0, "core_ready_pre_nav", true);

                WebView2BrowserPolicy.Apply(
                    _webView.CoreWebView2.Settings,
                    _webView2DeveloperMode,
                    "WebOverlayForm");

                // 透明背景：WebView2 透明区域显示 Form BackColor (=TransparencyKey) → 视觉穿透
                _webView.DefaultBackgroundColor = Color.Transparent;

                // 虚拟主机映射：https://overlay.local/ → webDir/
                _webView.CoreWebView2.SetVirtualHostNameToFolderMapping(
                    "overlay.local", webDir,
                    CoreWebView2HostResourceAccessKind.Allow);

                // 虚拟主机资源不会触发 WebResourceRequested；启动快照必须在页面脚本前注入。
                // 本次进程内固定快照，工作台保存后的生产地图与 NativeHud 统一在重启后更新。
                string mapScript;
                try { mapScript = CF7Launcher.Data.MapDefinition.BootstrapScript(_mapFrozenDefinition ?? CF7Launcher.Data.MapDefinition.Load(_projectRoot)); }
                catch (Exception error) { LogManager.Log("[MapDefinition] " + error.Message); mapScript = "window.MapDefinitionLoadError='地图定义加载失败，请检查 data/map/map_definition.json';"; }
                await _webView.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync(mapScript);

                string assetJobs = Path.Combine(_projectRoot, "tmp", "asset-workbench", "jobs");
                Directory.CreateDirectory(assetJobs);
                _webView.CoreWebView2.SetVirtualHostNameToFolderMapping(
                    "asset-workbench.local", assetJobs, CoreWebView2HostResourceAccessKind.Allow);

                // LUT 实验室虚拟主机：https://cf7-lutlab/ → tmp/lut-lab/（无条件映射；失败只记日志）
                TryRegisterLutLabVirtualHost("init_webview2");

                // 字体只允许通过 catalog exact-set handler 暴露；不再映射可枚举目录。
                RuntimeFontCatalog.RegisterWebResources(_webView.CoreWebView2, "WebOverlayForm");
                BookshelfOriginalWebResources.Register(_webView.CoreWebView2, () => _bookshelfOriginalContent);
                _hitNumberPreviewSandbox ??= new CF7Launcher.Guardian.HitNumbers.HitNumberPreviewSandbox();
                CF7Launcher.Guardian.HitNumbers.HitNumberPreviewWebResources.Register(
                    _webView.CoreWebView2,
                    () => _hitNumberPreviewSandbox,
                    () => _settingsTask?.PanelInstanceId);

                // 游戏素材虚拟主机：https://cfn-assets.local/ → {projectRoot}/flashswf/
                TryRegisterGameAssetsVirtualHost(
                    "init_webview2");

                // JS→C# 消息
                _legacyDocumentEpoch++;
                _legacyControllerEpoch++;
                RegisterLegacyEndpointCallbacks();
                // WebView2 进程故障：主渲染进程退出/GPU/工具进程分类记录；致命类先做
                // 文档属主退役+权威和解，再做有界恢复。SDK 1.0.3856.49 确认 API 存在。
                var registeredCore=_webView.CoreWebView2;
                long registeredControllerEpoch=_legacyControllerEpoch;
                _webView.CoreWebView2.NavigationStarting += delegate(object sender,
                    CoreWebView2NavigationStartingEventArgs args)
                {
                    if(_disposed || !ReferenceEquals(sender,registeredCore) || registeredControllerEpoch!=_legacyControllerEpoch)return;
                    // A document transition destroys the Web-side request owner. Drop
                    // transport pending immediately; InventoryTask preserves any
                    // in-flight write as needs_reconcile instead of forgetting it.
                    RetireAllInventoryOwnerRequests();
                    if (_webNavigationId == 0) _webReadyBeforeNavigation = _webReady;
                    if (ShouldAdvanceDocumentOnNavigationStart(
                            _webNavigationId,
                            args.NavigationId))
                    {
                        // Navigation invalidates every observation/action issued
                        // against the old document immediately. A failed or
                        // cancelled navigation may make the old visual document
                        // ready again, but it must do so under the new Host-owned
                        // document generation.
                        PublishDocumentAdvanced();
                    }
                    _webReady = false;
                    ArmWebReadinessDeadline();
                    _webNavigationId = args.NavigationId;
                    _webNavigationLoadedNewDocument = false;
                    LootPanelCoordinator lootCoordinator = _lootPanelCoordinator;
                    if (lootCoordinator != null && lootCoordinator.State != LootPanelCoordinator.BindingState.Idle)
                    {
                        lootCoordinator.ForceDetach("web_navigation");
                    }
                    if (_commandRouter != null)
                    {
                        _commandRouter
                            .CancelAllPanelNavigationIntents(
                                "web_navigation");
                    }
                    if (_materialShopNavigationCoordinator != null)
                    {
                        _materialShopNavigationCoordinator
                            .CancelAll("web_navigation");
                    }
                    BeginInventoryOwnerWebNavigationRecovery();
                    BeginSkillWebNavigationRecovery();
                    BeginCharacterBuildWebNavigationRecovery();
                };
                _webView.CoreWebView2.ContentLoading += delegate(object sender,
                    CoreWebView2ContentLoadingEventArgs args)
                {
                    if(_disposed || !ReferenceEquals(sender,registeredCore) || registeredControllerEpoch!=_legacyControllerEpoch)return;
                    if (_webNavigationId == args.NavigationId)
                        _webNavigationLoadedNewDocument = true;
                };
                _webView.CoreWebView2.NavigationCompleted += delegate(object sender,
                    CoreWebView2NavigationCompletedEventArgs args)
                {
                    if(_disposed || !ReferenceEquals(sender,registeredCore) || registeredControllerEpoch!=_legacyControllerEpoch)return;
                    if (_webNavigationId == args.NavigationId)
                    {
                        bool restoreOldReady = (!args.IsSuccess || !_webNavigationLoadedNewDocument)
                            && _webReadyBeforeNavigation;
                        _webNavigationId = 0;
                        _webNavigationLoadedNewDocument = false;
                        _webReadyBeforeNavigation = false;
                        if (restoreOldReady)
                        {
                            _webReady = true;
                            _webReadinessDeadline?.Stop();
                            FlushDeferredPanelDelivery();
                            PushAudioPrefs();   // P0: 恢复就绪后重发音频偏好
                        }
                    }
                };
                await _webView.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync(
                    "window.CF7_FRAME_RATE_LIMIT=" + _frameRateLimit.ToString(CultureInfo.InvariantCulture) + ";");

                // 导航到 overlay 页面
                // _webReady 延迟到 JS "ready" 消息到达时才置真（OnWebMessageReceived）
                _webView.CoreWebView2.Navigate("https://overlay.local/overlay.html");

                // 把 CoreWebView2 传给 InputShieldForm 供 CDP 注入（不依赖 _webReady）
                if (_inputShield != null)
                    _inputShield.SetTargetWebView(_webView.CoreWebView2);

                // 热重载：监听 webDir 文件变化，去抖 500ms 后自动 Reload。
                if (_webWatcher == null)
                    StartWebWatcher(webDir);

                LogManager.Log("[WebOverlay] WebView2 engine ready, waiting for JS ready..."
                    + " trigger=init");
            }
            catch (Exception ex)
            {
                LogManager.Log("[WebOverlay] WebView2 init failed, falling back to GDI+: " + ex.Message);
                WebViewFailureRecorder.Record(new WebViewFailureRecorder.Entry
                {
                    Kind = "init_failed",
                    Reason = ex.GetType().Name,
                    BrowserVersion = _webBrowserVersion,
                    Detail = ex.Message
                });
                _webFailed = true;
                // 激活 GDI+ fallback 并 flush 早期缓冲
                ActivateFallback();
            }
        }

        internal static bool
            ShouldAdvanceDocumentOnNavigationStart(
                ulong currentNavigationId,
                ulong startingNavigationId)
        {
            return startingNavigationId != 0
                && currentNavigationId
                    != startingNavigationId;
        }

        #region WebView 进程故障观测与有界恢复

        /// <summary>主文档致命 / 渲染进程无响应（仅观测）/ 其他辅助进程三类路由。</summary>
        internal enum WebProcessFailureClass
        {
            MainDocumentExited,
            RendererHung,
            Ancillary
        }

        internal static WebProcessFailureClass ClassifyWebProcessFailure(
            CoreWebView2ProcessFailedKind kind)
        {
            switch (kind)
            {
                case CoreWebView2ProcessFailedKind.BrowserProcessExited:
                case CoreWebView2ProcessFailedKind.RenderProcessExited:
                    return WebProcessFailureClass.MainDocumentExited;
                case CoreWebView2ProcessFailedKind.FrameRenderProcessExited:
                    // 子框架退出不代表顶层文档失效，保留现有面板属主。
                    return WebProcessFailureClass.Ancillary;
                case CoreWebView2ProcessFailedKind.RenderProcessUnresponsive:
                    // 无响应≠已退出：文档可能自愈，属主退役会把合法打开的 panel 误拆。
                    // 只观测+落盘；持续卡死的恢复留给后续带"恢复信号"的设计。
                    return WebProcessFailureClass.RendererHung;
                default:
                    // GpuProcessExited / UtilityProcessExited / SandboxHelperProcessExited /
                    // PpapiPluginProcessExited / PpapiBrokerProcessExited /
                    // UnknownProcessExited：不重放 open/写，仅观测。
                    return WebProcessFailureClass.Ancillary;
            }
        }

        internal static T ReadOptionalFailureMetadata<T>(Func<T> read, T unavailable)
        {
            try { return read(); }
            catch { return unavailable; }
        }

        private void OnWebViewProcessFailed(object sender,
            CoreWebView2ProcessFailedEventArgs args)
        {
            long callbackController=_legacyControllerEpoch, callbackDocument=_legacyDocumentEpoch;
            long callbackSession=_panelSessionGeneration;
            var callbackCore=_webView?.CoreWebView2;
            // 先在事件线程同步捕获快照字段：args 对象在事件返回后的可跨线程读取
            // 不受 SDK 契约保障，全部落到基元后再 marshal。
            CoreWebView2ProcessFailedKind kind;
            try
            {
                kind = args.ProcessFailedKind;
            }
            catch { return; }
            // 测试员的旧 runtime 可能不支持新版 SDK 的可选属性；单个属性失败
            // 只损失该字段，不能吞掉已确认的进程退出与属主退役。
            string reason = ReadOptionalFailureMetadata(() => args.Reason.ToString(), "unavailable");
            int? exitCode = ReadOptionalFailureMetadata<int?>(() => args.ExitCode, null);
            string processDescription = ReadOptionalFailureMetadata(() => args.ProcessDescription, (string)null);
            string failureModule = ReadOptionalFailureMetadata(() => args.FailureSourceModulePath, (string)null);
            int frameCount = ReadOptionalFailureMetadata(() =>
            {
                var frames = args.FrameInfosForFailedProcess;
                return frames == null ? -1 : frames.Count;
            }, -1);
            if (_disposed) return;
            if (InvokeRequired)
            {
                try
                {
                    BeginInvoke(new Action(delegate
                    {
                        if(_disposed || callbackController!=_legacyControllerEpoch || callbackDocument!=_legacyDocumentEpoch
                            || callbackSession!=_panelSessionGeneration || !ReferenceEquals(callbackCore,_webView?.CoreWebView2))return;
                        HandleWebViewProcessFailed(kind, reason, exitCode,
                            processDescription, failureModule, frameCount);
                    }));
                }
                catch { }
                return;
            }
            HandleWebViewProcessFailed(kind, reason, exitCode,
                processDescription, failureModule, frameCount);
        }

        private void HandleWebViewProcessFailed(
            CoreWebView2ProcessFailedKind kind,
            string reason,
            int? exitCode, string processDescription, string failureModule,
            int frameCount)
        {
            if (_disposed) return;
            WebProcessFailureClass failureClass = ClassifyWebProcessFailure(kind);
            string kindName = kind.ToString();
            string reasonName = reason;
            string classification =
                failureClass == WebProcessFailureClass.MainDocumentExited
                    ? "main_document"
                    : failureClass == WebProcessFailureClass.RendererHung
                        ? "renderer_hung" : "ancillary";
            LogManager.Log("[WebOverlay] webview_process_failed kind=" + kindName
                + " reason=" + reasonName + " exitCode=" + exitCode
                + " class=" + classification + " frames=" + frameCount);
            WebViewFailureRecorder.Record(new WebViewFailureRecorder.Entry
            {
                Kind = kindName,
                Reason = reasonName,
                ExitCode = exitCode,
                BrowserVersion = _webBrowserVersion,
                BrowserProcessId = _webBrowserProcessId,
                DocumentGeneration = _webDocumentObservationGeneration,
                HostLifecycleGeneration = _hostPresentationGeneration,
                HostHandle = _cachedOwnerHandle,
                Classification = classification,
                FailureReportFolderPath = SafeFailureReportFolder(),
                ProcessDescription = processDescription,
                FailureSourceModulePath = failureModule,
                FrameCount = frameCount >= 0 ? (int?)frameCount : null
            });
            CF7Launcher.Diagnostic.FocusTrace.Record("web.process_failed", new
            {
                kind = kindName,
                reason = reasonName,
                exitCode,
                cls = classification,
                frames = frameCount
            });

            if (failureClass != WebProcessFailureClass.MainDocumentExited)
                return;
            if (kind == CoreWebView2ProcessFailedKind.BrowserProcessExited)
            {
                // env.BrowserProcessExited 可能已对同一 pid 完成退役+恢复调度：
                // 去重避免同一崩溃消耗两份恢复预算。
                long now = Environment.TickCount64;
                uint browserPid = (uint)Math.Max(0, _webBrowserProcessId);
                if (browserPid != 0
                    && _lastBrowserExitProcessId == browserPid
                    && now - _lastBrowserExitHandledTick
                        < BrowserExitDedupeWindowMs)
                    return;
                _lastBrowserExitProcessId = browserPid;
                _lastBrowserExitHandledTick = now;
            }
            // 权威和解先于一切恢复：退役旧文档属主、保留 pending-write 语义，
            // 然后才允许有界 reload/重建。
            RetireDocumentOwnersForProcessLoss("web_process_failed");
            ScheduleWebProcessRecovery(
                kind == CoreWebView2ProcessFailedKind.BrowserProcessExited
                    ? "browser" : "renderer");
        }

        private void OnWebViewBrowserProcessExited(object sender,
            CoreWebView2BrowserProcessExitedEventArgs args)
        {
            CoreWebView2BrowserProcessExitKind exitKind;
            uint pid;
            try
            {
                exitKind = args.BrowserProcessExitKind;
                pid = args.BrowserProcessId;
            }
            catch { return; }
            if (_disposed) return;
            if (InvokeRequired)
            {
                try
                {
                    BeginInvoke(new Action(delegate
                    {
                        HandleWebViewBrowserProcessExited(exitKind, pid);
                    }));
                }
                catch { }
                return;
            }
            HandleWebViewBrowserProcessExited(exitKind, pid);
        }

        private void HandleWebViewBrowserProcessExited(
            CoreWebView2BrowserProcessExitKind exitKind, uint pid)
        {
            if (_disposed) return;
            long now = Environment.TickCount64;
            bool duplicate = pid != 0
                && _lastBrowserExitProcessId == pid
                && now - _lastBrowserExitHandledTick < BrowserExitDedupeWindowMs;
            _lastBrowserExitProcessId = pid;
            _lastBrowserExitHandledTick = now;
            LogManager.Log("[WebOverlay] browser_process_exited kind="
                + exitKind.ToString() + " pid=" + pid
                + (duplicate ? " dup=1" : ""));
            WebViewFailureRecorder.Record(new WebViewFailureRecorder.Entry
            {
                Kind = "BrowserProcessExited",
                Reason = exitKind.ToString(),
                BrowserVersion = _webBrowserVersion,
                BrowserProcessId = pid,
                DocumentGeneration = _webDocumentObservationGeneration,
                HostLifecycleGeneration = _hostPresentationGeneration,
                HostHandle = _cachedOwnerHandle,
                Classification = "browser_exit",
                FailureReportFolderPath = SafeFailureReportFolder(),
                Detail = duplicate ? "duplicate_suppressed" : null
            });
            CF7Launcher.Diagnostic.FocusTrace.Record("web.browser_process_exited", new
            {
                exitKind = exitKind.ToString(),
                pid,
                duplicate
            });
            // ProcessFailed(BrowserProcessExited) 与本事件对同一崩溃各发一次：去重后
            // 由 ProcessFailed 路径承担退役+恢复；Normal 退出只留观测。
            if (duplicate) return;
            if (exitKind == CoreWebView2BrowserProcessExitKind.Failed)
            {
                RetireDocumentOwnersForProcessLoss("web_process_failed");
                ScheduleWebProcessRecovery("browser");
            }
        }

        /// <summary>
        /// 进程/文档死亡后的旧属主退役：与 NavigationStarting 的退役集合完全同构且幂等，
        /// 保留 pending-write 的 needs_reconcile 语义，绝不重放写意图、绝不把未知写标记成功。
        /// </summary>
        private void RetireDocumentOwnersForProcessLoss(string reason)
        {
            RetireAllInventoryOwnerRequests();
            PublishDocumentAdvanced();
            _webReady = false;
            LootPanelCoordinator lootCoordinator = _lootPanelCoordinator;
            if (lootCoordinator != null
                && lootCoordinator.State != LootPanelCoordinator.BindingState.Idle)
            {
                lootCoordinator.ForceDetach(reason);
            }
            if (_commandRouter != null)
            {
                _commandRouter.CancelAllPanelNavigationIntents(reason);
            }
            if (_materialShopNavigationCoordinator != null)
            {
                _materialShopNavigationCoordinator.CancelAll(reason);
            }
            BeginInventoryOwnerWebNavigationRecovery();
            BeginSkillWebNavigationRecovery();
            BeginCharacterBuildWebNavigationRecovery();
        }

        private void ScheduleWebProcessRecovery(string failureScope)
        {
            if (_disposed || _webView == null) return;
            long now = Environment.TickCount64;
            if (now - _webProcessRecoveryWindowStartTick
                > WebProcessRecoveryWindowMs)
            {
                _webProcessRecoveryWindowStartTick = now;
                _webProcessRecoveryAttempts = 0;
            }
            if (_webProcessRecoveryAttempts >= MaxWebProcessRecoveryAttempts)
            {
                LogManager.Log("[WebOverlay] webview recovery budget exhausted scope="
                    + failureScope + " attempts=" + _webProcessRecoveryAttempts);
                WebViewFailureRecorder.Record(new WebViewFailureRecorder.Entry
                {
                    Kind = "recovery_exhausted",
                    Reason = failureScope,
                    BrowserVersion = _webBrowserVersion,
                    DocumentGeneration = _webDocumentObservationGeneration
                });
                _webFailed = true;
                ActivateFallback();
                return;
            }
            _webProcessRecoveryAttempts++;
            int attempt = _webProcessRecoveryAttempts;
            try
            {
                BeginInvoke(new Action(delegate
                {
                    AttemptWebProcessRecovery(failureScope, attempt);
                }));
            }
            catch
            {
                _webFailed = true;
                ActivateFallback();
            }
        }

        private void AttemptWebProcessRecovery(string failureScope, int attempt)
        {
            if (_disposed || _webView == null) return;
            LogManager.Log("[WebOverlay] webview recovery attempt=" + attempt
                + " scope=" + failureScope);
            WebViewFailureRecorder.Record(new WebViewFailureRecorder.Entry
            {
                Kind = "recovery_attempt",
                Reason = failureScope,
                BrowserVersion = _webBrowserVersion,
                DocumentGeneration = _webDocumentObservationGeneration,
                Detail = "attempt=" + attempt
            });
            try
            {
                if (failureScope == "browser")
                {
                    MarkBrowserRecoveryUnavailable(attempt);
                }
                else
                {
                    // 渲染进程退出：Reload 让 SDK 拉新渲染进程并重载文档；
                    // NavigationStarting 会再走一次幂等退役。
                    _webView.CoreWebView2.Reload();
                }
            }
            catch (Exception ex)
            {
                LogManager.Log("[WebOverlay] webview recovery failed attempt="
                    + attempt + " scope=" + failureScope + ": " + ex.Message);
                WebViewFailureRecorder.Record(new WebViewFailureRecorder.Entry
                {
                    Kind = "recovery_failed",
                    Reason = failureScope,
                    BrowserVersion = _webBrowserVersion,
                    DocumentGeneration = _webDocumentObservationGeneration,
                    Detail = ex.GetType().Name + ":" + ex.Message
                });
                if (failureScope != "browser")
                {
                    // Reload 已无法使用时保留失败证据，避免向失效控件重复注册业务事件。
                    MarkBrowserRecoveryUnavailable(attempt);
                }
                else
                {
                    _webFailed = true;
                    ActivateFallback();
                }
            }
        }

        // EnsureCoreWebView2Async 在已初始化控件上返回原 Task，不会重建崩溃的浏览器。
        // 此层只对 renderer 执行 Reload；浏览器级退出保留权威和解并明确要求重启。
        private void MarkBrowserRecoveryUnavailable(int attempt)
        {
            if (_disposed) return;
            LogManager.Log("[WebOverlay] browser recovery unavailable; restart required attempt=" + attempt);
            WebViewFailureRecorder.Record(new WebViewFailureRecorder.Entry
            {
                Kind = "recovery_unavailable",
                Reason = "browser_restart_required",
                BrowserVersion = _webBrowserVersion,
                BrowserProcessId = _webBrowserProcessId,
                DocumentGeneration = _webDocumentObservationGeneration
            });
            _webFailed = true;
            ActivateFallback();
        }

        private string SafeFailureReportFolder()
        {
            try
            {
                return _webViewEnvironment == null
                    ? null : _webViewEnvironment.FailureReportFolderPath;
            }
            catch { return null; }
        }

        private void OnHostPresentationTransition(string reason)
        {
            int generation = System.Threading.Interlocked.Increment(
                ref _hostPresentationGeneration);
            _cachedOwnerHandle = SafeHandle64(_owner);
            if (CF7Launcher.Diagnostic.FocusTrace.Enabled)
            {
                CF7Launcher.Diagnostic.FocusTrace.Record("host.presentation", new
                {
                    reason,
                    generation,
                    ownerVisible = SafeVisible(_owner),
                    anchorVisible = SafeVisible(_anchor),
                    ownerHandle = _cachedOwnerHandle
                });
            }
            LootPanelCoordinator coordinator = _lootPanelCoordinator;
            if (coordinator != null)
            {
                try { coordinator.OnHostPresentationChanged(); }
                catch { }
            }
        }

        /// <summary>
        /// LootPanelCoordinator 的宿主呈现探针。只读 owner/anchor 的非句柄副作用标志
        /// （IsDisposed/IsHandleCreated/WindowState/Visible 均为位字段读取），可在
        /// 协调器 timer 线程上安全调用。"hidden" 是唯一可延迟的瞬态。
        /// </summary>
        internal LootHostPresentationSnapshot CaptureHostPresentationSnapshot()
        {
            var snap = new LootHostPresentationSnapshot();
            snap.DocumentGeneration = _webDocumentObservationGeneration;
            snap.HostGeneration = _hostPresentationGeneration;
            snap.WebReady = _webReady;
            try
            {
                Form owner = _owner;
                Control anchor = _anchor;
                snap.HostHandle = SafeHandle64(owner);
                if (_disposed) snap.BlockReason = "disposed";
                else if (owner == null || anchor == null
                    || owner.IsDisposed || anchor.IsDisposed)
                    snap.BlockReason = "unavailable";
                else if (!owner.IsHandleCreated || !anchor.IsHandleCreated)
                    snap.BlockReason = "unavailable";
                else if (owner.WindowState == FormWindowState.Minimized)
                    snap.BlockReason = "minimized";
                else if (!owner.Visible || !anchor.Visible)
                    snap.BlockReason = LootPanelCoordinator.HostBlockHidden;
                snap.HostVisible = snap.BlockReason == null;
            }
            catch { snap.BlockReason = "probe_failed"; }
            return snap;
        }

        private static long SafeHandle64(Control control)
        {
            try
            {
                if (control == null || control.IsDisposed
                    || !control.IsHandleCreated) return 0;
                return control.Handle.ToInt64();
            }
            catch { return 0; }
        }

        private static bool SafeVisible(Control control)
        {
            try { return control != null && !control.IsDisposed && control.Visible; }
            catch { return false; }
        }

        #endregion

        private void PublishDocumentAdvanced()
        {
            _legacyDocumentEpoch++;
            RegisterLegacyEndpointCallbacks();
            _webDocumentObservationGeneration =
                _webDocumentObservationGeneration == int.MaxValue
                    ? 1
                    : _webDocumentObservationGeneration + 1;
            _blackMarketObservationIdentity = null;
            _blackMarketObservationRecordCount = 0;
            _blackMarketObservationLastSequence = 0;
            if (_blackMarketTask != null)
                _blackMarketTask.RetireObservation();
            Action advanced = DocumentAdvanced;
            if (advanced == null) return;
            foreach (Action subscriber
                in advanced.GetInvocationList())
            {
                try
                {
                    subscriber();
                }
                catch (Exception ex)
                {
                    LogManager.Log(
                        "[WebOverlay] DocumentAdvanced event failed: "
                        + ex.Message);
                }
            }
        }

        /// <summary>
        /// 监听 webDir 文件变化，去抖后自动 Reload WebView2。仅在 config webOverlayHotReload=true
        /// 时启用，默认 false（玩家版避免素材应用 self-trigger + 杀软扫描 touch 触发 reload
        /// 把正在显示的 panel 黑屏）。开启时仍 exclude launcher/web/icons/ 子树，防止 self-trigger。
        /// </summary>
        private void StartWebWatcher(string webDir)
        {
            if (!_hotReloadEnabled)
            {
                LogManager.Log("[WebOverlay] Hot-reload watcher disabled (config webOverlayHotReload=false)");
                return;
            }

            try
            {
                string fullWebDir = Path.GetFullPath(webDir).TrimEnd('\\', '/');
                _hotReloadExcludePrefix = fullWebDir + "\\icons\\";
            }
            catch { _hotReloadExcludePrefix = null; }

            _webWatcher = new FileSystemWatcher(webDir);
            _webWatcher.IncludeSubdirectories = true;
            _webWatcher.NotifyFilter = NotifyFilters.LastWrite | NotifyFilters.FileName | NotifyFilters.CreationTime;
            _webWatcher.Filter = "*.*";

            FileSystemEventHandler handler = (s, e) =>
            {
                if (IsHotReloadExcluded(e.FullPath)) return;
                ScheduleReload();
            };
            // Renamed 只看目的地路径：语义 = "文件最终位置在排除区就不 reload"。
            // 比 OldFullPath && FullPath 都检查更清晰，且不会因 atomic-rename
            // 写盘 (temp → icons/) 这种 cross-boundary 模式漏掉 self-trigger 屏蔽。
            RenamedEventHandler renHandler = (s, e) =>
            {
                if (IsHotReloadExcluded(e.FullPath)) return;
                ScheduleReload();
            };
            _webWatcher.Changed += handler;
            _webWatcher.Created += handler;
            _webWatcher.Deleted += handler;
            _webWatcher.Renamed += renHandler;
            _webWatcher.EnableRaisingEvents = true;

            LogManager.Log("[WebOverlay] Hot-reload watcher started: " + webDir
                + " (exclude=" + (_hotReloadExcludePrefix ?? "<none>") + ")");
        }

        private bool IsHotReloadExcluded(string fullPath)
        {
            if (string.IsNullOrEmpty(_hotReloadExcludePrefix) || string.IsNullOrEmpty(fullPath))
                return false;
            return fullPath.StartsWith(_hotReloadExcludePrefix, StringComparison.OrdinalIgnoreCase);
        }

        /// <summary>去抖 500ms：多次文件变化只触发一次 Reload。</summary>
        private void ScheduleReload()
        {
            if (_disposed) return;
            var newTimer = new System.Threading.Timer(_ =>
            {
                if (_disposed) return;
                try
                {
                    this.BeginInvoke(new Action(() =>
                    {
                        if (_disposed || _webView == null || _webView.CoreWebView2 == null) return;
                        // 重置就绪状态，使消息进入缓冲/fallback 通道
                        _webReady = false;
                        _webView.CoreWebView2.Reload();
                        LogManager.Log("[WebOverlay] Hot-reload triggered, _webReady reset to false");

                        // 超时保护：10s 后若 JS 未重新发出 ready，降级到 fallback
                        var timeout = new System.Threading.Timer(__ =>
                        {
                            if (_disposed || _webReady) return;
                            try
                            {
                                this.BeginInvoke(new Action(() =>
                                {
                                    if (_disposed || _webReady) return;
                                    LogManager.Log("[WebOverlay] Hot-reload timeout: JS did not send ready within 10s, activating fallback");
                                    _webFailed = true;
                                    ActivateFallback();
                                }));
                            }
                            catch (Exception ex) { LogManager.Log("[WebOverlay] Hot-reload timeout error: " + ex.Message); }
                        }, null, 10000, System.Threading.Timeout.Infinite);
                        var oldTimeout = System.Threading.Interlocked.Exchange(ref _reloadTimeout, timeout);
                        if (oldTimeout != null) oldTimeout.Dispose();
                    }));
                }
                catch (Exception ex) { LogManager.Log("[WebOverlay] Hot-reload invoke error: " + ex.Message); }
            }, null, 500, System.Threading.Timeout.Infinite);
            var old = System.Threading.Interlocked.Exchange(ref _reloadDebounce, newTimer);
            if (old != null) old.Dispose();
        }

        /// <summary>Web 通道就绪/恢复后，唤醒 NativeHud toast/notch 渲染端。</summary>
        private void ActivateFallback()
        {
            if (_webFailed)
            {
                _webReadinessDeadline?.Stop();
                _panelHost?.FailUnavailableOpenRequests();
            }
            if (_toastFallback != null)
                _toastFallback.SetReady();
            if (_notchFallback != null)
                _notchFallback.SetReady();
        }

        private void ArmWebReadinessDeadline()
        {
            if (_disposed) return;
            if (_webReadinessDeadline == null)
            {
                _webReadinessDeadline = new System.Windows.Forms.Timer { Interval = 20000 };
                _webReadinessDeadline.Tick += delegate
                {
                    _webReadinessDeadline.Stop();
                    if (_disposed || _webReady) return;
                    _webFailed = true;
                    WebViewFailureRecorder.Record(new WebViewFailureRecorder.Entry
                    { Kind = "document_ready_timeout", Reason = "no_ready_after_20s", BrowserVersion = _webBrowserVersion });
                    LogManager.Log("[WebOverlay] document ready timed out; unposted panel requests retired");
                    ActivateFallback();
                };
            }
            _webReadinessDeadline.Stop();
            _webReadinessDeadline.Start();
        }

        #endregion

        #region Owner 跟随

        private const double FlashDesignHeight = 576.0;

        /// <summary>
        /// 当前 CSS → 物理像素兜底缩放比（viewport 物理高度 / Flash 设计高度 576）。
        /// 注意：这不是直接写入 WebView2 的 ZoomFactor；高 DPI 下 WebView2 还会乘 DPR。
        /// </summary>
        private double _zoomFactor = 1.0;
        private double _webViewZoomFactor = 1.0;

        private void ScheduleSyncPosition()
        {
            ScheduleSyncPosition("unspecified");
        }

        private void ScheduleSyncPosition(string reason)
        {
            if (_disposed) return;

            _pendingSyncReason = reason;
            SyncPosition(reason + ":immediate");

            if (!_syncPositionDeferredPending && this.IsHandleCreated)
            {
                _syncPositionDeferredPending = true;
                try
                {
                    this.BeginInvoke(new Action(delegate()
                    {
                        _syncPositionDeferredPending = false;
                        if (_disposed) return;
                        SyncPosition(reason + ":deferred");
                    }));
                }
                catch
                {
                    _syncPositionDeferredPending = false;
                }
            }

            if (_positionSettleTimer == null)
            {
                _positionSettleTimer = new System.Windows.Forms.Timer();
                _positionSettleTimer.Interval = 120;
                _positionSettleTimer.Tick += delegate
                {
                    if (_positionSettleTimer != null)
                        _positionSettleTimer.Stop();
                    if (_disposed) return;
                    SyncPosition(_pendingSyncReason + ":settled_120ms");
                };
            }

            _positionSettleTimer.Stop();
            _positionSettleTimer.Start();

            if (!IsDpiRelatedReason(reason))
            {
                if (_positionLongSettleTimer != null)
                    _positionLongSettleTimer.Stop();
                return;
            }

            if (_positionLongSettleTimer == null)
            {
                _positionLongSettleTimer = new System.Windows.Forms.Timer();
                _positionLongSettleTimer.Interval = 500;
                _positionLongSettleTimer.Tick += delegate
                {
                    if (_positionLongSettleTimer != null)
                        _positionLongSettleTimer.Stop();
                    if (_disposed) return;
                    SyncPosition(_pendingSyncReason + ":settled_500ms");
                };
            }

            _positionLongSettleTimer.Stop();
            _positionLongSettleTimer.Start();
        }

        public void RequestLayoutSync()
        {
            RequestLayoutSync("external_request");
        }

        public void RequestLayoutSync(string reason)
        {
            if (_disposed) return;
            if (this.InvokeRequired)
            {
                try
                {
                    this.BeginInvoke(new Action(delegate()
                    {
                        RequestLayoutSync(reason);
                    }));
                }
                catch { }
                return;
            }
            ScheduleSyncPosition(reason);
        }

        private void SyncPosition()
        {
            SyncPosition("direct");
        }

        private Rectangle GetHiddenWarmupScreenRect()
        {
            try
            {
                if (_owner != null && !_owner.IsDisposed)
                {
                    Size ownerSize = _owner.ClientSize;
                    if (ownerSize.Width >= 320 && ownerSize.Height >= 180)
                    {
                        Point ownerOrigin = _owner.PointToScreen(Point.Empty);
                        return new Rectangle(ownerOrigin, ownerSize);
                    }
                }
            }
            catch { }

            try
            {
                if (_anchor != null && !_anchor.IsDisposed)
                {
                    Size anchorSize = _anchor.Size;
                    if (anchorSize.Width >= 320 && anchorSize.Height >= 180)
                    {
                        Point anchorOrigin = _anchor.PointToScreen(Point.Empty);
                        return new Rectangle(anchorOrigin, anchorSize);
                    }
                }
            }
            catch { }

            try
            {
                Control screenControl = _owner as Control;
                if (screenControl == null) screenControl = _anchor;
                Rectangle screen = Screen.FromControl(screenControl).Bounds;
                int width = Math.Max(320, Math.Min(1600, screen.Width));
                int height = Math.Max(180, Math.Min(900, screen.Height));
                return new Rectangle(screen.X, screen.Y, width, height);
            }
            catch
            {
                return new Rectangle(0, 0, 1600, 900);
            }
        }

        private void ApplyHiddenWarmupBounds(string reason)
        {
            Rectangle rect = GetHiddenWarmupScreenRect();
            try
            {
                this.Bounds = rect;
                this.ClientSize = new Size(rect.Width, rect.Height);
                SetWindowPos(this.Handle, HWND_TOP, rect.X, rect.Y, rect.Width, rect.Height,
                    SWP_NOACTIVATE | SWP_NOZORDER);
                _coordinateContext.UpdateOverlay(rect, 0, 0, rect.Width, rect.Height,
                    this.Handle, 1.0, reason);
                SyncWebViewViewportBounds(rect.Width, rect.Height, 1.0, reason, true);
                LogManager.Log("[WebOverlay] hidden warmup bounds applied: reason=" + reason
                    + " form=" + this.Bounds
                    + " client=" + this.ClientSize.Width + "x" + this.ClientSize.Height);
            }
            catch (Exception ex)
            {
                LogManager.Log("[WebOverlay] hidden warmup bounds failed: " + ex.Message);
            }
        }

        private CoreWebView2Controller TryGetWebViewController()
        {
            if (_webView == null)
                return null;
            try
            {
                if (WebViewControllerField == null)
                {
                    if (!_webViewControllerReflectionWarned)
                    {
                        _webViewControllerReflectionWarned = true;
                        LogManager.Log("[WebOverlay] WebView2 controller field unavailable; falling back to WinForms bounds only");
                    }
                    return null;
                }
                return WebViewControllerField.GetValue(_webView) as CoreWebView2Controller;
            }
            catch (Exception ex)
            {
                if (!_webViewControllerReflectionWarned)
                {
                    _webViewControllerReflectionWarned = true;
                    LogManager.Log("[WebOverlay] WebView2 controller reflection failed: " + ex.Message);
                }
                return null;
            }
        }

        private string DescribeWebViewController()
        {
            CoreWebView2Controller controller = TryGetWebViewController();
            if (controller == null)
                return "controller=<null>";
            try
            {
                return "controller=" + controller.Bounds
                    + " zoom=" + controller.ZoomFactor.ToString("0.###", CultureInfo.InvariantCulture)
                    + " raster=" + controller.RasterizationScale.ToString("0.###", CultureInfo.InvariantCulture)
                    + " mode=" + controller.BoundsMode
                    + " visible=" + controller.IsVisible;
            }
            catch (Exception ex)
            {
                return "controller=<error:" + ex.Message + ">";
            }
        }

        // Native ShowWindow/SetWindowPos does not update WebView2 visibility.
        // Keep the controller hidden across HWND/style changes, then reveal it
        // only after the parent and child have their final visible geometry.
        private void SetWebViewControllerVisible(bool visible, string reason)
        {
            CoreWebView2Controller controller = TryGetWebViewController();
            if (controller == null) return;
            try
            {
                controller.IsVisible = visible;
                LogManager.Log("[WebOverlay] controller visibility reason=" + reason
                    + " requested=" + visible + " actual=" + controller.IsVisible);
            }
            catch (Exception ex)
            {
                LogManager.Log("[WebOverlay] controller visibility failed reason="
                    + reason + " error=" + ex.GetType().Name);
            }
        }

        /// <summary>
        /// 强制产生一次真实的 controller bounds 变化，踢醒 WebView2 合成链。
        /// SW_HIDE / OS 级隐藏（owned 窗口随 owner 最小化被一并隐藏）之后，WebView2 的
        /// DirectComposition 帧产出可能停在 wedge 状态：JS 正常、bounds 数值正常，
        /// 但用户只看到 panel 态的 DefaultBackgroundColor=Black 黑底。常规恢复序列
        /// （SetBoundsAndZoomFactor / MoveWindow / IsVisible=true）全是值幂等的，
        /// 同值时 SDK 内部合并，不会产生新的 composition commit。这里先把高度拨小 1px
        /// （视觉不可感知），由紧随其后的正常 bounds sync 设回目标值，保证至少一次真实跳变。
        /// </summary>
        private void KickWebViewCompositor(string reason)
        {
            CoreWebView2Controller controller = TryGetWebViewController();
            if (controller == null)
                return;
            try
            {
                Rectangle bounds = controller.Bounds;
                if (bounds.Width <= 0 || bounds.Height <= 2)
                    return;   // 尚未有有效 bounds（首次打开）：无需 kick
                controller.SetBoundsAndZoomFactor(
                    new Rectangle(bounds.X, bounds.Y, bounds.Width, bounds.Height - 1),
                    controller.ZoomFactor);
            }
            catch (Exception ex)
            {
                LogManager.Log("[WebOverlay] compositor kick failed: reason=" + reason
                    + " error=" + ex.Message);
            }
        }

        private void SyncWebViewViewportBounds(int width, int height, double zoom, string reason, bool forceLog)
        {
            if (_webView == null)
                return;

            int w = Math.Max(1, width);
            int h = Math.Max(1, height);
            if (double.IsNaN(zoom) || double.IsInfinity(zoom) || zoom <= 0)
                zoom = 1.0;

            Rectangle localBounds = new Rectangle(0, 0, w, h);
            try
            {
                _webView.Dock = DockStyle.None;
                _webView.Location = Point.Empty;
                _webView.Size = new Size(w, h);
                _webView.Bounds = localBounds;
                _webView.Dock = DockStyle.Fill;
                if (_webView.CoreWebView2 != null && Math.Abs(_webView.ZoomFactor - zoom) > 0.001)
                    _webView.ZoomFactor = zoom;
                if (_webView.IsHandleCreated)
                {
                    MoveWindow(_webView.Handle, 0, 0, w, h, true);
                    SetWindowPos(_webView.Handle, IntPtr.Zero, 0, 0, w, h,
                        SWP_NOACTIVATE | SWP_NOZORDER);
                }
            }
            catch (Exception ex)
            {
                LogManager.Log("[WebOverlay] WebView2 WinForms bounds sync failed: reason="
                    + reason + " error=" + ex.Message);
            }

            CoreWebView2Controller controller = TryGetWebViewController();
            if (controller == null)
                return;
            try
            {
                controller.BoundsMode = CoreWebView2BoundsMode.UseRawPixels;
                controller.SetBoundsAndZoomFactor(localBounds, zoom);
                controller.NotifyParentWindowPositionChanged();
                PerfTrace.Counter("webOverlay.controllerBoundsSync");
                // Geometry synchronization must not reveal a hidden controller:
                // pre-show sync also runs while its parent HWND is still hidden.
                if (forceLog || IsPanelMetricsReason(reason))
                    LogManager.Log("[WebOverlay] controller bounds sync: reason=" + reason
                        + " bounds=" + localBounds
                        + " zoom=" + zoom.ToString("0.###", CultureInfo.InvariantCulture)
                        + " " + DescribeWebViewController());
            }
            catch (Exception ex)
            {
                LogManager.Log("[WebOverlay] WebView2 controller bounds sync failed: reason="
                    + reason + " error=" + ex.Message);
            }
        }

        private void SyncPosition(string reason)
        {
            // Phase 2 panel-mode/idle 不变量：
            // - panel 态：窗口位置/大小由 PanelHostController 锁定为 panelRect，禁止 owner-resize 拉回 anchor
            // - idle 态：窗口已 SW_HIDE+suspend，任何 SetWindowPos/ExecScript 都可能唤醒 WebView2，破坏 DWM α traversal 撤除
            if (_panelMode || _frozenForIdle) return;
            try
            {
                float vpX, vpY, vpW, vpH;
                _mapper.CalcViewport(out vpX, out vpY, out vpW, out vpH);
                Point origin = _anchor.PointToScreen(Point.Empty);

                int x = origin.X + (int)vpX;
                int y = origin.Y + (int)vpY;
                int w = Math.Max(1, (int)vpW);
                int h = Math.Max(1, (int)vpH);

                bool viewportChanged = (w != _lastViewportWidth) ||
                    (h != _lastViewportHeight);
                IntPtr previousMonitor = _coordinateContext.MonitorHandle;
                int previousDpiX = _coordinateContext.WindowDpiX;
                int previousDpiY = _coordinateContext.WindowDpiY;

                SetWindowPos(this.Handle, HWND_TOP, x, y, w, h, SWP_NOACTIVATE);

                // CSS→物理命中比例仍按 Flash 设计高度计算。
                double cssPhysicalScale = CalculateCssPhysicalScale(vpH);
                _zoomFactor = cssPhysicalScale;

                _coordinateContext.UpdateOverlay(new Rectangle(x, y, w, h),
                    vpX, vpY, vpW, vpH, this.Handle, _zoomFactor, reason);

                if (_cursorOverlay != null)
                {
                    if (CursorDiagEnabled)
                        LogManager.Log("[Cursor] callsite=UpdateOverlay reason=" + (reason ?? "")
                            + " vpW=" + vpW + " vpH=" + vpH + " physBoundsH=" + h
                            + " ctxFlashVpH=" + _coordinateContext.FlashViewportHeight
                            + " ctxViewportScale=" + _coordinateContext.ViewportScale.ToString("0.###", System.Globalization.CultureInfo.InvariantCulture));
                    _cursorOverlay.SetScale(_coordinateContext.ViewportScale, _coordinateContext.WindowDpiX, _coordinateContext.WindowDpiY);
                }

                // WebView2 视觉 ZoomFactor 需要除以当前 DPI scale，避免 125%/150%
                // 系统缩放下视觉层被 DPR 二次放大。DPI 统一使用 UpdateOverlay 已采样
                // 并带 monitor fallback 的值，避免 handle 初建/跨屏时首帧读到 96。
                double newWebViewZoom = CalculateWebViewZoomFactor(vpH, _coordinateContext.WindowDpiY);
                bool zoomChanged = Math.Abs(newWebViewZoom - _lastViewportZoom) > 0.001;
                _webViewZoomFactor = newWebViewZoom;
                if (!_coordinateContext.LastDpiResolved && !_dpiResolveWarned)
                {
                    _dpiResolveWarned = true;
                    LogManager.Log("[DPI] WebOverlay DPI query failed; using cached/default dpi="
                        + _coordinateContext.WindowDpiY + " for WebView2 zoom normalization");
                }

                bool monitorChanged = previousMonitor != _coordinateContext.MonitorHandle;
                bool dpiChanged = previousDpiX != _coordinateContext.WindowDpiX ||
                    previousDpiY != _coordinateContext.WindowDpiY;

                if (_inputShield != null)
                {
                    _inputShield.SetCoordinateContext(_coordinateContext);
                    _inputShield.SetZoomFactor(_zoomFactor);
                    _inputShield.RequestPositionSync();
                }

                if (_webReady && _webView != null && Math.Abs(newWebViewZoom - _webView.ZoomFactor) > 0.001)
                {
                    _webView.ZoomFactor = _webViewZoomFactor;
                }
                if (_webReady)
                    SyncWebViewViewportBounds(w, h, newWebViewZoom, reason, false);

                _lastViewportWidth = w;
                _lastViewportHeight = h;
                _lastViewportZoom = newWebViewZoom;

                if (_webReady && (viewportChanged || zoomChanged || monitorChanged || dpiChanged))
                {
                    ExecScript("window.dispatchEvent(new Event('resize'));");
                    RequestViewportMetrics(reason);
                    ForceCursorSample("sync:" + reason);
                    if (ShouldLogOverlayContext(dpiChanged || monitorChanged))
                        DpiDiagnostics.LogOverlayContext("WebOverlay.SyncPosition", _coordinateContext);
                }

            }
            catch
            {
                // anchor 可能已 disposed
            }
        }

        private void RequestViewportMetrics(string reason)
        {
            if (!_webReady || _disposed)
                return;
            string safeReason = EscapeForJs(string.IsNullOrEmpty(reason) ? "csharp_request" : reason);
            ExecScript("if(window.OverlayViewportMetrics&&OverlayViewportMetrics.report){"
                + "OverlayViewportMetrics.report('" + safeReason + "');}");
        }

        private void ApplyWebPerfMode(string reason)
        {
            if (!_webReady || _disposed)
                return;

            string lowEffects = _lowEffectsMode ? "true" : "false";
            string noCssAnimations = _disableCssAnimations ? "true" : "false";
            string noVisualizers = _disableVisualizers ? "true" : "false";
            // 玩家可改的"精简演出"偏好走 UserPrefs（settings.host_set），
            // 与上面四个 config.toml/环境变量诊断键并列注入，互不替代。
            string reducedPresentation = _userPrefs != null && _userPrefs.ReducedPresentation ? "true" : "false";
            string frameRateLimit = _frameRateLimit.ToString(CultureInfo.InvariantCulture);
            string frameRateCapped = _frameRateLimit > 0 ? "true" : "false";
            ExecScript("document.documentElement.classList.toggle('perf-low-effects'," + lowEffects + ");"
                + "document.documentElement.classList.toggle('perf-no-css-animations'," + noCssAnimations + ");"
                + "document.documentElement.classList.toggle('perf-frame-capped'," + frameRateCapped + ");"
                + "document.documentElement.classList.toggle('perf-no-visualizers'," + noVisualizers + ");"
                + "document.documentElement.classList.toggle('perf-reduced-presentation'," + reducedPresentation + ");"
                + "window.CF7_LOW_EFFECTS=" + lowEffects + ";"
                + "window.CF7_DISABLE_CSS_ANIMATIONS=" + noCssAnimations + ";"
                + "window.CF7_DISABLE_VISUALIZERS=" + noVisualizers + ";"
                + "window.CF7_REDUCED_PRESENTATION=" + reducedPresentation + ";"
                + "window.CF7_FRAME_RATE_LIMIT=" + frameRateLimit + ";"
                + "document.documentElement.style.setProperty('--overlay-frame-rate-limit','" + frameRateLimit + "');"
                + "if(window.CF7FrameLimiter&&window.CF7FrameLimiter.setLimit){window.CF7FrameLimiter.setLimit(" + frameRateLimit + ");}");
            if (_lowEffectsMode || _disableCssAnimations || _disableVisualizers || _frameRateLimit > 0)
                LogManager.Log("[WebOverlay] perf mode applied: " + reason
                    + " lowEffects=" + _lowEffectsMode
                    + " noCssAnimations=" + _disableCssAnimations
                    + " noVisualizers=" + _disableVisualizers
                    + " frameRateLimit=" + _frameRateLimit);
        }

        /// <summary>
        /// UserPrefs→ApplyWebPerfMode 的玩家偏好段：settings.host_set 落盘成功后由
        /// Program.cs 的 HostPreferenceApplied 订阅调用；初始值仍在 _webReady 置真时
        /// 随 ApplyWebPerfMode("ready") 一并下发。未注入 UserPrefs 时静默降级为 false。
        /// </summary>
        public void PushPresentationPrefs()
        {
            ApplyWebPerfMode("prefs:reducedPresentation");
        }

        #endregion

        #region JS ↔ C# 消息

        private void OnWebMessageReceived(object sender,
            CoreWebView2WebMessageReceivedEventArgs args)
        {
            // The movie origin never receives any generic task/panel/save bridge.
            if (Uri.TryCreate(args.Source, UriKind.Absolute, out var movieSource)
                && movieSource.Host == BookshelfOriginalContent.VirtualHost) return;
            try
            {
                string json = args.WebMessageAsJson;
                JObject parsed = null;
                string type = null;
                try
                {
                    parsed = JObject.Parse(json);
                    type = parsed.Value<string>("type");
                }
                catch { }

                if (type == "viewportMetrics")
                    UiActivityCounters.IncWebMessageViewportMetrics();
                else if (type == "cursorFeedback" || (type == null && json != null && json.Contains("\"cursorFeedback\"")))
                    UiActivityCounters.IncWebMessageCursorFeedback();
                else if (type == "interactiveRect" || (type == null && json != null && json.Contains("\"interactiveRect\"")))
                    UiActivityCounters.IncWebMessageInteractiveRect();
                else
                    UiActivityCounters.IncWebMessageOther();

                if (type == "stageMotion")
                {
                    if (CanAcceptPanelDocumentMessages && ReferenceEquals(sender, _webView?.CoreWebView2)
                        && BookshelfOriginalContent.IsOverlaySource(args.Source)
                        && string.Equals(args.Source, _webView?.Source?.AbsoluteUri, StringComparison.OrdinalIgnoreCase))
                        ReceiveMotion(parsed);
                    return;
                }
                if (parsed?.Value<string>("panel") == AssetWorkbenchTask.Panel
                    || parsed?.Value<string>("domain") == AssetWorkbenchTask.Domain)
                {
                    HandleAssetWorkbenchMessage(json, args.Source);
                    return;
                }

                if (parsed?.Value<string>("domain") == BookshelfOriginalContent.Domain)
                {
                    HandleBookshelfOriginalMessage(parsed, args.Source);
                    return;
                }

                if (parsed?.Value<string>("panel") == MapWorkbenchTask.Panel || parsed?.Value<string>("domain") == MapWorkbenchTask.Domain)
                {
                    HandleMapWorkbenchMessage(json, args.Source);
                    return;
                }

                if (type == "scene_transition_report_presented")
                {
                    if (CanAcceptPanelDocumentMessages && _panelMode
                        && ReferenceEquals(sender, _webView?.CoreWebView2)
                        && string.Equals(args.Source, _webView?.Source?.AbsoluteUri,
                            StringComparison.OrdinalIgnoreCase))
                        TransitionReportPresented?.Invoke(parsed);
                }
                else if (type == "viewportMetrics")
                {
                    HandleViewportMetrics(parsed);
                }
                else if (type == "cursorFeedback" || json.Contains("\"cursorFeedback\""))
                {
                    HandleWebCursorFeedback(parsed);
                }
                else if (type == "interactiveRect" || json.Contains("\"interactiveRect\""))
                {
                    HandleInteractiveRects(parsed, json);
                }
                else if (type == "task")
                {
                    // 通用 Web→C# task 桥：把 message 透传给 MessageRouter，异步响应回 PostToWeb。
                    // JS 端格式：{ type:'task', task:'font_pack', callId, payload:{op,...} }
                    // C# 响应回到 JS：{ type:'taskResult', task, callId, ...原响应 }
                    HandleWebTaskMessage(parsed, json);
                }
                else if (type == "skill_response_diag")
                {
                    if (_panelHost != null && _panelHost.ActivePanelName == "skills"
                        && JToken.DeepEquals(parsed?["panelInstanceId"], new JValue(_panelHost.ActivePanelInstanceId))
                        && CanAcceptPanelDocumentMessages && ReferenceEquals(sender, _webView?.CoreWebView2)
                        && string.Equals(args.Source, _webView?.Source?.AbsoluteUri, StringComparison.OrdinalIgnoreCase))
                        _skillTask?.HandleResponseDiagnostic(parsed);
                }
                else if (type == "panel-toast")
                {
                    // 面板 toast 桥接：web 面板模块 Toast.add 上送原始 Flash htmlText 子集，
                    // 由 AddPanelToast → 刘海临时行渲染（ADR D6，操作回执不再挤占 fallback 消息行）；severity 音效已在 web 侧播放。
                    string panelToastHtml = parsed != null ? parsed.Value<string>("html") : null;
                    if (!string.IsNullOrEmpty(panelToastHtml)) AddPanelToast(panelToastHtml);
                }
                else if (type == "ragchat-autostart")
                {
                    HandleRagChatAutoStart(parsed, args.Source);
                }
                else if (type == "panel")
                {
                    // 先匹配 type=="panel"——避免下面 jukebox 子串 fallback 把含 "panel":"jukebox" 字段的
                    // panel-close 消息错路由进 HandleJukeboxMessage。
                    HandlePanelMessage(json);
                }
                else if (type == "jukebox" || json.Contains("\"jukebox\""))
                {
                    HandleJukeboxMessage(json);
                }
                else if (json.Contains("\"panel\""))
                {
                    HandlePanelMessage(json);
                }
                else if (type == "debug" || json.Contains("\"type\":\"debug\""))
                {
                    HandleDebugMessage(json);
                }
                else if (type == "gpuInfo")
                {
                    // overlay 启动探针：从 WebGL renderer 字符串判断 WebView2 实际落在哪块 GPU 上，
                    // 用于事后验证 gpuPreference=auto/on 是否真的生效（写 reg 不等于 Windows 一定遵从）。
                    string vendor = parsed != null ? parsed.Value<string>("vendor") : null;
                    string renderer = parsed != null ? parsed.Value<string>("renderer") : null;
                    LogManager.Log("[GpuPref] WebView2 WebGL renderer: " + (renderer ?? "(null)")
                        + " | vendor: " + (vendor ?? "(null)"));
                }
                else if (type == "click" || json.Contains("\"click\""))
                {
                    string key = ExtractString(json, "\"key\":\"");
                    if (key != null)
                        HandleButtonClick(key, json);
                }
                else if (type == "ready" || json.Contains("\"ready\""))
                {
                    LogManager.Log("[WebOverlay] JS side ready → activating web channel");
                    _webReady = true;
                    _webFailed = false; // 热重载恢复时清除降级标记
                    _webReadinessDeadline?.Stop();
                    FlushDeferredPanelDelivery();
                    PushAudioPrefs();   // P0: 初始下发音频偏好（热重载后同样重发）
                    ApplyWebPerfMode("ready");

                    // 取消热重载超时 Timer
                    var oldTimeout = System.Threading.Interlocked.Exchange(ref _reloadTimeout, null);
                    if (oldTimeout != null) oldTimeout.Dispose();

                    // flush 早期缓冲：native HUD idle 下不把消息推给隐藏 Web HUD；仅 panel 模式回放
                    if (_panelMode)
                        FlushUiDataBuffer();

                    // 显示 overlay（仅在 panel 模式且 SetReady 已先调用时）
                    if (_shown && _panelMode)
                    {
                        SyncPosition();
                        ShowWindow(this.Handle, SW_SHOWNOACTIVATE);
                        SetWindowPos(this.Handle, HWND_TOP, 0, 0, 0, 0,
                            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
                        if (_cursorOverlay != null)
                            _cursorOverlay.SetReady();
                    }
                    else
                    {
                        if (!_shown && !_panelMode)
                            ApplyHiddenWarmupBounds("ready_hidden_native");
                        else
                            SyncPosition("ready_hidden");
                        if (_shown && _cursorOverlay != null)
                            _cursorOverlay.SetReady();
                    }

                    // 一次性推送光照等级静态数据
                    if (_panelMode)
                        PushLightLevels();

                    // 推送音乐目录到 WebView
                    if (_musicCatalog != null && _panelMode)
                        PostToWeb(_musicCatalog.GetFullCatalogJson());

                    // Web 通道恢复：唤醒 NativeHud toast/notch 渲染端，随后把隐藏的 Web HUD 冻结到 idle
                    ActivateFallback();
                    EnsureCursorTimer();
                    ScheduleNativeHudIdleSuspend("web_ready");
                }
            }
            catch (Exception ex)
            {
                LogManager.Log("[WebOverlay] WebMessage error: " + ex.Message);
            }
        }

        private void HandleViewportMetrics(JObject parsed)
        {
            if (parsed == null)
                return;
            string reason = parsed.Value<string>("reason") ?? "web_metrics";
            double innerWidth = ReadDouble(parsed, "innerWidth");
            double innerHeight = ReadDouble(parsed, "innerHeight");
            double clientWidth = ReadDouble(parsed, "clientWidth");
            double clientHeight = ReadDouble(parsed, "clientHeight");
            double devicePixelRatio = ReadDouble(parsed, "devicePixelRatio");
            double visualViewportWidth = ReadDouble(parsed, "visualViewportWidth");
            double visualViewportHeight = ReadDouble(parsed, "visualViewportHeight");

            _coordinateContext.UpdateWebMetrics(
                innerWidth,
                innerHeight,
                clientWidth,
                clientHeight,
                devicePixelRatio,
                visualViewportWidth,
                visualViewportHeight,
                reason);

            _missingMetricsWarned = false;
            if (_inputShield != null)
            {
                _inputShield.SetCoordinateContext(_coordinateContext);
                _inputShield.RequestPositionSync();
            }
            if (_cursorOverlay != null)
            {
                if (CursorDiagEnabled)
                    LogManager.Log("[Cursor] callsite=UpdateWebMetrics reason=" + (reason ?? "")
                        + " ctxFlashVpH=" + _coordinateContext.FlashViewportHeight
                        + " ctxPhysicalBoundsH=" + _coordinateContext.OverlayPhysicalBounds.Height
                        + " ctxViewportScale=" + _coordinateContext.ViewportScale.ToString("0.###", System.Globalization.CultureInfo.InvariantCulture));
                _cursorOverlay.SetScale(_coordinateContext.ViewportScale, _coordinateContext.WindowDpiX, _coordinateContext.WindowDpiY);
            }

            bool panelMetrics = IsPanelMetricsReason(reason);
            if (panelMetrics)
            {
                LogManager.Log("[Panel] viewport raw: reason=" + reason
                    + " inner=" + innerWidth.ToString("0.##", CultureInfo.InvariantCulture)
                    + "x" + innerHeight.ToString("0.##", CultureInfo.InvariantCulture)
                    + " client=" + clientWidth.ToString("0.##", CultureInfo.InvariantCulture)
                    + "x" + clientHeight.ToString("0.##", CultureInfo.InvariantCulture)
                    + " visual=" + visualViewportWidth.ToString("0.##", CultureInfo.InvariantCulture)
                    + "x" + visualViewportHeight.ToString("0.##", CultureInfo.InvariantCulture)
                    + " dpr=" + devicePixelRatio.ToString("0.###", CultureInfo.InvariantCulture)
                    + " web=" + (_webView != null ? _webView.Bounds.ToString() : "<null>")
                    + " zoom=" + (_webView != null ? _webView.ZoomFactor.ToString("0.###", CultureInfo.InvariantCulture) : "<null>")
                    + " " + DescribeWebViewController());
            }

            if (ShouldLogOverlayContext(false) || panelMetrics)
                DpiDiagnostics.LogOverlayContext("WebOverlay.viewportMetrics", _coordinateContext);
            if (ShouldRepairPanelViewport(reason))
                SchedulePanelViewportRepair(reason);
            ForceCursorSample("metrics:" + reason);
        }

        private bool ShouldRepairPanelViewport(string reason)
        {
            if (!_panelMode || _disposed || _webView == null)
                return false;
            Rectangle committedRect;
            int committedGeneration;
            if (!TryGetCommittedPanelGeometry(
                    out committedRect,
                    out committedGeneration))
                return false;
            if (_panelViewportRepairAttempts >= 3)
                return false;
            if (_coordinateContext.OverlayPhysicalBounds.Width < 800 ||
                _coordinateContext.OverlayPhysicalBounds.Height < 450)
                return false;
            if (_coordinateContext.WebCssWidth <= 0 || _coordinateContext.WebCssHeight <= 0)
                return false;
            if (_coordinateContext.WebCssWidth < 400 || _coordinateContext.WebCssHeight < 225)
                return true;
            if (IsPanelMetricsReason(reason) &&
                (_coordinateContext.CssToPhysicalX > 4.0 || _coordinateContext.CssToPhysicalY > 4.0))
                return true;
            return false;
        }

        private void SchedulePanelViewportRepair(string reason)
        {
            Rectangle committedRect;
            int committedGeneration;
            if (!TryGetCommittedPanelGeometry(
                    out committedRect,
                    out committedGeneration))
            {
                LogManager.Log("[Panel] viewport repair rejected: committed geometry unavailable");
                return;
            }
            PerfTrace.Counter("webOverlay.panelViewportRepair");
            _panelViewportRepairAttempts++;
            int attempt = _panelViewportRepairAttempts;
            try
            {
                BeginInvoke(new Action(delegate()
                {
                    if (_disposed || !_panelMode || _webView == null)
                        return;
                    Rectangle currentCommittedRect;
                    int currentCommittedGeneration;
                    if (!TryGetCommittedPanelGeometry(
                            out currentCommittedRect,
                            out currentCommittedGeneration)
                        || currentCommittedGeneration != committedGeneration
                        || !currentCommittedRect.Equals(committedRect))
                        return;
                    SyncWebViewViewportBounds(committedRect.Width, committedRect.Height,
                        1.0, "panel_viewport_repair:" + reason + ":" + attempt, true);
                    try
                    {
                        ExecScript("window.dispatchEvent(new Event('resize'));"
                            + "if(window.OverlayViewportMetrics&&window.OverlayViewportMetrics.report){"
                            + "window.OverlayViewportMetrics.report('panel_viewport_repair');}");
                    }
                    catch (Exception ex) { LogManager.Log("[Panel] viewport repair metrics request failed: " + ex.Message); }
                }));
            }
            catch (Exception ex)
            {
                LogManager.Log("[Panel] viewport repair schedule failed: " + ex.Message);
            }
        }

        /// <summary>配置浮窗复用与覆盖层完全相同的 WebView2 参数，确保同一 UDF 下共用浏览器进程与存储。</summary>
        internal CoreWebView2EnvironmentOptions CreateSharedWebView2EnvironmentOptions()
        {
            return CreateWebView2EnvironmentOptions();
        }

        private CoreWebView2EnvironmentOptions CreateWebView2EnvironmentOptions()
        {
            List<string> args = new List<string>();
            if (_webView2DisableGpu)
            {
                args.Add("--disable-gpu");
                args.Add("--disable-gpu-rasterization");
                args.Add("--disable-accelerated-2d-canvas");
            }
            if (!string.IsNullOrEmpty(_webView2AdditionalArgs))
                args.Add(_webView2AdditionalArgs);
            // /config 浮窗与 ragchat iframe 需要共用 localStorage。
            args.Add(FixedWebViewRuntime.StorageSharingBrowserArguments);

            string joined = string.Join(" ", args.ToArray());
            LogManager.Log("[WebOverlay] WebView2 perf options: lowEffects="
                + _lowEffectsMode
                + " noCssAnimations=" + _disableCssAnimations
                + " noVisualizers=" + _disableVisualizers
                + " frameRateLimit=" + _frameRateLimit
                + " disableGpu=" + _webView2DisableGpu
                + " args=" + joined);

            CoreWebView2EnvironmentOptions options = new CoreWebView2EnvironmentOptions();
            options.AdditionalBrowserArguments = joined;
            return options;
        }

        private static int NormalizeFrameRateLimit(int value)
        {
            if (value <= 0) return 0;
            if (value < 15) return 15;
            if (value > 240) return 240;
            return value;
        }

        public void SetCursorOverlay(INativeCursor cursorOverlay)
        {
            _cursorOverlay = cursorOverlay;
            if (_cursorOverlay != null)
            {
                _nativeCursorMissingLogged = false;
                if (CursorDiagEnabled)
                    LogManager.Log("[Cursor] callsite=SetCursorOverlay ctxFlashVpH=" + _coordinateContext.FlashViewportHeight
                        + " ctxViewportScale=" + _coordinateContext.ViewportScale.ToString("0.###", System.Globalization.CultureInfo.InvariantCulture));
                _cursorOverlay.SetScale(_coordinateContext.ViewportScale, _coordinateContext.WindowDpiX, _coordinateContext.WindowDpiY);
            }
            else
            {
                RestoreSystemCursorForMissingNativeOverlay();
            }
            if (_shown && _cursorOverlay != null)
                _cursorOverlay.SetReady();
        }

        private void HandleInteractiveRects(JObject parsed, string rawJson)
        {
            if (!_coordinateContext.HasWebMetrics && !_missingMetricsWarned)
            {
                _missingMetricsWarned = true;
                LogManager.Log("[DPI] interactiveRect arrived before viewportMetrics; using fallback physicalScale=" + _zoomFactor.ToString("0.###"));
            }

            List<Rectangle> rects = new List<Rectangle>();
            if (parsed != null)
            {
                JArray arr = parsed["r"] as JArray;
                if (arr != null)
                {
                    for (int i = 0; i + 3 < arr.Count; i += 4)
                    {
                        double rx = ToDouble(arr[i]);
                        double ry = ToDouble(arr[i + 1]);
                        double rw = ToDouble(arr[i + 2]);
                        double rh = ToDouble(arr[i + 3]);
                        Rectangle r = _coordinateContext.CssRectToPhysical(rx, ry, rw, rh);
                        if (r.Width > 0 && r.Height > 0)
                            rects.Add(r);
                    }
                }
                else
                {
                    ReadInteractiveRectsFallback(rawJson, rects);
                    if (rects.Count == 0)
                    {
                        if (!_interactiveRectShapeWarned)
                        {
                            _interactiveRectShapeWarned = true;
                            LogManager.Log("[DPI] interactiveRect JSON missing r array; preserving previous hitRects");
                        }
                        return;
                    }
                }
            }
            else
            {
                ReadInteractiveRectsFallback(rawJson, rects);
            }

            if (_inputShield != null)
                _inputShield.UpdateHitRects(rects);

            long now = Environment.TickCount;
            if (rects.Count > 0 && (now - _lastHitRectLogTick > 2000 || _lastHitRectLogTick == 0))
            {
                _lastHitRectLogTick = now;
                LogManager.Log("[DPI] interactiveRect sample count=" + rects.Count
                    + " first=" + rects[0] + " " + _coordinateContext.Describe());
            }
        }

        private void ReadInteractiveRectsFallback(string json, List<Rectangle> rects)
        {
            int arrStart = json.IndexOf('[');
            int arrEnd = json.IndexOf(']');
            if (arrStart < 0 || arrEnd <= arrStart)
                return;

            string nums = json.Substring(arrStart + 1, arrEnd - arrStart - 1);
            string[] parts = nums.Split(',');
            for (int pi = 0; pi + 3 < parts.Length; pi += 4)
            {
                double rx, ry, rw, rh;
                if (double.TryParse(parts[pi].Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out rx) &&
                    double.TryParse(parts[pi + 1].Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out ry) &&
                    double.TryParse(parts[pi + 2].Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out rw) &&
                    double.TryParse(parts[pi + 3].Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out rh))
                {
                    Rectangle r = _coordinateContext.CssRectToPhysical(rx, ry, rw, rh);
                    if (r.Width > 0 && r.Height > 0)
                        rects.Add(r);
                }
            }
        }

        private static double ReadDouble(JObject obj, string key)
        {
            JToken token = obj[key];
            if (token == null)
                return 0;
            return ToDouble(token);
        }

        private static double ToDouble(JToken token)
        {
            if (token == null)
                return 0;
            try { return token.Value<double>(); }
            catch { return 0; }
        }

        public static double CalculateCssPhysicalScale(double viewportPhysicalHeight)
        {
            if (double.IsNaN(viewportPhysicalHeight) || double.IsInfinity(viewportPhysicalHeight))
                return 1.0;
            return Math.Max(0.25, viewportPhysicalHeight / FlashDesignHeight);
        }

        public static double CalculateWebViewZoomFactor(double viewportPhysicalHeight, double dpiY)
        {
            double dpiScale = (dpiY > 0 && !double.IsNaN(dpiY) && !double.IsInfinity(dpiY))
                ? dpiY / 96.0
                : 1.0;
            if (dpiScale <= 0)
                dpiScale = 1.0;
            return Math.Max(0.25, CalculateCssPhysicalScale(viewportPhysicalHeight) / dpiScale);
        }

        private static bool IsDpiRelatedReason(string reason)
        {
            return !string.IsNullOrEmpty(reason)
                && reason.IndexOf("dpi", StringComparison.OrdinalIgnoreCase) >= 0;
        }

        private static bool IsPanelMetricsReason(string reason)
        {
            return !string.IsNullOrEmpty(reason)
                && reason.IndexOf("panel", StringComparison.OrdinalIgnoreCase) >= 0;
        }

        private bool ShouldLogOverlayContext(bool force)
        {
            double sx = _coordinateContext.CssToPhysicalX;
            double sy = _coordinateContext.CssToPhysicalY;
            bool changed = _lastOverlayContextLogTick == 0
                || force
                || _lastLoggedDpiX != _coordinateContext.WindowDpiX
                || _lastLoggedDpiY != _coordinateContext.WindowDpiY
                || _lastLoggedMonitor != _coordinateContext.MonitorHandle
                || Math.Abs(sx - _lastLoggedScaleX) > 0.05
                || Math.Abs(sy - _lastLoggedScaleY) > 0.05;

            if (!changed)
                return false;

            _lastOverlayContextLogTick = Environment.TickCount;
            _lastLoggedDpiX = _coordinateContext.WindowDpiX;
            _lastLoggedDpiY = _coordinateContext.WindowDpiY;
            _lastLoggedMonitor = _coordinateContext.MonitorHandle;
            _lastLoggedScaleX = sx;
            _lastLoggedScaleY = sy;
            return true;
        }

        /// <summary>向 JS 发送结构化消息。</summary>
        public void PostToWeb(string json)
        {
            TryPostToWeb(json);
        }

        /// <summary>
        /// Returns false when no live WebView2 document can accept the message.  A true result on
        /// a non-UI thread means the UI-thread post was queued; protocols that need end-to-end
        /// certainty must still require an explicit Web acknowledgement.
        /// </summary>
        public bool TryPostToWeb(string json)
        {
            if (_disposed || !_webReady || string.IsNullOrEmpty(json)) return false;
            if (this.IsHandleCreated && this.InvokeRequired)
            {
                try
                {
                    UiActivityCounters.IncWebOverlayBeginInvoke();
                    this.BeginInvoke(new Action(delegate { PostToWebCore(json); }));
                    return true;
                }
                catch { return false; }
            }
            return PostToWebCore(json);
        }

        internal Microsoft.Web.WebView2.Core.CoreWebView2 InternalCoreWebView2 => _disposed ? null : _webView?.CoreWebView2;

        private bool PostToWebCore(string json)
        {
            if (_panelHost?.UsesTransitionSettlement==true) {
                JObject message=null;
                try { message=JObject.Parse(json); } catch { }
                if(message?.Value<string>("panel")=="loot" && message.Value<string>("type")=="panel_resp")
                    return _panelHost.TryPostTransitionSettlement(json);
            }
            if (!_webReady || _disposed || _webView == null || _webView.CoreWebView2 == null) return false;
            var core = _webView.CoreWebView2;
            try { core.PostWebMessageAsJson(json); }
            catch { return false; }
            try { ObserveTerminalOpen(json, core); }
            catch (Exception error) { LogManager.Log("[WebOverlay] terminal focus setup failed: " + error.GetType().Name); }
            return true;
        }

        /// <summary>执行 JS 代码。</summary>
        public void ExecScript(string js)
        {
            if (!_webReady || _disposed) return;
            try
            {
                _webView.CoreWebView2.ExecuteScriptAsync(js);
            }
            catch { }
        }

        #endregion

        #region Cursor overlay

        public string HandleCursorControl(JObject msg)
        {
            JObject payload = msg["payload"] as JObject;
            string state = (payload != null ? payload.Value<string>("state") : null) ?? msg.Value<string>("state") ?? "normal";
            bool dragging = (payload != null ? payload.Value<bool?>("dragging") : null) ?? msg.Value<bool?>("dragging") ?? false;

            if (_disposed) return "{\"success\":false}";
            if (InvokeRequired)
            {
                try
                {
                    UiActivityCounters.IncWebOverlayBeginInvoke();
                    BeginInvoke(new Action(() => ApplyCursorControl(state, dragging)));
                }
                catch { return "{\"success\":false}"; }
                return "{\"success\":true}";
            }
            ApplyCursorControl(state, dragging);
            return "{\"success\":true}";
        }

        private void ApplyCursorControl(string state, bool dragging)
        {
            if (_disposed) return;

            bool wasDragging = _cursorDragging;
            _cursorState = NormalizeCursorState(state);
            _cursorDragging = dragging;
            bool draggingChanged = wasDragging != _cursorDragging;

            ApplyCursorVisualState();
            EnsureCursorTimer();
            if (draggingChanged || !_cursorLastVisible)
                SendCursorPosition(true);
        }

        private void HandleWebCursorFeedback(JObject parsed)
        {
            if (parsed == null)
                return;

            _webCursorState = NormalizeCursorState(parsed.Value<string>("state") ?? "normal");
            _webCursorActive = parsed.Value<bool?>("active") ?? (_webCursorState != "normal");
            ApplyCursorVisualState();
        }

        private void ApplyCursorVisualState()
        {
            if (_cursorOverlay == null)
                return;

            string visualState = _cursorState;
            bool visualDragging = _cursorDragging;
            if (!_cursorDragging && _webCursorActive)
            {
                visualState = _webCursorState;
                visualDragging = false;
            }

            _cursorOverlay.SetCursorState(visualState, visualDragging);
        }

        private bool CursorUsesDesktopCoordinates()
        {
            return _cursorOverlay != null && _cursorOverlay.UsesDesktopCoordinates;
        }

        private static string NormalizeCursorState(string state)
        {
            if (string.IsNullOrEmpty(state)) return "normal";
            switch (state)
            {
                case "click":
                case "hoverGrab":
                case "grab":
                case "attack":
                case "openDoor":
                    return state;
                default:
                    return "normal";
            }
        }

        private void EnsureCursorTimer()
        {
            if (_disposed) return;
            if (InvokeRequired)
            {
                try { BeginInvoke(new Action(EnsureCursorTimer)); } catch { }
                return;
            }
            if (_frozenForIdle) return; // idle 态不重新 start，避免 unsuspend WebView2
            EnsureCursorHook();
            if (_cursorTimer == null)
            {
                _cursorTimer = new System.Windows.Forms.Timer();
                _cursorTimer.Tick += delegate { FlushCursorHookDiagnostics(); SendCursorPosition(false); };
            }

            int interval = 16;
            if (_cursorTimer.Interval != interval)
                _cursorTimer.Interval = interval;
            if (!_cursorTimer.Enabled)
                _cursorTimer.Start();
        }

        /// <summary>
        /// Physical cursor and interaction observations share the existing mouse hook.
        /// Outside clicks and wheel may be handled by the current HUD target.
        /// </summary>
        internal void SetInteractionInputProbes(
            Action<int, int, int> buttonProbe,
            Func<int, int, int, bool> wheelProbe,
            Action<int, int> moveProbe = null)
        {
            _interactionMoveProbe = moveProbe;
            _interactionButtonProbe = buttonProbe;
            _interactionWheelProbe = wheelProbe;
        }

        // Sole physical ingress for the composited world. The world surface owns
        // hit testing, capture continuity and SessionInputAuthority pointer tickets.
        internal Func<int, int, int, uint, bool> WorldDragInputRouter;
        internal Func<int, Point, uint, uint, uint, string, ReturnPointerRoute> UserReturnPointerRouter;

        private void EnsureCursorHook()
        {
            if ((_owner as GuardianForm)?.ArenaWorkerMode == true) return;
            if (InvokeRequired) throw new InvalidOperationException("Cursor hook requires the UI message-loop thread.");
            if (_cursorHook != IntPtr.Zero || _disposed)
                return;

            // A low-level hook also delays desktop input while its owning thread
            // cannot pump. Install only after the startup composition returns.
            if (!_cursorHookPumpReady)
            {
                if (_cursorHookInstallPending) return;
                _cursorHookInstallPending = true;
                long queued = Stopwatch.GetTimestamp();
                try
                {
                    BeginInvoke(new Action(() =>
                    {
                        _cursorHookInstallPending = false;
                        if (_disposed) return;
                        _cursorHookPumpReady = true;
                        PerfTrace.Duration("cursor.hook_start_queue", queued);
                        EnsureCursorHook();
                    }));
                }
                catch
                {
                    _cursorHookInstallPending = false;
                    throw;
                }
                return;
            }

            _cursorHookProc = CursorHookCallback;
            _cursorHook = SetWindowsHookEx(WH_MOUSE_LL, _cursorHookProc, GetModuleHandle(null), 0);
            if (_cursorHook == IntPtr.Zero)
                LogManager.Log("[Cursor] WH_MOUSE_LL hook install failed: " + Marshal.GetLastWin32Error());
            else
            {
                LogManager.Log("[Cursor] WH_MOUSE_LL hook installed");
                PerfTrace.Mark("cursor.hook_installed", "owner=ui_message_pump");
            }
        }

        private void ReleaseCursorHook()
        {
            _cursorHookInstallPending = false;
            _cursorHookPumpReady = false;
            if (_cursorHook == IntPtr.Zero)
                return;

            try { UnhookWindowsHookEx(_cursorHook); }
            catch { }
            _cursorHook = IntPtr.Zero;
            _cursorHookProc = null;
            _cursorHookPostPending = false;
            _npcOutsideButtons = 0;
            PerfTrace.Mark("cursor.hook_released");
        }

        private void NoteCursorHookFailure(Exception error)
        {
            if (_cursorHookErrors < int.MaxValue) _cursorHookErrors++;
            _cursorHookLastError = error.GetType().Name;
        }

        private void FlushCursorHookDiagnostics()
        {
            long now = Environment.TickCount64;
            if (_cursorHookErrors == 0 || now - _cursorHookLastErrorFlush < 1000) return;
            int count = _cursorHookErrors;
            _cursorHookErrors = 0;
            _cursorHookLastErrorFlush = now;
            LogManager.Log("event=cursor_hook_callback_failed count=" + count + " error=" + _cursorHookLastError);
        }

        private IntPtr CursorHookCallback(int nCode, IntPtr wParam, IntPtr lParam)
        {
            string focusMouseId = null;
            int message = 0;
            long focusObservedAt = 0;
            using (InputLatencyProbe.Measure("hook_callback"))
            try
            {
                if (nCode == HC_ACTION && IsCursorHookMessage(message = wParam.ToInt32()))
                {
                    var info = Marshal.PtrToStructure<MSLLHOOKSTRUCT>(lParam);
                    var screen = new Point(info.pt.X, info.pt.Y);
                    InputLatencyProbe.ObserveHook(info.time, info.flags);
                    if (FocusTrace.Enabled && message is (WM_LBUTTONDOWN or WM_LBUTTONUP or WM_RBUTTONDOWN or WM_RBUTTONUP))
                    {
                        focusObservedAt = Stopwatch.GetTimestamp();
                        bool traceRoute = _owner.IsHandleCreated && FocusWindowSnapshot.ForegroundHandle() == _owner.Handle;
                        if (message is WM_LBUTTONDOWN or WM_LBUTTONUP)
                        {
                            bool modifierEdge = _modifierOverlay?.IsOpen == true && _owner.IsHandleCreated &&
                                WindowManager.IsSessionOwnedSource(FocusWindowSnapshot.WindowFromPoint(screen), _owner.Handle);
                            focusMouseId = FocusTrace.PhysicalEdge(message, screen, info.flags, info.time,
                                PanelSessionGeneration, modifierEdge, includeOutsideRoute: traceRoute);
                        }
                        else if (traceRoute) focusMouseId = "right.edge." + info.time + "." + message;
                        if (traceRoute)
                            FocusTrace.Record("mouse.route_context", new { mouseId=focusMouseId, message, hookTime=info.time,
                                flags=info.flags, windows=FocusWindowSnapshot.PointerRouting(screen, _owner.Handle) }, focusMouseId);
                    }

                    var returnRoute = UserReturnPointerRouter?.Invoke(message, screen, info.mouseData, info.flags, info.time, focusMouseId)
                        ?? ReturnPointerRoute.Normal;
                    if (returnRoute == ReturnPointerRoute.Consume)
                    {
                        if (focusMouseId != null)
                            FocusTrace.Record("mouse.route", new { mouseId=focusMouseId, message, route="user_return", swallowed=true }, focusMouseId);
                        return new IntPtr(1);
                    }
                    if (returnRoute == ReturnPointerRoute.Normal && message != 0x020E /* WM_MOUSEHWHEEL: existing pass-through */)
                    {
                        QueueHookCursorSample(screen.X, screen.Y,
                            message is WM_LBUTTONDOWN or WM_LBUTTONUP or WM_RBUTTONDOWN or WM_RBUTTONUP);
                        if (message == WM_LBUTTONUP) QueuePhysicalCursorRelease();
                        if (ConsumeNpcOutsideRelease(message, info.mouseData)
                            || RouteHookInteraction(message, screen, info.mouseData))
                        {
                            if (focusMouseId != null)
                                FocusTrace.Record("mouse.route", new { mouseId=focusMouseId, message, route="hud_interaction", swallowed=true }, focusMouseId);
                            return new IntPtr(1);
                        }

                        // Pass an unclaimed edge to the sole world ingress. A claimed
                        // HUD edge never enters the world router or the OS hook chain.
                        if (WorldDragInputRouter?.Invoke(screen.X, screen.Y, message, info.mouseData) == true)
                        {
                            if (focusMouseId != null)
                                FocusTrace.Record("mouse.route", new { mouseId=focusMouseId, message, route="world", swallowed=true }, focusMouseId);
                            return new IntPtr(1);
                        }
                    }
                }
            }
            catch (Exception error) { NoteCursorHookFailure(error); }

            long focusStarted = focusMouseId == null ? 0 : Stopwatch.GetTimestamp();
            IntPtr result;
            using (InputLatencyProbe.Measure("hook_chain"))
                result = CallNextHookEx(_cursorHook, nCode, wParam, lParam);
            if (focusMouseId != null)
            {
                FocusTrace.Record("mouse.route", new { mouseId=focusMouseId, message, route="next_hook", swallowed=false,
                    downstreamResult=result.ToInt64() }, focusMouseId);
                FocusTrace.HookChainResult(focusMouseId, message, result, focusStarted, focusObservedAt);
            }
            return result;
        }

        private bool RouteHookInteraction(int message, Point screen, uint data)
        {
            bool down = message is WM_LBUTTONDOWN or WM_RBUTTONDOWN or WM_MBUTTONDOWN or WM_XBUTTONDOWN;
            if (down && _inputShield?.TelemetryActive == true)
            {
                try { _inputShield.ObserveTelemetryButtonDown(screen.X, screen.Y, message); }
                catch (Exception ex) { NoteCursorHookFailure(ex); }
            }
            bool observeInteraction = !PointerAuthorityBound || (!_panelMode && _anchor.Visible);
            if (!observeInteraction) return false;
            try
            {
                // The tooltip widget samples hover coordinates only while relevant.
                if (message == WM_MOUSEMOVE) _interactionMoveProbe?.Invoke(screen.X, screen.Y);
                else if (down && _interactionButtonProbe is { } press)
                    return RouteInteractionPress(screen, message, data, press);
                else if (message == WM_MOUSEWHEEL)
                    return RouteInteractionWheel(screen, unchecked((short)(data >> 16)), _interactionWheelProbe);
            }
            catch (Exception ex) { NoteCursorHookFailure(ex); }
            return false;
        }

        private static bool IsCursorHookMessage(int message)
        {
            return message == WM_MOUSEMOVE
                || message == WM_LBUTTONDOWN
                || message == WM_LBUTTONUP
                || message == WM_RBUTTONDOWN
                || message == WM_RBUTTONUP
                || message == WM_MBUTTONDOWN
                || message == WM_MBUTTONUP
                || message == WM_MOUSEWHEEL
                || message == 0x020E // WM_MOUSEHWHEEL: only the return fence may claim it.
                || message == WM_XBUTTONDOWN
                || message == WM_XBUTTONUP;
        }

        private void QueueHookCursorSample(int screenX, int screenY, bool buttonEdge)
        {
            if (_disposed || !_shown || !_webReady)
                return;

            if (!buttonEdge && screenX == _cursorHookLastX && screenY == _cursorHookLastY)
                return;

            bool desktopCursor = CursorUsesDesktopCoordinates();
            Rectangle bounds = _coordinateContext.OverlayPhysicalBounds;
            if (bounds.Width <= 0 || bounds.Height <= 0)
                bounds = this.Bounds;

            bool inside = bounds.Contains(screenX, screenY);
            if (!desktopCursor && !inside && !_cursorLastVisible)
                return;

            long now = Environment.TickCount;
            int minInterval = 8;
            if (!buttonEdge && (desktopCursor || inside) && now - _lastCursorHookPostTick >= 0 && now - _lastCursorHookPostTick < minInterval)
            {
                _cursorHookPendingX = screenX;
                _cursorHookPendingY = screenY;
                return;
            }

            _lastCursorHookPostTick = now;
            _cursorHookLastX = screenX;
            _cursorHookLastY = screenY;
            _cursorHookPendingX = screenX;
            _cursorHookPendingY = screenY;
            if (!_cursorHookPostPending)
            {
                try
                {
                    if (IsHandleCreated)
                    {
                        _cursorHookPostPending = true;
                        _cursorLatencyQueue = CF7Launcher.Diagnostic.InputLatencyProbe.Measure("cursor_queue");
                        UiActivityCounters.IncWebOverlayBeginInvoke();
                        BeginInvoke(new Action(FlushHookCursorSample));
                    }
                }
                catch { _cursorHookPostPending = false; }
            }
        }

        private void FlushHookCursorSample()
        {
            _cursorLatencyQueue.Dispose();
            _cursorLatencyQueue = default;
            _cursorHookPostPending = false;
            if (_disposed)
                return;

            Point screen = new Point(_cursorHookPendingX, _cursorHookPendingY);
            if (CursorUsesDesktopCoordinates())
            {
                UpdateCursorFromScreenPoint(screen, "hook");
                return;
            }

            Rectangle bounds = _coordinateContext.OverlayPhysicalBounds;
            if (bounds.Width <= 0 || bounds.Height <= 0)
                bounds = this.Bounds;

            if (!bounds.Contains(screen))
            {
                PostCursorVisibility(false);
                return;
            }

            UpdateCursorFromScreenPoint(screen, "hook");
        }

        private void QueuePhysicalCursorRelease()
        {
            if (!_cursorDragging && _cursorState != "grab")
                return;

            try
            {
                if (IsHandleCreated)
                    BeginInvoke(new Action(HandlePhysicalCursorRelease));
            }
            catch { }
        }

        private void HandlePhysicalCursorRelease()
        {
            if (_disposed)
                return;

            _cursorDragging = false;
            if (_cursorState == "grab")
                _cursorState = "hoverGrab";

            ApplyCursorVisualState();
            EnsureCursorTimer();
        }

        private void StopCursorTimer()
        {
            if (_cursorTimer != null)
                _cursorTimer.Stop();
            if (_cursorLastVisible)
                PostCursorVisibility(false);
        }

        private void SendCursorPosition(bool force)
        {
            if (_disposed || !_shown || !_webReady || !_owner.Visible || _owner.WindowState == FormWindowState.Minimized)
            {
                PostCursorVisibility(false);
                return;
            }

            Point screen = Control.MousePosition;
            if (CursorUsesDesktopCoordinates())
            {
                SendDesktopCursorPosition(screen, "send", force);
                return;
            }

            Rectangle bounds = _coordinateContext.OverlayPhysicalBounds;
            if (bounds.Width <= 0 || bounds.Height <= 0)
                bounds = this.Bounds;

            bool visible = bounds.Contains(screen);
            if (!visible)
            {
                LogCursorSample("outside", screen, bounds, new Point(Int32.MinValue, Int32.MinValue),
                    new Point(Int32.MinValue, Int32.MinValue), false, force);
                PostCursorVisibility(false);
                if (_cursorTimer != null && _cursorTimer.Interval != 150)
                    _cursorTimer.Interval = 150;
                return;
            }

            int px = screen.X - bounds.Left;
            int py = screen.Y - bounds.Top;
            Point css = _coordinateContext.PhysicalPointToCss(px, py);

            if (!force && _cursorLastVisible && _cursorOverlay != null &&
                screen.X == _cursorLastScreenX && screen.Y == _cursorLastScreenY)
                return;
            if (!force && _cursorLastVisible && _cursorOverlay == null &&
                css.X == _cursorLastX && css.Y == _cursorLastY)
                return;

            bool wasVisible = _cursorLastVisible;
            _cursorLastVisible = true;
            HideSystemCursor();
            _cursorLastX = css.X;
            _cursorLastY = css.Y;
            _cursorLastScreenX = screen.X;
            _cursorLastScreenY = screen.Y;

            if (_cursorOverlay != null)
            {
                if (!wasVisible)
                    _cursorOverlay.SetCursorVisible(true);
                _cursorOverlay.UpdateCursorPosition(screen);
            }
            else
            {
                RestoreSystemCursorForMissingNativeOverlay();
            }
            LogCursorSample("send", screen, bounds, new Point(px, py), css, true, force);
            EnsureCursorTimer();
        }

        private void UpdateCursorFromOverlayPoint(int px, int py)
        {
            UpdateCursorFromOverlayPoint(px, py, "input");
        }

        private void UpdateCursorFromOverlayPoint(int px, int py, string kind)
        {
            if (_disposed || !_shown || !_webReady || px < 0 || py < 0)
                return;

            Rectangle bounds = _coordinateContext.OverlayPhysicalBounds;
            if (bounds.Width <= 0 || bounds.Height <= 0)
                bounds = this.Bounds;
            if (px > bounds.Width || py > bounds.Height)
                return;

            Point screen = new Point(bounds.Left + px, bounds.Top + py);
            if (CursorUsesDesktopCoordinates())
            {
                SendDesktopCursorPosition(screen, kind, false);
                return;
            }

            Point css = _coordinateContext.PhysicalPointToCss(px, py);

            bool wasVisible = _cursorLastVisible;
            _cursorLastVisible = true;
            HideSystemCursor();
            _cursorLastX = css.X;
            _cursorLastY = css.Y;
            _cursorLastScreenX = screen.X;
            _cursorLastScreenY = screen.Y;

            if (_cursorOverlay != null)
            {
                if (!wasVisible)
                    _cursorOverlay.SetCursorVisible(true);
                _cursorOverlay.UpdateCursorPosition(screen);
            }
            else
            {
                RestoreSystemCursorForMissingNativeOverlay();
            }
            LogCursorSample(kind, screen, bounds, new Point(px, py), css, true, false);
            EnsureCursorTimer();
        }

        public void UpdateCursorFromScreenPoint(Point screen)
        {
            UpdateCursorFromScreenPoint(screen, "screen");
        }

        private void UpdateCursorFromScreenPoint(Point screen, string kind)
        {
            if (_disposed || !_shown || !_webReady)
                return;

            if (CursorUsesDesktopCoordinates())
            {
                SendDesktopCursorPosition(screen, kind, true);
                return;
            }

            Rectangle bounds = _coordinateContext.OverlayPhysicalBounds;
            if (bounds.Width <= 0 || bounds.Height <= 0)
                bounds = this.Bounds;
            if (!bounds.Contains(screen))
                return;

            UpdateCursorFromOverlayPoint(screen.X - bounds.Left, screen.Y - bounds.Top, kind);
        }

        private void SendDesktopCursorPosition(Point screen, string kind, bool force)
        {
            if (_cursorOverlay == null)
            {
                RestoreSystemCursorForMissingNativeOverlay();
                return;
            }

            // Desktop cursor 不再受 anchor bounds 裁剪，但仍必须随主窗口生命周期。
            // WH_MOUSE_LL 是全局 hook，alt-tab 到资源管理器/记事本后仍在跑，不挡住会让 topmost
            // 自定义光标在桌面跟着玩家鼠标到处跑。
            // 三道守卫：
            //   - _owner null / !Visible / Minimized：常规生命周期门
            //   - foreground 既非 launcher 进程，也不在 owner 子窗口树内 = 用户切走了 → cursor 退场
            //     （嵌入 Flash HWND 曾成为 foreground 时，owner 子窗口树才是更准确的会话边界）
            if (_owner == null || !_owner.Visible
                || _owner.WindowState == FormWindowState.Minimized)
            {
                if (_cursorLastVisible)
                    PostCursorVisibility(false);
                return;
            }

            IntPtr ownerHwnd = _owner.IsHandleCreated ? _owner.Handle : IntPtr.Zero;
            if (!IsDesktopCursorSessionForeground(ownerHwnd))
            {
                if (_cursorLastVisible)
                    PostCursorVisibility(false);
                return;
            }

            if (!force && _cursorLastVisible
                && screen.X == _cursorLastScreenX && screen.Y == _cursorLastScreenY)
                return;

            bool wasVisible = _cursorLastVisible;
            _cursorLastVisible = true;
            _cursorLastX = Int32.MinValue;
            _cursorLastY = Int32.MinValue;
            _cursorLastScreenX = screen.X;
            _cursorLastScreenY = screen.Y;

            if (!wasVisible)
                _cursorOverlay.SetCursorVisible(true);
            _cursorOverlay.UpdateCursorPosition(screen);

            Rectangle bounds = _coordinateContext.OverlayPhysicalBounds;
            if (bounds.Width <= 0 || bounds.Height <= 0)
                bounds = this.Bounds;
            LogCursorSample(kind, screen, bounds,
                new Point(Int32.MinValue, Int32.MinValue),
                new Point(Int32.MinValue, Int32.MinValue), true, force);
            EnsureCursorTimer();
        }

        private void PostCursorVisibility(bool visible)
        {
            bool desktopCursor = CursorUsesDesktopCoordinates();
            if (_cursorLastVisible == visible && !(desktopCursor && !visible)) return;
            _cursorLastVisible = visible;
            _cursorLastX = Int32.MinValue;
            _cursorLastY = Int32.MinValue;
            _cursorLastScreenX = Int32.MinValue;
            _cursorLastScreenY = Int32.MinValue;
            if (!desktopCursor)
            {
                if (visible) HideSystemCursor();
                else ShowSystemCursor();
            }
            if (_cursorOverlay != null)
            {
                _cursorOverlay.SetCursorVisible(visible);
            }
            else
            {
                RestoreSystemCursorForMissingNativeOverlay();
            }
            if (CursorDiagEnabled)
            {
                LogManager.Log("[Cursor] visible=" + visible
                    + " state=" + _cursorState
                    + " dragging=" + _cursorDragging
                    + " reason=" + _cursorDiagReason);
            }
        }

        private void ForceCursorSample(string reason)
        {
            _cursorDiagForce = true;
            _cursorDiagReason = reason ?? "force";
            _cursorLastX = Int32.MinValue;
            _cursorLastY = Int32.MinValue;
            _cursorLastScreenX = Int32.MinValue;
            _cursorLastScreenY = Int32.MinValue;
            if (_webReady && !_disposed)
                SendCursorPosition(true);
        }

        // Cursor 采样日志默认关闭，避免污染调试。需要时把 CursorDiagEnabled 临时改 true。
        private static readonly bool CursorDiagEnabled = false;

        private void LogCursorSample(string kind, Point screen, Rectangle bounds, Point local,
            Point css, bool visible, bool force)
        {
            if (!CursorDiagEnabled) { _cursorDiagForce = false; return; }

            long now = Environment.TickCount;
            bool shouldLog = _cursorDiagForce || force || now - _lastCursorDiagTick > 1000;
            if (!shouldLog) return;

            _lastCursorDiagTick = now;
            _cursorDiagForce = false;
            LogManager.Log("[Cursor] " + kind
                + " visible=" + visible
                + " state=" + _cursorState
                + " dragging=" + _cursorDragging
                + " force=" + force
                + " interval=" + (_cursorTimer != null ? _cursorTimer.Interval.ToString(CultureInfo.InvariantCulture) : "none")
                + " screen=" + screen.X + "," + screen.Y
                + " local=" + local.X + "," + local.Y
                + " css=" + css.X + "," + css.Y
                + " bounds=" + bounds
                + " scale=" + _coordinateContext.CssToPhysicalX.ToString("0.###", CultureInfo.InvariantCulture)
                + "x" + _coordinateContext.CssToPhysicalY.ToString("0.###", CultureInfo.InvariantCulture)
                + " webCss=" + _coordinateContext.WebCssWidth.ToString("0.##", CultureInfo.InvariantCulture)
                + "x" + _coordinateContext.WebCssHeight.ToString("0.##", CultureInfo.InvariantCulture)
                + " dpr=" + _coordinateContext.DevicePixelRatio.ToString("0.###", CultureInfo.InvariantCulture)
                + " reason=" + _cursorDiagReason);
        }

        private void HideSystemCursor()
        {
            if (_cursorOverlay == null)
            {
                RestoreSystemCursorForMissingNativeOverlay();
                return;
            }
            if (CursorUsesDesktopCoordinates())
            {
                ShowSystemCursor();
                return;
            }
            if (_systemCursorHidden) return;
            Cursor.Hide();
            _systemCursorHidden = true;
        }

        private void ShowSystemCursor()
        {
            if (!_systemCursorHidden) return;
            Cursor.Show();
            _systemCursorHidden = false;
        }

        private void RestoreSystemCursorForMissingNativeOverlay()
        {
            ShowSystemCursor();
            if (_nativeCursorMissingLogged)
                return;

            _nativeCursorMissingLogged = true;
            LogManager.Log("[Cursor] native overlay unavailable; web visual fallback is disabled; using system cursor");
        }

        #endregion

        private void HandleDebugMessage(string json)
        {
            string redacted;
            if (AuthorityLogFormatter.TryFormatNpcShopDebug(
                    json, out redacted))
            {
                LogManager.Log(redacted);
                return;
            }
            if (AuthorityLogFormatter.TryFormatEquipmentTuningDebug(
                    json, out redacted))
            {
                LogManager.Log(redacted);
                return;
            }
            try
            {
                JObject parsed = JObject.Parse(json);
                string scope = parsed.Value<string>("scope") ?? "";
                if (scope != "map_layout")
                    LogManager.Log("[WebDebug] " + json);
            }
            catch (Exception ex)
            {
                LogManager.Log("[WebDebug] parse failed: " + ex.Message);
            }
        }

        #region Notch 注入

        /// <summary>注入光照等级数据（24 元素数组）。</summary>
        public void SetLightLevels(int[] levels)
        {
            _lightLevels = levels;
        }

        /// <summary>将光照等级数组一次性推送给 JS。</summary>
        private void PushLightLevels()
        {
            if (_lightLevels == null || _lightLevels.Length < 24) return;
            System.Text.StringBuilder sb = new System.Text.StringBuilder(128);
            sb.Append("{\"type\":\"lightLevels\",\"levels\":[");
            for (int i = 0; i < 24; i++)
            {
                if (i > 0) sb.Append(',');
                sb.Append(_lightLevels[i]);
            }
            sb.Append("]}");
            PostToWeb(sb.ToString());
        }

        /// <summary>注入 XmlSocketServer 用于发送游戏命令（pause 等）。</summary>
        public void SetSocketServer(XmlSocketServer server)
        {
            _socketServer = server;
        }

        internal void SetMusicCatalog(CF7Launcher.Audio.MusicCatalog catalog)
        {
            _musicCatalog = catalog;
            catalog.CatalogChanged += delegate(string updateJson) {
                if (_webReady && _panelMode) PostToWeb(updateJson);
            };
        }

        /// <summary>注入用户偏好（P0：Host 是 sfxEnabled/ambientEnabled 的权威源）。</summary>
        public void SetUserPrefs(CF7Launcher.Config.UserPrefs prefs)
        {
            _userPrefs = prefs;
        }

        /// <summary>
        /// 把当前音频偏好推送给 overlay：{type:'audioPrefs', sfxEnabled, ambientEnabled}。
        /// 时机：_webReady 置真后（初始下发）与 config_set 成功落盘后的变更广播。
        /// 未注入 UserPrefs 时静默跳过；web 未就绪由 PostToWeb 自带门槛拦截。
        /// </summary>
        public void PushAudioPrefs()
        {
            var prefs = _userPrefs;
            if (prefs == null) return;
            PostToWeb("{\"type\":\"audioPrefs\",\"sfxEnabled\":"
                + (prefs.SfxEnabled ? "true" : "false")
                + ",\"ambientEnabled\":"
                + (prefs.AmbientEnabled ? "true" : "false") + "}");
        }

        /// <summary>设置当前 BGM 标题（由 UiData bgm: 推送）。</summary>
        public void SetBgmTitle(string title)
        {
            _bgmTitle = title ?? "";
        }

        /// <summary>
        /// JukeboxTitlebarWidget 暂停按钮入口：读取 coordinator 的已接受状态，
        /// 调 AudioEngine pause/resume 后返回其最新状态。
        ///
        /// 与 HandleJukeboxMessage 的 "pause"/"resume" 分支等价（两条入口共享同一权威源）。
        /// </summary>
        public bool ToggleBgmPause()
        {
            if (Audio.AudioEngine.SnapshotV2.BgmPaused)
            {
                try { Audio.AudioEngine.ma_bridge_bgm_resume(); }
                catch (Exception ex) { LogManager.Log("[Jukebox] ToggleBgmPause resume failed: " + ex.Message); }
            }
            else
            {
                try { Audio.AudioEngine.ma_bridge_bgm_pause(); }
                catch (Exception ex) { LogManager.Log("[Jukebox] ToggleBgmPause pause failed: " + ex.Message); }
            }
            return Audio.AudioEngine.SnapshotV2.BgmPaused;
        }

        private void OnBgmNaturalEnded(Audio.AudioCoordinatorSnapshotV2 completed)
        {
            // Called on the audio owner. Socket Send is thread-safe; do not queue
            // this through panel visibility, Web readiness or the UI message loop.
            string message;
            if (!_disposed && JukeboxPlaybackFeed.TryCreateTrackEndMessage(
                    completed, Audio.AudioEngine.SnapshotV2, out message))
                _socketServer?.Send(message + "\0");
        }

        #endregion

        #region UI 数据快车道 (U 前缀)

        /// <summary>
        /// 处理 U 前缀 payload，零解析转发到 JS。
        /// 格式：{type}|{field1}|{field2}|...
        /// JS 端 UiData.dispatch(type, fields[]) 负责分发。
        /// </summary>
        public void HandleUiData(string payload)
        {
            HandleUiData(new CF7Launcher.Guardian.Hud.UiDataPacket(payload));
        }

        /// <summary>
        /// P1 perf：tee 路径已解析的 packet 入口；webOverlay / notchOverlay / nativeHud 三方共享同一份 Pairs。
        /// 与 string 入口语义等价（snapshot 更新 + ExecScript / buffer），仅省一次 Split('|')。
        /// </summary>
        public void HandleUiData(CF7Launcher.Guardian.Hud.UiDataPacket pkt)
        {
            if (pkt == null) return;
            if (this.InvokeRequired)
            {
                UiActivityCounters.IncWebOverlayBeginInvoke();
                this.BeginInvoke(new Action<CF7Launcher.Guardian.Hud.UiDataPacket>(HandleUiData), pkt);
                return;
            }
            if (_disposed) return;

            // 维护最新值快照：payload 是 "key:val|key:val|..." 合批 KV 格式
            string[] pairs = pkt.Pairs;
            for (int i = 0; i < pairs.Length; i++)
            {
                if (pairs[i] == null) continue;
                int colon = pairs[i].IndexOf(':');
                if (colon > 0)
                    _uiDataSnapshot[pairs[i].Substring(0, colon)] = pairs[i];
                // 无冒号的段（旧格式）不进快照，由 buffer 兜底
            }

            bool nativeHudIdle = !_panelMode;
            if (_webFailed || !_webReady || _frozenForIdle || nativeHudIdle)
            {
                // WebView2 未就绪/降级/native idle SW_HIDE+suspend：仅维护快照，不 ExecScript
                if (_uiDataEarlyBuffer.Count < 200)
                    _uiDataEarlyBuffer.Add(pkt.Raw);
                return;
            }
            string escaped = pkt.Raw.Replace("\\", "\\\\").Replace("'", "\\'");
            ExecScript("typeof UiData!=='undefined'&&UiData.dispatch('" + escaped + "')");
        }

        private void FlushUiDataBuffer()
        {
            // 1) 先回放快照：将所有已知 KV 最新值合并成一条 payload 推送
            //    快照格式: key → "key:val"，拼接为 "s:1|k:1303750|p:0|..."
            if (_uiDataSnapshot.Count > 0)
            {
                var sb = new System.Text.StringBuilder();
                foreach (var kv in _uiDataSnapshot)
                {
                    if (sb.Length > 0) sb.Append('|');
                    sb.Append(kv.Value); // kv.Value 已是 "key:val" 格式
                }
                string snapshotPayload = sb.ToString().Replace("\\", "\\\\").Replace("'", "\\'");
                ExecScript("typeof UiData!=='undefined'&&UiData.dispatch('" + snapshotPayload + "')");
            }

            // 2) 再回放 buffer 中快照未覆盖的条目
            //    buffer 中的合批 payload 拆分后逐 key 检查，只推送快照未含的 key
            foreach (string p in _uiDataEarlyBuffer)
            {
                string[] pairs = p.Split('|');
                var remaining = new System.Text.StringBuilder();
                for (int i = 0; i < pairs.Length; i++)
                {
                    int colon = pairs[i].IndexOf(':');
                    string key = colon > 0 ? pairs[i].Substring(0, colon) : null;
                    if (key != null && _uiDataSnapshot.ContainsKey(key)) continue; // 快照已有最新值
                    if (remaining.Length > 0) remaining.Append('|');
                    remaining.Append(pairs[i]);
                }
                if (remaining.Length > 0)
                    HandleUiData(remaining.ToString());
            }
            _uiDataEarlyBuffer.Clear();
        }

        #endregion

        #region INotchSink

        public void AddNotice(string category, string text, Color accentColor)
        {
            if (this.InvokeRequired)
            {
                this.BeginInvoke(new Action<string, string, Color>(AddNotice),
                    category, text, accentColor);
                return;
            }
            // 常驻 HUD 已由 NativeHud 接管：始终转发（NotchWidget 渲染，web 端无 #notch DOM）
            if (_notchFallback != null) _notchFallback.AddNotice(category, text, accentColor);
        }

        public void SetStatusItem(string id, string label, string subLabel, Color accentColor)
        {
            if (this.InvokeRequired)
            {
                this.BeginInvoke(new Action<string, string, string, Color>(SetStatusItem),
                    id, label, subLabel, accentColor);
                return;
            }
            if (_notchFallback != null) _notchFallback.SetStatusItem(id, label, subLabel, accentColor);
        }

        public void ClearStatusItem(string id)
        {
            if (this.InvokeRequired)
            {
                this.BeginInvoke(new Action<string>(ClearStatusItem), id);
                return;
            }
            if (_notchFallback != null) _notchFallback.ClearStatusItem(id);
        }

        #endregion

        #region IToastSink

        public void AddMessage(string text)
        {
            if (this.InvokeRequired)
            {
                this.BeginInvoke(new Action<string>(AddMessage), text);
                return;
            }
            // toast 渲染固定走 NativeHud ToastWidget（BL fallback 消息行；面板回执见 AddPanelToast）
            if (_toastFallback != null) _toastFallback.AddMessage(text);
        }

        /// <summary>
        /// 面板 Toast.add 操作回执：转为刘海临时行（ADR D6）。同一类目 upsert，
        /// 连续回执只替换同一行，不再在 fallback 消息行堆叠。刘海不可用时回退旧 toast。
        /// </summary>
        internal void AddPanelToast(string html)
        {
            if (string.IsNullOrEmpty(html)) return;
            if (this.InvokeRequired)
            {
                this.BeginInvoke(new Action<string>(AddPanelToast), html);
                return;
            }
            if (_notchFallback == null) { AddMessage(html); return; }
            string plain;
            Color accent;
            DescribePanelToast(html, out plain, out accent);
            if (string.IsNullOrEmpty(plain)) return;
            _notchFallback.AddNotice(PanelToastNoticeCategory, plain, accent);
        }

        internal const string PanelToastNoticeCategory = NotchWidget.PanelToastNoticeCategory;

        internal static void DescribePanelToast(string html, out string plain, out Color accent)
        {
            var segments = FlashHtmlParser.Parse(html, " ");
            plain = (FlashHtmlParser.ToPlainText(segments) ?? "").Trim();
            accent = Color.FromArgb(255, 244, 248, 248);
            for (int i = 0; i < segments.Count; i++)
            {
                Color c = segments[i].Color;
                if (!string.IsNullOrEmpty(segments[i].Text) && !(c.R == 255 && c.G == 255 && c.B == 255))
                {
                    accent = Color.FromArgb(255, c.R, c.G, c.B);
                    break;
                }
            }
        }

        #endregion

        #region 生命周期

        /// <summary>
        /// 激活 overlay 显示。在 Flash 窗口嵌入完成后调用。
        /// </summary>
        public void SetReady()
        {
            if (_disposed) return;
            _shown = true;
            // 常驻 HUD 已由 NativeHud 承载：唤醒渲染端并把隐藏 Web HUD 冻结到 idle。
            PerfTrace.Mark("webOverlay.set_ready_native");
            ActivateFallback();
            if (_cursorOverlay != null)
                _cursorOverlay.SetReady();
            if (_webReady)
            {
                EnsureCursorTimer();
                ScheduleNativeHudIdleSuspend("set_ready");
            }
        }

        /// <summary>
        /// 探针：toggle 合成成本快路径。
        /// ON: WebView2 背景切 opaque（消除逐像素 alpha blend）+ 隐藏 Flash hwnd（底层不出图）
        /// OFF: 恢复 transparent + 显示 Flash。
        /// 对比 toggle 前后任务管理器 iGPU 占用，验证"panel 态切 opaque"是否值得推进。
        /// </summary>
        public void ToggleCompositionProbe(IntPtr flashHwnd)
        {
            if (InvokeRequired)
            {
                try { BeginInvoke(new Action<IntPtr>(ToggleCompositionProbe), flashHwnd); }
                catch { }
                return;
            }

            if (_disposed || _webView == null) return;

            long tick = Environment.TickCount;
            bool nextActive = !_compositionProbeActive;

            try
            {
                if (nextActive)
                {
                    _probeOriginalWebBackColor = _webView.DefaultBackgroundColor;
                    _webView.DefaultBackgroundColor = Color.Black;
                    if (flashHwnd != IntPtr.Zero)
                        ShowWindow(flashHwnd, SW_HIDE);
                    LogManager.Log("[GpuProbe] ON  tick=" + tick
                        + " flashHwnd=" + flashHwnd.ToInt64().ToString("X")
                        + " (WebView2 opaque + Flash hidden)");
                }
                else
                {
                    _webView.DefaultBackgroundColor = _probeOriginalWebBackColor;
                    if (flashHwnd != IntPtr.Zero)
                        ShowWindow(flashHwnd, SW_SHOWNA);
                    LogManager.Log("[GpuProbe] OFF tick=" + tick
                        + " flashHwnd=" + flashHwnd.ToInt64().ToString("X")
                        + " (restored transparent + Flash visible)");
                }
                _compositionProbeActive = nextActive;
            }
            catch (Exception ex)
            {
                LogManager.Log("[GpuProbe] toggle threw: " + ex.Message);
            }
        }

        protected override void Dispose(bool disposing)
        {
            if (_disposed) return;
            _disposed = true;

            if (disposing)
            {
                long totalStart = Stopwatch.GetTimestamp();
                bool totalClean = true;
                string totalErrorType = null;
                try
                {
                    Interlocked.Exchange(ref _webOverlayHwndForProbe, 0);
                    _freezeProbeHwndRegistration?.Dispose();
                    _freezeProbeHwndRegistration = null;

                    RetireActiveEndpointInput("web_overlay_disposed");
                    _webReadinessDeadline?.Dispose();
                    _webReadinessDeadline = null;
                    EndMotion("shutdown");
                    _stageFilm?.Watch.Dispose();
                    _jukeboxPlayback.Dispose();
                    Audio.AudioEngine.BgmNaturalEnded -= OnBgmNaturalEnded;
                    _bookshelfOriginalContent?.Dispose();
                    _hitNumberPreviewSandbox?.Dispose();
                    _hitNumberPreviewSandbox = null;
                    if (_materialShopNavigationCoordinator != null)
                    {
                        _materialShopNavigationCoordinator
                            .CancelAll("web_overlay_dispose");
                    }
                    if (_commandRouter != null)
                    {
                        _commandRouter
                            .CancelAllPanelNavigationIntents(
                                "web_overlay_dispose");
                    }
                    if (_panelHost != null)
                    {
                        _panelHost.PanelChanged -=
                            OnAuthoritativePanelChanged;
                        _panelHost.PanelOpenRejected -= OnUnpostedPanelOpenRejected;
                    }
                    ShowSystemCursor();
                    if (_cursorTimer != null)
                    {
                        _cursorTimer.Stop();
                        _cursorTimer.Dispose();
                        _cursorTimer = null;
                    }
                    if (_cursorOverlay != null)
                    {
                        _cursorOverlay.Dispose();
                        _cursorOverlay = null;
                    }
                    ReleaseCursorHook();
                    if (_positionSettleTimer != null)
                    {
                        _positionSettleTimer.Stop();
                        _positionSettleTimer.Dispose();
                        _positionSettleTimer = null;
                    }
                    if (_positionLongSettleTimer != null)
                    {
                        _positionLongSettleTimer.Stop();
                        _positionLongSettleTimer.Dispose();
                        _positionLongSettleTimer = null;
                    }
                    if (_webWatcher != null)
                    {
                        _webWatcher.EnableRaisingEvents = false;
                        _webWatcher.Dispose();
                        _webWatcher = null;
                    }
                    if (_reloadDebounce != null)
                    {
                        _reloadDebounce.Dispose();
                        _reloadDebounce = null;
                    }
                    if (_reloadTimeout != null)
                    {
                        _reloadTimeout.Dispose();
                        _reloadTimeout = null;
                    }
                    if (_webView != null)
                    {
                        long wvStart = Stopwatch.GetTimestamp();
                        int wvTid = Environment.CurrentManagedThreadId;
                        // A009: Isolate pre-dispose begin marker so diagnostic failure cannot skip _webView.Dispose().
                        EmitWebOverlayTeardownSpanSafe("begin", wvStart, wvTid, durationMs: null, clean: true, errorType: null, detail: "webview_dispose");
                        try { PerfTrace.Mark("webOverlay.webview_dispose_begin"); } catch { }

                        bool wvClean = true;
                        string wvErrorType = null;
                        try
                        {
                            _webView.Dispose();
                            _webView = null;
                        }
                        catch (Exception ex)
                        {
                            wvClean = false;
                            wvErrorType = ex.GetType().Name;
                            throw;
                        }
                        finally
                        {
                            long wvEnd = Stopwatch.GetTimestamp();
                            double wvDurationMs = Math.Round((wvEnd - wvStart) * 1000.0 / Stopwatch.Frequency, 3);
                            EmitWebOverlayTeardownSpanSafe("webview_dispose", wvEnd, wvTid, wvDurationMs, wvClean, wvErrorType, detail: null);
                            try { PerfTrace.Duration("webOverlay.webview_dispose", wvStart); } catch { }
                        }
                    }
                }
                catch (Exception ex)
                {
                    totalClean = false;
                    totalErrorType = ex.GetType().Name;
                    throw;
                }
                finally
                {
                    long totalEnd = Stopwatch.GetTimestamp();
                    double totalDurationMs = Math.Round((totalEnd - totalStart) * 1000.0 / Stopwatch.Frequency, 3);
                    int totalTid = Environment.CurrentManagedThreadId;
                    EmitWebOverlayTeardownSpanSafe("total", totalEnd, totalTid, totalDurationMs, totalClean, totalErrorType, detail: null);
                }
            }

            base.Dispose(disposing);
            LogManager.Log("[WebOverlay] Disposed");
        }

        private static void EmitWebOverlayTeardownSpanSafe(
            string phase,
            long qpcTicks,
            int tid,
            double? durationMs,
            bool clean,
            string errorType,
            string detail)
        {
            // A009: Best-effort non-throwing emission so diagnostic failures never replace original teardown exceptions.
            try
            {
                LogManager.EnqueuePerfEvent(
                    "teardown_span",
                    1,
                    qpcTicks,
                    tid,
                    () => new JObject
                    {
                        ["component"] = "web_overlay",
                        ["phase"] = phase,
                        ["durationMs"] = durationMs.HasValue ? (JToken)durationMs.Value : JValue.CreateNull(),
                        ["clean"] = clean,
                        ["errorType"] = errorType != null ? (JToken)errorType : JValue.CreateNull(),
                        ["detail"] = detail != null ? (JToken)detail : JValue.CreateNull()
                    },
                    highPriority: true);
            }
            catch
            {
                // Swallow diagnostic emission exceptions.
            }
        }

        #endregion

        #region 面板系统

        private void OnAuthoritativePanelChanged(
            string panelName,
            string panelInstanceId)
        {
            ObserveStageFilmPanel(panelName, panelInstanceId);
            _jukeboxPlayback.SetPanel(panelName, panelInstanceId);
            if (!string.IsNullOrEmpty(panelName) && _modifierOverlay != null)
                _modifierOverlay.OnCompetingPanelOpened();
            string nextObservationInstance = string.Equals(
                panelName, "blackmarket", StringComparison.Ordinal)
                    ? panelInstanceId
                    : null;
            if (!string.Equals(
                    _blackMarketObservationPanelInstanceId,
                    nextObservationInstance,
                    StringComparison.Ordinal))
            {
                _blackMarketObservationPanelInstanceId =
                    nextObservationInstance;
                _blackMarketObservationIdentity = null;
                _blackMarketObservationRecordCount = 0;
                _blackMarketObservationLastSequence = 0;
                if (_blackMarketTask != null)
                    _blackMarketTask.RetireObservation();
            }
            MaterialShopNavigationCoordinator materialCoordinator =
                _materialShopNavigationCoordinator;
            if (materialCoordinator != null)
                materialCoordinator.OnPanelChanged(
                    panelName,
                    panelInstanceId);
            string retiredPanel;
            string retiredInstance;
            if (_panelRequestOwnerLifecycle.Advance(
                    panelName,
                    panelInstanceId,
                    out retiredPanel,
                    out retiredInstance))
            {
                RetirePanelRequestOwner(retiredPanel,
                    panelName == "npcshop" ? panelInstanceId : null);
            }
            BindMaterialShopNavigationOwners(
                panelName,
                panelInstanceId);
            BindTeamPanelOwners(panelName, panelInstanceId);
        }

        private void BindTeamPanelOwners(string panelName, string panelInstanceId)
        {
            bool hasOwner = panelName == "team"
                && !string.IsNullOrEmpty(panelInstanceId);
            if (_petTask != null && hasOwner)
                _petTask.BindPanelInstance(panelInstanceId);
            else if (_petTask != null)
                _petTask.ClearPanelInstance();
            if (_mercTask != null && hasOwner)
                _mercTask.BindPanelInstance(panelInstanceId);
            else if (_mercTask != null)
                _mercTask.ClearPanelInstance();
        }

        private void RetirePanelRequestOwner(string panelName, string incomingNpcShopInstanceId = null)
        {
            if (!IsInventoryOwnerPanel(panelName)) return;
            if (_inventoryTask != null) _inventoryTask.ClearPending();
            if (panelName == "kshop" && _shopTask != null)
                _shopTask.ClearPending();
            else if (panelName == "npcshop" && _npcShopTask != null)
                _npcShopTask.ClearPending(incomingNpcShopInstanceId);
            else if (panelName == "crafting" && _craftingTask != null)
                _craftingTask.ClearPending();
        }

        private void SealPanelRequestOwner(
            string panelName,
            string panelInstanceId)
        {
            if (!IsInventoryOwnerPanel(panelName)
                || string.IsNullOrEmpty(panelInstanceId)) return;
            _panelRequestOwnerLifecycle.SealExact(
                panelName,
                panelInstanceId);
            RetirePanelRequestOwner(panelName);
        }

        private void BindMaterialShopNavigationOwners(
            string panelName,
            string panelInstanceId)
        {
            if (_inventoryTask != null)
                _inventoryTask.BindMaterialShopNavigationOwner(
                    panelName,
                    panelInstanceId);
            if (_craftingTask != null)
                _craftingTask.BindMaterialShopNavigationOwner(
                    panelName,
                    panelInstanceId);
            if (_npcShopTask != null)
                _npcShopTask.BindMaterialShopNavigationOwner(
                    panelName,
                    panelInstanceId);
            if (_shopTask != null)
                _shopTask.BindMaterialShopNavigationOwner(
                    panelName,
                    panelInstanceId);
        }

        private void BindCurrentMaterialShopNavigationOwners()
        {
            string panelName = _panelHost != null
                ? _panelHost.ActivePanelName
                : null;
            string panelInstanceId = _panelHost != null
                ? _panelHost.ActivePanelInstanceId
                : null;
            BindMaterialShopNavigationOwners(
                panelName,
                panelInstanceId);
        }

        private void RetireAllInventoryOwnerRequests()
        {
            if (_inventoryTask != null) _inventoryTask.ClearPending();
            if (_equipmentTuningTask != null)
                _equipmentTuningTask.ClearPending();
            if (_shopTask != null) _shopTask.ClearPending();
            if (_npcShopTask != null) _npcShopTask.ClearPending();
            if (_craftingTask != null) _craftingTask.ClearPending();
        }

        public void SetShopTask(ShopTask task)
        {
            _shopTask = task;
            task.SetPostToWeb(PostToWeb);
            task.SetInvoker(delegate(Action a) { try { this.BeginInvoke(a); } catch {} });
            BindCurrentMaterialShopNavigationOwners();
        }

        public void SetInventoryTask(InventoryTask task)
        {
            _inventoryTask = task;
            task.SetPostToWeb(PostToWeb);
            task.SetInvoker(delegate(Action a) { try { this.BeginInvoke(a); } catch {} });
            BindCurrentMaterialShopNavigationOwners();
        }

        public void SetLootTask(LootTask task)
        {
            _lootTask = task;
            if (task != null)
            {
                task.SetPostToWeb(PostToWeb);
                task.SetInvoker(delegate(Action action) { try { this.BeginInvoke(action); } catch {} });
                task.SetDetachedReconcileSettled(delegate
                {
                    LootPanelCoordinator coordinator = _lootPanelCoordinator;
                    if (!task.RequiresDetachedReconcile && coordinator != null)
                        coordinator.OnDetachedReconcileSettled();
                });
            }
        }

        // The fixed composition document has already proven its CoreWebView2,
        // origin and exact instance. Only these existing Loot/organizer boundaries
        // are reachable here; it never enters the generic Web task router.
        internal void HandleTransitionSettlementMessage(JObject p) {
            if(_disposed || _panelHost?.UsesTransitionSettlement!=true) return;
            if(p.Value<string>("type")=="panel-toast") { AddPanelToast(p.Value<string>("html"));return; }
            if(!CompositionHelpSurface.IsSettlementMessage(p,_panelHost.ActivePanelInstanceId)) return;
            if(p.Value<string>("type")=="task") _lootTask?.HandleWebRequest(p);
            else if(p.Value<string>("cmd")=="close" && p.Value<string>("domain")!="inventory") HandleLootVisualClose(p);
            else if(p.Value<string>("domain")=="inventory") {
                if(IsValidLootInventoryEnvelope(p,"loot",_panelHost.ActivePanelInstanceId)
                    && _lootPanelCoordinator?.IsBoundVisualExact(_panelHost.ActivePanelInstanceId)==true)
                    _inventoryTask?.HandleWebRequest(p.Value<string>("cmd"),p);
            }
        }
        internal void HandleTransitionSettlementFailure() {
            _inventoryTask?.ClearPending();
            _lootPanelCoordinator?.ForceDetach("web_process_failed");
        }

        public void SetLootPanelCoordinator(LootPanelCoordinator coordinator)
        {
            _lootPanelCoordinator = coordinator;
            if (coordinator != null)
                coordinator.SetHostPresentationProbe(
                    CaptureHostPresentationSnapshot);
        }

        public void SetNpcShopTask(NpcShopTask task)
        {
            _npcShopTask = task;
            task.SetPostToWeb(PostToWeb);
            task.SetInvoker(delegate(Action a) { try { this.BeginInvoke(a); } catch {} });
            BindCurrentMaterialShopNavigationOwners();
        }

        public void SetTabletTask(TabletTask task)
        {
            _tabletTask = task;
            if (task == null) return;
            task.SetPostToWeb(PostToWeb);
            task.SetInvoker(delegate(Action a) { try { this.BeginInvoke(a); } catch {} });
            task.SetActivePanelProvider(
                () => _panelHost != null ? _panelHost.ActivePanelName : null);
        }

        public void SetCraftingTask(CraftingTask task)
        {
            _craftingTask = task;
            task.SetPostToWeb(PostToWeb);
            task.SetInvoker(delegate(Action a) { try { this.BeginInvoke(a); } catch {} });
            BindCurrentMaterialShopNavigationOwners();
        }

        internal void SetMaterialShopNavigationCoordinator(
            MaterialShopNavigationCoordinator coordinator)
        {
            _materialShopNavigationCoordinator = coordinator;
            if (coordinator != null)
            {
                coordinator.OnPanelChanged(
                    _panelHost != null
                        ? _panelHost.ActivePanelName
                        : null,
                    _panelHost != null
                        ? _panelHost.ActivePanelInstanceId
                        : null);
            }
        }

        public void SetBookshelfTask(BookshelfTask task)
        {
            _bookshelfTask = task;
            _bookshelfReturn = new BookshelfReturnPresentation(
                instance => _panelHost?.ActivePanelName == "bookshelf" && _panelHost.ActivePanelInstanceId == instance,
                TryReleaseGenericWebPanelPause, AssertWebPanelPause, TryPostToWeb,
                () => SceneTransitionWindowOrder.IsPresented(this) && _panelMode && CanAcceptPanelDocumentMessages,
                () => SceneTransitionWindowOrder.RaiseIfCovered(this, Owner),
                hasForeground: () => {
                    if (!IsHandleCreated) return false;
                    var foreground = GetForegroundWindow();
                    return foreground == Handle || foreground != IntPtr.Zero && IsChild(Handle, foreground);
                });
            task.SetReturnPresentation((instance, receipt) =>
            {
                _panelHost?.SceneTransition?.ConfigureBookshelfReturn(_bookshelfReturn);
                _bookshelfReturn.Observe(instance, receipt);
            });
            _bookshelfOriginalContent ??= new BookshelfOriginalContent(_projectRoot,
                (instance, token) => CanAcceptPanelDocumentMessages && _panelHost?.ActivePanelName == "bookshelf"
                    && _panelHost.ActivePanelInstanceId == instance && _bookshelfTask != null && _bookshelfTask.CanOpenOriginal(instance, token));
            task.SetOriginalRevoked(_bookshelfOriginalContent.Revoke);
            task.SetPostToWeb(PostToWeb);
            task.SetInvoker(delegate(Action a) { try { this.BeginInvoke(a); } catch {} });
        }

        private async void HandleBookshelfOriginalMessage(JObject parsed, string source)
        {
            if (!CanAcceptPanelDocumentMessages || !BookshelfOriginalContent.IsOverlaySource(source)
                || !HasExactActivePanelOwnerBinding(parsed, "bookshelf") || _bookshelfOriginalContent == null) return;
            string instance = parsed.Value<string>("panelInstanceId");
            var result = await _bookshelfOriginalContent.ExecuteAsync(parsed);
            if (IsDisposed || Disposing || !HasExactActivePanelOwnerBinding(parsed, "bookshelf")) return;
            result["type"] = "panel_resp"; result["panel"] = "bookshelf"; result["domain"] = BookshelfOriginalContent.Domain;
            result["cmd"] = parsed["cmd"]; result["callId"] = parsed["callId"]; result["panelInstanceId"] = instance;
            PostToWeb(result.ToString(Newtonsoft.Json.Formatting.None));
        }

        public void SetSleepTask(SleepTask task)
        {
            _sleepTask = task;
            task.SetPostToWeb(PostToWeb);
            task.SetInvoker(delegate(Action a) { try { this.BeginInvoke(a); } catch {} });
        }

        internal void SetModifierOverlay(ModifierOverlay overlay)
        {
            _modifierOverlay = overlay;
        }

        internal bool SendModifierPanelClosed(string token, int connection)
        {
            string frame = ModifierTask.BuildPanelClosedFrame(token,
                FocusTrace.Enabled && FocusTrace.IsRolling ? FocusTrace.Session : null);
            return connection > 0 && frame != null && _socketServer?.TrySendIfGen(frame, connection) == true;
        }

        public void SetGymTrainingTask(GymTrainingTask task)
        {
            _gymTrainingTask = task;
            task.SetPostToWeb(PostToWeb);
            task.SetInvoker(delegate(Action a) { try { this.BeginInvoke(a); } catch {} });
        }

        public void SetPlasticSurgeryTask(PlasticSurgeryTask task)
        {
            _plasticSurgeryTask = task;
            task.SetPostToWeb(PostToWeb);
            task.SetInvoker(delegate(Action a) { try { this.BeginInvoke(a); } catch {} });
        }

        public void SetGaragePurchaseTask(GaragePurchaseTask task)
        {
            _garagePurchaseTask = task;
            task.SetPostToWeb(PostToWeb);
            task.SetInvoker(delegate(Action a) { try { this.BeginInvoke(a); } catch {} });
        }

        public void SetSubwaySelectTask(SubwaySelectTask task)
        {
            _subwaySelectTask = task;
            task.SetPostToWeb(PostToWeb);
            task.SetInvoker(delegate(Action a) { try { this.BeginInvoke(a); } catch {} });
        }

        public void SetEggStageSelectTask(EggStageSelectTask task)
        {
            _eggStageSelectTask = task;
            task.SetPostToWeb(PostToWeb);
            task.SetInvoker(delegate(Action a) { try { this.BeginInvoke(a); } catch {} });
        }

        public void SetHairdresserTask(HairdresserTask task)
        {
            _hairdresserTask = task;
            task.SetPostToWeb(PostToWeb);
            task.SetInvoker(delegate(Action a) { try { this.BeginInvoke(a); } catch {} });
        }

        public void SetSettingsTask(SettingsTask task)
        {
            _settingsTask = task;
            task.SetPostToWeb(PostToWeb);
            task.SetAuthorityResponseLeaseProvider(CaptureResponseSink);
            task.SetPanelLifecycleEnded(() => _hitNumberPreviewSandbox?.ReleaseResources());
            task.SetInvoker(delegate(Action a) { try { this.BeginInvoke(a); } catch {} });
        }

        public void SetEquipmentTuningTask(EquipmentTuningTask task)
        {
            _equipmentTuningTask = task;
            task.SetPostToWeb(PostToWeb);
            task.SetInvoker(delegate(Action a) { try { this.BeginInvoke(a); } catch {} });
        }

        public void SetItemUseTask(ItemUseTask task)
        {
            _itemUseTask = task;
            task.SetPostToWeb(PostToWeb);
            task.SetInvoker(delegate(Action a) { try { this.BeginInvoke(a); } catch {} });
        }

        public void SetCharacterBuildTask(CharacterBuildTask task)
        {
            _characterBuildTask = task;
            task.SetPostToWeb(PostToWeb);
            task.SetInvoker(delegate(Action a) { try { this.BeginInvoke(a); } catch {} });
            task.SetShutdownRetryPanel(instance => CanAcceptPanelDocumentMessages
                && _panelHost != null && _panelHost.IsPanelOpen && _panelHost.ActivePanelName == "workbench"
                && _panelHost.ActivePanelInstanceId == instance);
            task.SetDetachRecoveryBlocked(delegate(string status, string error)
            {
                if (_commandRouter != null)
                {
                    _commandRouter
                        .CancelCharacterBuildSkillsNavigation(
                            task.PanelInstanceId,
                            "detach_recovery_blocked");
                }
                AddMessage(
                    (error == "flush_failed"
                        ? "角色构筑尚未完成应用或保存，游戏保持暂停；请再次点击窗口关闭以重试。若仍失败，请先收集诊断日志。"
                        : "角色构筑恢复结果尚未确认，游戏保持暂停；请先收集诊断日志并反馈。")
                    + "（" + error + "）");
            });
        }

        public void SetSkillTask(SkillTask task)
        {
            _skillTask = task;
            task.SetTryPostToWeb(TryPostToWeb);
            task.SetInvoker(delegate(Action a) { try { this.BeginInvoke(a); } catch {} });
        }

        public void SetGomokuTask(GomokuTask task)
        {
            _gomokuTask = task;
        }

        public void SetMapTask(MapTask task)
        {
            _mapTask = task;
            task.SetPostToWeb(PostToWeb);
            task.SetInvoker(delegate(Action a) { try { this.BeginInvoke(a); } catch {} });
        }

        public void SetStageSelectTask(StageSelectTask task)
        {
            _stageSelectTask = task;
            task.SetPostToWeb(PostToWeb);
            task.SetInvoker(delegate(Action a) { try { this.BeginInvoke(a); } catch {} });
        }

        public void SetArenaTask(ArenaTask task)
        {
            _arenaTask = task;
            task.SetPostToWeb(PostToWeb);
            task.SetInvoker(delegate(Action a) { try { this.BeginInvoke(a); } catch {} });
            task.SetCustomResultOpenHandler(delegate(JObject initData)
            {
                RequestOpenPanel("arena", "arena_custom_match_result", null, null, null,
                    null, null, initData != null ? initData.ToString(Newtonsoft.Json.Formatting.None) : null);
            });
        }

        public void SetWarlordBattleTask(WarlordBattleTask task)
        {
            _warlordBattleTask = task;
            if (task == null) return;
            task.SetInvoker(delegate(Action action)
            {
                try
                {
                    if (action == null)
                    {
                        LogManager.Log(
                            "event=warlord_resume_dispatch_failed reason=missing_action");
                        return;
                    }
                    if (this.IsDisposed || this.Disposing)
                    {
                        LogManager.Log(
                            "event=warlord_resume_dispatch_failed reason=form_disposed");
                        return;
                    }
                    if (!this.IsHandleCreated)
                    {
                        LogManager.Log(
                            "event=warlord_resume_dispatch_failed reason=handle_unavailable");
                        return;
                    }
                    // Resume can be raised synchronously from an exact-close completion.
                    // Always post it, even when already on the UI thread, so PanelHost first
                    // clears _processing and a GameStage tracked reopen can be admitted.
                    this.BeginInvoke(action);
                }
                catch (Exception ex)
                {
                    LogManager.Log(
                        "event=warlord_resume_dispatch_failed reason=ui_invoke exception="
                        + ex.GetType().Name);
                }
            });
            task.SetResumeOpenHandler(delegate(
                JObject initData,
                WarlordBattleTask.PreparedBattle prepared)
            {
                LauncherCommandRouter router = _commandRouter;
                if (router == null)
                {
                    LogManager.Log(
                        "event=warlord_resume_open_rejected reason=router_unavailable");
                    return;
                }
                WarlordStageTask stageTask = _warlordStageTask;
                if (prepared == null || prepared.StageOuterBinding == null)
                {
                    // Phase C has no GameStage owner and remains compatible with the
                    // normal resume route.  A Web-supplied stage marker is not authority.
                    router.TryOpenWarlordResumePanel(initData);
                    return;
                }

                JObject binding = (JObject)prepared.StageOuterBinding.DeepClone();
                string retiredInstance = prepared.PanelInstanceId;
                string handoffToken = prepared.StageHandoffToken;
                if (stageTask == null || string.IsNullOrEmpty(handoffToken))
                {
                    LogManager.Log(
                        "event=warlord_stage_resume_open_rejected reason=handoff_owner_unavailable");
                    return;
                }

                bool queued = router.TryOpenWarlordStageResumePanel(
                    initData,
                    delegate
                    {
                        return stageTask.CanAdoptBattleResumePanel(
                            binding, retiredInstance, handoffToken);
                    },
                    delegate(
                        string resumedInstance,
                        PanelHostController.TrackedOpenOutcome outcome)
                    {
                        if (outcome == PanelHostController.TrackedOpenOutcome.OpenPosted
                            && stageTask.TryAdoptBattleResumePanel(
                                binding,
                                retiredInstance,
                                resumedInstance,
                                handoffToken,
                                initData)) return;

                        stageTask.FreezeBattleResumeUnknown(
                            binding,
                            retiredInstance,
                            handoffToken,
                            outcome == PanelHostController.TrackedOpenOutcome.OpenPosted
                                ? "stage.battle-resume-adoption-failed"
                                : "stage.battle-resume-open-failed");
                        if (outcome == PanelHostController.TrackedOpenOutcome.OpenPosted
                            && _panelHost != null)
                        {
                            _panelHost.TryClosePanelExact(
                                "warlord", resumedInstance, false,
                                delegate(bool ignored) { });
                        }
                    });
                if (!queued)
                {
                    stageTask.FreezeBattleResumeUnknown(
                        binding,
                        retiredInstance,
                        handoffToken,
                        "stage.battle-resume-not-queued");
                }
            });
        }

        public void SetWarlordStageTask(WarlordStageTask task)
        {
            _warlordStageTask = task;
        }

        public void SetPetTask(PetTask task)
        {
            _petTask = task;
            task.SetPostToWeb(PostToWeb);
            task.SetInvoker(delegate(Action a) { try { this.BeginInvoke(a); } catch {} });
            BindTeamPanelOwners(
                _panelHost != null ? _panelHost.ActivePanelName : null,
                _panelHost != null ? _panelHost.ActivePanelInstanceId : null);
        }

        public void SetMercTask(MercTask task)
        {
            _mercTask = task;
            task.SetPostToWeb(PostToWeb);
            task.SetInvoker(delegate(Action a) { try { this.BeginInvoke(a); } catch {} });
            BindTeamPanelOwners(
                _panelHost != null ? _panelHost.ActivePanelName : null,
                _panelHost != null ? _panelHost.ActivePanelInstanceId : null);
        }

        public void SetTaskTask(TaskTask task)
        {
            _taskTask = task;
            task.SetPostToWeb(PostToWeb);
            task.SetInvoker(delegate(Action a) { try { this.BeginInvoke(a); } catch {} });
        }

        public void SetIntelligenceTask(IntelligenceTask task)
        {
            _intelligenceTask = task;
            task.SetPostToWeb(PostToWeb);
            task.SetResponseLeaseProvider(CaptureResponseSink);
            task.SetInvoker(delegate(Action a) { try { this.BeginInvoke(a); } catch {} });
        }

        public void SetMeridiansTask(MeridiansTask task)
        {
            _meridiansTask = task;
            if (task != null) task.SetPostToWeb(PostToWeb);
        }

        // composition 只读端点（intelligence）的入站转发：surface 已按面板名+活跃会话
        // 绑定过滤，此处复用与本 overlay 自有文档完全相同的 HandlePanelMessage 权威，
        // 包括 preparation-child 返回装备 capability 的 arm/cancel 与 exact 关闭。
        internal void HandleCompositionIntelligenceMessage(string json)
        {
            if (_disposed) return;
            JObject parsed;
            try { parsed = JObject.Parse(json); } catch { return; }
            if(parsed?["cmd"]?.Type==JTokenType.String && (string)parsed["cmd"]=="close")return;
            if (parsed != null && parsed.Value<string>("type") == "panel-toast")
            {
                string html = parsed.Value<string>("html");
                if (!string.IsNullOrEmpty(html)) AddPanelToast(html);
                return;
            }
            HandlePanelMessage(json);
        }

        // intelligence 回包通道在 composition 会话期间指向 surface；会话结束归还本 overlay。
        private Func<Action<string>> _leeResponseLeaseProvider;
        internal void AcquireIntelligenceResponseChannel(Func<Action<string>> post)
        {
            if (post == null) return;
            _leeResponseLeaseProvider = post;
            if (_intelligenceTask != null) _intelligenceTask.SetResponseLeaseProvider(post);
        }

        internal void RestoreIntelligenceResponseChannel()
        {
            _leeResponseLeaseProvider = null;
            if (_intelligenceTask != null) _intelligenceTask.SetResponseLeaseProvider(CaptureResponseSink);
        }

        public void SetBlackMarketTask(BlackMarketTask task)
        {
            _blackMarketTask = task;
            task.SetPostToWeb(PostToWeb);
            task.SetInvoker(delegate(Action a) { try { this.BeginInvoke(a); } catch {} });
        }

        private void HandleBlackMarketHeartbeat(JObject payload)
        {
            if (!IsBlackMarketSoftlockObservationEnabled(
                    Environment.GetEnvironmentVariable(
                        "CF7_BLACKMARKET_SOFTLOCK_OBSERVATION")))
            {
                return;
            }
            string activePanel = _panelHost != null
                ? _panelHost.ActivePanelName
                : null;
            string activeInstance = _panelHost != null
                ? _panelHost.ActivePanelInstanceId
                : null;
            JObject data;
            if (!string.Equals(activePanel, "blackmarket", StringComparison.Ordinal)
                || !TryReadBlackMarketHeartbeat(
                    payload, activeInstance, out data))
            {
                if (_blackMarketObservationRecordCount
                    < BlackMarketObservationRecordLimit)
                {
                    _blackMarketObservationRecordCount++;
                    LogManager.Log(
                        "event=blackmarket_softlock_observation_rejected reason=invalid_or_foreign_tuple");
                }
                return;
            }

            int webDocumentGeneration = data.Value<int>("documentGeneration");
            int webSequence = data.Value<int>("sequence");
            string identity = activeInstance + "|"
                + webDocumentGeneration.ToString(CultureInfo.InvariantCulture)
                + "|"
                + _webDocumentObservationGeneration.ToString(
                    CultureInfo.InvariantCulture);
            if (!string.Equals(
                    _blackMarketObservationIdentity,
                    identity,
                    StringComparison.Ordinal))
            {
                _blackMarketObservationIdentity = identity;
                _blackMarketObservationLastSequence = 0;
                if (_blackMarketTask != null)
                    _blackMarketTask.RetireObservation();
            }
            if (webSequence <= _blackMarketObservationLastSequence)
            {
                if (_blackMarketObservationRecordCount
                    < BlackMarketObservationRecordLimit)
                {
                    _blackMarketObservationRecordCount++;
                    LogManager.Log(
                        "event=blackmarket_softlock_observation_rejected reason=non_monotonic_sequence");
                }
                return;
            }
            _blackMarketObservationLastSequence = webSequence;
            if (_blackMarketObservationRecordCount
                >= BlackMarketObservationRecordLimit) return;
            _blackMarketObservationRecordCount++;

            int socketGeneration = 0;
            bool socketReady = _socketServer != null
                && _socketServer.TryGetReadyGeneration(
                    out socketGeneration);
            BlackMarketObservationSnapshot observation =
                _blackMarketTask != null
                    ? (socketReady
                        ? _blackMarketTask.ObserveHeartbeat(
                            socketGeneration,
                            delegate(string message, int expectedGeneration)
                            {
                                return _socketServer != null
                                    && _socketServer.TrySendIfGen(
                                        message,
                                        expectedGeneration);
                            })
                        : _blackMarketTask.CaptureObservation())
                    : new BlackMarketObservationSnapshot
                    {
                        OutstandingOwner = "none",
                        As2TupleState = "missing",
                        BusinessOwner = "none",
                        PauseOwner = "unknown",
                        SceneOwner = "unknown",
                        LootLane = "unknown",
                        FrameSequence = -1
                    };
            bool webPending = data.Value<bool>("pending");
            string conclusion = !webPending
                    && observation.BusinessOutstandingCount == 0
                ? "no_outstanding_operation"
                : "inconclusive";

            LogManager.Log(
                "event=blackmarket_softlock_observation"
                + " conclusion=" + conclusion
                + " panel_instance=" + activeInstance
                + " host_document_generation="
                + _webDocumentObservationGeneration
                + " web_document_generation=" + webDocumentGeneration
                + " web_sequence=" + webSequence
                + " snapshot_revision="
                + data.Value<int>("snapshotRevision")
                + " web_pending="
                + (webPending ? "true" : "false")
                + " web_ready=" + (_webReady ? "true" : "false")
                + " socket_ready="
                + (socketReady ? "true" : "false")
                + " socket_generation="
                + (socketReady ? socketGeneration : 0)
                + " route_sequence=" + observation.RouteSequence
                + " route_completed_sequence="
                + observation.LastCompletedRouteSequence
                + " route_outstanding="
                + observation.OutstandingCount
                + " business_outstanding="
                + observation.BusinessOutstandingCount
                + " route_owner=" + observation.OutstandingOwner
                + " as2_tuple=" + observation.As2TupleState
                + " as2_business_owner=" + observation.BusinessOwner
                + " pause_owner=" + observation.PauseOwner
                + " scene_owner=" + observation.SceneOwner
                + " loot_lane=" + observation.LootLane
                + " reward_inbox_active="
                + (observation.RewardInboxActive ? "true" : "false")
                + " as2_frame_sequence=" + observation.FrameSequence);
        }

        public void SetPanelStateCallback(Action<bool> cb) { _onPanelStateChanged = cb; }

        #region PanelHost 集成（Phase 2 应急版）
        // ⚠️ 设计修正（2026-04-26）：原计划"panel 关闭后 SW_HIDE+TrySuspend WebView2"假设 NativeHud
        // 能接管 HUD 渲染，但 Phase 3 NotchWidget 还没上线。实测 panel 关闭后 web 端 UI 全消失
        // （cursor / close 按钮 / notch 浮层 / 触发 panel 的按钮）→ 系统不可用 + TrySuspendAsync 失败
        // 时 WebView2 后台继续跑 → 核显满载。
        //
        // 应急方案：
        // - 不变量（panel 态）：WebView 在 panelRect、opaque、direct-hit（去 LAYERED+TRANSPARENT）
        // - 不变量（idle 态）：WebView 回到 anchor、transparent、click-through（同 Phase 0 行为）
        //   * 不 SW_HIDE、不冻结 timer、不 TrySuspendAsync —— Web HUD 完整可见
        //   * Phase 2 收益：仅 panel 打开期 α blend 成本下降（panelRect 小 + opaque）
        //   * 完整 idle SW_HIDE 留给 Phase 3+：NotchWidget 等 widget 上线接管 HUD 后再做
        // Native HUD idle 会在 panel 关闭或启动 ready 后 SW_HIDE/suspend WebView2。
        // _frozenForIdle 负责拦截 UIData JS dispatch、timer 与位置同步，ResumeForPanel 再解冻。

        private PanelHostController _panelHost;
        private volatile bool _panelMode;
        private volatile bool _frozenForIdle;

        [DesignerSerializationVisibility(DesignerSerializationVisibility.Hidden)]
        public bool IsPanelMode { get { return _panelMode; } }
        // PanelHost still uses int geometry revisions for its two surface backends.
        internal int PanelSessionGeneration => checked((int)_panelSessionGeneration);
        internal bool CanAcceptPanelDocumentMessages
        {
            get { return !_disposed && _webReady; }
        }

        [DllImport("user32.dll")]
        private static extern IntPtr GetFocus();
        private bool NativeInteractionActive => _owner is GuardianForm guardian && guardian.NativeInteractionActive;

        private void FlushDeferredPanelDelivery()
        {
            PanelHostController host = _panelHost;
            if (host == null || !CanAcceptPanelDocumentMessages) return;
            string activePanel = host.ActivePanelName;
            if (!string.IsNullOrEmpty(activePanel))
                host.FlushDeferredRebind(activePanel);
            host.FlushDeferredBarrierOpen();
        }

        /// <summary>二阶段注入：Program.cs 先 new WebOverlayForm，再 new PanelHostController(this,...)，最后调本方法回注。</summary>
        public void SetPanelHost(PanelHostController host)
        {
            if (_panelHost != null)
            {
                _panelHost.PanelChanged -= OnAuthoritativePanelChanged;
                _panelHost.PanelOpenRejected -= OnUnpostedPanelOpenRejected;
            }
            _panelHost = host;
            if (_panelHost != null)
            {
                _panelHost.PanelChanged += OnAuthoritativePanelChanged;
                _panelHost.PanelOpenRejected += OnUnpostedPanelOpenRejected;
                _panelHost.SetDocumentUnavailableGate(() => _disposed || _webFailed);
                OnAuthoritativePanelChanged(
                    _panelHost.ActivePanelName,
                    _panelHost.ActivePanelInstanceId);
            }
            else _jukeboxPlayback.SetPanel(null, null);
        }

        private void OnUnpostedPanelOpenRejected(string panel, string reason)
        {
            string command = ResolvePanelCloseGameCommand(panel);
            if (command == null) return;
            bool delivered = TrySendGameCommand(command);
            if (!delivered && command == "shopPanelClose") _pauseNeedsRestore = true;
            LogManager.Log("[Panel] failed-open cleanup panel=" + panel + " reason=" + reason
                + " command=" + command + " delivered=" + delivered);
        }

        /// <summary>
        /// idle → panel 切换。
        /// Step：解冻 → 去 EX_LAYERED+TRANSPARENT → TransparencyKey/Empty → opaque BG →
        ///       SetWindowPos HWND_TOP+SWP_FRAMECHANGED → PostToWeb panel_viewport_set → flush snapshot
        /// 注：用 HWND_TOP 而非 backdropHwnd（MSDN: hWndInsertAfter 是 "precede"，反而把 web 放到 backdrop 之下）。
        /// </summary>
        public bool ResumeForPanel(Rectangle panelRectScreen)
        {
            if (_disposed || panelRectScreen.Width <= 1
                || panelRectScreen.Height <= 1) return false;
            PerfTrace.Mark("webOverlay.panel_resume",
                panelRectScreen.Width + "x" + panelRectScreen.Height);
            ClearCommittedPanelGeometry("panel_resume_begin");
            _panelMode = true;
            long generation = Interlocked.Increment(ref _panelSessionGeneration);
            RegisterLegacyEndpointCallbacks();
            if (CF7Launcher.Diagnostic.FocusTrace.Enabled)
                CF7Launcher.Diagnostic.FocusTrace.Record("panel.begin", new { generation = _panelSessionGeneration });
            _frozenForIdle = false;
            _nativeHudIdleSuspendPending = false;
            _panelViewportRepairAttempts = 0;

            SetWebViewControllerVisible(false, "panel_resume_begin");

            // 唤醒 CoreWebView2（如果之前 DoFullIdleSuspend 调过 TrySuspendAsync）
            // SDK 1.0.3856.49 有 Resume()；suspend 状态下未 Resume 调 ExecScript 可能丢弃
            try
            {
                if (_webView != null && _webView.CoreWebView2 != null)
                    _webView.CoreWebView2.Resume();
            }
            catch (Exception ex) { LogManager.Log("[Panel] CoreWebView2.Resume failed: " + ex.Message); }

            // TransparencyKey 会触发 WinForms 重新应用 CreateParams，所以先切为 opaque，再对
            // 当前（可能已重建）的 HWND 归一化 EX_STYLE。CreateParams 本身也读取 _panelMode，
            // 双重保证后续 handle lifecycle 不会加回 TRANSPARENT/NOACTIVATE。
            try { this.TransparencyKey = Color.Empty; } catch { }

            // EX_STYLE：去 WS_EX_LAYERED 与 WS_EX_TRANSPARENT；DWM 不再做 α traversal。
            // _panelTakeForeground=true 时还剥 WS_EX_NOACTIVATE，让 panel 真正可激活成前台（修首次点击失效）。
            // false 时保留 NOACTIVATE 等价旧行为，作为 CF7_PANEL_TAKE_FG=0 回滚路径。
            try
            {
                int ex = GetWindowLong(this.Handle, GWL_EXSTYLE);
                int newEx = NormalizeOverlayExStyle(ex, true, _panelTakeForeground);
                SetWindowLong(this.Handle, GWL_EXSTYLE, newEx);
                LogManager.Log("[Panel] EX_STYLE panel-on old=0x" + ex.ToString("X")
                    + " new=0x" + newEx.ToString("X") + " take_fg=" + _panelTakeForeground);
            }
            catch (Exception ex) { LogManager.Log("[Panel] ResumeForPanel SetWindowLong failed: " + ex.Message); }

            try { if (_webView != null) _webView.DefaultBackgroundColor = Color.Black; } catch { }

            // Panel 是普通 Web app 视口，不应沿用 Flash HUD 的 576 设计缩放。
            // 从 SW_HIDE/TrySuspendAsync 恢复时 WebView2 子窗口可能保留 idle 小尺寸；
            // 显式同步 Form/child bounds，避免出现 bounds=1600x900 但 CSS viewport 仍是 118x67 的黑屏。
            try
            {
                this.Bounds = panelRectScreen;
                this.ClientSize = new Size(panelRectScreen.Width, panelRectScreen.Height);
                if (_webView != null)
                {
                    _webView.Visible = true;
                    SyncWebViewViewportBounds(this.ClientSize.Width, this.ClientSize.Height,
                        1.0, "panel_resume_pre_show", true);
                }
                _webViewZoomFactor = 1.0;
                _lastViewportZoom = -1.0;
                this.PerformLayout();
            }
            catch (Exception ex) { LogManager.Log("[Panel] ResumeForPanel bounds/zoom sync failed: " + ex.Message); }

            bool formPresented = SetWindowPos(this.Handle, HWND_TOP,
                panelRectScreen.X, panelRectScreen.Y,
                panelRectScreen.Width, panelRectScreen.Height,
                SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_FRAMECHANGED);

            // panel 态坐标上下文同步：idle 冻结期 SyncPosition 按设计不跑（_frozenForIdle），
            // OverlayCoordinateContext.OverlayPhysicalBounds 可能仍是旧几何；panel 态 CSS→physical
            // 命中换算（interactiveRect/InputShield/原生光标）必须以本次 panelRect 为基准，
            // 否则视口/DPI 变化后命中按比例错算（2026-09-24 真机问题 2）。
            try
            {
                _coordinateContext.UpdateOverlay(
                    panelRectScreen, 0, 0,
                    panelRectScreen.Width, panelRectScreen.Height,
                    this.Handle, 1.0, "panel_resume");
            }
            catch (Exception ex) { LogManager.Log("[Panel] ResumeForPanel coordinate context sync failed: " + ex.Message); }

            try
            {
                if (_webView != null && _webView.IsHandleCreated)
                {
                    // 窗口已 show：先踢一次合成器（上一次的 bounds 值可能与目标相同，
                    // 同值 sync 会被 SDK 合并成 no-op，wedge 的合成链不会被唤醒），
                    // 再由正常 sync 设回正确几何。
                    KickWebViewCompositor("panel_resume_post_show");
                    SyncWebViewViewportBounds(this.ClientSize.Width, this.ClientSize.Height,
                        1.0, "panel_resume_post_show", true);
                    SetWindowPos(_webView.Handle, HWND_TOP, 0, 0,
                        Math.Max(1, this.ClientSize.Width),
                        Math.Max(1, this.ClientSize.Height),
                        SWP_NOACTIVATE | SWP_SHOWWINDOW);
                    if (formPresented)
                        SetWebViewControllerVisible(true, "panel_resume_post_show");
                }
                LogManager.Log("[Panel] ResumeForPanel applied form=" + this.Bounds
                    + " client=" + this.ClientSize.Width + "x" + this.ClientSize.Height
                    + " web=" + (_webView != null ? _webView.Bounds.ToString() : "<null>")
                    + " zoom=" + (_webView != null ? _webView.ZoomFactor.ToString("0.###", CultureInfo.InvariantCulture) : "<null>")
                    + " " + DescribeWebViewController());
            }
            catch (Exception ex) { LogManager.Log("[Panel] ResumeForPanel post-show child sync failed: " + ex.Message); }

            // 通知 web 端 panel viewport（CSS 用 var(--panel-w/-h) 自适应）
            // 必须在 TrySuspendAsync 之前；ResumeForPanel 不 suspend，时序天然成立
            try
            {
                PostToWeb("{\"type\":\"panel_viewport_set\",\"w\":"
                    + panelRectScreen.Width + ",\"h\":" + panelRectScreen.Height + "}");
            }
            catch (Exception ex) { LogManager.Log("[Panel] panel_viewport_set post failed: " + ex.Message); }

            try
            {
                ExecScript("window.dispatchEvent(new Event('resize'));"
                    + "if(window.OverlayViewportMetrics&&OverlayViewportMetrics.schedule){"
                    + "OverlayViewportMetrics.schedule('panel_resume');"
                    + "}else if(window.OverlayViewportMetrics&&OverlayViewportMetrics.report){"
                    + "OverlayViewportMetrics.report('panel_resume');}");
            }
            catch (Exception ex) { LogManager.Log("[Panel] panel resume resize post failed: " + ex.Message); }

            // idle 期间累积的 UiData 一次性补回（FlushUiDataBuffer 已合并 snapshot + buffer）
            try { FlushUiDataBuffer(); } catch (Exception ex) { LogManager.Log("[Panel] FlushUiDataBuffer failed: " + ex.Message); }

            // The initial Web document receives focus only for this presented panel.
            if (!formPresented || !_panelMode || _panelSessionGeneration <= 0
                || !IsHandleCreated)
            {
                LogManager.Log("[Panel] ResumeForPanel presentation rejected"
                    + " set_window_pos=" + formPresented
                    + " generation=" + _panelSessionGeneration);
                return false;
            }
            QueuePanelOpeningFocus(generation);
            return true;
        }

        private bool TryFocusPresentedPanelFromTrustedForeground(
            IntPtr overlayHwnd,
            IntPtr expectedForeground,
            Func<bool> isCurrent,
            string errorLogContext)
        {
            if (!isCurrent()) return false;
            bool IsOverlayForeground(IntPtr fg) => IsPanelFocusTargetForeground(
                fg, overlayHwnd, fg != IntPtr.Zero && IsChild(overlayHwnd, fg));
            IntPtr foreground = GetForegroundWindow();
            if (!IsOverlayForeground(foreground))
            {
                if (expectedForeground == IntPtr.Zero || foreground != expectedForeground)
                    return false;
                SetForegroundWindow(overlayHwnd);
            }
            // Native activation can reenter the UI loop. Recheck the same
            // session and foreground before focusing this WebView controller.
            if (!isCurrent() || !IsOverlayForeground(GetForegroundWindow()))
                return false;
            try { TryGetWebViewController()?.MoveFocus(CoreWebView2MoveFocusReason.Programmatic); }
            catch (Exception ex) { LogManager.Log("[Panel] " + errorLogContext + " Web focus failed: " + ex.Message); }
            return true;
        }

        /// <summary>
        /// Synchronously hands Win32 foreground from an already-verified same-session window
        /// (such as the retiring transition curtain or game root) to this presented panel
        /// before the predecessor window hides. Never steals focus from a foreign window.
        /// </summary>
        internal bool ActivatePanelForegroundFromTrustedSource(IntPtr expectedForeground)
        {
            if (_disposed || !_panelMode || !_panelTakeForeground
                || !IsHandleCreated || NativeInteractionActive
                || _managedCloseDepth != 0
                || _owner == null || _owner.IsDisposed
                || !_owner.Visible || _owner.WindowState == FormWindowState.Minimized)
            {
                return false;
            }
            long generation = _panelSessionGeneration;
            long handleEpoch = _legacyHandleEpoch;
            var webView = _webView;
            bool Current() => !_disposed && _panelMode && generation == _panelSessionGeneration
                && _managedCloseDepth == 0 && handleEpoch == _legacyHandleEpoch
                && ReferenceEquals(webView, _webView) && !NativeInteractionActive
                && _owner.Visible && _owner.WindowState != FormWindowState.Minimized;
            return TryFocusPresentedPanelFromTrustedForeground(
                Handle, expectedForeground, Current, "transition handoff");
        }

        private void QueuePanelOpeningFocus(long generation)
        {
            if (!_panelTakeForeground || !IsHandleCreated || NativeInteractionActive) return;
            IntPtr expectedForeground = CaptureTrustedCloseForeground();
            if (expectedForeground == IntPtr.Zero) return;
            IntPtr overlayHwnd = Handle;
            long handleEpoch = _legacyHandleEpoch;
            var webView = _webView;
            bool Current() => !_disposed && _panelMode && generation == _panelSessionGeneration
                && _managedCloseDepth == 0 && handleEpoch == _legacyHandleEpoch
                && ReferenceEquals(webView, _webView) && !NativeInteractionActive
                && _owner.Visible && _owner.WindowState != FormWindowState.Minimized;
            try
            {
                BeginInvoke((Action)(() =>
                {
                    TryFocusPresentedPanelFromTrustedForeground(
                        overlayHwnd, expectedForeground, Current, "initial");
                }));
            }
            catch (InvalidOperationException) { }
        }

        /// <summary>
        /// owner 移动/大小变化时由 PanelHostController 调用——仅重定位 webview 至新 panelRect，不动 EX_STYLE/timer 等。
        /// SWP_NOZORDER 避免拖窗时 z-order 重排闪烁；不加 SWP_FRAMECHANGED 跳过 NCPAINT。
        /// </summary>
        public void RepositionForPanel(Rectangle panelRectScreen)
        {
            RepositionForPanel(panelRectScreen, false);
        }

        internal bool RepositionForPanel(
            Rectangle panelRectScreen,
            bool ensureVisible)
        {
            if (_disposed || !_panelMode
                || panelRectScreen.Width <= 1
                || panelRectScreen.Height <= 1) return false;
            try
            {
                this.Bounds = panelRectScreen;
                this.ClientSize = new Size(panelRectScreen.Width, panelRectScreen.Height);
                bool positioned = SetWindowPos(this.Handle, IntPtr.Zero,
                    panelRectScreen.X, panelRectScreen.Y,
                    panelRectScreen.Width, panelRectScreen.Height,
                    SWP_NOACTIVATE | SWP_NOZORDER
                        | (ensureVisible ? SWP_SHOWWINDOW : 0));
                if (_webView != null)
                {
                    if (ensureVisible) _webView.Visible = true;
                    SyncWebViewViewportBounds(panelRectScreen.Width, panelRectScreen.Height,
                        1.0, "panel_reposition", false);
                }
                return positioned;
            }
            catch (Exception ex) { LogManager.Log("[Panel] RepositionForPanel SetWindowPos failed: " + ex.Message); }
            return false;
        }

        internal bool CommitPanelGeometry(
            Rectangle panelRectScreen,
            int panelGeneration)
        {
            if (_disposed || !_panelMode || panelGeneration <= 0
                || panelGeneration != _panelSessionGeneration
                || panelRectScreen.Width <= 1 || panelRectScreen.Height <= 1)
                return false;
            _committedPanelRect = panelRectScreen;
            _committedPanelGeometryGeneration = panelGeneration;
            return true;
        }

        internal void ClearCommittedPanelGeometry(string reason)
        {
            if (!_committedPanelRect.IsEmpty
                || _committedPanelGeometryGeneration != 0)
            {
                LogManager.Log("[PanelGeometry] web committed geometry cleared reason="
                    + (reason ?? "unspecified")
                    + " generation=" + _committedPanelGeometryGeneration);
            }
            _committedPanelRect = Rectangle.Empty;
            _committedPanelGeometryGeneration = 0;
        }

        private bool TryGetCommittedPanelGeometry(
            out Rectangle panelRectScreen,
            out int panelGeneration)
        {
            panelRectScreen = _committedPanelRect;
            panelGeneration = _committedPanelGeometryGeneration;
            return !_disposed && _panelMode
                && panelGeneration > 0
                && panelGeneration == _panelSessionGeneration
                && panelRectScreen.Width > 1
                && panelRectScreen.Height > 1;
        }

        /// <summary>
        /// 同一 panel generation 的无焦点 presentation replay。只读取 committed rect；
        /// 不创建 session、不排队焦点恢复、不发送业务 open。
        /// </summary>
        internal bool ReplayCommittedPanelPresentation(
            Rectangle expectedPanelRect,
            int expectedPanelGeneration,
            string reason)
        {
            Rectangle committedRect;
            int committedGeneration;
            if (!TryGetCommittedPanelGeometry(
                    out committedRect,
                    out committedGeneration)
                || committedGeneration != expectedPanelGeneration
                || !committedRect.Equals(expectedPanelRect))
                return false;

            string replayReason = string.IsNullOrEmpty(reason)
                ? "restore_revalidation"
                : reason;
            try
            {
                SetWebViewControllerVisible(false, "panel_restore_replay_begin");
                this.Bounds = committedRect;
                this.ClientSize = new Size(
                    committedRect.Width,
                    committedRect.Height);
                if (_webView != null)
                {
                    _webView.Visible = true;
                    SyncWebViewViewportBounds(
                        committedRect.Width,
                        committedRect.Height,
                        1.0,
                        "panel_restore_replay:" + replayReason,
                        true);
                }
                this.PerformLayout();
                bool formPresented = SetWindowPos(
                    this.Handle,
                    IntPtr.Zero,
                    committedRect.X,
                    committedRect.Y,
                    committedRect.Width,
                    committedRect.Height,
                    SWP_NOACTIVATE | SWP_NOZORDER | SWP_SHOWWINDOW);
                if (_webView != null && _webView.IsHandleCreated)
                {
                    KickWebViewCompositor(
                        "panel_restore_replay:" + replayReason);
                    SyncWebViewViewportBounds(
                        committedRect.Width,
                        committedRect.Height,
                        1.0,
                        "panel_restore_replay_post_show:" + replayReason,
                        true);
                    SetWindowPos(
                        _webView.Handle,
                        HWND_TOP,
                        0,
                        0,
                        committedRect.Width,
                        committedRect.Height,
                        SWP_NOACTIVATE | SWP_SHOWWINDOW);
                    if (formPresented)
                        SetWebViewControllerVisible(true, "panel_restore_replay_post_show");
                }
                PostToWeb("{\"type\":\"panel_viewport_set\",\"w\":"
                    + committedRect.Width + ",\"h\":"
                    + committedRect.Height + "}");
                ExecScript("window.dispatchEvent(new Event('resize'));"
                    + "if(window.OverlayViewportMetrics&&OverlayViewportMetrics.schedule){"
                    + "OverlayViewportMetrics.schedule('panel_restore_replay');"
                    + "}else if(window.OverlayViewportMetrics&&OverlayViewportMetrics.report){"
                    + "OverlayViewportMetrics.report('panel_restore_replay');}");
                LogManager.Log("[PanelGeometry] focus-free replay"
                    + " generation=" + committedGeneration
                    + " reason=" + replayReason
                    + " rect=" + committedRect
                    + " presented=" + formPresented);
                return formPresented;
            }
            catch (Exception ex)
            {
                LogManager.Log("[PanelGeometry] focus-free replay failed: "
                    + ex.Message);
                return false;
            }
        }

        /// <summary>
        /// 读取当前 viewport 屏幕矩形而不发布。明确错误读数保留为 explicit-invalid，
        /// 只有对象/handle 确实不可读时才返回 unavailable。
        /// </summary>
        internal PanelGeometryMeasurement MeasureCurrentAnchorScreenRect()
        {
            if (_owner == null || _anchor == null || _mapper == null
                || _owner.IsDisposed || _anchor.IsDisposed)
            {
                return PanelGeometryMeasurement.Unavailable(
                    "web_mapper",
                    "object_unavailable");
            }
            if (_owner.WindowState == FormWindowState.Minimized)
            {
                return PanelGeometryMeasurement.ExplicitInvalid(
                    "web_mapper",
                    "minimized");
            }
            if (!_owner.Visible || !_anchor.Visible)
            {
                return PanelGeometryMeasurement.ExplicitInvalid(
                    "web_mapper",
                    "hidden");
            }
            if (!_owner.IsHandleCreated || !_anchor.IsHandleCreated)
            {
                return PanelGeometryMeasurement.Unavailable(
                    "web_mapper",
                    "handle_unavailable");
            }
            try
            {
                float vpX, vpY, vpW, vpH;
                _mapper.CalcViewport(out vpX, out vpY, out vpW, out vpH);
                Point origin = _anchor.PointToScreen(Point.Empty);
                return PanelGeometryMeasurement.FromViewport(
                    vpX,
                    vpY,
                    vpW,
                    vpH,
                    origin,
                    "web_mapper",
                    "flash_viewport");
            }
            catch (Exception ex)
            {
                return PanelGeometryMeasurement.Unavailable(
                    "web_mapper",
                    ex.GetType().Name);
            }
        }

        /// <summary>
        /// panel → idle 切换（正常路径，幂等：非 panel 态直接 return）。
        /// Step：SuspendWebTimers → 冻结 HandleUiData → SW_HIDE → 恢复 EX_LAYERED+TRANSPARENT →
        ///       HWND_NOTOPMOST → TransparencyKey 复原 → DefaultBackgroundColor=Transparent → TrySuspendAsync fire-and-forget
        ///
        /// closingPanelName 用于标识日志中的关闭面板。
        /// </summary>
        public void SuspendAfterPanel(string closingPanelName = null)
        {
            if (_disposed) return;
            if (!_panelMode) return; // 幂等
            DoForceIdleSequence(closingPanelName);
        }

        private SessionForegroundSnapshot CaptureCurrentSessionForegroundSnapshot()
        {
            IntPtr ownerHwnd = _owner != null && _owner.IsHandleCreated
                ? _owner.Handle : IntPtr.Zero;
            IntPtr overlayHwnd = IsHandleCreated ? Handle : IntPtr.Zero;
            return CaptureSessionForegroundSnapshot(ownerHwnd, overlayHwnd);
        }

        /// <summary>恢复启动或异常清理后的 idle 呈现。</summary>
        public void ForceIdleState(string closingPanelName = null)
        {
            if (_disposed) return;
            DoForceIdleSequence(closingPanelName);
        }

        private void ScheduleNativeHudIdleSuspend(string reason)
        {
            if (!_webReady || !_shown || _disposed || _panelMode || _frozenForIdle)
                return;
            if (_nativeHudIdleSuspendPending)
                return;

            _nativeHudIdleSuspendPending = true;
            try
            {
                BeginInvoke(new Action(delegate()
                {
                    _nativeHudIdleSuspendPending = false;
                    if (_disposed || !_webReady || !_shown || _panelMode || _frozenForIdle)
                        return;

                    // reason 标识 NativeHud idle 的调度来源，例如 "set_ready"。
                    ForceIdleState("native_hud:" + (reason ?? "unspecified"));
                    LogManager.Log("[WebOverlay] NativeHud idle suspend applied: " + (reason ?? "unspecified"));
                }));
            }
            catch (Exception ex)
            {
                _nativeHudIdleSuspendPending = false;
                LogManager.Log("[WebOverlay] NativeHud idle suspend schedule failed: " + ex.Message);
            }
        }

        private void DoForceIdleSequence(string closingPanelName)
        {
            const string mode = "full";
            string panelTag = closingPanelName ?? "?";
            long idleStart = Stopwatch.GetTimestamp();
            PerfTrace.Mark("webOverlay.idle_sequence", mode + " panel=" + panelTag);
            ClearCommittedPanelGeometry("panel_idle");
            _panelMode = false;
            RetireActiveEndpointInput();

            // 常驻 HUD 已全部迁到 C# widget
            // (Notch/Toast/Currency/Combo/QuestNotice/SafeExitPanel/TopRightTools/JukeboxTitlebar/MapHud)，
            // 整个 SW_HIDE WebView2 + TrySuspendAsync 安全 → 拿回 ~15pp DWM α 地板成本。
            try
            {
                DoFullIdleSuspend(closingPanelName);
            }
            finally
            {
                LogIdleTotal(mode, panelTag, idleStart);
            }
        }

        private static void LogIdleStepDuration(string step, string panelTag, long startTimestamp, double slowThresholdMs)
        {
            double ms = ElapsedMs(startTimestamp);
            PerfTrace.Duration("webOverlay.idle." + step, startTimestamp, "panel=" + (panelTag ?? "?"));
            if (ms >= slowThresholdMs)
            {
                LogManager.Log("[IdleProbe] " + step + " " + FormatMs(ms) + "ms panel=" + (panelTag ?? "?"));
            }
        }

        private static void LogIdleTotal(string mode, string panelTag, long startTimestamp)
        {
            double ms = ElapsedMs(startTimestamp);
            PerfTrace.Duration("webOverlay.idle_sequence.total", startTimestamp,
                mode + " panel=" + (panelTag ?? "?"));
            LogManager.Log("[IdleProbe] done mode=" + mode
                + " panel=" + (panelTag ?? "?")
                + " total=" + FormatMs(ms) + "ms");
        }

        private static double ElapsedMs(long startTimestamp)
        {
            return (Stopwatch.GetTimestamp() - startTimestamp) * 1000.0 / Stopwatch.Frequency;
        }

        private static string FormatMs(double ms)
        {
            return ms.ToString("0.0", CultureInfo.InvariantCulture);
        }

        /// <summary>
        /// 完整 idle 冻结：SW_HIDE + 恢复 EX_STYLE + 停 timer + 冻结 HandleUiData + TrySuspendAsync。
        /// 常驻 HUD 由 NativeHud widget 渲染，玩家在 panel 关闭期间仍能看到 notch/toolbar/退出按钮。
        /// </summary>
        private void DoFullIdleSuspend(string closingPanelName)
        {
            string panelTag = closingPanelName ?? "?";
            long stepStart;

            // 1) 停所有 web-side timer（_cursorTimer 例外，见 SuspendWebTimers 注释）
            stepStart = Stopwatch.GetTimestamp();
            PerfTrace.Mark("webOverlay.idle.full.suspend_timers.start", panelTag);
            try { SuspendWebTimers(); } catch (Exception ex) { LogManager.Log("[Panel] SuspendWebTimers failed: " + ex.Message); }
            LogIdleStepDuration("full.suspend_timers", panelTag, stepStart, 25.0);

            // 2) HandleUiData 进入冻结模式（仅缓存到 snapshot，不 ExecScript）
            stepStart = Stopwatch.GetTimestamp();
            PerfTrace.Mark("webOverlay.idle.full.freeze_ui_data.start", panelTag);
            _frozenForIdle = true;
            LogIdleStepDuration("full.freeze_ui_data", panelTag, stepStart, 25.0);

            // 3) Retire browser presentation before hiding the native parent.
            // Otherwise Chromium keeps a visible controller behind a hidden HWND;
            // reopening with IsVisible=true is then only a same-value write.
            SetWebViewControllerVisible(false, "panel_idle_pre_hide");
            // SW_HIDE
            stepStart = Stopwatch.GetTimestamp();
            PerfTrace.Mark("webOverlay.idle.full.sw_hide.start", panelTag);
            try { ShowWindow(this.Handle, SW_HIDE); } catch { }
            LogIdleStepDuration("full.sw_hide", panelTag, stepStart, 25.0);

            // 4) 恢复 EX_STYLE：加回 WS_EX_LAYERED + WS_EX_TRANSPARENT + WS_EX_NOACTIVATE
            // NOACTIVATE 必需补回——ResumeForPanel 当 _panelTakeForeground=true 时已剥；
            // NormalizeOverlayExStyle/CreateParams 的 idle 分支共同维持该不变量。
            stepStart = Stopwatch.GetTimestamp();
            PerfTrace.Mark("webOverlay.idle.full.ex_style.start", panelTag);
            try
            {
                int ex = GetWindowLong(this.Handle, GWL_EXSTYLE);
                int newEx = NormalizeOverlayExStyle(ex, false, _panelTakeForeground);
                SetWindowLong(this.Handle, GWL_EXSTYLE, newEx);
                LogManager.Log("[Panel] EX_STYLE idle-full new=0x" + newEx.ToString("X"));
            }
            catch (Exception ex) { LogManager.Log("[Panel] DoFullIdleSuspend SetWindowLong failed: " + ex.Message); }
            LogIdleStepDuration("full.ex_style", panelTag, stepStart, 25.0);

            // 5) HWND_NOTOPMOST 防御：意外被唤醒也不浮到 NativeHud/HitNumber 之上
            stepStart = Stopwatch.GetTimestamp();
            PerfTrace.Mark("webOverlay.idle.full.notopmost.start", panelTag);
            try
            {
                SetWindowPos(this.Handle, HWND_NOTOPMOST, 0, 0, 0, 0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED);
            }
            catch { }
            LogIdleStepDuration("full.notopmost", panelTag, stepStart, 25.0);

            // 6) 恢复 TransparencyKey + transparent BG
            stepStart = Stopwatch.GetTimestamp();
            PerfTrace.Mark("webOverlay.idle.full.transparency.start", panelTag);
            try { this.TransparencyKey = TRANSPARENT_COLOR; } catch { }
            try { if (_webView != null) _webView.DefaultBackgroundColor = Color.Transparent; } catch { }
            LogIdleStepDuration("full.transparency", panelTag, stepStart, 25.0);

            // 7) 不再调用 TrySuspendAsync：实测 WebView2 从 suspend 恢复后可能保留 hidden
            // 小视口，导致 panel 只剩黑底。SW_HIDE + timer freeze 已足够移除 idle 合成成本。

        }

        /// <summary>停所有 web-side timer。新增 timer 字段必须加入此方法 + WebOverlayTimerFreezeAuditTests 清单。
        /// 例外：_cursorTimer 不停——cursor 数据流是纯 C# 鼠标 hook → CursorOverlayForm，与 web frozen 状态无关，
        /// 玩家在 panel 关闭/web SW_HIDE 时仍需要看到 cursor 移动。</summary>
        private void SuspendWebTimers()
        {
            _jukeboxPlayback.SetPanel(null, null);
            // _cursorTimer 不停（cursor 渲染独立于 web）
            if (_positionSettleTimer != null) _positionSettleTimer.Stop();
            if (_positionLongSettleTimer != null) _positionLongSettleTimer.Stop();
            // System.Threading.Timer 用 Change(Timeout.Infinite, ...) 暂停
            if (_reloadDebounce != null)
                try { _reloadDebounce.Change(System.Threading.Timeout.Infinite, System.Threading.Timeout.Infinite); } catch { }
            if (_reloadTimeout != null)
                try { _reloadTimeout.Change(System.Threading.Timeout.Infinite, System.Threading.Timeout.Infinite); } catch { }
        }

        #endregion

        /// <summary>
        /// Web→C# 通用 task 桥。把 message 透传到 MessageRouter，
        /// 异步响应通过 PostToWeb 回送到 JS（前端按 callId 匹配）。
        /// </summary>
        private void HandleWebTaskMessage(JObject parsed, string json)
        {
            JToken callIdToken = parsed != null ? parsed["callId"] : null;
            string taskName = parsed != null ? parsed.Value<string>("task") : null;
            if (string.IsNullOrEmpty(taskName))
            {
                LogManager.Log("[WebTask] missing task field");
                return;
            }
            if (!IsWebTaskRouterIngressAllowed(taskName) && !IsLutLabIngressAllowed(taskName))
            {
                // Everything outside the positive Web-origin list belongs to another authority
                // boundary (socket, HTTP or Host). Never pass it into the shared MessageRouter.
                LogManager.Log(
                    "[WebTask] rejected non-Web-origin task: "
                    + taskName);
                return;
            }
            if (string.Equals(taskName, "loot_request", StringComparison.Ordinal))
            {
                // Dedicated Web-origin boundary. Registering loot_request in MessageRouter would
                // also expose it to Flash/socket and HTTP paths, erasing the source distinction.
                if (_lootTask != null) _lootTask.HandleWebRequest(parsed);
                else LogManager.Log("event=loot_request_dropped reason=task_unavailable");
                return;
            }
            if (_taskRouter == null)
            {
                LogManager.Log("[WebTask] no router injected, dropping: " + json);
                return;
            }
            try
            {
                string syncResult = _taskRouter.ProcessMessage(json, delegate(string asyncResp)
                {
                    PostTaskResultToWeb(taskName, callIdToken, asyncResp);
                });
                if (syncResult != null)
                    PostTaskResultToWeb(taskName, callIdToken, syncResult);
            }
            catch (Exception ex)
            {
                LogManager.Log("[WebTask] " + taskName + " threw: " + ex.Message);
            }
        }

        /// <summary>通讯终端设置页的「启动游戏时自动启动终端」开关；只接受当前面板文档本身的消息。</summary>
        private void HandleRagChatAutoStart(JObject parsed, string source)
        {
            if (!CanAcceptPanelDocumentMessages || !_panelMode) return;
            if (!string.Equals(source, _webView?.Source?.AbsoluteUri, StringComparison.OrdinalIgnoreCase))
            {
                LogManager.Log("[RagTerminal] autostart message rejected source=" + (source ?? "<null>"));
                return;
            }
            if (parsed?["enabled"]?.Type != JTokenType.Boolean) return;
            CF7Launcher.Config.UserPrefs prefs = _userPrefs;
            if (prefs == null) return;
            prefs.RagTerminalAutoStart = parsed.Value<bool>("enabled");
            bool saved = prefs.Save();
            LogManager.Log("event=rag_terminal_autostart_set enabled=" + prefs.RagTerminalAutoStart
                + " saved=" + saved);
        }

        internal static bool IsWebTaskRouterIngressAllowed(
            string taskName)
        {
            // Positive Web-origin authority list. loot_request is routed directly below and is
            // intentionally absent from MessageRouter; font_pack 与 doll_bake_result
            // （纸娃娃烘焙回传，DollBakeTask 内有 key 白名单与 PNG 魔数校验）是通用 Web task。
            return string.Equals(
                    taskName,
                    "font_pack",
                    StringComparison.Ordinal)
                || string.Equals(
                    taskName,
                    "doll_bake_result",
                    StringComparison.Ordinal)
                || string.Equals(
                    taskName,
                    "dialogue_portrait_result",
                    StringComparison.Ordinal)
                || string.Equals(
                    taskName,
                    "loot_request",
                    StringComparison.Ordinal);
        }

        // LUT 实验室（dev 面板）：lutlab 两条 task 按名放行进入 MessageRouter；
        // 不进静态 Web-origin 白名单（该白名单语义不变）。
        internal static bool IsLutLabIngressAllowed(string taskName)
        {
            return LutLabTask.IsLutLabTaskName(taskName);
        }

        private void PostTaskResultToWeb(string taskName, JToken callIdToken, string resultJson)
        {
            try
            {
                JObject wrap;
                if (string.IsNullOrEmpty(resultJson))
                {
                    wrap = new JObject();
                    wrap["success"] = true;
                }
                else
                {
                    try { wrap = JObject.Parse(resultJson); }
                    catch { wrap = new JObject(); wrap["raw"] = resultJson; }
                }
                wrap["type"] = "taskResult";
                wrap["task"] = taskName;
                if (callIdToken != null) wrap["callId"] = callIdToken;
                PostToWeb(wrap.ToString(Newtonsoft.Json.Formatting.None));
            }
            catch (Exception ex)
            {
                LogManager.Log("[WebTask] post result failed: " + ex.Message);
            }
        }

        private void HandleLootVisualClose(JObject parsed)
        {
            string activePanel = _panelHost != null ? _panelHost.ActivePanelName : null;
            string activeInstance = _panelHost != null ? _panelHost.ActivePanelInstanceId : null;
            string reason;
            string envelopeInstance;
            if (!TryNormalizeLootVisualCloseEnvelope(parsed, out reason,
                    out envelopeInstance) || _lootPanelCoordinator == null)
            {
                LogManager.Log("event=loot_visual_close_rejected reason=invalid_envelope");
                return;
            }
            if (reason == "terminal" || reason == "suspended")
            {
                if (!_lootPanelCoordinator.IsAuthorityVisualCloseKnownExact(
                        envelopeInstance, reason))
                {
                    LogManager.Log("event=loot_visual_close_rejected reason="
                        + reason + "_unproven");
                    return;
                }
                bool stillActive = _lootPanelCoordinator.IsAuthorityVisualCloseActiveExact(
                    envelopeInstance, reason);
                if (stillActive
                    && _lootPanelCoordinator
                        .IsRewardInboxReplacementPendingExact(
                            envelopeInstance))
                {
                    LogManager.Log(
                        "event=loot_visual_close_consumed reason="
                        + reason
                        + " replacement=pending");
                    return;
                }
                if (stillActive)
                    _lootPanelCoordinator.RetryAuthorityVisualCloseExact(
                        envelopeInstance, reason);
                LogManager.Log("event=loot_visual_close_consumed reason="
                    + (stillActive ? reason : reason + "_already_closed"));
                return;
            }
            if (activePanel != "loot" || activeInstance != envelopeInstance
                || !_lootPanelCoordinator.IsActiveVisualExact(envelopeInstance, false))
            {
                LogManager.Log("event=loot_visual_close_rejected reason=stale_instance");
                return;
            }
            _lootPanelCoordinator.ForceDetach("web_mount_failed");
            LogManager.Log("event=loot_visual_close_consumed reason=force_detach");
        }

        private bool HasExactActivePanelOwnerBinding(
            JObject parsed,
            string expectedPanel)
        {
            string activePanel = _panelHost != null
                ? _panelHost.ActivePanelName
                : null;
            string activePanelInstanceId = _panelHost != null
                ? _panelHost.ActivePanelInstanceId
                : null;
            return HasExactPanelOwnerBinding(
                parsed,
                expectedPanel,
                activePanel,
                activePanelInstanceId);
        }

        private void TryHandleSettingsPanelClose(JObject parsed)
        {
            string activeName = _panelHost != null
                ? _panelHost.ActivePanelName : null;
            string activeInstance = _panelHost != null
                ? _panelHost.ActivePanelInstanceId : null;
            if (_panelHost == null || _settingsTask == null
                || !HasOnlyObjectKeys(parsed,
                    new[] { "type", "panel", "cmd", "panelInstanceId" })
                || activeName != "settings"
                || string.IsNullOrEmpty(activeInstance)
                || !HasExactStringValue(parsed["panelInstanceId"], activeInstance))
            {
                LogManager.Log(
                    "[SettingsTask] rejected stale/malformed close envelope");
                return;
            }
            bool closeQueued = _panelHost.TryClosePanelExact(
                "settings", activeInstance, false,
                delegate(bool closed)
                {
                    if (!closed) return;
                    _settingsTask.HandleAuthoritativePanelClosed(activeInstance);
                    CommitAcceptedPanelCloseEffects("settings", false, false);
                });
            if (!closeQueued)
                LogManager.Log(
                    "[SettingsTask] exact Host close was not queued");
        }

        private void TryHandleExactPanelClose(
            JObject parsed, string panelName, string logScope)
        {
            string activeName = _panelHost != null
                ? _panelHost.ActivePanelName : null;
            string activeInstance = _panelHost != null
                ? _panelHost.ActivePanelInstanceId : null;
            if (_panelHost == null
                || !IsValidExactPanelCloseEnvelope(
                    parsed, panelName, activeName, activeInstance))
            {
                LogManager.Log(
                    "[" + logScope
                    + "] rejected stale/malformed exact close envelope");
                return;
            }
            bool closeQueued = _panelHost.TryClosePanelExact(
                panelName, activeInstance, false,
                delegate(bool closed)
                {
                    if (!closed)
                    {
                        LogManager.Log(
                            "[" + logScope
                            + "] stale exact close ignored after replacement");
                        return;
                    }
                    CommitAcceptedPanelCloseEffects(panelName, false, false);
                });
            if (!closeQueued)
                LogManager.Log(
                    "[" + logScope + "] exact Host close was not queued");
        }

        private void TryHandleWarlordPanelClose(JObject parsed)
        {
            string activeName = _panelHost != null
                ? _panelHost.ActivePanelName : null;
            string activeInstance = _panelHost != null
                ? _panelHost.ActivePanelInstanceId : null;
            if (_panelHost == null
                || !IsValidExactPanelCloseEnvelope(
                    parsed, "warlord", activeName, activeInstance))
            {
                LogManager.Log(
                    "[Warlord] rejected stale/malformed exact close envelope");
                return;
            }

            WarlordStageTask stageTask = _warlordStageTask;
            if (stageTask != null
                && stageTask.OwnsPanelInstance(activeInstance))
            {
                WarlordStageTask.PreparedTerminal prepared;
                string rejectionReason;
                WarlordStageTask.TerminalPrepareDisposition disposition =
                    stageTask.TryPrepareSuspendedClose(
                        activeInstance,
                        out prepared,
                        out rejectionReason);
                if (disposition
                    == WarlordStageTask.TerminalPrepareDisposition.Prepared)
                {
                    QueueWarlordStageTerminalClose(prepared);
                }
                else
                {
                    LogManager.Log(
                        "event=warlord_stage_close_rejected disposition="
                        + disposition.ToString().ToLowerInvariant()
                        + " reason="
                        + (rejectionReason ?? "duplicate"));
                }
                return;
            }

            bool closeQueued = _panelHost.TryClosePanelExact(
                "warlord", activeInstance, false,
                delegate(bool closed)
                {
                    if (!closed)
                    {
                        LogManager.Log(
                            "[Warlord] stale exact close ignored after replacement");
                        return;
                    }
                    // Warlord terminal close has no hidden Phase-C navigation policy.
                    // Outer GameStage settlement and explicit player navigation keep
                    // their own authorities; this close only retires UI and pause state.
                    CommitAcceptedPanelCloseEffects("warlord", false, false);
                });
            if (!closeQueued)
                LogManager.Log(
                    "[Warlord] exact Host close was not queued");
        }

        private void TryHandleWarlordStageTerminal(JObject parsed)
        {
            WarlordStageTask task = _warlordStageTask;
            string activeName = _panelHost != null
                ? _panelHost.ActivePanelName : null;
            string activeInstance = _panelHost != null
                ? _panelHost.ActivePanelInstanceId : null;
            if (task == null || _panelHost == null)
            {
                LogManager.Log(
                    "event=warlord_stage_terminal_rejected reason=host_unavailable");
                return;
            }

            WarlordStageTask.PreparedTerminal prepared;
            string rejectionReason;
            WarlordStageTask.TerminalPrepareDisposition disposition =
                task.TryPrepareWebTerminal(
                    parsed,
                    activeName,
                    activeInstance,
                    out prepared,
                    out rejectionReason);
            if (disposition
                == WarlordStageTask.TerminalPrepareDisposition.Prepared)
            {
                QueueWarlordStageTerminalClose(prepared);
                return;
            }

            LogManager.Log(
                "event=warlord_stage_terminal_rejected disposition="
                + disposition.ToString().ToLowerInvariant()
                + " reason=" + (rejectionReason ?? "duplicate"));
        }

        private void TryHandleWarlordBattleResumeApplied(JObject parsed)
        {
            WarlordStageTask task = _warlordStageTask;
            string activeName = _panelHost != null
                ? _panelHost.ActivePanelName : null;
            string activeInstance = _panelHost != null
                ? _panelHost.ActivePanelInstanceId : null;
            string rejectionReason = null;
            bool accepted = task != null
                && task.TryAcceptBattleResumeApplied(
                    parsed,
                    activeName,
                    activeInstance,
                    out rejectionReason);
            LogManager.Log(
                "event=warlord_battle_resume_applied disposition="
                + (accepted ? "accepted" : "rejected")
                + " reason="
                + (accepted ? "none" : rejectionReason ?? "host_unavailable"));
            if (accepted && _warlordPresentationProbeGeneration != _panelSessionGeneration)
            {
                _warlordPresentationProbeGeneration = _panelSessionGeneration;
                _ = TraceWarlordPresentationAsync(activeInstance, _panelSessionGeneration);
            }
        }

        private bool IsCurrentWarlordPresentation(string instanceId, long generation)
        {
            return !_disposed && _panelMode && _webView?.CoreWebView2 != null
                && generation == _panelSessionGeneration
                && _panelHost?.ActivePanelName == "warlord"
                && string.Equals(_panelHost.ActivePanelInstanceId, instanceId,
                    StringComparison.Ordinal);
        }

        // One metadata-only sample after strategic apply. Never a success gate,
        // screenshot, polling loop, business retry or scene reconstruction.
        private async System.Threading.Tasks.Task TraceWarlordPresentationAsync(
            string instanceId, long generation)
        {
            try
            {
                await System.Threading.Tasks.Task.Delay(150);
                if (!IsCurrentWarlordPresentation(instanceId, generation)) return;
                var probe = _webView.CoreWebView2.ExecuteScriptAsync(
                    "window.WarlordPanelDiagnostics ? WarlordPanelDiagnostics.read() : null");
                var completed = await System.Threading.Tasks.Task.WhenAny(
                    probe, System.Threading.Tasks.Task.Delay(1500));
                if (!IsCurrentWarlordPresentation(instanceId, generation)) return;
                string sample = completed == probe ? await probe : "timeout";
                if (sample != null && sample.Length > 8192) sample = "oversize";
                LogManager.Log("event=warlord_presentation_sample generation="
                    + generation + " instance=" + instanceId
                    + " " + DescribeWebViewController() + " dom=" + sample);
            }
            catch (Exception ex)
            {
                if (IsCurrentWarlordPresentation(instanceId, generation))
                    LogManager.Log("event=warlord_presentation_sample error="
                        + ex.GetType().Name);
            }
        }

        private void QueueWarlordStageTerminalClose(
            WarlordStageTask.PreparedTerminal prepared)
        {
            WarlordStageTask task = _warlordStageTask;
            if (task == null || _panelHost == null || prepared == null)
            {
                if (task != null && prepared != null)
                    task.FreezePreparedCloseUnknown(
                        prepared,
                        "stage.close-host-unavailable");
                return;
            }

            bool queued = _panelHost.TryCloseTrackedPanelExact(
                "warlord",
                prepared.PanelInstanceId,
                delegate(bool closed)
                {
                    if (!closed)
                    {
                        task.FreezePreparedCloseUnknown(
                            prepared,
                            "stage.exact-close-failed");
                        return;
                    }

                    try
                    {
                        // Stage mode owns neither Phase C return-base state nor the
                        // arena return command. It only releases the generic pause.
                        CommitAcceptedPanelCloseEffects(
                            "warlord",
                            false,
                            false);
                    }
                    catch (Exception ex)
                    {
                        LogManager.Log(
                            "event=warlord_stage_close_effects_failed type="
                            + ex.GetType().Name);
                    }
                    // The exact tracked visual is now retired. Only this proof is
                    // allowed to commit the previously prepared outer terminal.
                    task.CommitPreparedTerminal(prepared);
                });
            if (!queued)
            {
                task.FreezePreparedCloseUnknown(
                    prepared,
                    "stage.exact-close-not-queued");
            }
        }

        private void HandleWarlordBattleStart(JObject parsed)
        {
            string activeName = _panelHost != null
                ? _panelHost.ActivePanelName : null;
            string activeInstance = _panelHost != null
                ? _panelHost.ActivePanelInstanceId : null;
            if (_panelHost == null || activeName != "warlord"
                || string.IsNullOrEmpty(activeInstance)
                || !string.Equals(
                    parsed.Value<string>("panelInstanceId"),
                    activeInstance,
                    StringComparison.Ordinal))
            {
                RespondPanelDomainError(parsed, "panel_instance_expired");
                return;
            }
            if (_warlordBattleTask == null)
            {
                RespondPanelDomainError(parsed, "warlord_as2_unavailable");
                return;
            }

            WarlordBattleTask.PreparedBattle prepared;
            string outerRunId = null;
            JObject playerAvatarPortrait = null;
            JObject stageOuterBinding = null;
            bool stageOwned = false;
            if (_warlordStageTask != null
                && _warlordStageTask.OwnsPanelInstance(activeInstance))
            {
                stageOwned = true;
                if (!_warlordStageTask.TryGetActiveOuterRunId(
                        activeInstance,
                        out outerRunId)
                    || !_warlordStageTask.TryGetActivePlayerAvatarPortrait(
                        activeInstance,
                        out playerAvatarPortrait)
                    || !_warlordStageTask.TryGetActiveBinding(
                        activeInstance,
                        out stageOuterBinding))
                {
                    RespondPanelDomainError(
                        parsed,
                        "warlord_outer_run_unavailable");
                    return;
                }
                if (!_warlordStageTask.IsPanelReadyForGameplay(
                        activeInstance))
                {
                    RespondPanelDomainError(
                        parsed,
                        "stage_resume_apply_pending");
                    return;
                }
            }
            JObject response = _warlordBattleTask.Prepare(
                parsed,
                activeInstance,
                outerRunId,
                stageOuterBinding,
                playerAvatarPortrait,
                out prepared);
            PostToWeb(response.ToString(Newtonsoft.Json.Formatting.None));
            if (response.Value<bool?>("success") != true || prepared == null)
            {
                LogManager.Log(
                    "event=warlord_battle_prepare_rejected reason="
                    + (response.Value<string>("error") ?? "prepared_unavailable"));
                return;
            }

            string stageHandoffToken = null;
            if (stageOwned && !_warlordStageTask.TryPermitBattleHandoffClose(
                    activeInstance, stageOuterBinding, out stageHandoffToken))
            {
                _warlordBattleTask.CancelPrepared(
                    prepared, "stage_handoff_close_not_permitted");
                RespondPanelDomainError(parsed, "stage_handoff_close_not_permitted");
                return;
            }
            if (stageOwned) prepared.StageHandoffToken = stageHandoffToken;
            bool stageHandoffCommitted = false;

            bool closeQueued = stageOwned
                ? _panelHost.TryClosePanelExact(
                "warlord",
                activeInstance,
                false,
                delegate
                {
                    stageHandoffCommitted = _warlordStageTask.TryCommitBattleHandoffClose(
                        activeInstance,
                        stageOuterBinding,
                        stageHandoffToken);
                    return stageHandoffCommitted;
                },
                delegate
                {
                    // The execution gate already consumed the one-shot Host capability
                    // atomically.  Keep PanelHost's commit callback no-fail and side-effect
                    // free so a transport race cannot authorize DoClose after a failed commit.
                },
                delegate(bool closed)
                {
                    if (!closed)
                    {
                        if (stageOwned)
                        {
                            if (stageHandoffCommitted)
                            {
                                // DoClose failed after the Host capability was consumed.
                                // It cannot safely revert to a live panel or start AS2;
                                // freeze the outer stage and leave the Web battle cancelled.
                                _warlordStageTask.FreezeBattleResumeUnknown(
                                    stageOuterBinding,
                                    activeInstance,
                                    stageHandoffToken,
                                    "stage.battle-handoff-close-failed");
                            }
                            else
                            {
                                _warlordStageTask.CancelBattleHandoffClosePermit(
                                    activeInstance, stageOuterBinding, stageHandoffToken);
                            }
                        }
                        if (_warlordBattleTask.CancelPrepared(
                            prepared, "exact_visual_close_superseded"))
                        {
                            PostToWeb(new JObject
                            {
                                ["success"] = false,
                                ["ok"] = false,
                                ["type"] = "panel_resp",
                                ["panel"] = "warlord",
                                ["cmd"] = "battle_start",
                                ["callId"] = prepared.WebCallId,
                                ["error"] = "exact_visual_close_superseded",
                                ["message"] = "军阀演习实例已被替换；真实战斗未启动。"
                            }.ToString(Newtonsoft.Json.Formatting.None));
                        }
                        return;
                    }

                    // The single AS2 Action admission command releases the exact Web-panel
                    // pause lease before it asks StageManager to enter the encounter.  Sending a
                    // separate webPanelUnpause here recreates the one-of-two packet cliff that
                    // caused the r11 sustained-battle freeze.
                    CommitAcceptedPanelCloseEffects(
                        "warlord",
                        false,
                        true);
                    _warlordBattleTask.StartPrepared(prepared);
                })
                : _panelHost.TryClosePanelExact(
                    "warlord",
                    activeInstance,
                    false,
                    delegate(bool closed)
                    {
                        if (!closed)
                        {
                            if (_warlordBattleTask.CancelPrepared(
                                prepared, "exact_visual_close_superseded"))
                            {
                                PostToWeb(new JObject
                                {
                                    ["success"] = false,
                                    ["ok"] = false,
                                    ["type"] = "panel_resp",
                                    ["panel"] = "warlord",
                                    ["cmd"] = "battle_start",
                                    ["callId"] = prepared.WebCallId,
                                    ["error"] = "exact_visual_close_superseded",
                                    ["message"] = "军阀演习实例已被替换；真实战斗未启动。"
                                }.ToString(Newtonsoft.Json.Formatting.None));
                            }
                            return;
                        }

                        // Pause release and Action admission are one AS2 command; see the
                        // stage-owned branch above.
                        CommitAcceptedPanelCloseEffects("warlord", false, true);
                        _warlordBattleTask.StartPrepared(prepared);
                    });
            if (!closeQueued)
            {
                if (stageOwned)
                    _warlordStageTask.CancelBattleHandoffClosePermit(
                        activeInstance, stageOuterBinding, stageHandoffToken);
                if (_warlordBattleTask.CancelPrepared(
                    prepared, "exact_visual_close_not_queued"))
                {
                    PostToWeb(new JObject
                    {
                        ["success"] = false,
                        ["ok"] = false,
                        ["type"] = "panel_resp",
                        ["panel"] = "warlord",
                        ["cmd"] = "battle_start",
                        ["callId"] = prepared.WebCallId,
                        ["error"] = "exact_visual_close_not_queued",
                        ["message"] = "Host 无法关闭当前军阀演习实例；真实战斗未启动。"
                    }.ToString(Newtonsoft.Json.Formatting.None));
                }
                LogManager.Log(
                    "[Warlord] AS2 handoff exact close was not queued");
            }
        }

        private void HandlePanelMessage(string json)
        {
            JObject parsed;
            try { parsed = JObject.Parse(json); } catch { LogManager.Log("[Panel] JSON parse failed"); return; }
            string cmd = parsed.Value<string>("cmd");
            if (cmd == null) { LogManager.Log("[Panel] cmd is null"); return; }
            string logCmd = AuthorityLogFormatter.FormatOperation(cmd);
            if (!CanAcceptPanelDocumentMessages)
            {
                LogManager.Log(
                    "[Panel] rejected message from a non-ready Web document cmd="
                    + logCmd);
                return;
            }
            if (HasExactStringValue(parsed["panel"], "stage-film"))
            {
                HandleStageFilmMessage(parsed);
                return;
            }
            if (cmd == "stageReturnSnapshot" || cmd == "stageReturnConfirm")
            {
                if (!HasExactActivePanelOwnerBinding(parsed, "tasks"))
                    RespondPanelDomainError(parsed, "panel_instance_expired");
                else if (_taskTask == null)
                    RespondPanelDomainError(parsed, "task_unavailable");
                else _taskTask.HandleWebRequest(cmd, parsed);
                return;
            }
            string messagePanel = parsed.Value<string>("panel");
            string messagePanelInstanceId =
                parsed.Value<string>("panelInstanceId");
            // flat 导航信封是 crafting↔npcshop 的无 domain 专用通道（crafting-runtime.js
            // 不携带 domain）。tablet 等受管域的同名域命令（如 tablet 联络页的
            // open_npc_shop → tabletOpenNpcShop）带 domain 字段，必须放行去各自
            // domain 路由，否则被此分支吞掉后无回包（Web 侧 client_timeout）。
            bool materialShopFlatNavigation =
                parsed["domain"] == null
                && (cmd == "open_npc_shop"
                || cmd == "open_procurement_shop"
                || cmd == "open_procurement_kshop"
                || cmd == "return_crafting_materials"
                || cmd == "return_crafting_recipe");
            if (cmd != "close"
                && !materialShopFlatNavigation
                && IsInventoryOwnerPanel(messagePanel)
                && !_panelRequestOwnerLifecycle.IsAdmittedExact(
                    messagePanel,
                    messagePanelInstanceId))
            {
                LogManager.Log(
                    "[Panel] rejected message from a sealed/expired owner panel="
                    + (messagePanel ?? "<missing>")
                    + " instance="
                    + (messagePanelInstanceId ?? "<missing>"));
                if (!string.IsNullOrEmpty(
                        parsed.Value<string>("callId")))
                {
                    RespondPanelDomainError(
                        parsed,
                        "panel_instance_expired");
                }
                return;
            }
            if (cmd == "close" && parsed.Value<string>("panel") == "loot")
            {
                HandleLootVisualClose(parsed);
                return;
            }
            if (cmd == "close" && messagePanel == "bookshelf" && _bookshelfTask?.IsReturning == true)
                return;
            if (ShouldRejectLegacyPetsClose(parsed)
                || ShouldRejectLegacyMercsClose(parsed))
            {
                LogManager.Log(
                    "[Team] rejected legacy child close; team exact owner required");
                return;
            }
            string hostActivePanel = _panelHost != null
                ? _panelHost.ActivePanelName
                : null;
            bool characterBuildRecoveryBarrier =
                _characterBuildTask != null
                && _characterBuildTask
                    .RequiresDetachRecovery;
            if (ShouldRejectForeignPanelClose(
                parsed,
                hostActivePanel,
                characterBuildRecoveryBarrier))
            {
                LogManager.Log(
                    "event=foreign_panel_close_rejected panel="
                    + (parsed.Value<string>("panel")
                        ?? "<missing>")
                    + " active="
                    + (hostActivePanel ?? "<none>")
                    + " characterBuildRecoveryBarrier="
                    + characterBuildRecoveryBarrier);
                return;
            }
            if (cmd == "close"
                && string.Equals(
                    messagePanel,
                    "npcshop",
                    StringComparison.Ordinal))
            {
                bool validOuterClose = MaterialShopNavigationCoordinator
                    .IsValidNpcShopOuterCloseEnvelope(parsed);
                bool validSystemFailureClose =
                    MaterialShopNavigationCoordinator
                        .IsValidNpcShopSystemFailureCloseEnvelope(parsed);
                if (!validOuterClose && !validSystemFailureClose)
                {
                    LogManager.Log(
                        "[NpcShopTask] rejected malformed close envelope");
                    return;
                }
                if (_materialShopNavigationCoordinator != null
                    && _materialShopNavigationCoordinator
                        .TryHandleMaterialRouteOuterClose(
                            parsed,
                            delegate
                            {
                                CommitAcceptedPanelCloseEffects(
                                    "npcshop",
                                    false,
                                    false);
                            }))
                {
                    return;
                }
            }
            LogManager.Log(FormatPanelEnvelopeLog(cmd, json));
            // 同 materialShopFlatNavigation 的 domain 豁免：受管域同名命令放行
            if (parsed["domain"] == null
                && (cmd == "open_npc_shop" || cmd == "open_procurement_shop"
                || cmd == "open_procurement_kshop"))
            {
                if (_materialShopNavigationCoordinator != null)
                {
                    _materialShopNavigationCoordinator
                        .HandleForward(parsed);
                }
                else if (HasExactActivePanelOwnerBinding(
                    parsed, "crafting")
                    && MaterialShopNavigationCoordinator
                        .HasValidFailureCorrelation(parsed))
                {
                    RespondMaterialShopNavigationError(
                        parsed,
                        (MaterialShopNavigationCoordinator
                            .IsValidForwardEnvelope(parsed)
                            || MaterialShopNavigationCoordinator
                                .IsValidProcurementForwardEnvelope(parsed)
                            || MaterialShopNavigationCoordinator
                                .IsValidProcurementKShopForwardEnvelope(parsed))
                                ? "navigation_unavailable"
                                : "invalid_payload");
                }
                return;
            }
            if (parsed["domain"] == null
                && (cmd == "return_crafting_materials" || cmd == "return_crafting_recipe"))
            {
                if (_materialShopNavigationCoordinator != null)
                {
                    _materialShopNavigationCoordinator
                        .HandleReverse(parsed);
                }
                else if (HasExactActivePanelOwnerBinding(
                    parsed, messagePanel == "kshop" ? "kshop" : "npcshop")
                    && MaterialShopNavigationCoordinator
                        .HasValidFailureCorrelation(parsed))
                {
                    RespondMaterialShopNavigationError(
                        parsed,
                        (MaterialShopNavigationCoordinator
                            .IsValidReverseEnvelope(parsed)
                            || MaterialShopNavigationCoordinator
                                .IsValidRecipeReverseEnvelope(parsed)
                            || MaterialShopNavigationCoordinator
                                .IsValidKShopRecipeReverseEnvelope(parsed))
                                ? "navigation_unavailable"
                                : "invalid_payload");
                }
                return;
            }
            if (cmd == "switch_manage" || cmd == "switch_trainer")
            {
                string activeName = _panelHost != null ? _panelHost.ActivePanelName
                    : null;
                string activeInstance = _panelHost != null ? _panelHost.ActivePanelInstanceId
                    : null;
                bool valid = cmd == "switch_manage"
                    ? IsValidSkillManageSwitchEnvelope(parsed, activeName, activeInstance)
                    : IsValidSkillTrainerSwitchEnvelope(parsed, activeName, activeInstance);
                string focusSkillKey = parsed["payload"] is JObject switchPayload
                    ? switchPayload.Value<string>("focusSkillKey") : null;
                bool rebound = valid && (cmd == "switch_manage"
                    ? _commandRouter != null && _commandRouter.RebindSkillsToManage(activeInstance, focusSkillKey)
                    : _commandRouter != null && _commandRouter.RebindSkillsToTrainer(activeInstance, focusSkillKey));
                if (!rebound)
                {
                    LogManager.Log("[SkillTask] rejected stale/malformed " + logCmd + " envelope");
                }
                return;
            }
            string domain = parsed["domain"] != null
                    && parsed["domain"].Type == JTokenType.String
                ? parsed["domain"].Value<string>()
                : null;
            PanelDomainRoute domainRoute = ResolvePanelDomainRouteFromEnvelope(
                cmd,
                parsed);
            if (domainRoute == PanelDomainRoute.Inventory)
            {
                string activeName = _panelHost != null ? _panelHost.ActivePanelName
                    : null;
                string activeInstance = _panelHost != null ? _panelHost.ActivePanelInstanceId
                    : null;
                bool hasInventoryContext =
                    HasInventoryPayloadContext(parsed);
                if (hasInventoryContext)
                {
                    if (!IsActiveCharacterBuildPanel(
                        activeName, activeInstance, parsed))
                    {
                        RespondPanelDomainError(
                            parsed, "panel_instance_expired");
                        return;
                    }
                    if (cmd == "discard")
                    {
                        JObject discardSource;
                        long discardGeneration;
                        if (!TryValidateCharacterBuildCandidateDiscardEnvelope(
                            parsed,
                            activeName,
                            activeInstance,
                            out discardSource,
                            out discardGeneration))
                        {
                            RespondPanelDomainError(parsed, "invalid_payload");
                            return;
                        }
                        if (_characterBuildTask == null)
                        {
                            RespondPanelDomainError(
                                parsed, "loadout_unavailable");
                            return;
                        }
                        JObject normalizedDiscardSource;
                        Action revokeOnAdmit;
                        string denyError;
                        if (!_characterBuildTask.TryAuthorizeCandidateDiscard(
                            activeInstance,
                            discardGeneration,
                            discardSource,
                            out normalizedDiscardSource,
                            out revokeOnAdmit,
                            out denyError))
                        {
                            RespondPanelDomainError(
                                parsed, denyError ?? "stale_state");
                            return;
                        }
                        if (_inventoryTask == null)
                        {
                            RespondPanelDomainError(
                                parsed, "inventory_unavailable");
                            return;
                        }
                        var trustedDiscard = new JObject
                        {
                            ["type"] = "panel",
                            ["panel"] = "workbench",
                            ["domain"] = "inventory",
                            ["cmd"] = "discard",
                            ["callId"] = parsed["callId"].DeepClone(),
                            ["panelInstanceId"] = activeInstance,
                            ["payload"] = new JObject
                            {
                                ["v"] = 1,
                                ["source"] = normalizedDiscardSource
                            }
                        };
                        LogManager.Log(
                            "[Panel] Routing Character candidate discard through InventoryTask");
                        _inventoryTask.HandleCharacterCandidateDiscard(
                            trustedDiscard, revokeOnAdmit);
                        return;
                    }
                    if (cmd == "snapshot")
                    {
                        long reconcileGeneration;
                        if (!TryValidateCharacterBuildCandidateReconcileSnapshotEnvelope(
                            parsed,
                            activeName,
                            activeInstance,
                            out reconcileGeneration))
                        {
                            RespondPanelDomainError(parsed, "invalid_payload");
                            return;
                        }
                        if (_characterBuildTask == null)
                        {
                            RespondPanelDomainError(
                                parsed, "loadout_unavailable");
                            return;
                        }
                        if (!_characterBuildTask.CanAdmitCandidateReconcileSnapshot(
                            activeInstance, reconcileGeneration))
                        {
                            RespondPanelDomainError(parsed, "stale_state");
                            return;
                        }
                        if (_inventoryTask == null)
                        {
                            RespondPanelDomainError(
                                parsed, "inventory_unavailable");
                            return;
                        }
                        var trustedReconcile = new JObject
                        {
                            ["type"] = "panel",
                            ["panel"] = "workbench",
                            ["domain"] = "inventory",
                            ["cmd"] = "snapshot",
                            ["callId"] = parsed["callId"].DeepClone(),
                            ["panelInstanceId"] = activeInstance,
                            ["payload"] = new JObject
                            {
                                ["v"] = 1,
                                ["requests"] = new JArray
                                {
                                    new JObject
                                    {
                                        ["containerId"] = "背包",
                                        ["offset"] = 0,
                                        ["limit"] = 50
                                    }
                                }
                            }
                        };
                        LogManager.Log(
                            "[Panel] Routing Character candidate reconcile snapshot through InventoryTask");
                        _inventoryTask.HandleWebRequest("snapshot", trustedReconcile);
                        return;
                    }
                    JObject envelopeSource;
                    long sessionGeneration;
                    if (!TryValidateCharacterBuildCandidateTooltipEnvelope(
                        parsed,
                        activeName,
                        activeInstance,
                        out envelopeSource,
                        out sessionGeneration))
                    {
                        RespondPanelDomainError(parsed, "invalid_payload");
                        return;
                    }
                    if (_characterBuildTask == null)
                    {
                        RespondPanelDomainError(
                            parsed, "loadout_unavailable");
                        return;
                    }
                    JObject normalizedSource;
                    Func<bool> completionFence;
                    if (!_characterBuildTask.TryCaptureCandidateTooltipFence(
                        activeInstance,
                        sessionGeneration,
                        envelopeSource,
                        out normalizedSource,
                        out completionFence))
                    {
                        RespondPanelDomainError(parsed, "stale_state");
                        return;
                    }
                    if (_inventoryTask == null)
                    {
                        RespondPanelDomainError(
                            parsed, "inventory_unavailable");
                        return;
                    }
                    var trustedRequest = new JObject
                    {
                        ["type"] = "panel",
                        ["panel"] = "workbench",
                        ["domain"] = "inventory",
                        ["cmd"] = "tooltip",
                        ["callId"] = parsed["callId"].DeepClone(),
                        ["panelInstanceId"] = activeInstance,
                        ["payload"] = new JObject
                        {
                            ["v"] = 1,
                            ["source"] = normalizedSource
                        }
                    };
                    LogManager.Log(
                        "[Panel] Routing Character candidate tooltip through InventoryTask");
                    _inventoryTask.HandleCharacterCandidateTooltip(
                        trustedRequest, completionFence);
                    return;
                }
                if (activeName == "loot" || parsed.Value<string>("panel") == "loot")
                {
                    bool exactLootInventory = IsValidLootInventoryEnvelope(
                            parsed, activeName, activeInstance)
                        && _lootPanelCoordinator != null
                        && _lootPanelCoordinator.IsBoundVisualExact(activeInstance);
                    if (!exactLootInventory)
                    {
                        LogManager.Log("[InventoryTask] rejected stale/malformed loot organizer envelope");
                        RespondPanelDomainError(parsed, "panel_instance_expired");
                        return;
                    }
                }
                else
                {
                    if (!HasExactInventoryOwnerBinding(
                            parsed, activeName, activeInstance))
                    {
                        LogManager.Log(
                            "[InventoryTask] rejected expired/foreign owner envelope");
                        RespondPanelDomainError(
                            parsed, "panel_instance_expired");
                        return;
                    }
                    if (!IsValidInventoryOwnerEnvelope(
                            parsed, activeName, activeInstance))
                    {
                        LogManager.Log(
                            "[InventoryTask] rejected malformed owner envelope");
                        RespondPanelDomainError(parsed, "invalid_payload");
                        return;
                    }
                }
                LogManager.Log("[Panel] Routing domain=inventory cmd=" + logCmd
                    + " to InventoryTask, _inventoryTask=" + (_inventoryTask != null ? "ok" : "NULL"));
                if (_inventoryTask != null) _inventoryTask.HandleWebRequest(cmd, parsed);
                else RespondPanelDomainError(parsed, "inventory_unavailable");
                return;
            }
            if (domainRoute == PanelDomainRoute.NpcShop)
            {
                if (!HasExactActivePanelOwnerBinding(parsed, "npcshop"))
                {
                    LogManager.Log(
                        "[NpcShopTask] rejected expired/foreign owner envelope");
                    RespondPanelDomainError(
                        parsed, "panel_instance_expired");
                    return;
                }
                LogManager.Log("[Panel] Routing domain=npcshop cmd=" + logCmd
                    + " to NpcShopTask, _npcShopTask=" + (_npcShopTask != null ? "ok" : "NULL"));
                if (_npcShopTask != null) _npcShopTask.HandleWebRequest(cmd, parsed);
                else RespondPanelDomainError(parsed, "npcshop_unavailable");
                return;
            }
            if (domainRoute == PanelDomainRoute.Tablet)
            {
                if (!HasExactActivePanelOwnerBinding(parsed, "tablet"))
                {
                    LogManager.Log(
                        "[TabletTask] rejected expired/foreign owner envelope");
                    RespondPanelDomainError(
                        parsed, "panel_instance_expired");
                    return;
                }
                if (_tabletTask != null) _tabletTask.HandleWebRequest(parsed);
                else RespondPanelDomainError(parsed, "tablet_unavailable");
                return;
            }
            if (domainRoute == PanelDomainRoute.Crafting)
            {
                if (!HasExactActivePanelOwnerBinding(parsed, "crafting"))
                {
                    LogManager.Log(
                        "[CraftingTask] rejected expired/foreign owner envelope");
                    RespondPanelDomainError(
                        parsed, "panel_instance_expired");
                    return;
                }
                LogManager.Log("[Panel] Routing domain=crafting cmd=" + logCmd
                    + " to CraftingTask, _craftingTask=" + (_craftingTask != null ? "ok" : "NULL"));
                if (_craftingTask != null) _craftingTask.HandleWebRequest(cmd, parsed);
                else RespondPanelDomainError(parsed, "crafting_unavailable");
                return;
            }
            if (domainRoute == PanelDomainRoute.BookComic) { if (!HasExactActivePanelOwnerBinding(parsed, "book-comic")) { RespondPanelDomainError(parsed, "panel_instance_expired"); return; } _bookComicTask?.HandleWebRequest(cmd, parsed); return; }
            if (domainRoute == PanelDomainRoute.Cf6Highway) { if (!HasExactActivePanelOwnerBinding(parsed, "cf6-highway")) { RespondPanelDomainError(parsed, "panel_instance_expired"); return; } _cf6HighwayTask?.HandleWebRequest(cmd, parsed); return; }
            if (domainRoute == PanelDomainRoute.Bookshelf)
            {
                if (messagePanel == "intelligence")
                {
                    if (HasExactActivePanelOwnerBinding(parsed, "intelligence") && BookshelfTask.IsLeeEnvelope(parsed))
                        _bookshelfTask?.HandleLeeWebRequest(cmd, parsed,
                            _leeResponseLeaseProvider?.Invoke() ?? CaptureResponseSink());
                    return;
                }
                if (!HasExactActivePanelOwnerBinding(parsed, "bookshelf"))
                { RespondPanelDomainError(parsed, "panel_instance_expired"); return; }
                if (cmd == "transitionPresented" || cmd == "transitionAction")
                {
                    _panelHost?.SceneTransition?.HandleBookshelfMessage(messagePanelInstanceId, parsed["payload"] as JObject);
                    return;
                }
                if (_bookshelfTask != null) _bookshelfTask.HandleWebRequest(cmd, parsed);
                else RespondPanelDomainError(parsed, "bookshelf_unavailable");
                return;
            }
            if (domainRoute == PanelDomainRoute.Sleep)
            {
                if (!HasExactActivePanelOwnerBinding(parsed, "sleep"))
                {
                    RespondPanelDomainError(parsed, "panel_instance_expired");
                    return;
                }
                if (_sleepTask != null) _sleepTask.HandleWebRequest(cmd, parsed);
                else RespondPanelDomainError(parsed, "sleep_unavailable");
                return;
            }
            if (domainRoute == PanelDomainRoute.Gym)
            {
                if (!HasExactActivePanelOwnerBinding(parsed, "gym"))
                {
                    RespondPanelDomainError(parsed, "panel_instance_expired");
                    return;
                }
                if (_gymTrainingTask != null) _gymTrainingTask.HandleWebRequest(cmd, parsed);
                else RespondPanelDomainError(parsed, "gym_unavailable");
                return;
            }
            if (domainRoute == PanelDomainRoute.GaragePurchase)
            {
                if (!HasExactActivePanelOwnerBinding(parsed, "garage")) { RespondPanelDomainError(parsed, "panel_instance_expired"); return; }
                if (_garagePurchaseTask != null) _garagePurchaseTask.HandleWebRequest(cmd, parsed);
                else RespondPanelDomainError(parsed, "garage_unavailable");
                return;
            }
            if (domainRoute == PanelDomainRoute.Subway)
            {
                if (!HasExactActivePanelOwnerBinding(parsed, "subway")) { RespondPanelDomainError(parsed, "panel_instance_expired"); return; }
                if (_subwaySelectTask != null) _subwaySelectTask.HandleWebRequest(cmd, parsed);
                else RespondPanelDomainError(parsed, "subway_unavailable");
                return;
            }
            if (domainRoute == PanelDomainRoute.EggStageSelect)
            {
                if (!HasExactActivePanelOwnerBinding(parsed, "egg-stage-select")) { RespondPanelDomainError(parsed, "panel_instance_expired"); return; }
                if (_eggStageSelectTask != null) _eggStageSelectTask.HandleWebRequest(cmd, parsed);
                else RespondPanelDomainError(parsed, "egg_stage_select_unavailable");
                return;
            }
            if (domainRoute == PanelDomainRoute.PlasticSurgery)
            {
                if (!HasExactActivePanelOwnerBinding(parsed, "surgery"))
                {
                    RespondPanelDomainError(parsed, "panel_instance_expired");
                    return;
                }
                if (_plasticSurgeryTask != null) _plasticSurgeryTask.HandleWebRequest(cmd, parsed);
                else RespondPanelDomainError(parsed, "surgery_unavailable");
                return;
            }
            if (domainRoute == PanelDomainRoute.Hairdresser)
            {
                LogManager.Log("[Panel] Routing domain=hairdresser cmd=" + logCmd
                    + " to HairdresserTask, _hairdresserTask=" + (_hairdresserTask != null ? "ok" : "NULL"));
                if (_hairdresserTask != null) _hairdresserTask.HandleWebRequest(cmd, parsed);
                else RespondPanelDomainError(parsed, "hairdresser_unavailable");
                return;
            }
            if (domainRoute == PanelDomainRoute.Settings)
            {
                string activeName = _panelHost != null ? _panelHost.ActivePanelName : null;
                string instanceId = _panelHost != null ? _panelHost.ActivePanelInstanceId : null;
                if (activeName != "settings" || string.IsNullOrEmpty(instanceId))
                {
                    RespondPanelDomainError(parsed, "panel_not_active");
                    return;
                }
                if (!HasExactActivePanelOwnerBinding(parsed, "settings"))
                {
                    RespondPanelDomainError(parsed, "panel_instance_expired");
                    return;
                }
                if (_settingsTask == null || !_settingsTask.BindPanelInstance(instanceId))
                {
                    RespondPanelDomainError(parsed, "settings_unavailable");
                    return;
                }
                _settingsTask.HandleWebRequest(cmd, parsed);
                return;
            }
            if (domainRoute == PanelDomainRoute.EquipmentTuning)
            {
                string activeName = _panelHost != null ? _panelHost.ActivePanelName
                    : null;
                string instanceId = _panelHost != null ? _panelHost.ActivePanelInstanceId
                    : null;
                LogManager.Log("[Panel] Routing domain=equipment_tuning cmd=" + logCmd
                    + " to EquipmentTuningTask, _equipmentTuningTask="
                    + (_equipmentTuningTask != null ? "ok" : "NULL"));
                if (activeName != "workbench" || string.IsNullOrEmpty(instanceId))
                {
                    RespondPanelDomainError(parsed, "panel_not_active");
                    return;
                }
                if (!IsActiveEquipmentTuningPanel(activeName, instanceId, parsed))
                {
                    RespondPanelDomainError(parsed, "panel_instance_expired");
                    return;
                }
                if (_equipmentTuningTask == null)
                {
                    RespondPanelDomainError(parsed, "equipment_tuning_unavailable");
                    return;
                }
                if (!_equipmentTuningTask.BindPanelInstance(instanceId))
                {
                    RespondPanelDomainError(parsed, "panel_instance_expired");
                    return;
                }
                _equipmentTuningTask.HandleWebRequest(cmd, parsed);
                return;
            }
            if (domainRoute == PanelDomainRoute.ItemUse)
            {
                string activeName = _panelHost != null
                    ? _panelHost.ActivePanelName : null;
                string instanceId = _panelHost != null
                    ? _panelHost.ActivePanelInstanceId : null;
                LogManager.Log(
                    "[Panel] Routing domain=item_use cmd=" + logCmd
                    + " to ItemUseTask, _itemUseTask="
                    + (_itemUseTask != null ? "ok" : "NULL"));
                if (activeName != "workbench"
                    || string.IsNullOrEmpty(instanceId))
                {
                    RespondPanelDomainError(parsed, "panel_not_active");
                    return;
                }
                if (!IsActiveCharacterBuildPanel(
                        activeName, instanceId, parsed))
                {
                    RespondPanelDomainError(
                        parsed, "panel_instance_expired");
                    return;
                }
                if (_itemUseTask == null)
                {
                    RespondPanelDomainError(
                        parsed, "item_use_unavailable");
                    return;
                }
                _itemUseTask.HandleWebRequest(cmd, parsed);
                return;
            }
            if (domainRoute == PanelDomainRoute.Loadout)
            {
                string activeName = _panelHost != null ? _panelHost.ActivePanelName
                    : null;
                string instanceId = _panelHost != null
                    ? _panelHost.ActivePanelInstanceId
                    : null;
                LogManager.Log("[Panel] Routing domain=loadout cmd=" + logCmd
                    + " to CharacterBuildTask, _characterBuildTask="
                    + (_characterBuildTask != null ? "ok" : "NULL"));
                if (activeName != "workbench"
                    || string.IsNullOrEmpty(instanceId))
                {
                    RespondPanelDomainError(parsed, "panel_not_active");
                    return;
                }
                if (!IsActiveCharacterBuildPanel(
                    activeName, instanceId, parsed))
                {
                    RespondPanelDomainError(
                        parsed, "panel_instance_expired");
                    return;
                }
                if (_characterBuildTask == null)
                {
                    RespondPanelDomainError(
                        parsed, "loadout_unavailable");
                    return;
                }
                if (!_characterBuildTask.TryBindPanelInstance(instanceId))
                {
                    RespondPanelDomainError(
                        parsed, "panel_instance_expired");
                    return;
                }
                _characterBuildTask.HandleWebRequest(cmd, parsed);
                return;
            }
            if (domainRoute == PanelDomainRoute.Skills)
            {
                LogManager.Log("[Panel] Routing domain=skills cmd=" + logCmd
                    + " to SkillTask, _skillTask=" + (_skillTask != null ? "ok" : "NULL"));
                if (_skillTask != null)
                {
                    string activeName = _panelHost != null ? _panelHost.ActivePanelName
                        : null;
                    string instanceId = _panelHost != null ? _panelHost.ActivePanelInstanceId
                        : null;
                    if (!IsActiveSkillPanel(activeName, instanceId))
                    {
                        LogManager.Log("[SkillTask] rejected skills domain request outside active skills panel");
                        RespondPanelDomainError(parsed, "panel_not_active");
                        return;
                    }
                    _skillTask.BindPanelInstance(instanceId);
                    _skillTask.HandleWebRequest(cmd, parsed);
                }
                else RespondPanelDomainError(parsed, "skills_unavailable");
                return;
            }
            if (domainRoute == PanelDomainRoute.Unsupported)
            {
                RespondPanelDomainError(parsed, "unsupported_domain");
                return;
            }
            switch (cmd)
            {
                case "close":
                    {
                        string panel = parsed.Value<string>("panel") ?? "";
                        if (panel == "settings")
                        {
                            TryHandleSettingsPanelClose(parsed);
                            return;
                        }
                        if (panel == "blackmarket")
                        {
                            TryHandleExactPanelClose(
                                parsed, "blackmarket", "BlackMarket");
                            return;
                        }
                        if (panel == "warlord")
                        {
                            TryHandleWarlordPanelClose(parsed);
                            return;
                        }
                        if (panel == "team")
                        {
                            TryHandleExactPanelClose(parsed, "team", "Team");
                            return;
                        }
                        if (panel == "gym")
                        {
                            TryHandleExactPanelClose(parsed, "gym", "Gym");
                            return;
                        }
                        bool characterBuildPauseReleaseHandled = false;
                        bool characterBuildVisualRetirePending = false;
                        bool navigateCharacterBuild = false;
                        bool navigatePreparation = false;
                        bool navigateRewardInbox = false;
                        bool navigatePreparationChild = false;
                        LauncherCommandRouter
                            .CharacterBuildPreparationTarget
                            preparationTarget =
                                LauncherCommandRouter
                                    .CharacterBuildPreparationTarget
                                    .Skills;
                        string exactWorkbenchInstance = null;
                        string exactSkillInstance = null;
                        string exactPreparationChildPanel = null;
                        string exactPreparationChildInstance = null;
                        if (IsInventoryOwnerPanel(panel))
                        {
                            string activeName = _panelHost != null
                                ? _panelHost.ActivePanelName
                                : null;
                            string activeInstance = _panelHost != null
                                ? _panelHost.ActivePanelInstanceId
                                : null;
                            if (!IsValidInventoryOwnerCloseEnvelope(
                                    parsed, activeName, activeInstance))
                            {
                                LogManager.Log(
                                    "[InventoryTask] rejected stale/malformed owner close envelope");
                                return;
                            }
                            if (panel == "crafting"
                                && _panelHost != null
                                && _materialShopNavigationCoordinator != null
                                && _materialShopNavigationCoordinator
                                    .TryHandlePreCommitCraftingSourceClose(
                                        panel,
                                        activeInstance,
                                        delegate
                                        {
                                            bool closeQueued =
                                                _panelHost.TryClosePanelExact(
                                                    panel,
                                                    activeInstance,
                                                    false,
                                                    delegate(bool closed)
                                                    {
                                                        if (!closed)
                                                        {
                                                            LogManager.Log(
                                                                "[InventoryTask] deferred material source close lost exact owner");
                                                            return;
                                                        }
                                                        CommitAcceptedPanelCloseEffects(
                                                            panel,
                                                            false,
                                                            false);
                                                    });
                                            if (closeQueued)
                                            {
                                                SealPanelRequestOwner(
                                                    panel,
                                                    activeInstance);
                                            }
                                            return closeQueued;
                                        }))
                            {
                                return;
                            }
                        }
                        bool trackedHairdresserClose = panel == "hairdresser"
                            && _panelHost != null
                            && _panelHost.IsPanelOpen
                            && _panelHost.ActivePanelName == "hairdresser";
                        if (panel == "workbench")
                        {
                            string activeName = _panelHost != null ? _panelHost.ActivePanelName
                                : null;
                            string activeInstance = _panelHost != null ? _panelHost.ActivePanelInstanceId
                                : null;
                            if (!IsValidWorkbenchCloseEnvelope(parsed, activeName, activeInstance))
                            {
                                LogManager.Log("[Workbench] rejected stale/malformed close envelope");
                                return;
                            }
                            navigatePreparation =
                                LauncherCommandRouter
                                    .TryParseCharacterBuildPreparationCloseReason(
                                        parsed.Value<string>(
                                            "reason"),
                                        out preparationTarget);
                            navigateRewardInbox = string.Equals(
                                parsed.Value<string>("reason"),
                                "navigate_reward_inbox",
                                StringComparison.Ordinal);
                            if (navigatePreparation
                                && !LauncherCommandRouter
                                    .IsCharacterBuildPreparationTargetEnabled(
                                        preparationTarget))
                            {
                                LogManager.Log(
                                    "event=character_build_preparation_navigation_rejected target="
                                    + preparationTarget
                                        .ToString()
                                        .ToLowerInvariant()
                                    + " reason=target_disabled");
                                PostToWeb(
                                    "{\"type\":\"toast\",\"text\":\"该整备入口尚未开放\"}");
                                return;
                            }
                            bool tuningBound = _equipmentTuningTask != null
                                && _equipmentTuningTask.PanelInstanceId == activeInstance;
                            bool exactLoadoutBinding = _characterBuildTask != null
                                && _characterBuildTask.IsBoundTo(activeInstance);
                            bool anyLoadoutBinding = _characterBuildTask != null
                                && _characterBuildTask.HasBoundPanel;
                            // Preflight every coordinator before consuming either binding. A
                            // workbench instance may have visited build and tuning in one lifetime.
                            if (tuningBound && !_equipmentTuningTask.CanClose)
                            {
                                LogManager.Log("[EquipmentTuningTask] close deferred while request/reconcile is pending");
                                return;
                            }
                            if (exactLoadoutBinding
                                && !_characterBuildTask.CanRebind)
                            {
                                LogManager.Log("[CharacterBuildTask] close deferred until exact finalize proof");
                                return;
                            }
                            if (navigatePreparation)
                            {
                                bool navigationArmed =
                                    exactLoadoutBinding
                                    && _commandRouter != null
                                    && _commandRouter
                                        .TryArmCharacterBuildPreparationNavigation(
                                            activeInstance,
                                            preparationTarget);
                                if (!navigationArmed)
                                {
                                    string pendingNavigation =
                                        _commandRouter != null
                                            ? _commandRouter
                                                .PendingCharacterBuildPreparationNavigationInstance
                                            : null;
                                    string pendingTarget =
                                        _commandRouter != null
                                            ? _commandRouter
                                                .PendingCharacterBuildPreparationTarget
                                            : null;
                                    if (string.Equals(
                                        pendingNavigation,
                                        activeInstance,
                                        StringComparison.Ordinal)
                                        && string.Equals(
                                            pendingTarget,
                                            preparationTarget
                                                .ToString()
                                                .ToLowerInvariant(),
                                            StringComparison.Ordinal))
                                    {
                                        LogManager.Log(
                                            "[CharacterBuildTask] rejected duplicate preparation navigation handoff");
                                        return;
                                    }
                                    if (_commandRouter != null
                                        && !string.IsNullOrEmpty(
                                            pendingNavigation))
                                    {
                                        _commandRouter
                                            .CancelCharacterBuildPreparationNavigation(
                                                pendingNavigation,
                                                null,
                                                "superseded_by_ordinary_close");
                                    }
                                    // Web retires its local DOM after sending this envelope. A
                                    // pre-close arm failure must therefore remount the same exact
                                    // Build instance and leave Host visual/pause ownership intact.
                                    RestoreCharacterBuildAfterPreparationArmFailure(
                                        activeInstance,
                                        preparationTarget,
                                        "arm_rejected");
                                    return;
                                }
                            }
                            if (navigateRewardInbox)
                            {
                                long? generation = _characterBuildTask != null
                                    ? _characterBuildTask.SessionGeneration
                                    : null;
                                bool navigationArmed = exactLoadoutBinding
                                    && generation.HasValue
                                    && _itemUseTask != null
                                    && _itemUseTask.TryArmRewardNavigation(
                                        activeInstance,
                                        generation.Value);
                                if (!navigationArmed)
                                {
                                    LogManager.Log(
                                        "[ItemUseTask] reward inbox navigation rejected without exact cached authority");
                                    PostToWeb(
                                        "{\"type\":\"toast\",\"text\":\"待领取物品尚未准备好，请稍后重试\"}");
                                    return;
                                }
                            }
                            if (tuningBound
                                && !_equipmentTuningTask.HandlePanelClosed(activeInstance))
                            {
                                if (navigatePreparation)
                                {
                                    _commandRouter
                                        .CancelCharacterBuildPreparationNavigation(
                                            activeInstance,
                                            preparationTarget,
                                            "equipment_tuning_close_race");
                                    RestoreCharacterBuildAfterPreparationArmFailure(
                                        activeInstance,
                                        preparationTarget,
                                        "equipment_tuning_close_race");
                                }
                                if (navigateRewardInbox && _itemUseTask != null)
                                    _itemUseTask.CancelRewardNavigation(activeInstance);
                                LogManager.Log("[EquipmentTuningTask] close lost coordinator race");
                                return;
                            }
                            if (anyLoadoutBinding)
                            {
                                characterBuildPauseReleaseHandled = true;
                                exactWorkbenchInstance = activeInstance;
                                if (!_characterBuildTask
                                    .BeginNormalCloseBarrier(
                                        _characterBuildTask
                                            .PanelInstanceId))
                                {
                                    if (navigatePreparation)
                                    {
                                        _commandRouter
                                            .CancelCharacterBuildPreparationNavigation(
                                                activeInstance,
                                                preparationTarget,
                                                "character_close_race");
                                        RestoreCharacterBuildAfterPreparationArmFailure(
                                            activeInstance,
                                            preparationTarget,
                                            "character_close_race");
                                    }
                                    if (navigateRewardInbox && _itemUseTask != null)
                                        _itemUseTask.CancelRewardNavigation(activeInstance);
                                    LogManager.Log(
                                        "[CharacterBuildTask] close recovery lost coordinator race");
                                    return;
                                }
                                characterBuildVisualRetirePending = true;
                            }
                        }
                        if (panel == "skills")
                        {
                            string activeName = _panelHost != null ? _panelHost.ActivePanelName : null;
                            string activeInstance = _panelHost != null ? _panelHost.ActivePanelInstanceId
                                : null;
                            if (!IsValidSkillCloseEnvelope(parsed, activeName, activeInstance))
                            {
                                LogManager.Log("[SkillTask] rejected stale/malformed close envelope");
                                return;
                            }
                            navigateCharacterBuild =
                                string.Equals(
                                    parsed.Value<string>(
                                        "reason"),
                                    "navigate_character_build",
                                    StringComparison.Ordinal);
                            exactSkillInstance =
                                activeInstance;
                            if (navigateCharacterBuild)
                            {
                                bool navigationArmed =
                                    _commandRouter != null
                                    && _commandRouter
                                        .TryArmSkillsCharacterBuildNavigation(
                                            activeInstance);
                                if (!navigationArmed)
                                {
                                    string pendingNavigation =
                                        _commandRouter != null
                                            ? _commandRouter
                                                .PendingSkillsCharacterBuildNavigationInstance
                                            : null;
                                    if (string.Equals(
                                        pendingNavigation,
                                        activeInstance,
                                        StringComparison.Ordinal))
                                    {
                                        LogManager.Log(
                                            "[SkillTask] rejected duplicate Character Build navigation handoff");
                                        return;
                                    }
                                    navigateCharacterBuild =
                                        false;
                                    LogManager.Log(
                                        "[SkillTask] Character Build return unavailable; continuing ordinary close");
                                    PostToWeb(
                                        "{\"type\":\"toast\",\"text\":\"返回构筑当前不可用，技能页将正常关闭\"}");
                                }
                            }
                            else if (_commandRouter != null)
                            {
                                _commandRouter
                                    .CancelSkillsCharacterBuildNavigation(
                                        activeInstance,
                                        "ordinary_close");
                            }
                            // skills runtime 可能尚未 lazy-load，因而还没有任何 domain 请求触发 Bind。
                            // close 已通过 Host active name+instance 校验，可安全先绑定再关闭。
                            if (_skillTask == null || !_skillTask.HandleAuthoritativePanelClosed(activeInstance))
                            {
                                if (navigateCharacterBuild
                                    && _commandRouter != null)
                                {
                                    _commandRouter
                                        .CancelSkillsCharacterBuildNavigation(
                                            activeInstance,
                                            "coordinator_close_race");
                                }
                                LogManager.Log("[SkillTask] close rejected by coordinator");
                                return;
                            }
                        }
                        if (LauncherCommandRouter
                            .IsPreparationChildPanelName(panel))
                        {
                            string activeName =
                                _panelHost != null
                                    ? _panelHost.ActivePanelName
                                    : null;
                            string activeInstance =
                                _panelHost != null
                                    ? _panelHost
                                        .ActivePanelInstanceId
                                    : null;
                            bool requestsCharacterBuild =
                                string.Equals(
                                    parsed.Value<string>(
                                        "reason"),
                                    "navigate_character_build",
                                    StringComparison.Ordinal);
                            if (requestsCharacterBuild)
                            {
                                if (!IsValidPreparationChildReturnCloseEnvelope(
                                        parsed,
                                        activeName,
                                        activeInstance))
                                {
                                    LogManager.Log(
                                        "[PreparationChild] rejected stale/malformed Character Build return envelope");
                                    return;
                                }
                                exactPreparationChildPanel =
                                    activeName;
                                exactPreparationChildInstance =
                                    activeInstance;
                                navigatePreparationChild =
                                    _commandRouter != null
                                    && _commandRouter
                                        .TryArmPreparationChildCharacterBuildNavigation(
                                            activeName,
                                            activeInstance);
                                if (!navigatePreparationChild)
                                {
                                    bool duplicate =
                                        _commandRouter != null
                                        && string.Equals(
                                            _commandRouter
                                                .PendingPreparationChildReturnPanelName,
                                            activeName,
                                            StringComparison.Ordinal)
                                        && string.Equals(
                                            _commandRouter
                                                .PendingPreparationChildReturnInstance,
                                            activeInstance,
                                            StringComparison.Ordinal);
                                    if (duplicate)
                                    {
                                        LogManager.Log(
                                            "[PreparationChild] rejected duplicate Character Build return handoff");
                                        return;
                                    }
                                    LogManager.Log(
                                        "[PreparationChild] Character Build return capability unavailable; continuing ordinary close");
                                    PostToWeb(
                                        "{\"type\":\"toast\",\"text\":\"返回装备当前不可用，页面将正常关闭\"}");
                                }
                            }
                            else if (_commandRouter != null)
                            {
                                _commandRouter
                                    .CancelPreparationChildCharacterBuildNavigation(
                                        activeName,
                                        activeInstance,
                                        "ordinary_close");
                            }
                        }
                        // dismissReturnStack=true 表示业务流程触发的关闭（如 arena enter success 后 AS2
                        // 已跳关到战场），必须清整个 return stack 防止 PanelHostController 自动 reopen
                        // 上层 panel 遮挡 Flash 视野。默认 false = 用户主动取消，pop 一层。
                        bool dismissReturnStack = parsed.Value<bool?>("dismissReturnStack") ?? false;
                        bool returnBase = ShouldReturnBaseOnPanelClose(panel, parsed);
                        bool inventoryOwnerClose =
                            IsInventoryOwnerPanel(panel);
                        if (inventoryOwnerClose)
                        {
                            // The exact old Web document is already gone after this accepted
                            // envelope, even if Host execution is later superseded by a queued
                            // replacement. Drain only that document's request owners now; visual,
                            // game-command and pause effects remain execution-bound below.
                            SealPanelRequestOwner(
                                panel,
                                parsed.Value<string>(
                                    "panelInstanceId"));
                        }
                        bool deferInventoryOwnerCloseCommit =
                            _panelHost != null;
                        if (!deferInventoryOwnerCloseCommit)
                        {
                            CommitAcceptedPanelCloseEffects(
                                panel,
                                returnBase,
                                characterBuildPauseReleaseHandled);
                        }
                        // panel close 回流：让 PanelHostController 把 backdrop/HUD/shield 拨回 idle 不变量
                        // PanelHost 接管打开后，此回流防止 backdrop/HUD 残留半状态
                        if (_panelHost != null)
                        {
                            // 顺序很关键：必须先清栈再 ClosePanel，否则 ExecuteCommand Close path
                            // 还会读到栈顶 entry 并 enqueue reopen 命令。
                            if (dismissReturnStack || navigatePreparation
                                || navigateCharacterBuild
                                || navigatePreparationChild
                                || navigateRewardInbox)
                            {
                                if (!deferInventoryOwnerCloseCommit)
                                    _panelHost.ClearReturnStack();
                            }
                            if (panel == "workbench")
                            {
                                string closeInstance =
                                    exactWorkbenchInstance
                                    ?? parsed.Value<string>(
                                        "panelInstanceId");
                                CharacterBuildTask closingBuild =
                                    _characterBuildTask;
                                bool closeQueued =
                                    characterBuildVisualRetirePending
                                    ? TryRetireCharacterBuildHostVisual(
                                        closingBuild,
                                        panel,
                                        closeInstance,
                                        0,
                                        "normal_close",
                                        navigatePreparation
                                            ? (Action)delegate
                                            {
                                                _commandRouter
                                                    .CancelCharacterBuildPreparationNavigation(
                                                        closeInstance,
                                                        preparationTarget,
                                                        "visual_retire_failed");
                                            }
                                            : navigateRewardInbox
                                                ? (Action)delegate
                                                {
                                                    if (_itemUseTask != null)
                                                        _itemUseTask.CancelRewardNavigation(
                                                            closeInstance);
                                                }
                                                : null,
                                        delegate
                                        {
                                            if (navigateRewardInbox
                                                && _itemUseTask != null)
                                            {
                                                // TryRetirePanelVisualExact is the authoritative
                                                // visual-idle proof. Record it before detach can
                                                // settle; PanelClosed is only a best-effort async
                                                // notification and remains an idempotent fallback.
                                                _itemUseTask.OnWorkbenchPanelClosed(
                                                    closeInstance);
                                            }
                                            CommitAcceptedPanelCloseEffects(
                                                panel,
                                                returnBase,
                                                characterBuildPauseReleaseHandled);
                                        })
                                     : _panelHost.TryClosePanelExact(
                                         panel,
                                         closeInstance,
                                         dismissReturnStack,
                                         deferInventoryOwnerCloseCommit
                                             ? (Action<bool>)delegate(bool closed)
                                             {
                                                 if (!closed)
                                                 {
                                                     LogManager.Log(
                                                         "[Workbench] stale exact Host close ignored after replacement");
                                                     return;
                                                 }
                                                 CommitAcceptedPanelCloseEffects(
                                                     panel,
                                                     returnBase,
                                                     characterBuildPauseReleaseHandled);
                                             }
                                             : null);
                                if (!closeQueued)
                                {
                                    if (navigateRewardInbox && _itemUseTask != null)
                                        _itemUseTask.CancelRewardNavigation(closeInstance);
                                    LogManager.Log(
                                        "[Workbench] exact Host close was not queued");
                                }
                            }
                            else if (panel == "skills")
                            {
                                string closeInstance =
                                    exactSkillInstance
                                    ?? parsed.Value<string>(
                                        "panelInstanceId");
                                bool closeQueued;
                                if (navigateCharacterBuild)
                                {
                                    closeQueued =
                                        _panelHost
                                            .TryRetirePanelVisualExact(
                                                "skills",
                                                closeInstance,
                                                delegate(
                                                    PanelHostController
                                                        .VisualRetireOutcome
                                                        outcome)
                                                {
                                                    if (outcome
                                                            == PanelHostController
                                                                .VisualRetireOutcome
                                                                .RetiredExact
                                                        || outcome
                                                            == PanelHostController
                                                                .VisualRetireOutcome
                                                                .VisualAlreadyAbsent)
                                                    {
                                                        _commandRouter
                                                            .TryCompleteSkillsCharacterBuildNavigation();
                                                        return;
                                                    }
                                                    _commandRouter
                                                        .CancelSkillsCharacterBuildNavigation(
                                                            closeInstance,
                                                            "visual_retire_failed");
                                                });
                                }
                                else
                                {
                                    closeQueued =
                                        TryCloseOrdinaryPanelExact(
                                            "skills",
                                            closeInstance,
                                            dismissReturnStack);
                                }
                                if (!closeQueued)
                                {
                                    if (navigateCharacterBuild)
                                    {
                                        _commandRouter
                                            .CancelSkillsCharacterBuildNavigation(
                                                closeInstance,
                                                "visual_retire_not_queued");
                                    }
                                    LogManager.Log(
                                        "[SkillTask] exact Host close was not queued");
                                }
                            }
                            else if (navigatePreparationChild)
                            {
                                bool closeQueued =
                                    _panelHost
                                        .TryRetirePanelVisualExact(
                                            exactPreparationChildPanel,
                                            exactPreparationChildInstance,
                                            delegate(
                                                PanelHostController
                                                    .VisualRetireOutcome
                                                    outcome)
                                            {
                                                if (outcome
                                                        == PanelHostController
                                                            .VisualRetireOutcome
                                                            .RetiredExact
                                                    || outcome
                                                        == PanelHostController
                                                            .VisualRetireOutcome
                                                            .VisualAlreadyAbsent)
                                                {
                                                    if (deferInventoryOwnerCloseCommit)
                                                    {
                                                        CommitAcceptedPanelCloseEffects(
                                                            panel,
                                                            returnBase,
                                                            characterBuildPauseReleaseHandled);
                                                    }
                                                    _commandRouter
                                                        .TryCompletePreparationChildCharacterBuildNavigation(
                                                            exactPreparationChildPanel,
                                                            exactPreparationChildInstance);
                                                    return;
                                                }
                                                _commandRouter
                                                    .CancelPreparationChildCharacterBuildNavigation(
                                                        exactPreparationChildPanel,
                                                        exactPreparationChildInstance,
                                                        "visual_retire_failed");
                                            });
                                if (!closeQueued)
                                {
                                    _commandRouter
                                        .CancelPreparationChildCharacterBuildNavigation(
                                            exactPreparationChildPanel,
                                            exactPreparationChildInstance,
                                            "visual_retire_not_queued");
                                    LogManager.Log(
                                        "[PreparationChild] exact Host visual retire was not queued");
                                }
                            }
                            else if (deferInventoryOwnerCloseCommit)
                            {
                                string closeInstance =
                                    parsed.Value<string>(
                                        "panelInstanceId");
                                bool closeQueued =
                                    _panelHost.TryClosePanelExact(
                                        panel,
                                        closeInstance,
                                        dismissReturnStack,
                                        () => _panelHost.ActivePanelName == panel && _panelHost.ActivePanelInstanceId == closeInstance,
                                        () => CommitAcceptedPanelCloseEffects(panel, returnBase, characterBuildPauseReleaseHandled),
                                        delegate(bool closed)
                                        {
                                            if (!closed)
                                            {
                                                LogManager.Log(
                                                    "[InventoryTask] stale exact owner close ignored after replacement: "
                                                    + panel + " instance=" + closeInstance);
                                                return;
                                            }
                                        });
                                if (!closeQueued)
                                {
                                    LogManager.Log(
                                        "[InventoryTask] exact owner close was not queued: "
                                        + panel + " instance=" + closeInstance);
                                }
                            }
                            else
                            {
                                _panelHost.ClosePanel();
                            }
                        }
                        else if (characterBuildVisualRetirePending)
                        {
                            // Flag-OFF has no separate PanelHost visual. Force the overlay idle
                            // before allowing AS2 to release the captured pause lease.
                            ForceIdleState(
                                "character_build_close");
                            if (!_characterBuildTask
                                    .ContinueDetachRecoveryAfterVisualRetired(
                                        0)
                                && navigatePreparation)
                            {
                                _commandRouter
                                    .CancelCharacterBuildPreparationNavigation(
                                        exactWorkbenchInstance,
                                        preparationTarget,
                                        "visual_retire_continuation_failed");
                            }
                        }
                        else if (_panelHost == null
                            && navigateCharacterBuild)
                        {
                            // Flag-OFF has no native backdrop/visual lease. The exact fallback
                            // instance was already cleared above; establish the same visual-idle
                            // proof before attempting the AS2 workbench preflight.
                            ForceIdleState(
                                "skills_character_build_navigation");
                            _commandRouter
                                .TryCompleteSkillsCharacterBuildNavigation();
                        }
                        else if (_panelHost == null
                            && navigatePreparationChild)
                        {
                            ForceIdleState(
                                "preparation_child_character_build_navigation");
                            _commandRouter
                                .TryCompletePreparationChildCharacterBuildNavigation(
                                    exactPreparationChildPanel,
                                    exactPreparationChildInstance);
                        }
                        if (panel == "hairdresser" && !trackedHairdresserClose
                            && _hairdresserTask != null)
                        {
                            _hairdresserTask.ClearPending();
                        }
                    }
                    break;
                case "bulkQuery":
                case "checkoutPreview":
                case "checkoutCommit":
                case "checkout":
                case "claim":
                case "claimBatch":
                case "saveCart":
                    if (!IsStrictDomainlessPanelEnvelope(parsed))
                    {
                        LogManager.Log(
                            "[ShopTask] rejected non-domainless KShop envelope");
                        RespondPanelDomainError(parsed, "invalid_domain");
                        break;
                    }
                    if (!HasExactActivePanelOwnerBinding(parsed, "kshop"))
                    {
                        LogManager.Log(
                            "[ShopTask] rejected expired/foreign owner envelope");
                        RespondPanelDomainError(
                            parsed, "panel_instance_expired");
                        break;
                    }
                    LogManager.Log("[Panel] Routing cmd=" + cmd + " to ShopTask, _shopTask=" + (_shopTask != null ? "ok" : "NULL"));
                    if (_shopTask != null) _shopTask.HandleWebRequest(cmd, parsed);
                    break;
                case "tooltip":
                    {
                        string panel = parsed.Value<string>("panel") ?? "";
                        if (panel == "intelligence")
                        {
                            LogManager.Log("[Panel] Routing cmd=tooltip to IntelligenceTask, _intelligenceTask=" + (_intelligenceTask != null ? "ok" : "NULL"));
                            if (_intelligenceTask != null) _intelligenceTask.HandleWebRequest(cmd, parsed);
                        }
                        else if (panel == "blackmarket")
                        {
                            // 黑市鉴定：仅允许当前 active panel 实例持有者问注释（与 close 同级的实例绑定）
                            if (!HasExactActivePanelOwnerBinding(parsed, "blackmarket"))
                            {
                                LogManager.Log("[BlackMarketTask] rejected expired/foreign tooltip envelope");
                                RespondPanelDomainError(parsed, "panel_instance_expired");
                                break;
                            }
                            LogManager.Log("[Panel] Routing cmd=tooltip to BlackMarketTask, _blackMarketTask=" + (_blackMarketTask != null ? "ok" : "NULL"));
                            if (_blackMarketTask != null) _blackMarketTask.HandleWebRequest(cmd, parsed);
                        }
                        else if (panel == "tasks")
                        {
                            LogManager.Log("[Panel] Routing cmd=tooltip to TaskTask, _taskTask=" + (_taskTask != null ? "ok" : "NULL"));
                            if (_taskTask != null) _taskTask.HandleWebRequest(cmd, parsed);
                        }
                        else
                        {
                            if (!HasExactActivePanelOwnerBinding(
                                    parsed, "kshop"))
                            {
                                LogManager.Log(
                                    "[ShopTask] rejected expired/foreign tooltip envelope");
                                RespondPanelDomainError(
                                    parsed, "panel_instance_expired");
                                break;
                            }
                            LogManager.Log("[Panel] Routing cmd=tooltip to ShopTask, _shopTask=" + (_shopTask != null ? "ok" : "NULL"));
                            if (_shopTask != null) _shopTask.HandleWebRequest(cmd, parsed);
                        }
                    }
                    break;
                case "return_base":
                    if (!HasExactActivePanelOwnerBinding(parsed, "map"))
                        RespondPanelDomainError(parsed, "panel_instance_expired");
                    else if (_mapTask == null) RespondPanelDomainError(parsed, "map_unavailable");
                    else _mapTask.HandleWebRequest(cmd, parsed);
                    break;
                case "snapshot":
                case "detail":
                case "finishTask":
                case "deleteTask":
                case "navigateFinish":
                case "treeState":
                case "replayDialogue":
                case "achievementState":
                case "achievementClaim":
                case "dungeonDetail":
                case "dungeonBriefing":
                case "dungeonEnter":
                case "dispatchBoardSnapshot":
                case "dispatchBoardDetail":
                case "dispatchBoardBriefing":
                case "dispatchBoardEnter":
                case "wastelandRecruitStart":
                case "wastelandRecruitDelete":
                case "navigate":
                case "refresh":
                case "open_stage_select":
                case "enter":
                case "jump_frame":
                case "return_frame":
                case "catalog":
                case "state":
                case "light":
                case "bundle":
                case "open_lee_story":
                case "open_cowboy_test":
                case "glossary_catalog":
                case "glossary_snapshot":
                case "bestiary_catalog":
                case "preview":
                case "equip_tooltip":
                case "custom_start":
                case "custom_status":
                case "custom_abort":
                case "adopt_list":
                case "pet_lib":
                case "adopt":
                case "deploy":
                case "advance":
                case "preview_advance":
                case "expand_slot":
                case "rename":
                case "pet_tooltip":
                case "weapon_tooltip":
                case "change_dog_form":
                case "restore_stamina":
                case "level_up":
                case "delete":
                case "equip_weapon":
                case "withdraw_weapon":
                case "hire_list":
                case "hire":
                case "dismiss":
                case "revive":
                case "world_hire":   // 世界内雇佣佣兵（panel=="mercs" → MercTask）
                case "loadout_deliver":   // 佣兵装备托管一期 5 命令（panel=="mercs" → MercTask，设计 §7）
                case "loadout_replace":
                case "loadout_withdraw":
                case "loadout_candidates":
                case "loadout_tooltip":
                case "loadout_suppress":
                case "world_adopt":  // 世界内招募战宠（panel=="pets" → PetTask）
                    {
                        string panel = parsed.Value<string>("panel") ?? "";
                        if (panel == "stage-select")
                        {
                            LogManager.Log("[Panel] Routing cmd=" + cmd + " to StageSelectTask, _stageSelectTask=" + (_stageSelectTask != null ? "ok" : "NULL"));
                            if (_stageSelectTask != null)
                            {
                                // P3 exact-instance 守卫（skills/equipmentTuning 同模式）：
                                // 请求必须来自当前活跃的 stage-select 实例，且携带同一 panelInstanceId。
                                string stageSelectActiveName = _panelHost != null
                                    ? _panelHost.ActivePanelName
                                    : null;
                                string stageSelectInstanceId = _panelHost != null
                                    ? _panelHost.ActivePanelInstanceId
                                    : null;
                                if (!IsActiveStageSelectPanel(stageSelectActiveName, stageSelectInstanceId))
                                {
                                    LogManager.Log("[StageSelectTask] rejected request outside active stage-select panel: cmd=" + cmd);
                                    RespondPanelDomainError(parsed, "panel_not_active");
                                }
                                else if (!string.Equals(parsed.Value<string>("panelInstanceId"),
                                        stageSelectInstanceId, StringComparison.Ordinal))
                                {
                                    LogManager.Log("[StageSelectTask] rejected stale/foreign instance request: cmd=" + cmd);
                                    RespondPanelDomainError(parsed, "panel_instance_expired");
                                }
                                else
                                {
                                    _stageSelectTask.BindPanelInstance(stageSelectInstanceId);
                                    _stageSelectTask.HandleWebRequest(cmd, parsed);
                                }
                            }
                        }
                        else if (panel == "map" && cmd == "open_stage_select")
                        {
                            HandleMapOpenStageSelectRequest(parsed);
                        }
                        else if (panel == "intelligence")
                        {
                            // Opening the hidden chapter is an intent from this exact reader instance.
                            if ((cmd == "open_lee_story" || cmd == "open_cowboy_test") && !HasExactActivePanelOwnerBinding(parsed, "intelligence"))
                            { RespondPanelDomainError(parsed, "panel_instance_expired"); return; }
                            LogManager.Log("[Panel] Routing cmd=" + cmd + " to IntelligenceTask, _intelligenceTask=" + (_intelligenceTask != null ? "ok" : "NULL"));
                            if (_intelligenceTask != null) _intelligenceTask.HandleWebRequest(cmd, parsed);
                        }
                        else if (panel == "meridians")
                        {
                            LogManager.Log("[Panel] Routing cmd=" + cmd + " to MeridiansTask, _meridiansTask=" + (_meridiansTask != null ? "ok" : "NULL"));
                            if (_meridiansTask != null) _meridiansTask.HandleWebRequest(cmd, parsed);
                        }
                        else if (panel == "arena")
                        {
                            LogManager.Log("[Panel] Routing cmd=" + cmd + " to ArenaTask, _arenaTask=" + (_arenaTask != null ? "ok" : "NULL"));
                            if (_arenaTask != null) _arenaTask.HandleWebRequest(cmd, parsed);
                        }
                        else if (panel == "pets")
                        {
                            LogManager.Log("[Panel] Routing cmd=" + cmd + " to PetTask, _petTask=" + (_petTask != null ? "ok" : "NULL"));
                            string activeName = _panelHost != null
                                ? _panelHost.ActivePanelName : null;
                            string activeInstance = _panelHost != null
                                ? _panelHost.ActivePanelInstanceId : null;
                            if (!IsActivePetPanelOwner(activeName, activeInstance, parsed))
                            {
                                RespondPanelDomainError(parsed, "panel_instance_expired");
                            }
                            else if (_petTask != null)
                            {
                                _petTask.HandleWebRequest(cmd, parsed);
                            }
                            else RespondPanelDomainError(parsed, "pets_unavailable");
                        }
                        else if (panel == "mercs")
                        {
                            LogManager.Log("[Panel] Routing cmd=" + cmd + " to MercTask, _mercTask=" + (_mercTask != null ? "ok" : "NULL"));
                            string activeName = _panelHost != null
                                ? _panelHost.ActivePanelName : null;
                            string activeInstance = _panelHost != null
                                ? _panelHost.ActivePanelInstanceId : null;
                            if (!IsActiveMercPanelOwner(activeName, activeInstance, parsed))
                            {
                                RespondPanelDomainError(parsed, "panel_instance_expired");
                            }
                            else if (_mercTask != null)
                            {
                                _mercTask.HandleWebRequest(cmd, parsed);
                            }
                            else RespondPanelDomainError(parsed, "mercs_unavailable");
                        }
                        else if (panel == "tasks")
                        {
                            LogManager.Log("[Panel] Routing cmd=" + cmd + " to TaskTask, _taskTask=" + (_taskTask != null ? "ok" : "NULL"));
                            if (cmd == "wastelandRecruitStart")
                            {
                                if (_bookshelfTask != null) _bookshelfTask.HandleWastelandRequest(parsed);
                                else RespondPanelDomainError(parsed, "bookshelf_unavailable");
                            }
                            else if (cmd == "wastelandRecruitDelete")
                            {
                                if (_bookshelfTask != null) _bookshelfTask.HandleWastelandDelete(parsed);
                                else RespondPanelDomainError(parsed, "bookshelf_unavailable");
                            }
                            else if (_taskTask != null) _taskTask.HandleWebRequest(cmd, parsed);
                        }
                        else if (cmd == "enter" || cmd == "jump_frame" || cmd == "return_frame" || cmd == "open_stage_select")
                        {
                            LogManager.Log("[Panel] Dropping cmd=" + cmd + " for unsupported panel=" + panel);
                        }
                        else
                        {
                            LogManager.Log("[Panel] Routing cmd=" + cmd + " to MapTask, _mapTask=" + (_mapTask != null ? "ok" : "NULL"));
                            if (_mapTask != null) _mapTask.HandleWebRequest(cmd, parsed);
                        }
                    }
                    break;
                case "battle_start":
                    if (string.Equals(
                        parsed.Value<string>("panel"),
                        "warlord",
                        StringComparison.Ordinal))
                    {
                        HandleWarlordBattleStart(parsed);
                    }
                    else
                    {
                        RespondPanelDomainError(parsed, "unsupported_panel");
                    }
                    break;
                case "gomoku_eval":
                    LogManager.Log("[Panel] Routing cmd=gomoku_eval to GomokuTask, _gomokuTask=" + (_gomokuTask != null ? "ok" : "NULL"));
                    HandleGobangEvalRequest(parsed);
                    break;
                case "minigame_session":
                    {
                        JToken payload = parsed["payload"];
                        if (payload == null) break;

                        string game = (string)payload["game"];

                        string prefix;
                        if (string.Equals(game, "lockbox", StringComparison.OrdinalIgnoreCase))
                        {
                            LogManager.Log("[Lockbox] minigame_session payload=redacted");
                            break;
                        }
                        else if (string.Equals(game, "blackmarket", StringComparison.OrdinalIgnoreCase))
                        {
                            JObject blackMarketPayload = payload as JObject;
                            if (blackMarketPayload != null
                                && string.Equals(
                                    blackMarketPayload.Value<string>("kind"),
                                    "heartbeat",
                                    StringComparison.Ordinal))
                            {
                                HandleBlackMarketHeartbeat(
                                    blackMarketPayload);
                            }
                            else
                            {
                                LogManager.Log("[BlackMarket] minigame_session payload=redacted");
                            }
                            break;
                        }
                        else if (string.Equals(game, "warlord", StringComparison.OrdinalIgnoreCase))
                        {
                            JObject sessionPayload = payload as JObject;
                            if (sessionPayload != null
                                && string.Equals(
                                    sessionPayload.Value<string>("kind"),
                                    "stage_terminal",
                                    StringComparison.Ordinal))
                            {
                                TryHandleWarlordStageTerminal(parsed);
                                break;
                            }
                            if (sessionPayload != null
                                && string.Equals(
                                    sessionPayload.Value<string>("kind"),
                                    "battle_resume_applied",
                                    StringComparison.Ordinal))
                            {
                                TryHandleWarlordBattleResumeApplied(parsed);
                                break;
                            }
                            LogManager.Log("[Warlord] minigame_session payload=redacted");
                            break;
                        }
                        else if (string.Equals(game, "pinalign", StringComparison.OrdinalIgnoreCase)) prefix = "PinAlign";
                        else if (string.Equals(game, "gobang", StringComparison.OrdinalIgnoreCase)) prefix = "Gobang";
                        else prefix = "Minigame";

                        LogManager.Log("[" + prefix + "] " + payload.ToString(Newtonsoft.Json.Formatting.None));
                    }
                    break;
            }
        }

        private void RespondPanelDomainError(JObject request, string error)
        {
            JObject response = BuildPanelDomainErrorResponse(request, error);
            PostToWeb(response.ToString(Newtonsoft.Json.Formatting.None));
        }

        private void RespondMaterialShopNavigationError(
            JObject request,
            string error)
        {
            var response = new JObject
            {
                ["type"] = "panel_resp",
                ["panel"] = request.Value<string>("panel"),
                ["cmd"] = request.Value<string>("cmd"),
                ["callId"] = request.Value<string>("callId"),
                ["panelInstanceId"] = request.Value<string>("panelInstanceId"),
                ["success"] = false,
                ["error"] = error
            };
            PostToWeb(response.ToString(Newtonsoft.Json.Formatting.None));
        }

        internal static JObject BuildPanelDomainErrorResponse(
            JObject request, string error)
        {
            string responseDomain = request != null
                ? (request.Value<string>("domain") ?? "")
                : "";
            var response = new JObject
            {
                ["type"] = "panel_resp",
                ["panel"] = request != null ? (request.Value<string>("panel") ?? "") : "",
                ["cmd"] = request != null ? (request.Value<string>("cmd") ?? "") : "",
                ["callId"] = request != null ? (request.Value<string>("callId") ?? "") : "",
                ["panelInstanceId"] = request != null
                    ? (request.Value<string>("panelInstanceId") ?? "") : "",
                ["success"] = false,
                ["error"] = error
            };
            if (!string.IsNullOrEmpty(responseDomain))
                response["domain"] = responseDomain;
            if (string.Equals(
                    responseDomain,
                    "equipment_tuning",
                    StringComparison.Ordinal))
            {
                JObject payload = request != null
                    ? request["payload"] as JObject
                    : null;
                response["viewSessionId"] = payload != null
                    ? (payload.Value<string>("viewSessionId") ?? "")
                    : "";
            }
            return response;
        }

        private void HandleMapOpenStageSelectRequest(JObject parsed)
        {
            string webCallId = parsed.Value<string>("callId");
            if (string.IsNullOrEmpty(webCallId))
            {
                LogManager.Log("[Panel] open_stage_select callId is empty");
                return;
            }

            string frameLabel = parsed.Value<string>("frameLabel") ?? "";
            string returnFrameLabel = parsed.Value<string>("returnFrameLabel") ?? "";
            string source = parsed.Value<string>("source") ?? "map_panel";
            if (!IsLikelyValidFrameLabel(frameLabel))
            {
                PostMapOpenStageSelectResponse(webCallId, false, "invalid_frame", frameLabel, returnFrameLabel);
                return;
            }
            if (!string.IsNullOrEmpty(returnFrameLabel) && !IsLikelyValidFrameLabel(returnFrameLabel))
            {
                returnFrameLabel = "";
            }

            RequestOpenPanel("stage-select", source, null, frameLabel, returnFrameLabel);
            PostMapOpenStageSelectResponse(webCallId, true, null, frameLabel, returnFrameLabel);
        }

        private static bool IsLikelyValidFrameLabel(string label)
        {
            if (string.IsNullOrEmpty(label)) return false;
            if (label.Length > 64) return false;
            for (int i = 0; i < label.Length; i++)
            {
                char c = label[i];
                if (c < 0x20 || c == 0x7F) return false;
            }
            return true;
        }

        private void PostMapOpenStageSelectResponse(string webCallId, bool success, string error, string frameLabel, string returnFrameLabel)
        {
            var msg = new JObject();
            msg["type"] = "panel_resp";
            msg["panel"] = "map";
            msg["cmd"] = "open_stage_select";
            msg["callId"] = webCallId;
            msg["success"] = success;
            if (!string.IsNullOrEmpty(error)) msg["error"] = error;
            if (!string.IsNullOrEmpty(frameLabel)) msg["frameLabel"] = frameLabel;
            if (!string.IsNullOrEmpty(returnFrameLabel)) msg["returnFrameLabel"] = returnFrameLabel;
            PostToWeb(msg.ToString(Newtonsoft.Json.Formatting.None));
        }

        private void HandleGobangEvalRequest(JObject parsed)
        {
            string webCallId = parsed.Value<string>("callId");
            if (string.IsNullOrEmpty(webCallId))
            {
                LogManager.Log("[Gobang] webCallId is empty");
                return;
            }

            if (_gomokuTask == null)
            {
                PostGobangEvalResponse(webCallId, "{\"success\":false,\"error\":\"gomoku_task_unavailable\"}");
                return;
            }

            _gomokuTask.HandleAsync(parsed, delegate(string response)
            {
                if (_disposed) return;
                Action post = delegate { PostGobangEvalResponse(webCallId, response); };
                try
                {
                    if (this.IsHandleCreated && this.InvokeRequired) this.BeginInvoke(post);
                    else post();
                }
                catch { }
            });
        }

        private void PostGobangEvalResponse(string webCallId, string response)
        {
            JObject msg;
            try
            {
                msg = string.IsNullOrEmpty(response)
                    ? new JObject()
                    : JObject.Parse(response);
            }
            catch
            {
                msg = new JObject();
                msg["success"] = false;
                msg["error"] = "invalid_gomoku_response";
            }

            if (msg["success"] == null) msg["success"] = false;
            msg.Remove("task");
            msg["type"] = "panel_resp";
            msg["panel"] = "gobang";
            msg["cmd"] = "gomoku_eval";
            msg["callId"] = webCallId;
            PostToWeb(msg.ToString(Newtonsoft.Json.Formatting.None));
        }

        private bool TrySendGameCommand(string action)
        {
#if CF7_TEST_SEAMS
            if (GameCommandSenderForTests != null) return GameCommandSenderForTests(action);
#endif
            if (_socketServer == null || !_socketServer.IsClientReady) return false;
            return _socketServer.TrySend("{\"task\":\"cmd\",\"action\":\"" + action + "\"}\0");
        }

#if CF7_TEST_SEAMS
        internal Func<string, bool> GameCommandSenderForTests;
#endif

        internal bool TryOpenKShopForMaterialNavigation()
        {
            return TrySendGameCommand("shopPanelOpen");
        }

        internal void CloseKShopForMaterialNavigationNoFail()
        {
            if (!TrySendGameCommand("shopPanelClose"))
                _pauseNeedsRestore = true;
        }

        private bool TryReleaseGenericWebPanelPause()
        {
            return TrySendGameCommand("webPanelUnpause");
        }

        // Ordinary exits own the generic pause; navigation and business recovery use
        // their existing handoff protocols instead. Commit only for the exact source.
        private bool TryCloseOrdinaryPanelExact(string panel, string instance,
            bool dismissReturnStack = false)
        {
            PanelHostController host = _panelHost;
            return host != null && host.TryClosePanelExact(
                panel, instance, dismissReturnStack,
                () => ReferenceEquals(_panelHost, host)
                    && host.ActivePanelName == panel
                    && host.ActivePanelInstanceId == instance,
                () => CommitAcceptedPanelCloseEffects(panel, false, false),
                null);
        }

        private void CommitAcceptedPanelCloseEffects(
            string panel,
            bool returnBase,
            bool pauseReleaseHandled)
        {
            // Arena card IDs are session capabilities. Retire the exact session only after
            // Host accepts the close, so a close/reopen cannot replay a card from the old DOM.
            if (panel == "arena" && _arenaTask != null)
                _arenaTask.ClearPending();
            // stage-select 同位（P3）：close 接受即按精确实例清在途请求，不等 Host 泵执行；
            // Host 路径下观察器随后以同实例幂等重放。
            if (panel == "stage-select" && _stageSelectTask != null)
            {
                string stageSelectClosingInstance =
                    _panelHost != null && _panelHost.ActivePanelName == "stage-select"
                        ? _panelHost.ActivePanelInstanceId
                        : null;
                if (stageSelectClosingInstance != null)
                    _stageSelectTask.HandleAuthoritativePanelClosed(stageSelectClosingInstance);
            }
            string closeAction = ResolvePanelCloseGameCommand(panel);
            if (closeAction == "shopPanelClose")
            {
                if (!TrySendGameCommand(closeAction))
                    _pauseNeedsRestore = true;
            }
            else if (closeAction != null)
            {
                TrySendGameCommand(closeAction);
            }
            if (returnBase)
                TrySendGameCommand("arenaReturnBase");
            HostCloseContext closing=_panelHost?.ExecutingClose;
            if(closing!=null)closing.ReleaseGenericPause=!pauseReleaseHandled;
            else if (!pauseReleaseHandled)TryReleaseGenericWebPanelPause();
            if (closing==null && _onPanelStateChanged != null)
                _onPanelStateChanged(false);
        }

        public bool ReleaseLootPanelPause()
        {
            LootTask lootTask = _lootTask;
            if (!IsLootPauseReleaseAllowed(lootTask)) return false;
            return TryReleaseGenericWebPanelPause();
        }

        internal static bool IsLootPauseReleaseAllowed(LootTask lootTask)
        {
            return lootTask == null || !lootTask.RequiresDetachedReconcile;
        }

        public bool TryRequestLootPanelRecovery(LootPanelCoordinator.Binding binding,
            string reason)
        {
            string recoveryNonce = Guid.NewGuid().ToString("N");
            string command = BuildLootPanelRecoveryCommand(binding, reason, recoveryNonce);
            if (command == null) return false;
            LootTask lootTask = _lootTask;
            if (lootTask != null
                && !lootTask.PrepareConnectedTransportDetach(binding, recoveryNonce))
            {
                if (lootTask.IsAuthorityVisualCloseProvenExact(binding)) return true;
                int conflictingGeneration;
                if (_socketServer != null
                    && _socketServer.TryGetReadyGeneration(out conflictingGeneration))
                    _socketServer.ForceCloseCurrentClientIfGen(conflictingGeneration);
                LogManager.Log("event=loot_panel_recovery_fence_conflict");
                return false;
            }
            if (lootTask != null && lootTask.IsAuthorityVisualCloseProvenExact(binding))
                return true;
            int generation;
            if (_socketServer == null
                || !_socketServer.TryGetReadyGeneration(out generation))
                return false;
            if (lootTask != null && lootTask.IsAuthorityVisualCloseProvenExact(binding))
                return true;
            bool sent = _socketServer.TrySendIfGen(command + "\0", generation);
            if (sent)
            {
                if (lootTask != null)
                    lootTask.OnConnectedTransportRecoverySent(binding, generation,
                        recoveryNonce);
                return true;
            }

            // A local write failure does not itself make TcpClient.Connected false. Close only
            // the generation whose authority-handoff send failed so AS2 deterministically takes
            // its socket-detach proof path, without ever disconnecting a replacement.
            LogManager.Log("event=loot_panel_recovery_transport_failed generation=" + generation);
            _socketServer.ForceCloseCurrentClientIfGen(generation);
            return false;
        }

        /// <summary>
        /// 断言"打开 web 面板=暂停游戏"。由 PanelHostController.DoOpen 在每次真实打开时调用，
        /// 覆盖 returnTo 自动重开这条不经 LauncherCommandRouter.OpenPanel 的开面板路——否则
        /// 重开的面板背后游戏会以已恢复状态继续跑。AS2 webPanelPause 幂等（lease 已持则 no-op）。
        /// </summary>
        public bool AssertWebPanelPause()
        {
            return TrySendGameCommand("webPanelPause");
        }

        internal bool ReleaseWebPanelPauseAfterFailedOpen()
        {
            return TryReleaseGenericWebPanelPause();
        }

        private bool TryRetireCharacterBuildHostVisual(
            CharacterBuildTask task,
            string panelName,
            string panelInstanceId,
            int readyGeneration,
            string reason,
            Action unavailable = null,
            Action retired = null)
        {
            if (task == null || _panelHost == null)
                return false;
            bool queued =
                _panelHost.TryRetirePanelVisualExact(
                    panelName,
                    panelInstanceId,
                    delegate(
                        PanelHostController.VisualRetireOutcome
                            outcome)
                    {
                        if (outcome
                                == PanelHostController
                                    .VisualRetireOutcome
                                    .RetiredExact
                            || outcome
                                == PanelHostController
                                    .VisualRetireOutcome
                                    .VisualAlreadyAbsent)
                        {
                            if (retired != null) retired();
                            if (!task
                                    .ContinueDetachRecoveryAfterVisualRetired(
                                        readyGeneration)
                                && unavailable != null)
                            {
                                unavailable();
                            }
                            return;
                        }
                        LogManager.Log(
                            "[CharacterBuildTask] "
                            + (reason ?? "visual_retire")
                            + " recovery remains fenced: Host visual retire unavailable");
                        if (unavailable != null) unavailable();
                    });
            if (!queued)
            {
                LogManager.Log(
                    "[CharacterBuildTask] "
                    + (reason ?? "visual_retire")
                    + " recovery remains fenced: Host visual retire was not queued");
                if (unavailable != null) unavailable();
            }
            return queued;
        }

        internal static bool ShouldRetireInventoryOwnerOnWebNavigation(
            string panelName,
            bool characterBuildBound,
            bool equipmentTuningBound)
        {
            if (!IsInventoryOwnerPanel(panelName)) return false;
            return panelName != "workbench"
                || (!characterBuildBound && !equipmentTuningBound);
        }

        private void BeginInventoryOwnerWebNavigationRecovery()
        {
            string panelName = _panelHost != null
                ? _panelHost.ActivePanelName
                : null;
            string panelInstanceId = _panelHost != null
                ? _panelHost.ActivePanelInstanceId
                : null;
            bool characterBuildBound = _characterBuildTask != null
                && _characterBuildTask.HasBoundPanel;
            bool equipmentTuningBound = _equipmentTuningTask != null
                && _equipmentTuningTask.HasBoundPanel;
            if (!ShouldRetireInventoryOwnerOnWebNavigation(
                    panelName,
                    characterBuildBound,
                    equipmentTuningBound)
                || string.IsNullOrEmpty(panelInstanceId))
            {
                return;
            }

            SealPanelRequestOwner(
                panelName,
                panelInstanceId);
            if (_panelHost != null)
            {
                bool queued = _panelHost.TryClosePanelExact(
                    panelName,
                    panelInstanceId,
                    true,
                    delegate(bool closed)
                    {
                        if (!closed)
                        {
                            LogManager.Log(
                                "[InventoryTask] web navigation exact close was superseded: "
                                + panelName + " instance=" + panelInstanceId);
                            return;
                        }
                        CommitAcceptedPanelCloseEffects(
                            panelName,
                            false,
                            false);
                    });
                if (!queued)
                {
                    LogManager.Log(
                        "[InventoryTask] web navigation exact close was not queued: "
                        + panelName + " instance=" + panelInstanceId);
                }
                return;
            }

            CommitAcceptedPanelCloseEffects(
                panelName,
                false,
                false);
            ForceIdleState("inventory_owner_web_navigation");
        }

        private void BeginSkillWebNavigationRecovery()
        {
            if (_skillTask == null)
                return;
            string panelName = _panelHost != null
                ? _panelHost.ActivePanelName
                : null;
            string panelInstanceId = _panelHost != null
                ? _panelHost.ActivePanelInstanceId
                : null;
            if (!string.Equals(
                    panelName,
                    "skills",
                    StringComparison.Ordinal)
                || string.IsNullOrEmpty(
                    panelInstanceId))
            {
                return;
            }

            _skillTask.HandleAuthoritativePanelClosed(
                panelInstanceId);
            TryReleaseGenericWebPanelPause();
            if (_panelHost != null)
            {
                _panelHost.ClearReturnStack();
                if (!_panelHost
                        .TryRetirePanelVisualExact(
                            "skills",
                            panelInstanceId,
                            delegate(
                                PanelHostController
                                    .VisualRetireOutcome
                                    outcome)
                            {
                                if (outcome
                                    == PanelHostController
                                        .VisualRetireOutcome
                                        .HostUnavailable)
                                {
                                    LogManager.Log(
                                        "[SkillTask] web navigation visual retire unavailable");
                                }
                            }))
                {
                    LogManager.Log(
                        "[SkillTask] web navigation visual retire was not queued");
                }
                return;
            }
        }

        private void BeginCharacterBuildWebNavigationRecovery()
        {
            CharacterBuildTask task = _characterBuildTask;
            if (task == null || !task.HasBoundPanel) return;
            if (_commandRouter != null)
            {
                _commandRouter
                    .CancelCharacterBuildSkillsNavigation(
                        task.PanelInstanceId,
                        "web_navigation");
            }

            // Navigation destroys the one browser document that owns every Web panel visual.
            // Capture and retire whichever visual is current before recovery may release the
            // shared pause lease. The binding can be older than this visual in a repaired
            // pre-fence state, so visual identity and Character authority are deliberately
            // captured separately.
            bool trackedVisual = _panelHost != null
                && _panelHost.IsPanelOpen;
            string trackedPanel = trackedVisual
                ? _panelHost.ActivePanelName : null;
            string trackedInstance = trackedVisual
                ? _panelHost.ActivePanelInstanceId : null;
            int readyGeneration = 0;
            if (_socketServer != null)
                _socketServer.TryGetReadyGeneration(
                    out readyGeneration);
            if (!task.BeginWebViewDetachBarrier())
                return;

            // The old document can no longer own any panel lifecycle. Close the current visual
            // directly through Host state, without a Web close envelope or generic unpause.
            // CharacterBuild retains the exact binding until AS2 proves persistence + clean
            // revisions + pause release through the Host-only recovery.
            if (_panelHost != null)
            {
                _panelHost.ClearReturnStack();
                TryRetireCharacterBuildHostVisual(
                    task,
                    trackedVisual
                        ? trackedPanel : "workbench",
                    trackedVisual
                        ? trackedInstance
                        : task.PanelInstanceId,
                    readyGeneration,
                    "navigation");
                return;
            }

            task.ContinueDetachRecoveryAfterVisualRetired(
                readyGeneration);
        }

        public void OnSocketDisconnected(int closedGeneration)
        {
            if (closedGeneration <= 0) return;
            if (this.InvokeRequired)
            {
                try
                {
                    this.BeginInvoke(new Action<int>(OnSocketDisconnected), closedGeneration);
                }
                catch { }
                return;
            }
            if (closedGeneration <= _lastSocketDisconnectGeneration) return;
            _lastSocketDisconnectGeneration = closedGeneration;
            if (_materialShopNavigationCoordinator != null)
            {
                _materialShopNavigationCoordinator
                    .CancelAll("socket_disconnected");
            }
            if (_commandRouter != null)
            {
                _commandRouter
                    .CancelAllPanelNavigationIntents(
                        "socket_disconnected");
            }

            // Drain accepted loadout transport ownership and install the no-open barrier before
            // touching visuals. Recovery dispatch remains withheld until PanelHost's exact
            // visual-retire primitive proves that no Host panel is visible.
            CharacterBuildTask disconnectingBuild =
                _characterBuildTask;
            if (_commandRouter != null
                && disconnectingBuild != null)
            {
                _commandRouter
                    .CancelCharacterBuildSkillsNavigation(
                        disconnectingBuild.PanelInstanceId,
                        "socket_disconnected");
            }
            bool characterVisualRetirePending =
                disconnectingBuild != null
                && disconnectingBuild.BeginSocketDetachBarrier(
                    closedGeneration);
            bool characterPanelHostAvailable =
                characterVisualRetirePending
                && _panelHost != null;
            bool characterPanelHostVisual =
                characterPanelHostAvailable
                && _panelHost.IsPanelOpen;
            string expectedRetirePanel =
                characterPanelHostVisual
                    ? _panelHost.ActivePanelName
                    : "workbench";
            string expectedRetireInstance =
                characterPanelHostVisual
                    ? _panelHost.ActivePanelInstanceId
                    : (disconnectingBuild != null
                        ? disconnectingBuild.PanelInstanceId
                        : null);

            // Warlord task ownership is retired synchronously by XmlSocketServer's generic
            // disconnect event before this generation callback can be posted to the UI thread.
            // Snapshot only PanelHost's independent visual lease here: consulting StageTask after
            // its synchronous freeze would lose the distinction between tracked Stage and Phase C.
            bool trackedPanelOpen = _panelHost != null
                && _panelHost.IsPanelOpen;
            string trackedPanel = trackedPanelOpen
                ? _panelHost.ActivePanelName : null;
            string trackedPanelInstance = trackedPanelOpen
                ? _panelHost.ActivePanelInstanceId : null;
            bool trackedWarlordStage = trackedPanelOpen
                && string.Equals(
                    trackedPanel,
                    "warlord",
                    StringComparison.Ordinal)
                && _panelHost.HasTrackedPanelLease;

            // PanelHost 接管路径：联动关闭，确保 backdrop/HUD/Shield 都拨回 idle
            bool trackedLootDetach = trackedPanelOpen
                && trackedPanel == "loot"
                && _lootPanelCoordinator != null;
            if (trackedLootDetach)
            {
                PostToWeb(BuildPanelForceClosePayload("loot",
                    trackedPanelInstance, "disconnected"));
                if (_lootTask != null)
                    _lootTask.OnSocketTransportDetached(closedGeneration);
                _lootPanelCoordinator.ForceDetach("socket_disconnected");
            }
            else if (trackedPanelOpen)
            {
                if (trackedPanel == "skills" && _skillTask != null)
                {
                    _skillTask.HandleAuthoritativePanelClosed(trackedPanelInstance);
                }
                if (trackedPanel == "kshop") _pauseNeedsRestore = true;
                string forceClose = BuildPanelForceClosePayload(
                    trackedPanel, trackedPanelInstance, "disconnected");
                if (forceClose != null) PostToWeb(forceClose);
                else LogManager.Log("[Workbench] exact force_close suppressed: missing tracked instance");
                // 断线属异常路径，不要让 returnTo 链路在已经混乱的状态上又拉起上层 panel。
                _panelHost.ClearReturnStack();
                bool disconnectCloseQueued = characterVisualRetirePending
                    || (trackedWarlordStage
                        ? _panelHost.TryCloseTrackedPanelExact(
                            trackedPanel,
                            trackedPanelInstance,
                            null)
                        : _panelHost.TryClosePanelExact(
                            trackedPanel,
                            trackedPanelInstance,
                            null));
                if (!disconnectCloseQueued)
                {
                    LogManager.Log(
                        "[PanelHost] disconnect exact close was not queued");
                }
            }
            if (characterPanelHostAvailable)
            {
                _panelHost.ClearReturnStack();
                TryRetireCharacterBuildHostVisual(
                    disconnectingBuild,
                    expectedRetirePanel,
                    expectedRetireInstance,
                    0,
                    "socket_detach");
            }
            else if (characterVisualRetirePending)
            {
                ForceIdleState(
                    "character_build_socket_detach");
                disconnectingBuild
                    .ContinueDetachRecoveryAfterVisualRetired(
                        0);
            }
            if (_shopTask != null) _shopTask.ClearPending();
            if (_inventoryTask != null) _inventoryTask.ClearPending();
            if (_lootTask != null && !trackedLootDetach)
                _lootTask.OnSocketTransportDetached(closedGeneration);
            if (_npcShopTask != null) _npcShopTask.ClearPending();
            if (_craftingTask != null) _craftingTask.ClearPending();
            if (_hairdresserTask != null) _hairdresserTask.ClearPending();
            if (_plasticSurgeryTask != null) _plasticSurgeryTask.ClearPending();
            if (_garagePurchaseTask != null) _garagePurchaseTask.ClearPending();
            if (_sleepTask != null) _sleepTask.ClearPending();
            _modifierOverlay?.OnSocketDisconnected(closedGeneration);
            if (_subwaySelectTask != null) _subwaySelectTask.ClearPending();
            if (_eggStageSelectTask != null) _eggStageSelectTask.ClearPending();
            _bookComicTask?.OnDisconnected();
            _cf6HighwayTask?.OnDisconnected();
            if (_bookshelfTask != null) _bookshelfTask.ClearPending();
            if (_gymTrainingTask != null) _gymTrainingTask.OnSocketDisconnected();
            if (_settingsTask != null) _settingsTask.ClearPending();
            if (_equipmentTuningTask != null) _equipmentTuningTask.ClearPending();
            // Flash's policy-file probe is also a socket generation, but never owns a trainer.
            // Preserve known cleanup/write intents; do not invent global cleanup before handshake.
            if (_skillTask != null) _skillTask.ClearPending(closedGeneration == _lastSocketReadyGeneration);
            if (_mapTask != null) _mapTask.ClearPending();
            if (_stageSelectTask != null) _stageSelectTask.ClearPending();
            if (_arenaTask != null) _arenaTask.ClearPending();
            if (_petTask != null) _petTask.ClearPending();
            if (_mercTask != null) _mercTask.ClearPending();
            if (_taskTask != null) _taskTask.ClearPending();
            if (_intelligenceTask != null) _intelligenceTask.ClearPending();
            if (_meridiansTask != null) _meridiansTask.ClearPending();
            if (_blackMarketTask != null)
                _blackMarketTask.RetireObservation();
        }

        public void OnSocketReconnected(int readyGeneration)
        {
            if (readyGeneration <= 0) return;
            if (this.InvokeRequired)
            {
                try
                {
                    this.BeginInvoke(
                        new Action<int>(
                            OnSocketReconnected),
                        readyGeneration);
                }
                catch { }
                return;
            }

            _lastSocketReadyGeneration = Math.Max(_lastSocketReadyGeneration, readyGeneration);
            if (_pauseNeedsRestore)
            {
                if (TrySendGameCommand("shopPanelClose"))
                    _pauseNeedsRestore = false;
            }
            // Generic panels can release their stale pause lease immediately. Loot is stricter:
            // AS2 must first reconcile the exact detached authority and prove the same-object
            // suspended/terminal handoff. The completion callback performs idempotent unpause.
            bool lootReconcilePending = _lootTask != null
                && _lootTask.RequiresDetachedReconcile;
            bool characterRecoveryPending =
                _characterBuildTask != null
                && _characterBuildTask
                    .RequiresDetachRecovery;
            if (lootReconcilePending) _lootTask.OnSocketReconnected();
            if (characterRecoveryPending)
                _characterBuildTask.OnSocketReconnected(
                    readyGeneration);
            if (!lootReconcilePending
                && !characterRecoveryPending
                && (_characterBuildTask == null
                    || !_characterBuildTask
                        .BlocksPauseReleaseAfterDisconnect))
                TryReleaseGenericWebPanelPause();
            if (_skillTask != null) _skillTask.OnSocketReconnected();
        }

        #endregion

        #region 辅助方法

        private LauncherCommandRouter _commandRouter;

        /// <summary>
        /// 二阶段注入：Program.cs 装配后调本方法绑定 router。
        /// 未注入时 HandleButtonClick 走旧 inline switch（仅过渡期；装配完成后所有路径都进 router）。
        /// </summary>
        public void SetCommandRouter(LauncherCommandRouter router)
        {
            _commandRouter = router;
        }

        private void HandleButtonClick(string key)
        {
            HandleButtonClick(key, null);
        }

        /// <summary>
        /// 按钮点击入口（薄包装）。Phase 2 起所有命令分发交给 LauncherCommandRouter。
        /// </summary>
        private void HandleButtonClick(string key, string rawJson)
        {
            if (_commandRouter != null)
            {
                _commandRouter.Dispatch(key, rawJson);
                return;
            }
            // Fallback：router 未注入（启动早期/单测）→ 不处理，写日志便于排查
            LogManager.Log("[Panel] HandleButtonClick before router wired, key=" + key);
        }

        public void RequestOpenPanel(string panelName, string source)
        {
            RequestOpenPanel(panelName, source, null, null, null, null, null, null);
        }

        public void RequestOpenPanel(string panelName, string source, string pageId)
        {
            RequestOpenPanel(panelName, source, pageId, null, null, null, null, null);
        }

        public void RequestOpenPanel(string panelName, string source, string pageId, string frameLabel)
        {
            RequestOpenPanel(panelName, source, pageId, frameLabel, null, null, null, null);
        }

        public void RequestOpenPanel(string panelName, string source, string pageId, string frameLabel, string returnFrameLabel)
        {
            RequestOpenPanel(panelName, source, pageId, frameLabel, returnFrameLabel, null, null, null);
        }

        public void RequestOpenPanel(string panelName, string source, string pageId, string frameLabel, string returnFrameLabel,
            string returnToPanel, string returnToInitDataJson)
        {
            RequestOpenPanel(panelName, source, pageId, frameLabel, returnFrameLabel, returnToPanel, returnToInitDataJson, null);
        }

        public void RequestOpenPanel(string panelName, string source, string pageId, string frameLabel, string returnFrameLabel,
            string returnToPanel, string returnToInitDataJson, string initDataExtrasJson)
        {
            RequestOpenPanel(
                panelName,
                source,
                pageId,
                frameLabel,
                returnFrameLabel,
                returnToPanel,
                returnToInitDataJson,
                initDataExtrasJson,
                null);
        }

        public void RequestOpenPanel(string panelName, string source, string pageId, string frameLabel, string returnFrameLabel,
            string returnToPanel, string returnToInitDataJson, string initDataExtrasJson,
            string openRequestId)
        {
            if (_disposed) return;
            int modifierConnection = 0;
            if (string.Equals(panelName, "modifier", StringComparison.OrdinalIgnoreCase)
                && (_socketServer == null || !_socketServer.TryGetReadyGeneration(out modifierConnection))) return;
            RequestOpenPanelForConnection(panelName, source, pageId, frameLabel, returnFrameLabel,
                returnToPanel, returnToInitDataJson, initDataExtrasJson, openRequestId, modifierConnection);
        }

        private void RequestOpenPanelForConnection(string panelName, string source, string pageId, string frameLabel,
            string returnFrameLabel, string returnToPanel, string returnToInitDataJson, string initDataExtrasJson,
            string openRequestId, int modifierConnection)
        {
            if (_disposed) return;
            if (this.IsHandleCreated && this.InvokeRequired)
            {
                try
                {
                    this.BeginInvoke(new Action(delegate()
                    {
                        RequestOpenPanelForConnection(panelName, source, pageId, frameLabel, returnFrameLabel,
                            returnToPanel, returnToInitDataJson, initDataExtrasJson, openRequestId, modifierConnection);
                    }));
                }
                catch { }
                return;
            }

            if (_commandRouter != null)
            {
                _commandRouter.RequestOpenPanel(panelName, source, pageId, frameLabel, returnFrameLabel,
                    returnToPanel, returnToInitDataJson, initDataExtrasJson, openRequestId, modifierConnection);
                return;
            }
            LogManager.Log("[Panel] RequestOpenPanel before router wired, panel=" + (panelName ?? "<null>"));
        }

        /// <summary>通过 XmlSocket 向 AS2 发送游戏命令。</summary>
        private void SendGameCommand(string action)
        {
            if (_socketServer == null) return;
            _socketServer.Send("{\"task\":\"cmd\",\"action\":\"" + action + "\"}\0");
        }

        /// <summary>通过 XmlSocket 向 AS2 发送带参数的游戏命令。</summary>
        private void SendGameCommand(string action, string extraJsonFields)
        {
            if (_socketServer == null) return;
            _socketServer.Send("{\"task\":\"cmd\",\"action\":\"" + action + "\"," + extraJsonFields + "}\0");
        }

        private static int ExtractInt(string json, string key)
        {
            int idx = json.IndexOf(key);
            if (idx < 0) return 0;
            idx += key.Length;
            int end = idx;
            while (end < json.Length && (char.IsDigit(json[end]) || json[end] == '-'))
                end++;
            int val;
            if (int.TryParse(json.Substring(idx, end - idx), out val))
                return val;
            return 0;
        }

        private static string ExtractString(string json, string key)
        {
            int idx = json.IndexOf(key);
            if (idx < 0) return null;
            idx += key.Length;
            int end = json.IndexOf('"', idx);
            if (end < 0) return null;
            return json.Substring(idx, end - idx);
        }

        /// <summary>转义字符串供 JS 单引号字面量使用。</summary>
        private static string EscapeForJs(string text)
        {
            return text.Replace("\\", "\\\\").Replace("'", "\\'").Replace("\n", "\\n").Replace("\r", "");
        }

        // ── Jukebox 消息处理 ──

        internal static bool TryParseStrictJukeboxMessage(
            string json,
            out JObject parsed)
        {
            parsed = null;
            if (string.IsNullOrEmpty(json)) return false;
            try
            {
                parsed = JObject.Parse(json, StrictJukeboxJsonSettings);
                return HasExactStringValue(parsed["type"], "jukebox") &&
                    IsNonEmptyString(parsed["cmd"]);
            }
            catch
            {
                parsed = null;
                return false;
            }
        }

        internal static bool IsQualifiedJukeboxPlayRequest(
            JObject parsed,
            Func<string, bool> isTrackAvailable,
            out string title)
        {
            title = null;
            if (!HasOnlyObjectKeys(parsed, "type", "cmd", "title") ||
                !HasExactStringValue(parsed["type"], "jukebox") ||
                !HasExactStringValue(parsed["cmd"], "play") ||
                !IsNonEmptyString(parsed["title"]) ||
                isTrackAvailable == null)
            {
                return false;
            }

            string candidate = parsed.Value<string>("title");
            if (!isTrackAvailable(candidate)) return false;
            title = candidate;
            return true;
        }

        internal static bool IsQualifiedJukeboxSeekRequest(
            JObject parsed,
            out double seconds)
        {
            seconds = 0;
            if (!HasOnlyObjectKeys(parsed, "type", "cmd", "sec") ||
                !HasExactStringValue(parsed["type"], "jukebox") ||
                !HasExactStringValue(parsed["cmd"], "seek") ||
                parsed["sec"] == null ||
                (parsed["sec"].Type != JTokenType.Integer &&
                    parsed["sec"].Type != JTokenType.Float))
            {
                return false;
            }

            double candidate;
            try
            {
                candidate = parsed["sec"].Value<double>();
            }
            catch
            {
                return false;
            }
            if (double.IsNaN(candidate) || double.IsInfinity(candidate) ||
                candidate < 0 || candidate > 86400)
            {
                return false;
            }
            seconds = candidate;
            return true;
        }

        private void HandleJukeboxMessage(string json)
        {
            JObject parsed;
            if (!TryParseStrictJukeboxMessage(json, out parsed))
            {
                LogManager.Log("[Jukebox] Strict JSON/schema rejection");
                return;
            }
            string cmd = parsed.Value<string>("cmd");

            switch (cmd)
            {
                case "play":
                    {
                        string title;
                        if (!IsQualifiedJukeboxPlayRequest(
                                parsed,
                                delegate(string candidate)
                                {
                                    return _musicCatalog != null &&
                                        _musicCatalog.IsTrackAvailableForPlayback(
                                            candidate);
                                },
                                out title))
                        {
                            LogManager.Log(
                                "[Jukebox] play rejected by catalog qualification");
                            return;
                        }
                        SendGameCommandWithData("jukeboxPlay",
                            "\"title\":\"" + EscapeJsonString(title) + "\"");
                    }
                    break;
                case "override":
                    {
                        bool over = parsed.Value<bool?>("value") ?? false;
                        SendGameCommandWithData("jukeboxOverride",
                            "\"value\":" + (over ? "true" : "false"));
                    }
                    break;
                case "trueRandom":
                    {
                        bool tr = parsed.Value<bool?>("value") ?? false;
                        SendGameCommandWithData("jukeboxTrueRandom",
                            "\"value\":" + (tr ? "true" : "false"));
                    }
                    break;
                case "playMode":
                    {
                        string mode = parsed.Value<string>("value");
                        if (!string.IsNullOrEmpty(mode))
                            SendGameCommandWithData("jukeboxPlayMode",
                                "\"value\":\"" + EscapeJsonString(mode) + "\"");
                    }
                    break;
                case "seek":
                    {
                        double seconds;
                        if (!IsQualifiedJukeboxSeekRequest(parsed, out seconds))
                        {
                            LogManager.Log("[Jukebox] seek rejected by strict schema");
                            return;
                        }
                        SendGameCommandWithData("jukeboxSeek",
                            "\"seconds\":" + seconds.ToString("R", CultureInfo.InvariantCulture));
                    }
                    break;
                case "pause":
                    Audio.AudioEngine.ma_bridge_bgm_pause();
                    break;
                case "resume":
                    Audio.AudioEngine.ma_bridge_bgm_resume();
                    break;
                case "stop":
                    // 不 resume — 直接让 Flash 侧 stopBGM 处理
                    // （native 层 bgm_stop 对已暂停的 sound 同样有效）
                    SendGameCommand("jukeboxStop");
                    break;
                case "volGlobal":
                    {
                        int vg = parsed.Value<int?>("value") ?? 0;
                        SendGameCommandWithData("setGlobalVolume", "\"value\":" + vg);
                    }
                    break;
                case "volBgm":
                    {
                        int vb = parsed.Value<int?>("value") ?? 0;
                        SendGameCommandWithData("setBGMVolume", "\"value\":" + vb);
                    }
                    break;
                case "loadHelp":
                    LoadAndPushHelp();
                    break;
                case "requestCatalog":
                    // Phase 5 jukebox panel 在 onOpen 时请求当前 catalog——
                    // 因 MusicCatalog.CatalogChanged 是一次性增量推送（启动期 / 文件变更），
                    // 后续打开的 panel 错过推送，需主动 pull。
                    if (_musicCatalog != null && _webReady)
                    {
                        try { PostToWeb(_musicCatalog.GetFullCatalogJson()); }
                        catch (Exception ex) { LogManager.Log("[Jukebox] requestCatalog failed: " + ex.Message); }
                    }
                    break;
            }
        }

        private void LoadAndPushHelp()
        {
            try
            {
                // 读取 sounds/README.md
                string readmePath = System.IO.Path.Combine(
                    _projectRoot,
                    "sounds", "README.md");
                if (!System.IO.File.Exists(readmePath))
                {
                    PostToWeb("{\"type\":\"helpText\",\"text\":\"帮助文件未找到\"}");
                    return;
                }
                string text = System.IO.File.ReadAllText(readmePath, System.Text.Encoding.UTF8);
                // 转义为 JSON 字符串
                System.Text.StringBuilder sb = new System.Text.StringBuilder(text.Length + 64);
                sb.Append("{\"type\":\"helpText\",\"text\":\"");
                for (int i = 0; i < text.Length; i++)
                {
                    char c = text[i];
                    switch (c)
                    {
                        case '\\': sb.Append("\\\\"); break;
                        case '"': sb.Append("\\\""); break;
                        case '\n': sb.Append("\\n"); break;
                        case '\r': break; // skip
                        case '\t': sb.Append("\\t"); break;
                        default: sb.Append(c); break;
                    }
                }
                sb.Append("\"}");
                PostToWeb(sb.ToString());
            }
            catch (Exception ex)
            {
                LogManager.Log("[Jukebox] LoadHelp error: " + ex.Message);
            }
        }

        private void SendGameCommandWithData(string action, string extraFields)
        {
            if (_socketServer == null) return;
            _socketServer.Send("{\"task\":\"cmd\",\"action\":\"" + action + "\"," + extraFields + "}\0");
        }

        private static float ExtractFloat(string json, string key)
        {
            int idx = json.IndexOf(key);
            if (idx < 0) return 0f;
            idx += key.Length;
            int end = idx;
            while (end < json.Length && (char.IsDigit(json[end]) || json[end] == '.' || json[end] == '-'))
                end++;
            float val;
            if (float.TryParse(json.Substring(idx, end - idx),
                System.Globalization.NumberStyles.Float,
                System.Globalization.CultureInfo.InvariantCulture, out val))
                return val;
            return 0f;
        }

        private static string EscapeJsonString(string s)
        {
            if (s == null) return "";
            return s.Replace("\\", "\\\\").Replace("\"", "\\\"");
        }

        #endregion
    }
}
