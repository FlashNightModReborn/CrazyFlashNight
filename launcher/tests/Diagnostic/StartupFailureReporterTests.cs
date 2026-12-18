using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using CF7Launcher.Diagnostic;
using CF7Launcher.Guardian;
using Xunit;

namespace CF7Launcher.Tests.Diagnostic
{
    public class StartupFailureReporterTests : IDisposable
    {
        private readonly string _root;
        private readonly string _previousAttempt;
        private readonly bool _previousSuppressInteractiveDialogs;

        public StartupFailureReporterTests()
        {
            _previousAttempt = Environment.GetEnvironmentVariable(StartupDiagnostics.BootstrapAttemptEnvironment);
            _previousSuppressInteractiveDialogs = StartupFailureReporter.SuppressInteractiveDialogs;
            _root = Path.Combine(Path.GetTempPath(), "cf7-startup-failure-reporter-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(Path.Combine(_root, "logs"));
            File.WriteAllText(Path.Combine(_root, "logs", "launcher.log"), "launcher");
            File.WriteAllText(Path.Combine(_root, "logs", "bootstrap.log"), "bootstrap");
        }

        public void Dispose()
        {
            StartupFailureReporter.SuppressInteractiveDialogs = _previousSuppressInteractiveDialogs;
            Environment.SetEnvironmentVariable(StartupDiagnostics.BootstrapAttemptEnvironment, null);
            StartupDiagnostics.BeginBootstrapAttempt();
            StartupDiagnostics.Init(Path.GetTempPath());
            Environment.SetEnvironmentVariable(StartupDiagnostics.BootstrapAttemptEnvironment, _previousAttempt);
            try { if (Directory.Exists(_root)) Directory.Delete(_root, true); }
            catch { }
        }

        private string BeginAttempt(string token)
        {
            Environment.SetEnvironmentVariable(StartupDiagnostics.BootstrapAttemptEnvironment, token);
            StartupDiagnostics.BeginBootstrapAttempt();
            StartupDiagnostics.Init(_root);
            StartupFailureReporter.SuppressInteractiveDialogs = true;
            using (Process process = Process.GetCurrentProcess())
                return StartupDiagnostics.FormatBootstrapIdentity(token, process.Id, process.StartTime.ToFileTimeUtc());
        }

        [Fact]
        public void TerminalReporter_WritesExactFirstLine_AndKeepsProtocolOutOfPlayerText()
        {
            string identity = BeginAttempt("0123456789abcdef0123456789abcdef");
            StartupFailureReport report = StartupFailureReporter.ReportTerminalFailure(
                null, _root, "steam_ownership_failed", "CF7-LAUNCH-STEAM-NOT-RUNNING",
                "Steam not running", new string('x', 9000), "Start Steam", null, null, null);

            string summary = File.ReadAllText(report.SummaryPath, Encoding.UTF8);
            Assert.StartsWith("core.terminal_report " + identity + "\r\n", summary);
            Assert.Contains("CF7-LAUNCH-STEAM-NOT-RUNNING", summary);
            Assert.DoesNotContain("core.terminal_report", report.BuildClipboardText());
            Assert.DoesNotContain("core.terminal_report", report.BuildDialogBody());
            Assert.Null(Environment.GetEnvironmentVariable(StartupDiagnostics.BootstrapAttemptEnvironment));
        }

        [Fact]
        public void RecoverableReporter_AndDirectCreateReport_DoNotClaimTerminalFailure()
        {
            BeginAttempt("0123456789abcdef0123456789abcdef");
            StartupFailureReport recoverable = StartupFailureReporter.ReportRecoverableFailure(
                null, _root, "launchflow_error:socket_connect_timeout", "CF7-LAUNCH-SOCKET-TIMEOUT",
                "Retry available", "recoverable", "Retry", null, null, null);
            Assert.DoesNotContain("core.terminal_report", File.ReadAllText(recoverable.SummaryPath));
            Assert.DoesNotContain("phase=startup-failed", File.ReadAllText(StartupDiagnostics.LogPath));

            StartupFailureReport direct = StartupFailureReporter.CreateReport(
                _root, "launchflow_error:test", "TEST", "Test", "direct", "Retry",
                null, null, null, false);
            Assert.DoesNotContain("core.terminal_report", File.ReadAllText(direct.SummaryPath));
        }

        [Fact]
        public void LockedBootstrapLog_TerminalSummaryStillCarriesCurrentIdentityAndFirstCause()
        {
            string identity = BeginAttempt("0123456789abcdef0123456789abcdef");
            string logPath = Path.Combine(_root, "logs", "bootstrap.log");
            byte[] before = File.ReadAllBytes(logPath);
            StartupFailureReport report;
            using (FileStream locked = new FileStream(logPath, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
            {
                report = StartupFailureReporter.ReportTerminalFailure(
                    null, _root, "steam_ownership_failed", "CF7-LAUNCH-STEAM-NOT-RUNNING",
                    "Steam not running", "reason=steam_not_running", "Start Steam", null, null, null);
                string summary = File.ReadAllText(report.SummaryPath, Encoding.UTF8);
                Assert.StartsWith("core.terminal_report " + identity + "\r\n", summary);
                Assert.Contains("CF7-LAUNCH-STEAM-NOT-RUNNING", summary);
            }
            Assert.Equal(before, File.ReadAllBytes(logPath));
        }

        [Fact]
        public void AnotherRoot_AndPreviousNonce_CannotBeClaimedAsCurrentTerminalSummary()
        {
            string oldIdentity = BeginAttempt("0123456789abcdef0123456789abcdef");
            StartupFailureReport old = StartupFailureReporter.CreateReport(
                _root, "old", "OLD", "Old", "previous attempt", "Retry",
                null, null, null, false, terminal: true);
            string oldLine = File.ReadLines(old.SummaryPath).First();

            string currentIdentity = BeginAttempt("fedcba9876543210fedcba9876543210");
            Assert.NotEqual(oldIdentity, currentIdentity);
            Assert.Equal("core.terminal_report " + oldIdentity, oldLine);
            Assert.NotEqual("core.terminal_report " + currentIdentity, oldLine);
            Assert.Equal(currentIdentity, StartupDiagnostics.GetBootstrapIdentityForRoot(Path.Combine(_root, ".")));
            Assert.Null(StartupDiagnostics.GetBootstrapIdentityForRoot(Path.Combine(_root, "another-root")));
            Assert.Null(StartupDiagnostics.GetBootstrapIdentityForRoot(null));

            StartupFailureReport other = StartupFailureReporter.CreateReport(
                Path.Combine(_root, "another-root"), "foreign", "FOREIGN", "Foreign", "another root", "Retry",
                null, null, null, false, terminal: true);
            Assert.DoesNotContain("core.terminal_report", File.ReadAllText(other.SummaryPath));
        }

        [Fact]
        public void CreateReport_WritesSummaryAndDiagnosticPackage()
        {
            StartupFailureReport report = StartupFailureReporter.CreateReport(
                _root,
                "webview2_missing",
                "CF7-LAUNCH-WEBVIEW2-MISSING",
                "WebView2 Runtime 不可用",
                "forced test",
                "install WebView2",
                null,
                null,
                null,
                true);

            Assert.Equal("CF7-LAUNCH-WEBVIEW2-MISSING", report.Code);
            Assert.True(report.PackageOk, report.PackageError);
            Assert.True(File.Exists(report.ZipPath));
            Assert.True(File.Exists(report.SummaryPath));

            string summary = File.ReadAllText(report.SummaryPath);
            Assert.Contains("CF7-LAUNCH-WEBVIEW2-MISSING", summary);
            Assert.Contains("forced test", summary);
            Assert.Contains("install WebView2", summary);
        }

        [Fact]
        public void LaunchFlowReasonMapping_UsesSpecificCodes()
        {
            Assert.Equal("CF7-LAUNCH-FLASH-START",
                StartupFailureReporter.CodeForLaunchFlowReason("flash_start_failed"));
            Assert.Equal("CF7-LAUNCH-FLOW-ERROR",
                StartupFailureReporter.CodeForLaunchFlowReason("unexpected"));
            Assert.Contains("重试", StartupFailureReporter.RecommendationForLaunchFlowReason("unexpected"));
        }
    }
}
