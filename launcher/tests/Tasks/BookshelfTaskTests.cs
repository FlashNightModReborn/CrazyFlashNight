using System.Linq;
using System;
using System.Collections.Generic;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using CF7Launcher.Bus;
using CF7Launcher.Tasks;
using CF7Launcher.Save;
using CF7Launcher.Tests.Save;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Xunit;

namespace Launcher.Tests.Tasks
{
    public sealed class BookshelfTaskTests
    {
        [Fact]
        public void SnapshotAttachesReadOnlySlotProfilesWithoutBloatingFlashPayload()
        {
            using var fixture = new SlotProfileFixture();
            const string slot = "slot_a";
            fixture.SetDisplayName(slot, "夜巡档");
            fixture.Task.SetLastPlayedLookup(key => key == slot ? SlotProfileFixture.LastPlayed : null);
            var snapshot = TestSaveData.BuildSnapshot("巡逻员", 17);
            snapshot["0"][11] = 2;
            snapshot["1"][0] = "男变装-基本脸型";
            snapshot["1"][1] = "发型-男式-Andy发型";
            snapshot["3"] = 54;
            snapshot["tasks"]["tasks_finished"] = new JObject { ["1"] = 1 };
            Assert.True(SaveMigrator.ValidateResolvedSnapshot(snapshot));

            var expectedEquipment = new JObject();
            var equipped = (JObject)snapshot["inventory"]["装备栏"];
            foreach (var (field, key, item) in new[]
            {
                ("head", "头部装备", "钢盔"), ("body", "上装装备", "胸甲"), ("hand", "手部装备", "手甲"),
                ("leg", "下装装备", "工装裤"), ("foot", "脚部装备", "皮鞋"), ("neck", "颈部装备", "围巾"),
                ("primary", "长枪", "配枪"), ("secondary1", "手枪", "主手"), ("secondary2", "手枪2", "副手"),
                ("melee", "刀", "短刀"), ("grenade", "手雷", "烟雾弹")
            })
            {
                equipped[key] = new JObject { ["name"] = item, ["value"] = new JObject { ["level"] = 4 } };
                expectedEquipment[field] = item;
            }
            equipped["其他"] = new JObject { ["name"] = "不在画像内" };
            string data = snapshot.ToString(Formatting.None);
            string slotPath = fixture.WriteSlot(slot, data);
            var file = new FileInfo(slotPath);
            string originalBytes = File.ReadAllText(slotPath);
            string lastModified = file.LastWriteTimeUtc.ToString("o");

            var response = fixture.RequestSnapshot();
            var sent = Assert.Single(fixture.Sent);
            var slots = Assert.IsType<JArray>(sent["slots"]);
            var row = Assert.IsType<JObject>(Assert.Single(slots));
            Assert.Equal(2, row.Count);
            Assert.Equal(slot, row.Value<string>("slot"));
            Assert.Equal("夜巡档", row.Value<string>("name"));
            Assert.Null(sent["slotProfiles"]);

            fixture.Task.HandleFlashResponse(response, reply => Assert.Null(reply));
            var reply = Assert.Single(fixture.Posted);
            Assert.True(reply.Value<bool>("success"));
            Assert.True(JToken.DeepEquals(slots, reply["slots"]));
            var profiles = Assert.IsType<JObject>(reply["slotProfiles"]);
            Assert.Single(profiles.Properties());
            var profile = Assert.IsType<JObject>(profiles[slot]);
            Assert.Equal(13, profile.Count);
            Assert.Equal(slot, profile.Value<string>("slot"));
            Assert.Equal("巡逻员", profile.Value<string>("characterName"));
            Assert.Equal("夜巡档", profile.Value<string>("displayName"));
            Assert.Equal("巡逻员 Lv.17", profile.Value<string>("mainProgress"));
            Assert.Equal(54, profile.Value<int>("storyProgress"));
            Assert.Equal("挑战模式（自限）", profile.Value<string>("difficulty"));
            Assert.Equal("男", profile.Value<string>("gender"));
            Assert.False(profile.Value<bool>("corrupt"));
            Assert.True(profile.Value<bool>("hasJson"));
            Assert.Equal(file.Length, profile.Value<long>("size"));
            Assert.Equal(lastModified, profile.Value<string>("lastModified"));
            Assert.Equal(SlotProfileFixture.LastPlayed, profile.Value<string>("lastPlayed"));
            var appearance = Assert.IsType<JObject>(profile["appearance"]);
            Assert.Equal("男变装-基本脸型", appearance.Value<string>("face"));
            Assert.Equal("发型-男式-Andy发型", appearance.Value<string>("hair"));
            Assert.True(JToken.DeepEquals(expectedEquipment, appearance["equipment"]));
            Assert.Equal("胸甲", appearance.Value<string>("upper"));
            Assert.Equal("工装裤", appearance.Value<string>("lower"));
            Assert.Equal("皮鞋", appearance.Value<string>("footwear"));
            Assert.Equal(originalBytes, File.ReadAllText(slotPath));
            Assert.Equal(lastModified, File.GetLastWriteTimeUtc(slotPath).ToString("o"));
        }

        [Fact]
        public void SlotProfilesHandleCorruptAndMissingFiles()
        {
            using var fixture = new SlotProfileFixture();
            var snapshot = TestSaveData.BuildSnapshot("正常角色", 9);
            fixture.WriteSlot("valid", snapshot.ToString(Formatting.None));
            string lockedPath = fixture.WriteSlot("locked", snapshot.ToString(Formatting.None));
            fixture.WriteSlot("broken_json", "{ invalid");
            snapshot.Remove("shop");
            fixture.WriteSlot("invalid_snapshot", snapshot.ToString(Formatting.None));
            fixture.SetDisplayName("catalog_only", "旧档案");
            fixture.Task.SetLastPlayedLookup(slot => slot == "catalog_only" ? SlotProfileFixture.LastPlayed : null);
            using var fileLock = File.Open(lockedPath, FileMode.Open, FileAccess.Read, FileShare.None);

            var response = fixture.RequestSnapshot();
            fixture.Task.HandleFlashResponse(response, null);
            var reply = Assert.Single(fixture.Posted);
            Assert.True(reply.Value<bool>("success"));
            var profiles = Assert.IsType<JObject>(reply["slotProfiles"]);
            Assert.Equal(5, profiles.Count);
            foreach (string slot in new[] { "broken_json", "invalid_snapshot", "locked" })
            {
                var damaged = Assert.IsType<JObject>(profiles[slot]);
                Assert.True(damaged.Value<bool>("corrupt"));
                Assert.True(damaged.Value<bool>("hasJson"));
                Assert.Equal(JTokenType.Null, damaged["appearance"].Type);
            }

            var missing = Assert.IsType<JObject>(profiles["catalog_only"]);
            Assert.False(missing.Value<bool>("corrupt"));
            Assert.False(missing.Value<bool>("hasJson"));
            Assert.Equal("catalog_only", missing.Value<string>("slot"));
            Assert.Equal("旧档案", missing.Value<string>("displayName"));
            Assert.Equal(SlotProfileFixture.LastPlayed, missing.Value<string>("lastPlayed"));
            Assert.Equal(0L, missing.Value<long>("size"));
            foreach (string field in new[] { "characterName", "mainProgress", "storyProgress", "difficulty", "gender", "appearance", "lastModified" })
                Assert.Equal(JTokenType.Null, missing[field].Type);
            Assert.False(File.Exists(Path.Combine(fixture.Archive.SavesDir, "catalog_only.json")));

            var valid = Assert.IsType<JObject>(profiles["valid"]);
            Assert.False(valid.Value<bool>("corrupt"));
            Assert.True(valid.Value<bool>("hasJson"));
            Assert.Equal("正常角色 Lv.9", valid.Value<string>("mainProgress"));
            Assert.IsType<JObject>(valid["appearance"]);
        }

        [Fact]
        public void ProfilesRecheckTheCurrentHeadOnceAndOmitARoleDeletedAfterListing()
        {
            using var fixture = new SlotProfileFixture();
            var data = TestSaveData.BuildSnapshot("测试角色", 5).ToString(Formatting.None);
            fixture.WriteSlot("visible", data);
            fixture.WriteSlot("removed", data);
            var response = fixture.RequestSnapshot();
            fixture.Archive.DeleteJsonSlot(fixture.Archive.PreviewJsonSlot("removed").Current);
            var checks = new List<string>();
            fixture.RecordProfileReads(checks);
            fixture.Task.HandleFlashResponse(response, null);
            var profiles = Assert.IsType<JObject>(Assert.Single(fixture.Posted)["slotProfiles"]);
            Assert.Equal("visible", Assert.Single(profiles.Properties()).Name);
            Assert.Equal(new[] { "removed", "visible" }, checks.OrderBy(s => s));
        }

        [Fact]
        public void MigratedProjectionCacheInvalidatesImmediatelyWhenHeadChanges()
        {
            using var fixture = new SlotProfileFixture();
            const string slot = "slot_cache";
            fixture.WriteSlot(slot, TestSaveData.BuildSnapshot("原角色", 5).ToString(Formatting.None));

            var firstResp = fixture.RequestSnapshot();
            fixture.Task.HandleFlashResponse(firstResp, null);
            var firstProfiles = Assert.IsType<JObject>(fixture.Posted.Last()["slotProfiles"]);
            Assert.Equal("原角色 Lv.5", firstProfiles[slot].Value<string>("mainProgress"));

            // Update slot to a new Rev / Digest and verify cache misses immediately.
            var head = fixture.Archive.PreviewJsonSlot(slot).Current;
            var updated = TestSaveData.BuildSnapshot("进阶角色", 42).ToString(Formatting.None);
            fixture.UpdateSlot(slot, head.SaveId, head.Rev, updated);

            var secondReq = Request("snapshot", "call.2", "bookshelf.test.2");
            fixture.Task.HandleWebRequest("snapshot", secondReq);
            var secondResp = SlotProfileFixture.SnapshotResponse(fixture.Sent.Last());
            fixture.Task.HandleFlashResponse(secondResp, null);
            var secondProfiles = Assert.IsType<JObject>(fixture.Posted.Last()["slotProfiles"]);
            Assert.Equal("进阶角色 Lv.42", secondProfiles[slot].Value<string>("mainProgress"));
        }

        private sealed class CountingSolParser : ISolParser
        {
            public int ParseCount;
            public SolParseResult Parse(string path)
            {
                System.Threading.Interlocked.Increment(ref ParseCount);
                return new SolParseResult { ReturnCode = SolParseResult.RC_OK, Data = JObject.Parse(File.ReadAllText(path)) };
            }
        }

        [Fact]
        public void LegacyQuiescentProjectionCacheHitsAndInvalidatesOnChangeOrDelete()
        {
            string root = Directory.CreateTempSubdirectory("cf7-bookshelf-legacy-cache-").FullName;
            try
            {
                const string swf = @"C:\test-fixture\resources\fixture.swf";
                const string slot = "crazyflasher7_saves_cache";
                var fpRoot = Path.Combine(root, "fp");
                var esRoot = Path.Combine(root, "tmp", "swf2es-dev", "profile", "SharedObjects");
                var fp = new SolFileLocator(fpRoot);
                var es = new SolFileLocator(esRoot);
                var parser = new CountingSolParser();
                var store = new JsonSaveStore(SaveResolutionContext.SavesPath(root));
                var archive = new ArchiveTask(store);
                var context = new SaveResolutionContext(fp, archive, swf, root);
                archive.LegacyImporter = new LegacySaveImporter(context, fp, parser, es, Path.Combine(root, "fp-journal"));

                try
                {
                    string solPath = Path.Combine(fpRoot, "hash", "localhost", swf[3..], slot + ".sol");
                    Directory.CreateDirectory(Path.GetDirectoryName(solPath));
                    void WriteSol(string name, int level, DateTime mtimeUtc)
                    {
                        var snap = TestSaveData.BuildSnapshot(name, level);
                        File.WriteAllText(solPath, new JObject { ["test"] = snap }.ToString(Formatting.None));
                        File.SetLastWriteTimeUtc(solPath, mtimeUtc);
                    }

                    // 1. Quiescent SOL file (>2s old): catalog parses once, batched profile read hits cache (0 extra parses).
                    WriteSol("旧兵", 12, DateTime.UtcNow.AddMinutes(-5));
                    var catalog1 = archive.JsonCatalog();
                    Assert.Equal(slot, Assert.Single(catalog1).Value<string>("slot"));
                    Assert.Equal(1, parser.ParseCount);

                    var profiles1 = archive.ReadSlotProfiles(new[] { (slot, "旧兵") }, null);
                    Assert.Equal("旧兵 Lv.12", profiles1[slot].Value<string>("mainProgress"));
                    Assert.Equal(1, parser.ParseCount);

                    // 2. Modified SOL (different length/mtime) invalidates cache immediately even if freshly written.
                    WriteSol("新长官", 33, DateTime.UtcNow);
                    var profiles2 = archive.ReadSlotProfiles(new[] { (slot, "新长官") }, null);
                    Assert.Equal("新长官 Lv.33", profiles2[slot].Value<string>("mainProgress"));
                    Assert.Equal(2, parser.ParseCount);

                    // 3. Quiescent modified SOL caches the new projection on next read.
                    File.SetLastWriteTimeUtc(solPath, DateTime.UtcNow.AddMinutes(-3));
                    var profiles3 = archive.ReadSlotProfiles(new[] { (slot, "新长官") }, null);
                    Assert.Equal("新长官 Lv.33", profiles3[slot].Value<string>("mainProgress"));
                    Assert.Equal(3, parser.ParseCount);
                    var profiles4 = archive.ReadSlotProfiles(new[] { (slot, "新长官") }, null);
                    Assert.Equal("新长官 Lv.33", profiles4[slot].Value<string>("mainProgress"));
                    Assert.Equal(3, parser.ParseCount);

                    // 4. Deleted SOL disappears immediately from catalog without stale cache hits.
                    File.Delete(solPath);
                    Assert.Empty(archive.JsonCatalog());
                }
                finally
                {
                    Assert.True(archive.CloseJsonStore(10000));
                }
            }
            finally
            {
                Directory.Delete(root, recursive: true);
            }
        }

        [Fact]
        public void SlotProfilesExcludesTombstonedBookrunAndUnauthorizedSlots()
        {
            using var fixture = new SlotProfileFixture();
            string data = TestSaveData.BuildSnapshot("测试角色", 5).ToString(Formatting.None);
            foreach (string slot in new[] { "admitted", "deleted", "bookrun_internal", "unauthorized" })
                fixture.WriteSlot(slot, data);
            File.WriteAllText(Path.Combine(fixture.Archive.SavesDir, "deleted.tombstone"), "{}");
            fixture.Task.SetAutomationSlotAdmission(slot => slot != "unauthorized");
            var preferenceReads = new List<string>();
            fixture.Task.SetLastPlayedLookup(slot => { preferenceReads.Add(slot); return null; });

            var response = fixture.RequestSnapshot();
            var slots = Assert.IsType<JArray>(response["slots"]);
            Assert.Equal("admitted", Assert.Single(slots).Value<string>("slot"));
            foreach (string slot in new[] { "deleted", "bookrun_internal", "unauthorized", "../invalid" })
                slots.Add(new JObject { ["slot"] = slot, ["name"] = slot });
            slots.Add("malformed_row");

            fixture.Task.HandleFlashResponse(response, null);
            var reply = Assert.Single(fixture.Posted);
            Assert.True(JToken.DeepEquals(slots, reply["slots"]));
            var profiles = Assert.IsType<JObject>(reply["slotProfiles"]);
            Assert.Equal("admitted", Assert.Single(profiles.Properties()).Name);
            Assert.Equal("admitted", Assert.Single(preferenceReads));
            Assert.True(fixture.Archive.HasTombstoneFile("deleted"));
            Assert.True(File.Exists(Path.Combine(fixture.Archive.SavesDir, "deleted.json")));
        }

        [Theory]
        [InlineData("malformed_response")]
        [InlineData("invalid_payload")]
        [InlineData("expired")]
        [InlineData("non_array_slots")]
        public void MalformedOrRejectedResponseDoesNotAttachSlotProfiles(string fault)
        {
            using var fixture = new SlotProfileFixture();
            fixture.SetDisplayName("slot_a", "旧档案");
            var preferenceReads = new List<string>();
            fixture.Task.SetLastPlayedLookup(slot => { preferenceReads.Add(slot); return null; });
            var response = fixture.RequestSnapshot();
            response["slotProfiles"] = new JObject { ["untrusted"] = new JObject() };
            switch (fault)
            {
                case "malformed_response":
                    response["token"] = "bookshelf.other";
                    break;
                case "invalid_payload":
                    // Explicit AS2 pre-admission refusals have no state projection.
                    response.Remove("phase");
                    response["success"] = false;
                    response["error"] = fault;
                    break;
                case "expired":
                    response["success"] = false;
                    response["phase"] = "expired";
                    break;
                case "non_array_slots":
                    response["slots"] = new JObject();
                    break;
            }

            fixture.Task.HandleFlashResponse(response, null);
            var reply = Assert.Single(fixture.Posted);
            Assert.Equal(fault == "non_array_slots", reply.Value<bool>("success"));
            if (fault == "malformed_response" || fault == "invalid_payload")
                Assert.Equal(fault, reply.Value<string>("error"));
            Assert.Null(reply["slotProfiles"]);
            Assert.Empty(preferenceReads);
        }

        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public void SwitchCommitAndQueryKeepSlotsWithoutReadingOrTrustingProfiles(bool observeAfterClose)
        {
            using var fixture = new SlotProfileFixture();
            fixture.WriteSlot("slot_a", TestSaveData.BuildSnapshot("A", 5).ToString(Formatting.None));
            fixture.WriteSlot("slot_b", TestSaveData.BuildSnapshot("B", 6).ToString(Formatting.None));
            var snapshot = fixture.RequestSnapshot();
            snapshot["activeSlot"] = "slot_a";
            snapshot["role"] = "A";
            var slots = Assert.IsType<JArray>(snapshot["slots"]);
            Assert.Equal(2, slots.Count);
            fixture.Task.HandleFlashResponse(snapshot, null);
            Assert.Equal(2, Assert.IsType<JObject>(Assert.Single(fixture.Posted)["slotProfiles"]).Count);

            fixture.Task.HandleWebRequest("commit", Request("commit", "call.2"));
            // Resolving the switch target is legitimate. Only measure work after dispatch.
            var reads = new List<string>();
            fixture.RecordProfileReads(reads);
            fixture.Task.SetLastPlayedLookup(slot => { reads.Add(slot); return null; });

            void CheckResponse(string operation, string phase, string active)
            {
                var response = Response(fixture.Sent.Last(), phase, active);
                response["slots"] = slots.DeepClone();
                response["slotProfiles"] = new JObject { ["slot_b"] = new JObject { ["characterName"] = "伪造" } };
                int before = fixture.Posted.Count;
                fixture.Task.HandleFlashResponse(response, null);
                Assert.Equal(before + 1, fixture.Posted.Count);
                var reply = fixture.Posted.Last();
                Assert.True(reply.Value<bool>("success"));
                Assert.Equal(operation, reply.Value<string>("operation"));
                Assert.Equal(phase, reply.Value<string>("phase"));
                Assert.Equal(active, reply.Value<string>("activeSlot"));
                Assert.Equal(phase == "switching", reply.Value<bool>("requiresReconcile"));
                Assert.True(JToken.DeepEquals(slots, reply["slots"]));
                Assert.Null(reply["slotProfiles"]);
                Assert.Empty(reads);
            }

            CheckResponse("commit", "switching", "slot_a");
            if (observeAfterClose)
            {
                fixture.Task.ClearPending();
                fixture.Task.ObservePendingContext();
            }
            else fixture.Task.HandleWebRequest("query", Request("query", "call.3"));
            CheckResponse("query", "applied", "slot_b");
        }

        [Fact]
        public void EditingQueryRestoresTrustedProfilesAfterReconciliation()
        {
            using var fixture = new SlotProfileFixture();
            fixture.WriteSlot("slot_b", TestSaveData.BuildSnapshot("巡逻员", 5).ToString(Formatting.None));
            var snapshot = fixture.RequestSnapshot();
            fixture.Task.HandleFlashResponse(snapshot, null);
            fixture.Task.HandleWebRequest("query", Request("query", "call.2"));
            var query = Response(fixture.Sent.Last(), "editing", kind: "", target: "");
            query["canSwitch"] = true;
            query["slots"] = snapshot["slots"].DeepClone();
            query["slotProfiles"] = new JObject { ["untrusted"] = new JObject() };

            fixture.Task.HandleFlashResponse(query, null);

            Assert.Equal(2, fixture.Posted.Count);
            var reply = fixture.Posted.Last();
            Assert.Equal("query", reply.Value<string>("operation"));
            var profiles = Assert.IsType<JObject>(reply["slotProfiles"]);
            Assert.Single(profiles.Properties());
            Assert.Equal("巡逻员", profiles["slot_b"].Value<string>("characterName"));
        }

        [Fact]
        public void LeeSnapshotDoesNotAttachSlotProfiles()
        {
            using var fixture = new SlotProfileFixture();
            fixture.SetDisplayName("slot_a", "旧档案");
            var request = Request("snapshot");
            request["panel"] = "intelligence";
            JObject leeReply = null;
            fixture.Task.HandleLeeWebRequest("snapshot", request, text => leeReply = Read(text));
            var response = SlotProfileFixture.SnapshotResponse(Assert.Single(fixture.Sent));
            response["slotProfiles"] = new JObject { ["untrusted"] = new JObject() };
            var reads = new List<string>();
            fixture.Task.SetLastPlayedLookup(slot => { reads.Add(slot); return null; });

            fixture.Task.HandleFlashResponse(response, null);
            Assert.Empty(reads);
            Assert.Empty(fixture.Posted);
            Assert.Equal("intelligence", leeReply.Value<string>("panel"));
            Assert.True(leeReply.Value<bool>("success"));
            Assert.True(JToken.DeepEquals(response["slots"], leeReply["slots"]));
            Assert.Null(leeReply["slotProfiles"]);
        }

        private sealed class SlotProfileFixture : IDisposable
        {
            internal const string LastPlayed = "2026-12-04T07:05:06.0000000Z";
            private readonly string _root = Path.Combine(Path.GetTempPath(), "cf7-bookshelf-profiles-" + Guid.NewGuid().ToString("N"));
            internal readonly ArchiveTask Archive;
            private readonly JsonSaveStore _store;
            internal readonly BookshelfTask Task;
            internal readonly List<JObject> Sent = new();
            internal readonly List<JObject> Posted = new();

            internal SlotProfileFixture()
            {
                _store = new JsonSaveStore(Path.Combine(_root,"saves"));
                Archive = new ArchiveTask(_store);
                Task = new BookshelfTask(() => true, text => { Sent.Add(Read(text)); return true; });
                Task.SetSaveContext(new SaveResolutionContext(null, Archive, null));
                Task.SetPostToWeb(text =>
                {
                    using var reader = new JsonTextReader(new StringReader(text)) { DateParseHandling = DateParseHandling.None };
                    Posted.Add(JObject.Load(reader));
                });
            }

            internal void SetDisplayName(string slot, string name)
                => Assert.True(Archive.SlotCatalog.TrySetDisplayName(slot, name, out _, out string error), error);

            internal void RecordProfileReads(List<string> reads) =>
                _store.LegacySourceMatches = (slot, _, _) => { reads.Add(slot); return true; };

            internal string WriteSlot(string slot, string json)
            {
                string path = Path.Combine(Archive.SavesDir, slot + ".json");
                if (slot is "broken_json" or "invalid_snapshot") File.WriteAllText(path, json);
                else
                {
                    var request = new JsonSaveRequest(slot, JsonSaveStore.NewSaveId(), 0, Guid.NewGuid().ToString("N"),
                        "create", "profile", 1, "", json);
                    Assert.Equal("confirmed", _store.Create(request, () => true).Status);
                }
                return path;
            }

            internal JObject BindPermanentSlot(string slot)
            {
                Archive.AdmitJsonSlot(slot, 1);
                return Archive.BindJsonSlot(slot, 1);
            }

            internal void WriteTransitionRevision(string slot, string json, string operationId)
            {
                var current = _store.Read(slot);
                var request = new JsonSaveRequest(slot, current.SaveId, current.Rev, Guid.NewGuid().ToString("N"),
                    "transition", operationId, 1, "", json);
                Assert.Equal("confirmed", _store.Commit(request, () => true, current.Digest).Status);
            }

            internal void UpdateSlot(string slot, string saveId, long expectedRev, string json)
            {
                var request = new JsonSaveRequest(slot, saveId, expectedRev, Guid.NewGuid().ToString("N"),
                    "save", "profile", 1, "", json);
                Assert.Equal("confirmed", _store.Commit(request, () => true).Status);
            }

            internal JObject RequestSnapshot()
            {
                Task.HandleWebRequest("snapshot", Request("snapshot"));
                return SnapshotResponse(Assert.Single(Sent));
            }

            internal static JObject SnapshotResponse(JObject wire)
            {
                var response = Response(wire, "editing", kind: null, target: null);
                response["operation"] = "snapshot";
                response["canSwitch"] = true;
                response["slots"] = wire["slots"];
                return response;
            }

            public void Dispose()
            {
                Task.Dispose();
                Assert.True(Archive.CloseJsonStore(10000));
                Directory.Delete(_root, recursive: true);
            }
        }

        [Theory]
        [InlineData("switch")]
        [InlineData("return")]
        public void RegressionScopeRejectsPlayerDestinationBeforeResolution(string kind)
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted, _ => throw new InvalidOperationException("must not read a player destination"));
            task.SetAutomationSlotAdmission(slot => slot == "cf7_agent_152_a28");
            var request = Request("commit", kind:kind);
            request["payload"]["target"] = "crazyflasher7_saves";
            task.HandleWebRequest("commit", request);
            Assert.Empty(sent);
            Assert.Equal("automation_slot_denied", posted[0].Value<string>("error"));
        }

        [Fact]
        public void RegressionScopeRejectsUnobservedBookOriginAndCannotBeRebound()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.SetAutomationSlotAdmission(slot => slot == "cf7_agent_152_a28");
            Assert.Throws<InvalidOperationException>(() => task.SetAutomationSlotAdmission(_ => true));
            var request = Request("commit", kind:"play");
            request["payload"]["target"] = "repair-campus";
            task.HandleWebRequest("commit", request);
            Assert.Empty(sent);
            Assert.Equal("automation_slot_denied", posted[0].Value<string>("error"));
        }

        [Fact]
        public void ReturnPresentationIsAdmittedByValidatedReceiptAndKeepsRecoveryIdentity()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>(); var phases = new List<string>();
            using var task = Create(sent, posted);
            task.SetReturnPresentation((instance, receipt) => { Assert.Equal("bookshelf.panel.1", instance); phases.Add(receipt.Value<string>("phase")); });
            task.HandleWebRequest("commit", Request("commit", kind:"return"));
            Assert.True(task.IsReturning); Assert.Empty(phases);
            task.HandleFlashResponse(Response(sent[0], "switching", active:"bookrun_fixture", kind:"return"), _ => { });
            Assert.Equal(new[] { "switching" }, phases); Assert.True(task.IsReturning);
            task.HandleWebRequest("query", Request("query", "call.2"));
            task.HandleFlashResponse(Response(sent[1], "applied", kind:"return"), _ => { });
            Assert.Equal(new[] { "switching", "applied" }, phases); Assert.False(task.IsReturning);
        }
        [Theory]
        [InlineData("foreign_kind")][InlineData("foreign_token")][InlineData("bad_record")]
        public void MalformedReturnCannotSuppressLoadingOrReleaseItsWriteFence(string fault)
        {
            var sent = new List<JObject>(); var posted = new List<JObject>(); int projections = 0;
            using var task = Create(sent, posted); task.SetReturnPresentation((_, _) => projections++);
            task.HandleWebRequest("commit", Request("commit", kind:"return"));
            var receipt = Response(sent[0], "switching", kind:"return");
            if (fault == "foreign_kind") receipt["kind"] = "switch";
            else if (fault == "foreign_token") receipt["token"] = "bookshelf.foreign";
            else receipt["records"] = new JObject { ["bestMs"] = -1, ["clears"] = 1, ["history"] = new JArray() };
            task.HandleFlashResponse(receipt, _ => { });
            Assert.Equal(0, projections); Assert.True(task.IsReturning);
            Assert.True(posted[0].Value<bool>("requiresReconcile"));
        }
        [Fact]
        public void HistoryIsOnlyAReadProjectionAndPendingResultCannotClaimPaidSP()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit", kind:"return"));
            var receipt = Response(sent[0], "switching", kind:"return");
            receipt["records"] = new JObject { ["bestMs"] = 600000, ["clears"] = 3, ["history"] = new JArray() };
            receipt["returningResult"] = new JObject { ["runId"] = "bookrun_fixture", ["bookId"] = "repair-campus",
                ["outcome"] = "victory", ["elapsedMs"] = 700000, ["completedAt"] = 0, ["debug"] = false,
                ["sp"] = 45, ["reason"] = "pending" };
            task.HandleFlashResponse(receipt, _ => { });
            Assert.Equal("malformed_response", posted[0].Value<string>("error")); Assert.True(task.IsReturning);
        }
        [Fact]
        public void WastelandStartUsesCanonicalPlayAndReturnsToTaskPanel()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            string previous = CF7Launcher.RagTerminal.AgentSaveContext.CurrentSlotKey;
            CF7Launcher.RagTerminal.AgentSaveContext.Set("slot_a");
            try
            {
                var university = new JObject { ["slot"] = "bookrun_university_existing", ["originSlot"] = "slot_a", ["bookId"] = "repair-campus", ["outcome"] = "active" };
                using var task = Create(sent, posted, slot => new JObject { ["version"] = "3.0",
                    ["ext"] = new JObject { ["bookshelf"] = new JObject { ["active"] = university } } });
                task.HandleWastelandRequest(new JObject { ["type"] = "panel", ["panel"] = "tasks",
                    ["cmd"] = "wastelandRecruitStart", ["callId"] = "recruit.1", ["panelInstanceId"] = "tasks.panel.1",
                    ["token"] = "bookshelf.recruit.1", ["route"] = new JArray("m0", "m1", "m2", "m3", "m4", "m5"),
                    ["skills"] = RecruitSkills(2), ["quickSkills"] = new JArray("小跳", "", "", "", "", "", "", "", "", "", "", "") });
                Assert.Single(sent);
                Assert.Equal("bookshelfCommit", sent[0].Value<string>("action"));
                Assert.Equal("play", sent[0].Value<string>("kind"));
                Assert.Equal("wasteland-recruit", sent[0].Value<string>("target"));
                Assert.StartsWith("bookrun_", sent[0].Value<string>("runSlot"));
                Assert.Equal(6, ((JArray)sent[0]["route"]).Count);
                Assert.Equal(2, ((JArray)sent[0]["skills"])[0].Value<int>("level"));
                Assert.Equal("小跳", ((JArray)sent[0]["quickSkills"])[0].Value<string>());
                var response = Response(sent[0], "switching", sent[0].Value<string>("runSlot"), "play", "wasteland-recruit");
                response["bookId"] = "wasteland-recruit";
                task.HandleFlashResponse(response, _ => { });
                Assert.Equal("tasks", posted[0].Value<string>("panel"));
                Assert.True(posted[0].Value<bool>("success"));
            }
            finally { if (previous == null) CF7Launcher.RagTerminal.AgentSaveContext.Clear(); else CF7Launcher.RagTerminal.AgentSaveContext.Set(previous); }
        }

        [Fact]
        public void WastelandResumeResolvesExactRunAndRejectsForgedRoute()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            string previous = CF7Launcher.RagTerminal.AgentSaveContext.CurrentSlotKey;
            CF7Launcher.RagTerminal.AgentSaveContext.Set("slot_a");
            var active = new JObject { ["slot"] = "bookrun_recruit_existing", ["originSlot"] = "slot_a", ["bookId"] = "wasteland-recruit", ["startedAt"] = 1000, ["nextMapIndex"] = 0, ["outcome"] = "active" };
            var savedRun = (JObject)active.DeepClone(); savedRun["nextMapIndex"] = 2;
            try
            {
                using var task = Create(sent, posted, slot => new JObject { ["version"] = "3.0",
                    ["ext"] = slot == "slot_a" ? new JObject { ["wastelandRecruit"] = new JObject { ["active"] = active } }
                        : new JObject { ["bookRun"] = savedRun } });
                task.HandleWastelandRequest(new JObject { ["type"] = "panel", ["panel"] = "tasks", ["cmd"] = "wastelandRecruitStart",
                    ["callId"] = "recruit.resume", ["panelInstanceId"] = "tasks.panel.1", ["token"] = "bookshelf.recruit.1",
                    ["resume"] = true, ["runSlot"] = "bookrun_recruit_existing" });
                Assert.True(sent.Count == 1, "resume rejected: " + string.Join(";", posted.ConvertAll(p => p.Value<string>("error"))));
                Assert.Equal("checkpoint", sent[0].Value<string>("kind"));
                Assert.Equal("bookrun_recruit_existing", sent[0].Value<string>("runSlot"));
                Assert.Equal("bookrun_recruit_existing", sent[0]["snapshot"]?["ext"]?["bookRun"]?.Value<string>("slot"));
                Assert.Equal(2, sent[0]["snapshot"]?["ext"]?["bookRun"]?.Value<int>("nextMapIndex"));
                int count = sent.Count;
                task.HandleWastelandRequest(new JObject { ["type"] = "panel", ["panel"] = "tasks", ["cmd"] = "wastelandRecruitStart",
                    ["callId"] = "recruit.bad", ["panelInstanceId"] = "tasks.panel.1", ["token"] = "bookshelf.recruit.bad",
                    ["route"] = new JArray("m0", "m1") });
                Assert.Equal(count, sent.Count);
                Assert.Equal("invalid_route", posted[posted.Count - 1].Value<string>("error"));
                Assert.Equal("tasks", posted[posted.Count - 1].Value<string>("panel"));
            }
            finally { if (previous == null) CF7Launcher.RagTerminal.AgentSaveContext.Clear(); else CF7Launcher.RagTerminal.AgentSaveContext.Set(previous); }
        }
        [Fact]
        public void WastelandDeleteUsesExactActiveRunAndRejectsForgedSlot()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            string previous = CF7Launcher.RagTerminal.AgentSaveContext.CurrentSlotKey;
            CF7Launcher.RagTerminal.AgentSaveContext.Set("slot_a");
            var active = new JObject { ["slot"] = "bookrun_recruit_existing", ["originSlot"] = "slot_a", ["bookId"] = "wasteland-recruit", ["outcome"] = "active" };
            var savedRun = (JObject)active.DeepClone();
            try
            {
                using var task = Create(sent, posted, slot => new JObject { ["version"] = "3.0",
                    ["ext"] = slot == "slot_a" ? new JObject { ["wastelandRecruit"] = new JObject { ["active"] = active } }
                        : new JObject { ["bookRun"] = savedRun } });
                task.HandleWastelandDelete(new JObject { ["type"] = "panel", ["panel"] = "tasks", ["cmd"] = "wastelandRecruitDelete",
                    ["callId"] = "recruit.delete", ["panelInstanceId"] = "tasks.panel.1", ["token"] = "bookshelf.recruit.1",
                    ["runSlot"] = "bookrun_recruit_existing" });
                Assert.Single(sent);
                Assert.Equal("settle", sent[0].Value<string>("kind"));
                Assert.Equal("bookrun_recruit_existing", sent[0].Value<string>("target"));
                task.HandleFlashResponse(Response(sent[0], "applied", "slot_a", "settle", "bookrun_recruit_existing"), _ => { });
                Assert.Equal("tasks", posted[0].Value<string>("panel"));
                Assert.True(posted[0].Value<bool>("success"));
                int count = sent.Count;
                task.HandleWastelandDelete(new JObject { ["type"] = "panel", ["panel"] = "tasks", ["cmd"] = "wastelandRecruitDelete",
                    ["callId"] = "recruit.delete.bad", ["panelInstanceId"] = "tasks.panel.1", ["token"] = "bookshelf.recruit.bad",
                    ["runSlot"] = "bookrun_forged" });
                Assert.Equal(count, sent.Count);
                Assert.Equal("invalid_target", posted[posted.Count - 1].Value<string>("error"));
                Assert.Equal("tasks", posted[posted.Count - 1].Value<string>("panel"));
            }
            finally { if (previous == null) CF7Launcher.RagTerminal.AgentSaveContext.Clear(); else CF7Launcher.RagTerminal.AgentSaveContext.Set(previous); }
        }

        [Fact]
        public void WastelandStartValidatesLoadoutBeforeForwarding()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            string previous = CF7Launcher.RagTerminal.AgentSaveContext.CurrentSlotKey;
            CF7Launcher.RagTerminal.AgentSaveContext.Set("slot_a");
            try
            {
                using var task = Create(sent, posted);
                task.HandleWastelandRequest(new JObject { ["type"] = "panel", ["panel"] = "tasks", ["cmd"] = "wastelandRecruitStart",
                    ["callId"] = "recruit.loadout", ["panelInstanceId"] = "tasks.panel.1", ["token"] = "bookshelf.recruit.1",
                    ["route"] = new JArray("m0", "m1", "m2", "m3", "m4", "m5"),
                    ["loadout"] = new JArray(new JObject { ["name"] = "普通hp药剂", ["count"] = 2 }),
                    ["skills"] = RecruitSkills(), ["quickSkills"] = EmptyQuickSkills() });
                Assert.Single(sent);
                Assert.Equal(2, ((JArray)sent[0]["loadout"])[0].Value<int>("count"));
                int count = sent.Count;
                task.HandleWastelandRequest(new JObject { ["type"] = "panel", ["panel"] = "tasks", ["cmd"] = "wastelandRecruitStart",
                    ["callId"] = "recruit.loadout.bad", ["panelInstanceId"] = "tasks.panel.1", ["token"] = "bookshelf.recruit.bad",
                    ["route"] = new JArray("m0", "m1", "m2", "m3", "m4", "m5"),
                    ["loadout"] = new JArray(new JObject { ["name"] = "弹簧", ["count"] = 1 }) });
                Assert.Equal(count, sent.Count);
                Assert.Equal("invalid_loadout", posted[posted.Count - 1].Value<string>("error"));
                task.HandleWastelandRequest(new JObject { ["type"] = "panel", ["panel"] = "tasks", ["cmd"] = "wastelandRecruitStart",
                    ["callId"] = "recruit.loadout.arsenic", ["panelInstanceId"] = "tasks.panel.1", ["token"] = "bookshelf.recruit.arsenic",
                    ["route"] = new JArray("m0", "m1", "m2", "m3", "m4", "m5"),
                    ["loadout"] = new JArray(new JObject { ["name"] = "砒霜", ["count"] = 1 }) });
                Assert.Equal(count, sent.Count);
                Assert.Equal("invalid_loadout", posted[posted.Count - 1].Value<string>("error"));
            }
            finally { if (previous == null) CF7Launcher.RagTerminal.AgentSaveContext.Clear(); else CF7Launcher.RagTerminal.AgentSaveContext.Set(previous); }
        }

        [Fact]
        public void WastelandStartRejectsUnknownSkillsAndDuplicateQuickSlots()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            string previous = CF7Launcher.RagTerminal.AgentSaveContext.CurrentSlotKey;
            CF7Launcher.RagTerminal.AgentSaveContext.Set("slot_a");
            try
            {
                using var task = Create(sent, posted);
                task.HandleWastelandRequest(new JObject { ["type"] = "panel", ["panel"] = "tasks", ["cmd"] = "wastelandRecruitStart",
                    ["callId"] = "recruit.skill.ok", ["panelInstanceId"] = "tasks.panel.1", ["token"] = "bookshelf.recruit.skill.ok",
                    ["route"] = new JArray("m0", "m1", "m2", "m3", "m4", "m5"),
                    ["skills"] = RecruitSkills(1), ["quickSkills"] = new JArray("小跳", "", "", "", "", "", "", "", "", "", "", "") });
                Assert.Single(sent);
                var invalidSkills = RecruitSkills(1); invalidSkills[0]["name"] = "闪现";
                task.HandleWastelandRequest(new JObject { ["type"] = "panel", ["panel"] = "tasks", ["cmd"] = "wastelandRecruitStart",
                    ["callId"] = "recruit.skill.bad", ["panelInstanceId"] = "tasks.panel.1", ["token"] = "bookshelf.recruit.skill.bad",
                    ["route"] = new JArray("m0", "m1", "m2", "m3", "m4", "m5"),
                    ["skills"] = invalidSkills, ["quickSkills"] = EmptyQuickSkills() });
                Assert.Single(sent); Assert.Equal("invalid_skills", posted[posted.Count - 1].Value<string>("error"));
                task.HandleWastelandRequest(new JObject { ["type"] = "panel", ["panel"] = "tasks", ["cmd"] = "wastelandRecruitStart",
                    ["callId"] = "recruit.quick.bad", ["panelInstanceId"] = "tasks.panel.1", ["token"] = "bookshelf.recruit.quick.bad",
                    ["route"] = new JArray("m0", "m1", "m2", "m3", "m4", "m5"),
                    ["skills"] = RecruitSkills(1), ["quickSkills"] = new JArray("小跳", "小跳", "", "", "", "", "", "", "", "", "", "") });
                Assert.Single(sent); Assert.Equal("invalid_quick_skills", posted[posted.Count - 1].Value<string>("error"));
            }
            finally { if (previous == null) CF7Launcher.RagTerminal.AgentSaveContext.Clear(); else CF7Launcher.RagTerminal.AgentSaveContext.Set(previous); }
        }

        private static JObject RecruitStart(string key = "start") => new JObject {
            ["type"] = "panel", ["panel"] = "tasks", ["cmd"] = "wastelandRecruitStart",
            ["callId"] = "recruit." + key, ["panelInstanceId"] = "tasks.panel.1", ["token"] = "bookshelf.recruit." + key,
            ["route"] = new JArray("m0", "m1", "m2", "m3", "m4", "m5"),
            ["skills"] = RecruitSkills(2), ["quickSkills"] = EmptyQuickSkills()
        };

        [Theory]
        [InlineData("invalid_route")]
        [InlineData("invalid_loadout")]
        [InlineData("invalid_skills")]
        [InlineData("invalid_quick_skills")]
        [InlineData("insufficient_gold")]
        [InlineData("level_locked")]
        [InlineData("settings_recovery_required")]
        public void ExplicitRecruitRefusalReleasesOnlyItsOwnIntent(string error)
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            string previous = CF7Launcher.RagTerminal.AgentSaveContext.CurrentSlotKey;
            CF7Launcher.RagTerminal.AgentSaveContext.Set("slot_a");
            try
            {
                using var task = Create(sent, posted);
                task.HandleWastelandRequest(RecruitStart());
                var first = Assert.Single(sent);
                task.HandleFlashResponse(new JObject { ["v"] = 1, ["operation"] = "commit",
                    ["token"] = first["token"], ["callId"] = first["callId"], ["success"] = false,
                    ["error"] = error }, _ => { });
                var reply = Assert.Single(posted);
                Assert.Equal("tasks", reply.Value<string>("panel"));
                Assert.Equal(error, reply.Value<string>("error"));
                Assert.False(reply.Value<bool>("requiresReconcile"));
                task.ObservePendingContext();
                task.HandleWastelandRequest(RecruitStart("retry"));
                Assert.Equal(2, sent.Count);
                Assert.Equal("bookshelfCommit", sent[1].Value<string>("action"));
            }
            finally { if (previous == null) CF7Launcher.RagTerminal.AgentSaveContext.Clear(); else CF7Launcher.RagTerminal.AgentSaveContext.Set(previous); }
        }

        [Fact]
        public void DuplicateAndOverflowRecruitRowsAreRejectedBeforeDispatch()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            string previous = CF7Launcher.RagTerminal.AgentSaveContext.CurrentSlotKey;
            CF7Launcher.RagTerminal.AgentSaveContext.Set("slot_a");
            try
            {
                using var task = Create(sent, posted);
                var duplicate = RecruitStart("duplicate");
                duplicate["skills"][2]["name"] = "小跳";
                task.HandleWastelandRequest(duplicate);
                var large = RecruitStart("large");
                large["skills"][2]["level"] = long.MaxValue;
                task.HandleWastelandRequest(large);
                var loadout = RecruitStart("loadout");
                loadout["loadout"] = new JArray(new JObject { ["name"] = "普通hp药剂", ["count"] = long.MaxValue });
                task.HandleWastelandRequest(loadout);
                Assert.Empty(sent);
                Assert.Equal(3, posted.Count);
                Assert.All(posted, p => Assert.Equal("tasks", p.Value<string>("panel")));
                Assert.Equal("invalid_skills", posted[0].Value<string>("error"));
                Assert.Equal("invalid_skills", posted[1].Value<string>("error"));
                Assert.Equal("invalid_loadout", posted[2].Value<string>("error"));
            }
            finally { if (previous == null) CF7Launcher.RagTerminal.AgentSaveContext.Clear(); else CF7Launcher.RagTerminal.AgentSaveContext.Set(previous); }
        }

        [Theory]
        [InlineData("victory")]
        [InlineData("defeat")]
        [InlineData("retreat")]
        public void ResumeOfFinishedRecruitSettlesWithoutLaunchingOrDiscarding(string outcome)
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            string previous = CF7Launcher.RagTerminal.AgentSaveContext.CurrentSlotKey;
            CF7Launcher.RagTerminal.AgentSaveContext.Set("slot_a");
            try
            {
                const string target = "bookrun_recruit_existing";
                var active = new JObject { ["slot"] = target, ["originSlot"] = "slot_a",
                    ["bookId"] = "wasteland-recruit", ["outcome"] = "active" };
                var savedRun = (JObject)active.DeepClone(); savedRun["outcome"] = outcome;
                using var task = Create(sent, posted, slot => new JObject { ["version"] = "3.0",
                    ["ext"] = slot == "slot_a" ? new JObject { ["wastelandRecruit"] = new JObject { ["active"] = active } }
                    : new JObject { ["bookRun"] = savedRun } });
                var resume = RecruitStart("resume");
                resume["resume"] = true; resume["runSlot"] = target;
                task.HandleWastelandRequest(resume);
                var commit = Assert.Single(sent);
                Assert.Equal("settle", commit.Value<string>("kind"));
                Assert.Null(commit["runSlot"]);
                Assert.Equal(outcome, commit["snapshot"]["ext"]["bookRun"].Value<string>("outcome"));
                task.HandleFlashResponse(Response(commit, "applied", "slot_a", "settle", target), _ => { });
                var reply = Assert.Single(posted);
                Assert.Equal("tasks", reply.Value<string>("panel"));
                Assert.False(reply.Value<bool>("requiresReconcile"));
                Assert.True(reply.Value<bool>("success"));
            }
            finally { if (previous == null) CF7Launcher.RagTerminal.AgentSaveContext.Clear(); else CF7Launcher.RagTerminal.AgentSaveContext.Set(previous); }
        }

        [Theory]
        [InlineData("disconnect")]
        [InlineData("save_pending")]
        [InlineData("malformed")]
        [InlineData("wrong_token")]
        public void UnknownCommitOnlyObservesExactIntentUntilTerminal(string scenario)
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit"));
            task.ObservePendingContext();
            var first = Assert.Single(sent);
            if (scenario == "disconnect") task.ClearPending();
            else
            {
                var reply = Response(first, "save_pending", "slot_a");
                if (scenario != "save_pending") {
                    reply["error"] = "insufficient_gold";
                    if (scenario == "malformed") reply["phase"] = "unknown";
                    else { reply.Remove("phase"); reply["token"] = "bookshelf.foreign"; }
                }
                task.HandleFlashResponse(reply, _ => { });
                Assert.True(Assert.Single(posted).Value<bool>("requiresReconcile"));
            }
            task.ObservePendingContext();
            var query = sent[1];
            Assert.Equal("bookshelfQuery", query.Value<string>("action"));
            Assert.Equal(first["token"],query["token"]);
            task.HandleFlashResponse(new JObject { ["v"] = 1, ["operation"] = "query", ["token"] = first["token"],
                ["callId"] = query["callId"], ["success"] = false, ["error"] = "busy" }, _ => {});
            Assert.True(posted[posted.Count - 1].Value<bool>("requiresReconcile"));
            task.ObservePendingContext();
            Assert.Equal("bookshelfQuery", sent[2].Value<string>("action"));
            task.HandleFlashResponse(Response(sent[2]), _ => {});
            task.ObservePendingContext();
            Assert.Equal(3, sent.Count);
            Assert.False(posted[posted.Count - 1].Value<bool>("requiresReconcile"));
        }

        private static JArray RecruitSkills(int jumpLevel = 0) => new JArray(
            new JObject { ["name"] = "小跳", ["level"] = jumpLevel },
            new JObject { ["name"] = "兴奋剂", ["level"] = 0 },
            new JObject { ["name"] = "铁布衫", ["level"] = 0 });
        private static JArray EmptyQuickSkills() => new JArray("", "", "", "", "", "", "", "", "", "", "", "");
        private static JObject Read(string text) => JObject.Parse(text.TrimEnd('\0'));
        private static JObject Request(string cmd, string call = "call.1", string token = "bookshelf.test.1", string kind = "switch", string target = "slot_b")
        {
            var payload = new JObject { ["v"] = 1, ["token"] = token };
            if (cmd == "commit") { payload["kind"] = kind; payload["target"] = target; }
            return new JObject { ["type"] = "panel", ["panel"] = "bookshelf", ["domain"] = "bookshelf", ["cmd"] = cmd,
                ["panelInstanceId"] = "bookshelf.panel.1", ["callId"] = call, ["payload"] = payload };
        }
        private static BookshelfTask Create(List<JObject> sent, List<JObject> posted, Func<string, JObject> resolve = null)
        {
            var task = new BookshelfTask(() => true, text => { sent.Add(Read(text)); return true; }, 10000,
                () => new JArray(new JObject { ["slot"] = "slot_b", ["name"] = "B" }),
                resolve ?? (_ => new JObject { ["version"] = "3.0" }));
            task.SetPostToWeb(text => posted.Add(Read(text)));
            return task;
        }
        private static JObject Response(JObject wire, string phase = "applied", string active = "slot_b", string kind = "switch", string target = "slot_b")
            => new JObject { ["task"] = "bookshelf_response", ["callId"] = wire["callId"], ["v"] = 1,
                ["operation"] = wire.Value<string>("action") == "bookshelfQuery" ? "query" : "commit",
                ["token"] = wire["token"], ["phase"] = phase, ["success"] = phase != "expired" && phase != "save_pending",
                ["activeSlot"] = active, ["role"] = "B", ["inRun"] = kind == "play", ["unlocked"] = true,
                ["canSwitch"] = phase == "applied", ["kind"] = kind, ["target"] = target };

        [Theory]
        [InlineData(true)]
        [InlineData(false)]
        public void Cf6MapIsolationHonorsOriginAdmission(bool admitted)
        {
            using var files = new SlotProfileFixture();
            string root = Path.GetDirectoryName(files.Archive.SavesDir);
            var owner = Cf6CheckpointStoreTests.StageMalformedMiddleMap(root, "ext-null");
            string origin = (string)owner["originSlot"];
            var permanent = SaveMigratorTests.BuildValidMydata();
            permanent["ext"] = new JObject { ["bookshelf"] = new JObject { ["active"] = owner } };
            var sent = new List<JObject>();
            var posted = new List<JObject>();
            var resolutions = new List<string>();
            using var task = Create(sent, posted, slot =>
            {
                resolutions.Add(slot);
                return permanent;
            });
            task.SetSaveContext(new SaveResolutionContext(null, files.Archive, null, root));
            task.SetAutomationSlotAdmission(slot => admitted && slot == origin);
            task.HandleWebRequest("snapshot", Request("snapshot"));
            var response = SlotProfileFixture.SnapshotResponse(Assert.Single(sent));
            response["activeSlot"] = origin;
            response["pendingRun"] = owner["slot"];
            response["pendingBookId"] = owner["bookId"];
            response["pendingRouteId"] = owner["routeId"];
            task.HandleFlashResponse(response, _ => { });
            var view = Assert.Single(posted);
            Assert.True(view.Value<bool>("success"));
            if (!admitted)
            {
                Assert.Null(view["checkpoints"]);
                task.HandleWebRequest("commit", Request("commit", "deny.1", kind: "checkpoint", target: "A08"));
                Assert.Equal("automation_slot_denied", posted[1].Value<string>("error"));
                Assert.Single(sent);
                Assert.Empty(resolutions);
                return;
            }
            Assert.True(JToken.DeepEquals(new JArray("A06", "A08"), view["checkpoints"]));
            task.HandleWebRequest("commit", Request("commit", "bad.1", kind: "checkpoint", target: "A07"));
            Assert.Equal("checkpoint_unavailable", posted[1].Value<string>("error"));
            Assert.Single(sent);
            task.HandleWebRequest("commit", Request("commit", "good.1", kind: "checkpoint", target: "A08"));
            Assert.Equal(2, sent.Count);
            Assert.Equal("bookshelfCommit", sent[1].Value<string>("action"));
            Assert.Equal((string)owner["slot"], (string)sent[1]["runSlot"]);
            Assert.Equal("A08", (string)sent[1]["entry"]["mapId"]);
            Assert.Equal(origin, (string)sent[1]["snapshot"]["ext"]["bookRun"]["originSlot"]);
            Assert.All(resolutions, slot => Assert.Equal(origin, slot));
        }

        [Theory]
        [InlineData("slot_b", true)][InlineData("cf7_a12", true)][InlineData("bookrun_test", false)]
        [InlineData("BOOKRUN_test", false)][InlineData("../slot", false)][InlineData(null, false)]
        public void PermanentCatalogRejectsInternalAndUnsafeSlots(string slot, bool valid)
            => Assert.Equal(valid, BookshelfTask.IsPermanentSlot(slot));

        [Fact]
        public void LeeUnknownWriteSurvivesReaderCloseAndRecoversWithoutReplaying()
        {
            var sent=new List<JObject>(); var posted=new List<JObject>(); var replies=new List<JObject>();
            using var task=Create(sent,posted);
            JObject Lee(string cmd,string call) { var p=Request(cmd,call,kind:"play",target:"lee-trial"); p["panel"]="intelligence"; return p; }
            Action<string> sink=text=>replies.Add(Read(text));
            task.HandleLeeWebRequest("commit",Lee("commit","lee.1"),sink);
            task.HandleFlashResponse(new JObject { ["callId"]=sent[0]["callId"], ["success"]=true },null);
            Assert.True(replies[0].Value<bool>("requiresReconcile"));
            task.ClearPending();
            task.HandleLeeWebRequest("commit",Lee("commit","lee.2"),sink);
            Assert.Single(sent); Assert.True(replies[1].Value<bool>("requiresReconcile"));
            task.HandleLeeWebRequest("query",Lee("query","lee.3"),sink);
            Assert.Equal(2,sent.Count); Assert.Equal("bookshelfQuery",sent[1].Value<string>("action"));
            Assert.Equal("play",sent[1].Value<string>("reconcileKind"));
            task.HandleFlashResponse(Response(sent[1],"expired",kind:"play",target:"lee-trial"),null);
            Assert.False(replies[2].Value<bool>("requiresReconcile")); Assert.Empty(posted);
        }
        [Fact]
        public void LeeResultViewIsAnExactPresentationVariant()
        {
            Assert.Equal("lee-result", BookshelfTask.BuildOpenData("world_bookshelf", "{\"token\":\"bookshelf.test.1\",\"view\":\"lee-result\"}").Value<string>("view"));
            Assert.Null(BookshelfTask.BuildOpenData("world_bookshelf", "{\"token\":\"bookshelf.test.1\",\"view\":\"foreign\"}"));
        }
        [Fact]
        public void OpenRequiresExactWorldSession()
        {
            Assert.NotNull(BookshelfTask.BuildOpenData("world_bookshelf", "{\"token\":\"bookshelf.test.1\"}"));
            Assert.Null(BookshelfTask.BuildOpenData("world_sleep", "{\"token\":\"bookshelf.test.1\"}"));
            Assert.Null(BookshelfTask.BuildOpenData("world_bookshelf", "{\"token\":\"bookshelf.test.1\",\"snapshot\":{}}"));
        }
        [Fact]
        public void CanonicalSaveIsInjectedWithoutAcceptingWebSaveContent()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            var bad = Request("commit"); bad["payload"]["snapshot"] = new JObject();
            task.HandleWebRequest("commit", bad); Assert.Empty(sent);
            task.HandleWebRequest("commit", Request("commit", "call.2"));
            Assert.Equal("3.0", sent[0]["snapshot"].Value<string>("version"));
            Assert.Equal("bookshelfCommit", sent[0].Value<string>("action"));
        }
        [Theory]
        [InlineData("switch", "slot_b", "absent")]
        [InlineData("switch", "slot_b", "unreadable")]
        [InlineData("switch", "slot_b", "deleted")]
        [InlineData("switch", "slot_b", "empty")]
        [InlineData("settle", "bookrun_missing", "absent")]
        public void UnavailableSnapshotsNeverReachSwitchOrSettlement(string kind, string target, string reason)
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted, _ => reason switch
            {
                "absent" => throw new System.IO.FileNotFoundException("slot_absent"),
                "unreadable" => throw new System.IO.InvalidDataException("legacy_damaged"),
                "deleted" => throw new System.IO.InvalidDataException("deleted"),
                _ => null
            });
            task.HandleWebRequest("commit", Request("commit", kind:kind, target:target));
            Assert.Empty(sent);
            Assert.False(posted[0].Value<bool>("requiresReconcile"));
            Assert.Equal("save_unavailable", posted[0].Value<string>("error"));
        }
        [Theory]
        [InlineData("repair-campus")][InlineData("lee-trial")][InlineData("cf6-sting")][InlineData("cf6-sting.type61")]
        public void PlayUsesHostGeneratedRunSlotAndDeduplicates(string bookId)
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit", kind:"play", target:bookId));
            task.HandleWebRequest("commit", Request("commit", kind:"play", target:bookId));
            Assert.Single(sent); Assert.StartsWith("bookrun_", sent[0].Value<string>("runSlot"));
            Assert.True(SaveSlotKey.IsValid(sent[0].Value<string>("runSlot")));
        }
        [Theory]
        [InlineData("lee-trial-unknown")][InlineData("../lee-trial")][InlineData("")]
        [InlineData("cf6-sting-61")][InlineData("CF6-sting")][InlineData("../cf6-sting")]
        public void UnknownTrialCannotMintARunSlot(string bookId)
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit", kind:"play", target:bookId));
            Assert.Empty(sent); Assert.Equal("invalid_payload", posted[0].Value<string>("error"));
        }
        [Theory]
        [InlineData("type61",true)]
        [InlineData("historical",false)]
        [InlineData("plan61",false)]
        [InlineData(null,false)]
        public void Type61PlayReceiptMustMatchTheRequestedRoute(string route, bool valid)
        {
            var sent=new List<JObject>();var posted=new List<JObject>();
            using var task=Create(sent,posted);
            task.HandleWebRequest("commit",Request("commit",kind:"play",target:"cf6-sting.type61"));
            var receipt=Response(sent[0],"switching",sent[0].Value<string>("runSlot"),"play","cf6-sting.type61");
            receipt["bookId"]="cf6-sting";
            if(route!=null)receipt["routeId"]=route;
            task.HandleFlashResponse(receipt,_=>{});
            Assert.Equal(valid,posted[0].Value<string>("error")!="malformed_response");
            Assert.True(posted[0].Value<bool>("requiresReconcile"));
        }
        [Theory]
        [InlineData("cf6-sting",0,true)]
        [InlineData("repair-campus",0,false)]
        [InlineData("cf6-sting",45,false)]
        public void Type61HistoryKeepsTheSameClosedZeroRewardContract(string bookId,int sp,bool valid)
        {
            var sent=new List<JObject>();var posted=new List<JObject>();
            using var task=Create(sent,posted);
            task.HandleWebRequest("commit",Request("commit",kind:"return"));
            var receipt=Response(sent[0],"switching",active:"bookrun_fixture",kind:"return");
            receipt["cf6Type61Records"]=new JObject { ["bestMs"]=7000,["clears"]=1,["history"]=new JArray(
                new JObject { ["runId"]="bookrun_type61",["bookId"]=bookId,["outcome"]="victory",
                    ["elapsedMs"]=7000,["completedAt"]=10,["sp"]=sp,["reason"]="clear",["debug"]=false }) };
            task.HandleFlashResponse(receipt,_=>{});
            Assert.Equal(valid,posted[0].Value<string>("error")!="malformed_response");
            Assert.True(posted[0].Value<bool>("requiresReconcile"));
        }
        [Theory]
        [InlineData(0, "debug", true, true)]
        [InlineData(0, "pending", true, true)]
        [InlineData(1, "debug", true, false)]
        [InlineData(0, "clear", true, false)]
        [InlineData(0, "debug", false, false)]
        public void TrialReturnRecordCannotClaimRewards(int sp, string reason, bool debug, bool valid)
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit", kind:"return"));
            var receipt = Response(sent[0], "switching", active:"bookrun_fixture", kind:"return");
            receipt["returningResult"] = new JObject { ["runId"]="bookrun_fixture", ["bookId"]="lee-trial",
                ["outcome"]="victory", ["elapsedMs"]=7000, ["completedAt"]=0,
                ["sp"]=sp, ["reason"]=reason, ["debug"]=debug };
            task.HandleFlashResponse(receipt, _ => { });
            Assert.Equal(valid, posted[0].Value<string>("error") != "malformed_response");
            Assert.True(task.IsReturning);
        }
        [Theory]
        [InlineData(0, "clear", true)]
        [InlineData(0, "incomplete", true)]
        [InlineData(0, "pending", true)]
        [InlineData(1, "clear", false)]
        [InlineData(-1, "clear", false)]
        public void Cf6HistoricalReturnKeepsLocalProgressOutOfPermanentRewards(int sp, string reason, bool valid)
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit", kind:"return"));
            var receipt = Response(sent[0], "switching", active:"bookrun_fixture", kind:"return");
            receipt["returningResult"] = new JObject { ["runId"]="bookrun_fixture", ["bookId"]="cf6-sting",
                ["outcome"]="victory", ["elapsedMs"]=7000, ["completedAt"]=0,
                ["sp"]=sp, ["reason"]=reason, ["debug"]=false };
            task.HandleFlashResponse(receipt, _ => { });
            Assert.Equal(valid, posted[0].Value<string>("error") != "malformed_response");
            Assert.True(task.IsReturning);
            Assert.True(posted[0].Value<bool>("requiresReconcile"));
        }
        [Theory]
        [InlineData("valid", true)]
        [InlineData("foreign_book", false)]
        [InlineData("paid_sp", false)]
        [InlineData("private_route", false)]
        [InlineData("duplicate", false)]
        [InlineData("invalid_best", false)]
        public void Cf6HistoryProjectionIsClosedAndCannotBorrowCampusRecords(string fault, bool valid)
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit", kind:"return"));
            var receipt = Response(sent[0], "switching", active:"bookrun_fixture", kind:"return");
            var record = new JObject { ["runId"]="bookrun_historical", ["bookId"]="cf6-sting",
                ["outcome"]="victory", ["elapsedMs"]=7000, ["completedAt"]=10,
                ["sp"]=0, ["reason"]="clear", ["debug"]=false };
            if (fault == "foreign_book") record["bookId"] = "repair-campus";
            if (fault == "paid_sp") record["sp"] = 45;
            if (fault == "private_route") record["routeId"] = "historical";
            var history = new JArray(record);
            if (fault == "duplicate") history.Add(record.DeepClone());
            receipt["cf6Records"] = new JObject { ["bestMs"]=fault == "invalid_best" ? -1 : 7000,
                ["clears"]=1, ["history"]=history };
            task.HandleFlashResponse(receipt, _ => { });
            Assert.Equal(valid, posted[0].Value<string>("error") != "malformed_response");
            Assert.True(task.IsReturning);
            Assert.True(posted[0].Value<bool>("requiresReconcile"));
        }
        [Fact]
        public void ForeignTrialBookIdentityDoesNotUnlockAnUnknownReturn()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit", kind:"return"));
            var receipt = Response(sent[0], "switching", active:"bookrun_fixture", kind:"return");
            receipt["inRun"]=true; receipt["bookId"]="foreign";
            task.HandleFlashResponse(receipt, _ => { });
            Assert.Equal("malformed_response", posted[0].Value<string>("error"));
            Assert.True(task.IsReturning); Assert.True(posted[0].Value<bool>("requiresReconcile"));
        }
        [Fact]
        public void ClosedPlayViewStillObservesExactArrivalWithoutReplayingCommit()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit", kind:"play", target:"lee-trial"));
            var slot = sent[0].Value<string>("runSlot");
            task.HandleFlashResponse(Response(sent[0], "switching", active:"slot_a", kind:"play", target:"lee-trial"), _ => {});
            task.ClearPending();
            task.ObservePendingContext();
            Assert.Equal(2, sent.Count);
            Assert.Equal("bookshelfQuery", sent[1].Value<string>("action"));
            Assert.Equal("play", sent[1].Value<string>("reconcileKind"));
            Assert.Equal("lee-trial", sent[1].Value<string>("reconcileTarget"));
            Assert.Null(sent[1]["reconcileDestination"]);
            Assert.Equal(sent[0]["token"], sent[1]["token"]);
            task.ObservePendingContext(); Assert.Equal(2, sent.Count);
            task.HandleFlashResponse(Response(sent[1], active:slot, kind:"play", target:"lee-trial"), _ => {});
            task.ObservePendingContext(); Assert.Equal(2, sent.Count);
            Assert.False(posted[posted.Count - 1].Value<bool>("requiresReconcile"));
        }
        [Fact]
        public void ClosedPlayObserverCannotAcceptForeignArrivalOrSurviveDisposal()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit", kind:"play", target:"lee-trial"));
            var slot = sent[0].Value<string>("runSlot");
            task.HandleFlashResponse(Response(sent[0], "switching", active:"slot_a", kind:"play", target:"lee-trial"), _ => {});
            task.ClearPending(); task.ObservePendingContext();
            task.HandleFlashResponse(Response(sent[1], active:"bookrun_foreign", kind:"play", target:"lee-trial"), _ => {});
            Assert.True(posted[posted.Count - 1].Value<bool>("requiresReconcile"));
            task.ObservePendingContext();
            Assert.Equal(3, sent.Count); Assert.Equal("lee-trial", sent[2].Value<string>("reconcileTarget"));
            Assert.Null(sent[2]["reconcileDestination"]);
            Assert.All(sent.GetRange(1, 2), wire => Assert.Equal("bookshelfQuery", wire.Value<string>("action")));
            task.Dispose(); task.ObservePendingContext(); Assert.Equal(3, sent.Count);
        }
        [Fact]
        public void RepeatedPlayTokenKeepsTheSamePhysicalRunIdentity()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit", kind:"play", target:"repair-campus"));
            string slot = sent[0].Value<string>("runSlot");
            task.HandleFlashResponse(Response(sent[0], active:slot, kind:"play", target:"repair-campus"), _ => { });
            task.HandleWebRequest("commit", Request("commit", "call.2", kind:"play", target:"repair-campus"));
            Assert.Equal(slot, sent[1].Value<string>("runSlot"));
        }
        [Theory]
        [InlineData("switching")][InlineData("save_pending")]
        public void AcceptedButUnfinishedSwitchKeepsLockAcrossClose(string phase)
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit")); task.HandleFlashResponse(Response(sent[0],phase), _ => { });
            Assert.True(posted[0].Value<bool>("requiresReconcile")); task.ClearPending();
            task.HandleWebRequest("snapshot", Request("snapshot", "call.2", "bookshelf.new")); Assert.Single(sent);
            task.HandleWebRequest("query", Request("query", "call.3"));
            task.HandleFlashResponse(Response(sent[1]), _ => { });
            Assert.False(posted[posted.Count - 1].Value<bool>("requiresReconcile"));
        }
        [Theory]
        [InlineData("slot_c", "switch", "slot_b")][InlineData("slot_b", "return", "slot_b")]
        [InlineData("slot_b", "switch", "slot_c")]
        public void WrongSuccessfulIdentityCannotReleaseUnknownWrite(string slot, string kind, string target)
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit"));
            task.HandleFlashResponse(Response(sent[0], active:slot,kind:kind,target:target), _ => { });
            Assert.Equal("malformed_response", posted[0].Value<string>("error"));
            Assert.True(posted[0].Value<bool>("requiresReconcile"));
            task.HandleWebRequest("query", Request("query", "call.2")); task.HandleFlashResponse(Response(sent[1]), _ => { });
            Assert.False(posted[1].Value<bool>("requiresReconcile"));
        }
        [Fact]
        public void LastPlayedProjectionRequiresConfirmedPermanentArrival()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>(); var applied = new List<string>();
            using var task = Create(sent, posted);
            task.SetPermanentSlotApplied(applied.Add);
            task.HandleWebRequest("commit", Request("commit"));
            task.HandleFlashResponse(Response(sent[0], "switching"), _ => { }); Assert.Empty(applied);
            task.HandleWebRequest("query", Request("query", "call.2"));
            task.HandleFlashResponse(Response(sent[1]), _ => { }); Assert.Equal(new[] { "slot_b" }, applied);
            task.HandleWebRequest("commit", Request("commit", "call.3", "bookshelf.run", "play", "repair-campus"));
            task.HandleFlashResponse(Response(sent[2], active:sent[2].Value<string>("runSlot"), kind:"play", target:"repair-campus"), _ => { });
            Assert.Single(applied);
        }
        [Fact]
        public void UnknownDeliveryQueryCarriesRetirementProofAndAcceptsExactNegativeReceipt()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit")); task.ClearPending();
            task.HandleWebRequest("query", Request("query", "call.2"));
            Assert.Equal("switch", sent[1].Value<string>("reconcileKind"));
            Assert.Equal("slot_b", sent[1].Value<string>("reconcileTarget"));
            task.HandleFlashResponse(Response(sent[1], "expired", "slot_a"), _ => { });
            Assert.False(posted[0].Value<bool>("requiresReconcile"));
            task.HandleWebRequest("snapshot", Request("snapshot", "call.3", "bookshelf.new"));
            Assert.Equal(3, sent.Count);
        }
        [Fact]
        public void ClearPendingDoesNotTurnUnknownIntoNotExecuted()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit")); task.ClearPending();
            task.HandleFlashResponse(Response(sent[0]), _ => { }); Assert.Empty(posted);
            task.HandleWebRequest("commit", Request("commit", "call.2")); Assert.Single(sent);
            Assert.True(posted[0].Value<bool>("requiresReconcile"));
        }

        [Theory]
        [InlineData("\"pending\"")][InlineData("{}")] [InlineData("null")][InlineData("0")]
        public void MalformedCleanupHintCannotInterruptCanonicalOperationResponse(string hint)
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit"));
            var response = Response(sent[0]); response["outcomePending"] = JToken.Parse(hint);
            task.HandleFlashResponse(response, _ => { });
            Assert.Single(posted);
            Assert.True(posted[0].Value<bool>("success"));
        }

        [Fact]
        public void SettledJourneyCanAdoptFreshEditingTokenWithoutClosingPanel()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit", kind:"settle", target:"bookrun_old"));
            var done = Response(sent[0], active:"slot_a", kind:"settle", target:"bookrun_old");
            done["nextToken"] = "bookshelf.next"; done["exitRequired"] = false;
            task.HandleFlashResponse(done, _ => { });
            Assert.False(posted[0].Value<bool>("requiresReconcile"));
            Assert.Equal("bookshelf.next", posted[0].Value<string>("nextToken"));
            task.HandleWebRequest("snapshot", Request("snapshot", "call.2", "bookshelf.next"));
            Assert.Equal("bookshelf.next", sent[1].Value<string>("token"));
            task.HandleWebRequest("commit", Request("commit", "call.3", "bookshelf.next", "play", "repair-campus"));
            Assert.Equal("bookshelfCommit", sent[2].Value<string>("action"));
        }

        [Fact]
        public void OriginalAccessRequiresExactCurrentEditingSnapshotAndIsRevokedOnWriteOrClose()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            Assert.False(task.CanOpenOriginal("bookshelf.panel.1", "bookshelf.test.1"));
            task.HandleWebRequest("snapshot", Request("snapshot"));
            var state = Response(sent[0], "editing", kind:null, target:null);
            state["operation"] = "snapshot"; state["inRun"] = false; state["pendingRun"] = ""; state["outcomePending"] = false;
            state["canSwitch"] = true;
            task.HandleFlashResponse(state, _ => {});
            Assert.True(task.CanOpenOriginal("bookshelf.panel.1", "bookshelf.test.1"));
            Assert.False(task.CanOpenOriginal("bookshelf.other", "bookshelf.test.1"));
            Assert.False(task.CanOpenOriginal("bookshelf.panel.1", "bookshelf.old"));
            task.HandleWebRequest("commit", Request("commit", "call.2"));
            Assert.False(task.CanOpenOriginal("bookshelf.panel.1", "bookshelf.test.1"));
            task.ClearPending(); Assert.False(task.CanOpenOriginal("bookshelf.panel.1", "bookshelf.test.1"));
            Assert.True(posted.Count == 1); // no original request reached the AS2 write protocol
        }

        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public void OriginalAccessSurvivesLateSnapshotFromPreviousPanel(bool malformed)
        {
            using var fixture = new SlotProfileFixture();
            var old = fixture.RequestSnapshot();
            var reopen = Request("snapshot", "call.2", "bookshelf.test.2");
            reopen["panelInstanceId"] = "bookshelf.panel.2";
            fixture.Task.HandleWebRequest("snapshot", reopen);
            var current = SlotProfileFixture.SnapshotResponse(fixture.Sent[1]);
            current["outcomePending"] = false;
            fixture.Task.HandleFlashResponse(current, null);

            old["outcomePending"] = false;
            if (malformed) old.Remove("phase");
            fixture.Task.HandleFlashResponse(old, null);

            Assert.True(fixture.Task.CanOpenOriginal("bookshelf.panel.2", "bookshelf.test.2"));
            Assert.False(fixture.Task.CanOpenOriginal("bookshelf.panel.1", "bookshelf.test.1"));
            Assert.Equal("bookshelf.panel.2", Assert.Single(fixture.Posted).Value<string>("panelInstanceId"));
        }

        [Theory]
        [InlineData("inRun")][InlineData("pendingRun")][InlineData("outcomePending")][InlineData("canSwitch")]
        public void OriginalAccessCannotBypassJourneyOrContextAdmission(string blocked)
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("snapshot", Request("snapshot"));
            var state = Response(sent[0], "editing", kind:null, target:null);
            state["operation"] = "snapshot"; state["inRun"] = blocked == "inRun";
            state["pendingRun"] = blocked == "pendingRun" ? "bookrun_previous" : "";
            state["outcomePending"] = blocked == "outcomePending"; state["canSwitch"] = blocked != "canSwitch";
            task.HandleFlashResponse(state, _ => {});
            Assert.False(task.CanOpenOriginal("bookshelf.panel.1", "bookshelf.test.1"));
        }

        [Theory]
        [InlineData("save_pending", "bookshelf.next")]
        [InlineData("applied", "bookshelf.test.1")]
        [InlineData("applied", "../forged")]
        public void SuccessorCannotBypassUnfinishedOrMalformedOperation(string phase, string next)
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit"));
            var response = Response(sent[0],phase); response["nextToken"] = next;
            task.HandleFlashResponse(response, _ => { });
            Assert.True(posted[0].Value<bool>("requiresReconcile"));
            Assert.Equal("malformed_response",posted[0].Value<string>("error"));
        }

        private static (JObject Parent, JObject Child) BuildActiveWastelandPair(string originSlot, string runSlot)
        {
            var route = new JArray("m0", "m1", "m2", "m3", "m4", "m5");
            var actor = new JObject { ["name"] = "独行者", ["level"] = 1, ["experience"] = 0 };
            var active = new JObject
            {
                ["v"] = 1, ["slot"] = runSlot, ["originSlot"] = originSlot, ["bookId"] = "wasteland-recruit",
                ["seed"] = 12345, ["startedAt"] = 1000, ["outcome"] = "active", ["debug"] = false, ["graduate"] = false,
                ["route"] = route.DeepClone(), ["actor"] = actor.DeepClone()
            };
            var parent = TestSaveData.BuildSnapshot("巡逻员", 17);
            parent["ext"] = new JObject { ["wastelandRecruit"] = new JObject { ["active"] = active } };
            var child = TestSaveData.BuildSnapshot("独行者", 1);
            child["ext"] = new JObject { ["bookRun"] = (JObject)active.DeepClone() };
            return (parent, child);
        }

        [Fact]
        public void WastelandStartAndDeleteUseLiveArchiveSlotWhenAgentSaveContextIsNull()
        {
            string previous = CF7Launcher.RagTerminal.AgentSaveContext.CurrentSlotKey;
            CF7Launcher.RagTerminal.AgentSaveContext.Clear();
            try
            {
                Assert.Null(CF7Launcher.RagTerminal.AgentSaveContext.CurrentSlotKey);

                // 1) wastelandRecruitStart (play) succeeds against live permanent ArchiveTask.LastActiveSlot.
                using (var startFixture = new SlotProfileFixture())
                {
                    startFixture.WriteSlot("slot_a", TestSaveData.BuildSnapshot("巡逻员", 17).ToString(Formatting.None));
                    startFixture.BindPermanentSlot("slot_a");
                    Assert.Equal("slot_a", startFixture.Archive.LastActiveSlot);

                    startFixture.Task.HandleWastelandRequest(RecruitStart("live.start"));
                    var commit = Assert.Single(startFixture.Sent);
                    Assert.Empty(startFixture.Posted);
                    Assert.Equal("bookshelfCommit", commit.Value<string>("action"));
                    Assert.Equal("play", commit.Value<string>("kind"));
                    Assert.Equal("wasteland-recruit", commit.Value<string>("target"));
                    Assert.StartsWith("bookrun_", commit.Value<string>("runSlot"));
                }

                // 2) wastelandRecruitDelete (settle) also resolves live permanent ArchiveTask.LastActiveSlot.
                using (var deleteFixture = new SlotProfileFixture())
                {
                    const string runSlot = "bookrun_0123456789abcdef01234567";
                    var (parent, child) = BuildActiveWastelandPair("slot_a", runSlot);
                    deleteFixture.WriteSlot("slot_a", parent.ToString(Formatting.None));
                    deleteFixture.WriteSlot(runSlot, child.ToString(Formatting.None));
                    deleteFixture.BindPermanentSlot("slot_a");
                    Assert.Equal("slot_a", deleteFixture.Archive.LastActiveSlot);

                    deleteFixture.Task.HandleWastelandDelete(new JObject
                    {
                        ["type"] = "panel", ["panel"] = "tasks", ["cmd"] = "wastelandRecruitDelete",
                        ["callId"] = "recruit.live.delete", ["panelInstanceId"] = "tasks.panel.1",
                        ["token"] = "bookshelf.recruit.live.delete", ["runSlot"] = runSlot
                    });
                    var commit = Assert.Single(deleteFixture.Sent);
                    Assert.Empty(deleteFixture.Posted);
                    Assert.Equal("bookshelfCommit", commit.Value<string>("action"));
                    Assert.Equal("settle", commit.Value<string>("kind"));
                    Assert.Equal(runSlot, commit.Value<string>("target"));
                }
            }
            finally
            {
                if (previous == null) CF7Launcher.RagTerminal.AgentSaveContext.Clear();
                else CF7Launcher.RagTerminal.AgentSaveContext.Set(previous);
            }
        }

        [Fact]
        public void WastelandStartAndDeleteRejectNestedBookRunSlotEvenWhenAgentSaveContextHasPermanentSlot()
        {
            string previous = CF7Launcher.RagTerminal.AgentSaveContext.CurrentSlotKey;
            CF7Launcher.RagTerminal.AgentSaveContext.Set("slot_a");
            try
            {
                const string runSlot = "bookrun_fedcba9876543210fedcba98";
                using var fixture = new SlotProfileFixture();
                var (parent, child) = BuildActiveWastelandPair("slot_a", runSlot);
                string parentJson = parent.ToString(Formatting.None);
                fixture.WriteSlot("slot_a", parentJson);
                fixture.WriteTransitionRevision("slot_a", parentJson, "op_enter_recruit");
                fixture.WriteSlot(runSlot, child.ToString(Formatting.None));
                var creds = fixture.BindPermanentSlot("slot_a");
                fixture.Archive.PrepareJsonTransition("checkpoint", "slot_a", runSlot, 1, "op_enter_recruit", creds.Value<string>("grant"));
                Assert.Equal(runSlot, fixture.Archive.LastActiveSlot);
                Assert.Equal("slot_a", CF7Launcher.RagTerminal.AgentSaveContext.CurrentSlotKey);

                fixture.Task.HandleWastelandRequest(RecruitStart("nested.start"));
                fixture.Task.HandleWastelandDelete(new JObject
                {
                    ["type"] = "panel", ["panel"] = "tasks", ["cmd"] = "wastelandRecruitDelete",
                    ["callId"] = "recruit.nested.delete", ["panelInstanceId"] = "tasks.panel.1",
                    ["token"] = "bookshelf.recruit.nested.delete", ["runSlot"] = runSlot
                });

                Assert.Empty(fixture.Sent);
                Assert.Equal(2, fixture.Posted.Count);
                Assert.All(fixture.Posted, reply =>
                {
                    Assert.Equal("tasks", reply.Value<string>("panel"));
                    Assert.False(reply.Value<bool>("success"));
                    Assert.Equal("invalid_owner", reply.Value<string>("error"));
                });
            }
            finally
            {
                if (previous == null) CF7Launcher.RagTerminal.AgentSaveContext.Clear();
                else CF7Launcher.RagTerminal.AgentSaveContext.Set(previous);
            }
        }

        [Fact]
        public void ProductionSocketConstructorEnablesBackgroundDispatch()
        {
            using var task = new BookshelfTask((XmlSocketServer)null);
            Assert.True(task.UsesBackgroundDispatch);
        }

        [Fact]
        public void SnapshotCatalogRunsOffCallerThreadAndDropsSupersededSnapshots()
        {
            var sent = new List<JObject>();
            var posted = new List<JObject>();
            var gate = new object();
            using var firstEntered = new ManualResetEventSlim(false);
            using var releaseFirst = new ManualResetEventSlim(false);
            using var secondSent = new ManualResetEventSlim(false);
            int calls = 0;

            using var task = new BookshelfTask(
                () => true,
                text =>
                {
                    lock (gate) sent.Add(Read(text));
                    secondSent.Set();
                    return true;
                },
                catalog: () =>
                {
                    int n = Interlocked.Increment(ref calls);
                    if (n == 1)
                    {
                        firstEntered.Set();
                        releaseFirst.Wait(5000);
                    }
                    return new JArray(new JObject { ["slot"] = "slot_a", ["name"] = "测试角色" });
                },
                resolve: _ => new JObject { ["version"] = "3.0" });
            task.SetPostToWeb(text => { lock (gate) posted.Add(Read(text)); });
            task.SetBackgroundDispatch(work => Task.Run(work));

            try
            {
                // S1 returns immediately on caller thread without holding _gate while Catalog() is blocked.
                task.HandleWebRequest("snapshot", Request("snapshot", "call.1", "bookshelf.test.1"));
                Assert.True(firstEntered.Wait(5000));
                Assert.False(task.IsReturning); // acquires _gate without blocking
                lock (gate) Assert.Empty(sent);

                // S2 supersedes S1 immediately and dispatches cleanly.
                task.HandleWebRequest("snapshot", Request("snapshot", "call.2", "bookshelf.test.2"));
                Assert.True(secondSent.Wait(5000));

                // Release slow S1; it must be dropped without sending a second command or error.
                releaseFirst.Set();
                Thread.Sleep(50);

                lock (gate)
                {
                    var only = Assert.Single(sent);
                    Assert.Equal("bookshelf.test.2", only.Value<string>("token"));
                    Assert.Empty(posted);
                }
            }
            finally
            {
                releaseFirst.Set();
            }
        }

        [Fact]
        public void FlashResponseProfileBuildRunsOffSocketThreadAndDropsSupersededResponses()
        {
            using var fixture = new SlotProfileFixture();
            fixture.WriteSlot("slot_a", TestSaveData.BuildSnapshot("巡逻员", 17).ToString(Formatting.None));
            using var firstProfileEntered = new ManualResetEventSlim(false);
            using var releaseFirstProfile = new ManualResetEventSlim(false);
            using var secondSent = new ManualResetEventSlim(false);
            using var secondPosted = new ManualResetEventSlim(false);
            int lookupCalls = 0;

            var sentSync = new List<JObject>();
            var postedSync = new List<JObject>();
            var gate = new object();
            using var task = new BookshelfTask(
                () => true,
                text =>
                {
                    var msg = Read(text);
                    lock (gate) sentSync.Add(msg);
                    if (msg.Value<string>("token") == "bookshelf.test.2") secondSent.Set();
                    return true;
                });
            task.SetSaveContext(new SaveResolutionContext(null, fixture.Archive, null));
            task.SetLastPlayedLookup(slot =>
            {
                if (Interlocked.Increment(ref lookupCalls) == 1)
                {
                    firstProfileEntered.Set();
                    releaseFirstProfile.Wait(5000);
                }
                return SlotProfileFixture.LastPlayed;
            });
            task.SetPostToWeb(text =>
            {
                var msg = Read(text);
                lock (gate) postedSync.Add(msg);
                if (msg.Value<string>("callId") == "call.2") secondPosted.Set();
            });
            task.SetBackgroundDispatch(work => Task.Run(work));

            try
            {
                // Dispatch S1 and wait for its catalog + Flash send.
                task.HandleWebRequest("snapshot", Request("snapshot", "call.1", "bookshelf.test.1"));
                var deadline = DateTime.UtcNow.AddSeconds(5);
                JObject firstWire = null;
                while (DateTime.UtcNow < deadline)
                {
                    lock (gate) { if (sentSync.Count >= 1) { firstWire = sentSync[0]; break; } }
                    Thread.Sleep(10);
                }
                Assert.NotNull(firstWire);

                // Feed S1 Flash response; HandleFlashResponse must return immediately without waiting for ReadSlotProfiles.
                bool respondCalled = false;
                task.HandleFlashResponse(SlotProfileFixture.SnapshotResponse(firstWire), _ => respondCalled = true);
                Assert.True(respondCalled);
                Assert.True(firstProfileEntered.Wait(5000));
                Assert.False(task.IsReturning); // _gate is NOT held by background profile build

                // S2 arrives while S1 is still building profiles, superseding S1 immediately.
                task.HandleWebRequest("snapshot", Request("snapshot", "call.2", "bookshelf.test.2"));
                releaseFirstProfile.Set();

                Assert.True(secondSent.Wait(5000));
                JObject secondWire;
                lock (gate) secondWire = sentSync[1];
                task.HandleFlashResponse(SlotProfileFixture.SnapshotResponse(secondWire), _ => { });
                Assert.True(secondPosted.Wait(5000));

                lock (gate)
                {
                    var onlyReply = Assert.Single(postedSync);
                    Assert.Equal("call.2", onlyReply.Value<string>("callId"));
                    Assert.Equal("巡逻员 Lv.17", onlyReply["slotProfiles"]?["slot_a"]?.Value<string>("mainProgress"));
                }
            }
            finally
            {
                releaseFirstProfile.Set();
            }
        }

        [Fact]
        public void LeeSnapshotPreservesReplySinkAcrossAsyncCatalogDispatch()
        {
            var sent = new List<JObject>();
            var posted = new List<JObject>();
            var gate = new object();
            using var sentReady = new ManualResetEventSlim(false);
            using var leeReady = new ManualResetEventSlim(false);
            JObject leeReply = null;

            using var task = new BookshelfTask(
                () => true,
                text =>
                {
                    lock (gate) sent.Add(Read(text));
                    sentReady.Set();
                    return true;
                },
                catalog: () => new JArray(new JObject { ["slot"] = "slot_a", ["name"] = "测试角色" }),
                resolve: _ => new JObject { ["version"] = "3.0" });
            task.SetPostToWeb(text => { lock (gate) posted.Add(Read(text)); });
            task.SetBackgroundDispatch(work => Task.Run(work));

            var req = Request("snapshot", "lee.async.1", "bookshelf.lee.1");
            req["panel"] = "intelligence";
            task.HandleLeeWebRequest("snapshot", req, text =>
            {
                leeReply = Read(text);
                leeReady.Set();
            });
            Assert.True(sentReady.Wait(5000));

            JObject wire;
            lock (gate) wire = Assert.Single(sent);
            task.HandleFlashResponse(SlotProfileFixture.SnapshotResponse(wire), null);
            Assert.True(leeReady.Wait(5000));

            Assert.NotNull(leeReply);
            Assert.Equal("intelligence", leeReply.Value<string>("panel"));
            Assert.True(leeReply.Value<bool>("success"));
            Assert.Empty(posted);
        }

        [Fact]
        public void ReadSlotProfilesHonorsGlobalSettingsJournalBlockReadOnly()
        {
            string root = Directory.CreateTempSubdirectory("cf7-bookshelf-journal-n2-").FullName;
            try
            {
                const string swf = @"C:\test-fixture\resources\fixture.swf";
                const string migratedSlot = "slot_healthy_migrated";
                const string legacySlot = "slot_healthy_legacy";
                var fpRoot = Path.Combine(root, "fp");
                var esRoot = Path.Combine(root, "tmp", "swf2es-dev", "profile", "SharedObjects");
                var fpJournalDir = Path.Combine(root, "fp-journal");
                var legacySavesDir = Path.Combine(root, "saves");
                Directory.CreateDirectory(fpJournalDir);
                Directory.CreateDirectory(legacySavesDir);

                var fp = new SolFileLocator(fpRoot);
                var es = new SolFileLocator(esRoot);
                var parser = new CountingSolParser();
                var store = new JsonSaveStore(SaveResolutionContext.SavesPath(root));
                var archive = new ArchiveTask(store);
                try
                {
                    // Create a healthy migrated slot BEFORE wiring LegacyImporter, plus a healthy legacy JSON slot.
                    var migratedSnap = TestSaveData.BuildSnapshot("坚韧队员", 25).ToString(Formatting.None);
                    var req = new JsonSaveRequest(migratedSlot, JsonSaveStore.NewSaveId(), 0, Guid.NewGuid().ToString("N"),
                        "create", "profile", 1, "", migratedSnap);
                    Assert.Equal("confirmed", store.Create(req, () => true).Status);

                    var legacySnap = TestSaveData.BuildSnapshot("旧档老兵", 14).ToString(Formatting.None);
                    File.WriteAllText(Path.Combine(legacySavesDir, legacySlot + ".json"), legacySnap, new System.Text.UTF8Encoding(false));

                    // Wire LegacyImporter and introduce a broken global SettingsWriteJournal (contexts.json without writer.lock, Codex N2).
                    var context = new SaveResolutionContext(fp, archive, swf, root);
                    archive.LegacyImporter = new LegacySaveImporter(context, fp, parser, es, fpJournalDir);
                    File.WriteAllText(Path.Combine(fpJournalDir, "contexts.json"), "{}", new System.Text.UTF8Encoding(false));

                    var profiles = archive.ReadSlotProfiles(new[] { (migratedSlot, "坚韧队员"), (legacySlot, "旧档老兵") }, null);
                    var migratedProfile = Assert.IsType<JObject>(profiles[migratedSlot]);
                    Assert.False(migratedProfile.Value<bool>("corrupt"));
                    Assert.Equal("坚韧队员 Lv.25", migratedProfile.Value<string>("mainProgress"));
                    var legacyProfile = Assert.IsType<JObject>(profiles[legacySlot]);
                    Assert.False(legacyProfile.Value<bool>("corrupt"));
                    Assert.Equal("旧档老兵 Lv.14", legacyProfile.Value<string>("mainProgress"));

                    // Also verify ListJsonRoles reports global settingsJournalError and omits saveToken.
                    JObject listResult = null;
                    using var done = new ManualResetEventSlim(false);
                    archive.ListJsonRoles(res => { listResult = res; done.Set(); });
                    Assert.True(done.Wait(5000));
                    Assert.Equal("legacy_journal_incomplete", listResult.Value<string>("settingsJournalError"));
                    var rows = ((JArray)listResult["slots"]).OfType<JObject>().ToDictionary(r => r.Value<string>("slot"), StringComparer.Ordinal);
                    Assert.Equal(2, rows.Count);
                    foreach (string s in new[] { migratedSlot, legacySlot })
                    {
                        Assert.False(rows[s].Value<bool>("corrupt"));
                        Assert.True(rows[s].Value<bool>("settingsJournalBlocked"));
                        Assert.Null(rows[s]["saveToken"]);
                    }
                    Assert.Equal("坚韧队员 Lv.25", rows[migratedSlot].Value<string>("mainProgress"));
                    Assert.Equal("旧档老兵 Lv.14", rows[legacySlot].Value<string>("mainProgress"));
                }
                finally
                {
                    Assert.True(archive.CloseJsonStore(10000));
                }
            }
            finally
            {
                Directory.Delete(root, recursive: true);
            }
        }
    }
}
