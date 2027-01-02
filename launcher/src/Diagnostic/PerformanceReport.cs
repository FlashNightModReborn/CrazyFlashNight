using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using CF7Launcher.Guardian;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Diagnostic;

// The settings action is intentionally independent of the full diagnostic pack.
// Only the current writer and same-run projector receipts can contribute files.
internal static class PerformanceReport
{
    internal readonly record struct Result(string RelativePath, bool ProjectorMissing, bool Truncated);

    private const int ProjectorBudget = 8 * 1024 * 1024;
    private static readonly UTF8Encoding Utf8 = new(false, true);
    private static readonly Regex ProjectorName = new(
        @"\Aprojector-[0-9]{1,10}(?:-[0-9a-f]{32})?\.log\z", RegexOptions.CultureInvariant);

    internal static Result Export(string projectRoot, string session, string runId,
        JObject graphics, bool expectProjector)
    {
        string root = Path.GetFullPath(projectRoot);
        string logs = Path.Combine(root, "logs");
        string reports = Path.Combine(logs, "performance-reports");
        if (!Guid.TryParseExact(runId, "N", out _) || string.IsNullOrWhiteSpace(session)
            || !string.Equals(Path.GetDirectoryName(Path.GetFullPath(session)),
                Path.Combine(logs, "perf-sessions"), StringComparison.OrdinalIgnoreCase)
            || Path.GetExtension(session) != ".jsonl"
            || !PathGuard.IsSafeNonReparseUnderRoot(session, root)
            || !PathGuard.IsSafeNonReparsePathAllowMissingLeaf(reports, root))
            throw new InvalidDataException("unsafe_report_path");

        byte[] core = DiagnosticPackager.ReadSessionJsonlWithPreservedHead(
            session, LogManager.DefaultMaxPerfSessionFileBytes, out bool truncated, out _);
        if (core == null || core.Length == 0) throw new InvalidDataException("profile_unavailable");
        var identity = InspectCore(core, runId, ref truncated);
        var meta = new JObject
        {
            ["schema"] = "cf7.performance-report.v1", ["runId"] = runId,
            ["generatedAt"] = DateTime.UtcNow, ["liveSnapshot"] = true,
            ["build"] = identity, ["graphicsAtPanelEntry"] = graphics.DeepClone(),
            ["os"] = Environment.OSVersion.VersionString,
            ["clr"] = Environment.Version.ToString(),
            ["architecture"] = RuntimeInformation.OSArchitecture.ToString(),
            ["processorCount"] = Environment.ProcessorCount
        };

        Directory.CreateDirectory(reports);
        string leaf = $"CF7-{DateTime.UtcNow:yyyyMMdd-HHmmss}-{runId[..8]}-{Guid.NewGuid():N}.zip";
        string output = Path.Combine(reports, leaf);
        string temporary = output + ".tmp";
        bool created = false;
        int projectors = 0;
        try
        {
            if (!PathGuard.IsSafeNonReparsePathAllowMissingLeaf(temporary, root))
                throw new InvalidDataException("unsafe_report_path");
            using (var file = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                created = true;
                using var zip = new ZipArchive(file, ZipArchiveMode.Create);
                Write(zip, "logs/perf-sessions/" + runId + ".jsonl", Utf8.GetString(core));
                if (expectProjector) projectors = AddProjectors(zip, root, runId, ref truncated);
                meta["projectorExpected"] = expectProjector;
                meta["projectorCount"] = projectors;
                meta["truncated"] = truncated;
                Write(zip, "meta.json", meta.ToString());
            }
            if (!PathGuard.IsSafeNonReparseUnderRoot(temporary, root)
                || !PathGuard.IsSafeNonReparsePathAllowMissingLeaf(output, root))
                throw new InvalidDataException("unsafe_report_path");
            File.Move(temporary, output);
            created = false;
            return new Result("logs/performance-reports/" + leaf,
                expectProjector && projectors == 0, truncated);
        }
        finally
        {
            if (created && PathGuard.IsSafeNonReparseUnderRoot(temporary, root)) File.Delete(temporary);
        }
    }

    private static JObject InspectCore(byte[] data, string runId, ref bool truncated)
    {
        var build = new JObject();
        for (int pos = 0; pos < data.Length;)
        {
            int end = Array.IndexOf(data, (byte)'\n', pos);
            if (end < 0) end = data.Length;
            using var doc = JsonDocument.Parse(data.AsMemory(pos, end - pos));
            var row = doc.RootElement;
            string name = row.GetProperty("event").GetString();
            if (pos == 0 && (name != "session_start" || row.GetProperty("v").GetInt32() != 2
                || row.GetProperty("schema").GetString() != "cf7.perf-profile.v2"))
                throw new InvalidDataException("profile_identity_missing");
            bool gap = name == "packager_tail_gap";
            if (row.TryGetProperty("runId", out var id) ? id.GetString() != runId : !gap)
                throw new InvalidDataException("profile_run_mismatch");
            if (pos > 0 && name == "session_start") throw new InvalidDataException("multiple_sessions");
            truncated |= gap;
            if (name is "session_start" or "session_header")
                foreach (var property in row.EnumerateObject())
                    if (property.Name is "buildIdentity" or "buildIdentityReason" or "coreMvid"
                        or "coreFileVersion" or "payloadClosureHash" or "coreSha256" or "backendMode"
                        or "compositorRoute" or "webViewVersion" or "runtimeMode")
                        build[property.Name] = JToken.Parse(property.Value.GetRawText());
            pos = end + 1;
        }
        return build;
    }

    private static int AddProjectors(ZipArchive zip, string root, string runId, ref bool truncated)
    {
        string dir = Path.Combine(root, "tmp", "swf2es-dev", "profile");
        if (!PathGuard.IsSafeNonReparseUnderRoot(dir, root)) return 0;
        int count = 0;
        // Includes PID reuse suffixes and multiple player starts within one Core run.
        foreach (var file in new DirectoryInfo(dir).EnumerateFiles("projector-*.log")
                     .Where(f => ProjectorName.IsMatch(f.Name) && PathGuard.IsSafeNonReparseUnderRoot(f.FullName, root))
                     .OrderByDescending(f => f.LastWriteTimeUtc).Take(32))
        {
            string path = file.FullName, name = file.Name;
            string text;
            bool clipped;
            try
            {
                text = ReadProjector(path, runId, out clipped);
                if (text == null) continue;
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException
                or JsonException or DecoderFallbackException or InvalidOperationException)
            {
                continue; // Never substitute an unrelated player log when a receipt is unavailable.
            }
            Write(zip, "logs/swf2es-dev/" + name, text);
            truncated |= clipped;
            if (++count >= 10) break;
        }
        return count;
    }

    // The writer can still be appending. Capture one extent on one handle, cut
    // incomplete lines and keep the early anchor and recent tail on long runs.
    private static string ReadProjector(string path, string runId, out bool clipped)
    {
        clipped = false;
        using var source = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        long length = source.Length;
        byte[] header = new byte[Math.Min(length, DiagnosticPackager.MaxPerfSessionHeaderBytes)];
        source.ReadExactly(header);
        int head = Array.LastIndexOf(header, (byte)'\n') + 1;
        if (head == 0 || !Matches(header, 0, head, runId, requireAnchor: true)) return null;
        long start = Math.Max(head, length - ProjectorBudget);
        source.Position = start;
        byte[] tail = new byte[length - start];
        source.ReadExactly(tail);
        int offset = 0;
        if (start > head)
        {
            offset = Array.IndexOf(tail, (byte)'\n') + 1;
            if (offset == 0) offset = tail.Length;
        }
        int end = Array.LastIndexOf(tail, (byte)'\n') + 1;
        if (!Matches(tail, offset, end, runId, requireAnchor: false)) return null;
        clipped = start > head || end != tail.Length;
        string gap = start > head
            ? "{\"event\":\"packager_tail_gap\",\"truncatedBytes\":" + (start + offset - head) + "}\n" : "";
        return Utf8.GetString(header, 0, head) + gap + Utf8.GetString(tail, offset, Math.Max(0, end - offset));
    }

    private static bool Matches(byte[] data, int pos, int end, string runId, bool requireAnchor)
    {
        bool anchored = false;
        while (pos < end)
        {
            int nl = Array.IndexOf(data, (byte)'\n', pos, end - pos);
            int json = Array.IndexOf(data, (byte)'{', pos, nl - pos);
            if (json >= 0)
            {
                ReadOnlySpan<byte> bytes = data.AsSpan(json, nl - json);
                if (bytes.IndexOf("profile-anchor"u8) >= 0 || bytes.IndexOf("dev-settings"u8) >= 0
                    || bytes.IndexOf("\"runId\""u8) >= 0)
                {
                    using var doc = JsonDocument.Parse(data.AsMemory(json, nl - json));
                    var row = doc.RootElement;
                    string type = row.TryGetProperty("type", out var value) ? value.GetString() : null;
                    bool hasRunId = row.TryGetProperty("runId", out var id);
                    if ((hasRunId || type is "profile-anchor" or "dev-settings")
                        && (!hasRunId || id.GetString() != runId)) return false;
                    anchored |= type == "profile-anchor";
                }
            }
            pos = nl + 1;
        }
        return anchored || !requireAnchor;
    }

    private static void Write(ZipArchive zip, string name, string text)
    {
        using var writer = new StreamWriter(zip.CreateEntry(name, CompressionLevel.Fastest).Open(), Utf8);
        writer.Write(DiagnosticPackager.RedactUserProfilePaths(text));
    }
}
