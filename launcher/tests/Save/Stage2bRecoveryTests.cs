using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using CF7Launcher.Diagnostic;
using CF7Launcher.Guardian.Handlers;
using CF7Launcher.Save;
using CF7Launcher.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Save;

public sealed class Stage2bRecoveryTests : IDisposable
{
    private const string Slot = "crazyflasher7_saves2";
    private const string OtherSlot = "crazyflasher7_saves3";
    private const string RunWasteland = "bookrun_111111111111111111111111";
    private const string RunCf6 = "bookrun_222222222222222222222222";
    private const string Swf = @"C:\test-fixture\resources\fixture.swf";

    private readonly string _root = Directory.CreateTempSubdirectory("cf7-stage2b-").FullName;
    private string Legacy => SaveResolutionContext.LegacyPath(_root);
    private string Saves => SaveResolutionContext.SavesPath(_root);
    private string Profile => Path.Combine(_root, "tmp", "swf2es-dev", "profile");
    private string PeerSaves => Path.Combine(Profile, "saves");
    private string Journal => Path.Combine(_root, "isolated-fp-journal");
    private string Primary => Path.Combine(Saves, Slot + ".json");
    private string OldJson => Path.Combine(Legacy, Slot + ".json");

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

    public Stage2bRecoveryTests() => Open();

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

    private static JObject Game(int xp = 123, int gold = 5000, int level = 15, int kpoint = 40, int story = 12)
    {
        var data = SaveMigratorTests.BuildValidMydata();
        data["0"][2] = gold;
        data["0"][3] = level;
        data["0"][4] = xp;
        data["0"][9] = kpoint;
        data["3"] = story;
        data["ext"] = new JObject { ["future"] = 37 };
        return data;
    }

    private static void WriteJson(string file, JObject data)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(file));
        File.WriteAllText(file, data.ToString(Formatting.None), new UTF8Encoding(false));
    }

    private static JObject WastelandEnrollment(string originSlot, string runSlot, long entryCost = 0, string entryOp = null)
    {
        var obj = new JObject
        {
            ["bookId"] = "wasteland-recruit",
            ["slot"] = runSlot,
            ["originSlot"] = originSlot,
            ["seed"] = 777,
            ["startedAt"] = 1700000000100L,
            ["outcome"] = "active",
            ["v"] = 1,
            ["debug"] = false,
            ["graduate"] = false,
            ["route"] = new JArray("stage_a", "stage_b"),
            ["actor"] = new JObject { ["name"] = "recruit", ["level"] = 1, ["experience"] = 0 }
        };
        if (entryOp != null)
        {
            obj["entryOperation"] = entryOp;
            obj["entryCost"] = entryCost;
        }
        return obj;
    }

    private static JObject Cf6Enrollment(string originSlot, string runSlot, string routeId = "type61")
    {
        return new JObject
        {
            ["bookId"] = "cf6-sting",
            ["slot"] = runSlot,
            ["originSlot"] = originSlot,
            ["routeId"] = routeId,
            ["seed"] = 912,
            ["startedAt"] = 1700000000200L,
            ["outcome"] = "active"
        };
    }

    private async Task<JObject> Maintain(string cmd, string slot = Slot, JObject extra = null)
    {
        var request = new JObject { ["slot"] = slot, ["requestId"] = 1 };
        if (extra != null) request.Merge(extra);
        var done = new TaskCompletionSource<JObject>(TaskCreationOptions.RunContinuationsAsynchronously);
        _archive.DispatchJsonMaintenance(cmd, request, done.SetResult);
        return await done.Task.WaitAsync(TimeSpan.FromSeconds(10));
    }

    private async Task<JObject> ListRoles()
    {
        var done = new TaskCompletionSource<JObject>(TaskCreationOptions.RunContinuationsAsynchronously);
        _archive.ListJsonRoles(done.SetResult);
        return await done.Task.WaitAsync(TimeSpan.FromSeconds(10));
    }

    private async Task<JObject> SendArchive(JObject payload, int generation = 1)
    {
        var done = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        _archive.HandleAsync(new JObject { ["payload"] = payload }, generation, done.SetResult);
        return JObject.Parse(await done.Task.WaitAsync(TimeSpan.FromSeconds(10)));
    }

    // ──────────────── 1. Codex N2: Global SettingsWriteJournal failure isolation ────────────────

    [Fact]
    public async Task GlobalLegacySettingsJournalMissingWriterLockDoesNotMarkHealthySlotsCorrupt()
    {
        WriteJson(Path.Combine(Legacy, Slot + ".json"), Game(100));
        WriteJson(Path.Combine(Legacy, OtherSlot + ".json"), Game(200));
        string brokenSlot = "crazyflasher7_saves4";
        Directory.CreateDirectory(Legacy);
        File.WriteAllText(Path.Combine(Legacy, brokenSlot + ".json"), "{not-valid-json", new UTF8Encoding(false));

        // Create legacy SettingsWriteJournal contexts.json WITHOUT writer.lock (Codex N2).
        Directory.CreateDirectory(Journal);
        File.WriteAllText(Path.Combine(Journal, "contexts.json"), "{}", new UTF8Encoding(false));

        var list = await ListRoles();
        Assert.True((bool)list["success"]);
        Assert.Equal("legacy_journal_incomplete", (string)list["settingsJournalError"]);

        var rows = ((JArray)list["slots"]).OfType<JObject>().ToDictionary(r => (string)r["slot"], StringComparer.Ordinal);
        Assert.False((bool)rows[Slot]["corrupt"]);
        Assert.True((bool)rows[Slot]["settingsJournalBlocked"]);
        Assert.Null(rows[Slot]["saveToken"]);

        Assert.False((bool)rows[OtherSlot]["corrupt"]);
        Assert.True((bool)rows[OtherSlot]["settingsJournalBlocked"]);
        Assert.Null(rows[OtherSlot]["saveToken"]);

        // Genuinely corrupt slot must still be reported as corrupt with its own code.
        Assert.True((bool)rows[brokenSlot]["corrupt"]);
        Assert.Equal("invalid_json", (string)rows[brokenSlot]["errorCode"]);
    }

    // ──────────────── 2. P0-2 Error Taxonomy, Choke Points & Import Codes ────────────────

    [Fact]
    public void FailureClassifierNormalizesNonSnakeMessagesAndPreservesBookContext()
    {
        var ckpt = SaveFailureClassifier.Classify(new InvalidDataException("CF6 checkpoint digest mismatch"));
        Assert.Equal("cf6_checkpoint_digest_mismatch", ckpt.Code);
        Assert.Equal("book_checkpoint", ckpt.Category);

        var journal = SaveFailureClassifier.Classify(new InvalidDataException("Settings journal corrupt"));
        Assert.Equal("legacy_journal_invalid", journal.Code);
        Assert.Equal("settings_journal", journal.Category);

        var bookConflict = LegacySaveImporter.CreateBookProgressConflict(
            "book_progress_conflict", Slot, RunWasteland, "wasteland-recruit", "");
        var classified = SaveFailureClassifier.Classify(bookConflict);
        Assert.Equal("book_progress_conflict", classified.Code);
        Assert.Equal("book_conflict", classified.Category);
        Assert.Equal("wasteland-recruit", classified.BookId);
        Assert.Equal(RunWasteland, classified.RunSlot);

        Assert.Equal("CF7-LAUNCH-SAVE-RECOVERY", StartupFailureReporter.CodeForLaunchFlowReason("book_progress_conflict"));
        Assert.Contains("废城肉鸽", StartupFailureReporter.RecommendationForLaunchFlowReason("book_progress_conflict"));
    }

    [Fact]
    public void ParseExternalProducesSpecificImportErrorCodesInsteadOfOpaqueInvalidImport()
    {
        var valid = Game();

        var withStore = (JObject)valid.DeepClone();
        withStore["_store"] = new JObject { ["schema"] = 1 };
        Assert.Equal("has_store_header",
            Assert.Throws<InvalidDataException>(() => _archive.PrepareJsonImport(withStore.ToString(Formatting.None))).Message);

        var withRawExport = new JObject { ["_rawExport"] = new JObject { ["schema"] = 1 }, ["primary"] = valid };
        Assert.Equal("has_raw_export",
            Assert.Throws<InvalidDataException>(() => _archive.PrepareJsonImport(withRawExport.ToString(Formatting.None))).Message);

        var withActiveBook = (JObject)valid.DeepClone();
        withActiveBook["ext"]["wastelandRecruit"] = new JObject { ["active"] = WastelandEnrollment(Slot, RunWasteland) };
        Assert.Equal("has_active_bookrun",
            Assert.Throws<InvalidDataException>(() => _archive.PrepareJsonImport(withActiveBook.ToString(Formatting.None))).Message);

        var withFffd = (JObject)valid.DeepClone();
        withFffd["0"][0] = "角色\uFFFD名";
        Assert.Equal("has_fffd",
            Assert.Throws<InvalidDataException>(() => _archive.PrepareJsonImport(withFffd.ToString(Formatting.None))).Message);

        var badSchema = (JObject)valid.DeepClone();
        badSchema.Remove("4");
        Assert.Equal("unsupported_schema",
            Assert.Throws<InvalidDataException>(() => _archive.PrepareJsonImport(badSchema.ToString(Formatting.None))).Message);

        Assert.Equal("invalid_json",
            Assert.Throws<InvalidDataException>(() => _archive.PrepareJsonImport("{broken")).Message);

        Assert.Equal("duplicate_json_key",
            Assert.Throws<InvalidDataException>(() => _archive.PrepareJsonImport("{\"a\":1,\"a\":2}")).Message);
    }

    [Fact]
    public async Task MaintenanceAndRepairHandlersPreserveErrorKeyAndAttachStructuredDetailCode()
    {
        WriteJson(OldJson, Game());
        var snap = _archive.AdmitJsonSlot(Slot, 0);

        // RepairCommandHandler stale_plan -> error remains save_review_required + detailCode=stale_plan.
        var repairReply = RepairCommandHandler.ApplyReviewedRepair(new JObject
        {
            ["slot"] = Slot,
            ["saveToken"] = "wrong-token",
            ["patches"] = new JArray()
        }, _archive);
        Assert.False((bool)repairReply["ok"]);
        Assert.Equal("save_review_required", (string)repairReply["error"]);
        Assert.Equal("stale_plan", (string)repairReply["detailCode"]);
        Assert.Equal("state_changed", (string)repairReply["errorCategory"]);

        // Maintenance failure on missing slot -> error remains save_review_required + detailCode=slot_absent.
        var loadReply = await Maintain("load", slot: "crazyflasher7_saves9");
        Assert.False((bool)loadReply["success"]);
        Assert.Equal("save_review_required", (string)loadReply["error"]);
        Assert.Equal("slot_absent", (string)loadReply["detailCode"]);

        Assert.Equal(snap, _store.Read(Slot));
    }

    // ──────────────── 3. Codex N4: Read-only single-slot inspect_slot ────────────────

    [Fact]
    public async Task InspectSlotPerformsReadOnlyGroupCheckWithoutMutatingDisk()
    {
        var active = WastelandEnrollment(Slot, RunWasteland);
        var parent = Game(333);
        parent["ext"]["wastelandRecruit"] = new JObject { ["active"] = active };
        WriteJson(OldJson, parent);

        var childFp = Game(10);
        childFp["ext"]["bookRun"] = active.DeepClone();
        WriteJson(Path.Combine(Legacy, RunWasteland + ".json"), childFp);

        var childEs = Game(99);
        childEs["ext"]["bookRun"] = active.DeepClone();
        WriteJson(Path.Combine(PeerSaves, RunWasteland + ".json"), childEs);

        byte[] parentBefore = File.ReadAllBytes(OldJson);
        byte[] fpBefore = File.ReadAllBytes(Path.Combine(Legacy, RunWasteland + ".json"));
        byte[] esBefore = File.ReadAllBytes(Path.Combine(PeerSaves, RunWasteland + ".json"));

        var res = await Maintain("inspect_slot");
        Assert.True((bool)res["success"]);
        Assert.Equal("blocked", (string)res["status"]);
        Assert.Equal("book_progress_conflict", (string)res["errorCode"]);
        Assert.Equal("book_progress_conflict", (string)res["detailCode"]);
        Assert.Equal("book_conflict", (string)res["errorCategory"]);
        Assert.Equal("wasteland-recruit", (string)res["bookId"]);
        Assert.Equal(RunWasteland, (string)res["runSlot"]);
        Assert.True((bool)res["canAbandonBook"]);
        Assert.Contains("export_diagnostic", ((JArray)res["actions"]).Select(t => (string)t));
        Assert.Contains("abandon_bookrun", ((JArray)res["actions"]).Select(t => (string)t));

        // Zero disk mutations: no migration, no handoff, no quarantine, original bytes untouched.
        Assert.False(File.Exists(Primary));
        Assert.False(Directory.Exists(Path.Combine(Saves, ".legacy-originals")));
        Assert.False(Directory.Exists(Path.Combine(Saves, ".quarantine")));
        Assert.False(Directory.Exists(Path.Combine(Legacy, ".runtime-handoff")));
        Assert.Equal(parentBefore, File.ReadAllBytes(OldJson));
        Assert.Equal(fpBefore, File.ReadAllBytes(Path.Combine(Legacy, RunWasteland + ".json")));
        Assert.Equal(esBefore, File.ReadAllBytes(Path.Combine(PeerSaves, RunWasteland + ".json")));
    }

    // ──────────────── 4. P0-3 Quarantine & Abandon Broken BookRun ────────────────

    [Fact]
    public async Task AbandonBrokenWastelandRunQuarantinesTombstonesAndPreservesHealthyCf6Lane()
    {
        // Setup migrated parent with BOTH wasteland-recruit (will break) and cf6-sting (healthy).
        var wastelandActive = WastelandEnrollment(Slot, RunWasteland);
        var cf6Active = Cf6Enrollment(Slot, RunCf6, "type61");
        var parent = Game(500, gold: 4200, level: 22);
        parent["ext"]["wastelandRecruit"] = new JObject
        {
            ["active"] = wastelandActive,
            ["career"] = new JObject { ["sorties"] = 2, ["level"] = 8 }
        };
        parent["ext"]["bookshelf"] = new JObject { ["active"] = cf6Active };
        WriteJson(OldJson, parent);

        var wChild = Game(20);
        wChild["ext"]["bookRun"] = wastelandActive.DeepClone();
        WriteJson(Path.Combine(Legacy, RunWasteland + ".json"), wChild);

        var cf6Child = Game(30);
        cf6Child["ext"]["bookRun"] = cf6Active.DeepClone();
        WriteJson(Path.Combine(Legacy, RunCf6 + ".json"), cf6Child);

        // Migrate cleanly first.
        _archive.AdmitJsonSlot(Slot, 0);
        Assert.True(File.Exists(Primary));
        Assert.True(File.Exists(Path.Combine(Saves, RunWasteland + ".json")));
        Assert.True(File.Exists(Path.Combine(Saves, RunCf6 + ".json")));

        // Healthy active run cannot be abandoned via recovery.
        var healthyFail = await Maintain("recovery_abandon_bookrun", Slot, new JObject { ["runSlot"] = RunWasteland });
        Assert.False((bool)healthyFail["success"]);
        Assert.Equal("bookrun_not_broken", (string)healthyFail["detailCode"]);

        // Now corrupt ONLY the wasteland-recruit child file on disk.
        byte[] corruptChildBytes = Encoding.UTF8.GetBytes("{\"corrupt\":");
        File.WriteAllBytes(Path.Combine(Saves, RunWasteland + ".json"), corruptChildBytes);
        byte[] parentBeforeAbandon = File.ReadAllBytes(Primary);

        // Cold admission is now blocked on wasteland-recruit (truncated JSON -> JsonReaderException -> invalid_json).
        var admitEx = Assert.ThrowsAny<Exception>(() => _archive.AdmitJsonSlot(Slot, 0));
        Assert.Equal("invalid_json", SaveFailureClassifier.Classify(admitEx).Code);

        // Execute Quarantine & Abandon for wasteland-recruit.
        var abandon = await Maintain("recovery_abandon_bookrun", Slot, new JObject { ["runSlot"] = RunWasteland });
        Assert.True((bool)abandon["success"]);
        Assert.False((bool)abandon["refunded"]);
        Assert.Equal(RunWasteland, (string)abandon["abandonedRunSlot"]);
        Assert.Equal("wasteland-recruit", (string)abandon["abandonedBookId"]);
        Assert.Equal("wastelandRecruit", (string)abandon["abandonedLane"]);

        // Quarantine folder must hold raw parent + corrupt child + manifest.json.
        string qFolder = Path.Combine(Saves, ((string)abandon["quarantinePath"]).Replace('/', Path.DirectorySeparatorChar));
        Assert.True(Directory.Exists(qFolder));
        Assert.Equal(parentBeforeAbandon, File.ReadAllBytes(Path.Combine(qFolder, "parent.json")));
        Assert.Equal(corruptChildBytes, File.ReadAllBytes(Path.Combine(qFolder, "child.json")));
        Assert.True(File.Exists(Path.Combine(qFolder, "manifest.json")));

        // Broken child is tombstoned & live child removed.
        Assert.True(File.Exists(Path.Combine(Saves, RunWasteland + ".tombstone")));
        Assert.False(File.Exists(Path.Combine(Saves, RunWasteland + ".json")));

        // Parent preserves exact gold (no refund), clears wasteland active+career, records abandoned/sp=0,
        // and keeps healthy cf6-sting lane 100% untouched!
        var updated = _store.Read(Slot).BusinessData();
        Assert.Equal(4200, (long)updated["0"][2]);
        Assert.Null(updated["ext"]["wastelandRecruit"]["active"]);
        Assert.Null(updated["ext"]["wastelandRecruit"]["career"]);
        Assert.Null(updated["ext"]["wastelandRecruit"]["lastRun"]);
        var histRow = (JObject)((JArray)updated["ext"]["wastelandRecruit"]["history"])[0];
        Assert.Equal(RunWasteland, (string)histRow["runId"]);
        Assert.Equal("abandoned", (string)histRow["outcome"]);
        Assert.Equal("recovery_abandoned", (string)histRow["reason"]);
        Assert.Equal(0, (int)histRow["sp"]);

        // Lane isolation check: cf6-sting active enrollment & child remain completely intact!
        Assert.Equal(RunCf6, (string)updated["ext"]["bookshelf"]["active"]["slot"]);
        Assert.True(File.Exists(Path.Combine(Saves, RunCf6 + ".json")));

        // Cold reopen & admission succeeds immediately.
        Assert.True(_archive.CloseJsonStore(10000));
        Open();
        var admitted = _archive.AdmitJsonSlot(Slot, 0);
        Assert.Equal(4200, (long)admitted.BusinessData()["0"][2]);
    }

    [Theory]
    [InlineData("wasteland-recruit")]
    [InlineData("cf6-sting")]
    public async Task AbandonBrokenLegacyBookRunWorksForBothWastelandAndCf6(string bookId)
    {
        string runSlot = bookId == "cf6-sting" ? RunCf6 : RunWasteland;
        var active = bookId == "cf6-sting"
            ? Cf6Enrollment(Slot, runSlot, "type61")
            : WastelandEnrollment(Slot, runSlot);
        string section = bookId == "cf6-sting" ? "bookshelf" : "wastelandRecruit";
        var parent = Game(250, gold: 3100);
        parent["ext"][section] = new JObject { ["active"] = active };
        WriteJson(OldJson, parent);

        var fpChild = Game(11);
        fpChild["ext"]["bookRun"] = active.DeepClone();
        WriteJson(Path.Combine(Legacy, runSlot + ".json"), fpChild);

        var esChild = Game(77);
        esChild["ext"]["bookRun"] = active.DeepClone();
        WriteJson(Path.Combine(PeerSaves, runSlot + ".json"), esChild);

        string expectedConflict = bookId == "cf6-sting" ? "cf6_progress_conflict" : "book_progress_conflict";
        Assert.Equal(expectedConflict, Assert.Throws<InvalidDataException>(() => _archive.AdmitJsonSlot(Slot, 0)).Message);

        var abandon = await Maintain("recovery_abandon_bookrun");
        Assert.True((bool)abandon["success"]);
        Assert.False((bool)abandon["refunded"]);
        Assert.Equal(bookId, (string)abandon["abandonedBookId"]);
        Assert.True(File.Exists(Path.Combine(Saves, runSlot + ".tombstone")));

        // Cold reopen & admission succeeds immediately.
        Assert.True(_archive.CloseJsonStore(10000));
        Open();
        var admitted = _archive.AdmitJsonSlot(Slot, 0);
        var data = admitted.BusinessData();
        Assert.Equal(3100, (long)data["0"][2]);
        Assert.Null(data["ext"][section]["active"]);
    }

    [Fact]
    public async Task AbandonUnpublishedFirstEntryAppliesExactCheckEntryRefund()
    {
        // Create rev 1 with 1000 gold.
        var initial = Game(100, gold: 1000);
        WriteJson(OldJson, initial);
        var rev1 = _archive.AdmitJsonSlot(Slot, 1);
        var cred = _archive.BindJsonSlot(Slot, 1);

        // Commit rev 2 with valid entryOperation + entryCost=350 + rewardInbox receipt (child never created).
        string opId = "entry.bookshelf.test001";
        var rev2Data = rev1.BusinessData();
        rev2Data["0"][2] = 650;
        rev2Data["ext"]["wastelandRecruit"] = new JObject
        {
            ["active"] = WastelandEnrollment(Slot, RunWasteland, entryCost: 350, entryOp: opId)
        };
        rev2Data["ext"]["rewardInbox"] = new JObject
        {
            ["v"] = 2,
            ["storeId"] = "s",
            ["commitRevision"] = 1,
            ["sequence"] = 0,
            ["legacy"] = new JObject { ["v"] = 1 },
            ["entries"] = new JArray(),
            ["lastCommit"] = new JObject
            {
                ["operationId"] = opId,
                ["fingerprint"] = "book.entry|" + RunWasteland,
                ["beforeRevision"] = 0,
                ["afterRevision"] = 1,
                ["result"] = new JObject { ["success"] = true }
            }
        };
        var commitResp = await SendArchive(new JObject
        {
            ["op"] = "commit",
            ["slot"] = Slot,
            ["saveId"] = cred["saveId"],
            ["baseRev"] = 1,
            ["commitId"] = "c-entry-1",
            ["kind"] = "transition",
            ["operationId"] = opId,
            ["attempt"] = 1,
            ["patch"] = "",
            ["data"] = rev2Data.ToString(Formatting.None),
            ["grant"] = cred["grant"]
        }, 1);
        Assert.True((string)commitResp["status"] == "confirmed", "commit failed: " + commitResp.ToString(Formatting.None));

        // Disconnect game socket so offline recovery can run.
        _archive.RevokeJsonGeneration(1);

        // Abandon should detect exact unpublished entry via CheckEntry and refund 350 -> 1000!
        var abandon = await Maintain("recovery_abandon_bookrun", Slot, new JObject { ["runSlot"] = RunWasteland });
        Assert.True((bool)abandon["success"]);
        Assert.True((bool)abandon["refunded"]);

        var after = _store.Read(Slot).BusinessData();
        Assert.Equal(1000, (long)after["0"][2]);
        Assert.Null(after["ext"]["wastelandRecruit"]["active"]);
    }

    // ──────────────── 5. Codex N5: W_SETTLED_MISSING Export Guard & Raw Linked Bundle ────────────────

    [Fact]
    public async Task SettledMissingChildBlocksPortableExportAndRawExportBundlesLinkedRuns()
    {
        var receipt = new JObject
        {
            ["runId"] = RunWasteland,
            ["bookId"] = "wasteland-recruit",
            ["outcome"] = "victory",
            ["elapsedMs"] = 12345,
            ["completedAt"] = 1700000000999L,
            ["sp"] = 0,
            ["reason"] = "recruit_graduated",
            ["debug"] = false
        };
        var parent = Game(400);
        parent["ext"]["wastelandRecruit"] = new JObject
        {
            ["history"] = new JArray(receipt),
            ["lastRun"] = RunWasteland
        };
        var child = Game(40);
        child["ext"]["bookRun"] = WastelandEnrollment(Slot, RunWasteland);
        child["ext"]["bookRun"]["outcome"] = "victory";
        WriteJson(OldJson, parent);
        WriteJson(Path.Combine(Legacy, RunWasteland + ".json"), child);

        // Import parent + child via LegacyImporter.Admit (without retiring child, simulating crash before retirement).
        _archive.LegacyImporter.Admit(_store, Slot, fresh: false);
        Assert.True(File.Exists(Primary));
        Assert.True(File.Exists(Path.Combine(Saves, RunWasteland + ".json")));

        // Now delete the child file in both slots-v1 and legacy with NO tombstone (W_SETTLED_MISSING!).
        File.Delete(Path.Combine(Saves, RunWasteland + ".json"));
        File.Delete(Path.Combine(Legacy, RunWasteland + ".json"));

        // Codex N5: normal portable export MUST fail instead of silently stripping unverified lastRun!
        var portable = await Maintain("export");
        Assert.False((bool)portable["success"]);
        Assert.Equal("save_review_required", (string)portable["error"]);
        Assert.Equal("book_identity_conflict", (string)portable["detailCode"]);

        // Codex N5: raw export bundles primary + linkedRuns with status="missing".
        var raw = await Maintain("load_raw");
        Assert.True((bool)raw["success"]);
        var rawObj = JObject.Parse((string)raw["data"]);
        Assert.NotNull(rawObj["_rawExport"]);
        Assert.NotNull(rawObj["primary"]);
        Assert.Equal("missing", (string)rawObj["linkedRuns"][RunWasteland]["status"]);

        // Re-importing that raw bundle is clearly rejected with has_raw_export.
        Assert.Equal("has_raw_export",
            Assert.Throws<InvalidDataException>(() => _archive.PrepareJsonImport((string)raw["data"])).Message);
    }

    // ──────────────── 6. P0-3 Decoupled .history/ Restore & Pinned Milestones ────────────────

    [Fact]
    public async Task PreBookRunMilestoneSurvivesMoreThanFiveCommitsAndRestoresWithDiffPreview()
    {
        WriteJson(OldJson, Game(100, gold: 2000, level: 10, kpoint: 50, story: 5));
        var rev1 = _archive.AdmitJsonSlot(Slot, 1);
        var cred = _archive.BindJsonSlot(Slot, 1);

        // Commit rev 2 entering a wasteland-recruit bookRun -> pins pre-bookrun milestone of rev 1!
        string opId = "entry.bookshelf.m001";
        var rev2Data = rev1.BusinessData();
        rev2Data["0"][2] = 1500;
        rev2Data["ext"]["wastelandRecruit"] = new JObject
        {
            ["active"] = WastelandEnrollment(Slot, RunWasteland, entryCost: 500, entryOp: opId)
        };
        rev2Data["ext"]["rewardInbox"] = new JObject
        {
            ["v"] = 2, ["storeId"] = "s", ["commitRevision"] = 1, ["sequence"] = 0,
            ["legacy"] = new JObject { ["v"] = 1 }, ["entries"] = new JArray(),
            ["lastCommit"] = new JObject
            {
                ["operationId"] = opId, ["fingerprint"] = "book.entry|" + RunWasteland,
                ["beforeRevision"] = 0, ["afterRevision"] = 1, ["result"] = new JObject { ["success"] = true }
            }
        };
        var c2 = await SendArchive(new JObject
        {
            ["op"] = "commit", ["slot"] = Slot, ["saveId"] = cred["saveId"], ["baseRev"] = 1,
            ["commitId"] = "c2", ["kind"] = "transition", ["operationId"] = opId, ["attempt"] = 1,
            ["patch"] = "", ["data"] = rev2Data.ToString(Formatting.None), ["grant"] = cred["grant"]
        }, 1);
        Assert.True((string)c2["status"] == "confirmed", "c2 failed: " + c2.ToString(Formatting.None));

        // Refund the unused entry on rev 2 -> 3 (H09 requires removed active enrollment to settle or refund),
        // then push 6 more clean commits (rev 4..9) so rev 1 is completely evicted from rolling HistoryCount=5.
        string grant = (string)c2["grant"];
        var refundData = (JObject)rev2Data.DeepClone();
        refundData["0"][2] = 2000;
        ((JObject)refundData["ext"]["wastelandRecruit"]).Remove("active");
        refundData["ext"]["rewardInbox"]["commitRevision"] = 2;
        refundData["ext"]["rewardInbox"]["lastCommit"] = new JObject
        {
            ["operationId"] = "refund." + opId, ["fingerprint"] = "book.refund|" + RunWasteland,
            ["beforeRevision"] = 1, ["afterRevision"] = 2,
            ["result"] = new JObject { ["success"] = true, ["refunded"] = 500 }
        };
        var cRefund = await SendArchive(new JObject
        {
            ["op"] = "commit", ["slot"] = Slot, ["saveId"] = cred["saveId"], ["baseRev"] = 2,
            ["commitId"] = "c3", ["kind"] = "reward", ["operationId"] = "refund." + opId, ["attempt"] = 1,
            ["patch"] = "", ["data"] = refundData.ToString(Formatting.None), ["grant"] = grant
        }, 1);
        Assert.Equal("confirmed", (string)cRefund["status"]);
        grant = (string)cRefund["grant"];

        for (int rev = 3; rev <= 8; rev++)
        {
            var nextData = Game(100 + rev * 50, gold: 2000 + rev * 100, level: 10 + rev, kpoint: 50 + rev, story: 5 + rev);
            var c = await SendArchive(new JObject
            {
                ["op"] = "commit", ["slot"] = Slot, ["saveId"] = cred["saveId"], ["baseRev"] = rev,
                ["commitId"] = "c" + (rev + 1), ["kind"] = "manual", ["operationId"] = "op" + rev, ["attempt"] = 1,
                ["patch"] = "", ["data"] = nextData.ToString(Formatting.None), ["grant"] = grant
            }, 1);
            Assert.Equal("confirmed", (string)c["status"]);
            grant = (string)c["grant"];
        }
        _archive.RevokeJsonGeneration(1);

        // Rev 1 rolling history file was pruned (>5 revs ago), yet pre-bookrun milestone survived!
        Assert.False(File.Exists(Path.Combine(Saves, ".history", Slot, rev1.SaveId + ".1.json")));
        string milestonesDir = Path.Combine(Saves, ".history", Slot, "milestones");
        Assert.NotEmpty(Directory.GetFiles(milestonesDir, "pre-bookrun.*.json"));

        var offer = _archive.OfferJsonHistory(Slot);
        var versions = (JArray)offer["versions"];
        int milestoneIdx = -1;
        for (int i = 0; i < versions.Count; i++)
        {
            if ((string)versions[i]["kind"] == "milestone_pre_bookrun")
            {
                milestoneIdx = i;
                break;
            }
        }
        Assert.True(milestoneIdx >= 0, "Expected pre-bookrun milestone in OfferJsonHistory");
        var mRow = (JObject)versions[milestoneIdx];
        Assert.Contains("入书前里程碑", (string)mRow["source"]);
        Assert.Equal(2000, (long)mRow["money"]);
        Assert.Equal(50, (long)mRow["kpoint"]);
        Assert.False((bool)mRow["diff"]["corruptPrimary"]);
        Assert.Equal(-800, (long)mRow["diff"]["moneyDelta"]);
        Assert.Equal(-8, (long)mRow["diff"]["levelDelta"]);

        // Restore the pre-bookrun milestone cleanly.
        var restored = _archive.AcceptJsonHistory(Slot, (string)offer["ticket"], milestoneIdx);
        Assert.Equal(2000, (long)restored.BusinessData()["0"][2]);
        Assert.Equal(10, (long)restored.BusinessData()["0"][3]);
        Assert.True(Directory.Exists(Path.Combine(Saves, ".quarantine", Slot)));

        // Reopen & admit cleanly.
        Assert.True(_archive.CloseJsonStore(10000));
        Open();
        Assert.Equal(2000, (long)_archive.AdmitJsonSlot(Slot, 0).BusinessData()["0"][2]);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task DecoupledHistoryRestoresWhenPrimaryIsCorruptOrMissing(bool corruptInsteadOfMissing)
    {
        WriteJson(OldJson, Game(100, gold: 500, level: 8));
        var rev1 = _archive.AdmitJsonSlot(Slot, 0);
        var rev2 = _archive.ApplyJsonEdit(Slot, rev1.Digest, Game(200, gold: 900, level: 12).ToString(Formatting.None));
        Assert.Equal(2, rev2.Rev);

        byte[] corruptBytes = Encoding.UTF8.GetBytes("{{{CORRUPT_PRIMARY");
        if (corruptInsteadOfMissing) File.WriteAllBytes(Primary, corruptBytes);
        else File.Delete(Primary);

        // List still surfaces jsonHistory=true for the broken/missing primary!
        var list = await ListRoles();
        var row = ((JArray)list["slots"]).OfType<JObject>().Single(r => (string)r["slot"] == Slot);
        Assert.True((bool)row["corrupt"]);
        Assert.True((bool)row["jsonHistory"]);

        // OfferJsonHistory succeeds in decoupled mode and flags corruptPrimary=true!
        var offer = _archive.OfferJsonHistory(Slot);
        Assert.True((bool)offer["decoupled"]);
        var versions = (JArray)offer["versions"];
        Assert.NotEmpty(versions);
        Assert.True((bool)versions[0]["diff"]["corruptPrimary"]);

        // AcceptJsonHistory archives broken primary (if present) to .quarantine/ and restores rev 1 cleanly!
        var restored = _archive.AcceptJsonHistory(Slot, (string)offer["ticket"], 0);
        Assert.Equal(500, (long)restored.BusinessData()["0"][2]);
        Assert.Equal(8, (long)restored.BusinessData()["0"][3]);
        if (corruptInsteadOfMissing)
        {
            string qDir = Path.Combine(Saves, ".quarantine", Slot);
            var archivedPrimary = Directory.GetFiles(qDir, "primary.json", SearchOption.AllDirectories);
            Assert.Single(archivedPrimary);
            Assert.Equal(corruptBytes, File.ReadAllBytes(archivedPrimary[0]));
        }

        // Cold reopen + admission succeeds with valid _store chain!
        Assert.True(_archive.CloseJsonStore(10000));
        Open();
        var admitted = _archive.AdmitJsonSlot(Slot, 0);
        Assert.Equal(500, (long)admitted.BusinessData()["0"][2]);
    }

    // ──────────────── 7. P0-2 Extended DiagnosticPackager ────────────────

    [Fact]
    public void DiagnosticPackagerIncludesRecoveryArtifactsLinkedBookRunsAndRedactedJournals()
    {
        Directory.CreateDirectory(Path.Combine(_root, "logs"));
        File.WriteAllText(Path.Combine(_root, "logs", "launcher.log"), "log\n");

        // Primary referencing linked bookrun
        var parent = Game(555);
        parent["ext"]["wastelandRecruit"] = new JObject { ["active"] = WastelandEnrollment(Slot, RunWasteland) };
        WriteJson(Primary, parent);
        WriteJson(Path.Combine(Legacy, Slot + ".json"), parent);
        WriteJson(Path.Combine(PeerSaves, Slot + ".json"), parent);

        // History milestone, legacy-originals, quarantine, linked child & checkpoint
        WriteJson(Path.Combine(Saves, ".history", Slot, "milestones", "pre-bookrun.20270101.json"), Game(100));
        Directory.CreateDirectory(Path.Combine(Saves, ".legacy-originals", Slot));
        File.WriteAllText(Path.Combine(Saves, ".legacy-originals", Slot, "orig.bak"), "orig");
        WriteJson(Path.Combine(Saves, ".quarantine", Slot, "20270101_test", "manifest.json"),
            new JObject { ["slot"] = Slot, ["runSlot"] = RunWasteland });
        WriteJson(Path.Combine(Saves, RunWasteland + ".json"), Game(55));
        Directory.CreateDirectory(Path.Combine(Saves, "book-checkpoints", RunWasteland));
        File.WriteAllText(Path.Combine(Saves, "book-checkpoints", RunWasteland, "A03.ckpt"), "ckpt");

        // ES SettingsWriteJournal with user profile path + actively locked writer.lock!
        string esJournal = Path.Combine(Profile, "SettingsWriteJournal");
        Directory.CreateDirectory(esJournal);
        File.WriteAllText(Path.Combine(esJournal, "contexts.json"),
            "{\"path\":\"C:\\\\Users\\\\AliceSecret\\\\AppData\\\\Local\"}", new UTF8Encoding(false));
        using var lockHold = new FileStream(Path.Combine(esJournal, "writer.lock"),
            FileMode.Create, FileAccess.ReadWrite, FileShare.None);

        var result = DiagnosticPackager.Pack(_root, Slot, Swf, null);
        Assert.True(result.Ok, result.Error);

        using var zip = ZipFile.OpenRead(result.ZipPath);
        string[] names = zip.Entries.Select(e => e.FullName).ToArray();
        Assert.Contains("save/" + Slot + ".json", names);
        Assert.Contains("save/history/" + Slot + "/milestones/pre-bookrun.20270101.json", names);
        Assert.Contains("save/legacy-originals/" + Slot + "/orig.bak", names);
        Assert.Contains("save/quarantine/" + Slot + "/20270101_test/manifest.json", names);
        Assert.Contains("save/legacy/fp/" + Slot + ".json", names);
        Assert.Contains("save/legacy/es/" + Slot + ".json", names);
        Assert.Contains("save/bookruns/" + RunWasteland + "/slots-v1.json", names);
        Assert.Contains("save/book-checkpoints/" + RunWasteland + "/slots-v1/A03.ckpt", names);
        Assert.Contains("save/settings-journal/es/contexts.json", names);
        Assert.DoesNotContain("save/settings-journal/es/writer.lock", names);

        using var reader = new StreamReader(zip.GetEntry("save/settings-journal/es/contexts.json").Open(), Encoding.UTF8);
        string journalText = reader.ReadToEnd();
        Assert.DoesNotContain("AliceSecret", journalText);
        Assert.Contains("<USERPROFILE>", journalText);
    }

    // ──────────────── 8. Stage 5R-b Hardening Regression Tests ────────────────

    private string SolPath(string slotName, bool es = false, string hash = "hash")
    {
        var folder = es ? Path.Combine(Profile, "SharedObjects") : Path.Combine(_root, "fp");
        return Path.Combine(folder, hash, "localhost", Swf[3..], slotName + ".sol");
    }

    private static void StageCf6Checkpoint(string directory, JObject active, int xp = 24)
    {
        var game = Game(xp);
        var run = (JObject)active.DeepClone();
        run["started"] = true;
        run["clockVersion"] = 1;
        run["playTimeMs"] = 233;
        game["ext"]["bookRun"] = run;
        var body = new JObject
        {
            ["snapshot"] = game,
            ["entry"] = new JObject
            {
                ["v"] = 1,
                ["mapId"] = "A03",
                ["resources"] = new JObject { ["hp"] = 21, ["mp"] = 4, ["hpMax"] = 300, ["mpMax"] = 100 },
                ["taurusActive"] = false,
                ["cooldowns"] = new JArray(),
                ["emergency"] = JValue.CreateNull()
            }
        };
        Assert.True(new Cf6CheckpointStore(directory).Capture(active, body));
    }

    private static string BuildSignedRetiredTombstone(string runId, string originSlot, string bookId,
        string routeId, string outcome, bool tamperChecksum = false)
    {
        string saveId = JsonSaveStore.NewSaveId();
        string digest = new string('A', 64);
        string parentKey = JsonSaveStore.NewSaveId() + ".1." + new string('B', 64);
        var proof = new JObject
        {
            ["retiredBookRun"] = 1,
            ["runId"] = runId,
            ["saveId"] = saveId,
            ["rev"] = 1,
            ["digest"] = digest,
            ["originSlot"] = originSlot,
            ["parent"] = parentKey,
            ["bookId"] = bookId,
            ["outcome"] = outcome
        };
        if (bookId == "cf6-sting") proof["routeId"] = routeId;
        string checksum = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(proof.ToString(Formatting.None))));
        if (tamperChecksum) checksum = (checksum[0] == '0' ? "1" : "0") + checksum[1..];
        proof["checksum"] = checksum;
        return proof.ToString(Formatting.None);
    }

    private static string BuildSignedQuarantinedTombstone(string runId, string originSlot, string bookId, string routeId)
    {
        var marker = new JObject
        {
            ["quarantinedBookRun"] = 1,
            ["runId"] = runId,
            ["originSlot"] = originSlot,
            ["bookId"] = bookId,
            ["outcome"] = "abandoned",
            ["reason"] = "recovery_abandoned",
            ["quarantinedAt"] = 1700000001000L
        };
        if (bookId == "cf6-sting") marker["routeId"] = routeId;
        marker["checksum"] = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(marker.ToString(Formatting.None))));
        return marker.ToString(Formatting.None);
    }

    // H01: Foreign child originSlot guard (migrated + legacy + SOL-only)
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task H01_AbandonForeignChildDetachesParentRefWithoutTouchingForeignOwner(bool legacyParentA)
    {
        // Slot B (OtherSlot) legitimately owns RunCf6 + its checkpoint.
        var foreignActive = Cf6Enrollment(OtherSlot, RunCf6, "type61");
        var parentB = Game(800, gold: 8800, level: 30);
        parentB["ext"]["bookshelf"] = new JObject { ["active"] = foreignActive };
        WriteJson(Path.Combine(Legacy, OtherSlot + ".json"), parentB);

        var childB = Game(45);
        childB["ext"]["bookRun"] = foreignActive.DeepClone();
        WriteJson(Path.Combine(Legacy, RunCf6 + ".json"), childB);
        StageCf6Checkpoint(Legacy, foreignActive, 45);

        // Migrate Slot B cleanly so RunCf6 + checkpoint live in slots-v1 owned by OtherSlot.
        _archive.AdmitJsonSlot(OtherSlot, 0);
        string childPath = Path.Combine(Saves, RunCf6 + ".json");
        string ckptPath = Path.Combine(Saves, "book-checkpoints", RunCf6, "A03.ckpt");
        byte[] childBytesBefore = File.ReadAllBytes(childPath);
        byte[] ckptBytesBefore = File.ReadAllBytes(ckptPath);

        // Slot A has a corrupted enrollment claiming RunCf6 (foreign runSlot!).
        var bogusActive = Cf6Enrollment(Slot, RunCf6, "type61");
        var parentA = Game(300, gold: 3300, level: 18);
        parentA["ext"]["bookshelf"] = new JObject { ["active"] = bogusActive };
        if (legacyParentA)
        {
            WriteJson(OldJson, parentA);
        }
        else
        {
            var reqA = new JsonSaveRequest(Slot, JsonSaveStore.NewSaveId(), 0, "seed-a", "create",
                "seed-a", 1, "", parentA.ToString(Formatting.None));
            Assert.Equal("confirmed", _store.Create(reqA, () => true).Status);
        }

        // Cold admission of Slot A is blocked by book_identity_conflict.
        Assert.Equal("book_identity_conflict",
            Assert.Throws<InvalidDataException>(() => _archive.AdmitJsonSlot(Slot, 0)).Message);

        // Abandoning RunCf6 on Slot A MUST detach A's ref without touching/tombstoning Slot B's child!
        var abandon = await Maintain("recovery_abandon_bookrun", Slot, new JObject { ["runSlot"] = RunCf6 });
        Assert.True((bool)abandon["success"], abandon.ToString(Formatting.None));
        Assert.True((bool)abandon["foreignChildUntouched"]);
        Assert.Equal(RunCf6, (string)abandon["abandonedRunSlot"]);

        // Foreign child & checkpoint are 100% untouched; NO tombstone written!
        Assert.True(File.Exists(childPath));
        Assert.Equal(childBytesBefore, File.ReadAllBytes(childPath));
        Assert.True(File.Exists(ckptPath));
        Assert.Equal(ckptBytesBefore, File.ReadAllBytes(ckptPath));
        Assert.False(File.Exists(Path.Combine(Saves, RunCf6 + ".tombstone")));

        // Quarantine folder holds Slot A's parent only (never foreign child.json).
        string qFolder = Path.Combine(Saves, ((string)abandon["quarantinePath"]).Replace('/', Path.DirectorySeparatorChar));
        Assert.False(File.Exists(Path.Combine(qFolder, "child.json")));
        var manifest = JObject.Parse(File.ReadAllText(Path.Combine(qFolder, "manifest.json")));
        Assert.Equal("detached_foreign_bookrun_ref", (string)manifest["kind"]);
        Assert.Equal(OtherSlot, (string)manifest["foreignOriginSlot"]);
        Assert.True((bool)manifest["childUntouched"]);

        // Cold reopen: BOTH Slot A and Slot B admit cleanly!
        Assert.True(_archive.CloseJsonStore(10000));
        Open();
        Assert.Equal(3300, (long)_archive.AdmitJsonSlot(Slot, 0).BusinessData()["0"][2]);
        var admittedB = _archive.AdmitJsonSlot(OtherSlot, 0);
        Assert.Equal(8800, (long)admittedB.BusinessData()["0"][2]);
        Assert.Equal(RunCf6, (string)admittedB.BusinessData()["ext"]["bookshelf"]["active"]["slot"]);
    }

    [Fact]
    public async Task H01_AbandonForeignLegacySolOnlyChildUnwrapsTestPayloadAndLeavesUntouched()
    {
        // Foreign SOL-only child owned by OtherSlot (wrapped in SharedObject {"test": ...}).
        var foreignSolChild = Game(60);
        foreignSolChild["ext"]["bookRun"] = WastelandEnrollment(OtherSlot, RunWasteland);
        string childSolPath = SolPath(RunWasteland);
        WriteJson(childSolPath, new JObject { ["test"] = foreignSolChild });
        byte[] solBefore = File.ReadAllBytes(childSolPath);

        // Slot A has a legacy enrollment referencing RunWasteland.
        var parentA = Game(200, gold: 2100);
        parentA["ext"]["wastelandRecruit"] = new JObject { ["active"] = WastelandEnrollment(Slot, RunWasteland) };
        WriteJson(OldJson, parentA);

        var abandon = await Maintain("recovery_abandon_bookrun", Slot, new JObject { ["runSlot"] = RunWasteland });
        Assert.True((bool)abandon["success"], abandon.ToString(Formatting.None));
        Assert.True((bool)abandon["foreignChildUntouched"]);
        Assert.False(File.Exists(Path.Combine(Saves, RunWasteland + ".tombstone")));
        Assert.Equal(solBefore, File.ReadAllBytes(childSolPath));
    }

    // H02: Per-run broken verification (broken sibling cannot authorize destroying healthy sibling)
    [Fact]
    public async Task H02_AbandonRequestedHealthySiblingRefusesEvenWhenOtherLaneIsBroken()
    {
        var wastelandActive = WastelandEnrollment(Slot, RunWasteland);
        var cf6Active = Cf6Enrollment(Slot, RunCf6, "type61");
        var parent = Game(500, gold: 4200, level: 22);
        parent["ext"]["wastelandRecruit"] = new JObject { ["active"] = wastelandActive };
        parent["ext"]["bookshelf"] = new JObject { ["active"] = cf6Active };
        WriteJson(OldJson, parent);

        var wChild = Game(20);
        wChild["ext"]["bookRun"] = wastelandActive.DeepClone();
        WriteJson(Path.Combine(Legacy, RunWasteland + ".json"), wChild);

        var cf6Child = Game(30);
        cf6Child["ext"]["bookRun"] = cf6Active.DeepClone();
        WriteJson(Path.Combine(Legacy, RunCf6 + ".json"), cf6Child);

        _archive.AdmitJsonSlot(Slot, 0);

        // Break ONLY the cf6-sting child; wasteland-recruit remains completely healthy.
        File.WriteAllText(Path.Combine(Saves, RunCf6 + ".json"), "{broken", new UTF8Encoding(false));
        byte[] healthyWastelandBytes = File.ReadAllBytes(Path.Combine(Saves, RunWasteland + ".json"));

        // Requesting abandon of the HEALTHY wasteland run MUST fail closed!
        var refused = await Maintain("recovery_abandon_bookrun", Slot, new JObject { ["runSlot"] = RunWasteland });
        Assert.False((bool)refused["success"]);
        Assert.Equal("bookrun_not_broken", (string)refused["detailCode"]);
        Assert.Equal(healthyWastelandBytes, File.ReadAllBytes(Path.Combine(Saves, RunWasteland + ".json")));
        Assert.False(File.Exists(Path.Combine(Saves, RunWasteland + ".tombstone")));

        // Requesting abandon of the ACTUALLY BROKEN cf6 run succeeds and preserves healthy wasteland run!
        var ok = await Maintain("recovery_abandon_bookrun", Slot, new JObject { ["runSlot"] = RunCf6 });
        Assert.True((bool)ok["success"], ok.ToString(Formatting.None));
        Assert.Equal(RunCf6, (string)ok["abandonedRunSlot"]);
        Assert.Equal(healthyWastelandBytes, File.ReadAllBytes(Path.Combine(Saves, RunWasteland + ".json")));
        Assert.True(File.Exists(Path.Combine(Saves, RunCf6 + ".tombstone")));
    }

    // H03: Global settings journal or legacy source drift must fail closed before touching Primary
    [Theory]
    [InlineData("journal", false)]
    [InlineData("journal", true)]
    [InlineData("source_changed", false)]
    [InlineData("source_changed", true)]
    public void H03_GlobalJournalAndLegacySourceDriftFailClosedBeforeTouchingPrimary(string mode, bool corruptPrimary)
    {
        WriteJson(OldJson, Game(100, gold: 500));
        var rev1 = _archive.AdmitJsonSlot(Slot, 0);
        _archive.ApplyJsonEdit(Slot, rev1.Digest, Game(200, gold: 900).ToString(Formatting.None));
        var backup = Assert.Single(_store.ListRecoverableBackups(Slot));

        if (corruptPrimary)
            File.WriteAllText(Primary, "{{{CORRUPT_PRIMARY", new UTF8Encoding(false));
        byte[] primaryBefore = File.ReadAllBytes(Primary);

        string expectedError;
        if (mode == "journal")
        {
            Directory.CreateDirectory(Journal);
            File.WriteAllText(Path.Combine(Journal, "contexts.json"), "{}", new UTF8Encoding(false));
            expectedError = "legacy_journal_incomplete";
        }
        else
        {
            WriteJson(OldJson, Game(999, gold: 9999));
            expectedError = "legacy_source_changed";
        }

        // OfferJsonHistory fails closed with the exact global/legacy error.
        var offerEx = Assert.Throws<InvalidDataException>(() => _archive.OfferJsonHistory(Slot));
        Assert.Equal(expectedError, offerEx.Message);

        // Direct RestoreFromRecoverableBackup MUST fail closed BEFORE touching disk or quarantine!
        var restoreEx = Assert.Throws<InvalidDataException>(() =>
            _store.RestoreFromRecoverableBackup(Slot, backup, () => true));
        Assert.Equal(expectedError, restoreEx.Message);
        Assert.Equal(primaryBefore, File.ReadAllBytes(Primary));
        Assert.False(Directory.Exists(Path.Combine(Saves, ".quarantine", Slot)));
    }

    // H04: Deleted / tombstoned slots cannot be resurrected via history
    [Fact]
    public void H04_DeletedOrTombstonedSlotCannotResurrectViaHistory()
    {
        WriteJson(OldJson, Game(100, gold: 500));
        var rev1 = _archive.AdmitJsonSlot(Slot, 0);
        var rev2 = _archive.ApplyJsonEdit(Slot, rev1.Digest, Game(200, gold: 900).ToString(Formatting.None));
        var savedBackup = Assert.Single(_store.ListRecoverableBackups(Slot));

        // 1. Soft-deleted slots-v1 character (current.Deleted == true).
        _archive.DeleteJsonSlot(rev2);
        Assert.Empty(_store.ListRecoverableBackups(Slot));
        Assert.Equal("slot_deleted", Assert.Throws<InvalidDataException>(() => _archive.OfferJsonHistory(Slot)).Message);
        Assert.Equal("slot_deleted", Assert.Throws<InvalidDataException>(() =>
            _store.RestoreFromRecoverableBackup(Slot, savedBackup, () => true)).Message);

        // Even if rolling history is corrupted so Current() fails, ListRecoverableBackups still sees Deleted primary.
        File.WriteAllText(Path.Combine(Saves, ".history", Slot, rev1.SaveId + ".2.json"), "{corrupt", new UTF8Encoding(false));
        Assert.Empty(_store.ListRecoverableBackups(Slot));

        // 2. Legacy tombstone marker on a separate slot.
        WriteJson(Path.Combine(Legacy, OtherSlot + ".json"), Game(50));
        var other1 = _archive.AdmitJsonSlot(OtherSlot, 0);
        _archive.ApplyJsonEdit(OtherSlot, other1.Digest, Game(60).ToString(Formatting.None));
        var otherBackup = Assert.Single(_store.ListRecoverableBackups(OtherSlot));
        File.WriteAllText(Path.Combine(Legacy, OtherSlot + ".tombstone"), "deleted", new UTF8Encoding(false));
        Assert.Empty(_store.ListRecoverableBackups(OtherSlot, _archive.LegacyImporter.HasLegacyTombstone));
        Assert.Equal("slot_deleted", Assert.Throws<InvalidDataException>(() => _archive.OfferJsonHistory(OtherSlot)).Message);
        Assert.Equal("slot_deleted", Assert.Throws<InvalidDataException>(() =>
            _store.RestoreFromRecoverableBackup(OtherSlot, otherBackup, () => true, _archive.LegacyImporter.HasLegacyTombstone)).Message);
    }

    // H05: Active pending publication & stray unverified first-*.pending must fail closed
    [Fact]
    public void H05_PendingPublicationAndUnverifiedFirstPendingBlockDecoupledRestore()
    {
        WriteJson(OldJson, Game(100, gold: 500));
        var rev1 = _archive.AdmitJsonSlot(Slot, 0);
        var rev2 = _archive.ApplyJsonEdit(Slot, rev1.Digest, Game(200, gold: 900).ToString(Formatting.None));
        var backup = Assert.Single(_store.ListRecoverableBackups(Slot));

        // Case A: Active in-memory pending publication via ReplaceForTests holding an exclusive
        // lock on Primary while throwing so Publish() cannot verify non-publication and sets pending[Slot].
        FileStream heldPrimary = null;
        try
        {
            _store.ReplaceForTests = (_, dest) =>
            {
                heldPrimary = File.Open(dest, FileMode.Open, FileAccess.ReadWrite, FileShare.None);
                throw new IOException("simulated_interruption");
            };
            var pendingReq = new JsonSaveRequest(Slot, rev2.SaveId, rev2.Rev, "c-pending", "manual",
                "op-pending", 1, "", Game(300, gold: 1200).ToString(Formatting.None));
            Assert.Equal("unknown", _store.Commit(pendingReq, () => true, rev2.Digest).Status);
        }
        finally
        {
            _store.ReplaceForTests = null;
            heldPrimary?.Dispose();
        }

        Assert.True(_store.HasPendingPublication(Slot));
        Assert.Equal("json_recovery_required",
            Assert.Throws<InvalidOperationException>(() => _archive.OfferJsonHistory(Slot)).Message);
        Assert.Equal("json_recovery_required",
            Assert.Throws<InvalidOperationException>(() => _store.RestoreFromRecoverableBackup(Slot, backup, () => true)).Message);

        // Reopen cleanly to clear in-memory pending, then test Case B: stray first-*.pending on corrupt primary.
        Assert.True(_archive.CloseJsonStore(10000));
        Open();
        File.WriteAllText(Primary, "{{{CORRUPT_PRIMARY", new UTF8Encoding(false));
        string strayPending = Path.Combine(Saves, ".history", Slot, "first-stray00000000.pending");
        File.WriteAllText(strayPending, "unverified", new UTF8Encoding(false));

        Assert.Equal("json_recovery_required",
            Assert.Throws<InvalidOperationException>(() => _store.RestoreFromRecoverableBackup(Slot, backup, () => true)).Message);
        Assert.True(File.Exists(strayPending));
    }

    // H06: Milestone conservation (book history / rewardInbox) & active-enrollment restore guards
    [Fact]
    public async Task H06_MilestoneAndActiveEnrollmentConservationGuards()
    {
        // Setup Slot A: rev 1 -> pin milestone -> advance rewardInbox on same SaveId.
        WriteJson(OldJson, Game(100, gold: 2000));
        var rev1 = _archive.AdmitJsonSlot(Slot, 1);
        var cred = _archive.BindJsonSlot(Slot, 1);
        Assert.True(_store.PinMilestone(rev1, "session-start"));

        // Commit rev 2 with updated rewardInbox on same SaveId.
        var rev2Data = rev1.BusinessData();
        rev2Data["ext"]["rewardInbox"] = new JObject
        {
            ["v"] = 2,
            ["storeId"] = "s",
            ["commitRevision"] = 1,
            ["sequence"] = 0,
            ["legacy"] = new JObject { ["v"] = 1 },
            ["entries"] = new JArray(),
            ["lastCommit"] = new JObject
            {
                ["operationId"] = "reward.1",
                ["fingerprint"] = "reward.1",
                ["beforeRevision"] = 0,
                ["afterRevision"] = 1,
                ["result"] = new JObject { ["success"] = true }
            }
        };
        var c2 = await SendArchive(new JObject
        {
            ["op"] = "commit", ["slot"] = Slot, ["saveId"] = cred["saveId"], ["baseRev"] = 1,
            ["commitId"] = "c-inbox", ["kind"] = "reward", ["operationId"] = "reward.1", ["attempt"] = 1,
            ["patch"] = "", ["data"] = rev2Data.ToString(Formatting.None), ["grant"] = cred["grant"]
        }, 1);
        Assert.Equal("confirmed", (string)c2["status"]);
        _archive.RevokeJsonGeneration(1);

        // Push 5 clean commits preserving rewardInbox so rev 1 leaves rolling history and only milestone remains.
        var cur = _store.Read(Slot);
        for (int i = 0; i < 6; i++)
        {
            var nextData = cur.BusinessData();
            nextData["0"][4] = 150 + i * 10;
            var req = new JsonSaveRequest(Slot, cur.SaveId, cur.Rev, "c-pad-" + i, "manual",
                "op-pad-" + i, 1, "", nextData.ToString(Formatting.None));
            Assert.Equal("confirmed", _store.Commit(req, () => true, cur.Digest).Status);
            cur = _store.Read(Slot);
        }

        // rev1 milestone MUST NOT be offered (rewardInbox diverged on same SaveId) and direct restore throws!
        var rev1Milestone = _store.ListRecoverableBackups(Slot).Single(b => b.Snapshot.Digest == rev1.Digest);
        var offer = _archive.OfferJsonHistory(Slot);
        Assert.DoesNotContain(((JArray)offer["versions"]).OfType<JObject>(),
            v => (long)v["rev"] == 1);
        Assert.Equal("book_history_changed",
            Assert.Throws<InvalidDataException>(() => _store.RestoreFromRecoverableBackup(Slot, rev1Milestone, () => true)).Message);

        // Now test active enrollment on FFFD-damaged AND checksum-tampered primary (OtherSlot).
        var b1 = Game(100, gold: 1000);
        var b1Req = new JsonSaveRequest(OtherSlot, JsonSaveStore.NewSaveId(), 0, "b1", "create",
            "b1", 1, "", b1.ToString(Formatting.None));
        Assert.Equal("confirmed", _store.Create(b1Req, () => true).Status);
        var b1Snap = _store.Read(OtherSlot);
        Assert.True(_store.PinMilestone(b1Snap, "pre-bookrun", "wasteland-recruit"));

        // Commit rev 2 with FFFD damage AND active wasteland enrollment.
        var b2 = b1Snap.BusinessData();
        b2["0"][0] = "损坏\uFFFD名";
        b2["ext"]["wastelandRecruit"] = new JObject { ["active"] = WastelandEnrollment(OtherSlot, RunWasteland) };
        var b2Req = new JsonSaveRequest(OtherSlot, b1Snap.SaveId, b1Snap.Rev, "b2", "manual",
            "b2", 1, "", b2.ToString(Formatting.None));
        Assert.Equal("confirmed", _store.Commit(b2Req, () => true, b1Snap.Digest).Status);
        var b1Backup = _store.ListRecoverableBackups(OtherSlot).Single(b => b.Snapshot.Digest == b1Snap.Digest);

        Assert.Equal("role_changed_or_active",
            Assert.Throws<InvalidOperationException>(() => _archive.OfferJsonHistory(OtherSlot)).Message);
        Assert.Equal("role_changed_or_active",
            Assert.Throws<InvalidOperationException>(() => _store.RestoreFromRecoverableBackup(OtherSlot, b1Backup, () => true)).Message);

        // Tamper _store checksum so Primary fails Decode() yet still has readable JSON active enrollment.
        string otherPrimary = Path.Combine(Saves, OtherSlot + ".json");
        var rawObj = JObject.Parse(File.ReadAllText(otherPrimary));
        rawObj["_store"]["checksum"] = new string('0', 64);
        byte[] tamperedBytes = Encoding.UTF8.GetBytes(rawObj.ToString(Formatting.None));
        File.WriteAllBytes(otherPrimary, tamperedBytes);

        Assert.Equal("role_changed_or_active",
            Assert.Throws<InvalidOperationException>(() => _store.RestoreFromRecoverableBackup(OtherSlot, b1Backup, () => true)).Message);
        Assert.Equal(tamperedBytes, File.ReadAllBytes(otherPrimary));

        // Also test settled book-history divergence on same SaveId (rewardInbox unchanged/null on both).
        const string slotC = "crazyflasher7_saves4";
        var c1Req = new JsonSaveRequest(slotC, JsonSaveStore.NewSaveId(), 0, "c1", "create",
            "c1", 1, "", Game(100, gold: 1000).ToString(Formatting.None));
        Assert.Equal("confirmed", _store.Create(c1Req, () => true).Status);
        var c1Snap = _store.Read(slotC);
        Assert.True(_store.PinMilestone(c1Snap, "pre-bookrun", "wasteland-recruit"));
        var c2Data = c1Snap.BusinessData();
        c2Data["ext"]["wastelandRecruit"] = new JObject
        {
            ["history"] = new JArray(new JObject
            {
                ["runId"] = "bookrun_444444444444444444444444",
                ["bookId"] = "wasteland-recruit",
                ["outcome"] = "victory",
                ["elapsedMs"] = 1000,
                ["completedAt"] = 1700000004000L,
                ["sp"] = 0,
                ["reason"] = "recruit_graduated",
                ["debug"] = false
            })
        };
        var c2Req = new JsonSaveRequest(slotC, c1Snap.SaveId, c1Snap.Rev, "c2", "manual",
            "c2", 1, "", c2Data.ToString(Formatting.None));
        Assert.Equal("confirmed", _store.Commit(c2Req, () => true, c1Snap.Digest).Status);
        var c1Milestone = _store.ListRecoverableBackups(slotC).Single(b => b.Snapshot.Digest == c1Snap.Digest);
        var offerC = _archive.OfferJsonHistory(slotC);
        Assert.Empty((JArray)offerC["versions"]);
        Assert.Equal("book_history_changed",
            Assert.Throws<InvalidDataException>(() => _store.RestoreFromRecoverableBackup(slotC, c1Milestone, () => true)).Message);
    }

    // H06 (#78 follow-up): Cross-SaveId uncertified older milestone must not bypass guards on healthy or FFFD-damaged primary
    [Fact]
    public void H06_UncertifiedCrossSaveIdMilestoneCannotBypassGuardsOnHealthyOrDamagedPrimary()
    {
        // SaveId_1 rev 1 (gold=1000, no book history) -> pin pre-bookrun milestone m1.
        var g1Rev1 = new JsonSaveRequest(Slot, JsonSaveStore.NewSaveId(), 0, "g1r1", "create",
            "g1r1", 1, "", Game(100, gold: 1000).ToString(Formatting.None));
        Assert.Equal("confirmed", _store.Create(g1Rev1, () => true).Status);
        var snap1Rev1 = _store.Read(Slot);
        Assert.True(_store.PinMilestone(snap1Rev1, "pre-bookrun", "wasteland-recruit"));

        // SaveId_1 rev 2 (gold=1500) becomes the immediate predecessor when replaced by SaveId_2.
        var g1Rev2 = new JsonSaveRequest(Slot, snap1Rev1.SaveId, snap1Rev1.Rev, "g1r2", "manual",
            "g1r2", 1, "", Game(200, gold: 1500).ToString(Formatting.None));
        Assert.Equal("confirmed", _store.Commit(g1Rev2, () => true, snap1Rev1.Digest).Status);
        var snap1Rev2 = _store.Read(Slot);

        // Cross-generation replacement -> SaveId_2 rev 1 with settled wasteland victory receipt.
        // SaveId_2.Previous certifies ONLY snap1Rev2, NOT the older SaveId_1 rev 1 milestone m1!
        var g2Data = Game(300, gold: 3000);
        g2Data["ext"]["wastelandRecruit"] = new JObject
        {
            ["history"] = new JArray(new JObject
            {
                ["runId"] = "bookrun_555555555555555555555555",
                ["bookId"] = "wasteland-recruit",
                ["outcome"] = "victory",
                ["elapsedMs"] = 2000,
                ["completedAt"] = 1700000005000L,
                ["sp"] = 0,
                ["reason"] = "recruit_graduated",
                ["debug"] = false
            })
        };
        var g2Rev1 = new JsonSaveRequest(Slot, JsonSaveStore.NewSaveId(), 0, "g2r1", "restore",
            "g2r1", 1, "", g2Data.ToString(Formatting.None));
        Assert.Equal("confirmed", _store.Create(g2Rev1, () => true, replacing: snap1Rev2).Status);
        var snap2Rev1 = _store.Read(Slot);

        Assert.NotEqual(snap1Rev1.SaveId, snap2Rev1.SaveId);
        Assert.False(JsonSaveStore.IsImmediatePredecessor(snap2Rev1, snap1Rev1));
        Assert.True(JsonSaveStore.IsImmediatePredecessor(snap2Rev1, snap1Rev2));

        var m1Backup = _store.ListRecoverableBackups(Slot).Single(b => b.Snapshot.Digest == snap1Rev1.Digest);

        // 1. Healthy SaveId_2: OfferJsonHistory MUST offer ONLY certified immediate predecessor (snap1Rev2, gold=1500),
        // NEVER the uncertified older SaveId_1 rev 1 milestone (gold=1000)!
        var offer = _archive.OfferJsonHistory(Slot);
        var offered = ((JArray)offer["versions"]).OfType<JObject>().ToArray();
        Assert.Single(offered);
        Assert.Equal(1500, (long)offered[0]["money"]);
        Assert.DoesNotContain(offered, v => (long)v["money"] == 1000);

        // Direct RestoreFromRecoverableBackup on healthy SaveId_2 MUST reject uncertified m1!
        Assert.Equal("backup_unavailable",
            Assert.Throws<InvalidDataException>(() => _store.RestoreFromRecoverableBackup(Slot, m1Backup, () => true)).Message);

        // 2. FFFD-damaged SaveId_2 rev 2 (preserving settled book history):
        // Uncertified older SaveId_1 rev 1 milestone with disagreeing SameBookState is still rejected!
        var g2Damaged = snap2Rev1.BusinessData();
        g2Damaged["0"][0] = "损坏\uFFFD名";
        var g2Rev2 = new JsonSaveRequest(Slot, snap2Rev1.SaveId, snap2Rev1.Rev, "g2r2", "manual",
            "g2r2", 1, "", g2Damaged.ToString(Formatting.None));
        Assert.Equal("confirmed", _store.Commit(g2Rev2, () => true, snap2Rev1.Digest).Status);

        var damagedOffer = _archive.OfferJsonHistory(Slot);
        var damagedOffered = ((JArray)damagedOffer["versions"]).OfType<JObject>().ToArray();
        Assert.DoesNotContain(damagedOffered, v => (long)v["money"] == 1000);
        Assert.Equal("backup_unavailable",
            Assert.Throws<InvalidDataException>(() => _store.RestoreFromRecoverableBackup(Slot, m1Backup, () => true)).Message);
    }

    // H07 + M07: Trial supersede clears stale lastRun AND settled cursor retires without fake abandoned row
    [Fact]
    public async Task H07_And_M07_TrialSupersedeClearsLastRunAndSettledCursorRetiresCleanly()
    {
        // Part 1 (H07): Prior trial A in lastTrialRecord + lastRun (retired cleanly), active trial B (broken child).
        var trialAReceipt = new JObject
        {
            ["runId"] = RunWasteland,
            ["bookId"] = "lee-trial",
            ["outcome"] = "defeat",
            ["elapsedMs"] = 5000,
            ["completedAt"] = 1700000000500L,
            ["sp"] = 0,
            ["reason"] = "defeat",
            ["debug"] = true
        };
        var trialBActive = new JObject
        {
            ["bookId"] = "lee-trial",
            ["slot"] = RunCf6,
            ["originSlot"] = Slot,
            ["seed"] = 333,
            ["startedAt"] = 1700000000900L,
            ["outcome"] = "active"
        };
        var parentA = Game(500, gold: 4000);
        parentA["ext"]["bookshelf"] = new JObject
        {
            ["lastTrialRecord"] = trialAReceipt,
            ["lastRun"] = RunWasteland,
            ["active"] = trialBActive
        };
        var reqA = new JsonSaveRequest(Slot, JsonSaveStore.NewSaveId(), 0, "seed-trial", "create",
            "seed-trial", 1, "", parentA.ToString(Formatting.None));
        Assert.Equal("confirmed", _store.Create(reqA, () => true).Status);
        File.WriteAllText(Path.Combine(Saves, RunWasteland + ".tombstone"),
            BuildSignedRetiredTombstone(RunWasteland, Slot, "lee-trial", "", "defeat"), new UTF8Encoding(false));
        File.WriteAllText(Path.Combine(Saves, RunCf6 + ".json"), "{corrupt-trial-b", new UTF8Encoding(false));

        var resTrial = await Maintain("recovery_abandon_bookrun", Slot, new JObject { ["runSlot"] = RunCf6 });
        Assert.True((bool)resTrial["success"], resTrial.ToString(Formatting.None));
        Assert.Equal("abandoned", (string)resTrial["disposition"]);
        var afterTrial = _store.Read(Slot).BusinessData();
        Assert.Equal(RunCf6, (string)afterTrial["ext"]["bookshelf"]["lastTrialRecord"]["runId"]);
        Assert.Null(afterTrial["ext"]["bookshelf"]["lastRun"]);

        // Cold reopen & admit MUST succeed (superseded lastRun was cleared).
        Assert.True(_archive.CloseJsonStore(10000));
        Open();
        Assert.Equal(4000, (long)_archive.AdmitJsonSlot(Slot, 0).BusinessData()["0"][2]);

        // Part 2 (M07): Broken settled cursor (W_SETTLED_MISSING) retires with disposition="settled_cursor_retired"
        // without fabricating a fake abandoned record or losing victory receipt/assets.
        var victoryReceipt = new JObject
        {
            ["runId"] = RunWasteland,
            ["bookId"] = "wasteland-recruit",
            ["outcome"] = "victory",
            ["elapsedMs"] = 99000,
            ["completedAt"] = 1700000002000L,
            ["sp"] = 0,
            ["reason"] = "recruit_graduated",
            ["debug"] = false
        };
        var parentB = Game(900, gold: 9999);
        parentB["ext"]["wastelandRecruit"] = new JObject
        {
            ["v"] = 1,
            ["history"] = new JArray(victoryReceipt),
            ["lastRun"] = RunWasteland,
            ["graduates"] = new JArray(new JObject { ["id"] = "wasteland:" + RunWasteland, ["name"] = "老兵", ["level"] = 20 })
        };
        var reqB = new JsonSaveRequest(OtherSlot, JsonSaveStore.NewSaveId(), 0, "seed-settled", "create",
            "seed-settled", 1, "", parentB.ToString(Formatting.None));
        Assert.Equal("confirmed", _store.Create(reqB, () => true).Status);
        // Remove the tombstone we wrote for Slot above? Note RunWasteland.tombstone belongs to Slot ("lee-trial"),
        // which is foreign for OtherSlot! Use a fresh runSlot owned by nobody so it's genuine W_SETTLED_MISSING.
        string settledMissingRun = "bookrun_333333333333333333333333";
        victoryReceipt["runId"] = settledMissingRun;
        parentB["ext"]["wastelandRecruit"]["lastRun"] = settledMissingRun;
        parentB["ext"]["wastelandRecruit"]["graduates"][0]["id"] = "wasteland:" + settledMissingRun;
        var curB = _store.Read(OtherSlot);
        Assert.Equal("confirmed", _store.Commit(new JsonSaveRequest(OtherSlot, curB.SaveId, curB.Rev,
            "seed-settled-2", "manual", "seed-settled-2", 1, "", parentB.ToString(Formatting.None)),
            () => true, curB.Digest).Status);

        var resSettled = await Maintain("recovery_abandon_bookrun", OtherSlot, new JObject { ["runSlot"] = settledMissingRun });
        Assert.True((bool)resSettled["success"], resSettled.ToString(Formatting.None));
        Assert.Equal("settled_cursor_retired", (string)resSettled["disposition"]);
        Assert.False((bool)resSettled["refunded"]);

        var afterSettled = _store.Read(OtherSlot).BusinessData();
        Assert.Equal(9999, (long)afterSettled["0"][2]);
        Assert.Null(afterSettled["ext"]["wastelandRecruit"]["lastRun"]);
        var history = (JArray)afterSettled["ext"]["wastelandRecruit"]["history"];
        var onlyRow = (JObject)Assert.Single(history);
        Assert.Equal("victory", (string)onlyRow["outcome"]);
        Assert.Equal(settledMissingRun, (string)onlyRow["runId"]);
        Assert.Single((JArray)afterSettled["ext"]["wastelandRecruit"]["graduates"]);

        Assert.True(_archive.CloseJsonStore(10000));
        Open();
        Assert.Equal(9999, (long)_archive.AdmitJsonSlot(OtherSlot, 0).BusinessData()["0"][2]);
    }

    // H08: Exact unpublished-entry refund never writes a child tombstone and survives mid-commit crash
    [Fact]
    public async Task H08_ExactUnpublishedEntryRefundNeverWritesTombstoneAndSurvivesMidCommitCrash()
    {
        async Task SeedUnpublishedEntry(string targetSlot, string runSlot, int gen)
        {
            WriteJson(Path.Combine(Legacy, targetSlot + ".json"), Game(100, gold: 1000));
            var r1 = _archive.AdmitJsonSlot(targetSlot, gen);
            var cred = _archive.BindJsonSlot(targetSlot, gen);
            string opId = "entry.bookshelf.h08_" + targetSlot;
            var r2 = r1.BusinessData();
            r2["0"][2] = 650;
            r2["ext"]["wastelandRecruit"] = new JObject
            {
                ["active"] = WastelandEnrollment(targetSlot, runSlot, entryCost: 350, entryOp: opId)
            };
            r2["ext"]["rewardInbox"] = new JObject
            {
                ["v"] = 2, ["storeId"] = "s", ["commitRevision"] = 1, ["sequence"] = 0,
                ["legacy"] = new JObject { ["v"] = 1 }, ["entries"] = new JArray(),
                ["lastCommit"] = new JObject
                {
                    ["operationId"] = opId, ["fingerprint"] = "book.entry|" + runSlot,
                    ["beforeRevision"] = 0, ["afterRevision"] = 1, ["result"] = new JObject { ["success"] = true }
                }
            };
            var c = await SendArchive(new JObject
            {
                ["op"] = "commit", ["slot"] = targetSlot, ["saveId"] = cred["saveId"], ["baseRev"] = 1,
                ["commitId"] = "c-" + targetSlot, ["kind"] = "transition", ["operationId"] = opId, ["attempt"] = 1,
                ["patch"] = "", ["data"] = r2.ToString(Formatting.None), ["grant"] = cred["grant"]
            }, gen);
            Assert.Equal("confirmed", (string)c["status"]);
            _archive.RevokeJsonGeneration(gen);
        }

        // Part 1: Crash mid-commit during AbandonBrokenBookRun -> NO tombstone written -> cold AdmitJsonSlot still refunds!
        await SeedUnpublishedEntry(Slot, RunWasteland, 1);
        _store.ReplaceForTests = (_, _) => throw new IOException("simulated_refund_crash");
        var crashed = await Maintain("recovery_abandon_bookrun", Slot, new JObject { ["runSlot"] = RunWasteland });
        _store.ReplaceForTests = null;
        Assert.False((bool)crashed["success"]);
        Assert.False(File.Exists(Path.Combine(Saves, RunWasteland + ".tombstone")));

        Assert.True(_archive.CloseJsonStore(10000));
        Open();
        var coldRefunded = _archive.AdmitJsonSlot(Slot, 0);
        Assert.Equal(1000, (long)coldRefunded.BusinessData()["0"][2]);
        Assert.Null(coldRefunded.BusinessData()["ext"]["wastelandRecruit"]["active"]);

        // Part 2: Happy path via AbandonBrokenBookRun -> disposition="entry_refund", refunded=true, NO tombstone written!
        await SeedUnpublishedEntry(OtherSlot, RunCf6, 2);
        var ok = await Maintain("recovery_abandon_bookrun", OtherSlot, new JObject { ["runSlot"] = RunCf6 });
        Assert.True((bool)ok["success"], ok.ToString(Formatting.None));
        Assert.True((bool)ok["refunded"]);
        Assert.Equal("entry_refund", (string)ok["disposition"]);
        Assert.False(File.Exists(Path.Combine(Saves, RunCf6 + ".tombstone")));
        Assert.Equal(1000, (long)_store.Read(OtherSlot).BusinessData()["0"][2]);
    }

    // H10: Strict signed tombstone verification for settled receipts
    [Theory]
    [InlineData("unsigned_store", false)]
    [InlineData("tampered_checksum", false)]
    [InlineData("foreign_origin", false)]
    [InlineData("wrong_book", false)]
    [InlineData("wrong_route", false)]
    [InlineData("wrong_outcome_quarantined", false)]
    [InlineData("valid_retired", true)]
    [InlineData("valid_unsigned_legacy", true)]
    public async Task H10_SettledTombstoneMustBeSignedAndMatchOriginBookRouteOutcome(string variant, bool shouldPass)
    {
        var receipt = new JObject
        {
            ["runId"] = RunCf6,
            ["bookId"] = "cf6-sting",
            ["routeId"] = "type61",
            ["outcome"] = "victory",
            ["elapsedMs"] = 45000,
            ["completedAt"] = 1700000003000L,
            ["sp"] = 10,
            ["reason"] = "stage_clear",
            ["debug"] = false
        };
        var parent = Game(600, gold: 5500);
        parent["ext"]["bookshelf"] = new JObject
        {
            ["lastRun"] = RunCf6,
            ["routes"] = new JObject
            {
                ["cf6-sting.type61"] = new JObject { ["history"] = new JArray(receipt) }
            }
        };
        var req = new JsonSaveRequest(Slot, JsonSaveStore.NewSaveId(), 0, "seed-h10", "create",
            "seed-h10", 1, "", parent.ToString(Formatting.None));
        Assert.Equal("confirmed", _store.Create(req, () => true).Status);

        string storeTomb = Path.Combine(Saves, RunCf6 + ".tombstone");
        string legacyTomb = Path.Combine(Legacy, RunCf6 + ".tombstone");
        switch (variant)
        {
            case "unsigned_store":
                File.WriteAllText(storeTomb, "retired", new UTF8Encoding(false));
                break;
            case "tampered_checksum":
                File.WriteAllText(storeTomb, BuildSignedRetiredTombstone(RunCf6, Slot, "cf6-sting", "type61", "victory", tamperChecksum: true), new UTF8Encoding(false));
                break;
            case "foreign_origin":
                File.WriteAllText(storeTomb, BuildSignedRetiredTombstone(RunCf6, OtherSlot, "cf6-sting", "type61", "victory"), new UTF8Encoding(false));
                break;
            case "wrong_book":
                File.WriteAllText(storeTomb, BuildSignedRetiredTombstone(RunCf6, Slot, "repair-campus", "", "victory"), new UTF8Encoding(false));
                break;
            case "wrong_route":
                File.WriteAllText(storeTomb, BuildSignedRetiredTombstone(RunCf6, Slot, "cf6-sting", "historical", "victory"), new UTF8Encoding(false));
                break;
            case "wrong_outcome_quarantined":
                File.WriteAllText(storeTomb, BuildSignedQuarantinedTombstone(RunCf6, Slot, "cf6-sting", "type61"), new UTF8Encoding(false));
                break;
            case "valid_retired":
                File.WriteAllText(storeTomb, BuildSignedRetiredTombstone(RunCf6, Slot, "cf6-sting", "type61", "victory"), new UTF8Encoding(false));
                break;
            case "valid_unsigned_legacy":
                Directory.CreateDirectory(Legacy);
                File.WriteAllText(legacyTomb, "retired", new UTF8Encoding(false));
                break;
        }

        Assert.Equal(shouldPass, _archive.LegacyImporter.IsSettlementVerified(_store, Slot, receipt));
        var inspect = await Maintain("inspect_slot", Slot);
        var export = await Maintain("export", Slot);
        if (shouldPass)
        {
            Assert.Equal("ready", (string)inspect["status"]);
            Assert.True((bool)export["success"]);
            Assert.NotNull(_archive.AdmitJsonSlot(Slot, 0));
        }
        else
        {
            Assert.Equal("blocked", (string)inspect["status"]);
            Assert.False((bool)export["success"]);
            Assert.NotNull(Record.Exception(() => _archive.AdmitJsonSlot(Slot, 0)));
        }

        // Also verify no-LegacyImporter fallback in ArchiveTask.Maintenance for slots-v1 tombstones.
        if (variant is "unsigned_store" or "valid_retired")
        {
            var savedImporter = _archive.LegacyImporter;
            _archive.LegacyImporter = null;
            try
            {
                var noImpInspect = await Maintain("inspect_slot", Slot);
                Assert.Equal(shouldPass ? "ready" : "blocked", (string)noImpInspect["status"]);
            }
            finally { _archive.LegacyImporter = savedImporter; }
        }
    }

    // M03: Single corrupt rolling history file must not hide valid independent pinned milestones
    [Fact]
    public async Task M03_CorruptRollingHistoryFileDoesNotHideValidPinnedMilestone()
    {
        WriteJson(OldJson, Game(100, gold: 2000, level: 10));
        var rev1 = _archive.AdmitJsonSlot(Slot, 1);
        var cred = _archive.BindJsonSlot(Slot, 1);

        // Pin pre-bookrun milestone on rev 1 via book entry, then refund cleanly on rev 2 -> 3, then rev 4.
        string opId = "entry.bookshelf.m03";
        var rev2Data = rev1.BusinessData();
        rev2Data["0"][2] = 1700;
        rev2Data["ext"]["wastelandRecruit"] = new JObject
        {
            ["active"] = WastelandEnrollment(Slot, RunWasteland, entryCost: 300, entryOp: opId)
        };
        rev2Data["ext"]["rewardInbox"] = new JObject
        {
            ["v"] = 2, ["storeId"] = "s", ["commitRevision"] = 1, ["sequence"] = 0,
            ["legacy"] = new JObject { ["v"] = 1 }, ["entries"] = new JArray(),
            ["lastCommit"] = new JObject
            {
                ["operationId"] = opId, ["fingerprint"] = "book.entry|" + RunWasteland,
                ["beforeRevision"] = 0, ["afterRevision"] = 1, ["result"] = new JObject { ["success"] = true }
            }
        };
        var c2 = await SendArchive(new JObject
        {
            ["op"] = "commit", ["slot"] = Slot, ["saveId"] = cred["saveId"], ["baseRev"] = 1,
            ["commitId"] = "c2", ["kind"] = "transition", ["operationId"] = opId, ["attempt"] = 1,
            ["patch"] = "", ["data"] = rev2Data.ToString(Formatting.None), ["grant"] = cred["grant"]
        }, 1);
        Assert.Equal("confirmed", (string)c2["status"]);

        var refundData = (JObject)rev2Data.DeepClone();
        refundData["0"][2] = 2000;
        ((JObject)refundData["ext"]["wastelandRecruit"]).Remove("active");
        refundData["ext"]["rewardInbox"]["commitRevision"] = 2;
        refundData["ext"]["rewardInbox"]["lastCommit"] = new JObject
        {
            ["operationId"] = "refund." + opId, ["fingerprint"] = "book.refund|" + RunWasteland,
            ["beforeRevision"] = 1, ["afterRevision"] = 2, ["result"] = new JObject { ["success"] = true, ["refunded"] = 300 }
        };
        var c3 = await SendArchive(new JObject
        {
            ["op"] = "commit", ["slot"] = Slot, ["saveId"] = cred["saveId"], ["baseRev"] = 2,
            ["commitId"] = "c3", ["kind"] = "reward", ["operationId"] = "refund." + opId, ["attempt"] = 1,
            ["patch"] = "", ["data"] = refundData.ToString(Formatting.None), ["grant"] = c2["grant"]
        }, 1);
        Assert.Equal("confirmed", (string)c3["status"]);

        var c4 = await SendArchive(new JObject
        {
            ["op"] = "commit", ["slot"] = Slot, ["saveId"] = cred["saveId"], ["baseRev"] = 3,
            ["commitId"] = "c4", ["kind"] = "manual", ["operationId"] = "op4", ["attempt"] = 1,
            ["patch"] = "", ["data"] = Game(400, gold: 2500, level: 15).ToString(Formatting.None), ["grant"] = c3["grant"]
        }, 1);
        Assert.Equal("confirmed", (string)c4["status"]);
        _archive.RevokeJsonGeneration(1);

        // Corrupt rolling history rev 3 so ListJsonHistory() throws invalid_json!
        File.WriteAllText(Path.Combine(Saves, ".history", Slot, rev1.SaveId + ".3.json"), "{corrupt-rolling", new UTF8Encoding(false));

        var offer = _archive.OfferJsonHistory(Slot);
        var versions = (JArray)offer["versions"];
        int mIdx = -1;
        for (int i = 0; i < versions.Count; i++)
            if ((string)versions[i]["kind"] == "milestone_pre_bookrun") { mIdx = i; break; }
        Assert.True(mIdx >= 0, "Expected pinned milestone despite corrupt rolling rev 3");

        var restored = _archive.AcceptJsonHistory(Slot, (string)offer["ticket"], mIdx);
        Assert.Equal(2000, (long)restored.BusinessData()["0"][2]);
        Assert.Equal(10, (long)restored.BusinessData()["0"][3]);
    }

    // M04: inspect_slot and IsSettlementVerified must be strictly read-only (no .prepared promotion or first-*.pending withdrawal)
    [Fact]
    public async Task M04_InspectSlotAndIsSettlementVerifiedNeverMutatePreparedOrPendingFiles()
    {
        WriteJson(OldJson, Game(100, gold: 1000));
        var rev1 = _archive.AdmitJsonSlot(Slot, 1);
        var cred = _archive.BindJsonSlot(Slot, 1);

        // Commit rev 2 entering unpublished RunWasteland so inspect_slot invokes RequireUnusedRun(readOnly: true).
        string opId = "entry.bookshelf.m04";
        var rev2Data = rev1.BusinessData();
        rev2Data["0"][2] = 900;
        rev2Data["ext"]["wastelandRecruit"] = new JObject
        {
            ["active"] = WastelandEnrollment(Slot, RunWasteland, entryCost: 100, entryOp: opId)
        };
        rev2Data["ext"]["rewardInbox"] = new JObject
        {
            ["v"] = 2, ["storeId"] = "s", ["commitRevision"] = 1, ["sequence"] = 0,
            ["legacy"] = new JObject { ["v"] = 1 }, ["entries"] = new JArray(),
            ["lastCommit"] = new JObject
            {
                ["operationId"] = opId, ["fingerprint"] = "book.entry|" + RunWasteland,
                ["beforeRevision"] = 0, ["afterRevision"] = 1, ["result"] = new JObject { ["success"] = true }
            }
        };
        var c2 = await SendArchive(new JObject
        {
            ["op"] = "commit", ["slot"] = Slot, ["saveId"] = cred["saveId"], ["baseRev"] = 1,
            ["commitId"] = "c-m04", ["kind"] = "transition", ["operationId"] = opId, ["attempt"] = 1,
            ["patch"] = "", ["data"] = rev2Data.ToString(Formatting.None), ["grant"] = cred["grant"]
        }, 1);
        Assert.Equal("confirmed", (string)c2["status"]);
        _archive.RevokeJsonGeneration(1);

        // 1. Move parent's rolling backup rev 1 -> .json.prepared.
        string histJson = Path.Combine(Saves, ".history", Slot, rev1.SaveId + ".1.json");
        string histPrepared = histJson + ".prepared";
        File.Move(histJson, histPrepared);

        // 2. Create an unconsumed first-*.pending reservation for RunWasteland via MoveForTests interruption
        // holding an open handle on the pending file so Publish() catch cleanup cannot withdraw it.
        var childData = Game(10);
        childData["ext"]["bookRun"] = rev2Data["ext"]["wastelandRecruit"]["active"].DeepClone();
        string pendingPath = null;
        FileStream heldPending = null;
        try
        {
            _store.MoveForTests = (src, _) =>
            {
                pendingPath = src;
                heldPending = File.Open(src, FileMode.Open, FileAccess.ReadWrite, FileShare.None);
                throw new IOException("stop_before_publish");
            };
            Assert.Equal("unknown", _store.Create(new JsonSaveRequest(RunWasteland, JsonSaveStore.NewSaveId(),
                0, "child-m04", "create", "enter-m04", 1, "", childData.ToString(Formatting.None)), () => true).Status);
        }
        finally
        {
            _store.MoveForTests = null;
            heldPending?.Dispose();
        }
        Assert.True(File.Exists(pendingPath));

        // Reopen cleanly so in-memory pending map is empty, leaving .prepared & first-*.pending on disk.
        Assert.True(_archive.CloseJsonStore(10000));
        Open();

        // Also seed a settled child (RunCf6) with its own .prepared history file for IsSettlementVerified.
        var settledChild = Game(20);
        settledChild["ext"]["bookRun"] = Cf6Enrollment(Slot, RunCf6, "type61");
        settledChild["ext"]["bookRun"]["outcome"] = "victory";
        var sc1Req = new JsonSaveRequest(RunCf6, JsonSaveStore.NewSaveId(), 0, "sc1", "create", "sc1", 1, "", settledChild.ToString(Formatting.None));
        Assert.Equal("confirmed", _store.Create(sc1Req, () => true).Status);
        var sc1 = _store.Read(RunCf6);
        var sc2Req = new JsonSaveRequest(RunCf6, sc1.SaveId, sc1.Rev, "sc2", "manual", "sc2", 1, "", settledChild.ToString(Formatting.None));
        Assert.Equal("confirmed", _store.Commit(sc2Req, () => true, sc1.Digest).Status);
        string childHistJson = Path.Combine(Saves, ".history", RunCf6, sc1.SaveId + ".1.json");
        string childHistPrepared = childHistJson + ".prepared";
        File.Move(childHistJson, childHistPrepared);

        // Run BOTH read-only probes: inspect_slot AND IsSettlementVerified.
        var inspect = await Maintain("inspect_slot", Slot);
        Assert.True((bool)inspect["success"]);
        var settledReceipt = new JObject
        {
            ["runId"] = RunCf6, ["bookId"] = "cf6-sting", ["routeId"] = "type61", ["outcome"] = "victory"
        };
        Assert.True(_archive.LegacyImporter.IsSettlementVerified(_store, Slot, settledReceipt));

        // Zero disk mutations: .prepared files NOT promoted, first-*.pending NOT withdrawn!
        Assert.True(File.Exists(histPrepared));
        Assert.False(File.Exists(histJson));
        Assert.True(File.Exists(pendingPath));
        Assert.True(File.Exists(childHistPrepared));
        Assert.False(File.Exists(childHistJson));
    }

    // ──────────────── 9. Stage 5R-d C# Hardening Tests (N01, H06, H01, M03, M07) ────────────────

    // N01: Child-specific legacy_settings_pending and unresolved pending publication MUST NOT advertise or execute abandonment
    [Fact]
    public async Task N01_ChildSettingsPendingAndPendingPublicationRefuseAbandonment()
    {
        // Part A: Healthy legacy parent + valid same-owner legacy child whose SettingsWriteJournal record is Prepared (legacy_settings_pending).
        var active = WastelandEnrollment(Slot, RunWasteland);
        var parent = Game(400, gold: 3000);
        parent["ext"]["wastelandRecruit"] = new JObject { ["active"] = active };
        WriteJson(OldJson, parent);

        var child = Game(30);
        child["ext"]["bookRun"] = active.DeepClone();
        string childLegacyPath = Path.Combine(Legacy, RunWasteland + ".json");
        WriteJson(childLegacyPath, child);
        byte[] childLegacyBefore = File.ReadAllBytes(childLegacyPath);

        // Create a valid FP LegacySettingsJournal with a Prepared (pending) record for RunWasteland ONLY.
        var key = new SettingsSaveContext(_root, Swf, RunWasteland);
        Directory.CreateDirectory(Journal);
        File.WriteAllText(Path.Combine(Journal, "writer.lock"), "", new UTF8Encoding(false));
        WriteJson(Path.Combine(Journal, "contexts.json"), new JObject
        {
            ["schema"] = 1,
            ["contexts"] = new JArray(key.ContextId)
        });
        string settingsDigest = new string('a', 64);
        string mutDigest = SettingsCanonical.MutationDigest(key.ContextId, "owner-1", "epoch-1",
            "op-1", "base-1", 1, settingsDigest);
        WriteJson(Path.Combine(Journal, SettingsCanonical.Digest(key.ContextId) + ".json"), new JObject
        {
            ["schema"] = 1,
            ["recordId"] = "rec-1",
            ["contextId"] = key.ContextId,
            ["saveOwnerId"] = "owner-1",
            ["originNamespaceDigest"] = key.OriginNamespaceDigest,
            ["slot"] = RunWasteland,
            ["sourceAuthorityEpoch"] = "epoch-1",
            ["operationToken"] = "op-1",
            ["baseStateToken"] = "base-1",
            ["baseRevision"] = 1,
            ["targetStateToken"] = "target-1",
            ["targetRevision"] = 2,
            ["settingsDigest"] = settingsDigest,
            ["originMutationRequestDigest"] = mutDigest,
            ["digestSchema"] = 1,
            ["rootOperationState"] = "Prepared",
            ["currentAttempt"] = new JObject
            {
                ["saveAttemptId"] = "att-1",
                ["command"] = "apply",
                ["dispatchAuthorityEpoch"] = "epoch-1",
                ["expectedStateToken"] = "base-1",
                ["expectedRevision"] = 1,
                ["dispatchPhase"] = "Prepared",
                ["attemptOutcome"] = "none"
            },
            ["sequence"] = 1,
            ["createdUtc"] = "2027-01-01T00:00:00Z",
            ["lastObservation"] = JValue.CreateNull(),
            ["confirmation"] = "none"
        });

        // inspect_slot MUST NOT advertise abandon_bookrun for legacy_settings_pending.
        var inspectA = await Maintain("inspect_slot", Slot);
        Assert.True((bool)inspectA["success"]);
        Assert.Equal("blocked", (string)inspectA["status"]);
        Assert.Equal("legacy_settings_pending", (string)inspectA["errorCode"]);
        Assert.NotEqual(true, (bool?)inspectA["canAbandonBook"]);
        Assert.DoesNotContain("abandon_bookrun", ((JArray)inspectA["actions"]).Select(t => (string)t));

        // Executing recovery_abandon_bookrun MUST fail closed without tombstoning or mutating child/parent.
        var abandonA = await Maintain("recovery_abandon_bookrun", Slot, new JObject { ["runSlot"] = RunWasteland });
        Assert.False((bool)abandonA["success"]);
        Assert.Equal("legacy_settings_pending", (string)abandonA["detailCode"]);
        Assert.False(File.Exists(Path.Combine(Saves, RunWasteland + ".tombstone")));
        Assert.Equal(childLegacyBefore, File.ReadAllBytes(childLegacyPath));

        // Part B: Migrated parent + healthy migrated child with an active unresolved pending publication on child.
        var cf6Active = Cf6Enrollment(OtherSlot, RunCf6, "type61");
        var parentB = Game(500, gold: 4500);
        parentB["ext"]["bookshelf"] = new JObject { ["active"] = cf6Active };
        Assert.Equal("confirmed", _store.Create(new JsonSaveRequest(OtherSlot, JsonSaveStore.NewSaveId(), 0,
            "n01-p", "create", "n01-p", 1, "", parentB.ToString(Formatting.None)), () => true).Status);
        var cf6Child = Game(25);
        cf6Child["ext"]["bookRun"] = cf6Active.DeepClone();
        Assert.Equal("confirmed", _store.Create(new JsonSaveRequest(RunCf6, JsonSaveStore.NewSaveId(), 0,
            "n01-c1", "create", "n01-c1", 1, "", cf6Child.ToString(Formatting.None)), () => true).Status);
        var childSnap = _store.Read(RunCf6);
        string childStorePath = Path.Combine(Saves, RunCf6 + ".json");
        byte[] childStoreBefore = File.ReadAllBytes(childStorePath);

        FileStream heldChild = null;
        try
        {
            _store.ReplaceForTests = (_, dest) =>
            {
                heldChild = File.Open(dest, FileMode.Open, FileAccess.ReadWrite, FileShare.None);
                throw new IOException("simulated_child_pending");
            };
            Assert.Equal("unknown", _store.Commit(new JsonSaveRequest(RunCf6, childSnap.SaveId, childSnap.Rev,
                "n01-c2", "manual", "n01-c2", 1, "", cf6Child.ToString(Formatting.None)), () => true, childSnap.Digest).Status);
        }
        finally
        {
            _store.ReplaceForTests = null;
            heldChild?.Dispose();
        }
        Assert.True(_store.HasPendingPublication(RunCf6));

        var inspectB = await Maintain("inspect_slot", OtherSlot);
        Assert.True((bool)inspectB["success"]);
        Assert.Equal("blocked", (string)inspectB["status"]);
        Assert.Equal("json_recovery_required", (string)inspectB["errorCode"]);
        Assert.NotEqual(true, (bool?)inspectB["canAbandonBook"]);
        Assert.DoesNotContain("abandon_bookrun", ((JArray)inspectB["actions"]).Select(t => (string)t));

        var abandonB = await Maintain("recovery_abandon_bookrun", OtherSlot, new JObject { ["runSlot"] = RunCf6 });
        Assert.False((bool)abandonB["success"]);
        Assert.Equal("json_recovery_required", (string)abandonB["detailCode"]);
        Assert.False(File.Exists(Path.Combine(Saves, RunCf6 + ".tombstone")));
        Assert.Equal(childStoreBefore, File.ReadAllBytes(childStorePath));
    }

    // H06 Part 2: Valid decodable Primary whose Read() failed only due to corrupt rolling history must enforce full guards
    [Fact]
    public void H06_DecodablePrimaryWithCorruptRollingHistoryEnforcesFullConservationGuards()
    {
        // Case A: Same-SaveId settled book history divergence on decodable Primary with corrupt rolling history.
        var r1Req = new JsonSaveRequest(Slot, JsonSaveStore.NewSaveId(), 0, "d1", "create",
            "d1", 1, "", Game(100, gold: 1000).ToString(Formatting.None));
        Assert.Equal("confirmed", _store.Create(r1Req, () => true).Status);
        var snap1 = _store.Read(Slot);
        Assert.True(_store.PinMilestone(snap1, "pre-bookrun", "wasteland-recruit"));

        var settledData = snap1.BusinessData();
        settledData["0"][2] = 2000;
        settledData["ext"]["wastelandRecruit"] = new JObject
        {
            ["history"] = new JArray(new JObject
            {
                ["runId"] = "bookrun_666666666666666666666666",
                ["bookId"] = "wasteland-recruit",
                ["outcome"] = "victory",
                ["elapsedMs"] = 1000,
                ["completedAt"] = 1700000006000L,
                ["sp"] = 0,
                ["reason"] = "recruit_graduated",
                ["debug"] = false
            })
        };
        Assert.Equal("confirmed", _store.Commit(new JsonSaveRequest(Slot, snap1.SaveId, snap1.Rev,
            "d2", "manual", "d2", 1, "", settledData.ToString(Formatting.None)), () => true, snap1.Digest).Status);
        var snap2 = _store.Read(Slot);
        var rev3Data = snap2.BusinessData();
        rev3Data["0"][2] = 2500;
        Assert.Equal("confirmed", _store.Commit(new JsonSaveRequest(Slot, snap2.SaveId, snap2.Rev,
            "d3", "manual", "d3", 1, "", rev3Data.ToString(Formatting.None)), () => true, snap2.Digest).Status);

        var m1Backup = _store.ListRecoverableBackups(Slot).Single(b => b.Snapshot.Digest == snap1.Digest);
        byte[] primaryBefore = File.ReadAllBytes(Primary);

        // Corrupt rolling rev 2 so Read(Slot, reconcileHistory: true) throws invalid_json,
        // forcing RestoreFromRecoverableBackup into its decoupled path even though Primary itself is valid!
        File.WriteAllText(Path.Combine(Saves, ".history", Slot, snap1.SaveId + ".2.json"), "{corrupt-rev2", new UTF8Encoding(false));

        Assert.Equal("book_history_changed",
            Assert.Throws<InvalidDataException>(() => _store.RestoreFromRecoverableBackup(Slot, m1Backup, () => true)).Message);
        Assert.Equal(primaryBefore, File.ReadAllBytes(Primary));
        Assert.False(Directory.Exists(Path.Combine(Saves, ".quarantine", Slot)));

        // Case B: Uncertified cross-SaveId milestone on decodable Primary with corrupt rolling history.
        var o1Req = new JsonSaveRequest(OtherSlot, JsonSaveStore.NewSaveId(), 0, "o1", "create",
            "o1", 1, "", Game(100, gold: 1000).ToString(Formatting.None));
        Assert.Equal("confirmed", _store.Create(o1Req, () => true).Status);
        var o1 = _store.Read(OtherSlot);
        Assert.True(_store.PinMilestone(o1, "pre-bookrun", "wasteland-recruit"));
        Assert.Equal("confirmed", _store.Commit(new JsonSaveRequest(OtherSlot, o1.SaveId, o1.Rev,
            "o2", "manual", "o2", 1, "", Game(200, gold: 1500).ToString(Formatting.None)), () => true, o1.Digest).Status);
        var o2 = _store.Read(OtherSlot);
        Assert.Equal("confirmed", _store.Create(new JsonSaveRequest(OtherSlot, JsonSaveStore.NewSaveId(), 0,
            "o3", "restore", "o3", 1, "", Game(300, gold: 3000).ToString(Formatting.None)), () => true, replacing: o2).Status);
        var o3 = _store.Read(OtherSlot);
        Assert.Equal("confirmed", _store.Commit(new JsonSaveRequest(OtherSlot, o3.SaveId, o3.Rev,
            "o4", "manual", "o4", 1, "", Game(350, gold: 3500).ToString(Formatting.None)), () => true, o3.Digest).Status);

        var o1Backup = _store.ListRecoverableBackups(OtherSlot).Single(b => b.Snapshot.Digest == o1.Digest);
        string otherPrimary = Path.Combine(Saves, OtherSlot + ".json");
        byte[] otherPrimaryBefore = File.ReadAllBytes(otherPrimary);

        // Corrupt o3 rolling rev 1 so Read(OtherSlot, reconcileHistory: true) enters decoupled path.
        File.WriteAllText(Path.Combine(Saves, ".history", OtherSlot, o3.SaveId + ".1.json"), "{corrupt-o3", new UTF8Encoding(false));

        Assert.Equal("backup_unavailable",
            Assert.Throws<InvalidDataException>(() => _store.RestoreFromRecoverableBackup(OtherSlot, o1Backup, () => true)).Message);
        Assert.Equal(otherPrimaryBefore, File.ReadAllBytes(otherPrimary));
    }

    // H01 PARTIAL: Locked/inaccessible foreign child file must propagate IOException instead of being treated as unowned
    [Fact]
    public void H01_LockedForeignChildFileRefusesAbandonmentInsteadOfTreatingAsUnowned()
    {
        // 1. Legacy foreign child locked exclusively -> FindForeignChildOrigin throws IOException (never returns null).
        var foreignChild = Game(40);
        foreignChild["ext"]["bookRun"] = Cf6Enrollment(OtherSlot, RunCf6, "type61");
        string legacyChildPath = Path.Combine(Legacy, RunCf6 + ".json");
        WriteJson(legacyChildPath, foreignChild);

        using (var lockLegacy = File.Open(legacyChildPath, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
        {
            Assert.Throws<IOException>(() => _archive.LegacyImporter.FindForeignChildOrigin(Slot, RunCf6));
        }

        // 2. Store foreign child locked exclusively -> FindStoreForeignChildOrigin & QuarantineAndTombstoneBookRun throw IOException
        // and NEVER write a tombstone or mutate the locked child!
        var storeForeign = Game(50);
        storeForeign["ext"]["bookRun"] = WastelandEnrollment(OtherSlot, RunWasteland);
        Assert.Equal("confirmed", _store.Create(new JsonSaveRequest(RunWasteland, JsonSaveStore.NewSaveId(), 0,
            "h01-lock", "create", "h01-lock", 1, "", storeForeign.ToString(Formatting.None)), () => true).Status);
        string storeChildPath = Path.Combine(Saves, RunWasteland + ".json");

        using (var lockStore = File.Open(storeChildPath, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
        {
            Assert.Throws<IOException>(() => _store.FindStoreForeignChildOrigin(Slot, RunWasteland));
            Assert.Throws<IOException>(() => _store.QuarantineAndTombstoneBookRun(
                Slot, RunWasteland, "wasteland-recruit", "", "recovery_abandoned",
                null, null, () => true, out _, _archive.LegacyImporter.FindForeignChildOrigin));
        }
        Assert.False(File.Exists(Path.Combine(Saves, RunWasteland + ".tombstone")));
        Assert.True(File.Exists(storeChildPath));
    }

    // M03: Rolling history file with malformed _store request metadata (invalid_request) must not hide pinned milestones
    [Fact]
    public void M03_InvalidRequestRollingHistoryFileDoesNotHidePinnedMilestone()
    {
        WriteJson(OldJson, Game(100, gold: 2000, level: 10));
        var rev1 = _archive.AdmitJsonSlot(Slot, 0);
        Assert.True(_store.PinMilestone(rev1, "session-start"));
        var rev2 = _archive.ApplyJsonEdit(Slot, rev1.Digest, Game(200, gold: 2200, level: 11).ToString(Formatting.None));
        _archive.ApplyJsonEdit(Slot, rev2.Digest, Game(300, gold: 2400, level: 12).ToString(Formatting.None));

        // Corrupt rolling rev 2 with a valid JSON/_store header whose attempt=0 triggers ValidateIdentity -> invalid_request!
        string rev2HistPath = Path.Combine(Saves, ".history", Slot, rev1.SaveId + ".2.json");
        var badHistObj = JObject.Parse(File.ReadAllText(rev2HistPath));
        badHistObj["_store"]["attempt"] = 0;
        File.WriteAllText(rev2HistPath, badHistObj.ToString(Formatting.None), new UTF8Encoding(false));

        // Confirm ReadHistory actually throws invalid_request on that file, yet OfferJsonHistory still surfaces rev 1 milestone!
        Assert.Equal("invalid_request", Assert.Throws<InvalidDataException>(() => _store.ListHistory(_store.Read(Slot))).Message);

        var offer = _archive.OfferJsonHistory(Slot);
        var versions = (JArray)offer["versions"];
        int mIdx = -1;
        for (int i = 0; i < versions.Count; i++)
            if ((string)versions[i]["kind"] == "milestone_session_start") { mIdx = i; break; }
        Assert.True(mIdx >= 0, "Expected pinned milestone despite invalid_request rolling rev 2");

        var restored = _archive.AcceptJsonHistory(Slot, (string)offer["ticket"], mIdx);
        Assert.Equal(2000, (long)restored.BusinessData()["0"][2]);
        Assert.Equal(10, (long)restored.BusinessData()["0"][3]);
    }

    // M07: Quarantine manifest.json records accurate disposition while signed quarantine tombstone stays valid
    [Fact]
    public async Task M07_QuarantineManifestRecordsAccurateDisposition()
    {
        const string missingSettledRun = "bookrun_777777777777777777777777";
        var victoryReceipt = new JObject
        {
            ["runId"] = missingSettledRun,
            ["bookId"] = "wasteland-recruit",
            ["outcome"] = "victory",
            ["elapsedMs"] = 50000,
            ["completedAt"] = 1700000007000L,
            ["sp"] = 0,
            ["reason"] = "recruit_graduated",
            ["debug"] = false
        };
        var parent = Game(700, gold: 7700);
        parent["ext"]["wastelandRecruit"] = new JObject
        {
            ["history"] = new JArray(victoryReceipt),
            ["lastRun"] = missingSettledRun
        };
        Assert.Equal("confirmed", _store.Create(new JsonSaveRequest(Slot, JsonSaveStore.NewSaveId(), 0,
            "m07-1", "create", "m07-1", 1, "", parent.ToString(Formatting.None)), () => true).Status);

        var res = await Maintain("recovery_abandon_bookrun", Slot, new JObject { ["runSlot"] = missingSettledRun });
        Assert.True((bool)res["success"], res.ToString(Formatting.None));
        Assert.Equal("settled_cursor_retired", (string)res["disposition"]);

        string qFolder = Path.Combine(Saves, ((string)res["quarantinePath"]).Replace('/', Path.DirectorySeparatorChar));
        var manifest = JObject.Parse(File.ReadAllText(Path.Combine(qFolder, "manifest.json")));
        Assert.Equal("retired_settled_cursor", (string)manifest["kind"]);
        Assert.Equal("settled_cursor_retired", (string)manifest["disposition"]);
        Assert.Equal("settled_cursor_retired", (string)manifest["outcome"]);

        // Signed quarantine tombstone remains cryptographically valid with outcome="abandoned".
        string tombPath = Path.Combine(Saves, missingSettledRun + ".tombstone");
        Assert.True(JsonSaveStore.TryParseSignedTombstone(tombPath, out var tomb, out bool hasMarker));
        Assert.True(hasMarker);
        Assert.Equal("quarantinedBookRun", tomb.Kind);
        Assert.Equal("abandoned", tomb.Outcome);
    }
}
