#nullable enable
using System;
using System.Buffers.Binary;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32.SafeHandles;

// Only the owning Core may send commands. The UI thread supplies a post
// delegate and passes messages from its trusted, top-level player document
// to TryHandleAck. The private stream has exactly one request in flight.
internal sealed class PointerReceiver : IDisposable
{
    private sealed record Pending(string Id, bool RootPaint, TaskCompletionSource<Reply> Receipt);
    internal readonly record struct Reply(byte Status, long Pts = 0, int Width = 0, int Height = 0)
    {
        internal static Reply Parse(JsonElement ack, bool rootPaint, long previous)
        {
            if (!ack.TryGetProperty("ok", out var ok) || ok.ValueKind != JsonValueKind.True)
                return default;
            if (!rootPaint) return new Reply(1);
            if (!ack.TryGetProperty("pts", out var p) || p.ValueKind != JsonValueKind.Number ||
                !p.TryGetInt64(out var pts) || pts <= previous || pts > 9007199254740991L ||
                !ack.TryGetProperty("width", out var w) || w.ValueKind != JsonValueKind.Number ||
                !w.TryGetInt32(out int width) || width is < 1 or > 8192 ||
                !ack.TryGetProperty("height", out var h) || h.ValueKind != JsonValueKind.Number ||
                !h.TryGetInt32(out int height) || height is < 1 or > 4608 ||
                Math.Abs(width * 9 - height * 16) > 16) return default;
            return new Reply(1, pts, width, height);
        }

        // Keep the old single status byte for input, cancellation and non-root
        // paint. A root paint has the same length even on decline or timeout.
        internal int Write(Span<byte> frame, bool rootPaint)
        {
            frame[0] = Status;
            if (!rootPaint) return 1;
            BinaryPrimitives.WriteInt64LittleEndian(frame[1..], Pts);
            BinaryPrimitives.WriteInt32LittleEndian(frame[9..], Width);
            BinaryPrimitives.WriteInt32LittleEndian(frame[13..], Height);
            return 17;
        }
    }
    private readonly Control _ui;
    private readonly int _parentId;
    private readonly Action<string> _post;
    private readonly bool _gpuRoot;
    private readonly bool _moveDown;
    private long _lastPaintPts;
    private readonly CancellationTokenSource _stop = new();
    private Pending? _pending;

    internal PointerReceiver(Control ui, int hostPid, Action<string> post, bool gpuRoot = false)
    {
        if (hostPid <= 0) throw new ArgumentOutOfRangeException(nameof(hostPid));
        if (!ui.IsHandleCreated || ui.InvokeRequired)
            throw new InvalidOperationException("Initialize pointer receiver on the projector UI thread");
        _parentId = hostPid;
        _ui = ui;
        _post = post;
        _gpuRoot = gpuRoot;
        _moveDown = gpuRoot && Environment.GetEnvironmentVariable("CF7_DEV_GPU_ROOT_PACE") == "fresh";
        _ = Task.Run(Listen);
    }

    private async Task Listen()
    {
        var token = _stop.Token;
        string name = $"CF7.DevPointer.{_parentId}.{Environment.ProcessId}";
        try {
            using var parent = Process.GetProcessById(_parentId);
            _ = parent.Handle; // retain this process instance for session renewal
            using var pipe = new NamedPipeServerStream(name, PipeDirection.InOut, 1, PipeTransmissionMode.Byte,
                PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly, 4096, 4096);
            while (!token.IsCancellationRequested && !parent.HasExited) {
                await pipe.WaitForConnectionAsync(token).ConfigureAwait(false);
                try {
                    if (!GetNamedPipeClientProcessId(pipe.SafePipeHandle, out uint peer)
                        || peer != _parentId || parent.HasExited) continue;
                    await Serve(pipe, token).ConfigureAwait(false);
                } catch (EndOfStreamException) { /* normal retirement */ }
                catch (Exception error) when (!token.IsCancellationRequested) {
                    Trace.WriteLine("Developer pointer session ended: " + error.GetType().Name);
                } finally {
                    Interlocked.Exchange(ref _pending, null)?.Receipt.TrySetCanceled();
                    // A client EOF marks the stream Broken (IsConnected=false).
                    // Disconnect even then before waiting for the next epoch.
                    pipe.Disconnect();
                }
            }
        } catch (OperationCanceledException) when (token.IsCancellationRequested) { }
        catch (Exception error) {
            Trace.WriteLine("Developer pointer service ended: " + error.GetType().Name);
        }
    }

    private async Task Serve(NamedPipeServerStream pipe, CancellationToken token)
    {
        byte[] frame = new byte[4096];
        bool requireCancel = true;
        while (!token.IsCancellationRequested) {
            await pipe.ReadExactlyAsync(frame.AsMemory(0, 4), token).ConfigureAwait(false);
            int size = BinaryPrimitives.ReadInt32LittleEndian(frame);
            if (size is < 1 or > 4096) throw new InvalidDataException("Invalid pointer frame length");
            await pipe.ReadExactlyAsync(frame.AsMemory(0, size), token).ConfigureAwait(false);
            string raw = Encoding.UTF8.GetString(frame, 0, size);
            using var doc = JsonDocument.Parse(raw);
            var body = doc.RootElement;
            string? op = body.GetProperty("op").GetString();
            if (body.GetProperty("type").GetString() != "cf7-pointer"
                || (op is not ("cancel" or "input" or "paint") && !(_moveDown && op == "move-down"))
                || (requireCancel && op != "cancel")
                || body.GetProperty("id").GetString() is not { Length: > 0 and < 64 } id)
                throw new InvalidDataException("Invalid pointer command");
            var pending = new Pending(id, _gpuRoot && op == "paint",
                new(TaskCreationOptions.RunContinuationsAsynchronously));
            Volatile.Write(ref _pending, pending);
            _ui.BeginInvoke((Action)(() => {
                if (token.IsCancellationRequested || !ReferenceEquals(Volatile.Read(ref _pending), pending)) return;
                try { _post(raw); }
                catch (Exception ex) { pending.Receipt.TrySetException(ex); }
            }));
            Reply reply;
            try {
                // An admitted root can retain a world during a transient VM stall.
                // Wait only for the ordered cancellation. Never retry unknown input.
                int seconds = _gpuRoot && op == "cancel" ? 18 : 4;
                reply = await pending.Receipt.Task.WaitAsync(TimeSpan.FromSeconds(seconds), token).ConfigureAwait(false);
            } catch (TimeoutException) {
                // Delivery is unknown. Keep the authenticated pipe, but require
                // a new, independently acknowledged release before any input.
                reply = new Reply(2);
            } finally {
                Interlocked.CompareExchange(ref _pending, null, pending);
            }
            requireCancel = reply.Status != 1;
            int length = reply.Write(frame, pending.RootPaint);
            await pipe.WriteAsync(frame.AsMemory(0, length), token).ConfigureAwait(false);
        }
    }

    private const int MaxAckChars = 512;
    internal bool TryHandleAck(string raw)
    {
        if (string.IsNullOrEmpty(raw) || raw.Length > MaxAckChars) return false;
        try {
            using var doc = JsonDocument.Parse(raw);
            return TryHandleParsedAck(doc.RootElement, raw.Length);
        } catch (JsonException) { return false; }
    }

    internal bool TryHandleParsedAck(JsonElement ack, int rawLength)
    {
        if (rawLength is < 1 or > MaxAckChars || ack.ValueKind != JsonValueKind.Object
            || !ack.TryGetProperty("type", out var kind) || kind.ValueKind != JsonValueKind.String
            || kind.GetString() != "cf7-pointer-ack") return false;
        var pending = Volatile.Read(ref _pending);
        if (pending != null && ack.TryGetProperty("id", out var id) && id.ValueKind == JsonValueKind.String
            && id.GetString() == pending.Id) {
            var reply = Reply.Parse(ack, pending.RootPaint, _lastPaintPts);
            if (pending.Receipt.TrySetResult(reply) && reply.Status == 1 && pending.RootPaint)
                _lastPaintPts = reply.Pts;
        }
        return true; // stale/duplicate acknowledgements never enter the socket dispatcher
    }

    public void Dispose() => _stop.Cancel();

    [DllImport("kernel32.dll")] private static extern bool GetNamedPipeClientProcessId(SafePipeHandle pipe, out uint pid);
}
