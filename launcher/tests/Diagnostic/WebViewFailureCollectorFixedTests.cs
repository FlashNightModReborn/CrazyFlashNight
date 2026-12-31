using System;
using System.IO;
using System.Linq;
using System.Text;
using CF7Launcher.Diagnostic;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Diagnostic
{
    public class WebViewFailureCollectorFixedTests : IDisposable
    {
        private readonly string _root;
        private readonly string _dest;

        public WebViewFailureCollectorFixedTests()
        {
            _root = Path.Combine(Path.GetTempPath(), "cf7-wvf-fixed-" + Guid.NewGuid().ToString("N"));
            _dest = Path.Combine(_root, "snapshot");
            Directory.CreateDirectory(Path.Combine(_root, "logs"));
            Directory.CreateDirectory(_dest);
        }

        public void Dispose()
        {
            try { if (Directory.Exists(_root)) Directory.Delete(_root, true); }
            catch { }
        }

        private void WriteJsonl(params string[] lines)
        {
            File.WriteAllText(Path.Combine(_root, "logs", "webview-failures.jsonl"),
                string.Join("\n", lines) + "\n", new UTF8Encoding(false));
        }

        private static string FailureLine(string folder, string session)
        {
            return new JObject
            {
                ["kind"] = "browser_process_exited",
                ["reason"] = "STATUS_BREAKPOINT",
                ["session"] = session,
                ["atUtc"] = DateTime.UtcNow.ToString("O"),
                ["failureReportFolderPath"] = folder
            }.ToString(Newtonsoft.Json.Formatting.None);
        }

        private JObject ReadManifest()
        {
            return JObject.Parse(File.ReadAllText(
                Path.Combine(_dest, "webview-failures-manifest.json")));
        }

        [Fact]
        public void CollectsFixedVersionedCrashpadAndSwf2EsCrashpadException()
        {
            string fixedVersion = FixedWebViewRuntime.ReadLock().Version;
            string fixedReports = Path.Combine(_root, "launcher", "webview2_overlay_userdata",
                "fixed-" + fixedVersion, "EBWebView", "Crashpad", "reports", "fixed-case");
            string otherFixedReports = Path.Combine(_root, "launcher", "webview2_userdata",
                "fixed-150.0.0.1", "EBWebView", "Crashpad", "reports");
            string swf2esReports = Path.Combine(_root, "tmp", "swf2es-dev", "profile", "webview",
                "EBWebView", "Crashpad", "reports");

            Directory.CreateDirectory(fixedReports);
            Directory.CreateDirectory(otherFixedReports);
            Directory.CreateDirectory(swf2esReports);
            File.WriteAllBytes(Path.Combine(fixedReports, "fixed.dmp"), Encoding.UTF8.GetBytes("fixed-dump"));
            File.WriteAllBytes(Path.Combine(otherFixedReports, "older.dmp"), Encoding.UTF8.GetBytes("older-dump"));
            File.WriteAllBytes(Path.Combine(swf2esReports, "devproj.dmp"), Encoding.UTF8.GetBytes("devproj-dump"));

            // Cookies/storage under tmp/swf2es-dev/profile/webview/Default must NEVER be admitted.
            string swf2esDefault = Path.Combine(_root, "tmp", "swf2es-dev", "profile", "webview", "EBWebView", "Default");
            Directory.CreateDirectory(swf2esDefault);
            File.WriteAllBytes(Path.Combine(swf2esDefault, "cookies.json"), Encoding.UTF8.GetBytes("{\"cookie\":1}"));

            WriteJsonl(
                FailureLine(fixedReports, "s-fixed"),
                FailureLine(swf2esDefault, "s-cookies-escape"));

            WebViewFailureReportCollector.Result result = WebViewFailureReportCollector.Collect(
                _root, new WebViewFailureReportCollector.DirectorySink(_dest));
            JObject manifest = ReadManifest();

            Assert.Equal(3, result.FilesIncluded);
            string[] sourcePaths = manifest["included"].OfType<JObject>()
                .Select(e => (string)e["sourcePath"]).ToArray();
            Assert.Contains(sourcePaths, p => p.EndsWith("fixed-" + fixedVersion + "/EBWebView/Crashpad/reports/fixed-case/fixed.dmp"));
            Assert.Contains(sourcePaths, p => p.EndsWith("fixed-150.0.0.1/EBWebView/Crashpad/reports/older.dmp"));
            Assert.Contains(sourcePaths, p => p == "tmp/swf2es-dev/profile/webview/EBWebView/Crashpad/reports/devproj.dmp");
            Assert.DoesNotContain(sourcePaths, p => p.Contains("Default"));
            Assert.Contains(manifest["omitted"].OfType<JObject>(),
                o => (string)o["reason"] == "outside_allowed_root");
        }

        [Fact]
        public void RedactsAbsoluteUserPathsAndProfileRootLeafInRejectedCandidateOmissions()
        {
            string rawSecret = @"C:\Users\SecretPlayerName\AppData\Local\PrivateVault\crashdir";
            string rawProfileRoot = @"C:\Users\DirectUserLeaf";
            WriteJsonl(
                FailureLine(rawSecret, "s-secret"),
                FailureLine(rawProfileRoot, "s-profile-root"));

            WebViewFailureReportCollector.Collect(
                _root, new WebViewFailureReportCollector.DirectorySink(_dest));
            string manifestText = File.ReadAllText(Path.Combine(_dest, "webview-failures-manifest.json"));

            Assert.DoesNotContain("SecretPlayerName", manifestText, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("PrivateVault", manifestText, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("DirectUserLeaf", manifestText, StringComparison.OrdinalIgnoreCase);
            JObject manifest = JObject.Parse(manifestText);
            string[] candidates = manifest["omitted"].OfType<JObject>()
                .Where(o => (string)o["reason"] == "outside_allowed_root")
                .Select(o => (string)o["candidate"])
                .ToArray();
            Assert.Contains("crashdir", candidates);
            Assert.Contains("<USERPROFILE>", candidates);
        }

        [Fact]
        public void IsSafeNonReparseUnderRootIsFailClosedOnMissingOutsideAndReparse()
        {
            string validFile = Path.Combine(_root, "logs", "ok.log");
            File.WriteAllText(validFile, "ok");
            Assert.True(WebViewFailureReportCollector.IsSafeNonReparseUnderRoot(validFile, _root));
            Assert.True(WebViewFailureReportCollector.IsSafeNonReparseUnderRoot(_root, _root));

            // Missing path -> fail closed (false)
            Assert.False(WebViewFailureReportCollector.IsSafeNonReparseUnderRoot(
                Path.Combine(_root, "logs", "does-not-exist.log"), _root));

            // Outside root -> false
            string outside = Path.Combine(Path.GetTempPath(), "cf7-outside-" + Guid.NewGuid().ToString("N") + ".log");
            try
            {
                File.WriteAllText(outside, "outside");
                Assert.False(WebViewFailureReportCollector.IsSafeNonReparseUnderRoot(outside, _root));
            }
            finally
            {
                try { File.Delete(outside); } catch { }
            }

            // Null / whitespace -> false
            Assert.False(WebViewFailureReportCollector.IsSafeNonReparseUnderRoot(null, _root));
            Assert.False(WebViewFailureReportCollector.IsSafeNonReparseUnderRoot(validFile, null));

            // Junction ancestor -> false
            string targetDir = Path.Combine(_root, "junction-target");
            Directory.CreateDirectory(targetDir);
            File.WriteAllText(Path.Combine(targetDir, "f.log"), "hi");
            string linkDir = Path.Combine(_root, "junction-link");
            var psi = new System.Diagnostics.ProcessStartInfo("cmd.exe",
                "/c mklink /J \"" + linkDir + "\" \"" + targetDir + "\"")
            { CreateNoWindow = true, UseShellExecute = false };
            using (var p = System.Diagnostics.Process.Start(psi)) { p.WaitForExit(); }
            if (Directory.Exists(linkDir))
            {
                Assert.False(WebViewFailureReportCollector.IsSafeNonReparseUnderRoot(
                    Path.Combine(linkDir, "f.log"), _root));
            }
        }

        [Fact]
        public void ReadSharedTailPreservesAlignedLineAndHandlesNewlineLessFileAndTrimsPartialJsonl()
        {
            // 1) Exact line-aligned boundary: byte at start-1 is '\n', so aligned line must NOT be discarded.
            string alignedPath = Path.Combine(_root, "logs", "aligned.log");
            string line1 = "AAAA\n"; // 5 bytes
            string line2 = "BBBB\n"; // 5 bytes
            string line3 = "CCCC\n"; // 5 bytes
            File.WriteAllText(alignedPath, line1 + line2 + line3, new UTF8Encoding(false));

            byte[] alignedTail = WebViewFailureReportCollector.ReadSharedTail(
                alignedPath, 10, out bool alignedTrunc, out string alignedErr);
            Assert.Null(alignedErr);
            Assert.True(alignedTrunc);
            Assert.Equal("BBBB\nCCCC\n", Encoding.UTF8.GetString(alignedTail));

            // 2) Newline-less huge file: strictly bounded, never hangs or scans past snapshotLength.
            string noNlPath = Path.Combine(_root, "logs", "nonl.log");
            File.WriteAllBytes(noNlPath, Enumerable.Repeat((byte)'X', 4096).ToArray());
            byte[] noNlTail = WebViewFailureReportCollector.ReadSharedTail(
                noNlPath, 128, out bool noNlTrunc, out string noNlErr);
            Assert.Null(noNlErr);
            Assert.True(noNlTrunc);
            Assert.Empty(noNlTail);

            // 3) JSONL with incomplete trailing partial write (no trailing '\n'): partial tail trimmed cleanly.
            string partialJsonl = Path.Combine(_root, "logs", "partial.jsonl");
            File.WriteAllText(partialJsonl, "{\"a\":1}\n{\"b\":2}\n{\"c\":", new UTF8Encoding(false));
            byte[] trimmed = WebViewFailureReportCollector.ReadSharedTail(
                partialJsonl, 1024, out bool jsonlTrunc, out string jsonlErr);
            Assert.Null(jsonlErr);
            Assert.True(jsonlTrunc);
            Assert.Equal("{\"a\":1}\n{\"b\":2}\n", Encoding.UTF8.GetString(trimmed));

            // 4) B-P09: JSONL with malformed UTF-8 bytes in trailing line (no '\n') must be rejected & trimmed.
            string badUtf8Jsonl = Path.Combine(_root, "logs", "bad-utf8.jsonl");
            byte[] goodPrefix = Encoding.UTF8.GetBytes("{\"ok\":1}\n");
            byte[] badLine = Encoding.UTF8.GetBytes("{\"s\":\"")
                .Concat(new byte[] { 0xFF, 0xFE })
                .Concat(Encoding.UTF8.GetBytes("\"}")).ToArray();
            File.WriteAllBytes(badUtf8Jsonl, goodPrefix.Concat(badLine).ToArray());
            byte[] badTrimmed = WebViewFailureReportCollector.ReadSharedTail(
                badUtf8Jsonl, 1024, out bool badTrunc, out string badErr);
            Assert.Null(badErr);
            Assert.True(badTrunc);
            Assert.Equal("{\"ok\":1}\n", Encoding.UTF8.GetString(badTrimmed));
        }
    }
}
