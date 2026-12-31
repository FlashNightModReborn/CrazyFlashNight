using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using CF7Launcher.Guardian.Handlers;
using CF7Launcher.Tasks;
using CF7Launcher.Save;
using CF7Launcher.Tests.Save;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Tasks
{
    public class ArchiveTaskListFilterTests : IDisposable
    {
        private readonly string _projectRoot;
        private readonly string _savesDir;
        private readonly ArchiveTask _archive;

        public ArchiveTaskListFilterTests()
        {
            _projectRoot = Path.Combine(Path.GetTempPath(), "cf7-archive-list-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(_projectRoot);
            _savesDir = Path.Combine(_projectRoot, "saves");
            Directory.CreateDirectory(_savesDir);
            _archive = new ArchiveTask(new JsonSaveStore(SaveResolutionContext.SavesPath(_projectRoot)));
            var locator = new SolFileLocator(Path.Combine(_projectRoot, "fp"));
            var context = new SaveResolutionContext(locator, _archive, Path.Combine(_projectRoot, "fixture.swf"), _projectRoot);
            _archive.LegacyImporter = new LegacySaveImporter(context, locator, null,
                new SolFileLocator(Path.Combine(_projectRoot, "es")), Path.Combine(_projectRoot, "journal"));
        }

        public void Dispose()
        {
            Assert.True(_archive.CloseJsonStore(10000));
            try { if (Directory.Exists(_projectRoot)) Directory.Delete(_projectRoot, true); }
            catch { }
        }

        [Fact]
        public void List_ExcludesHiddenAndBackupFiles()
        {
            // 合法槽位
            WriteJson("test1.json", "{\"version\":\"3.0\"}");
            WriteJson("test2.json", "{\"version\":\"3.0\"}");

            // 隐藏文件（version marker / 备份目录前缀）
            WriteJson(".launcher-version-marker.json", "{\"v\":1}");
            WriteJson(".hidden.json", "{}");

            // 修复备份遗留（按 INV-4 正常应在 .repair-backups/ 下，但根目录如果出现也要排除）
            WriteJson("test1.broken-2026-04-29.json", "{}");
            WriteJson("test1.repair-2026-04-29.json", "{}");

            JArray slots = ListSlots();
            var slotNames = slots.Select(t => t.Value<string>("slot")).OrderBy(s => s).ToList();

            Assert.Equal(2, slotNames.Count);
            Assert.Contains("test1", slotNames);
            Assert.Contains("test2", slotNames);
            Assert.DoesNotContain("", slotNames);
            Assert.DoesNotContain(".launcher-version-marker", slotNames);
            Assert.DoesNotContain(".hidden", slotNames);
            Assert.DoesNotContain("test1.broken-2026-04-29", slotNames);
            Assert.DoesNotContain("test1.repair-2026-04-29", slotNames);
        }

        [Fact]
        public void List_TombstoneFilter_ExcludesHiddenTombstones()
        {
            // 合法 tombstone
            WriteJson("zombie.tombstone", "{\"deletedAt\":\"x\"}");
            // 异常 hidden
            WriteJson(".weird.tombstone", "{\"deletedAt\":\"y\"}");

            JArray slots = ListSlots();
            var slotNames = slots.Select(t => t.Value<string>("slot")).ToList();

            Assert.Single(slotNames);
            Assert.Equal("zombie", slotNames[0]);
            Assert.True(slots[0].Value<bool>("tombstoned"));
        }

        [Fact]
        public void List_EmptySavesDir_ReturnsEmptySlots()
        {
            JArray slots = ListSlots();
            Assert.Empty(slots);
        }

        [Fact]
        public void List_RepairBackupSubdir_NotEnumerated()
        {
            // 真实修复备份所在的子目录，里面的文件根本不应被 list 看到
            string backupDir = Path.Combine(_savesDir, ".repair-backups", "test1");
            Directory.CreateDirectory(backupDir);
            File.WriteAllText(
                Path.Combine(backupDir, "2026-04-29T12-00-00.broken.json"),
                "{}",
                new UTF8Encoding(false));

            // 一个合法槽位
            WriteJson("test1.json", "{\"version\":\"3.0\"}");

            JArray slots = ListSlots();
            var slotNames = slots.Select(t => t.Value<string>("slot")).ToList();

            Assert.Single(slotNames);
            Assert.Equal("test1", slotNames[0]);
        }

        [Fact]
        public void List_ProjectsStableSlotKeyDisplayNameAndCharacterName()
        {
            JObject snapshot = TestSaveData.BuildSnapshot("角色甲", 7);
            WriteJson("slot_a.json", snapshot.ToString(Formatting.None));
            string normalized;
            string error;
            Assert.True(_archive.SlotCatalog.TrySetDisplayName(
                "slot_a", " 一周目 ", out normalized, out error), error);

            JObject slot = (JObject)Assert.Single(ListSlots());
            Assert.Equal("slot_a", slot.Value<string>("slotKey"));
            Assert.Equal("slot_a", slot.Value<string>("slot"));
            Assert.Equal("一周目", slot.Value<string>("displayName"));
            Assert.Equal("角色甲", slot.Value<string>("characterName"));
            Assert.Equal("角色甲 Lv.7", slot.Value<string>("mainProgress"));
        }

        [Fact]
        public void List_ProjectsEquippedOutfitForBustWithoutInventoryOrTuningValues()
        {
            JObject snapshot = TestSaveData.BuildSnapshot("试装员", 12);
            snapshot["1"][0] = "男变装-基本脸型";
            snapshot["1"][1] = "发型-男式-Andy发型";
            snapshot["inventory"]["装备栏"] = new JObject
            {
                ["头部装备"] = new JObject { ["name"] = "钢盔", ["value"] = 11 },
                ["上装装备"] = new JObject { ["name"] = "剑圣胸甲", ["value"] = new JObject { ["level"] = 13 } },
                ["手部装备"] = new JObject { ["name"] = "剑圣手甲" },
                ["长枪"] = new JObject { ["name"] = "配枪" },
                ["手枪2"] = new JObject { ["name"] = "副手" },
                ["下装装备"] = new JObject { ["name"] = "工装裤" },
                ["脚部装备"] = new JObject { ["name"] = "棕色皮鞋" },
                ["其他"] = new JObject { ["name"] = "未穿戴" }
            };
            WriteJson("outfit.json", snapshot.ToString(Formatting.None));

            var look = (JObject)Assert.Single(ListSlots())["appearance"];
            var equipment = (JObject)look["equipment"];
            Assert.Equal("男变装-基本脸型", (string)look["face"]);
            Assert.Equal("发型-男式-Andy发型", (string)look["hair"]);
            Assert.Equal("钢盔", (string)equipment["head"]);
            Assert.Equal("剑圣手甲", (string)equipment["hand"]);
            Assert.Equal("配枪", (string)equipment["primary"]);
            Assert.Equal("副手", (string)equipment["secondary2"]);
            Assert.Equal("剑圣胸甲", (string)look["upper"]);
            Assert.Equal("工装裤", (string)look["lower"]);
            Assert.Equal("棕色皮鞋", (string)look["footwear"]);
            Assert.Equal(7, equipment.Count);
            Assert.All(equipment.Values(), token => Assert.Equal(JTokenType.String, token.Type));
        }

        [Fact]
        public void List_MixedCaseLegacyAliasUsesOnePhysicalRowBeforeAndAfterDelete()
        {
            const string key = "Patrol_A";
            WriteJson(key + ".json", TestSaveData.BuildSnapshot("巡逻员", 5).ToString(Formatting.None));
            WriteJson(".slot-display-names.json", "{\"v\":1,\"slots\":{\"PATROL_A\":{\"displayName\":\"夜巡\"}}}");
            var live = Assert.Single(ListSlots());
            Assert.Equal(key, (string)live["slot"]);
            Assert.Equal("夜巡", (string)live["displayName"]);
            Assert.True(_archive.SlotCatalog.TrySetDisplayName(key, "晚班", out _, out _));
            Assert.Single(_archive.SlotCatalog.ReadAll());
            var reviewed = _archive.AdmitJsonSlot(key, 0);
            _archive.DeleteJsonSlot(reviewed);
            var removed = Assert.Single(ListSlots());
            Assert.True((bool)removed["tombstoned"]);
            Assert.Equal(key, (string)removed["slot"]);
            Assert.Equal("晚班", (string)removed["displayName"]);
        }

        [Fact]
        public void List_MalformedMetadataFallsBackWithoutBlocking()
        {
            JObject snapshot = TestSaveData.BuildSnapshot("角色乙", 3);
            WriteJson("slot_b.json", snapshot.ToString(Formatting.None));
            WriteJson(".slot-display-names.json", "{ malformed");

            JObject slot = (JObject)Assert.Single(ListSlots());
            Assert.Equal("slot_b", slot.Value<string>("slotKey"));
            Assert.Equal("角色乙", slot.Value<string>("displayName"));
            Assert.Equal("角色乙", slot.Value<string>("characterName"));
            Assert.False(_archive.SlotExistsSync("metadata_ghost"));
        }

        [Fact]
        public void List_CatalogOnlyIdentityRemainsVisibleButCannotCreateOrLoad()
        {
            const string slotKey = "cf7_metadata_only";
            string normalized;
            string error;
            Assert.True(_archive.SlotCatalog.TrySetDisplayName(
                slotKey, "断线恢复槽位", out normalized, out error), error);
            Assert.False(File.Exists(Path.Combine(_savesDir, slotKey + ".json")));
            Assert.False(File.Exists(Path.Combine(_savesDir, slotKey + ".tombstone")));

            Assert.True(_archive.SlotExistsSync(slotKey));
            JObject slot = (JObject)Assert.Single(ListSlots());
            Assert.Equal(slotKey, slot.Value<string>("slotKey"));
            Assert.Equal(slotKey, slot.Value<string>("slot"));
            Assert.Equal("断线恢复槽位", slot.Value<string>("displayName"));
            Assert.True((bool)slot["corrupt"]);
            Assert.Throws<FileNotFoundException>(() => _archive.AdmitJsonSlot(slotKey, 0));

            string discovered;
            Assert.True(BootstrapCommandHelpers.TryReadDiscoveredSlotKey(
                new JObject { ["slot"] = slotKey },
                "slot",
                _archive,
                out discovered,
                out error), error);
            Assert.Equal(slotKey, discovered);
        }

        [Fact]
        public void List_PreservesDiscoveredLegacyStemLongerThanNewKeyLimit()
        {
            string legacy = new string('c', 64) + "_legacy";
            JObject snapshot = TestSaveData.BuildSnapshot("旧角色", 5);
            WriteJson(legacy + ".json", snapshot.ToString(Formatting.None));

            JObject slot = (JObject)Assert.Single(ListSlots());
            Assert.Equal(legacy, slot.Value<string>("slotKey"));
            Assert.Equal(legacy, slot.Value<string>("slot"));
            Assert.Equal("旧角色", slot.Value<string>("displayName"));
        }

        [Theory]
        [InlineData(false, false)]
        [InlineData(false, true)]
        [InlineData(true, false)]
        public async System.Threading.Tasks.Task DamagedHistoryDoesNotHideAHeadOrAuthorizeReplacement(bool wholeHistory, bool deleted)
        {
            string slot = new string('a', 48);
            WriteJson(slot + ".json", TestSaveData.BuildSnapshot("甲", 5).ToString(Formatting.None));
            WriteJson("other.json", TestSaveData.BuildSnapshot("乙", 7).ToString(Formatting.None));
            var first = _archive.AdmitJsonSlot(slot, 0);
            var current = _archive.ApplyJsonEdit(slot, first.Digest, first.Data);
            var offer = _archive.OfferJsonHistory(slot);
            Assert.Single((JArray)offer["versions"]);
            if (deleted)
            {
                _archive.DeleteJsonSlot(current);
                current = _archive.PreviewJsonSlot(slot, true).Current;
                Assert.True(current.Deleted);
            }
            string head = Path.Combine(_archive.SavesDir, slot + ".json");
            byte[] bytes = File.ReadAllBytes(head);
            string history = Path.Combine(_archive.SavesDir, ".history");
            string blocked = wholeHistory ? history : Path.Combine(history, slot);
            Directory.Move(blocked, Path.Combine(_projectRoot, "kept"));
            File.WriteAllText(blocked, "occupied");

            var rows = ListSlots();
            var broken = rows.Single(row => (string)row["slot"] == slot);
            Assert.True((bool)broken["corrupt"]);
            Assert.Null(broken["saveToken"]);
            if (!wholeHistory) Assert.False((bool)rows.Single(row => (string)row["slot"] == "other")["corrupt"]);
            var request = new JObject { ["slot"] = slot, ["requestId"] = 7, ["ticket"] = offer["ticket"],
                ["version"] = 0, ["saveToken"] = current.Digest, ["data"] = first.Data };
            Assert.False(BootstrapCommandHelpers.TryReadDiscoveredSlotKey(request, "slot", _archive,
                out _, out string error));
            Assert.Equal("save_review_required", error);
            Assert.True(BootstrapCommandHelpers.TryReadSlotKey(request, "slot", out string found, out _));
            Assert.Equal(slot, found);
            Assert.Throws<InvalidDataException>(() => _archive.AdmitJsonSlot(slot, 0));
            Assert.Throws<InvalidDataException>(() => _archive.AdmitJsonSlot(slot, 0, true));
            Assert.Throws<InvalidDataException>(() => _archive.InspectRebuild(slot, current.Digest));
            foreach (string cmd in new[] { "load_raw", "load", "history_list", "history_restore", "delete", "save" })
            {
                var done = new System.Threading.Tasks.TaskCompletionSource<JObject>(
                    System.Threading.Tasks.TaskCreationOptions.RunContinuationsAsynchronously);
                _archive.DispatchJsonMaintenance(cmd, request, done.SetResult);
                var result = await done.Task.WaitAsync(TimeSpan.FromSeconds(10));
                var reply = BootstrapCommandHelpers.BuildSlotReply(request, cmd + "_resp", result);
                Assert.Equal(slot, (string)reply["slot"]);
                Assert.Equal(7, (int)reply["requestId"]);
                if (cmd == "load_raw" && !deleted)
                {
                    Assert.True((bool)reply["ok"]);
                    Assert.Equal(bytes, Encoding.UTF8.GetBytes((string)reply["data"]));
                }
                else
                {
                    Assert.False((bool)reply["ok"]);
                    Assert.Equal("save_review_required", (string)reply["error"]);
                }
            }
            Assert.Equal(bytes, File.ReadAllBytes(head));
            Assert.Equal("occupied", File.ReadAllText(blocked));
        }

        [Fact]
        public void InaccessibleHistoryWithoutAHeadNeverMeansAnEmptySlot()
        {
            const string slot = "cf7_agent_occupied";
            var message = new JObject { ["slot"] = slot, ["requestId"] = 11 };
            Assert.False(BootstrapCommandHelpers.TryReadDiscoveredSlotKey(message, "slot", _archive,
                out _, out string missing));
            Assert.Equal("slot_not_found", missing);
            var history = Directory.CreateDirectory(Path.Combine(_archive.SavesDir, ".history"));
            File.WriteAllText(Path.Combine(history.FullName, slot), "occupied");
            Directory.CreateDirectory(Path.Combine(history.FullName, ".hidden"));
            Directory.CreateDirectory(Path.Combine(history.FullName, "bookrun_" + new string('a', 24)));
            Directory.CreateDirectory(Path.Combine(history.FullName, "lost_head"));
            var lost = Assert.Single(ListSlots());
            Assert.Equal("lost_head", (string)lost["slot"]);
            Assert.True((bool)lost["corrupt"]);
            Assert.False(BootstrapCommandHelpers.TryReadDiscoveredSlotKey(message, "slot", _archive,
                out _, out string error));
            Assert.Equal("save_review_required", error);
            var reply = BootstrapCommandHelpers.BuildSlotReply(message, "start_game_resp",
                new JObject { ["success"] = false, ["error"] = error });
            Assert.False((bool)reply["ok"]);
            Assert.Equal(slot, (string)reply["slot"]);
            Assert.Equal(11, (int)reply["requestId"]);
            Assert.Throws<InvalidDataException>(() => _archive.SlotExistsSync(slot));
            Assert.Throws<InvalidDataException>(() => _archive.AdmitJsonSlot(slot, 0, true));
            Assert.False(File.Exists(Path.Combine(_archive.SavesDir, slot + ".json")));
        }

        private void WriteJson(string fileName, string content)
        {
            File.WriteAllText(Path.Combine(_savesDir, fileName), content, new UTF8Encoding(false));
            if (fileName == SaveSlotCatalog.FileName) _archive.LegacyImporter.ImportDisplayNames(_archive.SlotCatalog);
        }

        private JArray ListSlots()
        {
            var result = new System.Threading.Tasks.TaskCompletionSource<JObject>();
            _archive.ListJsonRoles(result.SetResult);
            var rows = result.Task.WaitAsync(TimeSpan.FromSeconds(10)).GetAwaiter().GetResult();
            Assert.True((bool)rows["success"]);
            return (JArray)rows["slots"];
        }
    }
}
