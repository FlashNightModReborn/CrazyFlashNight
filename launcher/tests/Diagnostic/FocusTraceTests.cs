using System;
using System.Collections.Generic;
using System.Drawing;
using System.Linq;
using System.Diagnostics;
using System.Reflection;
using CF7Launcher.Diagnostic;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Diagnostic
{
    public sealed class FocusTraceTests : IDisposable
    {
        private readonly List<string> _batches = new List<string>();
        public FocusTraceTests() { FocusTrace.Start(_batches.Add, false); }
        public void Dispose() { FocusTrace.Stop(); }
        private JObject[] Read()
        {
            FocusTrace.Flush();
            return _batches.SelectMany(x => x.Split(new[] { Environment.NewLine }, StringSplitOptions.RemoveEmptyEntries))
                .Select(x => JObject.Parse(x.Substring("[FocusTrace] ".Length))).ToArray();
        }

        [Fact]
        public void DisabledPathDoesNotRecordOrTouchPayload()
        {
            FocusTrace.Stop();
            int count = _batches.Count;
            FocusTrace.Record("disabled", new ThrowingPayload());
            FocusTrace.Flush();
            Assert.Equal(count, _batches.Count);
        }

        private sealed class ThrowingPayload { public int Value => throw new InvalidOperationException(); }

        [Fact]
        public void QueueOverflowIsBoundedAndExplicitlyMarksLostEvidence()
        {
            for (int i = 0; i < FocusTrace.Capacity + 17; i++) FocusTrace.Record("edge");
            JObject[] rows = Read();
            Assert.Equal(FocusTrace.Capacity + 1, rows.Length);
            Assert.Equal("trace.dropped", (string)rows[0]["event"]);
            Assert.Equal(18, (int)rows[0]["count"]);
            Assert.Equal(FocusTrace.Capacity + 18, (int)rows.Last()["seq"]);
        }

        [Fact]
        public void SessionBudgetStopsObservationAndDoesNotResumeAfterDrain()
        {
            for (int i = 0; i < FocusTrace.EventBudget + 4; i++) FocusTrace.Record("edge");
            Assert.False(FocusTrace.Enabled);
            JObject[] rows = Read();
            Assert.Equal("trace.limit", (string)rows.Last()["event"]);
            int count = _batches.Count;
            FocusTrace.Record("later");
            FocusTrace.Flush();
            Assert.Equal(count, _batches.Count);
        }

        [Fact]
        public void BrokenPayloadOrSinkCannotThrowIntoInputHandler()
        {
            FocusTrace.Record("broken", new ThrowingPayload());
            FocusTrace.Start(_ => throw new InvalidOperationException(), false);
            FocusTrace.Record("input");
            FocusTrace.Flush();
            Assert.True(FocusTrace.Enabled);
        }

        [Fact]
        public void MouseMoveAndUnrelatedDesktopClicksAreExcludedAndSnapshotIsNotReceiverProof()
        {
            var point = new Point(150, 150);
            FocusTrace.SetTarget(new Rectangle(100, 100, 100, 100));
            FocusTrace.PhysicalEdge(0x0200, point, 0, 10, 7);
            FocusTrace.PhysicalEdge(0x0201, Point.Empty, 0, 11, 7);
            FocusTrace.PhysicalEdge(0x0202, Point.Empty, 0, 12, 7);
            FocusTrace.PhysicalEdge(0x0201, point, 1, 13, 7);
            string gesture = FocusTrace.HudDown(point, new IntPtr(123), "fixture");
            using (FocusTrace.UseGesture(gesture)) FocusTrace.Record("intent.created", new { intentId = "host.1" });
            FocusTrace.PhysicalEdge(0x0202, Point.Empty, 1, 14, 7);
            string unobserved = FocusTrace.HudDown(point, new IntPtr(123), "fixture");
            JObject[] rows = Read();
            Assert.Single(rows.Where(x => (string)x["event"] == "mouse.down"));
            JObject down = rows.First(x => (string)x["event"] == "mouse.down");
            Assert.True((bool)down["data"]["injected"]);
            Assert.Equal("unknown", (string)down["data"]["windows"]["actualExternalReceiver"]);
            Assert.Equal(gesture, (string)rows.Single(x => (string)x["event"] == "intent.created")["gesture"]);
            Assert.Equal("unobserved", (string)rows.Single(x => (string)x["gesture"] == unobserved)["data"]["correlation"]);
            Assert.Null(FocusTrace.Gesture);
        }

        [Fact]
        public void NativeHitQueriesAreBoundedAndDoNotConsumeHudCorrelation()
        {
            var point = new Point(150, 150);
            FocusTrace.SetTarget(new Rectangle(100, 100, 100, 100));
            string mouse = FocusTrace.PhysicalEdge(0x0201, point, 0, 10, 7);
            using (FocusTrace.ObserveSnapshot())
                Assert.False(FocusTrace.ShouldTraceNativeHitTest(point));
            Assert.False(FocusTrace.ShouldTraceNativeHitTest(new Point(151, 150)));
            for (int i = 0; i < 8; i++) Assert.True(FocusTrace.ShouldTraceNativeHitTest(point));
            Assert.False(FocusTrace.ShouldTraceNativeHitTest(point));
            FocusTrace.HudDown(point, new IntPtr(123), "fixture");
            Assert.Equal(mouse, (string)Read().Single(x => (string)x["event"] == "hud.down")["data"]["mouseId"]);
            FocusTrace.PhysicalEdge(0x0202, point, 0, 11, 7);
            Assert.Equal(mouse, FocusTrace.NativeMouseCandidate(point));
            // 有界历史保留旧手势：目标外按下不再抹除同点候选（迟到的原生消息仍能对上号）。
            FocusTrace.PhysicalEdge(0x0201, Point.Empty, 0, 12, 7);
            Assert.Equal(mouse, FocusTrace.NativeMouseCandidate(point));
            // 目标外按下只记上下文边沿事件，不产生 mouse.down 噪声。
            Assert.DoesNotContain(Read(), x => (string)x["event"] == "mouse.down"
                && (string)x["data"]["mouseId"] != mouse);
        }

        [Fact]
        public void OutsideRouteIdCorrelatesBothEdgesWithoutPromotingToHudClick()
        {
            FocusTrace.SetTarget(new Rectangle(100, 100, 100, 100));
            string id = FocusTrace.PhysicalEdge(0x201, Point.Empty, 0, 10, 1, includeOutsideRoute: true);
            Assert.NotNull(id);
            Assert.Equal(id, FocusTrace.PhysicalEdge(0x202, Point.Empty, 0, 11, 1, includeOutsideRoute: true));
            Assert.Null(FocusTrace.PhysicalEdge(0x201, Point.Empty, 0, 12, 1));
            Assert.Null(FocusTrace.PhysicalEdge(0x202, Point.Empty, 0, 13, 1));
            var rows = Read();
            Assert.Equal(2, rows.Count(x => (string)x["event"] == "mouse.edge" && (string)x["data"]["mouseId"] == id));
            Assert.DoesNotContain(rows, x => (string)x["event"] is "mouse.down" or "mouse.up");
        }

        [Fact]
        public void HookReturnAndBrokenHudSnapshotAreEvidenceOnly()
        {
            var point = new Point(150, 150);
            FocusTrace.SetTarget(new Rectangle(100, 100, 100, 100));
            var fakeHud = new IntPtr(123);
            FocusWindowSnapshot.RegisterHud(fakeHud, IntPtr.Zero,
                _ => throw new InvalidOperationException("fixture"));
            try
            {
                // 直接按 hwnd 取该实例 probe：抛错路径明确标 snapshot_failed。
                Assert.Equal("snapshot_failed",
                    (string)JObject.FromObject(FocusTrace.CaptureHudInput(fakeHud, point))["unavailable"]);
                string mouse = FocusTrace.PhysicalEdge(0x0201, point, 0, 10, 7);
                FocusTrace.HookChainResult(mouse, 0x0201, new IntPtr(1), Stopwatch.GetTimestamp());
                FocusTrace.HookChainResult(mouse, 0x0202, IntPtr.Zero, Stopwatch.GetTimestamp());
                JObject[] rows = Read();
                // 假 hwnd 通不过 IsWindow 校验被剔除：hook 路径标 unattributed，
                // 不冒认最后注册的 probe。
                Assert.Equal("unattributed",
                    (string)rows.Single(x => (string)x["event"] == "mouse.down")["data"]["hudInput"]["unavailable"]);
                JObject[] results = rows.Where(x => (string)x["event"] == "mouse.hook_chain_result").ToArray();
                Assert.True((bool)results[0]["data"]["suppressed"]);
                Assert.False((bool)results[1]["data"]["suppressed"]);
                Assert.DoesNotContain(rows, x => (string)x["event"] == "hud.down");
                FocusTrace.Stop();
                Assert.Null(FocusTrace.CaptureHudInput(fakeHud, point));
            }
            finally { FocusWindowSnapshot.UnregisterHud(fakeHud); }
        }

        [Fact]
        public void RollingCaptureKeepsOneSessionBeyondLegacyBudgetAndDeadline()
        {
            FocusTrace.Start(_batches.Add, false, true);
            _batches.Clear();
            string session = FocusTrace.Session;
            FocusTrace.SetDeadlineForTests(-1L);
            for (int i = 0; i < FocusTrace.EventBudget + 2; i++)
            {
                FocusTrace.Record("rolling.fixture");
                if (i % 100 == 0) FocusTrace.Flush();
            }
            FocusTrace.CaptureAs2LogBatch("[FocusTraceAS2] session=wrong seq=1 event=observe_ready");
            FocusTrace.CaptureAs2LogBatch("[FocusTraceAS2] session=" + session + " seq=1 event=observe_ready detail=rolling_host_retention");
            JObject[] rows = Read();
            Assert.True(FocusTrace.Enabled);
            Assert.Equal(session, FocusTrace.Session);
            Assert.DoesNotContain(rows, x => (string)x["event"] == "trace.limit");
            Assert.Single(rows, x => (string)x["event"] == "as2.observation");
        }
    }
}
