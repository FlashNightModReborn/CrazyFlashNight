using System;
using System.Collections.Generic;
using System.Collections.Concurrent;
using System.Reflection;
using CF7Launcher.Bus;
using CF7Launcher.Guardian;
using System.IO;
using System.Linq;
using CF7Launcher.Save;
using CF7Launcher.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Save;

// Both SOL namespaces, the settings journal and all archives live below a
// per-test directory. No default player locator, launcher or global preferences.
public sealed class RuntimeHandoffRecoveryTests : IDisposable
{
    const string Slot = "cf7_agent_recovery";
    readonly string root = Directory.CreateTempSubdirectory("cf7-test-").FullName;
    readonly List<RuntimeHandoff> sessions = new();
    readonly Dictionary<bool,ArchiveTask> archives = new();
    readonly SettingsWriteJournal journal;
    readonly Parser parser = new();
    string Profile => Path.Combine(root,"tmp","swf2es-dev","profile");
    string Swf => Path.Combine(root,"test.swf");
    string JsonPath(bool es = false, string slot = Slot) => Path.Combine(es ? Profile : root,"saves",slot+".json");
    string SolPath(bool es = false) => Path.Combine(es ? Profile : root,"SharedObjects","SWF2ES71",
        "localhost",Swf[Path.GetPathRoot(Swf).Length..],Slot+".sol");
    string State => Path.Combine(root,"saves",".runtime-handoff",Slot,"state.json");
    string Status => (string)JObject.Parse(File.ReadAllText(State))["phase"];

    public RuntimeHandoffRecoveryTests() => journal = new SettingsWriteJournal(Path.Combine(root,"journal"));

    sealed class Parser : ISolParser
    {
        public SolParseResult Parse(string path)
        {
            try { return new() { Data = new JObject { ["test"] = JObject.Parse(File.ReadAllText(path)) } }; }
            catch (JsonException) { return new() { ReturnCode = SolParseResult.RC_PARSE_ERROR }; }
        }
    }

    public void Dispose()
    {
        foreach (var session in sessions) session.Finish(false);
        journal.Dispose();
        Directory.Delete(root,true);
    }

    RuntimeHandoff Open(bool es = false)
    {
        var fp = new SolFileLocator(Path.Combine(root,"SharedObjects"));
        var locator = es ? new SolFileLocator(Path.Combine(Profile,"SharedObjects")) : fp;
        if (!archives.TryGetValue(es,out var archive)) archives[es] = archive = new ArchiveTask(es ? Profile : root);
        var ctx = new SaveResolutionContext(locator,new SolResolver(locator,archive,parser,archive),archive,Swf,root);
        if (!es) ctx.SettingsRecovery = new SettingsRecoveryGate(journal,
            new SettingsRawSolReader(fp,parser,Path.Combine(root,"raw")),root,Swf);
        var h = new RuntimeHandoff(ctx,es,null,fp,parser);
        sessions.Add(h);
        archive.Handoff = h;
        return h;
    }

    static void Put(string path, JObject value)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path));
        File.WriteAllText(path,value.ToString(Formatting.None));
    }

    static JObject Role(int level = 12)
    {
        var d = RebuildBackupStoreTests.BuildSnapshot("测试员",level);
        var v = SettingsCanonicalTests.Vector();
        d["others"] = new JObject { ["设置"] = v.settings };
        d["0"][10] = new JArray(v.keys.Select(k => new JArray("label",k["id"].DeepClone(),k["keyCode"].DeepClone())));
        d["ext"] = new JObject { ["future"] = new JArray(9,3) };
        SaveMigrator.NormalizeResolvedSnapshot(d);
        return d;
    }

    JObject Confirm(JObject d)
    {
        var ctx = new SettingsSaveContext(root,Swf,Slot);
        Assert.True(SettingsCanonical.TryEncodeRawSave(d,out var canonical));
        var intent = new SettingsWriteIntent(ctx,"owner.1","vm.1","op.1","base.1",7,SettingsCanonical.Digest(canonical));
        var record = journal.Prepare(intent,"save.1");
        record = journal.ChangeAttempt(ctx.ContextId,"op.1","save.1",(long)record["sequence"],
            value => value["currentAttempt"]["dispatchPhase"]="Dispatching");
        var receipt = new JObject { ["schema"]=1.0, ["digestSchema"]=1.0, ["revision"]=8.0, ["stateToken"]="op.1", ["saveAttemptId"]="save.1" };
        foreach (var field in new[] { "contextId","saveOwnerId","originNamespaceDigest","sourceAuthorityEpoch","operationToken",
            "originMutationRequestDigest","settingsDigest" }) receipt[field] = record[field].DeepClone();
        d["ext"]["settingsReceipt"] = receipt;
        journal.ChangeAttempt(ctx.ContextId,"op.1","save.1",(long)record["sequence"],value => {
            value["rootOperationState"]="Confirmed"; value["targetRevision"]=8; value["confirmation"]="flush_true";
            value["currentAttempt"]["dispatchPhase"]="Returned"; value["currentAttempt"]["attemptOutcome"]="Confirmed";
        });
        return d;
    }

    RuntimeHandoff Interrupted(JObject json,JObject sol,bool forced = true)
    {
        Put(JsonPath(),Role(11)); Put(SolPath(),Role(11));
        var first = Open();
        Assert.Equal(DecisionKind.Snapshot,first.Begin(Slot).Kind);
        Put(JsonPath(),json); Put(SolPath(),sol);
        Assert.False(first.Finish(forced,forced));
        Assert.Equal("begin",Status);
        var h = Open();
        Assert.Throws<InvalidOperationException>(() => h.Begin(Slot));
        return h;
    }

    [Theory]
    [InlineData("identical")]
    [InlineData("time_only")]
    [InlineData("settings_confirmed")]
    public void ExactProofRecoversAndBothBackendsReadTheNewData(string kind)
    {
        var current = Role();
        if (kind!="identical") current["lastSaved"]="2026-08-29 12:00:07";
        if (kind=="settings_confirmed") { current["others"]["设置"]["basicZoomScale"]=3; Confirm(current); }
        var h = Interrupted(Role(),current,kind!="identical");
        byte[] original = File.ReadAllBytes(SolPath());
        var before = new[] {JsonPath(),SolPath(),State}.Select(RuntimeHandoff.Stamp).Distinct().OrderBy(x => x).ToArray();
        var plan = h.InspectRecovery(Slot);
        Assert.Equal(kind,plan.Reason);
        Assert.Equal(Slot,h.Recover(plan,null));
        Assert.Equal("commit",Status);
        foreach (bool side in new[] { false,true,false })
        {
            var next = Open(side);
            Assert.True(JToken.DeepEquals(current,next.Begin(Slot).Snapshot));
            Assert.True(next.Finish(true));
        }
        Assert.Equal(original,File.ReadAllBytes(SolPath()));
        var copies = Directory.EnumerateFiles(Path.Combine(Path.GetDirectoryName(State),"originals"),"*.bak");
        Assert.Equal(before,copies.Select(RuntimeHandoff.Stamp).OrderBy(x => x).ToArray());
    }

    [Theory]
    [InlineData("key_label")]
    [InlineData("progress")]
    [InlineData("future")]
    [InlineData("wrong_attempt")]
    [InlineData("peer")]
    public void ReceiptCannotAuthorizeUnrelatedDifferences(string kind)
    {
        var d = Role(); d["others"]["设置"]["basicZoomScale"]=3;
        Confirm(d);
        if (kind=="key_label") d["0"][10][0][0]="changed";
        if (kind=="progress") d["0"][3]=13;
        if (kind=="future") d["ext"]["future"][1]=4;
        if (kind=="wrong_attempt") d["ext"]["settingsReceipt"]["saveAttemptId"]="late.7";
        var h = Interrupted(Role(),d);
        if (kind=="peer") Put(JsonPath(true),Role(8));
        var bytes = File.ReadAllBytes(State);
        var plan = h.InspectRecovery(Slot);
        Assert.Null(plan.Automatic);
        Assert.Throws<InvalidOperationException>(() => h.Recover(plan,null));
        Assert.Equal(bytes,File.ReadAllBytes(State));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void DivergenceOrDamageCreatesOnlyAFreshCopy(bool broken)
    {
        var h = Interrupted(Role(),Role(14));
        if (broken) File.WriteAllText(JsonPath(),"{");
        var paths = new[] { JsonPath(),SolPath(),State };
        var originals = paths.Select(File.ReadAllBytes).ToArray();
        var plan = h.InspectRecovery(Slot);
        Assert.Null(plan.Automatic);
        Assert.Equal(broken ? 1 : 2,plan.Choices.Count);
        string target = h.Recover(plan,plan.Choices.FindIndex(c => (int)c.Data["0"][3]==14));
        Assert.True(SaveSlotKey.IsValid(target));
        Assert.NotEqual(Slot,target);
        Assert.Equal(14,(int)h.Begin(target).Snapshot["0"][3]);
        Assert.True(h.Finish(true));
        Assert.Equal(14,(int)Open(true).Begin(target).Snapshot["0"][3]);
        Assert.Equal(originals,paths.Select(File.ReadAllBytes).ToArray());
    }

    [Fact]
    public void OldSelectionCannotOverwriteConcurrentProgress()
    {
        var h = Interrupted(Role(),Role(13));
        var shown = h.InspectRecovery(Slot);
        Put(JsonPath(),Role(22));
        Assert.Throws<InvalidOperationException>(() => h.Recover(shown,0));
        Assert.Single(Directory.EnumerateFiles(Path.Combine(root,"saves"),"*.json"));
        Assert.Equal(22,(int)JObject.Parse(File.ReadAllText(JsonPath()))["0"][3]);
    }

    [Theory]
    [InlineData("intent")]
    [InlineData("delete")]
    [InlineData("settings")]
    [InlineData("settlement")]
    [InlineData("book")]
    [InlineData("admission")]
    [InlineData("writer")]
    [InlineData("ambiguous")]
    public void UnconfirmedWritersAndTransactionsNeverGetAnOverride(string barrier)
    {
        var h = Interrupted(Role(),Role(14));
        using var writer = barrier=="writer" ? File.Open(Path.Combine(Path.GetDirectoryName(State),"writer.lock"),
            FileMode.Open,FileAccess.ReadWrite,FileShare.None) : null;
        if (barrier=="intent") Put(SolPath(true)+".intent",new JObject());
        if (barrier=="delete") Put(Path.ChangeExtension(JsonPath(),".tombstone"),new JObject());
        if (barrier=="settings") journal.Prepare(new SettingsWriteIntent(new SettingsSaveContext(root,Swf,Slot),
            "owner","vm","op","base",7,new string('a',64)),"save.1");
        if (barrier=="settlement")
        {
            var role = Role();
            role["ext"]["stageSettlement"]=new JObject {["pending"]=new JObject {["v"]=1}};
            Put(JsonPath(),role);
        }
        if (barrier=="ambiguous") Put(SolPath().Replace("SWF2ES71","SECOND"),Role(9));
        if (barrier=="book" || barrier=="admission")
        {
            var role = Role();
            role["ext"][barrier=="book" ? "bookshelf" : "stageAdmissionPending"] =
                new JObject { ["active"]=new JObject { ["slot"]="bookrun_pending" } };
            Put(JsonPath(),role);
        }
        var before = File.ReadAllBytes(State);
        Assert.ThrowsAny<Exception>(() => h.InspectRecovery(Slot));
        Assert.Equal(before,File.ReadAllBytes(State));
    }

    [Fact]
    public void EmptyCreationCanBeCancelledAndRetriedButUnknownDataIsPreserved()
    {
        var first = Open(); first.Begin(Slot,true);
        Assert.True(first.Finish(true));
        Assert.False(File.Exists(State));
        var second = Open(); second.Begin(Slot,true);
        Put(JsonPath(), Role());
        Assert.False(second.Finish(false));
        Assert.Equal("create",Status);
        var third = Open();
        Assert.Throws<InvalidOperationException>(() => third.Begin(Slot,true));
        Assert.Single(third.InspectRecovery(Slot).Choices);
    }

    [Fact]
    public void BootstrapChoiceIsBoundToThisSlotAndCannotBeReplayed()
    {
        var h=Interrupted(Role(),Role(14));
        var ctx=(SaveResolutionContext)typeof(RuntimeHandoff).GetField("ctx",BindingFlags.Instance|BindingFlags.NonPublic).GetValue(h);
        var router=new MessageRouter();
        using var bus=new XmlSocketServer(router,AllowLoopbackXmlSocketPeerAuthority.Instance);
        using var manager=new ProcessManager("unused.exe","unused.swf",_=>throw new InvalidOperationException("no player"));
        var flow=new GameLaunchFlow(bus,router,manager,new WindowManager(),null,null,null,null,ctx);
        using var ui=new BlockingCollection<Action>();
        flow.SettingsRecoveryUiDispatchForTests=ui.Add;
        void Inspect()
        {
            Assert.True(ui.TryTake(out var resume,TimeSpan.FromSeconds(5)));
            resume();
        }
        Assert.True(flow.StartFromRecoveryRequest(Slot,new JObject {["recoveryView"]=true},false,true));
        Inspect();
        Assert.Equal("Idle",flow.CurrentState);
        var ticket=typeof(GameLaunchFlow).GetField("_recoveryTicket",BindingFlags.Instance|BindingFlags.NonPublic).GetValue(flow);
        Assert.NotNull(ticket);
        string id=(string)ticket.GetType().GetProperty("Id").GetValue(ticket);
        var reply = new JObject { ["recoveryTicket"]=id, ["recoveryVersion"]=0 };
        Assert.False(flow.StartFromRecoveryRequest("cf7_agent_other",reply,false,true));
        Assert.False(flow.StartFromRecoveryRequest(Slot,new JObject {["recoveryTicket"]=id,["recoveryVersion"]=999},false,true));
        Assert.False(flow.StartFromRecoveryRequest(Slot,new JObject {["recoveryTicket"]="bad",["recoveryVersion"]=0},false,true));
        string before=RuntimeHandoff.Stamp(State);
        Assert.True(flow.StartFromRecoveryRequest(Slot,reply,false,true));
        Inspect(); // The real copy operation runs before new-slot settings are bound.
        Assert.False(flow.StartFromRecoveryRequest(Slot,reply,false,true));
        Assert.True(ui.TryTake(out _,TimeSpan.FromSeconds(5))); // stop before spawning a game
        Assert.Equal(before,RuntimeHandoff.Stamp(State));
        string key=Path.GetFileNameWithoutExtension(Assert.Single(Directory.EnumerateFiles(Path.Combine(root,"saves"),"cf7_*.json"),
            file=>file!=JsonPath()));
        Assert.True(SaveSlotKey.IsValid(key));
        Assert.Equal(12,(int)JObject.Parse(File.ReadAllText(JsonPath(false,key)))["0"][3]);
    }

    [Fact]
    public void PreRepairProjectionRemainsSelectableAndIsNeverRestoredOverCurrentProgress()
    {
        var later=Role(); later["lastSaved"]="2026-08-29 12:00:07";
        var h=Interrupted(Role(),later);
        h.Recover(h.InspectRecovery(Slot),null);
        var offer=h.InspectRecovery(Slot);
        int i=offer.Choices.FindIndex(c=>c.Source=="恢复前原件");
        Assert.True(i>=0);
        var latest=File.ReadAllBytes(JsonPath());
        var copy=h.Recover(offer,i);
        Assert.NotEqual(Slot,copy);
        Assert.Equal(latest,File.ReadAllBytes(JsonPath()));
        Assert.Equal("2026-08-29 12:00:00",(string)h.Begin(copy).Snapshot["lastSaved"]);
    }

    [Fact]
    public void BadBothSidesUseOnlyVerifiedHistory()
    {
        Put(JsonPath(),Role());
        var h=Open(); h.Begin(Slot); Assert.True(h.Finish(true));
        File.WriteAllText(JsonPath(),"{"); Directory.CreateDirectory(Path.GetDirectoryName(SolPath()));
        File.WriteAllText(SolPath(),"invalid");
        var second=Open();
        var plan=second.InspectRecovery(Slot);
        Assert.Equal("history_only",plan.Reason);
        Assert.True(Assert.Single(plan.Choices).History);
        string key=second.Recover(plan,0);
        Assert.Equal(12,(int)second.Begin(key).Snapshot["0"][3]);
    }
}
