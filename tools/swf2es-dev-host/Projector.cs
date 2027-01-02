using System;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.IO.MemoryMappedFiles;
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
            form.RunProjector();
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
    readonly WebView2? view;
    readonly bool activeRootController;
    readonly bool overlap;
    readonly bool fresh;
    CoreWebView2Controller? rootController;
    long controllerCheckAt;
    readonly Timer tick = new() { Interval = 33 };
    readonly AsyncTraceWriter trace;
    readonly DevStorage storage;
    readonly System.Threading.EventWaitHandle? stop;
    readonly string? rendererPage;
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
    readonly string? gpuId;
    readonly bool gpuRoot;
    readonly PulseWindow? pulseWindow;
    GpuFramePublisher? gpuPublisher;
    bool gpuFault;
    IntPtr publishedRoot;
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
    readonly MovieAdmission admission = new();
    int denied;

    public Projector(ProjectorSession session)
    {
        this.session = session;
        var stopId = Environment.GetEnvironmentVariable("CF7_DEV_STOP_ID");
        Environment.SetEnvironmentVariable("CF7_DEV_STOP_ID", null);
        if (Guid.TryParseExact(stopId, "N", out var id))
        {
            rendererPage = @"Local\CF7DevRenderer_" + id.ToString("N");
            stop = new System.Threading.EventWaitHandle(false, System.Threading.EventResetMode.ManualReset,
                @"Local\CF7DevStop_" + id.ToString("N"));
        }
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
            if (Environment.GetEnvironmentVariable("CF7_DEV_GPU_WORLD") == "1")
            {
                if (!compare || source != "gpu-world" || !Guid.TryParseExact(idText, "N", out var gpu)
                    || idText != gpu.ToString("N")
                    || Environment.GetEnvironmentVariable("CF7_DEV_VISUAL") != "0"
                    || Environment.GetEnvironmentVariable("CF7_DEV_VISUAL_HUD") != "0"
                    || Environment.GetEnvironmentVariable("CF7_DEV_INTERNAL_DRS") != "1")
                    throw new InvalidDataException("Incomplete GPU world configuration.");
                gpuId = idText;
            }
            else if (source == "texture-only")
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
            gpuRoot = Environment.GetEnvironmentVariable("CF7_DEV_GPU_ROOT") == "1";
            if (gpuRoot && gpuId == null)
                throw new InvalidDataException("A hidden GPU projector requires the GPU world route.");
            activeRootController = gpuRoot && Environment.GetEnvironmentVariable("CF7_DEV_GPU_ROOT_CONTROLLER") == "active";
            overlap = gpuRoot && Environment.GetEnvironmentVariable("CF7_DEV_GPU_ROOT_PACE") == "overlap";
            fresh = gpuRoot && Environment.GetEnvironmentVariable("CF7_DEV_GPU_ROOT_PACE") == "fresh";
            if ((overlap || fresh) && (phaseProfile || skipUnchanged))
                throw new InvalidDataException("GPU root experimental scheduling requires ordinary player updates.");
            if (Environment.GetEnvironmentVariable("CF7_DEV_GPU_ROOT_STATS") == "1")
                pulseWindow = new PulseWindow();
            string routeName = gpuId != null ? "gpu-world" : visual == null ? "wgc" : "visual-hud";
            Log(ProjectorSession.Backend + " Git host route=" + routeName);
            EmitProfileAnchor(routeName);
            trialSignal = TrialSignal.Arm(compare, source!, Log, out markerTrial);
            storage = new DevStorage(session.State, Path.Combine(session.Root, ProjectorSession.Movie), Log, Log);
            Text = "CF7 development player";
            StartPosition = FormStartPosition.Manual;
            FormBorderStyle = FormBorderStyle.None;
            BackColor = Color.Black;
            AutoScaleMode = AutoScaleMode.None;
            Bounds = new Rectangle(-3000, -2000, 1024, 576);
            if (!activeRootController)
            {
                view = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.Black };
                if (visual == null) Controls.Add(view);
            }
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
            gpuRoot,
            qpcOrigin = profileQpcOrigin,
            qpcFreq = profileQpcFreq,
            localQpcTicks = Stopwatch.GetTimestamp(),
            localQpcFreq = Stopwatch.Frequency,
            utcOrigin = profileUtcOrigin
        });
        LogJson("profile-anchor", anchor, isReceipt: true);
    }

    protected override bool ShowWithoutActivation => true;

    // Application.Run(Form) would show the Form before the startup callback.
    // Retain a technical HWND for WebView2, IPC and process identity only.
    internal void RunProjector()
    {
        if (!gpuRoot) { Application.Run(this); return; }
        using var loop = new ApplicationContext();
        FormClosed += (_, _) => loop.ExitThread();
        _ = Handle;
        if (view != null) _ = view.Handle;
        Log($"event=dev_gpu_root state=created hwnd={Handle.ToInt64()} visible={Visible} parent={GetParent(Handle)}");
        BeginInvoke((Action)InitializePlayer);
        Application.Run(loop);
    }

    protected override void SetVisibleCore(bool value) => base.SetVisibleCore(value && !gpuRoot);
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
        obj["rootController"] = activeRootController ? "active" : "default";
        return obj.ToJsonString();
    }
    void Post(object message)
    {
        if (!closed && ready) activeCore?.PostWebMessageAsJson(JsonSerializer.Serialize(message));
    }
    protected override void OnLoad(EventArgs e)
    {
        base.OnLoad(e);
        if (!gpuRoot) InitializePlayer();
    }
    // The WinForms wrapper copies Control.Visible (false under a hidden
    // parent) into IsVisible. Give an explicitly selected root its own
    // controller. The top-level technical HWND always stays hidden.
    bool ControllerMatches(IntPtr parent)
    {
        if (!activeRootController) return true;
        try
        {
            return rootController is { IsVisible: true } c && c.ParentWindow == parent
                && c.Bounds == ClientRectangle && c.Bounds.Width > 0 && c.Bounds.Height > 0;
        }
        catch (Exception ex)
        {
            Log("event=dev_root_controller state=query_failed error=" + ex.GetType().Name);
            return false;
        }
    }
    async void InitializePlayer()
    {
        if (closed || stopping != 0) return;
        tick.Start();
        try
        {
            var flags = "--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows --autoplay-policy=no-user-gesture-required";
            if (gpuId != null) flags += " --enable-features=msWebView2TextureStream";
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
            else if (activeRootController)
            {
                var window = Handle;
                var next = await env.CreateCoreWebView2ControllerAsync(window);
                if (closed || stopping != 0 || IsDisposed || Disposing)
                {
                    next.Close();
                    return;
                }
                rootController = next;
                if (!IsHandleCreated || Handle != window || IsWindowVisible(window) || GetParent(window) != IntPtr.Zero)
                    throw new InvalidOperationException("Unexpected controller parent.");
                next.DefaultBackgroundColor = Color.Black;
                next.AllowExternalDrop = false;
                next.MoveFocusRequested += (_, args) => args.Handled = true;
                next.AcceleratorKeyPressed += (_, args) => args.Handled = true;
                next.GotFocus += (_, _) => {
                    if (closed || stopping != 0) return;
                    gpuFault = true;
                    Log("event=dev_root_controller state=unexpected_focus");
                    BeginInvoke((Action)Close);
                };
                next.Bounds = ClientRectangle;
                next.IsVisible = true;
                activeCore = next.CoreWebView2;
            }
            else
            {
                if (view == null) throw new InvalidOperationException("Missing player control.");
                await view.EnsureCoreWebView2Async(env);
                if (!closed) activeCore = view.CoreWebView2;
            }
            if (closed) return;
            Log("WebView2 " + env.BrowserVersionString);
            var core = activeCore ?? throw new InvalidOperationException("WebView initialization incomplete.");
            if (gpuId != null) {
                gpuPublisher = new GpuFramePublisher(env, session, gpuId, Log);
                if (gpuRoot)
                {
                    // Same Win32 passive style as the embedded route. Only the
                    // projector STA can disable this technical top-level HWND.
                    var window = Handle;
                    EnableWindow(window, false);
                    if (!IsHandleCreated || Handle != window || IsWindowEnabled(window)
                        || IsWindowVisible(window) || GetParent(window) != IntPtr.Zero || !ControllerMatches(window))
                        throw new InvalidOperationException("Hidden GPU projector changed identity.");
                    if (activeRootController)
                        Log($"event=dev_root_controller state=verified visible=true hostVisible=false hostEnabled=false width={ClientSize.Width} height={ClientSize.Height}");
                    GpuFramePublisher.PublishRootIdentity(gpuId, window, session.Parent.Id);
                    publishedRoot = window;
                }
            }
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
                gpuWorld = gpuPublisher != null,
                gpuRoot,
                rootController = activeRootController ? "active" : "default",
                rootPace = fresh ? "fresh" : overlap ? "overlap" : "legacy",
                paceStats = pulseWindow != null,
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

    // One publication after the first movie draw. Context loss clears it.
    // Core retains the mapping for this child only, independently of frame transport.
    // A separate record in the existing session page. An odd sequence means a
    // write is in progress; the reader accepts only two matching even reads.
    void PublishRaster(JsonElement row)
    {
        if (rendererPage == null) return;
        try
        {
            int width = row.GetProperty("width").GetInt32(), height = row.GetProperty("height").GetInt32();
            int request = row.GetProperty("requestedSamples").GetInt32();
            int actual = row.GetProperty("actualSamples").ValueKind == JsonValueKind.Null
                ? 0 : row.GetProperty("actualSamples").GetInt32();
            int quality = row.GetProperty("quality").GetString() switch {
                "LOW" => 1, "MEDIUM" => 2, "HIGH" => 3, "BEST" => 4, _ => 0
            };
            if (width is < 1 or > 16384 || height is < 1 or > 16384 || quality == 0
                || request is not (1 or 2 or 4) || actual is < 0 or > 64) return;
            using var file = MemoryMappedFile.OpenExisting(rendererPage, MemoryMappedFileRights.ReadWrite);
            using var page = file.CreateViewAccessor(512, 24, MemoryMappedFileAccess.ReadWrite);
            int seq = page.ReadInt32(0) | 1;
            page.Write(0, seq);
            System.Threading.Thread.MemoryBarrier();
            page.Write(4, width); page.Write(8, height); page.Write(12, quality);
            page.Write(16, request); page.Write(20, actual);
            System.Threading.Thread.MemoryBarrier();
            page.Write(0, unchecked(seq + 1));
            Log($"event=dev_raster_receipt buffer={width}x{height} quality={quality} requested={request} actual={actual}");
        }
        catch (Exception) { /* Optional diagnostics cannot invalidate a successful paint. */ }
    }

    void PublishRenderer(JsonElement row)
    {
        if (rendererPage == null) return;
        try
        {
            using var file = MemoryMappedFile.OpenExisting(rendererPage, MemoryMappedFileRights.Write);
            using var page = file.CreateViewAccessor(0, 260, MemoryMappedFileAccess.Write);
            page.Write(0, 0);
            if (!row.TryGetProperty("name", out var value) || value.ValueKind != JsonValueKind.String
                || value.GetString() is not { Length: > 0 and <= 256 } name) return;
            foreach (char c in name) if (c is < ' ' or > '~') return;
            var bytes = System.Text.Encoding.ASCII.GetBytes(name);
            page.WriteArray(4, bytes, 0, bytes.Length);
            System.Threading.Thread.MemoryBarrier();
            page.Write(0, bytes.Length);
        }
        catch (Exception) { /* Optional diagnostic. Never interrupt the movie. */ }
    }

    void Message(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (closed || e.Source != ProjectorSession.Page) return;
        try
        {
            string raw = e.WebMessageAsJson;
            using var doc = JsonDocument.Parse(raw);
            var row = doc.RootElement;
            int Id() => row.GetProperty("id").GetInt32();
            switch (row.GetProperty("type").GetString())
            {
                case "cf7-pointer-ack":
                    // Do not parse pulse, socket and telemetry packets twice.
                    pointer?.TryHandleParsedAck(row, raw.Length);
                    break;
                case "player-ready" when !ready:
                    if (!ProjectorSession.MatchesPlayer(row))
                    {
                        Fail("event=dev_player_version_mismatch");
                        break;
                    }
                    // Check the named stop on the same STA as the grant. In
                    // particular a fast mode change can beat the first timer tick.
                    if (CancelBeforeGrant()) { BeginInvoke((Action)Close); break; }
                    if (!admission.TryGrant()) break;
                    activeCore!.AddHostObjectToScript("storage", storage);
                    Log("player-ready");
                    ready = true;
                    hot = HotProfile.TryArm(this, activeCore!, session, Log);
                    Log("motion interpolation=False");
                    pointer = new PointerReceiver(this, session.Parent.Id, msg => activeCore!.PostWebMessageAsJson(msg), gpuRoot);
                    Post(new { type = "start-movie" });
                    break;
                case "dev-raster-receipt" when ready && stopping == 0 && raw.Length <= 512:
                    PublishRaster(row);
                    break;
                case "dev-player-renderer" when ready && stopping == 0 && raw.Length <= 2048:
                    PublishRenderer(row);
                    break;
                case "dev-visual-frame" when ready && visual != null && stopping == 0:
                    // A renderer-side submission notice, not a GPU completion or display fence.
                    visual.Publish(row.GetProperty("width").GetInt32(), row.GetProperty("height").GetInt32());
                    break;
                case "pulse-ack" when pendingPulse && Id() == pulseId:
                    pendingPulse = false;
                    pulseWindow?.Ack();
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
                    if (!ProjectorSession.MatchesPlayer(row))
                    {
                        Fail("event=dev_player_version_mismatch");
                        break;
                    }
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
                    ExitCode = clean && !visualHudFault && !gpuFault ? 0 : 2;
                    Log($"event=dev_projector_shutdown phase=ack id={stopRequest} clean={clean} elapsed={elapsed} {storage.Summary} visualHudFault={visualHudFault} gpuFault={gpuFault} exitCode={ExitCode}");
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
        admission.Fail();
        ExitCode = 2;
        Log(reason);
        ready = false;
        BeginInvoke((Action)Close);
    }

    [DllImport("user32.dll")]
    static extern IntPtr GetParent(IntPtr window);

    [DllImport("user32.dll")]
    static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")]
    static extern bool IsWindowEnabled(IntPtr window);
    [DllImport("user32.dll")]
    static extern bool EnableWindow(IntPtr window, bool enabled);

    bool CancelBeforeGrant()
    {
        if (admission.Cancelled) return true;
        return stop?.WaitOne(0) == true && admission.TryCancel(true, !session.Parent.HasExited,
            !gpuFault && !visualHudFault && link == null && storage.Untouched);
    }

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
        if (stop?.WaitOne(0) == true || session.Parent.HasExited)
        {
            if (!ready) CancelBeforeGrant();
            Close();
            return;
        }
        if (gpuRoot && (!IsHandleCreated || IsWindowVisible(Handle) || GetParent(Handle) != IntPtr.Zero
            || (publishedRoot != IntPtr.Zero && (Handle != publishedRoot || IsWindowEnabled(publishedRoot)))))
        {
            gpuFault = true;
            Log("event=dev_gpu_root state=invalid_window");
            Close();
            return;
        }
        if (activeRootController && publishedRoot != IntPtr.Zero && now >= controllerCheckAt)
        {
            controllerCheckAt = now + 3000;
            if (!ControllerMatches(publishedRoot))
            {
                gpuFault = true;
                Log("event=dev_root_controller state=invalid");
                Close();
                return;
            }
        }
        if (gpuPublisher != null && !gpuPublisher.Check(now))
        {
            // Keep the ordinary final-write handshake after presentation fails.
            gpuFault = true;
            Close();
            return;
        }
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
        if (pulseWindow != null && pulseWindow.Tick(pendingPulse))
            LogTelemetry(pulseWindow.Drain());
        if (pendingPulse || now < pulseAt) return;
        // Before reparenting there is no visible player surface. Keep the
        // prewarm/hidden clock alive without queueing pulses behind a busy VM.
        // The explicit controller owns visibility. Let an active RAF suppress
        // forced host ticks while the technical parent stays hidden. If the
        // page really is hidden, advance() still handles document.hidden.
        bool force = !activeRootController && (gpuRoot || !Visible ||
            (visual == null && view?.Visible != true) ||
            WindowState == FormWindowState.Minimized || GetParent(Handle) == IntPtr.Zero);
        pendingPulse = true;
        pulseWindow?.Sent();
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
        if (gpuPublisher != null)
        {
            if (!gpuPublisher.Check(Environment.TickCount64)) gpuFault = true;
            gpuPublisher.Dispose();
            gpuPublisher = null;
        }
        hot?.Dispose();
        hot = null;
        if (ready)
        {
            e.Cancel = true;
            if (stopping == 0)
            {
                if (pulseWindow != null) LogTelemetry(pulseWindow.Drain());
                stopping = Environment.TickCount64;
                Log($"event=dev_projector_shutdown phase=request id={stopRequest} tick={stopping} {storage.Summary}");
                try { Post(new {type = "shutdown", id = stopRequest}); }
                catch (Exception ex) { Fail("shutdown delivery unknown " + ex.GetType().Name); }
            }
            return;
        }
        // Only cancellation explicitly requested by this launcher, before
        // the grant and with no storage activity, is a clean prewarm stop.
        if (admission.Cancelled && !gpuFault && !visualHudFault && storage.Untouched && link == null)
        {
            ExitCode = 0;
            Log($"event=dev_projector_shutdown phase=cancel_before_start {storage.Summary}");
        }
        if (scene != null) LogTelemetry(scene.HeartbeatSummary);
        if (gpuRoot) Log($"event=dev_gpu_root state=retiring visible={IsWindowVisible(Handle)} parent={GetParent(Handle)}");
        Log($"event=dev_projector_shutdown phase=closing code={ExitCode} {storage.Summary}");
        closed = true;
        stop?.Dispose();
        tick.Stop();
        trialSignal?.Dispose();
        activeCore = null;
        try { scene?.Dispose(); }
        finally { visualHud?.Dispose(); }
        if (visual != null) view?.Dispose();
        visual?.Dispose();
        pointer?.Dispose();
        link?.Dispose();
        // Keep WebView2 alive through the existing final-write handshake.
        // Release the explicitly owned controller on its STA before the HWND.
        if (rootController is { } controller)
        {
            rootController = null;
            try
            {
                controller.Close();
                trace.TryEnqueueReceipt("event=dev_root_controller state=retired");
            }
            catch (Exception ex)
            {
                ExitCode = 2;
                trace.TryEnqueueReceipt("event=dev_root_controller state=close_failed error=" + ex.GetType().Name);
            }
        }
        session.Parent.Dispose();
        tick.Dispose();
        trace.CloseAndDrain(AsyncTraceWriter.DefaultDrainTimeoutMs);
        base.OnFormClosing(e);
    }

    // One small accumulator for the optional experiment. RTT includes both
    // IPC trips and any time spent in JS. It is not a display timestamp.
    sealed class PulseWindow
    {
        long start, previous, sentAt;
        int ticks, waits, sent, acked;
        double peakTick, totalRtt, peakRtt;
        internal bool Tick(bool pending)
        {
            long at = Stopwatch.GetTimestamp();
            if (start == 0) start = at;
            if (previous != 0) peakTick = Math.Max(peakTick, Stopwatch.GetElapsedTime(previous, at).TotalMilliseconds);
            previous = at;
            ticks++;
            if (pending) waits++;
            return Stopwatch.GetElapsedTime(start, at).TotalMilliseconds >= 3000;
        }
        internal void Sent() { sentAt = Stopwatch.GetTimestamp(); sent++; }
        internal void Ack()
        {
            if (sentAt == 0) return;
            double elapsed = Stopwatch.GetElapsedTime(sentAt).TotalMilliseconds;
            totalRtt += elapsed;
            peakRtt = Math.Max(peakRtt, elapsed);
            sentAt = 0;
            acked++;
        }
        internal string Drain()
        {
            long now = Stopwatch.GetTimestamp();
            double age = sentAt == 0 ? 0 : Stopwatch.GetElapsedTime(sentAt, now).TotalMilliseconds;
            double window = start == 0 ? 0 : Stopwatch.GetElapsedTime(start, now).TotalMilliseconds;
            string row = FormattableString.Invariant(
                $"event=dev_pulse_window qpc={now} spanMs={window:F2} ticks={ticks} maxTickMs={peakTick:F2} pendingTicks={waits} sent={sent} ack={acked} rttSumMs={totalRtt:F2} rttMaxMs={peakRtt:F2} pendingMs={age:F2}");
            ticks = waits = sent = acked = 0;
            peakTick = totalRtt = peakRtt = 0;
            start = now;
            return row;
        }
    }
    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            closed = true;
            gpuPublisher?.Dispose();
            gpuPublisher = null;
            trace.CloseAndDrain(AsyncTraceWriter.DefaultDrainTimeoutMs);
        }
        base.Dispose(disposing);
    }
}
