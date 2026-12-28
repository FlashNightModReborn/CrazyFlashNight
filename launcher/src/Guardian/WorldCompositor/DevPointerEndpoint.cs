using System;
using System.Buffers.Binary;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Win32.SafeHandles;

namespace CF7Launcher.Guardian.WorldCompositor;

// Private developer projector transport. No UI or hook callback waits for JS.
// There is at most one dispatched message per connection. A cancel seals the
// host queue immediately, but is committed only after the player has released.
internal sealed class DevPointerEndpoint : IWorldPointerSink
{
    private sealed record Work(string Op, uint Epoch, long Seq = 0, int Ticket = 0,
        int Message = 0, int Flags = 0, uint Data = 0, int X = 0, int Y = 0,
        int Width = 0, int Height = 0, TaskCompletionSource<double> Paint = null,
        CancellationToken Target = default, bool Last = false, uint Geometry = 0,
        uint Gesture = 0, double Deadline = double.PositiveInfinity, int RenderHeight = 0);

    private const int Capacity = 64;
    private readonly List<Work> _queue = new(Capacity);
    private readonly SemaphoreSlim _wake = new(0, 1);
    private readonly object _gate = new();
    private NamedPipeClientStream _pipe;
    private readonly IntPtr _window, _owner;
    private readonly uint _pid;
    private readonly string _session;
    private readonly TaskCompletionSource<bool> _closed = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private SafeProcessHandle _projector;
    private Task<bool> _retirement;
    private volatile bool _retired;
    private uint _floor = 1, _issued;
    private long _sent, _consumed, _serial;
    private int _ticket, _ack;
    private bool _closing;
    private CancellationTokenSource _recovery;
    internal bool IsAlive { get { lock (_gate) return !_closing && OwnsWindow(); } }
    internal int CancelAck => Volatile.Read(ref _ack);
    public long EndpointConsumedSeq => Interlocked.Read(ref _consumed);

    private DevPointerEndpoint(IntPtr source, uint pid, ulong session)
    {
        _window = source;
        _owner = GetAncestor(source, 2);
        _pid = pid;
        _session = session.ToString("X16", CultureInfo.InvariantCulture);
    }

    private bool SameProjector() => OwnsWindow() && GetAncestor(_window, 2) == _owner
        && GetWindowThreadProcessId(_owner, out uint ownerPid) != 0 && ownerPid == Environment.ProcessId
        && WaitForSingleObject(_projector, 0) == 258 /* WAIT_TIMEOUT */;

    private async Task OpenPipe(int timeout, CancellationToken token)
    {
        _pipe = new NamedPipeClientStream(".", $"CF7.DevPointer.{Environment.ProcessId}.{_pid}",
            PipeDirection.InOut, PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly,
            TokenImpersonationLevel.Identification);
        await _pipe.ConnectAsync(timeout, token).ConfigureAwait(false);
        if (!GetNamedPipeServerProcessId(_pipe.SafePipeHandle, out uint peer)
            || peer != _pid || !SameProjector())
            throw new IOException("Developer pointer server identity mismatch");
    }

    internal static async Task<DevPointerEndpoint> Connect(IntPtr source, uint pid, ulong session)
    {
        var endpoint = new DevPointerEndpoint(source, pid, session);
        try {
            // Pin this process instance before checking the pipe and HWND. A PID
            // lookup after disconnect cannot establish which projector exited.
            endpoint._projector = OpenProcess(0x00100000 /* SYNCHRONIZE */, false, pid);
            if (endpoint._projector.IsInvalid) throw new IOException("Cannot pin developer projector");
            using var opening = new CancellationTokenSource(TimeSpan.FromSeconds(12));
            await endpoint.OpenPipe(10000, opening.Token).ConfigureAwait(false);
            await endpoint.Exchange(new Work("cancel", 1), opening.Token).ConfigureAwait(false);
            _ = Task.Run(endpoint.Pump);
            return endpoint;
        } catch {
            endpoint._pipe?.Dispose();
            endpoint._projector?.Dispose();
            throw;
        }
    }

    private bool OwnsWindow() => GetWindowThreadProcessId(_window, out uint pid) != 0 && pid == _pid;

    // Called under _gate. Reserve a release slot even in a burst of clicks.
    // Never merge across an edge, leave, modifier, gesture or geometry change.
    private bool Enqueue(Work next)
    {
        if (_queue.Count != 0) {
            Work tail = _queue[^1];
            if ((next.Op == "cancel" && tail.Op == "cancel")
                || (next.Message == 0x200 && tail.Message == 0x200
                    && next.Epoch == tail.Epoch && next.Gesture == tail.Gesture
                    && next.Geometry == tail.Geometry && next.Flags == tail.Flags
                    && next.Width == tail.Width && next.Height == tail.Height
                    && next.X >= 0 && next.Y >= 0 && tail.X >= 0 && tail.Y >= 0)) {
                _queue[^1] = next;
                return true;
            }
        }
        if (_queue.Count >= (next.Op == "cancel" ? Capacity : Capacity - 1)) return false;
        _queue.Add(next);
        if (_wake.CurrentCount == 0) _wake.Release();
        return true;
    }

    public PointerPostStatus Send(in PointerPacket packet, Point point)
    {
        if (!OwnsWindow()) return PointerPostStatus.SourceGone;
        lock (_gate) {
            if (_closing || packet.Epoch < _floor || packet.Epoch < _issued ||
                packet.Epoch > WorldPointerMapper.EpochLimit || packet.Sequence <= _sent ||
                packet.Sequence > WorldPointerMapper.SequenceLimit) return PointerPostStatus.BridgeClosed;
            // WM_CANCELMODE accompanies the persistent cancellation ticket.
            if (packet.Message == 0x1F)
                return Seal(packet.Epoch) ? PointerPostStatus.Posted : PointerPostStatus.PostFailed;
            if (_recovery != null) return PointerPostStatus.PostFailed;
            if (!GetClientRect(_window, out var r) || r.Right < 1 || r.Bottom < 1)
                return PointerPostStatus.SourceGone;
            if (!Enqueue(new Work("input", packet.Epoch, packet.Sequence,
                    Message:packet.Message, Flags:packet.Flags & 0x7f, Data:packet.Data,
                    X:point.X, Y:point.Y, Width:r.Right, Height:r.Bottom,
                    Geometry:packet.Geometry, Gesture:packet.Gesture)))
                return PointerPostStatus.PostFailed;
            _sent = packet.Sequence;
            _issued = packet.Epoch;
            return PointerPostStatus.Posted;
        }
    }

    public bool RaiseMinEpoch(uint epoch)
    {
        lock (_gate) return !_closing && epoch > 0 && epoch <= WorldPointerMapper.EpochLimit + 1 && Seal(epoch);
    }

    // Caller holds _gate. Never claim cancellation on queue overflow.
    private bool Seal(uint epoch, bool last = false)
    {
        _floor = Math.Max(_floor, epoch);
        // Graceful retirement drains even earlier queued epochs. Its terminal
        // cancel still belongs to at least the last issued epoch on the wire.
        uint cancelEpoch = Math.Max(_floor, _issued);
        _queue.RemoveAll(w => w.Op == "input" && w.Epoch < _floor);
        if (_ticket < int.MaxValue && Enqueue(new Work("cancel", cancelEpoch, Ticket:++_ticket, Last:last)))
            return true;
        _closing = true;
        if (_wake.CurrentCount == 0) _wake.Release();
        _pipe.Dispose();
        return false;
    }

    internal Func<bool> BeginSemanticCancel()
    {
        lock (_gate) {
            if (_closing || !Seal(_issued + 1)) return () => _retired;
            int ticket = _ticket;
            return () => CancelAck >= ticket || _retired;
        }
    }

    internal async Task<double> RepaintAsync(double after, double deadline, CancellationToken target, int renderHeight = 0)
    {
        if (renderHeight is < 0 or > 4096) throw new ArgumentOutOfRangeException(nameof(renderHeight));
        target.ThrowIfCancellationRequested();
        double left = deadline - Now();
        if (left <= 0) throw new TimeoutException("Developer repaint deadline expired");
        var receipt = new TaskCompletionSource<double>(TaskCreationOptions.RunContinuationsAsynchronously);
        lock (_gate) {
            if (_closing || !Enqueue(new Work("paint", 0, Paint:receipt, Target:target, Deadline:deadline, RenderHeight:renderHeight)))
                throw new IOException("Developer repaint unavailable");
        }
        double painted = await receipt.Task.WaitAsync(TimeSpan.FromMilliseconds(left), target).ConfigureAwait(false);
        if (painted < after || painted > deadline) throw new TimeoutException("Developer repaint missed its frame fence");
        return painted;
    }

    internal Task<bool> CloseAsync(bool graceful)
    {
        lock (_gate) {
            if (!_closing) {
                _closing = true;
                // A graceful session renewal drains accepted input before reset.
                Seal(graceful ? _floor : WorldPointerMapper.EpochLimit + 1, last:true);
                if (_recovery != null) _ = _recovery.CancelAsync();
            }
            return _retirement ??= ConfirmRetirement();
        }
    }

    private async Task<bool> ConfirmRetirement()
    {
        try {
            bool acknowledged = await _closed.Task.ConfigureAwait(false);
            // During prewarm reset the projector can close the pipe just before
            // process exit. Only the signalled original process handle proves
            // retirement without an ACK. This never credits any input sequence.
            bool exited = !acknowledged && await Task.Run(() =>
                WaitForSingleObject(_projector, 2500) == 0 /* WAIT_OBJECT_0 */).ConfigureAwait(false);
            _retired = acknowledged || exited;
            LogManager.Log("event=dev_pointer_retired session=" + _session + " pid=" + _pid
                + " cancelAck=" + acknowledged + " targetExited=" + exited + " confirmed=" + _retired);
            return _retired;
        } finally { _projector.Dispose(); }
    }

    // A lost ACK is neither a completed click nor evidence of a dead projector.
    // One bounded release attempt, on this same instance only. Never resend the
    // unknown command. The increasing id also fences late JS acknowledgements.
    private async Task Recover(Work uncertain, Exception failure)
    {
        using var retry = new CancellationTokenSource(TimeSpan.FromSeconds(6));
        Work reset;
        lock (_gate) {
            if (_closing || !SameProjector()) throw new IOException("Developer pointer no longer recoverable", failure);
            _recovery = retry;
            _queue.RemoveAll(w => w.Op != "paint");
            reset = new Work("cancel", Math.Max(_floor, _issued), Ticket:_ticket);
        }
        uncertain.Paint?.TrySetCanceled();
        LogManager.Log("event=dev_pointer_recovering session=" + _session + " op=" + uncertain.Op
            + " seq=" + uncertain.Seq + " reason=" + failure.GetType().Name);
        try {
            // Status 2 means the receiver is still authenticated and awaiting
            // cancel. A transport failure requires a fresh two-sided PID check.
            if (failure is not TimeoutException) {
                _pipe.Dispose();
                await OpenPipe(1500, retry.Token).ConfigureAwait(false);
            }
            await Exchange(reset, retry.Token).ConfigureAwait(false);
            lock (_gate) {
                if (_closing || !SameProjector()) throw new IOException("Developer pointer recovery expired");
                Volatile.Write(ref _ack, reset.Ticket);
                _recovery = null;
            }
            LogManager.Log("event=dev_pointer_recovered session=" + _session + " epoch=" + reset.Epoch
                + " cancelAck=" + reset.Ticket + " consumed=" + EndpointConsumedSeq);
        } catch {
            lock (_gate) { _recovery = null; _closing = true; }
            throw;
        }
    }

    private async Task Pump()
    {
        bool retired = false;
        Work current = null;
        try {
            while (true) {
                Work work = null;
                lock (_gate) {
                    if (_queue.Count != 0) {
                        work = _queue[0];
                        _queue.RemoveAt(0);
                    } else if (_closing) break;
                }
                if (work == null) { await _wake.WaitAsync().ConfigureAwait(false); continue; }
                current = work;
                if (work.Target.IsCancellationRequested || (work.Paint != null && Now() >= work.Deadline)) {
                    work.Paint?.TrySetCanceled(work.Target);
                    continue;
                }
                using var bound = new CancellationTokenSource(TimeSpan.FromSeconds(5));
                try {
                    await Exchange(work, bound.Token).ConfigureAwait(false);
                } catch (Exception ex) when (ex is IOException or TimeoutException or OperationCanceledException) {
                    await Recover(work, ex).ConfigureAwait(false);
                    continue;
                }
                // A successful JS invocation completes both halves of a pointer
                // dispatch. Posting a WebView message alone is never delivery.
                if (work.Seq > 0) Interlocked.Exchange(ref _consumed, work.Seq);
                if (work.Ticket > 0) Volatile.Write(ref _ack, work.Ticket);
                work.Paint?.TrySetResult(Now());
                if (work.Last) { retired = true; break; }
            }
        } catch (Exception error) {
            LogManager.Log("event=dev_pointer_disconnect session=" + _session + " reason=" + error.GetType().Name);
        } finally {
            lock (_gate) { _closing = true; }
            current?.Paint?.TrySetCanceled();
            foreach (var pending in _queue) pending.Paint?.TrySetCanceled();
            _pipe.Dispose();
            _closed.TrySetResult(retired);
        }
    }

    private async Task Exchange(Work work, CancellationToken token)
    {
        var data = JsonSerializer.SerializeToUtf8Bytes(new {
            type = "cf7-pointer", session = _session,
            id = _session + "-" + (++_serial).ToString(CultureInfo.InvariantCulture),
            op = work.Op, epoch = work.Epoch, seq = work.Seq,
            message = work.Message, flags = work.Flags, data = work.Data,
            x = work.X, y = work.Y, width = work.Width, height = work.Height, renderHeight = work.RenderHeight
        });
        var frame = new byte[data.Length + 4];
        BinaryPrimitives.WriteInt32LittleEndian(frame, data.Length);
        data.CopyTo(frame, 4);
        await _pipe.WriteAsync(frame, token).ConfigureAwait(false);
        await _pipe.ReadExactlyAsync(frame.AsMemory(0, 1), token).ConfigureAwait(false);
        if (frame[0] == 2) throw new TimeoutException("Developer player did not confirm pointer work");
        if (frame[0] != 1) throw new InvalidDataException("Developer player declined pointer work");
    }

    private static double Now() => Stopwatch.GetTimestamp() * 1000.0 / Stopwatch.Frequency;
    [StructLayout(LayoutKind.Sequential)] private struct ClientRect { public int Left, Top, Right, Bottom; }
    [DllImport("kernel32.dll")] private static extern SafeProcessHandle OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll")] private static extern uint WaitForSingleObject(SafeProcessHandle process, uint milliseconds);
    [DllImport("kernel32.dll")] private static extern bool GetNamedPipeServerProcessId(SafePipeHandle pipe, out uint pid);
    [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr window, uint flags);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll")] private static extern bool GetClientRect(IntPtr window, out ClientRect rect);
}
