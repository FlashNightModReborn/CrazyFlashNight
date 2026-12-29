using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using CF7Launcher.Save;
using CF7Launcher.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Save;

public sealed class RuntimeHandoffBackupTests : IDisposable
{
    const string Slot = "cf7_agent_backup_a", Other = "cf7_agent_backup_b";
    readonly string root = Path.Combine(Path.GetTempPath(), "cf7-history-" + Guid.NewGuid().ToString("N"));
    readonly List<RuntimeHandoff> sessions = new();
    readonly ArchiveTask archive;
    string Store => Path.Combine(root, "saves", ".runtime-handoff");
    string Folder => Path.Combine(Store, Slot);
    string History => Path.Combine(Folder, "history");
    string Originals => Path.Combine(Folder, "originals");
    string Swf => Path.Combine(root, "game.swf");
    string Profile => Path.Combine(root, "tmp", "swf2es-dev", "profile");
    string Json(string slot = Slot) => Path.Combine(root, "saves", slot + ".json");
    string Sol(bool es) => Path.Combine(es ? Profile : root, "SharedObjects", "SWF2ES71",
        "localhost", Swf[Path.GetPathRoot(Swf).Length..], Slot + ".sol");

    public RuntimeHandoffBackupTests() => archive = new ArchiveTask(root);

    sealed class NoRealSol : ISolParser
    {
        public SolParseResult Parse(string path) => throw new InvalidOperationException("Unexpected SOL parse");
    }

    RuntimeHandoff Open()
    {
        var fp = new SolFileLocator(Path.Combine(root, "SharedObjects"));
        var parser = new NoRealSol();
        var ctx = new SaveResolutionContext(fp, new SolResolver(fp, archive, parser, archive), archive, Swf, root);
        var session = new RuntimeHandoff(ctx, false, null, fp, parser);
        archive.Handoff = session;
        sessions.Add(session);
        return session;
    }

    public void Dispose()
    {
        foreach (var session in sessions) session.Finish(false);
        Directory.Delete(root, true);
    }

    static string Hash(byte[] bytes) => Convert.ToHexString(SHA256.HashData(bytes));
    static JObject Data(int level) => RebuildBackupStoreTests.BuildSnapshot("测试角色", level);
    static byte[] Bytes(JObject data) => Encoding.UTF8.GetBytes(data.ToString(Formatting.None));

    static void Put(string path, byte[] data)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path));
        File.WriteAllBytes(path, data);
    }

    void Commit(int level, string slot = Slot)
    {
        if (!File.Exists(Json(slot))) Put(Json(slot), Bytes(Data(1)));
        var session = Open();
        Assert.Equal(DecisionKind.Snapshot, session.Begin(slot).Kind);
        Put(Json(slot), Bytes(Data(level)));
        Assert.True(session.Finish(true));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void Originals_PreserveExactBytesAndAbsenceIncludingDamagedReceipt(bool missing)
    {
        var fpJson = new byte[] { 0xff, 1, 0, 0xfe };
        var esJson = Bytes(Data(5));
        var fpSol = new byte[] { 0, 0, 0xff };
        var esSol = Array.Empty<byte>();
        var state = new byte[] { 0x7b, 0xe0, 0 };
        if (!missing) Put(Json(), fpJson);
        Put(Path.Combine(Profile, "saves", Slot + ".json"), esJson);
        Put(Sol(false), fpSol);
        Put(Sol(true), esSol);
        if (!missing) Put(Path.Combine(Folder, "state.json"), state);
        var images = new JObject {
            ["fpJson"] = missing ? "-" : Hash(fpJson), ["esJson"] = Hash(esJson),
            ["fpSol"] = Hash(fpSol), ["esSol"] = Hash(esSol)
        };
        var session = Open();
        session.PreserveImages(Slot, images);
        session.PreserveImages(Slot, images);
        string file = Assert.Single(Directory.GetFiles(Originals, "*.json"));
        Assert.Equal(Hash(File.ReadAllBytes(file)), Path.GetFileNameWithoutExtension(file));
        var manifest = JObject.Parse(File.ReadAllText(file));
        Assert.Equal(Slot, (string)manifest["slot"]);
        Assert.True(JToken.DeepEquals(images, manifest["images"]));
        Assert.Equal(missing ? "-" : Hash(state), (string)manifest["state"]);
        var originals = missing ? new[] { esJson, fpSol, esSol } : new[] { fpJson, esJson, fpSol, esSol, state };
        Assert.Equal(originals.Length, Directory.GetFiles(Originals, "*.bak").Length);
        foreach (byte[] original in originals)
            Assert.Equal(original, File.ReadAllBytes(Path.Combine(Originals, Hash(original) + ".bak")));
        Assert.Equal(!missing, File.Exists(Json()));
        Assert.Equal(fpSol, File.ReadAllBytes(Sol(false)));
        Assert.Equal(esSol, File.ReadAllBytes(Sol(true)));
        Assert.Empty(session.ReadHistory(Slot));
    }

    [Fact]
    public void ChangedImageOrDamagedBackup_BlocksPreservationWithoutOverwriting()
    {
        var bytes = Bytes(Data(3));
        Put(Json(), bytes);
        var images = new JObject {
            ["fpJson"] = Hash(Bytes(Data(2))), ["fpSol"] = "-", ["esJson"] = "-", ["esSol"] = "-"
        };
        var session = Open();
        Assert.Throws<InvalidOperationException>(() => session.PreserveImages(Slot, images));
        Assert.Empty(Directory.GetFiles(Originals, "*.json"));
        string original = Path.Combine(Originals, Hash(bytes) + ".bak");
        Put(original, new byte[] { 1 });
        images["fpJson"] = Hash(bytes);
        Assert.Throws<InvalidOperationException>(() => session.PreserveImages(Slot, images));
        Assert.Equal(new byte[] { 1 }, File.ReadAllBytes(original));
        Assert.Equal(bytes, File.ReadAllBytes(Json()));
        Assert.Empty(Directory.GetFiles(Originals, "*.json"));
    }

    [Fact]
    public void History_RotatesOnlyCommittedSnapshotsAndDeduplicatesNoOpReloads()
    {
        for (int level = 2; level <= 8; ++level) Commit(level);
        Commit(8);
        var next = Open();
        Assert.Equal(5, Directory.GetFiles(History).Length);
        Assert.Equal(new[] { 8, 7, 6, 5, 4 }, next.ReadHistory(Slot).Select(x => (int)x["0"][3]).ToArray());
        next.Begin(Slot);
        Put(Json(), Bytes(Data(9)));
        next.RememberSnapshot(Slot, Data(9));
        Assert.False(next.Finish(false));
        Assert.Equal(8, (int)Open().ReadHistory(Slot).First()["0"][3]);
    }

    [Fact]
    public void PendingSettlement_DoesNotDisplaceAUsableRollback()
    {
        Commit(2);
        var session = Open();
        session.Begin(Slot);
        var data = Data(3);
        data["ext"] = new JObject { ["stageSettlement"] = new JObject { ["pending"] = new JObject() } };
        Put(Json(), Bytes(data));
        Assert.True(session.Finish(true));
        Assert.Equal(2, (int)Assert.Single(session.ReadHistory(Slot))["0"][3]);
        Assert.Equal(3, (int)JObject.Parse(File.ReadAllText(Json()))["0"][3]);
    }

    [Fact]
    public void HistoryWriteFailure_DoesNotInvalidateCommitOrRemoveConflictingFile()
    {
        Put(Json(), Bytes(Data(1)));
        var session = Open();
        session.Begin(Slot);
        session.MarkPlayed(Slot);
        Put(History, new byte[] { 1, 2, 3 });
        Assert.True(session.Finish(true));
        Assert.Equal(new byte[] { 1, 2, 3 }, File.ReadAllBytes(History));
        Assert.Equal("commit", (string)JObject.Parse(File.ReadAllText(Path.Combine(Folder, "state.json")))["phase"]);
        Assert.Equal(Slot, File.ReadAllText(Path.Combine(Store, "last")));
        Assert.Equal(DecisionKind.Snapshot, Open().Begin(Slot).Kind);
    }

    [Fact]
    public void History_DamagedOversizedAndCrossSlotEntriesDoNotMaskIntactOlderCopy()
    {
        Commit(2);
        Commit(3);
        Commit(4, Other);
        var changed = JObject.Parse(File.ReadAllText(Path.Combine(History, "1.json")));
        changed["data"]["0"][3] = 88;
        Put(Path.Combine(History, "1.json"), Bytes(changed));
        File.Copy(Path.Combine(Store, Other, "history", "0.json"), Path.Combine(History, "2.json"));
        Put(Path.Combine(History, "3.json"), new byte[] { 0xe0 });
        using (var oversized = File.Create(Path.Combine(History, "4.json"))) oversized.SetLength(16 * 1024 * 1024 + 1);
        Assert.Equal(2, (int)Assert.Single(Open().ReadHistory(Slot))["0"][3]);
    }

    [Fact]
    public void LegacyBackups_NeedIntactBytesCleanDataAndTheSamePhysicalSlot()
    {
        void Legacy(int level, string slot, bool tamper = false)
        {
            var data = Data(level);
            if (slot != null)
            {
                var context = new SettingsSaveContext(root, Swf, slot);
                data["ext"] = new JObject { ["settingsReceipt"] = new JObject {
                    ["contextId"] = context.ContextId, ["originNamespaceDigest"] = context.OriginNamespaceDigest
                }};
            }
            if (level == 7) data["0"][0] = "bad\uFFFD";
            string file = Path.Combine(Folder, Hash(Bytes(data)) + ".bak");
            if (tamper) data["0"][3] = 1;
            Put(file, Bytes(data));
        }
        Legacy(3, Slot);
        Legacy(4, null);
        Legacy(5, Other);
        Legacy(6, Slot, true);
        Legacy(7, Slot);
        var session = Open();
        Assert.Equal(3, (int)Assert.Single(session.ReadHistory(Slot))["0"][3]);
        Assert.Empty(session.ReadHistory("../" + Slot));
        Assert.Equal(5, Directory.GetFiles(Folder, "*.bak").Length);
    }

    [SkippableFact]
    public void LinkedAncestor_CannotRedirectHistoryOrEvidence()
    {
        Commit(2, Other);
        string linked = Path.Combine(Folder, "originals");
        Directory.CreateDirectory(Folder);
        string foreign = Path.Combine(Store, Other, "history");
        // Both targets are fixtures under root. NTFS directory junctions exercise the
        // same reparse-point guard without requiring the symbolic-link privilege.
        if (OperatingSystem.IsWindows())
        {
            var start = new System.Diagnostics.ProcessStartInfo("cmd.exe") {
                WorkingDirectory = Store, CreateNoWindow = true, UseShellExecute = false,
                ArgumentList = { "/d", "/c", "mklink", "/J", Slot + @"\originals", Other + @"\history" }
            };
            using var process = System.Diagnostics.Process.Start(start);
            Assert.True(process.WaitForExit(5000));
            Assert.Equal(0, process.ExitCode);
            Assert.True(File.GetAttributes(linked).HasFlag(FileAttributes.ReparsePoint));
        }
        else Directory.CreateSymbolicLink(linked, foreign);
        try
        {
            var images = new JObject { ["fpJson"] = "-", ["fpSol"] = "-", ["esJson"] = "-", ["esSol"] = "-" };
            Assert.Throws<InvalidOperationException>(() => Open().PreserveImages(Slot, images));
            Assert.Single(Directory.GetFiles(foreign));
        }
        finally { Directory.Delete(linked); }
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void LastPlayed_TracksAppliedRoleAndIgnoresPendingOrRejectedSwitches(bool revisit)
    {
        Put(Json(Slot), Bytes(Data(1)));
        Put(Json(Other), Bytes(Data(2)));
        var session = Open();
        session.Begin(Slot);
        session.MarkPlayed(Slot);
        session.Begin(Other, inGame: true);
        if (revisit)
        {
            session.MarkPlayed(Other);
            session.Begin(Slot, inGame: true);
            session.MarkPlayed(Slot);
        }
        session.MarkPlayed("bookrun_temporary");
        Assert.True(session.Finish(true));
        Assert.Equal(Slot, File.ReadAllText(Path.Combine(Store, "last")));
    }

    [Fact]
    public void LastPlayed_FailedFinalRoleNeverPublishesAnEarlierCommitAsItsReplacement()
    {
        Put(Json(Slot), Bytes(Data(1)));
        Put(Json(Other), Bytes(Data(2)));
        var session = Open();
        session.Begin(Slot);
        session.MarkPlayed(Slot);
        session.Begin(Other, inGame: true);
        session.MarkPlayed(Other);
        Put(Path.Combine(Profile, "saves", Other + ".json"), Bytes(Data(3)));
        Assert.False(session.Finish(true));
        Assert.False(File.Exists(Path.Combine(Store, "last")));
        Assert.Single(session.ReadHistory(Slot));
        Assert.Empty(session.ReadHistory(Other));
    }
}
