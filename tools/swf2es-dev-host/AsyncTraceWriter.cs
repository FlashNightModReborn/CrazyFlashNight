#nullable enable
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Text;
using System.Threading;
using System.Threading.Channels;

// Bounded dual-channel asynchronous trace writer for CF7.Swf2Es.Dev.
// Offloads all file I/O from the WinForms UI thread while strictly protecting
// critical receipts from high-volume telemetry bursts and capping queued RAM.
internal sealed class AsyncTraceWriter : IDisposable
{
    internal const int ReceiptChannelCapacity = 256;
    internal const int TelemetryChannelCapacity = 128;
    internal const long MaxQueuedTelemetryBytes = 8L * 1024 * 1024; // 8 MiB UTF-16 budget
    internal const int FlushIntervalMs = 250;
    internal const int DefaultDrainTimeoutMs = 1500;
    internal const int MaxHistoricalLogFiles = 9;
    internal const long MaxHistoricalLogBytes = 12L * 1024 * 1024; // Reserves 4 MiB for active log -> <= 16 MiB / 10 files

    const int StateOpen = 0;
    const int StateClosing = 1;

    readonly record struct TraceEntry(long AdmitSeq, DateTime Utc, string Payload, long Utf16Bytes);

    readonly StreamWriter writer;
    readonly Channel<TraceEntry> receipts;
    readonly Channel<TraceEntry> telemetry;
    readonly AutoResetEvent wake = new(false);
    readonly Thread worker;

    int state = StateOpen;
    int closeAttempted;
    long admitSeq;
    long queuedTelemetryBytes;
    long receiptDrops;
    long receiptWriteFailures;
    long receiptFlushUncertain;
    long telemetryCountDrops;
    long telemetryByteDrops;
    long telemetryWriteFailures;
    long closingDrops;
    int ioErrorSticky;
    int workerFinished;
    long unflushedReceipts;

    internal long ReceiptDrops => Volatile.Read(ref receiptDrops);
    internal long ReceiptWriteFailures => Volatile.Read(ref receiptWriteFailures);
    internal long ReceiptFlushUncertain => Volatile.Read(ref receiptFlushUncertain);
    internal long TelemetryCountDrops => Volatile.Read(ref telemetryCountDrops);
    internal long TelemetryByteDrops => Volatile.Read(ref telemetryByteDrops);
    internal long TelemetryWriteFailures => Volatile.Read(ref telemetryWriteFailures);
    internal long ClosingDrops => Volatile.Read(ref closingDrops);
    internal long QueuedTelemetryBytes => Volatile.Read(ref queuedTelemetryBytes);
    internal bool HasIoFailure => Volatile.Read(ref ioErrorSticky) != 0;
    internal bool DrainedCleanly => Volatile.Read(ref workerFinished) == 1 && !HasIoFailure && ReceiptDrops == 0;

    internal AsyncTraceWriter(StreamWriter writer)
    {
        this.writer = writer ?? throw new ArgumentNullException(nameof(writer));
        receipts = Channel.CreateBounded<TraceEntry>(new BoundedChannelOptions(ReceiptChannelCapacity)
        {
            SingleReader = true,
            SingleWriter = false,
            FullMode = BoundedChannelFullMode.Wait
        });
        telemetry = Channel.CreateBounded<TraceEntry>(new BoundedChannelOptions(TelemetryChannelCapacity)
        {
            SingleReader = true,
            SingleWriter = false,
            FullMode = BoundedChannelFullMode.Wait
        });
        worker = new Thread(RunWriterLoop)
        {
            IsBackground = true,
            Name = "CF7ProjectorTrace"
        };
        worker.Start();
    }

    // A later launch can reuse the same Windows process ID. Prune bounded history first,
    // then open exclusively with CreateNew + GUID collision fallback.
    internal static AsyncTraceWriter Open(string stateDir)
    {
        PruneProfileLogs(stateDir);
        string prefix = "projector-" + Environment.ProcessId;
        string path = Path.Combine(stateDir, prefix + ".log");
        Disk.CheckPath(path);
        StreamWriter sw;
        try { sw = OpenStream(path); }
        catch (IOException e) when ((e.HResult & 0xffff) == 80 || (e.HResult & 0xffff) == 183)
        {
            string next = Path.Combine(stateDir, prefix + "-" + Guid.NewGuid().ToString("N") + ".log");
            Disk.CheckPath(next);
            sw = OpenStream(next);
        }
        return new AsyncTraceWriter(sw);

        static StreamWriter OpenStream(string file) =>
            new(new FileStream(file, FileMode.CreateNew, FileAccess.Write, FileShare.Read), new UTF8Encoding(false))
            {
                AutoFlush = false
            };
    }

    internal bool TryEnqueueReceipt(string payload)
    {
        if (payload == null) return false;
        if (Volatile.Read(ref state) != StateOpen)
        {
            Interlocked.Increment(ref closingDrops);
            return false;
        }
        long seq = Interlocked.Increment(ref admitSeq);
        var entry = new TraceEntry(seq, DateTime.UtcNow, payload, 0);
        if (!receipts.Writer.TryWrite(entry))
        {
            if (Volatile.Read(ref state) != StateOpen)
                Interlocked.Increment(ref closingDrops);
            else
                Interlocked.Increment(ref receiptDrops);
            return false;
        }
        SignalWorker();
        return true;
    }

    internal bool TryEnqueueTelemetry(string payload)
    {
        if (payload == null) return false;
        if (Volatile.Read(ref state) != StateOpen)
        {
            Interlocked.Increment(ref closingDrops);
            return false;
        }
        long bytes = (long)payload.Length * sizeof(char);
        long after = Interlocked.Add(ref queuedTelemetryBytes, bytes);
        if (after > MaxQueuedTelemetryBytes)
        {
            Interlocked.Add(ref queuedTelemetryBytes, -bytes);
            Interlocked.Increment(ref telemetryByteDrops);
            return false;
        }
        long seq = Interlocked.Increment(ref admitSeq);
        var entry = new TraceEntry(seq, DateTime.UtcNow, payload, bytes);
        if (!telemetry.Writer.TryWrite(entry))
        {
            Interlocked.Add(ref queuedTelemetryBytes, -bytes);
            if (Volatile.Read(ref state) != StateOpen)
                Interlocked.Increment(ref closingDrops);
            else
                Interlocked.Increment(ref telemetryCountDrops);
            return false;
        }
        SignalWorker();
        return true;
    }

    void SignalWorker()
    {
        try { wake.Set(); }
        catch (ObjectDisposedException) { }
    }

    void RunWriterLoop()
    {
        long lastFlushTicks = Stopwatch.GetTimestamp();
        bool dirty = false;
        try
        {
            while (true)
            {
                bool drained = false;
                while (receipts.Reader.TryRead(out var r))
                {
                    WriteEntry(r, isReceipt: true);
                    drained = true;
                    dirty = true;
                    if (Stopwatch.GetElapsedTime(lastFlushTicks).TotalMilliseconds >= FlushIntervalMs)
                    {
                        SafeFlush();
                        dirty = false;
                        lastFlushTicks = Stopwatch.GetTimestamp();
                    }
                }

                while (telemetry.Reader.TryRead(out var t))
                {
                    Interlocked.Add(ref queuedTelemetryBytes, -t.Utf16Bytes);
                    WriteEntry(t, isReceipt: false);
                    drained = true;
                    dirty = true;
                    // Strictly preempt telemetry whenever a receipt arrives.
                    while (receipts.Reader.TryRead(out var r))
                    {
                        WriteEntry(r, isReceipt: true);
                    }
                    if (Stopwatch.GetElapsedTime(lastFlushTicks).TotalMilliseconds >= FlushIntervalMs)
                    {
                        SafeFlush();
                        dirty = false;
                        lastFlushTicks = Stopwatch.GetTimestamp();
                    }
                }

                if (dirty)
                {
                    SafeFlush();
                    dirty = false;
                    lastFlushTicks = Stopwatch.GetTimestamp();
                }

                if (receipts.Reader.Completion.IsCompleted && telemetry.Reader.Completion.IsCompleted)
                    break;

                if (!drained)
                    wake.WaitOne(FlushIntervalMs);
            }

            // Flush any remaining buffered entries BEFORE computing final stats so flush failures
            // are accurately reflected in receiptFlushUncertain / incomplete (B-P04).
            SafeFlush();
            EmitFinalStats();
            SafeFlush();
        }
        catch
        {
            Volatile.Write(ref ioErrorSticky, 1);
            // Logging failure must never crash the projector host.
        }
        finally
        {
            try { writer.Dispose(); }
            catch { Volatile.Write(ref ioErrorSticky, 1); }
            Volatile.Write(ref workerFinished, 1);
        }
    }

    bool WriteEntry(in TraceEntry entry, bool isReceipt, bool trackReceiptLoss = true)
    {
        try
        {
            writer.Write(entry.Utc.ToString("O", CultureInfo.InvariantCulture));
            writer.Write(' ');
            writer.WriteLine(entry.Payload);
            if (isReceipt && trackReceiptLoss)
                unflushedReceipts++;
            return true;
        }
        catch
        {
            Volatile.Write(ref ioErrorSticky, 1);
            if (trackReceiptLoss)
            {
                if (isReceipt) Interlocked.Increment(ref receiptWriteFailures);
                else Interlocked.Increment(ref telemetryWriteFailures);
            }
            return false;
        }
    }

    bool SafeFlush()
    {
        try
        {
            writer.Flush();
            unflushedReceipts = 0;
            return true;
        }
        catch
        {
            Volatile.Write(ref ioErrorSticky, 1);
            if (unflushedReceipts > 0)
            {
                Interlocked.Add(ref receiptFlushUncertain, unflushedReceipts);
                unflushedReceipts = 0;
            }
            return false;
        }
    }

    void EmitFinalStats()
    {
        long rd = ReceiptDrops;
        long rwf = ReceiptWriteFailures;
        long rfu = ReceiptFlushUncertain;
        long totalReceiptLoss = rd + rwf + rfu;
        long td = TelemetryCountDrops;
        long bd = TelemetryByteDrops;
        long cd = ClosingDrops;
        bool ioFailed = HasIoFailure;
        bool incomplete = totalReceiptLoss > 0 || ioFailed;
        DateTime now = DateTime.UtcNow;
        if (incomplete)
        {
            WriteEntry(new TraceEntry(0, now,
                string.Create(CultureInfo.InvariantCulture,
                    $"event=dev_projector_receipt_loss count={totalReceiptLoss} queueDrops={rd} writeFailures={rwf} flushUncertain={rfu} ioFailure={(ioFailed ? "true" : "false")} incomplete=true"),
                0), isReceipt: true, trackReceiptLoss: false);
        }
        WriteEntry(new TraceEntry(0, now,
            string.Create(CultureInfo.InvariantCulture,
                $"event=dev_projector_log_stats receiptDrops={rd} receiptWriteFailures={rwf} receiptFlushUncertain={rfu} telemetryDrops={td} byteDrops={bd} closingDrops={cd} ioFailure={(ioFailed ? "true" : "false")} incomplete={(incomplete ? "true" : "false")}"),
            0), isReceipt: true, trackReceiptLoss: false);
    }

    // B-P05: Only the first close caller performs the bounded Join wait; subsequent fallback calls
    // (e.g. Form.Dispose after a timed-out OnFormClosing) return immediately without doubling the timeout.
    internal bool CloseAndDrain(int timeoutMs = DefaultDrainTimeoutMs)
    {
        if (Interlocked.Exchange(ref closeAttempted, 1) != 0)
            return Volatile.Read(ref workerFinished) == 1;

        if (Interlocked.Exchange(ref state, StateClosing) == StateOpen)
        {
            receipts.Writer.TryComplete();
            telemetry.Writer.TryComplete();
            SignalWorker();
        }
        bool joined = worker.Join(Math.Max(0, timeoutMs));
        if (joined && Volatile.Read(ref workerFinished) == 1)
        {
            try { wake.Dispose(); } catch { }
        }
        return joined;
    }

    public void Dispose()
    {
        CloseAndDrain(DefaultDrainTimeoutMs);
    }

    // Fail-closed reparse verification: canonicalizes both paths, checks containment,
    // walks every ancestor up to and including rootFull without a depth cutoff, and
    // returns false on any ReparsePoint attribute or any exception.
    internal static bool IsNonReparseUnderRoot(string candidatePath, string rootDir)
    {
        try
        {
            if (string.IsNullOrWhiteSpace(candidatePath) || string.IsNullOrWhiteSpace(rootDir))
                return false;
            string root = Path.GetFullPath(rootDir).TrimEnd('\\', '/');
            string full = Path.GetFullPath(candidatePath).TrimEnd('\\', '/');
            if (!string.Equals(full, root, StringComparison.OrdinalIgnoreCase)
                && !full.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                return false;

            string? current = full;
            while (current != null)
            {
                FileAttributes attrs = File.GetAttributes(current);
                if ((attrs & FileAttributes.ReparsePoint) != 0)
                    return false;
                if (string.Equals(current, root, StringComparison.OrdinalIgnoreCase))
                    return true;
                string? parent = Path.GetDirectoryName(current);
                if (parent == null || parent.Length >= current.Length)
                    return false;
                current = parent;
            }
            return false;
        }
        catch
        {
            return false;
        }
    }

    // Retain at most maxHistoricalFiles / maxHistoricalBytes of top-level projector-*.log
    // and failure-*.log files before opening a new trace. Never touches saves/,
    // SharedObjects/, other-objects/, or webview/.
    internal static void PruneProfileLogs(
        string stateDir,
        int maxHistoricalFiles = MaxHistoricalLogFiles,
        long maxHistoricalBytes = MaxHistoricalLogBytes)
    {
        try
        {
            if (string.IsNullOrWhiteSpace(stateDir) || !Directory.Exists(stateDir))
                return;
            if (!IsNonReparseUnderRoot(stateDir, stateDir))
                return;

            var entries = new List<(string Path, DateTime LastWriteUtc, long Length)>();
            long totalBytes = 0;

            foreach (string file in Directory.EnumerateFiles(stateDir, "*.log", SearchOption.TopDirectoryOnly))
            {
                string name = Path.GetFileName(file);
                if (!name.StartsWith("projector-", StringComparison.OrdinalIgnoreCase)
                    && !name.StartsWith("failure-", StringComparison.OrdinalIgnoreCase))
                    continue;
                if (!IsNonReparseUnderRoot(file, stateDir))
                    continue;
                try
                {
                    var info = new FileInfo(file);
                    if (!info.Exists) continue;
                    entries.Add((info.FullName, info.LastWriteTimeUtc, info.Length));
                    totalBytes += info.Length;
                }
                catch { }
            }

            if (entries.Count <= maxHistoricalFiles && totalBytes <= maxHistoricalBytes)
                return;

            entries.Sort((a, b) =>
            {
                int cmp = a.LastWriteUtc.CompareTo(b.LastWriteUtc);
                return cmp != 0 ? cmp : StringComparer.OrdinalIgnoreCase.Compare(a.Path, b.Path);
            });

            int remaining = entries.Count;
            foreach (var entry in entries)
            {
                if (remaining <= maxHistoricalFiles && totalBytes <= maxHistoricalBytes)
                    break;
                if (!IsNonReparseUnderRoot(entry.Path, stateDir))
                    continue;
                try
                {
                    File.Delete(entry.Path);
                    remaining--;
                    totalBytes = Math.Max(0, totalBytes - entry.Length);
                }
                catch
                {
                    // Skip locked sibling logs safely; never fail startup.
                }
            }
        }
        catch
        {
            // Retention failure must never block opening the active trace.
        }
    }
}
