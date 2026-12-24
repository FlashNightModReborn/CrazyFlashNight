using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using CF7Launcher.Save;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Save
{
    public class Cf6CheckpointStoreTests : IDisposable
    {
        private readonly string root = Path.Combine(Path.GetTempPath(), "cf6-checkpoint-" + Guid.NewGuid().ToString("N"));
        private const string Slot = "bookrun_0123456789abcdef01234567";
        public void Dispose() { if (Directory.Exists(root)) Directory.Delete(root, true); }

        private static JObject Enrollment(string route) => new() { ["bookId"]="cf6-sting", ["slot"]=Slot,
            ["originSlot"]="cf7_agent_checkpoint", ["routeId"]=route, ["seed"]=192, ["startedAt"]=1700000000000L };

        private static JObject Entry(JObject owner, string map, int balance = 30000)
        {
            var snapshot = SaveMigratorTests.BuildValidMydata();
            var run = (JObject)owner.DeepClone();
            run["outcome"]="active"; run["started"]=true; run["clockVersion"]=1; run["playTimeMs"]=68024;
            snapshot["ext"] = new JObject { ["bookRun"]=run, ["futureField"]=new JArray("2026-11-01T01:00:00Z", 3) };
            snapshot["0"][2]=balance;
            snapshot["inventory"]["装备栏"]=new JObject { ["刀"]=new JObject { ["name"]="光斧金牛" } };
            return new JObject { ["snapshot"]=snapshot, ["entry"]=new JObject { ["v"]=1, ["mapId"]=map,
                ["resources"]=new JObject { ["hp"]=21.5, ["mp"]=4, ["hpMax"]=300, ["mpMax"]=100 },
                ["taurusActive"]=true, ["cooldowns"]=new JArray(new JObject { ["key"]="weapon:shared", ["remainingSteps"]=6, ["totalSteps"]=22 }),
                ["emergency"]=new JObject { ["used"]=true, ["lastHp"]=21.5 } } };
        }

        // Create only the malformed middle image outside Capture. Its checksum is
        // correct, so a digest-only rejection cannot satisfy the regression.
        internal static JObject StageMalformedMiddleMap(string directory, string shape)
        {
            var owner = Enrollment("historical");
            var store = new Cf6CheckpointStore(directory);
            Assert.True(store.Capture(owner, Entry(owner, "A06")));
            Assert.True(store.Capture(owner, Entry(owner, "A08")));
            var body = Entry(owner, "A07");
            var snapshot = (JObject)body["snapshot"];
            switch (shape)
            {
                case "ext-null": snapshot["ext"] = JValue.CreateNull(); break;
                case "ext-number": snapshot["ext"] = 3; break;
                case "ext-array": snapshot["ext"] = new JArray(); break;
                case "version-object": snapshot["version"] = new JObject(); break;
                case "role-array": snapshot["0"][0] = new JArray(); break;
                case "gear-array": snapshot["inventory"]["装备栏"] = new JArray(); break;
                case "blade-null": snapshot["inventory"]["装备栏"]["刀"] = JValue.CreateNull(); break;
                case "blade-array": snapshot["inventory"]["装备栏"]["刀"] = new JArray(); break;
                default: throw new ArgumentException(nameof(shape));
            }
            string path = Path.Combine(directory, "saves", "book-checkpoints", Slot, "A07.ckpt");
            var payload = System.Text.Encoding.UTF8.GetBytes(body.ToString(Newtonsoft.Json.Formatting.None));
            var digest = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(payload));
            using var stream = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None);
            stream.Write(System.Text.Encoding.ASCII.GetBytes(digest + "\n"));
            stream.Write(payload);
            return owner;
        }

        [Theory]
        [InlineData("ext-null")]
        [InlineData("ext-number")]
        [InlineData("ext-array")]
        [InlineData("version-object")]
        [InlineData("role-array")]
        [InlineData("gear-array")]
        [InlineData("blade-null")]
        [InlineData("blade-array")]
        public void MalformedCheckpointOnlyHidesItsOwnMap(string shape)
        {
            var owner = StageMalformedMiddleMap(root, shape);
            string path = Path.Combine(root, "saves", "book-checkpoints", Slot, "A07.ckpt");
            var original = File.ReadAllBytes(path);
            var store = new Cf6CheckpointStore(root);
            Assert.Equal(new[] { "A06", "A08" }, store.List(owner).Values<string>());
            var error = Assert.Throws<InvalidDataException>(() => store.Read(owner, "A07"));
            Assert.Equal("CF6 checkpoint identity mismatch", error.Message);
            Assert.Throws<InvalidDataException>(() => store.Capture(owner, Entry(owner, "A07")));
            Assert.Equal(original, File.ReadAllBytes(path));
            foreach (string map in new[] { "A06", "A08" })
                Assert.True(JToken.DeepEquals(Entry(owner, map), store.Read(owner, map)));
        }

        [Fact]
        public void InactiveTaurusDoesNotRequireABlade()
        {
            var owner = Enrollment("historical");
            var body = Entry(owner, "A07");
            body["entry"]["taurusActive"] = false;
            body["snapshot"]["inventory"]["装备栏"]["刀"] = JValue.CreateNull();
            var store = new Cf6CheckpointStore(root);
            Assert.True(store.Capture(owner, body));
            Assert.True(JToken.DeepEquals(body, store.Read(owner, "A07")));
        }

        [Theory]
        [InlineData("historical")]
        [InlineData("type61")]
        public void EveryReachedMapSurvivesReopenAndRepeatedRewind(string route)
        {
            var store = new Cf6CheckpointStore(root); var owner=Enrollment(route);
            var maps=new[] {"TUTORIAL"}.Concat(Enumerable.Range(1,20).Select(i=>"A"+i.ToString("00"))).ToArray();
            foreach (string map in maps) Assert.True(store.Capture(owner,Entry(owner,map)));
            Assert.Equal(maps,store.List(owner).Values<string>());
            var original=Entry(owner,"A07");
            foreach (int changed in new[] { 0,99999 })
            {
                var opened=new Cf6CheckpointStore(root);
                var load=opened.Read(owner,"A07");
                Assert.True(JToken.DeepEquals(original,load));
                load["snapshot"]["0"][2]=changed;
                load["entry"]["resources"]["hp"]=1;
                Assert.False(opened.Capture(owner,load));
            }
            Assert.True(JToken.DeepEquals(original,new Cf6CheckpointStore(root).Read(owner,"A07")));
        }

        [Fact]
        public void PhysicalAmfNumberAndJsonIntegerBindTheSameRun()
        {
            var owner=Enrollment("historical");var body=Entry(owner,"A07");var store=new Cf6CheckpointStore(root);
            owner["seed"]=192.0;owner["startedAt"]=1700000000000.0;
            Assert.True(store.Capture(owner,body));Assert.True(JToken.DeepEquals(body,store.Read(owner,"A07")));
            owner["seed"]=192.5;Assert.Throws<InvalidDataException>(()=>store.Read(owner,"A07"));
            owner["seed"]="192";Assert.Throws<InvalidDataException>(()=>store.Read(owner,"A07"));
        }

        [Fact]
        public async Task ConcurrentFirstWritesPublishOnlyOneCompleteImage()
        {
            var owner=Enrollment("type61");
            var writes=Enumerable.Range(1,12).Select(i=>Task.Run(()=>new Cf6CheckpointStore(root).Capture(owner,Entry(owner,"A06",i)))).ToArray();
            Assert.Single((await Task.WhenAll(writes)).Where(v=>v));
            var read=new Cf6CheckpointStore(root).Read(owner,"A06");
            int balance=(int)read["snapshot"]["0"][2];Assert.InRange(balance,1,12);
            Assert.True(JToken.DeepEquals(Entry(owner,"A06",balance),read));
            AssertOnlyCheckpointAndRetire();
        }

        [Fact]
        public async Task IdenticalFirstWritesStillHaveOnlyOnePublisher()
        {
            var owner=Enrollment("historical");
            var writes=Enumerable.Range(0,12).Select(_=>Task.Run(()=>
                new Cf6CheckpointStore(root).Capture(owner,Entry(owner,"A06")))).ToArray();
            Assert.Single(await Task.WhenAll(writes), created=>created);
            Assert.True(JToken.DeepEquals(Entry(owner,"A06"),new Cf6CheckpointStore(root).Read(owner,"A06")));
            AssertOnlyCheckpointAndRetire();
        }

        [Fact]
        public void ArchiveRetainsTheFirstImageAndRejectsValidRetriesAfterSettlement()
        {
            var owner=Enrollment("type61");
            var body=Entry(owner,"A06");
            var archive=new CF7Launcher.Tasks.ArchiveTask(root);
            var store=new Cf6CheckpointStore(root);
            Assert.True(archive.StoreCf6Checkpoint(store,owner,body));
            Assert.False(archive.StoreCf6Checkpoint(store,owner,body));
            Assert.False(archive.StoreCf6Checkpoint(store,owner,Entry(owner,"A06",42)));
            Assert.True(JToken.DeepEquals(body,store.Read(owner,"A06")));

            string saves=Path.Combine(root,"saves"), origin=(string)owner["originSlot"];
            var parent=SaveMigratorTests.BuildValidMydata();
            parent["ext"]=new JObject { ["bookshelf"]=new JObject { ["lastRun"]=Slot,["active"]=null } };
            var child=(JObject)body["snapshot"].DeepClone();
            child["ext"]["bookRun"]["outcome"]="victory";
            File.WriteAllText(Path.Combine(saves,origin+".json"),parent.ToString());
            File.WriteAllText(Path.Combine(saves,Slot+".json"),child.ToString());
            Assert.True(archive.TryRetireSettledBookRun(origin));
            Assert.True(archive.IsTombstoned(Slot));
            string folder=Path.Combine(saves,"book-checkpoints",Slot);
            Assert.False(Directory.Exists(folder));
            Assert.Throws<InvalidDataException>(()=>archive.StoreCf6Checkpoint(store,owner,body));
            Assert.False(Directory.Exists(folder));
        }

        [Fact]
        public void CompetingRunsCannotClaimEachOthersCheckpoint()
        {
            var owner=Enrollment("historical");
            var other=Enrollment("type61");
            var store=new Cf6CheckpointStore(root);
            Assert.True(store.Capture(owner,Entry(owner,"A06")));
            Assert.Throws<InvalidDataException>(()=>store.Capture(other,Entry(other,"A06",42)));
            Assert.True(JToken.DeepEquals(Entry(owner,"A06"),store.Read(owner,"A06")));
            AssertOnlyCheckpointAndRetire();
        }

        [Fact]
        public void LockedCheckpointCannotProduceAValidRetryReceipt()
        {
            var owner=Enrollment("type61");
            var store=new Cf6CheckpointStore(root);
            Assert.True(store.Capture(owner,Entry(owner,"A06")));
            string path=Path.Combine(root,"saves","book-checkpoints",Slot,"A06.ckpt");
            using (new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.None))
                Assert.ThrowsAny<IOException>(()=>store.Capture(owner,Entry(owner,"A06",13)));
            Assert.True(JToken.DeepEquals(Entry(owner,"A06"),store.Read(owner,"A06")));
            AssertOnlyCheckpointAndRetire();
        }

        private void AssertOnlyCheckpointAndRetire()
        {
            string saves=Path.Combine(root,"saves"), dir=Path.Combine(saves,"book-checkpoints",Slot);
            Assert.Equal("A06.ckpt", Path.GetFileName(Assert.Single(Directory.GetFiles(dir))));
            Cf6CheckpointStore.Retire(saves,Slot);
            Assert.False(Directory.Exists(dir));
        }

        [Fact]
        public void CorruptOrForeignMapNeverReplacesAnEarlierConfirmedEntry()
        {
            var owner=Enrollment("historical");var store=new Cf6CheckpointStore(root);
            store.Capture(owner,Entry(owner,"A06"));store.Capture(owner,Entry(owner,"A07"));
            string path=Path.Combine(root,"saves","book-checkpoints",Slot,"A07.ckpt");
            var bytes=File.ReadAllBytes(path);bytes[bytes.Length-3]^=1;File.WriteAllBytes(path,bytes);
            Assert.Throws<InvalidDataException>(()=>store.Read(owner,"A07"));
            Assert.Throws<InvalidDataException>(()=>store.Capture(owner,Entry(owner,"A07")));
            Assert.Equal(new[]{"A06"},store.List(owner).Values<string>());
            Assert.Throws<InvalidDataException>(()=>store.Read(Enrollment("type61"),"A06"));
            Assert.Throws<InvalidDataException>(()=>store.Read(owner,"../A07"));
            var foreign=(JObject)owner.DeepClone();foreign["originSlot"]="someone_else";
            Assert.Throws<InvalidDataException>(()=>store.Read(foreign,"A06"));
            Assert.Throws<FileNotFoundException>(()=>store.Read(owner,"A08"));
            Assert.True(JToken.DeepEquals(Entry(owner,"A06"),store.Read(owner,"A06")));
        }

        [Fact]
        public void RejectsIncompleteSnapshotsAndImpossibleTaurus()
        {
            var owner=Enrollment("historical");var store=new Cf6CheckpointStore(root);
            foreach (Action<JObject> damage in new Action<JObject>[] {
                b=>b["snapshot"]["inventory"]=null, b=>b["entry"]["resources"]["hp"]=0,
                b=>b["entry"]["cooldowns"]=new JArray(), b=>b["entry"]["cooldowns"][0]["remainingSteps"]=23,
                b=>((JArray)b["entry"]["cooldowns"]).Add(b["entry"]["cooldowns"][0].DeepClone()),
                b=>b["snapshot"]["inventory"]["装备栏"]["刀"]["name"]="其他武器", b=>b["snapshot"]["ext"]["bookRun"]["seed"]=22 })
            { var body=Entry(owner,"A07");damage(body);Assert.Throws<InvalidDataException>(()=>store.Capture(owner,body)); }
            Assert.Empty(store.List(owner));
        }
    }
}
