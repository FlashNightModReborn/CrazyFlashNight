using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using CF7Launcher.Bus;
using CF7Launcher.Data;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Tasks
{
    /// <summary>socket-only 地图事实入口。Web/HTTP 不能向此域投喂运行态事实。</summary>
    public sealed class MapDomainTask : IDisposable
    {
        private MapRuntimeContent content;
        private readonly XmlSocketServer socket;
        private readonly CF7Launcher.Guardian.Hud.MapHudDataCatalog hudCatalog;
        private readonly string projectRoot;
        private readonly object gate = new object();
        private int generation = -1;
        private string token = "", factsDigest = "";
        private long revision = -1, sceneEpoch = -1;
        private JObject lastFacts;
        private readonly Dictionary<string, TaskCompletionSource<JObject>> captures = new Dictionary<string, TaskCompletionSource<JObject>>(StringComparer.Ordinal);
        private bool disposed;
        /// <summary>当前生效内容。任务目录层热重载后会换成新实例，读取方每次都取实时值。</summary>
        public MapRuntimeContent Content { get { lock (gate) return content; } }
        /// <summary>过场视觉层只读任务进度快照；未进入可读取地图事实的会话时返回 null。</summary>
        internal JObject GetTransitionProgressSnapshot()
        {
            lock (gate)
            {
                if (disposed || lastFacts == null) return null;
                var chains = lastFacts["chains"] as JObject;
                var tasks = lastFacts["tasks"] as JObject;
                var finishedIds = new List<string>();
                if (tasks != null)
                {
                    foreach (var prop in tasks.Properties())
                    {
                        if ((prop.Value?["finished"]?.Value<long?>() ?? 0) > 0)
                            finishedIds.Add(prop.Name);
                    }
                    finishedIds.Sort(StringComparer.Ordinal);
                }
                return new JObject
                {
                    ["chains"] = chains != null ? (JObject)chains.DeepClone() : new JObject(),
                    ["finishedTasks"] = new JArray(finishedIds.ToArray())
                };
            }
        }
        internal string SessionForAdmission(int connection)
        { lock (gate) return !disposed && generation == connection ? token : ""; }
        public MapDomainTask(XmlSocketServer socket, MapRuntimeContent content, CF7Launcher.Guardian.Hud.MapHudDataCatalog hudCatalog = null, string projectRoot = null)
        {
            this.socket = socket; this.content = content; this.hudCatalog = hudCatalog; this.projectRoot = projectRoot;
            if (socket != null) socket.OnClientDisconnectedForGeneration += Disconnected;
        }
        internal MapDomainTask(MapRuntimeContent content, string projectRoot = null) : this(null, content, null, projectRoot) { }
        private void Disconnected(int expected)
        {
            lock (gate) if (generation == expected) Reset(-1);
        }
        private void Reset(int next)
        {
            generation = next; token = next < 0 ? "" : Guid.NewGuid().ToString("N"); revision = -1; sceneEpoch = -1; factsDigest = ""; lastFacts = null;
            hudCatalog?.ReplacePayload(null);
            foreach (var waiter in captures.Values) waiter.TrySetException(new InvalidOperationException("地图事实连接已变化。")); captures.Clear();
        }
        public void HandleAsync(JObject message, Action<string> respond)
        {
            int expected = socket.CurrentGeneration;
            ThreadPool.QueueUserWorkItem(_ =>
            {
                JObject response;
                try
                {
                    var payload = message["payload"] as JObject;
                    response = Process(payload, expected, () => socket.TryGetReadyGeneration(out int current) && current == expected,
                        action => socket.RunWithConnectionTransitionFence(action));
                }
                catch (Exception e) { response = Failure(e.Message); }
                respond(response.ToString(Formatting.None));
            });
        }
        internal JObject Process(JObject payload, int expected, Func<bool> ready, Func<Func<bool>, bool> fence = null)
        {
            // 一包请求内只用一个内容快照，避免热重载把新旧任务目录混进同一次投影。
            MapRuntimeContent snapshot = Content;
            try
            {
                MapRuleEvaluator.Need(payload != null && payload["version"]?.Type == JTokenType.Integer && payload.Value<int>("version") == 2, "地图事实协议版本不正确。");
                string op = payload.Value<string>("op");
                if (op == "hello")
                {
                    MapRuleEvaluator.Keys(payload, "version", "op"); JObject hello = null;
                    bool Hello()
                    {
                        lock (gate)
                        {
                            if (disposed || !ready()) return false;
                            if (generation != expected) Reset(expected);
                            hello = (JObject)content.Bootstrap.DeepClone(); hello["sessionToken"] = token; return true;
                        }
                    }
                    MapRuleEvaluator.Need(fence == null ? Hello() : fence(Hello), "地图事实连接尚未就绪。");
                    return Success(hello);
                }
                if (op == "task_sync")
                {
                    MapRuleEvaluator.Keys(payload, "version", "op", "savePath");
                    MapRuleEvaluator.Need(projectRoot != null, "宿主没有项目根，无法热重载任务目录。");
                    MapRuleEvaluator.Need(payload["savePath"] == null || payload["savePath"].Type == JTokenType.Null || payload["savePath"].Type == JTokenType.String, "存档标识不正确。");
                    // 非槽位键形态＝该存档不可能有覆盖层（绑定与写盘两侧只接受同一形态），按无增量重载，不阻断任务热更新。
                    _ = CF7Launcher.Save.SaveSlotKey.TryValidateExisting(payload.Value<string>("savePath") ?? "", out string slotKey);
                    // 这条路径已经算出了当前槽位：同批记进进程级上下文，NPC 日常对话覆盖层据此按存档定位（空值＝未绑定，清除）。
                    CF7Launcher.RagTerminal.AgentSaveContext.Set(slotKey);
                    // 磁盘重读与校验在会话锁外完成；失败直接抛出，旧内容原样保留，不半应用。
                    MapRuntimeContent reloaded = snapshot.ReloadTasks(projectRoot, CF7Launcher.Config.DevSwfBackend.Enabled ? null : slotKey);
                    JObject sync = null;
                    bool Sync()
                    {
                        lock (gate)
                        {
                            if (disposed || !ready()) return false;
                            if (generation != expected) Reset(expected);
                            if (content.ContentDigest == reloaded.ContentDigest) { sync = new JObject { ["version"] = 2, ["changed"] = false }; return true; }
                            var changed = MapTaskCatalog.ChangedSources(content.Catalog, reloaded.Catalog);
                            content = reloaded; RotateSessionForContentSwap();
                            var bootstrap = (JObject)reloaded.Bootstrap.DeepClone(); bootstrap["sessionToken"] = token;
                            sync = new JObject { ["version"] = 2, ["changed"] = true, ["listChanged"] = changed.Any(IsTaskSourceList),
                                ["changedFiles"] = new JArray(changed.Select(x => (object)x).ToArray()), ["bootstrap"] = bootstrap };
                            return true;
                        }
                    }
                    MapRuleEvaluator.Need(fence == null ? Sync() : fence(Sync), "地图事实连接尚未就绪。");
                    return Success(sync);
                }
                MapRuleEvaluator.Need(op == "project", "地图事实入口不支持该操作。");
                MapRuleEvaluator.Keys(payload, "version", "op", "sessionToken", "contentDigest", "revision", "sceneEpoch", "ready", "facts", "interestTaskIds", "captureIds", "intent");
                long nextRevision = MapRuleEvaluator.Integer(payload["revision"], "事实版本"), nextScene = MapRuleEvaluator.Integer(payload["sceneEpoch"], "场景版本");
                MapRuleEvaluator.Need(payload["ready"]?.Type == JTokenType.Boolean, "缺少事实就绪状态。");
                var interests = snapshot.ValidateTaskIds(payload["interestTaskIds"]);
                MapRuleEvaluator.Need(payload["captureIds"] is JArray captureIds && captureIds.Count <= 8 && captureIds.All(x => x.Type == JTokenType.String && System.Text.RegularExpressions.Regex.IsMatch((string)x, @"\A[a-f0-9]{32}\z")) && captureIds.Select(x => (string)x).Distinct().Count() == captureIds.Count, "事实采样回执不正确。");
                JObject facts = snapshot.NormalizeFacts(payload["facts"] as JObject);
                MapRuleEvaluator.Need(payload["intent"] == null || payload["intent"].Type == JTokenType.Null || payload["intent"] is JObject, "地图意图必须是对象。");
                string digest = MapDefinition.Hash(MapDefinition.Bytes(new JObject { ["ready"] = payload["ready"], ["sceneEpoch"] = nextScene, ["facts"] = facts }));
                JObject projected = payload.Value<bool>("ready") ? snapshot.Project(facts) : null;
                var hud = projected == null || hudCatalog == null ? null : MapDefinition.Hud(snapshot.Definition, (JObject)projected["snapshot"]).ToObject<CF7Launcher.Guardian.Hud.MapHudPayload>();
                JObject admission = projected != null && payload["intent"] is JObject intent ? Admit(snapshot, intent, projected, facts) : null;
                JObject response = null;
                bool Install()
                {
                    lock (gate)
                    {
                        if (disposed || !ready() || generation != expected || (string)payload["sessionToken"] != token || (string)payload["contentDigest"] != content.ContentDigest)
                        { response = Failure("invalid_session"); return true; }
                        if (nextRevision < revision || nextScene < sceneEpoch || (nextRevision == revision && digest != factsDigest))
                        { response = Failure("stale_facts"); return true; }
                        revision = nextRevision; sceneEpoch = nextScene; factsDigest = digest;
                        hudCatalog?.ReplacePayload(hud);
                        if (projected == null)
                        {
                            lastFacts = null; response = Failure("game_not_ready");
                            foreach (string id in ((JArray)payload["captureIds"]).Select(x => (string)x))
                                if (captures.Remove(id, out var capture)) capture.TrySetException(new InvalidOperationException("尚未进入可读取地图事实的游戏场景。"));
                            return true;
                        }
                        lastFacts = (JObject)facts.DeepClone();
                        response = Success(new JObject { ["version"] = 2, ["sessionToken"] = token, ["contentDigest"] = content.ContentDigest,
                            ["definitionDigest"] = content.DefinitionDigest, ["revision"] = revision, ["sceneEpoch"] = sceneEpoch, ["projection"] = content.ForAs2(projected, facts, interests), ["admission"] = admission });
                        foreach (string id in ((JArray)payload["captureIds"]).Select(x => (string)x))
                            if (captures.TryGetValue(id, out var capture)) { captures.Remove(id); capture.TrySetResult((JObject)lastFacts.DeepClone()); }
                        return true;
                    }
                }
                MapRuleEvaluator.Need(fence == null ? Install() : fence(Install), "地图事实连接已变化。");
                return response;
            }
            catch (Exception e) { return Failure(e.Message); }
        }
        // 内容热交换只换会话身份，不清 HUD 载荷：下一包投影会自然覆盖，避免地图 HUD 瞬时空白。
        private void RotateSessionForContentSwap()
        {
            token = Guid.NewGuid().ToString("N"); revision = -1; sceneEpoch = -1; factsDigest = ""; lastFacts = null;
            foreach (var waiter in captures.Values) waiter.TrySetException(new InvalidOperationException("任务目录已热重载。")); captures.Clear();
        }
        private static bool IsTaskSourceList(string file) => file == "data/task/list.xml" || file == "data/task/text/list.xml";
        private JObject Admit(MapRuntimeContent content, JObject intent, JObject projected, JObject facts)
        {
            string kind = intent.Value<string>("kind"), hotspot = "";
            if (kind == "navigate")
            {
                MapRuleEvaluator.Keys(intent, "kind", "targetId"); hotspot = MapRuleEvaluator.Text(intent, "targetId", 100);
                if (projected["snapshot"]["hotspotStates"][hotspot] == null)
                {
                    string location = MapEndpointResolver.FindLocation(content.Definition, hotspot);
                    hotspot = ((JObject)projected["snapshot"]["hotspotStates"]).Properties().FirstOrDefault(p => (string)p.Value["locationId"] == location && p.Value.Value<bool>("visible"))?.Name ?? "";
                }
            }
            else if (kind == "stage_return" || kind == "task_delivery")
            {
                MapRuleEvaluator.Keys(intent, "kind", "taskId", "npcId", "placementId", "locationId");
                string id = MapRuleEvaluator.Text(intent, "taskId", 100);
                var endpoint = projected["taskEndpoints"]?[id]?["finish"] as JObject;
                bool returning = kind == "stage_return";
                // 两种入口共用精确任务端点复核；执行生命周期仍各自归 AS2。
                if (facts["tasks"]?[id]?.Value<bool?>("active") != true
                    || facts["tasks"]?[id]?.Value<bool?>("deliverable") != true)
                    return new JObject { ["admitted"] = false, ["error"] = "task_not_deliverable" };
                if ((returning ? facts["scene"]?.Value<bool?>("inCombat") != true
                        || facts["navigation"]?.Value<string>("reason") != "stage_run_active"
                    : facts["scene"]?.Value<bool?>("inCombat") != false
                        || facts["navigation"]?.Value<string>("reason") != "")
                    || endpoint?.Value<bool>(returning ? "returnNavigable" : "navigable") != true
                    || new[] { "npcId", "placementId", "locationId" }.Any(key => intent[key]?.Type != JTokenType.String || (string)intent[key] != (string)endpoint[key]))
                    return new JObject { ["admitted"] = false, ["error"] = returning ? "return_selection_stale" : "delivery_selection_stale" };
                string target = (string)endpoint["locationId"];
                // 明确选择的任务用已重验的驻点落地，不依赖公开地图是否展示该地点。
                return new JObject { ["admitted"] = true, ["taskId"] = id, ["npcId"] = endpoint["npcId"],
                    ["placementId"] = endpoint["placementId"], ["hotspotId"] = endpoint["hotspotId"],
                    ["locationId"] = target, ["frame"] = content.Definition["locations"][target]["sceneName"] };
            }
            else if (kind == "task_finish")
            {
                MapRuleEvaluator.Keys(intent, "kind", "taskId"); string id = MapRuleEvaluator.Text(intent, "taskId", 100);
                if (facts["tasks"]?[id]?.Value<bool?>("active") != true) return new JObject { ["admitted"] = false, ["error"] = "task_not_active" };
                var endpoint = projected["taskEndpoints"]?[id]?["finish"] as JObject;
                if (endpoint?.Value<bool>("navigable") != true) return new JObject { ["admitted"] = false, ["error"] = endpoint?.Value<string>("reason") ?? "task_target_unavailable" };
                hotspot = (string)endpoint["hotspotId"];
                // 任务页的明确前往保留同一交付能力；无公开入口时额外核对完成条件。
                if (hotspot == "" && facts["tasks"]?[id]?.Value<bool>("deliverable") == true)
                {
                    string target = (string)endpoint["locationId"];
                    return new JObject { ["admitted"] = true, ["taskId"] = id, ["npcId"] = endpoint["npcId"],
                        ["placementId"] = endpoint["placementId"], ["hotspotId"] = "",
                        ["locationId"] = target, ["frame"] = content.Definition["locations"][target]["sceneName"] };
                }
            }
            else
            {
                MapRuleEvaluator.Keys(intent, "kind"); MapRuleEvaluator.Need(kind == "deliverable", "不支持的地图准入意图。");
                if (projected["delivery"].Value<bool>("navigable")) hotspot = (string)projected["delivery"]["hotspotId"];
            }
            var state = projected["snapshot"]["hotspotStates"][hotspot] as JObject;
            if (state?.Value<bool>("enabled") != true || facts["navigation"].Value<string>("reason") != "")
                return new JObject { ["admitted"] = false, ["error"] = state?.Value<string>("lockedReason") ?? "not_navigable" };
            string locationId = (string)state["locationId"];
            return new JObject { ["admitted"] = true, ["hotspotId"] = hotspot, ["locationId"] = locationId, ["frame"] = content.Definition["locations"][locationId]["sceneName"] };
        }
        public async Task<JObject> CaptureAsync(JArray taskIds)
        {
            MapRuntimeContent snapshot = Content;
            var ids = snapshot.ValidateTaskIds(taskIds); string captureId = Guid.NewGuid().ToString("N");
            var source = new TaskCompletionSource<JObject>(TaskCreationOptions.RunContinuationsAsynchronously);
            int expected = -1; JObject command = null;
            bool registered = socket.RunWithConnectionTransitionFence(() =>
            {
                lock (gate)
                {
                    if (disposed || token == "" || !socket.TryGetReadyGeneration(out expected) || generation != expected || captures.Count >= 8) return false;
                    captures[captureId] = source;
                    command = new JObject { ["task"] = "cmd", ["action"] = "mapDomainCollect", ["sessionToken"] = token,
                        ["contentDigest"] = content.ContentDigest, ["captureId"] = captureId, ["interestTaskIds"] = ids };
                    return true;
                }
            });
            if (!registered) throw new InvalidOperationException("尚未进入可读取地图事实的游戏会话。");
            try
            {
                if (!socket.TrySendIfGen(command.ToString(Formatting.None) + "\0", expected)) throw new InvalidOperationException("地图事实连接已变化。");
                return await source.Task.WaitAsync(TimeSpan.FromSeconds(4)).ConfigureAwait(false);
            }
            finally { lock (gate) captures.Remove(captureId); }
        }
        private static JObject Success(JObject value) => new JObject { ["success"] = true, ["task"] = "map_domain", ["result"] = value };
        private static JObject Failure(string error) => new JObject { ["success"] = false, ["task"] = "map_domain", ["error"] = error };
        public void Dispose()
        {
            if (socket != null) socket.OnClientDisconnectedForGeneration -= Disconnected;
            lock (gate) { disposed = true; Reset(-1); }
        }
    }
}
