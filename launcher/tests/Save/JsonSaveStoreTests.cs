using System;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using CF7Launcher.Save;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Save;

// Hold the actual flushed source through exception recovery so reopening the
// store sees exactly the files present immediately before Move or Replace.
internal sealed class InterruptedFirstWrite : IDisposable
{
    private FileStream held;
    internal string Source { get; private set; }

    internal void Stop(string source, string target)
    {
        Source = source;
        held = File.Open(source, FileMode.Open, FileAccess.Read, FileShare.None);
        throw new IOException("interrupted before publication");
    }

    public void Dispose() => held?.Dispose();
}

public sealed class JsonSaveStoreTests : IDisposable
{
    private const string Slot = "cf7_agent_store";
    private readonly string root = Directory.CreateTempSubdirectory("cf7-json-").FullName;
    private readonly JsonSaveRequest first;
    private readonly JsonSaveStore store;
    private string FileName => Path.Combine(root, Slot + ".json");
    private string History => Path.Combine(root, ".history", Slot);
    private static bool Allow() => true;

    public JsonSaveStoreTests()
    {
        var data = SaveMigratorTests.BuildValidMydata();
        data["ext"] = JObject.Parse(@"{ 'future':{ 'v':99, 'date':'2026-11-04T03:02:01Z', '物资':['引号""和反斜\\'] } }");
        first = new JsonSaveRequest(Slot, JsonSaveStore.NewSaveId(), 0, "session.1", "manual", "op.1", 1, "",
            data.ToString(Formatting.Indented));
        store = new JsonSaveStore(root);
    }

    public void Dispose()
    {
        store.Dispose();
        Directory.Delete(root, true);
    }

    private JsonSaveRequest Next(long rev = 1) => first with
    {
        BaseRev = rev, CommitId = "session." + (rev + 1), OperationId = "op." + (rev + 1),
        Patch = "{\"setting\": \"时钟\"}", Data = first.Data.Replace("测试角色", "第" + (rev + 1) + "版")
    };

    private void Create()
    {
        var result = store.Create(first, Allow);
        Assert.Equal("confirmed", result.Status);
        Assert.Equal(1, result.Rev);
    }

    [Fact]
    public void TrailingNewlineCannotAliasASlotInTheCatalogOrTheWriter()
    {
        Assert.False(SaveSlotKey.IsValid(Slot + "\n"));
        Assert.False(SaveSlotKey.IsValidExisting(Slot + "\n"));
        Assert.Throws<InvalidDataException>(() => JsonSaveStore.ValidateSlot(Slot + "\n"));
    }

    [Fact]
    public void FirstMoveDeniedLeavesAProvablyEmptySlotAcrossRestart()
    {
        store.MoveForTests = (_, _) => throw new IOException("denied before move");
        Assert.Equal("not_committed", store.Create(first, Allow).Status);
        Assert.Equal("not_committed", store.Query(first, true).Status);
        Assert.False(Directory.Exists(History));
        store.Dispose();
        using var reopened = new JsonSaveStore(root);
        Assert.Equal("confirmed", reopened.Create(first, Allow).Status);
    }

    [Fact]
    public void InterruptedFirstMoveLeavesOneUnpublishedSourceForAColdRetry()
    {
        string staged = LeaveInterruptedFirstMove();
        using var reopened = new JsonSaveStore(root);
        Assert.False(reopened.HasHistory(Slot));
        Assert.Equal("not_committed", reopened.Query(first, true).Status);
        Assert.Throws<FileNotFoundException>(() => reopened.Read(Slot));
        Assert.True(File.Exists(staged));
        var fresh = first with { SaveId = JsonSaveStore.NewSaveId(), CommitId = "fresh" };
        Assert.Equal("confirmed", reopened.Create(fresh, Allow).Status);
        Assert.Equal(fresh, reopened.Read(Slot).Request);
        Assert.Empty(Directory.GetFileSystemEntries(History));
        Assert.Empty(Directory.GetDirectories(root, ".first-*"));
    }

    private string LeaveInterruptedFirstMove()
    {
        using var stop = new InterruptedFirstWrite();
        store.MoveForTests = stop.Stop;
        Assert.Equal("unknown", store.Create(first, Allow).Status);
        Assert.Equal("unknown", store.Query(first, true).Status);
        Assert.Equal(stop.Source, Assert.Single(Directory.GetFiles(History)));
        Assert.False(File.Exists(FileName));
        store.Dispose();
        return stop.Source;
    }

    [Theory]
    [InlineData("empty")]
    [InlineData("changed")]
    [InlineData("renamed")]
    [InlineData("extra")]
    [InlineData("tombstone")]
    [InlineData("foreign_primary")]
    public void IncompleteOrConflictingFirstWriteProofCannotReleaseASlot(string fault)
    {
        string staged = LeaveInterruptedFirstMove();
        switch (fault)
        {
            case "empty": File.Delete(staged); break;
            case "changed": File.AppendAllText(staged, " "); break;
            case "renamed": File.Move(staged, Path.Combine(History, "first-invalid.pending")); break;
            case "extra": File.WriteAllText(Path.Combine(History, "prior"), "unknown"); break;
            case "tombstone": File.WriteAllText(Path.ChangeExtension(FileName, ".tombstone"), "{}"); break;
            case "foreign_primary": File.WriteAllText(FileName, first.Data); break;
        }
        using var reopened = new JsonSaveStore(root);
        Assert.True(reopened.HasHistory(Slot));
        Assert.Equal("unknown", reopened.Query(first, true).Status);
        Assert.Equal("unknown", reopened.Create(first, Allow).Status);
        Assert.True(Directory.Exists(History));
        if (fault == "foreign_primary") Assert.Equal(first.Data, File.ReadAllText(FileName));
        else Assert.False(File.Exists(FileName));
    }

    [Fact]
    public void AConsumedMoveWithMissingPrimaryIsNeverConsideredFresh()
    {
        store.MoveForTests = (tmp, dest) =>
        {
            File.Move(tmp, dest);
            File.Delete(dest);
            throw new IOException("lost after move");
        };
        Assert.Equal("unknown", store.Create(first, Allow).Status);
        Assert.Equal("unknown", store.Query(first, true).Status);
        store.Dispose();
        using var reopened = new JsonSaveStore(root);
        Assert.Equal("unknown", reopened.Create(first, Allow).Status);
        Assert.True(Directory.Exists(History));
    }

    [Fact]
    public void FlatImageColdReadAndQueryPreserveEveryOriginalCharacter()
    {
        Assert.Throws<FileNotFoundException>(() => store.Read(Slot));
        Create();
        var prior = File.ReadAllBytes(FileName);
        var request = Next();
        var result = store.Commit(request, Allow);
        Assert.Equal("confirmed", result.Status);
        Assert.Equal(2, result.Rev);
        Assert.Equal(64, result.Digest.Length);
        Assert.Equal(prior, File.ReadAllBytes(Assert.Single(Directory.GetFiles(History))));
        var disk = JObject.Parse(File.ReadAllText(FileName));
        Assert.Equal("3.0", (string)disk["version"]);
        Assert.Equal(result.Digest, (string)disk["_store"]["digest"]);
        Assert.Equal("第2版", (string)disk["0"][0]);
        Assert.Null(disk["_store"]["data"]);
        var wire = result.ToJson();
        Assert.Equal(new[] { "attempt","baseRev","commitId","digest","error","kind","operationId","rev","saveId","slot","status" },
            wire.Properties().Select(p => p.Name).Order(StringComparer.Ordinal));
        store.Dispose();
        using var reopened = new JsonSaveStore(root);
        var loaded = reopened.Read(Slot);
        Assert.Equal(JTokenType.String, loaded.BusinessData()["ext"]["future"]["date"].Type);
        Assert.Null(loaded.BusinessData()["_store"]);
        Assert.Equal(request, loaded.Request);
        Assert.Equal(request.Data, loaded.Data);
        Assert.Equal(result, reopened.Query(request));
        Assert.Equal("unknown", reopened.Query(first, publicationFenced: true).Status);
        Assert.Equal(2, reopened.Read(Slot).Rev);
    }

    [Fact]
    public void RevokingPermissionOrCommittingAnotherRevisionCannotDisproveAnEarlierConfirmation()
    {
        var a = store.Create(first, Allow);
        Assert.Equal("confirmed", a.Status);
        Assert.Equal(a, store.Create(first, () => false));
        var b = store.Commit(Next(), Allow);
        Assert.Equal("confirmed", b.Status);
        Assert.Equal(b, store.Commit(Next(), () => false));
        Assert.Equal("unknown", store.Create(first, Allow).Status);
        Assert.Equal("unknown", store.Create(first, () => false).Status);
        Assert.Equal("confirmed", store.Commit(Next(2), Allow).Status);
        Assert.Equal("unknown", store.Commit(Next(), () => false).Status);
        Assert.Equal(3, store.Read(Slot).Rev);
    }

    [Fact]
    public void ReplacingOnlyThePrimaryWithOlderBytesNeverReusesARevision()
    {
        Create();
        var old = File.ReadAllBytes(FileName);
        Assert.Equal("confirmed", store.Commit(Next(), Allow).Status);
        Assert.Equal("confirmed", store.Commit(Next(2), Allow).Status);
        File.WriteAllBytes(FileName, old);
        Assert.Throws<InvalidDataException>(() => store.Read(Slot));
        Assert.Equal("unknown", store.Commit(Next() with { CommitId = "branch" }, Allow).Status);
        Assert.Equal(old, File.ReadAllBytes(FileName));
    }

    [Fact]
    public void ReusedCommitIdNeverDisprovesAnEarlierPublication()
    {
        Create();
        Assert.Equal("confirmed", store.Commit(Next(), Allow).Status);
        var later = Next(2) with { CommitId = first.CommitId };
        Assert.Equal("confirmed", store.Commit(later, Allow).Status);
        Assert.Equal("unknown", store.Create(first, Allow).Status);
        Assert.Equal("unknown", store.Query(first, publicationFenced: true).Status);
        Assert.Equal("confirmed", store.Commit(later, Allow).Status);
    }

    [Fact]
    public void SameRequestNeverPublishesTwiceAndAllBindingDifferencesConflict()
    {
        Create();
        Assert.Equal("confirmed", store.Create(first, Allow).Status);
        var request = Next();
        var result = store.Commit(request, Allow);
        var prior = File.ReadAllBytes(FileName);
        store.ReplaceForTests = (_, _) => throw new Exception("unexpected publication");
        Assert.Equal(result, store.Commit(request, Allow));
        foreach (var change in new[] {
            request with { SaveId = JsonSaveStore.NewSaveId() }, request with { BaseRev = 2 },
            request with { Kind = "settings" }, request with { OperationId = "other" },
            request with { Attempt = 2 }, request with { Patch = "{}" },
            request with { Data = request.Data.Replace("第2版", "另一角色") },
            request with { Data = request.Data.Replace("{", "{ ") }
        })
        {
            Assert.Equal("commit_conflict", store.Commit(change, Allow).Error);
            Assert.Equal("unknown", store.Query(change, true).Status);
        }
        Assert.Equal(prior, File.ReadAllBytes(FileName));
        Assert.Single(Directory.GetFiles(History));
    }

    [Fact]
    public void OnlyExplicitFirstWriteCanCreateAndAnOldIdentityCannotReplaceTheSlot()
    {
        Assert.Equal("unknown", store.Commit(Next(), Allow).Status);
        Assert.Equal("not_committed", store.Commit(first, Allow).Status);
        Assert.Equal("not_committed", store.Create(Next(), Allow).Status);
        Assert.Equal("not_committed", store.Create(first, () => false).Status);
        Assert.False(File.Exists(FileName));
        Create();
        Assert.Equal("not_committed", store.Create(first with { CommitId = "other" }, Allow).Status);
        var foreign = Next() with { SaveId = JsonSaveStore.NewSaveId() };
        Assert.Equal("wrong_save", store.Commit(foreign, Allow).Error);
        Assert.Equal("unknown", store.Query(foreign, true).Status);
        Assert.Equal("wrong_base", store.Commit(Next(2), Allow).Error);
        Assert.Equal(first, store.Read(Slot).Request);
        Assert.Empty(Directory.GetFiles(History));
    }

    [Fact]
    public void OnlyStampedLegacyDeletionCanCreateADeletedFirstRevision()
    {
        var deleted = first with { Kind = "delete", Data = JsonSaveStore.DeletedData };
        string stamp = new string('A', 64);
        Assert.Equal("not_committed", store.Create(deleted, Allow).Status);
        Assert.Equal("not_committed", store.Commit(deleted, Allow).Status);
        Assert.Equal("invalid_import", store.ImportVerified(deleted, stamp, Allow).Error);
        Assert.Equal("invalid_import", store.ImportDeleted(deleted, "", Allow).Error);
        Assert.Equal("invalid_import", store.ImportDeleted(deleted, null, Allow).Error);
        Assert.Equal("invalid_import", store.ImportDeleted(deleted with { BaseRev = 1 }, stamp, Allow).Error);
        Assert.Equal("invalid_import", store.ImportDeleted(first, stamp, Allow).Error);
        Assert.Equal("not_committed", store.ImportDeleted(deleted with { Slot = "bookrun_0123456789abcdef01234567" }, stamp, Allow).Status);
        Assert.Equal("not_committed", store.ImportDeleted(deleted, stamp, () => false).Status);
        Assert.False(File.Exists(FileName));
        Assert.False(Directory.Exists(History));
        Assert.Equal("confirmed", store.ImportDeleted(deleted, stamp, Allow).Status);
        var image = store.Read(Slot, includeDeleted: true);
        Assert.True(image.Deleted);
        Assert.Equal(stamp, image.LegacyStamp);
        Assert.Equal("confirmed", store.Query(deleted).Status);
        Assert.Throws<InvalidDataException>(() => store.ReadRawForExport(Slot));

        // A correctly checksummed delete without the legacy binding must still fail decoding.
        var header = deleted.Binding();
        header["v"] = 1;
        header["rev"] = 1;
        header["patch"] = "";
        header["digest"] = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(
            System.Text.Encoding.UTF8.GetBytes(header.ToString(Formatting.None) + deleted.Data)));
        File.WriteAllText(FileName, "{\"_store\":" + header.ToString(Formatting.None) + "," + deleted.Data[1..]);
        Assert.Equal("invalid_deletion", Assert.Throws<InvalidDataException>(() => store.Read(Slot, includeDeleted: true)).Message);
    }

    [Fact]
    public void FutureDrugSchemaCannotCreateAnUnreadableRole()
    {
        var data = JObject.Parse(first.Data);
        data["ext"]["drugLoadout"] = new JObject { ["version"] = 4 };
        Assert.Equal("not_committed", store.Create(first with { Data = data.ToString() }, Allow).Status);
        Assert.False(File.Exists(FileName));
        data["ext"]["drugLoadout"]["version"] = 3;
        Assert.Equal("confirmed", store.Create(first with { Data = data.ToString() }, Allow).Status);
    }

    [Fact]
    public void StrictInputRejectsBadTypesInvalidGrowthDuplicateKeysAndClientMetadata()
    {
        var data = JObject.Parse(first.Data);
        data["0"][4] = -1;
        foreach (var bad in new[] {
            first with { SaveId = "not-a-save" }, first with { BaseRev = -1 },
            first with { BaseRev = 9007199254740991L }, first with { Attempt = 0 },
            first with { Attempt = 9007199254740992L }, first with { CommitId = "" },
            first with { Kind = " " }, first with { OperationId = null }, first with { Patch = null },
            first with { Patch = "{\"a\":1,\"a\":2}" }, first with { Patch = "oops" },
            first with { Data = data.ToString() }, first with { Data = "{}" },
            first with { Data = "{\"_store\":null," + first.Data[1..] },
            first with { Data = "{\"version\":\"3.0\"," + first.Data[1..] },
            first with { Data = first.Data + "{}" }
        })
            Assert.Equal("not_committed", store.Create(bad, Allow).Status);
        Assert.False(File.Exists(FileName));
        Assert.False(Directory.Exists(History));
    }

    [Theory]
    [InlineData(2)]
    [InlineData(9)]
    public void InvalidBalanceDoesNotCreateOrAdvanceSlot(int index)
    {
        var data = JObject.Parse(first.Data);
        data["0"][index] = 1.75;
        Assert.Equal("not_committed", store.Create(first with { Data = data.ToString() }, Allow).Status);
        Assert.False(File.Exists(FileName));
        Assert.False(Directory.Exists(History));

        data["0"][index] = "9007199254740991";
        Assert.Equal("confirmed", store.Create(first with { Data = data.ToString() }, Allow).Status);
        byte[] before = File.ReadAllBytes(FileName);
        data["0"][index] = "bad";
        Assert.Equal("not_committed", store.Commit(Next() with { Data = data.ToString() }, Allow).Status);
        Assert.Equal(before, File.ReadAllBytes(FileName));
        Assert.Empty(Directory.GetFileSystemEntries(History));
    }

    [Theory]
    [InlineData("../outside")]
    [InlineData("A\n")]
    [InlineData("NUL")]
    [InlineData("cOn")]
    [InlineData("LPT2")]
    [InlineData("com9")]
    [InlineData("x:stream")]
    [InlineData(".history")]
    [InlineData("slot.")]
    public void UnsafePathNeverReachesDisk(string slot)
    {
        Assert.Equal("not_committed", store.Create(first with { Slot = slot }, Allow).Status);
        Assert.Throws<InvalidDataException>(() => store.Read(slot));
        Assert.Empty(Directory.GetDirectories(root));
        Assert.Empty(Directory.GetFiles(root, "*.json"));
    }

    [Theory]
    [InlineData("directory")]
    [InlineData("tombstone")]
    [InlineData("empty")]
    [InlineData("legacy")]
    [InlineData("damaged")]
    [InlineData("deleted")]
    [InlineData("foreign")]
    [InlineData("malformed_header")]
    public void DamagedOrOccupiedSlotsNeverBecomeFreshOrDisappear(string kind)
    {
        switch (kind)
        {
            case "directory": Directory.CreateDirectory(FileName); break;
            case "tombstone": File.WriteAllText(Path.Combine(root, Slot + ".tombstone"), "deleted"); break;
            case "empty": File.WriteAllBytes(FileName, Array.Empty<byte>()); break;
            case "legacy": File.WriteAllText(FileName, first.Data); break;
            case "damaged": Create(); File.WriteAllText(FileName, File.ReadAllText(FileName).Replace("测试角色", "更改角色")); break;
            case "deleted": Create(); File.Delete(FileName); break;
            case "foreign":
                Assert.Equal("confirmed", store.Create(first with { Slot = "cf7_agent_peer" }, Allow).Status);
                File.Copy(Path.Combine(root, "cf7_agent_peer.json"), FileName);
                break;
            case "malformed_header": Create(); File.WriteAllText(FileName, File.ReadAllText(FileName).Replace("\"rev\":1", "\"rev\":2")); break;
        }
        var previous = File.Exists(FileName) ? File.ReadAllBytes(FileName) : null;
        Assert.Equal("unknown", store.Create(first, Allow).Status);
        Assert.Equal("unknown", store.Commit(Next(), Allow).Status);
        Assert.Equal("unknown", store.Query(first, true).Status);
        var error = Record.Exception(() => store.Read(Slot));
        Assert.NotNull(error);
        Assert.IsNotType<FileNotFoundException>(error);
        Assert.Equal(previous, File.Exists(FileName) ? File.ReadAllBytes(FileName) : null);
        if (kind == "directory") Assert.True(Directory.Exists(FileName));
    }

    [Fact]
    public void RevocationAtFinalGateAndFailedReplaceDoNotAdvanceTheBaseline()
    {
        Create();
        int admission = 0;
        var request = Next();
        Assert.Equal("not_committed", store.Commit(request, () => ++admission == 1).Status);
        Assert.Equal(2, admission);
        Assert.Equal(first, store.Read(Slot).Request);
        Assert.Equal("unknown", store.Query(request).Status);
        Assert.Equal("not_committed", store.Query(request, true).Status);
        store.ReplaceForTests = (_, dest) => { File.Delete(dest); throw new IOException("partial"); };
        Assert.Equal("not_committed", store.Commit(request, Allow).Status);
        Assert.Equal(first, store.Read(Slot).Request);
        Assert.Single(Directory.GetFiles(History));
    }

    [Fact]
    public void ThrownAfterSuccessfulReplaceIsConfirmedByReadback()
    {
        Create();
        int writes = 0;
        store.ReplaceForTests = (tmp, dest) =>
        {
            writes++;
            File.Replace(tmp, dest, null);
            throw new IOException("return lost");
        };
        var result = store.Commit(Next(), Allow);
        Assert.Equal("confirmed", result.Status);
        Assert.Equal(result, store.Query(Next()));
        Assert.Equal(result, store.Commit(Next(), Allow));
        Assert.Equal(1, writes);
    }

    [Fact]
    public void UnreadableAfterReplacementBlocksAllWritesUntilExactQuery()
    {
        Create();
        FileStream held = null;
        store.ReplaceForTests = (tmp, dest) =>
        {
            File.Replace(tmp, dest, null);
            held = File.Open(dest, FileMode.Open, FileAccess.ReadWrite, FileShare.None);
            throw new IOException("readback denied");
        };
        try
        {
            Assert.Equal("unknown", store.Commit(Next(), Allow).Status);
            Assert.Equal("unknown", store.Query(Next(), true).Status);
        }
        finally { held?.Dispose(); }
        store.ReplaceForTests = null;
        Assert.Equal("query_required", store.Commit(Next(), Allow).Error);
        Assert.Equal("unknown", store.Query(Next() with { Attempt = 2 }, true).Status);
        Assert.Equal("query_required", store.Commit(Next(2), Allow).Error);
        Assert.Equal("confirmed", store.Query(Next()).Status);
        Assert.Equal("confirmed", store.Commit(Next(2), Allow).Status);
        Assert.Equal(3, store.Read(Slot).Rev);
    }

    [Fact]
    public void ReplacingOnlyThePrimaryWithAnUnrelatedFreshHeadCannotAbandonLocalHistory()
    {
        Create();
        Assert.Equal("confirmed", store.Commit(Next(), Allow).Status);
        using var other = new JsonSaveStore(Path.Combine(root, "another-install"));
        var incoming = first with { SaveId = JsonSaveStore.NewSaveId(), CommitId = "incoming" };
        Assert.Equal("confirmed", other.Create(incoming, Allow).Status);
        var alien = File.ReadAllBytes(Path.Combine(other.SavesDir, Slot + ".json"));
        var retired = File.ReadAllBytes(Assert.Single(Directory.GetFiles(History, "*.json")));
        store.Dispose();
        File.WriteAllBytes(FileName, alien);
        using var cold = new JsonSaveStore(root);
        Assert.Throws<InvalidDataException>(() => cold.Read(Slot, reconcileHistory: true));
        Assert.Equal("unknown", cold.Commit(Next() with { SaveId = incoming.SaveId }, Allow).Status);
        Assert.Equal(alien, File.ReadAllBytes(FileName));
        Assert.Equal(retired, File.ReadAllBytes(Assert.Single(Directory.GetFiles(History, "*.json"))));
    }

    [Fact]
    public void APreviousHeadAndPreviousGenerationBothStayRetiredEvenAfterAnExternalCopy()
    {
        Create();
        var old = File.ReadAllBytes(FileName);
        Assert.Equal("confirmed", store.Commit(Next(), Allow).Status);
        var current = File.ReadAllBytes(FileName);
        File.WriteAllBytes(FileName, old);
        Assert.Throws<InvalidDataException>(() => store.Read(Slot));
        File.WriteAllBytes(FileName, current);
        var expected = store.Read(Slot);
        var rebuilt = first with { CommitId = "replace", SaveId = JsonSaveStore.NewSaveId(), Kind = "create" };
        Assert.Equal("confirmed", store.Create(rebuilt, Allow, expected).Status);
        File.WriteAllBytes(FileName, current);
        Assert.Throws<InvalidDataException>(() => store.Read(Slot));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void UnpublishedBackupsNeverRetireTheHead(bool deleting)
    {
        Create();
        var original = store.Read(Slot);
        store.ReplaceForTests = (_, _) => throw new IOException("replacement denied");
        if (deleting) Assert.Throws<IOException>(() => store.Delete(original, Allow));
        else Assert.Equal("not_committed", store.Commit(Next(), Allow).Status);
        Assert.EndsWith(".prepared", Assert.Single(Directory.GetFiles(History)));
        store.Dispose();
        using var reopened = new JsonSaveStore(root);
        Assert.Equal(original, reopened.Read(Slot, true));
        Assert.Equal("confirmed", reopened.Commit(Next(), Allow).Status);
        Assert.EndsWith(".json", Assert.Single(Directory.GetFiles(History)));
    }

    [Theory]
    [InlineData(false, "intact")]
    [InlineData(true, "intact")]
    [InlineData(false, "malformed")]
    [InlineData(true, "malformed")]
    [InlineData(false, "other_revision")]
    [InlineData(true, "other_revision")]
    public void ColdPreviewOnlySurfacesTheBoundPreparedPredecessorWithoutRetiringIt(bool replacement, string condition)
    {
        Create();
        var firstHead = store.Read(Slot);
        Assert.Equal("confirmed", store.Commit(Next(), Allow).Status);
        var prior = store.Read(Slot);
        store.RetireForTests = (_, _) => throw new IOException("interrupted after replace");
        var result = replacement
            ? store.Create(first with { Kind = "create", SaveId = JsonSaveStore.NewSaveId(), CommitId = "rebuild" }, Allow, prior)
            : store.Commit(Next(2) with { Kind = "edit", Patch = "" }, Allow);
        Assert.Equal("unknown", result.Status);
        store.Dispose();
        string prepared = Path.Combine(History, first.SaveId + ".2.json.prepared");
        Assert.True(File.Exists(prepared));
        if (condition == "malformed") File.WriteAllText(prepared, "{broken");
        if (condition == "other_revision") File.Copy(Path.Combine(History, first.SaveId + ".1.json"), prepared, true);
        var bytes = File.ReadAllBytes(prepared);
        using var cold = new JsonSaveStore(root);
        var head = cold.Read(Slot);
        Assert.Equal(replacement ? 1 : 3, head.Rev);
        if (replacement) Assert.Empty(cold.ListHistory(head));
        if (condition == "intact")
        {
            var history = cold.ListHistory(head, includePrevious: true);
            if (replacement) Assert.Equal(prior, Assert.Single(history));
            else Assert.Equal(new[] { prior, firstHead }, history);
        }
        else Assert.Throws<InvalidDataException>(() => cold.ListHistory(head, includePrevious: true));
        Assert.Equal(bytes, File.ReadAllBytes(prepared));
        Assert.False(File.Exists(Path.Combine(History, first.SaveId + ".2.json")));
    }

    [Fact]
    public void PreparedFilesFurtherBackThanTheDirectPredecessorAreNotOffered()
    {
        Create();
        Assert.Equal("confirmed", store.Commit(Next(), Allow).Status);
        var prior = store.Read(Slot);
        Assert.Equal("confirmed", store.Commit(Next(2), Allow).Status);
        string path = Path.Combine(History, first.SaveId + ".1.json");
        File.Move(path, path + ".prepared");
        Assert.Equal(prior, Assert.Single(store.ListHistory(store.Read(Slot))));
        Assert.True(File.Exists(path + ".prepared"));
    }

    [Theory]
    [InlineData("query")]
    [InlineData("cold")]
    [InlineData("moved")]
    [InlineData("conflict")]
    public void FailedRetirementRequiresTheExactPredecessorBeforeConfirmation(string recovery)
    {
        Create();
        var original = store.Read(Slot);
        store.RetireForTests = (from, to) =>
        {
            if (recovery == "moved") File.Move(from, to);
            throw new IOException("rename failed");
        };
        var request = Next();
        var result = store.Commit(request, Allow);
        Assert.Equal(recovery == "moved" ? "confirmed" : "unknown", result.Status);
        if (recovery == "moved") return;
        Assert.Equal("unknown", store.Commit(Next(2), Allow).Status);
        Assert.Equal("unknown", store.Query(request, true).Status);
        Assert.Equal(2, store.Read(Slot).Rev);
        var staged = Assert.Single(Directory.GetFiles(History));
        Assert.EndsWith(".prepared", staged);
        store.RetireForTests = null;
        if (recovery == "query")
        {
            Assert.Equal("confirmed", store.Query(request, true).Status);
            Assert.False(File.Exists(staged));
            return;
        }
        store.Dispose();
        using var reopened = new JsonSaveStore(root);
        if (recovery == "conflict")
        {
            File.WriteAllText(staged[..^9], "unrelated");
            Assert.ThrowsAny<Exception>(() => reopened.Read(Slot, true));
            Assert.True(File.Exists(staged));
            Assert.Equal("unknown", reopened.Commit(Next(2), Allow).Status);
            return;
        }
        var head = reopened.Read(Slot, true);
        Assert.Equal(original, Assert.Single(reopened.ListHistory(head)));
        Assert.False(File.Exists(staged));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void RetirementRejectsAnotherValidImageOfTheSameLengthEvenAfterMove(bool afterMove)
    {
        Create();
        var original = File.ReadAllBytes(FileName);
        using var other = new JsonSaveStore(Path.Combine(root, "other"));
        var alternate = first with { OperationId = "op.2" };
        Assert.Equal("confirmed", other.Create(alternate, Allow).Status);
        var wrong = File.ReadAllBytes(Path.Combine(other.SavesDir, Slot + ".json"));
        Assert.Equal(original.Length, wrong.Length);
        Assert.False(original.AsSpan().SequenceEqual(wrong));
        string path = Path.Combine(History, first.SaveId + ".1.json");
        string changed = afterMove ? path : path + ".prepared";
        bool moved = false;
        store.ReplaceForTests = (from, to) =>
        {
            File.Replace(from, to, null, true);
            if (!afterMove) File.WriteAllBytes(changed, wrong);
        };
        store.RetireForTests = (from, to) =>
        {
            moved = true;
            File.Move(from, to);
            if (afterMove) File.WriteAllBytes(to, wrong);
        };
        var request = Next();
        Assert.Equal("unknown", store.Commit(request, Allow).Status);
        Assert.Equal(afterMove, moved);
        Assert.Equal("unknown", store.Query(request, true).Status);
        Assert.Equal(wrong, File.ReadAllBytes(changed));
        Assert.Equal(2, store.Read(Slot).Rev);
        store.Dispose();
        using var cold = new JsonSaveStore(root);
        Assert.Equal("unknown", cold.Query(request, true).Status);
        File.WriteAllBytes(changed, original);
        Assert.Equal("confirmed", cold.Query(request, true).Status);
        Assert.Equal(original, File.ReadAllBytes(path));
    }

    [Fact]
    public void RetentionNeverRemovesCorruptOrNonCanonicalHistoryEntries()
    {
        Create();
        for (int i = 1; i < 6; i++) Assert.Equal("confirmed", store.Commit(Next(i), Allow).Status);
        string prefix = Path.Combine(History, first.SaveId + ".");
        var original = File.ReadAllBytes(prefix + "1.json");
        File.WriteAllBytes(prefix + "01.json", original);
        File.WriteAllText(prefix + "1.json", "corrupt");
        Assert.Equal("confirmed", store.Commit(Next(6), Allow).Status);
        Assert.Equal("confirmed", store.Commit(Next(7), Allow).Status);
        Assert.Equal("corrupt", File.ReadAllText(prefix + "1.json"));
        Assert.True(File.Exists(prefix + "2.json"));
        File.WriteAllBytes(prefix + "1.json", original);
        Assert.Equal("confirmed", store.Commit(Next(8), Allow).Status);
        Assert.False(File.Exists(prefix + "1.json"));
        Assert.False(File.Exists(prefix + "2.json"));
        Assert.False(File.Exists(prefix + "3.json"));
        Assert.Equal(original, File.ReadAllBytes(prefix + "01.json"));
    }

    [Fact]
    public void RetentionIsBoundedAndAConflictingBackupIsNeverOverwritten()
    {
        Create();
        for (int i = 1; i <= 8; i++)
            Assert.Equal("confirmed", store.Commit(Next(i), Allow).Status);
        Assert.Equal(5, Directory.GetFiles(History).Length);
        var conflict = Path.Combine(History, first.SaveId + ".9.json.prepared");
        File.WriteAllText(conflict, "unknown bytes");
        Assert.Equal("not_committed", store.Commit(Next(9), Allow).Status);
        Assert.Equal("unknown bytes", File.ReadAllText(conflict));
        Assert.Equal(9, store.Read(Slot).Rev);
    }

    [Theory]
    [InlineData(1)]
    [InlineData(2)]
    public void RestoreRejectsAValidButUnrelatedBranchWithTheSameIdentityAndRevision(int revision)
    {
        Create();
        Assert.Equal("confirmed", store.Commit(Next(), Allow).Status);
        Assert.Equal("confirmed", store.Commit(Next(2), Allow).Status);
        var head = store.Read(Slot);
        var before = File.ReadAllBytes(FileName);
        var trusted = store.ListHistory(head).Single(i => i.Rev == revision);
        using var other = new JsonSaveStore(Path.Combine(root, "branch"));
        Assert.Equal("confirmed", other.Create(first with { CommitId = "branch" }, Allow).Status);
        if (revision == 2) Assert.Equal("confirmed", other.Commit(Next(), Allow).Status);
        var branch = other.Read(Slot);
        Assert.NotEqual(trusted.Digest, branch.Digest);
        File.Copy(Path.Combine(other.SavesDir, Slot + ".json"),
            Path.Combine(History, first.SaveId + "." + revision + ".json"), true);
        Assert.Throws<InvalidDataException>(() => store.ListHistory(head));
        Assert.Throws<InvalidDataException>(() => store.Restore(head, branch, Allow));
        Assert.Equal(before, File.ReadAllBytes(FileName));
    }

    [Fact]
    public async Task DisposeDrainsPublicationBeforeReleasingTheDirectory()
    {
        Create();
        Assert.Throws<IOException>(() => new JsonSaveStore(Path.Combine(root, ".")));
        using var entered = new ManualResetEventSlim();
        using var release = new ManualResetEventSlim();
        store.ReplaceForTests = (tmp, dest) =>
        {
            entered.Set();
            if (!release.Wait(TimeSpan.FromSeconds(10))) throw new TimeoutException();
            File.Replace(tmp, dest, null);
        };
        var write = Task.Run(() => store.Commit(Next(), Allow));
        Assert.True(entered.Wait(TimeSpan.FromSeconds(10)));
        var close = Task.Run(store.Dispose);
        try
        {
            Assert.Throws<IOException>(() => new JsonSaveStore(root));
            Assert.False(close.IsCompleted);
        }
        finally { release.Set(); }
        Assert.Equal("confirmed", (await write).Status);
        await close;
        Assert.Equal("closed", store.Commit(Next(2), Allow).Error);
        using var nextOwner = new JsonSaveStore(root);
        Assert.Equal(Next(), nextOwner.Read(Slot).Request);
    }
}
