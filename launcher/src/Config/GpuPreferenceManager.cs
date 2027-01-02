using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using CF7Launcher.Guardian;
using Microsoft.Win32;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Vortice.DXGI;

namespace CF7Launcher.Config
{
    /// <summary>
    /// 管理 HKCU\Software\Microsoft\DirectX\UserGpuPreferences 下的 per-application GPU 偏好条目。
    ///
    /// 模式 (mode)：
    ///   off  = 启动时只回收历史由 CF7 自身登记过的遗留条目，不写入新条目。默认。
    ///   auto = 同时满足"探测到独显"与"接 AC 电源"才写入；否则仅回收 CF7 自身遗留条目。
    ///   on   = 跳过显卡、电源判断，尝试写入缺失的候选条目。
    ///   eco = 优先节能。
    ///   写入前必须成功保存所有权清单，否则本轮跳过新增条目。
    ///
    /// 管理 Core launcher、Evergreen/Fixed WebView2 (msedgewebview2.exe) 与 CF7.Swf2Es.Dev.exe；
    /// 始终排除 Adobe Flash Player 20.exe（引擎与独显驱动兼容性存疑）。
    /// 严格按显式所有权清单管理：绝不覆盖或删除任何预先存在的用户条目（即使值同为 GpuPreference=2;），
    /// 退出时仅回收本轮或崩溃清单中由 CF7 实际写入且当前值仍为本次写入值的条目。
    /// </summary>
    public static class GpuPreferenceManager
    {
        private const string RegistryPath = @"Software\Microsoft\DirectX\UserGpuPreferences";
        internal const string HighPerformanceValue = "GpuPreference=2;";
        internal const string PowerSavingValue = "GpuPreference=1;";
        // v1 null entries represent an absent prior value and a high-performance write.
        // A typed object on disk keeps eco receipts invisible to pre-eco clients.
        private const string OwnedEco = "\0owned-eco";
        private const string ExcludedFlashPlayerLeaf = "Adobe Flash Player 20.exe";
        private const string OwnershipManifestFileName = "gpu-pref-owned.v1.json";
        private static readonly HashSet<string> ManagedExecutableLeaves = new(StringComparer.OrdinalIgnoreCase)
        {
            "CRAZYFLASHER7MercenaryEmpire.Core.exe",
            "msedgewebview2.exe",
            "CF7.Swf2Es.Dev.exe"
        };
        private const int IntelVendorId = 0x8086;
        private const int MicrosoftVendorId = 0x1414;

        private static readonly object _lock = new object();
        private static Dictionary<string, string> _appliedPaths;

        internal interface IGpuPreferenceStore
        {
            bool TryGetValue(string path, out string value, out bool exists);
            void SetValue(string path, string value);
            void DeleteValue(string path);
        }

        internal interface IGpuPreferenceOwnershipStore
        {
            Dictionary<string, string> Load();
            bool TrySave(Dictionary<string, string> owned);
            void Clear();
        }

        private sealed class RegistryGpuPreferenceStore : IGpuPreferenceStore
        {
            internal static readonly RegistryGpuPreferenceStore Instance = new RegistryGpuPreferenceStore();

            public bool TryGetValue(string path, out string value, out bool exists)
            {
                value = null;
                exists = false;
                try
                {
                    using RegistryKey key = Registry.CurrentUser.OpenSubKey(RegistryPath, writable: false);
                    if (key == null) return true;
                    object raw = key.GetValue(path, null);
                    if (raw == null) return true;
                    exists = true;
                    value = raw as string ?? raw.ToString();
                    return true;
                }
                catch (Exception ex)
                {
                    LogManager.Log("[GpuPref] read failed for " + path + ": " + ex.Message);
                    return false;
                }
            }

            public void SetValue(string path, string value)
            {
                using RegistryKey key = Registry.CurrentUser.CreateSubKey(RegistryPath);
                if (key == null)
                    throw new IOException("failed to open/create registry key");
                key.SetValue(path, value, RegistryValueKind.String);
            }

            public void DeleteValue(string path)
            {
                using RegistryKey key = Registry.CurrentUser.OpenSubKey(RegistryPath, writable: true);
                if (key == null) return;
                key.DeleteValue(path, throwOnMissingValue: false);
            }
        }

        internal sealed class FileGpuPreferenceOwnershipStore : IGpuPreferenceOwnershipStore
        {
            private readonly string _localAppData;
            private readonly string _manifestPath;

            internal FileGpuPreferenceOwnershipStore(string localAppData)
            {
                _localAppData = localAppData;
                _manifestPath = string.IsNullOrWhiteSpace(localAppData)
                    ? null
                    : Path.Combine(localAppData, "CF7Launcher", OwnershipManifestFileName);
            }

            internal string ManifestPath => _manifestPath;

            public Dictionary<string, string> Load()
            {
                var result = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                if (string.IsNullOrWhiteSpace(_localAppData) || string.IsNullOrWhiteSpace(_manifestPath))
                    return result;
                if (!IsSafeExistingFileUnderRoot(_manifestPath, _localAppData))
                    return result;
                try
                {
                    string json = File.ReadAllText(_manifestPath);
                    JObject root = JObject.Parse(json);
                    if (root.Value<int?>("v") != 1) return result;
                    if (root["owned"] is not JObject ownedObj) return result;
                    foreach (JProperty prop in ownedObj.Properties())
                    {
                        if (!IsManagedExecutablePath(prop.Name))
                            continue;
                        if (prop.Value.Type == JTokenType.Null)
                            result[prop.Name] = null;
                        else if (prop.Value is JObject receipt && receipt.Count == 1 &&
                            receipt["written"]?.Type == JTokenType.String && receipt.Value<string>("written") == PowerSavingValue)
                            result[prop.Name] = OwnedEco;
                        else if (prop.Value.Type == JTokenType.String && prop.Value.Value<string>() != OwnedEco)
                            result[prop.Name] = prop.Value.Value<string>();
                    }
                }
                catch (Exception ex)
                {
                    LogManager.Log("[GpuPref] load ownership manifest failed: " + ex.Message);
                    result.Clear();
                }
                return result;
            }

            public bool TrySave(Dictionary<string, string> owned)
            {
                if (owned == null || owned.Count == 0) return false;
                if (string.IsNullOrWhiteSpace(_localAppData) || string.IsNullOrWhiteSpace(_manifestPath))
                {
                    LogManager.Log("[GpuPref] save ownership manifest skipped: localAppData unavailable");
                    return false;
                }
                if (!IsSafeNonReparsePathAllowMissingLeaf(_manifestPath, _localAppData))
                {
                    LogManager.Log("[GpuPref] save ownership manifest rejected: unsafe manifest path");
                    return false;
                }

                string tmpPath = null;
                try
                {
                    string parentDir = Path.GetDirectoryName(_manifestPath);
                    Directory.CreateDirectory(parentDir);
                    if (!IsSafeExistingDirectoryUnderRoot(parentDir, _localAppData))
                    {
                        LogManager.Log("[GpuPref] save ownership manifest rejected: unsafe parent directory");
                        return false;
                    }

                    var ownedObj = new JObject();
                    foreach (KeyValuePair<string, string> entry in owned)
                    {
                        ownedObj[entry.Key] = entry.Value == OwnedEco
                            ? new JObject { ["written"] = PowerSavingValue }
                            : entry.Value == null
                            ? JValue.CreateNull()
                            : new JValue(entry.Value);
                    }
                    var doc = new JObject
                    {
                        ["v"] = 1,
                        ["owned"] = ownedObj
                    };

                    tmpPath = Path.Combine(parentDir, OwnershipManifestFileName + ".tmp." + Guid.NewGuid().ToString("N"));
                    if (!IsSafeNonReparsePathAllowMissingLeaf(tmpPath, _localAppData))
                    {
                        LogManager.Log("[GpuPref] save ownership manifest rejected: unsafe temp path");
                        return false;
                    }
                    File.WriteAllText(tmpPath, doc.ToString(Formatting.None));
                    if (!IsSafeNonReparsePathAllowMissingLeaf(_manifestPath, _localAppData))
                    {
                        try { File.Delete(tmpPath); } catch { }
                        LogManager.Log("[GpuPref] save ownership manifest rejected: manifest path changed");
                        return false;
                    }
                    File.Move(tmpPath, _manifestPath, overwrite: true);
                    tmpPath = null;
                    return true;
                }
                catch (Exception ex)
                {
                    LogManager.Log("[GpuPref] save ownership manifest failed: " + ex.Message);
                    if (tmpPath != null)
                    {
                        try { File.Delete(tmpPath); } catch { }
                    }
                    return false;
                }
            }

            public void Clear()
            {
                if (string.IsNullOrWhiteSpace(_localAppData) || string.IsNullOrWhiteSpace(_manifestPath))
                    return;
                if (!IsSafeExistingFileUnderRoot(_manifestPath, _localAppData))
                    return;
                try { File.Delete(_manifestPath); }
                catch (Exception ex) { LogManager.Log("[GpuPref] clear ownership manifest failed: " + ex.Message); }
            }
        }

        private static FileGpuPreferenceOwnershipStore DefaultOwnershipStore() =>
            new FileGpuPreferenceOwnershipStore(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData));

        [StructLayout(LayoutKind.Sequential)]
        private struct SYSTEM_POWER_STATUS
        {
            public byte ACLineStatus;
            public byte BatteryFlag;
            public byte BatteryLifePercent;
            public byte Reserved1;
            public int BatteryLifeTime;
            public int BatteryFullLifeTime;
        }

        [DllImport("kernel32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool GetSystemPowerStatus(out SYSTEM_POWER_STATUS status);

        /// <summary>
        /// 根据 mode 计算并应用 effective 状态。启动时调用一次即可。
        /// 调用前仅按显式所有权清单回收上一次异常退出遗留的 CF7 条目，绝不删除预先存在的用户配置。
        /// </summary>
        // Restrict interactive overrides to the selected CF7 fixed runtime and sidecar.
        // Core selects its own D3D11 adapter explicitly. Never enumerate unrelated Evergreen installs.
        internal static List<string> SessionTargets()
        {
            var paths = new List<string>();
            string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            if (!string.IsNullOrWhiteSpace(local))
                CollectFixedWebViewCandidates(Path.Combine(local, "CF7Launcher", "WebView2", "Fixed"),
                    local, FixedWebViewRuntime.ReadLock(), false, paths.Add);
            if (DevSwfBackend.Enabled && IsSafeExistingStandaloneFile(DevSwfBackend.Projector))
                paths.Add(DevSwfBackend.Projector);
            return paths;
        }

        internal static bool MatchesOrAbsent(IGpuPreferenceStore store, string path, string value)
            => !string.IsNullOrEmpty(path) && store.TryGetValue(path, out var existing, out var exists)
                && (!exists || string.Equals(existing, value, StringComparison.Ordinal));

        internal static int ApplyForSession(string projectRoot, string mode, out string status)
        {
            var store = RegistryGpuPreferenceStore.Instance;
            var ownership = DefaultOwnershipStore();
            ApplyIfNeededWithStore(projectRoot, "off", store, null, HasDiscreteGpu, IsOnACPower, ownership);
            if (mode == "off" || (mode == "auto" && (!IsOnACPower() || !HasDiscreteGpu())))
            {
                status = mode == "off" ? "跟随系统" : "自动条件未满足，跟随系统";
                return 0;
            }
            var paths = SessionTargets();
            string desired = mode == "eco" ? PowerSavingValue : HighPerformanceValue;
            if (paths.Count != (DevSwfBackend.Enabled ? 2 : 1)
                || !MatchesOrAbsent(store, Environment.ProcessPath, desired)
                || !paths.TrueForAll(p => MatchesOrAbsent(store, p, desired)))
            {
                status = "已有系统设置或设备路径不可用，保留原配置";
                return 0;
            }
            ApplyIfNeededWithStore(projectRoot, mode == "eco" ? "eco" : "on", store,
                () => paths, HasDiscreteGpu, IsOnACPower, ownership);
            if (!paths.TrueForAll(p => store.TryGetValue(p, out string current, out bool exists)
                    && exists && current == desired))
            {
                RevertWithStore(projectRoot, store, ownership);
                status = "显卡申请未完成，跟随系统";
                return 0;
            }
            status = mode == "eco" ? "已申请节能" : "已申请高性能";
            return mode == "eco" ? 1 : 2;
        }

        public static void ApplyIfNeeded(string projectRoot, string mode)
        {
            ApplyIfNeededWithStore(
                projectRoot,
                mode,
                RegistryGpuPreferenceStore.Instance,
                () => CollectCandidateExecutables(projectRoot, includeAllSharedFixedVersions: true),
                HasDiscreteGpu,
                IsOnACPower,
                DefaultOwnershipStore());
        }

        internal static void ApplyIfNeededWithStore(
            string projectRoot,
            string mode,
            IGpuPreferenceStore store,
            Func<List<string>> getApplyCandidates,
            Func<bool> hasDiscreteGpu,
            Func<bool> isOnAcPower,
            IGpuPreferenceOwnershipStore ownershipStore = null)
        {
            if (store == null) throw new ArgumentNullException(nameof(store));
            string normalized = (mode ?? "off").Trim().ToLowerInvariant();

            bool shouldApply = false;
            string reason;
            if (normalized is "on" or "eco")
            {
                shouldApply = true;
                reason = "mode=" + normalized;
            }
            else if (normalized == "auto")
            {
                bool hasDGpu = hasDiscreteGpu();
                bool onAC = isOnAcPower();
                shouldApply = hasDGpu && onAC;
                reason = "mode=auto (discreteGpu=" + hasDGpu + ", onAC=" + onAC + ")";
            }
            else
            {
                reason = "mode=off";
            }

            LogManager.Log("[GpuPref] " + reason);

            List<string> applyCandidates = shouldApply
                ? (getApplyCandidates != null
                    ? getApplyCandidates()
                    : CollectCandidateExecutables(projectRoot, includeAllSharedFixedVersions: true))
                : null;

            lock (_lock)
            {
                // 仅回收本进程先前写入或持久所有权清单中登记的 CF7 条目，绝不基于值相等盲删用户条目。
                Dictionary<string, string> uncleanedOwned = null;
                Dictionary<string, string> previousOwned = TakeOwnedEntriesForCleanupLocked(ownershipStore);
                if (previousOwned.Count > 0)
                {
                    uncleanedOwned = RevertOwnedEntries(store, previousOwned);
                    SyncOwnershipStoreAfterRevert(ownershipStore, uncleanedOwned);
                }

                if (!shouldApply)
                {
                    _appliedPaths = uncleanedOwned != null && uncleanedOwned.Count > 0 ? uncleanedOwned : null;
                    return;
                }

                Dictionary<string, string> written = WriteRegistryEntries(store, applyCandidates, ownershipStore, uncleanedOwned,
                    normalized == "eco" ? PowerSavingValue : HighPerformanceValue);
                _appliedPaths = written;
                LogManager.Log("[GpuPref] wrote " + written.Count + " entries (launcher + webview2 + dev-projector)");
            }
        }

        /// <summary>
        /// 进程退出时清理本轮写入的条目。幂等，可多次调用。
        /// 仅删除/恢复记录在显式所有权清单中且当前值仍为本次写入值的条目，
        /// 绝不覆盖用户在运行期间修改的值，也不删除预先存在的外部偏好。
        /// </summary>
        public static void Revert(string projectRoot)
        {
            RevertWithStore(projectRoot, RegistryGpuPreferenceStore.Instance, DefaultOwnershipStore());
        }

        internal static void RevertWithStore(
            string projectRoot,
            IGpuPreferenceStore store,
            IGpuPreferenceOwnershipStore ownershipStore = null)
        {
            if (store == null) throw new ArgumentNullException(nameof(store));

            lock (_lock)
            {
                Dictionary<string, string> owned = TakeOwnedEntriesForCleanupLocked(ownershipStore);
                if (owned.Count == 0)
                    return;

                Dictionary<string, string> remaining = RevertOwnedEntries(store, owned);
                _appliedPaths = remaining.Count > 0 ? remaining : null;
                SyncOwnershipStoreAfterRevert(ownershipStore, remaining);
            }
        }

        internal static bool IsManagedExecutablePath(string path)
        {
            if (string.IsNullOrWhiteSpace(path) || !Path.IsPathRooted(path))
                return false;
            string leaf;
            try { leaf = Path.GetFileName(path); }
            catch { return false; }
            if (string.IsNullOrEmpty(leaf)
                || string.Equals(leaf, ExcludedFlashPlayerLeaf, StringComparison.OrdinalIgnoreCase))
                return false;
            return ManagedExecutableLeaves.Contains(leaf);
        }

        private static Dictionary<string, string> TakeOwnedEntriesForCleanupLocked(IGpuPreferenceOwnershipStore ownershipStore)
        {
            Dictionary<string, string> inMemory = _appliedPaths;
            _appliedPaths = null;

            var merged = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            if (ownershipStore != null)
            {
                Dictionary<string, string> persisted = ownershipStore.Load();
                if (persisted != null)
                {
                    foreach (KeyValuePair<string, string> kv in persisted)
                    {
                        if (IsManagedExecutablePath(kv.Key))
                            merged[kv.Key] = kv.Value;
                    }
                }
            }
            if (inMemory != null)
            {
                foreach (KeyValuePair<string, string> kv in inMemory)
                    merged[kv.Key] = kv.Value;
            }
            return merged;
        }

        private static void SyncOwnershipStoreAfterRevert(
            IGpuPreferenceOwnershipStore ownershipStore,
            Dictionary<string, string> remaining)
        {
            if (ownershipStore == null) return;
            if (remaining != null && remaining.Count > 0)
                ownershipStore.TrySave(remaining);
            else
                ownershipStore.Clear();
        }

        internal static void ResetStateForTests()
        {
            lock (_lock) { _appliedPaths = null; }
        }

        internal static List<string> CollectCandidateExecutables(
            string projectRoot,
            string currentProcessPath = null,
            string localAppData = null,
            string[] evergreenRoots = null,
            string devProjectorPath = null,
            FixedWebViewRuntime.RuntimeLock fixedLock = null,
            string workerCacheRoot = null,
            bool includeAllSharedFixedVersions = true)
        {
            var result = new List<string>();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            void AddCandidate(string candidatePath)
            {
                if (string.IsNullOrWhiteSpace(candidatePath)) return;
                string full;
                try { full = Path.GetFullPath(candidatePath); }
                catch { return; }
                string leaf = Path.GetFileName(full);
                if (string.Equals(leaf, ExcludedFlashPlayerLeaf, StringComparison.OrdinalIgnoreCase))
                    return;
                if (seen.Add(full))
                    result.Add(full);
            }

            // 1. launcher 自身
            try
            {
                // 发布布局不依赖 Assembly.Location；Environment.ProcessPath 是当前 Core apphost 实际路径
                string exe = currentProcessPath ?? Environment.ProcessPath;
                if (!string.IsNullOrEmpty(exe) && IsSafeExistingStandaloneFile(exe))
                    AddCandidate(exe);
            }
            catch (Exception ex) { LogManager.Log("[GpuPref] resolve launcher exe failed: " + ex.Message); }

            // 2. projectRoot\runtime\ 下的 launcher Core exe（兼容从非项目目录启动场景）
            // Core.exe 是真正使用 D3D / V8 / WebView2 的 FDD apphost，部署到 projectRoot\runtime\ 子目录；
            // 用户面 bootstrap (CRAZYFLASHER7MercenaryEmpire.exe) 仅做 runtime 检测 + 转发，不需要 GPU pref
            if (!string.IsNullOrWhiteSpace(projectRoot))
            {
                try
                {
                    string rootedCore = Path.Combine(projectRoot, "runtime", "CRAZYFLASHER7MercenaryEmpire.Core.exe");
                    if (IsSafeExistingFileUnderRoot(rootedCore, projectRoot))
                        AddCandidate(rootedCore);
                }
                catch { }
            }

            // 3. CF7.Swf2Es.Dev.exe（仅在文件存在且路径不含重解析点时纳入）
            try
            {
                string projector = devProjectorPath ?? DevSwfBackend.Projector;
                if (!string.IsNullOrWhiteSpace(projector) && IsSafeExistingStandaloneFile(projector))
                    AddCandidate(projector);
            }
            catch (Exception ex) { LogManager.Log("[GpuPref] resolve dev projector failed: " + ex.Message); }

            if (!string.IsNullOrWhiteSpace(projectRoot))
            {
                try
                {
                    string rootedProjector = Path.Combine(projectRoot, "runtime", "swf2es", "CF7.Swf2Es.Dev.exe");
                    if (IsSafeExistingFileUnderRoot(rootedProjector, projectRoot))
                        AddCandidate(rootedProjector);
                }
                catch { }
            }

            // 4. Fixed WebView2 msedgewebview2.exe（仅读锁清单，绝不调用 DevelopmentBrowserFolder 触发 CAB 解压阻塞）
            string effectiveLocalAppData = localAppData ?? Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            FixedWebViewRuntime.RuntimeLock lockSpec = fixedLock;
            if (lockSpec == null)
            {
                try { lockSpec = FixedWebViewRuntime.ReadLock(); }
                catch (Exception ex) { LogManager.Log("[GpuPref] read FixedWebView2 lock failed: " + ex.Message); }
            }

            if (!string.IsNullOrWhiteSpace(effectiveLocalAppData))
            {
                string sharedFixedRoot = Path.Combine(effectiveLocalAppData, "CF7Launcher", "WebView2", "Fixed");
                CollectFixedWebViewCandidates(sharedFixedRoot, effectiveLocalAppData, lockSpec, includeAllSharedFixedVersions, AddCandidate);
            }

            string effectiveWorkerCacheRoot = workerCacheRoot
                ?? Environment.GetEnvironmentVariable("CF7_WEBVIEW2_WORKER_CACHE_ROOT");
            if (!string.IsNullOrWhiteSpace(effectiveWorkerCacheRoot))
            {
                CollectFixedWebViewCandidates(effectiveWorkerCacheRoot, effectiveWorkerCacheRoot, lockSpec, includeAllSharedFixedVersions, AddCandidate);
            }

            // 5. Evergreen msedgewebview2.exe（每用户和系统级两处枚举）
            string[] wvRoots = evergreenRoots ?? DefaultEvergreenRoots(effectiveLocalAppData);
            foreach (string root in wvRoots)
            {
                if (string.IsNullOrWhiteSpace(root)) continue;
                if (!IsSafeExistingDirectoryUnderRoot(root, root)) continue;
                try
                {
                    string[] dirs = Directory.GetDirectories(root);
                    foreach (string dir in dirs)
                    {
                        string candidate = Path.Combine(dir, "msedgewebview2.exe");
                        if (IsSafeExistingFileUnderRoot(candidate, root))
                            AddCandidate(candidate);
                    }
                }
                catch (Exception ex) { LogManager.Log("[GpuPref] enum WebView2 at " + root + " failed: " + ex.Message); }
            }

            return result;
        }

        private static string[] DefaultEvergreenRoots(string localAppData)
        {
            string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            return new string[]
            {
                string.IsNullOrEmpty(pf86) ? null : Path.Combine(pf86, @"Microsoft\EdgeWebView\Application"),
                string.IsNullOrEmpty(pf) ? null : Path.Combine(pf, @"Microsoft\EdgeWebView\Application"),
                string.IsNullOrEmpty(localAppData) ? null : Path.Combine(localAppData, @"Microsoft\EdgeWebView\Application")
            };
        }

        private static void CollectFixedWebViewCandidates(
            string cacheRoot,
            string reparseGuardRoot,
            FixedWebViewRuntime.RuntimeLock lockSpec,
            bool includeAllExistingVersions,
            Action<string> addCandidate)
        {
            if (string.IsNullOrWhiteSpace(cacheRoot)) return;
            string fullRoot;
            string guardRoot;
            try
            {
                fullRoot = NormalizePathPreservingDriveRoot(cacheRoot);
                guardRoot = string.IsNullOrWhiteSpace(reparseGuardRoot)
                    ? fullRoot
                    : NormalizePathPreservingDriveRoot(reparseGuardRoot);
            }
            catch { return; }

            // 若 guardRoot 不存在/不可访问，或 cacheRoot 及其位于 guardRoot 下的任意已有祖先为重解析点，fail-closed 拒绝整个子树。
            if (!IsSafeNonReparsePathAllowMissingLeaf(fullRoot, guardRoot))
                return;

            // 锁定版本路径：即使尚未完成首次解压也提前纳入，确保稍后 WebView2 启动时即生效。
            if (lockSpec != null && !string.IsNullOrWhiteSpace(lockSpec.Version) && !string.IsNullOrWhiteSpace(lockSpec.CabSha256))
            {
                try
                {
                    string versionDir = FixedWebViewRuntime.SafePath(fullRoot, lockSpec.Version + "-" + lockSpec.CabSha256);
                    string lockedExe = FixedWebViewRuntime.SafePath(FixedWebViewRuntime.SafePath(versionDir, "engine"), "msedgewebview2.exe");
                    if (IsSafeNonReparsePathAllowMissingLeaf(lockedExe, guardRoot))
                        addCandidate(lockedExe);
                }
                catch (Exception ex)
                {
                    LogManager.Log("[GpuPref] locked FixedWebView2 path rejected: " + ex.Message);
                }
            }

            if (!includeAllExistingVersions || !IsSafeExistingDirectoryUnderRoot(fullRoot, guardRoot))
                return;

            try
            {
                foreach (string dir in Directory.GetDirectories(fullRoot))
                {
                    string name = Path.GetFileName(dir);
                    if (string.IsNullOrEmpty(name)
                        || name.StartsWith(".", StringComparison.Ordinal)
                        || name.IndexOf(".invalid-", StringComparison.OrdinalIgnoreCase) >= 0)
                        continue;

                    string candidate = Path.Combine(dir, "engine", "msedgewebview2.exe");
                    if (IsSafeExistingFileUnderRoot(candidate, guardRoot))
                        addCandidate(candidate);
                }
            }
            catch (Exception ex)
            {
                LogManager.Log("[GpuPref] enum FixedWebView2 at " + fullRoot + " failed: " + ex.Message);
            }
        }

        internal static bool IsSafeNonReparseUnderRoot(
            string fullPath,
            string rootFull,
            Func<string, FileAttributes> getAttributes = null)
        {
            return CheckNonReparseUnderRoot(fullPath, rootFull, requirePathExists: true, requireLeafKind: null, getAttributes);
        }

        internal static bool IsSafeNonReparsePathAllowMissingLeaf(
            string fullPath,
            string rootFull,
            Func<string, FileAttributes> getAttributes = null)
        {
            return CheckNonReparseUnderRoot(fullPath, rootFull, requirePathExists: false, requireLeafKind: null, getAttributes);
        }

        private static bool IsSafeExistingFileUnderRoot(
            string fullPath,
            string rootFull,
            Func<string, FileAttributes> getAttributes = null)
        {
            return CheckNonReparseUnderRoot(fullPath, rootFull, requirePathExists: true, requireLeafKind: false, getAttributes);
        }

        private static bool IsSafeExistingDirectoryUnderRoot(
            string fullPath,
            string rootFull,
            Func<string, FileAttributes> getAttributes = null)
        {
            return CheckNonReparseUnderRoot(fullPath, rootFull, requirePathExists: true, requireLeafKind: true, getAttributes);
        }

        private static string NormalizePathPreservingDriveRoot(string path)
        {
            string full = Path.GetFullPath(path);
            string root = Path.GetPathRoot(full);
            if (!string.IsNullOrEmpty(root) && string.Equals(full, root, StringComparison.OrdinalIgnoreCase))
                return root;
            return full.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        }

        private static bool IsPathWithinRoot(string normPath, string normRoot)
        {
            if (string.Equals(normPath, normRoot, StringComparison.OrdinalIgnoreCase))
                return true;
            string prefix = normRoot.EndsWith(Path.DirectorySeparatorChar)
                ? normRoot
                : normRoot + Path.DirectorySeparatorChar;
            return normPath.StartsWith(prefix, StringComparison.OrdinalIgnoreCase);
        }

        private static bool CheckNonReparseUnderRoot(
            string fullPath,
            string rootFull,
            bool requirePathExists,
            bool? requireLeafKind, // null = any, false = file, true = directory
            Func<string, FileAttributes> getAttributes)
        {
            if (string.IsNullOrWhiteSpace(fullPath) || string.IsNullOrWhiteSpace(rootFull))
                return false;

            Func<string, FileAttributes> readAttrs = getAttributes ?? File.GetAttributes;
            try
            {
                string normPath = NormalizePathPreservingDriveRoot(fullPath);
                string normRoot = NormalizePathPreservingDriveRoot(rootFull);
                if (!IsPathWithinRoot(normPath, normRoot))
                    return false;

                bool sawExisting = false;
                bool isLeaf = true;
                string current = normPath;
                while (true)
                {
                    bool atRoot = string.Equals(current, normRoot, StringComparison.OrdinalIgnoreCase);
                    bool missing = false;
                    FileAttributes attrs = default;
                    try
                    {
                        attrs = readAttrs(current);
                    }
                    catch (FileNotFoundException)
                    {
                        missing = true;
                    }
                    catch (DirectoryNotFoundException)
                    {
                        missing = true;
                    }
                    catch
                    {
                        // UnauthorizedAccessException、IOException、SecurityException 等一律 fail-closed 拒绝。
                        return false;
                    }

                    if (missing)
                    {
                        // 仅允许在 requirePathExists == false 且尚未遇到已存在节点、且未到达可信根时跳过缺失后缀。
                        // 可信根本身必须正面验证存在且非重解析点。
                        if (requirePathExists || atRoot || sawExisting)
                            return false;
                    }
                    else
                    {
                        if ((attrs & FileAttributes.ReparsePoint) != 0)
                            return false;
                        if (isLeaf && requireLeafKind.HasValue)
                        {
                            bool isDir = (attrs & FileAttributes.Directory) != 0;
                            if (isDir != requireLeafKind.Value)
                                return false;
                        }
                        sawExisting = true;
                    }

                    if (atRoot)
                        return sawExisting;

                    isLeaf = false;
                    string parent = Path.GetDirectoryName(current);
                    if (string.IsNullOrEmpty(parent))
                        return false;
                    string normParent = NormalizePathPreservingDriveRoot(parent);
                    if (string.Equals(normParent, current, StringComparison.OrdinalIgnoreCase))
                        return false;
                    current = normParent;
                }
            }
            catch
            {
                return false;
            }
        }

        internal static bool IsSafeExistingStandaloneFile(
            string path,
            Func<string, FileAttributes> getAttributes = null)
        {
            if (string.IsNullOrWhiteSpace(path)) return false;
            Func<string, FileAttributes> readAttrs = getAttributes ?? File.GetAttributes;
            try
            {
                string full = NormalizePathPreservingDriveRoot(path);
                string root = Path.GetPathRoot(full);
                if (string.IsNullOrEmpty(root) || string.Equals(full, root, StringComparison.OrdinalIgnoreCase))
                    return false;

                FileAttributes leafAttrs = readAttrs(full);
                if ((leafAttrs & FileAttributes.ReparsePoint) != 0 || (leafAttrs & FileAttributes.Directory) != 0)
                    return false;

                string parent = Path.GetDirectoryName(full);
                while (!string.IsNullOrEmpty(parent))
                {
                    string normParent = NormalizePathPreservingDriveRoot(parent);
                    FileAttributes attrs = readAttrs(normParent);
                    if ((attrs & FileAttributes.ReparsePoint) != 0)
                        return false;
                    if (string.Equals(normParent, root, StringComparison.OrdinalIgnoreCase))
                        return true;
                    string nextParent = Path.GetDirectoryName(normParent);
                    if (string.IsNullOrEmpty(nextParent)
                        || string.Equals(NormalizePathPreservingDriveRoot(nextParent), normParent, StringComparison.OrdinalIgnoreCase))
                        return false;
                    parent = nextParent;
                }
                return false;
            }
            catch
            {
                return false;
            }
        }

        private static bool HasDiscreteGpu()
        {
            IDXGIFactory1 factory = null;
            try
            {
                factory = DXGI.CreateDXGIFactory1<IDXGIFactory1>();
                for (uint i = 0; ; i++)
                {
                    IDXGIAdapter1 adapter = null;
                    try
                    {
                        if (factory.EnumAdapters1(i, out adapter).Failure || adapter == null)
                            break;
                        AdapterDescription1 desc = adapter.Description1;

                        // 跳过软件适配器（WARP / Basic Render Driver）
                        if ((desc.Flags & AdapterFlags.Software) != 0) continue;
                        if (desc.VendorId == MicrosoftVendorId) continue;

                        // Intel 集显跳过；任何其他非软件适配器即视为独显
                        if (desc.VendorId == IntelVendorId) continue;

                        // 进一步用名称兜底（某些平台 VendorId 识别不全）
                        string descName = desc.Description ?? "";
                        if (descName.IndexOf("Intel", StringComparison.OrdinalIgnoreCase) >= 0) continue;

                        LogManager.Log("[GpuPref] discrete GPU detected: " + descName
                            + " (Vendor=0x" + desc.VendorId.ToString("X4") + ")");
                        return true;
                    }
                    finally { adapter?.Dispose(); }
                }
            }
            catch (Exception ex)
            {
                LogManager.Log("[GpuPref] DXGI enumeration failed: " + ex.Message);
            }
            finally { factory?.Dispose(); }
            return false;
        }

        private static bool IsOnACPower()
        {
            try
            {
                SYSTEM_POWER_STATUS status;
                if (!GetSystemPowerStatus(out status)) return false;
                // 1 = Online, 0 = Offline, 255 = Unknown
                if (status.ACLineStatus == 1) return true;
                if (status.ACLineStatus == 0) return false;
                return false; // Unknown supply never forces high performance.
            }
            catch (Exception ex)
            {
                LogManager.Log("[GpuPref] GetSystemPowerStatus failed: " + ex.Message);
                return false;
            }
        }

        private static Dictionary<string, string> WriteRegistryEntries(
            IGpuPreferenceStore store,
            List<string> paths,
            IGpuPreferenceOwnershipStore ownershipStore,
            Dictionary<string, string> carryOverOwned, string desired)
        {
            var planned = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            if (paths != null)
            {
                foreach (string path in paths)
                {
                    try
                    {
                        if (!store.TryGetValue(path, out string existing, out bool exists))
                            continue;
                        if (exists)
                        {
                            // 保留用户或其它进程已有条目（含已有 GpuPreference=2;），不覆盖也不纳管删除。
                            if (!string.Equals(existing, desired, StringComparison.OrdinalIgnoreCase))
                                LogManager.Log("[GpuPref] preserving existing user preference for " + Path.GetFileName(path));
                            continue;
                        }
                        planned[path] = desired == PowerSavingValue ? OwnedEco : null;
                    }
                    catch (Exception ex)
                    {
                        LogManager.Log("[GpuPref] inspect failed for " + path + ": " + ex.Message);
                    }
                }
            }

            var persistedPlan = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            if (carryOverOwned != null)
            {
                foreach (KeyValuePair<string, string> kv in carryOverOwned)
                    persistedPlan[kv.Key] = kv.Value;
            }
            foreach (KeyValuePair<string, string> kv in planned)
                persistedPlan[kv.Key] = kv.Value;

            if (planned.Count == 0)
                return persistedPlan;

            // 先落盘显式所有权清单再写注册表，确保中途崩溃也可准确回收且不波及外部已有条目。
            if (ownershipStore == null || !ownershipStore.TrySave(persistedPlan))
            {
                LogManager.Log("[GpuPref] skipping new entries: ownership manifest unavailable");
                return carryOverOwned ?? new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            }

            var written = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            if (carryOverOwned != null)
            {
                foreach (KeyValuePair<string, string> kv in carryOverOwned)
                    written[kv.Key] = kv.Value;
            }
            foreach (string path in planned.Keys)
            {
                try
                {
                    if (!store.TryGetValue(path, out _, out bool exists) || exists) continue;
                    store.SetValue(path, desired);
                    written[path] = planned[path];
                }
                catch (Exception ex)
                {
                    LogManager.Log("[GpuPref] write failed for " + path + ": " + ex.Message);
                }
            }

            if (written.Count != persistedPlan.Count)
                SyncOwnershipStoreAfterRevert(ownershipStore, written);

            return written;
        }

        private static Dictionary<string, string> RevertOwnedEntries(
            IGpuPreferenceStore store,
            Dictionary<string, string> owned)
        {
            var remaining = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            if (owned == null || owned.Count == 0) return remaining;

            foreach (KeyValuePair<string, string> entry in owned)
            {
                string path = entry.Key;
                string expected = entry.Value == OwnedEco ? PowerSavingValue : HighPerformanceValue;
                string priorValue = entry.Value == OwnedEco ? null : entry.Value;
                try
                {
                    if (!store.TryGetValue(path, out string current, out bool exists))
                    {
                        remaining[path] = entry.Value;
                        continue;
                    }
                    if (!exists)
                        continue;
                    if (!string.Equals(current, expected, StringComparison.Ordinal))
                        continue;
                    if (priorValue == null)
                        store.DeleteValue(path);
                    else
                        store.SetValue(path, priorValue);
                }
                catch (Exception ex)
                {
                    LogManager.Log("[GpuPref] revert failed for " + path + ": " + ex.Message);
                    remaining[path] = entry.Value;
                }
            }
            return remaining;
        }
    }
}
