using System;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

// A dedicated HWND owned by the same process as the loopback socket, just like
// the projector. The existing Core owns window parenting, IPC and presentation.
internal static class Program
{
    [STAThread]
    static int Main(string[] args)
    {
        ProjectorSession? session = null;
        try
        {
            Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
            Application.EnableVisualStyles();
            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
            session = new ProjectorSession(args);
            using var form = new Projector(session);
            Application.Run(form);
            return form.ExitCode;
        }
        catch (Exception error)
        {
            try
            {
                if (session == null) return 1;
                var home = session.State;
                Disk.CheckPath(home);
                string prefix = "failure-" + Environment.ProcessId;
                string path = Path.Combine(home, prefix + ".log");
                Disk.CheckPath(path);
                FileStream fs;
                try { fs = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.Read); }
                catch (IOException e) when ((e.HResult & 0xffff) == 80 || (e.HResult & 0xffff) == 183)
                {
                    string next = Path.Combine(home, prefix + "-" + Guid.NewGuid().ToString("N") + ".log");
                    Disk.CheckPath(next);
                    fs = new FileStream(next, FileMode.CreateNew, FileAccess.Write, FileShare.Read);
                }
                using var file = new StreamWriter(fs);
                file.WriteLine(error);
            }
            catch { }
            return 1;
        }
    }
}

internal sealed class Projector : Form
{
    readonly ProjectorSession session;
    readonly WebView2 view = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.Black };
    readonly Timer tick = new() { Interval = 33 };
    readonly AsyncTraceWriter trace;
    readonly DevStorage storage;
    readonly System.Threading.EventWaitHandle? stop;
    readonly string stopRequest = Guid.NewGuid().ToString("N");
    const int StopGraceMs = 2500;
    const int MaxNormalLineLength = 4096;
    const int MaxPhaseProfileLength = 131072;
    readonly string? profileRunId;
    readonly int profileParentPid;
    readonly long? profileQpcOrigin;
    readonly long? profileQpcFreq;
    readonly string? profileUtcOrigin;
    internal int ExitCode { get; private set; } = 2; // Missing, late or failed teardown receipt.
    readonly bool compare = Environment.GetEnvironmentVariable("CF7_DEV_COMPARE") == "1";
    System.Threading.EventWaitHandle? trialSignal;
    readonly bool markerTrial;
    readonly bool phaseProfile = Environment.GetEnvironmentVariable("CF7_DEV_PHASE_PROFILE") == "1";
    readonly bool firstUse = Environment.GetEnvironmentVariable("CF7_DEV_FIRST_USE") == "1";
    readonly bool gpuDrawer = Environment.GetEnvironmentVariable("CF7_DEV_DRAWER") == "gpu";
    readonly bool deProfile = Environment.GetEnvironmentVariable("CF7_DEV_DE_PROFILE") == "1";
    readonly bool skipUnchanged = Environment.GetEnvironmentVariable("CF7_DEV_SKIP_UNCHANGED") == "1";
    readonly VisualFrameSignal? visual;
    VisualScene? scene;
    readonly VisualHudReceiver? visualHud;
    bool visualHudFault;
    CoreWebView2? activeCore;
    HotProfile? hot;
    PointerReceiver? pointer;
    SocketLink? link;
    long probeAt, stopping, pulseAt;
    int pulseId;
    bool pendingPulse;
    bool ready, closed;
    int denied;

    public Projector(ProjectorSession session)
    {
        this.session = session;
        var stopId = Environment.GetEnvironmentVariable("CF7_DEV_STOP_ID");
        Environment.SetEnvironmentVariable("CF7_DEV_STOP_ID", null);
        if (Guid.TryParseExact(stopId, "N", out var id))
            stop = new System.Threading.EventWaitHandle(false, System.Threading.EventResetMode.ManualReset,
                @"Local\CF7DevStop_" + id.ToString("N"));
        trace = AsyncTraceWriter.Open(session.State);
        try
        {
            profileRunId = ParseRunId(Environment.GetEnvironmentVariable("CF7_PROFILE_RUN_ID"));
            profileParentPid = int.TryParse(Environment.GetEnvironmentVariable("CF7_PROFILE_PARENT_PID"),
                NumberStyles.Integer, CultureInfo.InvariantCulture, out int parsedParent) && parsedParent > 0
                ? parsedParent : session.Parent.Id;
            profileQpcOrigin = long.TryParse(Environment.GetEnvironmentVariable("CF7_PROFILE_QPC_ORIGIN"),
                NumberStyles.Integer, CultureInfo.InvariantCulture, out long parsedQpcOrigin)
                ? parsedQpcOrigin : null;
            profileQpcFreq = long.TryParse(Environment.GetEnvironmentVariable("CF7_PROFILE_QPC_FREQ"),
                NumberStyles.Integer, CultureInfo.InvariantCulture, out long parsedQpcFreq) && parsedQpcFreq > 0
                ? parsedQpcFreq : null;
            string? rawUtcOrigin = Environment.GetEnvironmentVariable("CF7_PROFILE_UTC_ORIGIN")?.Trim();
            profileUtcOrigin = string.IsNullOrEmpty(rawUtcOrigin) ? null : rawUtcOrigin;

            // The visual handshake reuses the per-process session name only.
            // A visual request must include a matching HUD and fixed source geometry.
            string? idText = Environment.GetEnvironmentVariable("CF7_DEV_TEXTURE_ID");
            Environment.SetEnvironmentVariable("CF7_DEV_TEXTURE_ID", null);
            string? source = Environment.GetEnvironmentVariable("CF7_DEV_MAIN_SOURCE");
            if (source == "texture-only")
            {
                if (!compare || !Guid.TryParseExact(idText, "N", out _)
                    || Environment.GetEnvironmentVariable("CF7_DEV_VISUAL") != "1"
                    || Environment.GetEnvironmentVariable("CF7_DEV_VISUAL_HUD") != "1"
                    || Environment.GetEnvironmentVariable("CF7_DEV_INTERNAL_DRS") != "1")
                    throw new InvalidDataException("Incomplete direct visual configuration.");
                visual = new VisualFrameSignal(idText!);
                visualHud = new VisualHudReceiver(idText!, session.Parent.Id, Log);
            }
            else if (source != "wgc" || idText != null)
                throw new InvalidDataException("Unknown presentation route.");
            string routeName = visual == null ? "wgc" : "visual-hud";
            Log("swf2es-0.1.75 Git host route=" + routeName);
            EmitProfileAnchor(routeName);
            trialSignal = TrialSignal.Arm(compare, visual != null, Log, out markerTrial);
            storage = new DevStorage(session.State, Path.Combine(session.Root, ProjectorSession.Movie), Log, Log);
            Text = "CF7 development player";
            StartPosition = FormStartPosition.Manual;
            FormBorderStyle = FormBorderStyle.None;
            BackColor = Color.Black;
            AutoScaleMode = AutoScaleMode.None;
            Bounds = new Rectangle(-3000, -2000, 1024, 576);
            if (visual == null) Controls.Add(view);
            tick.Tick += Tick;
        }
        catch
        {
            trace.Dispose();
            throw;
        }
    }

    static string? ParseRunId(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;
        string trimmed = raw.Trim();
        if (trimmed.Length != 32) return null;
        for (int i = 0; i < trimmed.Length; i++)
        {
            char c = trimmed[i];
            if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')))
                return null;
        }
        return trimmed.ToLowerInvariant();
    }

    void EmitProfileAnchor(string routeName)
    {
        string anchor = JsonSerializer.Serialize(new
        {
            type = "profile-anchor",
            v = 2,
            runId = profileRunId,
            pid = Environment.ProcessId,
            parentPid = profileParentPid,
            route = routeName,
            qpcOrigin = profileQpcOrigin,
            qpcFreq = profileQpcFreq,
            localQpcTicks = Stopwatch.GetTimestamp(),
            localQpcFreq = Stopwatch.Frequency,
            utcOrigin = profileUtcOrigin
        });
        LogJson("profile-anchor", anchor, isReceipt: true);
    }

    protected override bool ShowWithoutActivation => true;
    void Log(string message)
    {
        if (closed || message == null) return;
        trace.TryEnqueueReceipt(message.Length <= MaxNormalLineLength ? message : message[..MaxNormalLineLength]);
    }
    void LogTelemetry(string message)
    {
        if (closed || message == null) return;
        trace.TryEnqueueTelemetry(message.Length <= MaxNormalLineLength ? message : message[..MaxNormalLineLength]);
    }
    void LogJson(string type, string raw, bool isReceipt)
    {
        if (closed || raw == null) return;
        if (raw.Length > MaxNormalLineLength)
        {
            trace.TryEnqueueReceipt($"event=dev_log_oversized type={type} length={raw.Length}");
            return;
        }
        if (isReceipt) trace.TryEnqueueReceipt(raw);
        else trace.TryEnqueueTelemetry(raw);
    }
    string EnrichDevSettings(JsonElement row)
    {
        var obj = new JsonObject
        {
            ["type"] = "dev-settings",
            ["runId"] = profileRunId,
            ["parentPid"] = profileParentPid
        };
        foreach (var prop in row.EnumerateObject())
        {
            if (prop.Name is "type" or "runId" or "parentPid") continue;
            obj[prop.Name] = JsonNode.Parse(prop.Value.GetRawText());
        }
        return obj.ToJsonString();
    }
    void Post(object message)
    {
        if (!closed && ready) activeCore?.PostWebMessageAsJson(JsonSerializer.Serialize(message));
    }
    protected override async void OnLoad(EventArgs e)
    {
        base.OnLoad(e);
        tick.Start();
        try
        {
            var flags = "--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows --autoplay-policy=no-user-gesture-required";
            var env = await CoreWebView2Environment.CreateAsync(session.Browser, Path.Combine(session.State, "webview"),
                new CoreWebView2EnvironmentOptions(flags));
            if (closed) return;
            if (visual != null)
            {
                var root = Path.GetDirectoryName(session.Parent.MainModule!.FileName)!;
                scene = new VisualScene(this, Path.Combine(root, "FlashCompositorNative.dll"));
                activeCore = await scene.OpenAsync(env);
                Log("dev_visual world=composition media=off receipt=submitted");
            }
            else
            {
                await view.EnsureCoreWebView2Async(env);
                if (!closed) activeCore = view.CoreWebView2;
            }
            if (closed) return;
            Log("WebView2 " + env.BrowserVersionString);
            var core = activeCore ?? throw new InvalidOperationException("WebView initialization incomplete.");
            core.Settings.AreDevToolsEnabled = core.Settings.AreDefaultContextMenusEnabled =
                core.Settings.AreBrowserAcceleratorKeysEnabled = core.Settings.IsZoomControlEnabled =
                core.Settings.IsStatusBarEnabled = core.Settings.AreDefaultScriptDialogsEnabled = false;
            core.NavigationStarting += (_, args) => args.Cancel = ready || args.Uri != ProjectorSession.Page;
            core.FrameNavigationStarting += (_, args) => args.Cancel = true;
            core.DownloadStarting += (_, args) => args.Cancel = true;
            core.PermissionRequested += (_, args) => args.State = CoreWebView2PermissionState.Deny;
            core.NewWindowRequested += (_, args) => args.Handled = true;
            core.ProcessFailed += (_, args) => Fail("WebView failure " + args.ProcessFailedKind);
            core.NavigationCompleted += (_, args) => { if (!args.IsSuccess) Fail("Navigation " + args.WebErrorStatus); };
            core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All,
                CoreWebView2WebResourceRequestSourceKinds.All);
            core.WebResourceRequested += (_, args) =>
            {
                var uri = new Uri(args.Request.Uri);
                try
                {
                    if (args.Request.Method != "GET") throw new UnauthorizedAccessException();
                    var (stream, mime) = session.Open(uri);
                    args.Response = env.CreateWebResourceResponse(stream, 200, "OK", "Content-Type: " + mime +
                        "\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff");
                }
                catch (Exception ex)
                {
                    bool missing = ex is FileNotFoundException or DirectoryNotFoundException;
                    if (++denied <= 12) Log((missing ? "missing " : "blocked ") + uri.AbsolutePath);
                    args.Response = env.CreateWebResourceResponse(Stream.Null, missing ? 404 : 403, missing ? "Not Found" : "Forbidden", "");
                }
            };
            core.AddHostObjectToScript("storage", storage);
            core.WebMessageReceived += Message;
            // Always deliver explicit experiment switches before the player script
            // creates its AVM and renderer so Arm A emits dev-settings unconditionally.
            string options = JsonSerializer.Serialize(new
            {
                phaseProfile,
                firstUse,
                gpuDrawer,
                deProfile = phaseProfile && deProfile,
                skipUnchanged,
                visual = visual != null,
                markerEnabled = markerTrial && trialSignal != null,
                gpuTiming = !markerTrial && trialSignal != null
            });
            await core.AddScriptToExecuteOnDocumentCreatedAsync(
                "Object.defineProperty(globalThis,'__cf7Lab',{value:Object.freeze(" + options + ")});");
            if (closed || stopping != 0) return;
            core.Navigate(ProjectorSession.Page);
        }
        catch (Exception error) { Fail("Initialization " + error); }
    }

    void Message(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (closed || e.Source != ProjectorSession.Page) return;
        try
        {
            string raw = e.WebMessageAsJson;
            if (pointer?.TryHandleAck(raw) == true) return;
            using var doc = JsonDocument.Parse(raw);
            var row = doc.RootElement;
            int Id() => row.GetProperty("id").GetInt32();
            switch (row.GetProperty("type").GetString())
            {
                case "player-ready" when !ready:
                    Log("player-ready");
                    ready = true;
                    hot = HotProfile.TryArm(this, activeCore!, session, Log);
                    Log("motion interpolation=False");
                    pointer = new PointerReceiver(this, session.Parent.Id, msg => activeCore!.PostWebMessageAsJson(msg));
                    break;
                case "dev-visual-frame" when ready && visual != null && stopping == 0:
                    // A renderer-side submission notice, not a GPU completion or display fence.
                    visual.Publish(row.GetProperty("width").GetInt32(), row.GetProperty("height").GetInt32());
                    break;
                case "pulse-ack" when pendingPulse && Id() == pulseId:
                    pendingPulse = false;
                    pulseAt = Environment.TickCount64 + (row.GetProperty("raf").GetBoolean() ? 120 : 0);
                    break;
                case "socket-open":
                    if (!ready || Id() <= 0 || row.GetProperty("host").GetString() is not ("localhost" or "127.0.0.1")
                        || row.GetProperty("port").GetInt32() != session.Port) throw new InvalidDataException();
                    link?.Dispose();
                    link = new SocketLink(Id());
                    _ = link.Run(session.Port, Post, Log);
                    break;
                case "socket-send" when link != null && link.Id == Id():
                    link.Send(row.GetProperty("data").GetBytesFromBase64());
                    break;
                case "socket-close" when link != null && link.Id == Id():
                    link.Dispose();
                    link = null;
                    break;
                case "log":
                    LogJson("log", raw, isReceipt: true);
                    break;
                case "error":
                    LogJson("error", raw, isReceipt: true);
                    break;
                case "probe":
                    LogJson("probe", raw, isReceipt: false);
                    break;
                case "lab-schedule" when phaseProfile:
                    LogJson("lab-schedule", raw, isReceipt: false);
                    break;
                case "dev-settings":
                    LogJson("dev-settings", EnrichDevSettings(row), isReceipt: true);
                    break;
                case "phase-profile" when phaseProfile:
                    // Batched numeric samples can exceed the regular 4 KiB log cap.
                    // Never truncate a JSON record into an apparently usable sample.
                    if (raw.Length <= MaxPhaseProfileLength)
                        trace.TryEnqueueTelemetry(raw);
                    else Log($"event=dev_phase_profile result=oversized length={raw.Length}");
                    break;
                case "quit": BeginInvoke((Action)Close); break;
                case "stopped":
                    long elapsed = Environment.TickCount64 - stopping;
                    if (!ready || stopping == 0 || row.GetProperty("id").GetString() != stopRequest)
                    {
                        Fail("event=dev_projector_shutdown phase=unexpected");
                        break;
                    }
                    bool clean = elapsed <= StopGraceMs && row.GetProperty("ok").GetBoolean()
                        && row.GetProperty("storageErrors").GetInt32() == 0 && storage.Errors == 0;
                    ExitCode = clean && !visualHudFault ? 0 : 2;
                    Log($"event=dev_projector_shutdown phase=ack id={stopRequest} clean={clean} elapsed={elapsed} {storage.Summary} visualHudFault={visualHudFault} exitCode={ExitCode}");
                    ready = false;
                    BeginInvoke((Action)Close);
                    break;
            }
        }
        catch (Exception error) { Fail("Protocol " + error.GetType().Name); }
    }
    void Fail(string reason)
    {
        if (closed) return;
        ExitCode = 2;
        Log(reason);
        ready = false;
        BeginInvoke((Action)Close);
    }

    [DllImport("user32.dll")]
    static extern IntPtr GetParent(IntPtr window);

    void Tick(object? sender, EventArgs e)
    {
        long now = Environment.TickCount64;
        if (stopping != 0)
        {
            if (now - stopping > StopGraceMs && ready)
            {
                Log($"event=dev_projector_shutdown phase=timeout_unknown id={stopRequest} {storage.Summary}");
                ready = false;
                Close();
            }
            return;
        }
        if (stop?.WaitOne(0) == true || session.Parent.HasExited) { Close(); return; }
        if (!ready) return;
        if (trialSignal != null && trialSignal.WaitOne(0))
        {
            trialSignal.Dispose();
            trialSignal = null;
            string label = markerTrial ? "dev_world_marker" : "dev_gpu_window";
            try
            {
                string type = markerTrial ? "dev-world-marker" : "dev-gpu-window";
                Post(new { type, expiresUtcMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + 10000 });
                Log("event=" + label + " state=sent");
            }
            catch (Exception) { Log("event=" + label + " state=post_failed"); }
        }
        if (scene != null && visualHud != null)
        {
            try
            {
                var visible = Visible && WindowState != FormWindowState.Minimized && GetParent(Handle) != IntPtr.Zero;
                visualHud.Sync(scene, visible ? ClientSize : Size.Empty);
            }
            catch (Exception error)
            {
                // A compositor failure does not invalidate the VM. Retain the
                // normal final-write and shutdown acknowledgement path.
                visualHudFault = true;
                Log($"dev_hud_layer failed {error.GetType().Name} hr=0x{error.HResult:X8}");
                Close();
                return;
            }
        }
        if (pendingPulse || now < pulseAt) return;
        // Before reparenting there is no visible player surface. Keep the
        // prewarm/hidden clock alive without queueing pulses behind a busy VM.
        bool force = !Visible || (visual == null && !view.Visible) || WindowState == FormWindowState.Minimized || GetParent(Handle) == IntPtr.Zero;
        pendingPulse = true;
        Post(new { type = "pulse", id=++pulseId, force });
        if (now >= probeAt)
        {
            probeAt = now + 3000;
            Post(new { type = "probe" });
            if (phaseProfile && scene != null) LogTelemetry(scene.HeartbeatSummary);
        }
    }
    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        hot?.Dispose();
        hot = null;
        if (ready)
        {
            e.Cancel = true;
            if (stopping == 0)
            {
                stopping = Environment.TickCount64;
                Log($"event=dev_projector_shutdown phase=request id={stopRequest} tick={stopping} {storage.Summary}");
                try { Post(new {type = "shutdown", id = stopRequest}); }
                catch (Exception ex) { Fail("shutdown delivery unknown " + ex.GetType().Name); }
            }
            return;
        }
        if (scene != null) LogTelemetry(scene.HeartbeatSummary);
        Log($"event=dev_projector_shutdown phase=closing code={ExitCode} {storage.Summary}");
        closed = true;
        stop?.Dispose();
        tick.Stop();
        trialSignal?.Dispose();
        activeCore = null;
        try { scene?.Dispose(); }
        finally { visualHud?.Dispose(); }
        if (visual != null) view.Dispose();
        visual?.Dispose();
        pointer?.Dispose();
        link?.Dispose();
        session.Parent.Dispose();
        tick.Dispose();
        trace.CloseAndDrain(AsyncTraceWriter.DefaultDrainTimeoutMs);
        base.OnFormClosing(e);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            closed = true;
            trace.CloseAndDrain(AsyncTraceWriter.DefaultDrainTimeoutMs);
        }
        base.Dispose(disposing);
    }
}
