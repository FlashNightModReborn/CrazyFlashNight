using System;
using System.Buffers.Binary;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using CF7Launcher.Guardian.Handlers;
using CF7Launcher.Save;
using CF7Launcher.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Save;

public sealed class LegacySaveImporterTests : IDisposable
{
    private const string Slot = "crazyflasher7_saves2";
    private const string Swf = @"C:\test-fixture\resources\fixture.swf";
    private readonly string root = Directory.CreateTempSubdirectory("cf7-import-").FullName;
    private string Legacy => SaveResolutionContext.LegacyPath(root);
    private string Saves => SaveResolutionContext.SavesPath(root);
    private string OldJson => Path.Combine(Legacy, Slot + ".json");
    private string OldChild => Path.Combine(Legacy, Run + ".json");
    private string Profile => Path.Combine(root, "tmp", "swf2es-dev", "profile");
    private string Primary => Path.Combine(Saves, Slot + ".json");
    private string Peer => Path.Combine(Profile, "saves", Slot + ".json");
    private string Handoff => Path.Combine(Legacy, ".runtime-handoff", Slot);
    private string Journal => Path.Combine(root, "isolated-fp-journal");
    private JsonSaveStore store;
    private ArchiveTask archive;

    // Most tests isolate migration with JSON graphs. Binary cases use the release candidate below.
    private sealed class Parser : ISolParser
    {
        public SolParseResult Parse(string path) => new()
            { ReturnCode = SolParseResult.RC_OK, Data = JObject.Parse(File.ReadAllText(path)) };
    }

    public LegacySaveImporterTests() => Open();
    private void Open() => Open(new Parser());
    private void Open(ISolParser parser)
    {
        var fp = new SolFileLocator(Path.Combine(root, "fp"));
        var es = new SolFileLocator(Path.Combine(Profile, "SharedObjects"));
        store = new JsonSaveStore(Saves);
        archive = new ArchiveTask(store);
        var context = new SaveResolutionContext(fp, archive, Swf, root);
        archive.LegacyImporter = new LegacySaveImporter(context, fp, parser, es, Journal);
    }

    public void Dispose()
    {
        Assert.True(archive.CloseJsonStore(10000));
        Directory.Delete(root, true);
    }

    private static JObject Game(int xp = 123)
    {
        var data = SaveMigratorTests.BuildValidMydata();
        data["0"][4] = xp;
        data["ext"] = new JObject { ["future"] = 37 };
        return data;
    }

    private static void Write(string file, JObject data)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(file));
        File.WriteAllText(file, data.ToString(Formatting.None));
    }

    private string SolPath(bool es = false, string hash = "hash")
    {
        var folder = es ? Path.Combine(Profile, "SharedObjects") : Path.Combine(root, "fp");
        return Path.Combine(folder, hash, "localhost", Swf[3..], Slot + ".sol");
    }

    private string Sol(bool es = false, string hash = "hash", int xp = 123, bool deleted = false, string version = "3.0")
    {
        var path = SolPath(es, hash);
        var game = Game(xp);
        game["version"] = version;
        Write(path, new JObject { ["test"] = game, ["_deleted"] = deleted });
        return path;
    }

    private static string Hash(string path) => Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(path)));

    private static readonly object CandidateResolverGate = new();
    private static string CandidateResolvedPath;
    private static IntPtr CandidateHandle;
    private static bool CandidateResolverRegistered;

    private static string ResolveCandidateSolParserDll()
    {
        string explicitPath = Environment.GetEnvironmentVariable("CF7_TEST_SOL_PARSER_CANDIDATE");
        if (!string.IsNullOrWhiteSpace(explicitPath))
        {
            string full = Path.GetFullPath(explicitPath.Trim());
            Assert.True(File.Exists(full), "CF7_TEST_SOL_PARSER_CANDIDATE does not exist: " + full);
            return full;
        }
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir != null; dir = dir.Parent)
        {
            string project = Path.Combine(dir.FullName, "launcher", "native", "sol_parser");
            if (!File.Exists(Path.Combine(project, "Cargo.toml"))) continue;
            string dll = Path.Combine(project, "target", "x86_64-pc-windows-msvc", "release", "sol_parser.dll");
            return File.Exists(dll) ? dll : null;
        }
        return null;
    }

    private static NativeSolParser RequireCandidateParser()
    {
        string dll = ResolveCandidateSolParserDll();
        Skip.If(dll == null, "Requires built sol_parser.dll candidate; source-only CI does not build native Rust.");
        lock (CandidateResolverGate)
        {
            if (CandidateHandle == IntPtr.Zero)
            {
                CandidateHandle = NativeLibrary.Load(dll);
                CandidateResolvedPath = dll;
            }
            else
            {
                Assert.Equal(CandidateResolvedPath, dll, ignoreCase: true);
            }
            if (!CandidateResolverRegistered)
            {
                NativeLibrary.SetDllImportResolver(typeof(SolParserNative).Assembly,
                    (name, _, _) => name == "sol_parser.dll" ? CandidateHandle : IntPtr.Zero);
                CandidateResolverRegistered = true;
            }
        }
        return new NativeSolParser();
    }

    // Encode a complete AMF0 SharedObject, including both copies of the cart.
    private static byte[] BinarySol(JObject game, string property)
    {
        using var stream = new MemoryStream();
        void Int32(int n)
        {
            Span<byte> bytes = stackalloc byte[4];
            BinaryPrimitives.WriteInt32BigEndian(bytes, n);
            stream.Write(bytes);
        }
        void Text(string value)
        {
            var bytes = Encoding.UTF8.GetBytes(value);
            Span<byte> size = stackalloc byte[2];
            BinaryPrimitives.WriteUInt16BigEndian(size, checked((ushort)bytes.Length));
            stream.Write(size);
            stream.Write(bytes);
        }
        void Value(JToken value, bool cart = false)
        {
            switch (value.Type)
            {
                case JTokenType.Object:
                    stream.WriteByte(0x03);
                    foreach (var p in ((JObject)value).Properties())
                    {
                        Text(p.Name);
                        Value(p.Value, p.Name == "商城购物车");
                    }
                    stream.Write(new byte[] { 0, 0, 9 });
                    break;
                case JTokenType.Array:
                    var items = (JArray)value;
                    stream.WriteByte(cart ? (byte)0x08 : (byte)0x0a);
                    Int32(items.Count);
                    for (int i = 0; i < items.Count; i++)
                    {
                        if (cart) Text(i.ToString(System.Globalization.CultureInfo.InvariantCulture));
                        Value(items[i]);
                    }
                    if (cart)
                    {
                        Text(property);
                        Value(new JValue(-6.0));
                        stream.Write(new byte[] { 0, 0, 9 });
                    }
                    break;
                case JTokenType.Integer:
                case JTokenType.Float:
                    stream.WriteByte(0);
                    Span<byte> number = stackalloc byte[8];
                    BinaryPrimitives.WriteDoubleBigEndian(number, (double)value);
                    stream.Write(number);
                    break;
                case JTokenType.String: stream.WriteByte(2); Text((string)value); break;
                case JTokenType.Null: stream.WriteByte(5); break;
                default: throw new InvalidDataException(value.Type.ToString());
            }
        }
        stream.Write(new byte[] { 0, 0xbf, 0, 0, 0, 0, 0x54, 0x43, 0x53, 0x4f, 0, 4, 0, 0, 0, 0 });
        Text(Slot);
        Int32(0);
        Text("test");
        Value(game);
        stream.WriteByte(0);
        Text("商城购物车");
        Value(game["shop"]["商城购物车"], cart: true);
        stream.WriteByte(0);
        stream.Position = 2;
        Int32(checked((int)stream.Length - 6));
        return stream.ToArray();
    }

    [SkippableTheory]
    [InlineData("__dictUID", SolParseResult.RC_OK)]
    [InlineData("tag", SolParseResult.RC_PARSE_ERROR)]
    public async Task NativeArrayMetadataIsCheckedBeforeImportAndTheOriginalSolIsNeverChanged(string property, int code)
    {
        var parser = RequireCandidateParser();
        Assert.True(archive.CloseJsonStore(10000));
        Open(parser);
        var game = Game();
        var cart = new JArray("药剂", "材料");
        game["shop"]["商城购物车"] = cart;
        string path = SolPath();
        Directory.CreateDirectory(Path.GetDirectoryName(path));
        var bytes = BinarySol(game, property);
        File.WriteAllBytes(path, bytes);
        var parsed = parser.Parse(path);
        Assert.Equal(code, parsed.ReturnCode);
        Assert.NotEqual(IntPtr.Zero, CandidateHandle);
        if (code == SolParseResult.RC_OK)
        {
            Assert.True(JToken.DeepEquals(cart, parsed.Data["商城购物车"]));
            Assert.True(JToken.DeepEquals(cart, parsed.Data["test"]["shop"]["商城购物车"]));
            var image = archive.AdmitJsonSlot(Slot, 0);
            Assert.Equal("import", image.Request.Kind);
            Assert.True(JToken.DeepEquals(cart, image.BusinessData()["shop"]["商城购物车"]));
            Assert.Equal(image, store.Read(Slot));
        }
        else
        {
            Assert.Equal("invalid_or_deleted_sol", Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0)).Message);
            var source = JObject.Parse((string)(await Maintain("load_raw"))["data"])["sources"]["fpSol"];
            Assert.Equal(code, (int)source["parseReturnCode"]);
            Assert.Equal(bytes, Convert.FromBase64String((string)source["base64"]));
            Assert.False(File.Exists(Primary));
            Assert.False(Directory.Exists(Handoff));
        }
        Assert.Equal(bytes, File.ReadAllBytes(path));
    }

    private string LeaveInterruptedImport()
    {
        using var stop = new InterruptedFirstWrite();
        store.MoveForTests = stop.Stop;
        Assert.Equal("legacy_import_unconfirmed",
            Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0)).Message);
        Assert.Equal(stop.Source, Assert.Single(Directory.GetFiles(Path.Combine(Saves, ".history", Slot))));
        Assert.True(archive.CloseJsonStore(10000));
        Open();
        return stop.Source;
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void DiscoveryNeverPublishesOrListsAnUnfinishedFirstWrite(bool beforeReservation)
    {
        var request = new JsonSaveRequest(Slot, JsonSaveStore.NewSaveId(), 0, "new", "create",
            "begin", 1, "", Game().ToString(Formatting.None));
        using (var stop = new InterruptedFirstWrite())
        {
            store.MoveForTests = stop.Stop;
            Assert.Equal("unknown", store.Create(request, () => true).Status);
            Assert.True(archive.CloseJsonStore(10000));
        }
        string folder = Path.Combine(Saves, ".history", Slot);
        if (beforeReservation)
        {
            string stage = Path.Combine(Saves, ".first-" + JsonSaveStore.NewSaveId());
            Directory.Move(folder, stage);
            folder = stage;
        }
        Open();
        Assert.False(archive.SlotExistsSync(Slot));
        Assert.Empty(archive.JsonCatalog());
        Assert.Single(Directory.GetFileSystemEntries(folder));
        Assert.False(File.Exists(Primary));
    }

    [Theory]
    [InlineData("json")]
    [InlineData("fpSol")]
    [InlineData("esSol")]
    public void AColdRetryImportsOnlyTheUnconsumedFirstSourceAndNeverRevivesALostPrimary(string kind)
    {
        bool json = kind == "json";
        if (json) Write(OldJson, Game());
        string original = json ? OldJson : Sol(kind == "esSol");
        var bytes = File.ReadAllBytes(original);
        string backup = Path.Combine(Saves, ".legacy-originals", Slot, Hash(original) + ".bak");
        string staged = LeaveInterruptedImport();
        Assert.Equal(bytes, File.ReadAllBytes(original));
        Assert.Null(archive.PreviewJsonSlot(Slot).Current);
        Assert.True(File.Exists(staged));
        var imported = archive.AdmitJsonSlot(Slot, 0);
        Assert.Equal("import", imported.Request.Kind);
        Assert.Equal(123, (int)imported.BusinessData()["0"][4]);
        Assert.Equal(bytes, File.ReadAllBytes(backup));
        Assert.Empty(Directory.GetFileSystemEntries(Path.Combine(Saves, ".history", Slot)));
        Assert.Equal(bytes, File.ReadAllBytes(original));

        Assert.True(archive.CloseJsonStore(10000));
        File.Delete(Primary);
        Open();
        Assert.Equal("primary_missing", Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0)).Message);
        Assert.False(File.Exists(Primary));
        if (!json) return;
        File.WriteAllBytes(Primary, bytes);
        Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0));
        Assert.Equal(bytes, File.ReadAllBytes(Primary));
    }

    [Theory]
    [InlineData("json")]
    [InlineData("missing_json")]
    [InlineData("missing_backup")]
    [InlineData("missing_sol")]
    [InlineData("sol")]
    public void AColdRetryCannotReleaseAnInterruptedImportWhoseSourcesChanged(string fault)
    {
        bool json = !fault.EndsWith("sol", StringComparison.Ordinal);
        if (json) Write(OldJson, Game());
        string source = json ? OldJson : Sol();
        string staged = LeaveInterruptedImport();
        switch (fault)
        {
            case "json": Write(OldJson, Game(888)); break;
            case "missing_json": File.Delete(OldJson); break;
            case "missing_backup": File.Delete(Path.Combine(Saves, ".legacy-originals", Slot, Hash(OldJson) + ".bak")); break;
            case "missing_sol": File.Delete(source); break;
            case "sol": Sol(xp: 888); break;
        }
        Assert.True(store.HasHistory(Slot));
        Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0));
        Assert.True(File.Exists(staged));
        if (fault == "json") Assert.Equal(888, (int)JObject.Parse(File.ReadAllText(OldJson))["0"][4]);
    }

    private async Task<JObject> Maintain(string command, string slot = Slot, string token = null,
        string data = null, string ticket = null, JToken version = null)
    {
        var ready = new TaskCompletionSource<JObject>(TaskCreationOptions.RunContinuationsAsynchronously);
        archive.DispatchJsonMaintenance(command, new JObject { ["slot"] = slot, ["saveToken"] = token,
            ["undoToken"] = token, ["importTicket"] = ticket, ["data"] = data,
            ["ticket"] = ticket, ["version"] = version }, ready.SetResult);
        return await ready.Task.WaitAsync(TimeSpan.FromSeconds(10));
    }

    private async Task<JObject> ListedRole()
    {
        var listed = new TaskCompletionSource<JObject>(TaskCreationOptions.RunContinuationsAsynchronously);
        archive.ListJsonRoles(listed.SetResult);
        var result = await listed.Task.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.True((bool)result["success"]);
        var row = Assert.IsType<JObject>(Assert.Single((JArray)result["slots"]));
        Assert.Equal(Slot, (string)row["slot"]);
        return row;
    }

    private void AssertUnpublished()
    {
        Assert.False(File.Exists(Primary));
        Assert.False(Directory.Exists(Path.Combine(Saves, ".history", Slot)));
        Assert.False(Directory.Exists(Path.Combine(Saves, ".legacy-originals")));
        Assert.False(Directory.Exists(Handoff));
    }

    [Theory]
    [InlineData("extra_sol")]
    [InlineData("conflict")]
    [InlineData("intent")]
    [InlineData("journal")]
    [InlineData("unregistered")]
    [InlineData("missing_record")]
    public async Task ListIndexIsPerRequestAndCannotAuthorizeChangedLegacyInputs(string change)
    {
        string path = Sol();
        var before = await ListedRole();
        Assert.Equal(archive.PreviewJsonSlot(Slot).Token, (string)before["saveToken"]);
        switch (change)
        {
            case "extra_sol": Sol(hash: "second"); break;
            case "conflict": Write(Peer, Game(789)); break;
            case "intent": Write(Path.Combine(Profile, "SharedObjects", "SWF2ES71", "localhost", Swf[3..],
                Slot + ".sol.intent"), new JObject()); break;
            default:
                var record = LegacySettingsJournalTests.Sample(Journal, new SettingsSaveContext(root, Swf, Slot));
                if (change == "missing_record") File.Delete(record);
                if (change == "unregistered")
                    Write(Path.Combine(Journal, "contexts.json"), new JObject { ["schema"] = 1, ["contexts"] = new JArray() });
                break;
        }
        Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0));
        var after = await ListedRole();
        Assert.True((bool)after["corrupt"]);
        Assert.Null(after["saveToken"]);
        Assert.True(File.Exists(path));
        AssertUnpublished();
    }

    [Fact]
    public async Task PickerReturnsRecentPhysicalKeysAndYieldsToQueuedWorkBeforeCompleting()
    {
        Write(OldJson, Game());
        for (int i = 0; i < 40; i++) Write(Path.Combine(Legacy, $"cf7_agent_{i}.json"), Game(i));
        var baseline = new TaskCompletionSource<JObject>(TaskCreationOptions.RunContinuationsAsynchronously);
        archive.ListJsonRoles(baseline.SetResult);
        var expected = await baseline.Task.WaitAsync(TimeSpan.FromSeconds(10));
        var partial = new TaskCompletionSource<JObject>(TaskCreationOptions.RunContinuationsAsynchronously);
        var final = new TaskCompletionSource<JObject>(TaskCreationOptions.RunContinuationsAsynchronously);
        var between = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        archive.ListJsonRoles(reply =>
        {
            if ((bool?)reply["partial"] == true)
            {
                partial.SetResult(reply);
                archive.DispatchJsonMaintenance("load", new JObject { ["slot"] = Slot },
                    result => between.SetResult((bool)result["success"] && !final.Task.IsCompleted));
            }
            else final.SetResult(reply);
        }, new[] { Slot.ToUpperInvariant(), "cf7_agent_31", "missing" });
        var early = await partial.Task.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Equal(new[] { "cf7_agent_31", Slot }, early["slots"].Select(row => (string)row["slot"]));
        Assert.True(await between.Task.WaitAsync(TimeSpan.FromSeconds(10)));
        Assert.True(JToken.DeepEquals(expected, await final.Task.WaitAsync(TimeSpan.FromSeconds(10))));
        AssertUnpublished();
    }

    [Fact]
    public async Task NewPickerRequestSupersedesAnIncompleteList()
    {
        Write(OldJson, Game());
        for (int i = 0; i < 35; i++) Write(Path.Combine(Legacy, $"role_{i}.json"), Game(i));
        var latest = new TaskCompletionSource<JObject>(TaskCreationOptions.RunContinuationsAsynchronously);
        int callbacks = 0;
        archive.ListJsonRoles(reply =>
        {
            callbacks++;
            if ((bool?)reply["partial"] != true) return;
            Write(Peer, Game(987));
            archive.ListJsonRoles(next =>
            {
                if ((bool?)next["partial"] != true) latest.SetResult(next);
            }, new[] { Slot });
        }, new[] { Slot });
        var result = await latest.Task.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Equal(1, callbacks);
        Assert.True((bool)result["slots"].Single(row => (string)row["slot"] == Slot)["corrupt"]);
        AssertUnpublished();
    }

    private void AssertPreserved(string path, byte[] bytes)
    {
        Assert.Equal(bytes, File.ReadAllBytes(path));
        Assert.Equal(bytes, File.ReadAllBytes(Path.Combine(Saves, ".legacy-originals", Slot, Hash(path) + ".bak")));
    }

    private async Task<JsonSaveSnapshot> CreateReplacement(JsonSaveSnapshot deleted)
    {
        archive.AdmitJsonRebuild(deleted);
        var grant = archive.BindJsonSlot(Slot, 1);
        Assert.Equal(0, (long)grant["rev"]);
        Assert.NotEqual(deleted.SaveId, (string)grant["saveId"]);
        var create = new JObject
        {
            ["op"] = "commit", ["slot"] = Slot, ["saveId"] = grant["saveId"], ["grant"] = grant["grant"],
            ["baseRev"] = 0, ["commitId"] = "rebuild.1", ["kind"] = "create", ["operationId"] = "new.1",
            ["attempt"] = 1, ["patch"] = "", ["data"] = Game(789).ToString(Formatting.None)
        };
        var ready = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        archive.HandleAsync(new JObject { ["task"] = "archive", ["payload"] = create }, 1, ready.SetResult);
        var reply = JObject.Parse(await ready.Task.WaitAsync(TimeSpan.FromSeconds(10)));
        Assert.Equal("confirmed", (string)reply["status"]);
        var living = store.Read(Slot);
        Assert.Equal((string)grant["saveId"], living.SaveId);
        Assert.Equal(deleted.LegacyStamp, living.LegacyStamp);
        Assert.Equal(789, (int)living.BusinessData()["0"][4]);
        return living;
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public async Task LegacyTombstoneRequiresExplicitRebuildAndSurvivesCancellationAndRestart(bool peer, bool cancel)
    {
        string marker = Path.ChangeExtension(peer ? Peer : OldJson, ".tombstone");
        Directory.CreateDirectory(Path.GetDirectoryName(marker));
        var original = peer ? Encoding.UTF8.GetBytes("{\"deleted\":true}") : Array.Empty<byte>();
        File.WriteAllBytes(marker, original);
        Write(OldJson, Game());
        var leftover = File.ReadAllBytes(OldJson);
        var row = await ListedRole();
        Assert.True((bool)row["tombstoned"]);
        Assert.False((bool)row["inconsistent"]);
        Assert.NotEqual(true, (bool?)row["corrupt"]);
        string token = (string)row["saveToken"];
        Assert.False(string.IsNullOrEmpty(token));
        Assert.True(archive.HasTombstoneFile(Slot));
        Assert.Equal("legacy_deleted", Assert.Throws<InvalidDataException>(() => archive.PreviewJsonSlot(Slot)).Message);
        Assert.Equal("legacy_deleted", Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0)).Message);
        Assert.Equal("legacy_deleted", Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0, true)).Message);
        foreach (var command in new[] { "load", "export", "load_raw", "save", "delete" })
            Assert.False((bool)(await Maintain(command, token: token, data: Game().ToString()))["success"]);
        var view = archive.PreviewJsonSlot(Slot, includeDeleted: true);
        Assert.Equal(token, view.Token);
        Assert.True(LegacySaveImporter.IsLegacyDeletedView(view));
        Assert.False(view.Damaged);
        var admission = new SettingsRecoveryGate(store, root, Swf).InspectReplacement(Slot, view.Data);
        Assert.True(admission.Allowed, admission.Error);
        Assert.Null(admission.RawCanonical);
        AssertUnpublished();

        var deleted = archive.InspectRebuild(Slot, token);
        Assert.True(deleted.Deleted);
        Assert.Equal(1, deleted.Rev);
        Assert.Equal(0, deleted.Request.BaseRev);
        Assert.Equal(deleted, store.Read(Slot, includeDeleted: true));
        Assert.True(archive.HasTombstoneFile(Slot));
        AssertPreserved(marker, original);
        AssertPreserved(OldJson, leftover);
        var manifest = JObject.Parse(File.ReadAllText(Path.Combine(Saves, ".legacy-originals", Slot, deleted.LegacyStamp + ".json")));
        Assert.Equal(7, manifest.Count);
        Assert.Equal(Hash(marker), (string)manifest[peer ? "esTombstone" : "fpTombstone"]);
        Assert.Equal("-", (string)manifest[peer ? "fpTombstone" : "esTombstone"]);
        if (cancel)
        {
            // The player left character creation before publishing the first role.
            Assert.True(archive.CloseJsonStore(10000));
            Open();
            row = await ListedRole();
            Assert.True((bool)row["tombstoned"]);
            Assert.False((bool)row["inconsistent"]);
            Assert.NotEqual(true, (bool?)row["corrupt"]);
            Assert.Equal(deleted.Digest, (string)row["saveToken"]);
            Assert.NotEqual(token, deleted.Digest);
            Assert.Throws<InvalidOperationException>(() => archive.InspectRebuild(Slot, token));
            Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0));
            Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0, true));
            Assert.False((bool)(await Maintain("load_raw"))["success"]);
            Assert.Equal(deleted, archive.InspectRebuild(Slot, (string)row["saveToken"]));
        }

        var living = await CreateReplacement(deleted);
        Assert.False(archive.HasTombstoneFile(Slot));
        Assert.True(archive.CloseJsonStore(10000));
        Open();
        Assert.Equal(living, archive.AdmitJsonSlot(Slot, 0));
        row = await ListedRole();
        Assert.False((bool)row["tombstoned"]);
        Assert.False((bool)row["inconsistent"]);
        Assert.False((bool)row["corrupt"]);
        Assert.Equal("测试角色", (string)row["characterName"]);
        Assert.Equal(living.Digest, (string)row["saveToken"]);
        AssertPreserved(marker, original);
        AssertPreserved(OldJson, leftover);

        File.Delete(marker);
        Assert.Equal(living, archive.AdmitJsonSlot(Slot, 0));
        File.Delete(Path.Combine(Saves, ".legacy-originals", Slot,
            Convert.ToHexString(SHA256.HashData(original)) + ".bak"));
        Assert.Equal("legacy_source_changed", Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0)).Message);
    }

    [Fact]
    public async Task LegacyMarkerAndLeftoverChangesInvalidateReviewAndBlockRebuiltHeads()
    {
        string marker = Path.ChangeExtension(OldJson, ".tombstone");
        File.WriteAllBytes(marker, Array.Empty<byte>());
        string first = (string)(await ListedRole())["saveToken"];
        File.WriteAllText(marker, "deleted");
        Assert.Throws<InvalidOperationException>(() => archive.InspectRebuild(Slot, first));
        var second = archive.PreviewJsonSlot(Slot, includeDeleted: true);
        File.WriteAllBytes(OldJson, Array.Empty<byte>());
        Assert.Throws<InvalidOperationException>(() => archive.InspectRebuild(Slot, second.Token));
        AssertUnpublished();
        var deleted = archive.InspectRebuild(Slot, (string)(await ListedRole())["saveToken"]);
        AssertPreserved(OldJson, Array.Empty<byte>());
        var living = await CreateReplacement(deleted);
        Assert.True(archive.CloseJsonStore(10000));
        Open();
        File.AppendAllText(marker, "changed");
        Assert.Equal("legacy_source_changed", Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0)).Message);
        Assert.True(archive.HasTombstoneFile(Slot));
        var row = await ListedRole();
        Assert.True((bool)row["corrupt"]);
        Assert.True((bool)row["inconsistent"]);
        Assert.Null(row["saveToken"]);
        File.WriteAllText(marker, "deleted");
        Assert.Equal(living, archive.AdmitJsonSlot(Slot, 0));
        File.Delete(marker);
        Assert.Equal(living, archive.AdmitJsonSlot(Slot, 0));
        Write(Peer, Game());
        Assert.Equal("legacy_source_changed", Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0)).Message);
    }

    [Fact]
    public async Task LegacyTombstoneAloneCanBeRebuiltButAStoreMarkerAlwaysBlocksIt()
    {
        string marker = Path.ChangeExtension(OldJson, ".tombstone");
        File.WriteAllBytes(marker, Array.Empty<byte>());
        string token = (string)(await ListedRole())["saveToken"];
        string reserved = Path.ChangeExtension(Primary, ".tombstone");
        File.WriteAllText(reserved, "reserved");
        Assert.Null((await ListedRole())["saveToken"]);
        Assert.Throws<InvalidDataException>(() => archive.InspectRebuild(Slot, token));
        Assert.False((bool)(await Maintain("load_raw"))["success"]);
        File.Delete(reserved);
        var deleted = archive.InspectRebuild(Slot, token);
        Assert.True(deleted.Deleted);
        AssertPreserved(marker, Array.Empty<byte>());
        await CreateReplacement(deleted);
    }

    [Fact]
    public async Task AgreeingDamagedFpJsonAndSolCanBeExportedThenRepairedWithoutChangingEitherSource()
    {
        var game = Game();
        game["inventory"]["装备栏"]["上装装备"] = new JObject { ["name"] = "黑色\uFFFD夫装" };
        game["shop"]["商城购物车"] = new JArray("药剂", "材料");
        string raw = game.ToString(Formatting.Indented) + "\r\n";
        Directory.CreateDirectory(Path.GetDirectoryName(OldJson));
        File.WriteAllText(OldJson, raw);
        var json = File.ReadAllBytes(OldJson);
        game["lastSaved"] = "2026-01-01 00:00:01";
        string path = SolPath();
        Write(path, new JObject { ["test"] = game, ["_deleted"] = false });
        var sol = File.ReadAllBytes(path);

        var entry = await ListedRole();
        Assert.True((bool?)entry["repairable"]);
        Assert.True((bool?)entry["corrupt"]);
        var view = archive.PreviewJsonSlot(Slot);
        Assert.True(view.Damaged);
        Assert.False(string.IsNullOrEmpty(view.Token));
        Assert.Equal(view.Token, (string)entry["saveToken"]);
        Assert.Equal("legacy_damaged", Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0)).Message);
        var export = await Maintain("load_raw");
        Assert.True((bool)export["success"]);
        Assert.Equal(raw, (string)export["data"]);
        AssertUnpublished();
        Assert.Equal(json, File.ReadAllBytes(OldJson));
        Assert.Equal(sol, File.ReadAllBytes(path));

        var patch = new JObject { ["path"] = new JArray("inventory", "装备栏", "上装装备", "name"),
            ["spot"] = "value", ["action"] = "FixValue", ["newValue"] = "黑色功夫装" };
        var request = new JObject { ["slot"] = Slot, ["saveToken"] = view.Token, ["patches"] = new JArray(patch) };
        Assert.True((bool)RepairCommandHandler.ApplyReviewedRepair(request, archive)["ok"]);
        var repaired = store.Read(Slot);
        Assert.Equal("import", repaired.Request.Kind);
        Assert.Equal("黑色功夫装", (string)repaired.BusinessData()["inventory"]["装备栏"]["上装装备"]["name"]);
        Assert.Equal(0, SaveCorruptionScanner.Scan(repaired.BusinessData()).Total);
        AssertPreserved(OldJson, json);
        AssertPreserved(path, sol);
        Assert.Equal(repaired, archive.AdmitJsonSlot(Slot, 0));
    }

    [SkippableFact]
    public async Task AgreeingDamagedFpJsonAndBinarySolCanBeExportedThenRepairedWithoutChangingEitherSource()
    {
        var parser = RequireCandidateParser();
        Assert.True(archive.CloseJsonStore(10000));
        Open(parser);
        var game = Game();
        game["inventory"]["装备栏"]["上装装备"] = new JObject { ["name"] = "黑色�夫装" };
        game["shop"]["商城购物车"] = new JArray("药剂", "材料");
        string raw = game.ToString(Formatting.Indented) + "\r\n";
        File.WriteAllText(OldJson, raw);
        var json = File.ReadAllBytes(OldJson);
        game["lastSaved"] = "2026-01-01 00:00:01";
        var sol = BinarySol(game, "__dictUID");
        string path = SolPath();
        Directory.CreateDirectory(Path.GetDirectoryName(path));
        File.WriteAllBytes(path, sol);

        var entry = await ListedRole();
        Assert.True((bool?)entry["repairable"]);
        Assert.True((bool?)entry["corrupt"]);
        var view = archive.PreviewJsonSlot(Slot);
        Assert.True(view.Damaged);
        Assert.False(string.IsNullOrEmpty(view.Token));
        Assert.Equal(view.Token, (string)entry["saveToken"]);
        Assert.Equal("legacy_damaged", Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0)).Message);
        var export = await Maintain("load_raw");
        Assert.True((bool)export["success"]);
        Assert.Equal(raw, (string)export["data"]);
        AssertUnpublished();
        Assert.Equal(json, File.ReadAllBytes(OldJson));
        Assert.Equal(sol, File.ReadAllBytes(path));

        var patch = new JObject { ["path"] = new JArray("inventory", "装备栏", "上装装备", "name"),
            ["spot"] = "value", ["action"] = "FixValue", ["newValue"] = "黑色功夫装" };
        var request = new JObject { ["slot"] = Slot, ["saveToken"] = view.Token, ["patches"] = new JArray(patch) };
        Assert.True((bool)RepairCommandHandler.ApplyReviewedRepair(request, archive)["ok"]);
        var repaired = store.Read(Slot);
        Assert.Equal("import", repaired.Request.Kind);
        Assert.Equal("黑色功夫装", (string)repaired.BusinessData()["inventory"]["装备栏"]["上装装备"]["name"]);
        Assert.Equal(0, SaveCorruptionScanner.Scan(repaired.BusinessData()).Total);
        AssertPreserved(OldJson, json);
        AssertPreserved(path, sol);
        Assert.Equal(repaired, archive.AdmitJsonSlot(Slot, 0));
    }

    [Theory]
    [InlineData("fpSol")]
    [InlineData("esJson")]
    public async Task ConflictingLegacyProgressCanOnlyBeExportedAsSeparateSources(string other)
    {
        Write(OldJson, Game());
        string path = other == "fpSol" ? Sol(xp: 999) : Peer;
        if (other == "esJson") Write(path, Game(999));
        var before = File.ReadAllBytes(OldJson);
        var second = File.ReadAllBytes(path);
        Assert.Equal("legacy_progress_conflict", Assert.Throws<InvalidDataException>(() => archive.PreviewJsonSlot(Slot)).Message);
        Assert.Equal("legacy_progress_conflict", Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0)).Message);
        var entry = await ListedRole();
        Assert.True((bool)entry["corrupt"]);
        Assert.NotEqual(true, (bool?)entry["repairable"]);
        Assert.Null(entry["saveToken"]);
        var export = await Maintain("load_raw");
        Assert.True((bool)export["success"]);
        var bundle = JObject.Parse((string)export["data"]);
        Assert.Equal("legacy_raw_export", (string)bundle["_rawExport"]["kind"]);
        Assert.Equal(1, (int)bundle["_rawExport"]["schema"]);
        Assert.Equal(Slot, (string)bundle["_rawExport"]["slot"]);
        var sources = (JObject)bundle["sources"];
        Assert.Equal(2, sources.Count);
        Assert.Equal(Hash(OldJson), (string)sources["fpJson"]["sha256"]);
        Assert.Equal(Hash(path), (string)sources[other]["sha256"]);
        Assert.Equal(123, (int)sources["fpJson"]["data"]["0"][4]);
        var copy = sources[other]["data"];
        Assert.Equal(999, (int)(other == "fpSol" ? copy["test"] : copy)["0"][4]);
        Assert.Equal(before, File.ReadAllBytes(OldJson));
        Assert.Equal(second, File.ReadAllBytes(path));
        AssertUnpublished();
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void AClockDifferenceCannotMaskOneDamagedTimestamp(bool peerDamaged)
    {
        var damaged = Game();
        damaged["lastSaved"] = "2026-01-01 00:00:0�";
        Write(OldJson, peerDamaged ? Game() : damaged);
        Write(Peer, peerDamaged ? damaged : Game());
        Assert.Equal("legacy_progress_conflict", Assert.Throws<InvalidDataException>(() => archive.PreviewJsonSlot(Slot)).Message);
        Assert.Equal("legacy_progress_conflict", Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0)).Message);
        AssertUnpublished();
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task OnlyTheVerifiedHandoffOwnerDeterminesWhetherRepairIsRequired(bool ownerDamaged)
    {
        string path = WriteHandoff("commit", true);
        string changed = ownerDamaged ? Peer : OldJson;
        var data = JObject.Parse(File.ReadAllText(changed));
        data["ext"]["note"] = "�";
        Write(changed, data);
        var state = JObject.Parse(File.ReadAllText(path));
        state["images"][ownerDamaged ? "esJson" : "fpJson"] = Hash(changed);
        state["sha256"] = Hash(Peer);
        Write(path, state);
        var view = archive.PreviewJsonSlot(Slot);
        Assert.Equal(ownerDamaged, view.Damaged);
        Assert.Equal(999, (int)view.Data["0"][4]);
        var bundle = JObject.Parse((string)(await Maintain("load_raw"))["data"]);
        Assert.Equal(Hash(path), (string)bundle["sources"]["handoff"]["sha256"]);
        Assert.Equal("swf2es", (string)bundle["sources"]["handoff"]["data"]["owner"]);
        Assert.False(File.Exists(Path.Combine(Handoff, "writer.lock")));
        if (ownerDamaged)
            Assert.Equal("legacy_damaged", Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0)).Message);
        else Assert.Equal(999, (int)archive.AdmitJsonSlot(Slot, 0).BusinessData()["0"][4]);
    }

    [Fact]
    public async Task SolOnlyConflictExportsBothImagesAndAReceiptAloneCannotSupplyARole()
    {
        string fp = Sol();
        string es = Sol(es: true, xp: 777);
        var first = File.ReadAllBytes(fp);
        var second = File.ReadAllBytes(es);
        Assert.Equal("legacy_progress_conflict", Assert.Throws<InvalidDataException>(() => archive.PreviewJsonSlot(Slot)).Message);
        var bundle = JObject.Parse((string)(await Maintain("load_raw"))["data"]);
        Assert.Equal(123, (int)bundle["sources"]["fpSol"]["data"]["test"]["0"][4]);
        Assert.Equal(777, (int)bundle["sources"]["esSol"]["data"]["test"]["0"][4]);
        Assert.Equal(first, File.ReadAllBytes(fp));
        Assert.Equal(second, File.ReadAllBytes(es));
        AssertUnpublished();
        File.Delete(fp);
        File.Delete(es);
        Write(Path.Combine(Handoff, "state.json"), new JObject());
        Assert.False((bool)(await Maintain("load_raw"))["success"]);
        Assert.False(File.Exists(Path.Combine(Handoff, "writer.lock")));
        Assert.False(File.Exists(Primary));
    }

    [Fact]
    public async Task RawExportDoesNotBypassThePerSourceSizeLimit()
    {
        Write(OldJson, Game());
        string path = Sol();
        using (var oversized = File.OpenWrite(path)) oversized.SetLength(16 * 1024 * 1024 + 1);
        Assert.Equal("backup_oversize", Assert.Throws<InvalidDataException>(() => store.ReadRawForExport(Slot)).Message);
        Assert.False((bool)(await Maintain("load_raw"))["success"]);
        Assert.Equal(16 * 1024 * 1024 + 1, new FileInfo(path).Length);
        AssertUnpublished();
    }

    [Fact]
    public async Task AmbiguousSolFilesAndInvalidJsonAreAllPreservedEvenWithoutAParser()
    {
        Assert.True(archive.CloseJsonStore(10000));
        Open(null);
        var paths = new[] { Sol(hash: "a"), Sol(hash: "b", xp: 222), Sol(es: true, xp: 333) };
        var bytes = paths.Select(File.ReadAllBytes).ToArray();
        File.WriteAllBytes(OldJson, new byte[] { 0xff, 0xfe });
        Directory.CreateDirectory(Path.GetDirectoryName(Peer));
        File.WriteAllText(Peer, "{broken");
        var bundle = JObject.Parse((string)(await Maintain("load_raw"))["data"]);
        var sources = bundle["sources"];
        Assert.Equal("//4=", (string)sources["fpJson"]["base64"]);
        Assert.Equal("{broken", (string)sources["esJson"]["rawText"]);
        var copies = ((JArray)sources["fpSol"]).Append(sources["esSol"]).ToArray();
        Assert.Equal(3, copies.Length);
        for (int i = 0; i < copies.Length; i++)
        {
            Assert.Equal(bytes[i], File.ReadAllBytes(paths[i]));
            Assert.Equal(Hash(paths[i]), (string)copies[i]["sha256"]);
            Assert.Equal(bytes[i], Convert.FromBase64String((string)copies[i]["base64"]));
            Assert.Null(copies[i]["parseReturnCode"]);
        }
        AssertUnpublished();
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task SingleJsonExportsExactTextOrLosslessEnvelopeEvenWhenUnreadable(bool peer)
    {
        string path = peer ? Peer : OldJson;
        Directory.CreateDirectory(Path.GetDirectoryName(path));
        string text = "\uFEFF  {\"broken\":\r\n";
        File.WriteAllText(path, text);
        Assert.Equal(text, (string)(await Maintain("load_raw"))["data"]);
        foreach (var bytes in new[] { Array.Empty<byte>(), new byte[] { 0xc0, 0xaf } })
        {
            File.WriteAllBytes(path, bytes);
            var bundle = JObject.Parse((string)(await Maintain("load_raw"))["data"]);
            var item = bundle["sources"][peer ? "esJson" : "fpJson"];
            Assert.Equal(Hash(path), (string)item["sha256"]);
            if (bytes.Length == 0) Assert.Equal("", (string)item["rawText"]);
            else Assert.Equal(bytes, Convert.FromBase64String((string)item["base64"]));
            Assert.Equal(bytes, File.ReadAllBytes(path));
        }
        AssertUnpublished();
    }

    [Fact]
    public async Task OldListIsReadOnlyAndAStaleConfirmationCannotDeleteOrEditAnotherVersion()
    {
        Write(OldJson, Game());
        var original = File.ReadAllBytes(OldJson);
        var view = await Maintain("load");
        Assert.True((bool)view["success"]);
        string token = (string)view["saveToken"];
        Assert.False(string.IsNullOrEmpty(token));
        Assert.Equal(original, File.ReadAllBytes(OldJson));
        Assert.False(Directory.Exists(Handoff));
        Write(OldJson, Game(777));
        var latest = File.ReadAllBytes(OldJson);
        Assert.False((bool)(await Maintain("delete", token: token))["success"]);
        Assert.False((bool)(await Maintain("save", token: token, data: Game(923).ToString()))["success"]);
        Assert.Equal(latest, File.ReadAllBytes(OldJson));
        var edited = await Maintain("save", token: (string)(await Maintain("load"))["saveToken"], data: Game(879).ToString());
        Assert.True((bool)edited["success"]);
        Assert.Equal(879, (int)store.Read(Slot).BusinessData()["0"][4]);
        string undo = (string)edited["saveToken"];
        Assert.False((bool)(await Maintain("undo_edit", token: token))["success"]);
        Assert.True((bool)(await Maintain("undo_edit", token: undo))["success"]);
        Assert.Equal(777, (int)store.Read(Slot).BusinessData()["0"][4]);
        Assert.False((bool)(await Maintain("undo_edit", token: undo))["success"]);
        Assert.False((bool)(await Maintain("delete", token: undo))["success"]);
        Assert.False((bool)(await Maintain("delete", token: store.Read(Slot).Digest, slot: "bookrun_fake"))["success"]);
        Assert.True((bool)(await Maintain("delete", token: store.Read(Slot).Digest))["success"]);
        Assert.True(archive.PreviewJsonSlot(Slot, includeDeleted: true).Current.Deleted);
        Assert.False((bool)(await Maintain("load"))["success"]);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void LegacySettingsAreProjectedOnlyFromTheReviewedJsonAndPendingOperationsStayBlocked(bool peer)
    {
        string source = Sol(peer);
        var data = SettingsRecoveryGateTests.Snapshot();
        data["ext"]["unknown"] = 17;
        Write(source, new JObject { ["test"] = data, ["unknown"] = 42 });
        var original = File.ReadAllBytes(source);
        string directory = peer ? Path.Combine(Profile, "SettingsWriteJournal") : Journal;
        var context = new SettingsSaveContext(root, Swf, Slot);
        string record = LegacySettingsJournalTests.Sample(directory, context, "Confirmed");
        var evidence = File.ReadAllBytes(record);
        var gate = new SettingsRecoveryGate(store, root, Swf);

        var view = archive.PreviewJsonSlot(Slot);
        Assert.Null(gate.InspectReplacement(Slot, view.Data).RawCanonical);
        Assert.False(File.Exists(Primary));
        var image = archive.AdmitJsonSlot(Slot, 0);
        Assert.Equal(17, (int)image.BusinessData()["ext"]["unknown"]);
        var current = gate.Inspect(Slot, image);
        Assert.True(current.Allowed, current.Error);
        Assert.Equal("cold_read_current", (string)current.BootstrapMetadata()["recoveryConfirmation"]);
        Assert.Equal("4fb6357741c1110d8f82c10b1e0c93e09359d1a84e5b81cea42e070d5fdaa13a",
            SettingsCanonical.Digest(current.RawCanonical));
        Assert.Equal(original, File.ReadAllBytes(source));
        Assert.Equal(evidence, File.ReadAllBytes(record));

        var journal = LegacySettingsJournalTests.Sample(directory, context, "Unknown");
        var pending = File.ReadAllBytes(journal);
        var before = File.ReadAllBytes(Primary);
        Assert.False(gate.Inspect(Slot, image).Allowed);
        Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0));
        Assert.Equal(before, File.ReadAllBytes(Primary));
        Assert.Equal(original, File.ReadAllBytes(source));
        Assert.Equal(pending, File.ReadAllBytes(journal));
    }

    public static TheoryData<string, string> CompatibleReceipts
    {
        get
        {
            var cases = new TheoryData<string, string>();
            foreach (var version in new[] { "2.6", "2.7", "3.0", "json" })
            {
                cases.Add(version, null);
                cases.Add(version, "null");
                cases.Add(version, "{\"schema\":1.0,\"future\":17}");
            }
            return cases;
        }
    }

    [Theory]
    [MemberData(nameof(CompatibleReceipts))]
    public void MissingNullAndKnownReceiptsRoundTripThroughPreviewAndImport(string version, string json)
    {
        var path = version == "json" ? OldJson : Sol(version: version);
        var source = version == "json" ? Game() : version == "2.6" ? Sample26() : JObject.Parse(File.ReadAllText(path));
        var data = version == "json" ? source : (JObject)source["test"];
        var expected = json == null ? null : JToken.Parse(json);
        if (expected != null) data["ext"]["settingsReceipt"] = expected;
        Write(path, source);
        var original = File.ReadAllBytes(path);
        var preview = archive.PreviewJsonSlot(Slot);
        Assert.True(JToken.DeepEquals(expected, preview.Data["ext"]["settingsReceipt"]));
        Assert.False(File.Exists(Primary));
        var image = archive.AdmitJsonSlot(Slot, 0);
        Assert.True(JToken.DeepEquals(expected, image.BusinessData()["ext"]["settingsReceipt"]));
        Assert.Equal(original, File.ReadAllBytes(path));
    }

    [Theory]
    [MemberData(nameof(SettingsRecoveryGateTests.UnsupportedReceipts), MemberType = typeof(SettingsRecoveryGateTests))]
    public void UnsupportedReceiptsCannotBePromotedFromOldArchivesOrEditorInput(string json)
    {
        var data = SettingsRecoveryGateTests.Snapshot(receipt: JToken.Parse(json));
        string source = Sol();
        Write(source, new JObject { ["test"] = data });
        var before = File.ReadAllBytes(source);
        Assert.Equal(SettingsRecoveryGate.UnsupportedReceipt,
            Assert.Throws<InvalidDataException>(() => archive.PreviewJsonSlot(Slot)).Message);
        Assert.Equal(SettingsRecoveryGate.UnsupportedReceipt,
            Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0)).Message);
        Assert.Equal(before, File.ReadAllBytes(source));
        Assert.False(File.Exists(Primary));
        Assert.Throws<InvalidDataException>(() => archive.PrepareJsonImport(data.ToString()));
        const string other = "legacy_json";
        string oldFile = Path.Combine(Legacy, other + ".json");
        Write(oldFile, data);
        var old = File.ReadAllBytes(oldFile);
        Assert.Equal(SettingsRecoveryGate.UnsupportedReceipt,
            Assert.Throws<InvalidDataException>(() => archive.PreviewJsonSlot(other)).Message);
        Assert.Equal(SettingsRecoveryGate.UnsupportedReceipt,
            Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(other, 0)).Message);
        Assert.Equal(old, File.ReadAllBytes(oldFile));

        const string editor = "editor";
        SettingsRecoveryGateTests.SeedPriorVersion(store, editor, Game());
        var reviewed = archive.PreviewJsonSlot(editor);
        Assert.Throws<InvalidDataException>(() => archive.ApplyJsonEdit(editor, reviewed.Token, data.ToString()));
        Assert.Equal(reviewed.Current, store.Read(editor));
    }

    [Fact]
    public void RebuildChecksDisplayedLegacyIdentityBeforeConvertingAndBindsTheConvertedHead()
    {
        var path = Sol();
        string stale = archive.PreviewJsonSlot(Slot).Token;
        Sol(xp: 789);
        var original = File.ReadAllBytes(path);
        Assert.Throws<InvalidOperationException>(() => archive.InspectRebuild(Slot, stale));
        Assert.Throws<InvalidOperationException>(() => archive.InspectRebuild(Slot, null));
        Assert.False(File.Exists(Primary));
        string displayed = archive.PreviewJsonSlot(Slot).Token;
        var current = archive.InspectRebuild(Slot, displayed);
        Assert.Equal(789, (int)current.BusinessData()["0"][4]);
        Assert.Equal(store.Read(Slot), current);
        Assert.Equal(original, File.ReadAllBytes(path));
        Assert.Throws<InvalidOperationException>(() => archive.InspectRebuild(Slot, displayed));
        Assert.Equal(current, archive.InspectRebuild(Slot, current.Digest));
    }

    [Fact]
    public async Task UndoEditAfterOverwriteUsesItsOwnPredecessorEvenWhenBothRolesHaveRevisionOne()
    {
        var first = archive.PrepareJsonImport(Game(101).ToString());
        Assert.True((bool)(await Maintain("import_commit", ticket: first))["success"]);
        var prior = store.Read(Slot);
        var replacement = archive.PrepareJsonImport(Game(202).ToString());
        Assert.True((bool)(await Maintain("import_commit", token: prior.Digest, ticket: replacement))["success"]);
        var before = store.Read(Slot);
        Assert.NotEqual(prior.SaveId, before.SaveId);
        var edit = await Maintain("save", token: before.Digest, data: Game(303).ToString());
        Assert.True((bool)edit["success"]);
        var history = archive.ListJsonHistory(store.Read(Slot));
        Assert.Contains(prior, history);
        Assert.Contains(before, history);
        Assert.True((bool)(await Maintain("undo_edit", token: (string)edit["saveToken"]))["success"]);
        var restored = store.Read(Slot);
        Assert.Equal(before.SaveId, restored.SaveId);
        Assert.Equal(3, restored.Rev);
        Assert.Equal(202, (int)restored.BusinessData()["0"][4]);
    }

    [Fact]
    public async Task ImportKeepsHostBytesAndRequiresBothFileOfferAndExactTarget()
    {
        var first = archive.PrepareJsonImport(Game(781).ToString());
        Assert.False((bool)(await Maintain("import_commit", ticket: "forged"))["success"]);
        var accepted = await Maintain("import_commit", data: Game(1).ToString(), ticket: first);
        Assert.True((bool)accepted["success"]);
        var image = store.Read(Slot);
        Assert.Equal(781, (int)image.BusinessData()["0"][4]);
        Assert.False((bool)(await Maintain("import_commit", ticket: first))["success"]);
        Assert.False((bool)(await Maintain("import_commit", ticket: archive.PrepareJsonImport(Game().ToString())))["success"]);
        Assert.Equal(image, store.Read(Slot));
        var second = archive.PrepareJsonImport(Game(999).ToString());
        Assert.True((bool)(await Maintain("import_commit", token: image.Digest, ticket: second))["success"]);
        Assert.NotEqual(image.SaveId, store.Read(Slot).SaveId);
        Assert.Equal(1, store.Read(Slot).Rev);
        Assert.Equal(999, (int)store.Read(Slot).BusinessData()["0"][4]);
        Assert.Throws<InvalidDataException>(() => archive.PrepareJsonImport(File.ReadAllText(Primary)));
        Assert.Throws<InvalidOperationException>(() => archive.ExportJsonCopy(Primary, "bad"));
        Assert.Throws<InvalidOperationException>(() => archive.ExportJsonCopy(Peer, "bad"));
        Assert.Throws<InvalidDataException>(() => archive.ExportJsonCopy(Path.Combine(root, Slot + ".sol"), "bad"));
        var exported = Path.Combine(root, "export.json");
        archive.ExportJsonCopy(exported, (string)(await Maintain("load"))["data"]);
        Assert.Null(JObject.Parse(File.ReadAllText(exported))["_store"]);
        Assert.Equal(store.Read(Slot).Data, File.ReadAllText(exported));
    }

    [Fact]
    public async Task TrialModeProtectsAllReadsAndMutationsOutsideTheAllowedSlot()
    {
        Write(OldJson, Game());
        var prior = archive.AdmitJsonSlot(Slot, 0);
        var original = File.ReadAllBytes(OldJson);
        string trial = "cf7_agent_r4_trial";
        Write(Path.Combine(Legacy, trial + ".json"), Game(72));
        Assert.Throws<InvalidDataException>(() => archive.PreviewJsonSlot(trial));
        archive.TrialSlot = trial;
        Assert.False(archive.SlotExistsSync(Slot));
        Assert.Equal(trial, (string)Assert.Single(archive.JsonCatalog())["slot"]);
        Assert.Throws<InvalidOperationException>(() => archive.AdmitJsonSlot(Slot, 0));
        Assert.Throws<InvalidDataException>(() => archive.PreviewJsonSlot(Slot));
        Assert.Throws<InvalidOperationException>(() => store.Read(Slot));
        foreach (var command in new[] { "load", "load_raw", "delete", "save", "import_commit" })
            Assert.False((bool)(await Maintain(command, token: prior.Digest, data: Game().ToString(),
                ticket: archive.PrepareJsonImport(Game().ToString())))["success"]);
        Assert.Equal(original, File.ReadAllBytes(OldJson));
        Assert.Equal(trial, archive.AdmitJsonSlot(trial, 0).Slot);
    }

    [Fact]
    public void AnOccupiedSolDirectoryIsNotAnEmptyRole()
    {
        var path = Path.Combine(root, "fp", "hash", "localhost", Swf[3..], Slot + ".sol");
        Directory.CreateDirectory(path);
        Assert.Throws<IOException>(() => archive.AdmitJsonSlot(Slot, 0, true));
        Assert.True(Directory.Exists(path));
        Assert.False(File.Exists(Primary));
        Assert.False(store.HasHistory(Slot));
    }

    [Fact]
    public async Task ReplacedRoleIsOfferedOnlyByItsRecordedProofAndReturnsWithANewIdentity()
    {
        Write(OldJson, Game(17));
        var original = archive.AdmitJsonSlot(Slot, 0);
        var imported = archive.PrepareJsonImport(Game(999).ToString());
        Assert.True((bool)(await Maintain("import_commit", token: original.Digest, ticket: imported))["success"]);
        var replacement = store.Read(Slot);
        var offer = archive.OfferJsonHistory(Slot);
        Assert.Contains("替换前", (string)offer["versions"][0]["source"]);
        Assert.True(archive.CloseJsonStore(10000));
        Open();
        Assert.Throws<InvalidOperationException>(() => archive.AcceptJsonHistory(Slot, (string)offer["ticket"], 0));
        var current = archive.OfferJsonHistory(Slot);
        var restored = archive.AcceptJsonHistory(Slot, (string)current["ticket"], 0);
        Assert.Equal(original.Data, restored.Data);
        Assert.NotEqual(original.SaveId, restored.SaveId);
        Assert.NotEqual(replacement.SaveId, restored.SaveId);
        Assert.Equal(1, restored.Rev);
        Assert.Equal(replacement, Assert.Single(archive.ListJsonHistory(restored)));
        Assert.Throws<InvalidOperationException>(() => archive.DeleteJsonSlot(original));
    }

    [Fact]
    public async Task HistoryUsesOneOfflineQueueAndSlotBoundReplies()
    {
        Write(OldJson, Game(100));
        var applied = await Maintain("save", token: archive.PreviewJsonSlot(Slot).Token, data: Game(734).ToString());
        Assert.True((bool)applied["success"]);
        var list = await Maintain("history_list");
        var request = new JObject { ["slot"] = Slot, ["requestId"] = 25 };
        var offer = CF7Launcher.Guardian.Handlers.BootstrapCommandHelpers.BuildSlotReply(
            request, "history_list_resp", list);
        Assert.True((bool)offer["ok"]);
        Assert.Equal(25, (int)offer["requestId"]);
        Assert.Single((JArray)offer["versions"]);
        Assert.Null(offer["data"]);
        string ticket = (string)offer["ticket"];
        Assert.NotEmpty(ticket);
        Assert.False((bool)(await Maintain("history_restore", ticket:ticket, version:0.5))["success"]);
        Assert.False((bool)(await Maintain("history_restore", ticket:"old", version:0))["success"]);
        Assert.Equal(734, (int)store.Read(Slot).BusinessData()["0"][4]);
        var restore = await Maintain("history_restore", ticket:ticket, version:0);
        request["requestId"] = 26;
        var restored = CF7Launcher.Guardian.Handlers.BootstrapCommandHelpers.BuildSlotReply(
            request, "history_restore_resp", restore);
        Assert.True((bool)restored["ok"]);
        Assert.Equal(26, (int)restored["requestId"]);
        Assert.Equal(store.Read(Slot).Digest, (string)restored["saveToken"]);
        Assert.Equal(100, (int)store.Read(Slot).BusinessData()["0"][4]);
        Assert.False((bool)(await Maintain("history_restore", ticket:ticket, version:0))["success"]);
    }

    [Fact]
    public async Task HistoryOffersExpireOnAnotherEditOrSubstitutedChoice()
    {
        Write(OldJson, Game());
        var applied = await Maintain("save", token: archive.PreviewJsonSlot(Slot).Token, data: Game(734).ToString());
        Assert.True((bool)applied["success"]);
        var ticket = (string)archive.OfferJsonHistory(Slot)["ticket"];
        Assert.Throws<InvalidOperationException>(() => archive.AcceptJsonHistory("foreign", ticket, 0));
        Assert.Throws<InvalidOperationException>(() => archive.AcceptJsonHistory(Slot, ticket, 1));
        Assert.True((bool)(await Maintain("save", token: (string)applied["saveToken"], data: Game(801).ToString()))["success"]);
        Assert.Throws<InvalidOperationException>(() => archive.AcceptJsonHistory(Slot, ticket, 0));
        Assert.Equal(801, (int)store.Read(Slot).BusinessData()["0"][4]);
        ticket = (string)archive.OfferJsonHistory(Slot)["ticket"];
        Assert.Equal(734, (int)archive.AcceptJsonHistory(Slot, ticket, 0).BusinessData()["0"][4]);
        Assert.Throws<InvalidOperationException>(() => archive.AcceptJsonHistory(Slot, ticket, 0));
    }

    [Fact]
    public void OfflineRepairMatchesOnlyOriginallyDamagedPathsAndPreservesOriginalBytes()
    {
        var game = Game();
        game["inventory"]["装备栏"]["上装装备"] = new JObject { ["name"] = "黑色�夫装" };
        Write(OldJson, game);
        var before = File.ReadAllBytes(OldJson);
        var view = archive.PreviewJsonSlot(Slot);
        Assert.True(view.Damaged);
        Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0));
        var patch = new JObject { ["path"] = new JArray("inventory", "装备栏", "上装装备", "name"),
            ["spot"] = "value", ["action"] = "FixValue", ["newValue"] = "黑色功夫装" };
        var request = new JObject { ["slot"] = Slot, ["saveToken"] = view.Token, ["patches"] = new JArray(patch,
            new JObject { ["path"] = new JArray("0", "0"), ["spot"] = "value",
                ["action"] = "FixValue", ["newValue"] = "unrelated" }) };
        Assert.False((bool)RepairCommandHandler.ApplyReviewedRepair(request, archive)["ok"]);
        Assert.Equal(before, File.ReadAllBytes(OldJson));
        ((JArray)request["patches"]).RemoveAt(1);
        Assert.True((bool)RepairCommandHandler.ApplyReviewedRepair(request, archive)["ok"]);
        Assert.Equal("黑色功夫装", (string)store.Read(Slot).BusinessData()["inventory"]["装备栏"]["上装装备"]["name"]);
        Assert.Equal(before, File.ReadAllBytes(Path.Combine(Saves, ".legacy-originals", Slot,
            Convert.ToHexString(SHA256.HashData(before)) + ".bak")));
        Assert.False((bool)RepairCommandHandler.ApplyReviewedRepair(request, archive)["ok"]);
    }

    private const string Run = "bookrun_0123456789abcdef01234567";
    private JsonSaveSnapshot InterruptedEntry(string cause, bool paid)
    {
        var data = Game();
        data["0"][2] = 125;
        var first = new JsonSaveRequest(Slot, JsonSaveStore.NewSaveId(), 0, "pre", "create",
            "prepare", 1, "", data.ToString(Formatting.None));
        Assert.Equal("confirmed", store.Create(first, () => true).Status);
        var active = new JObject { ["bookId"] = paid ? "wasteland-recruit" : "lee-trial",
            ["slot"] = Run, ["originSlot"] = Slot, ["seed"] = 42, ["startedAt"] = 81,
            ["outcome"] = "active", ["entryOperation"] = "entry.test", ["entryCost"] = paid ? 25 : 0 };
        var ext = (JObject)data["ext"];
        ext[paid ? "wastelandRecruit" : "bookshelf"] = new JObject { ["active"] = active };
        ext["rewardInbox"] = JObject.Parse(@"{'v':2,'storeId':'s','sequence':0,'commitRevision':1,'legacy':{'v':1},
            'entries':[],'lastCommit':{'operationId':'entry.test','fingerprint':'book.entry|" + Run + @"',
            'beforeRevision':0,'afterRevision':1,'result':{'success':true}}}");
        data["0"][2] = paid ? 100 : 125;
        if (cause == "money") data["0"][2] = 101;
        if (cause == "reloaded") active["reloaded"] = true;
        if (cause == "cost") active["entryCost"] = "25";
        if (cause == "reward") ext["rewardInbox"]["lastCommit"]["result"]["gold"] = 10;
        if (cause == "identity") active["entryOperation"] = "entry.different";
        var entry = first with { BaseRev = 1, CommitId = "entry", Kind = cause == "kind" ? "reward" : "transition",
            OperationId = "entry.test", Data = data.ToString(Formatting.None) };
        Assert.Equal("confirmed", store.Commit(entry, () => true).Status);
        if (cause == "history") Directory.CreateDirectory(Path.Combine(Saves, ".history", Run));
        if (cause == "checkpoint") Directory.CreateDirectory(Path.GetDirectoryName(Checkpoint(Saves)));
        if (cause == "tombstone") File.WriteAllText(Path.Combine(Saves, Run + ".tombstone"), "retired");
        if (cause == "backup") File.Delete(Path.Combine(Saves, ".history", Slot, first.SaveId + ".1.json"));
        return store.Read(Slot);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void OnlyAnUnconsumedChildFirstWriteAllowsAColdEntryRefund(bool consumed)
    {
        var entry = InterruptedEntry(null, true);
        var child = Game();
        child["ext"]["bookRun"] = entry.BusinessData()["ext"]["wastelandRecruit"]["active"].DeepClone();
        var create = new JsonSaveRequest(Run, JsonSaveStore.NewSaveId(), 0, "child", "create", "enter", 1,
            "", child.ToString(Formatting.None));
        using (var stop = new InterruptedFirstWrite())
        {
            if (!consumed) store.MoveForTests = stop.Stop;
            Assert.Equal(consumed ? "confirmed" : "unknown", store.Create(create, () => true).Status);
            Assert.True(archive.CloseJsonStore(10000));
            if (consumed) File.Delete(Child);
            else Assert.True(File.Exists(stop.Source));
        }
        Open();
        if (consumed)
        {
            Assert.Equal("primary_missing", Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0)).Message);
            Assert.Equal(entry, store.Read(Slot));
            return;
        }
        var refunded = archive.AdmitJsonSlot(Slot, 0);
        Assert.Equal(3, refunded.Rev);
        Assert.Equal(125, (int)refunded.BusinessData()["0"][2]);
        Assert.Null(refunded.BusinessData()["ext"]["wastelandRecruit"]["active"]);
        Assert.False(Directory.Exists(Path.Combine(Saves, ".history", Run)));
        Assert.Equal(refunded, archive.AdmitJsonSlot(Slot, 0));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void ColdStartRefundsOnlyTheProvenFirstEntryAndAdvancesBothRevisionsOnce(bool paid)
    {
        var entry = InterruptedEntry(null, paid);
        Assert.Equal(entry, archive.PreviewJsonSlot(Slot).Current);
        Assert.Throws<FileNotFoundException>(() => archive.InspectJsonSlot(Slot));
        Assert.Equal(entry, store.Read(Slot));
        var restored = archive.AdmitJsonSlot(Slot, 0);
        Assert.Equal(3, restored.Rev);
        Assert.Equal(entry.SaveId, restored.SaveId);
        var data = restored.BusinessData();
        Assert.Equal(125, (int)data["0"][2]);
        Assert.Null(data["ext"][paid ? "wastelandRecruit" : "bookshelf"]["active"]);
        Assert.Equal(37, (int)data["ext"]["future"]);
        Assert.Equal(2, (int)data["ext"]["rewardInbox"]["commitRevision"]);
        Assert.Equal("refund.entry.test", (string)data["ext"]["rewardInbox"]["lastCommit"]["operationId"]);
        Assert.Equal(entry, store.ListHistory(restored)[0]);
        Assert.True(archive.CloseJsonStore(10000));
        Open();
        Assert.Equal(restored, archive.AdmitJsonSlot(Slot, 0));
        Assert.False(File.Exists(Child));
    }

    [Theory]
    [InlineData("money")]
    [InlineData("cost")]
    [InlineData("reloaded")]
    [InlineData("identity")]
    [InlineData("kind")]
    [InlineData("reward")]
    [InlineData("history")]
    [InlineData("checkpoint")]
    [InlineData("tombstone")]
    [InlineData("backup")]
    public void IncompleteEntryEvidenceNeverRefundsOrErasesAnActiveRole(string cause)
    {
        var entry = InterruptedEntry(cause, true);
        Assert.NotNull(Record.Exception(() => archive.AdmitJsonSlot(Slot, 0)));
        Assert.Equal(entry, store.Read(Slot));
    }

    [Fact]
    public void AbandoningAnInProgressChildRequiresTheMatchingReceiptWithoutAResultRewrite()
    {
        var active = Pair();
        foreach (string book in new[] { "wasteland-recruit", "repair-campus", "lee-trial", "cowboy-test", "cf6-sting" })
        {
            active["bookId"] = book;
            var child = Game();
            child["ext"]["bookRun"] = active.DeepClone();
            var receipt = new JObject { ["bookId"] = book, ["runId"] = Run,
                ["routeId"] = "type61", ["outcome"] = "abandoned" };
            JsonRole.VerifySettlement(Slot, receipt, child);
            receipt["outcome"] = "victory";
            Assert.Throws<InvalidDataException>(() => JsonRole.VerifySettlement(Slot, receipt, child));
            receipt["outcome"] = "abandoned";
            receipt["runId"] = "other";
            Assert.Throws<InvalidDataException>(() => JsonRole.VerifySettlement(Slot, receipt, child));
        }
    }

    [Fact]
    public void OnlyLegacyV1FirstEntryCanNormalizeTheChildClockAndTheOriginalRemainsIntact()
    {
        var active = Pair();
        active["bookId"] = "cowboy-test";
        active.Remove("routeId");
        active["v"] = 1;
        var parent = Game();
        parent["ext"]["bookshelf"] = new JObject { ["active"] = active };
        Write(OldJson, parent);
        var saved = (JObject)active.DeepClone();
        var child = Game();
        child["ext"]["bookRun"] = saved;
        saved["startedAt"] = 2255;
        saved["started"] = true;
        saved["clockVersion"] = 1;
        saved["playTimeMs"] = 50;
        Assert.Throws<InvalidDataException>(() => JsonRole.Verify(active, child));
        Write(OldChild, child);
        var original = File.ReadAllBytes(OldChild);
        archive.AdmitJsonSlot(Slot, 0);
        Assert.Equal(2111, (long)store.Read(Run).BusinessData()["ext"]["bookRun"]["startedAt"]);
        Assert.Contains(Directory.GetFiles(Path.Combine(Saves, ".legacy-originals", Run), "*.bak"),
            file => File.ReadAllBytes(file).SequenceEqual(original));
    }

    [Fact]
    public void WastelandGrowthCanChangeOnlyOnOutcomeAndNeverReplacesIdentity()
    {
        var active = JObject.Parse(@"{'bookId':'wasteland-recruit','seed':21,'startedAt':23,'route':['stage'],
            'actor':{'name':'actor','level':1,'experience':11},'outcome':'active'}");
        var child = Game();
        var saved = (JObject)active.DeepClone();
        child["ext"]["bookRun"] = saved;
        saved["actor"]["level"] = 20;
        saved["actor"]["experience"] = 134;
        Assert.Throws<InvalidDataException>(() => JsonRole.Verify(active, child));
        saved["outcome"] = "victory";
        Assert.Equal(saved, JsonRole.Verify(active, child));
        saved["actor"]["level"] = 21;
        Assert.Throws<InvalidDataException>(() => JsonRole.Verify(active, child));
        saved["actor"]["level"] = 20;
        saved["actor"]["experience"] = -1;
        Assert.Throws<InvalidDataException>(() => JsonRole.Verify(active, child));
        saved["actor"]["experience"] = 134;
        saved["actor"]["name"] = "other";
        Assert.Throws<InvalidDataException>(() => JsonRole.Verify(active, child));
    }

    private string Child => Path.Combine(Saves, Run + ".json");
    private string Checkpoint(string directory) => Path.Combine(directory, "book-checkpoints", Run, "A03.ckpt");
    private JObject Pair()
    {
        var active = new JObject { ["bookId"] = "cf6-sting", ["slot"] = Run, ["originSlot"] = Slot,
            ["routeId"] = "type61", ["seed"] = 912, ["startedAt"] = 2111, ["outcome"] = "active" };
        var parent = Game();
        parent["ext"]["bookshelf"] = new JObject { ["active"] = active };
        Write(OldJson, parent);
        var child = Game(24);
        child["ext"]["bookRun"] = active.DeepClone();
        Write(OldChild, child);
        return active;
    }

    [Theory]
    [InlineData("fp")]
    [InlineData("es")]
    [InlineData("other_field")]
    [InlineData("drop_state")]
    [InlineData("bad_drop_state")]
    [InlineData("different_clock")]
    [InlineData("wrong_total")]
    [InlineData("regression")]
    [InlineData("fraction")]
    [InlineData("backend_mismatch")]
    [InlineData("terminal")]
    [InlineData("no_checkpoint")]
    [InlineData("no_enrollment")]
    public void LegacyActiveCf6OnlyAcceptsSameFlushSolKillGrowth(string scenario)
    {
        var active = Pair();
        var parent = JObject.Parse(File.ReadAllText(OldJson));
        parent["ext"]["bookshelf"]["active"]["v"] = 1;
        Write(OldJson, parent);
        var shadow = JObject.Parse(File.ReadAllText(OldChild));
        var run = shadow["ext"]["bookRun"];
        run["started"] = true;
        run["v"] = run["clockVersion"] = 1;
        run["playTimeMs"] = 300;
        if (scenario == "terminal") run["outcome"] = "victory";
        shadow["others"] = new JObject { ["击杀统计"] = new JObject
        {
            ["total"] = 0, ["byType"] = new JObject(), ["dropPRD"] = new JObject()
        }};
        var sol = (JObject)shadow.DeepClone();
        var stats = sol["others"]["击杀统计"];
        stats["total"] = 8.0;
        stats["byType"]["敌人-CF6普通男僵尸"] = 8.0;
        switch (scenario)
        {
            case "other_field": sol["0"][4] = 999; break;
            case "drop_state": stats["dropPRD"]["item"] = 1; break;
            case "bad_drop_state": stats["dropPRD"]["item"] = -1; break;
            case "different_clock": sol["lastSaved"] = "2026-01-01 00:00:01"; break;
            case "wrong_total": stats["total"] = 9; break;
            case "regression":
                shadow["others"]["击杀统计"]["total"] = 1;
                shadow["others"]["击杀统计"]["byType"]["other"] = 1;
                break;
            case "fraction": stats["byType"]["敌人-CF6普通男僵尸"] = stats["total"] = 8.5; break;
        }
        bool es = scenario == "es";
        string directory = es ? Path.Combine(Profile, "saves") : Legacy;
        string jsonFile = Path.Combine(directory, Run + ".json");
        if (es) File.Delete(OldChild);
        string solFile = Path.Combine(Path.GetDirectoryName(SolPath(es || scenario == "backend_mismatch")), Run + ".sol");
        Write(jsonFile, shadow);
        Write(solFile, new JObject { ["test"] = sol });
        if (scenario != "no_checkpoint") StageCheckpoint(directory, active, 24);
        if (scenario == "no_enrollment")
        {
            Assert.Throws<InvalidDataException>(() => archive.LegacyImporter.Preview(store, Run));
            return;
        }
        if (scenario is not ("fp" or "es" or "drop_state" or "no_checkpoint"))
        {
            var ex = Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0));
            Assert.Equal("cf6_progress_conflict", ex.Message);
            Assert.True(LegacySaveImporter.TryGetBookConflict(ex, out var info));
            Assert.Equal("cf6_progress_conflict", info.Code);
            Assert.Equal(Slot, info.OriginSlot);
            Assert.Equal(Run, info.RunSlot);
            Assert.Equal("cf6-sting", info.BookId);
            Assert.Equal("type61", info.RouteId);
            Assert.False(File.Exists(Child));
            Assert.False(File.Exists(Primary));
            return;
        }
        var hashes = new[] { Hash(jsonFile), Hash(solFile) };
        var head = archive.AdmitJsonSlot(Slot, 0);
        var child = store.Read(Run);
        Assert.Equal(8, (int)child.BusinessData()["others"]["击杀统计"]["total"]);
        Assert.Equal(8, (int)child.BusinessData()["others"]["击杀统计"]["byType"]["敌人-CF6普通男僵尸"]);
        if (scenario == "drop_state")
            Assert.Equal(1, (int)child.BusinessData()["others"]["击杀统计"]["dropPRD"]["item"]);
        Assert.Equal(24, (int)child.BusinessData()["0"][4]);
        Assert.Equal(hashes, new[] { Hash(jsonFile), Hash(solFile) });
        foreach (string hash in hashes) Assert.Equal(hash, Hash(Path.Combine(Saves, ".legacy-originals", Run, hash + ".bak")));
        Assert.True(archive.CloseJsonStore(10000));
        Open();
        Assert.Equal(head, archive.AdmitJsonSlot(Slot, 0));
        Assert.Equal(child, archive.InspectJsonRun(Slot, Run));
        Write(jsonFile, Game(321));
        Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0));
    }

    private void StageCheckpoint(string directory, JObject active, int xp)
    {
        var game = Game(xp);
        var run = (JObject)active.DeepClone();
        run["started"] = true;
        run["clockVersion"] = 1;
        run["playTimeMs"] = 233;
        game["ext"]["bookRun"] = run;
        var body = new JObject { ["snapshot"] = game, ["entry"] = new JObject
        {
            ["v"] = 1, ["mapId"] = "A03", ["resources"] = new JObject
                { ["hp"] = 21, ["mp"] = 4, ["hpMax"] = 300, ["mpMax"] = 100 },
            ["taurusActive"] = false, ["cooldowns"] = new JArray(), ["emergency"] = JValue.CreateNull()
        } };
        Assert.True(new Cf6CheckpointStore(directory).Capture(active, body));
    }

    [Theory]
    [InlineData("ext")]
    [InlineData("infrastructure")]
    [InlineData("inventory.装备栏")]
    [InlineData("collection.材料")]
    [InlineData("collection.情报")]
    [InlineData("tasks.tasks_finished")]
    [InlineData("tasks.task_chains_progress")]
    [InlineData("others")]
    [InlineData("others.击杀统计")]
    [InlineData("others.击杀统计.byType")]
    [InlineData("others.击杀统计.dropPRD")]
    [InlineData("ext.stageAdmissionPending")]
    [InlineData("ext.一次性领取")]
    [InlineData("ext.宠物购买次数")]
    [InlineData("ext.成就")]
    [InlineData("ext.成就.base")]
    [InlineData("ext.成就.cnt")]
    [InlineData("ext.成就.unl")]
    [InlineData("ext.成就.claimed")]
    [InlineData("ext.stageHistory.stages")]
    [InlineData("ext.meridians.nodes")]
    [InlineData("pets.宠物信息[0][5]")]
    [InlineData("4[0][0][19]")]
    [InlineData("4[0][0][19].装备托管.slots")]
    public void LegacyMapsOnlyRepairEmptyArrays(string key)
    {
        var data = Game();
        data["others"] = JObject.Parse("{'击杀统计':{'total':0,'byType':{},'dropPRD':{}}}");
        data["ext"] = JObject.Parse("{'stageAdmissionPending':{},'一次性领取':{},'宠物购买次数':{},"
            + "'成就':{'v':1,'base':{},'cnt':{},'unl':{},'claimed':{}},"
            + "'stageHistory':{'version':1,'stages':{}},'meridians':{'v':1,'nodes':{}}}");
        data["pets"]["宠物信息"][0] = new JArray(21, 1, 200, 0, 0, new JObject());
        var merc = new JArray(12);
        while (merc.Count < 19) merc.Add(JValue.CreateNull());
        merc.Add(JObject.Parse("{'装备托管':{'version':1,'slots':{}}}"));
        ((JArray)data["4"][0]).Add(merc);
        data["4"][1] = 1;
        data.SelectToken(key).Replace(new JArray(37));
        Write(OldJson, data);
        var before = File.ReadAllBytes(OldJson);
        Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0));
        Assert.Equal(before, File.ReadAllBytes(OldJson));
        data.SelectToken(key).Replace(new JArray());
        Assert.False(SaveMigrator.ValidateResolvedSnapshot(data));
        Write(OldJson, data);
        var result = archive.AdmitJsonSlot(Slot, 0).BusinessData();
        Assert.IsType<JObject>(result.SelectToken(key));
    }

    [Fact]
    public void OnlyOwnedMapFieldsAndEmptyPetAttributesAreConverted()
    {
        var data = Game();
        const string future = "{'成就':{'v':5,'unl':[]},'meridians':{'v':2,'nodes':[]},"
            + "'stageHistory':{'version':3,'stages':[]},'unknown':{'base':[]}}";
        data["ext"] = JObject.Parse(future);
        data["pets"]["宠物信息"][0] = new JArray(16, 2, 200, 0, 0, 327);
        Write(OldJson, data);
        var result = archive.AdmitJsonSlot(Slot, 0).BusinessData();
        Assert.True(JToken.DeepEquals(JObject.Parse(future), result["ext"]));
        Assert.Equal(327, (int)result["pets"]["宠物信息"][0][5]);
        Assert.Empty((JArray)result["pets"]["宠物信息"][1]);
    }

    [Fact]
    public void NamedMapRecoveryPrecedesLegacyMirrorComparison()
    {
        var data = Game();
        data["ext"]["成就"] = JObject.Parse("{'cnt':[]}");
        data["pets"]["宠物信息"][0] = new JArray(16, 2, 200, 0, 0, new JArray());
        var so = new JObject { ["test"] = data, ["战宠"] = data["pets"]["宠物信息"].DeepClone() };
        so["战宠"][0][5] = new JObject();
        LegacySaveImporter.NormalizeMaps(data, so);
        Assert.True(SaveMigrator.TryNormalizeFlushed(so));
        Assert.IsType<JObject>(data["ext"]["成就"]["cnt"]);
        Assert.IsType<JObject>(data["pets"]["宠物信息"][0][5]);
    }

    [Theory]
    [InlineData("{'v':1,'batches':[{'batchId':'kept'}],'migrations':{}}", true)]
    [InlineData("{'v':1,'batches':{'unknown':1}}", false)]
    [InlineData("{'v':2,'storeId':'s','sequence':0,'commitRevision':0,'entries':{},'legacy':{'v':1,'batches':[]}}", true)]
    [InlineData("{'v':2,'storeId':'s','sequence':0,'commitRevision':0,'entries':{},'legacy':{'v':1,'batches':[1]}}", false)]
    [InlineData("{'v':2,'storeId':'s','sequence':0,'commitRevision':0,'entries':{},'legacy':{'v':3}}", false)]
    [InlineData("{'v':99,'opaque':42}", false)]
    public void RewardVersionGateDoesNotDropOpaqueReceiptsOrUnclaimedBatches(string raw, bool accepted)
    {
        var data = Game();
        var inbox = JObject.Parse(raw);
        data["ext"]["rewardInbox"] = inbox;
        Write(OldJson, data);
        var before = File.ReadAllBytes(OldJson);
        if (accepted)
        {
            var result = archive.AdmitJsonSlot(Slot, 0).BusinessData();
            if ((int)inbox["v"] == 2 && inbox["entries"] is JObject { Count: 0 }) inbox["entries"] = new JArray();
            Assert.True(JToken.DeepEquals(inbox, result["ext"]["rewardInbox"]));
        }
        else
        {
            Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0));
            Assert.Equal(before, File.ReadAllBytes(OldJson));
        }
    }

    [Theory]
    [InlineData(false, 42)]
    [InlineData(true, 0)]
    public void LegacyMainProgressFillsOnlyTheMissingKey(bool explicitZero, int expected)
    {
        var game = Game();
        game["3"] = 42;
        var tasks = new JObject { ["future"] = "opaque" };
        if (explicitZero) tasks["主线"] = 0;
        game["tasks"]["task_chains_progress"] = tasks;
        Write(OldJson, game);
        var progress = archive.AdmitJsonSlot(Slot, 0).BusinessData()["tasks"]["task_chains_progress"];
        Assert.Equal(expected, (int)progress["主线"]);
        Assert.Equal("opaque", (string)progress["future"]);
    }

    [Theory]
    [InlineData("tasks")]
    [InlineData("pets")]
    [InlineData("shop")]
    [InlineData("purchase")]
    [InlineData("bothInvalid")]
    [InlineData("unreadableTask")]
    [InlineData("finished")]
    [InlineData("chains")]
    [InlineData("petSlot")]
    [InlineData("petHole")]
    [InlineData("limitConflict")]
    public void FlushedV3NeverReplacesLostOrUnknownFieldsWithEmptyDefaults(string fault)
    {
        string path = Sol();
        var raw = JObject.Parse(File.ReadAllText(path));
        var role = (JObject)raw["test"];
        var lost = new JObject { ["receiptA"] = 1 };
        switch (fault)
        {
            case "tasks": case "pets": case "shop": role.Remove(fault); break;
            case "purchase": role["shop"]["商城已购买物品"] = lost; break;
            case "bothInvalid": raw["商城已购买物品"] = role["shop"]["商城已购买物品"] = lost; break;
            case "unreadableTask": role["tasks"]["tasks_to_do"] = new JArray(new JObject { ["id"] = 4 }, lost); break;
            case "finished": role["tasks"]["tasks_finished"] = lost; break;
            case "chains": role["tasks"]["task_chains_progress"] = new JObject { ["主线"] = "bad" }; break;
            case "petSlot": role["pets"]["宠物信息"][2] = lost; break;
            case "petHole": role["pets"]["宠物信息"] = new JObject { ["2"] = new JArray(45, 6) }; break;
            case "limitConflict": raw["宠物领养限制"] = 99; break;
        }
        Write(path, raw);
        var hash = Hash(path);
        Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0));
        Assert.False(File.Exists(Primary));
        Assert.Equal(hash, Hash(path));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void SolTaskCorrectionsAndDictionaryIdsDoNotChangeRealProgressOrDisagreeWithJson(bool peer)
    {
        var path = Sol();
        var raw = JObject.Parse(File.ReadAllText(path));
        var role = (JObject)raw["test"];
        var finished = new JObject { ["54"] = null, ["55"] = 1, ["2147483648"] = 2, ["__dictUID"] = -3 };
        role["tasks"]["tasks_finished"] = finished;
        raw["tasks_finished"] = new JObject { ["55"] = 1, ["2147483648"] = 2 };
        role["tasks"]["task_chains_progress"] = new JObject { ["主线"] = 4, ["__dictUID"] = -4 };
        role["tasks"]["tasks_to_do"] = new JObject { ["__dictUID"] = -5 };
        role["shop"]["商城购物车"] = new JObject { ["__dictUID"] = -6, ["0"] = "kept" };
        role["inventory"]["装备栏"]["__dictUID"] = -8;
        role["pets"]["宠物信息"][0] = new JObject { ["__dictUID"] = -9 };
        role["ext"]["__dictUID"] = -11;
        Write(path, raw);
        string hash = Hash(path);
        if (peer)
        {
            var other = Game();
            other["tasks"]["tasks_finished"] = raw["tasks_finished"].DeepClone();
            other["tasks"]["task_chains_progress"] = new JObject { ["主线"] = 4, ["__dictUID"] = -94 };
            other["shop"]["商城购物车"] = new JArray("kept");
            other["ext"]["__dictUID"] = -11;
            Write(Peer, other);
        }
        var result = archive.AdmitJsonSlot(Slot, 0).BusinessData();
        Assert.True(JToken.DeepEquals(raw["tasks_finished"], result["tasks"]["tasks_finished"]));
        Assert.Null(result["tasks"]["task_chains_progress"]["__dictUID"]);
        Assert.Empty((JObject)result["inventory"]["装备栏"]);
        Assert.Equal(-11, (int)result["ext"]["__dictUID"]);
        Assert.Equal("kept", (string)result["shop"]["商城购物车"][0]);
        Assert.Equal(hash, Hash(path));
    }

    [Fact]
    public void FlushedV3CanSupplyOneMirrorAndKeepIndexedDataAndUnknownFields()
    {
        string path = Sol();
        var raw = JObject.Parse(File.ReadAllText(path));
        var role = (JObject)raw["test"];
        role.Remove("shop");
        raw["商城已购买物品"] = new JObject { ["0"] = "item" };
        raw["商城购物车"] = new JObject();
        role["tasks"]["tasks_to_do"] = new JObject { ["id"] = 7, ["stages"] = new JObject() };
        role["tasks"]["future"] = "keep";
        role["pets"]["宠物信息"] = new JObject { ["0"] = new JObject(), ["1"] = new JArray(45, 6) };
        Write(path, raw);
        var result = archive.AdmitJsonSlot(Slot, 0).BusinessData();
        Assert.Equal("item", (string)result["shop"]["商城已购买物品"][0]);
        Assert.Empty((JArray)result["shop"]["商城购物车"]);
        Assert.Equal("keep", (string)result["tasks"]["future"]);
        Assert.Equal(7, (int)result["tasks"]["tasks_to_do"][0]["id"]);
        Assert.Equal(45, (int)result["pets"]["宠物信息"][1][0]);
    }

    [Theory]
    [InlineData("4")]
    [InlineData("not-a-version")]
    [InlineData("1.5")]
    public void UnsupportedDrugInventoryLeavesTheLegacyRoleUntouched(string version)
    {
        var game = Game();
        game["ext"]["drugLoadout"] = new JObject { ["version"] = version };
        Write(OldJson, game);
        var before = File.ReadAllBytes(OldJson);
        Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0));
        Assert.Equal(before, File.ReadAllBytes(OldJson));
        Assert.False(Directory.Exists(Path.Combine(Saves, ".history")));
    }

    [Theory]
    [InlineData("seed")]
    [InlineData("slot")]
    [InlineData("bookId")]
    [InlineData("routeId")]
    [InlineData("originSlot")]
    [InlineData("startedAt")]
    [InlineData("missing_child")]
    [InlineData("receipt")]
    [InlineData("checkpoint")]
    [InlineData("bad_checkpoint")]
    public void AnyGroupConflictRejectsAdmissionBeforePublishingEitherRole(string cause)
    {
        var active = Pair();
        if (cause == "missing_child") File.Delete(OldChild);
        else if (cause == "receipt")
        {
            var parent = JObject.Parse(File.ReadAllText(OldJson));
            parent["ext"]["bookshelf"]["lastRun"] = Run;
            Write(OldJson, parent);
        }
        else if (cause == "checkpoint")
        {
            StageCheckpoint(Legacy, active, 20);
            StageCheckpoint(Path.Combine(Profile, "saves"), active, 21);
        }
        else if (cause == "bad_checkpoint")
        {
            StageCheckpoint(Legacy, active, 20);
            File.WriteAllText(Checkpoint(Legacy), "{}");
        }
        else
        {
            var child = JObject.Parse(File.ReadAllText(OldChild));
            child["ext"]["bookRun"][cause] = "foreign";
            Write(OldChild, child);
        }
        var before = File.ReadAllBytes(OldJson);
        Assert.NotNull(Record.Exception(() => archive.AdmitJsonSlot(Slot, 0)));
        Assert.Throws<InvalidOperationException>(() => archive.BindJsonSlot(Slot, 1));
        Assert.Equal(before, File.ReadAllBytes(OldJson));
        Assert.False(Directory.Exists(Path.Combine(Saves, ".history")));
    }

    [Theory]
    [InlineData(true, true)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(false, false)]
    public void ImportedMapIsIndependentButOldPeerDriftRemainsFenced(bool peer, bool missing)
    {
        var enrolled = Pair();
        string old = peer ? Path.Combine(Profile, "saves") : Legacy;
        StageCheckpoint(old, enrolled, 17);
        var expected = File.ReadAllBytes(Checkpoint(old));
        var parent = archive.AdmitJsonSlot(Slot, 0);
        var child = store.Read(Run);
        var copy = Path.Combine(Saves, ".legacy-originals", Run,
            Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(expected)) + ".bak");
        Assert.Equal(expected, File.ReadAllBytes(copy));
        var maps = new Cf6CheckpointStore(Saves);
        Assert.True(maps.Capture(enrolled, Cf6CheckpointStoreTests.Entry(enrolled, "A06")));
        if (missing) File.Delete(Checkpoint(Saves));
        else File.WriteAllText(Checkpoint(Saves), "{}");
        Assert.True(archive.CloseJsonStore(10000));
        Open();
        Assert.Equal(parent, archive.AdmitJsonSlot(Slot, 0));
        Assert.Equal(child, archive.InspectJsonRun(Slot, Run));
        Assert.Equal(new[] { "A06" }, maps.List(enrolled).Values<string>());
        Assert.Equal(missing, !File.Exists(Checkpoint(Saves)));
        if (!missing) Assert.Equal("{}", File.ReadAllText(Checkpoint(Saves)));
        Assert.Equal(expected, File.ReadAllBytes(Checkpoint(old)));
        File.WriteAllText(Checkpoint(old), "changed");
        Assert.NotNull(Record.Exception(() => archive.AdmitJsonSlot(Slot, 0)));
        File.Delete(Checkpoint(old));
        Assert.Equal(parent, archive.AdmitJsonSlot(Slot, 0));
        File.WriteAllText(copy, "lost");
        Assert.NotNull(Record.Exception(() => archive.AdmitJsonSlot(Slot, 0)));
    }

    [Theory]
    [InlineData("plain")]
    [InlineData("trial")]
    [InlineData("cf6")]
    [InlineData("wasteland")]
    [InlineData("reward")]
    [InlineData("victory")]
    [InlineData("unknown")]
    [InlineData("ambiguous")]
    [InlineData("history")]
    [InlineData("originals")]
    [InlineData("checkpoint")]
    [InlineData("bad_time")]
    [InlineData("amf_zero")]
    [InlineData("bool")]
    [InlineData("fractional")]
    [InlineData("numeric_text")]
    public void OnlyAnUnusedLegacyAbandonmentCanLoseItsCleanupCursor(string kind)
    {
        var image = Game();
        var receipt = new JObject { ["runId"] = Run, ["outcome"] = kind == "victory" ? "victory" : "abandoned",
            ["bookId"] = kind switch { "cf6" => "cf6-sting", "wasteland" => "wasteland-recruit",
                "unknown" => "other", "trial" => "lee-trial", _ => "repair-campus" },
            ["sp"] = kind == "reward" ? 1 : 0, ["reason"] = kind == "trial" ? "debug" : "incomplete",
            ["elapsedMs"] = 0, ["completedAt"] = kind == "bad_time" ? -1 : 1700000000123L, ["debug"] = kind == "trial" };
        if (kind == "amf_zero") receipt["sp"] = 0.0;
        if (kind == "bool") receipt["sp"] = false;
        if (kind == "fractional") receipt["sp"] = 0.5;
        if (kind == "numeric_text") receipt["sp"] = "0";
        string key = kind == "wasteland" ? "wastelandRecruit" : "bookshelf";
        var state = new JObject { ["active"] = JValue.CreateNull(), ["lastRun"] = Run };
        if (kind == "trial") state["lastTrialRecord"] = receipt;
        else if (kind == "cf6")
        {
            receipt["routeId"] = "type61";
            state["routes"] = new JObject { ["type61"] = new JObject { ["history"] = new JArray(receipt) } };
        }
        else state["history"] = new JArray(receipt);
        if (kind == "ambiguous") state["lastTrialRecord"] = receipt.DeepClone();
        if (kind == "history") Write(Path.Combine(Saves, ".history", Run, new string('a', 32) + ".1.json"), Game());
        if (kind == "originals") Directory.CreateDirectory(Path.Combine(Saves, ".legacy-originals", Run));
        if (kind == "checkpoint") Write(Checkpoint(Legacy), new JObject());
        image["ext"][key] = state;
        Write(OldJson, image);
        var before = File.ReadAllBytes(OldJson);
        if (kind is "plain" or "trial" or "cf6" or "wasteland" or "amf_zero")
        {
            var admitted = archive.AdmitJsonSlot(Slot, 0);
            Assert.True(state.Remove("lastRun"));
            var data = admitted.BusinessData();
            Assert.True(JToken.DeepEquals(state, data["ext"][key]));
            Assert.True(JToken.DeepEquals(image["0"], data["0"]));
            Assert.True(archive.CloseJsonStore(10000));
            Open();
            Assert.Equal(admitted, archive.AdmitJsonSlot(Slot, 0));
        }
        else
        {
            Assert.NotNull(Record.Exception(() => archive.AdmitJsonSlot(Slot, 0)));
            Assert.False(File.Exists(Primary));
        }
        Assert.False(File.Exists(Path.Combine(Saves, Run + ".json")));
        Assert.False(File.Exists(OldChild));
        Assert.Equal(before, File.ReadAllBytes(OldJson));
    }

    [Theory]
    [InlineData("bookshelf", false)]
    [InlineData("wastelandRecruit", false)]
    [InlineData("bookshelf", true)]
    [InlineData("wastelandRecruit", true)]
    public async Task FirstEditAndUndoPreserveAdmittedHistory(string key, bool webNumber)
    {
        var data = Game(123);
        var record = new JObject
        {
            ["runId"] = Run, ["outcome"] = "abandoned", ["reason"] = "incomplete",
            ["bookId"] = key == "bookshelf" ? "repair-campus" : "wasteland-recruit",
            ["sp"] = 0, ["elapsedMs"] = 0, ["completedAt"] = 1700000000123L
        };
        if (webNumber) record["sp"] = 0.0;
        data["ext"][key] = new JObject { ["history"] = new JArray(record), ["lastRun"] = Run };
        Write(OldJson, data);
        var bytes = File.ReadAllBytes(OldJson);
        var preview = await Maintain("load");
        string token = (string)preview["saveToken"];
        var edit = JObject.Parse((string)preview["data"]);
        edit["0"][4] = 456;
        var row = edit["ext"][key]["history"][0];
        // Source was a Number. Editing a different field can serialize 0.0 as 0.
        foreach (var forged in new JToken[] { 1, false, "0", 0.5 })
        {
            row["sp"] = forged;
            Assert.Equal("book_history_changed",
                Assert.Throws<InvalidDataException>(() => archive.ApplyJsonEdit(Slot, token, edit.ToString())).Message);
            Assert.False(File.Exists(Primary));
        }
        row["sp"] = 0;
        var saved = await Maintain("save", token: token, data: edit.ToString());
        Assert.True((bool)saved["success"], (string)saved["error"]);
        void Verify(JsonSaveSnapshot image, int xp)
        {
            var role = image.BusinessData();
            Assert.Equal(xp, (int)role["0"][4]);
            Assert.Equal(37, (int)role["ext"]["future"]);
            Assert.Null(role["ext"][key]["lastRun"]);
            Assert.True(JToken.DeepEquals(data["ext"][key]["history"], role["ext"][key]["history"]));
        }
        Assert.True(archive.CloseJsonStore(10000));
        Open();
        Verify(archive.AdmitJsonSlot(Slot, 0), 456);
        Assert.True(archive.CloseJsonStore(10000));
        Open();
        Assert.True((bool)(await Maintain("undo_edit", token: (string)saved["saveToken"]))["success"]);
        Assert.True(archive.CloseJsonStore(10000));
        Open();
        Verify(archive.AdmitJsonSlot(Slot, 0), 123);
        Assert.False(File.Exists(Path.Combine(Saves, Run + ".json")));
        Assert.Equal(bytes, File.ReadAllBytes(OldJson));
    }

    [Fact]
    public void AdmittedParentAndChildStayAvailableWhenOneLocalMapIsCorrupt()
    {
        var enrolled = Pair();
        var admitted = archive.AdmitJsonSlot(Slot, 0);
        var checkpoints = new Cf6CheckpointStore(Saves);
        var a06 = Cf6CheckpointStoreTests.Entry(enrolled, "A06");
        Assert.True(checkpoints.Capture(enrolled, a06));
        string a07 = Path.Combine(Saves, "book-checkpoints", Run, "A07.ckpt");
        File.WriteAllText(a07, "{}");
        Assert.True(archive.CloseJsonStore(10000));
        Open();
        Assert.Equal(admitted, archive.AdmitJsonSlot(Slot, 0));
        Assert.Equal(admitted, archive.InspectJsonSlot(Slot));
        Assert.Equal(Run, archive.InspectJsonRun(Slot, Run).Slot);
        Assert.Equal(new[] { "A06" }, checkpoints.List(enrolled).Values<string>());
        Assert.True(JToken.DeepEquals(a06, checkpoints.Read(enrolled, "A06")));
        Assert.Throws<InvalidDataException>(() => checkpoints.Read(enrolled, "A07"));
        Assert.True(checkpoints.Capture(enrolled, Cf6CheckpointStoreTests.Entry(enrolled, "A08")));
        Assert.Equal("{}", File.ReadAllText(a07));
    }

    [Fact]
    public void InterruptedGroupImportReusesVerifiedChildAndCheckpointOnlyThroughTheParent()
    {
        var active = Pair();
        var peer = Path.Combine(Profile, "saves");
        StageCheckpoint(peer, active, 19);
        var before = File.ReadAllBytes(OldJson);
        store.MoveForTests = (tmp, target) =>
        {
            if (target == Primary) throw new IOException("parent blocked");
            File.Move(tmp, target);
        };
        Assert.NotNull(Record.Exception(() => archive.AdmitJsonSlot(Slot, 0)));
        Assert.Equal(before, File.ReadAllBytes(OldJson));
        Assert.Throws<InvalidOperationException>(() => archive.BindJsonSlot(Slot, 1));
        var child = store.Read(Run);
        Assert.Equal(File.ReadAllBytes(Checkpoint(peer)), File.ReadAllBytes(Checkpoint(Saves)));
        Assert.True(archive.CloseJsonStore(10000));
        Open();
        Assert.NotNull(Record.Exception(() => archive.AdmitJsonSlot(Run, 0)));
        Assert.Equal(1, archive.AdmitJsonSlot(Slot, 0).Rev);
        Assert.Equal(child, store.Read(Run));
        File.WriteAllText(Checkpoint(peer), "advanced");
        Assert.NotNull(Record.Exception(() => archive.AdmitJsonSlot(Slot, 0)));
    }

    [Fact]
    public void SourceBytesPreserveStringsAndRejectPartialOrAmbiguousObjects()
    {
        const string value = "2025-07-14T09:08:07.120+05:30";
        var bytes = System.Text.Encoding.UTF8.GetBytes("{\"test\":{\"ext\":{\"text\":\"" + value + "\"}}}");
        var token = JsonSaveSnapshot.ParseBusinessBytes(bytes)["test"]["ext"]["text"];
        Assert.Equal(JTokenType.String, token.Type);
        Assert.Equal(value, (string)token);
        foreach (var invalid in new[] { """{"a":1,"a":2}""", "{} {}", """{"_store":1}""", "[]", """{"a":""" })
            Assert.NotNull(Record.Exception(() =>
                JsonSaveSnapshot.ParseBusinessBytes(System.Text.Encoding.UTF8.GetBytes(invalid))));
        Assert.Throws<System.Text.DecoderFallbackException>(() =>
            JsonSaveSnapshot.ParseBusinessBytes(new byte[] { 0x7B, 0x22, 0xC0, 0x22, 0x3A, 0x31, 0x7D }));
    }

    [Theory]
    [InlineData("9007199254740991.0", "9007199254740990.0", false)]
    [InlineData("9007199254740991.0", "9007199254740991", true)]
    [InlineData("9007199254740992.0", "9007199254740993", false)]
    [InlineData("1.1250000000000002", "1.125", false)]
    [InlineData("1.1250000000000002", "1.1250000000000002", true)]
    [InlineData("0", "-0.0", true)]
    [InlineData("0.0", "false", false)]
    public void TwoWritersMustAgreeOnTheExactNumber(string left, string right, bool equal)
    {
        var a = JToken.Parse(left);
        var b = JToken.Parse(right);
        Assert.Equal(equal, JsonSaveSnapshot.SameValue(a,b));
        Assert.Equal(equal, JsonSaveSnapshot.SameValue(b,a));
        var first = Game();
        var second = Game();
        first["ext"]["future"] = new JArray { new JObject { ["amount"] = a } };
        second["ext"]["future"] = new JArray { new JObject { ["amount"] = b } };
        Write(OldJson, first);
        Write(Peer, second);
        if (equal)
        {
            var admitted = archive.AdmitJsonSlot(Slot, 0);
            Assert.True(JsonSaveSnapshot.SameValue(first["ext"], admitted.BusinessData()["ext"]));
        }
        else
        {
            Assert.NotNull(Record.Exception(() => archive.AdmitJsonSlot(Slot, 0)));
            Assert.False(File.Exists(Primary));
        }

        var so = new JObject { ["test"] = first, ["商城购物车"] = second["ext"]["future"].DeepClone() };
        first["shop"]["商城购物车"] = first["ext"]["future"].DeepClone();
        Assert.Equal(equal, SaveMigrator.ValidateDualWriteConsistency(so, out _));
    }

    private static JObject Sample26()
    {
        var role = Game();
        role["version"] = "2.6";
        role["lastSaved"] = "2025-07-14 09:08:07";
        ((JArray)role["0"]).Add(false);
        ((JArray)role["1"]).Add(JValue.CreateNull());
        role["3"] = 17;
        var so = new JObject { ["test"] = role };
        foreach (string key in new[] { "tasks", "pets", "shop" })
        {
            foreach (var field in ((JObject)role[key]).Properties())
                so[field.Name == "宠物信息" ? "战宠" : field.Name] = field.Value.DeepClone();
            role.Remove(key);
        }
        so["tasks_finished"]["54"] = 2;
        so["战宠"][1] = new JArray(7, 8, 9, 0, 0);
        so["商城购物车"] = new JArray { new JArray("强化石", 1, 2, 3, 4) };
        var bag = role["inventory"];
        static JObject Equipment(string name) => new JObject { ["name"] = name,
            ["value"] = new JObject { ["level"] = 7.0 }, ["lastUpdate"] = 1752484087000L };
        bag["背包"] = new JArray { Equipment("二阶弗莱迪毛衣"), JValue.CreateNull(), Equipment("Glock18墨冰") };
        bag["装备栏"]["上装装备"] = Equipment("三阶外置能量战纹");
        bag["药剂栏"] = new JObject { ["3"] = new JObject { ["name"] = "普通hp药剂", ["value"] = 9 } };
        bag["仓库"] = new JObject { ["1199"] = Equipment("四阶军阀普通军裤") };
        bag["战备箱"] = new JObject { ["399"] = Equipment("狱火匕首") };
        role["collection"]["材料"] = new JObject
        {
            ["强化石"] = 31, ["Glock18墨冰改装图纸"] = 2.0, ["墨冰匕首改装图纸"] = 5,
            ["M14狱火图纸"] = 7, ["狱火白火铳图纸"] = 4, ["A兵团精致项链制作图纸"] = 1,
            ["精致战术猪鼻式防毒面具制作图纸"] = 1, ["镜之虎彻制作图纸"] = 3,
            ["加强版MP7制作图纸"] = 1, ["双管白火铳制作图纸"] = 1
        };
        role["collection"]["情报"] = new JObject { ["资料"] = 17, ["镜之虎彻制作图纸"] = 1.0 };
        return so;
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void Timestamped26SolUsesExactlyOne27ConversionAndKeepsEveryOriginal(bool peer)
    {
        string file = Sol(es: peer);
        var source = Sample26();
        var before = (JObject)source.DeepClone();
        var upgraded = Legacy26.Upgrade((JObject)source["test"]);
        Assert.Equal("2.7", (string)upgraded["version"]);
        Assert.True(JToken.DeepEquals(source, before));
        Assert.Throws<InvalidDataException>(() => Legacy26.Upgrade(upgraded));
        Write(file, source);
        byte[] bytes = File.ReadAllBytes(file);
        var preview = archive.PreviewJsonSlot(Slot);
        Assert.Null(preview.Current);
        Assert.False(File.Exists(Primary));
        Assert.Equal(bytes, File.ReadAllBytes(file));
        var admitted = archive.AdmitJsonSlot(Slot, 0);
        var role = admitted.BusinessData();
        Assert.Equal("import", admitted.Request.Kind);
        Assert.Equal(1, admitted.Rev);
        Assert.Equal("3.0", (string)role["version"]);
        Assert.Equal("2025-07-14 09:08:07", (string)role["lastSaved"]);
        Assert.Equal(17, (int)role["tasks"]["task_chains_progress"]["主线"]);
        Assert.Equal(2, (int)role["tasks"]["tasks_finished"]["54"]);
        Assert.True(JToken.DeepEquals(source["战宠"], role["pets"]["宠物信息"]));
        Assert.True(JToken.DeepEquals(source["商城购物车"], role["shop"]["商城购物车"]));
        Assert.True(JToken.DeepEquals(source["test"]["ext"], role["ext"]));
        var bag = role["inventory"];
        static void Check(JToken cell, string name, string tier)
        {
            Assert.Equal(name, (string)cell["name"]);
            Assert.Equal(tier, (string)cell["value"]["tier"]);
            Assert.Equal(7, (int)cell["value"]["level"]);
            Assert.Equal(1752484087000L, (long)cell["lastUpdate"]);
        }
        Check(bag["背包"][0], "弗莱迪毛衣", "二阶");
        Assert.Equal(JTokenType.Null, bag["背包"][1].Type);
        Check(bag["背包"][2], "Glock 18", "墨冰");
        Check(bag["装备栏"]["上装装备"], "盗贼纹身装", "三阶");
        Check(bag["仓库"]["1199"], "军阀普通军裤", "四阶");
        Check(bag["战备箱"]["399"], "匕首", "狱火");
        Assert.True(JToken.DeepEquals(source["test"]["inventory"]["药剂栏"], bag["药剂栏"]));
        var materials = (JObject)role["collection"]["材料"];
        Assert.Equal(3, materials.Count);
        Assert.Equal(31, (int)materials["强化石"]);
        Assert.Equal(7, (int)materials["墨冰战术涂料"]);
        Assert.Equal(11, (int)materials["狱火战术涂料"]);
        var info = (JObject)role["collection"]["情报"];
        Assert.Equal(5, info.Count);
        Assert.Equal(17, (int)info["资料"]);
        foreach (var key in new[] { "镜之虎彻制作图纸", "加强版MP7制作图纸", "双管白火铳制作图纸", "A兵团制式套装改造图纸" })
            Assert.Equal(1, (int)info[key]);
        Assert.Equal(bytes, File.ReadAllBytes(file));
        Assert.Contains(Directory.GetFiles(Path.Combine(Saves, ".legacy-originals", Slot), "*.bak"),
            path => File.ReadAllBytes(path).SequenceEqual(bytes));
        Assert.True(archive.CloseJsonStore(10000));
        Open();
        Assert.Equal(admitted, archive.AdmitJsonSlot(Slot, 0));
        Assert.Equal(bytes, File.ReadAllBytes(file));
    }

    [Theory]
    [InlineData("truncated_role")]
    [InlineData("truncated_look")]
    [InlineData("extra_core")]
    [InlineData("extra_tail")]
    [InlineData("no_version")]
    [InlineData("no_time")]
    [InlineData("impossible_time")]
    [InlineData("old_inventory")]
    [InlineData("old_warehouse")]
    [InlineData("no_progress")]
    [InlineData("no_gear")]
    [InlineData("slot_alias")]
    [InlineData("drug_overflow")]
    [InlineData("unknown_skin")]
    [InlineData("mixed_tier")]
    [InlineData("invalid_level")]
    [InlineData("unrecognized_plan")]
    [InlineData("wrong_suffix")]
    [InlineData("paint_conflict")]
    [InlineData("fraction")]
    [InlineData("over_limit")]
    [InlineData("info_conflict")]
    [InlineData("info_boolean")]
    [InlineData("plan_zero")]
    [InlineData("bad_27_mirror")]
    [InlineData("bad_core")]
    public void Ambiguous26DoesNotDefaultPublishOrRewrite(string fault)
    {
        string file = Sol();
        var source = Sample26();
        var role = (JObject)source["test"];
        var bag = (JObject)role["inventory"];
        var material = (JObject)role["collection"]["材料"];
        switch (fault)
        {
            case "truncated_role": ((JArray)role["0"]).RemoveAt(14); break;
            case "truncated_look": ((JArray)role["1"]).RemoveAt(28); break;
            case "extra_core": ((JArray)role["4"]).Add(1); break;
            case "extra_tail": ((JArray)role["7"]).Add(2); break;
            case "no_version": role.Remove("version"); break;
            case "no_time": role.Remove("lastSaved"); break;
            case "impossible_time": role["lastSaved"] = "2025-02-29 01:02:03"; break;
            case "old_inventory": role["2"] = new JArray { new JArray("强化石", 9) }; break;
            case "old_warehouse": role["6"] = new JArray { new JArray("强化石", 9) }; break;
            case "no_progress": role.Remove("3"); break;
            case "no_gear": bag.Remove("装备栏"); break;
            case "slot_alias": bag["仓库"]["01199"] = bag["仓库"]["1199"].DeepClone(); break;
            case "drug_overflow": bag["药剂栏"]["4"] = bag["药剂栏"]["3"].DeepClone(); break;
            case "unknown_skin": bag["背包"][2]["name"] = "Glock18狱火墨冰"; break;
            case "mixed_tier": bag["战备箱"]["399"]["value"]["tier"] = "二阶"; break;
            case "invalid_level": bag["背包"][2]["value"]["level"] = false; break;
            case "unrecognized_plan": material["未知墨冰图纸"] = 3; break;
            case "wrong_suffix": material["Glock18墨冰图纸"] = 3; break;
            case "paint_conflict": material["墨冰战术涂料"] = 3; break;
            case "fraction": material["墨冰匕首改装图纸"] = 0.5; break;
            case "over_limit": material["Glock18墨冰改装图纸"] = 9007199254740991L; break;
            case "info_conflict": role["collection"]["情报"]["镜之虎彻制作图纸"] = 2; break;
            case "info_boolean": role["collection"]["情报"]["镜之虎彻制作图纸"] = true; break;
            case "plan_zero": material["A兵团精致项链制作图纸"] = 0; break;
            case "bad_27_mirror": source["战宠"] = new JObject { ["bad"] = "valuable" }; break;
            case "bad_core": role.Remove("4"); break;
            default: throw new ArgumentOutOfRangeException(nameof(fault));
        }
        Write(file, source);
        var bytes = File.ReadAllBytes(file);
        Assert.NotNull(Record.Exception(() => archive.AdmitJsonSlot(Slot, 0)));
        Assert.False(File.Exists(Primary));
        Assert.False(Directory.Exists(Path.Combine(Saves, ".history", Slot)));
        Assert.Equal(bytes, File.ReadAllBytes(file));
    }

    [Theory]
    [InlineData("tasks_to_do", "tasks", "tasks_to_do")]
    [InlineData("tasks_finished", "tasks", "tasks_finished")]
    [InlineData("task_chains_progress", "tasks", "task_chains_progress")]
    [InlineData("战宠", "pets", "宠物信息")]
    [InlineData("宠物领养限制", "pets", "宠物领养限制")]
    [InlineData("商城已购买物品", "shop", "商城已购买物品")]
    [InlineData("商城购物车", "shop", "商城购物车")]
    public void Legacy27NeverDefaultsMalformedMirrors(string top, string group, string field)
    {
        string file = Sol(version: "2.7");
        var body = JObject.Parse(File.ReadAllText(file));
        var data = (JObject)body["test"];
        data.Remove("tasks"); data.Remove("pets"); data.Remove("shop");
        var malformed = new JObject { ["invalid"] = new JObject { ["nonempty"] = 1 } };
        void Refuse()
        {
            Write(file, body);
            var before = File.ReadAllBytes(file);
            Assert.NotNull(Record.Exception(() => archive.AdmitJsonSlot(Slot, 0)));
            Assert.False(File.Exists(Primary));
            Assert.Equal(before, File.ReadAllBytes(file));
        }
        body[top] = malformed;
        Refuse();
        body.Remove(top);
        data[group] = new JObject { [field] = malformed.DeepClone() };
        Refuse();
        data[group] = 1;
        Refuse();
        data.Remove(group);
        Write(file, body);
        var imported = archive.AdmitJsonSlot(Slot, 0);
        Assert.True(SaveMigrator.ValidateResolvedSnapshot(imported.BusinessData()));
    }

    [Fact]
    public void Legacy27ConflictingShopMirrorsCannotChooseARicherOrEmptyCopy()
    {
        string file = Sol(version: "2.7");
        var so = JObject.Parse(File.ReadAllText(file));
        so["商城购物车"] = new JArray("one");
        so["test"]["shop"]["商城购物车"] = new JArray();
        Write(file, so);
        Assert.NotNull(Record.Exception(() => archive.AdmitJsonSlot(Slot, 0)));
        Assert.False(File.Exists(Primary));
    }

    [Theory]
    [InlineData(false, "3.0")]
    [InlineData(true, "3.0")]
    [InlineData(false, "2.7")]
    public async Task SoleSolIsDiscoverableWithoutWritesAndImportedExactlyOnce(bool es, string version)
    {
        string source = Sol(es, version: version);
        var before = File.ReadAllBytes(source);
        Assert.True(archive.SlotExistsSync(Slot));
        var listed = new TaskCompletionSource<JObject>(TaskCreationOptions.RunContinuationsAsynchronously);
        archive.ListJsonRoles(listed.SetResult);
        var entry = Assert.Single((JArray)(await listed.Task.WaitAsync(TimeSpan.FromSeconds(5)))["slots"]);
        Assert.Equal(Slot, (string)entry["slot"]);
        Assert.False((bool)entry["corrupt"]);
        Assert.Equal("测试角色", (string)entry["characterName"]);
        Assert.False(File.Exists(Primary));
        Assert.False(Directory.Exists(Handoff));
        Assert.False(Directory.Exists(Journal));
        var image = archive.AdmitJsonSlot(Slot, 0);
        Assert.Equal(1, image.Rev);
        Assert.Equal("import", image.Request.Kind);
        Assert.Equal("3.0", (string)image.BusinessData()["version"]);
        Assert.Equal(before, File.ReadAllBytes(source));
        var disk = File.ReadAllBytes(Primary);
        Assert.True(archive.CloseJsonStore(10000));
        Open();
        Assert.Equal(image, archive.AdmitJsonSlot(Slot, 0));
        Assert.Equal(disk, File.ReadAllBytes(Primary));
        Assert.Equal(before, File.ReadAllBytes(source));
    }

    [Fact]
    public void FailedImportMoveRetainsTheOriginalAndPermitsVerifiedColdRetry()
    {
        Write(OldJson, Game());
        var raw = File.ReadAllBytes(OldJson);
        store.MoveForTests = (_, _) => throw new IOException("publication denied");
        Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0));
        Assert.Equal(raw, File.ReadAllBytes(OldJson));
        Assert.False(store.HasHistory(Slot));
        Assert.True(archive.CloseJsonStore(10000));
        Open();
        Assert.Equal(1, archive.AdmitJsonSlot(Slot, 0).Rev);
    }

    [Fact]
    public void JsonOnlyImportPreservesRawBytesAndRejectsLegacyReplacement()
    {
        Write(OldJson, Game());
        var raw = File.ReadAllBytes(OldJson);
        var loaded = archive.AdmitJsonSlot(Slot, 0);
        Assert.Equal(37, (int)loaded.BusinessData()["ext"]["future"]);
        string backup = Path.Combine(Saves, ".legacy-originals", Slot, Convert.ToHexString(SHA256.HashData(raw)) + ".bak");
        Assert.Equal(raw, File.ReadAllBytes(backup));
        File.WriteAllBytes(Primary, raw);
        Assert.NotNull(Record.Exception(() => archive.AdmitJsonSlot(Slot, 0)));
        Assert.Equal(raw, File.ReadAllBytes(Primary));
    }

    [Theory]
    [InlineData("multiple")]
    [InlineData("deleted")]
    [InlineData("tombstone")]
    [InlineData("peer_tombstone")]
    [InlineData("progress_conflict")]
    [InlineData("pending_settings")]
    [InlineData("peer_pending_settings")]
    [InlineData("intent")]
    [InlineData("empty")]
    [InlineData("broken_store")]
    [InlineData("active_role")]
    public void UncertainSourceDoesNotAllowImportOrNewRole(string cause)
    {
        Write(OldJson, Game());
        switch (cause)
        {
            case "multiple": Sol(); Sol(hash: "other"); break;
            case "deleted": Sol(deleted: true); break;
            case "tombstone": Write(Path.ChangeExtension(OldJson, ".tombstone"), new JObject()); break;
            case "peer_tombstone": Write(Path.ChangeExtension(Peer, ".tombstone"), new JObject()); break;
            case "progress_conflict": Write(Peer, Game(999)); break;
            case "pending_settings":
            case "peer_pending_settings":
                LegacySettingsJournalTests.Sample(cause == "pending_settings" ? Journal : Path.Combine(Profile, "SettingsWriteJournal"),
                    new SettingsSaveContext(root, Swf, Slot));
                break;
            case "intent": Write(Path.Combine(Profile, "SharedObjects", "SWF2ES71", "localhost", Swf[3..], Slot + ".sol.intent"), new JObject()); break;
            case "empty": File.WriteAllBytes(OldJson, Array.Empty<byte>()); break;
            case "broken_store": var bad = Game(); bad["_store"] = new JObject(); Write(OldJson, bad); break;
            case "active_role": var active = Game(); active["ext"]["bookshelf"] = new JObject { ["active"] = new JObject() }; Write(OldJson, active); break;
        }
        var before = File.ReadAllBytes(OldJson);
        Assert.NotNull(Record.Exception(() => archive.AdmitJsonSlot(Slot, 0)));
        Assert.NotNull(Record.Exception(() => archive.AdmitJsonSlot(Slot, 0, true)));
        Assert.Equal(before, File.ReadAllBytes(OldJson));
        Assert.False(Directory.Exists(Path.Combine(Saves, ".history")));
    }

    [Theory]
    [InlineData("fpSol")]
    [InlineData("esSol")]
    [InlineData("esJson")]
    [InlineData("fpJson")]
    public async Task AnImportedHeadSurvivesCacheCleanupButBlocksNewLegacyProgress(string lane)
    {
        if (lane == "esJson") Write(Peer, Game());
        if (lane == "fpJson") Write(OldJson, Game());
        string source = lane switch { "esJson" => Peer, "fpJson" => OldJson, _ => Sol(lane == "esSol") };
        var original = File.ReadAllBytes(source);
        var imported = archive.AdmitJsonSlot(Slot, 0);
        Assert.Empty(Directory.GetFileSystemEntries(Path.Combine(Saves, ".history", Slot)));
        Assert.True(archive.CloseJsonStore(10000));
        if (lane is "fpSol" or "fpJson") File.Delete(source);
        else Directory.Move(Profile, Path.Combine(root, "cleared-profile"));

        Open();
        Assert.Equal(imported, archive.AdmitJsonSlot(Slot, 0));
        Assert.False(File.Exists(source));
        var advanced = imported.BusinessData();
        advanced["0"][4] = 321;
        var next = imported.Request with { BaseRev = 1, Kind = "manual", CommitId = "new.1",
            Data = advanced.ToString(Formatting.None) };
        Assert.Equal("confirmed", store.Commit(next, () => true).Status);
        var current = store.Read(Slot);
        Assert.Equal(imported.LegacyStamp, current.LegacyStamp);
        Assert.True(archive.CloseJsonStore(10000));
        Open();
        Assert.Equal(current, archive.AdmitJsonSlot(Slot, 0));
        Directory.CreateDirectory(Path.GetDirectoryName(source));
        File.WriteAllBytes(source, original);
        Assert.Equal(current, store.Read(Slot));
        string raw = File.ReadAllText(Primary);
        if (lane is "esJson" or "fpJson") Write(source, Game(999));
        else Sol(lane == "esSol", xp: 999);
        Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0));
        Assert.Equal("not_committed", store.Commit(next with { BaseRev = 2, CommitId = "new.2" }, () => true).Status);
        var export = await Maintain("load_raw");
        Assert.True((bool)export["success"]);
        Assert.Equal(raw, (string)export["data"]);
        Assert.Equal(raw, File.ReadAllText(Primary));
    }

    [Theory]
    [InlineData("manifest_missing")]
    [InlineData("manifest_changed")]
    [InlineData("backup_missing")]
    [InlineData("backup_changed")]
    [InlineData("new_source")]
    [InlineData("tombstone")]
    [InlineData("pending_settings")]
    public void CacheCleanupRequiresMatchingBackupsAndUnchangedRemainingSources(string fault)
    {
        string sol = Sol();
        string originals = Path.Combine(Saves, ".legacy-originals", Slot);
        string backup = Path.Combine(originals, Hash(sol) + ".bak");
        archive.AdmitJsonSlot(Slot, 0);
        var before = File.ReadAllBytes(Primary);
        string manifest = Assert.Single(Directory.GetFiles(originals, "*.json"));
        File.Delete(sol);
        switch (fault)
        {
            case "manifest_missing": File.Delete(manifest); break;
            case "manifest_changed": File.AppendAllText(manifest, " "); break;
            case "backup_missing": File.Delete(backup); break;
            case "backup_changed": File.AppendAllText(backup, " "); break;
            case "new_source": Sol(es: true); break;
            case "tombstone": Write(Path.ChangeExtension(Peer, ".tombstone"), new JObject()); break;
            case "pending_settings": LegacySettingsJournalTests.Sample(Journal, new SettingsSaveContext(root, Swf, Slot)); break;
        }
        Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0));
        Assert.Equal(before, File.ReadAllBytes(Primary));
    }

    [Fact]
    public void AnEarlierFailedImportCannotSupplyTheStampForAReappearingSource()
    {
        Sol(xp: 123);
        store.MoveForTests = (_, _) => throw new IOException("not published");
        Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0));
        store.MoveForTests = null;
        string sol = Sol(xp: 456);
        var committed = archive.AdmitJsonSlot(Slot, 0);
        Assert.Equal(456, (int)committed.BusinessData()["0"][4]);
        File.Delete(sol);
        Assert.Equal(committed, store.Read(Slot));
        Sol(xp: 123);
        Assert.Throws<InvalidDataException>(() => store.Read(Slot));
    }

    [Theory]
    [InlineData("commit", true)]
    [InlineData("begin", true)]
    [InlineData("commit", false)]
    [InlineData("begin", false)]
    [InlineData("prepare", true)]
    [InlineData("create", true)]
    public void OnlyCleanExactHandoffSelectsAConflictingOwnerAndLaterDriftStopsAdmission(string phase, bool exact)
    {
        WriteHandoff(phase, exact);
        var before = File.ReadAllBytes(OldJson);
        if (phase is not ("commit" or "begin") || !exact)
        {
            Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0));
            Assert.Equal(before, File.ReadAllBytes(OldJson));
            return;
        }
        var imported = archive.AdmitJsonSlot(Slot, 0);
        Assert.Equal(999, (int)imported.BusinessData()["0"][4]);
        var next = imported.Request with { BaseRev = 1, Kind = "manual", CommitId = "new.1" };
        Assert.Equal("confirmed", store.Commit(next, () => true).Status);
        Assert.Equal(imported.LegacyStamp, store.Read(Slot).LegacyStamp);
        var current = File.ReadAllBytes(Primary);
        Write(Peer, Game(1000));
        Assert.Throws<InvalidDataException>(() => store.Read(Slot));
        Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0));
        Assert.Equal(current, File.ReadAllBytes(Primary));
    }

    private string WriteHandoff(string phase, bool exact)
    {
        Write(OldJson, Game());
        Write(Peer, Game(999));
        string state = Path.Combine(Handoff, "state.json");
        Write(state, new JObject
        {
            ["schema"] = 1, ["slot"] = Slot, ["generation"] = 2, ["phase"] = phase,
            ["owner"] = "swf2es", ["sha256"] = Hash(Peer),
            ["images"] = new JObject { ["fpJson"] = exact ? Hash(OldJson) : "-", ["fpSol"] = "-", ["esJson"] = Hash(Peer), ["esSol"] = "-" }
        });
        return state;
    }

    [Fact]
    public void ARemovedHandoffIsProvedByItsOriginalReceiptAndNeverIgnoresANewerOne()
    {
        string state = WriteHandoff("commit", true);
        string receipt = Path.Combine(Saves, ".legacy-originals", Slot, Hash(state) + ".bak");
        var head = archive.AdmitJsonSlot(Slot, 0);
        File.Delete(Peer);
        Assert.Equal(head, store.Read(Slot));
        File.Delete(state);
        Assert.Equal(head, store.Read(Slot));
        var changed = JObject.Parse(File.ReadAllText(receipt));
        changed["generation"] = 3;
        Write(state, changed);
        Assert.Throws<InvalidDataException>(() => store.Read(Slot));
        File.Delete(state);
        File.Delete(receipt);
        Assert.Throws<InvalidDataException>(() => store.Read(Slot));
    }

    [Fact]
    public void RepairedRoleDoesNotOfferTheDamagedRevisionAsARecoveryCandidate()
    {
        var damaged = Game();
        damaged["ext"]["note"] = "\uFFFD";
        var first = new JsonSaveRequest(Slot, JsonSaveStore.NewSaveId(), 0, "new", "create",
            "begin", 1, "", damaged.ToString(Formatting.None));
        Assert.Equal("confirmed", store.Create(first, () => true).Status);
        var before = store.Read(Slot);
        var fixedImage = archive.ApplyJsonEdit(Slot, before.Digest, Game().ToString(Formatting.None), repair: true);
        Assert.Contains(before, store.ListHistory(fixedImage)); // keep original evidence on disk
        Assert.DoesNotContain(before, archive.ListJsonHistory(fixedImage));
        Assert.Throws<InvalidDataException>(() => archive.RestoreJsonSlot(fixedImage, before));
        Assert.Equal(fixedImage, store.Read(Slot));
    }

    [Fact]
    public void ExportCannotReplaceAnotherInstallationsLegacySource()
    {
        string file = Path.Combine(root, "other-install", "saves", Slot + ".json");
        Write(file, Game(53));
        var prior = File.ReadAllBytes(file);
        Assert.Throws<InvalidOperationException>(() => archive.ExportJsonCopy(file, Game(95).ToString()));
        Assert.Equal(prior, File.ReadAllBytes(file));
    }

    [Fact]
    public void DisplayNamesMigrateOnceWithoutChangingTheirSource()
    {
        var oldCatalog = new SaveSlotCatalog(Legacy);
        Assert.True(oldCatalog.TrySetDisplayName(Slot, "原名", out _, out _));
        var original = File.ReadAllBytes(oldCatalog.CatalogPath);
        var current = archive.SlotCatalog;
        archive.LegacyImporter.ImportDisplayNames(current);
        Assert.Equal("原名", current.ReadAll()[Slot]);
        Assert.True(current.TrySetDisplayName(Slot, "新名", out _, out _));
        archive.LegacyImporter.ImportDisplayNames(current);
        Assert.Equal("新名", current.ReadAll()[Slot]);
        Assert.Equal(original, File.ReadAllBytes(oldCatalog.CatalogPath));
    }

    [Fact]
    public void LegacyShadowWritesCannotReplaceTheNewHeadAndManifestNamesExactOriginals()
    {
        Write(OldJson, Game(137));
        var old = File.ReadAllBytes(OldJson);
        var current = archive.AdmitJsonSlot(Slot, 0);
        Assert.Equal(old, File.ReadAllBytes(OldJson));
        Assert.Equal(Path.Combine(Legacy,"slots-v1"), store.SavesDir);
        var manifest = Path.Combine(Saves, ".legacy-originals", Slot, current.LegacyStamp + ".json");
        Assert.Equal(current.LegacyStamp, Hash(manifest));
        var verified = new JObject { ["fpJson"]=Hash(OldJson), ["esJson"]="-", ["fpSol"]="-", ["esSol"]="-", ["handoff"]="-" };
        Assert.Equal(verified.ToString(Formatting.None), File.ReadAllText(manifest));
        var head = File.ReadAllBytes(Primary);
        Write(OldJson, Game(159));
        Assert.Equal("legacy_source_changed", Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0)).Message);
        Assert.Equal(head, File.ReadAllBytes(Primary));
        Assert.Throws<InvalidOperationException>(() => archive.ExportJsonCopy(OldJson, "bad"));
        File.WriteAllBytes(OldJson, old);
        Assert.Equal(current, archive.AdmitJsonSlot(Slot, 0));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void BothOriginalCheckpointRootsAreReadOnlyAndConflictIsDetectedBeforeAnyCopy(bool conflict)
    {
        var active = Pair();
        var peer = Path.Combine(Profile, "saves");
        StageCheckpoint(Legacy, active, 17);
        var old = File.ReadAllBytes(Checkpoint(Legacy));
        if (conflict) StageCheckpoint(peer, active, 13);
        else
        {
            Directory.CreateDirectory(Path.GetDirectoryName(Checkpoint(peer)));
            File.WriteAllBytes(Checkpoint(peer), old);
        }
        var other = File.ReadAllBytes(Checkpoint(peer));
        if (conflict)
        {
            Assert.Equal("checkpoint_conflict", Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(Slot, 0)).Message);
            Assert.False(File.Exists(Checkpoint(Saves)));
            Assert.False(File.Exists(Primary));
            Assert.False(File.Exists(Child));
        }
        else
        {
            archive.AdmitJsonSlot(Slot, 0);
            Assert.Equal(old, File.ReadAllBytes(Checkpoint(Saves)));
        }
        Assert.Equal(old, File.ReadAllBytes(Checkpoint(Legacy)));
        Assert.Equal(other, File.ReadAllBytes(Checkpoint(peer)));
    }

    private static string CorpusPath(string fileName)
    {
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir != null; dir = dir.Parent)
        {
            string candidate = Path.Combine(dir.FullName, "launcher", "tests", "Fixtures", "SaveCorpus", fileName);
            if (File.Exists(candidate)) return candidate;
        }
        throw new FileNotFoundException("Corpus fixture not found: " + fileName);
    }

    private static JObject LoadCorpus(string fileName) => JObject.Parse(File.ReadAllText(CorpusPath(fileName), Encoding.UTF8));

    [Fact]
    public void LegacyActiveWastelandV2AcceptsSameFlushKillAndDropPrdWithoutCheckpointAndSurfacesStructuredConflict()
    {
        var fixture = LoadCorpus("legacy_wasteland_v2_kill_prd_pair.json");
        string originSlot = (string)fixture["slot"];
        string runSlot = (string)fixture["childSlot"];
        string parentJson = Path.Combine(Legacy, originSlot + ".json");
        string childJson = Path.Combine(Legacy, runSlot + ".json");
        string childSol = Path.Combine(Path.GetDirectoryName(SolPath()), runSlot + ".sol");

        Write(parentJson, (JObject)fixture["parent"]);
        Write(childJson, (JObject)fixture["shadow"]);
        Write(childSol, (JObject)fixture["sol"]);

        var head = archive.AdmitJsonSlot(originSlot, 0);
        var child = store.Read(runSlot);
        var stats = child.BusinessData()["others"]["击杀统计"];
        Assert.Equal(14, (int)stats["total"]);
        Assert.Equal(0.5, (double)stats["dropPRD"]["普通hp药剂"]);
        Assert.Equal(0.25, (double)stats["dropPRD"]["手枪通用弹药"]);
        Assert.Equal(head, archive.AdmitJsonSlot(originSlot, 0));

        // Real progress conflict (XP +1 in SOL) on a fresh wasteland-recruit run must throw book_progress_conflict with structured context.
        string slot2 = "crazyflasher7_saves3";
        string run2 = "bookrun_abcdef0123456789abcdef01";
        var parent2 = (JObject)fixture["parent"].DeepClone();
        var active2 = (JObject)parent2["ext"]["wastelandRecruit"]["active"];
        active2["originSlot"] = slot2;
        active2["slot"] = run2;
        var shadow2 = (JObject)fixture["shadow"].DeepClone();
        shadow2["ext"]["bookRun"]["originSlot"] = slot2;
        shadow2["ext"]["bookRun"]["slot"] = run2;
        var sol2 = (JObject)fixture["sol"].DeepClone();
        sol2["test"]["ext"]["bookRun"]["originSlot"] = slot2;
        sol2["test"]["ext"]["bookRun"]["slot"] = run2;
        sol2["test"]["0"][4] = (long)sol2["test"]["0"][4] + 1;

        Write(Path.Combine(Legacy, slot2 + ".json"), parent2);
        Write(Path.Combine(Legacy, run2 + ".json"), shadow2);
        Write(Path.Combine(Path.GetDirectoryName(SolPath()), run2 + ".sol"), sol2);

        var ex = Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(slot2, 0));
        Assert.Equal("book_progress_conflict", ex.Message);
        Assert.True(LegacySaveImporter.TryGetBookConflict(ex, out var info));
        Assert.Equal("book_progress_conflict", info.Code);
        Assert.Equal(slot2, info.OriginSlot);
        Assert.Equal(run2, info.RunSlot);
        Assert.Equal("wasteland-recruit", info.BookId);
    }

    [Theory]
    [InlineData("victory_grad")]
    [InlineData("defeat_no_grad")]
    [InlineData("abandoned_no_grad")]
    [InlineData("defeat_bad_grad")]
    [InlineData("victory_underlevel_grad")]
    [InlineData("bad_version_same_startedAt")]
    public void LegacyWastelandV1TerminalStartedAtDriftAdmitsValidOutcomesAndRejectsInvalid(string scenario)
    {
        var fixture = LoadCorpus("legacy_wasteland_v1_terminal_drift_pair.json");
        string originSlot = (string)fixture["slot"];
        string runSlot = (string)fixture["childSlot"];
        var parent = (JObject)fixture["parent"];
        var child = (JObject)fixture["child"];
        var active = (JObject)parent["ext"]["wastelandRecruit"]["active"];
        var run = (JObject)child["ext"]["bookRun"];

        if (scenario == "victory_grad")
        {
            // Non-legacy Verify must still reject startedAt drift.
            Assert.Throws<InvalidDataException>(() => JsonRole.Verify(active, child, legacyPair: false));
        }
        else if (scenario == "defeat_no_grad")
        {
            run["outcome"] = "defeat";
            run["graduate"] = false;
            run.Remove("graduateLevel");
            run["actor"]["level"] = 12;
        }
        else if (scenario == "abandoned_no_grad")
        {
            run["outcome"] = "abandoned";
            run["graduate"] = false;
            run.Remove("graduateLevel");
            run["actor"]["level"] = 8;
        }
        else if (scenario == "defeat_bad_grad")
        {
            run["outcome"] = "defeat";
            run["graduate"] = true;
        }
        else if (scenario == "victory_underlevel_grad")
        {
            run["outcome"] = "victory";
            run["graduate"] = true;
            run["actor"]["level"] = 19;
        }
        else if (scenario == "bad_version_same_startedAt")
        {
            // Codex BAD_VERSION: v mismatch must be rejected unconditionally even without startedAt drift.
            run["startedAt"] = active["startedAt"].DeepClone();
            run["v"] = 2;
        }

        Write(Path.Combine(Legacy, originSlot + ".json"), parent);
        Write(Path.Combine(Legacy, runSlot + ".json"), child);

        if (scenario is "victory_grad" or "defeat_no_grad" or "abandoned_no_grad")
        {
            var admitted = archive.AdmitJsonSlot(originSlot, 0);
            Assert.NotNull(admitted);
            var storedChild = store.Read(runSlot).BusinessData();
            Assert.Equal((long)active["startedAt"], (long)storedChild["ext"]["bookRun"]["startedAt"]);
        }
        else
        {
            Assert.Equal("book_identity_conflict",
                Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(originSlot, 0)).Message);
        }
    }

    [Theory]
    [InlineData("corpus_ok")]
    [InlineData("es_ok")]
    [InlineData("xp_plus_one")]
    [InlineData("gold_plus_one")]
    [InlineData("different_clock")]
    [InlineData("wrong_total")]
    [InlineData("regression")]
    [InlineData("bad_drop_prd")]
    [InlineData("backend_mismatch")]
    public void LegacyPermanentRoleAcceptsKillsOnlySolGrowthAndRejectsProgressDiff(string scenario)
    {
        var fixture = LoadCorpus("legacy_normal_kill_growth_pair.json");
        string slot = (string)fixture["slot"];
        var shadow = (JObject)fixture["shadow"];
        var sol = (JObject)fixture["sol"]["test"];

        switch (scenario)
        {
            case "xp_plus_one": sol["0"][4] = (long)sol["0"][4] + 1; break;
            case "gold_plus_one": sol["0"][2] = (long)sol["0"][2] + 1; break;
            case "different_clock": sol["lastSaved"] = "2026-04-15 15:03:29"; break;
            case "wrong_total": sol["others"]["击杀统计"]["total"] = 20; break;
            case "regression":
                shadow["others"]["击杀统计"]["byType"]["黑铁会大叔"] = 10;
                shadow["others"]["击杀统计"]["total"] = 15;
                break;
            case "bad_drop_prd": sol["others"]["击杀统计"]["dropPRD"]["普通hp药剂"] = -0.5; break;
        }

        bool es = scenario == "es_ok";
        string jsonFile = es ? Path.Combine(Profile, "saves", slot + ".json") : Path.Combine(Legacy, slot + ".json");
        string solFile = Path.Combine(Path.GetDirectoryName(SolPath(es || scenario == "backend_mismatch")), slot + ".sol");
        Write(jsonFile, shadow);
        Write(solFile, new JObject { ["test"] = sol });

        if (scenario is "corpus_ok" or "es_ok")
        {
            var head = archive.AdmitJsonSlot(slot, 0);
            Assert.Equal(19, (int)head.BusinessData()["others"]["击杀统计"]["total"]);
            Assert.Equal(0.25, (double)head.BusinessData()["others"]["击杀统计"]["dropPRD"]["普通hp药剂"]);
            Assert.Equal((long)shadow["0"][4], (long)head.BusinessData()["0"][4]);
        }
        else
        {
            Assert.Equal("legacy_progress_conflict",
                Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(slot, 0)).Message);
        }
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void ValidHandoffStrictlySupersedesKillGrowthTolerance(bool bookRun)
    {
        if (!bookRun)
        {
            var fixture = LoadCorpus("legacy_normal_kill_growth_pair.json");
            var shadow = (JObject)fixture["shadow"];
            var sol = (JObject)fixture["sol"];
            Write(OldJson, shadow);
            string solFile = SolPath();
            Write(solFile, sol);
            Write(Path.Combine(Handoff, "state.json"), new JObject
            {
                ["schema"] = 1,
                ["slot"] = Slot,
                ["generation"] = 2,
                ["phase"] = "commit",
                ["owner"] = "fp20",
                ["sha256"] = Hash(OldJson),
                ["images"] = new JObject
                {
                    ["fpJson"] = Hash(OldJson),
                    ["fpSol"] = Hash(solFile),
                    ["esJson"] = "-",
                    ["esSol"] = "-"
                }
            });

            var head = archive.AdmitJsonSlot(Slot, 0);
            // Handoff points to fpJson (total=12), NOT fpSol (total=19).
            Assert.Equal(12, (int)head.BusinessData()["others"]["击杀统计"]["total"]);
            return;
        }

        var wl = LoadCorpus("legacy_wasteland_v2_kill_prd_pair.json");
        string originSlot = (string)wl["slot"];
        string runSlot = (string)wl["childSlot"];
        string parentJson = Path.Combine(Legacy, originSlot + ".json");
        string childJson = Path.Combine(Legacy, runSlot + ".json");
        string childSol = Path.Combine(Path.GetDirectoryName(SolPath()), runSlot + ".sol");
        Write(parentJson, (JObject)wl["parent"]);
        Write(childJson, (JObject)wl["shadow"]);
        Write(childSol, (JObject)wl["sol"]);
        Write(Path.Combine(Legacy, ".runtime-handoff", runSlot, "state.json"), new JObject
        {
            ["schema"] = 1,
            ["slot"] = runSlot,
            ["generation"] = 2,
            ["phase"] = "commit",
            ["owner"] = "fp20",
            ["sha256"] = Hash(childJson),
            ["images"] = new JObject
            {
                ["fpJson"] = Hash(childJson),
                ["fpSol"] = Hash(childSol),
                ["esJson"] = "-",
                ["esSol"] = "-"
            }
        });

        archive.AdmitJsonSlot(originSlot, 0);
        // Handoff points to child fpJson (total=6), NOT child fpSol (total=14).
        Assert.Equal(6, (int)store.Read(runSlot).BusinessData()["others"]["击杀统计"]["total"]);
    }

    [Fact]
    public void CodexN6_WastelandEmptySkillsAmf0NormalizesToObjectAndRejectsNonEmptyArray()
    {
        var fixture = LoadCorpus("legacy_wasteland_empty_skills_amf0.json");
        string originSlot = (string)fixture["slot"];
        string runSlot = (string)fixture["childSlot"];
        var parent = (JObject)fixture["parent"];
        var child = (JObject)fixture["child"];

        // Raw empty-array skills fail validation before NormalizeMaps.
        Assert.False(SaveMigrator.ValidateResolvedSnapshot(parent));
        Assert.False(SaveMigrator.ValidateResolvedSnapshot(child));

        // Add a graduate with empty-array skills as well to exercise graduates[*].skills.
        parent["ext"]["wastelandRecruit"]["v"] = 1;
        parent["ext"]["wastelandRecruit"]["graduates"] = new JArray(new JObject
        {
            ["id"] = "wasteland:bookrun_000000000000000000000001",
            ["name"] = "老兵",
            ["level"] = 20,
            ["skills"] = new JArray()
        });

        Write(Path.Combine(Legacy, originSlot + ".json"), parent);
        Write(Path.Combine(Legacy, runSlot + ".json"), child);

        var admittedParent = archive.AdmitJsonSlot(originSlot, 0).BusinessData();
        var admittedChild = store.Read(runSlot).BusinessData();
        Assert.IsType<JObject>(admittedParent["ext"]["wastelandRecruit"]["active"]["actor"]["skills"]);
        Assert.IsType<JObject>(admittedParent["ext"]["wastelandRecruit"]["graduates"][0]["skills"]);
        Assert.IsType<JObject>(admittedChild["ext"]["bookRun"]["actor"]["skills"]);

        // Non-empty array in actor.skills or graduates[*].skills must still be rejected.
        string badSlot = "crazyflasher7_saves_badskills";
        var badParent = Game();
        badParent["ext"]["wastelandRecruit"] = new JObject
        {
            ["v"] = 1,
            ["graduates"] = new JArray(new JObject { ["id"] = "g1", ["name"] = "坏兵", ["level"] = 20, ["skills"] = new JArray(1) })
        };
        string badPath = Path.Combine(Legacy, badSlot + ".json");
        Write(badPath, badParent);
        var originalBytes = File.ReadAllBytes(badPath);
        Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(badSlot, 0));
        Assert.Equal(originalBytes, File.ReadAllBytes(badPath));
    }

    [Fact]
    public void DiscoverSkipsObviousNonRoleConfigJsonWithoutHidingRealOrCorruptSaves()
    {
        Directory.CreateDirectory(Legacy);
        // Obvious non-role config/metadata JSONs sitting in legacy saves directory.
        File.WriteAllText(Path.Combine(Legacy, "config.json"), "{\"theme\":\"dark\"}");
        File.WriteAllText(Path.Combine(Legacy, "settings.json"), "{\"volume\":80}");
        File.WriteAllText(Path.Combine(Legacy, "manifest.json"), "{\"files\":[]}");
        File.WriteAllText(Path.Combine(Legacy, "custom_meta.json"), "{\"schema\":\"cf7.meta.v1\",\"items\":[]}");

        // Real save, truncated/corrupt save, and a settings.json carrying save markers must NEVER be hidden.
        Write(OldJson, Game());
        File.WriteAllText(Path.Combine(Legacy, "broken_role.json"), "{\"0\":");
        File.WriteAllText(Path.Combine(Legacy, "user_prefs.json"), "{\"version\":\"3.0\",\"0\":[]}");

        var discovered = archive.LegacyImporter.Discover().ToHashSet(StringComparer.OrdinalIgnoreCase);
        Assert.DoesNotContain("config", discovered);
        Assert.DoesNotContain("settings", discovered);
        Assert.DoesNotContain("manifest", discovered);
        Assert.DoesNotContain("custom_meta", discovered);

        Assert.Contains(Slot, discovered);
        Assert.Contains("broken_role", discovered);
        Assert.Contains("user_prefs", discovered);
    }

    // M01: SameFlushWithLaterKills rejects wiping, deleting, or shrinking existing dropPRD keys
    [Theory]
    [InlineData("wipe_null", false)]
    [InlineData("remove_prop", false)]
    [InlineData("delete_key_same_count", false)]
    [InlineData("shrink_keys", false)]
    [InlineData("keep_and_add_ok", true)]
    public void M01_SameFlushWithLaterKillsRejectsWipingDeletingOrShrinkingDropPrd(string mode, bool accepted)
    {
        var fixture = LoadCorpus("legacy_normal_kill_growth_pair.json");
        string slot = (string)fixture["slot"];
        var shadow = (JObject)fixture["shadow"];
        var sol = (JObject)fixture["sol"]["test"];

        shadow["others"]["击杀统计"]["dropPRD"] = new JObject
        {
            ["普通hp药剂"] = 0.25,
            ["手枪通用弹药"] = 0.5
        };
        var solStats = (JObject)sol["others"]["击杀统计"];
        switch (mode)
        {
            case "wipe_null":
                solStats["dropPRD"] = JValue.CreateNull();
                break;
            case "remove_prop":
                solStats.Remove("dropPRD");
                break;
            case "delete_key_same_count":
                solStats["dropPRD"] = new JObject
                {
                    ["普通hp药剂"] = 0.25,
                    ["步枪通用弹药"] = 0.75
                };
                break;
            case "shrink_keys":
                solStats["dropPRD"] = new JObject
                {
                    ["普通hp药剂"] = 0.25
                };
                break;
            case "keep_and_add_ok":
                solStats["dropPRD"] = new JObject
                {
                    ["普通hp药剂"] = 0.5,
                    ["手枪通用弹药"] = 0.5,
                    ["步枪通用弹药"] = 0.25
                };
                break;
        }

        string jsonFile = Path.Combine(Legacy, slot + ".json");
        string solFile = Path.Combine(Path.GetDirectoryName(SolPath()), slot + ".sol");
        Write(jsonFile, shadow);
        Write(solFile, new JObject { ["test"] = sol });

        if (accepted)
        {
            var head = archive.AdmitJsonSlot(slot, 0);
            var prd = (JObject)head.BusinessData()["others"]["击杀统计"]["dropPRD"];
            Assert.Equal(0.5, (double)prd["普通hp药剂"]);
            Assert.Equal(0.5, (double)prd["手枪通用弹药"]);
            Assert.Equal(0.25, (double)prd["步枪通用弹药"]);
        }
        else
        {
            Assert.Equal("legacy_progress_conflict",
                Assert.Throws<InvalidDataException>(() => archive.AdmitJsonSlot(slot, 0)).Message);
        }
    }

    // M08: ReadRawForExport skips stale-JSON shortcut when Select picks SOL (P_KILL)
    [Fact]
    public void M08_ReadRawForExportSkipsStaleJsonShortcutWhenSolHasLaterKills()
    {
        var fixture = LoadCorpus("legacy_normal_kill_growth_pair.json");
        string slot = (string)fixture["slot"];
        Write(Path.Combine(Legacy, slot + ".json"), (JObject)fixture["shadow"]);
        Write(Path.Combine(Path.GetDirectoryName(SolPath()), slot + ".sol"), (JObject)fixture["sol"]);

        string raw = archive.LegacyImporter.ReadRawForExport(slot);
        var envelope = JObject.Parse(raw);
        Assert.NotNull(envelope["_rawExport"]);
        Assert.Equal("legacy_raw_export", (string)envelope["_rawExport"]["kind"]);
        Assert.Equal(12, (int)envelope["sources"]["fpJson"]["data"]["others"]["击杀统计"]["total"]);
        Assert.Equal(19, (int)envelope["sources"]["fpSol"]["data"]["test"]["others"]["击杀统计"]["total"]);
    }

    // M09: ReadRawForExport collects linkedRuns from SOL-only legacy parents
    [Fact]
    public void M09_ReadRawForExportDiscoversLinkedRunsFromSolOnlyParent()
    {
        var parent = Game(450);
        parent["ext"]["wastelandRecruit"] = new JObject
        {
            ["active"] = new JObject
            {
                ["bookId"] = "wasteland-recruit",
                ["slot"] = Run,
                ["originSlot"] = Slot,
                ["seed"] = 777,
                ["startedAt"] = 1700000000100L,
                ["outcome"] = "active",
                ["v"] = 1,
                ["debug"] = false,
                ["graduate"] = false,
                ["route"] = new JArray("stage_a"),
                ["actor"] = new JObject { ["name"] = "recruit", ["level"] = 1, ["experience"] = 0 }
            }
        };
        // Write ONLY fpSol (no legacy JSON file for parent!).
        Write(SolPath(), new JObject { ["test"] = parent });
        Assert.False(File.Exists(OldJson));

        string raw = archive.LegacyImporter.ReadRawForExport(Slot);
        var envelope = JObject.Parse(raw);
        Assert.NotNull(envelope["_rawExport"]);
        Assert.NotNull(envelope["sources"]["fpSol"]);
        Assert.Null(envelope["sources"]["fpJson"]);
        Assert.NotNull(envelope["linkedRuns"]);
        Assert.Equal("active", (string)envelope["linkedRuns"][Run]["relation"]);
        Assert.Equal("missing", (string)envelope["linkedRuns"][Run]["status"]);
    }
}
