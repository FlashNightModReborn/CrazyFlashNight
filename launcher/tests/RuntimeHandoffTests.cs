using System;
using System.Collections.Generic;
using System.IO;
using CF7Launcher.Save;
using CF7Launcher.Tasks;
using CF7Launcher.Tests.Save;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests;

public sealed class RuntimeHandoffTests : IDisposable
{
    private const string Slot = "handoff_a";
    private readonly string root = Path.Combine(Path.GetTempPath(), "cf7-handoff-" + Guid.NewGuid().ToString("N"));
    private readonly List<RuntimeHandoff> sessions = new();
    private readonly Dictionary<bool, ArchiveTask> archives = new();
    private readonly FakeParser parser = new();

    private string Profile(bool es) => es ? Path.Combine(root, "tmp", "swf2es-dev", "profile") : root;
    private string Json(bool es, string slot = Slot) => Path.Combine(Profile(es), "saves", slot + ".json");
    private string FpSol => Path.Combine(root, "fake-fp", Slot + ".sol");

    // Both locator roots are below the disposable fixture. Test SOL files contain
    // JSON for the injected parser only. Neither real Flash nor native parsing runs.
    private sealed class FpLocator(string file) : ISolFileLocator
    {
        public string FindSolFile(string slot, string swfPath) =>
            slot == Slot && File.Exists(file) ? file : null;
    }

    private sealed class FakeParser : ISolParser
    {
        public int Calls;
        public SolParseResult Parse(string path)
        {
            Calls++;
            return new SolParseResult {
                ReturnCode = SolParseResult.RC_OK,
                Data = new JObject { ["test"] = JObject.Parse(File.ReadAllText(path)) }
            };
        }
    }

    private RuntimeHandoff Open(bool es, string trialSlot = null)
    {
        if (!archives.TryGetValue(es, out var archive))
            archives[es] = archive = new ArchiveTask(Profile(es));
        var locator = new SolFileLocator(Path.Combine(Profile(es), "SharedObjects"));
        var fp = new FpLocator(FpSol);
        var resolver = new SolResolver(es ? locator : fp, archive, parser, archive);
        var context = new SaveResolutionContext(locator, resolver, archive, Path.Combine(root, "game.swf"), root);
        var session = new RuntimeHandoff(context, es, trialSlot, fp, parser);
        archive.Handoff = session;
        sessions.Add(session);
        return session;
    }

    public void Dispose()
    {
        // Release writer leases even if an assertion interrupted the test.
        foreach (var session in sessions) session.Finish(false);
        if (Directory.Exists(root)) Directory.Delete(root, true);
    }

    private static JObject Character(int level)
    {
        var data = RebuildBackupStoreTests.BuildSnapshot("同名角色", level);
        data["ext"] = new JObject {
            ["futureField"] = new JArray(false, JValue.CreateNull(), 1.25, 9007199254740993L,
                new JObject { ["名称"] = "保留原值", ["items"] = new JArray() })
        };
        SaveMigrator.NormalizeResolvedSnapshot(data);
        Assert.True(SaveMigrator.ValidateResolvedSnapshot(data));
        return data;
    }

    private static void Write(string path, JObject data)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path));
        File.WriteAllText(path, data.ToString(Formatting.None));
    }

    private static void Expect(RuntimeHandoff session, JObject expected)
    {
        var resolved = session.Begin(Slot);
        Assert.NotNull(resolved);
        Assert.Equal(DecisionKind.Snapshot, resolved.Kind);
        Assert.Equal(expected.Value<string>("lastSaved"), resolved.Snapshot.Value<string>("lastSaved"));
        Assert.True(JToken.DeepEquals(expected, resolved.Snapshot), "Snapshot changed during handoff.");
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void CleanRoundTrip_PreservesSameSecondProgressAndUnknownFields(bool sourceEs)
    {
        var original = Character(7);
        Write(Json(sourceEs), original);
        var originalBytes = File.ReadAllBytes(Json(sourceEs));
        var first = Open(!sourceEs);
        Assert.Equal(Json(sourceEs), first.Preview(Slot));
        Assert.False(File.Exists(Json(!sourceEs)));
        Expect(first, original);
        Expect(first, original); // a repeated read before any mutation
        var progressed = Character(8);
        progressed["ext"]["secondSide"] = "同秒进度";
        Write(Json(!sourceEs), progressed);
        Assert.True(first.Finish(true));
        Assert.Equal(originalBytes, File.ReadAllBytes(Json(sourceEs))); // no push to an inactive VM

        var second = Open(sourceEs);
        Expect(second, progressed);
        Assert.True(JToken.DeepEquals(progressed, JObject.Parse(File.ReadAllText(Json(sourceEs)))));
        var updated = (JObject)progressed.DeepClone();
        updated["0"][3] = 9;
        Write(Json(sourceEs), updated);
        Assert.True(second.Finish(true));
        var third = Open(!sourceEs);
        Expect(third, updated);
        Assert.True(third.Finish(true));
        Assert.True(JToken.DeepEquals(updated, JObject.Parse(File.ReadAllText(Json(!sourceEs)))));
        Assert.Equal(0, parser.Calls);
    }

    [Fact]
    public void IndependentCharacters_NeitherMatchingNameNorNewerClockPermitsOverwrite()
    {
        var other = Character(30);
        other["lastSaved"] = "2026-08-30 12:00:00";
        Write(Json(false), Character(8));
        Write(Json(true), other);
        var fp = File.ReadAllBytes(Json(false));
        var es = File.ReadAllBytes(Json(true));
        Assert.Throws<InvalidOperationException>(() => Open(true).Begin(Slot));
        Assert.Throws<InvalidOperationException>(() => Open(false).Begin(Slot));
        Assert.Equal(fp, File.ReadAllBytes(Json(false)));
        Assert.Equal(es, File.ReadAllBytes(Json(true)));
    }

    [Fact]
    public void AmbiguousPeerJson_DuplicatePropertyDoesNotSeedDestination()
    {
        Write(Json(false), Character(7));
        var text = File.ReadAllText(Json(false)).Insert(1, "\"version\":\"3.0\",");
        File.WriteAllText(Json(false), text);
        Assert.Throws<InvalidOperationException>(() => Open(true).Begin(Slot));
        Assert.False(File.Exists(Json(true)));
        Assert.Equal(text, File.ReadAllText(Json(false)));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void Tombstone_PreventsResurrectionOrPeerOverwrite(bool deletedEs)
    {
        string marker = Path.ChangeExtension(Json(deletedEs), ".tombstone");
        Write(marker, new JObject { ["deletedAt"] = "2026-09-01 00:00:00" });
        Write(Json(!deletedEs), Character(12));
        var bytes = File.ReadAllBytes(Json(!deletedEs));
        var deleted = Open(deletedEs);
        Assert.False(deleted.HasPeerSlot(Slot));
        Assert.Null(deleted.Preview(Slot));
        Assert.Null(deleted.Begin(Slot)); // defer to the existing deleted-slot resolver
        Assert.Throws<InvalidOperationException>(() => Open(!deletedEs).Begin(Slot));
        Assert.True(File.Exists(marker));
        Assert.False(File.Exists(Json(deletedEs)));
        Assert.Equal(bytes, File.ReadAllBytes(Json(!deletedEs)));
    }

    [Fact]
    public void UnchangedSol_WinsInitialTieButCannotRollBackPeerProgress()
    {
        Write(Json(false), Character(6));
        Write(FpSol, Character(7));
        var sol = File.ReadAllBytes(FpSol);
        var es = Open(true);
        Expect(es, Character(7));
        int initialCalls = parser.Calls;
        Assert.True(initialCalls > 0);
        Write(Json(true), Character(8));
        Assert.True(es.Finish(true));
        var fp = Open(false);
        Expect(fp, Character(8));
        Assert.True(fp.Finish(true));
        Assert.Equal(initialCalls, parser.Calls);
        Assert.Equal(sol, File.ReadAllBytes(FpSol));
        string otherRoot = Path.Combine(Profile(true), "SharedObjects");
        if (Directory.Exists(otherRoot)) Assert.Empty(Directory.GetFiles(otherRoot, "*.sol", SearchOption.AllDirectories));
    }

    [Fact]
    public void SolOnly_LocalFlushCanSeedJsonWithoutCopyingSol()
    {
        Write(FpSol, Character(7));
        var fp = Open(false);
        Expect(fp, Character(7));
        Write(FpSol, Character(8)); // same-second flush by the owning VM
        var sol = File.ReadAllBytes(FpSol);
        Assert.True(fp.Finish(true));
        var es = Open(true);
        Expect(es, Character(8));
        Assert.True(es.Finish(true));
        Assert.Equal(sol, File.ReadAllBytes(FpSol));
        Assert.True(JToken.DeepEquals(Character(8), JObject.Parse(File.ReadAllText(Json(false)))));
    }

    [Fact]
    public void InterruptedExit_WithChangesBlocksEitherSideAndPreservesBothImages()
    {
        Write(Json(false), Character(7));
        var es = Open(true);
        Expect(es, Character(7));
        Write(Json(true), Character(8));
        Assert.False(es.Finish(false));
        Assert.Throws<InvalidOperationException>(() => Open(false).Begin(Slot));
        Assert.Throws<InvalidOperationException>(() => Open(true).Begin(Slot));
        Assert.True(JToken.DeepEquals(Character(7), JObject.Parse(File.ReadAllText(Json(false)))));
        Assert.True(JToken.DeepEquals(Character(8), JObject.Parse(File.ReadAllText(Json(true)))));
    }

    [Fact]
    public void SingleWriter_ReleaseAfterUnchangedInterruptedExitAllowsRecovery()
    {
        Write(Json(false), Character(7));
        var es = Open(true);
        Expect(es, Character(7));
        Assert.Throws<InvalidOperationException>(() => Open(false).Begin(Slot));
        Assert.False(es.Finish(false));
        var recovered = Open(false);
        Expect(recovered, Character(7));
        Assert.True(recovered.Finish(true));
    }

    [Fact]
    public void UnexpectedPeerWrite_DuringSessionPreventsCleanCommit()
    {
        Write(Json(false), Character(7));
        var es = Open(true);
        Expect(es, Character(7));
        Write(Json(false), Character(99));
        Assert.False(es.Finish(true));
        Assert.Throws<InvalidOperationException>(() => Open(false).Begin(Slot));
        Assert.True(JToken.DeepEquals(Character(99), JObject.Parse(File.ReadAllText(Json(false)))));
    }

    [Theory]
    [InlineData("bookrun_123", null)]
    [InlineData("BOOKRUN_123", null)]
    [InlineData("cf7_agent_r4_trial", null)]
    [InlineData("handoff_a", "cf7_agent_r4_trial")]
    public void UnmanagedSlots_AreNotListedOrImported(string slot, string trial)
    {
        Write(Json(false, slot), Character(7));
        var es = Open(true, trial);
        Assert.DoesNotContain(slot, es.PeerSlots());
        Assert.Null(es.Preview(slot));
        Assert.Null(es.Begin(slot));
        Assert.False(File.Exists(Json(true, slot)));
    }

    private async System.Threading.Tasks.Task<JObject> ArchiveOp(
        bool es, string op, JObject payload = null, bool withCatalog = false)
    {
        var archive = archives[es];
        payload ??= new JObject();
        payload["op"] = op;
        if (op != "list") payload["slot"] = Slot;
        var message = new JObject { ["task"] = "archive", ["payload"] = payload };
        SaveResolutionContext catalog = null;
        if (withCatalog)
        {
            var locator = new SolFileLocator(Path.Combine(Profile(es), "SharedObjects"));
            catalog = new SaveResolutionContext(locator, new SolResolver(locator, archive, parser, archive),
                archive, Path.Combine(root, "game.swf"), root);
        }
        var response = new System.Threading.Tasks.TaskCompletionSource<string>(
            System.Threading.Tasks.TaskCreationOptions.RunContinuationsAsynchronously);
        archive.HandleAsync(message, text => response.TrySetResult(text), catalog);
        return JObject.Parse(await response.Task.WaitAsync(TimeSpan.FromSeconds(5)));
    }

    private string Receipt => Path.Combine(root, "saves", ".runtime-handoff", Slot, "state.json");

    private void AdvancePeer(bool localEs, bool hasOlderLocal)
    {
        if (hasOlderLocal) Write(Json(localEs), Character(7));
        Write(Json(!localEs), Character(7));
        var peer = Open(!localEs);
        Expect(peer, Character(7));
        Write(Json(!localEs), Character(8));
        Assert.True(peer.Finish(true));
    }

    [Theory]
    [InlineData(false, true)]
    [InlineData(true, true)]
    [InlineData(false, false)]
    [InlineData(true, false)]
    public async System.Threading.Tasks.Task IdleReads_PreviewAndExportUseLatestWithoutAdoption(
        bool localEs, bool hasOlderLocal)
    {
        AdvancePeer(localEs, hasOlderLocal);
        var before = File.ReadAllBytes(Receipt);
        var remote = File.ReadAllBytes(Json(!localEs));
        var old = hasOlderLocal ? File.ReadAllBytes(Json(localEs)) : null;
        var local = Open(localEs);
        Assert.Equal(Json(!localEs), local.Preview(Slot));
        var list = await ArchiveOp(localEs, "list");
        var row = Assert.Single((JArray)list["slots"]);
        Assert.Equal("同名角色 Lv.8", (string)row["mainProgress"]);
        foreach (string op in new[] { "load", "load_raw" })
        {
            var reply = await ArchiveOp(localEs, op);
            Assert.True((bool)reply["success"], reply.ToString());
            Assert.Equal(File.ReadAllText(Json(!localEs)), (string)reply["data"]);
        }
        Assert.Equal(before, File.ReadAllBytes(Receipt));
        Assert.Equal(remote, File.ReadAllBytes(Json(!localEs)));
        if (hasOlderLocal) Assert.Equal(old, File.ReadAllBytes(Json(localEs)));
        else Assert.False(File.Exists(Json(localEs)));
    }

    [Theory]
    [InlineData(false, true)]
    [InlineData(true, true)]
    [InlineData(false, false)]
    [InlineData(true, false)]
    public async System.Threading.Tasks.Task IdleEditor_EditAndUndoCommitBeforeNextLaunch(
        bool localEs, bool undo)
    {
        AdvancePeer(localEs, hasOlderLocal: true);
        var remote = File.ReadAllBytes(Json(!localEs));
        Open(localEs);
        var edit = await ArchiveOp(localEs, "shadow", new JObject {
            ["userEdit"] = true, ["data"] = Character(9)
        });
        Assert.True((bool)edit["success"], edit.ToString());
        var edited = JObject.Parse(File.ReadAllText(Json(localEs)));
        Assert.Equal(9, (int)edited["0"][3]);
        Assert.Equal("commit", (string)JObject.Parse(File.ReadAllText(Receipt))["phase"]);
        if (undo)
        {
            var row = Assert.Single((JArray)(await ArchiveOp(localEs, "list"))["slots"]);
            var token = (string)row["editUndoToken"];
            Assert.False(string.IsNullOrEmpty(token));
            var restored = await ArchiveOp(localEs, "undo_edit", new JObject { ["undoToken"] = token });
            Assert.True((bool)restored["success"], restored.ToString());
            // Undo targets the 8th level which was displayed, never stale local level 7.
            Assert.True(JToken.DeepEquals(Character(8), JObject.Parse(File.ReadAllText(Json(localEs)))));
        }
        Assert.Equal(remote, File.ReadAllBytes(Json(!localEs)));
        // The edit was committed on the FIFO. No gameplay or local Finish is needed.
        var peer = Open(!localEs);
        Expect(peer, undo ? Character(8) : edited);
        Assert.True(peer.Finish(true));
    }

    [Theory]
    [InlineData("delete", false, false)]
    [InlineData("delete", false, true)]
    [InlineData("delete", true, false)]
    [InlineData("delete", true, true)]
    [InlineData("reset", false, false)]
    [InlineData("reset", true, false)]
    public async System.Threading.Tasks.Task DestructiveActions_AreRejectedForPeerAndEnrolledLocalSlots(
        string op, bool peerOnly, bool withCatalog)
    {
        Write(Json(peerOnly), Character(7));
        var owner = Open(peerOnly);
        Expect(owner, Character(7));
        Assert.True(owner.Finish(true));
        var bytes = File.ReadAllBytes(Json(peerOnly));
        var before = File.ReadAllBytes(Receipt);
        Open(false);
        var reply = await ArchiveOp(false, op, withCatalog: withCatalog);
        Assert.False((bool)reply["success"], reply.ToString());
        Assert.Equal(bytes, File.ReadAllBytes(Json(peerOnly)));
        Assert.Equal(before, File.ReadAllBytes(Receipt));
        Assert.False(File.Exists(Json(!peerOnly)));
        foreach (bool es in new[] { false, true })
            Assert.False(File.Exists(Path.ChangeExtension(Json(es), ".tombstone")));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void FirstCreation_EnrolledBeforeFirstShadowAndCommittedOnExit(bool creatorEs)
    {
        var creator = Open(creatorEs);
        Assert.Null(creator.Begin(Slot, true));
        Assert.Throws<InvalidOperationException>(() => Open(!creatorEs).Begin(Slot, true));
        Write(Json(creatorEs), Character(1));
        Assert.True(creator.Finish(true));
        Assert.False(File.Exists(Json(!creatorEs)));
        var next = Open(!creatorEs);
        Expect(next, Character(1));
        Assert.True(next.Finish(true));
    }

    [Theory]
    [InlineData(8, 8, true)]
    [InlineData(8, 9, false)]
    [InlineData(8, 0, false)]
    [InlineData(0, 8, false)]
    public void ForcedFpStop_OnlyConsistentUpdatedImagesPermitHandoff(int jsonLevel, int solLevel, bool confirmed)
    {
        Write(Json(false), Character(7));
        var fp = Open(false);
        Expect(fp, Character(7));
        if (jsonLevel > 0) Write(Json(false), Character(jsonLevel));
        if (solLevel > 0) Write(FpSol, Character(solLevel));
        var local = File.ReadAllBytes(Json(false));
        var sol = solLevel > 0 ? File.ReadAllBytes(FpSol) : null;
        Assert.Equal(confirmed, fp.Finish(true, true));
        Assert.Equal(local, File.ReadAllBytes(Json(false)));
        if (sol != null) Assert.Equal(sol, File.ReadAllBytes(FpSol));
        var peer = Open(true);
        if (!confirmed)
        {
            Assert.Throws<InvalidOperationException>(() => peer.Begin(Slot));
            Assert.False(File.Exists(Json(true)));
            return;
        }
        Expect(peer, Character(8));
        Assert.True(peer.Finish(true));
    }

    [Fact]
    public void FirstEsLoad_CanReadExistingFpSolWhenNeitherSideHasJson()
    {
        Write(FpSol, Character(11));
        var original = File.ReadAllBytes(FpSol);
        var es = Open(true);
        Expect(es, Character(11));
        Assert.True(es.Finish(true));
        Assert.Equal(original, File.ReadAllBytes(FpSol));
        Assert.False(File.Exists(Json(false)));
        Assert.True(JToken.DeepEquals(Character(11), JObject.Parse(File.ReadAllText(Json(true)))));
    }
}
