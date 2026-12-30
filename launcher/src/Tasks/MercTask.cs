using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text.RegularExpressions;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using CF7Launcher.Bus;
using CF7Launcher.Guardian;

namespace CF7Launcher.Tasks
{
    /// <summary>
    /// 佣兵面板 WebView <-> Flash 双层 callId 桥接。
    /// 与 PetTask / ArenaTask 同构：
    ///   Web   -> C#   {type:"panel", panel:"mercs", cmd, callId, panelInstanceId, ...}
    ///   C#    -> Flash {task:"cmd", action:"mercSnapshot/mercHireList/...", callId:fid, ...}
    ///   Flash -> C#   {task:"merc_response", callId:fid, success, ...}
    ///   C#    -> Web   {type:"panel_resp", panel:"mercs", cmd, callId, panelInstanceId, success, ...}
    /// </summary>
    public sealed class MercTask : IDisposable
    {
        private sealed class PendingRequest
        {
            public string WebCmd;
            public string PanelInstanceId;
            public bool IsMutation => WebCmd is "hire" or "world_hire" or "deploy" or "dismiss" or "revive"
                or "loadout_deliver" or "loadout_replace" or "loadout_withdraw" or "loadout_suppress";
        }

        private const int DefaultTimeoutMs = 10000;
        private const int FirstEquipmentSlot = 6;
        private const int LastEquipmentSlot = 15;
        private const int GrenadeSlot = 16;
        private static readonly Regex ValidOpaque =
            new Regex("^[A-Za-z0-9._~-]{1,160}$", RegexOptions.Compiled);

        private readonly PanelPendingCallTracker<PendingRequest> _pendingCalls;
        private Action<string> _postToWeb;
        private Action<Action> _invokeOnUI;
        private readonly object _lock = new object();
        private string _panelInstanceId;
        private bool _disposed;

        public MercTask(XmlSocketServer socket)
            : this(
                delegate { return socket != null && socket.IsClientReady; },
                delegate(string payload)
                {
                    return socket != null && socket.TrySend(payload);
                },
                DefaultTimeoutMs)
        {
        }

        public MercTask(Func<bool> isClientReady, Action<string> send)
            : this(isClientReady, AdaptSend(send), DefaultTimeoutMs)
        {
        }

        internal MercTask(
            Func<bool> isClientReady,
            Func<string, bool> trySend,
            int timeoutMs)
        {
            _pendingCalls = new PanelPendingCallTracker<PendingRequest>(
                isClientReady,
                trySend,
                timeoutMs,
                HandlePendingEnded);
        }

        public void SetPostToWeb(Action<string> post) { _postToWeb = post; }
        public void SetInvoker(Action<Action> invoker) { _invokeOnUI = invoker; }

        public string PanelInstanceId
        {
            get { lock (_lock) return _panelInstanceId; }
        }

        public bool BindPanelInstance(string panelInstanceId)
        {
            if (!IsOpaque(panelInstanceId)) return false;
            lock (_lock)
            {
                if (_disposed) return false;
                if (string.Equals(_panelInstanceId, panelInstanceId, StringComparison.Ordinal))
                    return true;
                _pendingCalls.Clear();
                _panelInstanceId = panelInstanceId;
                return true;
            }
        }

        public void ClearPanelInstance()
        {
            lock (_lock)
            {
                _pendingCalls.Clear();
                _panelInstanceId = null;
            }
        }

        public void Dispose()
        {
            lock (_lock)
            {
                if (_disposed) return;
                _disposed = true;
                _panelInstanceId = null;
                _pendingCalls.Dispose();
            }
        }

        public void HandleWebRequest(string cmd, JObject parsed)
        {
            LogManager.Log("[MercTask] HandleWebRequest: cmd=" + cmd);
            string webCallId = parsed != null ? parsed.Value<string>("callId") : null;
            string requestedInstance = parsed != null
                ? parsed.Value<string>("panelInstanceId") : null;
            if (!IsOpaque(webCallId))
            {
                LogManager.Log("[MercTask] webCallId is empty");
                return;
            }
            string boundInstance;
            lock (_lock) boundInstance = _disposed ? null : _panelInstanceId;
            if (!IsOpaque(boundInstance)
                || !string.Equals(boundInstance, requestedInstance, StringComparison.Ordinal))
            {
                RespondError(webCallId, cmd, requestedInstance, "panel_instance_expired");
                return;
            }

            if (!_pendingCalls.IsReady())
            {
                RespondError(webCallId, cmd, requestedInstance, "disconnected");
                return;
            }

            string action;
            switch (cmd)
            {
                case "snapshot":
                    action = "mercSnapshot";
                    break;
                case "hire_list":
                    action = "mercHireList";
                    break;
                case "deploy":
                    action = "mercDeploy";
                    break;
                case "dismiss":
                    action = "mercDismiss";
                    break;
                case "hire":
                    action = "mercHire";
                    break;
                case "world_hire":
                    // 世界内雇佣（NPC 处确认）：转发 mercWorldHire；AS2 用 _pendingHireNpc 读权威，
                    // web 不传金额/数据。回 hired:true（前端关面板）。见 设计 §3.3。
                    action = "mercWorldHire";
                    break;
                case "revive":
                    action = "mercRevive";
                    break;
                case "equip_tooltip":
                    action = "mercEquipTooltip";
                    break;
                // 佣兵装备托管一期（见 佣兵装备托管-设计-2026-08-23 §7）
                case "loadout_deliver":
                    action = "mercLoadoutDeliver";
                    break;
                case "loadout_replace":
                    action = "mercLoadoutReplace";
                    break;
                case "loadout_withdraw":
                    action = "mercLoadoutWithdraw";
                    break;
                case "loadout_candidates":
                    action = "mercLoadoutCandidates";
                    break;
                case "loadout_tooltip":
                    action = "mercLoadoutTooltip";
                    break;
                case "loadout_suppress":
                    action = "mercLoadoutSuppress";
                    break;
                default:
                    RespondError(webCallId, cmd, requestedInstance, "unsupported_cmd");
                    return;
            }

            int fid;
            bool ownerExpired;
            lock (_lock)
            {
                ownerExpired = _disposed
                    || !string.Equals(
                        _panelInstanceId,
                        requestedInstance,
                        StringComparison.Ordinal);
                if (ownerExpired)
                {
                    fid = 0;
                }
                else if (!_pendingCalls.TryBegin(
                    webCallId,
                    new PendingRequest
                    {
                        WebCmd = cmd,
                        PanelInstanceId = requestedInstance
                    },
                    out fid)) return;
                else
                {
                    JObject flashMsg = PanelBridge.BuildFlashCommand(action, fid, parsed);
                    string flashJson = flashMsg.ToString(Formatting.None);
                    LogManager.Log("[MercTask] -> Flash: " + flashJson);
                    _pendingCalls.Send(fid, flashJson + "\0");
                }
            }
            if (ownerExpired)
                RespondError(webCallId, cmd, requestedInstance, "panel_instance_expired");
        }

        internal CF7Launcher.Tooltips.TooltipResponseOwner ResolveTooltipOwner(int fid)
        {
            if (!_pendingCalls.TryPeek(fid, out var pending)) return CF7Launcher.Tooltips.TooltipResponseOwner.NoPending;
            var entry = pending.Context;
            if (entry.WebCmd != "equip_tooltip" && entry.WebCmd != "loadout_tooltip") return null;
            return CF7Launcher.Tooltips.TooltipResponseOwner.Create("merc", "mercs", entry.PanelInstanceId,
                pending.WebCallId, fid, null,
                () => _pendingCalls.TryPeek(fid, out var current) && ReferenceEquals(current, pending),
                () =>
                {
                    if (_pendingCalls.TryCompleteExact(fid, pending, out _))
                        RespondError(pending.WebCallId, entry.WebCmd, entry.PanelInstanceId, "stale_state");
                });
        }

        public void HandleFlashResponse(JObject msg, Action<string> respond)
        {
            LogManager.Log("[MercTask] <- Flash response received");
            int fid = msg != null ? msg.Value<int>("callId") : 0;
            PanelPendingCall<PendingRequest> pendingCall;
            if (!_pendingCalls.TryComplete(fid, out pendingCall))
            {
                if (respond != null) respond(null);
                return;
            }
            PendingRequest entry = pendingCall.Context;

            if (!TrySanitizeEquipmentProjections(msg))
            {
                // Team re-reads the roster before unlocking an ambiguous write.
                RespondError(pendingCall.WebCallId, entry.WebCmd, entry.PanelInstanceId,
                    entry.IsMutation ? "delivery_unknown" : "malformed_response");
                if (respond != null) respond(null);
                return;
            }

            msg.Remove("task");
            msg["type"] = "panel_resp";
            msg["panel"] = "mercs";
            msg["cmd"] = entry.WebCmd;
            msg["callId"] = pendingCall.WebCallId;
            msg["panelInstanceId"] = entry.PanelInstanceId;

            string json = msg.ToString(Formatting.None);
            PostToWeb(json);
            if (respond != null) respond(null);
        }

        private static bool TrySanitizeEquipmentProjections(JObject response)
        {
            try
            {
                if (!TrySanitizeMercSummaries(response["snapshot"], "hiredMercs")
                    || !TrySanitizeMercSummaries(response["hireList"], "hireable")
                    || !TrySanitizeLoadout(response["loadout"], out JObject loadout)) return false;
                if (loadout != null) response["loadout"] = loadout;
                JToken inventory = response["inventorySnapshot"];
                if (inventory != null && inventory.Type != JTokenType.Null)
                {
                    if (!InventoryTask.TrySanitizeSnapshot(inventory as JObject, out JObject clean)) return false;
                    response["inventorySnapshot"] = clean;
                }
                if (response["candidates"] == null) return true;
                if (!TrySanitizeCandidates(response["candidates"] as JArray, out JArray candidates)) return false;
                response["candidates"] = candidates;
                return true;
            }
            catch (Exception ex) when (ex is ArgumentException or InvalidCastException or FormatException or OverflowException)
            {
                return false;
            }
        }

        private static bool TrySanitizeMercSummaries(JToken token, string field)
        {
            if (token == null) return true;
            if (!(token is JObject roster) || !(roster[field] is JArray summaries)) return false;
            foreach (JToken summary in summaries)
                if (!HasValidMercSummary(summary as JObject)) return false;
            return true;
        }

        // OpenTeamPanel also uses this entry before forwarding world-hire detail.
        internal static bool HasValidMercSummary(JObject merc)
        {
            if (merc == null || !TrySanitizeLoadout(merc["loadout"], out JObject loadout)
                || !TrySanitizeEquippedItems(merc["equips"], out JArray equips)) return false;
            if (loadout != null) merc["loadout"] = loadout;
            if (equips != null) merc["equips"] = equips;
            return true;
        }

        private static bool TrySanitizeEquippedItems(JToken token, out JArray equips)
        {
            equips = null;
            if (token == null) return true;
            if (!(token is JArray rows)) return false;
            var clean = new JArray();
            var seen = new HashSet<int>();
            foreach (JToken equip in rows)
            {
                if (!(equip is JObject row)
                    || !InventoryTask.TryReadInteger(row["slot"], FirstEquipmentSlot, GrenadeSlot, out int slot)
                    || !seen.Add(slot)
                    || !TrySanitizeItemBrief(row, slot != GrenadeSlot, true, slot, out JObject brief)) return false;
                clean.Add(brief);
            }
            equips = clean;
            return true;
        }

        private static bool TrySanitizeLoadout(JToken token, out JObject clean)
        {
            clean = null;
            if (token == null) return true;
            if (!(token is JObject loadout) || loadout.Count != 8
                || !InventoryTask.TryReadInteger(loadout["version"], 1, 1, out _)
                || !InventoryTask.TryReadInteger(loadout["loadoutRevision"], 0, int.MaxValue, out int revision)
                || loadout["canOperate"]?.Type != JTokenType.Boolean
                || loadout["equipLocked"]?.Type != JTokenType.Boolean
                || loadout["combatLocked"]?.Type != JTokenType.Boolean
                || !IsValidDeployState(loadout["deployState"])
                || !TrySanitizeEquipmentSlots(loadout["writableSlots"] as JArray, out JArray writableSlots)
                || !(loadout["slots"] is JObject slots)) return false;

            var cleanSlots = new JObject();
            foreach (JProperty property in slots.Properties())
            {
                if (!int.TryParse(property.Name, NumberStyles.None, CultureInfo.InvariantCulture, out int slotId)
                    || slotId < FirstEquipmentSlot || slotId > LastEquipmentSlot
                    || property.Name != slotId.ToString(CultureInfo.InvariantCulture)
                    || !(property.Value is JObject slot) || slot.Count != 3
                    || slot["state"]?.Type != JTokenType.String
                    || !TrySanitizeOptionalBrief(slot["preset"], true, out JToken preset)
                    || !TrySanitizeOptionalBrief(slot["custody"], false, out JToken custody)) return false;
                string state = slot.Value<string>("state");
                if (!(state is "preset" or "suppressed" or "custody" or "custody_corrupt")
                    || ((state == "custody") != (custody.Type == JTokenType.Object))
                    || (state == "suppressed" && preset.Type != JTokenType.Object)) return false;
                cleanSlots[property.Name] = new JObject { ["state"] = state, ["preset"] = preset, ["custody"] = custody };
            }
            clean = new JObject
            {
                ["version"] = 1,
                ["loadoutRevision"] = revision,
                ["canOperate"] = loadout.Value<bool>("canOperate"),
                ["equipLocked"] = loadout.Value<bool>("equipLocked"),
                ["combatLocked"] = loadout.Value<bool>("combatLocked"),
                ["deployState"] = loadout["deployState"].DeepClone(),
                ["writableSlots"] = writableSlots,
                ["slots"] = cleanSlots
            };
            return true;
        }

        private static bool IsValidDeployState(JToken token) => token?.Type == JTokenType.Null
            || InventoryTask.TryReadInteger(token, -1, 1, out _);

        private static bool TrySanitizeOptionalBrief(JToken token, bool withRaw, out JToken clean)
        {
            clean = JValue.CreateNull();
            if (token?.Type == JTokenType.Null) return true;
            if (!TrySanitizeItemBrief(token as JObject, true, withRaw, null, out JObject brief)) return false;
            clean = brief;
            return true;
        }

        private static bool TrySanitizeItemBrief(JObject item, bool equipment, bool withRaw, int? slot,
            out JObject clean)
        {
            clean = null;
            if (item == null || !InventoryTask.IsStrictProjectionText(item["name"], 256, false)
                || !InventoryTask.IsStrictProjectionText(item["displayname"], 256, false)
                || !InventoryTask.IsStrictProjectionText(item["icon"], 256, false)
                || !InventoryTask.TryReadInteger(item["level"], 1, int.MaxValue, out int level)
                || (withRaw && !InventoryTask.IsStrictProjectionText(item["raw"], 1024, false))) return false;

            var brief = new JObject
            {
                ["name"] = item.Value<string>("name"),
                ["displayname"] = item.Value<string>("displayname"),
                ["icon"] = item.Value<string>("icon"),
                ["level"] = level
            };
            if (withRaw) brief["raw"] = item.Value<string>("raw");
            if (slot.HasValue) brief["slot"] = slot.Value;

            if (item.Count != brief.Count)
            {
                JToken stats = item["compareStats"];
                if (!equipment || item.Count != brief.Count + (stats == null ? 5 : 6)
                    || !InventoryTask.IsStrictProjectionText(item["rarity"], 256, true)
                    || item["tierSlotUsed"]?.Type != JTokenType.Boolean
                    || !InventoryTask.TryReadInteger(item["modSlotCapacity"], 0, int.MaxValue, out int capacity)
                    || !InventoryTask.TryReadInteger(item["modSlotUsed"], 0, int.MaxValue, out int used)
                    || !InventoryTask.TrySanitizeMods(item["modSlots"] as JArray, out JArray mods)
                    || mods.Count > used || !CompareStatsProjection.IsValidOptional(stats, true)) return false;
                brief["rarity"] = item.Value<string>("rarity");
                brief["tierSlotUsed"] = item.Value<bool>("tierSlotUsed");
                brief["modSlotCapacity"] = capacity;
                brief["modSlotUsed"] = used;
                brief["modSlots"] = mods;
                if (stats != null) brief["compareStats"] = stats.DeepClone();
            }
            clean = brief;
            return true;
        }

        private static bool TrySanitizeEquipmentSlots(JArray slots, out JArray clean)
        {
            clean = null;
            if (slots == null) return false;
            var seen = new HashSet<int>();
            var result = new JArray();
            foreach (JToken token in slots)
            {
                if (!InventoryTask.TryReadInteger(token, FirstEquipmentSlot, LastEquipmentSlot, out int slot)
                    || !seen.Add(slot)) return false;
                result.Add(slot);
            }
            clean = result;
            return true;
        }

        private static bool TrySanitizeCandidates(JArray candidates, out JArray clean)
        {
            clean = null;
            if (candidates == null) return false;
            var result = new JArray();
            foreach (JToken token in candidates)
            {
                if (!(token is JObject row) || (row.Count != 3 && row.Count != 6)
                    || !CharacterBuildProtocol.TryNormalizeBackpackSource(row["source"] as JObject, out JObject source)
                    || !InventoryTask.TrySanitizeItem(row["item"] as JObject, out JObject item)
                    || !TrySanitizeEquipmentSlots(row["eligibleSlots"] as JArray, out JArray slots)) return false;
                var candidate = new JObject { ["source"] = source, ["item"] = item, ["eligibleSlots"] = slots };
                if (row.Count == 6)
                {
                    JToken requirement = row["requirementLevel"];
                    if (row["eligible"]?.Type != JTokenType.Boolean
                        || !InventoryTask.IsStrictProjectionText(row["lockReason"], 128, true)
                        || (requirement?.Type != JTokenType.Null
                            && !InventoryTask.TryReadInteger(requirement, 0, int.MaxValue, out _))) return false;
                    candidate["eligible"] = row.Value<bool>("eligible");
                    candidate["lockReason"] = row.Value<string>("lockReason");
                    candidate["requirementLevel"] = requirement.DeepClone();
                }
                result.Add(candidate);
            }
            clean = result;
            return true;
        }

        public void ClearPending()
        {
            lock (_lock) _pendingCalls.Clear();
        }

        internal int PendingCountForTest
        {
            get { return _pendingCalls.PendingCount; }
        }

        private void RespondError(
            string webCallId, string cmd, string panelInstanceId, string error)
        {
            var resp = new JObject();
            resp["type"] = "panel_resp";
            resp["panel"] = "mercs";
            resp["cmd"] = cmd;
            resp["callId"] = webCallId;
            resp["panelInstanceId"] = panelInstanceId ?? "";
            resp["success"] = false;
            resp["error"] = error;
            PostToWeb(resp.ToString(Formatting.None));
        }

        private void PostToWeb(string json)
        {
            if (_invokeOnUI != null)
                _invokeOnUI(delegate { if (_postToWeb != null) _postToWeb(json); });
            else if (_postToWeb != null)
                _postToWeb(json);
        }

        private void HandlePendingEnded(
            PanelPendingCall<PendingRequest> pendingCall,
            PanelPendingCallEndReason reason)
        {
            if (reason == PanelPendingCallEndReason.Cleared) return;
            PendingRequest entry = pendingCall.Context;
            RespondError(
                pendingCall.WebCallId,
                entry.WebCmd,
                entry.PanelInstanceId,
                reason == PanelPendingCallEndReason.Timeout
                    ? "timeout"
                    : "delivery_unknown");
        }

        private static Func<string, bool> AdaptSend(Action<string> send)
        {
            return delegate(string payload)
            {
                if (send == null) return false;
                send(payload);
                return true;
            };
        }

        private static bool IsOpaque(string value)
        {
            return !string.IsNullOrEmpty(value) && ValidOpaque.IsMatch(value);
        }
    }
}
