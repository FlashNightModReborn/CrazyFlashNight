using System;
using System.IO;
using CF7Launcher.Save;
using CF7Launcher.Tests.Save;
using System.Linq;
using CF7Launcher.Bus;
using CF7Launcher.Data;
using CF7Launcher.Tasks;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Tasks
{
    public sealed class MapDomainSessionTests : IDisposable
    {
        private readonly string root = Path.Combine(Path.GetTempPath(), "cf7-map-session-" + Guid.NewGuid().ToString("N"));
        private readonly MapRuntimeContent content;
        public MapDomainSessionTests()
        {
            Directory.CreateDirectory(Path.Combine(root, "data/infrastructure"));
            File.WriteAllText(Path.Combine(root, "data/infrastructure/infrastructure.xml"), "<root><Infrastructure><Name>自行车</Name><Level/><Level/></Infrastructure><Infrastructure><Name>摩托车</Name><Level/><Level/></Infrastructure><Infrastructure><Name>越野车</Name><Level/><Level/></Infrastructure></root>");
            Directory.CreateDirectory(Path.Combine(root, "data/task/text"));
            File.WriteAllText(Path.Combine(root, "data/task/list.xml"), "<root><task>test.json</task></root>");
            File.WriteAllText(Path.Combine(root, "data/task/text/list.xml"), "<root><text>test.json</text></root>");
            File.WriteAllText(Path.Combine(root, "data/task/text/test.json"), "{}");
            File.WriteAllText(Path.Combine(root, "data/task/test.json"), "{tasks:[{id:1,title:'先交付',chain:'主线#1',get_npc:'甲',finish_npc:'甲',finish_npc_hotspot:'home'}," +
                "{id:2,title:'后交付',chain:'主线#2',get_npc:'甲',finish_npc:'甲',finish_npc_hotspot:'yard'}," +
                "{id:3,title:'跟随',chain:'支线#1',get_endpoint:{mode:'followCurrent',npcId:'person'},finish_endpoint:{mode:'followCurrent',npcId:'person'}}]}");
            content = new MapRuntimeContent(Definition(), MapTaskCatalog.Load(root), World());
        }
        internal static JObject Definition() => JObject.Parse(@"{version:2,pageOrder:['base'],pageAliases:{},sourceRefs:{},handTunedLayoutIds:{},xflSourceRects:{},avatarSources:{},assets:{},rules:{},
            locations:{home:{label:'家',sceneName:'房间',sceneKind:'base',enabled:true,enterWhen:{type:'always'},visibleWhen:{type:'always'}},yard:{label:'院子',sceneName:'院子',sceneKind:'base',enabled:true,enterWhen:{type:'always'},visibleWhen:{type:'always'}}},
            npcs:{person:{label:'人物甲',runtimeNames:['甲'],aliases:['老甲'],placementPolicy:'multiple'}},
            placements:{early:{npcId:'person',locationId:'home',label:'早期',enabled:true,presenceWhen:{type:'chain',key:'主线',min:0,max:9},worldBinding:{occurrenceId:'a',sourceDigest:'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'}},
              late:{npcId:'person',locationId:'yard',label:'后期',enabled:true,presenceWhen:{type:'chain',key:'主线',min:10},worldBinding:{occurrenceId:'b',sourceDigest:'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB'}}},
            pages:{base:{id:'base',title:'基地',tabLabel:'基地',width:1024,height:576,visibleWhen:{type:'always'},
              hotspots:[{id:'home',label:'家',locationId:'home',rect:{x:0,y:0,w:100,h:100}},{id:'yard',label:'院子',locationId:'yard',rect:{x:200,y:0,w:100,h:100}}],
              sceneVisuals:[],filters:[{id:'all',label:'全部',hotspotIds:['home','yard'],buttonRect:{x:0,y:0,w:60,h:28}}],staticAvatars:[]}}}");
        private static JObject World() => JObject.Parse(@"{a:{ready:true,sourceDigest:'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',sceneKey:'房间',taskName:'甲'},
            b:{ready:true,sourceDigest:'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',sceneKey:'院子',taskName:'甲'}}");
        private static JObject Facts() => JObject.Parse(@"{chains:{'主线':0,'支线':0},finished:{},activeOrder:['1','2'],deliverableIds:['2'],available:{},
            infrastructure:{'自行车':false,'摩托车':false,'越野车':false},flags:{},scene:{stageFlag:'房间',frameLabel:'基地地图',entrance:'出生地',mapFrame:'',inCombat:false},navigation:{reason:''},dynamic:{roommateGender:'男'}}");
        private JObject Hello(MapDomainTask domain, int generation = 1) => domain.Process(JObject.Parse("{version:2,op:'hello'}"), generation, () => true)["result"] as JObject;
        private JObject Request(JObject hello, long revision = 1, long scene = 1) => new JObject { ["version"] = 2, ["op"] = "project", ["sessionToken"] = hello["sessionToken"], ["contentDigest"] = content.ContentDigest,
            ["revision"] = revision, ["sceneEpoch"] = scene, ["ready"] = true, ["facts"] = Facts(), ["interestTaskIds"] = new JArray(), ["captureIds"] = new JArray(), ["intent"] = null };
        [Fact]
        public void Session_ContentAndGenerationAreFenced()
        {
            using var domain = new MapDomainTask(content); var first = Hello(domain); var again = Hello(domain);
            Assert.Equal((string)first["sessionToken"], (string)again["sessionToken"]);
            var request = Request(first); Assert.True(domain.Process(request, 1, () => true).Value<bool>("success"));
            var second = Hello(domain, 2); Assert.NotEqual((string)first["sessionToken"], (string)second["sessionToken"]);
            Assert.Equal("invalid_session", (string)domain.Process(request, 1, () => true)["error"]);
            request = Request(second); request["contentDigest"] = new string('0', 64);
            Assert.Equal("invalid_session", (string)domain.Process(request, 2, () => true)["error"]);
            Assert.False(domain.Process(Request(second), 2, () => false).Value<bool>("success"));
            Assert.False(domain.Process(Request(second), 2, () => true, _ => false).Value<bool>("success"));
        }
        [Fact]
        public void TaskSyncHotReloadsCatalogOnlyAndRotatesSession()
        {
            using var domain = new MapDomainTask(content, root); var hello = Hello(domain);
            var idle = domain.Process(JObject.Parse("{version:2,op:'task_sync'}"), 1, () => true);
            Assert.True(idle.Value<bool>("success"));
            Assert.False(idle["result"].Value<bool>("changed"));
            Assert.Equal((string)hello["sessionToken"], (string)Hello(domain)["sessionToken"]);
            File.WriteAllText(Path.Combine(root, "data/task/test.json"),
                "{tasks:[{id:1,title:'先交付',chain:'主线#1',get_npc:'甲',finish_npc:'甲',finish_npc_hotspot:'home'}," +
                "{id:2,title:'后交付',chain:'主线#2',get_npc:'甲',finish_npc:'甲',finish_npc_hotspot:'yard'}," +
                "{id:3,title:'跟随',chain:'支线#1',get_endpoint:{mode:'followCurrent',npcId:'person'},finish_endpoint:{mode:'followCurrent',npcId:'person'}}," +
                "{id:4,title:'终端委托',chain:'委托#1',get_npc:'甲',finish_npc:'甲',get_npc_hotspot:'home',finish_npc_hotspot:'home'}]}");
            var sync = domain.Process(JObject.Parse("{version:2,op:'task_sync'}"), 1, () => true);
            Assert.True(sync.Value<bool>("success"));
            Assert.True(sync["result"].Value<bool>("changed"));
            Assert.False(sync["result"].Value<bool>("listChanged"));
            Assert.Equal(new[] { "data/task/test.json" }, ((JArray)sync["result"]["changedFiles"]).Select(x => (string)x).ToArray());
            var bootstrap = (JObject)sync["result"]["bootstrap"];
            Assert.Equal((string)hello["definitionDigest"], (string)bootstrap["definitionDigest"]);
            Assert.NotEqual((string)hello["contentDigest"], (string)bootstrap["contentDigest"]);
            Assert.NotEqual((string)hello["sessionToken"], (string)bootstrap["sessionToken"]);
            Assert.Contains("4", ((JArray)bootstrap["taskIds"]).Select(x => (string)x));
            // 旧会话随内容交换作废；用宿主回传的新身份继续投影。
            Assert.Equal("invalid_session", (string)domain.Process(Request(hello), 1, () => true)["error"]);
            var next = Request(hello); next["sessionToken"] = bootstrap["sessionToken"]; next["contentDigest"] = bootstrap["contentDigest"];
            Assert.True(domain.Process(next, 1, () => true).Value<bool>("success"));
            Assert.Equal(content.DefinitionDigest, domain.Content.DefinitionDigest);
        }
        [Fact]
        public void TaskSyncReadsAgentSaveOverlayScopedBySavePath()
        {
            using var domain = new MapDomainTask(content, root); var hello = Hello(domain);
            string overlayDir = Path.Combine(root, "data", "rag", "agent_saves", "slotA");
            Directory.CreateDirectory(overlayDir);
            File.WriteAllText(Path.Combine(overlayDir, "agent_tasks.json"),
                "{tasks:[{id:200001,title:'$AGENT_T1',chain:'委托#1',get_npc:'甲',get_npc_hotspot:'home',finish_npc:'甲',finish_npc_hotspot:'home'}]}");
            File.WriteAllText(Path.Combine(overlayDir, "agent_text.json"), "{\"$AGENT_T1\":\"终端委托\"}");
            var sync = domain.Process(JObject.Parse("{version:2,op:'task_sync',savePath:'slotA'}"), 1, () => true);
            Assert.True(sync.Value<bool>("success"));
            Assert.True(sync["result"].Value<bool>("changed"));
            // task_sync 已经算出槽位：同批记进进程级上下文，NPC 对话覆盖层据此按存档定位。
            Assert.Equal("slotA", CF7Launcher.RagTerminal.AgentSaveContext.CurrentSlotKey);
            Assert.Equal(new[] { "data/rag/agent_saves/slotA/agent_tasks.json", "data/rag/agent_saves/slotA/agent_text.json" },
                ((JArray)sync["result"]["changedFiles"]).Select(x => (string)x).ToArray());
            Assert.Contains("200001", ((JArray)sync["result"]["bootstrap"]["taskIds"]).Select(x => (string)x));
            // 覆盖层与共享源都没变：不急切成变化清单。
            var idle = domain.Process(JObject.Parse("{version:2,op:'task_sync',savePath:'slotA'}"), 1, () => true);
            Assert.True(idle.Value<bool>("success"));
            Assert.False(idle["result"].Value<bool>("changed"));
            // 只改覆盖层文本：变化清单只列该文件。
            File.WriteAllText(Path.Combine(overlayDir, "agent_text.json"), "{\"$AGENT_T1\":\"终端委托·改\"}");
            var textSync = domain.Process(JObject.Parse("{version:2,op:'task_sync',savePath:'slotA'}"), 1, () => true);
            Assert.True(textSync["result"].Value<bool>("changed"));
            Assert.Equal(new[] { "data/rag/agent_saves/slotA/agent_text.json" },
                ((JArray)textSync["result"]["changedFiles"]).Select(x => (string)x).ToArray());
            // 换到没有覆盖层的槽：上一槽的增量退出内容，仍按变化清单收敛。
            var switched = domain.Process(JObject.Parse("{version:2,op:'task_sync',savePath:'slotB'}"), 1, () => true);
            Assert.True(switched["result"].Value<bool>("changed"));
            Assert.Equal("slotB", CF7Launcher.RagTerminal.AgentSaveContext.CurrentSlotKey);
            Assert.DoesNotContain("200001", ((JArray)switched["result"]["bootstrap"]["taskIds"]).Select(x => (string)x));
            Assert.Equal(new[] { "data/rag/agent_saves/slotA/agent_tasks.json", "data/rag/agent_saves/slotA/agent_text.json" },
                ((JArray)switched["result"]["changedFiles"]).Select(x => (string)x).ToArray());
            // 任务文本覆盖层（G4-7）走同一条链：新槽第一次出现覆盖层即进变化清单，且只列该文件。
            string slotBOverlay = Path.Combine(root, "data", "rag", "agent_saves", "slotB");
            Directory.CreateDirectory(slotBOverlay);
            File.WriteAllText(Path.Combine(slotBOverlay, "task_text_overrides.json"), "{\"$AGENT_T1\":\"覆盖文本\"}");
            var overrideSync = domain.Process(JObject.Parse("{version:2,op:'task_sync',savePath:'slotB'}"), 1, () => true);
            Assert.True(overrideSync["result"].Value<bool>("changed"));
            Assert.Equal(new[] { "data/rag/agent_saves/slotB/task_text_overrides.json" },
                ((JArray)overrideSync["result"]["changedFiles"]).Select(x => (string)x).ToArray());
        }
        [Fact]
        public void TaskSyncTreatsNonSlotSavePathAsNoOverlayAndRejectsNonString()
        {
            using var domain = new MapDomainTask(content, root); var hello = Hello(domain);
            string overlayDir = Path.Combine(root, "data", "rag", "agent_saves", "slotA");
            Directory.CreateDirectory(overlayDir);
            File.WriteAllText(Path.Combine(overlayDir, "agent_tasks.json"), "{tasks:[{id:200001,title:'x',chain:'委托#1'}]}");
            // 非槽位键形态不派生覆盖层路径（写盘与绑定两侧只接受同一形态），热更新照常收敛。
            var stray = domain.Process(JObject.Parse("{version:2,op:'task_sync',savePath:'../slotA'}"), 1, () => true);
            Assert.True(stray.Value<bool>("success"));
            Assert.False(stray["result"].Value<bool>("changed"));
            // 非法形态不成为「当前槽位」：对话覆盖层同样按无绑定处理。
            Assert.Null(CF7Launcher.RagTerminal.AgentSaveContext.CurrentSlotKey);
            // 缺失 savePath＝未绑定/无覆盖层。
            var absent = domain.Process(JObject.Parse("{version:2,op:'task_sync'}"), 1, () => true);
            Assert.True(absent.Value<bool>("success"));
            Assert.False(absent["result"].Value<bool>("changed"));
            Assert.Null(CF7Launcher.RagTerminal.AgentSaveContext.CurrentSlotKey);
            // 类型错误的载荷按协议错误拒绝。
            Assert.False(domain.Process(JObject.Parse("{version:2,op:'task_sync',savePath:5}"), 1, () => true).Value<bool>("success"));
        }
        [Fact]
        public void RevisionRejectsOldOrReusedDifferentFactsAndReadyIsPartOfDigest()
        {
            using var domain = new MapDomainTask(content); var hello = Hello(domain); var request = Request(hello, 2, 3);
            Assert.True(domain.Process(request, 1, () => true).Value<bool>("success"));
            Assert.True(domain.Process(request, 1, () => true).Value<bool>("success"));
            request["ready"] = false; Assert.Equal("stale_facts", (string)domain.Process(request, 1, () => true)["error"]);
            request["revision"] = 3; Assert.Equal("game_not_ready", (string)domain.Process(request, 1, () => true)["error"]);
            Assert.Equal("stale_facts", (string)domain.Process(Request(hello, 2, 3), 1, () => true)["error"]);
            Assert.Equal("stale_facts", (string)domain.Process(Request(hello, 4, 2), 1, () => true)["error"]);
        }
        [Fact]
        public void RewardChangesPriorityAndLateOldDestinationCannotInstall()
        {
            // 同一人物允许同时两处驻点，保留武器大师类历史行为。
            var d = Definition(); d["placements"]["early"]["presenceWhen"] = MapDomainDefinition.Always(); d["placements"]["late"]["presenceWhen"] = MapDomainDefinition.Always();
            var runtime = new MapRuntimeContent(d, content.Catalog, World()); using var domain = new MapDomainTask(runtime);
            var hello = Hello(domain); var old = Request(hello); old["contentDigest"] = runtime.ContentDigest; old["intent"] = JObject.Parse("{kind:'deliverable'}");
            Assert.Equal("yard", (string)domain.Process(old, 1, () => true)["result"]["admission"]["locationId"]);
            var next = (JObject)old.DeepClone(); next["revision"] = 2; next["facts"]["deliverableIds"] = new JArray("1", "2");
            Assert.Equal("home", (string)domain.Process(next, 1, () => true)["result"]["admission"]["locationId"]);
            Assert.Equal("stale_facts", (string)domain.Process(old, 1, () => true)["error"]);
        }
        [Fact]
        public void LegacyAnySiteAndFixedPhysicalSiteSurviveCopiedPresentation()
        {
            var d = MapDefinition.Edit(Definition(), JArray.Parse("[{kind:'page',id:'base',action:'copy',values:{newId:'copy',title:'副本'}}]"));
            var facts = content.NormalizeFacts(Facts()); var projected = MapDomainService.Project(d, facts, content.Catalog.Tasks, World());
            Assert.Contains("1", ((JArray)projected["npcTasks"]["$甲"]["finish"]).Select(x => (string)x));
            Assert.DoesNotContain("2", ((JArray)projected["npcTasks"]["$甲"]["finish"]).Select(x => (string)x));
            Assert.Contains("3", ((JArray)projected["npcTasks"]["$老甲"]["get"]).Select(x => (string)x));
            Assert.True(projected["autoAccept"]["1"].Value<bool>("allowed"));
            Assert.Null(facts["tasks"]["3"]["available"]); // 未采样不冒充不可接/可接。
        }
        [Fact]
        public void FollowRequiresKnownUniquePresenceAndReadyMatchingWorld()
        {
            var d = Definition(); var facts = content.NormalizeFacts(Facts());
            d["placements"]["late"]["presenceWhen"] = JObject.Parse("{type:'task',key:'2',state:'available'}");
            var projected = MapDomainService.Project(d, facts, content.Catalog.Tasks, World());
            Assert.Equal("unknown_placement", (string)projected["taskEndpoints"]["3"]["get"]["status"]);
            d["placements"]["late"]["presenceWhen"] = MapDomainDefinition.Always();
            d["npcs"]["person"]["placementPolicy"] = "unique";
            projected = MapDomainService.Project(d, facts, content.Catalog.Tasks, World());
            Assert.Equal("ambiguous_placement", (string)projected["taskEndpoints"]["3"]["get"]["status"]);
            d = Definition(); var world = World(); world["a"]["sceneKey"] = "院子";
            projected = MapDomainService.Project(d, facts, content.Catalog.Tasks, world);
            Assert.Equal("world_binding_required", (string)projected["taskEndpoints"]["3"]["get"]["status"]);
            Assert.Null(projected["npcTasks"]["$老甲"]);
        }
        [Fact]
        public void FactsAreSocketOnlyAndRejectForgedTaskData()
        {
            TaskRegistry.ToStatusJson(false, 0, 0); Assert.False(TaskRegistry.IsHttpCallable("map_domain"));
            using var domain = new MapDomainTask(content); var request = Request(Hello(domain)); request["facts"]["playerSave"] = new JObject();
            Assert.False(domain.Process(request, 1, () => true).Value<bool>("success"));
            request = Request(Hello(domain)); request["facts"]["deliverableIds"] = new JArray("3");
            Assert.False(domain.Process(request, 1, () => true).Value<bool>("success"));
        }
        [Theory]
        [InlineData(true)]
        [InlineData(false)]
        public void SelectedDestinationKeepsTheChosenTaskWhenAnEarlierTaskIsDeliverable(bool returning)
        {
            var d = Definition(); d["placements"]["early"]["presenceWhen"] = MapDomainDefinition.Always(); d["placements"]["late"]["presenceWhen"] = MapDomainDefinition.Always();
            var runtime = new MapRuntimeContent(d, content.Catalog, World()); using var domain = new MapDomainTask(runtime);
            var request = Request(Hello(domain)); request["contentDigest"] = runtime.ContentDigest;
            request["facts"]["deliverableIds"] = new JArray("1", "2");
            request["facts"]["scene"]["inCombat"] = returning; request["facts"]["navigation"]["reason"] = returning ? "stage_run_active" : "";
            request["intent"] = JObject.Parse("{kind:'stage_return',taskId:'2',npcId:'person',placementId:'late',locationId:'yard'}");
            if (!returning) request["intent"]["kind"] = "task_delivery";
            var response = domain.Process(request, 1, () => true);
            Assert.True(response.Value<bool>("success"));
            Assert.Equal("home", (string)response["result"]["projection"]["delivery"]["hotspotId"]);
            Assert.True(response["result"]["admission"].Value<bool>("admitted"));
            Assert.Equal("yard", (string)response["result"]["admission"]["locationId"]);
            if (returning) Assert.Equal("2", (string)response["result"]["admission"]["taskId"]);
        }
        [Theory]
        [InlineData("incomplete", true)]
        [InlineData("inactive", true)]
        [InlineData("npc", true)]
        [InlineData("placement", true)]
        [InlineData("location", true)]
        [InlineData("pending", true)]
        [InlineData("combat", true)]
        [InlineData("absent", true)]
        [InlineData("incomplete", false)]
        [InlineData("inactive", false)]
        [InlineData("npc", false)]
        [InlineData("placement", false)]
        [InlineData("location", false)]
        [InlineData("pending", false)]
        [InlineData("combat", false)]
        [InlineData("absent", false)]
        public void SelectedDestinationRejectsChangedAuthorityWithoutChoosingAnotherTask(string change, bool returning)
        {
            using var domain = new MapDomainTask(content); var request = Request(Hello(domain));
            request["facts"]["deliverableIds"] = new JArray("1", "2");
            request["facts"]["scene"]["inCombat"] = returning; request["facts"]["navigation"]["reason"] = returning ? "stage_run_active" : "";
            request["intent"] = JObject.Parse("{kind:'stage_return',taskId:'1',npcId:'person',placementId:'early',locationId:'home'}");
            if (!returning) request["intent"]["kind"] = "task_delivery";
            switch (change) {
                case "incomplete": request["facts"]["deliverableIds"] = new JArray("2"); break;
                case "inactive": request["facts"]["activeOrder"] = new JArray("2"); request["facts"]["deliverableIds"] = new JArray("2"); break;
                case "npc": request["intent"]["npcId"] = "wrong"; break;
                case "placement": request["intent"]["placementId"] = "late"; break;
                case "location": request["intent"]["locationId"] = "yard"; break;
                case "pending": request["facts"]["navigation"]["reason"] = "pending_stage_settlement"; break;
                case "combat": request["facts"]["scene"]["inCombat"] = !returning; break;
                case "absent": request["facts"]["chains"]["主线"] = 10; break;
            }
            var response = domain.Process(request, 1, () => true);
            Assert.True(response.Value<bool>("success"));
            Assert.False(response["result"]["admission"].Value<bool>("admitted"));
            Assert.Null(response["result"]["admission"]["frame"]);
        }
        private static JObject PrivateYardDefinition()
        {
            var d = Definition();
            ((JArray)d["pages"]["base"]["hotspots"]).Last.Remove();
            ((JArray)d["pages"]["base"]["filters"][0]["hotspotIds"]).Last.Remove();
            d["placements"]["late"]["presenceWhen"] = MapDomainDefinition.Always();
            return d;
        }
        [Theory]
        [InlineData(true)]
        [InlineData(false)]
        public void PrivateCompletedTaskCanReturnOrDeliverWithoutPublicMapNavigation(bool returning)
        {
            var runtime = new MapRuntimeContent(PrivateYardDefinition(), content.Catalog, World());
            using var domain = new MapDomainTask(runtime);
            var request = Request(Hello(domain)); request["contentDigest"] = runtime.ContentDigest;
            request["facts"]["scene"]["inCombat"] = returning;
            request["facts"]["navigation"]["reason"] = returning ? "stage_run_active" : "";
            request["intent"] = JObject.Parse("{kind:'stage_return',taskId:'2',npcId:'person',placementId:'late',locationId:'yard'}");
            if (!returning) request["intent"]["kind"] = "task_delivery";
            var response = domain.Process(request, 1, () => true);
            Assert.True(response.Value<bool>("success"));
            Assert.True(response["result"]["admission"].Value<bool>("admitted"));
            Assert.Equal("院子", (string)response["result"]["admission"]["frame"]);
            Assert.Equal("", (string)response["result"]["admission"]["hotspotId"]);
            Assert.Null(response["result"]["projection"]["snapshot"]["hotspotStates"]["yard"]);
            // 即使地点和任务可交付，普通地图导航也不能借 locationId 绕开隐藏入口。
            request["revision"] = 2; request["facts"]["scene"]["inCombat"] = false;
            request["facts"]["navigation"]["reason"] = "";
            request["intent"] = JObject.Parse("{kind:'navigate',targetId:'yard'}");
            response = domain.Process(request, 1, () => true);
            Assert.True(response.Value<bool>("success"));
            Assert.False(response["result"]["admission"].Value<bool>("admitted"));
            request["intent"] = JObject.Parse("{kind:'task_finish',taskId:'2'}");
            response = domain.Process(request, 1, () => true);
            Assert.True(response["result"]["admission"].Value<bool>("admitted"));
        }
        [Theory]
        [InlineData("incomplete")]
        [InlineData("inactive")]
        [InlineData("locked")]
        [InlineData("absent")]
        [InlineData("pending")]
        [InlineData("npc")]
        public void PrivateTaskRoutesStillRequireCompletionSceneAccessAndExactSelection(string change)
        {
            foreach (bool returning in new[] { true, false })
            {
                var d = PrivateYardDefinition();
                if (change == "locked") d["locations"]["yard"]["enterWhen"] = JObject.Parse("{type:'chain',key:'主线',min:10}");
                if (change == "absent") d["placements"]["late"]["enabled"] = false;
                var runtime = new MapRuntimeContent(d, content.Catalog, World());
                using var domain = new MapDomainTask(runtime);
                var request = Request(Hello(domain)); request["contentDigest"] = runtime.ContentDigest;
                request["facts"]["scene"]["inCombat"] = returning;
                request["facts"]["navigation"]["reason"] = returning ? "stage_run_active" : "";
                request["intent"] = JObject.Parse("{kind:'stage_return',taskId:'2',npcId:'person',placementId:'late',locationId:'yard'}");
                if (!returning) request["intent"]["kind"] = "task_delivery";
                if (change == "incomplete") request["facts"]["deliverableIds"] = new JArray();
                if (change == "inactive") { request["facts"]["activeOrder"] = new JArray("1"); request["facts"]["deliverableIds"] = new JArray(); }
                if (change == "pending") request["facts"]["navigation"]["reason"] = "pending_stage_settlement";
                if (change == "npc") request["intent"]["npcId"] = "wrong";
                var response = domain.Process(request, 1, () => true);
                Assert.True(response.Value<bool>("success"));
                Assert.False(response["result"]["admission"].Value<bool>("admitted"));
                Assert.Null(response["result"]["admission"]["frame"]);
            }
        }
        [Fact]
        public void AutoAcceptFollowsExplicitNextTaskId()
        {
            var definition = Definition();
            var tasks = JObject.Parse(@"{'200001':{id:200001,chain:'委托',get_npc:'药师',finish_npc:'铁匠',next_task_id:200002},
                '200002':{id:200002,chain:'委托',get_npc:'铁匠',finish_npc:'药师'}}");
            var endpoints = new JObject();
            foreach (var p in tasks.Properties()) endpoints[p.Name] = new JObject { ["get"] = new JObject(), ["finish"] = new JObject() };

            var projected = MapNpcTaskProjection.Build(definition, tasks, endpoints, "");
            Assert.Equal("200002", (string)projected["autoAccept"]["200001"]["nextTaskId"]);
            Assert.True(projected["autoAccept"]["200001"].Value<bool>("allowed"));
            Assert.Null(projected["autoAccept"]["200002"]);
        }
        [Fact]
        public void MalformedNextTaskIdIsSkippedWithoutThrowing()
        {
            var definition = Definition();
            var tasks = JObject.Parse(@"{'900001':{id:900001,chain:'委托',get_npc:'甲',finish_npc:'老甲',next_task_id:999999},
                '900002':{id:900002,chain:'委托',get_npc:'甲',finish_npc:'老甲',next_task_id:'abc'},
                '900003':{id:900003,chain:'委托',get_npc:'甲',finish_npc:'老甲',next_task_id:900003},
                '900004':{id:900004,chain:'委托',get_npc:'甲',finish_npc:'老甲'}}");
            var endpoints = new JObject();
            foreach (var p in tasks.Properties()) endpoints[p.Name] = new JObject { ["get"] = new JObject(), ["finish"] = new JObject() };

            var projected = MapNpcTaskProjection.Build(definition, tasks, endpoints, "");
            Assert.Null(projected["autoAccept"]["900001"]);
            Assert.Null(projected["autoAccept"]["900002"]);
            Assert.Null(projected["autoAccept"]["900003"]);
            Assert.Null(projected["autoAccept"]["900004"]);
        }
        [Fact]
        public void ExplicitNextTaskIdOverridesChainDerivedEntry()
        {
            var definition = Definition();
            var tasks = JObject.Parse(@"{'910001':{id:910001,chain:'委托#1',get_npc:'甲',finish_npc:'老甲',next_task_id:910003},
                '910002':{id:910002,chain:'委托#2',get_npc:'老甲',finish_npc:'甲'},
                '910003':{id:910003,chain:'委托',get_npc:'老甲',finish_npc:'甲'}}");
            var endpoints = new JObject();
            foreach (var p in tasks.Properties()) endpoints[p.Name] = new JObject { ["get"] = new JObject(), ["finish"] = new JObject() };

            var projected = MapNpcTaskProjection.Build(definition, tasks, endpoints, "");
            Assert.Equal("910003", (string)projected["autoAccept"]["910001"]["nextTaskId"]);
            // chain 派生原为 910001 -> 910002，被显式字段覆盖
            Assert.NotEqual("910002", (string)projected["autoAccept"]["910001"]["nextTaskId"]);
        }
        [Fact]
        public void ExplicitPairingIsBlockedWhenNextNpcDiffers()
        {
            var definition = Definition();
            var tasks = JObject.Parse(@"{'920001':{id:920001,chain:'委托',get_npc:'甲',finish_npc:'老甲',next_task_id:920002},
                '920002':{id:920002,chain:'委托',get_npc:'乙',finish_npc:'甲'}}");
            var endpoints = new JObject();
            foreach (var p in tasks.Properties()) endpoints[p.Name] = new JObject { ["get"] = new JObject(), ["finish"] = new JObject() };

            var projected = MapNpcTaskProjection.Build(definition, tasks, endpoints, "");
            Assert.Equal("920002", (string)projected["autoAccept"]["920001"]["nextTaskId"]);
            Assert.False(projected["autoAccept"]["920001"].Value<bool>("allowed"));
        }
        [Fact]
        public void TransitionProgressSnapshotReflectsLatestFactsAndClearsWhenUnready()
        {
            using var domain = new MapDomainTask(content);
            Assert.Null(domain.GetTransitionProgressSnapshot());
            var hello = Hello(domain);
            var req = Request(hello, 1, 1);
            req["facts"]["chains"]["主线"] = 35;
            req["facts"]["chains"]["支线"] = 12;
            req["facts"]["finished"]["1"] = 1;
            req["facts"]["finished"]["2"] = 0;
            Assert.True(domain.Process(req, 1, () => true).Value<bool>("success"));

            var snap = domain.GetTransitionProgressSnapshot();
            Assert.NotNull(snap);
            Assert.Equal(35, snap["chains"].Value<int>("主线"));
            Assert.Equal(12, snap["chains"].Value<int>("支线"));
            Assert.Equal(new[] { "1" }, ((JArray)snap["finishedTasks"]).Select(x => (string)x).ToArray());

            // ready=false 清空事实，过场进度快照随之清空而不残留旧存档进度。
            var unready = Request(hello, 2, 2);
            unready["ready"] = false;
            domain.Process(unready, 1, () => true);
            Assert.Null(domain.GetTransitionProgressSnapshot());
        }
        [Fact]
        public void ArchiveTaskExtractsDefeatedUnitKeysAndHonorsZeroAndTombstone()
        {
            using var store = new JsonSaveStore(Path.Combine(root, "saves"));
            var archive = new ArchiveTask(store);
            var data = TestSaveData.BuildSnapshot("测试", 1);
            data["others"] = JObject.Parse(@"{'击杀统计':{'total':3,
                'byType':{'敌人-摇滚公园御姐':2,'敌人-牛仔boss':1,'敌人-零击杀':0}}}");
            var request = new JsonSaveRequest("save1", JsonSaveStore.NewSaveId(), 0, "first", "create", "test", 1,
                "", data.ToString(Newtonsoft.Json.Formatting.None));
            Assert.Equal("confirmed", store.Create(request, () => true).Status);

            Assert.Equal(new[] { "敌人-摇滚公园御姐", "敌人-牛仔boss" }, archive.GetDefeatedUnitKeys("save1"));
            Assert.Empty(archive.GetDefeatedUnitKeys("nonexistent"));
            Assert.Empty(archive.GetDefeatedUnitKeys(""));

            store.Delete(store.Read("save1"), () => true);
            Assert.False(archive.SlotCatalog.ReadAll().ContainsKey("save1"));
            Assert.Empty(archive.GetDefeatedUnitKeys("save1"));
            Assert.True(archive.CloseJsonStore(10000));
        }
        [Fact]
        public void LootFeedTaskTracksFixedUnitKillsWithoutDollAndClears()
        {
            string iconDir = Path.Combine(root, "icons");
            Directory.CreateDirectory(iconDir);
            using var catalog = new CF7Launcher.Guardian.Hud.Loot.LootIconCatalog(iconDir);
            using var host = new System.Windows.Forms.Control();
            var widget = new CF7Launcher.Guardian.Hud.Loot.LootFeedWidget(host, catalog);
            var feedTask = new LootFeedTask(widget);

            feedTask.Handle(new JObject
            {
                ["payload"] = new JObject
                {
                    ["kind"] = "kill",
                    ["name"] = "主唱",
                    ["count"] = 1,
                    ["source"] = "kill",
                    ["icon"] = "敌人-摇滚公园御姐"
                }
            });
            feedTask.Handle(new JObject
            {
                ["payload"] = new JObject
                {
                    ["kind"] = "kill",
                    ["name"] = "斗士",
                    ["count"] = 1,
                    ["source"] = "kill",
                    ["icon"] = "斗士-1",
                    ["doll"] = new JObject { ["face"] = "基本脸", ["gender"] = "女" }
                }
            });

            Assert.Equal(new[] { "敌人-摇滚公园御姐" }, feedTask.GetLiveDefeatedUnitKeys());
            feedTask.ClearLiveDefeatedUnits();
            Assert.Empty(feedTask.GetLiveDefeatedUnitKeys());
        }
        [Fact]
        public void RemainingStageNamesAreCapabilityGatedNormalizedAndProjected()
        {
            Assert.True(content.Bootstrap.Value<bool>("supportsRemainingStages"));

            var omitted = content.NormalizeFacts(Facts());
            Assert.Null(omitted["remainingStageNames"]);
            var omittedProjection = content.Project(omitted);
            Assert.Empty((JArray)omittedProjection["snapshot"]["activeTaskStageNames"]);

            var raw = Facts();
            raw["remainingStageNames"] = new JArray("新手练习场", "超市废墟", "新手练习场");
            var normalized = content.NormalizeFacts(raw);
            Assert.Equal(new[] { "新手练习场", "超市废墟" }, ((JArray)normalized["remainingStageNames"]).Select(x => (string)x).ToArray());
            var projected = content.Project(normalized);
            Assert.Equal(new[] { "新手练习场", "超市废墟" }, ((JArray)projected["snapshot"]["activeTaskStageNames"]).Select(x => (string)x).ToArray());
            var forAs2 = content.ForAs2(projected, normalized, new JArray());
            Assert.Equal(new[] { "新手练习场", "超市废墟" }, ((JArray)forAs2["snapshot"]["activeTaskStageNames"]).Select(x => (string)x).ToArray());

            // 任务仍在 activeOrder 且未 deliverable（例如已通关但缺提交物品）时，AS2 报空数组不得被静态 finish_requirements 覆写。
            var cleared = Facts();
            cleared["activeOrder"] = new JArray("1");
            cleared["deliverableIds"] = new JArray();
            cleared["remainingStageNames"] = new JArray();
            var tasksWithStage = (JObject)content.Catalog.Tasks.DeepClone();
            tasksWithStage["1"]["finish_requirements"] = new JArray("超市废墟#冒险");
            var clearedProjection = MapDomainService.Project(content.Definition, content.NormalizeFacts(cleared), tasksWithStage, World());
            Assert.Empty((JArray)clearedProjection["snapshot"]["activeTaskStageNames"]);

            var invalidType = Facts(); invalidType["remainingStageNames"] = "新手练习场";
            Assert.Throws<InvalidDataException>(() => content.NormalizeFacts(invalidType));
            var invalidEmpty = Facts(); invalidEmpty["remainingStageNames"] = new JArray("");
            Assert.Throws<InvalidDataException>(() => content.NormalizeFacts(invalidEmpty));
            var invalidControl = Facts(); invalidControl["remainingStageNames"] = new JArray("超市\n废墟");
            Assert.Throws<InvalidDataException>(() => content.NormalizeFacts(invalidControl));
        }
        public void Dispose()
        {
            // task_sync 会写进程级槽位上下文（对话覆盖层据此定位）：清掉，不外溢到其他用例。
            CF7Launcher.RagTerminal.AgentSaveContext.Clear();
            CF7Launcher.Data.AgentDialogueOverrides.Invalidate();
            Directory.Delete(root, true);
        }
    }
}
