using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using CF7Launcher.Audio;
using CF7Launcher.Diagnostic;
using Newtonsoft.Json.Linq;
using Xunit;
using Sampler = CF7Launcher.Diagnostic.ProcessTreeResourceSampler;
using Entry = CF7Launcher.Diagnostic.ProcessTreeResourceSampler.SnapshotEntry;

namespace CF7Launcher.Tests.Diagnostic
{
    public sealed class ProcessTreeResourceSamplerTests
    {
        [Fact]
        public void TraverseVerifiedTree_ReusedBrowserPidDoesNotOpenBootProcessesOrDescendants()
        {
            // DComp 实机：PID 936 现属浏览器，系统启动时同一 PID 留下两个旧 PPID。
            var entries = new List<Entry>
            {
                new(22552, 21908, "Core.exe"), new(19952, 22552, "msedgewebview2.exe"),
                new(936, 19952, "msedgewebview2.exe"), new(1148, 936, "csrss.exe"),
                new(1240, 936, "WININIT.EXE"), new(396, 22552, "CF7.Swf2Es.Dev.exe"),
                new(397, 396, "helper.exe"), new(398, 397, "msedgewebview2.exe")
            };
            for (int i = 0; i < 250; i++) entries.Add(new(3000 + i, 1240, "unrelated.exe"));
            var queried = new HashSet<int>();
            var opened = new HashSet<int>();
            var observations = Sampler.TraverseVerifiedTree(22552, entries, 2000, true,
                pid => { queried.Add(pid); return 1u; },
                (e, parent) =>
                {
                    opened.Add(e.Pid);
                    return MakeObs(e.Pid, e.Ppid, Sampler.ClassifyRole(e.Pid, 22552, e.ImageLeaf),
                        e.ImageLeaf, Math.Max(parent, 1000), 1024, 2048);
                }, out var coverage);
            int[] expected = { 22552, 19952, 936, 396, 397, 398 };
            Assert.True(queried.SetEquals(expected));
            Assert.True(opened.SetEquals(expected));
            Assert.Equal(2, coverage.ToJson().Value<int>("prunedSystem"));
            var prev = new Dictionary<Sampler.ProcessKey, Sampler.ProcessPrevSample>();
            JObject payload = Sampler.BuildProcessResourcesPayload(observations, prev, 1, 1, 4, null, null);
            Assert.Equal(6, payload["totals"].Value<int>("count"));
            Assert.Equal(6144L, payload["totals"].Value<long>("privateBytes"));
            Assert.Equal(2, payload["totals"].Value<int>("webview2CoreCount"));
            Assert.Equal(1, payload["totals"].Value<int>("webview2PlayerCount"));
            Assert.Equal(6, prev.Count);
            Assert.DoesNotContain("unrelated", payload.ToString());
        }

        [Fact]
        public void TraverseVerifiedTree_ChecksEachEdgeAndNeverExpandsAnUnverifiedOrReusedBranch()
        {
            var entries = new List<Entry> { new(100, 1, "Core.exe"), new(110, 100, "helper.exe") };
            for (int pid = 120; pid <= 127; pid++)
            {
                entries.Add(new(pid, 110, pid == 127 ? @"C:\bad\image.exe" : "helper.exe"));
                entries.Add(new(pid + 1000, pid, "msedgewebview2.exe"));
            }
            var observations = Sampler.TraverseVerifiedTree(100, entries, 3000, true,
                pid => pid switch { 124 => 2u, 125 => null, _ => 1u },
                (e, parent) =>
                {
                    Assert.Contains(e.Pid, new[] { 100, 110, 120, 121, 122, 123, 126, 1126 });
                    if (e.Pid >= 120) Assert.Equal(2000L, parent);
                    long created = e.Pid switch
                    {
                        100 => 1000,
                        120 => 1999, // 晚于 Core，早于直接父进程
                        121 => 3001, // 快照之后同名替换
                        122 => 0,    // OpenProcess/GetProcessTimes 不可用
                        _ => 2000
                    };
                    return MakeObs(e.Pid, e.Ppid, e.Pid == 100 ? "core" : "child",
                        e.ImageLeaf, created, 100, 100) with { IdentityMismatch = e.Pid == 123 };
                }, out var coverage);
            // 仅 126 及其后代应被访问。
            Assert.Equal(new[] { 100, 110, 126, 1126 }, observations.Select(o => o.Pid));
            Assert.Equal(2, coverage.TimeMismatch);
            Assert.Equal(1, coverage.IdentityMismatch);
            Assert.Equal(1, coverage.SessionMismatch);
            Assert.Equal(3, coverage.Unverified);
            Assert.False(Sampler.IsOpenedImageMatch("helper.exe", null));
        }

        [Theory]
        [InlineData(false, 1000)]
        [InlineData(true, 0)]
        public void TraverseVerifiedTree_SnapshotOrCoreTimeUnavailableRetainsCoreOnly(bool complete, int created)
        {
            var entries = new Entry[] { new(100, 0, "Core.exe"), new(200, 100, "helper.exe") };
            var observations = Sampler.TraverseVerifiedTree(100, entries, 3000, complete, _ => 1u,
                (e, parent) =>
                {
                    Assert.Equal(100, e.Pid);
                    return MakeObs(e.Pid, e.Ppid, "core", e.ImageLeaf, created, 42, 84);
                }, out var coverage);
            Assert.Equal(42L, Assert.Single(observations).PrivateBytes);
            Assert.Equal(complete, coverage.SnapshotComplete);
            Assert.Equal(complete ? 1 : 0, coverage.Unverified);
        }

        [Fact]
        public void BuildProcessResourcesPayload_PidReuseWithDifferentCreationTimeResetsDeltas()
        {
            var prev = new Dictionary<ProcessTreeResourceSampler.ProcessKey, ProcessTreeResourceSampler.ProcessPrevSample>();
            const long freq = 10_000_000L; // 10 MHz

            var s1 = new[]
            {
                new ProcessTreeResourceSampler.RawProcessObservation(
                    Pid: 4242, Ppid: 100, Role: "player", ImageLeaf: "CF7.Swf2Es.Dev.exe",
                    CreationFileTimeUtc: 1000L, Is64Bit: true,
                    WsBytes: 100_000, PrivateBytes: 80_000, HandleCount: 50,
                    GdiHandles: 10, UserHandles: 12, PageFaultsTotal: 100, CpuTicks: 5_000_000L)
            };
            JObject p1 = ProcessTreeResourceSampler.BuildProcessResourcesPayload(s1, prev, 10_000_000L, freq, 4, null, null);
            JObject proc1 = (JObject)p1["processes"][0];
            Assert.Equal(JTokenType.Null, proc1["cpuPct"].Type);
            Assert.Equal(JTokenType.Null, proc1["pageFaultsDelta"].Type);

            // 同 (pid, creationFt) 第二次采样：1 秒内消耗 1 秒 CPU / 4 核 = 25.0%，缺页增量 150
            var s2 = new[]
            {
                s1[0] with { PageFaultsTotal = 250, CpuTicks = 15_000_000L }
            };
            JObject p2 = ProcessTreeResourceSampler.BuildProcessResourcesPayload(s2, prev, 20_000_000L, freq, 4, null, null);
            JObject proc2 = (JObject)p2["processes"][0];
            Assert.Equal(25.0, proc2.Value<double>("cpuPct"));
            Assert.Equal(150uL, proc2.Value<ulong>("pageFaultsDelta"));

            // PID 复用（creationFileTimeUtc 变更）：delta 必须清空为 null，绝不出伪峰值
            var s3 = new[]
            {
                s1[0] with { CreationFileTimeUtc = 2000L, PageFaultsTotal = 20, CpuTicks = 1_000_000L }
            };
            JObject p3 = ProcessTreeResourceSampler.BuildProcessResourcesPayload(s3, prev, 30_000_000L, freq, 4, null, null);
            JObject proc3 = (JObject)p3["processes"][0];
            Assert.Equal(JTokenType.Null, proc3["cpuPct"].Type);
            Assert.Equal(JTokenType.Null, proc3["pageFaultsDelta"].Type);
            Assert.Single(prev);
        }

        [Fact]
        public void BuildProcessResourcesPayload_InaccessibleProcessEmitsNullsAndTotalsSkipNulls()
        {
            var prev = new Dictionary<ProcessTreeResourceSampler.ProcessKey, ProcessTreeResourceSampler.ProcessPrevSample>();
            var obs = new[]
            {
                new ProcessTreeResourceSampler.RawProcessObservation(
                    Pid: 100, Ppid: 1, Role: "core", ImageLeaf: "CRAZYFLASHER7MercenaryEmpire.Core.exe",
                    CreationFileTimeUtc: 500L, Is64Bit: true,
                    WsBytes: 2048, PrivateBytes: 1024, HandleCount: 30,
                    GdiHandles: 5, UserHandles: 6, PageFaultsTotal: 10, CpuTicks: 1000),
                new ProcessTreeResourceSampler.RawProcessObservation(
                    Pid: 200, Ppid: 100, Role: "webview2", ImageLeaf: "msedgewebview2.exe",
                    CreationFileTimeUtc: 0L, Is64Bit: null,
                    WsBytes: null, PrivateBytes: null, HandleCount: null,
                    GdiHandles: null, UserHandles: null, PageFaultsTotal: null, CpuTicks: null)
            };

            JObject payload = ProcessTreeResourceSampler.BuildProcessResourcesPayload(obs, prev, 1_000_000L, 1_000_000L, 4, null, null);
            JObject inaccessible = (JObject)payload["processes"][1];
            Assert.Equal(JTokenType.Null, inaccessible["is64Bit"].Type);
            Assert.Equal(JTokenType.Null, inaccessible["wsBytes"].Type);
            Assert.Equal(JTokenType.Null, inaccessible["handleCount"].Type);

            JObject totals = (JObject)payload["totals"];
            Assert.Equal(2, totals.Value<int>("count"));
            Assert.Equal(2048L, totals.Value<long>("wsBytes"));
            Assert.Equal(1024L, totals.Value<long>("privateBytes"));
            Assert.Equal(30uL, totals.Value<ulong>("handleCount"));
        }

        [Fact]
        public void BuildAudioCountersPayload_PassiveSnapshotSchemaAndGenerationReset()
        {
            var prev = default(ProcessTreeResourceSampler.AudioPrevState);

            AudioCoordinatorSnapshotV2 snap1 = CreateAudioSnapshot(readyGen: 1, deviceGen: 1, played: 10, bgmMeter: null, sfxMeter: null);
            JObject p1 = ProcessTreeResourceSampler.BuildAudioCountersPayload(snap1, ref prev);
            Assert.True(p1.Value<bool>("ready"));
            Assert.Equal(1uL, p1.Value<ulong>("audioReadyGeneration"));
            Assert.Equal(1uL, p1.Value<ulong>("deviceGeneration"));
            Assert.Equal(10uL, p1.Value<ulong>("sfxPlayed"));
            Assert.Equal(JTokenType.Null, p1["sfxPlayedDelta"].Type);
            Assert.Equal(JTokenType.Null, p1["bgmClipCount"].Type);
            Assert.Equal(JTokenType.Null, p1["bgmDeviceInterruptCount"].Type);
            Assert.Equal(JTokenType.Null, p1["bgmFrameCount"].Type);
            Assert.Equal("passive_snapshot_only", p1.Value<string>("meterSemantics"));

            // 同代递增：计算增量
            AudioCoordinatorSnapshotV2 snap2 = CreateAudioSnapshot(readyGen: 1, deviceGen: 1, played: 27, bgmMeter: null, sfxMeter: null);
            JObject p2 = ProcessTreeResourceSampler.BuildAudioCountersPayload(snap2, ref prev);
            Assert.Equal(17uL, p2.Value<ulong>("sfxPlayedDelta"));

            // deviceGeneration 变更（设备恢复）：sfxPlayedDelta 重置为 null
            AudioCoordinatorSnapshotV2 snap3 = CreateAudioSnapshot(readyGen: 1, deviceGen: 2, played: 5, bgmMeter: null, sfxMeter: null);
            JObject p3 = ProcessTreeResourceSampler.BuildAudioCountersPayload(snap3, ref prev);
            Assert.Equal(JTokenType.Null, p3["sfxPlayedDelta"].Type);

            // 有 meter 数据时按新命名输出（UnderrunCount -> DeviceInterruptCount）
            var bgmMeter = new AudioNativeMeterObservationV2(0.5f, 0.5f, 0.2f, 0.2f, clipCount: 2, frameCount: 48000, underrunCount: 3);
            var sfxMeter = new AudioNativeMeterObservationV2(0.3f, 0.3f, 0.1f, 0.1f, clipCount: 1, frameCount: 24000, underrunCount: 4);
            AudioCoordinatorSnapshotV2 snap4 = CreateAudioSnapshot(readyGen: 1, deviceGen: 2, played: 9, bgmMeter: bgmMeter, sfxMeter: sfxMeter);
            JObject p4 = ProcessTreeResourceSampler.BuildAudioCountersPayload(snap4, ref prev);
            Assert.Equal(4uL, p4.Value<ulong>("sfxPlayedDelta"));
            Assert.Equal(2uL, p4.Value<ulong>("bgmClipCount"));
            Assert.Equal(3uL, p4.Value<ulong>("bgmDeviceInterruptCount"));
            Assert.Equal(48000uL, p4.Value<ulong>("bgmFrameCount"));
            Assert.Equal(1uL, p4.Value<ulong>("sfxClipCount"));
            Assert.Equal(4uL, p4.Value<ulong>("sfxDeviceInterruptCount"));
            Assert.Equal(24000uL, p4.Value<ulong>("sfxFrameCount"));
        }

        [Fact]
        public void LiveSampler_CollectsCurrentCoreProcessAndStopsWithinBudget()
        {
            var state = new ProcessTreeResourceSampler.SamplerState();
            JObject payload = ProcessTreeResourceSampler.CollectLiveProcessResourcesPayload(state, Stopwatch.GetTimestamp());

            Assert.NotNull(payload["system"]);
            Assert.True(payload["system"].Value<long>("totalPhysBytes") > 0);
            Assert.NotNull(payload["clr"]);
            Assert.True(payload["clr"].Value<long>("gcHeapBytes") > 0);

            JArray procs = (JArray)payload["processes"];
            JObject self = procs.OfType<JObject>().Single(p => p.Value<int>("pid") == Environment.ProcessId);
            Assert.Equal("core", self.Value<string>("role"));
            Assert.DoesNotContain("\\", self.Value<string>("image"));
            Assert.DoesNotContain("/", self.Value<string>("image"));
            Assert.Equal(Environment.Is64BitProcess, self.Value<bool>("is64Bit"));
            Assert.True(self.Value<long>("wsBytes") > 0);
            Assert.True(self.Value<uint>("handleCount") > 0);

            ProcessTreeResourceSampler.Start(intervalMs: 5000);
            Assert.True(ProcessTreeResourceSampler.IsRunning);
            var sw = Stopwatch.StartNew();
            ProcessTreeResourceSampler.Stop(maxWaitMs: 200);
            sw.Stop();
            Assert.False(ProcessTreeResourceSampler.IsRunning);
            Assert.True(sw.ElapsedMilliseconds < 500, "Sampler stop exceeded expected bound: " + sw.ElapsedMilliseconds + "ms");
        }

        [Fact]
        public void ClassifyRole_DistinguishesCorePlayerWebView2AndChild()
        {
            Assert.Equal("core", ProcessTreeResourceSampler.ClassifyRole(100, 100, "CRAZYFLASHER7MercenaryEmpire.Core.exe"));
            Assert.Equal("player", ProcessTreeResourceSampler.ClassifyRole(200, 100, "Adobe Flash Player 20.exe"));
            Assert.Equal("player", ProcessTreeResourceSampler.ClassifyRole(201, 100, "CF7.Swf2Es.Dev.exe"));
            Assert.Equal("webview2", ProcessTreeResourceSampler.ClassifyRole(202, 100, "msedgewebview2.exe"));
            Assert.Equal("child", ProcessTreeResourceSampler.ClassifyRole(203, 100, "FlashInputBroker.exe"));
        }

        [Fact]
        public void BuildProcessResourcesPayload_ResolvesCoreAndPlayerNestedWebView2TreesWithExactConservation()
        {
            const long MiB = 1024L * 1024L;
            var ordered = new[]
            {
                // Core root
                MakeObs(pid: 100, ppid: 1, role: "core", image: "CRAZYFLASHER7MercenaryEmpire.Core.exe", created: 1000, priv: 100 * MiB, ws: 120 * MiB),
                // Core-owned WebView2 tree: Core -> browser -> renderer, plus Core -> browser -> child helper -> nested webview2
                MakeObs(pid: 110, ppid: 100, role: "webview2", image: "msedgewebview2.exe", created: 1100, priv: 50 * MiB, ws: 60 * MiB),
                MakeObs(pid: 111, ppid: 110, role: "webview2", image: "msedgewebview2.exe", created: 1200, priv: 200 * MiB, ws: 210 * MiB),
                MakeObs(pid: 112, ppid: 110, role: "child", image: "helper.exe", created: 1250, priv: 5 * MiB, ws: 6 * MiB),
                MakeObs(pid: 113, ppid: 112, role: "webview2", image: "msedgewebview2.exe", created: 1300, priv: 25 * MiB, ws: 30 * MiB),
                // Swf2Es Projector-owned nested WebView2 tree: Core -> CF7.Swf2Es.Dev.exe -> browser -> renderer / gpu -> nested helper
                MakeObs(pid: 200, ppid: 100, role: "player", image: "CF7.Swf2Es.Dev.exe", created: 2000, priv: 30 * MiB, ws: 40 * MiB),
                MakeObs(pid: 210, ppid: 200, role: "webview2", image: "msedgewebview2.exe", created: 2100, priv: 80 * MiB, ws: 90 * MiB),
                MakeObs(pid: 211, ppid: 210, role: "webview2", image: "msedgewebview2.exe", created: 2200, priv: 1024 * MiB, ws: 1100 * MiB),
                MakeObs(pid: 212, ppid: 210, role: "webview2", image: "msedgewebview2.exe", created: 2250, priv: 150 * MiB, ws: 160 * MiB),
                MakeObs(pid: 213, ppid: 211, role: "webview2", image: "msedgewebview2.exe", created: 2300, priv: 40 * MiB, ws: 45 * MiB),
                // Flash Player descendant WebView2: Core -> Adobe Flash Player 20.exe -> webview2
                MakeObs(pid: 300, ppid: 100, role: "player", image: "Adobe Flash Player 20.exe", created: 3000, priv: 60 * MiB, ws: 70 * MiB),
                MakeObs(pid: 310, ppid: 300, role: "webview2", image: "msedgewebview2.exe", created: 3100, priv: 10 * MiB, ws: 12 * MiB)
            };

            // Verify both forward and reversed enumeration produce identical lineage and totals.
            foreach (var snapshot in new[] { ordered, ordered.Reverse().ToArray() })
            {
                var prev = new Dictionary<ProcessTreeResourceSampler.ProcessKey, ProcessTreeResourceSampler.ProcessPrevSample>();
                JObject payload = ProcessTreeResourceSampler.BuildProcessResourcesPayload(snapshot, prev, 10_000_000L, 10_000_000L, 4, null, null);
                var byPid = ((JArray)payload["processes"]).OfType<JObject>().ToDictionary(p => p.Value<int>("pid"));

                // Non-webview2 rows must not emit webview2Owner or lineageStatus.
                foreach (int nonWvPid in new[] { 100, 112, 200, 300 })
                {
                    Assert.Null(byPid[nonWvPid]["webview2Owner"]);
                    Assert.Null(byPid[nonWvPid]["lineageStatus"]);
                }

                // Core-owned WebView2 tree preserves legacy role="webview2" and resolves to core.
                foreach (int coreWvPid in new[] { 110, 111, 113 })
                {
                    Assert.Equal("webview2", byPid[coreWvPid].Value<string>("role"));
                    Assert.Equal("core", byPid[coreWvPid].Value<string>("webview2Owner"));
                    Assert.Equal("resolved", byPid[coreWvPid].Value<string>("lineageStatus"));
                }

                // Projector (Swf2Es + Flash Player) WebView2 tree checks player ancestor BEFORE Core.
                foreach (int playerWvPid in new[] { 210, 211, 212, 213, 310 })
                {
                    Assert.Equal("webview2", byPid[playerWvPid].Value<string>("role"));
                    Assert.Equal("player", byPid[playerWvPid].Value<string>("webview2Owner"));
                    Assert.Equal("resolved", byPid[playerWvPid].Value<string>("lineageStatus"));
                }

                JObject totals = (JObject)payload["totals"];
                Assert.Equal(12, totals.Value<int>("count"));
                Assert.Equal(8, totals.Value<int>("webview2Count"));
                Assert.Equal(3, totals.Value<int>("webview2CoreCount"));
                Assert.Equal(5, totals.Value<int>("webview2PlayerCount"));
                Assert.Equal(0, totals.Value<int>("webview2UnknownCount"));

                // Exact byte & MiB conservation: legacy webview2 == core + player + unknown.
                long legacyWv2Priv = snapshot.Where(o => o.Role == "webview2").Sum(o => o.PrivateBytes ?? 0L);
                long legacyWv2Ws = snapshot.Where(o => o.Role == "webview2").Sum(o => o.WsBytes ?? 0L);
                long expectedCorePriv = 275 * MiB;
                long expectedPlayerPriv = 1304 * MiB;
                long expectedCoreWs = 300 * MiB;
                long expectedPlayerWs = 1407 * MiB;

                Assert.Equal(legacyWv2Priv, totals.Value<long>("webview2PrivateBytes"));
                Assert.Equal(expectedCorePriv, totals.Value<long>("webview2CorePrivateBytes"));
                Assert.Equal(expectedPlayerPriv, totals.Value<long>("webview2PlayerPrivateBytes"));
                Assert.Equal(0L, totals.Value<long>("webview2UnknownPrivateBytes"));
                Assert.Equal(
                    totals.Value<long>("webview2PrivateBytes"),
                    totals.Value<long>("webview2CorePrivateBytes")
                        + totals.Value<long>("webview2PlayerPrivateBytes")
                        + totals.Value<long>("webview2UnknownPrivateBytes"));

                Assert.Equal(legacyWv2Ws, totals.Value<long>("webview2WsBytes"));
                Assert.Equal(expectedCoreWs, totals.Value<long>("webview2CoreWsBytes"));
                Assert.Equal(expectedPlayerWs, totals.Value<long>("webview2PlayerWsBytes"));
                Assert.Equal(0L, totals.Value<long>("webview2UnknownWsBytes"));
                Assert.Equal(
                    totals.Value<long>("webview2WsBytes"),
                    totals.Value<long>("webview2CoreWsBytes")
                        + totals.Value<long>("webview2PlayerWsBytes")
                        + totals.Value<long>("webview2UnknownWsBytes"));

                Assert.Equal(275.0, totals.Value<double>("webview2CorePrivMiB"));
                Assert.Equal(1304.0, totals.Value<double>("webview2PlayerPrivMiB"));
                Assert.Equal(0.0, totals.Value<double>("webview2UnknownPrivMiB"));
                Assert.Equal(1579.0, totals.Value<double>("webview2PrivMiB"));
                Assert.Equal(300.0, totals.Value<double>("webview2CoreWsMiB"));
                Assert.Equal(1407.0, totals.Value<double>("webview2PlayerWsMiB"));
                Assert.Equal(0.0, totals.Value<double>("webview2UnknownWsMiB"));
                Assert.Equal(1707.0, totals.Value<double>("webview2WsMiB"));

                // Simultaneous snapshot tree totals in MiB.
                Assert.Equal(1774.0, totals.Value<double>("totalPrivMiB"));
                Assert.Equal(1943.0, totals.Value<double>("totalWsMiB"));
                Assert.Equal(0, totals.Value<int>("webview2IncompletePrivateCount"));
                Assert.Equal(0, totals.Value<int>("webview2IncompleteWsCount"));
            }
        }

        [Fact]
        public void BuildProcessResourcesPayload_PidReuseMissingParentAndCyclesClassifyAsUnknownAndConserveTotals()
        {
            const long MiB = 1024L * 1024L;
            var obs = new List<ProcessTreeResourceSampler.RawProcessObservation>
            {
                MakeObs(pid: 100, ppid: 1, role: "core", image: "CRAZYFLASHER7MercenaryEmpire.Core.exe", created: 1000, priv: 100 * MiB, ws: 110 * MiB),
                // Valid Core WV2
                MakeObs(pid: 110, ppid: 100, role: "webview2", image: "msedgewebview2.exe", created: 1100, priv: 10 * MiB, ws: 11 * MiB),
                // Valid Player WV2 (same creation tick allowed: child.creationTime >= parent.creationTime)
                MakeObs(pid: 200, ppid: 100, role: "player", image: "CF7.Swf2Es.Dev.exe", created: 2000, priv: 20 * MiB, ws: 21 * MiB),
                MakeObs(pid: 210, ppid: 200, role: "webview2", image: "msedgewebview2.exe", created: 2000, priv: 25 * MiB, ws: 26 * MiB),
                // Direct PID reuse: child created BEFORE parent (1500 < 5000)
                MakeObs(pid: 400, ppid: 100, role: "player", image: "CF7.Swf2Es.Dev.exe", created: 5000, priv: 5 * MiB, ws: 6 * MiB),
                MakeObs(pid: 401, ppid: 400, role: "webview2", image: "msedgewebview2.exe", created: 1500, priv: 30 * MiB, ws: 31 * MiB),
                // Transitive PID reuse across inaccessible intermediate (t=0): child(2000) -> intermediate(0) -> reused grandparent(5000)
                MakeObs(pid: 402, ppid: 400, role: "child", image: "exited-helper.exe", created: 0, priv: null, ws: null),
                MakeObs(pid: 403, ppid: 402, role: "webview2", image: "msedgewebview2.exe", created: 2000, priv: 35 * MiB, ws: 36 * MiB),
                // Missing parent (exited parent PID 999) and zero parent (ppid=0)
                MakeObs(pid: 501, ppid: 999, role: "webview2", image: "msedgewebview2.exe", created: 2500, priv: 40 * MiB, ws: 41 * MiB),
                MakeObs(pid: 502, ppid: 0, role: "webview2", image: "msedgewebview2.exe", created: 2500, priv: 45 * MiB, ws: 46 * MiB),
                // Self-cycle (601 -> 601) and mutual 2-node cycle (602 <-> 603)
                MakeObs(pid: 601, ppid: 601, role: "webview2", image: "msedgewebview2.exe", created: 2600, priv: 50 * MiB, ws: 51 * MiB),
                MakeObs(pid: 602, ppid: 603, role: "webview2", image: "msedgewebview2.exe", created: 2600, priv: 55 * MiB, ws: 56 * MiB),
                MakeObs(pid: 603, ppid: 602, role: "webview2", image: "msedgewebview2.exe", created: 2600, priv: 60 * MiB, ws: 61 * MiB)
            };

            // Add a chain of 66 child helpers exceeding MaxLineageDepth (64) to exercise depth cycle guard.
            int chainParent = 100;
            for (int hop = 0; hop < 65; hop++)
            {
                int hopPid = 7000 + hop;
                obs.Add(MakeObs(pid: hopPid, ppid: chainParent, role: "child", image: "chain.exe", created: 1001 + hop, priv: 0, ws: 0));
                chainParent = hopPid;
            }
            obs.Add(MakeObs(pid: 7999, ppid: chainParent, role: "webview2", image: "msedgewebview2.exe", created: 1200, priv: 65 * MiB, ws: 66 * MiB));

            var prev = new Dictionary<ProcessTreeResourceSampler.ProcessKey, ProcessTreeResourceSampler.ProcessPrevSample>();
            JObject payload = ProcessTreeResourceSampler.BuildProcessResourcesPayload(obs, prev, 10_000_000L, 10_000_000L, 4, null, null);
            var byPid = ((JArray)payload["processes"]).OfType<JObject>().ToDictionary(p => p.Value<int>("pid"));

            Assert.Equal("core", byPid[110].Value<string>("webview2Owner"));
            Assert.Equal("resolved", byPid[110].Value<string>("lineageStatus"));

            Assert.Equal("player", byPid[210].Value<string>("webview2Owner"));
            Assert.Equal("resolved", byPid[210].Value<string>("lineageStatus"));

            Assert.Equal("unknown", byPid[401].Value<string>("webview2Owner"));
            Assert.Equal("pid_reused", byPid[401].Value<string>("lineageStatus"));

            Assert.Equal("unknown", byPid[403].Value<string>("webview2Owner"));
            Assert.Equal("pid_reused", byPid[403].Value<string>("lineageStatus"));

            Assert.Equal("unknown", byPid[501].Value<string>("webview2Owner"));
            Assert.Equal("missing_parent", byPid[501].Value<string>("lineageStatus"));

            Assert.Equal("unknown", byPid[502].Value<string>("webview2Owner"));
            Assert.Equal("missing_parent", byPid[502].Value<string>("lineageStatus"));

            foreach (int cyclePid in new[] { 601, 602, 603, 7999 })
            {
                Assert.Equal("unknown", byPid[cyclePid].Value<string>("webview2Owner"));
                Assert.Equal("cycle_guard", byPid[cyclePid].Value<string>("lineageStatus"));
            }

            JObject totals = (JObject)payload["totals"];
            Assert.Equal(10, totals.Value<int>("webview2Count"));
            Assert.Equal(1, totals.Value<int>("webview2CoreCount"));
            Assert.Equal(1, totals.Value<int>("webview2PlayerCount"));
            Assert.Equal(8, totals.Value<int>("webview2UnknownCount"));

            long legacyWv2Priv = obs.Where(o => o.Role == "webview2").Sum(o => o.PrivateBytes ?? 0L);
            long legacyWv2Ws = obs.Where(o => o.Role == "webview2").Sum(o => o.WsBytes ?? 0L);
            Assert.Equal(legacyWv2Priv, totals.Value<long>("webview2PrivateBytes"));
            Assert.Equal(legacyWv2Ws, totals.Value<long>("webview2WsBytes"));
            Assert.Equal(
                legacyWv2Priv,
                totals.Value<long>("webview2CorePrivateBytes")
                    + totals.Value<long>("webview2PlayerPrivateBytes")
                    + totals.Value<long>("webview2UnknownPrivateBytes"));
            Assert.Equal(
                legacyWv2Ws,
                totals.Value<long>("webview2CoreWsBytes")
                    + totals.Value<long>("webview2PlayerWsBytes")
                    + totals.Value<long>("webview2UnknownWsBytes"));
            Assert.Equal(10.0, totals.Value<double>("webview2CorePrivMiB"));
            Assert.Equal(25.0, totals.Value<double>("webview2PlayerPrivMiB"));
            Assert.Equal(380.0, totals.Value<double>("webview2UnknownPrivMiB"));
            Assert.Equal(415.0, totals.Value<double>("webview2PrivMiB"));
        }

        [Fact]
        public void BuildProcessResourcesPayload_DuplicatePidOrMultipleCoresClassifyAsAmbiguous()
        {
            const long MiB = 1024L * 1024L;
            var prev = new Dictionary<ProcessTreeResourceSampler.ProcessKey, ProcessTreeResourceSampler.ProcessPrevSample>();

            // Duplicate intermediate PID 200 makes descendant lineage ambiguous.
            var dupPidObs = new[]
            {
                MakeObs(pid: 100, ppid: 1, role: "core", image: "CRAZYFLASHER7MercenaryEmpire.Core.exe", created: 1000, priv: 10 * MiB, ws: 10 * MiB),
                MakeObs(pid: 200, ppid: 100, role: "player", image: "CF7.Swf2Es.Dev.exe", created: 1100, priv: 10 * MiB, ws: 10 * MiB),
                MakeObs(pid: 200, ppid: 100, role: "child", image: "other.exe", created: 1100, priv: 10 * MiB, ws: 10 * MiB),
                MakeObs(pid: 300, ppid: 200, role: "webview2", image: "msedgewebview2.exe", created: 1200, priv: 50 * MiB, ws: 60 * MiB)
            };
            JObject p1 = ProcessTreeResourceSampler.BuildProcessResourcesPayload(dupPidObs, prev, 10_000_000L, 10_000_000L, 4, null, null);
            JObject wv1 = (JObject)p1["processes"][3];
            Assert.Equal("unknown", wv1.Value<string>("webview2Owner"));
            Assert.Equal("ambiguous", wv1.Value<string>("lineageStatus"));
            Assert.Equal(50 * MiB, p1["totals"].Value<long>("webview2UnknownPrivateBytes"));

            // Multiple core roots make snapshot lineage ambiguous.
            var multiCoreObs = new[]
            {
                MakeObs(pid: 100, ppid: 1, role: "core", image: "CRAZYFLASHER7MercenaryEmpire.Core.exe", created: 1000, priv: 10 * MiB, ws: 10 * MiB),
                MakeObs(pid: 101, ppid: 1, role: "core", image: "CRAZYFLASHER7MercenaryEmpire.Core.exe", created: 1000, priv: 10 * MiB, ws: 10 * MiB),
                MakeObs(pid: 300, ppid: 100, role: "webview2", image: "msedgewebview2.exe", created: 1200, priv: 75 * MiB, ws: 80 * MiB)
            };
            JObject p2 = ProcessTreeResourceSampler.BuildProcessResourcesPayload(multiCoreObs, prev, 20_000_000L, 10_000_000L, 4, null, null);
            JObject wv2 = (JObject)p2["processes"][2];
            Assert.Equal("unknown", wv2.Value<string>("webview2Owner"));
            Assert.Equal("ambiguous", wv2.Value<string>("lineageStatus"));
            Assert.Equal(75 * MiB, p2["totals"].Value<long>("webview2UnknownPrivateBytes"));
        }

        [Fact]
        public void BuildProcessResourcesPayload_MissingWebView2MetricsPreserveNullsAndReportIncompleteCoverage()
        {
            const long MiB = 1024L * 1024L;
            var prev = new Dictionary<ProcessTreeResourceSampler.ProcessKey, ProcessTreeResourceSampler.ProcessPrevSample>();

            // Mixed: 1 readable core WV2 + 1 inaccessible unknown WV2 (null bytes)
            var mixedObs = new[]
            {
                MakeObs(pid: 100, ppid: 1, role: "core", image: "CRAZYFLASHER7MercenaryEmpire.Core.exe", created: 1000, priv: 100 * MiB, ws: 100 * MiB),
                MakeObs(pid: 110, ppid: 100, role: "webview2", image: "msedgewebview2.exe", created: 1100, priv: 64 * MiB, ws: 72 * MiB),
                MakeObs(pid: 900, ppid: 999, role: "webview2", image: "msedgewebview2.exe", created: 0, priv: null, ws: null)
            };
            JObject p1 = ProcessTreeResourceSampler.BuildProcessResourcesPayload(mixedObs, prev, 10_000_000L, 10_000_000L, 4, null, null);
            JObject t1 = (JObject)p1["totals"];
            Assert.Equal(2, t1.Value<int>("webview2Count"));
            Assert.Equal(1, t1.Value<int>("webview2CoreCount"));
            Assert.Equal(0, t1.Value<int>("webview2PlayerCount"));
            Assert.Equal(1, t1.Value<int>("webview2UnknownCount"));
            Assert.Equal(64 * MiB, t1.Value<long>("webview2PrivateBytes"));
            Assert.Equal(64 * MiB, t1.Value<long>("webview2CorePrivateBytes"));
            Assert.Equal(0L, t1.Value<long>("webview2PlayerPrivateBytes"));
            Assert.Equal(JTokenType.Null, t1["webview2UnknownPrivateBytes"].Type);
            Assert.Equal(JTokenType.Null, t1["webview2UnknownPrivMiB"].Type);
            Assert.Equal(1, t1.Value<int>("webview2IncompletePrivateCount"));
            Assert.Equal(1, t1.Value<int>("webview2IncompleteWsCount"));

            // All WebView2 metrics unavailable (with verified creation time) -> legacy and owner totals remain null rather than fabricating 0.
            var allNullWv2Obs = new[]
            {
                MakeObs(pid: 100, ppid: 1, role: "core", image: "CRAZYFLASHER7MercenaryEmpire.Core.exe", created: 1000, priv: 100 * MiB, ws: 100 * MiB),
                MakeObs(pid: 110, ppid: 100, role: "webview2", image: "msedgewebview2.exe", created: 1100, priv: null, ws: null)
            };
            JObject p2 = ProcessTreeResourceSampler.BuildProcessResourcesPayload(allNullWv2Obs, prev, 20_000_000L, 10_000_000L, 4, null, null);
            JObject t2 = (JObject)p2["totals"];
            Assert.Equal(1, t2.Value<int>("webview2CoreCount"));
            Assert.Equal(JTokenType.Null, t2["webview2PrivateBytes"].Type);
            Assert.Equal(JTokenType.Null, t2["webview2CorePrivateBytes"].Type);
            Assert.Equal(JTokenType.Null, t2["webview2PrivMiB"].Type);
            Assert.Equal(JTokenType.Null, t2["webview2CorePrivMiB"].Type);
            Assert.Equal(0.0, t2.Value<double>("webview2PlayerPrivMiB"));
            Assert.Equal(0.0, t2.Value<double>("webview2UnknownPrivMiB"));
            Assert.Equal(1, t2.Value<int>("webview2IncompletePrivateCount"));

            // Zero WebView2 processes -> all buckets are 0 / 0.0 and 0 incomplete.
            var noWv2Obs = new[]
            {
                MakeObs(pid: 100, ppid: 1, role: "core", image: "CRAZYFLASHER7MercenaryEmpire.Core.exe", created: 1000, priv: 50 * MiB, ws: 60 * MiB)
            };
            JObject p3 = ProcessTreeResourceSampler.BuildProcessResourcesPayload(noWv2Obs, prev, 30_000_000L, 10_000_000L, 4, null, null);
            JObject t3 = (JObject)p3["totals"];
            Assert.Equal(0, t3.Value<int>("webview2Count"));
            Assert.Equal(0L, t3.Value<long>("webview2PrivateBytes"));
            Assert.Equal(0.0, t3.Value<double>("webview2CorePrivMiB"));
            Assert.Equal(0.0, t3.Value<double>("webview2PlayerPrivMiB"));
            Assert.Equal(0.0, t3.Value<double>("webview2UnknownPrivMiB"));
            Assert.Equal(50.0, t3.Value<double>("totalPrivMiB"));
            Assert.Equal(60.0, t3.Value<double>("totalWsMiB"));
            Assert.Equal(0, t3.Value<int>("webview2IncompletePrivateCount"));
        }

        [Fact]
        public void BuildProcessResourcesPayload_G301_UnreadableCreationTimeAndOpenedImageMismatchRouteToUnknown()
        {
            const long MiB = 1024L * 1024L;
            var prev = new Dictionary<ProcessTreeResourceSampler.ProcessKey, ProcessTreeResourceSampler.ProcessPrevSample>();

            // G3-01(a): Unreadable CreationFileTimeUtc == 0 on WebView2 leaf or intermediate ancestor routes conservatively to unknown/ambiguous,
            // while stronger failure status (pid_reused) is still preserved.
            var missingCreationObs = new[]
            {
                MakeObs(pid: 100, ppid: 1, role: "core", image: "CRAZYFLASHER7MercenaryEmpire.Core.exe", created: 1000, priv: 50 * MiB, ws: 50 * MiB),
                // Unreadable leaf creation time
                MakeObs(pid: 110, ppid: 100, role: "webview2", image: "msedgewebview2.exe", created: 0, priv: 20 * MiB, ws: 22 * MiB),
                // Unreadable intermediate player creation time: Core(1000) -> Player(0) -> WV2(2000) must NOT resolve to player/resolved
                MakeObs(pid: 200, ppid: 100, role: "player", image: "CF7.Swf2Es.Dev.exe", created: 0, priv: 10 * MiB, ws: 12 * MiB),
                MakeObs(pid: 210, ppid: 200, role: "webview2", image: "msedgewebview2.exe", created: 2000, priv: 30 * MiB, ws: 32 * MiB)
            };
            JObject p1 = ProcessTreeResourceSampler.BuildProcessResourcesPayload(missingCreationObs, prev, 10_000_000L, 10_000_000L, 4, null, null);
            var byPid1 = ((JArray)p1["processes"]).OfType<JObject>().ToDictionary(p => p.Value<int>("pid"));
            Assert.Equal("unknown", byPid1[110].Value<string>("webview2Owner"));
            Assert.Equal("ambiguous", byPid1[110].Value<string>("lineageStatus"));
            Assert.Equal("unknown", byPid1[210].Value<string>("webview2Owner"));
            Assert.Equal("ambiguous", byPid1[210].Value<string>("lineageStatus"));
            Assert.Equal(0, p1["totals"].Value<int>("webview2CoreCount"));
            Assert.Equal(0, p1["totals"].Value<int>("webview2PlayerCount"));
            Assert.Equal(2, p1["totals"].Value<int>("webview2UnknownCount"));
            Assert.Equal(50 * MiB, p1["totals"].Value<long>("webview2UnknownPrivateBytes"));

            // G3-01(b): Snapshot-to-OpenProcess PID reuse (executable leaf mismatch) discards replacement counters & routes leaf + descendants to unknown/pid_reused.
            Assert.True(ProcessTreeResourceSampler.IsOpenedImageMatch("msedgewebview2.exe", "MSEdgeWebView2.exe"));
            Assert.False(ProcessTreeResourceSampler.IsOpenedImageMatch("msedgewebview2.exe", "notepad.exe"));
            Assert.False(ProcessTreeResourceSampler.IsOpenedImageMatch("CF7.Swf2Es.Dev.exe", "cmd.exe"));

            var mismatchedLeaf = ProcessTreeResourceSampler.CreateIdentityMismatchObservation(310, 100, "webview2", "msedgewebview2.exe");
            Assert.True(mismatchedLeaf.IdentityMismatch);
            Assert.Equal(0L, mismatchedLeaf.CreationFileTimeUtc);
            Assert.Null(mismatchedLeaf.PrivateBytes);
            Assert.Null(mismatchedLeaf.WsBytes);

            var mismatchedParent = ProcessTreeResourceSampler.CreateIdentityMismatchObservation(400, 100, "player", "CF7.Swf2Es.Dev.exe");
            var mismatchObs = new[]
            {
                MakeObs(pid: 100, ppid: 1, role: "core", image: "CRAZYFLASHER7MercenaryEmpire.Core.exe", created: 1000, priv: 50 * MiB, ws: 50 * MiB),
                mismatchedLeaf,
                mismatchedParent,
                MakeObs(pid: 410, ppid: 400, role: "webview2", image: "msedgewebview2.exe", created: 2500, priv: 40 * MiB, ws: 44 * MiB)
            };
            JObject p2 = ProcessTreeResourceSampler.BuildProcessResourcesPayload(mismatchObs, prev, 20_000_000L, 10_000_000L, 4, null, null);
            var byPid2 = ((JArray)p2["processes"]).OfType<JObject>().ToDictionary(p => p.Value<int>("pid"));
            Assert.Equal("unknown", byPid2[310].Value<string>("webview2Owner"));
            Assert.Equal("pid_reused", byPid2[310].Value<string>("lineageStatus"));
            Assert.Equal(JTokenType.Null, byPid2[310]["privateBytes"].Type);
            Assert.Equal("unknown", byPid2[410].Value<string>("webview2Owner"));
            Assert.Equal("pid_reused", byPid2[410].Value<string>("lineageStatus"));

            JObject t2 = (JObject)p2["totals"];
            Assert.Equal(2, t2.Value<int>("webview2UnknownCount"));
            Assert.Equal(40 * MiB, t2.Value<long>("webview2UnknownPrivateBytes"));
            Assert.Equal(40 * MiB, t2.Value<long>("webview2PrivateBytes"));
            Assert.Equal(1, t2.Value<int>("webview2IncompletePrivateCount"));
        }

        private static ProcessTreeResourceSampler.RawProcessObservation MakeObs(
            int pid,
            int ppid,
            string role,
            string image,
            long created,
            long? priv,
            long? ws)
        {
            return new ProcessTreeResourceSampler.RawProcessObservation(
                Pid: pid,
                Ppid: ppid,
                Role: role,
                ImageLeaf: image,
                CreationFileTimeUtc: created,
                Is64Bit: true,
                WsBytes: ws,
                PrivateBytes: priv,
                HandleCount: 10,
                GdiHandles: 1,
                UserHandles: 1,
                PageFaultsTotal: 0,
                CpuTicks: 0);
        }

        [Fact]
        public void TimedOutStop_RejectsOverlappingStartAndDropsStaleSampleIntoNewSession()
        {
            // A-008: 若退场采样线程超时仍未退出，禁止重叠 Start()，且退场线程恢复后绝不向新会话发布旧采样
            string root1 = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "cf7-sampler-a008-1-" + Guid.NewGuid().ToString("N"));
            string root2 = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "cf7-sampler-a008-2-" + Guid.NewGuid().ToString("N"));
            System.IO.Directory.CreateDirectory(root1);
            System.IO.Directory.CreateDirectory(root2);

            using var entered = new System.Threading.ManualResetEventSlim(false);
            using var release = new System.Threading.ManualResetEventSlim(false);
            try
            {
                CF7Launcher.Guardian.LogManager.InitFileLog(root1);
                ProcessTreeResourceSampler.BeforeProcessEnumerationForTests = () =>
                {
                    entered.Set();
                    release.Wait(TimeSpan.FromSeconds(5));
                };

                Assert.True(ProcessTreeResourceSampler.TryStart(intervalMs: 5000, initialDelayMsOverride: 0));
                Assert.True(entered.Wait(TimeSpan.FromSeconds(3)));

                // 有界 Stop(50) 超时返回，但退场线程仍存活
                ProcessTreeResourceSampler.Stop(maxWaitMs: 50);
                Assert.True(ProcessTreeResourceSampler.HasLiveWorkerForTests);

                // 重叠 Start 必须被拒绝
                Assert.False(ProcessTreeResourceSampler.TryStart(intervalMs: 5000, initialDelayMsOverride: 0));

                // 切换至会话 2，并放行退场中的旧采样线程
                CF7Launcher.Guardian.LogManager.Shutdown();
                CF7Launcher.Guardian.LogManager.InitFileLog(root2);
                string path2 = CF7Launcher.Guardian.LogManager.PerfSessionLogPath;

                release.Set();
                var waitDeadline = Stopwatch.StartNew();
                while (ProcessTreeResourceSampler.HasLiveWorkerForTests && waitDeadline.ElapsedMilliseconds < 2000)
                    System.Threading.Thread.Sleep(10);
                Assert.False(ProcessTreeResourceSampler.HasLiveWorkerForTests);

                CF7Launcher.Guardian.LogManager.Shutdown();
                string[] lines2 = System.IO.File.ReadAllLines(path2).Where(l => l.Length > 0).ToArray();
                List<JObject> events2 = lines2.Select(JObject.Parse).ToList();
                Assert.DoesNotContain(events2, e => e.Value<string>("event") == "process_resources");
                Assert.DoesNotContain(events2, e => e.Value<string>("event") == "audio_counters");

                // 退场完成后重新 Start 必须恢复成功
                ProcessTreeResourceSampler.BeforeProcessEnumerationForTests = null;
                Assert.True(ProcessTreeResourceSampler.TryStart(intervalMs: 5000, initialDelayMsOverride: 500));
                ProcessTreeResourceSampler.Stop(maxWaitMs: 200);
                Assert.False(ProcessTreeResourceSampler.HasLiveWorkerForTests);
            }
            finally
            {
                ProcessTreeResourceSampler.BeforeProcessEnumerationForTests = null;
                release.Set();
                ProcessTreeResourceSampler.Stop(maxWaitMs: 500);
                CF7Launcher.Guardian.LogManager.Shutdown();
                try { System.IO.Directory.Delete(root1, true); } catch { }
                try { System.IO.Directory.Delete(root2, true); } catch { }
            }
        }

        private static AudioCoordinatorSnapshotV2 CreateAudioSnapshot(
            ulong readyGen,
            ulong deviceGen,
            ulong played,
            AudioNativeMeterObservationV2 bgmMeter,
            AudioNativeMeterObservationV2 sfxMeter)
        {
            AudioCoordinatorQualificationStateV2 qual = null;
            if (bgmMeter != null || sfxMeter != null)
            {
                qual = new AudioCoordinatorQualificationStateV2
                {
                    Observation = new AudioNativeObservationV2(
                        valid: true,
                        bgmMeter: bgmMeter ?? AudioNativeMeterObservationV2.Empty,
                        sfxMeter: sfxMeter ?? AudioNativeMeterObservationV2.Empty,
                        cursorSeconds: 1f,
                        lengthSeconds: 10f,
                        cursorFrames: 48000,
                        lengthFrames: 480000,
                        playing: true,
                        decoderBackend: "builtin",
                        container: "wav",
                        codec: "pcm",
                        startCategory: AudioNativeV2.ResultOk,
                        sfxCounters: null)
                };
            }

            return new AudioCoordinatorSnapshotV2(
                status: AudioCoordinatorStatusV2.Ready,
                audioSessionId: "session-test",
                audioReadyGeneration: readyGen,
                deviceGeneration: deviceGen,
                normalizedBasePath: @"C:\fake",
                capabilityDigest: "digest",
                loaded: 120,
                failed: 1,
                overrides: 2,
                failureCategory: AudioNativeV2.ResultOk,
                messageKey: null,
                peakLeft: 0f,
                peakRight: 0f,
                cursorSeconds: 0f,
                lengthSeconds: 0f,
                bgmPlaying: true,
                decoderBackend: "builtin",
                preReadyDrops: 3,
                recoveryDrops: 4,
                staleGenerationDrops: 5,
                unknownIdCount: 6,
                throttledCount: 7,
                startFailureCount: 8,
                playedCount: played,
                sfxHandles: new Dictionary<string, int>(),
                qualification: qual);
        }
    }
}
