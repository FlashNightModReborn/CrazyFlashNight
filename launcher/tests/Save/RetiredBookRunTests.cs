using System;
using System.IO;
using System.Linq;
using CF7Launcher.Save;
using CF7Launcher.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Save;

public sealed class RetiredBookRunTests : IDisposable
{
    private const string Origin = "cf7_agent_checkpoint";
    private const string Run = "bookrun_0123456789abcdef01234567";
    private const string Second = "bookrun_0123456789abcdef01234568";
    private readonly string root = Directory.CreateTempSubdirectory("cf7-retire-").FullName;
    private JsonSaveStore store;
    private string Child => Path.Combine(root, Run + ".json");
    private string Marker => Path.ChangeExtension(Child, ".tombstone");
    private string History => Path.Combine(root, ".history", Run);
    private string Checkpoint => Path.Combine(root, "book-checkpoints", Run, "A06.ckpt");
    private sealed record Pair(JsonSaveSnapshot Parent, JsonSaveSnapshot Child, JObject Receipt);

    public RetiredBookRunTests() => store = new JsonSaveStore(root);
    public void Dispose()
    {
        store.Dispose();
        Directory.Delete(root, true);
    }

    private static JsonSaveSnapshot Save(JsonSaveStore target, string slot, JObject data, JsonSaveSnapshot prior = null)
    {
        var request = new JsonSaveRequest(slot, prior?.SaveId ?? JsonSaveStore.NewSaveId(), prior?.Rev ?? 0,
            JsonSaveStore.NewSaveId(), prior == null ? "create" : "transition", "entry.test",
            1, "", data.ToString(Formatting.None));
        var result = prior == null ? target.Create(request, () => true) : target.Commit(request, () => true);
        Assert.Equal("confirmed", result.Status);
        return target.Read(slot);
    }

    private Pair Settle(string fault = null, string run = Run, string origin = Origin, int rev = 4)
    {
        var active = Cf6CheckpointStoreTests.Enrollment("type61");
        active["slot"] = run;
        active["originSlot"] = origin;
        active["outcome"] = "active";
        var state = new JObject { ["active"] = active };
        var parent = SaveMigratorTests.BuildValidMydata();
        parent["ext"] = new JObject { ["bookshelf"] = state };
        var first = Save(store, origin, parent);
        var body = Cf6CheckpointStoreTests.Entry(active, "A06");
        var data = (JObject)body["snapshot"];
        var child = Save(store, run, data);
        if (fault == "checkpoint_owner")
        {
            var other = (JObject)active.DeepClone();
            other["seed"] = 123;
            body = Cf6CheckpointStoreTests.Entry(other, "A06");
            Assert.True(new Cf6CheckpointStore(root).Capture(other, body));
        }
        else Assert.True(new Cf6CheckpointStore(root).Capture(active, body));

        for (int i = 2; i <= rev; i++)
        {
            if (i == rev && fault != "abandoned") data["ext"]["bookRun"]["outcome"] = "victory";
            if (fault == "origin") data["ext"]["bookRun"]["originSlot"] = "another";
            child = Save(store, run, data, child);
        }
        var receipt = new JObject
        {
            ["bookId"] = "cf6-sting", ["runId"] = fault == "path" ? "../other" : run,
            ["routeId"] = fault == "route" ? "historical" : "type61",
            ["outcome"] = fault == "abandoned" ? "abandoned" : fault == "outcome" ? "defeat" : "victory"
        };
        if (fault != "active") state.Remove("active");
        state["lastRun"] = receipt["runId"];
        state["history"] = new JArray(receipt);
        return new Pair(Save(store, origin, parent, first), child, receipt);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void ColdAdmissionRecoversAnUnacknowledgedReceiptWithASeparateActiveRecruit(bool permitted)
    {
        var pair = Settle();
        var data = pair.Parent.BusinessData();
        var active = new JObject { ["slot"] = Second, ["originSlot"] = Origin, ["bookId"] = "wasteland-recruit",
            ["outcome"] = "active", ["startedAt"] = 1345, ["seed"] = 23, ["route"] = new JArray("m0"),
            ["actor"] = new JObject { ["name"] = "recruit" } };
        data["ext"]["wastelandRecruit"] = new JObject { ["active"] = active };
        var recruit = SaveMigratorTests.BuildValidMydata();
        recruit["ext"] = new JObject { ["bookRun"] = active.DeepClone() };
        var child = Save(store, Second, recruit);
        var head = Save(store, Origin, data, pair.Parent);
        var archive = new ArchiveTask(store) { SettingsWriteAdmission = slot => permitted || slot != Run };
        try
        {
            Assert.Equal(head, archive.InspectJsonSlot(Origin));
            Assert.False(File.Exists(Marker));
            Assert.Equal(head, archive.AdmitJsonSlot(Origin, 0));
            Assert.Equal(permitted, File.Exists(Marker));
            Assert.Equal(!permitted, File.Exists(Child));
            Assert.Equal(child, store.Read(Second));
            Assert.Equal(head, archive.AdmitJsonSlot(Origin, 0));
            Assert.Equal(head, store.Read(Origin));
        }
        finally { Assert.True(archive.CloseJsonStore(10000)); }
    }

    [Theory]
    [InlineData("released")]
    [InlineData("held")]
    [InlineData("orphan")]
    public void RetentionRetriesOldestFirstAndLeavesACompleteRetirementChain(string scenario)
    {
        var pair = Settle(rev: 6);
        var head = pair.Child;
        string Revision(int rev) => Path.Combine(History, head.SaveId + "." + rev + ".json");
        void AssertRange(int first, int last)
        {
            Assert.Equal(last - first + 1, Directory.GetFileSystemEntries(History).Length);
            Assert.All(Enumerable.Range(first, last - first + 1), rev => Assert.True(File.Exists(Revision(rev))));
        }
        void Advance() => head = Save(store, Run, head.BusinessData(), head);

        AssertRange(1, 5);
        var oldest = File.ReadAllBytes(Revision(1));
        if (scenario == "orphan")
        {
            Advance();
            Advance();
            AssertRange(3, 7);
            File.WriteAllBytes(Revision(1), oldest);
            Advance();
            AssertRange(4, 8);
        }
        else
        {
            using (File.Open(Revision(1), FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                Advance();
                AssertRange(1, 6);
                if (scenario == "held")
                {
                    Advance();
                    AssertRange(1, 7);
                }
                Assert.Equal(oldest, File.ReadAllBytes(Revision(1)));
            }
            if (scenario == "released")
            {
                Advance();
                AssertRange(3, 7);
            }
        }
        Assert.True(File.Exists(Checkpoint));
        Assert.True(store.RetireBookRun(pair.Parent, pair.Receipt, () => true));
        Assert.Equal(head.Digest, (string)JObject.Parse(File.ReadAllText(Marker))["digest"]);
        Assert.False(File.Exists(Child));
        Assert.False(Directory.Exists(History));
        Assert.False(Directory.Exists(Path.GetDirectoryName(Checkpoint)));
    }

    [Theory]
    [InlineData("victory")]
    [InlineData("abandoned")]
    public void OnlyACompactSettlementRemainsAfterRetiringACompletedRole(string result)
    {
        var pair = Settle(result, rev: 8);
        var parent = File.ReadAllBytes(Path.Combine(root, Origin + ".json"));
        string originals = Path.Combine(root, ".legacy-originals", Run);
        Directory.CreateDirectory(originals);
        File.WriteAllText(Path.Combine(originals, "raw.bak"), "source");
        File.WriteAllText(Path.Combine(root, Run + ".sol"), "original");
        File.Copy(Child, Path.Combine(History, pair.Child.SaveId + ".8.json.prepared"));
        Assert.True(store.RetireBookRun(pair.Parent, pair.Receipt, () => true));
        Assert.False(store.RetireBookRun(pair.Parent, pair.Receipt, () => true));
        var marker = JObject.Parse(File.ReadAllText(Marker));
        Assert.Equal(Run, (string)marker["runId"]);
        Assert.Equal(pair.Child.SaveId, (string)marker["saveId"]);
        Assert.Equal(pair.Child.Rev, (long)marker["rev"]);
        Assert.Equal(pair.Child.Digest, (string)marker["digest"]);
        Assert.Equal(result, (string)marker["outcome"]);
        Assert.Contains(pair.Parent.Digest, (string)marker["parent"]);
        Assert.True(new FileInfo(Marker).Length < 1024);
        Assert.False(File.Exists(Child));
        Assert.False(Directory.Exists(History));
        Assert.False(Directory.Exists(Path.GetDirectoryName(Checkpoint)));
        Assert.Equal(parent, File.ReadAllBytes(Path.Combine(root, Origin + ".json")));
        Assert.Equal("source", File.ReadAllText(Path.Combine(originals, "raw.bak")));
        Assert.Equal("original", File.ReadAllText(Path.Combine(root, Run + ".sol")));
        Assert.Throws<InvalidDataException>(() => store.Read(Run));
    }

    [Theory]
    [InlineData("checkpoint")]
    [InlineData("history")]
    [InlineData("head")]
    public void ColdResumeFinishesOnlyRemainingBytesAfterLastRunHasAdvanced(string blocked)
    {
        var pair = Settle();
        string path = blocked == "checkpoint" ? Checkpoint : blocked == "history"
            ? Path.Combine(History, pair.Child.SaveId + ".2.json") : Child;
        JsonSaveSnapshot advanced;
        using (File.Open(path, FileMode.Open, FileAccess.Read, blocked == "checkpoint" ? FileShare.None : FileShare.Read))
        {
            Assert.True(store.RetireBookRun(pair.Parent, pair.Receipt, () => true));
            Assert.True(File.Exists(Marker));
            Assert.True(File.Exists(Child));
            if (blocked == "history") Assert.False(File.Exists(Path.Combine(History, pair.Child.SaveId + ".1.json")));
            var parent = pair.Parent.BusinessData();
            parent["ext"]["bookshelf"]["lastRun"] = Second;
            ((JArray)parent["ext"]["bookshelf"]["history"]).Add(new JObject
                { ["bookId"] = "lee-trial", ["runId"] = Second, ["outcome"] = "defeat" });
            advanced = Save(store, Origin, parent, pair.Parent);
            store.Dispose();
        }
        store = new JsonSaveStore(root);
        store.TrialSlot = Origin;
        store.ResumeRetiredBookRuns();
        Assert.True(File.Exists(Child));
        store.TrialSlot = null;
        store.ResumeRetiredBookRuns();
        store.ResumeRetiredBookRuns();
        Assert.False(File.Exists(Child));
        Assert.False(Directory.Exists(History));
        Assert.False(File.Exists(Checkpoint));
        Assert.True(File.Exists(Marker));
        Assert.Equal(advanced, store.Read(Origin));
    }

    [Theory]
    [InlineData("origin")]
    [InlineData("path")]
    [InlineData("active")]
    [InlineData("route")]
    [InlineData("outcome")]
    [InlineData("stale_parent")]
    [InlineData("revoked")]
    [InlineData("legacy")]
    public void AConflictBeforeTheMarkerDoesNotRetireOrTouchTheRole(string fault)
    {
        var pair = Settle(fault);
        var before = File.ReadAllBytes(Child);
        bool unchanged = true;
        store.LegacySourceMatches = (slot, stamp, committed) => slot != Run || unchanged;
        if (fault == "stale_parent") Save(store, Origin, pair.Parent.BusinessData(), pair.Parent);
        bool Authorized()
        {
            if (fault == "legacy") unchanged = false;
            return fault != "revoked";
        }
        Assert.NotNull(Record.Exception(() => store.RetireBookRun(pair.Parent, pair.Receipt, Authorized)));
        Assert.False(File.Exists(Marker));
        Assert.True(File.Exists(Checkpoint));
        Assert.Equal(before, File.ReadAllBytes(Child));
        Assert.True(Directory.Exists(History));
    }

    [Theory]
    [InlineData("checkpoint_owner")]
    [InlineData("legacy_marker")]
    [InlineData("damaged_marker")]
    [InlineData("new_generation")]
    [InlineData("wrong_history")]
    [InlineData("wrong_prepared")]
    public void UnrelatedOrUnverifiedBytesSurviveAndDoNotBlockOtherRetirements(string fault)
    {
        var first = Settle(fault);
        var other = Settle(run: Second, origin: "another_agent");
        using (File.Open(Checkpoint, FileMode.Open, FileAccess.Read, FileShare.None))
        using (File.Open(Path.Combine(root, "book-checkpoints", Second, "A06.ckpt"),
            FileMode.Open, FileAccess.Read, FileShare.None))
        {
            Assert.True(store.RetireBookRun(first.Parent, first.Receipt, () => true));
            Assert.True(store.RetireBookRun(other.Parent, other.Receipt, () => true));
            store.Dispose();
        }
        string suspect = fault switch
        {
            "wrong_history" => Path.Combine(History, first.Child.SaveId + ".2.json"),
            "wrong_prepared" => Path.Combine(History, first.Child.SaveId + ".4.json.prepared"),
            "checkpoint_owner" => Checkpoint,
            _ => Child
        };
        if (fault == "legacy_marker") File.Copy(Child, Marker, true);
        if (fault == "damaged_marker")
        {
            var proof = JObject.Parse(File.ReadAllText(Marker));
            proof["parent"] = (string)JObject.Parse(File.ReadAllText(Path.Combine(root, Second + ".tombstone")))["parent"];
            File.WriteAllText(Marker, proof.ToString(Formatting.None));
        }
        if (fault is "wrong_history" or "wrong_prepared") File.WriteAllText(suspect, "{}");
        if (fault == "new_generation")
        {
            string directory = Path.Combine(root, "different");
            using var replacement = new JsonSaveStore(directory);
            JsonSaveSnapshot otherHead = null;
            for (int rev = 1; rev <= first.Child.Rev; rev++)
                otherHead = Save(replacement, Run, first.Child.BusinessData(), otherHead);
            Assert.NotEqual(first.Child.SaveId, otherHead.SaveId);
            Assert.Equal(first.Child.Rev, otherHead.Rev);
            File.Copy(Path.Combine(directory, Run + ".json"), Child, true);
        }
        var original = File.ReadAllBytes(suspect);
        var evidence = File.ReadAllBytes(Marker);
        store = new JsonSaveStore(root);
        store.ResumeRetiredBookRuns();
        Assert.Equal(original, File.ReadAllBytes(suspect));
        Assert.Equal(evidence, File.ReadAllBytes(Marker));
        Assert.True(File.Exists(Child));
        Assert.True(Directory.Exists(History));
        Assert.False(File.Exists(Path.Combine(root, Second + ".json")));
        Assert.True(File.Exists(Path.Combine(root, Second + ".tombstone")));
        Assert.Equal(first.Parent, store.Read(Origin));
        Assert.Equal(other.Parent, store.Read("another_agent"));
    }

    [Fact]
    public void H10_SignedTombstoneVerificationValidatesChecksumOriginBookRouteOutcomeAndFailClosed()
    {
        var pair = Settle();
        Assert.True(store.RetireBookRun(pair.Parent, pair.Receipt, () => true));
        Assert.True(File.Exists(Marker));

        Assert.True(JsonSaveStore.TryParseSignedTombstone(Marker, out var info, out bool hasSigned));
        Assert.True(hasSigned);
        Assert.Equal("retiredBookRun", info.Kind);
        Assert.Equal(Run, info.RunId);
        Assert.Equal(Origin, info.OriginSlot);
        Assert.Equal("cf6-sting", info.BookId);
        Assert.Equal("type61", info.RouteId);
        Assert.Equal("victory", info.Outcome);

        Assert.True(JsonSaveStore.VerifyTombstoneMatches(Marker, Origin, pair.Receipt, allowUnsignedLegacy: false));
        Assert.False(JsonSaveStore.VerifyTombstoneMatches(Marker, "cf7_agent_other", pair.Receipt, allowUnsignedLegacy: true));

        var wrongOutcome = (JObject)pair.Receipt.DeepClone();
        wrongOutcome["outcome"] = "abandoned";
        Assert.False(JsonSaveStore.VerifyTombstoneMatches(Marker, Origin, wrongOutcome, allowUnsignedLegacy: true));

        var wrongRoute = (JObject)pair.Receipt.DeepClone();
        wrongRoute["routeId"] = "historical";
        Assert.False(JsonSaveStore.VerifyTombstoneMatches(Marker, Origin, wrongRoute, allowUnsignedLegacy: true));

        // Renaming Run's signed tombstone to Second must fail closed even with allowUnsignedLegacy: true.
        string renamedPath = Path.Combine(root, Second + ".tombstone");
        File.Copy(Marker, renamedPath, true);
        var secondReceipt = (JObject)pair.Receipt.DeepClone();
        secondReceipt["runId"] = Second;
        Assert.False(JsonSaveStore.TryParseSignedTombstone(renamedPath, out _, out bool renamedSigned));
        Assert.True(renamedSigned);
        Assert.False(JsonSaveStore.VerifyTombstoneMatches(renamedPath, Origin, secondReceipt, allowUnsignedLegacy: true));

        // Tampered checksum fails closed even with allowUnsignedLegacy: true.
        var tampered = JObject.Parse(File.ReadAllText(Marker));
        tampered["outcome"] = "abandoned";
        File.WriteAllText(renamedPath, tampered.ToString(Formatting.None));
        Assert.False(JsonSaveStore.TryParseSignedTombstone(renamedPath, out _, out bool tamperedSigned));
        Assert.True(tamperedSigned);
        Assert.False(JsonSaveStore.VerifyTombstoneMatches(renamedPath, Origin, wrongOutcome, allowUnsignedLegacy: true));

        // Truncated signed tombstone JSON still sets hasSignedMarker and fails closed.
        File.WriteAllText(renamedPath, "{\"retiredBookRun\":1,\"runId\":");
        Assert.False(JsonSaveStore.TryParseSignedTombstone(renamedPath, out _, out bool truncatedSigned));
        Assert.True(truncatedSigned);
        Assert.False(JsonSaveStore.VerifyTombstoneMatches(renamedPath, Origin, secondReceipt, allowUnsignedLegacy: true));

        // Signed quarantinedBookRun tombstone matches abandoned receipt for same origin, rejects victory/foreign.
        var qMarker = new JObject
        {
            ["quarantinedBookRun"] = 1,
            ["runId"] = Second,
            ["originSlot"] = Origin,
            ["bookId"] = "wasteland-recruit",
            ["outcome"] = "abandoned",
            ["reason"] = "recovery_abandoned",
            ["quarantinedAt"] = 1750000000000L
        };
        qMarker["checksum"] = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(
            System.Text.Encoding.UTF8.GetBytes(qMarker.ToString(Formatting.None))));
        File.WriteAllText(renamedPath, qMarker.ToString(Formatting.None));
        var wlAbandoned = new JObject { ["bookId"] = "wasteland-recruit", ["runId"] = Second, ["outcome"] = "abandoned" };
        var wlVictory = new JObject { ["bookId"] = "wasteland-recruit", ["runId"] = Second, ["outcome"] = "victory" };
        Assert.True(JsonSaveStore.TryParseSignedTombstone(renamedPath, out var qInfo, out bool qSigned));
        Assert.True(qSigned);
        Assert.Equal("quarantinedBookRun", qInfo.Kind);
        Assert.True(JsonSaveStore.VerifyTombstoneMatches(renamedPath, Origin, wlAbandoned, allowUnsignedLegacy: false));
        Assert.False(JsonSaveStore.VerifyTombstoneMatches(renamedPath, Origin, wlVictory, allowUnsignedLegacy: false));
        Assert.False(JsonSaveStore.VerifyTombstoneMatches(renamedPath, "cf7_agent_other", wlAbandoned, allowUnsignedLegacy: true));

        // Unsigned legacy tombstone: rejected in strict store mode, accepted only when allowUnsignedLegacy is true.
        File.WriteAllText(renamedPath, "{}");
        Assert.False(JsonSaveStore.TryParseSignedTombstone(renamedPath, out _, out bool legacySigned));
        Assert.False(legacySigned);
        Assert.False(JsonSaveStore.VerifyTombstoneMatches(renamedPath, Origin, wlAbandoned, allowUnsignedLegacy: false));
        Assert.True(JsonSaveStore.VerifyTombstoneMatches(renamedPath, Origin, wlAbandoned, allowUnsignedLegacy: true));
    }

    [Fact]
    public void H07_M07_ApplyAbandonedBookRunKeepsSecondTrialAdmissibleAndDistinguishesCursorRetirement()
    {
        // H07: Completed trial A (lastRun=Run, lastTrialRecord=Run) + active trial B (Second).
        // Abandoning trial B overwrites lastTrialRecord AND clears dangling lastRun=Run so cold admit succeeds.
        var parent = SaveMigratorTests.BuildValidMydata();
        parent["ext"] = new JObject
        {
            ["bookshelf"] = new JObject
            {
                ["lastRun"] = Run,
                ["lastTrialRecord"] = new JObject { ["bookId"] = "lee-trial", ["runId"] = Run, ["outcome"] = "victory", ["sp"] = 0 },
                ["active"] = new JObject
                {
                    ["bookId"] = "lee-trial", ["slot"] = Second, ["originSlot"] = Origin,
                    ["seed"] = 42, ["startedAt"] = 1000, ["outcome"] = "active"
                }
            }
        };
        var res = JsonRole.ApplyAbandonedBookRun(parent, Origin, Second, 1750000000000L);
        Assert.Equal("bookshelf", res.Lane);
        Assert.Equal("lee-trial", res.BookId);
        Assert.True(res.ClearedActive);
        Assert.Equal("abandoned", res.Disposition);
        Assert.Equal(Second, (string)res.Record["runId"]);
        Assert.Equal("recovery_abandoned", (string)res.Record["reason"]);
        Assert.Null(parent["ext"]["bookshelf"]["active"]);
        Assert.Null(parent["ext"]["bookshelf"]["lastRun"]);
        Assert.Equal(Second, (string)parent["ext"]["bookshelf"]["lastTrialRecord"]["runId"]);
        Assert.Empty(JsonRole.Enrollments(Origin, parent));
        Assert.Empty(JsonRole.Settled(parent));

        // H07 preservation: non-trial lastRun (in history) stays intact when abandoning an active trial.
        const string third = "bookrun_0123456789abcdef01234569";
        var parentKeepNonTrial = SaveMigratorTests.BuildValidMydata();
        parentKeepNonTrial["ext"] = new JObject
        {
            ["bookshelf"] = new JObject
            {
                ["lastRun"] = third,
                ["history"] = new JArray(new JObject { ["bookId"] = "repair-campus", ["runId"] = third, ["outcome"] = "victory", ["sp"] = 1 }),
                ["lastTrialRecord"] = new JObject { ["bookId"] = "lee-trial", ["runId"] = Run, ["outcome"] = "victory", ["sp"] = 0 },
                ["active"] = new JObject
                {
                    ["bookId"] = "cowboy-test", ["slot"] = Second, ["originSlot"] = Origin,
                    ["seed"] = 43, ["startedAt"] = 1001, ["outcome"] = "active"
                }
            }
        };
        var keepRes = JsonRole.ApplyAbandonedBookRun(parentKeepNonTrial, Origin, Second, 1750000000001L);
        Assert.Equal("abandoned", keepRes.Disposition);
        Assert.Equal(third, (string)parentKeepNonTrial["ext"]["bookshelf"]["lastRun"]);
        Assert.Equal(Second, (string)parentKeepNonTrial["ext"]["bookshelf"]["lastTrialRecord"]["runId"]);
        Assert.Single(JsonRole.Settled(parentKeepNonTrial));

        // M07: Retiring a settled lastRun cursor preserves victory record/assets and reports settled_cursor_retired.
        var settledParent = SaveMigratorTests.BuildValidMydata();
        settledParent["ext"] = new JObject
        {
            ["wastelandRecruit"] = new JObject
            {
                ["v"] = 1,
                ["lastRun"] = Run,
                ["history"] = new JArray(new JObject
                {
                    ["bookId"] = "wasteland-recruit", ["runId"] = Run, ["outcome"] = "victory", ["sp"] = 2
                })
            }
        };
        var cursorRes = JsonRole.ApplyAbandonedBookRun(settledParent, Origin, Run, 1750000000002L);
        Assert.Equal("wastelandRecruit", cursorRes.Lane);
        Assert.Equal("wasteland-recruit", cursorRes.BookId);
        Assert.False(cursorRes.ClearedActive);
        Assert.Equal("settled_cursor_retired", cursorRes.Disposition);
        Assert.Equal("victory", (string)cursorRes.Record["outcome"]);
        Assert.Null(settledParent["ext"]["wastelandRecruit"]["lastRun"]);
        var history = Assert.IsType<JArray>(settledParent["ext"]["wastelandRecruit"]["history"]);
        Assert.Single(history);
        Assert.Equal("victory", (string)history[0]["outcome"]);
        Assert.Empty(JsonRole.Enrollments(Origin, settledParent));
        Assert.Empty(JsonRole.Settled(settledParent));
    }
}
