using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using CF7Launcher.Diagnostic;
using CF7Launcher.Guardian;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Diagnostic
{
    public class DiagnosticPackagerV2Tests : IDisposable
    {
        private readonly string _root;

        public DiagnosticPackagerV2Tests()
        {
            _root = Path.Combine(Path.GetTempPath(), "cf7-diag-v2-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(Path.Combine(_root, "logs"));
            Directory.CreateDirectory(Path.Combine(_root, "logs", "perf-sessions"));
            Directory.CreateDirectory(Path.Combine(_root, "tmp", "swf2es-dev", "profile"));
        }

        public void Dispose()
        {
            try { if (Directory.Exists(_root)) Directory.Delete(_root, true); }
            catch { }
        }

        [Fact]
        public void Pack_IncludesNewestTwoPerfSessionsAndSwf2EsLogsWhileExcludingPrivateSubdirs()
        {
            File.WriteAllText(Path.Combine(_root, "logs", "launcher.log"), "launcher\n");
            File.WriteAllText(Path.Combine(_root, "logs", "bootstrap.log"), "bootstrap\n");

            // 3 perf-sessions: only newest 2 must be packed.
            string sOld = Path.Combine(_root, "logs", "perf-sessions", "20260101T000000.0000000Z-1-aaa.jsonl");
            string sMid = Path.Combine(_root, "logs", "perf-sessions", "20260102T000000.0000000Z-2-bbb.jsonl");
            string sNew = Path.Combine(_root, "logs", "perf-sessions", "20260103T000000.0000000Z-3-ccc.jsonl");
            File.WriteAllText(sOld, "{\"event\":\"session_start\",\"runId\":\"aaa\"}\n", new UTF8Encoding(false));
            File.WriteAllText(sMid, "{\"event\":\"session_start\",\"runId\":\"bbb\"}\n", new UTF8Encoding(false));
            File.WriteAllText(sNew, "{\"event\":\"session_start\",\"runId\":\"ccc\"}\n", new UTF8Encoding(false));
            DateTime t0 = DateTime.UtcNow.AddMinutes(-10);
            File.SetLastWriteTimeUtc(sOld, t0);
            File.SetLastWriteTimeUtc(sMid, t0.AddMinutes(1));
            File.SetLastWriteTimeUtc(sNew, t0.AddMinutes(2));

            // 3 projector logs & 3 failure logs: only newest 2 of each, failure logs redacted.
            string prof = Path.Combine(_root, "tmp", "swf2es-dev", "profile");
            for (int i = 1; i <= 3; i++)
            {
                string p = Path.Combine(prof, $"projector-{i}.log");
                File.WriteAllText(p, $"projector line {i}\n", new UTF8Encoding(false));
                File.SetLastWriteTimeUtc(p, t0.AddMinutes(i));

                string f = Path.Combine(prof, $"failure-{i}.log");
                File.WriteAllText(f, $"System.Exception at C:\\Users\\PrivateUser{i}\\secret\\App.cs:10\n",
                    new UTF8Encoding(false));
                File.SetLastWriteTimeUtc(f, t0.AddMinutes(i));
            }

            // Excluded private subdirectories under tmp/swf2es-dev/profile/
            foreach (string forbidden in new[] { "saves", "SharedObjects", "other-objects", "webview" })
            {
                string dir = Path.Combine(prof, forbidden);
                Directory.CreateDirectory(dir);
                File.WriteAllText(Path.Combine(dir, "private.dat"), "DO_NOT_PACK");
                File.WriteAllText(Path.Combine(dir, "projector-999.log"), "DO_NOT_PACK");
            }

            DiagnosticResult res = DiagnosticPackager.Pack(_root, null, null, null);
            Assert.True(res.Ok, res.Error);

            using ZipArchive zip = ZipFile.OpenRead(res.ZipPath);
            string[] names = zip.Entries.Select(e => e.FullName).ToArray();

            Assert.DoesNotContain("logs/perf-sessions/20260101T000000.0000000Z-1-aaa.jsonl", names);
            Assert.Contains("logs/perf-sessions/20260102T000000.0000000Z-2-bbb.jsonl", names);
            Assert.Contains("logs/perf-sessions/20260103T000000.0000000Z-3-ccc.jsonl", names);

            Assert.DoesNotContain("logs/swf2es-dev/projector-1.log", names);
            Assert.Contains("logs/swf2es-dev/projector-2.log", names);
            Assert.Contains("logs/swf2es-dev/projector-3.log", names);

            Assert.DoesNotContain("logs/swf2es-dev/failure-1.log", names);
            Assert.Contains("logs/swf2es-dev/failure-2.log", names);
            Assert.Contains("logs/swf2es-dev/failure-3.log", names);

            // Private subdirectories must not leak into logs/swf2es-dev/
            Assert.DoesNotContain(names, n => n.Contains("private.dat") || n.Contains("projector-999.log"));

            // Failure log user-profile path is redacted.
            string failure3 = ReadEntry(zip, "logs/swf2es-dev/failure-3.log");
            Assert.DoesNotContain("PrivateUser3", failure3);
            Assert.Contains("<USERPROFILE>", failure3);

            // meta.json includes runId field matching LogManager.ProfileRunId.
            JObject meta = JObject.Parse(ReadEntry(zip, "meta.json"));
            Assert.NotNull(meta["runId"]);
            if (!string.IsNullOrEmpty(LogManager.ProfileRunId))
                Assert.Equal(LogManager.ProfileRunId, (string)meta["runId"]);
        }

        [Fact]
        public void ReadSessionJsonlWithPreservedHead_PreservesSessionStartAndHeaderAndInsertsGapMarker()
        {
            string sessionPath = Path.Combine(_root, "logs", "perf-sessions", "large.jsonl");
            var sb = new StringBuilder();
            string startLine = "{\"event\":\"session_start\",\"v\":2,\"runId\":\"0123456789abcdef0123456789abcdef\",\"qpcOrigin\":12345}";
            string headerLine = "{\"event\":\"session_header\",\"v\":2,\"runtimeMode\":\"candidate\",\"compositorRoute\":\"wgc\"}";
            sb.Append(startLine).Append('\n');
            sb.Append(headerLine).Append('\n');
            for (int i = 0; i < 80; i++)
            {
                sb.Append("{\"event\":\"perf_sample\",\"seq\":").Append(i)
                  .Append(",\"pad\":\"").Append('x', 96).Append("\"}\n");
            }
            File.WriteAllText(sessionPath, sb.ToString(), new UTF8Encoding(false));

            const long cap = 1536;
            byte[] packed = DiagnosticPackager.ReadSessionJsonlWithPreservedHead(
                sessionPath, cap, out bool truncated, out string error);

            Assert.Null(error);
            Assert.True(truncated);
            Assert.True(packed.LongLength <= cap, $"Expected <= {cap} bytes, got {packed.LongLength}");

            string[] lines = Encoding.UTF8.GetString(packed)
                .Split(new[] { '\n' }, StringSplitOptions.RemoveEmptyEntries);
            Assert.True(lines.Length >= 4);

            JObject first = JObject.Parse(lines[0]);
            Assert.Equal("session_start", (string)first["event"]);
            Assert.Equal("0123456789abcdef0123456789abcdef", (string)first["runId"]);

            JObject second = JObject.Parse(lines[1]);
            Assert.Equal("session_header", (string)second["event"]);

            JObject gap = JObject.Parse(lines[2]);
            Assert.Equal("packager_tail_gap", (string)gap["event"]);
            Assert.True((long)gap["truncatedBytes"] > 0);

            // Every remaining line must be valid JSON and include the latest sample (seq=79).
            JObject last = null;
            for (int i = 3; i < lines.Length; i++)
                last = JObject.Parse(lines[i]);
            Assert.NotNull(last);
            Assert.Equal(79, (int)last["seq"]);
        }

        [Theory]
        [InlineData(16)] // Wave 2 and 3: session_start, 16 marks, session_header on line 18.
        [InlineData(60)] // Longer startup, receipt beyond the former 8 KiB read window.
        public void Pack_RetainsRealStartupOrderAndLatestEvidenceWithinFourMiB(int markCount)
        {
            const string name = "late-header.jsonl";
            string path = Path.Combine(_root, "logs", "perf-sessions", name);
            var prefix = new StringBuilder("{\"event\":\"session_start\",\"writeSeq\":1,\"qpcOrigin\":9007199254740993}\n");
            for (int i = 0; i < markCount; i++)
                prefix.Append("{\"event\":\"mark\",\"writeSeq\":").Append(i + 2)
                    .Append(",\"detail\":\"启动").Append('x', 220).Append("\"}\n");
            prefix.Append("{\"event\":\"session_header\",\"writeSeq\":").Append(markCount + 2)
                .Append(",\"backendMode\":\"swf2es\",\"compositorRoute\":\"wgc\"}\n");
            string prefixText = prefix.ToString();
            const string last = "{\"event\":\"freeze_probe\",\"phase\":\"queue_probe_pending\"}\n";
            string sample = "{\"event\":\"perf_sample\",\"pad\":\"" + new string('p', 4096) + "\"}\n";
            using (var sw = new StreamWriter(path, false, new UTF8Encoding(false)))
            {
                sw.Write(prefixText);
                for (int i = 0; i < 1040; i++) sw.Write(sample);
                sw.Write(last);
            }

            DiagnosticResult res = DiagnosticPackager.Pack(_root, null, null, null);
            Assert.True(res.Ok, res.Error);
            using ZipArchive zip = ZipFile.OpenRead(res.ZipPath);
            string result = ReadEntry(zip, "logs/perf-sessions/" + name);
            Assert.True(Encoding.UTF8.GetByteCount(result) <= DiagnosticPackager.MaxPerfSessionTailBytes);
            Assert.StartsWith(prefixText, result);
            Assert.EndsWith(last, result);
            int nl = result.IndexOf('\n', prefixText.Length);
            JObject gap = JObject.Parse(result.Substring(prefixText.Length, nl - prefixText.Length));
            Assert.Equal("packager_tail_gap", (string)gap["event"]);
            Assert.Equal(new FileInfo(path).Length - Encoding.UTF8.GetByteCount(prefixText)
                - Encoding.UTF8.GetByteCount(result.Substring(nl + 1)), (long)gap["truncatedBytes"]);
        }

        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public void RepeatedRollAndPack_MergeExistingGapWithoutCountingTheMarkerAsSource(bool hasHeader)
        {
            string path = Path.Combine(_root, "logs", "perf-sessions", "rolling.jsonl");
            string prefix = "{\"event\":\"session_start\",\"writeSeq\":1}\n";
            if (hasHeader)
                prefix += "{\"event\":\"mark\",\"writeSeq\":2}\n{\"event\":\"session_header\",\"writeSeq\":3}\n";
            const long previous = 9876543210;
            const string priorMarker = "{\"event\":\"packager_tail_gap\",\"truncatedBytes\":9876543210,\"rolling\":true,\"rollCount\":7}\n";
            string body = string.Concat(Enumerable.Range(0, 200)
                .Select(i => "{\"event\":\"perf_sample\",\"name\":\"观测\",\"seq\":" + i + "}\n"));
            const string last = "{\"event\":\"teardown_span\",\"name\":\"web_overlay\"}\n";
            body += last;
            File.WriteAllText(path, prefix + priorMarker + body, new UTF8Encoding(false));

            foreach (int cap in new[] { 6144, 3072, 1024 })
            {
                byte[] packed = DiagnosticPackager.ReadSessionJsonlWithPreservedHead(
                    path, cap, out bool truncated, out string error);
                Assert.Null(error);
                Assert.True(truncated);
                Assert.True(packed.Length <= cap);
                string result = new UTF8Encoding(false, true).GetString(packed);
                Assert.StartsWith(prefix, result);
                Assert.EndsWith(last, result);
                Assert.Single(result.Split('\n'), l => l.Contains("packager_tail_gap"));
                int nl = result.IndexOf('\n', prefix.Length);
                JObject gap = JObject.Parse(result.Substring(prefix.Length, nl - prefix.Length));
                Assert.Equal("packager_tail_gap", (string)gap["event"]);
                Assert.True((bool)gap["rolling"]);
                Assert.Equal(7, (int)gap["rollCount"]);
                string retained = result.Substring(nl + 1);
                Assert.EndsWith(retained, body);
                Assert.Equal(previous + Encoding.UTF8.GetByteCount(body)
                    - Encoding.UTF8.GetByteCount(retained), (long)gap["truncatedBytes"]);
                File.WriteAllBytes(path, packed);
            }
        }

        [Fact]
        public void Repack_HeaderAtScanBoundaryStillMergesFollowingRollingGap()
        {
            string path = Path.Combine(_root, "logs", "perf-sessions", "boundary.jsonl");
            const string start = "{\"event\":\"session_start\"}\n{\"event\":\"mark\",\"detail\":\"";
            const string end = "\"}\n{\"event\":\"session_header\"}\n";
            string prefix = start + new string('x', DiagnosticPackager.MaxPerfSessionHeaderBytes
                - start.Length - end.Length) + end;
            const string marker = "{\"event\":\"packager_tail_gap\",\"truncatedBytes\":12345}\n";
            string body = "{\"event\":\"perf_sample\",\"data\":\"" + new string('y', 65536) + "\"}\n";
            const string last = "{\"event\":\"freeze_probe\"}\n";
            File.WriteAllText(path, prefix + marker + body + last, new UTF8Encoding(false));
            byte[] packed = DiagnosticPackager.ReadSessionJsonlWithPreservedHead(
                path, 96 * 1024, out bool truncated, out string error);
            Assert.Null(error);
            Assert.True(truncated);
            string result = Encoding.UTF8.GetString(packed);
            Assert.StartsWith(prefix, result);
            Assert.EndsWith(last, result);
            var gap = JObject.Parse(result.Substring(prefix.Length, result.Length - prefix.Length - last.Length));
            Assert.Equal(12345L + body.Length, (long)gap["truncatedBytes"]);
        }

        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public void DelayedHeaderStraddlingScanChunks_IsRescuedOnceWithExactCumulativeGap(bool priorGap)
        {
            string path = Path.Combine(_root, "logs", "perf-sessions", "late-receipt.jsonl");
            const string start = "{\"event\":\"session_start\",\"writeSeq\":1}\n";
            const string marker = "{\"event\":\"packager_tail_gap\",\"truncatedBytes\":1234567}\n";
            const string header = "{\"event\":\"session_header\",\"writeSeq\":302,\"backendMode\":\"实机\"}\r\n";
            const string last = "{\"event\":\"freeze_probe\",\"phase\":\"queue_probe\"}\n";
            const string prefix = "{\"event\":\"mark\",\"pad\":\"";
            const string suffix = "\"}\n";
            // One oversized row is followed by the receipt 12 bytes before a chunk boundary.
            string preceding = prefix + new string('a', 3 * DiagnosticPackager.MaxPerfSessionHeaderBytes
                - prefix.Length - suffix.Length - 12) + suffix;
            string body = string.Concat(Enumerable.Range(0, 1100)
                .Select(i => "{\"event\":\"perf_sample\",\"seq\":" + i + ",\"pad\":\"" + new string('b', 4096) + "\"}\n"));
            File.WriteAllText(path, start + (priorGap ? marker : "") + preceding + header + body + last,
                new UTF8Encoding(false));
            foreach (long cap in new[] { DiagnosticPackager.MaxPerfSessionTailBytes, 128 * 1024L })
            {
                byte[] packed = DiagnosticPackager.ReadSessionJsonlWithPreservedHead(
                    path, cap, out bool truncated, out string error);
                Assert.Null(error);
                Assert.True(truncated);
                Assert.True(packed.LongLength <= cap);
                string text = new UTF8Encoding(false, true).GetString(packed);
                Assert.StartsWith(start + header, text);
                Assert.EndsWith(last, text);
                Assert.Single(text.Split('\n'), line => line.Contains("session_header"));
                Assert.Single(text.Split('\n'), line => line.Contains("packager_tail_gap"));
                int gapStart = start.Length + header.Length;
                int nl = text.IndexOf('\n', gapStart);
                JObject gap = JObject.Parse(text.Substring(gapStart, nl - gapStart));
                Assert.Equal((priorGap ? 1234567L : 0L) + preceding.Length + body.Length + last.Length
                    - (text.Length - nl - 1), (long)gap["truncatedBytes"]);
                File.WriteAllBytes(path, packed);
            }
        }

        [Fact]
        public void DelayedHeaderInsideRetainedTail_StaysInPlaceUntilNextCutWouldLoseIt()
        {
            string path = Path.Combine(_root, "logs", "perf-sessions", "tail-receipt.jsonl");
            const string start = "{\"event\":\"session_start\",\"writeSeq\":1}\n";
            const string header = "{\"event\":\"session_header\",\"writeSeq\":123}\n";
            const string sample = "{\"event\":\"perf_sample\",\"seq\":122}\n";
            const string last = "{\"event\":\"teardown_span\"}\n";
            string large = "{\"event\":\"mark\",\"pad\":\"" + new string('z', 96 * 1024) + "\"}\n";
            File.WriteAllText(path, start + large + sample + header + large + last, new UTF8Encoding(false));
            byte[] first = DiagnosticPackager.ReadSessionJsonlWithPreservedHead(
                path, 128 * 1024, out _, out _);
            string text = Encoding.UTF8.GetString(first);
            Assert.EndsWith(sample + header + large + last, text);
            Assert.Single(text.Split('\n'), line => line.Contains("session_header"));
            File.WriteAllBytes(path, first);
            byte[] second = DiagnosticPackager.ReadSessionJsonlWithPreservedHead(
                path, 32 * 1024, out _, out _);
            text = Encoding.UTF8.GetString(second);
            Assert.StartsWith(start + header, text);
            Assert.EndsWith(last, text);
            Assert.Equal(2L * large.Length + sample.Length, JObject.Parse(text.Split('\n')[2]).Value<long>("truncatedBytes"));
        }

        [Theory]
        [InlineData("0.1.75")]
        [InlineData("0.1.78")]
        public void Pack_PreservesProjectorAnchorAndSettingsAcrossInterveningRowsWithinTwoMiB(string version)
        {
            const string name = "projector-123.log";
            string path = Path.Combine(_root, "tmp", "swf2es-dev", "profile", name);
            const string timestamp = "2026-12-31T08:50:19.6999263Z ";
            string prefix = timestamp + "swf2es-" + version + " Git host route=wgc\n"
                + timestamp + "{\"type\":\"profile-anchor\",\"qpcOrigin\":9007199254740993}\n"
                + timestamp + "WebView2 154.0.4258.53\n"
                + timestamp + "player-ready\n"
                + timestamp + "{\"type\":\"probe\",\"loaded\":false}\n"
                + timestamp + "{\"type\":\"dev-settings\",\"playerVersion\":\"" + version
                + "\",\"imageDecoding\":\"first-use\",\"imagesAtUse\":true}\n";
            const string last = timestamp + "event=dev_projector_log_stats incomplete=false\n";
            string sample = timestamp + "{\"type\":\"probe\",\"pad\":\"" + new string('x', 4096) + "\"}\n";
            using (var writer = new StreamWriter(path, false, new UTF8Encoding(false)))
            {
                writer.Write(prefix);
                for (int i = 0; i < 540; i++) writer.Write(sample);
                writer.Write(last);
            }

            DiagnosticResult res = DiagnosticPackager.Pack(_root, null, null, null);
            Assert.True(res.Ok, res.Error);
            using ZipArchive zip = ZipFile.OpenRead(res.ZipPath);
            string result = ReadEntry(zip, "logs/swf2es-dev/" + name);
            Assert.True(Encoding.UTF8.GetByteCount(result) <= DiagnosticPackager.MaxProjectorLogTailBytes);
            Assert.StartsWith(prefix, result);
            Assert.EndsWith(last, result);
            Assert.Contains("packager_tail_gap", result);
        }

        [Fact]
        public void Pack_CapsLargeLauncherAndBootstrapLogs()
        {
            string launcherPath = Path.Combine(_root, "logs", "launcher.log");
            string bootstrapPath = Path.Combine(_root, "logs", "bootstrap.log");
            string row = new string('L', 1023) + "\n"; // 1 KiB
            using (var sw = new StreamWriter(launcherPath, false, new UTF8Encoding(false)))
            {
                for (int i = 0; i < 4200; i++) sw.Write(row); // ~4.2 MiB > 4 MiB cap
            }
            string brow = new string('B', 1023) + "\n";
            using (var sw = new StreamWriter(bootstrapPath, false, new UTF8Encoding(false)))
            {
                for (int i = 0; i < 2200; i++) sw.Write(brow); // ~2.2 MiB > 2 MiB cap
            }

            DiagnosticResult res = DiagnosticPackager.Pack(_root, null, null, null);
            Assert.True(res.Ok, res.Error);

            using ZipArchive zip = ZipFile.OpenRead(res.ZipPath);
            ZipArchiveEntry launcherEntry = zip.GetEntry("logs/launcher.log");
            ZipArchiveEntry bootstrapEntry = zip.GetEntry("logs/bootstrap.log");
            Assert.NotNull(launcherEntry);
            Assert.NotNull(bootstrapEntry);
            Assert.True(launcherEntry.Length <= DiagnosticPackager.MaxLauncherLogTailBytes);
            Assert.True(bootstrapEntry.Length <= DiagnosticPackager.MaxBootstrapLogTailBytes);
            Assert.True(launcherEntry.Length > DiagnosticPackager.MaxLauncherLogTailBytes - 2048);
            Assert.True(bootstrapEntry.Length > DiagnosticPackager.MaxBootstrapLogTailBytes - 2048);
        }

        [Fact]
        public void ReadSessionJsonlWithPreservedHead_BelowCapIncompleteFinalLineDoesNotDuplicateHeadersOrInsertFakeGap()
        {
            // B-P01 regression: below-cap live JSONL with unfinished final record must trim only the
            // partial tail and NEVER prepend duplicate session_start/session_header or packager_tail_gap.
            string sessionPath = Path.Combine(_root, "logs", "perf-sessions", "live-partial.jsonl");
            string content =
                "{\"event\":\"session_start\",\"v\":2,\"runId\":\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\"}\n" +
                "{\"event\":\"session_header\",\"v\":2,\"runtimeMode\":\"candidate\"}\n" +
                "{\"event\":\"perf_sample\",\"seq\":1}\n" +
                "{\"event\":\"perf_sample\",\"seq\":";
            File.WriteAllText(sessionPath, content, new UTF8Encoding(false));

            byte[] packed = DiagnosticPackager.ReadSessionJsonlWithPreservedHead(
                sessionPath, 64 * 1024, out bool truncated, out string error);

            Assert.Null(error);
            Assert.True(truncated);
            string[] lines = Encoding.UTF8.GetString(packed)
                .Split(new[] { '\n' }, StringSplitOptions.RemoveEmptyEntries);
            Assert.Equal(3, lines.Length);
            Assert.Equal("session_start", (string)JObject.Parse(lines[0])["event"]);
            Assert.Equal("session_header", (string)JObject.Parse(lines[1])["event"]);
            Assert.Equal("perf_sample", (string)JObject.Parse(lines[2])["event"]);
            Assert.DoesNotContain(lines, l => l.Contains("packager_tail_gap"));
        }

        [Fact]
        public void ReadSessionJsonlWithPreservedHead_ExactOmittedBytesExcludesTrailingPartialAndValidatesLine2()
        {
            // B-P02 + B-P08 regression: single-handle read computes exact omittedBytes = retainedTailStart - headerEnd
            // (excluding trailing partial-line bytes) and does not treat a non-session_header line 2 as a header.
            string sessionPath = Path.Combine(_root, "logs", "perf-sessions", "exact-gap.jsonl");
            var sb = new StringBuilder();
            string startLine = "{\"event\":\"session_start\",\"v\":2,\"runId\":\"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\"}\n";
            sb.Append(startLine);
            for (int i = 0; i < 40; i++)
                sb.Append("{\"event\":\"perf_sample\",\"seq\":").Append(i).Append(",\"pad\":\"").Append('p', 64).Append("\"}\n");
            // Unfinished partial trailing write at EOF (must not inflate omittedBytes)
            sb.Append("{\"event\":\"perf_sample\",\"seq\":999");
            string fullText = sb.ToString();
            byte[] fullBytes = new UTF8Encoding(false).GetBytes(fullText);
            File.WriteAllBytes(sessionPath, fullBytes);

            const long cap = 1024;
            byte[] packed = DiagnosticPackager.ReadSessionJsonlWithPreservedHead(
                sessionPath, cap, out bool truncated, out string error);

            Assert.Null(error);
            Assert.True(truncated);
            Assert.True(packed.LongLength <= cap);

            string[] lines = Encoding.UTF8.GetString(packed)
                .Split(new[] { '\n' }, StringSplitOptions.RemoveEmptyEntries);
            Assert.Equal("session_start", (string)JObject.Parse(lines[0])["event"]);
            // Line 2 in file was perf_sample (not session_header), so line 2 in output must be packager_tail_gap!
            JObject gap = JObject.Parse(lines[1]);
            Assert.Equal("packager_tail_gap", (string)gap["event"]);

            // Verify exact omittedBytes matches the byte offset of lines[2] in the original file minus headerEnd.
            int firstRetainedOffset = fullText.IndexOf(lines[2], StringComparison.Ordinal);
            Assert.True(firstRetainedOffset > startLine.Length);
            long expectedOmitted = new UTF8Encoding(false).GetByteCount(fullText.Substring(0, firstRetainedOffset))
                - new UTF8Encoding(false).GetByteCount(startLine);
            Assert.Equal(expectedOmitted, (long)gap["truncatedBytes"]);
            Assert.Equal(39, (int)JObject.Parse(lines[^1])["seq"]);
        }

        [Fact]
        public void ReadSessionJsonlWithPreservedHead_OverlappingTailInsideHeaderPreservesSessionStartWithoutDuplicates()
        {
            // B-P02 (#80) regression: when prefixOmitted is true and retainedTailStart lands between
            // session_start and session_header (headerEnd >= retainedTailStart), session_start must
            // be preserved, overlapping session_header trimmed once, and no gap marker emitted when contiguous.
            string sessionPath = Path.Combine(_root, "logs", "perf-sessions", "overlap-header.jsonl");
            string l1 = "{\"event\":\"session_start\",\"v\":2,\"runId\":\"cccccccccccccccccccccccccccccccc\"}\n"; // 78 B
            string l2 = "{\"event\":\"session_header\",\"v\":2,\"runtimeMode\":\"candidate\",\"route\":\"wgc\"}\n";   // 74 B
            string l3 = "{\"event\":\"perf_sample\",\"seq\":1,\"fps\":60}\n";                                       // 42 B
            string l4 = "{\"event\":\"perf_sample\",\"seq\":2,\"fps\":60}\n";                                       // 42 B
            string partial = "{\"event\":\"perf_sample\",\"seq\":3,\"pad\":\"" + new string('z', 40);               // 76 B (incomplete)
            File.WriteAllText(sessionPath, l1 + l2 + l3 + l4 + partial, new UTF8Encoding(false));

            // total = 312 B; cap = 260 B -> start = 52 (mid-l1) -> retainedTailStart = 78 < headerEnd (152).
            // After trimming partial (76 B), contiguous l1+l2+l3+l4 = 236 B <= 260 B -> no gap marker!
            byte[] packed = DiagnosticPackager.ReadSessionJsonlWithPreservedHead(
                sessionPath, 260, out bool truncated, out string error);

            Assert.Null(error);
            Assert.True(truncated);
            Assert.True(packed.LongLength <= 260);
            string[] lines = Encoding.UTF8.GetString(packed)
                .Split(new[] { '\n' }, StringSplitOptions.RemoveEmptyEntries);
            Assert.Equal(4, lines.Length);
            Assert.Equal("session_start", (string)JObject.Parse(lines[0])["event"]);
            Assert.Equal("session_header", (string)JObject.Parse(lines[1])["event"]);
            Assert.Equal(1, (int)JObject.Parse(lines[2])["seq"]);
            Assert.Equal(2, (int)JObject.Parse(lines[3])["seq"]);
            Assert.DoesNotContain(lines, l => l.Contains("packager_tail_gap"));
        }

        [Fact]
        public void RedactUserProfilePaths_HandlesJsonEscapedAndForwardSlashPaths()
        {
            // B-P10 regression
            string raw = "err1=C:\\Users\\Alice\\foo.cs err2=C:\\\\Users\\\\Bob\\\\bar.cs err3=C:/Users/Carol/baz.cs";
            string redacted = DiagnosticPackager.RedactUserProfilePaths(raw);
            Assert.DoesNotContain("Alice", redacted);
            Assert.DoesNotContain("Bob", redacted);
            Assert.DoesNotContain("Carol", redacted);
            Assert.Contains("<USERPROFILE>", redacted);
        }

        private static string ReadEntry(ZipArchive zip, string name)
        {
            using var reader = new StreamReader(zip.GetEntry(name).Open());
            return reader.ReadToEnd();
        }
    }
}
