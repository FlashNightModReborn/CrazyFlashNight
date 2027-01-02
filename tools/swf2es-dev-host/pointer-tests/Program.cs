// Hidden HWNDs and a real two-process pipe. No game, WebView, OS input or save data.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Pipes;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using CF7Launcher.Guardian.WorldCompositor;

namespace CF7Launcher.Config { internal static class DevSwfBackend {
    public static bool Enabled => true;
    public static bool GpuRoot { get; set; }
} }
namespace CF7Launcher.Guardian.InputOwnership { internal enum PassiveFlashInputMode { Disabled } }
namespace CF7Launcher.Guardian { static class LogManager { internal static void Log(string line) => Console.WriteLine(line); } }

static class Probe
{
    static void Assert(bool ok, string reason) { if (!ok) throw new Exception(reason); }
    static void Until(Func<bool> done)
    {
        var t = Stopwatch.StartNew();
        do {
            Application.DoEvents();
            Thread.Sleep(2);
            if (t.Elapsed.TotalSeconds > 16) throw new TimeoutException("test timeout");
        } while (!done());
    }
    static T Wait<T>(Task<T> task) { Until(() => task.IsCompleted); return task.GetAwaiter().GetResult(); }
    static double Now() => Stopwatch.GetTimestamp() * 1000.0 / Stopwatch.Frequency;

    static void Child(int host, IntPtr owner, string mode)
    {
        var target = new NativeWindow();
        target.CreateHandle(mode == "root"
            ? new CreateParams { Style = unchecked((int)0x80000000), Width = 1024, Height = 576 }
            : new CreateParams { Parent = owner, Style = 0x40000000, Width = 1024, Height = 576 });
        using var ui = new Control();
        _ = ui.Handle;
        Console.WriteLine(target.Handle.ToInt64());
        if (Console.ReadLine() != "start") return;
        PointerReceiver r = null;
        string held = null, reset = null, session = null;
        long serial = 0;
        void Ack(string id, bool ok = true) =>
            r.TryHandleAck(JsonSerializer.Serialize(new { type = "cf7-pointer-ack", id, ok }));
        void OnPost(string json) {
            using var document = JsonDocument.Parse(json);
            var e = document.RootElement;
            string id = e.GetProperty("id").GetString();
            session ??= e.GetProperty("session").GetString();
            Assert(id.StartsWith(session + "-", StringComparison.Ordinal), "wrong session");
            long n = long.Parse(id.Substring(session.Length + 1));
            Assert(n > serial, "stale command");
            serial = n;
            if (mode == "root" && e.GetProperty("op").GetString() != "cancel") {
                int width = e.GetProperty("width").GetInt32(), height = e.GetProperty("height").GetInt32();
                if (width != 800 || height != 450)
                    throw new Exception($"Root dispatch read {width}x{height} instead of the guardian client");
                if (e.GetProperty("op").GetString() == "paint") {
                    r.TryHandleAck(JsonSerializer.Serialize(new { type="cf7-pointer-ack", id, ok=true,
                        pts=1000+n, width, height }));
                    return;
                }
            }
            int seq = e.GetProperty("seq").GetInt32();
            if (seq == 2 || seq == 3004) {
                if (mode == "declined") { Ack(id, false); return; }
                held = id;
                Console.WriteLine("held");
                return;
            }
            if (held != null && mode is "eof" or "timeout") {
                Assert(e.GetProperty("op").GetString() == "cancel" && e.GetProperty("epoch").GetInt32() == 2,
                    "missing recovery fence");
                reset = id;
                Ack(held); // must not satisfy the pending recovery
                Console.WriteLine("reset");
                return;
            }
            if (seq > 2) Console.WriteLine($"input {seq}");
            Ack(id);
        }
        r = new PointerReceiver(ui, host, OnPost, mode == "root");
        using (var wrong = new NamedPipeClientStream(".", $"CF7.DevPointer.{host}.{Environment.ProcessId}",
            PipeDirection.InOut, PipeOptions.Asynchronous)) {
            wrong.Connect(3000);
            try { Assert(Wait(wrong.ReadAsync(new byte[1], 0, 1)) == 0, "wrong client accepted"); }
            catch (IOException) { }
        }
        Console.WriteLine("ready");
        while (true) {
            string op = Wait(Task.Run(() => Console.ReadLine()));
            if (op == "restore") {
                r.Dispose();
                Thread.Sleep(120);
                r = new PointerReceiver(ui, host, OnPost);
                continue;
            }
            if (op == "ack") {
                Ack(reset ?? held);
                reset = held = null;
                continue;
            }
            if (op != "break") break;
            r.Dispose();
            Console.WriteLine("disconnected");
            if (mode == "late") Thread.Sleep(600);
            if (mode == "alive") Wait(Task.Run(() => Console.ReadLine()));
            break;
        }
        r.Dispose();
        target.DestroyHandle();
    }

    static void Run(IntPtr owner, string mode)
    {
        var start = new ProcessStartInfo(Environment.ProcessPath) {
            UseShellExecute = false, CreateNoWindow = true, WindowStyle = ProcessWindowStyle.Hidden,
            RedirectStandardInput = true, RedirectStandardOutput = true
        };
        start.ArgumentList.Add(Environment.ProcessId.ToString());
        start.ArgumentList.Add(owner.ToInt64().ToString());
        start.ArgumentList.Add(mode);
        using var child = Process.Start(start);
        string Line() => Wait(child.StandardOutput.ReadLineAsync());
        void End() { Until(() => child.HasExited); Assert(child.ExitCode == 0, "child failure"); }
        try {
            IntPtr target = new(long.Parse(Line()));
            using (var spoof = new NamedPipeServerStream($"CF7.DevPointer.{Environment.ProcessId}.{child.Id}",
                PipeDirection.InOut, 1, PipeTransmissionMode.Byte, PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly)) {
                _ = spoof.WaitForConnectionAsync();
                try { Wait(NativePointerBridge.Start(target, owner)); throw new Exception("wrong server accepted"); }
                catch (IOException x) when (x.Message.Contains("identity mismatch")) { }
            }
            child.StandardInput.WriteLine("start");
            Assert(Line() == "ready", "pipe startup failed");
            using var bridge = Wait(NativePointerBridge.Start(target, owner));
            if (mode == "prewarm") {
                // No inputs were ever queued. The old projector has already
                // exited when StopCapture asks to retire this silent prewarm.
                child.StandardInput.WriteLine("exit");
                End();
                Assert(Wait(bridge.CloseAsync()), "idle prewarm retirement failed");
                Assert(bridge.EndpointConsumedSeq == 0 && bridge.CancelAck == 0,
                    "phantom input during silent prewarm");
                Console.WriteLine("PASS prewarm");
                return;
            }
            PointerPostStatus Post(int seq, int message = 513, uint epoch = 1, int flags = 0) => bridge.Send(
                new PointerPacket(message, Point.Empty, Point.Empty, flags, 0, epoch, 1, 1, seq),
                new Point(9, 11));
            Assert(Post(1, 512) == PointerPostStatus.Posted, "first event rejected");
            Until(() => bridge.EndpointCompletedSeq == 1);
            if (mode is "eof" or "timeout" or "burst" or "fresh" or "root") {
                if (mode is "eof" or "timeout") {
                    Assert(Post(2) == PointerPostStatus.Posted && Line() == "held", "unknown down");
                    var released = bridge.BeginSemanticCancel();
                    Assert(Post(3, 513, 2) == PointerPostStatus.Posted && Post(4, 514, 2) == PointerPostStatus.Posted, "queue");
                    if (mode == "eof") child.StandardInput.WriteLine("restore");
                    Assert(Line() == "reset", "no recovery");
                    Thread.Sleep(100);
                    Assert(bridge.IsAlive && bridge.EndpointCompletedSeq == 1 && !released(), "late ack accepted");
                    Assert(Post(5, 512, 2) == PointerPostStatus.PostFailed, "recovery admitted input");
                    child.StandardInput.WriteLine("ack");
                    Until(released);
                    Assert(bridge.EndpointCompletedSeq == 1 && Post(6) == PointerPostStatus.BridgeClosed,
                        "stale epoch or credited click");
                    Assert(Post(7, 512, 2) == PointerPostStatus.Posted && Line() == "input 7", "old input replayed");
                    Until(() => bridge.EndpointCompletedSeq == 7);
                } else if (mode == "burst") {
                    Assert(Post(2) == PointerPostStatus.Posted && Line() == "held", "no down");
                    for (int i = 3; i <= 2002; i++)
                        Assert(Post(i, 512, 1, 1) == PointerPostStatus.Posted, "drag backlog");
                    Assert(Post(2003, 514) == PointerPostStatus.Posted, "up lost");
                    for (int i = 2004; i <= 3003; i++)
                        Assert(Post(i, 512) == PointerPostStatus.Posted, "hover backlog");
                    child.StandardInput.WriteLine("ack");
                    foreach (int seq in new[] { 2002, 2003, 3003 }) Assert(Line() == $"input {seq}", "edge order");
                    Until(() => bridge.EndpointCompletedSeq == 3003);
                    Assert(Post(3004) == PointerPostStatus.Posted && Line() == "held", "queue block");
                    for (int i = 3005; i <= 3067; i++)
                        Assert(Post(i, 522) == PointerPostStatus.Posted, "queue unexpectedly short");
                    Assert(Post(3068, 522) == PointerPostStatus.PostFailed && bridge.RaiseMinEpoch(1), "no release slot");
                    var released = bridge.BeginSemanticCancel();
                    Assert(!released(), "cancel prematurely committed");
                    child.StandardInput.WriteLine("ack");
                    Until(released);
                    Assert(bridge.EndpointCompletedSeq == 3004 && bridge.IsAlive, "queued wheel survived seal");
                }
                var t = Now();
                Assert(Wait(bridge.RepaintAsync(t, t + 2000, default)) >= t, "no repaint receipt");
                if (mode == "root") Assert(bridge.RootPaintPts > 1000, "root PTS missing");
                Assert(Wait(bridge.CloseAsync(true)) && !child.HasExited, "normal JS cancellation not committed");
                child.StandardInput.WriteLine("exit");
                End();
            } else if (mode == "declined") {
                Assert(Post(2) == PointerPostStatus.Posted, "no down");
                Until(() => !bridge.IsAlive);
                Assert(bridge.EndpointConsumedSeq == 1 && !Wait(bridge.CloseAsync()) && !child.HasExited,
                    "explicit decline or unconfirmed release accepted");
                child.StandardInput.WriteLine("exit");
                End();
            } else {
                Assert(Post(2) == PointerPostStatus.Posted && Line() == "held", "expected unacknowledged input");
                var cancelled = bridge.BeginSemanticCancel();
                Assert(!cancelled(), "invented cancel");
                child.StandardInput.WriteLine("break");
                Assert(Line() == "disconnected", "unexpected state");
                if (mode == "early") End();
                var closing = bridge.CloseAsync();
                Assert(ReferenceEquals(closing, bridge.CloseAsync()), "non-idempotent close");
                if (mode == "late") {
                    Thread.Sleep(80);
                    Assert(!child.HasExited && !closing.IsCompleted, "disconnection treated as exit");
                }
                bool expected = mode != "alive";
                Assert(Wait(closing) == expected && cancelled() == expected, "wrong retirement decision");
                Assert(bridge.EndpointConsumedSeq == 1 && bridge.EndpointCompletedSeq == 1
                    && bridge.CancelAck == 0, "disconnect credited unconsumed work");
                if (mode == "alive") {
                    Assert(!child.HasExited, "lost live negative control");
                    child.StandardInput.WriteLine("exit");
                }
                End();
            }
            Console.WriteLine("PASS " + mode);
        } finally { child.StandardInput.Close(); }
    }

    [STAThread]
    static void Main(string[] args)
    {
        if (args.Length == 1 && args[0] == "--gpu-root") {
            GpuRootChecks.Run();
            CF7Launcher.Config.DevSwfBackend.GpuRoot = true;
            using var root = new Form { FormBorderStyle=FormBorderStyle.None, ClientSize = new Size(800,450) };
            Run(root.Handle, "root");
            return;
        }
        if (args.Length != 0) { Child(int.Parse(args[0]), new IntPtr(long.Parse(args[1])), args[2]); return; }
        using var owner = new Form(); // creates an unshown HWND, no focus or input
        foreach (var mode in new[] { "eof", "timeout", "burst", "declined", "prewarm", "fresh", "early", "late", "alive" })
            Run(owner.Handle, mode);
        Console.WriteLine("PASS recovery, late ACK, burst, cancellation, refusal, retirement and PID checks");
    }
}
