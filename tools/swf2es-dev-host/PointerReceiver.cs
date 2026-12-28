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
    private sealed record Pending(string Id, TaskCompletionSource<bool> Receipt);
    private readonly Control _ui;
    private readonly int _parentId;
    private readonly Action<string> _post;
    private readonly CancellationTokenSource _stop = new();
    private Pending? _pending;

    internal PointerReceiver(Control ui, int hostPid, Action<string> post)
    {
        if (hostPid <= 0) throw new ArgumentOutOfRangeException(nameof(hostPid));
        if (!ui.IsHandleCreated || ui.InvokeRequired)
            throw new InvalidOperationException("Initialize pointer receiver on the projector UI thread");
        _parentId = hostPid;
        _ui = ui;
        _post = post;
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
                || op is not ("cancel" or "input" or "paint") || (requireCancel && op != "cancel")
                || body.GetProperty("id").GetString() is not { Length: > 0 and < 64 } id)
                throw new InvalidDataException("Invalid pointer command");
            var pending = new Pending(id, new(TaskCreationOptions.RunContinuationsAsynchronously));
            Volatile.Write(ref _pending, pending);
            _ui.BeginInvoke((Action)(() => {
                if (token.IsCancellationRequested || !ReferenceEquals(Volatile.Read(ref _pending), pending)) return;
                try { _post(raw); }
                catch (Exception ex) { pending.Receipt.TrySetException(ex); }
            }));
            try {
                bool ok = await pending.Receipt.Task.WaitAsync(TimeSpan.FromSeconds(4), token).ConfigureAwait(false);
                frame[0] = ok ? (byte)1 : (byte)0;
            } catch (TimeoutException) {
                // Delivery is unknown. Keep the authenticated pipe, but require
                // a new, independently acknowledged release before any input.
                frame[0] = 2;
            } finally {
                Interlocked.CompareExchange(ref _pending, null, pending);
            }
            requireCancel = frame[0] != 1;
            await pipe.WriteAsync(frame.AsMemory(0, 1), token).ConfigureAwait(false);
        }
    }

    internal bool TryHandleAck(string raw)
    {
        if (string.IsNullOrEmpty(raw) || raw.Length > 512) return false;
        try {
            using var doc = JsonDocument.Parse(raw);
            var ack = doc.RootElement;
            if (ack.ValueKind != JsonValueKind.Object || !ack.TryGetProperty("type", out var kind)
                || kind.ValueKind != JsonValueKind.String || kind.GetString() != "cf7-pointer-ack") return false;
            var pending = Volatile.Read(ref _pending);
            if (pending != null && ack.TryGetProperty("id", out var id) && id.ValueKind == JsonValueKind.String
                && id.GetString() == pending.Id)
                pending.Receipt.TrySetResult(ack.TryGetProperty("ok", out var ok) && ok.ValueKind == JsonValueKind.True);
            return true; // stale/duplicate acknowledgements never enter the socket dispatcher
        } catch (JsonException) { return false; }
    }

    public void Dispose() => _stop.Cancel();

    [DllImport("kernel32.dll")] private static extern bool GetNamedPipeClientProcessId(SafePipeHandle pipe, out uint pid);
}
