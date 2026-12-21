using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using CF7Launcher.Guardian;
using Xunit;

namespace CF7Launcher.Tests.Guardian
{
    public class StartupDiagnosticsTests : IDisposable
    {
        private readonly string _root;

        public StartupDiagnosticsTests()
        {
            _root = Path.Combine(Path.GetTempPath(), "cf7-startup-diagnostics-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(_root);
        }

        public void Dispose()
        {
            Environment.SetEnvironmentVariable(StartupDiagnostics.BootstrapAttemptEnvironment, null);
            StartupDiagnostics.BeginBootstrapAttempt();
            StartupDiagnostics.Init(Path.GetTempPath());
            try { if (Directory.Exists(_root)) Directory.Delete(_root, true); }
            catch { }
        }

        [Fact]
        public void BootstrapAttempt_ConsumesNonceAndBindsActualProcessAcrossReinitialization()
        {
            const string token = "0123456789abcdef0123456789abcdef";
            Environment.SetEnvironmentVariable(StartupDiagnostics.BootstrapAttemptEnvironment, token);
            StartupDiagnostics.BeginBootstrapAttempt();
            Assert.Null(Environment.GetEnvironmentVariable(StartupDiagnostics.BootstrapAttemptEnvironment));
            StartupDiagnostics.Init(_root);
            StartupDiagnostics.Mark("core.main_enter", "projectRoot=" + _root);
            StartupDiagnostics.Init(_root); // Run repeats Init after the reverse verifier.
            StartupDiagnostics.Exit("steam_ownership_failed", "code=CF7-LAUNCH-STEAM-NOT-RUNNING");
            using (Process process = Process.GetCurrentProcess())
            {
                string identity = StartupDiagnostics.FormatBootstrapIdentity(token, process.Id, process.StartTime.ToFileTimeUtc());
                string text = File.ReadAllText(StartupDiagnostics.LogPath);
                Assert.Contains("core.handoff " + identity + " phase=managed-entered", text);
                Assert.Contains("core.handoff " + identity + " phase=startup-failed", text);
                Assert.Contains("steam_ownership_failed", text);
                Assert.DoesNotContain("phase=ready", text);
            }
        }

        [Theory]
        [InlineData(null)]
        [InlineData("")]
        [InlineData("0123456789abcdef0123456789abcde")]
        [InlineData("0123456789abcdef0123456789abcdef0")]
        [InlineData("0123456789abcdef0123456789abcdeG")]
        [InlineData("0123456789abcdef0123456789abcde\n")]
        public void MissingOrMalformedAttempt_DoesNotEmitHandoff(string token)
        {
            Environment.SetEnvironmentVariable(StartupDiagnostics.BootstrapAttemptEnvironment, token);
            StartupDiagnostics.BeginBootstrapAttempt();
            StartupDiagnostics.Init(_root);
            StartupDiagnostics.Mark("core.main_enter");
            StartupDiagnostics.Exit("test_exit");
            Assert.Null(Environment.GetEnvironmentVariable(StartupDiagnostics.BootstrapAttemptEnvironment));
            Assert.DoesNotContain("core.handoff", File.ReadAllText(StartupDiagnostics.LogPath));
        }

        [Fact]
        public void SingletonExit_AndRecoverableFailure_DoNotClaimTerminalStartupFailure()
        {
            Environment.SetEnvironmentVariable(StartupDiagnostics.BootstrapAttemptEnvironment,
                "fedcba9876543210fedcba9876543210");
            StartupDiagnostics.BeginBootstrapAttempt();
            StartupDiagnostics.Init(_root);
            StartupDiagnostics.Exit("singleton_already_running", null, startupFailed: false);
            StartupDiagnostics.Failure("recoverable", "retry remains available");
            string text = File.ReadAllText(StartupDiagnostics.LogPath);
            Assert.DoesNotContain("phase=report-written", text);
            Assert.DoesNotContain("phase=startup-failed", text);
        }

        [Fact]
        public void ExitAndFailure_WriteBoundedStartupExitJsonl()
        {
            StartupDiagnostics.Init(_root);

            for (int i = 0; i < 25; i++)
                StartupDiagnostics.Failure("launchflow_error:test_" + i, "detail=" + i);
            StartupDiagnostics.Exit("webview2_missing", "bad\nquote \"slash\\中文");

            string path = Path.Combine(_root, "logs", "startup-exit.jsonl");
            Assert.True(File.Exists(path));

            string[] lines = File.ReadAllLines(path, Encoding.UTF8);
            Assert.Equal(20, lines.Length);
            Assert.DoesNotContain(lines, line => line.Contains("test_0"));
            Assert.Contains(lines, line => line.Contains("\"kind\":\"failure\"") && line.Contains("\"terminal\":false"));
            Assert.Contains("\"kind\":\"exit\"", lines.Last());
            Assert.Contains("\"reason\":\"webview2_missing\"", lines.Last());
            Assert.Contains("\"terminal\":true", lines.Last());
            Assert.Contains("bad\\nquote \\\"slash\\\\中文", lines.Last());
        }

        [Fact]
        public void Mark_WritesBootstrapLogWhileAnotherWriterHandleIsOpen()
        {
            string logDir = Path.Combine(_root, "logs");
            Directory.CreateDirectory(logDir);
            string logPath = Path.Combine(logDir, "bootstrap.log");

            using (FileStream nativeLikeHandle = new FileStream(logPath, FileMode.OpenOrCreate, FileAccess.Write,
                FileShare.ReadWrite | FileShare.Delete))
            {
                nativeLikeHandle.Seek(0, SeekOrigin.End);
                byte[] prefix = Encoding.UTF8.GetBytes("[native] open\r\n");
                nativeLikeHandle.Write(prefix, 0, prefix.Length);

                StartupDiagnostics.Init(_root);
                StartupDiagnostics.Mark("share_mode_probe", "ok");
            }

            string text = File.ReadAllText(logPath, Encoding.UTF8);
            Assert.Contains("[native] open", text);
            Assert.Contains("[core-startup] [INFO] share_mode_probe ok", text);
        }
    }
}
