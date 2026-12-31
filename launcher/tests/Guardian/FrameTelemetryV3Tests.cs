using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using CF7Launcher.Bus;
using CF7Launcher.Config;
using CF7Launcher.Guardian;
using CF7Launcher.Tasks;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Guardian
{
    public sealed class FrameTelemetryV3Tests
    {
        private sealed class AllowAllPeerAuthority : IXmlSocketPeerAuthority
        {
            public bool TryAuthorize(TcpClient client, out string reason)
            {
                reason = null;
                return true;
            }
        }

        private static string CreateRoot()
        {
            string root = Path.Combine(
                Path.GetTempPath(),
                "cf7-frame-telemetry-v3-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(root);
            return root;
        }

        private static string[] ReadLinesShared(string path)
        {
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read,
                FileShare.ReadWrite | FileShare.Delete);
            using var reader = new StreamReader(stream, Encoding.UTF8);
            var lines = new List<string>();
            while (!reader.EndOfStream) lines.Add(reader.ReadLine());
            return lines.ToArray();
        }

        private static string[] BuildV3(
            int scene = 1,
            int frames = 15,
            int durationMs = 500,
            int longFrames = 1,
            int maxMs = 210,
            long seq = 1,
            long cmd = 0,
            long as2Frame = 4201,
            long as2Timer = 51200,
            int task = 12,
            int unitsNav = 130,
            int sceneWave = 18,
            int between = 4,
            int fxFlush = 16,
            int renderIdle = 30)
        {
            return new[]
            {
                "30", "6", "0", scene.ToString(), "v3",
                frames.ToString(), durationMs.ToString(), longFrames.ToString(), maxMs.ToString(),
                "MEDIUM", "MEDIUM", "0", "0", seq.ToString(), cmd.ToString(),
                as2Frame.ToString(), as2Timer.ToString(),
                task.ToString(), unitsNav.ToString(), sceneWave.ToString(),
                between.ToString(), fxFlush.ToString(), renderIdle.ToString()
            };
        }

        private static string[] BuildV2(int scene = 1, long seq = 2, int maxMs = 34)
        {
            return new[]
            {
                "30", "6", "0", scene.ToString(), "v2",
                "15", "500", "0", maxMs.ToString(),
                "MEDIUM", "MEDIUM", "0", "0", seq.ToString(), "0"
            };
        }

        [Fact]
        public void TryParseTelemetry_SupportsV2AndV3WhilePreservingV1Rejection()
        {
            // Legacy v1 remains rejected
            Assert.False(RenderSample.TryParseTelemetry("30|6|0|1".Split('|'), out var v1, out string v1Reason));
            Assert.Null(v1);
            Assert.Equal("invalid_shape", v1Reason);

            // Standard 15-field v2 parses cleanly with null breakdown
            Assert.True(RenderSample.TryParse(BuildV2(), out var v2));
            Assert.False(v2.HasBreakdown);
            Assert.Null(v2.Breakdown);

            // Valid 23-field v3 parses cleanly with exact 6-bucket breakdown
            string[] v3Parts = BuildV3();
            Assert.True(RenderSample.TryParse(v3Parts, out var v3));
            Assert.True(v3.HasBreakdown);
            As2FrameBreakdown bd = v3.Breakdown.Value;
            Assert.Equal(4201L, bd.As2CurrentFrame);
            Assert.Equal(51200L, bd.As2TimerMs);
            Assert.Equal(12, bd.WorstTaskMs);
            Assert.Equal(130, bd.WorstUnitsNavMs);
            Assert.Equal(18, bd.WorstSceneWaveMs);
            Assert.Equal(4, bd.WorstBetweenMs);
            Assert.Equal(16, bd.WorstFxFlushMs);
            Assert.Equal(30, bd.WorstRenderIdleMs);
            Assert.Equal("as2_server_current_frame", As2FrameBreakdown.FrameDomain);

            // Zero maxFrameMs with all-zero buckets is valid
            string[] zeroV3 = BuildV3(longFrames: 0, maxMs: 0, task: 0, unitsNav: 0, sceneWave: 0,
                between: 0, fxFlush: 0, renderIdle: 0);
            Assert.True(RenderSample.TryParse(zeroV3, out var z));
            Assert.True(z.HasBreakdown);
            Assert.Equal(0, z.MaxFrameMs);

            // High-rate v3 (>120fps) retains structural parse but is rejected by RenderSample.TryParse
            string[] fastV3 = BuildV3(frames: 61, durationMs: 500, longFrames: 0, maxMs: 10,
                task: 2, unitsNav: 3, sceneWave: 1, between: 1, fxFlush: 1, renderIdle: 2);
            Assert.True(RenderSample.TryParseTelemetry(fastV3, out var fastSample, out string fastReason));
            Assert.Null(fastReason);
            Assert.True(fastSample.HasBreakdown);
            Assert.False(RenderSample.TryParse(fastV3, out _));
        }

        [Fact]
        public void TryParseTelemetry_RejectsMalformedV3AndBucketSumMismatchAndInt32Overflow()
        {
            // Sum mismatch: sum=209 != max=210
            Assert.False(RenderSample.TryParseTelemetry(BuildV3(renderIdle: 29), out _, out _));
            // Sum mismatch: sum=211 != max=210
            Assert.False(RenderSample.TryParseTelemetry(BuildV3(renderIdle: 31), out _, out _));

            // Wide 64-bit sum guard: int.MaxValue + int.MaxValue + 212 wraps to 210 in unchecked 32-bit int!
            string[] overflowAttack = BuildV3(
                maxMs: 210,
                task: int.MaxValue,
                unitsNav: int.MaxValue,
                sceneWave: 212,
                between: 0,
                fxFlush: 0,
                renderIdle: 0);
            Assert.False(RenderSample.TryParseTelemetry(overflowAttack, out _, out _));

            // Wrong version/length pairings
            string[] v2With23 = BuildV3();
            v2With23[4] = "v2";
            Assert.False(RenderSample.TryParseTelemetry(v2With23, out _, out _));

            string[] v3With15 = BuildV2();
            v3With15[4] = "v3";
            Assert.False(RenderSample.TryParseTelemetry(v3With15, out _, out _));

            // Negative / non-integer / NaN / whitespace fields
            string[] negFrame = BuildV3();
            negFrame[15] = "-1";
            Assert.False(RenderSample.TryParseTelemetry(negFrame, out _, out _));

            string[] floatBucket = BuildV3();
            floatBucket[17] = "12.0";
            Assert.False(RenderSample.TryParseTelemetry(floatBucket, out _, out _));

            string[] nanTimer = BuildV3();
            nanTimer[16] = "NaN";
            Assert.False(RenderSample.TryParseTelemetry(nanTimer, out _, out _));

            string[] spaced = BuildV3();
            spaced[22] = " 30";
            Assert.False(RenderSample.TryParseTelemetry(spaced, out _, out _));
        }

        [Fact]
        public void FpsRingBuffer_BindsAs2SampleFrameAndClearsOnFallbackResetAndDisconnect()
        {
            double now = 0;
            var buffer = new FpsRingBuffer(16, () => now);
            buffer.NotifyConnectionReady(1);

            long ord1 = buffer.ObserveFrameIngress(1, out double t1);
            Assert.True(RenderSample.TryParse(BuildV3(scene: 2, seq: 10, as2Frame: 7777, as2Timer: 90000), out var s1));
            Assert.True(buffer.TryRecordSourceSample(s1, 1, ord1, t1, true, null, out _));
            var snap1 = buffer.CapturePerfTelemetry(new PerfTransportSnapshot(1, 10, 5, true));
            Assert.Equal(7777L, snap1.As2SampleFrame);
            Assert.Equal(90000L, snap1.As2TimerMs);

            // Duplicate sequence does not mutate As2SampleFrame
            long ordDup = buffer.ObserveFrameIngress(1, out double tDup);
            Assert.True(RenderSample.TryParse(BuildV3(scene: 2, seq: 10, as2Frame: 9999), out var sDup));
            Assert.False(buffer.TryRecordSourceSample(sDup, 1, ordDup, tDup, true, null, out _));
            Assert.Equal(7777L, buffer.CapturePerfTelemetry(new PerfTransportSnapshot(1, 11, 5, true)).As2SampleFrame);

            // v2 fallback clears As2SampleFrame immediately (no stale frame carry-over)
            long ord2 = buffer.ObserveFrameIngress(1, out double t2);
            Assert.True(RenderSample.TryParse(BuildV2(scene: 2, seq: 11), out var s2));
            Assert.True(buffer.TryRecordSourceSample(s2, 1, ord2, t2, true, null, out _));
            var snap2 = buffer.CapturePerfTelemetry(new PerfTransportSnapshot(1, 12, 5, true));
            Assert.Null(snap2.As2SampleFrame);
            Assert.Null(snap2.As2TimerMs);

            // Re-establish v3 then test NotifySceneReset clears As2SampleFrame
            long ord3 = buffer.ObserveFrameIngress(1, out double t3);
            Assert.True(RenderSample.TryParse(BuildV3(scene: 2, seq: 12, as2Frame: 8888), out var s3));
            Assert.True(buffer.TryRecordSourceSample(s3, 1, ord3, t3, true, null, out _));
            Assert.Equal(8888L, buffer.CapturePerfTelemetry(new PerfTransportSnapshot(1, 13, 5, true)).As2SampleFrame);
            buffer.NotifySceneReset();
            Assert.Null(buffer.CapturePerfTelemetry(new PerfTransportSnapshot(1, 13, 5, true)).As2SampleFrame);

            // New scene v3 then NotifyConnectionDisconnected clears As2SampleFrame
            long ord4 = buffer.ObserveFrameIngress(1, out double t4);
            Assert.True(RenderSample.TryParse(BuildV3(scene: 3, seq: 1, as2Frame: 9100), out var s4));
            Assert.True(buffer.TryRecordSourceSample(s4, 1, ord4, t4, true, null, out _));
            Assert.Equal(9100L, buffer.CapturePerfTelemetry(new PerfTransportSnapshot(1, 14, 5, true)).As2SampleFrame);
            buffer.NotifyConnectionDisconnected(1);
            Assert.Null(buffer.CapturePerfTelemetry(new PerfTransportSnapshot(1, 14, 5, false)).As2SampleFrame);
        }

        [Fact]
        public void FrameTask_PushesGenerationFencedPv3HandshakeOnClientReady()
        {
            var router = new MessageRouter();
            using var server = new XmlSocketServer(router, new AllowAllPeerAuthority());
            var task = new FrameTask(null, null);
            var readyGenerations = new List<int>();
            using var gen1Ready = new ManualResetEventSlim(false);
            using var gen2Ready = new ManualResetEventSlim(false);

            server.OnClientReadyForGeneration += gen =>
            {
                lock (readyGenerations) readyGenerations.Add(gen);
                if (gen == 1) gen1Ready.Set();
                if (gen == 2) gen2Ready.Set();
            };
            task.SetSocket(server);
            server.SetFrameHandler(task);
            Assert.True(server.Start(0));

            try
            {
                // Generation 1 client connects and sends first business frame
                using (var client1 = new TcpClient())
                {
                    client1.Connect(IPAddress.Loopback, server.Port);
                    client1.ReceiveTimeout = 3000;
                    NetworkStream stream1 = client1.GetStream();
                    byte[] frameBytes = Encoding.UTF8.GetBytes("F0|0|1\x01\0");
                    stream1.Write(frameBytes, 0, frameBytes.Length);
                    stream1.Flush();

                    Assert.True(gen1Ready.Wait(TimeSpan.FromSeconds(3)));
                    string[] msgs1 = ReadNullTerminatedMessages(stream1, expectedToken: "Pv3", timeoutMs: 3000);
                    Assert.Contains("Pv3", msgs1);

                    // Generation 2 replacement client connects and receives its own Pv3
                    using (var client2 = new TcpClient())
                    {
                        client2.Connect(IPAddress.Loopback, server.Port);
                        client2.ReceiveTimeout = 3000;
                        NetworkStream stream2 = client2.GetStream();
                        stream2.Write(frameBytes, 0, frameBytes.Length);
                        stream2.Flush();

                        Assert.True(gen2Ready.Wait(TimeSpan.FromSeconds(3)));
                        string[] msgs2 = ReadNullTerminatedMessages(stream2, expectedToken: "Pv3", timeoutMs: 3000);
                        Assert.Contains("Pv3", msgs2);

                        // Stale generation 1 send must be dropped by TrySendIfGen
                        Assert.False(server.TrySendIfGen("Pv3\0", 1));
                    }
                }
            }
            finally
            {
                task.Stop();
            }
        }

        [Fact]
        public void PerfDecisionEngine_EmitsRenderSampleAs2BreakdownAndPerfSampleAs2FrameToJsonlV2()
        {
            string root = CreateRoot();
            var task = new FrameTask(null, null);
            try
            {
                double now = 1000;
                DateTime utc = new DateTime(2026, 12, 31, 7, 0, 0, DateTimeKind.Utc);
                LogManager.InitFileLog(root, () => utc, () => now);
                string sessionPath = LogManager.PerfSessionLogPath;

                var activation = new AppActivationState();
                var engine = new PerfDecisionEngine(task.FpsBuffer, null) { IsActive = true };
                engine.SetActivationState(activation);
                engine.ConfigureRenderSchedule(
                    new RenderScheduleSettings(),
                    (_, __) => { },
                    () => true,
                    () => 1080,
                    PerformancePolicy.Default,
                    _ => { },
                    () => now);
                task.SetDecisionEngine(engine);

                // 1) Feed valid v3 sample
                string v3Wire = string.Join("|", BuildV3(
                    scene: 1, frames: 15, durationMs: 500, longFrames: 1, maxMs: 210,
                    seq: 1, cmd: 0, as2Frame: 4201, as2Timer: 51200,
                    task: 12, unitsNav: 130, sceneWave: 18, between: 4, fxFlush: 16, renderIdle: 30));
                task.HandleRaw("0|0|1", "", v3Wire, null, null, 1);
                task.SamplePerfTelemetryForTests();

                // 2) Feed v2 fallback sample
                now += 500;
                string v2Wire = string.Join("|", BuildV2(scene: 1, seq: 2, maxMs: 34));
                task.HandleRaw("0|0|1", "", v2Wire, null, null, 1);
                task.SamplePerfTelemetryForTests();

                task.Stop();
                LogManager.Shutdown();

                List<JObject> events = ReadLinesShared(sessionPath)
                    .Where(l => !string.IsNullOrEmpty(l))
                    .Select(JObject.Parse)
                    .ToList();

                JObject[] renderSamples = events
                    .Where(e => e.Value<string>("event") == "render_sample")
                    .ToArray();
                Assert.Equal(2, renderSamples.Length);

                // First render_sample has canonical Wave 2 as2Breakdown matching tools/profile-analyze/lib/stats.mjs
                JObject bd = renderSamples[0]["as2Breakdown"] as JObject;
                Assert.NotNull(bd);
                Assert.Equal(4201L, bd.Value<long>("as2CurrentFrame"));
                Assert.Equal(51200L, bd.Value<long>("as2TimerMs"));
                Assert.Equal("as2_server_current_frame", bd.Value<string>("frameDomain"));
                Assert.Equal(12, bd.Value<int>("worstTaskMs"));
                Assert.Equal(130, bd.Value<int>("worstUnitsNavMs"));
                Assert.Equal(18, bd.Value<int>("worstSceneWaveMs"));
                Assert.Equal(4, bd.Value<int>("worstBetweenMs"));
                Assert.Equal(16, bd.Value<int>("worstFxFlushMs"));
                Assert.Equal(30, bd.Value<int>("worstRenderIdleMs"));
                Assert.Equal(renderSamples[0].Value<int>("maxFrameMs"),
                    bd.Value<int>("worstTaskMs") + bd.Value<int>("worstUnitsNavMs")
                    + bd.Value<int>("worstSceneWaveMs") + bd.Value<int>("worstBetweenMs")
                    + bd.Value<int>("worstFxFlushMs") + bd.Value<int>("worstRenderIdleMs"));

                // Second render_sample (v2 fallback) emits null as2Breakdown
                Assert.Equal(JTokenType.Null, renderSamples[1]["as2Breakdown"].Type);

                // perf_sample tracks as2SampleFrame & sourceFrameAvailable and clears on v2 fallback
                JObject[] perfSamples = events
                    .Where(e => e.Value<string>("event") == "perf_sample")
                    .ToArray();
                Assert.Equal(2, perfSamples.Length);
                Assert.True(perfSamples[0].Value<bool>("sourceFrameAvailable"));
                Assert.Equal(4201L, perfSamples[0].Value<long>("as2SampleFrame"));
                Assert.False(perfSamples[1].Value<bool>("sourceFrameAvailable"));
                Assert.Equal(JTokenType.Null, perfSamples[1]["as2SampleFrame"].Type);
            }
            finally
            {
                task.Stop();
                LogManager.Shutdown();
                try { Directory.Delete(root, true); } catch { }
            }
        }

        private static string[] ReadNullTerminatedMessages(NetworkStream stream, string expectedToken, int timeoutMs)
        {
            var messages = new List<string>();
            var pending = new MemoryStream();
            var buf = new byte[1024];
            DateTime deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);

            while (DateTime.UtcNow < deadline)
            {
                int read;
                try
                {
                    read = stream.Read(buf, 0, buf.Length);
                }
                catch (IOException)
                {
                    break;
                }
                if (read <= 0) break;
                int start = 0;
                for (int i = 0; i < read; i++)
                {
                    if (buf[i] != 0) continue;
                    if (i > start) pending.Write(buf, start, i - start);
                    string msg = Encoding.UTF8.GetString(pending.GetBuffer(), 0, (int)pending.Length);
                    pending.SetLength(0);
                    messages.Add(msg);
                    if (msg == expectedToken) return messages.ToArray();
                    start = i + 1;
                }
                if (start < read) pending.Write(buf, start, read - start);
            }
            return messages.ToArray();
        }
    }
}
