using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using CF7Launcher.Guardian;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Guardian
{
    public sealed class PerfTraceAsyncTests
    {
        private static string CreateRoot()
        {
            string root = Path.Combine(Path.GetTempPath(), "cf7-perf-trace-async-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(root);
            return root;
        }

        private static List<JObject> ReadJsonLines(string path)
        {
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            using var reader = new StreamReader(stream);
            var items = new List<JObject>();
            while (!reader.EndOfStream)
            {
                string line = reader.ReadLine();
                if (!string.IsNullOrWhiteSpace(line))
                    items.Add(JObject.Parse(line));
            }
            return items;
        }

        [Fact]
        public void PerfTrace_AtomicCountersAndAsyncMirrorAndV2SessionCorrelation()
        {
            string root = CreateRoot();
            string prevDeep = Environment.GetEnvironmentVariable("CF7_PROFILE_DEEP");
            string prevPanel = Environment.GetEnvironmentVariable("CF7_PANEL_TIMING");
            try
            {
                Environment.SetEnvironmentVariable("CF7_PANEL_TIMING", null);
                Environment.SetEnvironmentVariable("CF7_PROFILE_DEEP", "1");
                PerfTrace.RefreshEnvFlagsForTests();
                Assert.True(PerfTrace.PanelTimingEnabled);

                LogManager.InitFileLog(root);
                PerfTrace.Init(root);
                string sessionPath = LogManager.PerfSessionLogPath;
                string tracePath = PerfTrace.TracePath;

                // M01: 8 线程并发自增预注册热计数与自定义计数
                Parallel.For(0, 8, _ =>
                {
                    for (int i = 0; i < 1000; i++)
                    {
                        PerfTrace.Counter("socket.fastlane.F");
                        PerfTrace.Counter("test.custom_atomic");
                    }
                });

                // H11: 路径脱敏 + 脱敏后截断 <= 512 字符
                string secretPath = Path.Combine(root, "tmp", "secret-file.txt");
                string longDetail = "path=" + secretPath + " pad=" + new string('x', 700);
                PerfTrace.Mark("test.mark_redacted", longDetail);

                using (PerfTrace.Scope("test.tier1_scope"))
                {
                    Thread.SpinWait(100);
                }

                using (PerfTrace.PanelScope("test.tier3_panel_scope", "panel=inventory"))
                {
                    Thread.SpinWait(100);
                }

                PerfTrace.FlushCounters("checkpoint");
                ProfileSession.ShutdownDiagnostics(1000);
                LogManager.Shutdown();

                List<JObject> legacyEvents = ReadJsonLines(tracePath);
                JObject legacyStart = legacyEvents.First(e => e.Value<string>("kind") == "session" && e.Value<string>("name") == "start");
                JObject legacyEnd = legacyEvents.Last(e => e.Value<string>("kind") == "session" && e.Value<string>("name") == "end");
                Assert.Equal(ProfileSession.RunId, legacyStart.Value<string>("runId"));
                Assert.Equal(ProfileSession.RunId, legacyEnd.Value<string>("runId"));
                Assert.Contains(legacyEvents, e => e.Value<string>("kind") == "mark" && e.Value<string>("name") == "test.mark_redacted");
                Assert.Contains(legacyEvents, e => e.Value<string>("kind") == "duration" && e.Value<string>("name") == "test.tier1_scope");
                Assert.Contains(legacyEvents, e => e.Value<string>("kind") == "duration" && e.Value<string>("name") == "test.tier3_panel_scope");

                List<JObject> v2Events = ReadJsonLines(sessionPath);
                JObject v2Start = v2Events[0];
                Assert.Equal("session_start", v2Start.Value<string>("event"));
                Assert.Equal("cf7.perf-profile.v2", v2Start.Value<string>("schema"));
                Assert.Equal(ProfileSession.RunId, v2Start.Value<string>("runId"));
                Assert.False(string.IsNullOrEmpty(v2Start.Value<string>("sessionId")));

                // writeSeq 严格单调递增且共享同一 runId
                long prevSeq = 0;
                foreach (JObject ev in v2Events)
                {
                    Assert.Equal(2, ev.Value<int>("v"));
                    Assert.Equal(ProfileSession.RunId, ev.Value<string>("runId"));
                    long seq = ev.Value<long>("writeSeq");
                    Assert.True(seq > prevSeq, "writeSeq must be strictly monotonic");
                    prevSeq = seq;
                }

                JObject markEv = v2Events.Single(e => e.Value<string>("event") == "mark" && e.Value<string>("name") == "test.mark_redacted");
                string redactedDetail = markEv.Value<string>("detail");
                Assert.Contains("<PROJECT>", redactedDetail);
                Assert.DoesNotContain(root, redactedDetail, StringComparison.OrdinalIgnoreCase);
                Assert.True(redactedDetail.Length <= 512);

                JObject tier1Span = v2Events.Single(e => e.Value<string>("event") == "span" && e.Value<string>("name") == "test.tier1_scope");
                Assert.Equal(1, tier1Span.Value<int>("tier"));
                JObject tier3Span = v2Events.Single(e => e.Value<string>("event") == "span" && e.Value<string>("name") == "test.tier3_panel_scope");
                Assert.Equal(3, tier3Span.Value<int>("tier"));

                JObject flushEv = v2Events.First(e => e.Value<string>("event") == "counter_flush" && e.Value<string>("reason") == "checkpoint");
                Assert.Equal(8000L, flushEv["counters"].Value<long>("socket.fastlane.F"));
                Assert.Equal(8000L, flushEv["counters"].Value<long>("test.custom_atomic"));
                Assert.NotNull(flushEv["drops"]);
            }
            finally
            {
                Environment.SetEnvironmentVariable("CF7_PROFILE_DEEP", prevDeep);
                Environment.SetEnvironmentVariable("CF7_PANEL_TIMING", prevPanel);
                PerfTrace.RefreshEnvFlagsForTests();
                ProfileSession.ShutdownDiagnostics(1000);
                LogManager.Shutdown();
                try { Directory.Delete(root, true); } catch { }
            }
        }

        [Fact]
        public void EnqueuePerfEvent_BoundedWaitChannelDropsAccuratelyAndPriorityPreempts()
        {
            string root = CreateRoot();
            using var writerEntered = new ManualResetEventSlim(false);
            using var releaseWriter = new ManualResetEventSlim(false);
            int blockedOnce = 0;
            try
            {
                LogManager.InitFileLog(root);
                string sessionPath = LogManager.PerfSessionLogPath;

                LogManager.PerfSessionWriteFailureForTests = () =>
                {
                    if (Interlocked.Exchange(ref blockedOnce, 1) == 0)
                    {
                        writerEntered.Set();
                        releaseWriter.Wait(TimeSpan.FromSeconds(5));
                    }
                };

                // 先发 1 条事件把后台线程卡在写入点，以确定性打满 normal(1024) 与 priority(64) 通道
                LogManager.EnqueuePerfEvent("blocker", tier: 1, () => new JObject { ["i"] = 0 }, highPriority: false);
                Assert.True(writerEntered.Wait(TimeSpan.FromSeconds(3)));

                for (int i = 1; i <= 1200; i++)
                {
                    int idx = i;
                    LogManager.EnqueuePerfEvent("normal_burst", tier: 1, () => new JObject { ["i"] = idx }, highPriority: false);
                }
                for (int i = 1; i <= 80; i++)
                {
                    int idx = i;
                    LogManager.EnqueuePerfEvent("priority_burst", tier: 2, () => new JObject { ["i"] = idx }, highPriority: true);
                }

                PerfDropCountsSnapshot dropsDuringBurst = LogManager.GetPerfDropCounts();
                Assert.True(dropsDuringBurst.NormalOverflow > 0, "Expected normal channel overflow drops");
                Assert.True(dropsDuringBurst.PriorityOverflow > 0, "Expected priority channel overflow drops");

                releaseWriter.Set();
                LogManager.Shutdown();

                List<JObject> events = ReadJsonLines(sessionPath);
                JObject end = events.Last();
                Assert.Equal("session_end", end.Value<string>("event"));
                Assert.True(end["drops"].Value<long>("normalOverflow") > 0);
                Assert.True(end["drops"].Value<long>("priorityOverflow") > 0);

                // priority 事件应抢占尚未排空的 normal 事件（最早 priority writeSeq 应小于最晚 normal writeSeq）
                long firstPrioritySeq = events.First(e => e.Value<string>("event") == "priority_burst").Value<long>("writeSeq");
                long lastNormalSeq = events.Last(e => e.Value<string>("event") == "normal_burst").Value<long>("writeSeq");
                Assert.True(firstPrioritySeq < lastNormalSeq, "Priority channel events should preempt queued normal events");
            }
            finally
            {
                releaseWriter.Set();
                LogManager.Shutdown();
                try { Directory.Delete(root, true); } catch { }
            }
        }

        [Fact]
        public void EnqueuePerfEvent_PayloadSerializationFailureIsIsolatedAndCounted()
        {
            string root = CreateRoot();
            try
            {
                LogManager.InitFileLog(root);
                string sessionPath = LogManager.PerfSessionLogPath;

                LogManager.EnqueuePerfEvent("bad_payload", tier: 1, () => throw new InvalidOperationException("boom"));
                LogManager.EnqueuePerfEvent("good_payload", tier: 1, () => new JObject { ["ok"] = true });

                LogManager.Shutdown();

                List<JObject> events = ReadJsonLines(sessionPath);
                Assert.Contains(events, e => e.Value<string>("event") == "good_payload" && e.Value<bool>("ok"));
                JObject end = events.Last();
                Assert.Equal("session_end", end.Value<string>("event"));
                Assert.Equal(1L, end["drops"].Value<long>("serializeFailed"));
            }
            finally
            {
                LogManager.Shutdown();
                try { Directory.Delete(root, true); } catch { }
            }
        }

        [Fact]
        public void ShutdownDiagnostics_IsBoundedOnHungWriterAndIdempotent()
        {
            string root = CreateRoot();
            var logs = new List<string>();
            using var writerEntered = new ManualResetEventSlim(false);
            using var releaseWriter = new ManualResetEventSlim(false);
            LogManager.SetSink(msg => { lock (logs) logs.Add(msg); });
            try
            {
                LogManager.InitFileLog(root);
                LogManager.PerfSessionWriteFailureForTests = () =>
                {
                    writerEntered.Set();
                    releaseWriter.Wait(TimeSpan.FromSeconds(5));
                };

                LogManager.EnqueuePerfEvent("hang_probe", tier: 1, () => new JObject { ["hang"] = true });
                Assert.True(writerEntered.Wait(TimeSpan.FromSeconds(3)));

                var sw = Stopwatch.StartNew();
                ProfileSession.ShutdownDiagnostics(budgetMs: 150);
                sw.Stop();

                Assert.True(sw.ElapsedMilliseconds < 1000, "Bounded shutdown took too long: " + sw.ElapsedMilliseconds + "ms");

                // 第二次调用必须是无阻塞幂等空操作
                var sw2 = Stopwatch.StartNew();
                ProfileSession.ShutdownDiagnostics(budgetMs: 150);
                sw2.Stop();
                Assert.True(sw2.ElapsedMilliseconds < 200);

                lock (logs)
                {
                    Assert.Equal(1, logs.Count(line => line.Contains("event=perf_shutdown_timeout")));
                }
            }
            finally
            {
                releaseWriter.Set();
                Thread.Sleep(50);
                LogManager.Shutdown();
                LogManager.ResetSink();
                try { Directory.Delete(root, true); } catch { }
            }
        }

        [Fact]
        public void WriteFailure_DoesNotHoldPerfFileLockDuringLogNotification()
        {
            string root = CreateRoot();
            int reportCount = 0;
            bool lockWasHeldDuringCallback = true;
            Action<string> tap = null;
            tap = line =>
            {
                if (!line.Contains("event=perf_session_disabled")) return;
                Interlocked.Increment(ref reportCount);
                // H01: 回调触发时当前线程绝不得仍持有 _perfFileLock
                lockWasHeldDuringCallback = LogManager.IsPerfFileLockHeldByCurrentThreadForTests();
            };
            LogManager.OnLogLine += tap;
            LogManager.SetSink(_ => { });
            try
            {
                LogManager.InitFileLog(root);
                LogManager.PerfSessionWriteFailureForTests = () => throw new IOException("disk_full_fixture");
                LogManager.WritePerfSessionSample(new PerfTelemetrySnapshot { ConnectionGeneration = 1 });

                Assert.Equal(1, Volatile.Read(ref reportCount));
                Assert.False(lockWasHeldDuringCallback, "Log notification fired while _perfFileLock was still held");
            }
            finally
            {
                LogManager.OnLogLine -= tap;
                LogManager.Shutdown();
                LogManager.ResetSink();
                try { Directory.Delete(root, true); } catch { }
            }
        }

        [Fact]
        public void ProfileSession_InjectChildEnvironmentAndRedactPathContract()
        {
            var psi = new ProcessStartInfo("cmd.exe");
            ProfileSession.InjectChildEnvironment(psi);

            Assert.Equal(ProfileSession.RunId, psi.Environment["CF7_PROFILE_RUN_ID"]);
            Assert.Equal(32, ProfileSession.RunId.Length);
            Assert.Equal(Environment.ProcessId.ToString(), psi.Environment["CF7_PROFILE_PARENT_PID"]);
            Assert.Equal(ProfileSession.QpcOrigin.ToString(), psi.Environment["CF7_PROFILE_QPC_ORIGIN"]);
            Assert.Equal(ProfileSession.QpcFreq.ToString(), psi.Environment["CF7_PROFILE_QPC_FREQ"]);
            Assert.False(string.IsNullOrEmpty(psi.Environment["CF7_PROFILE_UTC_ORIGIN"]));

            string fakeProj = @"C:\CF7Game\resources";
            Assert.Equal("<PROJECT>/tmp/swf2es-dev/profile",
                ProfileSession.RedactPath(@"C:\CF7Game\resources\tmp\swf2es-dev\profile", fakeProj));
            // 目录前缀边界：resources2 不得误匹配 resources
            Assert.Equal("<ABS>/profile",
                ProfileSession.RedactPath(@"C:\CF7Game\resources2\profile", fakeProj));

            string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            if (!string.IsNullOrEmpty(localAppData))
            {
                Assert.Equal("<LOCALAPPDATA>/CF7/cache.bin",
                    ProfileSession.RedactPath(Path.Combine(localAppData, "CF7", "cache.bin"), fakeProj));
            }

            string userProfile = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            if (!string.IsNullOrEmpty(userProfile))
            {
                Assert.Equal("<USERPROFILE>/Documents/notes.txt",
                    ProfileSession.RedactPath(Path.Combine(userProfile, "Documents", "notes.txt"), fakeProj));
            }

            Assert.Equal("<ABS>/secret.exe",
                ProfileSession.RedactPath(@"Z:\PrivateVolume\Folder\secret.exe", fakeProj));

            Assert.True(ProfileSession.IsTriggerValueEnabled(null));
            Assert.True(ProfileSession.IsTriggerValueEnabled(""));
            Assert.True(ProfileSession.IsTriggerValueEnabled("1"));
            Assert.False(ProfileSession.IsTriggerValueEnabled("0"));
            Assert.False(ProfileSession.IsTriggerValueEnabled("false"));
            Assert.False(ProfileSession.IsTriggerValueEnabled("OFF"));
            Assert.False(ProfileSession.IsTriggerValueEnabled(" no "));

            // A-014: 混用 /、\ 与 JSON 转义 \\ 的 detail 路径必须脱敏且完整保留命中点之前的前缀文本
            Assert.Equal(
                @"prefix before <PROJECT>\logs\a.json suffix",
                ProfileSession.RedactDetail("prefix before " + fakeProj + @"\logs\a.json suffix", fakeProj, 512));
            string mixedDetail = @"a=" + fakeProj.Replace('\\', '/') + @"/sub b=" + fakeProj.Replace(@"\", @"\\") + @"\\x.json c=C:\CF7Game\resources2\keep";
            string redactedMixed = ProfileSession.RedactDetail(mixedDetail, fakeProj, 512);
            Assert.Equal(@"a=<PROJECT>/sub b=<PROJECT>\\x.json c=C:\CF7Game\resources2\keep", redactedMixed);
        }

        [Fact]
        public void HungWriterAbandonment_AllowsImmediateNonBlockingRestartOnNewSessionLock()
        {
            // A-005 + A-006: 旧会话写线程仍在阻塞且未释放时，超时放弃后新会话必须能在独立锁上立即启动并干净收尾
            string root1 = CreateRoot();
            string root2 = CreateRoot();
            using var writerEntered = new ManualResetEventSlim(false);
            using var releaseOldWriter = new ManualResetEventSlim(false);
            try
            {
                LogManager.InitFileLog(root1);
                LogManager.PerfSessionWriteFailureForTests = () =>
                {
                    writerEntered.Set();
                    releaseOldWriter.Wait(TimeSpan.FromSeconds(10));
                };

                LogManager.EnqueuePerfEvent("old_hang", tier: 1, () => new JObject { ["v"] = 1 });
                Assert.True(writerEntered.Wait(TimeSpan.FromSeconds(3)));

                ProfileSession.ShutdownDiagnostics(budgetMs: 120);

                // 刻意不释放 releaseOldWriter：立即启动第二个会话与 PerfTrace
                var sw = Stopwatch.StartNew();
                LogManager.InitFileLog(root2);
                PerfTrace.Init(root2);
                string path2 = LogManager.PerfSessionLogPath;
                string trace2 = PerfTrace.TracePath;
                LogManager.EnqueuePerfEvent("new_session_event", tier: 1, () => new JObject { ["ok"] = true });
                PerfTrace.Mark("new_session_mark", "ok");
                ProfileSession.ShutdownDiagnostics(budgetMs: 1000);
                LogManager.Shutdown();
                sw.Stop();

                Assert.True(sw.ElapsedMilliseconds < 2000, "New session restart blocked on abandoned writer: " + sw.ElapsedMilliseconds + "ms");
                List<JObject> events2 = ReadJsonLines(path2);
                Assert.Equal("session_start", events2[0].Value<string>("event"));
                Assert.Contains(events2, e => e.Value<string>("event") == "new_session_event" && e.Value<bool>("ok"));
                Assert.Equal("session_end", events2.Last().Value<string>("event"));

                List<JObject> traceEvents2 = ReadJsonLines(trace2);
                Assert.Contains(traceEvents2, e => e.Value<string>("kind") == "mark" && e.Value<string>("name") == "new_session_mark");
                Assert.Contains(traceEvents2, e => e.Value<string>("kind") == "session" && e.Value<string>("name") == "end");
            }
            finally
            {
                releaseOldWriter.Set();
                Thread.Sleep(80);
                LogManager.Shutdown();
                try { Directory.Delete(root1, true); } catch { }
                try { Directory.Delete(root2, true); } catch { }
            }
        }

        [Fact]
        public void SaturatedChannel_StillDeliversTerminalPerfTraceCountersAndSessionEnd()
        {
            // A-011 + A-012: 即使有界 normal 通道已完全打满，干净收尾仍必须通过终态专用槽位送达末次计数与 legacy session/end
            string root = CreateRoot();
            using var writerEntered = new ManualResetEventSlim(false);
            using var releaseWriter = new ManualResetEventSlim(false);
            int blockedOnce = 0;
            try
            {
                LogManager.InitFileLog(root);
                PerfTrace.Init(root);
                string sessionPath = LogManager.PerfSessionLogPath;
                string tracePath = PerfTrace.TracePath;

                LogManager.PerfSessionWriteFailureForTests = () =>
                {
                    if (Interlocked.Exchange(ref blockedOnce, 1) == 0)
                    {
                        writerEntered.Set();
                        releaseWriter.Wait(TimeSpan.FromSeconds(5));
                    }
                };

                LogManager.EnqueuePerfEvent("blocker", tier: 1, () => new JObject { ["i"] = 0 });
                Assert.True(writerEntered.Wait(TimeSpan.FromSeconds(3)));

                for (int i = 0; i < 1200; i++)
                {
                    int idx = i;
                    LogManager.EnqueuePerfEvent("flood", tier: 1, () => new JObject { ["i"] = idx });
                }
                Assert.True(LogManager.GetPerfDropCounts().NormalOverflow > 0);

                PerfTrace.Counter("terminal.counter_survives_saturation", 77);

                // 先放开阻塞并立即收尾：验证终态计数与 legacy session/end 零丢失
                releaseWriter.Set();
                ProfileSession.ShutdownDiagnostics(budgetMs: 2000);
                LogManager.Shutdown();

                List<JObject> legacy = ReadJsonLines(tracePath);
                Assert.Contains(legacy, e => e.Value<string>("kind") == "session" && e.Value<string>("name") == "end");
                Assert.Contains(legacy, e =>
                    e.Value<string>("kind") == "counters"
                    && e["detail"]?["counters"]?.Value<long?>("terminal.counter_survives_saturation") == 77);

                List<JObject> v2 = ReadJsonLines(sessionPath);
                Assert.Contains(v2, e =>
                    e.Value<string>("event") == "counter_flush"
                    && e.Value<string>("reason") == "shutdown"
                    && e["counters"]?.Value<long?>("terminal.counter_survives_saturation") == 77);
                Assert.Equal("session_end", v2.Last().Value<string>("event"));
            }
            finally
            {
                releaseWriter.Set();
                LogManager.Shutdown();
                try { Directory.Delete(root, true); } catch { }
            }
        }

        [Fact]
        public void ReadRuntimeManifestHashes_RejectsDuplicateOrMalformedEntriesFailClosed()
        {
            // A-015: 重复或畸形的 manifest 记录必须 fail-closed 返回 null
            string root = CreateRoot();
            try
            {
                string fakeAssembly = Path.Combine(root, "CRAZYFLASHER7MercenaryEmpire.Core.dll");
                string manifest = Path.Combine(root, "cf7-runtime-manifest.tsv");
                string hashA = new string('A', 64);
                string hashB = new string('B', 64);

                File.WriteAllLines(manifest, new[]
                {
                    "cf7-runtime-manifest-v2",
                    "payloadClosureHash\t" + hashA,
                    "file\truntime/CRAZYFLASHER7MercenaryEmpire.Core.dll\t100\t" + hashB
                });
                ProfileSession.ReadRuntimeManifestHashes(fakeAssembly, out string closureOk, out string coreOk);
                Assert.Equal(hashA, closureOk);
                Assert.Equal(hashB, coreOk);

                // 重复 payloadClosureHash 与畸形 Core hash 均必须置 null
                File.WriteAllLines(manifest, new[]
                {
                    "cf7-runtime-manifest-v2",
                    "payloadClosureHash\t" + hashA,
                    "payloadClosureHash\t" + hashB,
                    "file\truntime/CRAZYFLASHER7MercenaryEmpire.Core.dll\t100\tnot-a-sha256"
                });
                ProfileSession.ReadRuntimeManifestHashes(fakeAssembly, out string closureDup, out string coreBad);
                Assert.Null(closureDup);
                Assert.Null(coreBad);
            }
            finally
            {
                try { Directory.Delete(root, true); } catch { }
            }
        }
    }
}
