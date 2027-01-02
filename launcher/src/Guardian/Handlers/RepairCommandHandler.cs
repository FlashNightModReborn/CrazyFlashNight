using System.Collections.Generic;
using System;
using System.Linq;
using System.IO;
using System.Text;
using CF7Launcher.Guardian;
using CF7Launcher.Save;
using CF7Launcher.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Guardian.Handlers
{
    internal static class RepairCommandHandler
    {
        // ─────────────── public entrypoints ───────────────

        internal static void HandleDetect(JObject msg, BootstrapPanel bootForm, ArchiveTask archiveTask, string projectRoot)
        {
            string slot;
            string slotError;
            if (!BootstrapCommandHelpers.TryReadDiscoveredSlotKey(
                    msg, "slot", archiveTask, out slot, out slotError))
            {
                PostDetectError(bootForm, msg, slot, slotError, "repair_detect needs an exact slot key");
                return;
            }

            JObject snapshot;
            JsonRoleView preview = null;
            try
            {
                preview = archiveTask.PreviewJsonSlot(slot);
                snapshot = preview.Data;
            }
            catch (Exception ex)
            {
                var info = SaveFailureClassifier.Classify(ex);
                LogManager.Log("[RepairHandler] detect slot=" + slot + " blocked: code=" + info.Code
                    + " category=" + info.Category + " detail=" + info.SafeLogText);
                JObject extra = new JObject();
                bool hasHistory = false, canAbandon = false;
                try
                {
                    var inspected = archiveTask.InspectSlot(slot);
                    hasHistory = inspected.Value<bool?>("jsonHistory") == true;
                    canAbandon = inspected.Value<bool?>("canAbandonBook") == true;
                }
                catch (Exception) { }
                info.WriteMetadataTo(extra, includeActions: true, hasRecoverableHistory: hasHistory, canAbandonBook: canAbandon);
                PostDetectError(bootForm, msg, slot, "save_review_required", "无法核实存档来源，请保留原件。", extra);
                return;
            }

            RepairDictionary dict;
            try
            {
                dict = RepairDictionary.LoadFromProjectRoot(projectRoot);
            }
            catch (Exception ex)
            {
                LogManager.Log("[RepairHandler] detect slot=" + slot + " dict load failed: " + ex.Message);
                PostDetectError(bootForm, msg, slot, "dict_unavailable",
                    "dict load failed: " + ex.GetType().Name + ": " + ex.Message);
                return;
            }

            RepairPlan plan;
            try
            {
                plan = RepairPolicy.BuildPlan(snapshot, dict);
            }
            catch (Exception ex)
            {
                LogManager.Log("[RepairHandler] detect slot=" + slot + " plan build failed: " + ex.Message);
                PostDetectError(bootForm, msg, slot, "plan_build_failed",
                    ex.GetType().Name + ": " + ex.Message);
                return;
            }

            JObject planJson = BuildPlanWireJson(plan);
            JObject resp = new JObject();
            resp["type"] = "bootstrap";
            resp["cmd"] = "repair_detect_resp";
            resp["ok"] = true;
            resp["slot"] = slot;
            resp["plan"] = planJson;
            if (msg?["requestId"]?.Type == JTokenType.Integer) resp["requestId"] = msg["requestId"];
            if (preview != null) resp["saveToken"] = preview.Token;
            bootForm.PostToWeb(resp.ToString(Formatting.None));

            LogManager.Log("[RepairHandler] detect slot=" + slot
                + " fffd=" + plan.Scan.Total
                + " manual=" + plan.ManualRequired
                + " willBump=" + plan.WillBumpLastSaved);
        }

        internal static void HandleApplyManual(JObject msg, BootstrapPanel bootForm,
            ArchiveTask archiveTask, GameLaunchFlow launchFlow)
        {
            BootstrapCommandHelpers.RequireIdleOrTearDown("repair_apply_manual", bootForm, launchFlow,
                () => bootForm.PostToWeb(ApplyReviewedRepair(msg, archiveTask).ToString(Formatting.None)), msg);
        }

        internal static JObject ApplyReviewedRepair(JObject message, ArchiveTask archive)
        {
            string slot = message?["slot"]?.Type == JTokenType.String ? (string)message["slot"] : null;
            var reply = new JObject { ["type"] = "bootstrap", ["cmd"] = "repair_apply_manual_resp",
                ["slot"] = slot, ["ok"] = false, ["offline"] = true };
            if (message?["requestId"]?.Type == JTokenType.Integer) reply["requestId"] = message["requestId"];
            try
            {
                var view = archive.PreviewJsonSlot(slot);
                if (message["saveToken"]?.Type != JTokenType.String || (string)message["saveToken"] != view.Token
                    || message["patches"] is not JArray { Count: > 0 } patches)
                    throw new InvalidDataException("stale_plan");
                var reviewed = SaveCorruptionScanner.Scan(view.Data).Items;
                foreach (var patch in patches)
                {
                    string spot = (string)patch["spot"], action = (string)patch["action"];
                    int index = reviewed.FindIndex(item => (item.Spot == SaveCorruptionSpot.Key ? "key" : "value") == spot
                        && JToken.DeepEquals(patch["path"], new JArray(item.PathSegments)));
                    if (index < 0 || (spot == "key" ? action is not ("RenameKey" or "DropKey")
                        : action is not ("FixValue" or "ClearValue" or "DropValue"))
                        || action == "FixValue" && patch["newValue"]?.Type != JTokenType.String
                        || action == "RenameKey" && patch["newKey"]?.Type != JTokenType.String)
                        throw new InvalidDataException("invalid_patch");
                    reviewed.RemoveAt(index);
                }
                if (!ApplyPatches(view.Data, patches, out int applied, out _) || applied == 0
                    || SaveCorruptionScanner.Scan(view.Data).Total != 0)
                    throw new InvalidDataException("still_corrupt");
                archive.ApplyJsonEdit(slot, view.Token, view.Data.ToString(Formatting.None), repair: true);
                reply["ok"] = true;
                reply["applied"] = applied;
            }
            catch (Exception ex)
            {
                var info = SaveFailureClassifier.Classify(ex);
                LogManager.Log("[RepairHandler] apply manual slot=" + slot + " blocked: code=" + info.Code
                    + " category=" + info.Category + " detail=" + info.SafeLogText);
                reply["error"] = "save_review_required";
                reply["msg"] = "修复未获确认，请刷新存档列表并重新检查。";
                info.WriteMetadataTo(reply);
            }
            return reply;
        }

        /// <summary>
        /// 在 snapshot 上应用 patches[]. 关键:
        ///   - drop_value (JArray) 多个 patch 同 array 时必须 parentKey 降序, 否则索引漂移
        ///   - rename_key 不能与目标键冲突 (失败 → 整批回滚, applied=0)
        ///   - patch 引用的路径不存在 → 跳过 (非致命) 并继续
        /// 成功返回 true, applied 为实际修改条数. 失败返回 false (整体不写盘).
        /// </summary>
        internal static bool ApplyPatches(JObject snapshot, JArray patches, out int applied, out string error)
        {
            applied = 0;
            error = null;

            // 解码 patches 到内部结构.
            List<PatchOp> ops = new List<PatchOp>(patches.Count);
            for (int i = 0; i < patches.Count; i++)
            {
                JObject p = patches[i] as JObject;
                if (p == null) { error = "patch[" + i + "] not object"; return false; }
                PatchOp op = ParsePatch(p, i, out error);
                if (op == null) return false;
                ops.Add(op);
            }

            // 排序: drop_value (Array) 排到末尾, 同父按 parentKey 降序.
            ops.Sort(ComparePatchOrder);

            for (int i = 0; i < ops.Count; i++)
            {
                PatchOp op = ops[i];
                JToken parent;
                object parentKey;
                if (!Navigate(snapshot, op.Path, op.Spot, out parent, out parentKey))
                {
                    // 路径不存在: 用户 UI 看到的 plan 与磁盘已 race (e.g. 另一进程写过).
                    // 跳过该 patch, 不计 applied.
                    LogManager.Log("[RepairHandler] patch[" + op.Index + "] path missing: "
                        + string.Join(".", op.Path));
                    continue;
                }
                if (parent == null) continue;

                switch (op.Action)
                {
                    case "FixValue":
                        if (op.NewValue == null) { error = "FixValue without newValue at patch[" + op.Index + "]"; return false; }
                        SetValue(parent, parentKey, op.NewValue);
                        applied++;
                        break;
                    case "RenameKey":
                        if (op.NewKey == null) { error = "RenameKey without newKey at patch[" + op.Index + "]"; return false; }
                        if (parent.Type != JTokenType.Object) { error = "RenameKey on non-object at patch[" + op.Index + "]"; return false; }
                        // collision (target 已存在合法 key, 或同批多条 RenameKey 撞同一 newKey):
                        //   skip 而非 fail, 避免一条 patch 让用户其它决策全部回滚.
                        //   plan 阶段 (DemoteDuplicateRenameKeys + DecideOne 的 collision guard) 已经过滤
                        //   绝大多数 collision; 这里是兜底, 只 log 不 propagate error.
                        bool ok = RenameKeySafe((JObject)parent, (string)parentKey, op.NewKey, out error);
                        if (!ok && error != null && error.IndexOf("collision") >= 0)
                        {
                            LogManager.Log("[RepairHandler] patch[" + op.Index + "] RenameKey collision skipped: "
                                + error + " path=" + string.Join(".", op.Path));
                            error = null;  // 清错误, 让整批继续
                            break;
                        }
                        if (!ok) return false;
                        applied++;
                        break;
                    case "DropValue":
                        if (parent.Type == JTokenType.Array)
                        {
                            JArray arr = (JArray)parent;
                            int idx = (int)parentKey;
                            if (idx >= 0 && idx < arr.Count) { arr.RemoveAt(idx); applied++; }
                        }
                        else if (parent.Type == JTokenType.Object)
                        {
                            ((JObject)parent).Remove((string)parentKey);
                            applied++;
                        }
                        break;
                    case "ClearValue":
                        SetValue(parent, parentKey, "");
                        applied++;
                        break;
                    case "DropKey":
                        if (parent.Type != JTokenType.Object) { error = "DropKey on non-object at patch[" + op.Index + "]"; return false; }
                        ((JObject)parent).Remove((string)parentKey);
                        applied++;
                        break;
                    default:
                        error = "unknown action '" + op.Action + "' at patch[" + op.Index + "]";
                        return false;
                }
            }
            return true;
        }

        private class PatchOp
        {
            public int Index;
            public string[] Path;
            public string Spot;        // "value" | "key"
            public string Action;
            public string NewValue;
            public string NewKey;
        }

        private static PatchOp ParsePatch(JObject p, int idx, out string error)
        {
            error = null;
            JArray pathArr = p["path"] as JArray;
            if (pathArr == null) { error = "patch[" + idx + "] missing path[]"; return null; }
            string[] path = new string[pathArr.Count];
            for (int i = 0; i < pathArr.Count; i++) path[i] = (string)pathArr[i];
            string spot = (string)p["spot"]; if (spot == null) spot = "value";
            string action = (string)p["action"];
            if (string.IsNullOrEmpty(action)) { error = "patch[" + idx + "] missing action"; return null; }
            PatchOp op = new PatchOp();
            op.Index = idx;
            op.Path = path;
            op.Spot = spot;
            op.Action = action;
            op.NewValue = (string)p["newValue"];
            op.NewKey = (string)p["newKey"];
            return op;
        }

        /// <summary>
        /// 沿 path[] 走到 parent + parentKey. spot=="value" 时 path 末段是 value 在 parent 的索引;
        /// spot=="key" 时 path 末段是父 obj 上的目标 key (parent 即父 obj, parentKey 即末段).
        /// path 段对 JArray 解释为整数索引, 对 JObject 解释为 key.
        /// </summary>
        internal static bool Navigate(JObject root, string[] path, string spot, out JToken parent, out object parentKey)
        {
            parent = null;
            parentKey = null;
            if (path == null || path.Length == 0) return false;

            JToken cur = root;
            for (int i = 0; i < path.Length - 1; i++)
            {
                if (cur == null) return false;
                cur = StepInto(cur, path[i]);
            }
            if (cur == null) return false;
            string lastSeg = path[path.Length - 1];
            parent = cur;
            if (cur.Type == JTokenType.Array)
            {
                int idx;
                if (!int.TryParse(lastSeg, out idx)) return false;
                parentKey = idx;
            }
            else if (cur.Type == JTokenType.Object)
            {
                parentKey = lastSeg;
            }
            else
            {
                return false;
            }
            return true;
        }

        private static JToken StepInto(JToken node, string seg)
        {
            if (node.Type == JTokenType.Array)
            {
                int idx;
                if (!int.TryParse(seg, out idx)) return null;
                JArray arr = (JArray)node;
                if (idx < 0 || idx >= arr.Count) return null;
                return arr[idx];
            }
            if (node.Type == JTokenType.Object)
            {
                JObject obj = (JObject)node;
                JToken child = obj[seg];
                return child;
            }
            return null;
        }

        private static int ComparePatchOrder(PatchOp a, PatchOp b)
        {
            // splice (drop_value with array parent) 排末尾.
            // 这里 parent 还没 navigate, 但路径末段是数字时绝大多数是 array 的 index.
            bool aSplice = a.Action == "DropValue" && IsArrayLikePath(a.Path);
            bool bSplice = b.Action == "DropValue" && IsArrayLikePath(b.Path);
            if (aSplice != bSplice) return aSplice ? 1 : -1;
            if (aSplice && bSplice)
            {
                int ai = ParseTrailingInt(a.Path);
                int bi = ParseTrailingInt(b.Path);
                return bi - ai; // 降序
            }
            return 0;
        }

        private static bool IsArrayLikePath(string[] path)
        {
            if (path == null || path.Length == 0) return false;
            int dummy;
            return int.TryParse(path[path.Length - 1], out dummy);
        }

        private static int ParseTrailingInt(string[] path)
        {
            int v;
            if (path == null || path.Length == 0) return 0;
            int.TryParse(path[path.Length - 1], out v);
            return v;
        }

        private static void SetValue(JToken parent, object parentKey, string value)
        {
            if (parent.Type == JTokenType.Array)
            {
                ((JArray)parent)[(int)parentKey] = value;
            }
            else
            {
                ((JObject)parent)[(string)parentKey] = value;
            }
        }

        private static bool RenameKeySafe(JObject obj, string oldKey, string newKey, out string error)
        {
            error = null;
            if (oldKey == newKey) return true;
            if (obj[newKey] != null)
            {
                error = "RenameKey collision: target '" + newKey + "' already exists";
                return false;
            }
            JToken val = obj[oldKey];
            if (val == null) return true;  // 路径已 race, 静默
            obj.Remove(oldKey);
            obj[newKey] = val;
            return true;
        }

        // ─────────────── helpers ───────────────

        /// <summary>
        /// 序列化 RepairPlan 为 wire JSON. 字段稳定, 给 web 端做 UI:
        ///   { totalFffd, byLayer:{L0,L1,L2,L3}, manualRequired, willBumpLastSaved,
        ///     decisions:[
        ///       { path:[..], broken, spot:"value"|"key", layer, kind,
        ///         action:"FixValue"|"RenameKey"|"DropValue"|"ClearValue"|"DropKey"
        ///                |"PreservePlaceholder"|"ManualRequired",
        ///         autoNewValue:?,         // policy 自动选的修复值 (FixValue/RenameKey 时非 null)
        ///         autoSource:?,           // "SelfRef"|"DictUnique"|"Dict"
        ///         candidates:[ {value, source, confidence} ]   // 0 或多
        ///       }
        ///     ]
        ///   }
        /// </summary>
        internal static JObject BuildPlanWireJson(RepairPlan plan)
        {
            JObject root = new JObject();
            root["totalFffd"] = plan.Scan.Total;

            JObject byLayer = new JObject();
            byLayer["L0"] = plan.Scan.L0;
            byLayer["L1"] = plan.Scan.L1;
            byLayer["L2"] = plan.Scan.L2;
            byLayer["L3"] = plan.Scan.L3;
            root["byLayer"] = byLayer;

            root["manualRequired"] = plan.ManualRequired;
            root["willBumpLastSaved"] = plan.WillBumpLastSaved;

            JArray arr = new JArray();
            for (int i = 0; i < plan.Decisions.Count; i++)
            {
                arr.Add(SerializeDecision(plan.Decisions[i]));
            }
            root["decisions"] = arr;
            return root;
        }

        private static JObject SerializeDecision(RepairDecision d)
        {
            JObject obj = new JObject();
            JArray pathArr = new JArray();
            for (int p = 0; p < d.Item.PathSegments.Length; p++) pathArr.Add(d.Item.PathSegments[p]);
            obj["path"] = pathArr;
            obj["broken"] = d.Item.BrokenString;
            obj["spot"] = (d.Item.Spot == SaveCorruptionSpot.Key) ? "key" : "value";
            obj["layer"] = d.Item.Rule.Layer.ToString();
            obj["kind"] = d.Item.Rule.Kind.ToString();
            obj["action"] = d.Action.Kind.ToString();
            if (d.Action.NewValue != null) obj["autoNewValue"] = d.Action.NewValue;
            if (d.Action.Via != null) obj["autoSource"] = d.Action.Via.Source.ToString();

            JArray cands = new JArray();
            if (d.Candidates != null)
            {
                for (int c = 0; c < d.Candidates.Count; c++)
                {
                    RepairCandidate cand = d.Candidates[c];
                    JObject cj = new JObject();
                    cj["value"] = cand.Value;
                    cj["source"] = cand.Source.ToString();
                    cj["confidence"] = cand.Confidence;
                    cands.Add(cj);
                }
            }
            obj["candidates"] = cands;
            return obj;
        }

        private static void PostDetectError(BootstrapPanel bootForm, JObject request, string slot, string code, string msg, JObject extra = null)
        {
            JObject obj = new JObject();
            obj["type"] = "bootstrap";
            obj["cmd"] = "repair_detect_resp";
            if (request?["requestId"]?.Type == JTokenType.Integer) obj["requestId"] = request["requestId"];
            obj["ok"] = false;
            if (slot != null) obj["slot"] = slot;
            obj["error"] = code;
            obj["msg"] = msg ?? "";
            if (extra != null)
            {
                foreach (var prop in extra.Properties())
                    if (obj[prop.Name] == null) obj[prop.Name] = prop.Value.DeepClone();
            }
            bootForm.PostToWeb(obj.ToString(Formatting.None));
        }

    }
}
