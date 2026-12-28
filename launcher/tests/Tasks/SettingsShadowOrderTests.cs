using System;
using System.Collections.Concurrent;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using CF7Launcher.Config;
using CF7Launcher.Save;
using CF7Launcher.Tasks;
using CF7Launcher.Tests.Save;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Tasks;

// The real settings bridge, journal and archive. Only the AS2 command producer is simulated.
public sealed class SettingsShadowOrderTests : IDisposable
{
    private const string Slot = "cf7_agent_settings_order";
    private readonly string dir = Path.Combine(Path.GetTempPath(), "cf7-settings-order-" + Guid.NewGuid().ToString("N"));
    private readonly ConcurrentQueue<JObject> commands = new();
    private readonly SettingsTask settings;
    private readonly ArchiveTask archive;
    private readonly SettingsWriteJournal journal;
    private readonly SettingsSaveContext context;
    private readonly TaskCompletionSource<bool> waiting = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private volatile int generation = 1;
    private bool failTerminal;
    private string JsonPath => Path.Combine(archive.SavesDir, Slot+".json");
    private JObject Record => journal.Read(context.ContextId);

    [Fact]
    public void ShutdownKeepsAuthorityLiveUntilTheProjectorAndArchiveHaveFinished()
    {
        // Early shutdown runs on the actual form. The bus-only branch has its
        // own lifetime, so check the two game hooks independently.
        var folder = new DirectoryInfo(AppContext.BaseDirectory);
        while (folder != null && !File.Exists(Path.Combine(folder.FullName, "src", "Program.cs")))
            folder = folder.Parent;
        Assert.NotNull(folder);
        string source = File.ReadAllText(Path.Combine(folder.FullName, "src", "Program.cs"));
        int first = source.IndexOf("form.OnShutdownEarly = delegate", StringComparison.Ordinal);
        int bus = source.IndexOf("if (busOnly)", first, StringComparison.Ordinal);
        Assert.True(first >= 0 && bus > first);
        Assert.DoesNotContain("settingsTask.Dispose()", source[first..bus]);
        Assert.DoesNotContain("settingsJournal?.Dispose()", source[first..bus]);
        string exit = source[source.IndexOf("Application.Run(ctx)", StringComparison.Ordinal)..];
        int stop = exit.IndexOf("socketServer.Dispose()", StringComparison.Ordinal);
        int fence = exit.IndexOf("settingsTask.SealAndDrainAuthority(", StringComparison.Ordinal);
        int handoff = exit.IndexOf("archiveTask.Handoff?.Finish(", StringComparison.Ordinal);
        Assert.True(stop >= 0 && stop < fence && fence < handoff);
        Assert.True(exit.IndexOf("settingsTask.Dispose()", StringComparison.Ordinal) > fence);
        Assert.True(exit.IndexOf("settingsJournal?.Dispose()", StringComparison.Ordinal) > handoff);
    }

    public SettingsShadowOrderTests()
    {
        archive = new ArchiveTask(dir);
        journal = new SettingsWriteJournal(Path.Combine(dir, "journal"), (path, text) => {
            if (failTerminal && text.Contains("\"rootOperationState\":\"Confirmed\"")) throw new IOException("injected");
            DurableFileWriter.WriteAllText(path, text, new System.Text.UTF8Encoding(false));
        });
        var gate = new SettingsRecoveryGate(journal, null, dir, "test.swf");
        context = gate.Context(Slot);
        archive.SettingsWriteAdmission = gate.MayWrite;
        settings = new SettingsTask(() => true, msg => { commands.Enqueue(JObject.Parse(msg.TrimEnd('\0'))); return true; },
            new UserPrefs(dir, dir), () => true);
        settings.ConfigureAuthority(journal, gate, archive, () => generation);
        settings.BindAuthoritySource(Admission("owner.test"), true);
        settings.BindPanelInstance("panel.test");
        archive.SettingsShadows.WaitingForTests = () => waiting.TrySetResult(true);
    }

    private SettingsRecoveryAdmission Admission(string owner) =>
        new() { Context = context, Allowed = true, Owner = owner, Epoch = "vm.test" };

    private static (JObject settings, JArray keys) Vector()
    {
        var v = SettingsCanonicalTests.Vector();
        v.settings["levelUpPolicy"] = "immediate";
        return v;
    }

    private async Task<JObject> Request(string cmd)
    {
        var v = Vector();
        JObject payload = new() { ["v"] = 1 };
        if (cmd == "apply")
        {
            payload["keySchemaVersion"] = 2;
            payload["expectedRevision"] = 7;
            payload["settings"] = v.settings;
            payload["keys"] = v.keys;
        }
        settings.HandleWebRequest(cmd, new JObject { ["cmd"] = cmd, ["domain"] = "settings",
            ["callId"] = "web."+cmd, ["panelInstanceId"] = settings.PanelInstanceId, ["payload"] = payload });
        await settings.DrainAuthorityIoForTests();
        Assert.True(commands.TryDequeue(out var request));
        return request;
    }

    private void Reply(JObject request, string cmd, bool confirmed)
    {
        var v = Vector();
        bool target = cmd != "snapshot";
        var response = SettingsV2ResponseTests.SaveResponse();
        response["operation"] = cmd;
        foreach (string field in new[] { "callId", "contextId", "saveOwnerId", "authorityEpoch" })
            response[field] = request[field].DeepClone();
        response["success"] = !target || confirmed;
        response["holdActive"] = false;
        response["state"]["stateToken"] = target ? (string)request["operationToken"] : "base.test";
        response["state"]["revision"] = target ? 8 : 7;
        response["state"]["durable"] = confirmed;
        response["state"]["persistenceState"] = confirmed ? "confirmed" : "unconfirmed";
        response["state"]["confirmation"] = confirmed ? "flush_true" : "none";
        response["state"]["needsSaveRetry"] = target && !confirmed;
        var outcome = (JObject)response["outcome"];
        if (target)
        {
            foreach (string field in new[] { "operationToken", "originMutationRequestDigest", "saveAttemptId" })
                outcome[field] = request[field].DeepClone();
            outcome["targetStateToken"] = request["operationToken"].DeepClone();
            outcome["sourceAuthorityEpoch"] = (request["sourceAuthorityEpoch"] ?? request["authorityEpoch"]).DeepClone();
            outcome["durable"] = confirmed;
            outcome["confirmation"] = confirmed ? "flush_true" : "none";
            outcome["attemptState"] = confirmed ? "confirmed" : "returned_unconfirmed";
            outcome["error"] = confirmed ? JValue.CreateNull() : new JValue("save_failed");
        }
        else
        {
            foreach (string key in new[] { "operationToken","sourceAuthorityEpoch","originMutationRequestDigest",
                "targetStateToken","saveAttemptId","applied","error" }) outcome[key] = JValue.CreateNull();
            foreach (string key in new[] { "applyState", "attemptState", "resolution" }) outcome[key] = "none";
        }
        if (cmd != "save")
        {
            for (int i = 0; i < v.keys.Count; ++i)
            {
                v.keys[i]["index"] = i;
                v.keys[i]["label"] = "label";
                v.keys[i]["keyName"] = "key";
            }
            response["snapshot"] = new JObject { ["keySchemaVersion"] = 2,
                ["revision"] = response["state"]["revision"].DeepClone(), ["settings"] = v.settings,
                ["keys"] = v.keys, ["defaultKeys"] = v.keys.DeepClone(),
                ["allowedKeyCodes"] = new JArray(v.keys.Select(k => new JObject { ["code"] = k["keyCode"].DeepClone(), ["name"] = "key" })),
                ["challengeMode"] = false, ["modeLabel"] = "normal", ["cheatHelp"] = new JArray(), ["previewActive"] = false,
                ["keyMigrationNotice"] = "", ["forceControls"] = new JObject { ["returnBaseAvailable"] = false,
                    ["tryReviveAvailable"] = false, ["resurrectionRestricted"] = false } };
        }
        settings.HandleFlashResponse(response, null);
    }

    private async Task<JObject> Apply()
    {
        Reply(await Request("snapshot"), "snapshot", false);
        await settings.DrainAuthorityIoForTests();
        var apply = await Request("apply");
        Assert.Equal("Dispatching", (string)Record["currentAttempt"]["dispatchPhase"]);
        return apply;
    }

    private JObject Shadow(int level = 10)
    {
        JObject data = RebuildBackupStoreTests.BuildSnapshot("测试", level), rec = Record;
        var v = Vector();
        data["0"][10] = new JArray(v.keys.Select(k => new JArray("label", k["id"].DeepClone(), k["keyCode"].DeepClone())));
        data["others"] = new JObject { ["设置"] = v.settings };
        var receipt = new JObject { ["schema"] = 1, ["digestSchema"] = 1, ["revision"] = 8,
            ["stateToken"] = rec["targetStateToken"].DeepClone(), ["saveAttemptId"] = rec["currentAttempt"]["saveAttemptId"].DeepClone() };
        foreach (string field in new[] { "contextId", "saveOwnerId", "originNamespaceDigest", "sourceAuthorityEpoch",
            "operationToken", "originMutationRequestDigest", "settingsDigest" }) receipt[field] = rec[field].DeepClone();
        data["ext"] = new JObject { ["settingsReceipt"] = receipt };
        return data;
    }

    private Task<JObject> Send(JObject data, int id, string slot = Slot)
    {
        var completion = new TaskCompletionSource<JObject>(TaskCreationOptions.RunContinuationsAsynchronously);
        archive.HandleAsync(new JObject { ["callId"] = id, ["task"] = "archive", ["payload"] = new JObject {
            ["op"] = "shadow", ["slot"] = slot, ["data"] = data.ToString(Formatting.None) } },
            raw => completion.TrySetResult(JObject.Parse(raw)));
        return completion.Task.WaitAsync(TimeSpan.FromSeconds(5));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ShadowFirst_RequiresMatchingDurableOutcome_BeforeShutdown(bool saveOnly)
    {
        var request = await Apply();
        if (saveOnly)
        {
            Reply(request, "apply", false);
            await settings.DrainAuthorityIoForTests();
            request = await Request("save");
        }
        var write = Send(Shadow(), 0);
        await waiting.Task.WaitAsync(TimeSpan.FromSeconds(4));
        Assert.False(write.IsCompleted);
        Assert.False(File.Exists(JsonPath));
        Reply(request, saveOnly ? "save" : "apply", true);
        Assert.True(settings.SealAndDrainAuthority(3000));
        Assert.True((bool)(await write)["success"]);
        Assert.Equal("Confirmed", (string)Record["rootOperationState"]);
        Assert.Equal(10, (int)JObject.Parse(File.ReadAllText(JsonPath))["0"][3]);
    }

    [Fact]
    public async Task ConfirmationFirst_SameReceiptCanSaveNewProgress_OldCallCannotRewindIt()
    {
        var apply = await Apply();
        Reply(apply, "apply", true);
        await settings.DrainAuthorityIoForTests();
        Assert.True((bool)(await Send(Shadow(), 1))["success"]);
        Assert.True((bool)(await Send(Shadow(20), 2))["success"]);
        Assert.False((bool)(await Send(Shadow(), 1))["success"]);
        Assert.False((bool)(await Send(Shadow(), 2))["success"]);
        var older = Shadow();
        older["ext"]["settingsReceipt"]["saveAttemptId"] = "save.previous";
        Assert.False((bool)(await Send(older, 3))["success"]);
        Assert.Equal(20, (int)JObject.Parse(File.ReadAllText(JsonPath))["0"][3]);
    }

    [Fact]
    public async Task ShutdownBeforeTransport_SettlesUnsentIntent_AndIgnoresRetiredUiCallback()
    {
        Reply(await Request("snapshot"), "snapshot", false);
        await settings.DrainAuthorityIoForTests();
        var ui = new ConcurrentQueue<Action>();
        settings.SetInvoker(ui.Enqueue);
        var v = Vector();
        settings.HandleWebRequest("apply", new JObject { ["cmd"] = "apply", ["domain"] = "settings",
            ["callId"] = "web.inflight", ["panelInstanceId"] = settings.PanelInstanceId,
            ["payload"] = new JObject { ["v"] = 1, ["keySchemaVersion"] = 2, ["expectedRevision"] = 7,
                ["settings"] = v.settings, ["keys"] = v.keys } });
        await settings.DrainAuthorityIoForTests();
        Assert.Equal("Dispatching", (string)Record["currentAttempt"]["dispatchPhase"]);
        Assert.True(settings.SealAndDrainAuthority(3000));
        Assert.Equal("NotSent", (string)Record["rootOperationState"]);
        while (ui.TryDequeue(out var callback)) callback();
        Assert.Empty(commands);
    }

    [Theory]
    [InlineData("receipt")]
    [InlineData("keys")]
    [InlineData("setting")]
    [InlineData("attempt")]
    [InlineData("alias")]
    public async Task WrongProjectionOrOperation_CannotBorrowConfirmation(string field)
    {
        var apply = await Apply();
        var data = Shadow();
        if (field == "keys") data["0"][10][0][2] = 0;
        if (field == "setting") data["others"]["设置"]["basicZoomScale"] = 2;
        if (field == "receipt") data["ext"]["settingsReceipt"]["saveOwnerId"] = "other";
        if (field == "attempt") data["ext"]["settingsReceipt"]["saveAttemptId"] = "save.other";
        var write = Send(data, 2, field == "alias" ? Slot.ToUpperInvariant() : Slot);
        Reply(apply, "apply", true);
        await settings.DrainAuthorityIoForTests();
        Assert.False((bool)(await write)["success"]);
        Assert.False(File.Exists(JsonPath));
    }

    [Theory]
    [InlineData("metadata")]
    [InlineData("owner")]
    [InlineData("generation")]
    [InlineData("unconfirmed")]
    [InlineData("external")]
    [InlineData("tombstone")]
    [InlineData("shutdown")]
    public async Task NeverReplaysOrPublishesAcrossUnconfirmedOrChangedState(string reason)
    {
        var apply = await Apply();
        var write = Send(Shadow(), 3);
        await waiting.Task.WaitAsync(TimeSpan.FromSeconds(4));
        if (reason == "metadata") failTerminal = true;
        if (reason == "owner") settings.BindAuthoritySource(Admission("owner.next"), true);
        if (reason == "generation") generation++;
        if (reason == "external") File.WriteAllText(JsonPath, "external");
        if (reason == "tombstone") File.WriteAllText(Path.ChangeExtension(JsonPath, ".tombstone"), "{}");
        if (reason != "shutdown") Reply(apply, "apply", reason != "unconfirmed");
        settings.SealAndDrainAuthority(3000);
        Assert.False((bool)(await write)["success"]);
        if (reason == "external") Assert.Equal("external", File.ReadAllText(JsonPath));
        else Assert.False(File.Exists(JsonPath));
        if (reason is "metadata" or "shutdown" or "unconfirmed" or "generation")
        {
            Assert.NotEqual("Confirmed", (string)Record["rootOperationState"]);
            Assert.False(archive.CanMutateSlot(Slot));
        }
    }

    public void Dispose()
    {
        settings.SealAndDrainAuthority(3000);
        settings.Dispose();
        journal.Dispose();
        var target = Path.GetFullPath(dir);
        if (Directory.GetParent(target)?.FullName == Path.TrimEndingDirectorySeparator(Path.GetFullPath(Path.GetTempPath()))
            && Path.GetFileName(target).StartsWith("cf7-settings-order-", StringComparison.Ordinal))
            Directory.Delete(target, true);
    }
}
