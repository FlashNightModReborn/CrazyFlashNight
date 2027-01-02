using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using CF7Launcher.Save;
using CF7Launcher.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Save;

public sealed class Stage3AuthoritySymmetryTests : IDisposable
{
    private const string Slot = "crazyflasher7_stage3";
    private const string RunSlot = "bookrun_abcdef0123456789abcdef01";
    private const string Swf = @"C:\test-fixture\resources\fixture.swf";

    private readonly string _root = Directory.CreateTempSubdirectory("cf7-stage3-").FullName;
    private string Legacy => SaveResolutionContext.LegacyPath(_root);
    private string Saves => SaveResolutionContext.SavesPath(_root);
    private string Profile => Path.Combine(_root, "tmp", "swf2es-dev", "profile");
    private string Journal => Path.Combine(_root, "isolated-fp-journal");
    private string OldJson => Path.Combine(Legacy, Slot + ".json");
    private string Primary => Path.Combine(Saves, Slot + ".json");

    private JsonSaveStore _store;
    private ArchiveTask _archive;

    private sealed class JsonSolParser : ISolParser
    {
        public SolParseResult Parse(string path) => new()
        {
            ReturnCode = SolParseResult.RC_OK,
            Data = JObject.Parse(File.ReadAllText(path))
        };
    }

    public Stage3AuthoritySymmetryTests() => Open();

    private void Open()
    {
        var fp = new SolFileLocator(Path.Combine(_root, "fp"));
        var es = new SolFileLocator(Path.Combine(Profile, "SharedObjects"));
        _store = new JsonSaveStore(Saves);
        _archive = new ArchiveTask(_store);
        var context = new SaveResolutionContext(fp, _archive, Swf, _root);
        _archive.LegacyImporter = new LegacySaveImporter(context, fp, new JsonSolParser(), es, Journal);
    }

    public void Dispose()
    {
        try { _archive?.CloseJsonStore(10000); } catch { }
        try { if (Directory.Exists(_root)) Directory.Delete(_root, true); } catch { }
    }

    private static JObject Game(int xp = 100)
    {
        var data = SaveMigratorTests.BuildValidMydata();
        data["0"][4] = xp;
        data["ext"] = new JObject { ["bookshelf"] = new JObject { ["lastNote"] = "clean" } };
        return data;
    }

    private static void WriteJson(string file, JObject data)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(file));
        File.WriteAllText(file, data.ToString(Formatting.None), new UTF8Encoding(false));
    }

    [Fact]
    public void GateA_LivePublishFailClosesOnRealLegacyDriftWhileAllowingHarmlessCacheEviction()
    {
        WriteJson(OldJson, Game(100));
        var admitted = _archive.AdmitJsonSlot(Slot, 0);
        Assert.Equal(1, admitted.Rev);

        // Harmless cache eviction (deleting legacy JSON after .legacy-originals backup exists)
        // keeps live Commit and subsequent cold Read() passing (WriteAccepted => ColdAdmit).
        File.Delete(OldJson);
        var afterEvict = admitted.BusinessData();
        afterEvict["0"][4] = 200;
        var evictCommit = admitted.Request with
        {
            BaseRev = 1,
            CommitId = "live.commit.2",
            Kind = "manual",
            OperationId = "op.live.2",
            Data = afterEvict.ToString(Formatting.None)
        };
        var evictRes = _store.Commit(evictCommit, () => true);
        Assert.Equal("confirmed", evictRes.Status);
        Assert.Equal(2, evictRes.Rev);
        Assert.Equal(2, _store.Read(Slot).Rev);

        // Real external legacy modification fails closed in BeforePublish (no WriteAccepted => ColdAdmit break).
        WriteJson(OldJson, Game(999));
        var driftedData = afterEvict;
        driftedData["0"][4] = 250;
        var driftedCommit = evictCommit with
        {
            BaseRev = 2,
            CommitId = "live.commit.3",
            Kind = "manual",
            OperationId = "op.live.3",
            Data = driftedData.ToString(Formatting.None)
        };
        var driftedRes = _store.Commit(driftedCommit, () => true);
        Assert.NotEqual("confirmed", driftedRes.Status);
        Assert.Equal("legacy_source_changed", Assert.Throws<InvalidDataException>(() => _store.Read(Slot)).Message);
        Assert.Equal("legacy_source_changed", Assert.Throws<InvalidDataException>(() => _archive.AdmitJsonSlot(Slot, 0)).Message);

        // First-time Create (prior == null) with drifted legacy source also refuses publication.
        string freshSlot = "crazyflasher7_stage3_fresh";
        _store.LegacySourceMatches = (s, _, committed) => s != freshSlot || committed;
        var create = new JsonSaveRequest(freshSlot, JsonSaveStore.NewSaveId(), 0, "first.1",
            "create", "op.create", 1, "", Game(10).ToString(Formatting.None));
        var createRes = _store.Create(create, () => true);
        Assert.NotEqual("confirmed", createRes.Status);
        Assert.False(File.Exists(Path.Combine(Saves, freshSlot + ".json")));
    }

    [Fact]
    public void QuarantinedItems_HostRejectsNonArrayShapesMatchingAS2Contract()
    {
        var withObject = Game(120);
        withObject["ext"]["quarantinedItems"] = new JObject { ["bad"] = 1 };
        Assert.False(SaveMigrator.ValidateResolvedSnapshot(withObject));

        var withString = Game(120);
        withString["ext"]["quarantinedItems"] = "corrupt";
        Assert.False(SaveMigrator.ValidateResolvedSnapshot(withString));

        var withArray = Game(120);
        withArray["ext"]["quarantinedItems"] = new JArray
        {
            new JObject { ["v"] = 1, ["bag"] = "背包", ["slot"] = "0", ["reason"] = "item_unavailable", ["raw"] = new JObject { ["name"] = "已下线道具", ["value"] = 1 } }
        };
        Assert.True(SaveMigrator.ValidateResolvedSnapshot(withArray));

        var createBad = new JsonSaveRequest(Slot, JsonSaveStore.NewSaveId(), 0, "q.1", "create",
            "op.q.1", 1, "", withObject.ToString(Formatting.None));
        var res = _store.Create(createBad, () => true);
        Assert.Equal("not_committed", res.Status);
        Assert.Equal("invalid_request", res.Error);
    }

    [Fact]
    public void WastelandSkillsEmptyArray_DecodeAcceptsLegacyPublishedProofWhileLiveWriteRequiresObject()
    {
        var legacySkills = Game(180);
        legacySkills["ext"]["bookRun"] = new JObject
        {
            ["bookId"] = "wasteland-recruit",
            ["slot"] = RunSlot,
            ["originSlot"] = Slot,
            ["actor"] = new JObject { ["skills"] = new JArray() }
        };
        legacySkills["ext"]["wastelandRecruit"] = new JObject
        {
            ["v"] = 1,
            ["active"] = new JObject
            {
                ["bookId"] = "wasteland-recruit",
                ["slot"] = RunSlot,
                ["originSlot"] = Slot,
                ["actor"] = new JObject { ["skills"] = new JArray() }
            },
            ["graduates"] = new JArray
            {
                new JObject { ["id"] = "wasteland:g1", ["skills"] = new JArray() }
            }
        };

        // Live write validation still requires canonical JObject (not empty JArray).
        Assert.False(SaveMigrator.ValidateResolvedSnapshot(legacySkills));
        Assert.True(SaveMigrator.ValidateResolvedSnapshot(legacySkills, allowLegacyEmptyWastelandSkills: true));

        // Build an exact pre-existing HEAD slots-v1 file on disk with skills: [] and verify Decode succeeds.
        string saveId = JsonSaveStore.NewSaveId();
        string dataJson = legacySkills.ToString(Formatting.None);
        var header = new JObject
        {
            ["slot"] = Slot,
            ["saveId"] = saveId,
            ["baseRev"] = 0L,
            ["commitId"] = "legacy.head.1",
            ["kind"] = "create",
            ["operationId"] = "op.legacy.1",
            ["attempt"] = 1L,
            ["v"] = 1,
            ["rev"] = 1L,
            ["patch"] = ""
        };
        string digest = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(
            new UTF8Encoding(false).GetBytes(header.ToString(Formatting.None) + dataJson)));
        header["digest"] = digest;
        string rawFile = "{\"_store\":" + header.ToString(Formatting.None) + "," + dataJson[1..];
        Directory.CreateDirectory(Saves);
        File.WriteAllText(Primary, rawFile, new UTF8Encoding(false));

        var decoded = _store.Read(Slot);
        Assert.Equal(1, decoded.Rev);
        Assert.Equal(digest, decoded.Digest);

        // Non-empty array in skills must STILL fail closed on both Decode and live write.
        legacySkills["ext"]["bookRun"]["actor"]["skills"] = new JArray("bad");
        Assert.False(SaveMigrator.ValidateResolvedSnapshot(legacySkills, allowLegacyEmptyWastelandSkills: true));
    }

    [Fact]
    public void LiveFffdPrimary_CanListAndRestoreCleanPreCorruptionHistoryEvenWhenBookSectionDamaged()
    {
        var clean = Game(120);
        var create = new JsonSaveRequest(Slot, JsonSaveStore.NewSaveId(), 0, "c.1", "create",
            "op.1", 1, "", clean.ToString(Formatting.None));
        Assert.Equal("confirmed", _store.Create(create, () => true).Status);
        var rev1 = _store.Read(Slot);

        var damaged = Game(150);
        damaged["ext"]["bookshelf"]["lastNote"] = "书架记录\uFFFD损坏";
        var corruptCommit = create with
        {
            BaseRev = 1,
            CommitId = "c.2",
            Kind = "manual",
            OperationId = "op.2",
            Data = damaged.ToString(Formatting.None)
        };
        Assert.Equal("confirmed", _store.Commit(corruptCommit, () => true).Status);
        var rev2 = _store.Read(Slot);

        // Live U+FFFD primary can still list and restore clean rev1 via ListJsonHistory & RestoreJsonSlot.
        var history = _archive.ListJsonHistory(rev2);
        Assert.Contains(rev1, history);

        var restored = _archive.RestoreJsonSlot(rev2, rev1);
        Assert.Equal(3, restored.Rev);
        Assert.Equal(120, (int)restored.BusinessData()["0"][4]);
        Assert.Equal(0, SaveCorruptionScanner.Scan(restored.BusinessData()).Total);

        // Restoring the damaged rev2 back onto clean rev3 remains strictly blocked.
        Assert.DoesNotContain(rev2, _archive.ListJsonHistory(restored));
        Assert.Throws<InvalidDataException>(() => _archive.RestoreJsonSlot(restored, rev2));
    }

    [Fact]
    public void LiveFffdPrimary_WithIntactActiveBookRunStillRefusesHistoryRestore()
    {
        var clean = Game(120);
        var create = new JsonSaveRequest(Slot, JsonSaveStore.NewSaveId(), 0, "c.1", "create",
            "op.1", 1, "", clean.ToString(Formatting.None));
        Assert.Equal("confirmed", _store.Create(create, () => true).Status);
        var rev1 = _store.Read(Slot);

        var activeWithFffdName = Game(150);
        activeWithFffdName["0"][0] = "角色\uFFFD名";
        activeWithFffdName["ext"]["wastelandRecruit"] = new JObject
        {
            ["v"] = 1,
            ["active"] = new JObject
            {
                ["v"] = 2,
                ["bookId"] = "wasteland-recruit",
                ["slot"] = RunSlot,
                ["originSlot"] = Slot,
                ["seed"] = 42,
                ["startedAt"] = 1750000000000L,
                ["outcome"] = "active"
            }
        };
        var commit = create with
        {
            BaseRev = 1,
            CommitId = "c.2",
            Kind = "manual",
            OperationId = "op.2",
            Data = activeWithFffdName.ToString(Formatting.None)
        };
        Assert.Equal("confirmed", _store.Commit(commit, () => true).Status);
        var rev2 = _store.Read(Slot);

        Assert.Empty(_archive.ListJsonHistory(rev2));
        Assert.Throws<InvalidOperationException>(() => _archive.RestoreJsonSlot(rev2, rev1));
    }

    [Fact]
    public void WastelandDelete_SendsAllowAbandonOnGraduateRejectAndSettlementAcceptsZeroRewardVictoryAbandon()
    {
        var sent = new List<JObject>();
        var posted = new List<JObject>();
        string previous = CF7Launcher.RagTerminal.AgentSaveContext.CurrentSlotKey;
        CF7Launcher.RagTerminal.AgentSaveContext.Set("slot_a");
        var active = new JObject
        {
            ["slot"] = RunSlot,
            ["originSlot"] = "slot_a",
            ["bookId"] = "wasteland-recruit",
            ["outcome"] = "active"
        };
        var child = Game(500);
        child["ext"]["bookRun"] = new JObject
        {
            ["slot"] = RunSlot,
            ["originSlot"] = "slot_a",
            ["bookId"] = "wasteland-recruit",
            ["outcome"] = "victory",
            ["graduate"] = true,
            ["graduateLevel"] = 20
        };
        try
        {
            using var task = new BookshelfTask(
                () => true,
                raw =>
                {
                    sent.Add(JObject.Parse(raw.TrimEnd('\0')));
                    return true;
                },
                15000,
                () => new JArray(),
                slot => slot == "slot_a"
                    ? new JObject { ["version"] = "3.0", ["ext"] = new JObject { ["wastelandRecruit"] = new JObject { ["active"] = active } } }
                    : child);
            task.SetPostToWeb(msg => posted.Add(JObject.Parse(msg)));

            // HandleWastelandDelete forwards allowAbandonOnGraduateReject: true on settle.
            task.HandleWastelandDelete(new JObject
            {
                ["type"] = "panel",
                ["panel"] = "tasks",
                ["cmd"] = "wastelandRecruitDelete",
                ["callId"] = "recruit.del.force",
                ["panelInstanceId"] = "tasks.panel.1",
                ["token"] = "bookshelf.recruit.force",
                ["runSlot"] = RunSlot
            });
            Assert.Single(sent);
            Assert.Equal("settle", sent[0].Value<string>("kind"));
            Assert.True(sent[0].Value<bool>("allowAbandonOnGraduateReject"));

            // Arbitrary non-recruit bookshelf web request cannot smuggle allowAbandonOnGraduateReject: true.
            task.HandleWebRequest("commit", new JObject
            {
                ["type"] = "panel",
                ["panel"] = "bookshelf",
                ["domain"] = "bookshelf",
                ["cmd"] = "commit",
                ["callId"] = "bookshelf.forged.force",
                ["panelInstanceId"] = "bookshelf.panel.1",
                ["payload"] = new JObject
                {
                    ["v"] = 1,
                    ["token"] = "bookshelf.forged.1",
                    ["kind"] = "settle",
                    ["target"] = RunSlot,
                    ["allowAbandonOnGraduateReject"] = true
                }
            });
            Assert.Single(sent);
            Assert.Equal("invalid_payload", posted.Last().Value<string>("error"));
        }
        finally
        {
            if (previous == null) CF7Launcher.RagTerminal.AgentSaveContext.Clear();
            else CF7Launcher.RagTerminal.AgentSaveContext.Set(previous);
        }

        // JsonRole.VerifySettlement accepts zero-SP forced abandon of a wasteland victory child,
        // while rejecting any positive SP reward or forged victory on an active child.
        var forcedAbandonReceipt = new JObject
        {
            ["bookId"] = "wasteland-recruit",
            ["runId"] = RunSlot,
            ["outcome"] = "abandoned",
            ["sp"] = 0,
            ["reason"] = "incomplete"
        };
        JsonRole.VerifySettlement("slot_a", forcedAbandonReceipt, child);

        var inflatedReceipt = (JObject)forcedAbandonReceipt.DeepClone();
        inflatedReceipt["sp"] = 10;
        Assert.Throws<InvalidDataException>(() => JsonRole.VerifySettlement("slot_a", inflatedReceipt, child));

        var activeChild = (JObject)child.DeepClone();
        activeChild["ext"]["bookRun"]["outcome"] = "active";
        var forgedVictory = new JObject
        {
            ["bookId"] = "wasteland-recruit",
            ["runId"] = RunSlot,
            ["outcome"] = "victory",
            ["sp"] = 0
        };
        Assert.Throws<InvalidDataException>(() => JsonRole.VerifySettlement("slot_a", forgedVictory, activeChild));
    }

    [Fact]
    public void StoreProof_RemainsByteExactOnWhitespaceOrKeyReorder()
    {
        var create = new JsonSaveRequest(Slot, JsonSaveStore.NewSaveId(), 0, "c.1", "create",
            "op.1", 1, "", Game(100).ToString(Formatting.None));
        Assert.Equal("confirmed", _store.Create(create, () => true).Status);
        Assert.Equal(1, _store.Read(Slot).Rev);

        // Pretty-printing the file on disk must fail byte-exact _store header verification,
        // and adding whitespace only in the business payload must fail byte-exact proof verification.
        string raw = File.ReadAllText(Primary);
        string pretty = JObject.Parse(raw).ToString(Formatting.Indented);
        File.WriteAllText(Primary, pretty, new UTF8Encoding(false));
        Assert.Equal("invalid_header", Assert.Throws<InvalidDataException>(() => _store.Read(Slot)).Message);

        int versionIdx = raw.IndexOf(",\"version\":\"3.0\"", StringComparison.Ordinal);
        Assert.True(versionIdx > 0);
        string spacedBody = raw.Insert(versionIdx + 1, " ");
        File.WriteAllText(Primary, spacedBody, new UTF8Encoding(false));
        Assert.Equal("invalid_proof", Assert.Throws<InvalidDataException>(() => _store.Read(Slot)).Message);
    }
}
