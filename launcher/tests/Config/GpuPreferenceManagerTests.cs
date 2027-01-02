using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using CF7Launcher.Config;
using Xunit;

namespace CF7Launcher.Tests.Config;

public sealed class GpuPreferenceManagerTests : IDisposable
{
    private readonly string _tempRoot;
    private readonly List<string> _junctions = new();

    public GpuPreferenceManagerTests()
    {
        GpuPreferenceManager.ResetStateForTests();
        _tempRoot = Path.Combine(Path.GetTempPath(), "cf7-gpupref-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(_tempRoot);
    }

    public void Dispose()
    {
        GpuPreferenceManager.ResetStateForTests();
        for (int i = _junctions.Count - 1; i >= 0; i--)
        {
            try
            {
                if (Directory.Exists(_junctions[i]))
                    Directory.Delete(_junctions[i], recursive: false);
            }
            catch { }
        }
        try
        {
            if (Directory.Exists(_tempRoot))
                Directory.Delete(_tempRoot, recursive: true);
        }
        catch { }
    }

    [Fact]
    public void EcoRecovery_OnlyRevertsOwnedUnchangedValues()
    {
        var store = new InMemoryGpuPreferenceStore();
        var journal = new GpuPreferenceManager.FileGpuPreferenceOwnershipStore(_tempRoot);
        string browser = @"C:\game\msedgewebview2.exe";
        string player = @"C:\game\CF7.Swf2Es.Dev.exe";
        string user = @"C:\game\other\msedgewebview2.exe";
        store.SetValue(user, GpuPreferenceManager.PowerSavingValue);
        GpuPreferenceManager.ApplyIfNeededWithStore(_tempRoot, "eco", store,
            () => new List<string> { browser, player, user }, () => false, () => false, journal);
        Assert.Equal(GpuPreferenceManager.PowerSavingValue, store.Entries[browser]);
        Assert.Equal(2, journal.Load().Count);
        GpuPreferenceManager.ResetStateForTests();
        store.SetValue(player, GpuPreferenceManager.HighPerformanceValue);
        GpuPreferenceManager.RevertWithStore(_tempRoot, store, journal);
        Assert.False(store.Entries.ContainsKey(browser));
        Assert.Equal(GpuPreferenceManager.HighPerformanceValue, store.Entries[player]);
        Assert.Equal(GpuPreferenceManager.PowerSavingValue, store.Entries[user]);
        Assert.Empty(journal.Load());
    }

    [Theory]
    [InlineData(true, "on", "auto", "eco", "off")]
    [InlineData(false, "on", "eco", "off", "on")]
    [InlineData(false, null, "off", "on", "off")]
    [InlineData(false, "?", null, "auto", "auto")]
    [InlineData(false, null, "eco", "on", "eco")]
    [InlineData(false, null, "?", "?", "off")]
    public void StartupPolicy(bool safe, string launch, string saved, string fallback, string expected)
        => Assert.Equal(expected, GraphicsLaunch.Resolve(safe, launch, saved, fallback));

    private sealed class InMemoryGpuPreferenceStore : GpuPreferenceManager.IGpuPreferenceStore
    {
        public Dictionary<string, string> Entries { get; } = new(StringComparer.OrdinalIgnoreCase);

        public bool TryGetValue(string path, out string value, out bool exists)
        {
            if (Entries.TryGetValue(path, out string existing))
            {
                value = existing;
                exists = true;
                return true;
            }
            value = null;
            exists = false;
            return true;
        }

        public void SetValue(string path, string value) => Entries[path] = value;

        public void DeleteValue(string path) => Entries.Remove(path);
    }

    private static FixedWebViewRuntime.RuntimeLock CreateSampleLock(string version = "154.0.4258.53") =>
        new()
        {
            Schema = "cf7-fixed-webview2.v1",
            Version = version,
            Architecture = "x64",
            CabSha256 = "EC12B2DB6423D127FB8E1935D34E2E68ABC70FE8ECB1F6162BA1C1CCC2825F6D"
        };

    private string CreateDummyFile(params string[] parts)
    {
        string path = Path.Combine(_tempRoot, Path.Combine(parts));
        Directory.CreateDirectory(Path.GetDirectoryName(path));
        File.WriteAllText(path, "stub");
        return Path.GetFullPath(path);
    }

    private void CreateJunction(string linkPath, string targetPath)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(linkPath));
        var psi = new ProcessStartInfo("cmd.exe", $"/d /c mklink /J \"{linkPath}\" \"{targetPath}\"")
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true
        };
        using var proc = Process.Start(psi);
        proc.WaitForExit(10000);
        Assert.Equal(0, proc.ExitCode);
        _junctions.Add(linkPath);
    }

    [Fact]
    public void CollectCandidates_IncludesLockedFixedWebViewPath_EvenBeforeExtraction()
    {
        string projectRoot = Path.Combine(_tempRoot, "project");
        string localAppData = Path.Combine(_tempRoot, "local");
        Directory.CreateDirectory(projectRoot);
        Directory.CreateDirectory(localAppData);

        var lockSpec = CreateSampleLock();
        string expectedLockedExe = Path.GetFullPath(Path.Combine(
            localAppData, "CF7Launcher", "WebView2", "Fixed",
            lockSpec.Version + "-" + lockSpec.CabSha256, "engine", "msedgewebview2.exe"));

        List<string> candidates = GpuPreferenceManager.CollectCandidateExecutables(
            projectRoot: projectRoot,
            currentProcessPath: "",
            localAppData: localAppData,
            evergreenRoots: Array.Empty<string>(),
            devProjectorPath: "",
            fixedLock: lockSpec,
            workerCacheRoot: "",
            includeAllSharedFixedVersions: true);

        Assert.Contains(expectedLockedExe, candidates, StringComparer.OrdinalIgnoreCase);
    }

    [Fact]
    public void CollectCandidates_IncludesCoreFixedWorkerEvergreenAndDevProjector_ExcludesFlashPlayerAndInvalidDirs()
    {
        string projectRoot = Path.Combine(_tempRoot, "project");
        string localAppData = Path.Combine(_tempRoot, "local");
        string workerCache = Path.Combine(_tempRoot, "worker-wv2");
        string evergreenRoot = Path.Combine(_tempRoot, "evergreen");

        string currentCore = CreateDummyFile("cand", "CRAZYFLASHER7MercenaryEmpire.Core.exe");
        string rootedCore = CreateDummyFile("project", "runtime", "CRAZYFLASHER7MercenaryEmpire.Core.exe");
        string devProjector = CreateDummyFile("cand", "swf2es", "CF7.Swf2Es.Dev.exe");
        string rootedProjector = CreateDummyFile("project", "runtime", "swf2es", "CF7.Swf2Es.Dev.exe");
        string flashPlayer = CreateDummyFile("project", "Adobe Flash Player 20.exe");

        var lockSpec = CreateSampleLock("154.0.4258.53");
        string lockedFixed = CreateDummyFile("local", "CF7Launcher", "WebView2", "Fixed",
            lockSpec.Version + "-" + lockSpec.CabSha256, "engine", "msedgewebview2.exe");
        string olderFixed = CreateDummyFile("local", "CF7Launcher", "WebView2", "Fixed",
            "150.0.1000.1-AAA", "engine", "msedgewebview2.exe");
        string stagingFixed = CreateDummyFile("local", "CF7Launcher", "WebView2", "Fixed",
            ".staging-123", "engine", "msedgewebview2.exe");
        string invalidFixed = CreateDummyFile("local", "CF7Launcher", "WebView2", "Fixed",
            "150.0.1000.1-AAA.invalid-999", "engine", "msedgewebview2.exe");
        string workerFixed = CreateDummyFile("worker-wv2",
            "153.0.2000.2-BBB", "engine", "msedgewebview2.exe");
        string evergreenExe = CreateDummyFile("evergreen", "130.0.0.1", "msedgewebview2.exe");

        List<string> allCandidates = GpuPreferenceManager.CollectCandidateExecutables(
            projectRoot: projectRoot,
            currentProcessPath: currentCore,
            localAppData: localAppData,
            evergreenRoots: new[] { evergreenRoot },
            devProjectorPath: devProjector,
            fixedLock: lockSpec,
            workerCacheRoot: workerCache,
            includeAllSharedFixedVersions: true);

        Assert.Contains(currentCore, allCandidates, StringComparer.OrdinalIgnoreCase);
        Assert.Contains(rootedCore, allCandidates, StringComparer.OrdinalIgnoreCase);
        Assert.Contains(devProjector, allCandidates, StringComparer.OrdinalIgnoreCase);
        Assert.Contains(rootedProjector, allCandidates, StringComparer.OrdinalIgnoreCase);
        Assert.Contains(lockedFixed, allCandidates, StringComparer.OrdinalIgnoreCase);
        Assert.Contains(olderFixed, allCandidates, StringComparer.OrdinalIgnoreCase);
        Assert.Contains(workerFixed, allCandidates, StringComparer.OrdinalIgnoreCase);
        Assert.Contains(evergreenExe, allCandidates, StringComparer.OrdinalIgnoreCase);

        Assert.DoesNotContain(flashPlayer, allCandidates, StringComparer.OrdinalIgnoreCase);
        Assert.DoesNotContain(stagingFixed, allCandidates, StringComparer.OrdinalIgnoreCase);
        Assert.DoesNotContain(invalidFixed, allCandidates, StringComparer.OrdinalIgnoreCase);

        // Even if Flash Player is passed as currentProcessPath, it stays strictly excluded.
        List<string> flashAttempt = GpuPreferenceManager.CollectCandidateExecutables(
            projectRoot: projectRoot,
            currentProcessPath: flashPlayer,
            localAppData: localAppData,
            evergreenRoots: Array.Empty<string>(),
            devProjectorPath: "",
            fixedLock: lockSpec,
            workerCacheRoot: "",
            includeAllSharedFixedVersions: false);
        Assert.DoesNotContain(flashPlayer, flashAttempt, StringComparer.OrdinalIgnoreCase);

        // Scoped mode excludes older prior-version Fixed directories.
        List<string> scopedCandidates = GpuPreferenceManager.CollectCandidateExecutables(
            projectRoot: projectRoot,
            currentProcessPath: currentCore,
            localAppData: localAppData,
            evergreenRoots: new[] { evergreenRoot },
            devProjectorPath: devProjector,
            fixedLock: lockSpec,
            workerCacheRoot: workerCache,
            includeAllSharedFixedVersions: false);
        Assert.Contains(lockedFixed, scopedCandidates, StringComparer.OrdinalIgnoreCase);
        Assert.DoesNotContain(olderFixed, scopedCandidates, StringComparer.OrdinalIgnoreCase);
        Assert.DoesNotContain(workerFixed, scopedCandidates, StringComparer.OrdinalIgnoreCase);
    }

    [Fact]
    public void CollectCandidates_RejectsReparsePointsFailClosed()
    {
        string projectRoot = Path.Combine(_tempRoot, "project");
        string localAppData = Path.Combine(_tempRoot, "local");
        string outsideTarget = Path.Combine(_tempRoot, "outside");
        CreateDummyFile("outside", "engine", "msedgewebview2.exe");
        CreateDummyFile("outside", "CF7.Swf2Es.Dev.exe");

        string fixedRoot = Path.Combine(localAppData, "CF7Launcher", "WebView2", "Fixed");
        Directory.CreateDirectory(fixedRoot);
        string junctionedFixed = Path.Combine(fixedRoot, "999.0.0.1-LINK");
        CreateJunction(junctionedFixed, outsideTarget);

        string junctionedSwf2Es = Path.Combine(projectRoot, "runtime", "swf2es");
        CreateJunction(junctionedSwf2Es, outsideTarget);

        var lockSpec = CreateSampleLock();
        List<string> candidates = GpuPreferenceManager.CollectCandidateExecutables(
            projectRoot: projectRoot,
            currentProcessPath: "",
            localAppData: localAppData,
            evergreenRoots: Array.Empty<string>(),
            devProjectorPath: "",
            fixedLock: lockSpec,
            workerCacheRoot: "",
            includeAllSharedFixedVersions: true);

        string linkedWv2 = Path.GetFullPath(Path.Combine(junctionedFixed, "engine", "msedgewebview2.exe"));
        string linkedProjector = Path.GetFullPath(Path.Combine(junctionedSwf2Es, "CF7.Swf2Es.Dev.exe"));
        Assert.False(GpuPreferenceManager.IsSafeNonReparseUnderRoot(linkedWv2, localAppData));
        Assert.False(GpuPreferenceManager.IsSafeNonReparseUnderRoot(linkedProjector, projectRoot));
        Assert.DoesNotContain(linkedWv2, candidates, StringComparer.OrdinalIgnoreCase);
        Assert.DoesNotContain(linkedProjector, candidates, StringComparer.OrdinalIgnoreCase);

        // Escaping root also fails closed.
        Assert.False(GpuPreferenceManager.IsSafeNonReparseUnderRoot(
            Path.Combine(outsideTarget, "CF7.Swf2Es.Dev.exe"), projectRoot));
    }

    [Fact]
    public void PathValidation_B_N02_FailsClosedOnInaccessibleAncestorsAndMissingRoot_AllowsMissingExtractionSuffix()
    {
        const string localRoot = @"C:\Users\Test\AppData\Local";
        const string cf7Dir = @"C:\Users\Test\AppData\Local\CF7Launcher";
        const string wv2Dir = @"C:\Users\Test\AppData\Local\CF7Launcher\WebView2";
        const string fixedDir = @"C:\Users\Test\AppData\Local\CF7Launcher\WebView2\Fixed";
        const string verDir = @"C:\Users\Test\AppData\Local\CF7Launcher\WebView2\Fixed\154-HASH";
        const string engineDir = @"C:\Users\Test\AppData\Local\CF7Launcher\WebView2\Fixed\154-HASH\engine";
        const string exePath = @"C:\Users\Test\AppData\Local\CF7Launcher\WebView2\Fixed\154-HASH\engine\msedgewebview2.exe";

        // 1. Legitimate missing extraction suffix under positively verified existing root -> ALLOWED for missing-leaf mode.
        FileAttributes MissingSuffixAttrs(string p)
        {
            if (string.Equals(p, localRoot, StringComparison.OrdinalIgnoreCase))
                return FileAttributes.Directory;
            throw new DirectoryNotFoundException(p);
        }
        Assert.True(GpuPreferenceManager.IsSafeNonReparsePathAllowMissingLeaf(exePath, localRoot, MissingSuffixAttrs));
        Assert.False(GpuPreferenceManager.IsSafeNonReparseUnderRoot(exePath, localRoot, MissingSuffixAttrs));

        // 2. UnauthorizedAccessException on intermediate ancestor MUST fail closed (never treated as missing!).
        FileAttributes InaccessibleAncestorAttrs(string p)
        {
            if (string.Equals(p, localRoot, StringComparison.OrdinalIgnoreCase)
                || string.Equals(p, cf7Dir, StringComparison.OrdinalIgnoreCase))
                return FileAttributes.Directory;
            if (string.Equals(p, wv2Dir, StringComparison.OrdinalIgnoreCase))
                throw new UnauthorizedAccessException("denied: " + p);
            throw new DirectoryNotFoundException(p);
        }
        Assert.False(GpuPreferenceManager.IsSafeNonReparsePathAllowMissingLeaf(exePath, localRoot, InaccessibleAncestorAttrs));
        Assert.False(GpuPreferenceManager.IsSafeNonReparseUnderRoot(exePath, localRoot, InaccessibleAncestorAttrs));

        // 3. UnauthorizedAccessException on guard root itself (e.g. uninspectable workerCacheRoot) MUST fail closed!
        FileAttributes InaccessibleRootAttrs(string p)
        {
            if (string.Equals(p, fixedDir, StringComparison.OrdinalIgnoreCase))
                throw new UnauthorizedAccessException("root denied");
            throw new DirectoryNotFoundException(p);
        }
        Assert.False(GpuPreferenceManager.IsSafeNonReparsePathAllowMissingLeaf(exePath, fixedDir, InaccessibleRootAttrs));
        Assert.False(GpuPreferenceManager.IsSafeNonReparsePathAllowMissingLeaf(fixedDir, fixedDir, InaccessibleRootAttrs));

        // 4. Missing guard root MUST fail closed (positive verification of an existing trusted root is required).
        FileAttributes MissingRootAttrs(string p) => throw new DirectoryNotFoundException(p);
        Assert.False(GpuPreferenceManager.IsSafeNonReparsePathAllowMissingLeaf(exePath, fixedDir, MissingRootAttrs));

        // 5. Standalone file check MUST fail closed on UnauthorizedAccessException on any ancestor.
        FileAttributes StandaloneDeniedAncestor(string p)
        {
            if (string.Equals(p, exePath, StringComparison.OrdinalIgnoreCase))
                return FileAttributes.Normal;
            if (string.Equals(p, engineDir, StringComparison.OrdinalIgnoreCase))
                return FileAttributes.Directory;
            if (string.Equals(p, verDir, StringComparison.OrdinalIgnoreCase))
                throw new UnauthorizedAccessException("denied");
            return FileAttributes.Directory;
        }
        Assert.False(GpuPreferenceManager.IsSafeExistingStandaloneFile(exePath, StandaloneDeniedAncestor));

        // 6. Drive root normalization preserves "C:\" semantics cleanly.
        FileAttributes DriveRootAttrs(string p)
        {
            if (string.Equals(p, @"C:\", StringComparison.OrdinalIgnoreCase))
                return FileAttributes.Directory | FileAttributes.Hidden | FileAttributes.System;
            if (string.Equals(p, @"C:\app", StringComparison.OrdinalIgnoreCase))
                return FileAttributes.Directory;
            if (string.Equals(p, @"C:\app\core.exe", StringComparison.OrdinalIgnoreCase))
                return FileAttributes.Normal;
            throw new FileNotFoundException(p);
        }
        Assert.True(GpuPreferenceManager.IsSafeNonReparseUnderRoot(@"C:\app\core.exe", @"C:\", DriveRootAttrs));
    }

    [Fact]
    public void PreExistingHighPerformanceEntries_B_N01_SurviveOffOnAutoRepeatedRevertAndUserEdits()
    {
        var store = new InMemoryGpuPreferenceStore();
        string localAppData = Path.Combine(_tempRoot, "local-bn01");
        Directory.CreateDirectory(localAppData);
        var ownership = new GpuPreferenceManager.FileGpuPreferenceOwnershipStore(localAppData);

        string evergreenExe = @"C:\Program Files (x86)\Microsoft\EdgeWebView\Application\130\msedgewebview2.exe";
        string coreExe = @"C:\game\runtime\CRAZYFLASHER7MercenaryEmpire.Core.exe";
        string lockedWv2 = @"C:\local\CF7Launcher\WebView2\Fixed\154-HASH\engine\msedgewebview2.exe";
        string devProjector = @"C:\game\runtime\swf2es\CF7.Swf2Es.Dev.exe";
        string powerSavingExe = @"C:\game\other.exe";

        // User already configured Evergreen msedgewebview2.exe & Core.exe to High Performance (GpuPreference=2;).
        store.SetValue(evergreenExe, GpuPreferenceManager.HighPerformanceValue);
        store.SetValue(coreExe, GpuPreferenceManager.HighPerformanceValue);
        store.SetValue(powerSavingExe, "GpuPreference=1;");

        var candidates = new List<string> { evergreenExe, coreExe, lockedWv2, devProjector, powerSavingExe };

        // 1. Startup in mode=off MUST NOT delete user's pre-existing GpuPreference=2; entries!
        GpuPreferenceManager.ApplyIfNeededWithStore(
            @"C:\game", "off", store, () => candidates, () => true, () => true, ownership);
        Assert.Equal(GpuPreferenceManager.HighPerformanceValue, store.Entries[evergreenExe]);
        Assert.Equal(GpuPreferenceManager.HighPerformanceValue, store.Entries[coreExe]);
        Assert.Equal("GpuPreference=1;", store.Entries[powerSavingExe]);
        Assert.False(store.Entries.ContainsKey(lockedWv2));
        Assert.False(store.Entries.ContainsKey(devProjector));

        // Repeated Revert() with empty ownership MUST NOT delete pre-existing user GpuPreference=2; entries!
        GpuPreferenceManager.RevertWithStore(@"C:\game", store, ownership);
        GpuPreferenceManager.RevertWithStore(@"C:\game", store, ownership);
        Assert.Equal(GpuPreferenceManager.HighPerformanceValue, store.Entries[evergreenExe]);
        Assert.Equal(GpuPreferenceManager.HighPerformanceValue, store.Entries[coreExe]);

        // 2. Startup in mode=on writes ONLY missing entries (lockedWv2 & devProjector), leaving pre-existing entries unowned.
        GpuPreferenceManager.ApplyIfNeededWithStore(
            @"C:\game", "on", store, () => candidates, () => true, () => true, ownership);
        Assert.Equal(GpuPreferenceManager.HighPerformanceValue, store.Entries[evergreenExe]);
        Assert.Equal(GpuPreferenceManager.HighPerformanceValue, store.Entries[coreExe]);
        Assert.Equal(GpuPreferenceManager.HighPerformanceValue, store.Entries[lockedWv2]);
        Assert.Equal(GpuPreferenceManager.HighPerformanceValue, store.Entries[devProjector]);
        Assert.Equal("GpuPreference=1;", store.Entries[powerSavingExe]);

        // Simulate user changing devProjector to Power Saving during session.
        store.SetValue(devProjector, "GpuPreference=1;");

        // 3. Revert() removes ONLY lockedWv2 (CF7-created and still HighPerformanceValue);
        //    preserves user's pre-existing evergreenExe & coreExe (GpuPreference=2;), mid-session devProjector edit, and powerSavingExe!
        GpuPreferenceManager.RevertWithStore(@"C:\game", store, ownership);
        Assert.False(store.Entries.ContainsKey(lockedWv2));
        Assert.Equal(GpuPreferenceManager.HighPerformanceValue, store.Entries[evergreenExe]);
        Assert.Equal(GpuPreferenceManager.HighPerformanceValue, store.Entries[coreExe]);
        Assert.Equal("GpuPreference=1;", store.Entries[devProjector]);
        Assert.Equal("GpuPreference=1;", store.Entries[powerSavingExe]);

        // Repeated Revert() after cleanup remains strictly idempotent.
        GpuPreferenceManager.RevertWithStore(@"C:\game", store, ownership);
        Assert.Equal(GpuPreferenceManager.HighPerformanceValue, store.Entries[evergreenExe]);
        Assert.Equal(GpuPreferenceManager.HighPerformanceValue, store.Entries[coreExe]);
    }

    [Fact]
    public void CrashRecoveryManifest_B_N01_CleansOnlyPersistedCf7OwnedEntries_AndRejectsReparseManifestDir()
    {
        var store = new InMemoryGpuPreferenceStore();
        string localAppData = Path.Combine(_tempRoot, "local-crash");
        Directory.CreateDirectory(localAppData);
        var ownership = new GpuPreferenceManager.FileGpuPreferenceOwnershipStore(localAppData);

        string evergreenExe = @"C:\pf\Microsoft\EdgeWebView\Application\130\msedgewebview2.exe";
        string coreExe = @"C:\game\runtime\CRAZYFLASHER7MercenaryEmpire.Core.exe";
        string lockedWv2 = @"C:\local\CF7Launcher\WebView2\Fixed\154-HASH\engine\msedgewebview2.exe";

        // User already owned Evergreen GpuPreference=2;.
        store.SetValue(evergreenExe, GpuPreferenceManager.HighPerformanceValue);

        var candidates = new List<string> { evergreenExe, coreExe, lockedWv2 };
        GpuPreferenceManager.ApplyIfNeededWithStore(
            @"C:\game", "on", store, () => candidates, () => true, () => true, ownership);

        Assert.True(File.Exists(ownership.ManifestPath));
        Dictionary<string, string> persisted = ownership.Load();
        Assert.Equal(2, persisted.Count);
        Assert.True(persisted.ContainsKey(coreExe));
        Assert.True(persisted.ContainsKey(lockedWv2));
        Assert.False(persisted.ContainsKey(evergreenExe));

        // Simulate hard crash (in-memory _appliedPaths lost, Revert never ran) + intervening user edit on lockedWv2.
        GpuPreferenceManager.ResetStateForTests();
        store.SetValue(lockedWv2, "GpuPreference=1;");

        // Next launch in mode=off cleans ONLY coreExe from manifest, preserves user's edit on lockedWv2 & pre-existing evergreenExe!
        GpuPreferenceManager.ApplyIfNeededWithStore(
            @"C:\game", "off", store, () => candidates, () => true, () => true, ownership);

        Assert.False(store.Entries.ContainsKey(coreExe));
        Assert.Equal("GpuPreference=1;", store.Entries[lockedWv2]);
        Assert.Equal(GpuPreferenceManager.HighPerformanceValue, store.Entries[evergreenExe]);
        Assert.False(File.Exists(ownership.ManifestPath));

        // Reparse-pointed CF7Launcher folder under LocalAppData fails closed on Load/Save.
        string badLocal = Path.Combine(_tempRoot, "local-reparse");
        string outsideDir = Path.Combine(_tempRoot, "outside-manifest");
        Directory.CreateDirectory(badLocal);
        Directory.CreateDirectory(outsideDir);
        string cf7Link = Path.Combine(badLocal, "CF7Launcher");
        CreateJunction(cf7Link, outsideDir);

        var badOwnership = new GpuPreferenceManager.FileGpuPreferenceOwnershipStore(badLocal);
        Assert.False(badOwnership.TrySave(new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase) { [coreExe] = null }));
        GpuPreferenceManager.ApplyIfNeededWithStore(
            @"C:\game", "on", store, () => candidates, () => true, () => true, badOwnership);
        Assert.False(store.Entries.ContainsKey(coreExe));
        Assert.False(File.Exists(Path.Combine(outsideDir, "gpu-pref-owned.v1.json")));
        Assert.Empty(badOwnership.Load());
    }

    [Theory]
    [InlineData("on")]
    [InlineData("auto")]
    public void OwnershipManifestFailure_SkipsNewPreferencesAndNeverClaimsUserEntries(string mode)
    {
        const string core = @"C:\game\runtime\CRAZYFLASHER7MercenaryEmpire.Core.exe";
        const string user = @"C:\shared\msedgewebview2.exe";
        var store = new InMemoryGpuPreferenceStore();
        store.SetValue(user, GpuPreferenceManager.HighPerformanceValue);
        var candidates = new List<string> { core, user };
        var ownership = new GpuPreferenceManager.FileGpuPreferenceOwnershipStore(_tempRoot);
        // A directory at the destination forces the final file move to fail even as administrator.
        Directory.CreateDirectory(ownership.ManifestPath);
        GpuPreferenceManager.ApplyIfNeededWithStore(
            @"C:\game", mode, store, () => candidates, () => true, () => true, ownership);
        Assert.False(store.Entries.ContainsKey(core));
        Assert.Empty(Directory.GetFiles(Path.GetDirectoryName(ownership.ManifestPath)));
        // An independently created entry must not be mistaken for an in-memory CF7 write.
        store.SetValue(core, GpuPreferenceManager.HighPerformanceValue);
        GpuPreferenceManager.RevertWithStore(@"C:\game", store, ownership);
        Assert.Equal(GpuPreferenceManager.HighPerformanceValue, store.Entries[core]);
        Assert.Equal(GpuPreferenceManager.HighPerformanceValue, store.Entries[user]);
    }

    [Fact]
    public void OwnershipManifest_RejectsFlashPlayerAndUnlistedExecutablesOnLoadAndRevert()
    {
        var store = new InMemoryGpuPreferenceStore();
        string localAppData = Path.Combine(_tempRoot, "local-allowlist");
        Directory.CreateDirectory(Path.Combine(localAppData, "CF7Launcher"));
        var ownership = new GpuPreferenceManager.FileGpuPreferenceOwnershipStore(localAppData);

        string coreExe = @"C:\game\runtime\CRAZYFLASHER7MercenaryEmpire.Core.exe";
        string wv2Exe = @"C:\local\CF7Launcher\WebView2\Fixed\154-HASH\engine\msedgewebview2.exe";
        string devProjector = @"C:\game\runtime\swf2es\CF7.Swf2Es.Dev.exe";
        string flashPlayer = @"C:\game\Adobe Flash Player 20.exe";
        string unrelatedExe = @"C:\Windows\System32\notepad.exe";

        foreach (string path in new[] { coreExe, wv2Exe, devProjector, flashPlayer, unrelatedExe })
            store.SetValue(path, GpuPreferenceManager.HighPerformanceValue);

        string tamperedManifest = "{\"v\":1,\"owned\":{"
            + "\"C:\\\\game\\\\runtime\\\\CRAZYFLASHER7MercenaryEmpire.Core.exe\":null,"
            + "\"C:\\\\local\\\\CF7Launcher\\\\WebView2\\\\Fixed\\\\154-HASH\\\\engine\\\\msedgewebview2.exe\":null,"
            + "\"C:\\\\game\\\\runtime\\\\swf2es\\\\CF7.Swf2Es.Dev.exe\":null,"
            + "\"C:\\\\game\\\\Adobe Flash Player 20.exe\":null,"
            + "\"C:\\\\Windows\\\\System32\\\\notepad.exe\":null}}";
        File.WriteAllText(ownership.ManifestPath, tamperedManifest);

        Dictionary<string, string> loaded = ownership.Load();
        Assert.Equal(3, loaded.Count);
        Assert.True(loaded.ContainsKey(coreExe));
        Assert.True(loaded.ContainsKey(wv2Exe));
        Assert.True(loaded.ContainsKey(devProjector));
        Assert.False(loaded.ContainsKey(flashPlayer));
        Assert.False(loaded.ContainsKey(unrelatedExe));

        GpuPreferenceManager.RevertWithStore(@"C:\game", store, ownership);

        Assert.False(store.Entries.ContainsKey(coreExe));
        Assert.False(store.Entries.ContainsKey(wv2Exe));
        Assert.False(store.Entries.ContainsKey(devProjector));
        // Excluded Flash Player & unlisted third-party executables MUST survive intact.
        Assert.Equal(GpuPreferenceManager.HighPerformanceValue, store.Entries[flashPlayer]);
        Assert.Equal(GpuPreferenceManager.HighPerformanceValue, store.Entries[unrelatedExe]);
    }

    [Theory]
    [InlineData(true, true, true)]
    [InlineData(true, false, false)]
    [InlineData(false, true, false)]
    [InlineData(false, false, false)]
    public void ApplyAuto_RequiresBothDiscreteGpuAndAcPower(bool hasDiscreteGpu, bool onAcPower, bool expectedWritten)
    {
        var store = new InMemoryGpuPreferenceStore();
        string coreExe = @"C:\game\runtime\CRAZYFLASHER7MercenaryEmpire.Core.exe";
        var candidates = new List<string> { coreExe };

        GpuPreferenceManager.ApplyIfNeededWithStore(
            @"C:\game",
            "auto",
            store,
            () => candidates,
            () => hasDiscreteGpu,
            () => onAcPower,
            new GpuPreferenceManager.FileGpuPreferenceOwnershipStore(_tempRoot));

        Assert.Equal(expectedWritten, store.Entries.ContainsKey(coreExe));
        if (expectedWritten)
            Assert.Equal(GpuPreferenceManager.HighPerformanceValue, store.Entries[coreExe]);
    }
}
