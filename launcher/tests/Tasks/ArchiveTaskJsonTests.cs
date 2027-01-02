using System;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using CF7Launcher.Bus;
using CF7Launcher.Save;
using CF7Launcher.Tasks;
using CF7Launcher.Tests.Save;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Tasks;

public sealed class ArchiveTaskJsonTests : IDisposable
{
    private const string Slot = "cf7_agent_json";
    private readonly string root = Directory.CreateTempSubdirectory("cf7-archive-json-").FullName;
    private readonly JsonSaveStore store;
    private readonly ArchiveTask archive;
    private readonly MessageRouter router = new();
    private int call;
    private volatile int current = 1;
    private string Primary => Path.Combine(root, Slot + ".json");

    public ArchiveTaskJsonTests()
    {
        store = new JsonSaveStore(root);
        archive = new ArchiveTask(store) { JsonGenerationReady = generation => generation == current };
        router.RegisterAsyncForGeneration("archive", archive.HandleAsync);
    }

    public void Dispose()
    {
        Assert.True(archive.CloseJsonStore(10000));
        Directory.Delete(root, true);
    }

    private JObject Enroll()
    {
        Assert.Null(archive.AdmitJsonSlot(Slot, 0, true));
        return archive.BindJsonSlot(Slot, current);
    }

    private static JObject Commit(JObject grant, long rev)
    {
        var data = SaveMigratorTests.BuildValidMydata();
        data["0"][4] = 1000 + rev;
        return new JObject
        {
            ["op"] = "commit", ["slot"] = grant["slot"], ["saveId"] = grant["saveId"],
            ["grant"] = grant["grant"], ["baseRev"] = rev, ["commitId"] = "c." + rev,
            ["kind"] = rev == 0 ? "create" : "manual", ["operationId"] = "op." + rev,
            ["attempt"] = 1, ["patch"] = "", ["data"] = data.ToString(Formatting.None)
        };
    }

    private async Task<JObject> Send(JObject payload, int generation = -1)
    {
        int id = Interlocked.Increment(ref call);
        var message = new JObject { ["task"] = "archive", ["callId"] = id, ["payload"] = payload };
        var ready = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        Assert.Null(router.ProcessMessage(message.ToString(Formatting.None),
            generation == -1 ? current : generation, value => ready.SetResult(value)));
        var result = JObject.Parse(await ready.Task.WaitAsync(TimeSpan.FromSeconds(10)));
        Assert.Equal(id, (int)result["callId"]);
        Assert.Equal("archive", (string)result["task"]);
        return result;
    }

    private async Task<JObject> Maintenance(string command, string slot, string token = null, string offer = null,
        ArchiveTask target = null)
    {
        var completion = new TaskCompletionSource<JObject>(TaskCreationOptions.RunContinuationsAsynchronously);
        var payload = new JObject { ["slot"] = slot, ["saveToken"] = token, ["importTicket"] = offer };
        if (command == "undo_edit") payload["undoToken"] = token;
        (target ?? archive).DispatchJsonMaintenance(command, payload, value => completion.SetResult(value));
        return await completion.Task.WaitAsync(TimeSpan.FromSeconds(10));
    }

    [Theory]
    [InlineData("edit")]
    [InlineData("import")]
    [InlineData("rebuild")]
    [InlineData("fresh")]
    public async Task PublicationDuringDeferredLaunchRevokesOnlyTheUnissuedGrant(string mode)
    {
        JsonSaveSnapshot before = null;
        if (mode != "fresh")
        {
            Assert.Equal("confirmed", (string)(await Send(Commit(Enroll(), 0)))["status"]);
            Reconnect();
            before = archive.AdmitJsonSlot(Slot, 0);
            if (mode == "rebuild") archive.AdmitJsonRebuild(before);
        }
        else Assert.Null(archive.AdmitJsonSlot(Slot, 0, true));

        var copy = SaveMigratorTests.BuildValidMydata();
        copy["0"][4] = 3512;
        if (mode == "edit" || mode == "rebuild")
            archive.ApplyJsonEdit(Slot, before.Digest, copy.ToString());
        else
            Assert.True((bool)(await Maintenance("import_commit", Slot, before?.Digest,
                archive.PrepareJsonImport(copy.ToString())))["success"]);

        Assert.Throws<InvalidOperationException>(() => archive.BindJsonSlot(Slot, current));
        var live = archive.AdmitJsonSlot(Slot, 0);
        var grant = archive.BindJsonSlot(Slot, current);
        Assert.Equal(3512, (int)live.BusinessData()["0"][4]);
        Assert.Equal(live.SaveId, (string)grant["saveId"]);
        Assert.Equal(live.Rev, (long)grant["rev"]);
        Assert.Throws<InvalidOperationException>(() => archive.ApplyJsonEdit(Slot, live.Digest, copy.ToString()));
        Assert.False((bool)(await Maintenance("import_commit", Slot, live.Digest,
            archive.PrepareJsonImport(copy.ToString())))["success"]);
        Assert.Equal(live, store.Read(Slot));
    }

    [Theory]
    [InlineData("bookshelf", "lee-trial")]
    [InlineData("wastelandRecruit", "wasteland-recruit")]
    public async Task PortableResultsAndExactPreviousGenerationKeepEarningsWithoutCleanupAuthority(string key, string book)
    {
        var first = await Send(Commit(Enroll(), 0));
        Assert.Equal("confirmed", (string)first["status"]);
        var active = new JObject
        {
            ["slot"] = Run, ["originSlot"] = Slot, ["bookId"] = book,
            ["outcome"] = "active", ["seed"] = 46, ["startedAt"] = 237
        };
        if (book == "wasteland-recruit")
        {
            active["route"] = new JArray("m0");
            active["actor"] = new JObject { ["name"] = "recruit", ["level"] = 1, ["experience"] = 0, ["skills"] = new JObject() };
        }
        var enrolled = await Send(EnrollBook(first, 1, "entry.portable", active, key));
        Assert.Equal("confirmed", (string)enrolled["status"]);
        var playGrant = archive.PrepareJsonTransition("play", Slot, Run, current, "entry.portable", (string)enrolled["grant"]);
        var childCreate = Commit(playGrant, 0);
        var childData = JObject.Parse((string)childCreate["data"]);
        var childRun = (JObject)active.DeepClone();
        childRun["outcome"] = "victory";
        if (book == "wasteland-recruit")
        {
            childRun["actor"]["level"] = 20;
            childRun["actor"]["experience"] = 50000;
            childRun["graduate"] = true;
        }
        childData["ext"] = new JObject { ["bookRun"] = childRun };
        childCreate["data"] = childData.ToString(Formatting.None);
        var childCreated = await Send(childCreate);
        Assert.Equal("confirmed", (string)childCreated["status"]);
        var childMove = Commit(childCreated, 1);
        childMove["kind"] = "transition";
        childMove["operationId"] = "return.portable";
        childMove["data"] = childData.ToString(Formatting.None);
        var moved = await Send(childMove);
        Assert.Equal("confirmed", (string)moved["status"]);
        var home = archive.PrepareJsonTransition("return", Run, Slot, current, "return.portable", (string)moved["grant"]);

        var settle = Commit(home, 2);
        settle["kind"] = "reward";
        var actor = JObject.Parse((string)settle["data"]);
        actor["0"][4] = 1000;
        var record = new JObject { ["bookId"] = book, ["runId"] = Run, ["outcome"] = "victory", ["score"] = 72 };
        actor["ext"] = new JObject { [key] = new JObject { ["lastRun"] = Run, ["lastTrialRecord"] = record } };
        settle["data"] = actor.ToString(Formatting.None);
        Assert.Equal("confirmed", (string)(await Send(settle))["status"]);
        var prior = store.Read(Slot);
        var exported = await Maintenance("export", Slot);
        var portable = (string)exported["data"];
        Assert.True((bool)exported["success"]);
        Assert.Null(JObject.Parse(portable)["ext"][key]["lastRun"]);
        Assert.Equal(prior, store.Read(Slot));
        Reconnect();
        foreach (var data in new[] { portable, prior.Data })
        {
            var target = "cf7_agent_" + Guid.NewGuid().ToString("N")[..10];
            Assert.True((bool)(await Maintenance("import_commit", target, null,
                archive.PrepareJsonImport(data)))["success"]);
            Check(archive.AdmitJsonSlot(target, 0));
        }
        var invalid = prior.BusinessData();
        invalid["ext"][key]["lastTrialRecord"]["runId"] = "other";
        Assert.Throws<InvalidDataException>(() => archive.PrepareJsonImport(invalid.ToString()));
        Assert.Throws<InvalidDataException>(() => archive.PrepareJsonImport(
            (string)Book(new JObject(), 1, "entry", false)["data"]));
        Assert.Throws<InvalidDataException>(() => archive.PrepareJsonImport(
            (string)Book(new JObject(), 1, "entry", true)["data"]));

        archive.AdmitJsonRebuild(prior);
        var fresh = archive.BindJsonSlot(Slot, current);
        Assert.Equal("confirmed", (string)(await Send(Commit(fresh, 0)))["status"]);
        Reconnect();
        var replaced = store.Read(Slot);
        Assert.Equal(prior, Assert.Single(archive.ListJsonHistory(replaced)));
        var restored = archive.RestoreJsonSlot(replaced, prior);
        Check(restored);
        Assert.NotEqual(replaced.SaveId, restored.SaveId);
        Assert.Equal(restored, archive.AdmitJsonSlot(Slot, 0));

        void Check(JsonSaveSnapshot item)
        {
            Assert.NotEqual(prior.SaveId, item.SaveId);
            Assert.Equal(1000, (int)item.BusinessData()["0"][4]);
            var state = item.BusinessData()["ext"][key];
            Assert.Null(state["lastRun"]);
            Assert.True(JToken.DeepEquals(record, state["lastTrialRecord"]));
        }
    }

    private void Reconnect()
    {
        archive.RevokeJsonGeneration(current);
        current++;
    }

    [Theory]
    [InlineData("edit")]
    [InlineData("import")]
    [InlineData("delete")]
    public async Task UnknownMaintenanceResolvesBeforeGrantInTheSameStore(string command)
    {
        var created = await Send(Commit(Enroll(), 0));
        Assert.Equal("confirmed", (string)created["status"]);
        Reconnect();
        var before = archive.AdmitJsonSlot(Slot, 0);
        var changed = SaveMigratorTests.BuildValidMydata();
        changed["0"][4] = 951;
        store.RetireForTests = (_, _) => throw new IOException("history busy");
        if (command == "edit")
            Assert.Throws<IOException>(() => archive.ApplyJsonEdit(Slot, before.Digest, changed.ToString()));
        else if (command == "delete")
            Assert.Throws<IOException>(() => archive.DeleteJsonSlot(before));
        else
            Assert.False((bool)(await Maintenance("import_commit", Slot, before.Digest,
                archive.PrepareJsonImport(changed.ToString())))["success"]);
        var published = store.Read(Slot, includeDeleted: true);
        Assert.NotEqual(before.Digest, published.Digest);
        Assert.Equal("json_recovery_required",
            Assert.Throws<InvalidOperationException>(() => archive.AdmitJsonSlot(Slot, 0)).Message);
        Assert.Throws<InvalidOperationException>(() => archive.BindJsonSlot(Slot, current));
        store.RetireForTests = null;
        if (command == "delete")
        {
            Assert.True(published.Deleted);
            archive.AdmitJsonRebuild(published);
        }
        else
        {
            Assert.Equal(published, archive.AdmitJsonSlot(Slot, 0));
            Assert.Equal(951, (int)published.BusinessData()["0"][4]);
        }
        var grant = archive.BindJsonSlot(Slot, current);
        var next = Commit(grant, command == "delete" ? 0 : published.Rev);
        next["commitId"] = "after-recovery";
        Assert.Equal("confirmed", (string)(await Send(next))["status"]);
        Assert.Equal("after-recovery", store.Read(Slot).Request.CommitId);
    }

    [Fact]
    public async Task OnlyHostAdmissionCanGrantAConnectionAndAnAbsentSlotStaysAbsentUntilCommit()
    {
        Assert.Equal(root, archive.SavesDir);
        Assert.False(Directory.Exists(Path.Combine(root, "saves")));
        Assert.Throws<InvalidOperationException>(() => archive.BindJsonSlot(Slot, current));
        Assert.Throws<FileNotFoundException>(() => archive.AdmitJsonSlot(Slot, 0));
        Assert.Null(archive.AdmitJsonSlot(Slot, 0, true));
        var open = new JObject { ["op"] = "open", ["slot"] = Slot };
        Assert.Equal("unknown", (string)(await Send(open))["status"]);
        Assert.Throws<InvalidOperationException>(() => archive.BindJsonSlot("other", current));
        Assert.Throws<InvalidOperationException>(() => archive.BindJsonSlot(Slot, 0));
        var grant = archive.BindJsonSlot(Slot, current);
        Assert.Equal(0, (long)grant["rev"]);
        Assert.NotNull(grant["grant"]);
        Assert.False(File.Exists(Primary));
        var first = Commit(grant, 0);
        Assert.Equal("unknown", (string)(await Send(first, 2))["status"]);
        Assert.False(File.Exists(Primary));
        Assert.Equal("confirmed", (string)(await Send(first))["status"]);
        Assert.Equal("confirmed", (string)(await Send(first))["status"]);
        Assert.Equal(1, store.Read(Slot).Rev);
        var business = archive.PreviewJsonSlot(Slot).Data;
        Assert.Null(business["_store"]);
        Assert.Equal(1000, (int)business["0"][4]);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task ReconnectOnlySettlesTheExactAttemptAndRevokesThePreviousGrant(bool wasSent)
    {
        var grant = Enroll();
        var request = Commit(grant, 0);
        if (wasSent) Assert.Equal("confirmed", (string)(await Send(request))["status"]);
        Reconnect();
        Assert.Equal("unknown", (string)(await Send(request, 1))["status"]);
        Assert.Equal("unknown", (string)(await Send(request))["status"]);
        var query = (JObject)request.DeepClone();
        query["op"] = "query";
        var result = await Send(query);
        Assert.Equal(wasSent ? "confirmed" : "not_committed", (string)result["status"]);
        Assert.Equal(wasSent, File.Exists(Primary));
        Assert.NotEqual((string)grant["grant"], (string)result["grant"]);
        var replay = await Send(query);
        Assert.Equal((string)result["grant"], (string)replay["grant"]);
        query["attempt"] = 2;
        Assert.Equal("unknown", (string)(await Send(query))["status"]);
        Assert.Equal("unknown", (string)(await Send(request))["status"]);
        var next = Commit(result, wasSent ? 1 : 0);
        Assert.Equal("confirmed", (string)(await Send(next))["status"]);
        Assert.Equal(wasSent ? 2 : 1, store.Read(Slot).Rev);
    }

    [Theory]
    [InlineData("manual", true)]
    [InlineData("manual", false)]
    [InlineData("background", true)]
    [InlineData("transition", true)]
    [InlineData("transition", false)]
    public async Task ExitReceiptsBindKindAndManualFlushAlsoBindsSlotAndDigest(string kind, bool sameOperation)
    {
        var created = await Send(Commit(Enroll(), 0));
        var request = Commit(created, 1);
        request["kind"] = kind;
        string commit = (string)request["commitId"], id = (string)request["saveId"];
        if (sameOperation) request["operationId"] = commit;
        var reply = await Send(request);
        Assert.Equal("confirmed", (string)reply["status"]);
        string digest = (string)reply["digest"];
        Assert.Matches("^[0-9A-F]{64}$", digest);
        Assert.Equal(kind == "transition", archive.IsCurrentExitCommit(current, (string)request["operationId"], commit, id, 2));
        Assert.Equal(kind == "manual" && sameOperation, archive.IsCurrentManualCommit(current, Slot, commit, id, 2, digest));
        Assert.False(archive.IsCurrentManualCommit(current, Slot + "_other", commit, id, 2, digest));
        string different = (digest[0] == 'A' ? "B" : "A") + digest[1..];
        Assert.False(archive.IsCurrentManualCommit(current, Slot, commit, id, 2, different));
        Assert.False(archive.IsCurrentManualCommit(current + 1, Slot, commit, id, 2, digest));
    }

    [Fact]
    public async Task CurrentProofNeedsTheConfirmedOperationInThisLiveGeneration()
    {
        var request = Commit(Enroll(), 0);
        string id = (string)request["saveId"];
        bool Matches() => archive.CurrentJsonCommit(current, "op.0", "c.0", id, 1) != null;
        Assert.False(Matches());
        var proof = await Send(request);
        Assert.True(Matches());
        Assert.Null(archive.CurrentJsonCommit(current, "wrong", "c.0", id, 1));
        Assert.Null(archive.CurrentJsonCommit(current, "op.0", "other", id, 1));
        Assert.Null(archive.CurrentJsonCommit(current, "op.0", "c.0", id, 2));
        Assert.Null(archive.CurrentJsonCommit(current, "op.0", "c.0", "other", 1));
        Reconnect();
        Assert.False(Matches());
        Assert.Null(archive.CurrentJsonCommit(1, "op.0", "c.0", id, 1));
        request["op"] = "query";
        proof = await Send(request);
        Assert.True(Matches());
        archive.JsonWriteAdmission = _ => false;
        Assert.Equal("not_committed", (string)(await Send(Commit(proof, 1)))["status"]);
        Assert.False(Matches());
    }

    [Fact]
    public async Task SettlementObserversRunBeforeRepliesMayRetryAndNeverTurnErrorsIntoDenials()
    {
        var first = Commit(Enroll(), 0);
        var observed = new System.Collections.Generic.List<JsonSaveResult>();
        archive.JsonSettled = proof =>
        {
            observed.Add(proof);
            if (observed.Count == 1) throw new IOException("observer offline");
        };
        var reply = await Send(first);
        Assert.Equal("confirmed", (string)reply["status"]);
        Assert.Equal("confirmed", Assert.Single(observed).Status);
        first["op"] = "query";
        await Send(first);
        Assert.Equal(2, observed.Count);
        Assert.Same(observed[0], observed[1]);
        first["attempt"] = 2;
        Assert.Equal("unknown", (string)(await Send(first))["status"]);
        Assert.Equal(2, observed.Count);
        var absent = Commit(reply, 1);
        absent["op"] = "query";
        Assert.Equal("not_committed", (string)(await Send(absent))["status"]);
        Assert.Equal("not_committed", observed[2].Status);
        await Send(absent);
        Assert.Same(observed[2], observed[3]);
    }

    [Fact]
    public async Task EachTerminalReplyConsumesOneGrantAndLosingAReplyCannotOverwriteItsProof()
    {
        var grant = Enroll();
        var first = Commit(grant, 0);
        first["operationId"] = "2026-12-29T10:05:00.000Z";
        var a = Send(first);
        var b = Send(Commit(grant, 1));
        var proof = await a;
        Assert.Equal("confirmed", (string)proof["status"]);
        Assert.Equal((string)first["operationId"], store.Read(Slot).Request.OperationId);
        Assert.NotEqual((string)grant["grant"], (string)proof["grant"]);
        Assert.Equal("unknown", (string)(await b)["status"]);
        Assert.Equal(1, store.Read(Slot).Rev);
        archive.JsonWriteAdmission = _ => false;
        Assert.Equal((string)proof["digest"], (string)(await Send(first))["digest"]);
        archive.JsonWriteAdmission = null;
        var query = Commit(proof, 1);
        query["op"] = "query";
        query["commitId"] = first["commitId"];
        Assert.Equal("unknown", (string)(await Send(query))["status"]);
        Reconnect();
        first["op"] = "query";
        var recovered = await Send(first);
        Assert.Equal("confirmed", (string)recovered["status"]);
        Reconnect();
        var replay = await Send(first);
        Assert.NotEqual((string)recovered["grant"], (string)replay["grant"]);
        Assert.Equal("confirmed", (string)(await Send(Commit(replay, 1)))["status"]);
        first["op"] = "commit";
        Assert.Equal("unknown", (string)(await Send(first))["status"]);
        Assert.Equal(2, store.Read(Slot).Rev);
    }

    [Fact]
    public async Task NeverSentInvalidDataIsProvablyAbsentOnlyForTheFencedOriginalGrant()
    {
        var grant = Enroll();
        var request = Commit(grant, 0);
        request["data"] = "{}";
        request["op"] = "query";
        Reconnect();
        var proof = await Send(request);
        Assert.Equal("not_committed", (string)proof["status"]);
        Assert.NotEqual((string)grant["grant"], (string)proof["grant"]);
        Assert.Equal((string)proof["grant"], (string)(await Send(request))["grant"]);
        request["data"] = "{ }";
        Assert.Equal("unknown", (string)(await Send(request))["status"]);
        Assert.False(File.Exists(Primary));
    }

    [Fact]
    public async Task RejectedBusinessDataCanBeQueriedExactlyAfterDisconnect()
    {
        var grant = Enroll();
        var request = Commit(grant, 0);
        request["data"] = "{}";
        var rejected = await Send(request);
        Assert.Equal("not_committed", (string)rejected["status"]);
        Assert.NotEqual((string)grant["grant"], (string)rejected["grant"]);
        Reconnect();
        request["op"] = "query";
        request["data"] = "{ }";
        Assert.Equal("unknown", (string)(await Send(request))["status"]);
        request["data"] = "{}";
        var proof = await Send(request);
        Assert.Equal("not_committed", (string)proof["status"]);
        Assert.Equal("invalid_request", (string)proof["error"]);
        Assert.False(File.Exists(Primary));
        Assert.Equal("confirmed", (string)(await Send(Commit(proof, 0)))["status"]);
    }

    [Fact]
    public async Task OpenCannotChangeRoleOrSkipAnUnacknowledgedRevision()
    {
        var grant = Enroll();
        string id = (string)grant["saveId"];
        var created = new System.Collections.Generic.List<JsonSaveRequest>();
        archive.CharacterPublished = created.Add;
        Assert.Empty(created);
        Assert.True(archive.IsUnpublishedCreate(current, Slot));
        Assert.False(archive.IsUnpublishedCreate(current + 1, Slot));
        Assert.False(archive.IsUnpublishedCreate(current, "other"));
        var result = await Send(Commit(grant, 0));
        Assert.Equal("confirmed", (string)result["status"]);
        var draft = Assert.Single(created);
        Assert.Equal((Slot, "op.0", "c.0", id, 0L, "create"),
            (draft.Slot, draft.OperationId, draft.CommitId, draft.SaveId, draft.BaseRev, draft.Kind));
        Assert.False(archive.IsUnpublishedCreate(current, Slot));
        grant["grant"] = result["grant"];
        var open = (JObject)grant.DeepClone();
        open["op"] = "open";
        Reconnect();
        Assert.Equal("unknown", (string)(await Send(open))["status"]);
        open["rev"] = 1;
        open["slot"] = "foreign";
        Assert.Equal("unknown", (string)(await Send(open))["status"]);
        open["slot"] = Slot;
        var replacement = await Send(open);
        Assert.Equal("ready", (string)replacement["status"]);
        Assert.Null(replacement["data"]);
        Assert.Single(created);
        Assert.Null(archive.CurrentJsonCommit(current, "op.0", "c.0", id, 1));
        Assert.Equal("unknown", (string)(await Send(Commit(grant, 1)))["status"]);
        Assert.Equal("confirmed", (string)(await Send(Commit(replacement, 1)))["status"]);
        Assert.Single(created);
    }

    [Fact]
    public async Task ClientCannotInvokeHostMaintenanceOrSubstituteSettingsIntents()
    {
        var grant = Enroll();
        grant["grant"] = (await Send(Commit(grant, 0)))["grant"];
        var before = File.ReadAllBytes(Primary);
        foreach (string op in new[] { "shadow", "delete", "reset", "undo_edit", "load_raw", "list" })
        {
            var payload = Commit(grant, 1);
            payload["op"] = op;
            Assert.Equal("unknown", (string)(await Send(payload))["status"]);
        }
        foreach (string kind in new[] { "create", "restore", "delete", "import", "book", "settings" })
        {
            var payload = Commit(grant, 1);
            payload["kind"] = kind;
            Assert.Equal("unknown", (string)(await Send(payload))["status"]);
        }
        Assert.False(archive.PreviewJsonSlot(Slot, includeDeleted: true).Current.Deleted);
        var settings = Commit(grant, 1);
        settings["patch"] = "{\"volume\":1}";
        Assert.Equal("unknown", (string)(await Send(settings))["status"]);
        settings["kind"] = "settings";
        var rejection = await Send(settings);
        Assert.Equal("not_committed", (string)rejection["status"]);
        Assert.Equal(before, File.ReadAllBytes(Primary));
        archive.JsonWriteAdmission = r => r.Kind == "settings" && r.Patch == (string)settings["patch"];
        Assert.Equal("not_committed", (string)(await Send(settings))["status"]);
        settings["grant"] = rejection["grant"];
        Assert.Equal("confirmed", (string)(await Send(settings))["status"]);
        Assert.Equal(2, store.Read(Slot).Rev);
    }

    [Fact]
    public async Task UnknownPublicationSurvivesReconnectAndBlocksRoleReplacementUntilExactProof()
    {
        var grant = Enroll();
        grant["grant"] = (await Send(Commit(grant, 0)))["grant"];
        FileStream held = null;
        store.ReplaceForTests = (tmp, dest) =>
        {
            File.Replace(tmp, dest, null);
            held = File.Open(dest, FileMode.Open, FileAccess.ReadWrite, FileShare.None);
            throw new IOException("readback blocked");
        };
        var pending = Commit(grant, 1);
        try
        {
            Assert.Equal("unknown", (string)(await Send(pending))["status"]);
            Reconnect();
            Assert.Throws<InvalidOperationException>(() => archive.AdmitJsonSlot("another", current, true));
            var open = (JObject)grant.DeepClone();
            open["op"] = "open";
            open["rev"] = 1;
            Assert.Equal("unknown", (string)(await Send(open))["status"]);
        }
        finally { held?.Dispose(); }
        store.ReplaceForTests = null;
        var query = (JObject)pending.DeepClone();
        query["op"] = "query";
        query["attempt"] = 2;
        Assert.Equal("unknown", (string)(await Send(query))["status"]);
        Assert.Equal("unknown", (string)(await Send(Commit(grant, 2)))["status"]);
        query["attempt"] = 1;
        var proof = await Send(query);
        Assert.Equal("confirmed", (string)proof["status"]);
        Assert.Equal(2, (long)proof["rev"]);
        Assert.Equal("confirmed", (string)(await Send(Commit(proof, 2)))["status"]);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task RebuildMustProveThePreviousRevisionBeforeIssuingANewIdentity(bool deleted)
    {
        var first = await Send(Commit(Enroll(), 0));
        Assert.Equal("confirmed", (string)first["status"]);
        if (!deleted) Assert.Equal("confirmed", (string)(await Send(Commit(first, 1)))["status"]);
        Reconnect();
        if (deleted) archive.DeleteJsonSlot(store.Read(Slot));
        var head = store.Read(Slot, includeDeleted: true);
        var previous = Assert.Single(Directory.GetFiles(Path.Combine(root, ".history", Slot)));
        File.Move(previous, previous + ".missing");
        Assert.Throws<InvalidDataException>(() => archive.AdmitJsonRebuild(head));
        Assert.Throws<InvalidOperationException>(() => archive.BindJsonSlot(Slot, current));
        Assert.Equal(head, store.Read(Slot, includeDeleted: true));
        File.Move(previous + ".missing", previous);
        archive.AdmitJsonRebuild(head);
        Assert.Equal(0, (long)archive.BindJsonSlot(Slot, current)["rev"]);
    }

    [Fact]
    public async Task RebuildChangesIdentityOnlyAtTheFirstSuccessfulCreate()
    {
        var oldGrant = Enroll();
        var first = await Send(Commit(oldGrant, 0));
        var old = archive.InspectJsonSlot(Slot);
        Assert.Throws<InvalidOperationException>(() => archive.AdmitJsonRebuild(old));
        Reconnect();
        archive.AdmitJsonRebuild(old);
        var next = archive.BindJsonSlot(Slot, current);
        Assert.NotEqual(old.SaveId, (string)next["saveId"]);
        Assert.Equal(0, (long)next["rev"]);
        Assert.Equal(old, store.Read(Slot));
        Assert.Equal("unknown", (string)(await Send(Commit(first, 1)))["status"]);
        store.ReplaceForTests = (_, _) => throw new IOException("denied");
        var rejected = await Send(Commit(next, 0));
        Assert.Equal("not_committed", (string)rejected["status"]);
        Assert.Equal(old, store.Read(Slot));
        store.ReplaceForTests = null;
        var done = await Send(Commit(rejected, 0));
        Assert.Equal("confirmed", (string)done["status"]);
        Assert.Equal(1, (long)done["rev"]);
        Assert.Equal((string)next["saveId"], store.Read(Slot).SaveId);
        Reconnect();
        Assert.Throws<InvalidOperationException>(() => archive.DeleteJsonSlot(old));
        Assert.Throws<InvalidOperationException>(() => archive.AdmitJsonRebuild(old));
        Assert.Equal(old, Assert.Single(archive.ListJsonHistory(store.Read(Slot))));
        Assert.Single(Directory.GetFiles(Path.Combine(root, ".history", Slot)));
    }

    [Fact]
    public async Task RecoveryAndDeletionNeedAnInactiveExactRevisionAndVerifiedHistory()
    {
        var first = await Send(Commit(Enroll(), 0));
        var a = archive.InspectJsonSlot(Slot);
        await Send(Commit(first, 1));
        var b = archive.InspectJsonSlot(Slot);
        Assert.Equal(a, Assert.Single(archive.ListJsonHistory(b)));
        Assert.Throws<InvalidOperationException>(() => archive.DeleteJsonSlot(b));
        Assert.Throws<InvalidOperationException>(() => archive.RestoreJsonSlot(b, a));
        Reconnect();
        Assert.Throws<InvalidOperationException>(() => archive.DeleteJsonSlot(a));
        Assert.Throws<InvalidDataException>(() => archive.RestoreJsonSlot(b, a with { Digest = b.Digest }));
        var restored = archive.RestoreJsonSlot(b, a);
        Assert.Equal(3, restored.Rev);
        Assert.Equal(a.Data, restored.Data);
        Assert.Equal(b.SaveId, restored.SaveId);
        Assert.Equal("restore", restored.Request.Kind);
        Assert.Throws<InvalidOperationException>(() => archive.DeleteJsonSlot(b));
        archive.SettingsWriteAdmission = _ => false;
        Assert.Throws<InvalidOperationException>(() => archive.DeleteJsonSlot(restored));
        archive.SettingsWriteAdmission = null;
        var bytes = File.ReadAllBytes(Primary);
        archive.DeleteJsonSlot(restored);
        var deleted = store.Read(Slot, includeDeleted: true);
        Assert.True(deleted.Deleted);
        Assert.True(deleted.Follows(restored));
        Assert.Equal(bytes, File.ReadAllBytes(Path.Combine(root, ".history", Slot, restored.SaveId + ".3.json")));
        Assert.True(archive.PreviewJsonSlot(Slot, includeDeleted: true).Current.Deleted);
        Assert.Empty(archive.JsonCatalog());
        Assert.False(File.Exists(Path.ChangeExtension(Primary, ".tombstone")));
        Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0, true));
        Assert.True(archive.CloseJsonStore(10000));
        using var reopened = new JsonSaveStore(root);
        Assert.Throws<InvalidDataException>(() => reopened.Read(Slot));
    }

    [Fact]
    public async Task ColdEditPreviewAndOfferKeepPreparedHistoryReadOnlyUntilUndo()
    {
        Assert.Equal("confirmed", (string)(await Send(Commit(Enroll(), 0)))["status"]);
        Reconnect();
        var initial = store.Read(Slot);
        var data = initial.BusinessData();
        data["0"][0] = "第一次编辑";
        var prior = archive.ApplyJsonEdit(Slot, initial.Digest, data.ToString(Formatting.None));
        data["0"][0] = "第二次编辑";
        store.RetireForTests = (_, _) => throw new IOException("interrupted after replace");
        Assert.Throws<IOException>(() => archive.ApplyJsonEdit(Slot, prior.Digest, data.ToString(Formatting.None)));
        Assert.True(archive.CloseJsonStore(10000));
        string path = Path.Combine(root, ".history", Slot, prior.SaveId + ".2.json");
        byte[] bytes = File.ReadAllBytes(path + ".prepared");
        using var reopened = new JsonSaveStore(root);
        var cold = new ArchiveTask(reopened);
        try
        {
            var listed = new TaskCompletionSource<JObject>(TaskCreationOptions.RunContinuationsAsynchronously);
            cold.ListJsonRoles(listed.SetResult);
            var entry = Assert.Single((JArray)(await listed.Task.WaitAsync(TimeSpan.FromSeconds(10)))["slots"]);
            var head = reopened.Read(Slot);
            Assert.Equal("edit", head.Request.Kind);
            Assert.True((bool)entry["jsonHistory"]);
            Assert.Equal(head.Digest, (string)entry["editUndoToken"]);
            Assert.Equal(new[] { prior, initial }, cold.ListJsonHistory(head));
            var offer = cold.OfferJsonHistory(Slot);
            Assert.Equal(2, ((JArray)offer["versions"]).Count);
            Assert.Equal("第一次编辑", (string)offer["versions"][0]["name"]);
            Assert.Equal(bytes, File.ReadAllBytes(path + ".prepared"));
            Assert.False(File.Exists(path));
            var undo = await Maintenance("undo_edit", Slot, (string)entry["editUndoToken"], target: cold);
            Assert.True((bool)undo["success"]);
            var restored = reopened.Read(Slot);
            Assert.Equal("restore", restored.Request.Kind);
            Assert.Equal(prior.Data, restored.Data);
            Assert.True(restored.Follows(head));
            Assert.Equal(bytes, File.ReadAllBytes(path));
            Assert.False(File.Exists(path + ".prepared"));
        }
        finally { Assert.True(cold.CloseJsonStore(10000)); }
    }

    [Fact]
    public async Task RawLegacyFallbackHonorsTrialAndDeletionAndCannotResurrectALostPrimary()
    {
        string project = Path.Combine(root, "project");
        string legacy = SaveResolutionContext.LegacyPath(project);
        Directory.CreateDirectory(legacy);
        string path = Path.Combine(legacy, Slot + ".json");
        string raw = SaveMigratorTests.BuildValidMydata().ToString(Formatting.Indented);
        File.WriteAllText(path, raw);
        var fp = new SolFileLocator(Path.Combine(project, "fp"));
        var context = new SaveResolutionContext(fp, archive, Path.Combine(project, "game.swf"), project);
        archive.LegacyImporter = new LegacySaveImporter(context, fp, null,
            new SolFileLocator(Path.Combine(project, "es")), Path.Combine(project, "journal"));
        Assert.Equal(raw, (string)(await Maintenance("load_raw", Slot))["data"]);
        Assert.False(File.Exists(Primary));
        Assert.False(Directory.Exists(Path.Combine(legacy, ".runtime-handoff")));
        Assert.False(Directory.Exists(Path.Combine(root, ".legacy-originals")));
        store.TrialSlot = "cf7_agent_r4_f732_0e1234";
        Assert.False((bool)(await Maintenance("load_raw", Slot))["success"]);
        Assert.Throws<InvalidOperationException>(() => store.ReadRawForExport(Slot));
        store.TrialSlot = null;
        string marker = Path.ChangeExtension(path, ".tombstone");
        File.WriteAllBytes(marker, Array.Empty<byte>());
        Assert.False((bool)(await Maintenance("load_raw", Slot))["success"]);
        File.Delete(marker);
        archive.AdmitJsonSlot(Slot, 0);
        Assert.Equal(File.ReadAllText(Primary), (string)(await Maintenance("load_raw", Slot))["data"]);
        File.Delete(Primary);
        Assert.True(Directory.Exists(Path.Combine(root, ".history", Slot)));
        Assert.Equal("slot_absent", Assert.Throws<FileNotFoundException>(() => store.ReadRawForExport(Slot)).Message);
        Assert.False((bool)(await Maintenance("load_raw", Slot))["success"]);
        Assert.Equal(raw, File.ReadAllText(path));
        Assert.False(File.Exists(Primary));
    }

    [Fact]
    public async Task ACreateGrantCannotPublishARevisionZeroDeletion()
    {
        var grant = Enroll();
        var deletion = Commit(grant, 0);
        deletion["kind"] = "delete";
        deletion["data"] = JsonSaveStore.DeletedData;
        Assert.Equal("invalid_request", (string)(await Send(deletion))["error"]);
        Assert.False(File.Exists(Primary));
        Assert.False(store.HasHistory(Slot));
        Assert.Equal("confirmed", (string)(await Send(Commit(grant, 0)))["status"]);
    }

    [Fact]
    public async Task RawExportCannotReadOtherRolesEvenWithAValidKey()
    {
        var grant = Enroll();
        Assert.Equal("confirmed", (string)(await Send(Commit(grant, 0)))["status"]);
        Reconnect();
        var current = store.Read(Slot);
        byte[] before = File.ReadAllBytes(Primary);
        Assert.Equal(current.Data, (string)(await Maintenance("load", Slot))["data"]);
        Assert.True((bool)(await Maintenance("load_raw", Slot))["success"]);
        store.TrialSlot = "cf7_agent_r4_f732_0e1234";
        foreach (string command in new[] { "load_raw", "export", "load", "history_list", "delete", "save" })
        {
            var response = await Maintenance(command, Slot, current.Digest);
            Assert.False((bool)response["success"]);
            Assert.Equal("save_review_required", (string)response["error"]);
            Assert.Null(response["data"]);
        }
        Assert.Equal(before, File.ReadAllBytes(Primary));
    }

    [Fact]
    public async Task RecreatingADeletedSlotNeedsItsExactHeadAndNeverOffersItAsACharacter()
    {
        var grant = Enroll();
        var old = await Send(Commit(grant, 0));
        var first = store.Read(Slot);
        Reconnect();
        archive.DeleteJsonSlot(first);
        var deleted = store.Read(Slot, includeDeleted: true);
        Assert.True(deleted.Deleted);
        Assert.Equal("{\"deleted\":true}", deleted.Data);
        Assert.Throws<InvalidOperationException>(() => archive.InspectRebuild(Slot, first.Digest));
        foreach (string verb in new[] { "load", "export", "load_raw", "delete", "save", "import_commit" })
            Assert.False((bool)(await Maintenance(verb, Slot, deleted.Digest, archive.PrepareJsonImport(first.Data)))["success"]);
        var listed = new TaskCompletionSource<JObject>(TaskCreationOptions.RunContinuationsAsynchronously);
        archive.ListJsonRoles(row => listed.SetResult(row));
        var entry = (await listed.Task.WaitAsync(TimeSpan.FromSeconds(5)))["slots"][0];
        Assert.True((bool)entry["tombstoned"]);
        Assert.False((bool)entry["inconsistent"]);
        Assert.Equal(deleted.Digest, (string)entry["saveToken"]);
        Assert.Null(entry["jsonHistory"]);
        var expected = archive.InspectRebuild(Slot, (string)entry["saveToken"]);
        archive.AdmitJsonRebuild(expected);
        var draft = archive.BindJsonSlot(Slot, current);
        Assert.NotEqual(first.SaveId, (string)draft["saveId"]);
        var open = (JObject)draft.DeepClone();
        open["op"] = "open";
        Reconnect();
        var ready = await Send(open);
        Assert.Equal("ready", (string)ready["status"]);
        var query = Commit(ready, 0);
        query["op"] = "query";
        var unsent = await Send(query);
        Assert.Equal("not_committed", (string)unsent["status"]);
        Assert.Equal(deleted, store.Read(Slot, includeDeleted: true));
        Assert.Equal("unknown", (string)(await Send(Commit(old, 1)))["status"]);
        store.ReplaceForTests = (_, _) => throw new IOException("replacement denied");
        var rejection = await Send(Commit(unsent, 0));
        Assert.Equal("not_committed", (string)rejection["status"]);
        Assert.True(archive.PreviewJsonSlot(Slot, includeDeleted: true).Current.Deleted);
        store.ReplaceForTests = (temp, file) => { File.Replace(temp, file, null); throw new IOException("lost reply"); };
        var confirmed = await Send(Commit(rejection, 0));
        Assert.Equal("confirmed", (string)confirmed["status"]);
        var latest = store.Read(Slot);
        Assert.Equal((string)draft["saveId"], latest.SaveId);
        Assert.Equal(1, latest.Rev);
        Assert.False(archive.PreviewJsonSlot(Slot, includeDeleted: true).Current.Deleted);
        Assert.Empty(archive.ListJsonHistory(latest));
        Assert.Throws<InvalidDataException>(() => store.Restore(latest, deleted, () => true));
        Assert.Throws<InvalidDataException>(() => store.Restore(latest, first, () => true));
        Reconnect();
        Assert.Throws<InvalidOperationException>(() => archive.InspectRebuild(Slot, deleted.Digest));
        Assert.Equal(latest, archive.AdmitJsonSlot(Slot, 0));
    }

    private const string Run = "bookrun_0123456789abcdef01234567";
    private static JObject Book(JObject grant, long revision, string operation, bool child)
    {
        var payload = Commit(grant, revision);
        var active = new JObject { ["slot"] = Run, ["originSlot"] = Slot, ["bookId"] = "cf6-sting",
            ["routeId"] = "type61", ["outcome"] = "active", ["seed"] = 46, ["startedAt"] = 237 };
        var data = JObject.Parse((string)payload["data"]);
        data["ext"] = child ? new JObject { ["bookRun"] = active }
            : new JObject { ["bookshelf"] = new JObject { ["active"] = active } };
        payload["data"] = data.ToString(Formatting.None);
        payload["operationId"] = operation;
        if (revision != 0) payload["kind"] = "transition";
        return payload;
    }

    private static JObject EnrollBook(JObject grant, long revision, string operation, JObject activeOverride = null, string section = "bookshelf")
    {
        var payload = Book(grant, revision, operation, false);
        var data = JObject.Parse((string)payload["data"]);
        // Entry charge must preserve baseline character tuple (Commit(Enroll(), 0) wrote XP=1000).
        data["0"][4] = 1000;
        var active = activeOverride != null
            ? (JObject)activeOverride.DeepClone()
            : (JObject)data["ext"]["bookshelf"]["active"];
        active["entryOperation"] = operation;
        active["entryCost"] = 0;
        data["ext"] = new JObject
        {
            [section] = new JObject { ["active"] = active },
            ["rewardInbox"] = JObject.Parse(@"{'v':2,'storeId':'s','sequence':0,'commitRevision':1,'legacy':{'v':1},
                'entries':[],'lastCommit':{'operationId':'" + operation + @"','fingerprint':'book.entry|" + (string)active["slot"] + @"',
                'beforeRevision':0,'afterRevision':1,'result':{'success':true}}}")
        };
        payload["data"] = data.ToString(Formatting.None);
        return payload;
    }

    [Theory]
    [InlineData("recruit")]
    [InlineData("missing")]
    [InlineData("ordinary")]
    public async Task OnlyAValidDormantRecruitCanStayEnrolledAcrossRoleSwitch(string lane)
    {
        const string target = "cf7_agent_another";
        void Seed(string key, JObject data)
        {
            var request = new JsonSaveRequest(key, JsonSaveStore.NewSaveId(), 0, JsonSaveStore.NewSaveId(),
                "create", "setup", 1, "", data.ToString(Formatting.None));
            Assert.Equal("confirmed", store.Create(request, () => true).Status);
        }
        Seed(target, SaveMigratorTests.BuildValidMydata());
        var created = await Send(Commit(Enroll(), 0));
        JObject payload;
        if (lane != "ordinary")
        {
            var active = new JObject { ["slot"] = Run, ["originSlot"] = Slot, ["bookId"] = "wasteland-recruit",
                ["outcome"] = "active", ["startedAt"] = 1000, ["seed"] = 123, ["route"] = new JArray("m0"),
                ["actor"] = new JObject { ["name"] = "recruit" } };
            if (lane == "recruit")
            {
                var recruit = SaveMigratorTests.BuildValidMydata();
                recruit["ext"] = new JObject { ["bookRun"] = active.DeepClone() };
                Seed(Run, recruit);
                payload = Book(created, 1, "switch.test", false);
                var parent = JObject.Parse((string)payload["data"]);
                parent["ext"] = new JObject { ["wastelandRecruit"] = new JObject { ["active"] = active } };
                payload["data"] = parent.ToString(Formatting.None);
            }
            else
            {
                payload = EnrollBook(created, 1, "entry.switch.test", active, "wastelandRecruit");
            }
        }
        else
        {
            payload = EnrollBook(created, 1, "entry.switch.test");
        }
        var saved = await Send(payload);
        Assert.Equal("confirmed", (string)saved["status"]);
        string switchOp = lane == "recruit" ? "switch.test" : "entry.switch.test";
        JObject Switch() => archive.PrepareJsonTransition("switch", Slot, target, current, switchOp, (string)saved["grant"]);
        if (lane == "recruit")
        {
            Assert.Equal(target, (string)Switch()["slot"]);
            Assert.Equal(Run, (string)store.Read(Slot).BusinessData()["ext"]["wastelandRecruit"]["active"]["slot"]);
        }
        else if (lane == "ordinary") Assert.Equal("active_book", Assert.Throws<InvalidOperationException>(Switch).Message);
        else Assert.Throws<FileNotFoundException>(Switch);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("money")]
    [InlineData("experience")]
    [InlineData("equipment")]
    [InlineData("inventory")]
    [InlineData("stash")]
    [InlineData("receipt")]
    [InlineData("operation")]
    [InlineData("history")]
    public async Task EntryRequiresRecoverableChargeBeforePublishingButCheckpointDoesNotPayAgain(string changed)
    {
        var baseline = Commit(Enroll(), 0);
        var data = JObject.Parse((string)baseline["data"]);
        data["0"][2] = 125;
        data["ext"] = JObject.Parse(@"{'rewardInbox':{'v':2,'storeId':'s','sequence':0,
            'entries':[],'commitRevision':0,'legacy':{'v':1}}}");
        baseline["data"] = data.ToString(Formatting.None);
        var first = await Send(baseline);
        Assert.Equal("confirmed", (string)first["status"]);

        var entry = Book(first, 1, "entry.test", false);
        data["ext"]["bookshelf"] = JObject.Parse((string)entry["data"])["ext"]["bookshelf"];
        var active = data["ext"]["bookshelf"]["active"];
        active["entryOperation"] = "entry.test";
        active["entryCost"] = 25;
        data["0"][2] = 100;
        var inbox = data["ext"]["rewardInbox"];
        inbox["commitRevision"] = 1;
        inbox["lastCommit"] = JObject.Parse(@"{'operationId':'entry.test','fingerprint':'book.entry|" + Run +
            @"','beforeRevision':0,'afterRevision':1,'result':{'success':true}}");
        if (changed == "money") data["0"][2] = 99;
        if (changed == "experience") data["0"][4] = 1001;
        if (changed == "equipment") data["1"][16] = 3;
        if (changed == "inventory") data["inventory"]["装备栏"]["hand"] = "changed";
        if (changed == "stash") inbox["sequence"] = 1;
        if (changed == "receipt") inbox["lastCommit"]["result"]["gold"] = 10;
        if (changed == "operation") active["entryOperation"] = "entry.other";
        if (changed == "history") Directory.CreateDirectory(Path.Combine(root, ".history", Run));
        entry["data"] = data.ToString(Formatting.None);
        var proof = await Send(entry);
        Assert.Equal(changed == null ? "confirmed" : "not_committed", (string)proof["status"]);
        Assert.Equal((string)(changed == null ? entry["data"] : baseline["data"]), store.Read(Slot).Data);
        if (changed != null) return;

        var child = Book(archive.PrepareJsonTransition("play", Slot, Run, current,
            "entry.test", (string)proof["grant"]), 0, "start", true);
        var created = await Send(child);
        Assert.Equal("confirmed", (string)created["status"]);
        var returning = await Send(Book(created, 1, "return", true));
        var home = archive.PrepareJsonTransition("return", Run, Slot, current,
            "return", (string)returning["grant"]);
        var checkpoint = Book(home, 2, "checkpoint", false);
        active["reloaded"] = true;
        checkpoint["data"] = data.ToString(Formatting.None);
        Assert.Equal("confirmed", (string)(await Send(checkpoint))["status"]);
    }

    private static JObject RefundBook(JObject grant, long revision, string entryOperation, string runSlot = Run,
        long refundedCost = 0, long restoredMoney = 1000, string section = "bookshelf", long priorInboxRev = 1,
        JObject priorSectionState = null)
    {
        var payload = Commit(grant, revision);
        payload["kind"] = "reward";
        payload["operationId"] = "refund." + entryOperation;
        var data = JObject.Parse((string)payload["data"]);
        data["0"][2] = restoredMoney;
        data["0"][4] = 1000;
        var state = priorSectionState != null ? (JObject)priorSectionState.DeepClone() : new JObject();
        state.Remove("active");
        data["ext"] = new JObject
        {
            [section] = state,
            ["rewardInbox"] = JObject.Parse(@"{'v':2,'storeId':'s','sequence':0,'commitRevision':" + (priorInboxRev + 1) + @",'legacy':{'v':1},
                'entries':[],'lastCommit':{'operationId':'refund." + entryOperation + @"','fingerprint':'book.refund|" + runSlot + @"',
                'beforeRevision':" + priorInboxRev + @",'afterRevision':" + (priorInboxRev + 1) + @",'result':{'success':true,'refunded':" + refundedCost + @"}}}")
        };
        payload["data"] = data.ToString(Formatting.None);
        return payload;
    }

    private static JObject Transfer(JObject proof, string op = "transfer") => new()
    {
        ["op"] = op, ["kind"] = "play", ["slot"] = Slot, ["target"] = Run,
        ["operationId"] = "entry.test", ["grant"] = proof["grant"]
    };

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task TransferWireSurvivesDisconnectBeforeOrAfterActivationAndRollsBackAnUnpublishedChild(bool sent)
    {
        var parent = await Send(EnrollBook(await Send(Commit(Enroll(), 0)), 1, "entry.test"));
        var entry = Transfer(parent);
        var home = Transfer(parent, "rollback");
        var calls = new System.Collections.Generic.List<string>();
        archive.AuthorizeTransition = (kind, slot, target, op, rollback) =>
            () => calls.Add(kind + "|" + slot + "|" + target + "|" + op + "|" + rollback);
        var first = sent ? await Send(entry) : null;
        Reconnect();
        var ready = await Send(entry);
        Assert.True((bool)ready["success"]);
        Assert.Equal("ready", (string)ready["status"]);
        Assert.Equal("transfer", (string)ready["op"]);
        Assert.Equal("entry.test", (string)ready["operationId"]);
        Assert.Equal(Run, (string)ready["slot"]);
        Assert.Equal(0, (long)ready["rev"]);
        Assert.Null(ready["data"]);
        Assert.Equal("play|" + Slot + "|" + Run + "|entry.test|False", calls[^1]);
        if (sent)
        {
            Assert.Equal((string)first["saveId"], (string)ready["saveId"]);
            Assert.NotEqual((string)first["grant"], (string)ready["grant"]);
        }
        var rejected = await Send(Commit(ready, 0));
        Assert.Equal("not_committed", (string)rejected["status"]);
        var wrong = (JObject)home.DeepClone();
        wrong["target"] = "other";
        Assert.Equal("unknown", (string)(await Send(wrong))["status"]);
        var restored = await Send(home);
        Assert.Equal("ready", (string)restored["status"]);
        Assert.Equal("rollback", (string)restored["op"]);
        Assert.Equal(Slot, (string)restored["slot"]);
        Assert.Equal(store.Read(Slot).Data, (string)restored["data"]);
        Assert.Equal("play|" + Slot + "|" + Run + "|entry.test|True", calls[^1]);
        Assert.NotEqual((string)parent["grant"], (string)restored["grant"]);
        Assert.Equal("unknown", (string)(await Send(entry))["status"]);
        Reconnect();
        var replay = await Send(home);
        Assert.Equal("ready", (string)replay["status"]);
        Assert.NotEqual((string)restored["grant"], (string)replay["grant"]);
        Assert.Equal("confirmed", (string)(await Send(RefundBook(replay, 2, "entry.test")))["status"]);
        Assert.Equal("unknown", (string)(await Send(home))["status"]);
    }

    [Fact]
    public async Task TransferCannotReuseAnAuthorizationAfterRejectionOrSubstituteAnotherOriginal()
    {
        var parent = await Send(EnrollBook(await Send(Commit(Enroll(), 0)), 1, "entry.test"));
        var entry = Transfer(parent);
        foreach (string field in new[] { "slot", "grant", "operationId", "extra" })
        {
            var wrong = (JObject)entry.DeepClone();
            wrong[field] = "other";
            Assert.Equal("unknown", (string)(await Send(wrong))["status"]);
        }
        var denied = await Send(entry);
        Assert.Equal("not_committed", (string)denied["status"]);
        Assert.NotEqual((string)entry["grant"], (string)denied["grant"]);
        Assert.Equal(Slot, (string)denied["slot"]);
        int activations = 0;
        archive.AuthorizeTransition = (_, _, _, _, _) => () => activations++;
        Assert.Equal((string)denied["grant"], (string)(await Send(entry))["grant"]);
        Reconnect();
        var replay = await Send(entry);
        Assert.Equal("not_committed", (string)replay["status"]);
        Assert.NotEqual((string)denied["grant"], (string)replay["grant"]);
        Assert.Equal(0, activations);
        Assert.Equal("confirmed", (string)(await Send(RefundBook(replay, 2, "entry.test")))["status"]);
        Assert.Equal("unknown", (string)(await Send(entry))["status"]);
    }

    [Fact]
    public async Task AFailedPostActivationObserverCanRepeatButCannotUndoACommittedChild()
    {
        var parent = await Send(EnrollBook(await Send(Commit(Enroll(), 0)), 1, "entry.test"));
        var entry = Transfer(parent);
        archive.AuthorizeTransition = (_, _, _, _, _) => () => throw new IOException("settings unavailable");
        var lost = await Send(entry);
        Assert.Equal("unknown", (string)lost["status"]);
        Assert.Null(lost["grant"]);
        Reconnect();
        archive.AuthorizeTransition = (_, _, _, _, _) => () => { };
        var ready = await Send(entry);
        var published = await Send(Book(ready, 0, "first.child", true));
        Assert.Equal("confirmed", (string)published["status"]);
        var child = store.Read(Run);
        Reconnect();
        Assert.Equal("unknown", (string)(await Send(entry))["status"]);
        Assert.Equal("unknown", (string)(await Send(Transfer(parent, "rollback")))["status"]);
        Assert.Equal(child, store.Read(Run));
    }

    [Fact]
    public async Task LostActivationAndReturnIssueOnlyTheMatchingRoleAndOnlyForTheApprovedOperation()
    {
        var first = await Send(Commit(Enroll(), 0));
        var parent = await Send(EnrollBook(first, 1, "entry.play.1"));
        string grant = (string)parent["grant"];
        JObject Enter(string op) => archive.PrepareJsonTransition("play", Slot, Run, current, op, grant);
        Assert.Throws<InvalidOperationException>(() => Enter("entry.play.2"));
        var child = Enter("entry.play.1");
        Assert.Equal(0, (long)child["rev"]);
        Assert.Null(child["data"]);
        Assert.True(JToken.DeepEquals(child, Enter("entry.play.1")));
        Assert.Equal("unknown", (string)(await Send(Commit(parent, 2)))["status"]);
        Reconnect();
        var reissued = Enter("entry.play.1");
        Assert.Equal((string)child["saveId"], (string)reissued["saveId"]);
        Assert.NotEqual((string)child["grant"], (string)reissued["grant"]);
        var rejected = await Send(Commit(reissued, 0));
        Assert.Equal("not_committed", (string)rejected["status"]);
        var created = await Send(Book(rejected, 0, "child.1", true));
        Assert.Equal("confirmed", (string)created["status"]);
        Assert.Throws<InvalidOperationException>(() => archive.RollbackJsonTransition("entry.play.1", grant, current));
        var move = await Send(Book(created, 1, "return.1", true));
        string childGrant = (string)move["grant"];
        var home = archive.PrepareJsonTransition("return", Run, Slot, current, "return.1", childGrant);
        Assert.Equal(Slot, (string)home["slot"]);
        Assert.Equal(2, (long)home["rev"]);
        Assert.Equal(store.Read(Slot).Data, (string)home["data"]);
        Assert.Equal(store.Read(Run), archive.InspectJsonRun(Slot, Run));
        Assert.Throws<InvalidOperationException>(() => archive.RollbackJsonTransition("return.2", childGrant, current));
        var back = archive.RollbackJsonTransition("return.1", childGrant, current);
        Assert.Equal(Run, (string)back["slot"]);
        Assert.NotEqual(childGrant, (string)back["grant"]);
        Assert.True(JToken.DeepEquals(back, archive.RollbackJsonTransition("return.1", childGrant, current)));
        Assert.Equal("unknown", (string)(await Send(Commit(home, 2)))["status"]);
        var restart = await Send(Book(back, 2, "reload.1", true));
        var loaded = archive.PrepareJsonTransition("checkpoint", Run, Run, current, "reload.1", (string)restart["grant"]);
        Assert.Equal((string)back["saveId"], (string)loaded["saveId"]);
        Assert.NotEqual((string)restart["grant"], (string)loaded["grant"]);
        Assert.Equal(3, (long)loaded["rev"]);
    }

    [Fact]
    public async Task OnlyAnActiveMatchingChildMayCheckpointAndOnlyAReceiptedRunCanRetire()
    {
        var first = await Send(Commit(Enroll(), 0));
        var parent = await Send(EnrollBook(first, 1, "entry.play.1"));
        var child = archive.PrepareJsonTransition("play", Slot, Run, current, "entry.play.1", (string)parent["grant"]);
        var active = (JObject)store.Read(Slot).BusinessData()["ext"]["bookshelf"]["active"];
        var checkpoints = new Cf6CheckpointStore(root);
        Assert.Throws<InvalidOperationException>(() => archive.StoreCf6Checkpoint(checkpoints, active, new JObject()));
        Assert.False(archive.IsActiveBookRun(Slot, Run));
        var created = await Send(Book(child, 0, "child.1", true));
        Assert.True(archive.IsActiveBookRun(Slot, Run));
        Assert.False(archive.IsActiveBookRun(Slot + "x", Run));
        Assert.False(archive.IsActiveBookRun(Slot, "bookrun_" + new string('f', 24)));
        string currentFile = Path.Combine(store.SavesDir, Run + ".json");
        var committed = File.ReadAllBytes(currentFile);
        File.WriteAllText(currentFile, store.Read(Run).Request.Data);
        Assert.False(archive.IsActiveBookRun(Slot, Run));
        File.WriteAllBytes(currentFile, committed);
        Assert.True(archive.IsActiveBookRun(Slot, Run));
        var snapshot = store.Read(Run).BusinessData();
        var run = snapshot["ext"]["bookRun"];
        run["started"] = true;
        run["clockVersion"] = 1;
        run["playTimeMs"] = 233;
        var body = new JObject { ["snapshot"] = snapshot, ["entry"] = new JObject
        {
            ["v"] = 1, ["mapId"] = "A03", ["resources"] = new JObject
                { ["hp"] = 21, ["mp"] = 4, ["hpMax"] = 300, ["mpMax"] = 100 },
            ["taurusActive"] = false, ["cooldowns"] = new JArray(), ["emergency"] = JValue.CreateNull()
        } };
        Assert.True(archive.StoreCf6Checkpoint(checkpoints, active, body));
        var other = (JObject)active.DeepClone();
        other["seed"] = 47;
        Assert.Throws<InvalidOperationException>(() => archive.StoreCf6Checkpoint(checkpoints, other, body));
        var move = await Send(Book(created, 1, "return.1", true));
        var home = archive.PrepareJsonTransition("return", Run, Slot, current, "return.1", (string)move["grant"]);
        Assert.Throws<InvalidOperationException>(() => archive.StoreCf6Checkpoint(checkpoints, active, body));
        Assert.False(archive.IsActiveBookRun(Slot, Run));
        Assert.False(archive.HasTombstoneFile(Run));
        var confirmation = Commit(home, 2);
        confirmation["kind"] = "reward";
        var receipt = new JObject { ["bookId"] = "cf6-sting", ["runId"] = Run,
            ["routeId"] = "type61", ["outcome"] = "abandoned" };
        var data = store.Read(Slot).BusinessData();
        data["ext"]["bookshelf"] = new JObject { ["lastRun"] = Run, ["active"] = JValue.CreateNull(),
            ["routes"] = new JObject { ["cf6-sting.type61"] = new JObject { ["history"] = new JArray(receipt) } } };
        confirmation["data"] = data.ToString(Formatting.None);
        Assert.Equal("confirmed", (string)(await Send(confirmation))["status"]);
        Assert.Equal("confirmed", (string)(await Send(confirmation))["status"]); // original reply lost
        Assert.True(archive.HasTombstoneFile(Run));
        Assert.Throws<InvalidDataException>(() => store.Read(Run));
        Assert.ThrowsAny<IOException>(() => checkpoints.Read(active, "A03"));
        Assert.Throws<InvalidOperationException>(() => archive.RollbackJsonTransition("return.1", (string)move["grant"], current));
    }

    [Fact]
    public async Task RevZeroIsNotEvidenceOfFailureWhileACreateIsInFlight()
    {
        var grant = Enroll();
        using var entered = new ManualResetEventSlim();
        using var release = new ManualResetEventSlim();
        archive.JsonWriteAdmission = _ =>
        {
            entered.Set();
            release.Wait(TimeSpan.FromSeconds(10));
            return false;
        };
        var create = Send(Commit(grant, 0));
        try
        {
            Assert.True(entered.Wait(TimeSpan.FromSeconds(10)));
            Assert.False(archive.IsUnpublishedCreate(current, Slot));
        }
        finally { release.Set(); }
        Assert.Equal("not_committed", (string)(await create)["status"]);
        Assert.True(archive.IsUnpublishedCreate(current, Slot));
    }

    [Fact]
    public async Task ClosingCannotOvertakeAnAdmittedWriteOrLetASecondWriterIn()
    {
        var grant = Enroll();
        grant["grant"] = (await Send(Commit(grant, 0)))["grant"];
        using var entered = new ManualResetEventSlim();
        using var release = new ManualResetEventSlim();
        store.ReplaceForTests = (tmp, dest) =>
        {
            entered.Set();
            if (!release.Wait(TimeSpan.FromSeconds(10))) throw new TimeoutException();
            File.Replace(tmp, dest, null);
        };
        var write = Send(Commit(grant, 1));
        try
        {
            Assert.True(entered.Wait(TimeSpan.FromSeconds(10)));
            Assert.False(archive.CloseJsonStore(1));
            Assert.Throws<IOException>(() => new JsonSaveStore(root));
            Assert.Equal("unknown", (string)(await Send(Commit(grant, 2)))["status"]);
        }
        finally { release.Set(); }
        Assert.Equal("confirmed", (string)(await write)["status"]);
        Assert.True(archive.CloseJsonStore(10000));
        using var next = new JsonSaveStore(root);
        Assert.Equal(2, next.Read(Slot).Rev);
    }

    [Theory]
    [InlineData("BAD_NEW_LINK")]
    [InlineData("BAD_NEW_LINK_CREATE")]
    [InlineData("BAD_SEED")]
    [InlineData("BAD_ACTOR")]
    [InlineData("BAD_ROUTE")]
    [InlineData("BAD_SETTLE")]
    [InlineData("BAD_SETTLE_CREATE")]
    [InlineData("BAD_VERSION")]
    public async Task CheckParentWriteRejectsAllColdAdmitViolationsBeforeCommit(string scenario)
    {
        static JObject WastelandActive(int v = 2) => new()
        {
            ["v"] = v,
            ["bookId"] = "wasteland-recruit",
            ["slot"] = Run,
            ["originSlot"] = Slot,
            ["seed"] = 46,
            ["startedAt"] = 237,
            ["outcome"] = "active",
            ["route"] = new JArray("m0", "m1"),
            ["actor"] = new JObject
            {
                ["name"] = "废土新兵",
                ["level"] = 1,
                ["experience"] = 0,
                ["skills"] = new JObject()
            }
        };

        if (scenario == "BAD_NEW_LINK_CREATE")
        {
            var create = Commit(Enroll(), 0);
            var d = JObject.Parse((string)create["data"]);
            d["ext"] = new JObject { ["wastelandRecruit"] = new JObject { ["active"] = WastelandActive() } };
            create["data"] = d.ToString(Formatting.None);
            Assert.Equal("not_committed", (string)(await Send(create))["status"]);
            Assert.Throws<FileNotFoundException>(() => store.Read(Slot));
            return;
        }

        if (scenario == "BAD_SETTLE_CREATE")
        {
            var create = Commit(Enroll(), 0);
            var d = JObject.Parse((string)create["data"]);
            d["ext"] = new JObject
            {
                ["wastelandRecruit"] = new JObject
                {
                    ["lastRun"] = Run,
                    ["history"] = new JArray(new JObject { ["bookId"] = "wasteland-recruit", ["runId"] = Run, ["outcome"] = "victory" })
                }
            };
            create["data"] = d.ToString(Formatting.None);
            Assert.Equal("not_committed", (string)(await Send(create))["status"]);
            Assert.Throws<FileNotFoundException>(() => store.Read(Slot));
            return;
        }

        var first = await Send(Commit(Enroll(), 0));
        Assert.Equal("confirmed", (string)first["status"]);

        if (scenario == "BAD_NEW_LINK")
        {
            // Brand-new active enrollment without entryOperation and without child on disk must be rejected.
            var badLink = Commit(first, 1);
            badLink["kind"] = "manual";
            var d = JObject.Parse((string)badLink["data"]);
            d["ext"] = new JObject { ["wastelandRecruit"] = new JObject { ["active"] = WastelandActive() } };
            badLink["data"] = d.ToString(Formatting.None);
            Assert.Equal("not_committed", (string)(await Send(badLink))["status"]);
            Assert.Equal(1, store.Read(Slot).Rev);
            return;
        }

        // Establish a valid wasteland enrollment + published active child on disk, then return to parent.
        var active = WastelandActive(v: 2);
        var enrolled = await Send(EnrollBook(first, 1, "entry.wl.1", active, "wastelandRecruit"));
        Assert.Equal("confirmed", (string)enrolled["status"]);

        var playGrant = archive.PrepareJsonTransition("play", Slot, Run, current, "entry.wl.1", (string)enrolled["grant"]);
        var childCreate = Commit(playGrant, 0);
        var childData = JObject.Parse((string)childCreate["data"]);
        childData["ext"] = new JObject { ["bookRun"] = active.DeepClone() };
        childCreate["data"] = childData.ToString(Formatting.None);
        var childCreated = await Send(childCreate);
        Assert.Equal("confirmed", (string)childCreated["status"]);

        var childReturn = Commit(childCreated, 1);
        childReturn["kind"] = "transition";
        childReturn["operationId"] = "return.wl.1";
        childReturn["data"] = childData.ToString(Formatting.None);
        var moved = await Send(childReturn);
        Assert.Equal("confirmed", (string)moved["status"]);
        var home = archive.PrepareJsonTransition("return", Run, Slot, current, "return.wl.1", (string)moved["grant"]);

        var beforeParent = store.Read(Slot);
        var badParent = Commit(home, 2);
        var parentData = beforeParent.BusinessData();
        var parentActive = (JObject)parentData["ext"]["wastelandRecruit"]["active"];

        switch (scenario)
        {
            case "BAD_SEED":
                parentActive["seed"] = 9999;
                break;
            case "BAD_ACTOR":
                parentActive["actor"]["name"] = "篡改角色";
                break;
            case "BAD_ROUTE":
                parentActive["route"] = new JArray("m0", "m9");
                break;
            case "BAD_VERSION":
                parentActive["v"] = 1; // child is v: 2, even with identical startedAt
                break;
            case "BAD_SETTLE":
                badParent["kind"] = "reward";
                parentData["ext"]["wastelandRecruit"] = new JObject
                {
                    ["active"] = JValue.CreateNull(),
                    ["lastRun"] = Run,
                    ["history"] = new JArray(new JObject
                    {
                        ["bookId"] = "wasteland-recruit",
                        ["runId"] = Run,
                        ["outcome"] = "victory" // child on disk is still "active"!
                    })
                };
                break;
        }
        badParent["data"] = parentData.ToString(Formatting.None);
        var rejected = await Send(badParent);
        Assert.Equal("not_committed", (string)rejected["status"]);
        Assert.Equal(beforeParent, store.Read(Slot));
    }

    [Fact]
    public async Task WastelandFullLifecycleAllowsIntermediateParentSaveAndValidSettlement()
    {
        var first = await Send(Commit(Enroll(), 0));
        var active = new JObject
        {
            ["v"] = 2,
            ["bookId"] = "wasteland-recruit",
            ["slot"] = Run,
            ["originSlot"] = Slot,
            ["seed"] = 777,
            ["startedAt"] = 123456,
            ["outcome"] = "active",
            ["route"] = new JArray("m0", "m1"),
            ["actor"] = new JObject { ["name"] = "废土新兵", ["level"] = 1, ["experience"] = 0, ["skills"] = new JObject() }
        };
        var enrolled = await Send(EnrollBook(first, 1, "entry.wl.ok", active, "wastelandRecruit"));
        Assert.Equal("confirmed", (string)enrolled["status"]);

        var playGrant = archive.PrepareJsonTransition("play", Slot, Run, current, "entry.wl.ok", (string)enrolled["grant"]);
        var childCreate = Commit(playGrant, 0);
        var childData = JObject.Parse((string)childCreate["data"]);
        childData["ext"] = new JObject { ["bookRun"] = active.DeepClone() };
        childCreate["data"] = childData.ToString(Formatting.None);
        var childCreated = await Send(childCreate);
        Assert.Equal("confirmed", (string)childCreated["status"]);

        // Child reaches victory & level 20 graduation.
        childData["ext"]["bookRun"]["outcome"] = "victory";
        childData["ext"]["bookRun"]["graduate"] = true;
        childData["ext"]["bookRun"]["actor"]["level"] = 20;
        childData["ext"]["bookRun"]["actor"]["experience"] = 50000;
        var childWin = Commit(childCreated, 1);
        childWin["kind"] = "transition";
        childWin["operationId"] = "return.wl.win";
        childWin["data"] = childData.ToString(Formatting.None);
        var won = await Send(childWin);
        Assert.Equal("confirmed", (string)won["status"]);

        var home = archive.PrepareJsonTransition("return", Run, Slot, current, "return.wl.win", (string)won["grant"]);

        // Intermediate parent save preserving active identity while child is terminal must pass.
        var parentSave = Commit(home, 2);
        var parentData = store.Read(Slot).BusinessData();
        parentData["ext"]["wastelandRecruit"]["active"]["reloaded"] = true;
        parentSave["data"] = parentData.ToString(Formatting.None);
        var kept = await Send(parentSave);
        Assert.Equal("confirmed", (string)kept["status"]);

        // Valid settlement matching child outcome="victory" succeeds and retires child into tombstone.
        var settle = Commit(kept, 3);
        settle["kind"] = "reward";
        parentData["ext"]["wastelandRecruit"] = new JObject
        {
            ["active"] = JValue.CreateNull(),
            ["lastRun"] = Run,
            ["history"] = new JArray(new JObject
            {
                ["bookId"] = "wasteland-recruit",
                ["runId"] = Run,
                ["outcome"] = "victory"
            })
        };
        settle["data"] = parentData.ToString(Formatting.None);
        Assert.Equal("confirmed", (string)(await Send(settle))["status"]);
        Assert.True(archive.HasTombstoneFile(Run));
    }

    [Theory]
    [InlineData("silent_drop_with_child")]
    [InlineData("silent_drop_without_child")]
    [InlineData("refund_after_child_created")]
    [InlineData("refund_wrong_money")]
    [InlineData("exact_unused_refund_ok")]
    public async Task H09_CheckParentWriteRejectsSilentEnrollmentDropAndAllowsExactUnusedRefund(string scenario)
    {
        var baseline = Commit(Enroll(), 0);
        var baseData = JObject.Parse((string)baseline["data"]);
        baseData["0"][2] = 125;
        baseline["data"] = baseData.ToString(Formatting.None);
        var first = await Send(baseline);
        Assert.Equal("confirmed", (string)first["status"]);

        var entry = EnrollBook(first, 1, "entry.h09");
        var entryData = JObject.Parse((string)entry["data"]);
        entryData["0"][2] = 100;
        entryData["ext"]["bookshelf"]["active"]["entryCost"] = 25;
        entry["data"] = entryData.ToString(Formatting.None);
        var enrolled = await Send(entry);
        Assert.Equal("confirmed", (string)enrolled["status"]);

        JObject parentGrant = enrolled;
        if (scenario is "silent_drop_with_child" or "refund_after_child_created")
        {
            var playGrant = archive.PrepareJsonTransition("play", Slot, Run, current, "entry.h09", (string)enrolled["grant"]);
            var childCreated = await Send(Book(playGrant, 0, "start.h09", true));
            Assert.Equal("confirmed", (string)childCreated["status"]);
            var childReturn = await Send(Book(childCreated, 1, "return.h09", true));
            Assert.Equal("confirmed", (string)childReturn["status"]);
            parentGrant = archive.PrepareJsonTransition("return", Run, Slot, current, "return.h09", (string)childReturn["grant"]);
        }

        var beforeParent = store.Read(Slot);
        JObject attempt;
        if (scenario is "silent_drop_with_child" or "silent_drop_without_child")
        {
            attempt = Commit(parentGrant, 2);
            var clean = JObject.Parse((string)attempt["data"]);
            clean["0"][2] = 100;
            clean["0"][4] = 1000;
            clean["ext"] = new JObject { ["bookshelf"] = new JObject() };
            attempt["data"] = clean.ToString(Formatting.None);
        }
        else if (scenario == "refund_wrong_money")
        {
            attempt = RefundBook(parentGrant, 2, "entry.h09", Run, refundedCost: 25, restoredMoney: 130);
        }
        else
        {
            attempt = RefundBook(parentGrant, 2, "entry.h09", Run, refundedCost: 25, restoredMoney: 125);
        }

        var result = await Send(attempt);
        if (scenario == "exact_unused_refund_ok")
        {
            Assert.Equal("confirmed", (string)result["status"]);
            var head = store.Read(Slot).BusinessData();
            Assert.Equal(125, (int)head["0"][2]);
            Assert.Null(head["ext"]["bookshelf"]["active"]);
        }
        else
        {
            Assert.Equal("not_committed", (string)result["status"]);
            Assert.Equal(beforeParent, store.Read(Slot));
        }
    }

    [Fact]
    public async Task H09_UnusedRefundPreservesPreExistingSettledLastRunInSameSection()
    {
        const string run2 = "bookrun_fedcba9876543210fedcba98";
        var first = await Send(Commit(Enroll(), 0));
        var enrolled1 = await Send(EnrollBook(first, 1, "entry.r1"));
        Assert.Equal("confirmed", (string)enrolled1["status"]);
        var play1 = archive.PrepareJsonTransition("play", Slot, Run, current, "entry.r1", (string)enrolled1["grant"]);
        var child1 = await Send(Book(play1, 0, "start.r1", true));
        var ret1 = await Send(Book(child1, 1, "ret.r1", true));
        var home1 = archive.PrepareJsonTransition("return", Run, Slot, current, "ret.r1", (string)ret1["grant"]);

        var receipt1 = new JObject { ["bookId"] = "cf6-sting", ["runId"] = Run, ["routeId"] = "type61", ["outcome"] = "abandoned" };
        var settled1 = Commit(home1, 2);
        settled1["kind"] = "reward";
        var settledData = store.Read(Slot).BusinessData();
        settledData["ext"]["bookshelf"] = new JObject
        {
            ["lastRun"] = Run,
            ["routes"] = new JObject { ["cf6-sting.type61"] = new JObject { ["history"] = new JArray(receipt1) } }
        };
        settled1["data"] = settledData.ToString(Formatting.None);
        var afterSettle1 = await Send(settled1);
        Assert.Equal("confirmed", (string)afterSettle1["status"]);
        Assert.True(archive.HasTombstoneFile(Run));

        // Now enroll run2 in the SAME bookshelf section while lastRun == Run, then refund unused run2.
        var active2 = new JObject
        {
            ["slot"] = run2, ["originSlot"] = Slot, ["bookId"] = "cf6-sting",
            ["routeId"] = "type61", ["outcome"] = "active", ["seed"] = 99, ["startedAt"] = 500,
            ["entryOperation"] = "entry.r2", ["entryCost"] = 0
        };
        var enroll2 = Commit(afterSettle1, 3);
        enroll2["kind"] = "transition";
        enroll2["operationId"] = "entry.r2";
        var enroll2Data = store.Read(Slot).BusinessData();
        enroll2Data["ext"]["bookshelf"]["active"] = active2;
        enroll2Data["ext"]["rewardInbox"]["commitRevision"] = 2;
        enroll2Data["ext"]["rewardInbox"]["lastCommit"] = JObject.Parse(
            @"{'operationId':'entry.r2','fingerprint':'book.entry|" + run2 + @"','beforeRevision':1,'afterRevision':2,'result':{'success':true}}");
        enroll2["data"] = enroll2Data.ToString(Formatting.None);
        var afterEnroll2 = await Send(enroll2);
        Assert.Equal("confirmed", (string)afterEnroll2["status"]);

        var priorSection = (JObject)store.Read(Slot).BusinessData()["ext"]["bookshelf"];
        var refund2 = RefundBook(afterEnroll2, 4, "entry.r2", run2, refundedCost: 0, restoredMoney: 1000,
            section: "bookshelf", priorInboxRev: 2, priorSectionState: priorSection);
        Assert.Equal("confirmed", (string)(await Send(refund2))["status"]);
        var finalBookshelf = store.Read(Slot).BusinessData()["ext"]["bookshelf"];
        Assert.Null(finalBookshelf["active"]);
        Assert.Equal(Run, (string)finalBookshelf["lastRun"]);
    }

    [Theory]
    [InlineData("foreign_tombstone")]
    [InlineData("replay_own_old_tombstone")]
    [InlineData("unsigned_tombstone_in_store")]
    [InlineData("tampered_signed_tombstone")]
    [InlineData("mismatched_signed_tombstone_outcome")]
    [InlineData("inject_lastRun_while_active")]
    public async Task H10_CheckParentWriteRejectsReplayedForeignAndTamperedTombstoneReceipts(string scenario)
    {
        const string foreignSlot = "cf7_agent_foreign";
        const string run2 = "bookrun_fedcba9876543210fedcba98";

        if (scenario == "foreign_tombstone")
        {
            // Seed a real cryptographically signed tombstone belonging to foreignSlot.
            var foreignActive = new JObject
            {
                ["slot"] = run2, ["originSlot"] = foreignSlot, ["bookId"] = "cf6-sting",
                ["routeId"] = "type61", ["outcome"] = "active", ["seed"] = 17, ["startedAt"] = 100
            };
            var foreignChild = SaveMigratorTests.BuildValidMydata();
            foreignChild["ext"] = new JObject { ["bookRun"] = foreignActive.DeepClone() };
            foreignChild["ext"]["bookRun"]["outcome"] = "victory";
            var foreignReceipt = new JObject { ["bookId"] = "cf6-sting", ["runId"] = run2, ["routeId"] = "type61", ["outcome"] = "victory" };
            var foreignParent = SaveMigratorTests.BuildValidMydata();
            foreignParent["ext"] = new JObject
            {
                ["bookshelf"] = new JObject
                {
                    ["lastRun"] = run2,
                    ["routes"] = new JObject { ["cf6-sting.type61"] = new JObject { ["history"] = new JArray(foreignReceipt) } }
                }
            };
            Assert.Equal("confirmed", store.Create(new JsonSaveRequest(foreignSlot, JsonSaveStore.NewSaveId(), 0,
                "fc", "create", "setup", 1, "", foreignParent.ToString(Formatting.None)), () => true).Status);
            Assert.Equal("confirmed", store.Create(new JsonSaveRequest(run2, JsonSaveStore.NewSaveId(), 0,
                "fch", "create", "setup", 1, "", foreignChild.ToString(Formatting.None)), () => true).Status);
            Assert.True(store.RetireBookRun(store.Read(foreignSlot), foreignReceipt, () => true));

            var first = await Send(Commit(Enroll(), 0));
            var before = store.Read(Slot);
            var forged = Commit(first, 1);
            forged["kind"] = "reward";
            var data = before.BusinessData();
            data["ext"] = new JObject
            {
                ["bookshelf"] = new JObject
                {
                    ["lastRun"] = run2,
                    ["routes"] = new JObject { ["cf6-sting.type61"] = new JObject { ["history"] = new JArray(foreignReceipt) } }
                }
            };
            forged["data"] = data.ToString(Formatting.None);
            Assert.Equal("not_committed", (string)(await Send(forged))["status"]);
            Assert.Equal(before, store.Read(Slot));
            return;
        }

        var parentRev1 = await Send(Commit(Enroll(), 0));
        var enrolled = await Send(EnrollBook(parentRev1, 1, "entry.h10"));
        Assert.Equal("confirmed", (string)enrolled["status"]);

        if (scenario == "replay_own_old_tombstone")
        {
            var play = archive.PrepareJsonTransition("play", Slot, Run, current, "entry.h10", (string)enrolled["grant"]);
            var child = await Send(Book(play, 0, "start.h10", true));
            var ret = await Send(Book(child, 1, "ret.h10", true));
            var home = archive.PrepareJsonTransition("return", Run, Slot, current, "ret.h10", (string)ret["grant"]);
            var receipt = new JObject { ["bookId"] = "cf6-sting", ["runId"] = Run, ["routeId"] = "type61", ["outcome"] = "abandoned" };
            var settle = Commit(home, 2);
            settle["kind"] = "reward";
            var sData = store.Read(Slot).BusinessData();
            sData["ext"]["bookshelf"] = new JObject
            {
                ["lastRun"] = Run,
                ["routes"] = new JObject { ["cf6-sting.type61"] = new JObject { ["history"] = new JArray(receipt) } }
            };
            settle["data"] = sData.ToString(Formatting.None);
            var afterSettle = await Send(settle);
            Assert.Equal("confirmed", (string)afterSettle["status"]);
            Assert.True(archive.HasTombstoneFile(Run));

            // Clear lastRun on rev 4, then attempt to replay old tombstoned Run without prior enrollment.
            var clearLast = Commit(afterSettle, 3);
            var cData = store.Read(Slot).BusinessData();
            ((JObject)cData["ext"]["bookshelf"]).Remove("lastRun");
            clearLast["data"] = cData.ToString(Formatting.None);
            var afterClear = await Send(clearLast);
            Assert.Equal("confirmed", (string)afterClear["status"]);

            var beforeReplay = store.Read(Slot);
            var replay = Commit(afterClear, 4);
            replay["kind"] = "reward";
            var rData = beforeReplay.BusinessData();
            rData["ext"]["bookshelf"]["lastRun"] = Run;
            replay["data"] = rData.ToString(Formatting.None);
            Assert.Equal("not_committed", (string)(await Send(replay))["status"]);
            Assert.Equal(beforeReplay, store.Read(Slot));
            return;
        }

        if (scenario == "inject_lastRun_while_active")
        {
            var play = archive.PrepareJsonTransition("play", Slot, Run, current, "entry.h10", (string)enrolled["grant"]);
            var child = await Send(Book(play, 0, "start.h10", true));
            var ret = await Send(Book(child, 1, "ret.h10", true));
            var home = archive.PrepareJsonTransition("return", Run, Slot, current, "ret.h10", (string)ret["grant"]);
            var before = store.Read(Slot);
            var bad = Commit(home, 2);
            var bData = before.BusinessData();
            bData["ext"]["bookshelf"]["lastRun"] = run2;
            bData["ext"]["bookshelf"]["history"] = new JArray(new JObject
            {
                ["bookId"] = "repair-campus", ["runId"] = run2, ["outcome"] = "victory"
            });
            bad["data"] = bData.ToString(Formatting.None);
            Assert.Equal("not_committed", (string)(await Send(bad))["status"]);
            Assert.Equal(before, store.Read(Slot));
            return;
        }

        // Remaining scenarios: parent has active Run; test tombstone verification on settlement.
        string tombstonePath = Path.Combine(root, Run + ".tombstone");
        string settleOutcome = "abandoned";
        if (scenario == "unsigned_tombstone_in_store")
        {
            File.WriteAllText(tombstonePath, "retired");
        }
        else
        {
            var markerObj = new JObject
            {
                ["quarantinedBookRun"] = 1,
                ["runId"] = Run,
                ["originSlot"] = Slot,
                ["bookId"] = "cf6-sting",
                ["outcome"] = "abandoned",
                ["reason"] = "recovery_abandoned",
                ["quarantinedAt"] = 1750000000000L,
                ["routeId"] = "type61"
            };
            markerObj["checksum"] = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(
                System.Text.Encoding.UTF8.GetBytes(markerObj.ToString(Formatting.None))));
            if (scenario == "tampered_signed_tombstone")
                markerObj["outcome"] = "victory"; // invalidates checksum
            else if (scenario == "mismatched_signed_tombstone_outcome")
                settleOutcome = "victory"; // valid abandoned tombstone, but parent claims victory
            File.WriteAllText(tombstonePath, markerObj.ToString(Formatting.None));
        }

        var beforeSettle = store.Read(Slot);
        var badSettle = Commit(enrolled, 2);
        badSettle["kind"] = "reward";
        var badData = beforeSettle.BusinessData();
        badData["ext"]["bookshelf"] = new JObject
        {
            ["lastRun"] = Run,
            ["routes"] = new JObject
            {
                ["cf6-sting.type61"] = new JObject
                {
                    ["history"] = new JArray(new JObject
                    {
                        ["bookId"] = "cf6-sting", ["runId"] = Run, ["routeId"] = "type61", ["outcome"] = settleOutcome
                    })
                }
            }
        };
        badSettle["data"] = badData.ToString(Formatting.None);
        Assert.Equal("not_committed", (string)(await Send(badSettle))["status"]);
        Assert.Equal(beforeSettle, store.Read(Slot));
    }
}
