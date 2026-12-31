using System;
using System.IO;
using CF7Launcher.Save;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Save;

public sealed class LegacySettingsJournalTests : IDisposable
{
    private readonly string root = Directory.CreateTempSubdirectory("cf7-old-settings-").FullName;
    private string Journal => Path.Combine(root, "journal");
    private SettingsSaveContext Context => new(root, "owned.swf", "cf7_agent_settings");

    public void Dispose() => Directory.Delete(root, true);

    // Synthetic legacy evidence. The shipping reader has no write or recovery API.
    internal static string Sample(string directory, SettingsSaveContext key, string state = "Prepared",
        Action<JObject> change = null)
    {
        Directory.CreateDirectory(directory);
        File.WriteAllBytes(Path.Combine(directory, "writer.lock"), Array.Empty<byte>());
        var index = new JObject { ["schema"] = 1, ["contexts"] = new JArray(key.ContextId) };
        File.WriteAllText(Path.Combine(directory, "contexts.json"), index.ToString(Formatting.None));
        string digest = new string('a', 64);
        var record = new JObject
        {
            ["schema"] = 1, ["recordId"] = "r.1", ["contextId"] = key.ContextId,
            ["saveOwnerId"] = "owner.1", ["originNamespaceDigest"] = key.OriginNamespaceDigest,
            ["slot"] = key.Slot, ["sourceAuthorityEpoch"] = "vm.1", ["operationToken"] = "op.1",
            ["baseStateToken"] = "base.1", ["baseRevision"] = 7, ["targetStateToken"] = "op.1",
            ["targetRevision"] = state == "Confirmed" ? new JValue(8) : JValue.CreateNull(),
            ["settingsDigest"] = digest, ["digestSchema"] = 1,
            ["originMutationRequestDigest"] = SettingsCanonical.MutationDigest(key.ContextId,
                "owner.1", "vm.1", "op.1", "base.1", 7, digest),
            ["rootOperationState"] = state, ["sequence"] = 1, ["createdUtc"] = "2026-10-02T03:04:05Z",
            ["lastObservation"] = null, ["confirmation"] = state == "Confirmed" ? "flush_true" : "none",
            ["currentAttempt"] = new JObject
            {
                ["saveAttemptId"] = "save.1", ["command"] = "apply", ["dispatchAuthorityEpoch"] = "vm.1",
                ["expectedStateToken"] = "base.1", ["expectedRevision"] = 7,
                ["dispatchPhase"] = state == "Prepared" ? "Prepared" : "Returned",
                ["attemptOutcome"] = state switch { "Prepared" => "none", "Confirmed" => "Confirmed",
                    "NotSent" => "NotSent", _ => "Unknown" }
            }
        };
        change?.Invoke(record);
        string path = Path.Combine(directory, SettingsCanonical.Digest(key.ContextId) + ".json");
        File.WriteAllText(path, record.ToString(Formatting.None));
        return path;
    }

    [Theory]
    [InlineData("Confirmed", true)]
    [InlineData("NotApplied", true)]
    [InlineData("NotSent", true)]
    [InlineData("Prepared", false)]
    [InlineData("AppliedUnconfirmed", false)]
    [InlineData("Unknown", false)]
    public void OnlyTerminalLegacyRecordsAdmitTheMatchingSlotWithoutModifyingEvidence(string state, bool terminal)
    {
        string path = Sample(Journal, Context, state);
        var original = File.ReadAllBytes(path);
        var index = File.ReadAllBytes(Path.Combine(Journal, "contexts.json"));
        if (terminal) LegacySettingsJournal.Check(Journal, Context);
        else Assert.Equal("legacy_settings_pending",
            Assert.Throws<InvalidDataException>(() => LegacySettingsJournal.Check(Journal, Context)).Message);
        LegacySettingsJournal.Check(Journal, new SettingsSaveContext(root, "owned.swf", "other"));
        Assert.Equal(original, File.ReadAllBytes(path));
        Assert.Equal(index, File.ReadAllBytes(Path.Combine(Journal, "contexts.json")));
        Assert.Equal(3, Directory.GetFileSystemEntries(Journal).Length);
    }

    [Fact]
    public void MissingDirectoryIsNotCreatedAndAnExistingWriterIsNotBypassed()
    {
        LegacySettingsJournal.Check(Journal, Context);
        Assert.False(Directory.Exists(Journal));
        Sample(Journal, Context, "Confirmed");
        string marker = Path.Combine(Journal, "writer.lock");
        using (File.Open(marker, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
            Assert.Throws<IOException>(() => LegacySettingsJournal.Check(Journal, Context));
        File.Delete(marker);
        Assert.Throws<InvalidDataException>(() => LegacySettingsJournal.Check(Journal, Context));
        Assert.False(File.Exists(marker));
    }

    [Theory]
    [InlineData("missing")]
    [InlineData("oversize")]
    [InlineData("malformed")]
    [InlineData("unregistered")]
    [InlineData("digest")]
    [InlineData("origin")]
    [InlineData("slot")]
    [InlineData("confirmation")]
    public void InvalidEvidenceCannotBeReclassifiedAsAnEmptySlot(string fault)
    {
        var path = Sample(Journal, Context, "Confirmed", record =>
        {
            if (fault == "digest") record["settingsDigest"] = new string('b', 64);
            if (fault == "origin") record["originNamespaceDigest"] = new string('f', 64);
            if (fault == "slot") record["slot"] = "other";
            if (fault == "confirmation") record["confirmation"] = "none";
        });
        if (fault == "missing") File.Delete(path);
        if (fault == "oversize") File.WriteAllText(path, new string(' ', 4097));
        if (fault == "malformed") File.WriteAllText(path, "{}");
        if (fault == "unregistered")
            File.WriteAllText(Path.Combine(Journal, "contexts.json"), "{\"schema\":1,\"contexts\":[]}");
        Assert.Throws<InvalidDataException>(() => LegacySettingsJournal.Check(Journal, Context));
    }
}
