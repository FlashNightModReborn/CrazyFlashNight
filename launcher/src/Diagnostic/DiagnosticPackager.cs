// CF7:ME 诊断包打包器
// 把当前档(json + sol 二进制原件) + launcher.log + 配置 + 系统信息 打成 zip 给开发者排查
// C# 5 syntax

using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using CF7Launcher.Guardian;
using CF7Launcher.Save;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Diagnostic
{
    public class DiagnosticResult
    {
        public bool Ok;
        public string ZipPath;
        public string ZipName;
        public long ZipSize;
        public string Error;
        public List<string> Warnings;
    }

    /// <summary>
    /// 一次性打包诊断 zip，落到 &lt;projectRoot&gt;/logs/diagnostic-{slot}-{ts}.zip。
    /// 调用方负责传 slot（当前编辑器聚焦的存档）；slot 为 null 时只打 logs + 配置 + 系统信息。
    /// SOL 一律按二进制原件复制，迁移期需要原始字节做对比。
    /// </summary>
    public static class DiagnosticPackager
    {
        internal const long MaxLauncherLogTailBytes = 4L * 1024 * 1024;
        internal const long MaxBootstrapLogTailBytes = 2L * 1024 * 1024;
        internal const int MaxPerfSessionFiles = 2;
        internal const long MaxPerfSessionTailBytes = 4L * 1024 * 1024;
        // Startup marks and projector probes can precede identity receipts. Bound this scan independently
        // of file size and count the entire retained prefix against the existing 4/2 MiB entry budget.
        internal const int MaxPerfSessionHeaderBytes = 64 * 1024;
        internal const int MaxProjectorLogFiles = 2;
        internal const long MaxProjectorLogTailBytes = 2L * 1024 * 1024;
        internal const int MaxFailureLogFiles = 2;
        internal const long MaxFailureLogTailBytes = 256L * 1024;

        private static readonly Regex WindowsUserProfileRegex = new Regex(
            @"[A-Za-z]:(?:\\\\|\\|/)Users(?:\\\\|\\|/)[^\\/\r\n""'<>|]+",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled);

        private static readonly UTF8Encoding StrictUtf8 = new UTF8Encoding(false, throwOnInvalidBytes: true);

        public static DiagnosticResult Pack(
            string projectRoot,
            string slot,
            string swfPath,
            ISolFileLocator solLocator)
        {
            DiagnosticResult r = new DiagnosticResult();
            r.Warnings = new List<string>();

            if (string.IsNullOrEmpty(projectRoot) || !Directory.Exists(projectRoot))
            {
                r.Ok = false;
                r.Error = "projectRoot invalid";
                return r;
            }

            string outDir = Path.Combine(projectRoot, "logs");
            try { if (!Directory.Exists(outDir)) Directory.CreateDirectory(outDir); }
            catch (Exception ex) { r.Ok = false; r.Error = "create logs dir failed: " + ex.Message; return r; }

            string ts = DateTime.Now.ToString("yyyyMMdd-HHmmss");
            string slotPart = string.IsNullOrEmpty(slot) ? "" : "-" + SanitizeForFilename(slot);
            string zipName = "diagnostic" + slotPart + "-" + ts + ".zip";
            string zipPath = Path.Combine(outDir, zipName);

            try
            {
                using (FileStream fs = new FileStream(zipPath, FileMode.Create, FileAccess.Write))
                using (ZipArchive zip = new ZipArchive(fs, ZipArchiveMode.Create))
                {
                    PackSave(zip, projectRoot, slot, swfPath, solLocator, r.Warnings);
                    PackLogs(zip, projectRoot, r.Warnings);
                    PackWebViewFailures(zip, projectRoot, r.Warnings);
                    PackConfig(zip, projectRoot, r.Warnings);
                    PackMeta(zip, projectRoot, slot);
                    PackReadme(zip, slot);
                }

                FileInfo fi = new FileInfo(zipPath);
                r.Ok = true;
                r.ZipPath = zipPath;
                r.ZipName = zipName;
                r.ZipSize = fi.Length;
                LogManager.Log("[Diagnostic] packed " + zipName + " size=" + fi.Length
                    + " warnings=" + r.Warnings.Count);
                return r;
            }
            catch (Exception ex)
            {
                try { if (File.Exists(zipPath)) File.Delete(zipPath); } catch { }
                r.Ok = false;
                r.Error = ex.Message;
                LogManager.Log("[Diagnostic] pack FAILED: " + ex.Message);
                return r;
            }
        }

        private static void PackSave(ZipArchive zip, string projectRoot, string slot, string swfPath,
            ISolFileLocator solLocator, List<string> warnings)
        {
            if (string.IsNullOrEmpty(slot)) return;

            if (!CF7Launcher.Save.SaveSlotKey.TryValidateExisting(slot, out string safeName))
            {
                warnings.Add("invalid save slot");
                return;
            }
            string rootFull = Path.GetFullPath(projectRoot).TrimEnd('\\', '/');
            string savesDir = CF7Launcher.Save.SaveResolutionContext.SavesPath(projectRoot);
            string legacyDir = CF7Launcher.Save.SaveResolutionContext.LegacyPath(projectRoot);
            string esProfileDir = Path.Combine(rootFull, "tmp", "swf2es-dev", "profile");
            string esSavesDir = Path.Combine(esProfileDir, "saves");

            // Keep save/<safeName>.json strictly bound to saves/slots-v1/<safeName>.json
            // (never promote legacy shadow or history to current save).
            string saveJson = Path.Combine(savesDir, safeName + ".json");
            if (File.Exists(saveJson) && WebViewFailureReportCollector.IsSafeNonReparseUnderRoot(saveJson, rootFull))
                AddFileShared(zip, saveJson, "save/" + safeName + ".json");
            else
                warnings.Add("save json missing: " + Path.GetRelativePath(projectRoot, saveJson));

            string saveTombstone = Path.Combine(savesDir, safeName + ".tombstone");
            if (File.Exists(saveTombstone) && WebViewFailureReportCollector.IsSafeNonReparseUnderRoot(saveTombstone, rootFull))
                AddFileShared(zip, saveTombstone, "save/" + safeName + ".tombstone");

            // SOL：二进制原件复制（迁移期权威源对比需要原始字节）
            if (solLocator != null && !string.IsNullOrEmpty(swfPath))
            {
                try
                {
                    string solPath = solLocator.FindSolFile(slot, swfPath);
                    if (!string.IsNullOrEmpty(solPath) && File.Exists(solPath))
                        AddFile(zip, solPath, "save/" + safeName + ".sol");
                    else
                        warnings.Add("sol not located for slot: " + slot);
                }
                catch (Exception ex)
                {
                    warnings.Add("sol locate exception: " + ex.Message);
                }
            }
            else
            {
                warnings.Add("sol locator/swfPath unavailable; skipping sol");
            }

            // Bounded save recovery artifacts under separate subdirs (never promoted to save/<slot>.json).
            PackBoundedTree(zip, Path.Combine(savesDir, ".history", safeName), rootFull,
                "save/history/" + safeName, maxFiles: 24, warnings: warnings);
            PackBoundedTree(zip, Path.Combine(savesDir, ".legacy-originals", safeName), rootFull,
                "save/legacy-originals/" + safeName, maxFiles: 24, warnings: warnings);
            PackRecentQuarantine(zip, Path.Combine(savesDir, ".quarantine", safeName), rootFull,
                "save/quarantine/" + safeName, maxFolders: 5, maxFiles: 36, warnings: warnings);

            // Legacy FP20 / SWF2ES JSON, tombstone, handoff & ES SOL for this specific slot.
            PackSlotLegacySide(zip, legacyDir, rootFull, safeName, "save/legacy/fp", warnings);
            PackSlotLegacySide(zip, esSavesDir, rootFull, safeName, "save/legacy/es", warnings);
            if (!string.IsNullOrEmpty(swfPath))
            {
                try
                {
                    string fullSwf = Path.GetFullPath(swfPath, rootFull);
                    string esSharedRoot = Path.Combine(esProfileDir, "SharedObjects", "SWF2ES71");
                    if (Directory.Exists(esSharedRoot) && WebViewFailureReportCollector.IsSafeNonReparseUnderRoot(esSharedRoot, rootFull))
                    {
                        var esLocator = new CF7Launcher.Save.SolFileLocator(esSharedRoot);
                        string esSol = esLocator.FindSolFile(safeName, fullSwf);
                        if (!string.IsNullOrEmpty(esSol) && File.Exists(esSol)
                            && WebViewFailureReportCollector.IsSafeNonReparseUnderRoot(esSol, rootFull))
                            AddFileShared(zip, esSol, "save/legacy/es/" + safeName + ".sol");
                    }
                }
                catch (Exception ex)
                {
                    warnings.Add("es sol pack warning: " + ex.Message);
                }
            }

            // Discover linked bookrun_* child slots from readable parent images and quarantine manifests.
            var linkedRuns = DiscoverLinkedBookRunsForDiagnostics(
                safeName, saveJson, Path.Combine(legacyDir, safeName + ".json"),
                Path.Combine(esSavesDir, safeName + ".json"),
                Path.Combine(savesDir, ".quarantine", safeName), rootFull);
            foreach (string runSlot in linkedRuns.Take(10))
            {
                string runPrefix = "save/bookruns/" + runSlot;
                PackSingleSaveFileIfSafe(zip, Path.Combine(savesDir, runSlot + ".json"), rootFull, runPrefix + "/slots-v1.json", warnings);
                PackSingleSaveFileIfSafe(zip, Path.Combine(savesDir, runSlot + ".tombstone"), rootFull, runPrefix + "/slots-v1.tombstone", warnings);
                PackBoundedTree(zip, Path.Combine(savesDir, ".history", runSlot), rootFull, runPrefix + "/history", maxFiles: 12, warnings: warnings);
                PackSingleSaveFileIfSafe(zip, Path.Combine(legacyDir, runSlot + ".json"), rootFull, runPrefix + "/legacy-fp.json", warnings);
                PackSingleSaveFileIfSafe(zip, Path.Combine(legacyDir, runSlot + ".tombstone"), rootFull, runPrefix + "/legacy-fp.tombstone", warnings);
                PackSingleSaveFileIfSafe(zip, Path.Combine(legacyDir, ".runtime-handoff", runSlot, "state.json"), rootFull, runPrefix + "/handoff.state.json", warnings);
                PackSingleSaveFileIfSafe(zip, Path.Combine(esSavesDir, runSlot + ".json"), rootFull, runPrefix + "/legacy-es.json", warnings);
                PackSingleSaveFileIfSafe(zip, Path.Combine(esSavesDir, runSlot + ".tombstone"), rootFull, runPrefix + "/legacy-es.tombstone", warnings);
                if (solLocator != null && !string.IsNullOrEmpty(swfPath))
                {
                    try
                    {
                        string runSol = solLocator.FindSolFile(runSlot, swfPath);
                        if (!string.IsNullOrEmpty(runSol) && File.Exists(runSol))
                            AddFile(zip, runSol, runPrefix + "/fp.sol");
                    }
                    catch (Exception ex) { warnings.Add("bookrun sol warning (" + runSlot + "): " + ex.Message); }
                }
                if (!string.IsNullOrEmpty(swfPath))
                {
                    try
                    {
                        string fullSwf = Path.GetFullPath(swfPath, rootFull);
                        string esSharedRoot = Path.Combine(esProfileDir, "SharedObjects", "SWF2ES71");
                        if (Directory.Exists(esSharedRoot) && WebViewFailureReportCollector.IsSafeNonReparseUnderRoot(esSharedRoot, rootFull))
                        {
                            var esLocator = new CF7Launcher.Save.SolFileLocator(esSharedRoot);
                            string esRunSol = esLocator.FindSolFile(runSlot, fullSwf);
                            if (!string.IsNullOrEmpty(esRunSol) && File.Exists(esRunSol)
                                && WebViewFailureReportCollector.IsSafeNonReparseUnderRoot(esRunSol, rootFull))
                                AddFileShared(zip, esRunSol, runPrefix + "/es.sol");
                        }
                    }
                    catch (Exception) { }
                }
                PackBoundedTree(zip, Path.Combine(savesDir, "book-checkpoints", runSlot), rootFull,
                    "save/book-checkpoints/" + runSlot + "/slots-v1", maxFiles: 12, warnings: warnings);
                PackBoundedTree(zip, Path.Combine(legacyDir, "book-checkpoints", runSlot), rootFull,
                    "save/book-checkpoints/" + runSlot + "/fp", maxFiles: 12, warnings: warnings);
                PackBoundedTree(zip, Path.Combine(esSavesDir, "book-checkpoints", runSlot), rootFull,
                    "save/book-checkpoints/" + runSlot + "/es", maxFiles: 12, warnings: warnings);
            }

            // Path-redacted SettingsWriteJournal JSONs (skip writer.lock to avoid lock contention).
            string fpJournalDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "CF7FlashNight", "SettingsWriteJournal",
                CF7Launcher.Save.SettingsCanonical.Digest(Path.GetFullPath(projectRoot).ToUpperInvariant()));
            PackSettingsJournalDir(zip, fpJournalDir, null, "save/settings-journal/fp", warnings);
            PackSettingsJournalDir(zip, Path.Combine(esProfileDir, "SettingsWriteJournal"), rootFull, "save/settings-journal/es", warnings);
        }

        private const long MaxSingleSaveArtifactBytes = 16L * 1024 * 1024;

        private static void PackSingleSaveFileIfSafe(ZipArchive zip, string sourcePath, string rootFull,
            string entryName, List<string> warnings)
        {
            if (!File.Exists(sourcePath)) return;
            if (!WebViewFailureReportCollector.IsSafeNonReparseUnderRoot(sourcePath, rootFull))
            {
                warnings.Add("skipped unsafe/reparse save artifact: " + entryName);
                return;
            }
            try
            {
                var fi = new FileInfo(sourcePath);
                if (fi.Length > MaxSingleSaveArtifactBytes)
                {
                    warnings.Add("oversize save artifact skipped: " + entryName);
                    return;
                }
                AddFileShared(zip, sourcePath, entryName);
            }
            catch (Exception ex)
            {
                warnings.Add("save artifact omitted (" + entryName + "): " + ex.Message);
            }
        }

        private static void PackSlotLegacySide(ZipArchive zip, string dir, string rootFull, string safeName,
            string zipPrefix, List<string> warnings)
        {
            if (!Directory.Exists(dir) || !WebViewFailureReportCollector.IsSafeNonReparseUnderRoot(dir, rootFull)) return;
            PackSingleSaveFileIfSafe(zip, Path.Combine(dir, safeName + ".json"), rootFull, zipPrefix + "/" + safeName + ".json", warnings);
            PackSingleSaveFileIfSafe(zip, Path.Combine(dir, safeName + ".tombstone"), rootFull, zipPrefix + "/" + safeName + ".tombstone", warnings);
            PackSingleSaveFileIfSafe(zip, Path.Combine(dir, ".runtime-handoff", safeName, "state.json"), rootFull,
                zipPrefix + "/handoff-" + safeName + ".state.json", warnings);
        }

        private static void PackBoundedTree(ZipArchive zip, string dir, string rootFull, string zipPrefix,
            int maxFiles, List<string> warnings)
        {
            if (!Directory.Exists(dir)) return;
            if (!WebViewFailureReportCollector.IsSafeNonReparseUnderRoot(dir, rootFull))
            {
                warnings.Add("skipped unsafe/reparse dir: " + zipPrefix);
                return;
            }
            try
            {
                var files = Directory.EnumerateFiles(dir, "*", SearchOption.AllDirectories)
                    .Where(f => WebViewFailureReportCollector.IsSafeNonReparseUnderRoot(f, rootFull))
                    .OrderByDescending(File.GetLastWriteTimeUtc)
                    .ThenBy(f => f, StringComparer.Ordinal)
                    .Take(maxFiles)
                    .ToList();
                foreach (string file in files)
                {
                    string rel = Path.GetRelativePath(dir, file).Replace('\\', '/');
                    PackSingleSaveFileIfSafe(zip, file, rootFull, zipPrefix + "/" + rel, warnings);
                }
            }
            catch (Exception ex)
            {
                warnings.Add("save tree warning (" + zipPrefix + "): " + ex.Message);
            }
        }

        private static void PackRecentQuarantine(ZipArchive zip, string dir, string rootFull, string zipPrefix,
            int maxFolders, int maxFiles, List<string> warnings)
        {
            if (!Directory.Exists(dir)) return;
            if (!WebViewFailureReportCollector.IsSafeNonReparseUnderRoot(dir, rootFull))
            {
                warnings.Add("skipped unsafe/reparse dir: " + zipPrefix);
                return;
            }
            try
            {
                int remaining = maxFiles;
                var folders = Directory.EnumerateDirectories(dir)
                    .Where(d => WebViewFailureReportCollector.IsSafeNonReparseUnderRoot(d, rootFull))
                    .OrderByDescending(d => Path.GetFileName(d), StringComparer.Ordinal)
                    .Take(maxFolders);
                foreach (string folder in folders)
                {
                    if (remaining <= 0) break;
                    string folderName = Path.GetFileName(folder);
                    var files = Directory.EnumerateFiles(folder, "*", SearchOption.AllDirectories)
                        .Where(f => WebViewFailureReportCollector.IsSafeNonReparseUnderRoot(f, rootFull))
                        .OrderBy(f => f, StringComparer.Ordinal)
                        .Take(remaining)
                        .ToList();
                    foreach (string file in files)
                    {
                        string rel = Path.GetRelativePath(folder, file).Replace('\\', '/');
                        PackSingleSaveFileIfSafe(zip, file, rootFull, zipPrefix + "/" + folderName + "/" + rel, warnings);
                        remaining--;
                    }
                }
            }
            catch (Exception ex)
            {
                warnings.Add("quarantine pack warning: " + ex.Message);
            }
        }

        private static string[] DiscoverLinkedBookRunsForDiagnostics(
            string safeName, string slotsV1Json, string fpLegacyJson, string esLegacyJson,
            string quarantineDir, string rootFull)
        {
            var found = new List<string>();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            void ScanParentFile(string path)
            {
                if (string.IsNullOrEmpty(path) || !File.Exists(path)
                    || !WebViewFailureReportCollector.IsSafeNonReparseUnderRoot(path, rootFull)) return;
                try
                {
                    var fi = new FileInfo(path);
                    if (fi.Length == 0 || fi.Length > MaxSingleSaveArtifactBytes) return;
                    string text = File.ReadAllText(path, Encoding.UTF8).TrimStart('\uFEFF');
                    var obj = JObject.Parse(text);
                    foreach (string run in CF7Launcher.Save.JsonRole.ExtractLinkedRunSlots(obj))
                        if (seen.Add(run)) found.Add(run);
                }
                catch (Exception) { }
            }
            ScanParentFile(slotsV1Json);
            ScanParentFile(fpLegacyJson);
            ScanParentFile(esLegacyJson);

            if (Directory.Exists(quarantineDir)
                && WebViewFailureReportCollector.IsSafeNonReparseUnderRoot(quarantineDir, rootFull))
            {
                try
                {
                    foreach (string folder in Directory.EnumerateDirectories(quarantineDir)
                        .OrderByDescending(d => Path.GetFileName(d), StringComparer.Ordinal).Take(5))
                    {
                        string manifestPath = Path.Combine(folder, "manifest.json");
                        if (!File.Exists(manifestPath)
                            || !WebViewFailureReportCollector.IsSafeNonReparseUnderRoot(manifestPath, rootFull)) continue;
                        var m = JObject.Parse(File.ReadAllText(manifestPath, Encoding.UTF8));
                        string run = m["runSlot"]?.Type == JTokenType.String ? (string)m["runSlot"] : null;
                        if (CF7Launcher.Save.SaveSlotKey.IsRunSlot(run) && seen.Add(run)) found.Add(run);
                    }
                }
                catch (Exception) { }
            }
            return found.ToArray();
        }

        private static void PackSettingsJournalDir(ZipArchive zip, string dir, string rootFull,
            string zipPrefix, List<string> warnings)
        {
            if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir)) return;
            if (rootFull != null && !WebViewFailureReportCollector.IsSafeNonReparseUnderRoot(dir, rootFull))
            {
                warnings.Add("skipped unsafe/reparse settings journal: " + zipPrefix);
                return;
            }
            try
            {
                if ((File.GetAttributes(dir) & FileAttributes.ReparsePoint) != 0)
                {
                    warnings.Add("skipped reparse settings journal: " + zipPrefix);
                    return;
                }
                bool hasLock = File.Exists(Path.Combine(dir, "writer.lock"));
                AddText(zip, zipPrefix + "/_status.json",
                    "{\"hasWriterLock\":" + (hasLock ? "true" : "false") + "}\n");
                var files = Directory.EnumerateFiles(dir, "*.json", SearchOption.TopDirectoryOnly)
                    .OrderBy(f => Path.GetFileName(f), StringComparer.Ordinal)
                    .Take(20);
                foreach (string file in files)
                {
                    if ((File.GetAttributes(file) & FileAttributes.ReparsePoint) != 0) continue;
                    byte[] raw = WebViewFailureReportCollector.ReadSharedTail(file, 256 * 1024, out bool truncated, out string error);
                    if (raw == null)
                    {
                        warnings.Add("settings journal omitted (" + (error ?? "unreadable") + "): " + Path.GetFileName(file));
                        continue;
                    }
                    string text = RedactUserProfilePaths(Encoding.UTF8.GetString(raw));
                    AddText(zip, zipPrefix + "/" + Path.GetFileName(file), text);
                    if (truncated) warnings.Add(zipPrefix + "/" + Path.GetFileName(file) + " truncated");
                }
            }
            catch (Exception ex)
            {
                warnings.Add("settings journal pack warning (" + zipPrefix + "): " + ex.Message);
            }
        }

        private static void PackLogs(ZipArchive zip, string projectRoot, List<string> warnings)
        {
            string rootFull = Path.GetFullPath(projectRoot).TrimEnd('\\', '/');
            string current = Path.Combine(rootFull, "logs", "launcher.log");
            string backup = Path.Combine(rootFull, "logs", "launcher.log.1");
            string bootstrap = Path.Combine(rootFull, "logs", "bootstrap.log");
            string bootstrapOld = Path.Combine(rootFull, "logs", "bootstrap.log.old");
            string perfLatest = Path.Combine(rootFull, "logs", "perf-latest.jsonl");
            string startupExit = Path.Combine(rootFull, "logs", "startup-exit.jsonl");
            string startupFailure = Path.Combine(rootFull, "logs", "startup-failure-latest.txt");
            string dumpDir = Path.Combine(rootFull, "logs", "dumps");
            string perfSessionsDir = Path.Combine(rootFull, "logs", "perf-sessions");
            string swf2esProfileDir = Path.Combine(rootFull, "tmp", "swf2es-dev", "profile");

            if (File.Exists(current))
                AddFileSharedTail(zip, current, rootFull, "logs/launcher.log", MaxLauncherLogTailBytes, warnings);
            else
                warnings.Add("launcher.log missing");
            if (File.Exists(backup))
                AddFileSharedTail(zip, backup, rootFull, "logs/launcher.log.1", MaxLauncherLogTailBytes, warnings);
            if (File.Exists(bootstrap))
                AddFileSharedTail(zip, bootstrap, rootFull, "logs/bootstrap.log", MaxBootstrapLogTailBytes, warnings);
            else
                warnings.Add("bootstrap.log missing");
            if (File.Exists(bootstrapOld))
                AddFileSharedTail(zip, bootstrapOld, rootFull, "logs/bootstrap.log.old", MaxBootstrapLogTailBytes, warnings);
            if (File.Exists(perfLatest))
                AddFileSharedSafe(zip, perfLatest, rootFull, "logs/perf-latest.jsonl", warnings);
            if (File.Exists(startupExit))
                AddFileSharedSafe(zip, startupExit, rootFull, "logs/startup-exit.jsonl", warnings);
            if (File.Exists(startupFailure))
                AddFileSharedSafe(zip, startupFailure, rootFull, "logs/startup-failure-latest.txt", warnings);

            foreach (string name in RollingFocusLog.Names)
            {
                string focus = Path.Combine(rootFull, "logs", "focus-trace", name);
                if (File.Exists(focus))
                    AddFileSharedSafe(zip, focus, rootFull, "logs/focus-trace/" + name, warnings);
            }

            if (Directory.Exists(dumpDir) && WebViewFailureReportCollector.IsSafeNonReparseUnderRoot(dumpDir, rootFull))
            {
                foreach (string dumpLog in Directory.GetFiles(dumpDir, "*.log")
                    .OrderByDescending(File.GetLastWriteTimeUtc).Take(5))
                {
                    AddFileSharedSafe(zip, dumpLog, rootFull, "logs/dumps/" + Path.GetFileName(dumpLog), warnings);
                }
            }

            // Profile Log v2 会话流：最近两份非 reparse .jsonl，单文件 4 MiB 尾部上限，截断时保留首部
            // session_start + session_header 与合成截断标记，避免丢失 runId/qpcOrigin/buildIdentity。
            PackPerfSessions(zip, perfSessionsDir, rootFull, warnings);

            // swf2es 开发播放器日志：仅收顶层非 reparse projector-*.log 与 failure-*.log，
            // 绝不打包 saves/、SharedObjects/、other-objects/ 或 webview/ cookies/缓存。
            PackSwf2EsProfileLogs(zip, swf2esProfileDir, rootFull, warnings);
        }

        private static void PackPerfSessions(
            ZipArchive zip, string perfSessionsDir, string rootFull, List<string> warnings)
        {
            if (!Directory.Exists(perfSessionsDir)) return;
            if (!WebViewFailureReportCollector.IsSafeNonReparseUnderRoot(perfSessionsDir, rootFull))
            {
                warnings.Add("perf-sessions dir skipped: reparse or outside root");
                return;
            }
            try
            {
                List<string> files = Directory.EnumerateFiles(perfSessionsDir, "*.jsonl", SearchOption.TopDirectoryOnly)
                    .Where(f => WebViewFailureReportCollector.IsSafeNonReparseUnderRoot(f, rootFull))
                    .OrderByDescending(File.GetLastWriteTimeUtc)
                    .ThenByDescending(f => Path.GetFileName(f), StringComparer.OrdinalIgnoreCase)
                    .Take(MaxPerfSessionFiles)
                    .ToList();
                foreach (string file in files)
                {
                    PackProfileLog(zip, file, rootFull, "logs/perf-sessions/" + Path.GetFileName(file),
                        MaxPerfSessionTailBytes, projector: false, warnings);
                }
            }
            catch (Exception ex)
            {
                warnings.Add("perf-sessions pack warning: " + ex.Message);
            }
        }

        private static void PackSwf2EsProfileLogs(
            ZipArchive zip, string profileDir, string rootFull, List<string> warnings)
        {
            if (!Directory.Exists(profileDir)) return;
            if (!WebViewFailureReportCollector.IsSafeNonReparseUnderRoot(profileDir, rootFull))
            {
                warnings.Add("swf2es profile dir skipped: reparse or outside root");
                return;
            }
            try
            {
                List<string> projectors = Directory.EnumerateFiles(profileDir, "projector-*.log", SearchOption.TopDirectoryOnly)
                    .Where(f => WebViewFailureReportCollector.IsSafeNonReparseUnderRoot(f, rootFull))
                    .OrderByDescending(File.GetLastWriteTimeUtc)
                    .ThenByDescending(f => Path.GetFileName(f), StringComparer.OrdinalIgnoreCase)
                    .Take(MaxProjectorLogFiles)
                    .ToList();
                foreach (string file in projectors)
                {
                    PackProfileLog(zip, file, rootFull, "logs/swf2es-dev/" + Path.GetFileName(file),
                        MaxProjectorLogTailBytes, projector: true, warnings);
                }

                List<string> failures = Directory.EnumerateFiles(profileDir, "failure-*.log", SearchOption.TopDirectoryOnly)
                    .Where(f => WebViewFailureReportCollector.IsSafeNonReparseUnderRoot(f, rootFull))
                    .OrderByDescending(File.GetLastWriteTimeUtc)
                    .ThenByDescending(f => Path.GetFileName(f), StringComparer.OrdinalIgnoreCase)
                    .Take(MaxFailureLogFiles)
                    .ToList();
                foreach (string file in failures)
                {
                    byte[] raw = WebViewFailureReportCollector.ReadSharedTail(
                        file, MaxFailureLogTailBytes, out bool truncated, out string error);
                    if (raw == null)
                    {
                        warnings.Add("swf2es failure log omitted (" + (error ?? "unreadable") + "): " + Path.GetFileName(file));
                        continue;
                    }
                    string text = RedactUserProfilePaths(Encoding.UTF8.GetString(raw));
                    AddText(zip, "logs/swf2es-dev/" + Path.GetFileName(file), text);
                    if (truncated)
                        warnings.Add("logs/swf2es-dev/" + Path.GetFileName(file) + " tail-truncated");
                }
            }
            catch (Exception ex)
            {
                warnings.Add("swf2es profile logs warning: " + ex.Message);
            }
        }

        private static void PackProfileLog(ZipArchive zip, string file, string rootFull, string entryName,
            long maxBytes, bool projector, List<string> warnings)
        {
            if (!WebViewFailureReportCollector.IsSafeNonReparseUnderRoot(file, rootFull))
            {
                warnings.Add("skipped unsafe/reparse log: " + entryName);
                return;
            }
            byte[] content = ReadProfileLogWithPreservedHead(file, maxBytes, projector,
                out bool truncated, out string error);
            if (content == null)
            {
                warnings.Add(entryName + " omitted (" + (error ?? "unreadable") + ")");
                return;
            }
            AddBytes(zip, entryName, content);
            if (truncated) warnings.Add(entryName + " tail-truncated");
        }

        internal static byte[] ReadSessionJsonlWithPreservedHead(
            string path, long maxBytes, out bool truncated, out string error) =>
            ReadProfileLogWithPreservedHead(path, maxBytes, projector: false, out truncated, out error);

        // Read each file through one snapshot handle. A missing prefix is distinct from a partial
        // trailing line. Only the former warrants a gap, and existing rolling gaps count just once.
        private static byte[] ReadProfileLogWithPreservedHead(
            string path, long maxBytes, bool projector, out bool truncated, out string error)
        {
            truncated = false;
            error = null;
            try
            {
                if (string.IsNullOrWhiteSpace(path) || !File.Exists(path))
                {
                    error = "log_missing";
                    return null;
                }
                if (maxBytes <= 0) return Array.Empty<byte>();

                using var fs = new FileStream(path, FileMode.Open, FileAccess.Read,
                    FileShare.ReadWrite | FileShare.Delete);
                byte[] tail = WebViewFailureReportCollector.ReadSharedTailFromStream(
                    fs, isJsonl: !projector, maxBytes, out long snapshotLength,
                    out long retainedTailStart, out bool prefixOmitted, out bool trailingPartialTrimmed);
                truncated = prefixOmitted || trailingPartialTrimmed;
                if (!prefixOmitted) return tail;

                // A header may end exactly at the scan boundary. Reserve lookahead for its
                // adjacent rolling marker so a later compaction cannot lose the prior byte count.
                int headLimit = (int)Math.Min(MaxPerfSessionHeaderBytes + 1024, Math.Min(snapshotLength, maxBytes));
                byte[] head = new byte[headLimit];
                fs.Seek(0, SeekOrigin.Begin);
                int read = 0;
                while (read < headLimit)
                {
                    int n = fs.Read(head, read, headLimit - read);
                    if (n == 0) return tail; // Concurrent truncation. Never mix snapshots.
                    read += n;
                }

                int headerEnd = FindProfileHeaderEnd(head, projector);
                if (headerEnd == 0) return tail;

                int prefixEnd = headerEnd;
                JObject gap = null;
                long priorOmitted = 0;
                if (!projector)
                {
                    int nl = Array.IndexOf(head, (byte)'\n', headerEnd);
                    if (nl >= 0)
                    {
                        JObject next = ReadProfileRecord(head, headerEnd, nl, projector: false);
                        if (next?["event"]?.ToString() == "packager_tail_gap"
                            && next["truncatedBytes"]?.Type == JTokenType.Integer
                            && long.TryParse(next["truncatedBytes"].ToString(), NumberStyles.None,
                                CultureInfo.InvariantCulture, out long previous)
                            && previous <= long.MaxValue - snapshotLength)
                        {
                            gap = next; // Keep rolling, rollCount and future marker attributes.
                            priorOmitted = previous;
                            prefixEnd = nl + 1;
                        }
                    }
                }

                int tailOffset = (int)Math.Clamp(prefixEnd - retainedTailStart, 0L, tail.Length);
                if (retainedTailStart <= prefixEnd && prefixEnd + (long)tail.Length - tailOffset <= maxBytes)
                {
                    // A trimmed incomplete last row may make the entire snapshot fit after all.
                    return JoinProfileLog(head, prefixEnd, Array.Empty<byte>(), tail, tailOffset);
                }

                bool checkDelayedHeader = !projector && headerEnd == Array.IndexOf(head, (byte)'\n') + 1;
                gap ??= new JObject { ["event"] = "packager_tail_gap" };
                while (true)
                {
                    // Only newly omitted source rows are added. The old marker itself is replaced.
                    gap["truncatedBytes"] = priorOmitted + (retainedTailStart + tailOffset - prefixEnd);
                    byte[] marker = Encoding.UTF8.GetBytes(gap.ToString(Newtonsoft.Json.Formatting.None) + "\n");
                    long allowedTail = maxBytes - headerEnd - marker.Length;
                    if (allowedTail < 0) return head[..prefixEnd]; // tiny caller budget
                    if (tail.Length - tailOffset <= allowedTail)
                    {
                        // A busy startup may delay session_header beyond the normal prefix. Only
                        // search rows actually being cut. A receipt already in the tail stays in
                        // place, with all preceding samples intact. Never renumber writeSeq.
                        if (checkDelayedHeader)
                        {
                            checkDelayedHeader = false;
                            int room = (int)Math.Min(MaxPerfSessionHeaderBytes - headerEnd, allowedTail);
                            byte[] delayed = ReadOmittedSessionHeader(
                                fs, prefixEnd, retainedTailStart + tailOffset, room);
                            if (delayed != null)
                            {
                                Buffer.BlockCopy(delayed, 0, head, headerEnd, delayed.Length);
                                headerEnd += delayed.Length;
                                // Exclude the rescued bytes from the new gap without crediting
                                // the old marker twice. Recompute the tail budget including them.
                                prefixEnd += delayed.Length;
                                continue;
                            }
                        }
                        return JoinProfileLog(head, headerEnd, marker, tail, tailOffset);
                    }

                    // Move forward by at least the overflow, rounding to a full line. Recompute
                    // the marker if the digit count grew. Every iteration strictly advances.
                    tailOffset = (int)(tail.Length - allowedTail);
                    if (tailOffset < tail.Length && tail[tailOffset - 1] != (byte)'\n')
                    {
                        int nl = Array.IndexOf(tail, (byte)'\n', tailOffset);
                        tailOffset = nl < 0 ? tail.Length : nl + 1;
                    }
                }
            }
            catch
            {
                error = "log_unreadable";
                return null;
            }
        }

        // Bounded fallback for delayed receipts. Read the omitted interval from the same file
        // handle, never beyond the captured extent or one production session. Skip oversized rows
        // through their newline so a JSON fragment within a large row cannot become a fake header.
        private static byte[] ReadOmittedSessionHeader(Stream fs, long start, long end, int room)
        {
            end = Math.Min(end, LogManager.DefaultMaxPerfSessionFileBytes);
            if (room <= 0 || start >= end) return null;
            fs.Seek(start, SeekOrigin.Begin);
            byte[] chunk = new byte[MaxPerfSessionHeaderBytes];
            byte[] line = new byte[room];
            int used = 0;
            bool skip = false;
            while (start < end)
            {
                int read = fs.Read(chunk, 0, (int)Math.Min(chunk.Length, end - start));
                if (read == 0) break;
                start += read;
                for (int pos = 0; pos < read;)
                {
                    int nl = Array.IndexOf(chunk, (byte)'\n', pos, read - pos);
                    int next = nl < 0 ? read : nl + 1;
                    int length = next - pos;
                    if (length > room - used) skip = true;
                    if (!skip)
                    {
                        Buffer.BlockCopy(chunk, pos, line, used, length);
                        used += length;
                    }
                    pos = next;
                    if (nl < 0) break;
                    if (!skip && line.AsSpan(0, used).IndexOf("\"session_"u8) >= 0)
                    {
                        string name = ReadProfileRecord(line, 0, used - 1, projector: false)?["event"]?.ToString();
                        if (name == "session_header") return line[..used];
                        if (name is "session_start" or "session_end") return null;
                    }
                    used = 0;
                    skip = false;
                }
            }
            return null;
        }

        private static byte[] JoinProfileLog(byte[] head, int headLength, byte[] marker, byte[] tail, int offset)
        {
            byte[] result = new byte[headLength + marker.Length + tail.Length - offset];
            Buffer.BlockCopy(head, 0, result, 0, headLength);
            Buffer.BlockCopy(marker, 0, result, headLength, marker.Length);
            Buffer.BlockCopy(tail, offset, result, headLength + marker.Length, tail.Length - offset);
            return result;
        }

        // Keep a contiguous startup prefix so interim marks, raw QPC integers and writeSeq remain
        // unchanged. Real Core logs have marks before session_header (often line 18). Projector
        // logs interleave timestamped text and probes with profile-anchor and dev-settings.
        private static int FindProfileHeaderEnd(byte[] head, bool projector)
        {
            int end = 0;
            bool anchor = false, settings = false;
            int limit = Math.Min(head.Length, MaxPerfSessionHeaderBytes);
            for (int pos = 0; pos < limit;)
            {
                int nl = Array.IndexOf(head, (byte)'\n', pos, limit - pos);
                if (nl < 0) break;
                JObject row = ReadProfileRecord(head, pos, nl, projector);
                if (projector)
                {
                    string type = row?["type"]?.ToString();
                    if (type == "profile-anchor" || type == "dev-settings")
                    {
                        end = nl + 1;
                        anchor |= type == "profile-anchor";
                        settings |= type == "dev-settings";
                        if (anchor && settings) break;
                    }
                }
                else
                {
                    string name = row?["event"]?.ToString();
                    if (pos == 0)
                    {
                        if (name != "session_start") return 0;
                        end = nl + 1;
                    }
                    else if (name == "session_header")
                        return nl + 1;
                    else if (name is "session_start" or "packager_tail_gap" or "session_end")
                        break;
                }
                pos = nl + 1;
            }
            return end;
        }

        private static JObject ReadProfileRecord(byte[] buf, int offset, int end, bool projector)
        {
            try
            {
                string line = StrictUtf8.GetString(buf, offset, end - offset).TrimStart('\uFEFF').Trim();
                if (projector)
                {
                    int start = line.IndexOf('{');
                    if (start < 0) return null;
                    line = line.Substring(start);
                }
                return JObject.Parse(line);
            }
            catch { return null; }
        }

        internal static string RedactUserProfilePaths(string text)
        {
            if (string.IsNullOrEmpty(text)) return text;
            string result = text;
            string[] replacements =
            {
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "<LOCALAPPDATA>",
                Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "<APPDATA>",
                Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "<USERPROFILE>"
            };
            for (int i = 0; i < replacements.Length; i += 2)
            {
                string raw = replacements[i];
                string token = replacements[i + 1];
                if (string.IsNullOrEmpty(raw)) continue;
                string escaped = raw.Replace("\\", "\\\\");
                if (!string.Equals(escaped, raw, StringComparison.Ordinal))
                    result = result.Replace(escaped, token, StringComparison.OrdinalIgnoreCase);
                result = result.Replace(raw, token, StringComparison.OrdinalIgnoreCase);
                string slash = raw.Replace('\\', '/');
                if (!string.Equals(slash, raw, StringComparison.Ordinal))
                    result = result.Replace(slash, token, StringComparison.OrdinalIgnoreCase);
            }
            result = WindowsUserProfileRegex.Replace(result, "<USERPROFILE>");
            return result;
        }

        // WebView 故障元数据 + Crashpad 崩溃报告：有界收集，任何单点失败只记 warning，
        // 绝不阻断主包。细节见 WebViewFailureReportCollector。
        private static void PackWebViewFailures(ZipArchive zip, string projectRoot, List<string> warnings)
        {
            try
            {
                WebViewFailureReportCollector.Result result = WebViewFailureReportCollector.Collect(
                    projectRoot, new WebViewFailureReportCollector.ZipSink(zip));
                foreach (string w in result.Warnings) warnings.Add(w);
            }
            catch (Exception ex)
            {
                warnings.Add("webview failure collection failed: " + ex.Message);
            }
        }

        private static void PackConfig(ZipArchive zip, string projectRoot, List<string> warnings)
        {
            string cfgToml = Path.Combine(projectRoot, "config.toml");
            if (File.Exists(cfgToml))
                AddFile(zip, cfgToml, "config/config.toml");

            string localPrefs = CF7Launcher.Config.DevSwfBackend.Enabled
                ? Path.Combine(CF7Launcher.Config.DevSwfBackend.StateRoot(projectRoot), "launcher_user_prefs.json")
                : Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "CF7FlashNight", "launcher_user_prefs.json");
            if (File.Exists(localPrefs))
                AddFile(zip, localPrefs, "config/launcher_user_prefs.json");

            string legacyPrefs = Path.Combine(projectRoot, "launcher_user_prefs.json");
            if (!CF7Launcher.Config.DevSwfBackend.Enabled && File.Exists(legacyPrefs))
                AddFile(zip, legacyPrefs, "config/launcher_user_prefs.legacy.json");

            string runtimeManifest = Path.Combine(projectRoot, "runtime", "cf7-runtime-manifest.tsv");
            if (File.Exists(runtimeManifest))
                AddFile(zip, runtimeManifest, "runtime/cf7-runtime-manifest.tsv");
        }

        private static void PackMeta(ZipArchive zip, string projectRoot, string slot)
        {
            string runId = LogManager.ProfileRunId;
            StringBuilder sb = new StringBuilder();
            sb.Append("{\n");
            sb.Append("  \"generatedAt\": \"").Append(DateTime.Now.ToString("yyyy-MM-ddTHH:mm:ssK")).Append("\",\n");
            sb.Append("  \"runId\": ").Append(string.IsNullOrEmpty(runId) ? "null" : "\"" + EscapeJson(runId) + "\"").Append(",\n");
            sb.Append("  \"slot\": ").Append(slot == null ? "null" : "\"" + EscapeJson(slot) + "\"").Append(",\n");
            sb.Append("  \"projectRoot\": \"").Append(EscapeJson(projectRoot)).Append("\",\n");
            sb.Append("  \"os\": \"").Append(EscapeJson(Environment.OSVersion.ToString())).Append("\",\n");
            sb.Append("  \"clr\": \"").Append(EscapeJson(Environment.Version.ToString())).Append("\",\n");
            sb.Append("  \"machine\": \"").Append(EscapeJson(Environment.MachineName)).Append("\",\n");
            sb.Append("  \"is64BitProcess\": ").Append(Environment.Is64BitProcess ? "true" : "false").Append(",\n");
            sb.Append("  \"is64BitOS\": ").Append(Environment.Is64BitOperatingSystem ? "true" : "false").Append(",\n");
            sb.Append("  \"processorCount\": ").Append(Environment.ProcessorCount).Append(",\n");
            sb.Append("  \"workingSetMB\": ").Append(Environment.WorkingSet / 1024 / 1024).Append(",\n");
            sb.Append("  \"flashStorage\": ").Append(CF7Launcher.Config.FlashStorageEnvironment.Snapshot()
                .ToString(Newtonsoft.Json.Formatting.None)).Append(",\n");
            sb.Append("  \"gitHead\": \"").Append(EscapeJson(TryReadGitHead(projectRoot))).Append("\"\n");
            sb.Append("}\n");
            AddText(zip, "meta.json", sb.ToString());
        }

        private static void PackReadme(ZipArchive zip, string slot)
        {
            StringBuilder sb = new StringBuilder();
            sb.Append("CF7:ME 诊断包\r\n");
            sb.Append("生成时间: ").Append(DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss")).Append("\r\n");
            sb.Append("\r\n");
            sb.Append("内容\r\n");
            sb.Append("----\r\n");
            if (!string.IsNullOrEmpty(slot))
            {
                sb.Append("save/        当前槽位存档（slots-v1 JSON + SOL + history/里程碑 + legacy-originals + quarantine +\r\n");
                sb.Append("             旧版 FP20/SWF2ES 副本 + 关联 bookrun_* 子档与检查点 + 已脱敏 SettingsWriteJournal）\r\n");
            }
            sb.Append("logs/        launcher.log + launcher.log.1（最近两份运行日志，每份有界 4 MiB 尾部）\r\n");
            sb.Append("             bootstrap.log / bootstrap.log.old（引导器诊断，每份有界 2 MiB 尾部）\r\n");
            sb.Append("             perf-latest.jsonl（启动性能时间线，若存在）\r\n");
            sb.Append("             perf-sessions/*.jsonl（最近两份会话性能剖面，单份上限 4 MiB，保留启动身份与日志尾部）\r\n");
            sb.Append("             swf2es-dev/projector-*.log & failure-*.log（开发播放器日志保留启动锚点与尾部，failure 已脱敏用户路径；\r\n");
            sb.Append("             不包含 saves/、SharedObjects/、other-objects/ 及 webview/ cookies/缓存）\r\n");
            sb.Append("             focus-trace/*（持续焦点诊断、滚动段与录制身份，若启用）\r\n");
            sb.Append("             startup-exit.jsonl（最近启动退出/失败原因码，若存在）\r\n");
            sb.Append("             startup-failure-latest.txt（玩家弹窗中的错误摘要，若存在）\r\n");
            sb.Append("             dumps/*.log（.NET dump 生成诊断日志；.dmp 本体请按需单独发送）\r\n");
            sb.Append("             webview-failures.jsonl[.1]（WebView 进程故障记录有界尾部，若存在）\r\n");
            sb.Append("webview-failures/  Crashpad 崩溃报告收集：reports/ 实际文件 + manifest.json\r\n");
            sb.Append("             （覆盖 Evergreen、Fixed WebView2 fixed-* 与开发播放器 webview/EBWebView/Crashpad 显式例外；\r\n");
            sb.Append("             白名单扩展名、限量限时限大小、拒绝 reparse point；manifest 带 SHA256 与脱敏省略记录）\r\n");
            sb.Append("config/      config.toml + launcher_user_prefs.json（用户偏好）\r\n");
            sb.Append("runtime/     cf7-runtime-manifest.tsv（构建文件清单与 SHA256，若存在）\r\n");
            sb.Append("meta.json    系统信息：runId / OS / git HEAD / 时间戳 / 机器名等\r\n");
            sb.Append("\r\n");
            sb.Append("隐私分级说明（Contract B 授权支持诊断包）\r\n");
            sb.Append("----------------------------------------\r\n");
            sb.Append("本压缩包仅由玩家主动导出，用于开发者排障，可能包含当前存档、配置、机器元信息及\r\n");
            sb.Append("WebView2 Crashpad 崩溃转储（含 swf2es Crashpad 显式例外）；与默认自动落盘的脱敏遥测\r\n");
            sb.Append("日志（perf-sessions/*.jsonl）分属不同隐私层级。\r\n");
            sb.Append("\r\n");
            sb.Append("使用\r\n");
            sb.Append("----\r\n");
            sb.Append("把整个 zip 文件发给开发者即可。请勿单独抽出文件发送。\r\n");
            AddText(zip, "README.txt", sb.ToString());
        }

        // ==================== helpers ====================

        private static void AddFile(ZipArchive zip, string sourcePath, string entryName)
        {
            zip.CreateEntryFromFile(sourcePath, entryName, CompressionLevel.Optimal);
        }

        private static void AddFileSharedSafe(
            ZipArchive zip, string sourcePath, string rootFull, string entryName, List<string> warnings)
        {
            if (!WebViewFailureReportCollector.IsSafeNonReparseUnderRoot(sourcePath, rootFull))
            {
                warnings.Add("skipped unsafe/reparse log: " + entryName);
                return;
            }
            AddFileShared(zip, sourcePath, entryName);
        }

        private static void AddFileSharedTail(
            ZipArchive zip, string sourcePath, string rootFull, string entryName, long maxBytes, List<string> warnings)
        {
            if (!WebViewFailureReportCollector.IsSafeNonReparseUnderRoot(sourcePath, rootFull))
            {
                warnings.Add("skipped unsafe/reparse log: " + entryName);
                return;
            }
            byte[] data = WebViewFailureReportCollector.ReadSharedTail(
                sourcePath, maxBytes, out bool truncated, out string error);
            if (data == null)
            {
                warnings.Add("log omitted (" + (error ?? "unreadable") + "): " + entryName);
                return;
            }
            AddBytes(zip, entryName, data);
            if (truncated)
                warnings.Add(entryName + " tail-truncated to " + maxBytes + " bytes");
        }

        private static void AddBytes(ZipArchive zip, string entryName, byte[] data)
        {
            ZipArchiveEntry entry = zip.CreateEntry(entryName, CompressionLevel.Optimal);
            using (Stream zs = entry.Open())
                zs.Write(data, 0, data.Length);
        }

        // launcher.log 可能正被 launcher 自身写入，必须以 FileShare.ReadWrite 打开
        private static void AddFileShared(ZipArchive zip, string sourcePath, string entryName)
        {
            ZipArchiveEntry entry = zip.CreateEntry(entryName, CompressionLevel.Optimal);
            using (FileStream fs = new FileStream(sourcePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
            using (Stream zs = entry.Open())
            {
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = fs.Read(buf, 0, buf.Length)) > 0) zs.Write(buf, 0, n);
            }
        }

        private static void AddText(ZipArchive zip, string entryName, string content)
        {
            ZipArchiveEntry entry = zip.CreateEntry(entryName, CompressionLevel.Optimal);
            using (StreamWriter sw = new StreamWriter(entry.Open(), new UTF8Encoding(false)))
                sw.Write(content);
        }

        private static string SanitizeForFilename(string s)
        {
            return System.Text.RegularExpressions.Regex.Replace(s, @"[^a-zA-Z0-9_\-]", "_");
        }

        private static string TryReadGitHead(string projectRoot)
        {
            try
            {
                string headFile = Path.Combine(projectRoot, ".git", "HEAD");
                if (!File.Exists(headFile)) return "(no .git)";
                string head = File.ReadAllText(headFile).Trim();
                if (head.StartsWith("ref: "))
                {
                    string refPath = head.Substring(5);
                    string refFile = Path.Combine(projectRoot, ".git", refPath);
                    if (File.Exists(refFile))
                        return File.ReadAllText(refFile).Trim().Substring(0, 12) + " (" + refPath + ")";
                    return head;
                }
                return head.Length >= 12 ? head.Substring(0, 12) + " (detached)" : head;
            }
            catch (Exception ex)
            {
                return "(read failed: " + ex.Message + ")";
            }
        }

        private static string EscapeJson(string s)
        {
            if (s == null) return "";
            StringBuilder sb = new StringBuilder(s.Length);
            foreach (char c in s)
            {
                if (c == '\\') sb.Append("\\\\");
                else if (c == '"') sb.Append("\\\"");
                else if (c == '\n') sb.Append("\\n");
                else if (c == '\r') sb.Append("\\r");
                else if (c == '\t') sb.Append("\\t");
                else if (c < 0x20) sb.Append("\\u").Append(((int)c).ToString("X4"));
                else sb.Append(c);
            }
            return sb.ToString();
        }
    }
}
