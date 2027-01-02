// BMH 拆分：所有 handler 共享的 helper（响应构造 / 数据归一化 / Idle 守卫 / archive 分发）。

using System;
using System.Linq;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using CF7Launcher.Config;
using CF7Launcher.Save;
using CF7Launcher.Tasks;

namespace CF7Launcher.Guardian.Handlers
{
    internal static class BootstrapCommandHelpers
    {
        // ─────── 响应构造 ───────

        /// <summary>通用响应：{type:"bootstrap", cmd, ok, slot?, error?}</summary>
        internal static void PostResp(BootstrapPanel bootForm, string cmd, bool ok, string slot, string error)
        {
            JObject obj = new JObject();
            obj["type"] = "bootstrap";
            obj["cmd"] = cmd;
            obj["ok"] = ok;
            if (slot != null) obj["slot"] = slot;
            if (!ok && error != null) obj["error"] = error;
            bootForm.PostToWeb(obj.ToString(Formatting.None));
        }

        internal static void PostError(BootstrapPanel bootForm, string code, string msg)
        {
            JObject obj = new JObject();
            obj["type"] = "bootstrap";
            obj["cmd"] = "error";
            obj["code"] = code;
            obj["msg"] = msg ?? "";
            bootForm.PostToWeb(obj.ToString(Formatting.None));
        }

        internal static void PostPong(BootstrapPanel bootForm, JToken payload)
        {
            JObject obj = new JObject();
            obj["type"] = "bootstrap";
            obj["cmd"] = "pong";
            if (payload != null) obj["payload"] = payload;
            bootForm.PostToWeb(obj.ToString(Formatting.None));
        }

        internal static bool TryReadSlotKey(
            JObject message,
            string propertyName,
            out string slotKey,
            out string error)
        {
            slotKey = null;
            error = null;
            JToken token = message != null ? message[propertyName] : null;
            if (token == null || token.Type == JTokenType.Null)
            {
                error = "slot_missing";
                return false;
            }
            if (token.Type != JTokenType.String
                || !SaveSlotKey.TryValidateExisting(token.Value<string>(), out slotKey))
            {
                error = "invalid_slot_key";
                return false;
            }
            return true;
        }

        internal static bool TryReadDiscoveredSlotKey(
            JObject message,
            string propertyName,
            ArchiveTask archiveTask,
            out string slotKey,
            out string error)
        {
            if (!TryReadSlotKey(
                    message,
                    propertyName,
                    out slotKey,
                    out error))
                return false;
            bool? found = archiveTask == null ? false : archiveTask.DiscoverSlot(slotKey);
            if (found == true) return true;
            error = found == false ? "slot_not_found" : "save_review_required";
            return false;
        }

        // ─────── Idle 守卫 ───────

        /// <summary>
        /// Phase D Step D11: Idle 守卫 + silent prewarm tear down 回调协议.
        ///   - Idle → 直接 onReady()
        ///   - silent prewarm (launchFlow.IsInSilentPrewarm) → Reset(onReady, "user_edit_" + cmd),
        ///     Reset 推到 Idle 后 flush pending queue 跑 onReady; 用户编辑不被 prewarm 挡住
        ///   - 其他非 Idle (用户已点 play, Embedding/WaitingGameReady/Ready) → reject not_idle
        /// </summary>
        internal static void RequireIdleOrTearDown(string cmd, BootstrapPanel bootForm, GameLaunchFlow launchFlow, Action onReady, JObject request = null)
        {
            if (launchFlow == null)
            {
                PostNotIdleResp(cmd, bootForm, request);
                return;
            }
            if (launchFlow.AvailableForOfflineEdit)
            {
                onReady();
                return;
            }
            if (launchFlow.IsInSilentPrewarm)
            {
                LogManager.Log("[BMH] silent teardown for cmd=" + cmd + " → Reset(user_edit_" + cmd + ")");
                launchFlow.Reset(delegate {
                    if (launchFlow.AvailableForOfflineEdit) onReady();
                    else PostNotIdleResp(cmd, bootForm, request);
                }, "user_edit_" + cmd);
                return;
            }
            PostNotIdleResp(cmd, bootForm, request);
        }

        internal static void PostNotIdleResp(string cmd, BootstrapPanel bootForm, JObject request = null)
        {
            string outCmd;
            switch (cmd)
            {
                case "history_restore": outCmd = "history_restore_resp"; break;
                case "recovery_abandon_bookrun": outCmd = "recovery_abandon_bookrun_resp"; break;
                case "undo_edit":     outCmd = "undo_edit_resp"; break;
                case "save":          outCmd = "save_resp";   break;
                case "delete":        outCmd = "delete_resp"; break;
                case "import_start":      outCmd = "import_resp"; break;
                case "import_commit":     outCmd = "import_resp"; break;
                case "repair_apply_manual": outCmd = "repair_apply_manual_resp"; break;
                default:                  outCmd = "error";       break;
            }
            if (request != null) PostSlotFailure(bootForm, request, outCmd, "not_idle");
            else PostResp(bootForm, outCmd, false, null, "not_idle");
        }


        internal static JObject BuildSlotReply(JObject request, string cmd, JObject result)
        {
            bool validKey = TryReadSlotKey(request, "slot", out string slot, out _);
            bool ok = result?["success"]?.Type == JTokenType.Boolean && (bool)result["success"];
            bool matches = validKey && string.Equals(result?.Value<string>("slot"), slot, StringComparison.Ordinal);
            var reply = new JObject { ["type"] = "bootstrap", ["cmd"] = cmd, ["ok"] = ok && matches };
            if (validKey) reply["slot"] = slot;
            if (request?["requestId"]?.Type == JTokenType.Integer) reply["requestId"] = request["requestId"];
            if (!ok || !matches)
            {
                reply["error"] = ok ? "archive_slot_mismatch" : result?.Value<string>("error") ?? "archive_task_failed";
                if (!ok && result != null)
                {
                    foreach (string metaField in new[] { "detailCode", "errorCategory", "bookId", "runSlot",
                        "routeId", "bookLane", "canAbandonBook", "jsonHistory", "actions" })
                        if (result[metaField] != null) reply[metaField] = result[metaField];
                }
                return reply;
            }
            foreach (string field in new[] { "data", "tombstoned", "corrupt", "saveToken",
                "status", "errorCode", "detailCode", "errorCategory", "bookId", "runSlot", "routeId",
                "bookLane", "canAbandonBook", "jsonHistory", "recoverableHistoryCount", "repairable",
                "actions", "decoupled", "quarantinePath", "abandonedRunSlot", "abandonedBookId",
                "abandonedLane", "disposition", "foreignChildUntouched", "refunded" })
                if (result[field] != null) reply[field] = result[field];
            if (cmd == "history_list_resp")
            {
                reply["ticket"] = result["ticket"];
                reply["versions"] = result["versions"];
            }
            return reply;
        }

        internal static void PostSlotFailure(BootstrapPanel panel, JObject request, string cmd, string error, JObject extra = null)
        {
            var failure = new JObject { ["success"] = false, ["error"] = error };
            if (extra != null)
            {
                foreach (var prop in extra.Properties())
                    if (failure[prop.Name] == null) failure[prop.Name] = prop.Value.DeepClone();
            }
            panel.PostToWeb(BuildSlotReply(request, cmd, failure).ToString(Formatting.None));
        }

        internal static void DispatchSlot(BootstrapPanel panel, ArchiveTask archive, JObject request, string op)
        {
            string cmd = op == "import_commit" ? "import_resp" : op + "_resp";
            // Only check the message here. The archive queue validates the selected role
            // and operation together, including raw reads of a damaged role.
            if (!TryReadSlotKey(request, "slot", out _, out string error) || archive == null)
            {
                PostSlotFailure(panel, request, cmd, error ?? "archive_closed");
                return;
            }
            archive.DispatchJsonMaintenance(op, request,
                result => panel.PostToWeb(BuildSlotReply(request, cmd, result).ToString(Formatting.None)));
        }

        internal static void DispatchList(BootstrapPanel panel, ArchiveTask archive, UserPrefs prefs)
        {
            var recent = prefs?.LastPlayedBySlot.Properties()
                .OrderByDescending(p => p.Value.Type == JTokenType.Date ? (DateTime)p.Value :
                    p.Value.Type == JTokenType.String && DateTime.TryParse((string)p.Value, out var stamp) ? stamp : DateTime.MinValue)
                .Select(p => p.Name).Prepend(prefs.LastPlayedSlot).Where(SaveSlotKey.IsValidExisting)
                .Distinct(StringComparer.OrdinalIgnoreCase).Take(12).ToArray() ?? Array.Empty<string>();
            archive.ListJsonRoles(result =>
            {
                if (result?.Value<bool?>("success") != true || !(result["slots"] is JArray))
                {
                    PostResp(panel, "list_resp", false, null, result?.Value<string>("error") ?? "archive_task_failed");
                    return;
                }
                var reply = new JObject
                {
                    ["type"] = "bootstrap", ["cmd"] = "list_resp", ["ok"] = true,
                    ["slots"] = result["slots"]
                };
                if ((bool?)result["partial"] == true) reply["partial"] = true;
                if (result["settingsJournalError"] != null) reply["settingsJournalError"] = result["settingsJournalError"];
                if (prefs != null)
                {
                    if (!string.IsNullOrEmpty(prefs.LastPlayedSlot) && (archive.TrialSlot == null || prefs.LastPlayedSlot == archive.TrialSlot)) reply["lastPlayedSlot"] = prefs.LastPlayedSlot;
                    foreach (JObject row in (JArray)reply["slots"])
                    {
                        var stamp = prefs.LastPlayedBySlot.GetValue(row.Value<string>("slot"), StringComparison.OrdinalIgnoreCase);
                        if (stamp != null && row.Value<bool?>("tombstoned") != true) row["lastPlayed"] = stamp.DeepClone();
                    }
                    reply["introEnabled"] = prefs.IntroEnabled;
                    reply["sfxEnabled"] = prefs.SfxEnabled;
                    reply["ambientEnabled"] = prefs.AmbientEnabled;
                    reply["uiFontScale"] = prefs.UiFontScale;
                }
                panel.PostToWeb(reply.ToString(Formatting.None));
            }, recent);
        }
    }
}
