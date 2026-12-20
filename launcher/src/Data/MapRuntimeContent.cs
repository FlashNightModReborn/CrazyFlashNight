using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Data
{
    /// <summary>进程内固定地图定义与世界源；任务目录层可按发布事件热重建（见 ReloadTasks）。Web、HUD 和规则域共享同一份。</summary>
    public sealed class MapRuntimeContent
    {
        public JObject Definition { get; }
        public MapTaskCatalog Catalog { get; }
        public JObject WorldOccurrences { get; }
        public JObject UnreadyLocations { get; }
        public string DefinitionDigest { get; }
        public string ContentDigest { get; }
        public JObject Bootstrap { get; }
        private readonly NpcShopAccessPolicy shopAccess;
        private readonly Action<string> warn;
        private readonly HashSet<string> taskIds;
        private readonly HashSet<string> structuredIds;
        private readonly Dictionary<string, string> worldHashes;
        internal static byte[] ReadDefinitionAfterRecovery(string root)
        {
            MapAuthoringStore.RecoverIfPending(root);
            return MapProjectFiles.Read(root, MapDefinition.RelativePath);
        }

        public MapRuntimeContent(string root, Action<string> warn = null)
            : this(root, warn, ReadDefinitionAfterRecovery(root)) { }

        internal MapRuntimeContent(string root, Action<string> warn, byte[] bytes)
        {
            this.warn = warn;
            Definition = MapDefinition.Parse(bytes);
            MapRuleEvaluator.Need(Definition.Value<int>("version") == 2, "地图内容尚未完成第二阶段迁移。");
            MapAssetCandidates.WarnPublishedDrift(root, Definition, warn);
            Catalog = MapTaskCatalog.Load(root); Catalog.WarnBindings(Definition, warn);
            var world = new MapRuntimeWorld(root, Definition, strict: false, warn: warn); WorldOccurrences = world.Occurrences; UnreadyLocations = world.UnreadyLocations;
            worldHashes = new Dictionary<string, string>(world.SourceHashes, StringComparer.Ordinal);
            try
            {
                shopAccess = NpcShopAccessPolicy.Load(root, Definition);
                foreach (var source in shopAccess.SourceHashes) worldHashes[source.Key] = source.Value;
            }
            catch (Exception ex)
            {
                warn?.Invoke("商店远程准入策略降级：" + ex.Message);
                shopAccess = null;
            }
            DefinitionDigest = MapDefinition.Hash(bytes);
            ContentDigest = ContentDigestOf(DefinitionDigest, Catalog.Digest, worldHashes);
            taskIds = TaskIdsOf(Catalog); structuredIds = StructuredIdsOf(Catalog);
            Bootstrap = BuildBootstrap();
        }
        internal MapRuntimeContent(JObject definition, MapTaskCatalog catalog, JObject world, NpcShopAccessPolicy shopPolicy = null, Action<string> warn = null)
        {
            this.warn = warn;
            MapDefinition.Validate(definition); Definition = (JObject)definition.DeepClone(); Catalog = catalog; WorldOccurrences = (JObject)world.DeepClone(); UnreadyLocations = new JObject();
            worldHashes = new Dictionary<string, string>(StringComparer.Ordinal);
            shopAccess = shopPolicy;
            if (shopAccess != null) foreach (var source in shopAccess.SourceHashes) worldHashes[source.Key] = source.Value;
            DefinitionDigest = MapDefinition.Hash(MapDefinition.Bytes(definition)); ContentDigest = ContentDigestOf(DefinitionDigest, catalog.Digest, worldHashes);
            taskIds = TaskIdsOf(catalog); structuredIds = StructuredIdsOf(catalog);
            Bootstrap = BuildBootstrap();
        }
        private MapRuntimeContent(MapRuntimeContent previous, MapTaskCatalog catalog)
        {
            warn = previous.warn;
            Definition = previous.Definition; DefinitionDigest = previous.DefinitionDigest; shopAccess = previous.shopAccess;
            WorldOccurrences = previous.WorldOccurrences; UnreadyLocations = previous.UnreadyLocations; worldHashes = previous.worldHashes;
            Catalog = catalog; ContentDigest = ContentDigestOf(DefinitionDigest, catalog.Digest, worldHashes);
            taskIds = TaskIdsOf(catalog); structuredIds = StructuredIdsOf(catalog);
            Bootstrap = BuildBootstrap();
        }
        /// <summary>只重建任务目录层。地图定义与世界源沿用本实例，作者保存地图后仍须重启才切换。校验失败直接抛出，调用方保留旧内容。
        /// slotKey 非空时同批增读该存档的任务覆盖层（data/rag/agent_saves/&lt;slotKey&gt;/）；文件缺失＝该存档无增量。
        /// 文本源顺序固定：agent_text.json 在前、task_text_overrides.json 在后——同 key 后者整份覆盖前者（后写赢），不可调换。</summary>
        public MapRuntimeContent ReloadTasks(string root, string slotKey = null)
        {
            var catalog = string.IsNullOrEmpty(slotKey)
                ? MapTaskCatalog.Load(root)
                : MapTaskCatalog.Load(root, null,
                    new[] { MapTaskCatalog.AgentSaveTaskSource(slotKey) },
                    new[]
                    {
                        MapTaskCatalog.AgentSaveTextSource(slotKey),
                        MapTaskCatalog.AgentSaveTextOverrideSource(slotKey)
                    },
                    MapTaskCatalog.AgentSaveRewardOverrideSource(slotKey));
            catalog.WarnBindings(Definition, warn);
            return new MapRuntimeContent(this, catalog);
        }
        // 摘要口径唯一：定义 + 任务目录 + 世界源。哪一层变了都换内容摘要，定义摘要单独用于「必须重启」判定。
        private static string ContentDigestOf(string definitionDigest, string catalogDigest, Dictionary<string, string> hashes) =>
            MapDefinition.Hash(MapDefinition.Utf8.GetBytes(definitionDigest + "\n" + catalogDigest + "\n"
                + string.Join("\n", hashes.OrderBy(p => p.Key, StringComparer.Ordinal).Select(p => p.Key + " " + p.Value))));
        private static HashSet<string> TaskIdsOf(MapTaskCatalog catalog) =>
            new HashSet<string>(catalog.Tasks.Properties().Select(p => p.Name), StringComparer.Ordinal);
        private static HashSet<string> StructuredIdsOf(MapTaskCatalog catalog) =>
            new HashSet<string>(catalog.Tasks.Properties().Where(p => p.Value["get_endpoint"] is JObject || p.Value["finish_endpoint"] is JObject).Select(p => p.Name), StringComparer.Ordinal);
        private JObject BuildBootstrap()
        {
            var locationByHotspot = new JObject(); var pageByHotspot = new JObject(); var locationByFrame = new JObject(); var frames = new JObject();
            var locationLabels = new JObject();
            foreach (var page in MapDefinition.Pages(Definition)) foreach (var h in (JArray)page["hotspots"])
            {
                locationByHotspot[(string)h["id"]] = h["locationId"]; pageByHotspot[(string)h["id"]] = page["id"];
                if (pageByHotspot[(string)h["locationId"]] == null) pageByHotspot[(string)h["locationId"]] = page["id"];
            }
            foreach (var p in ((JObject)Definition["locations"]).Properties())
            {
                locationByHotspot[p.Name] = p.Name; locationByFrame[(string)p.Value["sceneName"]] = p.Name; frames[p.Name] = p.Value["sceneName"];
                locationLabels[p.Name] = p.Value["label"];
            }
            var available = Definition.DescendantsAndSelf().OfType<JObject>().Where(n => (string)n["type"] == "task" && (string)n["state"] == "available")
                .Select(n => (string)n["key"]).Distinct(StringComparer.Ordinal).OrderBy(x => x, StringComparer.Ordinal);
            return new JObject { ["version"] = 2, ["definitionDigest"] = DefinitionDigest, ["contentDigest"] = ContentDigest,
                ["taskIds"] = new JArray(taskIds.OrderBy(x => x, StringComparer.Ordinal)), ["chains"] = new JArray(Catalog.Chains),
                ["infrastructureKeys"] = new JArray(Catalog.Infrastructure.Properties().Select(p => p.Name)),
                ["taskNpcLabels"] = Catalog.NpcLabels(Definition),
                ["availableTaskIds"] = new JArray(available), ["structuredTaskIds"] = new JArray(structuredIds.OrderBy(x => x, StringComparer.Ordinal)),
                ["locationByHotspot"] = locationByHotspot, ["pageByHotspot"] = pageByHotspot, ["locationByFrame"] = locationByFrame, ["frames"] = frames,
                ["locationLabels"] = locationLabels,
                ["supportsRemainingStages"] = true,
                ["worldBindings"] = new JArray(WorldOccurrences.Properties().Select(p => p.Value.DeepClone())) };
        }
        public JArray ValidateTaskIds(JToken token, int maximum = 128)
        {
            MapRuleEvaluator.Need(token is JArray ids && ids.Count <= maximum, "任务采样列表不正确。");
            var seen = new HashSet<string>(StringComparer.Ordinal);
            foreach (var id in (JArray)token) MapRuleEvaluator.Need(id.Type == JTokenType.String && taskIds.Contains((string)id) && seen.Add((string)id), "任务采样标识重复或不存在。");
            return (JArray)token.DeepClone();
        }
        public JObject NormalizeFacts(JObject raw)
        {
            MapRuleEvaluator.Need(raw != null && raw.ToString(Newtonsoft.Json.Formatting.None).Length <= 256 * 1024, "地图事实缺失或过大。");
            MapRuleEvaluator.Keys(raw, "chains", "infrastructure", "flags", "finished", "activeOrder", "deliverableIds", "available", "scene", "navigation", "dynamic", "remainingStageNames");
            foreach (string key in new[] { "chains", "infrastructure", "flags", "finished", "available", "scene", "navigation", "dynamic" }) MapRuleEvaluator.Need(raw[key] is JObject, "地图事实字段缺失：" + key);
            var rawChains = (JObject)raw["chains"]; MapRuleEvaluator.Need(rawChains.Count <= 256, "任务链事实过多。");
            var chains = new JObject();
            foreach (var p in rawChains.Properties()) { MapRuleEvaluator.Integer(p.Value, "任务链进度"); if (Catalog.Chains.Contains(p.Name)) chains[p.Name] = p.Value.DeepClone(); }
            var rawInfra = (JObject)raw["infrastructure"]; MapRuleEvaluator.Need(rawInfra.Count <= 256, "基建事实过多。");
            var infra = new JObject();
            foreach (var p in rawInfra.Properties()) { if (p.Value.Type != JTokenType.Boolean) MapRuleEvaluator.Integer(p.Value, "基建等级"); if (Catalog.Infrastructure[p.Name] != null) infra[p.Name] = p.Value.DeepClone(); }
            var flags = (JObject)raw["flags"]; MapRuleEvaluator.Keys(flags);
            var rawFinished = (JObject)raw["finished"]; MapRuleEvaluator.Need(rawFinished.Count <= 16384, "任务历史事实过多。");
            var finished = new JObject();
            foreach (var p in rawFinished.Properties()) { MapRuleEvaluator.Integer(p.Value, "任务完成次数"); if (taskIds.Contains(p.Name)) finished[p.Name] = p.Value.DeepClone(); }
            var active = ValidateTaskIds(raw["activeOrder"], 512); var deliverable = ValidateTaskIds(raw["deliverableIds"], 512);
            var activeSet = new HashSet<string>(active.Select(x => (string)x), StringComparer.Ordinal);
            var doneSet = new HashSet<string>(deliverable.Select(x => (string)x), StringComparer.Ordinal);
            MapRuleEvaluator.Need(doneSet.IsSubsetOf(activeSet), "可交付任务必须属于当前进行中任务。");
            var available = (JObject)raw["available"]; MapRuleEvaluator.Need(available.Count <= 256, "任务接取采样过多。");
            foreach (var p in available.Properties()) MapRuleEvaluator.Need(taskIds.Contains(p.Name) && p.Value.Type == JTokenType.Boolean, "任务接取事实不正确。");
            var scene = (JObject)raw["scene"]; MapRuleEvaluator.Keys(scene, "stageFlag", "frameLabel", "entrance", "mapFrame", "inCombat");
            foreach (string key in new[] { "stageFlag", "frameLabel", "entrance", "mapFrame" })
                MapRuleEvaluator.Need(scene[key]?.Type == JTokenType.String && ((string)scene[key]).Length <= 200 && !((string)scene[key]).Any(char.IsControl), "当前场景事实不正确。");
            MapRuleEvaluator.Need(scene["inCombat"]?.Type == JTokenType.Boolean, "战斗场景事实不正确。");
            var navigation = (JObject)raw["navigation"]; MapRuleEvaluator.Keys(navigation, "reason");
            MapRuleEvaluator.Need(navigation["reason"]?.Type == JTokenType.String && ((string)navigation["reason"]).Length <= 128 && !((string)navigation["reason"]).Any(char.IsControl), "导航生命周期事实不正确。");
            var dynamic = (JObject)raw["dynamic"]; MapRuleEvaluator.Keys(dynamic, "roommateGender");
            MapRuleEvaluator.Need(dynamic["roommateGender"]?.Type == JTokenType.String && new[] { "", "男", "女", "male", "female" }.Contains((string)dynamic["roommateGender"]), "动态头像事实不正确。");
            var tasks = new JObject();
            foreach (string id in taskIds)
            {
                var fact = new JObject { ["finished"] = finished[id]?.DeepClone() ?? new JValue(0), ["active"] = activeSet.Contains(id), ["deliverable"] = doneSet.Contains(id) };
                if (available[id] != null) fact["available"] = available[id].DeepClone(); tasks[id] = fact;
            }
            JArray remainingStages = null;
            if (raw["remainingStageNames"] != null)
            {
                MapRuleEvaluator.Need(raw["remainingStageNames"] is JArray stageList && stageList.Count <= 512, "任务关卡采样列表不正确。");
                var seenStages = new HashSet<string>(StringComparer.Ordinal);
                remainingStages = new JArray();
                foreach (var item in (JArray)raw["remainingStageNames"])
                {
                    MapRuleEvaluator.Need(item.Type == JTokenType.String, "任务关卡名称必须是文字。");
                    string stageName = (string)item;
                    MapRuleEvaluator.Need(stageName.Length > 0 && stageName.Length <= 120 && !stageName.Any(char.IsControl), "任务关卡名称为空、过长或含控制字符。");
                    if (seenStages.Add(stageName)) remainingStages.Add(stageName);
                }
            }
            var normalized = new JObject { ["chains"] = chains.DeepClone(), ["infrastructure"] = infra.DeepClone(), ["flags"] = flags.DeepClone(), ["tasks"] = tasks,
                ["activeOrder"] = active, ["scene"] = scene.DeepClone(), ["navigation"] = navigation.DeepClone(), ["dynamic"] = dynamic.DeepClone() };
            if (remainingStages != null) normalized["remainingStageNames"] = remainingStages;
            return normalized;
        }
        public JObject Project(JObject facts)
        {
            var projection = MapDomainService.Project(Definition, facts, Catalog.Tasks, WorldOccurrences, UnreadyLocations);
            projection["shopAccess"] = shopAccess?.Project(Definition, projection) ?? new JObject();
            return projection;
        }
        public JObject ForAs2(JObject projection, JObject facts, JArray interests)
        {
            var ids = new HashSet<string>(structuredIds, StringComparer.Ordinal);
            foreach (var id in (JArray)facts["activeOrder"]) ids.Add((string)id);
            foreach (var id in interests) ids.Add((string)id);
            var endpoints = new JObject();
            foreach (string id in ids) if (projection["taskEndpoints"][id] != null) endpoints[id] = projection["taskEndpoints"][id].DeepClone();
            var locations = new JObject(); var placements = new JObject(); var snapshot = (JObject)projection["snapshot"].DeepClone();
            foreach (var p in ((JObject)projection["locations"]).Properties()) locations[p.Name] = new JObject { ["visible"] = p.Value["visible"], ["enterable"] = p.Value["enterable"] };
            foreach (var p in ((JObject)projection["placements"]).Properties()) placements[p.Name] = new JObject { ["present"] = p.Value["present"], ["worldReady"] = p.Value["worldReady"], ["npcId"] = p.Value["npcId"], ["locationId"] = p.Value["locationId"] };
            foreach (var p in ((JObject)snapshot["hotspotStates"]).Properties()) ((JObject)p.Value).Remove("reason");
            foreach (var p in ((JObject)snapshot["pageStates"]).Properties()) ((JObject)p.Value).Remove("reason");
            return new JObject { ["snapshot"] = snapshot, ["locations"] = locations, ["shopAccess"] = projection["shopAccess"].DeepClone(),
                ["placements"] = placements, ["taskEndpoints"] = endpoints, ["delivery"] = projection["delivery"].DeepClone(),
                ["npcTasks"] = projection["npcTasks"].DeepClone(), ["autoAccept"] = projection["autoAccept"].DeepClone(), ["hasDeliverable"] = projection["hasDeliverable"],
                ["currentLocationId"] = projection["currentLocationId"], ["hudMode"] = projection["hudMode"] };
        }
    }
}
