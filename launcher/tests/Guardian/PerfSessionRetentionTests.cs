using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using CF7Launcher.Guardian;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Guardian
{
    public sealed class PerfSessionRetentionTests
    {
        private static string CreateRoot()
        {
            string root = Path.Combine(Path.GetTempPath(), "cf7-perf-retention-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(root);
            return root;
        }

        private static string[] ReadLinesShared(string path)
        {
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            using var reader = new StreamReader(stream, Encoding.UTF8);
            var lines = new List<string>();
            while (!reader.EndOfStream)
                lines.Add(reader.ReadLine());
            return lines.ToArray();
        }

        [Fact]
        public void ExactUtf8ByteAccountingAndTruncationEmitsOnceAndPreservesSessionEnd()
        {
            string root = CreateRoot();
            long prevCap = LogManager.MaxPerfSessionFileBytesForTests;
            try
            {
                const long testCap = 8192;
                LogManager.MaxPerfSessionFileBytesForTests = testCap;

                LogManager.InitFileLog(root);
                string sessionPath = LogManager.PerfSessionLogPath;

                // 含多字节中文字符，确保按真实 UTF-8 字节而非 UTF-16 char 长度计数
                string cjkNote = new string('中', 80);
                for (int i = 0; i < 40; i++)
                {
                    int idx = i;
                    LogManager.EnqueuePerfEvent("utf8_probe", tier: 1, () => new JObject
                    {
                        ["idx"] = idx,
                        ["note"] = cjkNote
                    });
                }

                LogManager.Shutdown();

                string[] lines = ReadLinesShared(sessionPath).Where(l => l.Length > 0).ToArray();
                List<JObject> events = lines.Select(JObject.Parse).ToList();

                int truncatedCount = events.Count(e => e.Value<string>("event") == "session_truncated");
                Assert.Equal(1, truncatedCount);

                JObject truncEv = events.Single(e => e.Value<string>("event") == "session_truncated");
                Assert.Equal("max_file_bytes", truncEv.Value<string>("reason"));
                Assert.Equal(testCap, truncEv.Value<long>("maxFileBytes"));

                JObject endEv = events.Last();
                Assert.Equal("session_end", endEv.Value<string>("event"));
                Assert.True(endEv.Value<bool>("truncated"));
                Assert.True(endEv.Value<long>("droppedAfterCap") > 0);

                // 精确字节核验：session_end.bytesWritten + 末行 UTF-8 字节（含 \n） == 磁盘真实文件字节数
                long diskBytes = new FileInfo(sessionPath).Length;
                long lastLineBytes = new UTF8Encoding(false).GetByteCount(lines[lines.Length - 1] + "\n");
                Assert.Equal(diskBytes, endEv.Value<long>("bytesWritten") + lastLineBytes);
                Assert.True(diskBytes <= testCap, "Truncated session exceeded cap: " + diskBytes + " > " + testCap);
            }
            finally
            {
                LogManager.MaxPerfSessionFileBytesForTests = prevCap;
                LogManager.Shutdown();
                try { Directory.Delete(root, true); } catch { }
            }
        }

        [Fact]
        public void SameUtcRestartCreatesDistinctFilesWithStableRunIdAndUniqueSessionIds()
        {
            string root = CreateRoot();
            DateTime fixedUtc = new DateTime(2026, 12, 31, 5, 0, 0, DateTimeKind.Utc);
            try
            {
                string[] paths = new string[3];
                string[] sessionIds = new string[3];
                for (int i = 0; i < 3; i++)
                {
                    LogManager.InitFileLog(root, () => fixedUtc, () => i * 100.0);
                    paths[i] = LogManager.PerfSessionLogPath;
                    LogManager.Shutdown();

                    JObject start = JObject.Parse(ReadLinesShared(paths[i])[0]);
                    Assert.Equal(ProfileSession.RunId, start.Value<string>("runId"));
                    sessionIds[i] = start.Value<string>("sessionId");
                }

                Assert.Equal(3, paths.Distinct(StringComparer.OrdinalIgnoreCase).Count());
                Assert.Equal(3, sessionIds.Distinct(StringComparer.Ordinal).Count());
                Assert.EndsWith("-" + ProfileSession.RunId + ".jsonl", paths[0], StringComparison.OrdinalIgnoreCase);
                Assert.Contains("-" + ProfileSession.RunId + "-", Path.GetFileName(paths[1]), StringComparison.OrdinalIgnoreCase);
                Assert.Contains("-" + ProfileSession.RunId + "-", Path.GetFileName(paths[2]), StringComparison.OrdinalIgnoreCase);
            }
            finally
            {
                LogManager.Shutdown();
                try { Directory.Delete(root, true); } catch { }
            }
        }

        [Fact]
        public void DirectoryRetentionPrunesOldestFilesRespectingFileCountAndActiveReserveBudget()
        {
            string root = CreateRoot();
            long prevFileCap = LogManager.MaxPerfSessionFileBytesForTests;
            long prevDirCap = LogManager.MaxPerfSessionDirBytesForTests;
            int prevMaxFiles = LogManager.MaxPerfSessionFilesForTests;
            try
            {
                // 总上限 5 文件 / 10,000 B，单文件上限 4,000 B => 历史预算 4 文件 / 6,000 B
                LogManager.MaxPerfSessionFilesForTests = 5;
                LogManager.MaxPerfSessionDirBytesForTests = 10_000;
                LogManager.MaxPerfSessionFileBytesForTests = 4_000;

                string sessionsDir = Path.Combine(root, "logs", "perf-sessions");
                Directory.CreateDirectory(sessionsDir);

                DateTime baseTime = new DateTime(2026, 12, 1, 0, 0, 0, DateTimeKind.Utc);
                byte[] payload = new byte[2000];
                Array.Fill(payload, (byte)'a');
                for (int i = 0; i < 7; i++)
                {
                    string file = Path.Combine(sessionsDir, $"old-{i:D2}.jsonl");
                    File.WriteAllBytes(file, payload);
                    File.SetLastWriteTimeUtc(file, baseTime.AddMinutes(i));
                }

                LogManager.InitFileLog(root);
                string activePath = LogManager.PerfSessionLogPath;
                LogManager.Shutdown();

                string[] remaining = Directory.GetFiles(sessionsDir, "*.jsonl")
                    .Select(Path.GetFileName)
                    .OrderBy(n => n, StringComparer.Ordinal)
                    .ToArray();

                // 7 个 2000B 历史文件按 6000B 预算应保留最新 3 个（old-04, old-05, old-06）+ 1 个新会话文件
                Assert.DoesNotContain("old-00.jsonl", remaining);
                Assert.DoesNotContain("old-01.jsonl", remaining);
                Assert.DoesNotContain("old-02.jsonl", remaining);
                Assert.DoesNotContain("old-03.jsonl", remaining);
                Assert.Contains("old-04.jsonl", remaining);
                Assert.Contains("old-05.jsonl", remaining);
                Assert.Contains("old-06.jsonl", remaining);
                Assert.Contains(Path.GetFileName(activePath), remaining);
                Assert.Equal(0L, LogManager.LastRetentionOvershootBytes);
            }
            finally
            {
                LogManager.MaxPerfSessionFileBytesForTests = prevFileCap;
                LogManager.MaxPerfSessionDirBytesForTests = prevDirCap;
                LogManager.MaxPerfSessionFilesForTests = prevMaxFiles;
                LogManager.Shutdown();
                try { Directory.Delete(root, true); } catch { }
            }
        }

        [Fact]
        public void DirectoryRetentionRecordsOvershootWhenOldestFileIsLocked()
        {
            string root = CreateRoot();
            long prevFileCap = LogManager.MaxPerfSessionFileBytesForTests;
            long prevDirCap = LogManager.MaxPerfSessionDirBytesForTests;
            int prevMaxFiles = LogManager.MaxPerfSessionFilesForTests;
            try
            {
                // 总上限 6,000 B，单文件上限 4,000 B => 历史预算 2,000 B
                LogManager.MaxPerfSessionFilesForTests = 10;
                LogManager.MaxPerfSessionDirBytesForTests = 6_000;
                LogManager.MaxPerfSessionFileBytesForTests = 4_000;

                string sessionsDir = Path.Combine(root, "logs", "perf-sessions");
                Directory.CreateDirectory(sessionsDir);
                string lockedPath = Path.Combine(sessionsDir, "locked-old.jsonl");
                File.WriteAllBytes(lockedPath, new byte[3000]);

                using (var holder = new FileStream(lockedPath, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
                {
                    LogManager.InitFileLog(root);
                    string activePath = LogManager.PerfSessionLogPath;
                    Assert.Equal(1000L, LogManager.LastRetentionOvershootBytes);
                    JObject start = JObject.Parse(ReadLinesShared(activePath)[0]);
                    Assert.Equal(1000L, start.Value<long>("quotaOvershootBytes"));
                    LogManager.Shutdown();
                }
            }
            finally
            {
                LogManager.MaxPerfSessionFileBytesForTests = prevFileCap;
                LogManager.MaxPerfSessionDirBytesForTests = prevDirCap;
                LogManager.MaxPerfSessionFilesForTests = prevMaxFiles;
                LogManager.Shutdown();
                try { Directory.Delete(root, true); } catch { }
            }
        }

        [Fact]
        public void PathGuard_RejectsOutsideRootMissingAndReparsePointsFailClosed()
        {
            string root = CreateRoot();
            string sibling = root + "-outside";
            Directory.CreateDirectory(sibling);
            string junction = Path.Combine(root, "link-dir");
            try
            {
                string safeFile = Path.Combine(root, "safe.jsonl");
                File.WriteAllText(safeFile, "{}");
                string outsideFile = Path.Combine(sibling, "outside.jsonl");
                File.WriteAllText(outsideFile, "{}");

                Assert.True(PathGuard.IsSafeNonReparseUnderRoot(safeFile, root));
                Assert.True(PathGuard.IsSafeNonReparseUnderRoot(root, root));
                Assert.False(PathGuard.IsSafeNonReparseUnderRoot(outsideFile, root));
                Assert.False(PathGuard.IsSafeNonReparseUnderRoot(Path.Combine(root, "..", Path.GetFileName(sibling), "outside.jsonl"), root));
                Assert.False(PathGuard.IsSafeNonReparseUnderRoot(Path.Combine(root, "missing.jsonl"), root));

                // 创建目录联接点（Windows 非管理员可用），验证 PathGuard 严格 fail-closed 拒绝
                var psi = new ProcessStartInfo("cmd.exe", $"/c mklink /J \"{junction}\" \"{sibling}\"")
                {
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true
                };
                using (Process p = Process.Start(psi))
                {
                    p.WaitForExit(5000);
                }

                if (Directory.Exists(junction))
                {
                    Assert.False(PathGuard.IsSafeNonReparseUnderRoot(junction, root));
                    Assert.False(PathGuard.IsSafeNonReparseUnderRoot(Path.Combine(junction, "outside.jsonl"), root));
                    Assert.False(PathGuard.IsSafeNonReparsePathAllowMissingLeaf(Path.Combine(junction, "nested", "new.jsonl"), root));
                }
            }
            finally
            {
                try { if (Directory.Exists(junction)) Directory.Delete(junction, false); } catch { }
                try { Directory.Delete(root, true); } catch { }
                try { Directory.Delete(sibling, true); } catch { }
            }
        }

        [Fact]
        public void RedirectedLogsJunction_BlocksRetentionDeletionAndSessionCreationAndRecoversAfterShutdown()
        {
            // A-002 + A-003: 若 projectRoot\logs 是指向外部目录的联接点，必须拒绝裁剪外部 .jsonl、拒绝创建会话与 perf-latest.jsonl，
            // 且 Shutdown() 后后续正常 projectRoot 仍可成功初始化并写入唯一 session_start
            string badRoot = CreateRoot();
            string victimRoot = CreateRoot();
            string goodRoot = CreateRoot();
            string victimSessions = Path.Combine(victimRoot, "perf-sessions");
            Directory.CreateDirectory(victimSessions);
            string victimFile = Path.Combine(victimSessions, "precious-external.jsonl");
            File.WriteAllText(victimFile, "{\"keep\":true}\n");
            string victimTrace = Path.Combine(victimRoot, "perf-latest.jsonl");
            File.WriteAllText(victimTrace, "{\"keep_trace\":true}\n");

            string logsJunction = Path.Combine(badRoot, "logs");
            long prevFileCap = LogManager.MaxPerfSessionFileBytesForTests;
            long prevDirCap = LogManager.MaxPerfSessionDirBytesForTests;
            int prevMaxFiles = LogManager.MaxPerfSessionFilesForTests;
            try
            {
                LogManager.MaxPerfSessionFilesForTests = 1;
                LogManager.MaxPerfSessionDirBytesForTests = 100;
                LogManager.MaxPerfSessionFileBytesForTests = 100;

                var psi = new ProcessStartInfo("cmd.exe", $"/c mklink /J \"{logsJunction}\" \"{victimRoot}\"")
                {
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true
                };
                using (Process p = Process.Start(psi))
                {
                    p.WaitForExit(5000);
                }

                if (!Directory.Exists(logsJunction))
                    return;

                LogManager.InitFileLog(badRoot);
                PerfTrace.Init(badRoot);

                // A-002: 外部目录内原有文件绝不能被删除或被新建/覆写
                Assert.True(File.Exists(victimFile), "Victim .jsonl behind logs junction was deleted!");
                Assert.Single(Directory.GetFiles(victimSessions, "*.jsonl"));
                Assert.Equal("{\"keep_trace\":true}\n", File.ReadAllText(victimTrace));

                // A-003: 失败初始化 -> Shutdown() -> 有效根目录再次初始化必须成功并恰好有 1 条 session_start
                LogManager.Shutdown();

                LogManager.MaxPerfSessionFilesForTests = prevMaxFiles;
                LogManager.MaxPerfSessionDirBytesForTests = prevDirCap;
                LogManager.MaxPerfSessionFileBytesForTests = prevFileCap;

                LogManager.InitFileLog(goodRoot);
                string goodPath = LogManager.PerfSessionLogPath;
                Assert.False(string.IsNullOrEmpty(goodPath));
                Assert.True(File.Exists(goodPath));
                Assert.StartsWith(goodRoot, goodPath, StringComparison.OrdinalIgnoreCase);

                LogManager.Shutdown();
                string[] lines = ReadLinesShared(goodPath).Where(l => l.Length > 0).ToArray();
                Assert.Equal(1, lines.Select(JObject.Parse).Count(e => e.Value<string>("event") == "session_start"));
            }
            finally
            {
                LogManager.MaxPerfSessionFileBytesForTests = prevFileCap;
                LogManager.MaxPerfSessionDirBytesForTests = prevDirCap;
                LogManager.MaxPerfSessionFilesForTests = prevMaxFiles;
                LogManager.Shutdown();
                try { if (Directory.Exists(logsJunction)) Directory.Delete(logsJunction, false); } catch { }
                try { Directory.Delete(badRoot, true); } catch { }
                try { Directory.Delete(victimRoot, true); } catch { }
                try { Directory.Delete(goodRoot, true); } catch { }
            }
        }

        [Fact]
        public void WritePerfSessionSample_DoesNotBleedStaleGenerationEventsIntoNewSession()
        {
            // A-004: 旧会话的采样调用在会话切换后继续执行，绝不得把旧 schedule/sample 写入新会话文件
            string root1 = CreateRoot();
            string root2 = CreateRoot();
            using var samplePausedInClock = new System.Threading.ManualResetEventSlim(false);
            using var resumeStaleSample = new System.Threading.ManualResetEventSlim(false);
            int pauseOnce = 0;
            try
            {
                DateTime utc1 = new DateTime(2026, 12, 31, 6, 0, 0, DateTimeKind.Utc);
                LogManager.InitFileLog(root1, () => utc1, () =>
                {
                    if (System.Threading.Interlocked.CompareExchange(ref pauseOnce, 2, 1) == 1)
                    {
                        samplePausedInClock.Set();
                        resumeStaleSample.Wait(TimeSpan.FromSeconds(5));
                    }
                    return 50.0;
                });
                LogManager.EnqueueRenderScheduleRequest(99, 7, new RenderSelection(2, 540, "LOW", 2), "stale_session_a");
                System.Threading.Interlocked.Exchange(ref pauseOnce, 1);

                var staleTask = System.Threading.Tasks.Task.Run(() =>
                    LogManager.WritePerfSessionSample(new PerfTelemetrySnapshot { ConnectionGeneration = 1, HostFrameOrdinal = 999 }));
                Assert.True(samplePausedInClock.Wait(TimeSpan.FromSeconds(3)));

                // 切换至会话 B
                LogManager.Shutdown();
                LogManager.InitFileLog(root2);
                string path2 = LogManager.PerfSessionLogPath;

                // 放行旧会话 A 线程，等待其完成
                resumeStaleSample.Set();
                staleTask.GetAwaiter().GetResult();
                LogManager.Shutdown();

                List<JObject> eventsB = ReadLinesShared(path2).Where(l => l.Length > 0).Select(JObject.Parse).ToList();
                Assert.Equal(new[] { "session_start", "session_end" }, eventsB.Select(e => e.Value<string>("event")).ToArray());
            }
            finally
            {
                resumeStaleSample.Set();
                LogManager.Shutdown();
                try { Directory.Delete(root1, true); } catch { }
                try { Directory.Delete(root2, true); } catch { }
            }
        }
    }
}
