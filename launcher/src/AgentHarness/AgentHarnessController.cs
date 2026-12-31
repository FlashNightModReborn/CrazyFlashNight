using System;
using System.Diagnostics;
using System.IO;
using System.Text.RegularExpressions;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using CF7Launcher.Bus;
using CF7Launcher.Guardian;
using CF7Launcher.Guardian.WorldCompositor;
using CF7Launcher.Tasks;
using Newtonsoft.Json.Linq;
using SkiaSharp;

namespace CF7Launcher.AgentHarness
{
    /// <summary>
    /// Host-side coordinator for `--agent-harness` sessions.
    /// Owns AS2 command correlation, slot entry, save-and-exit barriers, panel/Web actions,
    /// event/log queries, and headless/lock-screen presentation scene-fence tracking.
    /// </summary>
    internal sealed class AgentHarnessController : IDisposable
    {
        private const uint DesktopReadObjects = 0x0001;

        [DllImport("user32.dll", SetLastError = true)]
        private static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool CloseDesktop(IntPtr hDesktop);

        private readonly AgentHarnessPolicy _policy;
        private readonly GuardianForm _form;
        private readonly GameLaunchFlow _launchFlow;
        private readonly AgentControlTask _agentControl;
        private readonly XmlSocketServer _socketServer;
        private readonly AgentHarnessEventHub _events;
        private readonly AgentHarnessWebBridge _webBridge;
        private readonly AgentHarnessPanelOpener _panelOpener;
        private readonly PanelHostController _panelHost;
        private readonly ModifierOverlay _modifierOverlay;
        private readonly FrameTask _frameTask;
        private readonly Func<Process> _flashProcessProvider;
        private readonly Func<uint, Action> _captureDialogueKey;
        private readonly Func<bool> _clickVictoryReturn;

        private readonly long _sessionStartUtcMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        private long _reqCounter;
        private long _fenceLockCounter;
        private int _lastFenceScene = -1;
        private long _lastFenceArmedUtcMs;
        private int _lastHeadlessSatisfiedScene = -1;
        private string _boundAs2Slot;
        private volatile bool _disposed;

        internal AgentHarnessController(
            AgentHarnessPolicy policy,
            GuardianForm form,
            GameLaunchFlow launchFlow,
            AgentControlTask agentControl,
            XmlSocketServer socketServer,
            AgentHarnessEventHub events,
            AgentHarnessWebBridge webBridge,
            AgentHarnessPanelOpener panelOpener,
            PanelHostController panelHost,
            ModifierOverlay modifierOverlay,
            FrameTask frameTask,
            Func<Process> flashProcessProvider, Func<uint, Action> captureDialogueKey = null,
            Func<bool> clickVictoryReturn = null)
        {
            _policy = policy ?? throw new ArgumentNullException(nameof(policy));
            _form = form ?? throw new ArgumentNullException(nameof(form));
            _launchFlow = launchFlow ?? throw new ArgumentNullException(nameof(launchFlow));
            _agentControl = agentControl ?? throw new ArgumentNullException(nameof(agentControl));
            _socketServer = socketServer ?? throw new ArgumentNullException(nameof(socketServer));
            _events = events ?? throw new ArgumentNullException(nameof(events));
            _webBridge = webBridge ?? throw new ArgumentNullException(nameof(webBridge));
            _panelOpener = panelOpener ?? throw new ArgumentNullException(nameof(panelOpener));
            _panelHost = panelHost;
            _modifierOverlay = modifierOverlay;
            _frameTask = frameTask;
            _flashProcessProvider = flashProcessProvider;
            _captureDialogueKey = captureDialogueKey;
            _clickVictoryReturn = clickVictoryReturn;
        }

        internal static bool IsInputDesktopLocked()
        {
            try
            {
                IntPtr desktop = OpenInputDesktop(0, false, DesktopReadObjects);
                if (desktop == IntPtr.Zero) return true;
                CloseDesktop(desktop);
                return false;
            }
            catch
            {
                return false;
            }
        }

        internal bool IsDesktopLockedOrMinimized()
        {
            if (_form == null || _form.IsDisposed) return false;
            bool formLocked = _form.IsSessionLocked;
            bool minimized = false;
            try
            {
                if (!_form.InvokeRequired)
                    minimized = _form.WindowState == FormWindowState.Minimized || !_form.Visible;
            }
            catch { }
            return formLocked || minimized || IsInputDesktopLocked();
        }

        internal void NotifyTransitionFrameRequired(int scene)
        {
            if (scene <= 0) return;
            Volatile.Write(ref _lastFenceScene, scene);
            Volatile.Write(ref _lastFenceArmedUtcMs, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        }

        internal bool ShouldSatisfySceneFenceHeadless(int scene)
        {
            if (_disposed || !_policy.AllowHeadlessFallback || scene <= 0)
                return false;
            if (!IsDesktopLockedOrMinimized())
                return false;

            long armedAt = (Volatile.Read(ref _lastFenceScene) == scene)
                ? Volatile.Read(ref _lastFenceArmedUtcMs)
                : _sessionStartUtcMs;
            long elapsed = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - armedAt;
            if (elapsed < _policy.HeadlessSceneFallbackDelayMs)
                return false;

            int prev = Interlocked.Exchange(ref _lastHeadlessSatisfiedScene, scene);
            if (prev != scene)
            {
                LogManager.Log("event=harness_headless_scene_fence_satisfied scene=" + scene
                    + " locked=" + (_form.IsSessionLocked || IsInputDesktopLocked())
                    + " elapsedMs=" + elapsed);
            }
            return true;
        }

        private Task<T> RunOnUiAsync<T>(Func<T> func, CancellationToken ct)
        {
            var tcs = new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);
            if (_form == null || _form.IsDisposed || !_form.IsHandleCreated)
            {
                tcs.TrySetException(new InvalidOperationException("host_form_unavailable"));
                return tcs.Task;
            }
            void Run()
            {
                try
                {
                    ct.ThrowIfCancellationRequested();
                    tcs.TrySetResult(func());
                }
                catch (Exception ex)
                {
                    tcs.TrySetException(ex);
                }
            }
            if (!_form.InvokeRequired) Run();
            else
            {
                try { _form.BeginInvoke(new Action(Run)); }
                catch (Exception ex) { tcs.TrySetException(ex); }
            }
            return tcs.Task;
        }

        internal async Task<JObject> SendAs2CommandAsync(JObject payload, int timeoutMs = 8000,
            CancellationToken ct = default, int? expectedGeneration = null)
        {
            if (_disposed)
                return new JObject { ["ok"] = false, ["error"] = "controller_disposed" };
            if (_socketServer == null || !_socketServer.IsClientReady)
                return new JObject { ["ok"] = false, ["error"] = "xmlsocket_not_ready" };

            if (timeoutMs < 250) timeoutMs = 250;
            if (timeoutMs > 60000) timeoutMs = 60000;

            string reqId = "ah_" + Interlocked.Increment(ref _reqCounter);
            JObject envelope = payload != null ? (JObject)payload.DeepClone() : new JObject();
            envelope["task"] = "cmd";
            envelope["action"] = "agentHarnessCmd";
            envelope["requestId"] = reqId;

            TaskCompletionSource<JObject> waiter = _events.RegisterAs2Waiter(reqId);
            string wire = envelope.ToString(Newtonsoft.Json.Formatting.None) + "\0";
            bool sent = expectedGeneration.HasValue
                ? _socketServer.TrySendIfGen(wire, expectedGeneration.Value)
                : _socketServer.TrySend(wire);
            if (!sent)
            {
                _events.RemoveAs2Waiter(reqId);
                return new JObject { ["ok"] = false, ["error"] = "xmlsocket_send_failed", ["requestId"] = reqId };
            }

            using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            cts.CancelAfter(timeoutMs);
            using var reg = cts.Token.Register(() => waiter.TrySetCanceled());
            try
            {
                return await waiter.Task.ConfigureAwait(false);
            }
            catch (TaskCanceledException)
            {
                _events.RemoveAs2Waiter(reqId);
                return new JObject { ["ok"] = false, ["error"] = "as2_command_timeout", ["requestId"] = reqId };
            }
        }

        private async Task<JObject> BindAs2Async(string slot, int timeoutMs, CancellationToken ct)
        {
            if (!AgentHarnessPolicy.IsValidAgentSlot(slot))
                return new JObject { ["ok"] = false, ["error"] = "invalid_agent_slot" };

            DateTime deadline = DateTime.UtcNow.AddMilliseconds(Math.Max(500, timeoutMs));
            JObject last = null;
            while (DateTime.UtcNow < deadline && !ct.IsCancellationRequested)
            {
                if (_socketServer != null && _socketServer.IsClientReady)
                {
                    last = await SendAs2CommandAsync(new JObject
                    {
                        ["sub"] = "bind",
                        ["slot"] = slot,
                        ["sessionEpoch"] = _policy.SessionEpoch
                    }, 2000, ct).ConfigureAwait(false);

                    if (last != null && last.Value<bool?>("ok") == true)
                    {
                        _boundAs2Slot = slot;
                        return last;
                    }
                }
                await Task.Delay(150, ct).ConfigureAwait(false);
            }
            return last ?? new JObject { ["ok"] = false, ["error"] = "as2_bind_timeout" };
        }

        private JObject ReadLaunchStatusSnapshot()
        {
            try
            {
                string raw = _agentControl.Handle(new JObject { ["action"] = "status" });
                return JObject.Parse(raw);
            }
            catch (Exception ex)
            {
                return new JObject
                {
                    ["ok"] = false,
                    ["error"] = "status_read_failed",
                    ["message"] = ex.Message
                };
            }
        }

        internal async Task<JObject> BuildStatusPayloadAsync(CancellationToken ct = default)
        {
            bool formVisible = false;
            string windowState = "Unknown";
            JObject visualState = null;
            try
            {
                if (_form != null && !_form.IsDisposed && _form.IsHandleCreated)
                {
                    var ui = await RunOnUiAsync(
                        () => (_form.Visible, _form.WindowState.ToString(), TryReadVisualState()), ct).ConfigureAwait(false);
                    formVisible = ui.Item1;
                    windowState = ui.Item2;
                    visualState = ui.Item3;
                }
            }
            catch { }
            return BuildStatusPayload(formVisible, windowState, visualState);
        }

        private JObject TryReadVisualState()
        {
            if (ObserveVisualState == null) return null;
            try { return ObserveVisualState(); } catch { return null; }
        }

        internal JObject BuildStatusPayload(bool? uiVisible = null, string uiWindowState = null, JObject visualState = null)
        {
            JObject launch = ReadLaunchStatusSnapshot();
            Process flashProc = null;
            try { flashProc = _flashProcessProvider?.Invoke(); } catch { }
            int flashPid = 0;
            try { if (flashProc != null && !flashProc.HasExited) flashPid = flashProc.Id; } catch { }

            bool desktopLocked = _form.IsSessionLocked || IsInputDesktopLocked();
            bool formVisible = uiVisible ?? false;
            string windowState = uiWindowState ?? "Unknown";
            if (!uiVisible.HasValue)
            {
                try
                {
                    if (!_form.IsDisposed && !_form.InvokeRequired)
                    {
                        formVisible = _form.Visible;
                        windowState = _form.WindowState.ToString();
                    }
                }
                catch { }
            }
            return new JObject
            {
                ["ok"] = true,
                ["pid"] = Process.GetCurrentProcess().Id,
                ["flashPid"] = flashPid,
                ["sessionEpoch"] = _policy.SessionEpoch,
                ["boundAs2Slot"] = _boundAs2Slot ?? "",
                ["bookDialogueProofVersion"] = 1,
                ["bookTestAssist"] = TestAssistEnabled,
                ["desktopLocked"] = desktopLocked,
                ["desktop"] = new JObject
                {
                    ["desktopLocked"] = desktopLocked,
                    ["sessionLocked"] = _form.IsSessionLocked,
                    ["inputDesktopLocked"] = IsInputDesktopLocked(),
                    ["formVisible"] = formVisible,
                    ["windowState"] = windowState,
                    ["allowHeadlessFallback"] = _policy.AllowHeadlessFallback
                },
                ["runtimeIdentity"] = _policy.RuntimeIdentity?.DeepClone(),
                ["launch"] = launch,
                ["activePanel"] = _panelHost?.ActivePanelName ?? "",
                ["activePanelInstanceId"] = _panelHost?.ActivePanelInstanceId ?? "",
                ["modifierOpen"] = _modifierOverlay?.IsOpen == true,
                ["visualState"] = visualState != null ? (JToken)visualState : JValue.CreateNull(),
                ["eventSeq"] = _events.CurrentEventSeq,
                ["logSeq"] = _events.CurrentLogSeq
            };
        }

        internal async Task<(JObject Result, Action OnResponseWritten)> HandleRpcAsync(
            string method,
            JObject @params,
            CancellationToken ct)
        {
            if (_disposed)
                return (new JObject { ["ok"] = false, ["error"] = "controller_disposed" }, null);

            switch (method)
            {
                case "session.ping":
                case "session.status":
                    return (await BuildStatusPayloadAsync(ct).ConfigureAwait(false), null);

                case "session.enter_slot":
                    return (await HandleEnterSlotAsync(@params, ct).ConfigureAwait(false), null);

                case "session.save_and_exit":
                    return await HandleSaveAndExitAsync(@params, ct).ConfigureAwait(false);

                case "session.shutdown":
                    return await HandleSaveAndExitAsync(new JObject
                    {
                        ["flushSave"] = false, ["closePanelsFirst"] = false
                    }, ct).ConfigureAwait(false);

                case "panel.open":
                    return (await _panelOpener.OpenAsync(@params, ct).ConfigureAwait(false), null);

                case "panel.close":
                    return (await _panelOpener.CloseAsync(@params, ct).ConfigureAwait(false), null);

                case "web.snapshot":
                    return (await _webBridge.SnapshotAsync(@params, ct).ConfigureAwait(false), null);

                case "web.act":
                    return (await _webBridge.ActAsync(@params, ct).ConfigureAwait(false), null);

                case "web.screenshot":
                    return (await _webBridge.ScreenshotAsync(@params, ct).ConfigureAwait(false), null);

                case "world.screenshot":
                    return (await HandleWorldScreenshotAsync(@params, ct).ConfigureAwait(false), null);

                case "world.snapshot":
                    return (await HandleWorldSnapshotAsync(@params, ct).ConfigureAwait(false), null);

                case "world.act":
                    return (await HandleWorldActAsync(@params, ct).ConfigureAwait(false), null);

                case "combat.hit_ledger":
                    {
                        if (_frameTask == null)
                            return (new JObject { ["ok"] = false, ["error"] = "frame_task_unavailable" }, null);
                        int offset = @params?.Value<int?>("offset") ?? 0;
                        int limit = @params?.Value<int?>("limit") ?? 100;
                        JObject page = _frameTask.BuildHitNumberLedgerPage(offset, limit);
                        page["ok"] = true;
                        return (page, null);
                    }

                case "events.wait_for":
                    return (await HandleEventsWaitForAsync(@params, ct).ConfigureAwait(false), null);

                case "logs.query":
                    {
                        long sinceSeq = @params?.Value<long?>("sinceSeq") ?? 0;
                        int limit = @params?.Value<int?>("limit") ?? 100;
                        string contains = @params?.Value<string>("contains");
                        string regex = @params?.Value<string>("regex");
                        JObject res = _events.QueryLogs(sinceSeq, limit, contains, regex);
                        res["ok"] = true;
                        return (res, null);
                    }

                default:
                    return (new JObject
                    {
                        ["ok"] = false,
                        ["error"] = "unknown_rpc_method",
                        ["method"] = method ?? ""
                    }, null);
            }
        }

        private async Task<JObject> EnsureBoundForCurrentSlotAsync(CancellationToken ct)
        {
            if (!string.IsNullOrEmpty(_boundAs2Slot))
                return null;

            JObject status = ReadLaunchStatusSnapshot();
            string runtimeSlot = status["saveRuntime"]?["savePath"]?.Value<string>()
                ?? status["save"]?["slot"]?.Value<string>();
            if (!AgentHarnessPolicy.IsValidAgentSlot(runtimeSlot))
                return new JObject { ["ok"] = false, ["error"] = "no_valid_agent_slot_loaded", ["slot"] = runtimeSlot ?? "" };

            JObject bindResp = await BindAs2Async(runtimeSlot, 4000, ct).ConfigureAwait(false);
            if (bindResp.Value<bool?>("ok") != true)
                return bindResp;
            return null;
        }

        internal Func<int, string, string, string, long, string, bool> IsCurrentManualCommit { get; set; }
        internal Func<string, string, bool> IsActiveBookRun { get; set; }
        internal Func<JObject> ObservePause { get; set; }
        internal Action RequestPause { get; set; }
        internal Func<bool, byte[], WorldCompositorController.LutLabGrabResult> GrabWorldFrame { get; set; }
        internal Func<JObject> ObserveVisualState { get; set; }

        internal static bool IsPathUnderAllowedRoots(string resolvedPath, string projectRoot, string stateRoot)
        {
            if (string.IsNullOrWhiteSpace(resolvedPath)) return false;
            string full = Path.GetFullPath(resolvedPath);
            bool Under(string root)
            {
                if (string.IsNullOrWhiteSpace(root)) return false;
                string normalized = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar)
                    + Path.DirectorySeparatorChar;
                return full.StartsWith(normalized, StringComparison.OrdinalIgnoreCase);
            }
            string tmpRoot = !string.IsNullOrWhiteSpace(projectRoot) ? Path.Combine(projectRoot, "tmp") : null;
            return Under(tmpRoot) || Under(stateRoot);
        }

        internal static string MapWorldGrabError(int code)
        {
            switch (code)
            {
                case NativeCompositorSession.GrabNoFrame: return "no_frame";
                case NativeCompositorSession.GrabExportUnavailable: return "grab_export_unavailable";
                case NativeCompositorSession.GrabBusy: return "grab_busy";
                case NativeCompositorSession.GrabTimeout: return "grab_timeout";
                case NativeCompositorSession.GrabGpuError: return "grab_gpu_error";
                case NativeCompositorSession.GrabNoWorldViewport: return "no_world_viewport";
                default: return "grab_failed:" + code;
            }
        }

        internal static byte[] EncodeBgraToPng(byte[] bgra, int width, int height)
        {
            if (bgra == null) throw new ArgumentNullException(nameof(bgra));
            if (width <= 0 || height <= 0) throw new ArgumentOutOfRangeException(nameof(width));
            long expectedBytes = (long)width * height * 4L;
            if (bgra.Length < expectedBytes)
                throw new ArgumentException("BGRA buffer smaller than width*height*4", nameof(bgra));

            // Backbuffer/WGC capture is opaque BGRA8; Opaque avoids transparent holes if alpha byte is zero.
            var info = new SKImageInfo(width, height, SKColorType.Bgra8888, SKAlphaType.Opaque);
            using var data = SKData.CreateCopy(bgra, (ulong)expectedBytes);
            using var pixmap = new SKPixmap(info, data.Data, width * 4);
            using var encoded = pixmap.Encode(SKEncodedImageFormat.Png, 100);
            if (encoded == null) throw new InvalidOperationException("Skia PNG encoding returned null");
            return encoded.ToArray();
        }

        internal static void WriteReplayBgra(string bgraPath, byte[] bgra, int width, int height)
        {
            long expectedBytes = (long)width * height * 4L;
            if (bgra == null || bgra.Length < expectedBytes)
                throw new ArgumentException("BGRA buffer smaller than width*height*4", nameof(bgra));
            using var fs = new FileStream(bgraPath, FileMode.Create, FileAccess.Write, FileShare.None);
            using var bw = new BinaryWriter(fs);
            bw.Write((uint)width);
            bw.Write((uint)height);
            bw.Write(bgra, 0, checked((int)expectedBytes));
        }

        internal static JObject CaptureWorldScreenshotCore(
            string projectRoot,
            string stateRoot,
            JObject options,
            Func<bool, byte[], WorldCompositorController.LutLabGrabResult> grabber,
            Func<JObject> visualStateProvider)
        {
            bool composite = options?.Value<bool?>("composite") ?? true;
            bool saveRawBgra = options?.Value<bool?>("saveRawBgra") ?? false;
            string requestedPath = options?.Value<string>("outputPath");
            string requestedBgraPath = options?.Value<string>("rawBgraPath");

            string tag = composite ? "world-composite-" : "world-raw-";
            string fileName = tag + DateTime.UtcNow.ToString("yyyyMMdd-HHmmssfff") + "-" + Guid.NewGuid().ToString("N").Substring(0, 6) + ".png";
            string resolvedPath = !string.IsNullOrWhiteSpace(requestedPath)
                ? (Path.IsPathRooted(requestedPath) ? Path.GetFullPath(requestedPath) : Path.GetFullPath(Path.Combine(projectRoot, requestedPath)))
                : Path.GetFullPath(Path.Combine(stateRoot, "screenshots", fileName));

            if (!IsPathUnderAllowedRoots(resolvedPath, projectRoot, stateRoot))
            {
                return new JObject
                {
                    ["ok"] = false,
                    ["success"] = false,
                    ["error"] = "screenshot_path_must_be_under_tmp"
                };
            }

            string resolvedBgraPath = null;
            if (saveRawBgra)
            {
                resolvedBgraPath = !string.IsNullOrWhiteSpace(requestedBgraPath)
                    ? (Path.IsPathRooted(requestedBgraPath) ? Path.GetFullPath(requestedBgraPath) : Path.GetFullPath(Path.Combine(projectRoot, requestedBgraPath)))
                    : Path.ChangeExtension(resolvedPath, ".bgra");
                if (!IsPathUnderAllowedRoots(resolvedBgraPath, projectRoot, stateRoot))
                {
                    return new JObject
                    {
                        ["ok"] = false,
                        ["success"] = false,
                        ["error"] = "bgra_path_must_be_under_tmp"
                    };
                }
            }

            JObject visualState = null;
            if (visualStateProvider != null)
            {
                try { visualState = visualStateProvider(); } catch { }
            }

            if (grabber == null)
            {
                return new JObject
                {
                    ["ok"] = false,
                    ["success"] = false,
                    ["error"] = "world_grab_unavailable",
                    ["composite"] = composite,
                    ["visualState"] = visualState != null ? (JToken)visualState : JValue.CreateNull()
                };
            }

            byte[] buffer = null;
            int width = 0, height = 0;
            int lastCode = NativeCompositorSession.GrabNoFrame;
            bool ok = false;
            int busyRetries = 0;
            for (int attempt = 0; attempt < 6; attempt++)
            {
                var res = grabber(composite, buffer);
                lastCode = res.Code;
                if (res.Code == NativeCompositorSession.GrabBufferTooSmall && res.Width > 0 && res.Height > 0)
                {
                    long bytesNeeded = (long)res.Width * res.Height * 4L;
                    if (bytesNeeded <= 0 || bytesNeeded > 64L * 1024L * 1024L)
                    {
                        return new JObject
                        {
                            ["ok"] = false,
                            ["success"] = false,
                            ["error"] = "grab_dimensions_out_of_bounds",
                            ["width"] = res.Width,
                            ["height"] = res.Height,
                            ["composite"] = composite
                        };
                    }
                    buffer = new byte[bytesNeeded];
                    continue;
                }
                if (res.Code == NativeCompositorSession.GrabBusy && busyRetries < 3)
                {
                    busyRetries++;
                    Thread.Sleep(35);
                    continue;
                }
                if (res.Code == NativeCompositorSession.GrabOk && buffer != null && res.Width > 0 && res.Height > 0)
                {
                    width = res.Width;
                    height = res.Height;
                    ok = true;
                    break;
                }
                break;
            }

            if (!ok)
            {
                return new JObject
                {
                    ["ok"] = false,
                    ["success"] = false,
                    ["error"] = lastCode == NativeCompositorSession.GrabBufferTooSmall
                        ? "grab_failed:size_unstable"
                        : MapWorldGrabError(lastCode),
                    ["grabCode"] = lastCode,
                    ["composite"] = composite,
                    ["visualState"] = visualState != null ? (JToken)visualState : JValue.CreateNull()
                };
            }

            Directory.CreateDirectory(Path.GetDirectoryName(resolvedPath));
            byte[] pngBytes = EncodeBgraToPng(buffer, width, height);
            File.WriteAllBytes(resolvedPath, pngBytes);
            if (saveRawBgra && resolvedBgraPath != null)
            {
                Directory.CreateDirectory(Path.GetDirectoryName(resolvedBgraPath));
                WriteReplayBgra(resolvedBgraPath, buffer, width, height);
            }

            if (visualStateProvider != null)
            {
                try { visualState = visualStateProvider(); } catch { }
            }

            var response = new JObject
            {
                ["ok"] = true,
                ["success"] = true,
                ["composite"] = composite,
                ["width"] = width,
                ["height"] = height,
                ["outputPath"] = resolvedPath,
                ["byteLength"] = pngBytes.Length,
                ["visualState"] = visualState != null ? (JToken)visualState : JValue.CreateNull()
            };
            if (saveRawBgra && resolvedBgraPath != null)
            {
                response["rawBgraPath"] = resolvedBgraPath;
                response["rawBgraByteLength"] = 8L + (long)width * height * 4L;
            }
            return response;
        }

        private Task<JObject> HandleWorldScreenshotAsync(JObject @params, CancellationToken ct)
        {
            return Task.Run(
                () => CaptureWorldScreenshotCore(
                    _policy.ProjectRoot,
                    _policy.StateRoot,
                    @params,
                    GrabWorldFrame,
                    ObserveVisualState),
                ct);
        }

        private async Task<JObject> HandleWorldSnapshotAsync(JObject @params, CancellationToken ct)
        {
            JObject bindErr = await EnsureBoundForCurrentSlotAsync(ct).ConfigureAwait(false);
            if (bindErr != null) return bindErr;

            var cmd = new JObject { ["sub"] = "world_snapshot" };
            if (@params?["pauseOnly"]?.Type == JTokenType.Boolean && (bool)@params["pauseOnly"]) {
                cmd["pauseOnly"] = true;
                var reply = await SendAs2CommandAsync(cmd, 6000, ct).ConfigureAwait(false);
                if (reply != null && ObservePause != null)
                    reply["hostPause"] = await RunOnUiAsync(ObservePause, ct).ConfigureAwait(false);
                return reply;
            }
            if (@params?["includePlayer"] != null)
                cmd["includePlayer"] = @params["includePlayer"].DeepClone();
            int timeoutMs = @params?.Value<int?>("timeoutMs") ?? 6000;
            return await SendAs2CommandAsync(cmd, timeoutMs, ct).ConfigureAwait(false);
        }

        // Read-only proof for scoped test actions. Never used for slot binding or saving.
        // AS2 checks the live book's origin against its binding before answering world_snapshot.
        internal static bool HasBookDialogueProof(Func<string, string, bool> activeRun, string bound, string current,
            string sessionEpoch, JObject reply)
            => HasActiveBookProof(activeRun, bound, current, sessionEpoch, reply)
                && reply["data"]["dialogue"] is JObject dialogue
                && JToken.DeepEquals(dialogue["active"], new JValue(true));

        private static bool HasActiveBookProof(Func<string, string, bool> activeRun, string bound, string current,
            string sessionEpoch, JObject reply)
        {
            if (!AgentHarnessPolicy.IsValidAgentSlot(bound) || bound.EndsWith('\n')
                || !CF7Launcher.Save.SaveSlotKey.IsRunSlot(current)
                || string.IsNullOrEmpty(sessionEpoch)
                || reply?["ok"]?.Type != JTokenType.Boolean || !(bool)reply["ok"]
                || !JToken.DeepEquals(reply["sessionEpoch"], new JValue(sessionEpoch))
                || !JToken.DeepEquals(reply["sub"], new JValue("world_snapshot"))
                || reply["data"] is not JObject world
                || !JToken.DeepEquals(world["slot"], new JValue(current))) return false;

            return activeRun?.Invoke(bound, current) == true;
        }

        // Optional preparation only. The caller cannot supply an expression, a command,
        // or a save path. Check the expected stage and wave against a new live sample.
        private bool TestAssistEnabled => _policy.IsolatedRuntimeCandidate
            && Environment.GetEnvironmentVariable("CF7_AGENT_TEST_ASSIST") == "1";

        internal static bool IsBookDebugRequest(JObject request)
        {
            return request != null
                && (string)request["act"] == "configure_book_debug"
                && request["seed"]?.Type == JTokenType.Integer
                && request["startMap"]?.Type == JTokenType.Integer
                && (string)request["bookId"] == "cf6-sting"
                && (string)request["routeId"] == "type61"
                && request.Value<long>("seed") >= 1
                && request.Value<long>("seed") < 2147483647
                && request.Value<int>("startMap") == 13;
        }

        internal static string PreparationCommand(string action, JObject request, JObject world)
        {
            if (request == null || world?["scene"] is not JObject scene || world["wave"] is not JObject wave
                || world["hero"] is not JObject hero || world["dialogue"] is not JObject dialogue
                || !JToken.DeepEquals(scene["inCombat"], new JValue(true))
                || !JToken.DeepEquals(hero["present"], new JValue(true))
                || hero["hp"]?.Type is not (JTokenType.Integer or JTokenType.Float) || (double)hero["hp"] <= 0
                || !JToken.DeepEquals(dialogue["active"], new JValue(false))
                || !JToken.DeepEquals(wave["finished"], new JValue(false))
                || world["slot"]?.Type != JTokenType.String || !JToken.DeepEquals(world["slot"],request["expectedSlot"])
                || scene["stageName"]?.Type != JTokenType.String || !JToken.DeepEquals(scene["stageName"],request["expectedStage"])
                || wave["subStage"]?.Type != JTokenType.Integer || !JToken.DeepEquals(wave["subStage"],request["expectedSubStage"])
                || wave["index"]?.Type != JTokenType.Integer || !JToken.DeepEquals(wave["index"],request["expectedWave"]))
                return null;
            if (action == "assist_heal") return "heal";
            if (action != "assist_clear" || world["units"] is not JArray units) return null;
            foreach (var row in units)
                if (row is JObject unit && (string)unit["faction"] == "enemy"
                    && unit["hp"]?.Type is JTokenType.Integer or JTokenType.Float && (double)unit["hp"] > 0)
                    return "killall";
            return null;
        }

        private async Task<JObject> PrepareWaveAsync(JObject request, string action, CancellationToken ct)
        {
            var refused = new JObject { ["ok"] = false, ["error"] = "assist_precondition_failed" };
            if (!TestAssistEnabled) return refused;
            string bound = _boundAs2Slot;
            string slot = (string)(ReadLaunchStatusSnapshot()["saveRuntime"] as JObject)?["savePath"];
            if (slot == null || !AgentHarnessPolicy.IsValidAgentSlot(bound)) return refused;
            var live = await SendAs2CommandAsync(new JObject {
                ["sub"] = "world_snapshot", ["includePlayer"] = false
            }, 3000, ct).ConfigureAwait(false);
            if (!HasActiveBookProof(IsActiveBookRun, bound, slot, _policy.SessionEpoch, live)) return refused;
            var world = (JObject)live["data"];
            string command = PreparationCommand(action, request, world);
            if (command == null || ct.IsCancellationRequested || _disposed || _boundAs2Slot != bound
                || slot != (string)(ReadLaunchStatusSnapshot()["saveRuntime"] as JObject)?["savePath"]
                || !_socketServer.IsClientReady) return refused;
            var envelope = new JObject { ["task"] = "console", ["command"] = command };
            if (!_socketServer.TrySend(envelope.ToString(Newtonsoft.Json.Formatting.None) + "\0")) return refused;
            return new JObject { ["ok"] = true, ["act"] = action, ["stage"] = "dispatched",
                ["provedBookSlot"] = slot, ["frame"] = world["frame"], ["wave"] = world["wave"] };
        }

        // Mirrors AgentHarnessService.openPanelFromHarness. Arena clears the door and
        // returns to it. Modifier has its own overlay gate. Unknown names stay with AS2.
        internal static Task<JObject> DispatchWorldActionAsync(
            string source, string current, JObject cmd, Func<Task<JObject>> send)
        {
            string panel = (string)cmd["act"] == "open_panel" ? cmd["panel"]?.ToString() : null;
            if ((panel is "settings" or "workbench" or "gym" or "bookshelf" or "npc-dungeon"
                or "npcshop" or "crafting" or "hairdresser" or "sleep" or "subway"
                or "egg-stage-select" or "surgery" or "garage")
                && AgentHarnessPanelOpener.RequiresStageSelectClose(source, current, panel))
                return Task.FromResult(new JObject { ["ok"] = false, ["error"] = "stage_select_close_required" });
            return send();
        }

        private async Task<JObject> HandleWorldActAsync(JObject @params, CancellationToken ct)
        {
            string source = _panelHost?.ActivePanelName;
            JObject bindErr = await EnsureBoundForCurrentSlotAsync(ct).ConfigureAwait(false);
            if (bindErr != null) return bindErr;

            // These inputs belong to the native window. Flash owns movement and combat keys.
            string action = (string)@params?["act"];
            if (action == "assist_clear" || action == "assist_heal")
                return await PrepareWaveAsync(@params, action, ct).ConfigureAwait(false);
            // Diagnostic opt-in only. AS2 rechecks the live slot and BookRun ownership at dispatch.
            if (action == "retained_cache" && (!TestAssistEnabled ||
                !AgentHarnessPolicy.IsValidAgentSlot(_boundAs2Slot) ||
                (string)@params?["expectedSlot"] != _boundAs2Slot ||
                (string)@params?["currentSlot"] != (string)(ReadLaunchStatusSnapshot()["saveRuntime"] as JObject)?["savePath"] ||
                (@params?["enabled"] != null && @params["enabled"].Type != JTokenType.Boolean)))
                return new JObject { ["ok"] = false, ["error"] = "foreground_probe_rejected" };
            if (action == "configure_book_debug")
            {
                if (!TestAssistEnabled || !IsBookDebugRequest(@params))
                    return new JObject { ["ok"] = false, ["error"] = "book_debug_rejected" };
                JObject debugCmd = new JObject
                {
                    ["sub"] = "world_act", ["act"] = action,
                    ["seed"] = @params.Value<long>("seed"), ["startMap"] = 13,
                    ["bookId"] = "cf6-sting", ["routeId"] = "type61"
                };
                return await SendAs2CommandAsync(debugCmd, 8000, ct).ConfigureAwait(false);
            }
            if (action == "assist_debug_clear")
            {
                if (!TestAssistEnabled)
                    return new JObject { ["ok"] = false, ["error"] = "debug_clear_rejected" };
                return await SendAs2CommandAsync(new JObject
                {
                    ["sub"] = "world_act", ["act"] = action
                }, 8000, ct).ConfigureAwait(false);
            }
            if (action == "advance_dialogue" || action == "return_after_victory" || action == "toggle_pause")
            {
                string bound = _boundAs2Slot;
                string provedBook = null;
                if (action == "advance_dialogue")
                {
                    var save = ReadLaunchStatusSnapshot()["saveRuntime"] as JObject;
                    string slot = (string)save?["savePath"];
                    if (slot != bound)
                    {
                        if (slot == null || !slot.StartsWith("bookrun_", StringComparison.Ordinal))
                            return new JObject { ["ok"] = false, ["error"] = "no_valid_agent_slot_loaded" };
                        var live = await SendAs2CommandAsync(new JObject {
                            ["sub"] = "world_snapshot", ["includePlayer"] = false
                        }, 4000, ct).ConfigureAwait(false);
                        if (!HasBookDialogueProof(IsActiveBookRun, bound, slot, _policy.SessionEpoch, live))
                            return new JObject { ["ok"] = false, ["error"] = "book_dialogue_unverified" };
                        provedBook = slot;
                    }
                }
                return await RunOnUiAsync(() =>
                {
                    // Recheck on the UI thread after the asynchronous proof. Never fall back
                    // to another slot (even the origin) if the book closed in the meantime.
                    string currentSlot = (string)(ReadLaunchStatusSnapshot()["saveRuntime"] as JObject)?["savePath"];
                    if (bound != _boundAs2Slot || !AgentHarnessPolicy.IsValidAgentSlot(bound)
                        || currentSlot != (provedBook ?? bound)
                        || (@params?["expectedSlot"] != null && !JToken.DeepEquals(@params["expectedSlot"], new JValue(currentSlot))))
                        return new JObject { ["ok"] = false, ["error"] = "no_valid_agent_slot_loaded" };
                    if (action == "toggle_pause") {
                        if (RequestPause == null) return new JObject { ["ok"]=false, ["error"]="pause_unavailable" };
                        RequestPause();
                        return new JObject { ["ok"]=true, ["act"]=action, ["stage"]="dispatched" };
                    }
                    if (action == "return_after_victory")
                    {
                        if (_clickVictoryReturn?.Invoke() != true)
                            return new JObject { ["ok"] = false, ["error"] = "victory_return_not_available" };
                        return new JObject { ["ok"] = true, ["act"] = action };
                    }
                    Action pressEnter = _captureDialogueKey?.Invoke(13);
                    if (pressEnter == null) return new JObject { ["ok"] = false, ["error"] = "dialogue_not_ready" };
                    pressEnter();
                    var advanced = new JObject { ["ok"] = true, ["act"] = "advance_dialogue" };
                    if (provedBook != null) advanced["provedBookSlot"] = provedBook;
                    return advanced;
                }, ct).ConfigureAwait(false);
            }

            JObject cmd = @params != null ? (JObject)@params.DeepClone() : new JObject();
            cmd["sub"] = "world_act";
            int timeoutMs = @params?.Value<int?>("timeoutMs") ?? 8000;
            return await DispatchWorldActionAsync(source, _panelHost?.ActivePanelName, cmd,
                () => SendAs2CommandAsync(cmd, timeoutMs, ct)).ConfigureAwait(false);
        }

        internal async Task<JObject> EnterSlotInternalAsync(string slot, bool fresh, int timeoutMs, CancellationToken ct)
        {
            if (!AgentHarnessPolicy.IsValidAgentSlot(slot)
                || (_policy.ArenaFixtureSlot != null && slot != _policy.ArenaFixtureSlot))
                return new JObject { ["ok"] = false, ["error"] = "invalid_agent_slot", ["slot"] = slot ?? "" };
            if (timeoutMs < 5000) timeoutMs = 5000;

            await RunOnUiAsync(() => { _form.EnsureNonActivatingBackgroundVisible(); return true; }, ct).ConfigureAwait(false);

            JObject existing = ReadLaunchStatusSnapshot();
            if (existing.Value<bool?>("readyForRuntimeAutomation") == true
                && string.Equals(existing["save"]?["slot"]?.Value<string>(), slot, StringComparison.Ordinal))
            {
                JObject bindExisting = await BindAs2Async(slot, 4000, ct).ConfigureAwait(false);
                JObject snapExisting = bindExisting.Value<bool?>("ok") == true
                    ? await SendAs2CommandAsync(new JObject { ["sub"] = "world_snapshot" }, 3000, ct).ConfigureAwait(false)
                    : null;
                return new JObject
                {
                    ["ok"] = true,
                    ["alreadyEntered"] = true,
                    ["slot"] = slot,
                    ["status"] = ReadLaunchStatusSnapshot(),
                    ["bind"] = bindExisting,
                    ["world"] = snapExisting?["data"]
                };
            }

            // Wait briefly for LaunchFlow to finish initial Idle transition if launched immediately.
            DateTime deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);
            while (DateTime.UtcNow < deadline && !ct.IsCancellationRequested)
            {
                string ls = existing.Value<string>("launchState");
                if (ls == "Idle" || ls == "Error") break;
                await Task.Delay(100, ct).ConfigureAwait(false);
                existing = ReadLaunchStatusSnapshot();
            }

            long sinceSeq = _events.CurrentEventSeq;
            JObject startResult = await RunOnUiAsync(() =>
            {
                string raw = _agentControl.Handle(new JObject
                {
                    ["action"] = "start",
                    ["slot"] = slot,
                    ["fresh"] = fresh,
                    ["rememberSlot"] = false,
                    ["deferReveal"] = false,
                    ["requireFlashReveal"] = true
                });
                return JObject.Parse(raw);
            }, ct).ConfigureAwait(false);

            if (startResult.Value<bool?>("success") != true)
                return startResult;

            JObject status = ReadLaunchStatusSnapshot();
            while (DateTime.UtcNow < deadline && !ct.IsCancellationRequested)
            {
                if (status.Value<bool?>("readyForRuntimeAutomation") == true)
                    break;

                string ls = status.Value<string>("launchState");
                if (string.Equals(ls, "Error", StringComparison.Ordinal))
                {
                    return new JObject
                    {
                        ["ok"] = false,
                        ["error"] = "launch_flow_error",
                        ["slot"] = slot,
                        ["status"] = status
                    };
                }

                int slice = Math.Max(50, Math.Min(250, (int)(deadline - DateTime.UtcNow).TotalMilliseconds));
                await _events.WaitForAsync(sinceSeq, null, slice, ct).ConfigureAwait(false);
                sinceSeq = _events.CurrentEventSeq;
                status = ReadLaunchStatusSnapshot();
            }

            if (status.Value<bool?>("readyForRuntimeAutomation") != true)
            {
                return new JObject
                {
                    ["ok"] = false,
                    ["error"] = "enter_slot_timeout",
                    ["slot"] = slot,
                    ["status"] = status
                };
            }

            int remainMs = Math.Max(3000, (int)(deadline - DateTime.UtcNow).TotalMilliseconds);
            JObject bindRes = await BindAs2Async(slot, remainMs, ct).ConfigureAwait(false);
            if (bindRes.Value<bool?>("ok") != true)
            {
                return new JObject
                {
                    ["ok"] = false,
                    ["error"] = "as2_bind_failed",
                    ["slot"] = slot,
                    ["bind"] = bindRes,
                    ["status"] = ReadLaunchStatusSnapshot()
                };
            }

            // Wait briefly for gameworld to instantiate after the "读盘" frame jump.
            JObject worldResp = null;
            DateTime worldDeadline = DateTime.UtcNow.AddMilliseconds(Math.Min(8000, Math.Max(2000, (int)(deadline - DateTime.UtcNow).TotalMilliseconds)));
            while (DateTime.UtcNow < worldDeadline && !ct.IsCancellationRequested)
            {
                worldResp = await SendAs2CommandAsync(new JObject { ["sub"] = "world_snapshot" }, 3000, ct).ConfigureAwait(false);
                if (worldResp.Value<bool?>("ok") == true
                    && worldResp["data"]?["worldPresent"]?.Value<bool?>() == true
                    && worldResp["data"]?["hero"]?["present"]?.Value<bool?>() == true)
                {
                    break;
                }
                await Task.Delay(120, ct).ConfigureAwait(false);
            }

            _events.RecordEvent("harness_slot_entered", "slot=" + slot, new JObject { ["slot"] = slot });
            return new JObject
            {
                ["ok"] = true,
                ["slot"] = slot,
                ["status"] = ReadLaunchStatusSnapshot(),
                ["bind"] = bindRes,
                ["world"] = worldResp?["data"]
            };
        }

        private Task<JObject> HandleEnterSlotAsync(JObject @params, CancellationToken ct)
        {
            string slot = @params?.Value<string>("slot") ?? _policy.AutoStartSlot;
            bool fresh = @params?.Value<bool?>("fresh") ?? false;
            int timeoutMs = @params?.Value<int?>("timeoutMs") ?? 45000;
            return EnterSlotInternalAsync(slot, fresh, timeoutMs, ct);
        }

        // This is a manual checkpoint. SaveManager uses the commit id as its operation id.
        // The waiter already correlates requestId. Recheck the live archive on the UI thread
        // immediately before preparing shutdown, also after a slow or delayed response.
        internal static bool ConfirmsSave(JObject reply, string epoch, string slot, int generation,
            Func<int, string, string, string, long, string, bool> current)
        {
            if (current == null || generation <= 0 || string.IsNullOrEmpty(epoch)
                || !AgentHarnessPolicy.IsValidAgentSlot(slot)
                || reply?["ok"] is not JValue { Value: true }
                || reply["sub"] is not JValue { Value: "flush_save" }
                || reply["sessionEpoch"] is not JValue { Value: string session } || session != epoch
                || reply["data"] is not JObject data
                || data["slot"] is not JValue { Value: string owner } || owner != slot
                || data["status"] is not JValue { Value: "confirmed" }
                || data["covered"] is not JValue { Value: true }
                || data["phase"] is not JValue { Value: "idle" }
                || data["dirty"] is not JValue { Value: false }
                || data["pendingRequest"] is not JValue { Value: false }
                || data["commitId"] is not JValue { Value: string commit } || string.IsNullOrWhiteSpace(commit)
                || data.Property("operationId") != null && !JToken.DeepEquals(data["operationId"], data["commitId"])
                || data["saveId"] is not JValue { Value: string id } || !Regex.IsMatch(id, @"\A[0-9a-f]{32}\z")
                || data["digest"] is not JValue { Value: string digest } || !Regex.IsMatch(digest, @"\A[0-9A-F]{64}\z")
                || data["rev"]?.Type != JTokenType.Integer || data["receiptRev"]?.Type != JTokenType.Integer
                || !JToken.DeepEquals(data["rev"], data["receiptRev"])
                || !long.TryParse(data["rev"].ToString(), out long rev) || rev is <= 0 or > 9007199254740991L)
                return false;
            return current(generation, slot, commit, id, rev, digest);
        }

        private async Task<(JObject Result, Action OnResponseWritten)> HandleSaveAndExitAsync(
            JObject @params,
            CancellationToken ct)
        {
            if (@params?.Property("flushSave") != null && @params["flushSave"].Type != JTokenType.Boolean)
                return (new JObject { ["ok"] = false, ["error"] = "invalid_flush_save" }, null);
            bool flushSave = @params?.Value<bool?>("flushSave") ?? true;
            bool closePanelsFirst = @params?.Value<bool?>("closePanelsFirst") ?? true;
            int timeoutMs = @params?.Value<int?>("timeoutMs") ?? 12000;

            if (closePanelsFirst && (_modifierOverlay?.IsOpen == true || !string.IsNullOrEmpty(_panelHost?.ActivePanelName)))
            {
                JObject closeRes = await _panelOpener.CloseAsync(new JObject { ["timeoutMs"] = 4000 }, ct).ConfigureAwait(false);
                if (closeRes.Value<bool?>("success") != true && @params?.Value<bool?>("strictClose") == true)
                    return (closeRes, null);
            }

            JObject status = ReadLaunchStatusSnapshot();
            string currentSlot = status["saveRuntime"]?["savePath"]?.Value<string>()
                ?? status["save"]?["slot"]?.Value<string>();
            JObject flushResp = null;
            JObject Failure(string error) => new JObject
            {
                ["ok"] = false, ["error"] = error, ["slot"] = currentSlot ?? "",
                ["flush"] = flushResp, ["commitConfirmed"] = false
            };

            int generation = 0;
            if (flushSave)
            {
                if (status["saveRuntime"]?["loaded"]?.Value<bool?>() != true)
                    return (Failure("runtime_not_loaded"), null);
                if (!AgentHarnessPolicy.IsValidAgentSlot(currentSlot))
                    return (Failure("unsafe_slot_refused_save_and_exit"), null);
                if (IsCurrentManualCommit == null || !_socketServer.TryGetReadyGeneration(out generation))
                    return (Failure("archive_not_ready"), null);

                JObject bindErr = await EnsureBoundForCurrentSlotAsync(ct).ConfigureAwait(false);
                if (bindErr != null || _boundAs2Slot != currentSlot)
                {
                    flushResp = bindErr;
                    return (Failure("as2_bind_failed"), null);
                }
                flushResp = await SendAs2CommandAsync(new JObject { ["sub"] = "flush_save" }, timeoutMs, ct, generation)
                    .ConfigureAwait(false);
                if (flushResp?["ok"] is not JValue { Value: true })
                    return (Failure("save_not_confirmed"), null);
            }

            string actionId = "ah_exit_" + Interlocked.Increment(ref _fenceLockCounter);
            string failure = await RunOnUiAsync(() =>
            {
                if (flushSave && (_boundAs2Slot != currentSlot
                    || !ConfirmsSave(flushResp, _policy.SessionEpoch, currentSlot, generation, IsCurrentManualCommit)))
                    return "save_proof_mismatch";
                return _form.TryPrepareAgentRuntimeExit(actionId) ? null : "shutdown_fence_blocked";
            }, ct).ConfigureAwait(false);
            if (failure != null) return (Failure(failure), null);

            var result = new JObject
            {
                ["ok"] = true,
                ["actionId"] = actionId,
                ["slot"] = currentSlot ?? "",
                ["flush"] = flushResp,
                ["commitConfirmed"] = flushSave
            };
            return (result, () => _form.CompleteAgentRuntimeExit(actionId));
        }

        private async Task<JObject> HandleEventsWaitForAsync(JObject @params, CancellationToken ct)
        {
            long sinceSeq = @params?.Value<long?>("sinceSeq") ?? 0;
            int timeoutMs = @params?.Value<int?>("timeoutMs") ?? 10000;
            if (timeoutMs < 0) timeoutMs = 0;
            if (timeoutMs > 120000) timeoutMs = 120000;

            JObject filter = @params?["filter"] as JObject ?? @params;
            Predicate<AgentHarnessEvent> pred = AgentHarnessEventHub.BuildFilter(filter);
            var res = await _events.WaitForAsync(sinceSeq, pred, timeoutMs, ct).ConfigureAwait(false);
            return new JObject
            {
                ["ok"] = true,
                ["matched"] = res.Matched,
                ["lastSeq"] = res.LastSeq,
                ["event"] = res.Event != null ? (JToken)res.Event.ToJson() : JValue.CreateNull()
            };
        }

        public void Dispose()
        {
            _disposed = true;
        }
    }
}
