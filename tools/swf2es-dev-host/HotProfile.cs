using System;
using System.Globalization;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

// Isolated development trials only. No debugging endpoint, no polling loop,
// no profile until the controller explicitly signals this projector's PID.
internal sealed class HotProfile : IDisposable
{
    const int WindowMs = 10000;
    const int IntervalUs = 1000;
    readonly CoreWebView2 core;
    readonly string state;
    readonly Action<string> log;
    readonly CancellationTokenSource shutdown = new();
    readonly EventWaitHandle signal;
    RegisteredWaitHandle? registration;
    bool consumed, disposed, running;

    HotProfile(CoreWebView2 core, string state, Action<string> log, EventWaitHandle signal)
    {
        this.core = core;
        this.state = state;
        this.log = log;
        this.signal = signal;
    }

    internal static HotProfile? TryArm(Form owner, CoreWebView2 core, ProjectorSession session, Action<string> log)
    {
        HotProfile? instance = null;
        try
        {
            if (Environment.GetEnvironmentVariable("CF7_DEV_COMPARE") != "1" ||
                Environment.GetEnvironmentVariable("CF7_DEV_HOT_PROFILE") != "1") return null;
            var slot = Environment.GetEnvironmentVariable("CF7_DEV_TRIAL_SLOT");
            if (slot == null || !Regex.IsMatch(slot, @"\Acf7_agent_r4_[fgw][0-9]{1,3}_[a-f0-9]{6}\z",
                    RegexOptions.CultureInvariant)) return null;
            // Same strict trial slot and pre-existing isolated state as DevSwfBackend.
            var save = Path.Combine(session.Root, "saves", "slots-v1", slot + ".json");
            var seed = Path.Combine(session.Root, "saves", slot + ".json");
            var peer = Path.Combine(session.Root, "tmp", "swf2es-dev", "profile", "saves", slot + ".json");
            var prefs = Path.Combine(session.Root, "tmp", "runtime-dev", "trials", slot);
            Disk.CheckPath(save);
            Disk.CheckPath(seed);
            Disk.CheckPath(peer);
            Disk.CheckPath(prefs);
            if (!(File.Exists(save) || File.Exists(seed) || File.Exists(peer)) || !Directory.Exists(prefs)) return null;
            var signal = new EventWaitHandle(false, EventResetMode.ManualReset,
                @"Local\CF7DevHot_" + Environment.ProcessId, out var created);
            if (!created) { signal.Dispose(); return null; } // never trust an already-signaled object
            instance = new HotProfile(core, session.State, log, signal);
            var target = instance;
            instance.registration = ThreadPool.RegisterWaitForSingleObject(signal, (_, timedOut) =>
            {
                if (timedOut) return;
                // Every WebView2 operation must be initiated on its owning UI thread.
                try { owner.BeginInvoke((Action)target.Trigger); } catch { }
            }, null, Timeout.Infinite, true);
            instance.Note("armed");
            return instance;
        }
        catch
        {
            instance?.Dispose();
            try { log("event=dev_hot phase=failed at=arm"); } catch { }
            return null;
        }
    }

    void Note(string phase)
    {
        if (disposed) return;
        try { log("event=dev_hot phase=" + phase); } catch { }
    }

    void Trigger()
    {
        if (disposed || consumed) return;
        consumed = running = true;
        Note("triggered");
        _ = CaptureAsync(shutdown.Token);
    }

    async Task<string> Call(string method, string parameters, CancellationToken cancel, int timeoutMs = 3000)
    {
        cancel.ThrowIfCancellationRequested();
        return await core.CallDevToolsProtocolMethodAsync(method, parameters)
            .WaitAsync(TimeSpan.FromMilliseconds(timeoutMs), cancel);
    }

    async Task<string?> Heap(CancellationToken cancel)
    {
        try { return await Call("Runtime.getHeapUsage", "{}", cancel, 1500); }
        catch when (!cancel.IsCancellationRequested) { return null; }
    }

    async Task CaptureAsync(CancellationToken cancel)
    {
        string at = "bundle";
        var elapsed = Stopwatch.StartNew();
        bool attempted = false;
        try
        {
            var digest = await Task.Run(() =>
            {
                var bundle = Path.Combine(AppContext.BaseDirectory, "player", "player.js");
                Disk.CheckPath(bundle);
                using var input = File.OpenRead(bundle);
                return Convert.ToHexString(SHA256.HashData(input)).ToLowerInvariant();
            }, cancel);
            at = "enable";
            attempted = true;
            await Call("Profiler.enable", "{}", cancel);
            at = "interval";
            await Call("Profiler.setSamplingInterval", JsonSerializer.Serialize(new { interval = IntervalUs }), cancel);
            var before = await Heap(cancel);
            at = "start";
            // Attaching to an already running AVM1 scene may pause the V8
            // isolate for several seconds. Never include attachment in the
            // 10 s sample or execute it inside the main comparison window.
            await Call("Profiler.start", "{}", cancel, 12000);
            var started = DateTime.UtcNow;
            Note("sampling attachMs=" + elapsed.ElapsedMilliseconds);
            await Task.Delay(WindowMs, cancel);
            at = "stop";
            var raw = await Call("Profiler.stop", "{}", cancel, 10000);
            var ended = DateTime.UtcNow;
            var after = await Heap(cancel);
            at = "write";
            await Task.Run(() => Publish(digest, started, ended, raw, before, after, cancel), cancel);
            Note("saved");
        }
        catch (OperationCanceledException) when (cancel.IsCancellationRequested) { }
        catch (Exception error) {
            Note("failed at=" + at + " error=" + error.GetType().Name + " hr=" + error.HResult.ToString("X8", CultureInfo.InvariantCulture) + " wallMs=" + elapsed.ElapsedMilliseconds);
        }
        finally
        {
            running = false;
            if (attempted && !cancel.IsCancellationRequested)
                try { await Call("Profiler.disable", "{}", cancel, 1500); }
                catch { Note("cleanup-unconfirmed"); }
        }
    }

    void Publish(string digest, DateTime started, DateTime ended, string raw,
        string? before, string? after, CancellationToken cancel)
    {
        cancel.ThrowIfCancellationRequested();
        if (raw.Length > 32 * 1024 * 1024) throw new InvalidDataException();
        using var document = JsonDocument.Parse(raw);
        var profile = document.RootElement.GetProperty("profile");
        if (profile.GetProperty("nodes").GetArrayLength() == 0 ||
            profile.GetProperty("samples").GetArrayLength() == 0) throw new InvalidDataException();
        var stamp = started.ToString("yyyyMMdd'T'HHmmssfff'Z'", CultureInfo.InvariantCulture);
        string path = Path.Combine(state, $"hot-{Environment.ProcessId}-{stamp}.json");
        Disk.CheckPath(path);
        Disk.CheckPath(path + ".part");
        var temporary = path + ".part";
        bool created = false;
        try
        {
            using (var file = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                created = true;
                using var writer = new Utf8JsonWriter(file);
                writer.WriteStartObject();
                writer.WriteString("schema", "cf7.dev.hot.1");
                writer.WriteNumber("pid", Environment.ProcessId);
                writer.WriteString("startedUtc", started);
                writer.WriteString("endedUtc", ended);
                writer.WriteNumber("samplingIntervalUs", IntervalUs);
                writer.WriteString("bundleSha256", digest);
                writer.WritePropertyName("heapBefore");
                writer.WriteRawValue(before ?? "null");
                writer.WritePropertyName("heapAfter");
                writer.WriteRawValue(after ?? "null");
                writer.WritePropertyName("profile");
                profile.WriteTo(writer);
                writer.WriteEndObject();
            }
            cancel.ThrowIfCancellationRequested();
            File.Move(temporary, path, overwrite: false);
            created = false;
        }
        finally
        {
            // On cancellation, remove only an unfinished file this invocation created.
            if (created)
                try { Disk.CheckPath(temporary); File.Delete(temporary); }
                catch { /* the reader ignores incomplete samples */ }
        }
    }

    public void Dispose()
    {
        if (disposed) return;
        if (running) Note("cancelled");
        disposed = true;
        // Closing takes priority over a sample. Never wait on CDP, the worker,
        // or the final file write during the projector's shutdown handshake.
        try { registration?.Unregister(null); } catch { }
        try { signal.Dispose(); } catch { }
        try { shutdown.Cancel(); } catch { }
        try { shutdown.Dispose(); } catch { }
    }
}
