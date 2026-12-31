// SaveMigrator 的 C# 镜像测试，与 SaveManagerTest.as 的对应用例同源。
// 仅覆盖 SaveMigrator 的 public API（IsAbsent / Migrate_2_7_to_3_0 /
// MergeTopLevelKeys / ValidateResolvedSnapshot / ValidateDualWriteConsistency）。
// AS2 测试里 prefetch / loadAll / tombstone / loadFromMydata 等属 SaveManager
// 运行时状态，不在 SaveMigrator 职责范围，不移植。

using System.Collections.Generic;
using CF7Launcher.Save;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Save
{
    public class SaveMigratorTests
    {
        // ─────────────── helpers ───────────────

        /// <summary>构造一个通过 ValidateResolvedSnapshot 的最小 3.0 快照。</summary>
        [Fact]
        public void RewardStash_KnownEmptyShapesRecoverWithoutLosingEquipmentOrProof()
        {
            var md = BuildValidMydata();
            md["ext"] = JObject.Parse(@"{ 'rewardInbox': { 'v':2, 'storeId':'s', 'commitRevision':7, 'sequence':1,
                'entries':[{'entryId':'s.e1','revision':1,'item':{'name':'装备','lastUpdate':5,
                    'value':{'level':5,'mods':{},'tier':'二阶','shots':37}}}],
                'lastCommit':{'operationId':'op.1','result':{'accepted':{},'blocked':{}}},
                'legacy':{'v':1,'batches':{},'receipts':{},'migrations':['reward_stash_v2'],'supplyKeys':{},
                    'claimRootTerminal':{'rootOperationId':'old.root'}} },
                'mapStashSources':{'v':1,'generation':9,'consumed':{}} }");
            SaveMigrator.NormalizeResolvedSnapshot(md);
            var stash = md["ext"]["rewardInbox"];
            Assert.IsType<JArray>(stash["entries"][0]["item"]["value"]["mods"]);
            Assert.Equal(37, stash["entries"][0]["item"]["value"].Value<int>("shots"));
            Assert.Equal("old.root", stash["legacy"]["claimRootTerminal"].Value<string>("rootOperationId"));
            Assert.IsType<JArray>(stash["lastCommit"]["result"]["accepted"]);
            Assert.IsType<JArray>(md["ext"]["mapStashSources"]["consumed"]);
        }

        [Fact]
        public void RewardStash_UnclaimedSnapshotWithNullCommitRemainsLoadable()
        {
            var md = BuildValidMydata();
            md["ext"] = JObject.Parse(@"{'rewardInbox':{'v':2,'storeId':'s','commitRevision':0,'sequence':1,
                'entries':[{'entryId':'s.e1','revision':1,'item':{'name':'黄铜','value':7,'lastUpdate':5}}],
                'lastCommit':null,'legacy':{'v':1,'sequence':0,'authorityRevision':1,'batches':[],
                    'receipts':[],'migrations':[],'supplyKeys':[],'activeClaimRoot':null,'claimRootTerminal':null}}}");
            var before = md["ext"].DeepClone();
            SaveMigrator.NormalizeResolvedSnapshot(md);
            Assert.True(SaveMigrator.ValidateResolvedSnapshot(md));
            Assert.True(JToken.DeepEquals(before, md["ext"]));
        }

        [Theory]
        [InlineData("null")]
        [InlineData("12")]
        [InlineData("'unknown'")]
        public void RewardStash_ScalarProofOrItemIsPreservedForAuthorityValidation(string scalar)
        {
            var md = BuildValidMydata();
            md["ext"] = JObject.Parse("{'rewardInbox':{'v':2,'entries':[{'item':" + scalar +
                "}],'lastCommit':" + scalar + "}}");
            var before = md["ext"].DeepClone();
            SaveMigrator.NormalizeResolvedSnapshot(md);
            Assert.True(JToken.DeepEquals(before, md["ext"]));
        }

        [Theory]
        [InlineData(2)]
        [InlineData(3)]
        public void RewardStash_NonemptyMalformedAndFuturePayloadsRemainIntact(int version)
        {
            var md = BuildValidMydata();
            md["ext"] = JObject.Parse(@"{ 'rewardInbox':{'v':2,'entries':{'unknown':['valuable']},
                'legacy':{'v':9,'batches':{'unknown':'proof'}},'newField':{'payload':19}} }");
            md["ext"]["rewardInbox"]["v"] = version;
            var before = md["ext"].DeepClone();
            SaveMigrator.NormalizeResolvedSnapshot(md);
            Assert.True(JToken.DeepEquals(before, md["ext"]));
        }

        [Fact]
        public void RewardStash_EmptyLegacyMirrorsStayEmptyThroughResolverMerge()
        {
            var md = BuildValidMydata();
            md["shop"]["商城已购买物品"] = new JObject();
            md["ext"] = JObject.Parse(@"{'rewardInbox':{'v':2,'entries':[{'item':{'name':'装备','value':{'level':5,'mods':[]}}}],
                'legacy':{'v':1,'batches':[]}}}");
            var top = new JObject { ["商城已购买物品"] = new JObject() };
            SaveMigrator.MergeTopLevelKeys(md, top);
            SaveMigrator.NormalizeResolvedSnapshot(md);
            Assert.Empty((JArray)md["shop"]["商城已购买物品"]);
            Assert.Single((JArray)md["ext"]["rewardInbox"]["entries"]);
        }

        internal static JObject BuildValidMydata()
        {
            // 对齐 SaveManagerTest.as buildValidMydata()（L450-L472）
            JObject md = new JObject();
            md["version"] = "3.0";
            md["lastSaved"] = "2026-01-01 00:00:00";

            JArray slot0 = new JArray();
            slot0.Add("测试角色"); slot0.Add("男"); slot0.Add(1000); slot0.Add(10);
            slot0.Add(500); slot0.Add(170); slot0.Add(5); slot0.Add("无");
            slot0.Add(10000); slot0.Add(0); slot0.Add(new JArray()); slot0.Add(0);
            slot0.Add(new JArray()); slot0.Add("");
            md["0"] = slot0;

            JArray slot1 = new JArray();
            for (int i = 0; i < 28; i++) slot1.Add(0);
            md["1"] = slot1;

            md["2"] = JValue.CreateNull();
            md["3"] = 0;

            JArray slot4 = new JArray();
            slot4.Add(new JArray()); slot4.Add(0);
            md["4"] = slot4;

            md["5"] = new JArray();
            md["6"] = JValue.CreateNull();

            JArray slot7 = new JArray();
            for (int i = 0; i < 5; i++) slot7.Add(0);
            md["7"] = slot7;

            JObject inv = new JObject();
            inv["背包"] = new JArray();
            inv["装备栏"] = new JObject();
            inv["药剂栏"] = new JArray();
            inv["仓库"] = new JArray();
            inv["战备箱"] = new JArray();
            md["inventory"] = inv;

            JObject col = new JObject();
            col["材料"] = new JObject();
            col["情报"] = new JObject();
            md["collection"] = col;

            md["infrastructure"] = new JObject();

            JObject tasks = new JObject();
            tasks["tasks_to_do"] = new JArray();
            tasks["tasks_finished"] = new JObject();
            tasks["task_chains_progress"] = new JObject();
            md["tasks"] = tasks;

            JObject pets = new JObject();
            JArray petInfo = new JArray();
            for (int i = 0; i < 5; i++) petInfo.Add(new JArray());
            pets["宠物信息"] = petInfo;
            pets["宠物领养限制"] = 5;
            md["pets"] = pets;

            JObject shop = new JObject();
            shop["商城已购买物品"] = new JArray();
            shop["商城购物车"] = new JArray();
            md["shop"] = shop;

            return md;
        }

        private static JObject BuildStageSettlementSnapshot(
            JToken storeVersion, JToken pendingVersion, JToken reportVersion,
            bool populateKnownFields)
        {
            JObject md = BuildValidMydata();
            JObject report = new JObject(
                new JProperty("v", reportVersion),
                new JProperty("kills", SettlementArrayObject(populateKnownFields)),
                new JProperty("itemFlows", SettlementArrayObject(populateKnownFields)));
            JObject pending = new JObject(
                new JProperty("v", pendingVersion),
                new JProperty("manifest", SettlementArrayObject(populateKnownFields)),
                new JProperty("remainingManifest", SettlementArrayObject(populateKnownFields)),
                new JProperty("receipts", SettlementArrayObject(populateKnownFields)),
                new JProperty("report", report));
            JObject store = new JObject(
                new JProperty("v", storeVersion),
                new JProperty("pending", pending));
            md["ext"] = new JObject(new JProperty("stageSettlement", store));
            return md;
        }

        private static JObject SettlementArrayObject(bool populated)
        {
            return populated
                ? new JObject(new JProperty("unexpected", 1))
                : new JObject();
        }

        // ─────────────── IsAbsent ───────────────

        [Fact]
        public void IsAbsent_NullToken_True()
        {
            Assert.True(SaveMigrator.IsAbsent(null));
        }

        [Fact]
        public void IsAbsent_JsonNull_True()
        {
            Assert.True(SaveMigrator.IsAbsent(JValue.CreateNull()));
        }

        [Fact]
        public void IsAbsent_MissingKey_True()
        {
            JObject o = new JObject();
            Assert.True(SaveMigrator.IsAbsent(o["nope"]));
        }

        [Fact]
        public void IsAbsent_Value_False()
        {
            Assert.False(SaveMigrator.IsAbsent(new JValue(0)));
            Assert.False(SaveMigrator.IsAbsent(new JValue("")));
            Assert.False(SaveMigrator.IsAbsent(new JArray()));
            Assert.False(SaveMigrator.IsAbsent(new JObject()));
        }

        // ─────────────── Migrate_2_7_to_3_0 ───────────────

        [Fact]
        public void Migrate_2_7_to_3_0_BasicFields()
        {
            // 对齐 test_migrate_2_7_to_3_0
            JObject mydata = new JObject();
            mydata["version"] = "2.7";
            JObject soData = new JObject();
            soData["test"] = mydata;
            JArray tasksToDo = new JArray();
            tasksToDo.Add(new JObject(
                new JProperty("id", 1),
                new JProperty("requirements", new JObject(
                    new JProperty("stages", new JArray())))));
            tasksToDo.Add(new JObject(
                new JProperty("id", 2),
                new JProperty("requirements", new JObject(
                    new JProperty("stages", new JArray())))));
            soData["tasks_to_do"] = tasksToDo;
            soData["tasks_finished"] = new JObject();
            soData["task_chains_progress"] = new JObject();

            JArray pets = new JArray();
            for (int i = 0; i < 5; i++) pets.Add(new JArray());
            soData["战宠"] = pets;
            soData["宠物领养限制"] = 5;

            JArray purchased = new JArray(); purchased.Add("item1");
            soData["商城已购买物品"] = purchased;
            soData["商城购物车"] = new JArray();

            SaveMigrator.Migrate_2_7_to_3_0(mydata, soData);

            Assert.Equal("3.0", mydata.Value<string>("version"));
            Assert.Equal(2, ((JArray)mydata["tasks"]["tasks_to_do"]).Count);
            Assert.Equal("item1",
                ((JArray)mydata["shop"]["商城已购买物品"])[0].Value<string>());
        }

        [Fact]
        public void Migrate_2_7_to_3_0_PreservesLegacyMainline()
        {
            // 对齐 test_migrate_2_7_to_3_0_preserves_legacy_mainline
            JObject mydata = new JObject();
            mydata["version"] = "2.7";
            mydata["3"] = 17;
            JObject soData = new JObject();
            soData["test"] = mydata;
            soData["tasks_to_do"] = new JArray();
            soData["tasks_finished"] = new JObject();
            soData["task_chains_progress"] = new JObject();
            JArray pets = new JArray();
            for (int i = 0; i < 5; i++) pets.Add(new JArray());
            soData["战宠"] = pets;
            soData["宠物领养限制"] = 5;
            soData["商城已购买物品"] = new JArray();
            soData["商城购物车"] = new JArray();

            SaveMigrator.Migrate_2_7_to_3_0(mydata, soData);

            Assert.Equal(17,
                mydata["tasks"]["task_chains_progress"]["主线"].Value<int>());
        }

        [Fact]
        public void Migrate_2_7_to_3_0_NullLegacyMainline_DefaultsToZero()
        {
            JObject mydata = BuildValidMydata();
            mydata["version"] = "2.7";
            mydata["3"] = JValue.CreateNull();
            mydata.Remove("tasks");
            mydata.Remove("pets");
            mydata.Remove("shop");

            JObject soData = new JObject();
            soData["test"] = mydata;
            soData["tasks_to_do"] = new JArray();
            soData["tasks_finished"] = new JObject();
            soData["task_chains_progress"] = new JObject();
            JArray pets = new JArray();
            for (int i = 0; i < 5; i++) pets.Add(new JArray());
            soData["战宠"] = pets;
            soData["宠物领养限制"] = 5;
            soData["商城已购买物品"] = new JArray();
            soData["商城购物车"] = new JArray();

            SaveMigrator.Migrate_2_7_to_3_0(mydata, soData);

            Assert.Equal(0, mydata["3"].Value<int>());
            Assert.Equal(0, mydata["tasks"]["task_chains_progress"]["主线"].Value<int>());
            Assert.True(SaveMigrator.ValidateResolvedSnapshot(mydata));
        }

        [Fact]
        public void Migrate_2_7_to_3_0_TasksFinishedIsObject()
        {
            // 对齐 test_tasks_finished_is_object
            JObject mydata = new JObject();
            mydata["version"] = "2.7";
            JObject soData = new JObject();
            soData["test"] = mydata;

            SaveMigrator.Migrate_2_7_to_3_0(mydata, soData);

            JToken tf = mydata["tasks"]["tasks_finished"];
            Assert.IsType<JObject>(tf);
            ((JObject)tf)["123"] = 1;
            Assert.Equal(1, tf["123"].Value<int>());
        }

        // ─────────────── MergeTopLevelKeys ───────────────

        [Fact]
        public void MergeTopLevelKeys_EmptyTopLevel_KeepsNestedTasks()
        {
            // 对齐 test_loadAll_sol_empty_top_level_keeps_nested_tasks
            JObject mydata = BuildValidMydata();
            mydata["3"] = 12;
            JObject nestedTasks = (JObject)mydata["tasks"];
            JArray nestedTodo = new JArray();
            nestedTodo.Add(new JObject(new JProperty("id", "nested_task")));
            nestedTasks["tasks_to_do"] = nestedTodo;
            JObject nestedFinished = new JObject();
            nestedFinished["500"] = 1;
            nestedTasks["tasks_finished"] = nestedFinished;
            JObject nestedProgress = new JObject();
            nestedProgress["主线"] = 12;
            nestedProgress["挑战"] = 3;
            nestedTasks["task_chains_progress"] = nestedProgress;

            JObject soData = new JObject();
            soData["test"] = mydata;
            soData["tasks_to_do"] = new JArray();
            soData["tasks_finished"] = new JObject();
            soData["task_chains_progress"] = new JObject();

            SaveMigrator.MergeTopLevelKeys(mydata, soData);

            Assert.Equal("nested_task",
                mydata["tasks"]["tasks_to_do"][0]["id"].Value<string>());
            Assert.Equal(1,
                mydata["tasks"]["tasks_finished"]["500"].Value<int>());
            Assert.Equal(12,
                mydata["tasks"]["task_chains_progress"]["主线"].Value<int>());
            Assert.Equal(3,
                mydata["tasks"]["task_chains_progress"]["挑战"].Value<int>());
        }

        [Fact]
        public void MergeTopLevelKeys_RepairsMainlineFromSlot3()
        {
            // 对齐 test_loadAll_sol_repairs_mainline_from_slot3
            JObject mydata = BuildValidMydata();
            mydata["3"] = 9;
            ((JObject)mydata["tasks"])["task_chains_progress"] = new JObject();

            JObject soData = new JObject();
            soData["test"] = mydata;
            soData["tasks_to_do"] = new JArray();
            soData["tasks_finished"] = new JObject();
            soData["task_chains_progress"] = new JObject();

            SaveMigrator.MergeTopLevelKeys(mydata, soData);

            Assert.Equal(9,
                mydata["tasks"]["task_chains_progress"]["主线"].Value<int>());
        }

        [Fact]
        public void NormalizeResolvedSnapshot_RepairsFlattenedTaskPetShopShapes()
        {
            JObject md = BuildValidMydata();
            JObject tasks = (JObject)md["tasks"];
            tasks["tasks_to_do"] = new JObject(
                new JProperty("id", 2),
                new JProperty("requirements", new JObject(
                    new JProperty("stages", new JObject()))));
            tasks["tasks_finished"] = new JArray(1, 1);
            tasks["task_chains_progress"] = new JObject(
                new JProperty("0", 1),
                new JProperty("主线", 2),
                new JProperty("stages", new JObject()));

            JObject pets = (JObject)md["pets"];
            pets["宠物信息"] = new JArray(
                new JArray(49, 33, 176, 5000, 0, new JObject()),
                new JObject(),
                new JObject(),
                new JObject(),
                new JObject());

            JObject shop = (JObject)md["shop"];
            shop["商城已购买物品"] = new JObject();
            shop["商城购物车"] = new JObject();

            SaveMigrator.NormalizeResolvedSnapshot(md);

            JArray tasksToDo = (JArray)md["tasks"]["tasks_to_do"];
            Assert.Single(tasksToDo);
            Assert.Equal(2, tasksToDo[0]["id"].Value<int>());
            Assert.IsType<JArray>(tasksToDo[0]["requirements"]["stages"]);
            Assert.Empty((JArray)tasksToDo[0]["requirements"]["stages"]);
            Assert.Equal(1, md["tasks"]["tasks_finished"]["0"].Value<int>());
            Assert.Equal(2, md["tasks"]["task_chains_progress"]["主线"].Value<int>());
            Assert.Null(md["tasks"]["task_chains_progress"]["stages"]);

            JArray petInfo = (JArray)md["pets"]["宠物信息"];
            Assert.Equal(5, petInfo.Count);
            for (int i = 0; i < petInfo.Count; i++)
            {
                Assert.IsType<JArray>(petInfo[i]);
            }

            Assert.IsType<JArray>(md["shop"]["商城已购买物品"]);
            Assert.IsType<JArray>(md["shop"]["商城购物车"]);
            Assert.True(SaveMigrator.ValidateResolvedSnapshot(md));
        }

        [Fact]
        public void NormalizeResolvedSnapshot_DropsTaskObjectWithoutId()
        {
            JObject md = BuildValidMydata();
            ((JObject)md["tasks"])["tasks_to_do"] = new JObject(
                new JProperty("stages", new JObject()));

            SaveMigrator.NormalizeResolvedSnapshot(md);

            Assert.Empty((JArray)md["tasks"]["tasks_to_do"]);
            Assert.True(SaveMigrator.ValidateResolvedSnapshot(md));
        }

        [Fact]
        public void NormalizeResolvedSnapshot_RepairsV1StageSettlementEmptyArrays()
        {
            JObject md = BuildStageSettlementSnapshot(1, 1, 1, false);

            SaveMigrator.NormalizeResolvedSnapshot(md);

            JObject pending = (JObject)md["ext"]["stageSettlement"]["pending"];
            Assert.IsType<JArray>(pending["manifest"]);
            Assert.IsType<JArray>(pending["remainingManifest"]);
            Assert.IsType<JArray>(pending["receipts"]);
            Assert.IsType<JArray>(pending["report"]["kills"]);
            Assert.IsType<JArray>(pending["report"]["itemFlows"]);
        }

        [Fact]
        public void NormalizeResolvedSnapshot_PreservesNonEmptyStageSettlementObjects()
        {
            JObject md = BuildStageSettlementSnapshot(1, 1, 1, true);

            SaveMigrator.NormalizeResolvedSnapshot(md);

            JObject pending = (JObject)md["ext"]["stageSettlement"]["pending"];
            Assert.IsType<JObject>(pending["manifest"]);
            Assert.IsType<JObject>(pending["remainingManifest"]);
            Assert.IsType<JObject>(pending["receipts"]);
            Assert.IsType<JObject>(pending["report"]["kills"]);
            Assert.IsType<JObject>(pending["report"]["itemFlows"]);
        }

        [Fact]
        public void NormalizeResolvedSnapshot_PreservesUnknownStageSettlementVersions()
        {
            JObject futureStore = BuildStageSettlementSnapshot(2, 1, 1, false);
            SaveMigrator.NormalizeResolvedSnapshot(futureStore);
            JObject storePending = (JObject)futureStore["ext"]["stageSettlement"]["pending"];
            Assert.IsType<JObject>(storePending["manifest"]);
            Assert.IsType<JObject>(storePending["report"]["kills"]);

            JObject futurePending = BuildStageSettlementSnapshot(1, 2, 1, false);
            SaveMigrator.NormalizeResolvedSnapshot(futurePending);
            JObject pending = (JObject)futurePending["ext"]["stageSettlement"]["pending"];
            Assert.IsType<JObject>(pending["manifest"]);
            Assert.IsType<JObject>(pending["report"]["kills"]);

            JObject futureReport = BuildStageSettlementSnapshot(1, 1, 3, false);
            SaveMigrator.NormalizeResolvedSnapshot(futureReport);
            JObject reportPending = (JObject)futureReport["ext"]["stageSettlement"]["pending"];
            Assert.IsType<JArray>(reportPending["manifest"]);
            Assert.IsType<JObject>(reportPending["report"]["kills"]);

            JObject malformedStore = BuildStageSettlementSnapshot(true, 1, 1, false);
            SaveMigrator.NormalizeResolvedSnapshot(malformedStore);
            Assert.IsType<JObject>(malformedStore["ext"]["stageSettlement"]["pending"]["manifest"]);
        }

        [Fact]
        public void MergeTopLevelKeys_EmptyTopLevel_KeepsNestedPets()
        {
            // 对齐 test_loadAll_sol_empty_top_level_keeps_nested_pets
            JObject mydata = BuildValidMydata();
            JArray petInfo = new JArray();
            JArray slot0 = new JArray(); slot0.Add("petA");
            petInfo.Add(slot0);
            for (int i = 0; i < 4; i++) petInfo.Add(new JArray());
            ((JObject)mydata["pets"])["宠物信息"] = petInfo;
            ((JObject)mydata["pets"])["宠物领养限制"] = 9;

            JObject soData = new JObject();
            soData["test"] = mydata;
            JArray emptyPets = new JArray();
            for (int i = 0; i < 5; i++) emptyPets.Add(new JArray());
            soData["战宠"] = emptyPets;
            soData["宠物领养限制"] = 5;

            SaveMigrator.MergeTopLevelKeys(mydata, soData);

            Assert.Equal("petA",
                mydata["pets"]["宠物信息"][0][0].Value<string>());
            Assert.Equal(9,
                mydata["pets"]["宠物领养限制"].Value<int>());
        }

        [Fact]
        public void MergeTopLevelKeys_EmptyTopLevel_KeepsNestedShop()
        {
            // 对齐 test_loadAll_sol_empty_top_level_keeps_nested_shop
            JObject mydata = BuildValidMydata();
            JArray purchased = new JArray(); purchased.Add("nested_item");
            ((JObject)mydata["shop"])["商城已购买物品"] = purchased;
            JArray cart = new JArray(); cart.Add("nested_cart");
            ((JObject)mydata["shop"])["商城购物车"] = cart;

            JObject soData = new JObject();
            soData["test"] = mydata;
            soData["商城已购买物品"] = new JArray();
            soData["商城购物车"] = new JArray();

            SaveMigrator.MergeTopLevelKeys(mydata, soData);

            Assert.Equal("nested_item",
                mydata["shop"]["商城已购买物品"][0].Value<string>());
            Assert.Equal("nested_cart",
                mydata["shop"]["商城购物车"][0].Value<string>());
        }

        [Fact]
        public void MergeTopLevelKeys_NonEmptyTopLevel_OverridesShop()
        {
            // 对齐 test_syncTopLevel_overwrite 语义（逆向：顶层有数据 → nested 被覆盖）
            JObject mydata = BuildValidMydata();
            JArray oldCart = new JArray(); oldCart.Add("old_cart");
            ((JObject)mydata["shop"])["商城购物车"] = oldCart;

            JObject soData = new JObject();
            soData["test"] = mydata;
            JArray newCart = new JArray(); newCart.Add("new_cart");
            soData["商城购物车"] = newCart;
            soData["商城已购买物品"] = new JArray();

            SaveMigrator.MergeTopLevelKeys(mydata, soData);

            Assert.Equal("new_cart",
                mydata["shop"]["商城购物车"][0].Value<string>());
        }

        [Fact]
        public void MergeTopLevelKeys_NestedPetsEmpty_UsesTopLevel()
        {
            // 顶层 pets 有数据，nested 为空 → 取顶层
            JObject mydata = BuildValidMydata();
            // nested pets.宠物信息 默认是 5 个空 array → HasPetEntries(nested) = false

            JObject soData = new JObject();
            soData["test"] = mydata;
            JArray pets = new JArray();
            JArray slot0 = new JArray(); slot0.Add("top_pet");
            pets.Add(slot0);
            for (int i = 0; i < 4; i++) pets.Add(new JArray());
            soData["战宠"] = pets;
            soData["宠物领养限制"] = 7;

            SaveMigrator.MergeTopLevelKeys(mydata, soData);

            Assert.Equal("top_pet",
                mydata["pets"]["宠物信息"][0][0].Value<string>());
            Assert.Equal(7,
                mydata["pets"]["宠物领养限制"].Value<int>());
        }

        // ─────────────── ValidateResolvedSnapshot ───────────────

        [Fact]
        public void Validate_BaselineValidSnapshot_True()
        {
            Assert.True(SaveMigrator.ValidateResolvedSnapshot(BuildValidMydata()));
        }

        [Fact]
        public void Validate_NullInput_False()
        {
            Assert.False(SaveMigrator.ValidateResolvedSnapshot(null));
        }

        [Theory]
        [InlineData("version")]          // version field missing / not "3.0"
        [InlineData("lastSaved")]         // 必须存在
        public void Validate_MissingTopLevelScalar_False(string key)
        {
            JObject md = BuildValidMydata();
            md.Remove(key);
            Assert.False(SaveMigrator.ValidateResolvedSnapshot(md));
        }

        [Fact]
        public void Validate_WrongVersion_False()
        {
            JObject md = BuildValidMydata();
            md["version"] = "2.7";
            Assert.False(SaveMigrator.ValidateResolvedSnapshot(md));
        }

        [Theory]
        [InlineData("0", 13)]   // mydata[0].Count < 14 → 拒绝（边界：13 不够）
        [InlineData("1", 27)]   // mydata[1].Count < 28
        [InlineData("4", 1)]    // mydata[4].Count < 2
        [InlineData("7", 4)]    // mydata[7].Count < 5
        public void Validate_ShortSlotArray_False(string key, int length)
        {
            JObject md = BuildValidMydata();
            JArray shorter = new JArray();
            for (int i = 0; i < length; i++) shorter.Add(0);
            md[key] = shorter;
            Assert.False(SaveMigrator.ValidateResolvedSnapshot(md));
        }

        [Fact]
        public void Validate_MissingRoleName_False()
        {
            JObject md = BuildValidMydata();
            ((JArray)md["0"])[0] = JValue.CreateNull();
            Assert.False(SaveMigrator.ValidateResolvedSnapshot(md));
        }

        [Fact]
        public void Validate_MissingLevel_False()
        {
            JObject md = BuildValidMydata();
            ((JArray)md["0"])[3] = JValue.CreateNull();
            Assert.False(SaveMigrator.ValidateResolvedSnapshot(md));
        }

        [Theory]
        [InlineData(3)]
        [InlineData(4)]
        [InlineData(6)]
        [InlineData(8)]
        [InlineData(2)]
        [InlineData(9)]
        public void Validate_GrowthRejectsInvalidNumbersWithoutRepair(int index)
        {
            var md = BuildValidMydata();
            foreach (JToken value in new JToken[] {
                JValue.CreateUndefined(), JValue.CreateNull(), double.NaN, double.PositiveInfinity,
                double.NegativeInfinity, -1, 1.5, true, new JObject(), new JArray(), "", "  ",
                "\t\r\n", "　", "broken", "1,000", "40x", "2\0", "1e500"
            })
            {
                md["0"][index] = value;
                Assert.False(SaveMigrator.ValidateResolvedSnapshot(md), $"[{index}]: {value.Type} {value}");
                Assert.Same(value, md["0"][index]);
            }
        }

        [Theory]
        [InlineData(3, 0)]
        [InlineData(3, 9007199254740992L)]
        [InlineData(4, 9007199254740992L)]
        [InlineData(6, 9007199254740992L)]
        [InlineData(6, "9007199254740992")]
        [InlineData(2, 9007199254740992L)]
        [InlineData(9, "9007199254740992")]
        public void Validate_GrowthRangeViolation_False(int index, object value)
        {
            var md = BuildValidMydata();
            md["0"][index] = new JValue(value);
            Assert.False(SaveMigrator.ValidateResolvedSnapshot(md));
        }

        [Theory]
        [InlineData(35, 0, 5000000, 1)]
        [InlineData(40.0, 40000000.0, 123.0, 40000.0)]
        [InlineData("40", " 40000000 ", "5000", "123456")]
        [InlineData("40", "4e7", "0", "0")]
        [InlineData(1, 9007199254740991L, 9007199254740991L, 9007199254740992L)]
        [InlineData(9007199254740991L, 0, 0, 9007199254740991d * 1000)]
        public void Validate_IndependentGrowthValuesSurviveMigration(object level, object xp, object sp, object worth)
        {
            var md = BuildValidMydata();
            md["version"] = "2.7";
            var character = (JArray)md["0"];
            character[3] = new JValue(level);
            character[4] = new JValue(xp);
            character[6] = new JValue(sp);
            character[8] = new JValue(worth);
            var before = character.DeepClone();
            SaveMigrator.Migrate_2_7_to_3_0(md, new JObject());
            Assert.True(SaveMigrator.ValidateResolvedSnapshot(md));
            Assert.True(JToken.DeepEquals(before, md["0"]));
        }

        [Fact]
        public void Validate_MalformedScalarsFailWithoutThrowing()
        {
            var md = BuildValidMydata();
            md["ext"] = JObject.Parse(@"{ 'rewardInbox': { 'v': 9223372036854775808123, 'entries': {} } }");
            SaveMigrator.NormalizeResolvedSnapshot(md);
            Assert.IsType<JObject>(md["ext"]["rewardInbox"]["entries"]);
            md["version"] = new JObject();
            Assert.False(SaveMigrator.ValidateResolvedSnapshot(md));
            md["version"] = "3.0";
            md["0"][0] = new JArray();
            Assert.False(SaveMigrator.ValidateResolvedSnapshot(md));
            md["0"][0] = "测试角色";
            md["lastSaved"] = new JObject();
            Assert.False(SaveMigrator.ValidateResolvedSnapshot(md));
        }

        [Theory]
        [InlineData("0")]
        [InlineData("1")]
        [InlineData("4")]
        [InlineData("7")]
        public void Validate_SlotArrayReplacedByObject_False(string key)
        {
            JObject md = BuildValidMydata();
            md[key] = new JObject();
            Assert.False(SaveMigrator.ValidateResolvedSnapshot(md));
        }

        [Fact]
        public void Validate_MissingSlot3_False()
        {
            // mydata[3] 只检 IsAbsent（非数组）
            JObject md = BuildValidMydata();
            md.Remove("3");
            Assert.False(SaveMigrator.ValidateResolvedSnapshot(md));
        }

        [Fact]
        public void Validate_Slot5NotArray_False()
        {
            JObject md = BuildValidMydata();
            md["5"] = new JObject();  // 不是 JArray
            Assert.False(SaveMigrator.ValidateResolvedSnapshot(md));
        }

        [Theory]
        [InlineData("inventory", "背包")]
        [InlineData("inventory", "装备栏")]
        [InlineData("inventory", "药剂栏")]
        [InlineData("inventory", "仓库")]
        [InlineData("inventory", "战备箱")]
        [InlineData("collection", "材料")]
        [InlineData("collection", "情报")]
        [InlineData("pets", "宠物领养限制")]
        [InlineData(null, "infrastructure")]
        [InlineData(null, "3")]
        public void Validate_BooleanCannotReplaceSavedCollectionOrCount(string section, string key)
        {
            var data = BuildValidMydata();
            var parent = section == null ? data : (JObject)data[section];
            parent[key] = true;
            Assert.False(SaveMigrator.ValidateResolvedSnapshot(data));
        }

        [Theory]
        [InlineData("背包")]
        [InlineData("装备栏")]
        [InlineData("药剂栏")]
        [InlineData("仓库")]
        [InlineData("战备箱")]
        public void Validate_MissingInventoryField_False(string field)
        {
            JObject md = BuildValidMydata();
            ((JObject)md["inventory"]).Remove(field);
            Assert.False(SaveMigrator.ValidateResolvedSnapshot(md));
        }

        [Fact]
        public void Validate_MissingInventoryObject_False()
        {
            JObject md = BuildValidMydata();
            md.Remove("inventory");
            Assert.False(SaveMigrator.ValidateResolvedSnapshot(md));
        }

        [Theory]
        [InlineData("材料")]
        [InlineData("情报")]
        public void Validate_MissingCollectionField_False(string field)
        {
            JObject md = BuildValidMydata();
            ((JObject)md["collection"]).Remove(field);
            Assert.False(SaveMigrator.ValidateResolvedSnapshot(md));
        }

        [Fact]
        public void Validate_MissingCollectionObject_False()
        {
            JObject md = BuildValidMydata();
            md.Remove("collection");
            Assert.False(SaveMigrator.ValidateResolvedSnapshot(md));
        }

        [Fact]
        public void Validate_MissingInfrastructure_False()
        {
            JObject md = BuildValidMydata();
            md.Remove("infrastructure");
            Assert.False(SaveMigrator.ValidateResolvedSnapshot(md));
        }

        [Theory]
        [InlineData("tasks_to_do")]
        [InlineData("tasks_finished")]
        [InlineData("task_chains_progress")]
        public void Validate_MissingTasksField_False(string field)
        {
            JObject md = BuildValidMydata();
            ((JObject)md["tasks"]).Remove(field);
            Assert.False(SaveMigrator.ValidateResolvedSnapshot(md));
        }

        [Fact]
        public void Validate_MissingTasksObject_False()
        {
            JObject md = BuildValidMydata();
            md.Remove("tasks");
            Assert.False(SaveMigrator.ValidateResolvedSnapshot(md));
        }

        [Fact]
        public void Validate_TasksWrongTypes_False()
        {
            JObject md = BuildValidMydata();
            JObject tasks = (JObject)md["tasks"];
            tasks["tasks_to_do"] = new JObject(new JProperty("id", 2));
            Assert.False(SaveMigrator.ValidateResolvedSnapshot(md));

            md = BuildValidMydata();
            tasks = (JObject)md["tasks"];
            tasks["tasks_finished"] = new JArray(1, 1);
            Assert.False(SaveMigrator.ValidateResolvedSnapshot(md));

            md = BuildValidMydata();
            tasks = (JObject)md["tasks"];
            tasks["task_chains_progress"] = new JArray(1, 2);
            Assert.False(SaveMigrator.ValidateResolvedSnapshot(md));
        }

        [Theory]
        [InlineData("宠物信息")]
        [InlineData("宠物领养限制")]
        public void Validate_MissingPetsField_False(string field)
        {
            JObject md = BuildValidMydata();
            ((JObject)md["pets"]).Remove(field);
            Assert.False(SaveMigrator.ValidateResolvedSnapshot(md));
        }

        [Fact]
        public void Validate_MissingPetsObject_False()
        {
            JObject md = BuildValidMydata();
            md.Remove("pets");
            Assert.False(SaveMigrator.ValidateResolvedSnapshot(md));
        }

        [Fact]
        public void Validate_PetsInfoObject_False()
        {
            JObject md = BuildValidMydata();
            ((JObject)md["pets"])["宠物信息"] = new JObject();
            Assert.False(SaveMigrator.ValidateResolvedSnapshot(md));
        }

        [Theory]
        [InlineData("商城已购买物品")]
        [InlineData("商城购物车")]
        public void Validate_MissingShopField_False(string field)
        {
            JObject md = BuildValidMydata();
            ((JObject)md["shop"]).Remove(field);
            Assert.False(SaveMigrator.ValidateResolvedSnapshot(md));
        }

        [Fact]
        public void Validate_MissingShopObject_False()
        {
            JObject md = BuildValidMydata();
            md.Remove("shop");
            Assert.False(SaveMigrator.ValidateResolvedSnapshot(md));
        }

        [Theory]
        [InlineData("商城已购买物品")]
        [InlineData("商城购物车")]
        public void Validate_ShopListObject_False(string field)
        {
            JObject md = BuildValidMydata();
            ((JObject)md["shop"])[field] = new JObject();
            Assert.False(SaveMigrator.ValidateResolvedSnapshot(md));
        }

        // ─────────── ValidateDualWriteConsistency ───────────

        /// <summary>构造 dual-write 一致的 soData:顶层键 deep-equal test.{tasks,pets,shop} 内嵌副本。</summary>
        private static JObject BuildConsistentSoData()
        {
            JArray tasksToDo = new JArray();
            JObject t0 = new JObject();
            t0["id"] = 1;
            tasksToDo.Add(t0);

            JObject tasksFinished = new JObject();
            tasksFinished["0"] = 1;

            JObject chains = new JObject();
            chains["主线"] = 3;

            JArray petInfo = new JArray();
            petInfo.Add(new JArray());

            JArray shopBought = new JArray();
            shopBought.Add("x");
            JArray shopCart = new JArray();

            JObject tasks = new JObject();
            tasks["tasks_to_do"] = tasksToDo.DeepClone();
            tasks["tasks_finished"] = tasksFinished.DeepClone();
            tasks["task_chains_progress"] = chains.DeepClone();

            JObject petsBundle = new JObject();
            petsBundle["宠物信息"] = petInfo.DeepClone();

            JObject shopBundle = new JObject();
            shopBundle["商城已购买物品"] = shopBought.DeepClone();
            shopBundle["商城购物车"] = shopCart.DeepClone();

            JObject test = new JObject();
            test["tasks"] = tasks;
            test["pets"] = petsBundle;
            test["shop"] = shopBundle;

            JObject soData = new JObject();
            soData["test"] = test;
            soData["tasks_to_do"] = tasksToDo.DeepClone();
            soData["tasks_finished"] = tasksFinished.DeepClone();
            soData["task_chains_progress"] = chains.DeepClone();
            soData["战宠"] = petInfo.DeepClone();
            soData["商城已购买物品"] = shopBought.DeepClone();
            soData["商城购物车"] = shopCart.DeepClone();
            return soData;
        }

        [Fact]
        public void DualWrite_ConsistentSnapshot_True()
        {
            List<string> mismatches;
            bool ok = SaveMigrator.ValidateDualWriteConsistency(BuildConsistentSoData(), out mismatches);
            Assert.True(ok);
            Assert.Empty(mismatches);
        }

        [Fact]
        public void DualWrite_ShiftedTopLevelKey_False()
        {
            // 复现 sol_parser 引用错位:顶层 tasks_to_do 解析成「单个任务对象」,
            // 而嵌套副本 test.tasks.tasks_to_do 仍是任务数组。
            JObject soData = BuildConsistentSoData();
            JObject shifted = new JObject();
            shifted["id"] = 1;
            soData["tasks_to_do"] = shifted;

            List<string> mismatches;
            bool ok = SaveMigrator.ValidateDualWriteConsistency(soData, out mismatches);
            Assert.False(ok);
            Assert.NotEmpty(mismatches);
        }

        [Fact]
        public void DualWrite_NoTestKey_True()
        {
            // 无 test 键 → 非 v3.0 形态,无可比对 → 通过(不误报)。
            JObject soData = new JObject();
            soData["tasks_to_do"] = new JArray();
            List<string> mismatches;
            bool ok = SaveMigrator.ValidateDualWriteConsistency(soData, out mismatches);
            Assert.True(ok);
        }
    }
}
