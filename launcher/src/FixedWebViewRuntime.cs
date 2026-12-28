using System;
using System.Buffers;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;
using Newtonsoft.Json;
using CF7Launcher.Guardian;

namespace CF7Launcher
{
    /// <summary>One immutable engine for every production WebView. The signed CAB is shipped in
    /// manifest-covered chunks; its complete, hash-checked contents are materialized per user.</summary>
    internal static class FixedWebViewRuntime
    {
        internal sealed class Entry
        {
            public string Path { get; set; }
            public long Size { get; set; }
            public string Sha256 { get; set; }
        }

        internal sealed class RuntimeLock
        {
            public string Schema { get; set; }
            public string Version { get; set; }
            public string Architecture { get; set; }
            public string CabSha256 { get; set; }
            public long CabSize { get; set; }
            public string ExtractedDirectory { get; set; }
            public Entry[] Parts { get; set; }
            public Entry[] Files { get; set; }
        }

        private static readonly Lazy<RuntimeLock> Specification = new Lazy<RuntimeLock>(ReadLock);
        private static bool _runtimeBundleVerified;
        private static string _workerCacheRoot;
        private static readonly Lazy<Task<string>> Prepared = new Lazy<Task<string>>(
            () => Task.Run(PrepareSelectedRuntime));

        internal static void ConfigureWorkerCache(string privateCacheRoot)
        {
            if (Prepared.IsValueCreated) throw new InvalidOperationException("Worker cache must be selected before WebView2 preparation.");
            _workerCacheRoot = CF7Launcher.ArenaWorker.ArenaWorkerPolicy.CanonicalPath(privateCacheRoot);
        }

        private static string PrepareSelectedRuntime()
        {
            string shared = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "CF7Launcher", "WebView2", "Fixed");
            if (_workerCacheRoot != null)
                return PrepareWorkerRuntime(Path.Combine(AppContext.BaseDirectory, "webview2"), shared, _workerCacheRoot,
                    Specification.Value, Volatile.Read(ref _runtimeBundleVerified));
            return Prepare(Path.Combine(AppContext.BaseDirectory, "webview2"), shared,
                Specification.Value, Volatile.Read(ref _runtimeBundleVerified));
        }

        internal static string PrepareWorkerRuntime(string payload, string shared, string privateCache,
            RuntimeLock specification, bool verified)
        {
            // Existing immutable engines may be shared read-only. A Worker
            // never quarantines or repairs the ordinary user's cache.
            string existing = SafePath(SafePath(shared, specification.Version + "-" + specification.CabSha256), "engine");
            try { VerifyTree(existing, specification.Files, cachedEngine: true); return existing; }
            catch (Exception ex) when (IsRecoverableCacheError(ex)) { }
            return Prepare(payload, privateCache, specification, verified);
        }

        internal static void AdmitVerifiedRuntime(string runtimeDirectory)
        {
            string actual = Path.GetFullPath(AppContext.BaseDirectory).TrimEnd(Path.DirectorySeparatorChar);
            string verified = Path.GetFullPath(runtimeDirectory).TrimEnd(Path.DirectorySeparatorChar);
            if (!string.Equals(actual, verified, StringComparison.OrdinalIgnoreCase)
                || !string.Equals(new DirectoryInfo(verified).Name, "runtime", StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("Verified runtime admission belongs to another directory.");
            string manifest = Path.Combine(verified, "cf7-runtime-manifest.tsv");
            Volatile.Write(ref _runtimeBundleVerified,
                ManifestCoversPayload(File.ReadLines(manifest), Specification.Value));
        }

        internal static bool ManifestCoversPayload(IEnumerable<string> lines, RuntimeLock specification)
        {
            var expected = specification.Parts.ToDictionary(part => "runtime/webview2/" + part.Path,
                StringComparer.OrdinalIgnoreCase);
            var admitted = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (string line in lines)
            {
                string[] fields = line.Split('\t');
                if (fields.Length != 4 || fields[0] != "file" || !expected.TryGetValue(fields[1], out Entry part)) continue;
                if (!long.TryParse(fields[2], System.Globalization.NumberStyles.None,
                    System.Globalization.CultureInfo.InvariantCulture, out long size)
                    || size != part.Size || !string.Equals(fields[3], part.Sha256, StringComparison.OrdinalIgnoreCase)
                    || !admitted.Add(fields[1])) return false;
            }
            return admitted.Count == expected.Count;
        }

        /// <summary>
        /// 终端前端以 iframe 嵌在 overlay.local 里；Chromium 默认按 top-level site
        /// 分区第三方 localStorage，导致同源但独立打开的 /config 配置页读不到终端设置。
        /// 本地终端是本应用的受信页面，关闭分区让 iframe 与配置浮窗共用同一份存储。
        /// </summary>
        internal const string StorageSharingBrowserArguments =
            "--disable-features=ThirdPartyStoragePartitioning";

        internal static CoreWebView2EnvironmentOptions CreateStorageSharingOptions()
        {
            return new CoreWebView2EnvironmentOptions(StorageSharingBrowserArguments);
        }

        internal static string DevelopmentBrowserFolder => Prepared.Value.GetAwaiter().GetResult();

        internal static string EnsureAvailable()
        {
            string folder = Prepared.Value.GetAwaiter().GetResult();
            ValidateVersion(CoreWebView2Environment.GetAvailableBrowserVersionString(folder));
            return Specification.Value.Version;
        }

        internal static async Task<CoreWebView2Environment> CreateAsync(string userDataFolder,
            CoreWebView2EnvironmentOptions options = null)
        {
            string folder = await Prepared.Value;
            // Engine upgrades and rollbacks must not migrate each other's browser profile.
            string profile = System.IO.Path.Combine(userDataFolder, "fixed-" + Specification.Value.Version);
            var environment = await CoreWebView2Environment.CreateAsync(folder, profile, options);
            ValidateVersion(environment.BrowserVersionString);
            return environment;
        }

        internal static void ValidateCore(CoreWebView2 core)
        {
            string folder = Prepared.Value.GetAwaiter().GetResult();
            using var process = Process.GetProcessById(checked((int)core.BrowserProcessId));
            string actual = process.MainModule.FileName;
            string expected = System.IO.Path.Combine(folder, "msedgewebview2.exe");
            // MSIX desktop hosts can redirect LocalAppData transparently. Compare final file
            // paths, not a logical path against Process.MainModule's physical cache path.
            if (!string.Equals(ResolvePhysicalPath(actual), ResolvePhysicalPath(expected), StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("WebView2 engine path differs from the bundled runtime: " + actual);
            LogManager.Log("[WebView2] fixed runtime version=" + Specification.Value.Version
                + " cabSha256=" + Specification.Value.CabSha256 + " browser=" + actual);
        }

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern uint GetFinalPathNameByHandle(SafeFileHandle file, StringBuilder path, uint length, uint flags);

        internal static string ResolvePhysicalPath(string path)
        {
            using var file = File.OpenRead(path);
            var result = new StringBuilder(1024);
            uint length = GetFinalPathNameByHandle(file.SafeFileHandle, result, (uint)result.Capacity, 0);
            if (length == 0) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
            if (length >= result.Capacity)
            {
                result = new StringBuilder(checked((int)length + 1));
                length = GetFinalPathNameByHandle(file.SafeFileHandle, result, (uint)result.Capacity, 0);
                if (length == 0 || length >= result.Capacity) throw new IOException("Cannot resolve fixed WebView2 physical path.");
            }
            return result.ToString();
        }

        internal static RuntimeLock ReadLock()
        {
            using var stream = typeof(FixedWebViewRuntime).Assembly.GetManifestResourceStream(
                "CF7Launcher.webview2-runtime.lock.json");
            using var reader = new StreamReader(stream ?? throw new InvalidDataException("Missing WebView2 lock."));
            var value = JsonConvert.DeserializeObject<RuntimeLock>(reader.ReadToEnd());
            if (value == null || value.Schema != "cf7-fixed-webview2.v1" || value.Architecture != "x64"
                || !System.Version.TryParse(value.Version, out _) || !IsHash(value.CabSha256)
                || value.CabSize <= 0 || value.Parts == null || value.Parts.Length == 0
                || value.Files == null || value.Files.Length == 0)
                throw new InvalidDataException("Invalid WebView2 lock.");
            SafePath("C:\\runtime", value.ExtractedDirectory);
            foreach (var item in value.Parts.Concat(value.Files))
            {
                SafePath("C:\\runtime", item.Path);
                if (item.Size < 0 || !IsHash(item.Sha256)) throw new InvalidDataException("Invalid WebView2 file lock.");
            }
            return value;
        }

        private static bool IsHash(string hash) => hash != null && hash.Length == 64
            && hash.All(c => (c >= '0' && c <= '9') || (c >= 'A' && c <= 'F'));

        private static void ValidateVersion(string actual)
        {
            if (!string.Equals(actual, Specification.Value.Version, StringComparison.Ordinal))
                throw new InvalidOperationException("Expected fixed WebView2 " + Specification.Value.Version
                    + "; loaded " + actual + ". Check WebView2 environment or policy overrides.");
        }

        internal static string SafePath(string root, string relative)
        {
            if (string.IsNullOrEmpty(relative) || relative.Contains('\\') || relative.Contains(':')
                || relative.Split('/').Any(s => s.Length == 0 || s == "." || s == ".."
                    || s.EndsWith(' ') || s.EndsWith('.')))
                throw new InvalidDataException("Unsafe WebView2 path: " + relative);
            string fullRoot = System.IO.Path.GetFullPath(root).TrimEnd(System.IO.Path.DirectorySeparatorChar);
            string full = System.IO.Path.GetFullPath(System.IO.Path.Combine(fullRoot, relative));
            if (!full.StartsWith(fullRoot + System.IO.Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("WebView2 path escaped its root.");
            return full;
        }

        private static void RejectReparseAncestors(string path)
        {
            for (var directory = new DirectoryInfo(path); directory != null; directory = directory.Parent)
                if (directory.Exists && (directory.Attributes & FileAttributes.ReparsePoint) != 0)
                    throw new InvalidDataException("WebView2 cache cannot use a reparse point: " + directory.FullName);
        }

        private static IEnumerable<string> EnumerateFiles(string root)
        {
            foreach (string path in Directory.EnumerateFileSystemEntries(root))
            {
                var attributes = File.GetAttributes(path);
                if ((attributes & FileAttributes.ReparsePoint) != 0)
                    throw new InvalidDataException("WebView2 tree contains a reparse point: " + path);
                if ((attributes & FileAttributes.Directory) == 0) yield return path;
                else foreach (string child in EnumerateFiles(path)) yield return child;
            }
        }

        internal static void VerifyTree(string root, Entry[] entries, bool cachedEngine = false)
        {
            long started = Stopwatch.GetTimestamp();
            RejectReparseAncestors(root);
            if (!Directory.Exists(root)) throw new DirectoryNotFoundException(root);
            var expected = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var paths = new string[entries.Length];
            long bytes = 0;
            bool verified = false;
            try
            {
                for (int i = 0; i < entries.Length; i++)
                {
                    paths[i] = SafePath(root, entries[i].Path);
                    if (!expected.Add(paths[i])) throw new InvalidDataException("Duplicate WebView2 file: " + entries[i].Path);
                }
                void CheckFile(int i)
                {
                    VerifyFile(paths[i], entries[i].Size, entries[i].Sha256);
                    Interlocked.Add(ref bytes, entries[i].Size);
                }
                int readers = cachedEngine ? Math.Clamp(Environment.ProcessorCount / 2, 1, 4) : 1;
                if (readers > 1 && entries.Length > 1)
                {
                    var ordered = Enumerable.Range(0, entries.Length).OrderByDescending(i => entries[i].Size);
                    try
                    {
                        Parallel.ForEach(ordered, new ParallelOptions { MaxDegreeOfParallelism = readers }, CheckFile);
                    }
                    catch (AggregateException e)
                    {
                        // Restoration and worker fallback handle the same exceptions as serial verification.
                        var failures = e.Flatten().InnerExceptions;
                        if (!failures.All(IsRecoverableCacheError)) throw;
                        System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(failures[0]).Throw();
                    }
                }
                else
                {
                    for (int i = 0; i < entries.Length; i++) CheckFile(i);
                }
                foreach (string file in EnumerateFiles(root))
                    if (!expected.Remove(file)) throw new InvalidDataException("Unexpected WebView2 file: " + file);
                if (expected.Count != 0) throw new InvalidDataException("Incomplete WebView2 tree.");
                verified = true;
            }
            finally
            {
                PerfTrace.Duration("webview2.verify_tree", started,
                    "files=" + entries.Length + " bytes=" + bytes + " verified=" + verified
                    + " tree=" + new DirectoryInfo(root).Name);
            }
        }

        private static bool IsRecoverableCacheError(Exception error) =>
            error is IOException || error is InvalidDataException || error is UnauthorizedAccessException;

        internal static void VerifyFile(string path, long size, string hash)
        {
            byte[] buffer = ArrayPool<byte>.Shared.Rent(256 * 1024);
            try { VerifyFile(path, size, hash, buffer); }
            finally { ArrayPool<byte>.Shared.Return(buffer); }
        }

        private static void VerifyFile(string path, long size, string hash, byte[] buffer)
        {
            if (!File.Exists(path) || new FileInfo(path).Length != size
                || (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
                throw new InvalidDataException("Missing or invalid WebView2 payload: " + path);
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read,
                4096, FileOptions.SequentialScan);
            if (stream.Length != size) throw new InvalidDataException("WebView2 payload size changed: " + path);
            using var digest = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
            long readBytes = 0;
            int read;
            while ((read = stream.Read(buffer, 0, buffer.Length)) != 0)
            {
                digest.AppendData(buffer, 0, read);
                readBytes += read;
            }
            if (readBytes != size || !string.Equals(Convert.ToHexString(digest.GetHashAndReset()), hash, StringComparison.Ordinal))
                throw new InvalidDataException("WebView2 payload hash mismatch: " + path);
        }

        internal static string Prepare(string payload, string cacheRoot, RuntimeLock specification,
            bool runtimeBundleVerified = false)
        {
            RejectReparseAncestors(payload);
            RejectReparseAncestors(cacheRoot);
            string entryRoot = SafePath(cacheRoot, specification.Version + "-" + specification.CabSha256);
            string engine = SafePath(entryRoot, "engine");
            using var mutex = new Mutex(false, "Local\\CF7-FixedWebView2-" + specification.CabSha256);
            bool acquired;
            long waitStarted = Stopwatch.GetTimestamp();
            try { acquired = mutex.WaitOne(TimeSpan.FromMinutes(3)); }
            catch (AbandonedMutexException) { acquired = true; }
            PerfTrace.Duration("webview2.prepare_mutex", waitStarted, "acquired=" + acquired);
            if (!acquired) throw new TimeoutException("Another process is preparing the fixed WebView2 runtime.");
            try
            {
                // Core's native verifier covers the shipped chunks. Only reuse
                // that admission when those chunks are not used by this launch.
                if (!runtimeBundleVerified) VerifyTree(payload, specification.Parts);
                if (Directory.Exists(entryRoot))
                {
                    try
                    {
                        VerifyTree(engine, specification.Files, cachedEngine: true);
                        PerfTrace.Mark("webview2.cache_verified", "bundleAdmissionReused=" + runtimeBundleVerified);
                        return engine;
                    }
                    catch (Exception error) when (IsRecoverableCacheError(error))
                    {
                        // Keep evidence and any active browser's files; never recursively delete a suspect tree.
                        RejectReparseAncestors(entryRoot);
                        Directory.Move(entryRoot, entryRoot + ".invalid-" + Guid.NewGuid().ToString("N"));
                        LogManager.Log("[WebView2] quarantined invalid fixed runtime: " + error.Message);
                    }
                }
                // Cache creation always revalidates the bytes that will be expanded,
                // including changes made after the initial bundle verification.
                if (runtimeBundleVerified) VerifyTree(payload, specification.Parts);
                Directory.CreateDirectory(cacheRoot);
                string staging = SafePath(cacheRoot, ".staging-" + Guid.NewGuid().ToString("N"));
                Directory.CreateDirectory(staging);
                string cab = SafePath(staging, "runtime.cab");
                using (var output = new FileStream(cab, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                    foreach (var part in specification.Parts)
                    {
                        using var input = File.OpenRead(SafePath(payload, part.Path));
                        input.CopyTo(output);
                    }
                VerifyFile(cab, specification.CabSize, specification.CabSha256);
                RunSystemTool("expand.exe", new[] { "-F:*", cab, staging });
                File.Delete(cab);
                string stagedEngine = SafePath(staging, specification.ExtractedDirectory);
                VerifyTree(stagedEngine, specification.Files);
                GrantAppContainerReadAccess(stagedEngine);
                Directory.Move(stagedEngine, SafePath(staging, "engine"));
                Directory.Move(staging, entryRoot);
                LogManager.Log("[WebView2] materialized fixed runtime " + specification.Version);
                return engine;
            }
            finally { mutex.ReleaseMutex(); }
        }

        private static void GrantAppContainerReadAccess(string folder)
        {
            // Fixed Runtime >=120 requires these rights for unpackaged Win32 apps on Windows 10.
            if (Environment.OSVersion.Version.Build >= 22000) return;
            RunSystemTool("icacls.exe", new[] { folder, "/grant",
                "*S-1-15-2-1:(OI)(CI)(RX)", "*S-1-15-2-2:(OI)(CI)(RX)", "/T", "/Q" });
        }

        private static void RunSystemTool(string name, IEnumerable<string> arguments)
        {
            var start = new ProcessStartInfo(System.IO.Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.System), name))
            { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
            foreach (string argument in arguments) start.ArgumentList.Add(argument);
            using var process = Process.Start(start);
            var output = process.StandardOutput.ReadToEndAsync();
            var error = process.StandardError.ReadToEndAsync();
            if (!process.WaitForExit(120000))
            {
                process.Kill(true);
                throw new TimeoutException("Fixed WebView2 preparation timed out: " + name);
            }
            if (process.ExitCode != 0)
                throw new IOException("Fixed WebView2 preparation failed: " + name + " " + error.GetAwaiter().GetResult());
            output.GetAwaiter().GetResult();
        }
    }
}
