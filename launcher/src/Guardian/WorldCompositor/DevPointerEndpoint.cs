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
        uint Gesture = 0, double Deadline = double.PositiveInfinity, int RenderHeight = 0,
        double AcceptedQpcMs = 0, long Drain = 0, int Samples = 0);

    // A fresh physical left press opens exactly the next epoch. Its preceding
    // free hover is still in the old one. Pair only two adjacent, independently
    // admitted records from this single UI drain. No waiting for future events.
    private readonly bool _moveDown = RootMode &&
        Environment.GetEnvironmentVariable("CF7_DEV_GPU_ROOT_PACE") == "fresh";
    private long _drainCounter, _openDrain;
    internal bool BeginInputDrain()
    {
        if (!_moveDown) return false;
        lock (_gate) {
            if (_closing || _recovery != null || _openDrain != 0 || _drainCounter == long.MaxValue) return false;
            _openDrain = ++_drainCounter;
            return true;
        }
    }
    internal void EndInputDrain()
    {
        lock (_gate) {
            _openDrain = 0;
            if (_queue.Count != 0 && _wake.CurrentCount == 0) _wake.Release();
        }
    }
    private static bool FreeMove(Work w) =>
        w.Drain != 0 && w.Op == "input" && w.Message == 0x200 && w.Gesture == 0 &&
        (w.Flags & ~12) == 0 && w.Data == 0 && w.Seq > 0 && w.Epoch > 0 &&
        w.X >= 0 && w.Y >= 0 && w.X < w.Width && w.Y < w.Height;
    private static bool CanPair(Work move, Work down) =>
        FreeMove(move) && down.Op == "input" && down.Message == 0x201 && down.Data == 0 &&
        down.Drain == move.Drain && down.Seq == move.Seq + 1 && down.Epoch == move.Epoch + 1 &&
        down.Gesture != 0 && down.Flags == (move.Flags | 1) && down.Geometry == move.Geometry &&
        down.Width == move.Width && down.Height == move.Height && down.X == move.X && down.Y == move.Y;
    // Under _gate. A trailing hover from this drain is released in its finally,
    // even if the following edge was rejected. No lock spans input admission.
    private Work NextWork(out Work move)
    {
        move = null;
        if (_queue.Count == 0) return null;
        Work head = _queue[0];
        if (!_closing && head.Drain != 0 && head.Drain == _openDrain && _queue.Count == 1 && FreeMove(head))
            return null;
        if (head.Drain != 0 && _queue.Count > 1 && CanPair(head, _queue[1])) {
            move = head;
            Work down = _queue[1];
            _queue.RemoveRange(0, 2);
            return down;
        }
        _queue.RemoveAt(0);
        return head;
    }

    private const int Capacity = 64;
    private readonly bool _sampleInput = RootMode && Environment.GetEnvironmentVariable("CF7_DEV_GPU_ROOT_STATS") == "1";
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

    private long _rootPts;
    internal ulong PaintPts => (ulong)Interlocked.Read(ref _rootPts);
    private static bool RootMode => CF7Launcher.Config.DevSwfBackend.GpuRoot;
    private DevPointerEndpoint(IntPtr source, uint pid, ulong session, IntPtr guardian)
    {
        _window = source;
        _owner = RootMode ? guardian : GetAncestor(source, 2);
        _pid = pid;
        _session = session.ToString("X16", CultureInfo.InvariantCulture);
    }

    private bool SameProjector() => OwnsWindow()
        && (RootMode ? GetAncestor(_window,2)==_window && !IsWindowVisible(_window)
                     : GetAncestor(_window,2)==_owner)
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

    internal static async Task<DevPointerEndpoint> Connect(IntPtr source, uint pid, ulong session, IntPtr guardian = default)
    {
        var endpoint = new DevPointerEndpoint(source, pid, session, guardian);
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
            if (!GetClientRect(RootMode ? _owner : _window, out var r) || r.Right < 1 || r.Bottom < 1)
                return PointerPostStatus.SourceGone;
            if (!Enqueue(new Work("input", packet.Epoch, packet.Sequence,
                    Message:packet.Message, Flags:packet.Flags & 0x7f, Data:packet.Data,
                    X:point.X, Y:point.Y, Width:r.Right, Height:r.Bottom,
                    Geometry:packet.Geometry, Gesture:packet.Gesture, AcceptedQpcMs:_sampleInput ? Now() : 0, Drain:_openDrain)))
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

    internal async Task<double> RepaintAsync(double after, double deadline, CancellationToken target, int renderHeight = 0, int samples = 0)
    {
        if (samples is not (0 or 1 or 2 or 4)) throw new ArgumentOutOfRangeException(nameof(samples));
        if (renderHeight is < 0 or > 4096) throw new ArgumentOutOfRangeException(nameof(renderHeight));
        target.ThrowIfCancellationRequested();
        double left = deadline - Now();
        if (left <= 0) throw new TimeoutException("Developer repaint deadline expired");
        ClientRect output=default;
        if (RootMode && (!SameProjector() || !GetClientRect(_owner,out output) || output.Right<=0 || output.Bottom<=0))
            throw new IOException("GPU root client unavailable");
        var receipt = new TaskCompletionSource<double>(TaskCreationOptions.RunContinuationsAsynchronously);
        lock (_gate) {
            if (_closing || !Enqueue(new Work("paint", 0, Paint:receipt, Target:target, Deadline:deadline, RenderHeight:renderHeight, Samples:samples, Width:output.Right, Height:output.Bottom)))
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
        using var retry = new CancellationTokenSource(TimeSpan.FromSeconds(RootMode ? 20 : 6));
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
                Work work, move;
                lock (_gate) {
                    work = NextWork(out move);
                    if (work == null && _closing) break;
                }
                if (work == null) { await _wake.WaitAsync().ConfigureAwait(false); continue; }
                current = work;
                if (work.Target.IsCancellationRequested || (work.Paint != null && Now() >= work.Deadline)) {
                    work.Paint?.TrySetCanceled(work.Target);
                    continue;
                }
                using var bound = new CancellationTokenSource(TimeSpan.FromSeconds(RootMode && work.Op=="cancel" ? 19 : 5));
                try {
                    await Exchange(work, bound.Token, move).ConfigureAwait(false);
                } catch (Exception ex) when (ex is IOException or TimeoutException or OperationCanceledException) {
                    await Recover(work, ex).ConfigureAwait(false);
                    continue;
                }
                // A successful JS invocation completes both halves of a pointer
                // dispatch. Posting a WebView message alone is never delivery.
                if (work.Seq > 0) Interlocked.Exchange(ref _consumed, work.Seq);
                if (move != null && _sampleInput)
                    LogManager.Log($"event=dev_pointer_pair move={move.Seq} down={work.Seq} ack=1");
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

    private static object InputPart(Work w) => new {
        op = "input", epoch = w.Epoch, seq = w.Seq, acceptedQpcMs = w.AcceptedQpcMs,
        message = w.Message, flags = w.Flags, data = w.Data, x = w.X, y = w.Y,
        width = w.Width, height = w.Height, geometry = w.Geometry, gesture = w.Gesture
    };
    private byte[] Encode(Work work, Work move)
    {
        string id = _session + "-" + (++_serial).ToString(CultureInfo.InvariantCulture);
        if (move != null) {
            if (!_moveDown || !CanPair(move, work)) throw new InvalidDataException("Unexpected pointer pair");
            return JsonSerializer.SerializeToUtf8Bytes(new {
                type = "cf7-pointer", session = _session, id, op = "move-down",
                epoch = work.Epoch, seq = work.Seq, move = InputPart(move), down = InputPart(work)
            });
        }
        return JsonSerializer.SerializeToUtf8Bytes(new {
            type = "cf7-pointer", session = _session, id,
            op = work.Op, epoch = work.Epoch, seq = work.Seq,
            acceptedQpcMs = work.AcceptedQpcMs,
            message = work.Message, flags = work.Flags, data = work.Data,
            x = work.X, y = work.Y, width = work.Width, height = work.Height, renderHeight = work.RenderHeight,
            samples = work.Samples
        });
    }
    private async Task Exchange(Work work, CancellationToken token, Work move = null)
    {
        var data = Encode(work, move);
        var frame = new byte[data.Length + 4];
        BinaryPrimitives.WriteInt32LittleEndian(frame, data.Length);
        data.CopyTo(frame, 4);
        await _pipe.WriteAsync(frame, token).ConfigureAwait(false);
        bool tagged=RootMode && work.Op=="paint";
        await _pipe.ReadExactlyAsync(frame.AsMemory(0, tagged ? 17 : 1), token).ConfigureAwait(false);
        if (frame[0] == 2) throw new TimeoutException("Developer player did not confirm pointer work");
        // A page exception could have run just the hover. Recover by a release
        // handshake, never by retrying the pair (or either member separately).
        if (RootMode && work.Op == "input" && frame[0] != 1)
            throw new IOException("Developer pointer dispatch not confirmed");
        if (frame[0] != 1) throw new InvalidDataException("Developer player declined pointer work");
        if(tagged) {
            long pts=BinaryPrimitives.ReadInt64LittleEndian(frame.AsSpan(1,8));
            int width=BinaryPrimitives.ReadInt32LittleEndian(frame.AsSpan(9,4));
            int height=BinaryPrimitives.ReadInt32LittleEndian(frame.AsSpan(13,4));
            if(pts<=Interlocked.Read(ref _rootPts) || width<=0 || height<=0 || width>8192 || height>4608 ||
               Math.Abs(width*9-height*16)>16 || !SameProjector())
                throw new IOException("Invalid root repaint receipt");
            Interlocked.Exchange(ref _rootPts,pts);
            LogManager.Log($"event=gpu_root_paint seq={_serial} pts={pts} client={work.Width}x{work.Height} buffer={width}x{height}");
        }
    }

    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
    private static double Now() => Stopwatch.GetTimestamp() * 1000.0 / Stopwatch.Frequency;
    [StructLayout(LayoutKind.Sequential)] private struct ClientRect { public int Left, Top, Right, Bottom; }
    [DllImport("kernel32.dll")] private static extern SafeProcessHandle OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll")] private static extern uint WaitForSingleObject(SafeProcessHandle process, uint milliseconds);
    [DllImport("kernel32.dll")] private static extern bool GetNamedPipeServerProcessId(SafePipeHandle pipe, out uint pid);
    [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr window, uint flags);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll")] private static extern bool GetClientRect(IntPtr window, out ClientRect rect);
}
