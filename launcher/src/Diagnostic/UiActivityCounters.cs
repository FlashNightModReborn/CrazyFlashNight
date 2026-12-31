using System.Threading;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Diagnostic
{
    /// <summary>
    /// Lock-free UI-thread silent activity counters read by UiFreezeProbe during anomalies.
    /// Zero locks and zero PerfTrace contention on hot WinForms/WebView2 paths.
    /// </summary>
    internal static class UiActivityCounters
    {
        private static long _webMessageViewportMetrics;
        private static long _webMessageCursorFeedback;
        private static long _webMessageInteractiveRect;
        private static long _webMessageOther;
        private static long _webOverlayWmPaint;
        private static long _webOverlayBeginInvoke;
        private static long _compositorTicks;

        internal static void IncWebMessageViewportMetrics() => Interlocked.Increment(ref _webMessageViewportMetrics);
        internal static void IncWebMessageCursorFeedback() => Interlocked.Increment(ref _webMessageCursorFeedback);
        internal static void IncWebMessageInteractiveRect() => Interlocked.Increment(ref _webMessageInteractiveRect);
        internal static void IncWebMessageOther() => Interlocked.Increment(ref _webMessageOther);
        internal static void IncWebOverlayWmPaint() => Interlocked.Increment(ref _webOverlayWmPaint);
        internal static void IncWebOverlayBeginInvoke() => Interlocked.Increment(ref _webOverlayBeginInvoke);
        internal static void IncCompositorTicks() => Interlocked.Increment(ref _compositorTicks);

        internal readonly struct CounterSnapshot
        {
            internal readonly long WebMessageViewportMetrics;
            internal readonly long WebMessageCursorFeedback;
            internal readonly long WebMessageInteractiveRect;
            internal readonly long WebMessageOther;
            internal readonly long WebOverlayWmPaint;
            internal readonly long WebOverlayBeginInvoke;
            internal readonly long CompositorTicks;

            internal CounterSnapshot(
                long webMessageViewportMetrics,
                long webMessageCursorFeedback,
                long webMessageInteractiveRect,
                long webMessageOther,
                long webOverlayWmPaint,
                long webOverlayBeginInvoke,
                long compositorTicks)
            {
                WebMessageViewportMetrics = webMessageViewportMetrics;
                WebMessageCursorFeedback = webMessageCursorFeedback;
                WebMessageInteractiveRect = webMessageInteractiveRect;
                WebMessageOther = webMessageOther;
                WebOverlayWmPaint = webOverlayWmPaint;
                WebOverlayBeginInvoke = webOverlayBeginInvoke;
                CompositorTicks = compositorTicks;
            }

            internal CounterSnapshot DeltaSince(CounterSnapshot prior)
            {
                return new CounterSnapshot(
                    WebMessageViewportMetrics - prior.WebMessageViewportMetrics,
                    WebMessageCursorFeedback - prior.WebMessageCursorFeedback,
                    WebMessageInteractiveRect - prior.WebMessageInteractiveRect,
                    WebMessageOther - prior.WebMessageOther,
                    WebOverlayWmPaint - prior.WebOverlayWmPaint,
                    WebOverlayBeginInvoke - prior.WebOverlayBeginInvoke,
                    CompositorTicks - prior.CompositorTicks);
            }

            internal JObject ToJson()
            {
                return new JObject
                {
                    ["webMsgViewportMetrics"] = WebMessageViewportMetrics,
                    ["webMsgCursorFeedback"] = WebMessageCursorFeedback,
                    ["webMsgInteractiveRect"] = WebMessageInteractiveRect,
                    ["webMsgOther"] = WebMessageOther,
                    ["webOverlayWmPaint"] = WebOverlayWmPaint,
                    ["webOverlayBeginInvoke"] = WebOverlayBeginInvoke,
                    ["compositorTicks"] = CompositorTicks
                };
            }
        }

        internal static CounterSnapshot Snapshot()
        {
            return new CounterSnapshot(
                Interlocked.Read(ref _webMessageViewportMetrics),
                Interlocked.Read(ref _webMessageCursorFeedback),
                Interlocked.Read(ref _webMessageInteractiveRect),
                Interlocked.Read(ref _webMessageOther),
                Interlocked.Read(ref _webOverlayWmPaint),
                Interlocked.Read(ref _webOverlayBeginInvoke),
                Interlocked.Read(ref _compositorTicks));
        }
    }
}
