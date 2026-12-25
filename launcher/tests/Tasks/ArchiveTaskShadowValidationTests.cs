using System;
using System.IO;
using System.Text;
using System.Threading;
using CF7Launcher.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Tasks
{
    public class ArchiveTaskShadowValidationTests : IDisposable
    {
        private readonly string _projectRoot;
        private readonly ArchiveTask _archive;

        public ArchiveTaskShadowValidationTests()
        {
            _projectRoot = Path.Combine(Path.GetTempPath(), "cf7-archive-shadow-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(_projectRoot);
            Directory.CreateDirectory(Path.Combine(_projectRoot, "saves"));
            _archive = new ArchiveTask(_projectRoot);
        }

        public void Dispose()
        {
            try { if (Directory.Exists(_projectRoot)) Directory.Delete(_projectRoot, true); }
            catch { }
        }

        [Fact]
        public void Shadow_RejectsInvalidRuntimeSnapshot()
        {
            JObject invalid = BuildValidMydata();
            ((JArray)invalid["0"])[0] = JValue.CreateNull();

            JObject resp = SendShadow("cf7_agent_arena_calibration", invalid);

            Assert.False(resp.Value<bool>("success"));
            Assert.Equal("shadow_snapshot_invalid", resp.Value<string>("error"));
            Assert.False(File.Exists(Path.Combine(_projectRoot, "saves", "cf7_agent_arena_calibration.json")));
        }

        [Fact]
        public void Shadow_WritesValidRuntimeSnapshot()
        {
            JObject valid = BuildValidMydata();

            JObject resp = SendShadow("cf7_agent_arena_calibration", valid);

            Assert.True(resp.Value<bool>("success"));
            string path = Path.Combine(_projectRoot, "saves", "cf7_agent_arena_calibration.json");
            Assert.True(File.Exists(path));
            JObject written = JObject.Parse(File.ReadAllText(path, Encoding.UTF8));
            Assert.Equal("测试角色", (string)((JArray)written["0"])[0]);
        }

        [Theory]
        [InlineData("denied")]
        [InlineData("throw")]
        [InlineData("unavailable")]
        public void DeniedBookRunDeletionPreservesRecoveryFilesUntilRetry(string mode)
        {
            const string run = "bookrun_0123456789abcdef01234567";
            JObject parent = BuildValidMydata(), child = BuildValidMydata();
            parent["ext"] = new JObject { ["bookshelf"] = new JObject { ["lastRun"] = run, ["active"] = null } };
            child["ext"] = new JObject { ["bookRun"] = new JObject {
                ["slot"] = run, ["originSlot"] = "origin", ["outcome"] = "victory" } };
            string dir = Path.Combine(_projectRoot, "saves");
            string origin = Path.Combine(dir, "origin.json"), shadow = Path.Combine(dir, run + ".json");
            string backup = shadow + ".previous-" + new string('a', 32), temp = shadow + ".tmp-" + new string('b', 32);
            string maps = Directory.CreateDirectory(Path.Combine(dir, "book-checkpoints", run)).FullName;
            string checkpoint = Path.Combine(maps, "A07.ckpt"), foreign = Path.Combine(maps, "keep.txt");
            File.WriteAllText(origin, parent.ToString());
            File.WriteAllText(shadow, child.ToString());
            File.WriteAllText(backup, "backup"); File.WriteAllText(temp, "temp");
            File.WriteAllText(checkpoint, "first copy"); File.WriteAllText(foreign, "unrelated");
            var gate = new CF7Launcher.Save.SettingsRecoveryGate(null, null, _projectRoot, "test.swf", "unavailable");
            int calls = 0;
            _archive.SettingsWriteAdmission = slot => {
                if (slot != run) return true;
                calls++;
                if (mode == "throw") throw new IOException("unavailable");
                return mode == "unavailable" && gate.MayWrite(slot);
            };
            bool retired = _archive.TryRetireSettledBookRun("origin");
            Assert.Equal((false, false, true, true, true, true),
                (retired, _archive.IsTombstoned(run), File.Exists(shadow), File.Exists(backup),
                    File.Exists(temp), File.Exists(checkpoint)));
            Assert.True(calls > 0);
            Assert.False(_archive.IsTombstoned(run));
            Assert.Equal(child.ToString(), File.ReadAllText(shadow));
            Assert.Equal("backup", File.ReadAllText(backup));
            Assert.Equal("temp", File.ReadAllText(temp));
            Assert.Equal("first copy", File.ReadAllText(checkpoint));
            _archive.SettingsWriteAdmission = _ => true;
            Assert.True(_archive.TryRetireSettledBookRun("origin"));
            Assert.True(_archive.IsTombstoned(run));
            foreach (string path in new[] { shadow, backup, temp, checkpoint }) Assert.False(File.Exists(path));
            Assert.Equal("unrelated", File.ReadAllText(foreign));
            Assert.Equal(parent.ToString(), File.ReadAllText(origin));
            Assert.False(SendShadow(run, child).Value<bool>("success"));
        }

        [Fact]
        public void PendingRunDeletionDoesNotBlockAnotherSettledRunOrCommittedCleanup()
        {
            const string book = "bookrun_0123456789abcdef01234567", recruit = "bookrun_0123456789abcdef01234568";
            JObject parent = BuildValidMydata();
            parent["ext"] = new JObject {
                ["bookshelf"] = new JObject { ["lastRun"] = book, ["active"] = null },
                ["wastelandRecruit"] = new JObject { ["lastRun"] = recruit, ["active"] = null }
            };
            string dir = Path.Combine(_projectRoot, "saves");
            File.WriteAllText(Path.Combine(dir, "origin.json"), parent.ToString());
            foreach (string run in new[] { book, recruit })
            {
                JObject child = BuildValidMydata();
                child["ext"] = new JObject { ["bookRun"] = new JObject {
                    ["slot"] = run, ["originSlot"] = "origin", ["outcome"] = "retreat" } };
                File.WriteAllText(Path.Combine(dir, run + ".json"), child.ToString());
            }
            _archive.SettingsWriteAdmission = slot => slot != book;
            Assert.True(_archive.TryRetireSettledBookRun("origin"));
            Assert.False(_archive.IsTombstoned(book));
            Assert.True(File.Exists(Path.Combine(dir, book + ".json")));
            Assert.True(_archive.IsTombstoned(recruit));
            Assert.False(File.Exists(Path.Combine(dir, recruit + ".json")));
            string late = Path.Combine(dir, recruit + ".json.previous-" + new string('c', 32));
            File.WriteAllText(late, "leftover");
            _archive.SettingsWriteAdmission = _ => false;
            Assert.True(_archive.TryRetireSettledBookRun("origin"));
            Assert.False(File.Exists(late));
            Assert.True(File.Exists(Path.Combine(dir, book + ".json")));
            Assert.False(_archive.IsTombstoned(book));
        }

        [Theory]
        [InlineData("victory")]
        [InlineData("failure")]
        [InlineData("retreat")]
        [InlineData("abandoned")]
        public void ReceiptedBookRunIsRetiredAndLateShadowsCannotReviveIt(string outcome)
        {
            string run = "bookrun_0123456789abcdef01234567";
            JObject parent = BuildValidMydata(), child = BuildValidMydata();
            parent["ext"] = new JObject { ["bookshelf"] = new JObject { ["lastRun"] = run, ["active"] = null } };
            child["ext"] = new JObject { ["bookRun"] = new JObject { ["slot"] = run, ["originSlot"] = "origin", ["outcome"] = outcome } };
            string dir = Path.Combine(_projectRoot, "saves"), backup = Path.Combine(dir, run + ".json.previous-" + new string('a', 32));
            File.WriteAllText(Path.Combine(dir, "origin.json"), parent.ToString());
            File.WriteAllText(Path.Combine(dir, run + ".json"), child.ToString());
            File.WriteAllText(backup, "recovery copy");
            string unrelated = Path.Combine(dir, "origin.json.previous-" + new string('b', 32)); File.WriteAllText(unrelated, "keep");
            Assert.True(_archive.TryRetireSettledBookRun("origin"));
            Assert.True(_archive.IsTombstoned(run)); Assert.False(File.Exists(backup));
            Assert.False(File.Exists(Path.Combine(dir, run + ".json"))); Assert.True(File.Exists(unrelated));
            Assert.True(_archive.TryRetireSettledBookRun("origin"));
            Assert.False(SendShadow(run, child).Value<bool>("success"));
        }

        [Fact]
        public void RecruitRunIsRetiredIndependentlyOfUniversityActiveState()
        {
            string run = "bookrun_0123456789abcdef01234567";
            JObject parent = BuildValidMydata(), child = BuildValidMydata();
            parent["ext"] = new JObject {
                ["bookshelf"] = new JObject { ["active"] = new JObject { ["slot"] = "bookrun_university" } },
                ["wastelandRecruit"] = new JObject { ["lastRun"] = run, ["active"] = null }
            };
            child["ext"] = new JObject { ["bookRun"] = new JObject { ["slot"] = run, ["originSlot"] = "origin", ["outcome"] = "abandoned" } };
            string dir = Path.Combine(_projectRoot, "saves");
            File.WriteAllText(Path.Combine(dir, "origin.json"), parent.ToString());
            File.WriteAllText(Path.Combine(dir, run + ".json"), child.ToString());
            Assert.True(_archive.TryRetireSettledBookRun("origin"));
            Assert.True(_archive.IsTombstoned(run));
            Assert.False(File.Exists(Path.Combine(dir, run + ".json")));
            Assert.NotNull(parent["ext"]["bookshelf"]["active"]);
        }

        [Theory]
        [InlineData("pending")]
        [InlineData("active")]
        [InlineData("wrong_owner")]
        [InlineData("wrong_receipt")]
        [InlineData("corrupt_origin")]
        public void UnprovenBookRunRemainsRecoverable(string scenario)
        {
            string run = "bookrun_0123456789abcdef01234567";
            JObject parent = BuildValidMydata(), child = BuildValidMydata();
            parent["ext"] = new JObject { ["bookshelf"] = new JObject { ["lastRun"] = run, ["active"] = null } };
            child["ext"] = new JObject { ["bookRun"] = new JObject { ["slot"] = run, ["originSlot"] = "origin", ["outcome"] = "victory" } };
            if (scenario == "pending") parent["ext"]["bookshelf"]["active"] = new JObject { ["slot"] = run };
            if (scenario == "active") child["ext"]["bookRun"]["outcome"] = "active";
            if (scenario == "wrong_owner") child["ext"]["bookRun"]["originSlot"] = "another";
            if (scenario == "wrong_receipt") parent["ext"]["bookshelf"]["lastRun"] = "ordinary_player";
            if (scenario == "corrupt_origin") parent.Remove("inventory");
            string dir = Path.Combine(_projectRoot, "saves");
            File.WriteAllText(Path.Combine(dir, "origin.json"), parent.ToString());
            string childPath = Path.Combine(dir, run + ".json"); File.WriteAllText(childPath, child.ToString());
            string before = File.ReadAllText(childPath);
            Assert.False(_archive.TryRetireSettledBookRun("origin"));
            Assert.False(_archive.IsTombstoned(run)); Assert.Equal(before, File.ReadAllText(childPath));
        }

        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public void ExplicitCf6EndRetiresAnActiveWorkingCopyAndItsMapFiles(bool reloaded)
        {
            const string slot="bookrun_0123456789abcdef01234567", route="type61";
            JObject parent=BuildValidMydata(),child=BuildValidMydata();
            var record=new JObject { ["runId"]=slot,["bookId"]="cf6-sting",["routeId"]=route };
            var lane=new JObject { ["history"]=new JArray(record) };
            var routes=new JObject { ["cf6-sting."+route]=reloaded ? new JObject { ["reloaded"]=lane } : lane };
            parent["ext"]=new JObject { ["bookshelf"]=new JObject { ["lastRun"]=slot,["active"]=null,["routes"]=routes } };
            child["ext"]=new JObject { ["bookRun"]=new JObject { ["slot"]=slot,["originSlot"]="origin",
                ["bookId"]="cf6-sting",["routeId"]=route,["outcome"]="active" } };
            string dir=Path.Combine(_projectRoot,"saves");
            File.WriteAllText(Path.Combine(dir,"origin.json"),parent.ToString());
            File.WriteAllText(Path.Combine(dir,slot+".json"),child.ToString());
            string maps=Directory.CreateDirectory(Path.Combine(dir,"book-checkpoints",slot)).FullName;
            string owned=Path.Combine(maps,"A07.ckpt"), foreign=Path.Combine(maps,"keep.txt");
            File.WriteAllText(owned,"immutable");File.WriteAllText(foreign,"unrelated");
            Assert.True(_archive.TryRetireSettledBookRun("origin"));Assert.True(_archive.IsTombstoned(slot));
            Assert.False(File.Exists(owned));Assert.Equal("unrelated",File.ReadAllText(foreign));
            Assert.Throws<InvalidDataException>(()=>_archive.StoreCf6Checkpoint(new CF7Launcher.Save.Cf6CheckpointStore(_projectRoot),
                new JObject { ["slot"]=slot },new JObject()));
        }

        [Fact]
        public void QueuedCleanupRechecksTheChildJournalAfterEarlierAdmission()
        {
            const string slot = "bookrun_0123456789abcdef01234567";
            JObject parent = BuildValidMydata(), child = BuildValidMydata();
            parent["ext"] = new JObject { ["bookshelf"] = new JObject { ["lastRun"] = slot, ["active"] = null } };
            child["ext"] = new JObject { ["bookRun"] = new JObject {
                ["slot"] = slot, ["originSlot"] = "origin", ["outcome"] = "victory" } };
            string saves = Path.Combine(_projectRoot, "saves"), shadow = Path.Combine(saves, slot + ".json");
            File.WriteAllText(Path.Combine(saves, "origin.json"), parent.ToString());
            File.WriteAllText(shadow, child.ToString());

            string dir = Path.Combine(_projectRoot, "journal");
            using var journal = new CF7Launcher.Save.SettingsWriteJournal(dir);
            var gate = new CF7Launcher.Save.SettingsRecoveryGate(journal, null, _projectRoot, "test.swf");
            var context = gate.Context(slot);
            journal.Prepare(new CF7Launcher.Save.SettingsWriteIntent(context, "owner", "vm", "op", "base", 7,
                new string('a', 64)), "save.1");
            // Prepared-only recovery needs no SOL reader. Preflight once while both slots are writable.
            Assert.Equal("NotSent", (string)gate.Inspect(slot).Record["rootOperationState"]);
            Assert.True(gate.MayWrite(slot));
            string record = Path.Combine(dir, CF7Launcher.Save.SettingsCanonical.Digest(context.ContextId) + ".json");
            File.Move(record, record + ".offline");
            Assert.True(gate.MayWrite("origin"));
            Assert.False(gate.MayWrite(slot));
            int checks = 0;
            _archive.SettingsWriteAdmission = key => { if (key == slot) checks++; return gate.MayWrite(key); };
            _archive.QueueSettledBookRunCleanup("origin");
            // A valid, absent origin drains the same FIFO without retrying the tested slot.
            Assert.False(_archive.TryRetireSettledBookRun("absent"));
            Assert.True(checks > 0);
            Assert.False(_archive.IsTombstoned(slot));
            Assert.Equal(child.ToString(), File.ReadAllText(shadow));

            File.Move(record + ".offline", record);
            Assert.True(gate.MayWrite(slot));
            _archive.QueueSettledBookRunCleanup("origin");
            Assert.False(_archive.TryRetireSettledBookRun("absent"));
            Assert.True(_archive.IsTombstoned(slot));
            Assert.False(File.Exists(shadow));
        }

        private JObject SendShadow(string slot, JObject data)
        {
            JObject msg = new JObject();
            JObject payload = new JObject();
            payload["op"] = "shadow";
            payload["slot"] = slot;
            payload["data"] = data.ToString(Formatting.None);
            msg["payload"] = payload;

            string responseJson = null;
            using (ManualResetEventSlim done = new ManualResetEventSlim(false))
            {
                _archive.HandleAsync(msg, delegate(string r) { responseJson = r; done.Set(); });
                Assert.True(done.Wait(TimeSpan.FromSeconds(5)), "Timed out waiting for shadow response");
            }
            return JObject.Parse(responseJson);
        }

        private static JObject BuildValidMydata()
        {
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
            md["4"] = new JArray(new JArray(), 0);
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
    }
}
