// CF7:ME Guardian Process — 入口
// C# 5 语法

using System;
using System.Linq;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.CompilerServices;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using CF7Launcher.AgentHarness;
using CF7Launcher.AgentRuntime.Contracts;
using CF7Launcher.AgentRuntime.Integration;
using CF7Launcher.AgentRuntime.Security;
using CF7Launcher.AgentRuntime.Sessions;
using CF7Launcher.AgentRuntime.TrustedRunner;
using CF7Launcher.Bus;
using CF7Launcher.ArenaWorker;
using CF7Launcher.Config;
using CF7Launcher.Diagnostic;
using CF7Launcher.Guardian;
using CF7Launcher.Guardian.InputOwnership;
using CF7Launcher.Data;
using CF7Launcher.RagTerminal;
using CF7Launcher.Tasks;
using CF7Launcher.V8;
using CF7Launcher.Tooltips;
using Microsoft.Web.WebView2.Core;
using Newtonsoft.Json.Linq;

class Program
{
    internal sealed class AgentRuntimeSurfaceCache
    {
        private readonly object _sync = new object();
        private readonly SessionProcessIdentity _launcherProcess;
        private long _launcherHwnd;
        private long _flashHwnd;
        private long _webOverlayHwnd;
        private long _nativeHudHwnd;
        private SessionProcessIdentity _flashProcess;
        private volatile bool _regressionWorldInput;

        internal void EnableRegressionWorldInput() { lock (_sync) _regressionWorldInput = true; }

        internal AgentRuntimeSurfaceCache(
            SessionProcessIdentity launcherProcess)
        {
            _launcherProcess = launcherProcess
                ?? throw new ArgumentNullException(
                    nameof(launcherProcess));
        }

        internal void Update(
            long launcherHwnd,
            long flashHwnd,
            SessionProcessIdentity flashProcess,
            long webOverlayHwnd,
            long nativeHudHwnd)
        {
            lock (_sync)
            {
                _launcherHwnd = launcherHwnd;
                _flashHwnd =
                    flashProcess == null ? 0 : flashHwnd;
                _flashProcess = flashProcess;
                _webOverlayHwnd = webOverlayHwnd;
                _nativeHudHwnd = nativeHudHwnd;
            }
        }

        internal IReadOnlyCollection<WindowsSessionSurfaceSpec>
            CreateSpecs(LauncherAgentRuntimeTargetIds targets)
        {
            long launcherHwnd;
            long flashHwnd;
            long webOverlayHwnd;
            long nativeHudHwnd;
            SessionProcessIdentity flashProcess;
            lock (_sync)
            {
                launcherHwnd = _launcherHwnd;
                flashHwnd = _flashHwnd;
                webOverlayHwnd = _webOverlayHwnd;
                nativeHudHwnd = _nativeHudHwnd;
                flashProcess = _flashProcess;
            }

            var specs = new List<WindowsSessionSurfaceSpec>(4);
            if (launcherHwnd > 0)
            {
                specs.Add(
                    new WindowsSessionSurfaceSpec(
                        targets.Launcher,
                        SurfaceKind.Launcher,
                        AgentTargetSafetyKind.RuntimeOwned,
                        SessionSurfaceOwnerRelation
                            .LauncherTopLevel,
                        _launcherProcess,
                        launcherHwnd,
                        null,
                        0,
                        new[]
                        {
                            ObservationMode
                                .WindowGraphicsCapture
                        },
                        _regressionWorldInput
                            ? new[] { InputMode.SendInputGuarded }
                            : Array.Empty<InputMode>(),
                        10));
            }
            if (flashHwnd > 0 && flashProcess != null)
            {
                specs.Add(
                    new WindowsSessionSurfaceSpec(
                        targets.Flash,
                        SurfaceKind.Flash,
                        AgentTargetSafetyKind.RuntimeOwned,
                        SessionSurfaceOwnerRelation.FlashTopLevel,
                        flashProcess,
                        flashHwnd,
                        null,
                        0,
                        // Embedded Flash is a WS_CHILD surface. Until a
                        // production pixel producer is qualified for that
                        // topology, expose identity/geometry metadata only.
                        Array.Empty<ObservationMode>(),
                        Array.Empty<InputMode>(),
                        20));
            }
            if (launcherHwnd > 0 && webOverlayHwnd > 0)
            {
                specs.Add(
                    new WindowsSessionSurfaceSpec(
                        targets.WebOverlay,
                        SurfaceKind.WebOverlay,
                        AgentTargetSafetyKind.RuntimeOwned,
                        SessionSurfaceOwnerRelation.LauncherOwned,
                        _launcherProcess,
                        webOverlayHwnd,
                        targets.Launcher,
                        launcherHwnd,
                        new[]
                        {
                            ObservationMode
                                .WindowGraphicsCapture
                        },
                        new[]
                        {
                            InputMode.SendInputGuarded,
                            InputMode.DomainTransaction
                        },
                        30));
            }
            if (launcherHwnd > 0 && nativeHudHwnd > 0)
            {
                specs.Add(
                    new WindowsSessionSurfaceSpec(
                        targets.NativeHud,
                        SurfaceKind.NativeHud,
                        AgentTargetSafetyKind.RuntimeOwned,
                        SessionSurfaceOwnerRelation.LauncherOwned,
                        _launcherProcess,
                        nativeHudHwnd,
                        targets.Launcher,
                        launcherHwnd,
                        new[]
                        {
                            ObservationMode
                                .WindowGraphicsCapture
                        },
                        new[]
                        {
                            InputMode.SendInputGuarded
                        },
                        35));
            }
            return specs;
        }
    }

    internal static IReadOnlyDictionary<
        string,
        Func<LauncherAgentExactTargetBinding, bool>>
            CreateProductionAgentRuntimeTargetActivators(
                LauncherAgentRuntimeTargetIds targets)
    {
        if (targets == null)
            throw new ArgumentNullException(nameof(targets));
        // Embedded Flash is metadata-only in the frozen production
        // topology. Keep activation unavailable until a separately
        // qualified surface/input design replaces that topology.
        return new Dictionary<
            string,
            Func<LauncherAgentExactTargetBinding, bool>>();
    }

    // volatile: HandleUiThreadException 可能在 form 引用刚被赋值后立即跑 (Application.Run 早期),
    // 不写成 volatile 时 JIT 理论上能 hoist 出 null. 实际 UI 线程单点写 + 单点读, 但加 volatile 零成本上保险.
    static volatile GuardianForm _guardianForm;
    static int _fatalUiExceptionExiting;

    private static long ReadExistingWindowHandle(
        Control control)
    {
        try
        {
            if (control == null
                || control.IsDisposed
                || !control.IsHandleCreated)
            {
                return 0;
            }
            return control.Handle.ToInt64();
        }
        catch
        {
            return 0;
        }
    }

    // Qualification needs the same real HTML endpoint that owns settlement.
    // A selected endpoint without a live handle stays unavailable; never lend
    // the hidden legacy window its input identity. Ordinary sessions retain
    // their existing composition-help/intelligence routing.
    internal static long SelectAgentRuntimeWebHandle(string slot, bool compositionSelected,
        bool settlementSelected, long selectedHandle, long legacyHandle) =>
        compositionSelected || TrustedRegressionSlots.IsQualification(slot) && settlementSelected
            ? selectedHandle : legacyHandle;

    private static bool TryCaptureProcessIdentity(
        Process process,
        out SessionProcessIdentity identity)
    {
        identity = null;
        try
        {
            if (process == null || process.HasExited)
                return false;
            string path = process.MainModule?.FileName;
            if (string.IsNullOrWhiteSpace(path))
                return false;
            identity = new SessionProcessIdentity(
                process.Id,
                new DateTimeOffset(
                    process.StartTime.ToUniversalTime()),
                path);
            if (process.HasExited)
            {
                identity = null;
                return false;
            }
            return true;
        }
        catch
        {
            identity = null;
            return false;
        }
    }

    // 列车 C-C3：FATAL 时实名枚举端口占用者；纯诊断，任何枚举失败只降级
    // 文案，不得影响既有 FATAL 上报路径。
    private static readonly WindowsTcpOwnerProcessResolver
        s_tcpListenOwnerResolver =
            new WindowsTcpOwnerProcessResolver();

    private static string DescribePortOwner(int port)
    {
        try
        {
            int pid;
            string name;
            string reason;
            if (s_tcpListenOwnerResolver.TryResolveListenOwner(
                    port, out pid, out name, out reason))
            {
                if (pid == 4)
                {
                    return " owner=http.sys/系统内核态(pid 4)，"
                        + "可能是 URL 保留或系统服务";
                }
                return " owner=" + (name ?? "?")
                    + "(pid " + pid + ")";
            }
            return " owner=unknown("
                + (reason ?? "no_reason") + ")";
        }
        catch (Exception ex)
        {
            return " owner=unknown("
                + ex.GetType().Name + ")";
        }
    }

    private static string DescribeCandidateOwners(
        PortAllocator alloc)
    {
        try
        {
            if (alloc == null)
                return "";
            var parts = new List<string>();
            foreach (int candidate in alloc.PortList)
            {
                int pid;
                string name;
                string reason;
                if (!s_tcpListenOwnerResolver
                        .TryResolveListenOwner(
                            candidate,
                            out pid,
                            out name,
                            out reason))
                {
                    continue;
                }
                parts.Add(
                    candidate + ":" + (name ?? "?")
                        + "(" + pid + ")");
            }
            return " occupied={"
                + string.Join(",", parts) + "}";
        }
        catch (Exception ex)
        {
            return " occupied={enum_failed:"
                + ex.GetType().Name + "}";
        }
    }

    private static Task<bool> MarshalAgentRuntimeToUi(
        Control owner,
        Action callback,
        CancellationToken cancellationToken)
    {
        if (owner == null
            || callback == null
            || cancellationToken.IsCancellationRequested)
        {
            return Task.FromResult(false);
        }

        var completion = new TaskCompletionSource<bool>(
            TaskCreationOptions.RunContinuationsAsynchronously);
        int dispatchState = 0;
        CancellationTokenRegistration registration = default;
        if (cancellationToken.CanBeCanceled)
        {
            registration = cancellationToken.Register(
                delegate
                {
                    if (Interlocked.CompareExchange(
                            ref dispatchState,
                            2,
                            0) == 0)
                    {
                        completion.TrySetResult(false);
                    }
                });
        }
        _ = completion.Task.ContinueWith(
            delegate { registration.Dispose(); },
            CancellationToken.None,
            TaskContinuationOptions.ExecuteSynchronously,
            TaskScheduler.Default);

        Action run = delegate
        {
            if (Interlocked.CompareExchange(
                    ref dispatchState,
                    1,
                    0) != 0)
            {
                return;
            }
            try
            {
                callback();
                completion.TrySetResult(true);
            }
            catch (Exception ex)
            {
                completion.TrySetException(ex);
            }
        };

        try
        {
            if (owner.IsDisposed
                || !owner.IsHandleCreated)
            {
                if (Interlocked.CompareExchange(
                        ref dispatchState,
                        2,
                        0) == 0)
                {
                    completion.TrySetResult(false);
                }
            }
            else if (owner.InvokeRequired)
            {
                owner.BeginInvoke(run);
            }
            else
            {
                run();
            }
        }
        catch
        {
            if (Interlocked.CompareExchange(
                    ref dispatchState,
                    2,
                    0) == 0)
            {
                completion.TrySetResult(false);
            }
        }
        return completion.Task;
    }

    // 退出早期把 overlay form 立即 SW_HIDE, 防 KillFlash WaitForExit / Dispose 期间任何窗口背景闪现.
    // 直接走 Form.Hide() 等价 ShowWindow(SW_HIDE), 不会触发 FormClosing.
    static void HideOverlayForm(System.Windows.Forms.Form f)
    {
        if (f == null) return;
        try { if (f.IsDisposed || !f.IsHandleCreated) return; } catch { return; }
        try { f.Hide(); } catch { }
    }

    static void DrainAndDisposePlayerInfoSurface(
        CF7Launcher.Guardian.Hud.PlayerInfo.PlayerInfoSplitSurface surface)
    {
        if (surface == null) return;
        try
        {
            surface.BeginShutdown();
            // GuardianForm's process-wide ExitGuard fires at 8 seconds. The
            // surface cancellation normally drains in milliseconds; keep this
            // local deadline well inside the remaining shutdown budget.
            surface.WaitForDrainAsync(TimeSpan.FromSeconds(2))
                .GetAwaiter()
                .GetResult();
        }
        catch (TimeoutException ex)
        {
            LogPlayerInfoLifecycleBestEffort(
                "[PlayerInfoSplitSurface] shutdown drain timed out: " +
                ex.Message);
        }
        catch (ObjectDisposedException)
        {
        }
        catch (Exception ex)
        {
            LogPlayerInfoLifecycleBestEffort(
                "[PlayerInfoSplitSurface] shutdown drain failed: " +
                ex.Message);
        }
        try { surface.Dispose(); }
        catch (Exception ex)
        {
            LogPlayerInfoLifecycleBestEffort(
                "[PlayerInfoSplitSurface] dispose failed: " + ex.Message);
        }
    }

    static void LogPlayerInfoLifecycleBestEffort(string message)
    {
        try { LogManager.Log(message); }
        catch
        {
            // A diagnostic sink must not interrupt surface cleanup.
        }
    }

    static void HandleUiThreadException(Exception ex)
    {
        StartupDiagnostics.Exception("ui_thread_exception", ex);
        if (GuardianLifecycle.IsShuttingDown)
        {
            try { LogManager.Log("[Guardian] UI thread exception suppressed during shutdown:\n" + ex); } catch { }
            return;
        }

        if (Interlocked.Exchange(ref _fatalUiExceptionExiting, 1) != 0)
        {
            try { LogManager.Log("[Guardian] duplicate UI thread fatal exception dropped:\n" + ex); } catch { }
            return;
        }

        try { LogManager.Log("[Guardian] UI thread fatal exception; forcing shutdown:\n" + ex); } catch { }
        GuardianLifecycle.MarkShuttingDown();

        GuardianForm form = _guardianForm;
        if (form != null)
        {
            try
            {
                form.ForceExit();
                return;
            }
            catch (Exception exitEx)
            {
                try { LogManager.Log("[Guardian] ForceExit after UI fatal failed: " + exitEx); } catch { }
            }
        }

        try { Application.ExitThread(); } catch { }
        Environment.Exit(1);
    }

    [STAThread]
    static int Main(string[] args)
    {
        // This branch is the immutable unattended security identity. It must
        // execute before diagnostics, WinForms, project-root walk-up, native
        // bootstrap probing, or any worktree-controlled startup component.
        if (TrustedUnattendedRunner.IsInvocation(args))
        {
            if (CF7Launcher.Audio.AudioQualificationInvocationV1
                .ContainsFlagLike(args))
            {
                return 2;
            }
            return TrustedUnattendedRunner.Run(args);
        }

        // ExitGuard 覆盖测试探针（phase1 矩阵最后一行）：仅 CF7_EXITGUARD_PROBE=<毫秒>
        // 显式门控时激活，早于 diagnostics/启动组件，不触达存档/游戏启动。
        // 真实 GuardianForm + ForceExit 走完整 DoExit；OnShutdownEarly 注入
        // Thread.Sleep(ms) 阻塞，验证 ExitGuard 8s 强杀仍生效（exit code 1）。
        string exitGuardProbe = Environment.GetEnvironmentVariable("CF7_EXITGUARD_PROBE");
        if (exitGuardProbe != null)
        {
            int earlySleepMs;
            if (!int.TryParse(exitGuardProbe, out earlySleepMs)) earlySleepMs = 10000;
            return CF7Launcher.Guardian.ExitGuardProbe.Run(earlySleepMs);
        }

        // candidate runtime-only 是显式的人类验收能力，不能让目录 walk-up 隐式触发。
        string explicitProjectRoot = TryGetProjectRootFromArgs(args);
        bool arenaWorker = Array.IndexOf(args, "--arena-worker") >= 0 || Array.IndexOf(args, "--agent-harness") >= 0;
        if (arenaWorker)
            StartupFailureReporter.SuppressInteractiveDialogs = true;
        string earlyProjectRoot = explicitProjectRoot
                                  ?? TryWalkUpForProjectRoot(Environment.ProcessPath)
                                  ?? Path.GetDirectoryName(Environment.ProcessPath);
        StartupDiagnostics.Init(earlyProjectRoot);
        StartupDiagnostics.Mark("core.main_enter", "projectRoot=" + earlyProjectRoot);
        bool isolatedRuntimeCandidate;
        if (!VerifyDeployedRuntimeBundle(explicitProjectRoot, out isolatedRuntimeCandidate))
        {
            StartupDiagnostics.Exit("runtime_bundle_self_check_failed");
            return 2;
        }
        try
        {
            SessionInputAuthority.ValidateArgs(ref args,
                Environment.GetEnvironmentVariable("CF7_R1_PASSIVE_INPUT"),
                Environment.GetEnvironmentVariable("CF7_LEGACY_ACTIVE_FLASH_INPUT"));
            foreach (string arg in args)
            {
                if (arg.StartsWith("--", StringComparison.Ordinal)
                    && !arg.Equals("--project-root", StringComparison.OrdinalIgnoreCase)
                    && !arg.Equals("--unattended-bootstrap-request", StringComparison.OrdinalIgnoreCase)
                    && arg is not ("--arena-worker" or "--agent-harness" or "--bus-only" or "--force-webview-fail"
                        or "--legacy-http-automation" or CF7Launcher.Audio.AudioQualificationInvocationV1.Flag))
                    throw new ArgumentException("Unknown Core launch option.");
            }
        }
        catch(ArgumentException e)
        {
            StartupDiagnostics.Exception("r1_passive_mode_rejected",e);
            return 2;
        }
        ArenaWorkerPolicy workerPolicy;
        try
        {
            workerPolicy = ArenaWorkerPolicy.Parse(args, explicitProjectRoot, isolatedRuntimeCandidate);
        }
        catch (Exception ex)
        {
            StartupDiagnostics.Exception("arena_worker_invocation_rejected", ex);
            return 2;
        }
        string audioQualificationRunId;
        try
        {
            audioQualificationRunId =
                CF7Launcher.Audio.AudioQualificationInvocationV1.ResolveRunId(
                    args,
                    isolatedRuntimeCandidate);
        }
        catch (Exception ex)
        {
            StartupDiagnostics.Exception(
                "audio_v2_qualification_invocation_rejected",
                ex);
            StartupDiagnostics.Exit(
                "audio_v2_qualification_invocation_rejected");
            return 2;
        }
        AgentHarnessPolicy harnessPolicy;
        try
        {
            harnessPolicy = AgentHarnessPolicy.Parse(args, explicitProjectRoot, earlyProjectRoot, isolatedRuntimeCandidate);
        }
        catch (Exception ex)
        {
            StartupDiagnostics.Exception("agent_harness_invocation_rejected", ex);
            return 2;
        }
        using (workerPolicy)
        using (harnessPolicy)
            return MainAfterStartupDiagnostics(
                args, earlyProjectRoot, isolatedRuntimeCandidate, audioQualificationRunId, workerPolicy, harnessPolicy);
    }

    // Headless scripts normally probe through the native bootstrap first, but the invariant
    // must also survive manual Core.exe launch and future entrypoints. Reuse the native verifier
    // instead of maintaining a second manifest parser in managed code.
    static bool VerifyDeployedRuntimeBundle(string explicitProjectRoot, out bool isolatedRuntimeCandidate)
    {
        isolatedRuntimeCandidate = false;
        string baseDir = Path.GetFullPath(AppContext.BaseDirectory).TrimEnd(Path.DirectorySeparatorChar);
        DirectoryInfo runtimeDir = new DirectoryInfo(baseDir);
        if (!string.Equals(runtimeDir.Name, "runtime", StringComparison.OrdinalIgnoreCase)) return true;

        DirectoryInfo projectRoot = runtimeDir.Parent;
        if (projectRoot == null) return false;
        string bootstrap = Path.Combine(projectRoot.FullName, "CRAZYFLASHER7MercenaryEmpire.exe");
        if (!File.Exists(bootstrap)) return false;

        try
        {
            string verificationArgument = SelectRuntimeVerificationArgument(runtimeDir.FullName, explicitProjectRoot);
            isolatedRuntimeCandidate = verificationArgument == "--verify-runtime-only";
            StartupDiagnostics.Mark("runtime_bundle_self_check_start",
                "mode=" + (isolatedRuntimeCandidate ? "isolated_candidate" : "formal_runtime"));
            ProcessStartInfo psi = new ProcessStartInfo
            {
                FileName = bootstrap,
                Arguments = verificationArgument,
                UseShellExecute = false,
                CreateNoWindow = true,
                WorkingDirectory = projectRoot.FullName
            };
            using (Process probe = Process.Start(psi))
            {
                if (probe == null) return false;
                if (!probe.WaitForExit(60000))
                {
                    try { probe.Kill(true); } catch { }
                    return false;
                }
                bool verified = probe.ExitCode == 0;
                if (verified) CF7Launcher.FixedWebViewRuntime.AdmitVerifiedRuntime(runtimeDir.FullName);
                return verified;
            }
        }
        catch (Exception ex)
        {
            StartupDiagnostics.Exception("runtime_bundle_self_check_exception", ex);
            return false;
        }
    }

    // 未提交工作树的人类验收使用 producer 生成的隔离 candidate Core，并通过显式
    // --project-root 加载当前工作树。只有“显式项目根与 candidate 根不同”、candidate 位于
    // 该根的固定 producer 输出树、路径不含 reparse 别名、完整安装哨兵存在，且 metadata 与 runtime manifest 身份
    // 完全匹配时才允许 runtime-only；正式部署、坏 marker、身份漂移一律保持完整安装校验。
    internal static string SelectRuntimeVerificationArgument(string runtimeDirectory, string explicitProjectRoot)
    {
        return IsIsolatedRuntimeCandidate(runtimeDirectory, explicitProjectRoot)
            ? "--verify-runtime-only"
            : "--verify-only";
    }

    internal static bool IsIsolatedRuntimeCandidate(string runtimeDirectory, string explicitProjectRoot)
    {
        if (string.IsNullOrEmpty(runtimeDirectory) || string.IsNullOrEmpty(explicitProjectRoot)) return false;

        try
        {
            string runtimePath = Path.TrimEndingDirectorySeparator(Path.GetFullPath(runtimeDirectory));
            DirectoryInfo runtimeDir = new DirectoryInfo(runtimePath);
            if (!string.Equals(runtimeDir.Name, "runtime", StringComparison.OrdinalIgnoreCase)) return false;

            DirectoryInfo candidateRoot = runtimeDir.Parent;
            if (candidateRoot == null) return false;
            string selectedRoot = Path.TrimEndingDirectorySeparator(Path.GetFullPath(explicitProjectRoot));
            if (string.Equals(candidateRoot.FullName, selectedRoot, StringComparison.OrdinalIgnoreCase)) return false;
            if (!Directory.Exists(selectedRoot)) return false;
            if (!File.Exists(Path.Combine(selectedRoot, "crossdomain.xml"))) return false;
            if (!File.Exists(Path.Combine(selectedRoot, "launcher", "web", "bootstrap.html"))) return false;

            string candidateBase = Path.Combine(selectedRoot, "tmp", "runtime-candidates", "v2");
            string candidateBasePath = Path.TrimEndingDirectorySeparator(Path.GetFullPath(candidateBase));
            string candidateRootPath = Path.TrimEndingDirectorySeparator(candidateRoot.FullName);
            if (!candidateRootPath.StartsWith(candidateBasePath + Path.DirectorySeparatorChar,
                    StringComparison.OrdinalIgnoreCase))
                return false;
            if (HasReparsePointBelowRoot(runtimeDir, selectedRoot)) return false;

            string metadataPath = Path.Combine(candidateRoot.FullName, "runtime-build-metadata.v2.json");
            string manifestPath = Path.Combine(runtimePath, "cf7-runtime-manifest.tsv");
            if (!TryReadCandidateIdentity(metadataPath, out string metadataBuildIdentity, out string metadataPayloadClosure))
                return false;
            if (!TryReadManifestIdentity(manifestPath, out string manifestBuildIdentity, out string manifestPayloadClosure))
                return false;

            return string.Equals(metadataBuildIdentity, manifestBuildIdentity, StringComparison.OrdinalIgnoreCase)
                   && string.Equals(metadataPayloadClosure, manifestPayloadClosure, StringComparison.OrdinalIgnoreCase);
        }
        catch
        {
            return false;
        }
    }

    static bool TryReadCandidateIdentity(string metadataPath, out string buildIdentity, out string payloadClosure)
    {
        buildIdentity = null;
        payloadClosure = null;
        if (!File.Exists(metadataPath)) return false;
        long length = new FileInfo(metadataPath).Length;
        if (length <= 0 || length > 64 * 1024) return false;

        using (JsonDocument document = JsonDocument.Parse(File.ReadAllText(metadataPath)))
        {
            JsonElement root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object) return false;
            int schemaCount = 0;
            int buildCount = 0;
            int payloadCount = 0;
            foreach (JsonProperty property in root.EnumerateObject())
            {
                if (property.NameEquals("schema")) schemaCount++;
                else if (property.NameEquals("buildIdentityHash")) buildCount++;
                else if (property.NameEquals("payloadClosureHash")) payloadCount++;
            }
            if (schemaCount != 1 || buildCount != 1 || payloadCount != 1) return false;
            if (!root.TryGetProperty("schema", out JsonElement schema)
                || !string.Equals(schema.GetString(), "cf7-runtime-candidate-metadata.v2", StringComparison.Ordinal))
                return false;
            if (!root.TryGetProperty("buildIdentityHash", out JsonElement build)
                || !root.TryGetProperty("payloadClosureHash", out JsonElement payload))
                return false;

            buildIdentity = build.GetString();
            payloadClosure = payload.GetString();
            return IsSha256Hex(buildIdentity) && IsSha256Hex(payloadClosure);
        }
    }

    static bool TryReadManifestIdentity(string manifestPath, out string buildIdentity, out string payloadClosure)
    {
        buildIdentity = null;
        payloadClosure = null;
        if (!File.Exists(manifestPath)) return false;
        long length = new FileInfo(manifestPath).Length;
        if (length <= 0 || length > 1024 * 1024) return false;

        string[] lines = File.ReadAllLines(manifestPath);
        if (lines.Length == 0 || !string.Equals(lines[0], "cf7-runtime-manifest-v2", StringComparison.Ordinal))
            return false;
        for (int i = 1; i < lines.Length; i++)
        {
            string[] fields = lines[i].Split('\t');
            if (fields.Length != 2) continue;
            if (string.Equals(fields[0], "buildIdentityHash", StringComparison.Ordinal))
            {
                if (buildIdentity != null) return false;
                buildIdentity = fields[1];
            }
            else if (string.Equals(fields[0], "payloadClosureHash", StringComparison.Ordinal))
            {
                if (payloadClosure != null) return false;
                payloadClosure = fields[1];
            }
        }
        return IsSha256Hex(buildIdentity) && IsSha256Hex(payloadClosure);
    }

    static bool HasReparsePointBelowRoot(DirectoryInfo leaf, string rootPath)
    {
        string normalizedRoot = Path.TrimEndingDirectorySeparator(Path.GetFullPath(rootPath));
        DirectoryInfo current = leaf;
        while (current != null
               && !string.Equals(Path.TrimEndingDirectorySeparator(current.FullName), normalizedRoot,
                   StringComparison.OrdinalIgnoreCase))
        {
            if ((current.Attributes & FileAttributes.ReparsePoint) != 0) return true;
            current = current.Parent;
        }
        return current == null;
    }

    static bool IsSha256Hex(string value)
    {
        if (string.IsNullOrEmpty(value) || value.Length != 64) return false;
        for (int i = 0; i < value.Length; i++)
        {
            if (!Uri.IsHexDigit(value[i])) return false;
        }
        return true;
    }

    // 防止 JIT 内联导致 DpiAwarenessBootstrap.Initialize() 的异常栈折叠进 Main，影响 startup diagnostics 定位。
    [MethodImpl(MethodImplOptions.NoInlining)]
    static int MainAfterStartupDiagnostics(
        string[] args,
        string earlyProjectRoot,
        bool isolatedRuntimeCandidate,
        string audioQualificationRunId,
        ArenaWorkerPolicy workerPolicy,
        AgentHarnessPolicy harnessPolicy)
    {
        long processStart = Stopwatch.GetTimestamp();
        ProfileSession.SetProcessStart(processStart, DateTime.UtcNow);
        PerfTrace.SetProcessStart(processStart);
        DpiAwarenessBootstrap.Initialize();

        // 单例检查
        bool createdNew;
        Mutex mutex = new Mutex(true, workerPolicy?.MutexName ?? harnessPolicy?.MutexName ?? "Global\\CF7ME_Guardian", out createdNew);
        if (!createdNew)
        {
            StartupDiagnostics.Exit("singleton_already_running");
            mutex.Dispose();
            return 0;
        }

        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        // UI 线程未处理异常: 必须在第一次 WinForms 调用之前 SetUnhandledExceptionMode + 装 handler.
        // 退出期只写日志并压掉默认 ThreadExceptionDialog; 运行期仍按 fatal 处理并退出, 避免半状态继续跑.
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
        Application.ThreadException += delegate(object s, System.Threading.ThreadExceptionEventArgs te)
        {
            HandleUiThreadException(te.Exception);
        };

        // 非 UI 线程未处理异常：仅补日志（进程即将终止，CLR 自行处理）
        AppDomain.CurrentDomain.UnhandledException += delegate(object s, UnhandledExceptionEventArgs ue)
        {
            try { StartupDiagnostics.Mark("appdomain_unhandled_exception", Convert.ToString(ue.ExceptionObject)); } catch { }
            try { LogManager.Log("[Guardian] Unhandled exception:\n" + ue.ExceptionObject); } catch { }
        };

        bool completed = false;
        try
        {
            workerPolicy?.Claim();
            int result = Run(args, isolatedRuntimeCandidate, audioQualificationRunId, workerPolicy, harnessPolicy);
            completed = result == 0;
            return result;
        }
        catch (Exception ex)
        {
            StartupDiagnostics.Exception("core.main_unhandled_exception", ex);
            try { LogManager.Log("[Guardian] Main fatal exception:\n" + ex); } catch { }
            try
            {
                StartupFailureReporter.ReportTerminalFailure(
                    null,
                    earlyProjectRoot,
                    "core.main_unhandled_exception",
                    "CF7-LAUNCH-CORE-UNHANDLED",
                    "启动器发生未处理异常",
                    ex.GetType().FullName + ": " + ex.Message,
                    "请重启游戏；如果问题持续存在，请把诊断包发给开发组。",
                    null,
                    null,
                    null);
            }
            catch { }
            return 1;
        }
        finally
        {
            StartupDiagnostics.Mark("core.main_exit");
            mutex.ReleaseMutex();
            mutex.Dispose();
            if (completed && DevSwfBackend.CanChoose)
                CF7Launcher.Guardian.DevBackendSwitch.RestartAfterExit();
        }
    }

    /// <summary>
    /// 从命令行参数读 --project-root <abs path>（bootstrap 注入）。返回 null 表示没传或路径无效。
    /// </summary>
    static string TryGetProjectRootFromArgs(string[] args)
    {
        if (args == null) return null;
        for (int i = 0; i < args.Length - 1; i++)
        {
            if (string.Equals(args[i], "--project-root", StringComparison.OrdinalIgnoreCase))
            {
                string path = args[i + 1];
                if (!string.IsNullOrEmpty(path) && Directory.Exists(path))
                {
                    return Path.GetFullPath(path).TrimEnd('\\', '/');
                }
            }
        }
        return null;
    }

    /// <summary>
    /// 剥离 args 中已被 bootstrap injection 消费的 --project-root <path> 二元组，
    /// 让下游解析器看不到这两个 token。当前下游用 Array.IndexOf 检 flag，本不冲突；
    /// 防御未来位置参数解析撞上 "--project-root"/路径字符串造成误判。
    /// </summary>
    static string[] StripProjectRootArgs(string[] args)
    {
        if (args == null || args.Length == 0) return args;
        string[] tmp = new string[args.Length];
        int n = 0;
        for (int i = 0; i < args.Length; i++)
        {
            if ((string.Equals(args[i], "--project-root", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(
                        args[i],
                        "--unattended-bootstrap-request",
                        StringComparison.OrdinalIgnoreCase))
                && i + 1 < args.Length)
            {
                i++; // 跳过紧跟的路径值
                continue;
            }
            tmp[n++] = args[i];
        }
        if (n == args.Length) return args;
        string[] result = new string[n];
        Array.Copy(tmp, result, n);
        return result;
    }

    static string TryGetUnattendedBootstrapRequestFromArgs(
        string[] args)
    {
        if (args == null)
            return null;
        string result = null;
        for (int i = 0; i < args.Length; i++)
        {
            if (!string.Equals(
                    args[i],
                    "--unattended-bootstrap-request",
                    StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }
            if (result != null
                || i + 1 >= args.Length
                || string.IsNullOrWhiteSpace(args[i + 1])
                || !Path.IsPathFullyQualified(args[i + 1]))
            {
                throw new ArgumentException(
                    "The unattended bootstrap request must be one absolute path.");
            }
            result = Path.GetFullPath(args[++i]);
        }
        return result;
    }

    internal static bool IsLegacyHttpAutomationMode(
        string[] args)
    {
        if (args == null)
            return false;
        return Array.IndexOf(args, "--bus-only") >= 0
            || Array.IndexOf(
                args,
                "--legacy-http-automation") >= 0;
    }

    internal static bool IsKeyboardlessPassiveProbe(bool isolatedRuntimeCandidate, bool legacyHttpAutomation, string noWgc)
        => isolatedRuntimeCandidate && legacyHttpAutomation && string.Equals(noWgc, "1", StringComparison.Ordinal);

    internal static bool IsXmlSocketFlashLifecycleAuthorized(
        CF7Launcher.Guardian.GameLaunchFlow.State state)
    {
        return state
            == CF7Launcher.Guardian.GameLaunchFlow.State
                .WaitingConnect
            || state
                == CF7Launcher.Guardian.GameLaunchFlow.State
                    .WaitingHandshake
            || state
                == CF7Launcher.Guardian.GameLaunchFlow.State
                    .PrewarmHandshakeHeld
            || state
                == CF7Launcher.Guardian.GameLaunchFlow.State
                    .Embedding
            || state
                == CF7Launcher.Guardian.GameLaunchFlow.State
                    .WaitingGameReady
            || state
                == CF7Launcher.Guardian.GameLaunchFlow.State
                    .Ready;
    }

    /// <summary>
    /// 哨兵文件 walk-up：从 startExePath 所在目录向上找含 crossdomain.xml 的目录。
    /// crossdomain.xml 是 Flash socket 跨域策略文件，必须放在 projectRoot；存在即认作 projectRoot.
    /// 最多向上 6 层；找不到返回 null（调用方 fallback 到 ProcessPath 父目录）。
    /// </summary>
    static string TryWalkUpForProjectRoot(string startExePath)
    {
        if (string.IsNullOrEmpty(startExePath)) return null;
        try
        {
            string dir = Path.GetDirectoryName(startExePath);
            for (int i = 0; i < 6 && !string.IsNullOrEmpty(dir); i++)
            {
                if (File.Exists(Path.Combine(dir, "crossdomain.xml")))
                {
                    return Path.GetFullPath(dir).TrimEnd('\\', '/');
                }
                string parent = Path.GetDirectoryName(dir);
                if (parent == dir) break;  // 已到根
                dir = parent;
            }
        }
        catch { }
        return null;
    }

    static HighDpiCompatibilityResult DetectDpiCompatibility(string projectRoot, string coreExePath)
    {
        HighDpiCompatibilityResult core = HighDpiCompatibilityDetector.Detect(coreExePath);

        string bootstrapExePath = null;
        if (!string.IsNullOrEmpty(projectRoot))
            bootstrapExePath = Path.Combine(projectRoot, "CRAZYFLASHER7MercenaryEmpire.exe");
        HighDpiCompatibilityResult bootstrap = HighDpiCompatibilityDetector.Detect(bootstrapExePath);

        if (bootstrap != null && bootstrap.IsRiskyOverride) return bootstrap;
        if (core != null && core.IsRiskyOverride) return core;
        if (bootstrap != null && bootstrap.IsApplicationOverride) return bootstrap;
        if (core != null && core.IsApplicationOverride) return core;
        return core ?? bootstrap;
    }

    static int Run(
        string[] args,
        bool isolatedRuntimeCandidate,
        string audioQualificationRunId,
        ArenaWorkerPolicy workerPolicy,
        AgentHarnessPolicy harnessPolicy)
    {
        // 定位项目根目录:
        // 1. 优先 bootstrap 传 --project-root <abs>（FDD 产物在 projectRoot/runtime/ 子目录,
        //    AppContext.BaseDirectory != projectRoot, 必须显式传）
        // 2. 否则 fallback: 从 Environment.ProcessPath 向上 walk 找哨兵文件 crossdomain.xml,
        //    覆盖 dev 直跑 bin/Debug/net10.0-windows/win-x64/*.exe 的场景, 以及未来 packer 可能
        //    改变 Core 子目录名时的 robustness
        // 3. 都失败: 退而用 Environment.ProcessPath 父目录, 与历史行为一致（user 误点 Core 时
        //    至少不立刻 NullReferenceException, 由后续资产 verify 给出可读错误）
        string projectRoot = TryGetProjectRootFromArgs(args)
                             ?? TryWalkUpForProjectRoot(Environment.ProcessPath)
                             ?? Path.GetDirectoryName(Environment.ProcessPath);
        string exePath = Environment.ProcessPath;
        CF7Launcher.Audio.AudioQualificationDiagnosticsHostV1
            audioQualificationHost = null;
        CF7Launcher.Audio.AudioQualificationStimulusHostV1
            audioQualificationStimulusHost = null;
        StartupDiagnostics.Init(projectRoot);

        string unattendedBootstrapRequest =
            TryGetUnattendedBootstrapRequestFromArgs(args);
        // 剥离已消费的 --project-root <path>，避免下游 flag 检测撞上路径字符串
        args = StripProjectRootArgs(args);

        bool busOnly = Array.IndexOf(args, "--bus-only") >= 0;
        bool arenaWorker = workerPolicy != null || harnessPolicy != null;
        GraphicsLaunch.ReadSafeStart(!arenaWorker && !busOnly && !IsLegacyHttpAutomationMode(args)
            && unattendedBootstrapRequest == null && audioQualificationRunId == null && args.Length == 0);
        DevSwfBackend.Configure(projectRoot, isolatedRuntimeCandidate,
            !arenaWorker && !busOnly && !IsLegacyHttpAutomationMode(args) && audioQualificationRunId == null
            && unattendedBootstrapRequest == null && args.Length == 0
            && string.IsNullOrEmpty(Environment.GetEnvironmentVariable("CF7_ARENA_ACCEPTANCE_SLOT")));
        string stateRoot = DevSwfBackend.StateRoot(projectRoot);
        SessionInputAuthority r1 = null;
        if (!busOnly && !arenaWorker)
            r1 = new SessionInputAuthority(PassiveFlashInputMode.Disabled,
                battleDoorEnabled: Environment.GetEnvironmentVariable("CF7_BATTLE_DOOR_CARRY") != "0");
        bool legacyHttpAutomation =
            IsLegacyHttpAutomationMode(args);
        if (unattendedBootstrapRequest != null
            && legacyHttpAutomation)
        {
            throw new InvalidOperationException(
                "Unattended Agent Runtime requires the formal non-legacy standard entry.");
        }
        bool forceWebViewFail = Array.IndexOf(args, "--force-webview-fail") >= 0;
        StartupDiagnostics.LogCoreEnvironment(exePath, args, busOnly, forceWebViewFail);
        StartupDiagnostics.ProbeCoreSidecars();
        StartupDiagnostics.Mark(
            "core.run_start",
            "busOnly=" + busOnly
                + " controlPlane="
                + (legacyHttpAutomation
                    ? "legacy_http_automation"
                    : "agent_runtime"));
        LogManager.InitFileLog(projectRoot);
        if (DevSwfBackend.Enabled)
            LogManager.Log("[DevMain] " + DevSwfBackend.Mode + " isolated profile="
                + ProfileSession.RedactPath(stateRoot, projectRoot)
                + " source=" + DevSwfBackend.FrameSource
                + " compare=" + DevSwfBackend.Comparing);
        StartupDiagnostics.Mark("launcher_log.early_ready", "path=" + LogManager.LogFilePath);
        LogManager.Log("[Guardian] Early file log ready before WebView2 precheck");
        CF7Launcher.Fonts.RuntimeFontCatalog.Configure(projectRoot);
        StartupDiagnostics.Mark(
            "font_catalog.configure",
            CF7Launcher.Fonts.RuntimeFontCatalog.IsReady
                ? "ready"
                : "fallback=" + CF7Launcher.Fonts.RuntimeFontCatalog.Failure);
        PerfTrace.Init(projectRoot);
        PerfTrace.Mark("guardian.run_start");

        // Phase 1 (11b-β): WebView2 全局硬依赖 fail-closed 预检.
        // 正常模式必须 WebView2 Runtime 可用才能创建 BootstrapForm; bus-only 跳过.
        if (!busOnly)
        {
            long wv2CheckStart = Stopwatch.GetTimestamp();
            string wv2Error = null;
            if (forceWebViewFail)
            {
                wv2Error = "forced by --force-webview-fail flag";
            }
            else
            {
                try
                {
                    string wv2Version = CF7Launcher.FixedWebViewRuntime.EnsureAvailable();
                    StartupDiagnostics.Mark("webview2.precheck_ok", "version=" + wv2Version);
                }
                catch (Exception ex) { wv2Error = ex.Message; }
            }
            PerfTrace.Duration("webview2.runtime_precheck", wv2CheckStart,
                wv2Error == null ? "ok" : wv2Error);
            if (wv2Error != null)
            {
                LogManager.Log("[Guardian] FATAL: webview2_missing — exiting with code 1; detail=" + wv2Error);
                StartupFailureReporter.ReportTerminalFailure(
                    null,
                    projectRoot,
                    "webview2_missing",
                    "CF7-LAUNCH-WEBVIEW2-MISSING",
                    "WebView2 Runtime 不可用",
                    wv2Error,
                    "请验证或重新安装游戏文件以修复随游戏提供的 WebView2 运行时，然后重新启动游戏。",
                    null,
                    null,
                    null);
                PerfTrace.Mark("guardian.exit", "webview2_missing");
                ProfileSession.ShutdownDiagnostics(1000);
                LogManager.Shutdown();
                return 1;
            }
        }

        // Phase A: single-Form 模型。GuardianForm 承载 BootstrapPanel（正常模式）。
        // bus-only 模式 bootstrapWebDir=null，不创建 BootstrapPanel，FlashHostPanel 直接可见。
        long configStart = Stopwatch.GetTimestamp();
        StartupDiagnostics.Mark("config.load_start");
        AppConfig config = new AppConfig(projectRoot);
        string selectedPlayer = DevSwfBackend.Enabled ? DevSwfBackend.Projector : config.FlashPlayerPath;
        workerPolicy?.ValidateApplicationPaths(config);
        PerfTrace.Duration("config.load", configStart);
        StartupDiagnostics.Mark("config.load_ok",
            "preparationNavigationV1="
            + config.PreparationNavigationV1
            + " webView2DisableGpu=" + config.WebView2DisableGpu
            + " webView2DeveloperMode=" + config.WebView2DeveloperMode
            + " gpuPreference=" + config.GpuPreference);
        StartupDiagnostics.ProbeProjectFiles(projectRoot, selectedPlayer, config.SwfPath, !busOnly);

        string bootstrapWebDir = busOnly ? null : Path.Combine(projectRoot, "launcher", "web");
        long formStart = Stopwatch.GetTimestamp();
        StartupDiagnostics.Mark("guardian.form_construct_start", "bootstrapWebDir=" + (bootstrapWebDir ?? "(null)"));
        GuardianForm form = new GuardianForm(
            bootstrapWebDir,
            config.WebView2DisableGpu,
            config.WebView2AdditionalArgs,
            config.WebView2DeveloperMode,
            isolatedRuntimeCandidate,
            arenaWorkerMode: workerPolicy != null || harnessPolicy != null,
            arenaWorkerMinimalRendering: workerPolicy?.Performance.MaxRenderHeight == 180,
            passiveInput: r1);
        bool keyboardlessProbe = IsKeyboardlessPassiveProbe(isolatedRuntimeCandidate, legacyHttpAutomation,
            Environment.GetEnvironmentVariable("CF7_R1_PASSIVE_PROBE_NO_WGC"));
        if (form.KeyboardStartupFailure is string keyboardFailure && !keyboardlessProbe)
        {
            form.Dispose();
            LogManager.Log("[Guardian] FATAL: session_keyboard_unavailable — " + keyboardFailure);
            StartupFailureReporter.ReportTerminalFailure(
                null,
                projectRoot,
                "session_keyboard_unavailable",
                "CF7-LAUNCH-KEYBOARD-UNAVAILABLE",
                "游戏键盘输入未能初始化",
                keyboardFailure,
                "请关闭此提示后，从原启动入口重新启动游戏。若多次出现，请保留诊断包并反馈。",
                null,
                config.SwfPath,
                null);
            PerfTrace.Mark("guardian.exit", "session_keyboard_unavailable");
            ProfileSession.ShutdownDiagnostics(1000);
            LogManager.Shutdown();
            return 1;
        }
        if (keyboardlessProbe && form.KeyboardStartupFailure is string probeKeyboardFailure)
            LogManager.Log("[Guardian] Isolated passive probe has no physical keyboard source: " + probeKeyboardFailure);
        _guardianForm = form;
        if (r1 != null) form.BootstrapPanel?.BindInputAuthority(r1, r1);
        var tooltipCatalog = new TooltipCatalogSource(projectRoot, LogManager.Log);
        if (form.BootstrapPanel != null && tooltipCatalog.IsCheckout)
            form.BootstrapPanel.CheckoutEquipmentReference = () => tooltipCatalog.Snapshot.Archive;
        PerfTrace.Duration("guardian.form_construct", formStart);
        PerfTrace.Mark("guardian.form_constructed");
        StartupDiagnostics.Mark("guardian.form_construct_ok");

        // 文件日志已在 WebView2 预检前启用；这里幂等确认，GuardianForm 构造函数中已初始化 UI 通道。
        LogManager.InitFileLog(projectRoot);
        StartupDiagnostics.Mark("launcher_log.ready", "path=" + LogManager.LogFilePath);
        if (!string.IsNullOrEmpty(PerfTrace.TracePath))
            LogManager.Log("[PerfTrace] writing " + ProfileSession.RedactPath(PerfTrace.TracePath, projectRoot));

        LogManager.Log("[Guardian] Project root: " + projectRoot);

        // ====== 渲染合成层诊断 (config.toml diag* / env CF7_DIAG_* opt-in, 默认 OFF) ======
        // diagLayerAudit           启动 + ready + shutdown 三次 dump 所有 top-level HWND + WS_EX 标志
        // diagUlwMonitor           持续监控 OverlayBase.CommitBitmap 频率 / p50 / p95 / p99 / max
        // diagEtwDwm               订阅 Microsoft-Windows-Dwm-Core ETW provider (需 admin)
        // diagReportIntervalSec    ULW + ETW 报告周期, 默认 5s
        DiagnosticsBootstrap.Init(
            config.DiagLayerAudit,
            config.DiagUlwMonitor,
            config.DiagEtwDwm,
            config.DiagReportIntervalSec,
            config.DiagFocusTrace,
            projectRoot);

        // 开发用 Ctrl+G GPU 探针：仅 config.devGpuProbeHotkey=true 时启用。玩家版默认不注入。
        if (workerPolicy == null && harnessPolicy == null && config.DevGpuProbeHotkey)
            form.EnableDevGpuProbeHotkey();

        // Phase 2b: 用户级偏好 (lastPlayedSlot / introEnabled), 落盘到 launcher_user_prefs.json
        string acceptanceSlot = AgentHarnessPolicy.ArenaAcceptanceSlot(
            isolatedRuntimeCandidate && !arenaWorker && !busOnly && !legacyHttpAutomation
                && unattendedBootstrapRequest == null,
            Environment.GetEnvironmentVariable("CF7_ARENA_ACCEPTANCE_SLOT"));
        CF7Launcher.Config.UserPrefs userPrefs = workerPolicy != null
            ? new CF7Launcher.Config.UserPrefs(projectRoot, Path.Combine(workerPolicy.StateRoot, "preferences"))
            : (harnessPolicy != null
                ? new CF7Launcher.Config.UserPrefs(projectRoot, Path.Combine(harnessPolicy.StateRoot, "preferences"))
                : new CF7Launcher.Config.UserPrefs(projectRoot, DevSwfBackend.TrialPreferences(projectRoot) ?? (acceptanceSlot == null ? null
                    : Path.Combine(projectRoot, "tmp", "cfn520", acceptanceSlot, "preferences"))));
        if (acceptanceSlot != null) userPrefs.LastPlayedSlot = acceptanceSlot;
        if (DevSwfBackend.TrialActive) userPrefs.LastPlayedSlot = DevSwfBackend.TrialSlot;
        if (!arenaWorker && !busOnly)
            GraphicsLaunch.Start(projectRoot, config, userPrefs, !legacyHttpAutomation
                && unattendedBootstrapRequest == null && audioQualificationRunId == null && acceptanceSlot == null);
        CF7Launcher.Guardian.Hud.PlayerInfo.PlayerHudMotionSettings.Configure(userPrefs.HudMotionMode);
        void ApplyMousePrefs() => r1?.ConfigureWorldAim(userPrefs.MouseFireMode, userPrefs.MouseTurnMode, userPrefs.MouseSwap);
        ApplyMousePrefs();
        if (workerPolicy != null)
        {
            userPrefs.Performance = workerPolicy.Performance;
            userPrefs.HitNumberMode = "off";
            userPrefs.ReducedPresentation = true;
        }

        HighDpiCompatibilityResult dpiCompat = DetectDpiCompatibility(projectRoot, exePath);
        DpiDiagnostics.LogProcessStartup(DpiAwarenessBootstrap.Result, dpiCompat);
        DpiDiagnostics.LogWindow("GuardianForm", form.Handle);
        if (workerPolicy == null && harnessPolicy == null) HighDpiCompatibilityDetector.ScheduleRiskWarning(form, dpiCompat, userPrefs);
        if (busOnly)
            LogManager.Log("[Guardian] --bus-only mode: skipping Flash Player startup");

        // Steam 正版所有权校验（不通过则不写信任文件，Flash 无法联网）
        StartupDiagnostics.Mark("steam.check_start");
        if (!SteamOwnershipCheck.Check(projectRoot))
        {
            LogManager.Log("[Guardian] Steam ownership check FAILED — refusing to write trust file");
            string reason = SteamOwnershipCheck.FailReason;
            LogManager.Log("[Guardian] FATAL: steam_ownership_failed — exiting with code 1; reason=" + (reason ?? "(null)"));
            string steamCode = "CF7-LAUNCH-STEAM-OWNERSHIP";
            string steamRecommendation = "请从 Steam 库启动游戏，并确认当前 Steam 账号拥有本游戏。";
            if (reason == "steam_not_running")
            {
                steamCode = "CF7-LAUNCH-STEAM-NOT-RUNNING";
                steamRecommendation = "请先启动 Steam，然后从 Steam 库重新启动游戏。";
            }
            else if (reason == "not_owned")
            {
                steamCode = "CF7-LAUNCH-STEAM-NOT-OWNED";
                steamRecommendation = "当前 Steam 账号未检测到游戏所有权。请切换到拥有本游戏的账号后重试。";
            }
            else if (reason == "dll_missing" || reason == "dll_load_failed")
            {
                steamCode = "CF7-LAUNCH-STEAM-RUNTIME";
                steamRecommendation = "Steam 运行时文件缺失或损坏。请通过 Steam 验证游戏文件完整性。";
            }
            StartupFailureReporter.ReportTerminalFailure(
                form,
                projectRoot,
                "steam_ownership_failed",
                steamCode,
                "Steam 所有权校验失败",
                "reason=" + (reason ?? "(null)"),
                steamRecommendation,
                null,
                config.SwfPath,
                null);
            PerfTrace.Mark("guardian.exit", "steam_ownership_failed");
            ProfileSession.ShutdownDiagnostics(1000);
            LogManager.Shutdown();
            return 1;
        }
        StartupDiagnostics.Mark("steam.check_ok");

        // Flash Player 本地信任配置（确保 SWF 可访问网络）
        // 使用 try/finally 确保所有退出路径都调用 RevokeTrust
        StartupDiagnostics.Mark("flash_trust.start");
        bool trustAcquired = workerPolicy != null ? workerPolicy.AcquireTrust() : DevSwfBackend.Enabled || FlashTrustManager.EnsureTrust(projectRoot);
        if (workerPolicy != null && !trustAcquired) throw new InvalidOperationException("Worker trust lease failed.");
        if (!trustAcquired)
        {
            LogManager.Log("[Guardian] WARNING: Flash trust not configured — SWF may fail to connect");
            StartupDiagnostics.Warn("flash_trust.failed", "SWF may fail to connect");
        }
        else
        {
            StartupDiagnostics.Mark("flash_trust.ok");
        }

        try
        {

        if (!busOnly)
        {
            if (!File.Exists(selectedPlayer))
            {
                LogManager.Log("[Guardian] FATAL: flash_player_missing — exiting with code 1; path=" + config.FlashPlayerPath);
                StartupFailureReporter.ReportTerminalFailure(
                    form,
                    projectRoot,
                    "flash_player_missing",
                    "CF7-LAUNCH-FILE-MISSING-FLASH",
                    "Flash Player 文件缺失",
                    config.FlashPlayerPath,
                    "请通过 Steam 验证游戏文件完整性，或重新下载完整安装包。",
                    null,
                    config.SwfPath,
                    null);
                return 1;
            }
            if (!File.Exists(config.SwfPath))
            {
                LogManager.Log("[Guardian] FATAL: swf_missing — exiting with code 1; path=" + config.SwfPath);
                StartupFailureReporter.ReportTerminalFailure(
                    form,
                    projectRoot,
                    "swf_missing",
                    "CF7-LAUNCH-FILE-MISSING-SWF",
                    "游戏 SWF 文件缺失",
                    config.SwfPath,
                    "请通过 Steam 验证游戏文件完整性，或重新下载完整安装包。",
                    null,
                    config.SwfPath,
                    null);
                return 1;
            }

            LogManager.Log("[Guardian] Flash: " + selectedPlayer);
            LogManager.Log("[Guardian] SWF: " + config.SwfPath);
        }

        // === 音乐目录 + 音频引擎（在所有网络服务之前初始化）===
        // MusicCatalog 必须先绑定真实 Audio Platform v2 probe port；默认的
        // unavailable port 只供显式降级/测试，不能进入生产启动路径。
        CF7Launcher.Audio.MusicCatalog musicCatalog;
        using (PerfTrace.Scope("music.catalog_init"))
        {
            var probePort =
                new CF7Launcher.Audio.AudioMusicCatalogProbePortV2();
            musicCatalog = new CF7Launcher.Audio.MusicCatalog(
                projectRoot,
                probePort);
        }

        if (audioQualificationRunId != null)
        {
            audioQualificationHost =
                CF7Launcher.Audio.AudioQualificationDiagnosticsHostV1
                    .StartProduction(audioQualificationRunId);
            StartupDiagnostics.Mark(
                "audio_v2.qualification_pipe_ready",
                "pipe=" + audioQualificationHost.PipeName);
        }

        using (PerfTrace.Scope("audio.init"))
        {
            StartupDiagnostics.Mark("audio.init_start");
            bool qualificationConfigured =
                CF7Launcher.Audio.AudioCatalogQualificationBinderV2.Configure(
                    musicCatalog);
            bool gainConfigured = qualificationConfigured &&
                CF7Launcher.Audio.AudioEngine.ConfigureInitialMasterGain(0.5f);
            bool audioScheduled = gainConfigured &&
                CF7Launcher.Audio.AudioEngine.BeginInitialize(projectRoot);
            if (audioScheduled)
            {
                StartupDiagnostics.Mark("audio.init_scheduled");
            }
            else
            {
                StartupDiagnostics.Warn(
                    "audio.init_schedule_failed",
                    "continuing without audio");
                LogManager.Log(
                    "[Guardian] WARNING: Audio engine initialization could not be scheduled; continuing without audio");
            }
        }
        // BeginInitialize 只代表 owner work 已入队；真实 ready 必须等待同一
        // capability digest 的 catalog qualification 完成，不能在这里冒充完成。
        PerfTrace.Mark("audio.init_dispatched");

        AgentHarnessEventHub harnessEvents = null;
        AgentHarnessController harnessController = null;
        AgentHarnessPipeServer harnessPipe = null;
        if (harnessPolicy != null)
        {
            harnessEvents = new AgentHarnessEventHub();
            harnessEvents.AttachLogTap();
        }

        // === V8 总线（两种模式都启动）===

        PortAllocator portAlloc = new PortAllocator();
        MessageRouter router = new MessageRouter();

        // Audio v2 is the one socket route that can become externally usable during
        // Program composition: an already-authorized early client is replayed by the
        // lifecycle publisher.  Install both JSON BGM and S2 routes before the socket
        // starts listening so catalog -> audio_ready can never overtake command ingress.
        CF7Launcher.Tasks.AudioTask audioTask = new CF7Launcher.Tasks.AudioTask(
            CF7Launcher.Audio.AudioEngine.CommandFacadeV2,
            audioQualificationHost);
        TaskRegistry.RegisterAudioV2(router, audioTask);
        StartupDiagnostics.Mark("task.audio_v2_routes_registered");

        int httpPort = workerPolicy != null ? 0 : portAlloc.ClaimPort();

        ExactProcessXmlSocketPeerAuthority
            exactXmlSocketPeerAuthority = null;
        IXmlSocketPeerAuthority xmlSocketPeerAuthority;
        if (legacyHttpAutomation)
        {
            xmlSocketPeerAuthority =
                AllowLoopbackXmlSocketPeerAuthority.Instance;
        }
        else
        {
            exactXmlSocketPeerAuthority =
                new ExactProcessXmlSocketPeerAuthority();
            xmlSocketPeerAuthority =
                exactXmlSocketPeerAuthority;
        }
        XmlSocketServer socketServer = new XmlSocketServer(
            router,
            xmlSocketPeerAuthority);
        int socketPort = workerPolicy != null ? 0 : portAlloc.ClaimPort();
        bool socketStarted = false;
        if (socketPort >= 0)
        {
            using (PerfTrace.Scope("socket.start"))
            {
                socketStarted = socketServer.Start(socketPort);
            }
        }
        if (socketPort < 0 || !socketStarted)
        {
            LogManager.Log("[Guardian] FATAL: socket_start_failed — exiting with code 1; port=" + socketPort);
            StartupFailureReporter.ReportTerminalFailure(
                form,
                projectRoot,
                "socket_start_failed",
                "CF7-LAUNCH-SOCKET-START",
                "本地通信端口启动失败",
                "socketPort=" + socketPort
                    + (socketPort >= 0
                        ? DescribePortOwner(socketPort)
                        : DescribeCandidateOwners(portAlloc)),
                "请关闭重复启动的游戏/启动器后重试；如果仍失败，请重启 Windows 或把诊断包发给开发组。",
                null,
                config.SwfPath,
                null);
            socketServer.Dispose();
            try { CF7Launcher.Audio.AudioEngine.Shutdown(); } catch { }
            try { musicCatalog.Dispose(); } catch { }
            return 1;
        }
        socketPort = socketServer.Port;
        StartupDiagnostics.Mark("socket.start_ok", "port=" + socketPort);

        // The stimulus surface is candidate-only and remains a separate pipe from
        // the read-only observer. Subscribe it after diagnostics, but before the
        // lifecycle publisher, so a recovery snapshot is journaled first, then the
        // old AS2 tuple is stimulated, and only then is unavailable projected.
        if (audioQualificationHost != null)
        {
            audioQualificationStimulusHost =
                CF7Launcher.Audio.AudioQualificationStimulusHostV1
                    .StartProduction(
                        audioQualificationRunId,
                        audioQualificationHost,
                        socketServer);
            StartupDiagnostics.Mark(
                "audio_v2.qualification_stimulus_pipe_ready",
                "pipe=" + audioQualificationStimulusHost.PipeName);
        }

        LegacyHttpAccessPolicy legacyHttpAccess =
            LegacyHttpAccessPolicy.DenyAll();
        if (workerPolicy != null)
        {
            legacyHttpAccess = LegacyHttpAccessPolicy.CreateWorker(workerPolicy.StateRoot,
                workerPolicy.WorkerId, workerPolicy.SessionEpoch);
        }
        else if (legacyHttpAutomation)
        {
            try
            {
                legacyHttpAccess =
                    LegacyHttpAccessPolicy.Create(projectRoot);
                StartupDiagnostics.Mark(
                    "http.legacy_credential_ready",
                    legacyHttpAccess.CredentialFilePath);
            }
            catch (Exception ex)
            {
                // Public Flash probe/log endpoints may still run, but every
                // privileged compatibility endpoint remains fail-closed.
                legacyHttpAccess =
                    LegacyHttpAccessPolicy.DenyAll();
                LogManager.Log(
                    "[Guardian] Legacy HTTP credential unavailable; privileged endpoints disabled: "
                    + ex.Message);
                StartupDiagnostics.Warn(
                    "http.legacy_credential_unavailable",
                    ex.GetType().Name);
            }
        }
        else
        {
            // Standard normal mode has one privileged control plane only:
            // Agent Runtime. Legacy HTTP keeps only its narrow public Flash
            // compatibility endpoints and rejects privileged routes.
            LogManager.Log(
                "[Guardian] Legacy HTTP privileged automation disabled; "
                + "Agent Runtime owns the control plane");
            StartupDiagnostics.Mark(
                "http.legacy_privileged_disabled",
                "controlPlane=agent_runtime");
        }
        HttpApiServer httpServer = new HttpApiServer(
            socketPort,
            projectRoot,
            socketServer,
            legacyHttpAccess);
        if (workerPolicy != null)
            httpServer.SetArenaWorkerControl(_ => new Newtonsoft.Json.Linq.JObject {
                ["success"] = false, ["error"] = "worker_initializing" });
        // 列车 C-C1：[BootstrapAS] 日志批次转发到 bootstrap 面板；
        // bus-only 模式 BootstrapPanel 为 null，sink 内可空容忍。
        httpServer.SetBootstrapLogSink(
            payload => form.BootstrapPanel?.PostToWeb(payload));
        bool httpStarted = false;
        if (httpPort >= 0)
        {
            using (PerfTrace.Scope("http.start"))
            {
                httpStarted = workerPolicy != null ? httpServer.StartWorkerPort() : httpServer.Start(httpPort);
            }
        }
        if (httpPort < 0 || !httpStarted)
        {
            LogManager.Log("[Guardian] FATAL: http_start_failed — exiting with code 1; port=" + httpPort);
            StartupFailureReporter.ReportTerminalFailure(
                form,
                projectRoot,
                "http_start_failed",
                "CF7-LAUNCH-HTTP-START",
                "本地 HTTP 服务启动失败",
                "httpPort=" + httpPort
                    + (httpPort >= 0
                        ? DescribePortOwner(httpPort)
                        : DescribeCandidateOwners(portAlloc)),
                "请关闭重复启动的游戏/启动器后重试；如果仍失败，请重启 Windows 或把诊断包发给开发组。",
                null,
                config.SwfPath,
                null);
            socketServer.Dispose();
            httpServer.Dispose();
            try
            {
                if (audioQualificationStimulusHost != null)
                    audioQualificationStimulusHost.Dispose();
            }
            catch { }
            try { CF7Launcher.Audio.AudioEngine.Shutdown(); } catch { }
            try { musicCatalog.Dispose(); } catch { }
            return 1;
        }
        httpPort = httpServer.Port;
        StartupDiagnostics.Mark("http.start_ok", "port=" + httpPort);

        router.OnConsoleResult += delegate(string json)
        {
            httpServer.ResolveConsoleResult(json);
        };

        // Catalog 与 audio lifecycle 共用一个串行 projection：每条消息绑定
        // connectionGeneration，且同连接必须先收到完整 catalog 才会收到 ready。
        CF7Launcher.Audio.AudioSocketPublisherV2 audioSocketPublisher =
            new CF7Launcher.Audio.AudioSocketPublisherV2(
                socketServer,
                musicCatalog);

        // Realtime V8 只承载 GameInput；Tooltip 使用独立常驻 worker/engine，不竞争逐帧锁。
        string scriptsDir = Path.Combine(projectRoot, "launcher", "scripts");
        V8Runtime v8Runtime;
        using (PerfTrace.Scope("v8.construct"))
        {
            v8Runtime = new V8Runtime(scriptsDir);
        }
        var tooltipService = new TooltipService(() => new TooltipV8Engine(projectRoot, tooltipCatalog), LogManager.Log);
        var tooltipResponses = new TooltipResponseEnricher(tooltipService, () => socketServer.CurrentGeneration, LogManager.Log);
        router.TooltipResponses = tooltipResponses;
        _ = tooltipService.Ready.ContinueWith(t => { _ = t.Exception; }, TaskContinuationOptions.OnlyOnFaulted);
        socketServer.OnClientDisconnected += delegate { tooltipResponses.Reset(); tooltipService.ResetRequests(); };
        form.FormClosed += delegate { tooltipResponses.Dispose(); tooltipService.Dispose(); };
        HitNumberOverlay hnOverlay = new HitNumberOverlay(form, form.FlashHostPanel);
        FrameTask frameTask = new FrameTask(v8Runtime, hnOverlay);
        CF7Launcher.Guardian.DisplayMonitor.Bind(frameTask.FpsBuffer);
        GraphicsLaunch.UpdateMonitor(userPrefs.DisplayMonitorEnabled);
        int workerProjectionCatalogsReady = 0;
        void ObserveWorkerCatalogReady(int bit, bool available, bool sent)
        {
            if (available && sent) Interlocked.Or(ref workerProjectionCatalogsReady, bit);
            else Interlocked.And(ref workerProjectionCatalogsReady, ~bit);
        }
        socketServer.OnClientDisconnectedForGeneration += _ => Interlocked.Exchange(ref workerProjectionCatalogsReady, 0);
        // Source-derived geometry/sprite registry. Stale or missing resources keep
        // display ownership in Flash until the paired native resources are ready.
        CF7Launcher.Guardian.WorldCompositor.BulletVisualCatalog bulletVisualCatalog = null;
        try
        {
            bulletVisualCatalog = CF7Launcher.Guardian.WorldCompositor.BulletVisualCatalog.Load(projectRoot);
            LogManager.Log("event=bullet_visual_catalog_loaded sha256=" + bulletVisualCatalog.Sha256
                + " styles=" + bulletVisualCatalog.Styles.Count);
        }
        catch (Exception error)
        {
            LogManager.Log("event=bullet_visual_catalog_unavailable reason=" + error.GetType().Name
                + " message=" + error.Message);
        }
        frameTask.ConfigureBulletVisualShadow(bulletVisualCatalog);
        frameTask.ConfigureProjectileVisuals(bulletVisualCatalog);
        socketServer.OnClientDisconnectedForGeneration += frameTask.ResetProjectileVisualsForGeneration;
        var worldLightSettings = CF7Launcher.Guardian.WorldCompositor.WorldLightSettings.Load(projectRoot, LogManager.Log);
        CF7Launcher.Guardian.WorldCompositor.CombatFxCatalog combatFxCatalog=null;
        try {
            combatFxCatalog=CF7Launcher.Guardian.WorldCompositor.CombatFxCatalog.Load(projectRoot, worldLightSettings, LogManager.Log);
            LogManager.Log("event=combat_fx_catalog_loaded sha256="+combatFxCatalog.Sha256+" styles="+combatFxCatalog.Styles.Length
                +" lighting="+combatFxCatalog.LightingSha256);
        }
        catch(Exception error) { LogManager.Log("event=combat_fx_catalog_unavailable "+error.Message); }
        var worldShakeCatalog = CF7Launcher.Guardian.WorldCompositor.WorldShakeCatalog.Load(projectRoot, LogManager.Log);
        LogManager.Log("event=world_shake_catalog_loaded sha256="+worldShakeCatalog.Sha256
            +" profiles="+worldShakeCatalog.Profiles.Length
            +" bullets="+worldShakeCatalog.BulletBindings.Count
            +" effects="+worldShakeCatalog.EffectBindings.Count);
        frameTask.ConfigureCombatFx(combatFxCatalog ?? CF7Launcher.Guardian.WorldCompositor.CombatFxCatalog.ForResidentLights(worldLightSettings), worldShakeCatalog);
        CF7Launcher.Guardian.WorldCompositor.RayLightingCatalog rayLightingCatalog;
        try {
            rayLightingCatalog=CF7Launcher.Guardian.WorldCompositor.RayLightingCatalog.Load(projectRoot, LogManager.Log);
            LogManager.Log("event=ray_lighting_catalog_loaded sha256="+rayLightingCatalog.Sha256);
        }
        catch(Exception error) {
            LogManager.Log("event=ray_lighting_catalog_unavailable "+error.Message);
            rayLightingCatalog=CF7Launcher.Guardian.WorldCompositor.RayLightingCatalog.Disabled();
        }
        frameTask.ConfigureRayLighting(rayLightingCatalog);
        string workerSceneLightDigest = workerPolicy?.Projection == null ? null
            : CF7Launcher.Guardian.WorldCompositor.SceneLightCatalog.Load(projectRoot).Sha256;
        string rayCatalogBinding = CF7Launcher.ArenaWorker.WorkerProjectionPolicy.Digest(new Newtonsoft.Json.Linq.JObject {
            ["styles"] = new Newtonsoft.Json.Linq.JArray(CF7Launcher.Guardian.WorldCompositor.RayVisualCatalog.Styles),
            ["lighting"] = rayLightingCatalog.Sha256,
            ["maxArcs"] = CF7Launcher.Guardian.WorldCompositor.RayVisualCatalog.ArcLimit,
            ["drawLimit"] = CF7Launcher.Guardian.WorldCompositor.RayVisualCatalog.DrawLimit,
            ["configLimit"] = CF7Launcher.Guardian.WorldCompositor.RayVisualCatalog.ConfigLimit,
            ["channelVersion"] = 1, ["lightingVersion"] = 1 });
        socketServer.OnClientDisconnectedForGeneration += frameTask.ResetBulletVisualShadowForGeneration;
        Func<bool,bool> publishBulletCapability = null;
        CF7Launcher.Guardian.WorldCompositor.BulletCapabilityPublisher bulletCapabilityPublisher = null;
        if (bulletVisualCatalog != null)
        {
            var capStyles = new List<object>();
            foreach (var style in bulletVisualCatalog.Styles)
                capStyles.Add(new { id = style.Id, ordinaryLinkage = style.OrdinaryLinkage,
                    gunChainUnitLinkage = style.GunChainUnitLinkage });
            string MakeBulletCaps(string mode) => JsonSerializer.Serialize(new {
                task = "bullet_visual_caps", version = 2, mode,
                maxOrdinary = CF7Launcher.Guardian.WorldCompositor.BulletVisualFrame.OrdinaryLimit,
                maxTotal = CF7Launcher.Guardian.WorldCompositor.BulletVisualFrame.TotalLimit,
                digest = bulletVisualCatalog.Sha256,
                gunChainPrefixes = bulletVisualCatalog.GunChainPrefixes,
                styles = capStyles
            }) + "\0";
            string shadowCaps = MakeBulletCaps("shadow");
            string nativeCaps = MakeBulletCaps("native");
            string MakeChainCaps(string mode) => JsonSerializer.Serialize(new {
                task="chain_visual_caps",version=2,mode,maxUnits=CF7Launcher.Guardian.WorldCompositor.ChainVisualFrame.MaxUnits,
                digest=bulletVisualCatalog.Sha256,gunChainPrefixes=bulletVisualCatalog.GunChainPrefixes,styles=capStyles
            })+"\0";
            string chainOffCaps=MakeChainCaps("shadow"),chainOnCaps=MakeChainCaps("native");
            bulletCapabilityPublisher = new CF7Launcher.Guardian.WorldCompositor.BulletCapabilityPublisher(
                nativeCaps, shadowCaps, chainOnCaps, chainOffCaps, socketServer.TrySendIfGen);
            Action<int> publishBulletCaps = generation => {
                if (!bulletCapabilityPublisher.Ready(generation))
                    LogManager.Log("event=bullet_visual_caps_send_failed generation=" + generation);
            };
            socketServer.OnClientReadyForGeneration += publishBulletCaps;
            publishBulletCapability = available => {
                bool sent = bulletCapabilityPublisher.Publish(available);
                ObserveWorkerCatalogReady(1, available, sent); return sent;
            };
            if (socketServer.TryGetReadyGeneration(out int readyBulletGeneration))
                publishBulletCaps(readyBulletGeneration);
        }

        var visualWire = new VisualWireNegotiator(bulletVisualCatalog != null, socketServer.TrySendIfGen);
        frameTask.SetVisualWire(visualWire);
        TaskRegistry.RegisterVisualWire(router, visualWire);
        socketServer.OnClientReadyForGeneration += visualWire.Ready;
        socketServer.OnClientDisconnectedForGeneration += visualWire.Disconnected;
        if (socketServer.TryGetReadyGeneration(out int readyWireGeneration)) visualWire.Ready(readyWireGeneration);

        // 性能决策引擎（主控模式：发送 P 指令到 AS2，AS2 端只采样+执行）
        var perfEngine = new PerfDecisionEngine(frameTask.FpsBuffer, socketServer);
        perfEngine.IsActive = true;
        frameTask.SetDecisionEngine(perfEngine);

        // 搓招输入处理：注入 socket 引用用于 K 前缀推送，初始化 V8 GameInput
        frameTask.SetSocket(socketServer);
        if(r1!=null){frameTask.BindInputAuthority(r1);socketServer.BindInputAuthority(r1);}
        frameTask.ConfigureHitNumbers(
            userPrefs.HitNumberMode,
            userPrefs.HitNumberWorldRowLimit);
        using (PerfTrace.Scope("v8.game_input_init"))
        {
            v8Runtime.InitGameInput();
        }

        // Phase 1 (11c): WebView2 全局硬依赖; 入口已预检, 这里 WebOverlayForm 构造异常直接 throw 到上游
        string wv2ver;
        using (PerfTrace.Scope("webview2.runtime_check"))
        {
            wv2ver = CF7Launcher.FixedWebViewRuntime.EnsureAvailable();
        }
        LogManager.Log("[WebView2] Runtime found: " + wv2ver);
        StartupDiagnostics.Mark("webview2.runtime_check_ok", "version=" + wv2ver);
        {
            string hdrRuntimeMode = isolatedRuntimeCandidate
                ? "candidate"
                : (string.Equals(
                    Path.TrimEndingDirectorySeparator(AppContext.BaseDirectory),
                    Path.Combine(Path.GetFullPath(projectRoot), "runtime"),
                    StringComparison.OrdinalIgnoreCase)
                    ? "formal"
                    : "dev");
            // Player identity and presentation route are independent comparison controls.
            string hdrBackendMode = DevSwfBackend.Enabled ? DevSwfBackend.Mode : "fp20";
            string hdrCompositorRoute = busOnly ? "none"
                : CF7Launcher.Guardian.WorldCompositor.WorldCompositorController.ConfiguredCompositorRoute;
            bool hdrGpuRoot = !busOnly && DevSwfBackend.GpuRoot;
            string hdrPacing = hdrGpuRoot ? Environment.GetEnvironmentVariable("CF7_DEV_GPU_PACING") ?? "off" : "off";
            bool activeRootController = hdrGpuRoot && Environment.GetEnvironmentVariable("CF7_DEV_GPU_ROOT_CONTROLLER") == "active";
            bool overlap = hdrGpuRoot && Environment.GetEnvironmentVariable("CF7_DEV_GPU_ROOT_PACE") == "overlap";
            bool fresh = hdrGpuRoot && Environment.GetEnvironmentVariable("CF7_DEV_GPU_ROOT_PACE") == "fresh";
            bool hdrPaceStats = DevSwfBackend.Enabled && Environment.GetEnvironmentVariable("CF7_DEV_GPU_ROOT_STATS")=="1";
            ProfileSession.ReadRuntimeManifestHashes(
                typeof(LogManager).Assembly.Location,
                out string hdrPayloadClosureHash,
                out string hdrCoreSha256);
            string hdrWebViewVersion = wv2ver;
            string hdrGpuPref = GraphicsLaunch.Mode;
            string hdrPlayerLeaf = string.IsNullOrEmpty(selectedPlayer) ? null : Path.GetFileName(selectedPlayer);
            bool? hdrPlayerIs64 = ProfileSession.TryDetectExecutableIs64Bit(selectedPlayer);
            bool hdrPanelTiming = PerfTrace.PanelTimingEnabled;
            bool hdrHudProfile = CF7Launcher.Guardian.WorldCompositor.WorldCompositorController.IsHudCostProfilingRequested;
            bool hdrProfileDeep = ProfileSession.IsDeepProfileRequested;
            bool hdrTriggerEnabled = ProfileSession.IsPerfTriggerEnabled;
            bool hdrCombatFxSuppressed = CF7Launcher.Guardian.WorldCompositor.WorldCompositorController.IsCombatFxSuppressedForDirectVisual;

            LogManager.EnqueuePerfEvent("session_header", tier: 1, () => new JObject
            {
                ["runtimeMode"] = hdrRuntimeMode,
                ["backendMode"] = hdrBackendMode,
                ["compositorRoute"] = hdrCompositorRoute,
                ["gpuRoot"] = hdrGpuRoot,
                ["gpuPacing"] = hdrPacing is "baseline" or "arrival" ? hdrPacing : "off",
                ["rootPace"] = fresh ? "fresh" : overlap ? "overlap" : "legacy",
                ["rootController"] = activeRootController ? "active" : "default",
                ["paceStats"] = hdrPaceStats,
                ["payloadClosureHash"] = hdrPayloadClosureHash != null ? (JToken)hdrPayloadClosureHash : JValue.CreateNull(),
                ["coreSha256"] = hdrCoreSha256 != null ? (JToken)hdrCoreSha256 : JValue.CreateNull(),
                ["webViewVersion"] = hdrWebViewVersion != null ? (JToken)hdrWebViewVersion : JValue.CreateNull(),
                ["gpuPreferenceMode"] = hdrGpuPref ?? "off",
                ["flashPlayerLeaf"] = hdrPlayerLeaf != null ? (JToken)hdrPlayerLeaf : JValue.CreateNull(),
                ["flashPlayerIs64Bit"] = hdrPlayerIs64.HasValue ? (JToken)hdrPlayerIs64.Value : JValue.CreateNull(),
                ["panelTimingEnabled"] = hdrPanelTiming,
                ["hudProfileRequested"] = hdrHudProfile,
                ["profileDeepRequested"] = hdrProfileDeep,
                ["triggerEnabled"] = hdrTriggerEnabled,
                ["directVisualCombatFxSuppressed"] = hdrCombatFxSuppressed
            });
            ProcessTreeResourceSampler.Start();
        }
        string webDir = Path.Combine(projectRoot, "launcher", "web");
        string dollPortraitsDir = DressupRenderAssets.LootPortraitDirectory(webDir);
        // 玩家启动不抢地图工作台恢复锁；地图定义与世界源进程内固定（作者应用后重启切换），
        // 任务目录层可按发布事件热重载，见 MapDomainTask 的 task_sync。
        // Recovery stays on its original owner before any reader. The web overlay and
        // the world-content worker read the same snapshot without sharing a mutable JObject.
        byte[] mapDefinitionBytes = CF7Launcher.Data.MapRuntimeContent.ReadDefinitionAfterRecovery(projectRoot);
        var overlayMapDefinition = CF7Launcher.Data.MapDefinition.Parse(mapDefinitionBytes);
        var mapRuntimeLoad = Task.Run(() =>
        {
            using (PerfTrace.Scope("startup.map_world_content"))
                return new CF7Launcher.Data.MapRuntimeContent(projectRoot,
                    msg => LogManager.Log("[MapRuntimeContent] WARN: " + msg), mapDefinitionBytes);
        });
        // 面板几何按当前的 Flash 窗口查询，以支持进程重启。
        Func<IntPtr> flashHwndProvider = delegate { return form.GetFlashHwnd(); };
        WindowManager windowManager = new WindowManager(allowForeground: !busOnly && !arenaWorker);
        if (r1 != null) windowManager.ConfigurePassiveInput(r1, form);
        Func<bool> captureKeyboardReady = () => true;
        Func<bool> gameBusinessAdmitted = () => true;
        SettingsTask settingsInputAuthority = null;
        WebOverlayForm webOverlay;
        using (PerfTrace.Scope("web_overlay.construct"))
        {
            StartupDiagnostics.Mark("web_overlay.construct_start");
            webOverlay = new WebOverlayForm(form, form.FlashHostPanel, webDir, projectRoot,
                workerPolicy != null || config.WebOverlayLowEffects,
                workerPolicy != null || config.WebOverlayDisableCssAnimations,
                workerPolicy != null || config.WebOverlayDisableVisualizers,
                workerPolicy != null ? 15 : config.WebOverlayFrameRateLimit,
                config.WebView2DisableGpu,
                config.WebView2AdditionalArgs,
                config.WebView2DeveloperMode,
                workerPolicy == null && harnessPolicy == null && config.WebOverlayPanelTakeForeground,
                workerPolicy == null && config.WebOverlayHotReload,
                overlayMapDefinition);
        }
        StartupDiagnostics.Mark("web_overlay.construct_ok");
        if (r1 != null) webOverlay.BindInputAuthority(r1, r1, enableUniversalTextFocus: true);
        CF7Launcher.Guardian.Hud.INativeCursor cursorOverlay = null;
        if (workerPolicy == null && harnessPolicy == null && config.NativeCursorOverlayEnabled)
        {
            string cursorAssetDir = Path.Combine(webDir, "assets", "cursor", "native");
            if (config.UseDesktopCursorOverlay)
            {
                cursorOverlay = new DesktopCursorOverlay(form, cursorAssetDir) { AimInput = r1 };
                LogManager.Log("[Cursor] native overlay enabled (DesktopCursorOverlay — Phase 1 desktop ULW)");
            }
            else
            {
                cursorOverlay = new CursorOverlayForm(form, form.FlashHostPanel, cursorAssetDir) { AimInput = r1 };
                LogManager.Log("[Cursor] native overlay enabled (CursorOverlayForm — legacy OverlayBase)");
            }
        }
        else
        {
            LogManager.Log("[Cursor] native overlay disabled by config; using system cursor for A/B diagnostics");
        }
        // Notch 依赖 + InputShieldForm
        InputShieldForm inputShield = null;
        // UiData handlers are wired before TaskRegistry construction. Capture this holder so
        // both native and fallback paths can feed the eventual AgentControlTask without a
        // second raw payload split.
        AgentControlTask agentControlTask = null;
        CF7Launcher.Guardian.GameLaunchFlow launchFlow = null;
        bool gameplayViewRevealed() => launchFlow?.RevealPerformed == true && form.FlashHostPanel.Visible
            && form.BootstrapPanel?.Visible != true;
        CF7Launcher.Audio.FrontdoorBgmLease frontdoorBgmLease = null;
        CF7Launcher.Guardian.Hud.SafeExitPanelWidget safeExitPanel = null;
        {
            // 光照等级数据（与 NotchWidget 共用同一默认值）
            webOverlay.SetLightLevels(new int[] {
                0, 0, 1, 4, 7, 7, 7, 7, 7, 7, 7, 7, 9, 7, 7, 7, 7, 7, 7, 4, 1, 0, 0, 0
            });

            // 游戏命令通道（pause 等）
            webOverlay.SetSocketServer(socketServer);

            // 音乐目录注入
            webOverlay.SetMusicCatalog(musicCatalog);

            // P0 音频偏好同步 (Host → overlay): 注入权威 UserPrefs;
            // 初始值由 WebOverlayForm 在 _webReady 置真后自行 PushAudioPrefs,
            // 这里订阅 config_set 成功落盘后的变更广播。
            webOverlay.SetUserPrefs(userPrefs);
            CF7Launcher.Guardian.Handlers.ConfigCommandHandler.AudioPrefsSaved +=
                delegate { webOverlay.PushAudioPrefs(); };

            // U 前缀快车道：UI 数据透传到 WebView2，并把同一解析包交给 agent 实收门。
            Action<string> fallbackUiDataTee = delegate(string raw)
            {
                if (string.IsNullOrEmpty(raw)) return;
                CF7Launcher.Guardian.Hud.UiDataPacket pkt =
                    new CF7Launcher.Guardian.Hud.UiDataPacket(raw);
                try { webOverlay.HandleUiData(pkt); }
                catch (Exception ex) { LogManager.Log("[Tee] web UiData throw: " + ex.Message); }
                try
                {
                    if (safeExitPanel != null)
                        safeExitPanel.HandleUiData(pkt);
                }
                catch (Exception ex)
                {
                    LogManager.Log("[Tee] safe-exit UiData throw: " + ex.Message);
                }
                try { if (agentControlTask != null) agentControlTask.ObserveUiData(pkt); }
                catch (Exception ex) { LogManager.Log("[Tee] agent UiData throw: " + ex.Message); }
                try { if (launchFlow != null) launchFlow.ObserveUiData(pkt); }
                catch (Exception ex) { LogManager.Log("[Tee] launch UiData throw: " + ex.Message); }
            };
            socketServer.SetUiDataHandler(fallbackUiDataTee);

            // combo hints → WebView2 (FrameTask 每帧推送)
            frameTask.SetUiDataHandler(fallbackUiDataTee);

            // 幽灵输入层：GDI+ 命中测试 + CDP 注入
            inputShield = new InputShieldForm(form, form.FlashHostPanel);
            webOverlay.SetInputShield(inputShield);
            webOverlay.SetCursorOverlay(cursorOverlay);
        }

        // === LauncherCommandRouter 装配（始终装配）===
        // Router 是按钮命令的唯一中枢；所有 panel 打开走 PanelHost.OpenPanel。
        LauncherCommandRouter commandRouter = new LauncherCommandRouter(
            socketServer,
            new Action<Keys>(form.HandleButtonClick),
            new Action(form.ToggleFullscreen),
            new Action(form.ToggleLog),
            new Action(form.ForceExit),
            new Action<string>(webOverlay.PostToWeb),
            config.PreparationNavigationV1);
        commandRouter.SetPanelAdmissionGate(
            delegate
            {
                return !form.IsShutdownAdmissionClosed;
            });
        webOverlay.SetCommandRouter(commandRouter);

        // === AI 聊天终端（CFN-RAG exe）装配 ===
        // Host 侧承担 exe 发现/静默拉起/健康轮询与存档绑定；socket 断连时 best-effort 解绑。
        CF7Launcher.RagTerminal.RagTerminalService ragTerminalService = null;
        if (workerPolicy == null && harnessPolicy == null && !DevSwfBackend.Enabled)
        {
            ragTerminalService = new CF7Launcher.RagTerminal.RagTerminalService(projectRoot, config.RagTerminalExePath);
            ragTerminalService.AutoStartPreferenceProvider = () => userPrefs.RagTerminalAutoStart;
            commandRouter.SetRagTerminalService(ragTerminalService);
            socketServer.OnClientDisconnected += delegate
            {
                ragTerminalService.UnbindInBackground(launchFlow?.ClosingStartupBootstrap == true);
            };
            // 可用性（exe 存在）在每次 AS2 连接就绪时重推一次；OnClientReady 重连即触发。
            socketServer.OnClientReady += commandRouter.PushRagTerminalAvailability;
            if (socketServer.IsClientReady) commandRouter.PushRagTerminalAvailability();
        }

        // issue #442：将本地战斗操作偏好同步至 Flash（每次连接就绪与实时切换均推送，默认 false）
        void SyncCombatControlPrefsToFlash()
        {
            if (userPrefs == null || !socketServer.IsClientReady) return;
            socketServer.TrySend(
                "{\"task\":\"combat_control_prefs\",\"disableHitTurn\":"
                + (userPrefs.DisableHitTurn ? "true" : "false") + "}\0");
        }
        socketServer.OnClientReady += SyncCombatControlPrefsToFlash;
        if (socketServer.IsClientReady) SyncCombatControlPrefsToFlash();

        // === Native HUD + PanelHostController 完整装配（唯一路径）===
        // 所有 panel 打开走 PanelHost.OpenPanel → snapshot/backdrop/EX_STYLE/HUD-suspend 序列。
        NativeHudOverlay nativeHud = null;
        NativePanelBackdrop backdrop = null;
        PanelHostController panelHost = null;
        CF7Launcher.Guardian.Hud.RightContextWidget rightContext = null;
        CF7Launcher.Guardian.Hud.StageHubWidget stageHubWidget = null;
        CF7Launcher.Guardian.Hud.NotchWidget notchWidget = null;
        CF7Launcher.Guardian.Hud.NotchInfoRowsWidget notchInfoRowsWidget = null;
        CF7Launcher.Guardian.Hud.MapHudDataCatalog mapCatalog = CF7Launcher.Guardian.Hud.MapHudDataCatalog.FromPayload(null);
        CF7Launcher.Guardian.Hud.Loot.LootFeedWidget lootFeedWidget = null;
        CF7Launcher.Guardian.Hud.NpcMenuWidget npcMenuWidget = null;
        CF7Launcher.Guardian.Hud.Dialogue.NativeDialogueWidget dialogueWidget = null;
        CF7Launcher.Guardian.Hud.Guidance.NativeGuidanceWidget guidanceWidget = null;
        CF7Launcher.Guardian.Hud.Tooltip.NativeTooltipWidget nativeTooltipWidget = null;
        CF7Launcher.Guardian.Hud.PlayerInfo.PlayerInfoSplitSurface
            playerInfoSurface = null;
        CF7Launcher.Guardian.Hud.PlayerInfo.PlayerHudController playerHudController = null;
        CF7Launcher.Guardian.Hud.PlayerInfo.PlayerHudRuntime playerHudRuntime = null;
        string playerInfoFixtureRaw = Environment.GetEnvironmentVariable(
            CF7Launcher.Guardian.Hud.PlayerInfo.PlayerInfoSplitSurface
                .FixtureCaseEnvironment);
        string playerInfoFixtureCase = null;
        if (workerPolicy == null && !string.IsNullOrEmpty(playerInfoFixtureRaw))
        {
            if (busOnly)
            {
                LogManager.Log(
                    "[PlayerInfoSplitSurface] fixture request rejected: " +
                    "bus-only mode is not a visual runtime");
            }
            else if (!CF7Launcher.Guardian.Hud.PlayerInfo
                .PlayerInfoSplitSurface.TryResolveFixtureCase(
                    playerInfoFixtureRaw,
                    out playerInfoFixtureCase))
            {
                playerInfoFixtureCase = null;
                LogManager.Log(
                    "[PlayerInfoSplitSurface] fixture request rejected: " +
                    "case ID is not an exact allowlist member");
            }
        }
        // 装配块保留独立作用域，隔离 widget 等局部变量。
        {
            nativeHud = new NativeHudOverlay(form, form.FlashHostPanel, presentationEnabled: workerPolicy == null, requireVisibleGamePanel: true);
            backdrop = new NativePanelBackdrop(form);
            if (playerInfoFixtureCase != null)
            {
                CF7Launcher.Guardian.Hud.PlayerInfo.PlayerInfoSplitSurface
                    candidateSurface = null;
                try
                {
                    candidateSurface =
                        CF7Launcher.Guardian.Hud.PlayerInfo
                            .PlayerInfoSplitSurface.CreateFixture(
                                form,
                                form.FlashHostPanel,
                                playerInfoFixtureCase);
                    if (hnOverlay != null)
                    {
                        candidateSurface.SetZOrderInsertAfter(
                            hnOverlay.Handle);
                    }
                    // Publish the owned surface only after all post-create
                    // configuration succeeds. The catch path retains and
                    // drains the local candidate instead of orphaning its HWND.
                    playerInfoSurface = candidateSurface;
                    candidateSurface = null;
                    try
                    {
                        LogManager.Log(
                            "[PlayerInfoSplitSurface] fixture-only surface " +
                            "enabled; case=" + playerInfoFixtureCase +
                            "; old Flash HUD remains untouched");
                    }
                    catch
                    {
                        // Ownership is already published. A diagnostic sink
                        // must not route the successful surface into the
                        // candidate-failure cleanup path.
                    }
                }
                catch (Exception ex)
                {
                    playerInfoSurface = null;
                    DrainAndDisposePlayerInfoSurface(candidateSurface);
                    LogManager.Log(
                        "[PlayerInfoSplitSurface] fixture creation failed " +
                        "closed; old Flash HUD remains active: " +
                        ex.Message);
                }
            }
            // flashHwndProvider 在 WebOverlay 构造前已声明（snapshot 路径用），此处复用给 PanelHostController；
            // WebOverlay 自身的焦点回推不走 provider 而走 flashFocusRestorer 统一 primitive。
            playerHudController = new CF7Launcher.Guardian.Hud.PlayerInfo.PlayerHudController(
                payload => socketServer.TrySend(payload), () => socketServer.IsClientReady,
                callback =>
                {
                    if (form.IsDisposed || form.Disposing) return;
                    if (form.InvokeRequired) form.BeginInvoke(callback); else callback();
                });
            socketServer.OnClientDisconnected += playerHudController.Disconnected;
            CF7Launcher.Guardian.Hud.Loot.LootIconCatalog lootIconCatalog =
                new CF7Launcher.Guardian.Hud.Loot.LootIconCatalog(
                    Path.Combine(projectRoot, "launcher", "web", "icons"),
                    Path.Combine(projectRoot, "launcher", "web", "assets", "enemy-portraits"),
                    dollPortraitsDir: dollPortraitsDir,
                    npcPortraitIconsDir: Path.Combine(projectRoot, "flashswf", "portraits", "icons"));
            if (workerPolicy == null)
            {
                if (playerInfoSurface == null)
                    playerInfoSurface = CF7Launcher.Guardian.Hud.PlayerInfo.PlayerInfoSplitSurface.CreateLive(
                        form, form.FlashHostPanel, playerHudController.State);
                playerHudRuntime = new CF7Launcher.Guardian.Hud.PlayerInfo.PlayerHudRuntime(
                    form, form.FlashHostPanel, playerInfoSurface, playerHudController,
                    Path.Combine(projectRoot, "launcher", "web", "icons"), nativeHud, shareMainHud: playerInfoFixtureCase==null, portraitCatalog: lootIconCatalog);
            }
            IPanelHudCompanion panelHudCompanion = playerHudRuntime;
            panelHost = new PanelHostController(form, webOverlay, nativeHud, backdrop,
                inputShield, hnOverlay, cursorOverlay, form.GetPanelEscapeSource(), flashHwndProvider,
                panelHudCompanion);
            gameBusinessAdmitted = () => !form.IsShutdownAdmissionClosed && launchFlow?.CurrentState=="Ready"
                && (r1 == null || gameplayViewRevealed()) && panelHost.GameOwnsInput
                && !(settingsInputAuthority?.HasUnresolvedAuthority ?? false);
            panelHost.NativeInputOwnerPresent = () => form.NativeInteractionActive;
            panelHost.ConfigureCloseFocus(windowManager,()=>captureKeyboardReady() && launchFlow?.CurrentState=="Ready"
                && (r1 == null || gameplayViewRevealed())
                && !(settingsInputAuthority?.HasUnresolvedAuthority ?? false),()=>!form.IsShutdownAdmissionClosed);
            form.BindPanelEscapeCapture(panelHost.CaptureNativeEscapeAction);
            // Accepted help endpoint is now the normal path in both formal and dev runtimes.
            SceneTransitionPresentationPolicy harnessCompositionPolicy = harnessPolicy != null
                ? SceneTransitionPresentationPolicy.AgentHarness
                : null;
            panelHost.ConfigureCompositionHelp(webDir,
                Path.Combine(projectRoot, "tmp", "unified-live-entry", "web-profile"),
                form.HandlePanelStateChanged,
                deferPrewarm: form.BootstrapPanel != null,
                presentationPolicy: harnessCompositionPolicy);
            if (form.BootstrapPanel != null)
                form.BootstrapPanel.InitialNavigationCompleted += () =>
                {
                    if (!form.IsDisposed)
                        form.BeginInvoke(new Action(panelHost.PrewarmCompositionHelp));
                };
            panelHost.ConfigureHelpTutorialPreference(new HelpTutorialPreferenceCommand(userPrefs, userPrefs.Save));
            // 第二个只读消费者：intelligence（情报档案）。当前使用独立 WebView2 profile 目录
            // （tmp/unified-live-entry/web-profile-intelligence）隔离其 profile 状态与进程生命周期；
            // 注：同进程同 options 的并存 environment 可共享 UDF（help 与 SceneTransition 已共享
            // tmp/unified-live-entry/web-profile），后续如做共享或懒预热须先评估内存归因与冷启契约。
            // 查询转发与关闭裁决仍归 WebOverlayForm 既有权威，本段只接线不复制业务。
            panelHost.ConfigureCompositionIntelligence(webDir,
                Path.Combine(projectRoot, "tmp", "unified-live-entry", "web-profile-intelligence"),
                json => webOverlay.HandleCompositionIntelligenceMessage(json),
                post => webOverlay.AcquireIntelligenceResponseChannel(post),
                () => webOverlay.RestoreIntelligenceResponseChannel(),
                deferPrewarm: form.BootstrapPanel != null,
                presentationPolicy: harnessCompositionPolicy);
            if (form.BootstrapPanel != null)
                form.BootstrapPanel.InitialNavigationCompleted += () =>
                {
                    if (!form.IsDisposed)
                        form.BeginInvoke(new Action(panelHost.PrewarmCompositionIntelligence));
                };
            if (r1 != null)
            {
                nativeHud?.BindPointerAuthority(r1);
                playerHudRuntime?.BindPointerAuthority(r1);
                panelHost.BindPassiveInput(r1);
            }
            webOverlay.SetPanelHost(panelHost);
            commandRouter.SetPanelHost(panelHost);

            // Phase 5.7: 注册常驻 widget。右侧 HUD 收敛为 RightContextWidget：
            //   TopRightTools + context panel(map/装备/任务/notice) + Jukebox titlebar 共用一套 Web 常量布局。
            //   Currency / NotchToolbar / TopRightTools / MapHud / QuestNotice / JukeboxTitlebar 旧独立 widget 保留但默认不注册。
            // Phase 4 收尾：DoFullIdleSuspend 启用 → 进入 ~15pp DWM α 地板回收阶段。
            // 无 widget 时 NativeHud SW_HIDE，不影响 Phase 3 行为。
            // P2-2 perf：catalog 异步加载（162 KB JSON 反序列化挪到后台）。
            // 加载完成前 GetEntry 返回 null，widget 静默不渲染地图，无错位；
            // ~30-80ms 的 JSON parse 全藏在 Flash 启动等待里。
            // 第一次有界事实投影到达后，由 map_domain 更新同一 catalog；未就绪时不展示猜测地图。
            // 复用 NativeHud 的既有物品图标目录：RightContext 只借用复活币帧，
            // LootFeedWidget 保持目录唯一所有者并在 HUD teardown 时释放。
            rightContext = new CF7Launcher.Guardian.Hud.RightContextWidget(
                    form.FlashHostPanel,
                    commandRouter,
                    mapCatalog,
                    CF7Launcher.Guardian.Hud.MapDisplayPolicy.ParsePreference(userPrefs.MapDisplayPreference),
                    delegate(CF7Launcher.Guardian.Hud.MapDisplayPreference preference)
                    {
                        userPrefs.MapDisplayPreference =
                            CF7Launcher.Guardian.Hud.MapDisplayPolicy.ToPersistedValue(preference);
                        if (!userPrefs.Save())
                            LogManager.Log("[NativeHud] mapDisplayPreference save failed; keeping process-local value="
                                + userPrefs.MapDisplayPreference);
                        nativeHud.AddMessage("地图显示："
                            + CF7Launcher.Guardian.Hud.MapDisplayPolicy.ToDisplayLabel(preference));
                    },
                    lootIconCatalog,
                    Path.Combine(projectRoot, "flashswf", "portraits", "profiles"));
            nativeHud.AddWidget(rightContext);
            safeExitPanel =
                new CF7Launcher.Guardian.Hud.SafeExitPanelWidget(form.FlashHostPanel, commandRouter);
            nativeHud.AddWidget(safeExitPanel);
            // 中上区独立关卡中枢（作战波次/计时池 + 关卡决策/复活/内嵌交付分页），
            // 注册在 NotchWidget 之前，确保刘海展开浮层稳定覆盖其上。
            stageHubWidget = new CF7Launcher.Guardian.Hud.StageHubWidget(
                form.FlashHostPanel,
                lootIconCatalog,
                Path.Combine(projectRoot, "flashswf", "portraits", "profiles"));
            nativeHud.AddWidget(stageHubWidget);
            // 刘海下层只读通知栈：按 HudZoneLayout 排布在 StageHub 下方，永不拦鼠标。
            notchInfoRowsWidget = new CF7Launcher.Guardian.Hud.NotchInfoRowsWidget(form.FlashHostPanel);
            nativeHud.AddWidget(notchInfoRowsWidget);
            CF7Launcher.Guardian.Hud.ComboWidget comboWidget =
                new CF7Launcher.Guardian.Hud.ComboWidget(form.FlashHostPanel);
            nativeHud.AddWidget(comboWidget);
            // ToastWidget 承载 toast 消息流。NativeHudOverlay.AddWidget 自动捕获引用，
            // IToastSink.AddMessage / SetReady 会 fan-out 到此 widget。
            CF7Launcher.Guardian.Hud.ToastWidget toastWidget =
                new CF7Launcher.Guardian.Hud.ToastWidget(form.FlashHostPanel);
            nativeHud.AddWidget(toastWidget);
            // LootFeedWidget：左下血条上方的双向玩家物资/击杀播报卡（loot feed）。
            // 图标目录与 ToastWidget 一样属 native 单渲染端资产；launcher/web/icons 自此
            // 同时是 NativeHud 图标源（离线图标烘焙产物的首个运行时消费者）。
            // doll-portraits 为运行时纸娃娃胸像缓存（DollBakeTask 落盘），
            // 解析 "纸娃娃-<hex>" ref，负缓存 2s TTL 等待异步烘焙落盘。
            lootFeedWidget =
                new CF7Launcher.Guardian.Hud.Loot.LootFeedWidget(form.FlashHostPanel, lootIconCatalog);
            nativeHud.AddWidget(lootFeedWidget);
            // NotchWidget：刘海栏（FPS 药丸 + 展开工具栏浮层 + 展开图表）。
            // AudioHudState 在此成为 native HUD 唯一的 BGM 峰值历史；低频包络绘于 FPS 折线背景。
            // INotchSink.AddNotice/SetStatusItem/ClearStatusItem 路由到此 widget（内部转发至 notchInfoRowsWidget）。
            CF7Launcher.Guardian.Hud.AudioHudState audioHudState =
                new CF7Launcher.Guardian.Hud.AudioHudState();
            notchWidget =
                new CF7Launcher.Guardian.Hud.NotchWidget(
                    form.FlashHostPanel, frameTask.FpsBuffer, projectRoot,
                    new Action(form.ToggleFullscreen),
                    new Action(form.ToggleLog),
                    delegate
                    {
                        form.EmergencyExit(
                            GuardianForm.EmergencyExitReason.HardExitKeyQ);
                    },
                    new Action<Keys>(form.HandleButtonClick),
                    audioHudState,
                    config.PreparationNavigationV1);
            notchWidget.SetCommandRouter(commandRouter);
            notchWidget.AttachInfoRowsWidget(notchInfoRowsWidget);
            notchWidget.SetDecisionActiveProbe(() => stageHubWidget.RequestsStageDecision);
            notchWidget.OverlayCoverageChanged += delegate { stageHubWidget.NotifyOcclusionChanged(); };
            nativeHud.AddWidget(notchWidget);
            // native_interaction 交互浮层：文档 tooltip + NPC 菜单。AddWidget 尾部 =
            // 绘制最上 + 命中最先，盖住全部常驻控件；菜单再叠在 tooltip 之上。
            // 两者都不暂停 Flash、不经 WebPanel 暂停路径（面板打开改由压隐终结会话）。
            nativeTooltipWidget =
                new CF7Launcher.Guardian.Hud.Tooltip.NativeTooltipWidget(
                    form.FlashHostPanel, lootIconCatalog);
            nativeHud.AddWidget(nativeTooltipWidget);
            npcMenuWidget =
                new CF7Launcher.Guardian.Hud.NpcMenuWidget(form.FlashHostPanel);
            nativeHud.AddWidget(npcMenuWidget);
            dialogueWidget = new CF7Launcher.Guardian.Hud.Dialogue.NativeDialogueWidget(form.FlashHostPanel);
            guidanceWidget = new CF7Launcher.Guardian.Hud.Guidance.NativeGuidanceWidget(form.FlashHostPanel,
                CF7Launcher.Guardian.Hud.Guidance.GuidanceCatalog.FromJson(
                    File.ReadAllText(Path.Combine(projectRoot, "launcher", "data", "guidance-catalog.json"))));
            nativeHud.AddWidget(guidanceWidget);
            nativeHud.AddWidget(dialogueWidget);
            if (webOverlay != null)
            {
                webOverlay.MotionLayer = new CF7Launcher.Guardian.Hud.StageMotionWidget(form.FlashHostPanel);
                nativeHud.AddWidget(webOverlay.MotionLayer);
                if (form.GetPanelEscapeSource() is KeyboardHook motionHook)
                    motionHook.MotionSkipActive = () => webOverlay.MotionLayer.AcceptsSkipKeys;
            }
            dialogueWidget.BoundsOrVisibilityChanged += delegate { stageHubWidget.NotifyOcclusionChanged(); };
            npcMenuWidget.BoundsOrVisibilityChanged += delegate { stageHubWidget.NotifyOcclusionChanged(); };
            safeExitPanel.BoundsOrVisibilityChanged += delegate { stageHubWidget.NotifyOcclusionChanged(); };
            // webOverlay 的 toast/notch 出口固定指向 nativeHud：WebOverlayForm.AddMessage/AddNotice
            // 直接转发 _toastFallback / _notchFallback（= nativeHud），无需 ExecScript。
            webOverlay.SetFallback(nativeHud, nativeHud);
            // 刘海 MAPHUD_TOGGLE 只管显示/关闭；卡片尺寸按钮在 compact/expanded 间往返。
            // 两者都只写用户显示偏好；AS2 mm runtimeMapMode 保持只读并继续承担玩法门控。
            commandRouter.OnMapHudToggle = delegate { rightContext.ToggleMapVisibility(); };
            // z-order 锚点：把 NativeHud 沉到 HitNumber 之下（Cursor 在 HitNumber 之上 → 自动也在 NativeHud 之上）
            // 这样 widget 区域不会遮挡伤害数字与鼠标。
            if (hnOverlay != null) nativeHud.SetZOrderInsertAfter(hnOverlay.Handle);

            // P1 perf：tee 路径单次 parse 后分发给各消费者。
            // 旧版每条 raw 被各方各自 Split('|')；高频 socket / FrameTask 流下成倍字符串数组分配。
            // 共享 UiDataPacket 后只 split 一次。
            WebOverlayForm capturedWeb = webOverlay;
            NativeHudOverlay capturedHud2 = nativeHud;
            Action<string> uiDataTee = delegate(string raw)
            {
                if (playerHudController != null) raw = playerHudController.TakeUiData(raw);
                if (string.IsNullOrEmpty(raw)) return;
                CF7Launcher.Guardian.Hud.UiDataPacket pkt = new CF7Launcher.Guardian.Hud.UiDataPacket(raw);
                try { capturedWeb.HandleUiData(pkt); }
                catch (Exception ex) { LogManager.Log("[Tee] web UiData throw: " + ex.Message); }
                try { capturedHud2.HandleUiData(pkt); }
                catch (Exception ex) { LogManager.Log("[Tee] hud UiData throw: " + ex.Message); }
                try { if (agentControlTask != null) agentControlTask.ObserveUiData(pkt); }
                catch (Exception ex) { LogManager.Log("[Tee] agent UiData throw: " + ex.Message); }
                try { if (launchFlow != null) launchFlow.ObserveUiData(pkt); }
                catch (Exception ex) { LogManager.Log("[Tee] launch UiData throw: " + ex.Message); }
            };
            socketServer.SetUiDataHandler(uiDataTee);
            frameTask.SetUiDataHandler(uiDataTee);

            // P2-1 perf：后台预热 GDI+ 字体 / 字形栅格化；地图 WebP 在 mh 到达后按当前工作集预热。
            // 与 SFX preload / catalog async 并行，全部藏在 Flash 启动等待窗口（~4-5s）。
            // 玩家首次看到 native UI 时所有冷启动开销已被吸收。
            CF7Launcher.Guardian.Hud.NativeHudPrewarm.RunAsync(mapCatalog);

            // P2-3 perf：ULW 首帧预提交（1×1 透明）。让 DWM 把 NativeHud / HitNumber / Cursor
            // 加入合成树 + per-pixel α 路径建立；玩家可见的第一次 commit 不再触发"新 layered window 合成"冷路径。
            try { nativeHud.PreCommitTransparent(); } catch (Exception ex) { LogManager.Log("[NativeHud] PreCommit failed: " + ex.Message); }
            try { playerHudRuntime?.PreCommitTransparent(); if (playerInfoSurface != null) playerInfoSurface.PreCommitTransparent(); } catch (Exception ex) { LogManager.Log("[PlayerInfoSplitSurface] PreCommit failed: " + ex.Message); }
            try { if (hnOverlay != null) hnOverlay.PreCommitTransparent(); } catch (Exception ex) { LogManager.Log("[HitNumber] PreCommit failed: " + ex.Message); }
            try { if (cursorOverlay != null) cursorOverlay.PreCommitTransparent(); } catch (Exception ex) { LogManager.Log("[Cursor] PreCommit failed: " + ex.Message); }

            LogManager.Log("[NativeHud] enabled (Phase 5.7: native notch + right context parity)");
            PerfTrace.Mark("native_hud.enabled");
        }
        commandRouter.PresentSafeExit = final => safeExitPanel.AcceptReceipt(final);
        commandRouter.OnSafeExitArm =
            delegate { safeExitPanel.Arm(); };
        commandRouter.OnSafeExitSendFailed =
            delegate { safeExitPanel.FailAttempt(); };
        commandRouter.TryConsumeSafeExitConfirm =
            delegate { return safeExitPanel.TryAuthorizeExitConfirm(); };

        // Phase 1 (11c): WebView2 硬依赖 — webOverlay 必有, 直接用
        IToastSink toastSink = webOverlay;
        // notchSink 直接是 nativeHud。NotchWidget 注册后处理所有 category 的
        // AddNotice/SetStatusItem/ClearStatusItem，无需再复合 webOverlay：
        //   - WebOverlayForm.AddNotice/SetStatusItem/ClearStatusItem 本就 forward
        //     给 _notchFallback（= nativeHud），把 webOverlay 留在 CompositeNotchSink 里会让
        //     SetStatusItem/ClearStatusItem 通过 nativeHud→webOverlay→nativeHud 派发两次，徒增
        //     UI 线程 BeginInvoke + NotchWidget upsert/repaint 压力（id 去重避免视觉双显但不省 CPU）。
        //   - AddNotice 由 NotchWidget 通用兜底接管 + INotchNoticeConsumer 精确订阅，duplicate 已被
        //     NativeHudOverlay.HasNoticeConsumerFor 收口。
        INotchSink notchSink = nativeHud;
        ToastTask toastTask = new ToastTask(toastSink);
        // loot feed（左下双向物资/击杀播报）：widget 常驻 NativeHud，task 始终注册。
        // 纸娃娃运行时烘焙：service 常驻（overlay WebView2 常驻，native HUD 下仅隐藏），
        // C#→Web 走 TryPostToWeb；桥不可用时 service 内部静默降级。
        var worldOverlays = new List<OverlayBase> { hnOverlay, nativeHud };
        if (playerHudRuntime != null) worldOverlays.AddRange(playerHudRuntime.PresentationSurfaces);
        else if (playerInfoSurface != null) worldOverlays.Add(playerInfoSurface);
        if (cursorOverlay is OverlayBase legacyCursor) worldOverlays.Add(legacyCursor);
        var worldCompositor = new CF7Launcher.Guardian.WorldCompositor.WorldCompositorController(
            form, form.FlashHostPanel, form.GetFlashHwnd,
            () => !form.IsShutdownAdmissionClosed && launchFlow != null && launchFlow.CurrentState == "Ready"
                && launchFlow.RevealPerformed
                && (panelHost == null || panelHost.AllowsWorldPresentation),
            message => toastSink.AddMessage(message), projectRoot,
            () => launchFlow != null && (launchFlow.CurrentState == "Embedding"
                || launchFlow.CurrentState == "WaitingGameReady" || launchFlow.CurrentState == "Ready"),
            windowManager.SetFlashRenderHeight,
            bulletCatalog:bulletVisualCatalog,combatFxCatalog:combatFxCatalog,lightSettings:worldLightSettings,overlays:worldOverlays,
            opaqueHudEnabled:workerPolicy==null && playerInfoFixtureCase==null,
            isAppActive:() => form.ActivationState.IsAppActive && !form.ActivationState.IsMinimized,
            shakeCatalog:worldShakeCatalog);
        if (r1 == null && harnessPolicy != null) worldCompositor.ConfigureArenaLogicProbe(harnessPolicy);
        worldCompositor.PresentationContextRetired = reason => commandRouter.CancelAllPanelNavigationIntents(reason);
        if (panelHost != null) {
            worldCompositor.PanelTakingOver = () => panelHost.HasPresentationHandoff || panelHost.IsPanelOpen;
            panelHost.SuppressFlashBackdrop = () => worldCompositor.NightVisionSourceSensitive;
            panelHost.PanelChanged += (_, _) => worldCompositor.SynchronizePresentationOwnership();
        }
        windowManager.CaptureOwnsLayout = () => worldCompositor.OwnsFlashLayout;
        captureKeyboardReady = () => !worldCompositor.KeyboardBlockRequested;
        var physicalHook=form.GetPanelEscapeSource() as KeyboardHook;
        void refreshPassiveAdmission()
        {
            if (form.IsDisposed || form.Disposing || !form.IsHandleCreated) return;
            if (form.InvokeRequired)
            {
                try { form.BeginInvoke(new Action(refreshPassiveAdmission)); } catch (InvalidOperationException) { }
                return;
            }
            var installedHook=form.GetPanelEscapeSource() as KeyboardHook;
            if(!ReferenceEquals(physicalHook,installedHook)) {
                if(physicalHook!=null)r1.ObserveSourceLost("keyboard_hook_lost");
                physicalHook=installedHook;
            }
            bool frontDoor = form.BootstrapPanel?.Visible == true;
            bool audited = (frontDoor && windowManager.FlashHwnd == IntPtr.Zero) || windowManager.RefreshPassiveFocusAdmission();
            bool sessionAvailable = !form.IsShutdownAdmissionClosed && !form.IsSessionLocked
                && !form.ActivationState.IsMinimized && !form.NativeInteractionActive;
            bool exactForeground = windowManager.PassiveSessionForeground();
            form.ActivationState.ObserveSessionForeground(exactForeground);
            bool ownedForeground = sessionAvailable && exactForeground;
            bool live=!worldCompositor.ProbeWithoutWgc && ownedForeground && physicalHook!=null;
            bool probe=isolatedRuntimeCandidate && sessionAvailable && agentControlTask?.HasPassiveProbeGrant()==true && (ownedForeground ||
                (worldCompositor.ProbeWithoutWgc && windowManager.IsForegroundVacuum()));
            bool eligible=audited && !windowManager.UserReturnInputBlocked && (live || probe);
            if(!eligible)r1.SetForeground(false);
            bool revealed = gameplayViewRevealed();
            bool business = eligible && revealed && (windowManager.PassiveShortcutForeground() || (probe && !ownedForeground))
                && worldCompositor.PassiveKeyboardReady && gameBusinessAdmitted() && agentControlTask?.PassiveProbeHeld != true;
            r1.SetBusinessEligible(business, "business_blocked");
            if (revealed) r1.RequestGameAfterBootstrapReveal();
            if(eligible) {
                if(live)r1.SetForeground(true,WindowManager.PassiveKeyHeld,windowManager.PassiveSessionForeground);
                else r1.SetForeground(true, static _ => false, () => windowManager.PassiveSessionForeground()
                    || (worldCompositor.ProbeWithoutWgc && windowManager.IsForegroundVacuum()));
            }
            if (eligible && r1.ForegroundEligible)
                worldCompositor.ObserveNeutralPointerAdmission();
        }
        if(r1!=null) {
            worldCompositor.ConfigurePassiveInput(r1,windowManager,gameBusinessAdmitted);
            webOverlay.UserReturnPointerRouter=windowManager.ObserveUserReturnPointer;
            var returnHuds=worldOverlays.OfType<NativeHudOverlay>().Distinct().ToArray();
            foreach(var hud in returnHuds)hud.UserReturnWindowMessage=windowManager.HandleUserReturnWindowMessage;
            windowManager.UserReturnBoundaryChanged=() => {
                foreach(var hud in returnHuds)
                    if(!hud.IsDisposed && !hud.Disposing)
                        try { hud.CancelPointerGesture("user_return_boundary"); }
                        catch(Exception error) { LogManager.Log("[NativeHud] return boundary cancel failed: " + error.Message); }
            };
            worldCompositor.PassiveAdmissionChanged=refreshPassiveAdmission;
            windowManager.PassiveForegroundChanged += refreshPassiveAdmission;
            form.FlashHostPanel.VisibleChanged += (_, _) => refreshPassiveAdmission();
            if (form.BootstrapPanel != null) form.BootstrapPanel.VisibleChanged += (_, _) => refreshPassiveAdmission();
            var heartbeat=new System.Windows.Forms.Timer{Interval=33};
            heartbeat.Tick+=delegate {refreshPassiveAdmission();r1.Heartbeat();};
            heartbeat.Start();
            form.FormClosed+=delegate {heartbeat.Stop();heartbeat.Dispose();windowManager.PassiveForegroundChanged-=refreshPassiveAdmission;r1.ObserveSourceLost("session_closed");windowManager.StopPassiveFocusAudit();};
            if (panelHost != null) panelHost.FocusAdmissionChanged = () => {
                worldCompositor.SynchronizePresentationOwnership();
                worldCompositor.SynchronizeInputAdmission();
            };
            void observeActivation(bool active)
            {
                if (!active)
                {
                    r1.SetForeground(false);
                    r1.SetBusinessEligible(false, "deactivated");
                    return;
                }
                worldCompositor.SynchronizeInputAdmission();
            }
            form.AppActivationChanged += observeActivation;
            form.FormClosed += delegate { form.AppActivationChanged -= observeActivation; };
        }
        form.AppActivationChanged += worldCompositor.SetWorldShakeAppActive;
        form.FormClosed += delegate { form.AppActivationChanged -= worldCompositor.SetWorldShakeAppActive; };
        hnOverlay.DamageLegacyFallbackChanged = worldCompositor.SetDamageLegacyFallback;
        hnOverlay.SetSharedPresentation(worldCompositor.DamagePresentation);
        if (panelHost != null)
        {
            void ObserveShakePanel(string panel, string instance) => worldCompositor.SetWorldShakePanelBlocked(panel != null);
            panelHost.PanelChanged += ObserveShakePanel;
            worldCompositor.SetWorldShakePanelBlocked(panelHost.IsPanelOpen);
            form.FormClosed += delegate { panelHost.PanelChanged -= ObserveShakePanel; };
        }
        if(playerInfoFixtureCase==null)playerHudRuntime?.SetSharedWorld(worldCompositor);
        var renderSettings=RenderScheduleSettings.Load(Path.Combine(projectRoot,"launcher","data","world-lighting","render-schedule.json"));
        webOverlay.WorldDragInputRouter=worldCompositor.RouteCapturedPointer;
        worldCompositor.ReadFlashSourceSize=() => windowManager.ActualFlashSourceSize;
        void ApplyImagePreferences()
        {
            var custom = userPrefs.Performance.Custom;
            worldCompositor.ConfigurePostprocessing(workerPolicy == null && (custom?.CasEnabled ?? userPrefs.CasEnabled),
                workerPolicy == null && (custom?.MotionFeedbackEnabled ?? userPrefs.MotionFeedbackEnabled),
                workerPolicy == null ? custom?.CasStrength : null);
        }
        ApplyImagePreferences();
        worldCompositor.PerformanceUnavailable=perfEngine.NotifyRenderUnavailable;
        worldCompositor.PerformanceRestoredAfterFault=perfEngine.ResetRenderSource;
        var initialRender=RenderSchedule.Stages(userPrefs.Performance,windowManager.AvailableFlashSourceHeight)[0];
        worldCompositor.ApplyRenderSelection(initialRender,workerPolicy==null ? renderSettings.Sharpness : 0);
        windowManager.SetFlashRenderHeight(DevSwfBackend.InternalDrs ? 0 : initialRender.Height);
        perfEngine.ConfigureRenderSchedule(renderSettings,
            (command,selection) => { if (!form.IsDisposed) form.BeginInvoke(new Action(() => {
                if(!perfEngine.IsCurrentRenderRequest(command)) return;
                frameTask.ConfigureNativeVisualBudget(selection.EffectLevel);
                worldCompositor.ApplyRenderSelection(selection,
                    workerPolicy==null && selection.Height<windowManager.AvailableFlashSourceHeight ? renderSettings.Sharpness : 0,
                    size => perfEngine.ConfirmRenderApplied(command,selection,size));
            })); },
            () => worldCompositor.SchedulingAllowed,() => windowManager.AvailableFlashSourceHeight,userPrefs.Performance);
        if (workerPolicy != null)
            LogManager.Log("event=arena_worker_presentation_policy requestedFlashHeight=" + initialRender.Height
                + " requestedClient=" + form.ClientSize.Width + "x" + form.ClientSize.Height
                + " quality=" + initialRender.Quality
                + " nativeHud=off playerHud=off hitNumbers=off webEffects=off webFrameRateLimit=15 sharpening=off"
                + " worldCapture=required projectilePresentation=retained");
        socketServer.OnClientDisconnected += perfEngine.ResetRenderSource;
        Action<Action> dispatchToUi = action =>
        {
            if (!form.IsDisposed) { if (form.InvokeRequired) form.BeginInvoke(action); else action(); }
        };
        var worldLightingTask = new WorldLightingTask(
            dispatchToUi,
            worldCompositor.Adopt, worldCompositor.ResetSource);
        var captureRecoveryPause = new CF7Launcher.Guardian.WorldCompositor.CaptureRecoveryPause(
            () => socketServer.TryGetReadyGeneration(out int generation) ? generation : 0,
            socketServer.TrySendIfGen);
        worldCompositor.ConfigureCaptureRecoveryPause(captureRecoveryPause);
        worldLightingTask.CapturePauseAck = value => captureRecoveryPause.Accept(value);
        JObject ObservePause() => JObject.FromObject(new {
            capture=worldCompositor.PauseDiagnostics(), input=r1?.PauseDiagnostics(),
            panel=panelHost?.ActivePanelName, panelInstance=panelHost?.ActivePanelInstanceId
        });
        if (Environment.GetEnvironmentVariable("CF7_PAUSE_DIAGNOSTICS")=="1")
            commandRouter.ObservePauseRequest = () => LogManager.Log("event=pause_request host="
                +ObservePause().ToString(Newtonsoft.Json.Formatting.None));
        var inputLatency = CF7Launcher.Diagnostic.InputLatencyProbe.StartConfigured(form,
            !config.NativeCursorOverlayEnabled ? "system" : config.UseDesktopCursorOverlay ? "desktop" : "legacy");
        Action<bool> passiveTransitionModal=null;
        var sceneTransition = new CF7Launcher.Guardian.SceneTransitionController(
            form, form.FlashHostPanel, projectRoot, dispatchToUi,
            wire => socketServer.IsClientReady && socketServer.TrySend(wire),
            () => !form.IsShutdownAdmissionClosed && launchFlow?.CurrentState == "Ready" && (r1 == null || gameplayViewRevealed()),
            scene => worldCompositor.IsTransitionScenePresented(scene)
                || (worldCompositor.ProbeWithoutWgc && worldCompositor.IsCurrentTransitionScene(scene))
                || (harnessController != null && harnessController.ShouldSatisfySceneFenceHeadless((int)scene)),
            foreground => panelHost?.HandoffTransitionToGame(windowManager,foreground) == true,
            worldOverlays, held => {
                panelHost?.SetTransitionInputHeld(held); worldCompositor.HoldTransitionInput(held);
                passiveTransitionModal?.Invoke(held);
            },
            presentationPolicy:workerPolicy!=null
                ? SceneTransitionPresentationPolicy.ArenaWorker
                : ((harnessPolicy!=null || worldCompositor.ProbeWithoutWgc)
                    ? SceneTransitionPresentationPolicy.AgentHarness
                    : SceneTransitionPresentationPolicy.Interactive),
            characterCreateEntryPending: () => !form.IsShutdownAdmissionClosed
                && form.BootstrapPanel?.Visible == true && launchFlow?.CharacterCreateEntryPending == true,
            captureErrorVisible: () => form.HasWorldCaptureError);
        sceneTransition.ConfigureBattleDoorInput(r1);
        if(r1!=null && sceneTransition.SettlementSurface is {} transitionSurface) {
            transitionSurface.BindInputAuthority(r1, r1, enableUniversalTextFocus: true);
            sceneTransition.ConfigurePassiveResume(() => r1.ForegroundEligible && !r1.CurrentTextLease.HasValue
                && windowManager.PassiveShortcutForeground());
            passiveTransitionModal = held => transitionSurface.NotifySurfaceModalState(held || transitionSurface.SettlementInstance.Length != 0);
        }
        // The returned character may render below the still-visible bookshelf.
        sceneTransition.ConfigurePresentationFence(scene =>
        {
            worldCompositor.RequireFreshTransitionFrame(scene);
            harnessController?.NotifyTransitionFrameRequired((int)scene);
        });
        if (harnessPolicy != null || worldCompositor.ProbeWithoutWgc)
        {
            sceneTransition.ConfigureHeadlessTransitionFallback(scene =>
                (worldCompositor.ProbeWithoutWgc && worldCompositor.IsCurrentTransitionScene(scene))
                || (harnessController != null && harnessController.ShouldSatisfySceneFenceHeadless((int)scene)));
        }
        // Repair its order in the same UI callback that shows the world HWND.
        worldCompositor.PresentationShown += sceneTransition.RestoreRetainedBookshelfOrder;
        socketServer.OnClientDisconnected += sceneTransition.Task.HandleTransportDisconnected;
        panelHost?.ConfigureTransitionSettlement(sceneTransition);
        form.FormClosed += delegate { sceneTransition.Dispose(); };
        form.FormClosed += delegate { inputLatency?.Dispose(); };
        frameTask.WeatherCameraObserved=worldCompositor.ObserveWeatherCamera;
        frameTask.VisualFrameStarted=worldCompositor.BeginVisualFrame;
        frameTask.VisualFrameCompleted=worldCompositor.EndVisualFrame;
        frameTask.SceneLightObserved=worldCompositor.ObserveSceneLightState;
        frameTask.SceneLightClockObserved=worldCompositor.ObserveSceneLightClock;
        frameTask.BulletVisualObserved=worldCompositor.ObserveBulletFrame;
        frameTask.BulletVisualRejected=worldCompositor.RejectBulletFrame;
        frameTask.ChainVisualRejected=worldCompositor.RejectBulletFrame;
        frameTask.ProjectileSourceRejected=worldCompositor.TraceProjectileRejection;
        frameTask.BulletVisualCleared=worldCompositor.ClearBulletFrame;
        socketServer.OnClientDisconnectedForGeneration += generation => {
            if (bulletCapabilityPublisher?.Disconnected(generation) == true)
                worldCompositor.BulletConnectionLost();
        };
        worldCompositor.BulletCapabilityChanged=publishBulletCapability;
        worldCompositor.BulletInvalidated=frameTask.InvalidateChainVisuals;
        frameTask.RayVisualObserved=worldCompositor.ObserveRayFrame;
        frameTask.RayVisualRejected=worldCompositor.RejectRayFrame;
        frameTask.VisualFaultReported=worldCompositor.As2VisualFault;
        frameTask.RayVisualCleared=worldCompositor.ClearRayFrame;
        worldCompositor.RayInvalidated=frameTask.InvalidateRayVisuals;
        int rayCapsGeneration=0;
        var rayStyles=new List<object>();
        string[] rayStyleNames=CF7Launcher.Guardian.WorldCompositor.RayVisualCatalog.Styles;
        for(int i=0;i<rayStyleNames.Length;i++) rayStyles.Add(new { index=i,id=rayStyleNames[i] });
        bool PublishRayCaps(bool available,int generation) => socketServer.TrySendIfGen(JsonSerializer.Serialize(new {
            task="ray_visual_caps",version=1,generation,native=available,styles=rayStyles,
            maxArcs=CF7Launcher.Guardian.WorldCompositor.RayVisualCatalog.ArcLimit,
            drawLimit=CF7Launcher.Guardian.WorldCompositor.RayVisualCatalog.DrawLimit,
            configLimit=CF7Launcher.Guardian.WorldCompositor.RayVisualCatalog.ConfigLimit,
            channelVersion=CF7Launcher.Guardian.WorldCompositor.RayVisualCatalog.ChannelVersion,
            lightingVersion=CF7Launcher.Guardian.WorldCompositor.RayVisualCatalog.LightingVersion,
            digest=rayCatalogBinding.Substring(7)
        })+"\0",generation);
        Action<int> readyRay=generation=> { Volatile.Write(ref rayCapsGeneration,generation);PublishRayCaps(false,generation); };
        socketServer.OnClientReadyForGeneration+=readyRay;
        socketServer.OnClientDisconnectedForGeneration+=generation=> {
            if(Interlocked.CompareExchange(ref rayCapsGeneration,0,generation)==generation) worldCompositor.RayConnectionLost();
        };
        worldCompositor.RayCapabilityChanged=available=> {
            int generation=Volatile.Read(ref rayCapsGeneration);bool sent=generation>0 && PublishRayCaps(available,generation);
            ObserveWorkerCatalogReady(2, available, sent);return sent;
        };
        if(socketServer.TryGetReadyGeneration(out int readyRayGeneration)) readyRay(readyRayGeneration);
        frameTask.CombatFxObserved=worldCompositor.ObserveCombatFx;
        frameTask.CombatFxRejected=worldCompositor.RejectCombatFx;
        frameTask.CombatFxCleared=worldCompositor.ClearCombatFx;
        frameTask.WorldShakeObserved=worldCompositor.ObserveWorldShake;
        frameTask.WorldShakeCleared=worldCompositor.ClearWorldShake;
        frameTask.WorldShakePauseObserved=worldCompositor.ObserveWorldShakePause;
        {
            var fxStyles=new List<object>();
            foreach(var style in combatFxCatalog?.Styles ?? Array.Empty<CF7Launcher.Guardian.WorldCompositor.CombatFxStyle>())
                fxStyles.Add(new { index=style.Index,linkage=style.Linkage,
                    kind=style.IsCasing?"casing":(style.IsBlood?"blood":(style.IsImpact?"impact":"muzzle")),skipOriginYZero=style.SkipOriginYZero,
                    variantSounds=style.VariantSounds,soundAtBirth=style.SoundAtBirth,randomRotation=style.RandomRotation });
            var shakeConfig=worldShakeCatalog.BuildCapsPayload();
            bool PublishFxCaps(bool available,bool worldLights,int shakeVersion,int shakeGrant,int generation)
            {
                var route = CF7Launcher.Guardian.WorldCompositor.WorldCompositorController.ResolveCombatFxCaps(
                    available, worldLights,
                    CF7Launcher.Guardian.WorldCompositor.WorldCompositorController.IsCombatFxSuppressedForDirectVisual);
                return socketServer.TrySendIfGen(JsonSerializer.Serialize(new {
                    task="combat_fx_caps",version=1,generation,
                    native=route.Native,worldLights=route.WorldLights,bloodVersion=1,
                    directVisualFallback=route.DirectVisualFallback,
                    equipmentLights=route.WorldLights?2:0,equipmentRadialLights=route.WorldLights?1:0,
                    equipmentRadialPeak=worldLightSettings.EquipmentPeak,sceneLightsVersion=route.WorldLights?1:0,
                    digest=route.IncludeStyles ? (combatFxCatalog?.Sha256 ?? "") : "",sceneLightsDigest=workerSceneLightDigest,
                    styles=route.IncludeStyles ? (object)fxStyles : Array.Empty<object>(),
                    shakeVersion,shakeGrant,shakeConfig
                })+"\0",generation);
            }
            worldCompositor.CombatFxCapabilityChanged=(available,worldLights,shakeVersion,shakeGrant,generation) => {
                bool sent=PublishFxCaps(available,worldLights,shakeVersion,shakeGrant,generation);
                if (sent || !available) ObserveWorkerCatalogReady(4, available, sent);
                return sent;
            };
            socketServer.RunWithConnectionTransitionFence(() => {
                socketServer.OnClientReadyForGeneration+=worldCompositor.CombatFxConnectionReady;
                socketServer.OnClientDisconnectedForGeneration+=generation => {
                    worldCompositor.CombatFxConnectionLost(generation);
                    frameTask.ResetCombatFxForGeneration(generation);
                };
                if(socketServer.TryGetReadyGeneration(out int readyGeneration))
                    worldCompositor.CombatFxConnectionReady(readyGeneration);
                return true;
            });
            frameTask.CombatFxEventsReady=(events,generation) => {
                var poses=new List<object>();
                foreach(var pose in events.Settled)
                    poses.Add(new object[]{pose.Id,pose.Style,pose.X,pose.Y,pose.Rotation,pose.ScaleX,pose.ScaleY});
                var bloodPoses=new List<object>();
                foreach(var pose in events.BloodLandings)
                    bloodPoses.Add(new object[]{pose.Id,pose.Variant,pose.X,pose.Y});
                socketServer.TrySendIfGen(JsonSerializer.Serialize(new {
                    task="combat_fx_events",version=1,generation,epoch=events.Epoch,sequence=events.Sequence,
                    groundHits=events.GroundHits,settled=poses,bloodLandings=bloodPoses,sounds=events.Sounds
                })+"\0",generation);
            };
        }
        socketServer.OnClientDisconnected += worldLightingTask.Disconnected;
        int weatherCapsGeneration=0;
        socketServer.OnClientReadyForGeneration += generation =>
            Volatile.Write(ref weatherCapsGeneration,generation);
        socketServer.OnClientDisconnectedForGeneration += generation =>
            Interlocked.CompareExchange(ref weatherCapsGeneration,0,generation);
        worldCompositor.WeatherCapabilityChanged = available => {
            int generation=Volatile.Read(ref weatherCapsGeneration);
            return generation>0 && socketServer.TrySendIfGen(worldCompositor.WeatherCapabilities(available),generation);
        };

        // LUT 实验室（dev 面板）：桥命令 lutlab.grabFrame/bakeXml 与 cf7-lutlab vhost 无条件注册
        //（刘海「其他 ▸ 工具」开发者领地，维护者裁决 2026-09-24 起无配置门控）。
        LutLabTask lutLabTask = new LutLabTask(projectRoot, worldCompositor.GrabLatestFrameBgra, worldCompositor.LightingGamma);
        // 入场即抓帧接线：router 分发 LUT_LAB_TEST 时先在后台线程预抓一帧（不堵 UI），
        // 成功把 cf7-lutlab url 拼进 initData.entryFrameUrl，经 dispatchToUi 回 UI 线程开面板。
        commandRouter.SetLutLabEntryFrameProvider(lutLabTask.TryGrabEntryFrameUrl, dispatchToUi);
        LogManager.Log("[LutLab] dev bridge registered (lutlab.grabFrame/bakeXml, vhost cf7-lutlab, entry-frame pregrab)");

        CF7Launcher.Guardian.Hud.Loot.DollPortraitBakeService dollBakeService =
            new CF7Launcher.Guardian.Hud.Loot.DollPortraitBakeService(
                dollPortraitsDir,
                webOverlay.TryPostToWeb);
        // 烘焙成功 → widget 负缓存失效 + 重绘：存活期内的占位卡片原地升级为胸像
        playerHudRuntime?.SetPortraitBakeSink(dollBakeService);
        dollBakeService.PortraitReady = key => { lootFeedWidget?.NotifyIconReady(key); playerHudRuntime?.NotifyPortraitReady(key); };
        LootFeedTask lootFeedTask = new LootFeedTask(lootFeedWidget, dollBakeService);
        StageOutcomeTask stageOutcomeTask = new StageOutcomeTask(
            socketServer, (IStageOutcomePresenter)stageHubWidget ?? rightContext);
        if (stageHubWidget != null)
        {
            stageHubWidget.SetOverlayOcclusionProbes(
                () => notchWidget != null && notchWidget.IsOverlayExpanded,
                () => (safeExitPanel != null && safeExitPanel.Visible)
                    || (npcMenuWidget != null && npcMenuWidget.Visible)
                    || (dialogueWidget != null && dialogueWidget.Visible),
                stageOutcomeTask.RequestAuthoritativeSync);
        }
        // 兼容调用点：AudioTask 不再拥有 gain policy，SetToastSink 当前为 no-op，不能据此
        // 声称会发音量 warning。迁移期恢复入口与退出条件见 docs 中的存档编辑器事件记录。
        CF7Launcher.Tasks.AudioTask.SetToastSink(toastSink);

        // 快车道注入：F/R 前缀消息由 XmlSocketServer 直接分发到 FrameTask，绕过 MessageRouter
        socketServer.SetFrameHandler(frameTask);
        // N 前缀快车道：通知 → Notch sink；W/T 前缀快车道：波次与计时池 → 关卡中枢 StageObjectiveSink
        socketServer.SetNotchHandler(notchSink);
        if (nativeHud != null) socketServer.SetStageObjectiveHandler(nativeHud);

        // Task 注册（TaskRegistry = single source of truth）
        GomokuTask gomokuTask;
        using (PerfTrace.Scope("task.gomoku_init"))
        {
            gomokuTask = new GomokuTask(projectRoot);
        }
        DataCache dataCache;
        using (PerfTrace.Scope("data.cache_init"))
        {
            dataCache = new DataCache(projectRoot);
        }
        DataQueryTask dataQueryTask = new DataQueryTask(dataCache);
        // 纸娃娃烘焙结果接收：web 渲染回传 → 原子落盘 launcher/data/doll-portraits/
        DollBakeTask dollBakeTask = new DollBakeTask(projectRoot, dollBakeService);
        ShopTask shopTask = new ShopTask(socketServer);
        InventoryTask inventoryTask = new InventoryTask(socketServer);
        bool rewardRootAdmissionEnabled = !string.Equals(
            Environment.GetEnvironmentVariable(
                "CF7_REWARD_ROOT_ADMISSION"),
            "0",
            StringComparison.Ordinal);
        LogManager.Log(
            "event=reward_root_admission_policy enabled="
            + (rewardRootAdmissionEnabled ? "true" : "false"));
        LootPanelCoordinator lootPanelCoordinator = new LootPanelCoordinator(
            new LootPanelHostPort(panelHost),
            delegate { return webOverlay.ReleaseLootPanelPause(); },
            null,
            delegate(LootPanelCoordinator.Binding binding, string reason)
            {
                return webOverlay.TryRequestLootPanelRecovery(binding, reason);
            },
            rewardRootAdmissionEnabled:
                rewardRootAdmissionEnabled);
        LootTask lootTask = new LootTask(socketServer, lootPanelCoordinator);
        sceneTransition.ConfigureSettlement(
            receipt => SceneTransitionTask.MatchesSettlementReceipt(receipt,
                lootPanelCoordinator.ActiveBinding,
                lootPanelCoordinator.State == LootPanelCoordinator.BindingState.Bound,
                panelHost.ActivePanelName, panelHost.ActivePanelInstanceId),
            worldCompositor.IsCurrentTransitionScene);
        lootPanelCoordinator.SetAdmissionLeaseFactory(
            lootTask.TryAcquirePanelAdmissionLease);
        panelHost.PanelClosed += lootPanelCoordinator.OnPanelHostClosed;
        NpcShopTask npcShopTask = new NpcShopTask(socketServer);
        CraftingTask craftingTask = new CraftingTask(socketServer);
        MaterialShopAccessTask materialShopAccessTask =
            new MaterialShopAccessTask(socketServer);
        MaterialShopNavigationCoordinator
            materialShopNavigationCoordinator =
                new MaterialShopNavigationCoordinator(
                    panelHost,
                    materialShopAccessTask,
                    craftingTask,
                    inventoryTask,
                    npcShopTask,
                    commandRouter,
                    webOverlay.TryPostToWeb);
        materialShopNavigationCoordinator.ConfigureKShopNavigation(
            shopTask,
            webOverlay.TryOpenKShopForMaterialNavigation,
            webOverlay.CloseKShopForMaterialNavigationNoFail);
        HairdresserTask hairdresserTask = new HairdresserTask(socketServer);
        TabletTask tabletTask = new TabletTask(socketServer);
        PlasticSurgeryTask plasticSurgeryTask = new PlasticSurgeryTask(socketServer);
        GaragePurchaseTask garagePurchaseTask = new GaragePurchaseTask(socketServer);
        SubwaySelectTask subwaySelectTask = new SubwaySelectTask(socketServer);
        EggStageSelectTask eggStageSelectTask = new EggStageSelectTask(socketServer);
        BookComicTask bookComicTask = new BookComicTask(socketServer);
        commandRouter.SetBookComicTask(bookComicTask);
        panelHost?.SetBookComicTask(bookComicTask);
        webOverlay.SetBookComicTask(bookComicTask);
        bookComicTask.IntroAdmission=sceneTransition.CanAdmitIntroComic;
        bookComicTask.IntroPrepared=sceneTransition.QueueIntroActivation;
        bookComicTask.IntroClosing=(data,instance)=> {
            sceneTransition.BindIntroClosing(data,instance);
            sceneTransition.BeginIntroComicClose(instance);
        };
        webOverlay.DocumentAdvanced+=bookComicTask.OnDocumentInvalidated;
        Cf6HighwayTask cf6HighwayTask = new Cf6HighwayTask(socketServer);
        commandRouter.SetCf6HighwayTask(cf6HighwayTask);
        panelHost?.SetCf6HighwayTask(cf6HighwayTask);
        webOverlay.SetCf6HighwayTask(cf6HighwayTask);
        webOverlay.DocumentAdvanced += cf6HighwayTask.OnDocumentInvalidated;
        form.AppActivationChanged += cf6HighwayTask.OnWindowFocusChanged;
        form.FormClosed += delegate { form.AppActivationChanged -= cf6HighwayTask.OnWindowFocusChanged; };
        SleepTask sleepTask = new SleepTask(socketServer);
        ModifierTask modifierTask = new ModifierTask(socketServer);
        ModifierOverlay modifierOverlay = new ModifierOverlay(form, webDir,
            Path.Combine(projectRoot, "tmp", "unified-live-entry", "web-profile-modifier"),
            modifierTask, webOverlay.SendModifierPanelClosed, dollPortraitsDir, windowManager);
        if (r1 != null) modifierOverlay.BindInputAuthority(r1, r1);
        sceneTransition.ConfigureModifierForeground(modifierOverlay.OwnsTransitionForeground);
        commandRouter.SetModifierOverlay(modifierOverlay);
        webOverlay.SetModifierOverlay(modifierOverlay);
        if (form.BootstrapPanel != null)
            form.BootstrapPanel.InitialNavigationCompleted += () => form.BeginInvoke(new Action(modifierOverlay.Prewarm));
        else
            try { form.BeginInvoke(new Action(modifierOverlay.Prewarm)); } catch { modifierOverlay.Prewarm(); }
        BookshelfTask bookshelfTask = new BookshelfTask(socketServer);
        bookshelfTask.SetLastPlayedLookup(slot =>
        {
            var stamp = userPrefs?.LastPlayedBySlot?.GetValue(slot, StringComparison.OrdinalIgnoreCase) as JValue;
            return stamp?.Value switch
            {
                string iso => iso,
                DateTime time => time.ToUniversalTime().ToString("o"),
                DateTimeOffset time => time.UtcDateTime.ToString("o"),
                _ => null
            };
        });
        bookshelfTask.SetPermanentSlotApplied(delegate(string slotKey)
        {
            if (userPrefs == null || harnessPolicy != null || userPrefs.LastPlayedSlot == slotKey) return;
            userPrefs.LastPlayedSlot = slotKey;
            userPrefs.Save();
        });
        GymTrainingTask gymTrainingTask = new GymTrainingTask(socketServer);
        gymTrainingTask.SetActivityProbe(delegate
        {
            if (harnessPolicy != null)
                return !form.IsShutdownAdmissionClosed && form.Visible;
            return form.ActivationState.IsAppActive
                && !form.ActivationState.IsMinimized
                && form.Visible;
        });
        NativeGuidanceTask nativeGuidanceTask = null;
        SettingsTask settingsTask = new SettingsTask(socketServer, userPrefs);
        settingsInputAuthority=settingsTask;
        settingsTask.SetPerformanceReportRoot(projectRoot);
        settingsTask.SetHitNumberLedgerProvider(frameTask.BuildHitNumberLedgerPage);
        settingsTask.SetHostPreferenceApplied(delegate(string key, JToken value)
        {
            if (key == "displayMonitor")
                GraphicsLaunch.UpdateMonitor(userPrefs.DisplayMonitorEnabled);
            if (key is "casEnabled" or "motionFeedbackEnabled" or "performance" or "performanceUndo")
                dispatchToUi(ApplyImagePreferences);
            if (key == "performance" || key == "performanceUndo")
                perfEngine.ConfigurePerformancePolicy(userPrefs.Performance);
            if (key == "tutorialsAutoOpen" && nativeGuidanceTask != null)
                nativeGuidanceTask.NotifyHelpAvailabilityChanged();
            if (key == "sfxEnabled" || key == "ambientEnabled")
                webOverlay.PushAudioPrefs();
            if (key is "mouseFireMode" or "mouseTurnMode" or "mouseSwap")
                dispatchToUi(ApplyMousePrefs);
            if (key == "disableHitTurn")
                SyncCombatControlPrefsToFlash();
            if (key == "hudMotionMode")
                dispatchToUi(() => CF7Launcher.Guardian.Hud.PlayerInfo.PlayerHudMotionSettings.Configure(userPrefs.HudMotionMode));
            if (key == "reducedPresentation")
                webOverlay.PushPresentationPrefs();
            if (key == "mapDisplayPreference" && rightContext != null
                && value != null && value.Type == JTokenType.String)
            {
                rightContext.SetMapDisplayPreference(
                    CF7Launcher.Guardian.Hud.MapDisplayPolicy.ParsePreference(
                        value.Value<string>()));
            }
            if ((key == "hitNumberMode" || key == "hitNumberWorldRowLimit")
                && frameTask != null)
            {
                frameTask.ConfigureHitNumbers(
                    userPrefs.HitNumberMode,
                    userPrefs.HitNumberWorldRowLimit);
            }
        });
        EquipmentTuningTask equipmentTuningTask = new EquipmentTuningTask(socketServer);
        commandRouter.SetEquipmentTuningTask(equipmentTuningTask);
        CharacterBuildTask characterBuildTask = new CharacterBuildTask(socketServer);
        characterBuildTask.SetAdmissionGate(
            delegate
            {
                return !form.IsShutdownAdmissionClosed;
            });
        characterBuildTask.SetExternalInventoryBusyGate(
            delegate
            {
                return inventoryTask.WriteState != "idle";
            });
        commandRouter.SetCharacterBuildTask(characterBuildTask);
        ItemUseTask itemUseTask = new ItemUseTask(
            socketServer,
            characterBuildTask.IsExactSession);
        commandRouter.SetLootPanelCoordinator(
            lootPanelCoordinator);
        lootPanelCoordinator.SetExternalAdmissionGate(
            delegate
            {
                return !form.IsShutdownAdmissionClosed
                    && !characterBuildTask.HasBoundPanel;
            });
        lootPanelCoordinator.SetRewardInboxReturnHandler(
            delegate(LootPanelCoordinator.Binding binding)
            {
                return commandRouter
                    .TryOpenCharacterBuildAfterRewardInbox(
                        binding);
            });
        lootPanelCoordinator.BindingSettled += delegate(
            LootPanelCoordinator.Binding binding)
        {
            // Exact replacement is preferred. If preflight/Host admission failed, the ordinary
            // Loot close path releases pause and lands here; retry once from the idle baseline.
            if (binding == null
                || binding.SourceKind
                    != LootPanelCoordinator.RewardInboxSource)
            {
                return;
            }
            commandRouter.TryOpenCharacterBuildAfterRewardInbox(
                binding);
        };
        SkillTask skillTask = new SkillTask(socketServer);
        commandRouter.SetSkillTask(skillTask);
        // stageSelectTask 提前到 panelHost 接线块之前声明：关闭观察器 lambda 需要捕获它。
        StageSelectTask stageSelectTask = new StageSelectTask(socketServer);
        // panelHost 接线（恒定装配，独立作用域隔离 lambda 捕获）。
        {
            panelHost.SetOpenGate(delegate(string panelName)
            {
                // CharacterBuild owns the shared pause authority until acknowledged recovery
                // consumes its exact binding. This gate also covers PanelHost's internal returnTo
                // reopen path, which never passes through LauncherCommandRouter.
                return !form.IsShutdownAdmissionClosed
                    && webOverlay.CanAcceptPanelDocumentMessages
                    && !characterBuildTask.HasBoundPanel;
            });
            panelHost.SetRebindGate(delegate(string panelName)
            {
                if (!webOverlay.CanAcceptPanelDocumentMessages)
                    return false;
                if (panelName == "skills") return skillTask.CanRebind;
                if (panelName == "workbench")
                {
                    if (characterBuildTask.HasBoundPanel)
                        return false;
                    if (equipmentTuningTask.HasBoundPanel
                        && !equipmentTuningTask.CanRebind) return false;
                }
                return true;
            });
            panelHost.SetInitDataEnricher(delegate(string panelName, string initDataJson, string panelInstanceId)
            {
                if (panelName == "skills")
                    return skillTask.EnrichPanelInitData(initDataJson, panelInstanceId);
                if (panelName == "gym")
                    return gymTrainingTask.BindPanelOpenData(initDataJson, panelInstanceId);
                if (panelName == "npcshop")
                    return npcShopTask.EnrichPanelInitData(initDataJson, panelInstanceId);
                return initDataJson;
            });
            panelHost.SetPanelCloseObserver(delegate(string panelName, string panelInstanceId)
            {
                if (panelName == "skills") skillTask.HandleAuthoritativePanelClosed(panelInstanceId);
                if (panelName == "stage-select") stageSelectTask.HandleAuthoritativePanelClosed(panelInstanceId);
                if (panelName == "workbench" && equipmentTuningTask.HasBoundPanel)
                    equipmentTuningTask.HandlePanelClosed(panelInstanceId);
                if (panelName == "hairdresser") hairdresserTask.ClearPending();
                if (panelName == "surgery") plasticSurgeryTask.ClearPending();
                if (panelName == "garage") garagePurchaseTask.ClearPending();
                if (panelName == "subway") subwaySelectTask.ClearPending();
                if (panelName == "egg-stage-select") eggStageSelectTask.ClearPending();
                if (panelName == "sleep") sleepTask.ClearPending();
                if (panelName == "book-comic") bookComicTask.OnHostClosed(panelInstanceId);
                if (panelName == "cf6-highway") cf6HighwayTask.OnHostClosed(panelInstanceId);
                if (panelName == "bookshelf") bookshelfTask.ClearPending();
                if (panelName == "gym") gymTrainingTask.HandlePanelClosed(panelInstanceId);
                if (panelName == "settings") settingsTask.HandleAuthoritativePanelClosed(panelInstanceId);
            });
            panelHost.PanelClosed += delegate(
                string panelName,
                string panelInstanceId)
            {
                if (panelName == "workbench")
                {
                    itemUseTask.OnWorkbenchPanelClosed(panelInstanceId);
                    itemUseTask.ClearPending();
                }
                if (panelName == "skills")
                {
                    commandRouter
                        .TryCompleteSkillsCharacterBuildNavigation();
                    return;
                }
                // Safety net for Host-owned closes that did not originate in WebOverlay/Router.
                // PanelClosed fires only after native/Web visual teardown; it may arm and continue
                // recovery here without releasing pause behind a visible replacement.
                if (panelName != "workbench"
                    || !characterBuildTask.HasBoundPanel
                    || characterBuildTask.RequiresDetachRecovery)
                {
                    return;
                }
                string boundInstance =
                    characterBuildTask.PanelInstanceId;
                if (characterBuildTask
                        .BeginNormalCloseBarrier(
                            boundInstance))
                {
                    characterBuildTask
                        .ContinueDetachRecoveryAfterVisualRetired(
                            0);
                }
            };
        }
        skillTask.SetCoordinatorSettled(delegate
        {
            bool characterBuildNavigationConsumed =
                commandRouter
                    .TryCompleteSkillsCharacterBuildNavigation();
            if (!characterBuildNavigationConsumed
                && commandRouter
                    .PendingSkillsCharacterBuildNavigationInstance
                    == null)
            {
                panelHost.FlushDeferredRebind("skills");
            }
        });
        equipmentTuningTask.SetCoordinatorSettled(delegate
        {
            panelHost.FlushDeferredRebind("workbench");
        });
        characterBuildTask.SetCoordinatorSettled(delegate
        {
            bool preparationNavigationConsumed =
                commandRouter
                    .TryCompleteCharacterBuildPreparationNavigation();
            if (preparationNavigationConsumed) return;

            ItemUseTask.RewardHandoff rewardHandoff;
            if (itemUseTask.TryTakeClosedRewardHandoff(
                    out rewardHandoff))
            {
                string rejection;
                if (lootPanelCoordinator.TryOpenRewardInbox(
                        rewardHandoff.Authority,
                        out rejection))
                {
                    LogManager.Log(
                        "event=reward_inbox_panel_open_queued source=item_use");
                    return;
                }
                LogManager.Log(
                    "event=reward_inbox_panel_open_rejected reason="
                    + (rejection ?? "unknown"));
                if (toastSink != null)
                {
                    toastSink.AddMessage(
                        "奖励已安全保存；领取页面暂时无法打开，请稍后从角色构筑重试");
                }
            }
            if (!preparationNavigationConsumed)
            {
                panelHost.FlushDeferredBarrierOpen();
                panelHost.FlushDeferredRebind("workbench");
            }
        });
        MapTask mapTask = new MapTask(socketServer);
        CF7Launcher.Data.MapRuntimeContent mapRuntimeContent;
        using (PerfTrace.Scope("startup.map_world_join"))
            mapRuntimeContent = mapRuntimeLoad.GetAwaiter().GetResult();
        MapDomainTask mapDomainTask = new MapDomainTask(socketServer, mapRuntimeContent, mapCatalog, projectRoot);
        webOverlay.SetMapDomain(mapDomainTask);
        bool manualSample = AgentHarnessPolicy.UseArenaSample(acceptanceSlot, acceptanceSlot);
        var arenaRandom = manualSample ? AgentHarnessPolicy.ArenaBatch110() : harnessPolicy?.ArenaPreviewRandom;
        Func<bool> sampleAllowed = null;
        if (arenaRandom != null)
        {
            sampleAllowed = () =>
            {
                string slot = launchFlow?.CaptureAgentRuntimeLaunchSnapshot()?.Slot;
                bool admitted = AgentHarnessPolicy.UseArenaSample(
                    manualSample ? acceptanceSlot : harnessPolicy?.ArenaFixtureSlot, slot);
                if (admitted) LogManager.Log("[Arena] rank10-reserves-v1 (isolated test slot)");
                return admitted;
            };
        }
        ArenaTask arenaTask = new ArenaTask(socketServer, projectRoot, arenaRandom, sampleAllowed);
        ArenaCalibrationTask arenaCalibrationTask = new ArenaCalibrationTask(socketServer, projectRoot,
            workerPolicy?.WorkerId ?? "guardian", workerPolicy?.SessionEpoch,
            allowOwnedFlashRebind: workerPolicy == null,
            allowFaultInjection: workerPolicy?.AllowFaultInjection == true);
        arenaTask.SetCalibrationTask(arenaCalibrationTask);
        WorkerProjectionNegotiator workerProjection = null;
        if (workerPolicy?.Projection != null)
        {
            var bindings = WorkerProjectionPolicy.BindCatalogs(bulletVisualCatalog?.Sha256, combatFxCatalog?.Sha256,
                rayCatalogBinding, workerSceneLightDigest);
            workerProjection = new WorkerProjectionNegotiator(workerPolicy, bindings, socketServer.TrySendIfGen,
                arenaCalibrationTask.RejectProjectionContract, clean: frameTask.HasCleanWorkerProjections,
                startupReady: () => Volatile.Read(ref workerProjectionCatalogsReady) == 7);
            arenaCalibrationTask.SetWorkerProjection(workerProjection);
            frameTask.SetWorkerProjection(workerProjection);
            TaskRegistry.RegisterWorkerProjection(router, workerProjection);
            socketServer.OnClientReadyForGeneration += workerProjection.Ready;
            socketServer.OnClientDisconnectedForGeneration += workerProjection.Disconnected;
            if (socketServer.TryGetReadyGeneration(out int readyProjectionGeneration)) workerProjection.Ready(readyProjectionGeneration);
            form.FormClosed += delegate { workerProjection.Dispose(); };
        }
        WarlordBattleTask warlordBattleTask = new WarlordBattleTask(
            socketServer,
            projectRoot);
        WarlordStageTask warlordStageTask = new WarlordStageTask(socketServer);
        warlordStageTask.SetOpenHandler(
            commandRouter.TryOpenWarlordStagePanel);
        webOverlay.SetWarlordStageTask(warlordStageTask);
        panelHost.PanelClosed +=
            warlordStageTask.HandleAuthoritativePanelClosed;
        socketServer.OnClientDisconnected +=
            warlordStageTask.HandleTransportDisconnected;
        socketServer.OnClientDisconnected +=
            warlordBattleTask.HandleTransportDisconnected;
        agentControlTask = new AgentControlTask(
            delegate { return socketServer.HasClient; },
            delegate
            {
                return Newtonsoft.Json.Linq.JObject.Parse(arenaCalibrationTask.HandleControl(
                    new Newtonsoft.Json.Linq.JObject { ["action"] = "status" }));
            },
            delegate(string slot)
            {
                if (userPrefs != null && userPrefs.LastPlayedSlot != slot)
                {
                    userPrefs.LastPlayedSlot = slot;
                    userPrefs.Save();
                }
            });
        if(r1!=null)agentControlTask.BindPassiveProbe(r1,windowManager,worldCompositor,form,refreshPassiveAdmission,socketServer,nativeHud);
        agentControlTask.SetEquipmentTuningOpenAction(delegate
        {
            const string payload = "{\"task\":\"cmd\",\"action\":\"openInventoryWorkbench\","
                + "\"profile\":\"battlebox\",\"view\":\"tuning\",\"source\":\"agent_control\"}\0";
            return !form.IsShutdownAdmissionClosed
                && socketServer != null && socketServer.IsClientReady
                && socketServer.TrySend(payload);
        });
        agentControlTask.SetCharacterBuildOpenAction(delegate
        {
            const string payload = "{\"task\":\"cmd\",\"action\":\"openInventoryWorkbench\","
                + "\"profile\":\"battlebox\",\"view\":\"build\",\"source\":\"agent_control\"}\0";
            return !form.IsShutdownAdmissionClosed
                && socketServer != null && socketServer.IsClientReady
                && socketServer.TrySend(payload);
        });
        agentControlTask.SetArenaOpenAction(delegate
        {
            const string payload = "{\"task\":\"cmd\",\"action\":\"openArenaForAgent\"}\0";
            return !form.IsShutdownAdmissionClosed
                && socketServer != null && socketServer.IsClientReady
                && socketServer.TrySend(payload);
        });
        agentControlTask.SetGymOpenAction(delegate
        {
            const string payload = "{\"task\":\"cmd\",\"action\":\"openGymForAgent\"}\0";
            return !form.IsShutdownAdmissionClosed
                && socketServer != null && socketServer.IsClientReady
                && socketServer.TrySend(payload);
        });
        agentControlTask.SetBookshelfOpenAction(delegate
        {
            const string payload = "{\"task\":\"cmd\",\"action\":\"openBookshelfForAgent\"}\0";
            return !form.IsShutdownAdmissionClosed
                && socketServer != null && socketServer.IsClientReady
                && socketServer.TrySend(payload);
        });
        agentControlTask.SetActivePanelStatusProvider(delegate
        {
            string name = panelHost.ActivePanelName;
            string instanceId = panelHost.ActivePanelInstanceId;
            return new Newtonsoft.Json.Linq.JObject
            {
                ["name"] = name == null ? Newtonsoft.Json.Linq.JValue.CreateNull() : (Newtonsoft.Json.Linq.JToken)name,
                ["instanceId"] = instanceId == null ? Newtonsoft.Json.Linq.JValue.CreateNull() : (Newtonsoft.Json.Linq.JToken)instanceId
            };
        });
        PetTask petTask = new PetTask(socketServer, projectRoot);
        MercTask mercTask = new MercTask(socketServer);
        TaskTask taskTask = new TaskTask(socketServer);
        var stageAdmissionTask = new StageAdmissionTask(socketServer, projectRoot, () => mapDomainTask.Content,
            (owner, intent, names, kind, difficulty, digest, selector) =>
            {
                if (owner.StartsWith("legacy.", StringComparison.Ordinal))
                    return kind == "legacy_map" || kind == "legacy_difficulty";
                var parts = owner.Split('.');
                if (parts.Length != 2 || !int.TryParse(parts[1], out int fid)) return false;
                return parts[0] switch {
                    "panel" => stageSelectTask.OwnsAdmission(owner, intent, names, kind, difficulty, digest),
                    "egg" => kind == "egg" && eggStageSelectTask.OwnsAdmission(fid,intent,(string)selector?["entryId"]),
                    "subway" => kind == "subway" && subwaySelectTask.OwnsAdmission(fid,intent,(string)selector?["entryId"]),
                    "tasks" => StageTaskEntryPolicy.Supports(kind) && taskTask.OwnsStageAdmission(fid,kind,selector),
                    _ => false };
            }, mapDomainTask.SessionForAdmission);
        taskTask.SetDeliveryPresenter(rightContext);
        IntelligenceTask intelligenceTask = new IntelligenceTask(projectRoot, socketServer);
        MeridiansTask meridiansTask = new MeridiansTask(socketServer);
        // 插话物品交接：命令走既有 cmd 通道，AS2 以 npc_item_response + requestId 回包。
        NpcItemExchangeTask npcItemExchangeTask = new NpcItemExchangeTask(
            data => socketServer.IsClientReady && socketServer.TrySend(data));
        socketServer.OnClientDisconnected += npcItemExchangeTask.HandleTransportDisconnected;
        // 黑市鉴定（匿名影子测试）：AS2 权威注释通道，仅 tooltip 一跳
        BlackMarketTask blackMarketTask = new BlackMarketTask(socketServer);
        // Renderer preferences and legacy SOL discovery still have per-backend profiles.
        // A role, its book chapters, and checkpoints have one physical directory.
        ArchiveTask archiveTask;
        CF7Launcher.Save.JsonSaveStore roleStore;
        using (PerfTrace.Scope("task.archive_init"))
        {
            roleStore = new CF7Launcher.Save.JsonSaveStore(CF7Launcher.Save.SaveResolutionContext.SavesPath(projectRoot));
            archiveTask = new ArchiveTask(roleStore);
            if (DevSwfBackend.TrialActive) archiveTask.TrialSlot = DevSwfBackend.TrialSlot;
            archiveTask.JsonGenerationReady = generation => generation > 0
                && socketServer.TryGetReadyGeneration(out int live) && live == generation;
            socketServer.OnClientDisconnectedForGeneration += archiveTask.RevokeJsonGeneration;
        }
        object transitionProgressLock = new object();
        string lastTransitionProgressSlot = null;
        socketServer.OnClientDisconnected += () =>
        {
            lootFeedTask.ClearLiveDefeatedUnits();
            lock (transitionProgressLock)
                lastTransitionProgressSlot = null;
        };
        sceneTransition.ConfigureProgressProvider(() =>
        {
            Newtonsoft.Json.Linq.JObject snap = mapDomainTask.GetTransitionProgressSnapshot();
            if (snap == null) return null;
            string slot = CF7Launcher.RagTerminal.AgentSaveContext.CurrentSlotKey;
            if (string.IsNullOrEmpty(slot)) slot = archiveTask.LastActiveSlot;
            lock (transitionProgressLock)
            {
                if (lastTransitionProgressSlot != null
                    && !string.IsNullOrEmpty(slot)
                    && !string.Equals(lastTransitionProgressSlot, slot, StringComparison.OrdinalIgnoreCase))
                {
                    lootFeedTask.ClearLiveDefeatedUnits();
                }
                if (!string.IsNullOrEmpty(slot))
                    lastTransitionProgressSlot = slot;
            }
            string[] savedDefeated = archiveTask.GetDefeatedUnitKeys(slot);
            string[] liveDefeated = lootFeedTask.GetLiveDefeatedUnitKeys();
            var merged = new System.Collections.Generic.SortedSet<string>(savedDefeated, StringComparer.Ordinal);
            for (int i = 0; i < liveDefeated.Length; i++)
                merged.Add(liveDefeated[i]);
            snap["defeatedUnits"] = new Newtonsoft.Json.Linq.JArray(merged);
            return snap;
        });

        CF7Launcher.Save.SolFileLocator solLocator = DevSwfBackend.Enabled
            ? new CF7Launcher.Save.SolFileLocator(Path.Combine(stateRoot, "SharedObjects"))
            : new CF7Launcher.Save.SolFileLocator();
        var settingsRecovery = new CF7Launcher.Save.SettingsRecoveryGate(roleStore, projectRoot, config.SwfPath);
        archiveTask.SettingsWriteAdmission = slot => settingsRecovery.MayWrite(slot) && settingsTask.MayChangeSlot(slot);
        archiveTask.JsonWriteAdmission = request => settingsRecovery.MayWrite(request.Slot)
            && settingsTask.AdmitArchive(request, sleepTask);
        archiveTask.JsonSettled = settingsTask.ArchiveSettled;
        commandRouter.IsCurrentExitCommit = archiveTask.IsCurrentExitCommit;
        CF7Launcher.Save.SaveResolutionContext saveCtx = new CF7Launcher.Save.SaveResolutionContext(
            solLocator, archiveTask, config.SwfPath, projectRoot);
        saveCtx.SettingsRecovery=settingsRecovery;
        archiveTask.LegacyImporter = new CF7Launcher.Save.LegacySaveImporter(saveCtx,
            new CF7Launcher.Save.SolFileLocator(), new CF7Launcher.Save.NativeSolParser(),
            new CF7Launcher.Save.SolFileLocator(Path.Combine(projectRoot, "tmp", "swf2es-dev", "profile", "SharedObjects")));

        if (workerPolicy == null && harnessPolicy == null && !DevSwfBackend.TrialActive)
        {
            try { archiveTask.LegacyImporter.ImportDisplayNames(archiveTask.SlotCatalog); }
            catch (Exception ex) { LogManager.Log("[Archive] display names unavailable: " + ex.Message); }
            roleStore.ResumeRetiredBookRuns();
        }

        BenchTask benchTask = new BenchTask(socketServer);

        // 字体包：按需下载到 fonts/temporary/cache；WebView2 由 catalog exact-set handler 暴露。
        FontPackTask fontPackTask;
        using (PerfTrace.Scope("task.font_pack_init"))
        {
            fontPackTask = new FontPackTask(projectRoot, notchSink, toastSink);
        }
        // native_interaction：NPC 菜单 + 文档 tooltip 共享同一任务与 AS2 身份序列（ni:<n>）。
        // 菜单/tooltip 均不经 WebPanel 暂停路径；输入观察复用 WebOverlayForm 的 WH_MOUSE_LL。
        tooltipResponses.RegisterOwnerResolver("inventory_response", inventoryTask.ResolveTooltipOwner);
        tooltipResponses.RegisterOwnerResolver("shop_response", shopTask.ResolveTooltipOwner);
        tooltipResponses.RegisterOwnerResolver("npcshop_response", npcShopTask.ResolveTooltipOwner);
        tooltipResponses.RegisterOwnerResolver("crafting_response", craftingTask.ResolveTooltipOwner);
        tooltipResponses.RegisterOwnerResolver("equipment_tuning_response", equipmentTuningTask.ResolveTooltipOwner);
        tooltipResponses.RegisterOwnerResolver("loadout_response", characterBuildTask.ResolveTooltipOwner);
        tooltipResponses.RegisterOwnerResolver("pet_response", petTask.ResolveTooltipOwner);
        tooltipResponses.RegisterOwnerResolver("merc_response", mercTask.ResolveTooltipOwner);
        tooltipResponses.RegisterOwnerResolver("arena_response", arenaTask.ResolveTooltipOwner);
        tooltipResponses.RegisterOwnerResolver("task_response", taskTask.ResolveTooltipOwner);
        tooltipResponses.RegisterOwnerResolver("intelligence_response", intelligenceTask.ResolveTooltipOwner);
        tooltipResponses.RegisterOwnerResolver("blackmarket_response", blackMarketTask.ResolveTooltipOwner);
        tooltipResponses.RegisterOwnerResolver("modifier_response", modifierTask.ResolveTooltipOwner);
        tooltipResponses.RegisterOwnerResolver("loot_response", lootTask.ResolveTooltipOwner);
        tooltipResponses.RegisterOwnerResolver("item_use_response", itemUseTask.ResolveTooltipOwner);
        NativeInteractionTask nativeInteractionTask = new NativeInteractionTask(
            socketServer,
            npcMenuWidget,
            new CF7Launcher.Guardian.Hud.NativeTooltipSurfaceAdapter(nativeTooltipWidget),
            delegate(Action a) { if (!form.IsDisposed && !form.Disposing) form.BeginInvoke(a); },
            null, tooltipService, () => nativeHud != null && nativeHud.CanPresentTooltip);
        if (nativeHud != null) nativeHud.PresentationSuppressed += nativeInteractionTask.OnHostSuppressed;
        webOverlay.SetInteractionInputProbes(
            nativeInteractionTask.NotifyPhysicalButtonDown,
            delegate(int sx, int sy, int wheelDelta)
            {
                return CF7Launcher.Guardian.Hud.NativeInteractionWheelRoute
                    .Dispatch(nativeTooltipWidget, sx, sy, wheelDelta);
            }, nativeTooltipWidget.QueuePointerMove);
        socketServer.OnClientDisconnected += nativeInteractionTask.HandleTransportDisconnected;
        panelHost.SetInteractionHudCompanion(
            new CF7Launcher.Guardian.Hud.NativeInteractionPanelCompanion(nativeInteractionTask));
        form.SetInteractionEscSurface(
            nativeInteractionTask.IsInteractionEscapable,
            nativeInteractionTask.NotifyInteractionEscape);

        var dialoguePortraits = new CF7Launcher.Guardian.Dialogue.DialoguePortraitService(
            projectRoot, webOverlay.TryPostToWeb);
        var nativeDialogueTask = new NativeDialogueTask(socketServer, dialogueWidget,
            action => {
                if (form.IsDisposed) throw new ObjectDisposedException("GuardianForm");
                if (form.InvokeRequired) form.BeginInvoke(action);
                else action(); // 内存命中与当前句一起采用，不再排一次消息后闪出人物。
            },
            () => nativeHud != null && !nativeHud.IsSuspended && !panelHost.IsPanelOpen);
        // 任务插话上下文（P4）：只读取任务目录与当前角色快照；任何一步读不到就返回 null，
        // 控制器按 fail-closed 处理（任务组不显示输入框）。
        nativeDialogueTask.TaskContextProvider = (taskId, kind) =>
        {
            CF7Launcher.Data.MapRuntimeContent content = mapDomainTask.Content;
            string slot = CF7Launcher.RagTerminal.AgentSaveContext.CurrentSlotKey;
            if (content == null || string.IsNullOrEmpty(slot)) return null;
            Newtonsoft.Json.Linq.JObject save;
            try { save = roleStore.Read(slot).BusinessData(); }
            catch (Exception e) { LogManager.Log("[Dialogue] save unavailable: " + e.GetType().Name); return null; }
            // 任务前插话的临时新增奖励落在按存档覆盖层：每组装一次上下文就从磁盘重读任务目录，
            // 避免进程内 Catalog 缓存沿用旧 rewards，与 AS2 TaskRewardCommit 实时读到的覆盖层同源。
            // 只用重读出来的 Catalog 做上下文，不替换 mapDomainTask.Content，不换投影会话。
            CF7Launcher.Data.MapTaskCatalog catalog = content.ReloadTasks(projectRoot, DevSwfBackend.Enabled ? null : slot).Catalog;
            return CF7Launcher.Tasks.DialogueTaskContext.Build(catalog, save, taskId, kind);
        };
        nativeDialogueTask.LoadPortraitWithRect = dialoguePortraits.LoadPortrait;
        nativeDialogueTask.PrefetchPortrait = dialoguePortraits.PrefetchPortrait;
        nativeDialogueTask.LoadSceneImage = dialoguePortraits.LoadSceneImage;
        nativeGuidanceTask = new NativeGuidanceTask(guidanceWidget,
            action => { if (form.InvokeRequired) form.BeginInvoke(action); else action(); },
            wire => socketServer.IsClientReady && socketServer.TrySend(wire),
            () => nativeHud != null && !nativeHud.IsSuspended && !panelHost.IsPanelOpen);
        nativeGuidanceTask.LoadImage = dialoguePortraits.LoadSceneImage;
        nativeGuidanceTask.AutomaticHelpEnabled = () => userPrefs.TutorialsAutoOpen;
        nativeGuidanceTask.CanOpenHelp = () => socketServer.IsClientReady && !panelHost.IsPanelOpen && !sceneTransition.OwnsCurtain
            && !form.IsShutdownAdmissionClosed && webOverlay.CanAcceptPanelDocumentMessages && !characterBuildTask.HasBoundPanel
            && lootPanelCoordinator.State == LootPanelCoordinator.BindingState.Idle && lootPanelCoordinator.ActiveBinding == null;
        nativeGuidanceTask.OpenHelp = (presentation, completed) => {
            var init = new Newtonsoft.Json.Linq.JObject {
                ["guidance"] = new Newtonsoft.Json.Linq.JObject {
                    ["guideId"] = presentation.GuideId,
                    ["keys"] = Newtonsoft.Json.Linq.JObject.FromObject(presentation.Keys)
                }
            };
            bool queued = panelHost.TryOpenTrackedPanel("help", init.ToString(Newtonsoft.Json.Formatting.None),
                presentation.PanelInstanceId,
                () => !form.IsDisposed && !form.Disposing && socketServer.IsClientReady && presentation.IsCurrent()
                    && !form.IsShutdownAdmissionClosed && webOverlay.CanAcceptPanelDocumentMessages && !characterBuildTask.HasBoundPanel,
                outcome => completed(outcome == PanelHostController.TrackedOpenOutcome.OpenPosted));
            if (!queued) completed(false);
        };
        nativeGuidanceTask.CloseHelp = instance => panelHost.TryCloseTrackedPanelExact("help", instance, null);
        nativeGuidanceTask.HelpUnavailable = () => notchSink.AddNotice("tutorial",
            "教程暂未打开 · 右上角帮助可查看", CF7Launcher.Guardian.Hud.NativeHudTheme.Cyan);
        nativeGuidanceTask.HelpReminder = title => notchSink.AddNotice("tutorial",
            "教程：" + title + " · 右上角帮助可查看", CF7Launcher.Guardian.Hud.NativeHudTheme.Cyan);
        panelHost.PanelClosed += nativeGuidanceTask.NotifyHelpClosed;
        lootPanelCoordinator.BindingSettled += binding => nativeGuidanceTask.NotifyHelpAvailabilityChanged();
        socketServer.OnClientDisconnected += nativeGuidanceTask.HandleTransportDisconnected;
        sceneTransition.CurtainReleased += nativeGuidanceTask.NotifyHelpAvailabilityChanged;
        form.FormClosed += delegate { guidanceWidget.Dispose(); };
        nativeDialogueTask.ReceivePortraitResult = dialoguePortraits.HandleResult;
        socketServer.OnClientDisconnected += nativeDialogueTask.HandleTransportDisconnected;
        // wire v2 能力握手：每代客户端 ready 时经代际绑定发送下发一次 dialogue_caps。
        socketServer.OnClientReadyForGeneration += nativeDialogueTask.PushCapsForGeneration;
        form.SetDialogueKeyboardSurface(key => worldCompositor.KeyboardBlockRequested ? null : nativeDialogueTask.CaptureKeyboardAction(key));
        form.SetDialogueKeyboardReleaseSurface(nativeDialogueTask.HandleKeyboardRelease);
        if (stageHubWidget != null)
        {
            nativeDialogueTask.DialogueClosed += stageHubWidget.NotifyContextChanged;
            form.SetStageHubKeyProbe(key =>
                worldCompositor.KeyboardBlockRequested
                || (dialogueWidget != null && dialogueWidget.Visible)
                || (npcMenuWidget != null && npcMenuWidget.Visible)
                || (safeExitPanel != null && safeExitPanel.Visible)
                || (notchWidget != null && notchWidget.IsOverlayExpanded)
                    ? null
                    : stageHubWidget.CaptureKeyboardAction(key));
        }

        // === AI 对话内嵌插话（exe 存在即启用）===
        // 没有独立特性开关：只要 ragTerminalService 可用就构建输入浮窗、挂会话钩子与焦点门；
        // 未发现 exe 时自然不构建，对话按键/点击/推进保持原样。
        Func<bool> dialogueInputForeground = null;
        CF7Launcher.Tasks.NativeDialogueInterjectController dialogueInterject = null;
        CF7Launcher.Guardian.Hud.Dialogue.DialogueInterjectInputBinder dialogueInterjectInput = null;
        if (ragTerminalService != null)
        {
            CF7Launcher.Guardian.Hud.Dialogue.DialogueInterjectConfigWindow interjectConfigWindow = null;
            var interjectOverlay = new CF7Launcher.Guardian.Hud.Dialogue.DialogueInterjectInputOverlay();
            if (r1 != null) interjectOverlay.BindInputAuthority(r1, r1);
            interjectOverlay.AttachOwner(form);
            dialogueInterjectInput = new CF7Launcher.Guardian.Hud.Dialogue.DialogueInterjectInputBinder(
                form, dialogueWidget, interjectOverlay);
            // 输入框持焦点时键盘推进键让位给 TextBox；面板展开但没聚焦时照常推进。
            nativeDialogueTask.InterjectInputFocused = () => interjectOverlay.IsTextInputActive();
            nativeDialogueTask.InterjectChoiceActive = () => interjectOverlay.IsChoiceActive();
            interjectOverlay.FastForwardInterrupted += nativeDialogueTask.StopFastForward;
            dialogueInterject = new CF7Launcher.Tasks.NativeDialogueInterjectController(
                nativeDialogueTask, dialogueWidget,
                action =>
                {
                    if (form.IsDisposed) throw new ObjectDisposedException("GuardianForm");
                    if (form.InvokeRequired) form.BeginInvoke(action); else action();
                },
                async () => (await ragTerminalService.EnsureReadyAsync().ConfigureAwait(false)).Success,
                () => ragTerminalService.CreateInterjectTransport(),
                terminalReady: () => ragTerminalService.IsReady,
                llmConfigured: async () =>
                {
                    RagLlmConfig config = await ragTerminalService.GetLlmConfigAsync().ConfigureAwait(false);
                    // 探测失败（旧 exe 无端点/瞬断）按已配置处理，避免把输入永久锁死。
                    return config == null || config.Configured;
                },
                ensureBound: playerName => ragTerminalService.EnsureInterjectBindingAsync(playerName),
                itemExchange: npcItemExchangeTask,
                pushToClient: data => socketServer.IsClientReady && socketServer.TrySend(data),
                rewardOverrides: new CF7Launcher.Data.TaskRewardOverrideStore(
                    projectRoot, () => CF7Launcher.RagTerminal.AgentSaveContext.CurrentSlotKey));
            var interjectController = dialogueInterject;
            // 终端就绪态变化（含自动拉起后的后台补探）：把停在“请先启动聊天终端”的输入条即时重算。
            ragTerminalService.ReadyChanged += delegate
            {
                if (form.IsDisposed) return;
                try
                {
                    form.BeginInvoke(new Action(delegate
                    {
                        interjectController.RefreshTerminalState();
                    }));
                }
                catch (ObjectDisposedException) { }
                catch (InvalidOperationException) { }
            };

            Action<bool> showInterjectConfig = delegate(bool autoMode)
            {
                if (form.IsDisposed) return;
                if (interjectConfigWindow != null && !interjectConfigWindow.IsDisposed)
                {
                    if (interjectConfigWindow.IsRevealed) interjectConfigWindow.Activate();
                    return;
                }
                string userDataFolder = webOverlay == null ? null : webOverlay.SharedUserDataFolder;
                if (string.IsNullOrEmpty(userDataFolder))
                {
                    LogManager.Log("[DialogueInterject] config window: shared user data folder unavailable");
                    return;
                }
                // 与聊天面板 iframe 同 origin + 同 WebView2 用户目录：直接共用 terminal 的 localStorage。
                string url = RagTerminalService.LoopbackOrigin + "/config?popup=1&mode="
                    + (autoMode ? "auto" : "edit")
                    + "&embedded=1&terminalAutoStart=" + (userPrefs.RagTerminalAutoStart ? "1" : "0");
                var window = new CF7Launcher.Guardian.Hud.Dialogue.DialogueInterjectConfigWindow(
                    userDataFolder, url, autoMode, config.WebView2DeveloperMode,
                    webOverlay == null ? null : webOverlay.CreateSharedWebView2EnvironmentOptions());
                interjectConfigWindow = window;
                window.Saved += () => interjectController.NotifyLlmConfigSaved();
                if (r1 != null) window.BindInputAuthority(r1, r1);
                window.AutoStartChanged += delegate(bool enabled)
                {
                    userPrefs.RagTerminalAutoStart = enabled;
                    if (!userPrefs.Save())
                        LogManager.Log("[RagTerminal] autostart pref save failed");
                };
                window.FormClosed += delegate
                {
                    if (ReferenceEquals(interjectConfigWindow, window))
                        interjectConfigWindow = null;
                };
                window.Show(form);   // 屏外创建，页面 ready 后再决定显示或直接关闭
            };

            interjectOverlay.SendRequested += text => interjectController.Submit(text);
            interjectOverlay.StartRequested += () => interjectController.RequestTerminalStart();
            // 头条齿轮：终端在线直接开设置；离线先拉起终端再开，避免打开空白的 7077 页面。
            interjectOverlay.ConfigRequested += delegate
            {
                if (ragTerminalService.IsReady)
                {
                    showInterjectConfig(false);
                    return;
                }
                System.Threading.ThreadPool.QueueUserWorkItem(delegate
                {
                    try
                    {
                        var ready = ragTerminalService.EnsureReadyAsync().GetAwaiter().GetResult();
                        if (!ready.Success)
                        {
                            LogManager.Log("[DialogueInterject] settings start failed: " + ready.Error);
                            return;
                        }
                    }
                    catch (Exception ex)
                    {
                        LogManager.Log("[DialogueInterject] settings start threw: " + ex.Message);
                        return;
                    }
                    try { form.BeginInvoke(new Action(delegate { showInterjectConfig(false); })); }
                    catch { }
                });
            };
            dialogueInterject.ConfigRequired += () => showInterjectConfig(true);
            dialogueInterject.InputStateChanged += state =>
                dialogueInterjectInput.Apply(state, dialogueInterject.PlaceholderFor(state));
            // 草案确认轮的最后一条 add：输入条切成「我接了 / 我不接 / 单行输入」三行。
            dialogueInterject.AskAcceptChanged += accept => interjectOverlay.SetAskAccept(accept);
            // 待处理索取：同一组按钮改用「赠送 X 个…（当前持有Y）/ 不赠送」，输入框与占位不变。
            dialogueInterject.ItemClaimChanged += view =>
            {
                if (view == null) interjectOverlay.ClearItemClaim();
                else interjectOverlay.SetItemClaim(view);
            };
            interjectOverlay.ChoiceRequested += accept => interjectController.SubmitChoice(accept);
            // 首次展开时重算一次：对话组开始后终端可能已由别的入口拉起。
            interjectOverlay.ExpandedChanged += delegate
            {
                if (interjectOverlay.IsExpanded)
                {
                    if (interjectOverlay.IsChoiceActive()) nativeDialogueTask.StopFastForward();
                    interjectController.RefreshTerminalState();
                }
            };
            dialogueInterject.Attach();
            dialogueInputForeground = () =>
                interjectOverlay.ShouldKeepHudPresented()
                || (interjectConfigWindow != null && !interjectConfigWindow.IsDisposed
                    && interjectConfigWindow.ShouldKeepHudPresented());
            form.FormClosed += delegate
            {
                dialogueInterject.Dispose();
                dialogueInterjectInput.Dispose();
                interjectOverlay.Dispose();
                try
                {
                    if (interjectConfigWindow != null && !interjectConfigWindow.IsDisposed)
                        interjectConfigWindow.Dispose();
                }
                catch { }
            };
        }

        bool KeepHudForNonModalInput() => modifierOverlay.ShouldKeepHudPresented(form.DeactivatingToWindow) || dialogueInputForeground?.Invoke() == true;
        if (nativeHud != null) nativeHud.NonModalInputForegroundProbe = KeepHudForNonModalInput;
        if (playerHudRuntime != null) playerHudRuntime.SetNonModalInputForegroundProbe(KeepHudForNonModalInput);
        else if (playerInfoSurface != null) playerInfoSurface.NonModalInputForegroundProbe = KeepHudForNonModalInput;

        // Returning directly from another application to an owned editor does not
        // raise Guardian.Activated. Reconcile after this OS foreground transition.
        void RestoreHudForInputWindow()
        {
            if (form.IsDisposed || form.Disposing || !form.IsHandleCreated) return;
            form.BeginInvoke(new Action(() =>
            {
                if (form.IsDisposed || form.WindowState == FormWindowState.Minimized || !KeepHudForNonModalInput()) return;
                nativeHud?.RestoreForNonModalForeground();
                if (playerHudRuntime != null) playerHudRuntime.RestoreForNonModalForeground();
                else playerInfoSurface?.RestoreForNonModalForeground();
            }));
        }
        windowManager.PassiveForegroundChanged += RestoreHudForInputWindow;
        form.FormClosed += delegate { windowManager.PassiveForegroundChanged -= RestoreHudForInputWindow; };

        using (PerfTrace.Scope("task.registry_register_all"))
        {
            router.RegisterAsyncForGeneration("safe_exit_response", (message, generation, respond) => {
                if (!form.IsDisposed && form.IsHandleCreated)
                    form.BeginInvoke(new Action(() => commandRouter.AcceptSafeExitResponse(message, generation)));
                respond?.Invoke(null);
            });
            TaskRegistry.RegisterAll(router, gomokuTask, toastTask, frameTask, stageOutcomeTask, warlordStageTask, warlordBattleTask, dataQueryTask, audioTask, dollBakeTask, shopTask, inventoryTask, lootTask, lootFeedTask, lootPanelCoordinator, npcShopTask, craftingTask, materialShopAccessTask, hairdresserTask, plasticSurgeryTask, garagePurchaseTask, subwaySelectTask, eggStageSelectTask, sleepTask, modifierTask, bookshelfTask, gymTrainingTask, settingsTask, equipmentTuningTask, characterBuildTask, itemUseTask, skillTask, mapTask, stageSelectTask, arenaTask, arenaCalibrationTask, agentControlTask, petTask, mercTask, taskTask, intelligenceTask, blackMarketTask, archiveTask, benchTask, fontPackTask, webOverlay, commandRouter, mapDomainTask, nativeInteractionTask, nativeDialogueTask, worldLightingTask, lutLabTask, nativeGuidanceTask, sceneTransition.Task, bookComicTask, tabletTask, meridiansTask, npcItemExchangeTask, stageAdmissionTask, cf6HighwayTask);
        }
        StartupDiagnostics.Mark("task.registry_register_all_ok");

        // 注入 router 到 webOverlay：开启 Web→C# 通用 task 桥（FontPack 安装条幅等使用）
        webOverlay.SetTaskRouter(router);

        // 面板系统接线 (11c: webOverlay 必有)
        webOverlay.SetShopTask(shopTask);
        webOverlay.SetInventoryTask(inventoryTask);
        webOverlay.SetLootTask(lootTask);
        webOverlay.SetLootPanelCoordinator(lootPanelCoordinator);
        webOverlay.SetNpcShopTask(npcShopTask);
        webOverlay.SetTabletTask(tabletTask);
        webOverlay.SetCraftingTask(craftingTask);
        webOverlay.SetMaterialShopNavigationCoordinator(
            materialShopNavigationCoordinator);
        webOverlay.SetHairdresserTask(hairdresserTask);
        webOverlay.SetPlasticSurgeryTask(plasticSurgeryTask);
        webOverlay.SetGaragePurchaseTask(garagePurchaseTask);
        webOverlay.SetSubwaySelectTask(subwaySelectTask);
        webOverlay.SetEggStageSelectTask(eggStageSelectTask);
        webOverlay.SetSleepTask(sleepTask);
        webOverlay.SetBookshelfTask(bookshelfTask);
        webOverlay.SetGymTrainingTask(gymTrainingTask);
        webOverlay.SetSettingsTask(settingsTask);
        // Run after the existing settings UI completion releases (or retains) its gate.
        // Keep the same asynchronous WebOverlay dispatch and endpoint-bound response.
        settingsTask.SetInvoker(action => {
            try {
                webOverlay.BeginInvoke(new Action(()=> {
                    try { action(); } finally { worldCompositor.SynchronizeInputAdmission(); }
                }));
            } catch(InvalidOperationException) { /* WebOverlay handle retired */ }
        });
        webOverlay.SetEquipmentTuningTask(equipmentTuningTask);
        characterBuildTask.SetPersistedExit(
            form.TryExitAfterCharacterSave,
            () => inventoryTask.WriteState == "idle" && itemUseTask.WriteState == "idle"
                && skillTask.CanRebind && equipmentTuningTask.CanClose
                && !settingsTask.HasUnresolvedAuthority && !gymTrainingTask.HasUnsettledTraining
                && lootPanelCoordinator.ActiveBinding == null,
            () => settingsTask.CurrentSaveContext);
        webOverlay.SetCharacterBuildTask(characterBuildTask);
        webOverlay.SetItemUseTask(itemUseTask);
        webOverlay.SetSkillTask(skillTask);
        webOverlay.SetGomokuTask(gomokuTask);
        webOverlay.SetMapTask(mapTask);
        webOverlay.SetStageSelectTask(stageSelectTask);
        webOverlay.SetArenaTask(arenaTask);
        webOverlay.SetWarlordBattleTask(warlordBattleTask);
        webOverlay.SetPetTask(petTask);
        webOverlay.SetMercTask(mercTask);
        webOverlay.SetTaskTask(taskTask);
        webOverlay.SetIntelligenceTask(intelligenceTask);
        webOverlay.SetMeridiansTask(meridiansTask);
        webOverlay.SetBlackMarketTask(blackMarketTask);
        webOverlay.SetPanelStateCallback(form.HandlePanelStateChanged);
        form.SetWebOverlay(webOverlay);
        socketServer.OnClientDisconnectedForGeneration += webOverlay.OnSocketDisconnected;
        socketServer.OnClientReadyForGeneration += webOverlay.OnSocketReconnected;

        // 注入 router 到 HttpApiServer（供 /task 端点使用）
        httpServer.SetRouter(router);

        // 注入 shutdown 回调
        httpServer.SetShutdownAction(delegate { form.ForceExit(); });
        agentControlTask.SetShutdownAction(delegate { form.ForceExit(); });

        // Agent Runtime 只在 normal Guardian 生命周期下创建。早期退出回调
        // 只能同步撤下 discovery / ingress；完整异步回收必须等消息循环返回。
        LauncherAgentRuntimeHost agentRuntimeHost = null;
        CombatTelemetryStore combatTelemetry = null;
        Action agentRuntimeDetachIngress = delegate { };
        Action exactXmlSocketDetachIngress = delegate { };

        // CharacterBuild may own dirty live/loadout state even when Web has stopped responding.
        // Controlled exit must obtain the existing exact recoverDetach persistence proof before
        // any overlay suspension, task disposal, socket teardown, or Flash termination begins.
        form.OnShutdownFence = delegate
        {
            Issue205Probe.Current?.PreserveShutdownAttempt();
            string outcome;
            bool passed =
                characterBuildTask
                    .TryCompleteHostShutdownPersistence(
                        3000,
                        out outcome);
            if (!passed)
            {
                LogManager.Log(
                    "[Guardian] CharacterBuild shutdown persistence blocked outcome="
                    + (outcome ?? "unknown"));
                try
                {
                    if (toastSink != null)
                    {
                        toastSink.AddMessage(
                            "角色配装尚未安全保存，已取消退出；请稍后重试，或按 Ctrl+Q 放弃未保存改动并强制退出");
                    }
                }
                catch { }
            }
            return passed;
        };

        // 退出前回调：在 Form dispose 之前断开快车道，防退出竞态
        form.OnShutdownEarly = delegate
        {
            combatTelemetry?.Dispose();
            Issue205Probe.Current?.Seal("guardian_shutdown_before_cleanup");
            try
            {
                form.SetAgentRuntimeTrayActions(null, null);
            }
            catch { }
            try
            {
                if (agentRuntimeHost != null)
                    agentRuntimeHost.StopAdmission();
            }
            catch (Exception ex)
            {
                LogManager.Log(
                    "[AgentRuntime] StopAdmission failed: "
                    + ex.Message);
            }
            try { harnessPipe?.Dispose(); } catch { }
            try { harnessPolicy?.Dispose(); } catch { }
            try { exactXmlSocketDetachIngress(); }
            catch (Exception ex)
            {
                LogManager.Log(
                    "[XmlSocket] lifecycle detach failed: "
                    + ex.Message);
            }
            try
            {
                exactXmlSocketPeerAuthority
                    ?.ClearExpectedProcess();
            }
            catch { }
            try { agentRuntimeDetachIngress(); }
            catch (Exception ex)
            {
                LogManager.Log(
                    "[AgentRuntime] ingress detach failed: "
                    + ex.Message);
            }

            commandRouter.CancelAllPanelNavigationIntents(
                "host_shutdown");
            sceneTransition.Dispose();
            // 顺序敏感: 这两步必须最前。
            // 1) 卸全局低级鼠标 hook —— UI 线程接下来要被 KillFlash WaitForExit 阻塞数秒,
            //    hook 还挂着的话全系统鼠标消息都要排队走它的回调, 光标视觉延迟显著。
            // 2) WebOverlay panel→idle —— SW_HIDE + 恢复 EX_TRANSPARENT + 停 web timer + TrySuspendAsync,
            //    后面的 _webView.Dispose() 才不会卡住 200-800ms 销毁 Chromium。
            try { if (inputShield != null) inputShield.ExitTelemetryMode(); } catch (Exception ex) { LogManager.Log("[Guardian] ExitTelemetryMode early failed: " + ex.Message); }
            try { if (webOverlay != null) webOverlay.SuspendAfterPanel("shutdown"); } catch (Exception ex) { LogManager.Log("[Guardian] SuspendAfterPanel early failed: " + ex.Message); }
            try { playerHudRuntime?.Suspend(); if (playerInfoSurface != null) playerInfoSurface.BeginShutdown(); } catch (Exception ex) { LogManager.Log("[Guardian] PlayerInfo split shutdown start failed: " + ex.Message); }
            try { lootTask.OnTransportDetached(); lootPanelCoordinator.ForceDetach("host_shutdown"); } catch (Exception ex) { LogManager.Log("[Guardian] loot detach early failed: " + ex.GetType().Name); }
            try { lootPanelCoordinator.Dispose(); } catch { }

            // 所有 overlay form 立即 Hide: 退出过程中后续的 KillFlash WaitForExit / Dispose 阶段,
            // WebView2 子窗口、α-shield、HUD widget 任何一帧背景闪现都不再可见。
            // 这是白闪兜底——SuspendAfterPanel 只在 _panelMode=true 时切 idle, 但用户可能在 panel 已关后才点退出,
            // 那种路径下 webOverlay 仍在 idle 透明态, dispose 中间帧仍可能露默认背景。
            HideOverlayForm(webOverlay);
            HideOverlayForm(inputShield);
            HideOverlayForm(nativeHud);
            HideOverlayForm(playerInfoSurface);
            HideOverlayForm(hnOverlay);
            HideOverlayForm(backdrop);

            // AI 终端 exe：仅当 7077 实例确为本游戏拉起（--embedded）时被后端接受退出；
            // standalone 实例回 409，用户手动启动的进程不受影响。
            // 取消尚未入场的启动时，本次 Host 未启动终端就无需接触 7077。
            // 必须排在上面「顺序敏感」两步与 overlay Hide 之后：这是最长 1.5 秒的同步 HTTP 等待，
            // 早于卸鼠标钩子会让全系统鼠标消息多排队 1.5 秒。此处 UI 已全部隐藏，等待不可见。
            try { ragTerminalService?.ShutdownEmbeddedOnExit(launchFlow?.ClosingStartupBootstrap == true); }
            catch (Exception ex)
            {
                LogManager.Log(
                    "[RagTerminal] shutdown on exit failed: "
                    + ex.GetType().Name + ": " + ex.Message);
            }

            audioSocketPublisher.Dispose();
            if (audioQualificationStimulusHost != null)
                audioQualificationStimulusHost.Dispose();
            if (audioQualificationHost != null)
                audioQualificationHost.Dispose();
            if (frontdoorBgmLease != null)
                frontdoorBgmLease.Dispose();
            try { ProcessTreeResourceSampler.Stop(200); } catch { }
            CF7Launcher.Audio.AudioEngine.Shutdown();
            musicCatalog.Dispose();
            frameTask.Stop();
            shopTask.Dispose();
            lootTask.Dispose();
            materialShopNavigationCoordinator.Dispose();
            materialShopAccessTask.Dispose();
            npcShopTask.Dispose();
            craftingTask.Dispose();
            hairdresserTask.Dispose(); plasticSurgeryTask.Dispose(); garagePurchaseTask.Dispose(); subwaySelectTask.Dispose(); eggStageSelectTask.Dispose(); sleepTask.Dispose(); modifierOverlay.Dispose(); modifierTask.Dispose(); bookComicTask.Dispose(); cf6HighwayTask.Dispose();
            bookshelfTask.Dispose(); gymTrainingTask.Dispose();
            // Settings must still be able to confirm the final projector checkpoint.
            stageOutcomeTask.Dispose();
            petTask.Dispose();
            mercTask.Dispose();
            equipmentTuningTask.Dispose();
            itemUseTask.Dispose();
            characterBuildTask.Dispose();
            mapTask.Dispose();
            mapDomainTask.Dispose();
            stageSelectTask.Dispose();
            intelligenceTask.Dispose();
            meridiansTask.Dispose();
            blackMarketTask.Dispose();
            socketServer.SetFrameHandler(null);
            socketServer.SetNotchHandler(null);
        };

        // 写端口文件（CLI 和 AS2 可直接读取，无需盲扫）
        string portsFile = Path.Combine(projectRoot, "launcher_ports.json");
        string portsJson = "{\"httpPort\":" + httpPort
            + ",\"socketPort\":" + socketPort
            + ",\"pid\":" + Process.GetCurrentProcess().Id
            + ",\"legacyHttpAuthFile\":"
            + JsonSerializer.Serialize(legacyHttpAccess.CredentialFilePath)
            + "}";
        if (workerPolicy != null)
            portsJson = workerPolicy.PortsDocument(httpPort, socketPort).ToString(Newtonsoft.Json.Formatting.None);
        try
        {
            if (workerPolicy == null) File.WriteAllText(portsFile, portsJson);
            else
            {
                using var portStream = new FileStream(portsFile, FileMode.CreateNew, FileAccess.Write, FileShare.Read);
                using var portWriter = new StreamWriter(portStream, new System.Text.UTF8Encoding(false));
                portWriter.Write(portsJson);
            }
            LogManager.Log("[Guardian] Wrote " + portsFile);
            StartupDiagnostics.Mark("ports.write_ok", portsJson);
        }
        catch (Exception ex)
        {
            LogManager.Log("[Guardian] Failed to write ports file: " + ex.Message);
            StartupDiagnostics.Warn("ports.write_failed", ex.Message);
            if (workerPolicy != null) throw;
        }

        LogManager.Log("[Guardian] Bus ready: HTTP=" + httpPort + " Socket=" + socketPort);
        StartupDiagnostics.Mark("bus.ready", "http=" + httpPort + " socket=" + socketPort);

        if (busOnly)
        {
            // === bus-only 模式：仅运行通信总线，不启动 Flash Player ===
            // Flash Player 由外部（如 Flash CS6 testMovie）自行启动并连接
            LogManager.Log("[Guardian] Bus-only mode active. Waiting for external Flash connection...");
            StartupDiagnostics.Mark("bus_only.ready");
            form.Text = isolatedRuntimeCandidate
                ? "CF7:ME Bus (test mode) — 隔离候选 / 未部署"
                : "CF7:ME Bus (test mode)";

            // 消息循环（保持进程存活）
            Application.Run(form);

            // 清理：每步 try-catch 保护，防止单点异常跳过后续步骤
            LogManager.Log("[Guardian] Bus-only shutting down...");
            StartupDiagnostics.Mark("bus_only.shutdown_start");
            try { DiagnosticsBootstrap.Shutdown(); } catch { }
            try { frameTask.Stop(); } catch { }
            try { socketServer.SetFrameHandler(null); } catch { }
            try { socketServer.SetNotchHandler(null); } catch { }
            try { audioSocketPublisher.Dispose(); } catch { }
            try { if (audioQualificationStimulusHost != null) audioQualificationStimulusHost.Dispose(); } catch { }
            try { if (audioQualificationHost != null) audioQualificationHost.Dispose(); } catch { }
            try { ProcessTreeResourceSampler.Stop(200); } catch { }
            try { CF7Launcher.Audio.AudioEngine.Shutdown(); } catch { }
            try { musicCatalog.Dispose(); } catch { }
            try { gomokuTask.Dispose(); } catch { }
            try { shopTask.Dispose(); } catch { }
            try { lootTask.Dispose(); } catch { }
            try { materialShopNavigationCoordinator.Dispose(); } catch { }
            try { materialShopAccessTask.Dispose(); } catch { }
            try { npcShopTask.Dispose(); } catch { }
            try { craftingTask.Dispose(); } catch { }
            try { hairdresserTask.Dispose(); plasticSurgeryTask.Dispose(); garagePurchaseTask.Dispose(); subwaySelectTask.Dispose(); eggStageSelectTask.Dispose(); sleepTask.Dispose(); modifierOverlay.Dispose(); modifierTask.Dispose();
            bookshelfTask.Dispose(); gymTrainingTask.Dispose(); } catch { }
            try { StopSaveServices(); }
            catch (Exception ex) { try { LogManager.Log("[Guardian] StopSaveServices failed: " + ex.Message); } catch { } }
            try { stageOutcomeTask.Dispose(); } catch { }
            try { petTask.Dispose(); } catch { }
            try { mercTask.Dispose(); } catch { }
            try { lootPanelCoordinator.Dispose(); } catch { }
            try { equipmentTuningTask.Dispose(); } catch { }
            try { itemUseTask.Dispose(); } catch { }
            try { characterBuildTask.Dispose(); } catch { }
            try { skillTask.Dispose(); } catch { }
            try { mapTask.Dispose(); } catch { }
            try { mapDomainTask.Dispose(); } catch { }
            try { stageSelectTask.Dispose(); } catch { }
            try { socketServer.Dispose(); } catch { }
            try { httpServer.Dispose(); } catch { }
            try { if (panelHost != null) panelHost.Dispose(); } catch { }
            if (playerHudRuntime != null) playerHudRuntime.Dispose();
            else playerHudController?.Dispose();
        DrainAndDisposePlayerInfoSurface(playerInfoSurface);
            try { if (inputShield != null) inputShield.Dispose(); } catch { }
            try { if (webOverlay != null) webOverlay.Dispose(); } catch { }
            try { if (backdrop != null) backdrop.Dispose(); } catch { }
            try { if (nativeHud != null) nativeHud.Dispose(); } catch { }
            try { hnOverlay.Dispose(); } catch { }
            try { tooltipResponses.Dispose(); tooltipService.Dispose(); } catch { }
            try { v8Runtime.Dispose(); } catch { }
            try { harnessPipe?.Dispose(); } catch { }
            try { harnessController?.Dispose(); } catch { }
            try { harnessEvents?.Dispose(); } catch { }
            try { if ((workerPolicy == null && harnessPolicy == null) || File.ReadAllText(portsFile) == portsJson) File.Delete(portsFile); } catch { }
            try { ProfileSession.ShutdownDiagnostics(1000); } catch { }
            LogManager.Shutdown();
            StartupDiagnostics.Mark("bus_only.shutdown_complete");

            return 0;
        }

        // === 正常模式：启动 Flash Player 并嵌入 ===

        if (FocusTrace.Enabled)
            FocusWindowSnapshot.FlashWindow = () => windowManager.FlashHwnd;

        // Pass the FlashVar only to the projector. Storage and save resolution use the original SWF path.
        string flashLaunchTarget = r1 == null ? config.SwfPath
            : new UriBuilder(new Uri(config.SwfPath)) { Query = "cf7R1PassiveInput=1" }.Uri.AbsoluteUri;
        ProcessManager processManager = new ProcessManager(
            selectedPlayer, flashLaunchTarget,
            psi =>
            {
                if (DevSwfBackend.Enabled)
                    DevSwfBackend.Prepare(psi, projectRoot, socketPort, httpPort);
                else if (workerPolicy != null)
                    workerPolicy.ConfigureFlashStart(psi);
                else
                    CF7Launcher.Config.FlashStorageEnvironment.Prepare(psi);
                ProfileSession.InjectChildEnvironment(psi);
            });
        if (workerPolicy != null)
            arenaCalibrationTask.TransportPoisoned += _ => ThreadPool.QueueUserWorkItem(__ => processManager.KillFlash());

        // The Bootstrap/frontdoor owns only this fixed historical main-menu
        // track. It waits for Audio v2 Ready and is handed to GameLaunchFlow;
        // no WebAudio or per-slot volume preference participates.
        frontdoorBgmLease =
            new CF7Launcher.Audio.FrontdoorBgmLease(projectRoot);
        frontdoorBgmLease.EnterFrontdoor("launcher_start");

        form.BindWindowManager(windowManager);

        // 11b-α: processManager.Start / TrackProcess / TrackFlashProcess 迁入 GameLaunchFlow.TransitionToSpawning
        //   Flash 不立即启动, 由 BootstrapForm 的 start_game 触发 launchFlow.StartGame(slot)

        // 延迟注入应用激活状态到性能决策引擎（bus-only 模式不走此路径）
        perfEngine.SetActivationState(form.ActivationState);

        // 11c: Flash 退出 + zombie 兜底整体迁入 GameLaunchFlow (按 state + attempt 隔离)
        //   Ready 状态 → 触发 form.ForceExit (玩家正常关游戏)
        //   活跃非 Ready 状态 → TransitionToError (允许 retry)
        //   Idle/Error/Resetting → 忽略

        // 退出前杀 Flash + 停音频（在 DoExit 的 ExitThread 之前执行）
        form.OnKillFlash = delegate
        {
            processManager.RequestCloseBeforeDetach(windowManager);
            windowManager.DetachFlash();
            if (frontdoorBgmLease != null)
                frontdoorBgmLease.Dispose();
            try { ProcessTreeResourceSampler.Stop(200); } catch { }
            CF7Launcher.Audio.AudioEngine.Shutdown();
            processManager.KillFlash();
        };

        // 11b-α: ThreadPool embed + form.Show/Activate + SetReady 整块迁入 GameLaunchFlow.TransitionToEmbedding / TransitionToReady
        //   (readyWiring 关闭注入 webOverlay/inputShield/hnOverlay.SetReady)

        // ArchiveTask 已在 TaskRegistry.RegisterAll 中注册 (line 401-402)
        // Phase A: BootstrapPanel 已在 GuardianForm ctor 内嵌入，不再单独构造 BootstrapForm

        bookshelfTask.SetSaveContext(saveCtx);
        if (DevSwfBackend.TrialActive) bookshelfTask.SetAutomationSlotAdmission(
            slot => string.Equals(slot, DevSwfBackend.TrialSlot, StringComparison.Ordinal));

        // 注入诊断打包依赖：HttpApiServer 的 /diagnostic 端点通过 SOL 定位器找到要复制的原件
        httpServer.SetDiagnosticDeps(config.SwfPath, solLocator);

        // Phase A 两段式初始化：GuardianForm 已建（line 97），BootstrapPanel 已作为其子控件构造。
        // 此处构造 GameLaunchFlow（依赖 form + form.BootstrapPanel）→ 调 InitializeLaunchFlow 补 wire.
        launchFlow = new CF7Launcher.Guardian.GameLaunchFlow(
            socketServer, router, processManager, windowManager,
            form, form.BootstrapPanel,
            /* readyWiring */ delegate
            {
                // Phase 1 全局硬依赖 WebView2: webOverlay 永不为 null
                // A.1 (2026-05-24): 每个 SetReady 加 stopwatch, 定位 boot UI 冻最贵段
                long tOverall = System.Diagnostics.Stopwatch.GetTimestamp();
                {
                    long t = System.Diagnostics.Stopwatch.GetTimestamp();
                    using (CF7Launcher.Guardian.PerfTrace.Scope("reveal.setready.web"))
                        webOverlay.SetReady();
                    LogManager.Log("[RevealProbe] setready.web " + ((System.Diagnostics.Stopwatch.GetTimestamp() - t) * 1000.0 / System.Diagnostics.Stopwatch.Frequency).ToString("0.0") + "ms");
                }
                if (inputShield != null)
                {
                    long t = System.Diagnostics.Stopwatch.GetTimestamp();
                    using (CF7Launcher.Guardian.PerfTrace.Scope("reveal.setready.input_shield"))
                        inputShield.SetReady();
                    LogManager.Log("[RevealProbe] setready.input_shield " + ((System.Diagnostics.Stopwatch.GetTimestamp() - t) * 1000.0 / System.Diagnostics.Stopwatch.Frequency).ToString("0.0") + "ms");
                }
                {
                    long t = System.Diagnostics.Stopwatch.GetTimestamp();
                    using (CF7Launcher.Guardian.PerfTrace.Scope("reveal.setready.hitnum"))
                        hnOverlay.SetReady();
                    LogManager.Log("[RevealProbe] setready.hitnum " + ((System.Diagnostics.Stopwatch.GetTimestamp() - t) * 1000.0 / System.Diagnostics.Stopwatch.Frequency).ToString("0.0") + "ms");
                }
                {
                    long t = System.Diagnostics.Stopwatch.GetTimestamp();
                    using (CF7Launcher.Guardian.PerfTrace.Scope("reveal.setready.stage_outcome"))
                        stageOutcomeTask.SetReady();
                    taskTask.SyncDelivery();
                    LogManager.Log("[RevealProbe] setready.stage_outcome " + ((System.Diagnostics.Stopwatch.GetTimestamp() - t) * 1000.0 / System.Diagnostics.Stopwatch.Frequency).ToString("0.0") + "ms");
                }
                if (nativeHud != null)
                {
                    long t = System.Diagnostics.Stopwatch.GetTimestamp();
                    using (CF7Launcher.Guardian.PerfTrace.Scope("reveal.setready.native_hud"))
                        nativeHud.SetReady();
                    LogManager.Log("[RevealProbe] setready.native_hud " + ((System.Diagnostics.Stopwatch.GetTimestamp() - t) * 1000.0 / System.Diagnostics.Stopwatch.Frequency).ToString("0.0") + "ms");
                }
                if (playerInfoSurface != null)
                {
                    long t = System.Diagnostics.Stopwatch.GetTimestamp();
                    using (CF7Launcher.Guardian.PerfTrace.Scope(
                        "reveal.setready.player_info_split"))
                    {
                        if (playerHudRuntime != null) playerHudRuntime.SetReady();
                        else playerInfoSurface.SetReady();
                    }
                    LogManager.Log(
                        "[RevealProbe] setready.player_info_split " +
                        ((System.Diagnostics.Stopwatch.GetTimestamp() - t) *
                            1000.0 /
                            System.Diagnostics.Stopwatch.Frequency)
                        .ToString("0.0") +
                        "ms");
                }
                // 11b-β: Ready 才让托盘可见
                {
                    long t = System.Diagnostics.Stopwatch.GetTimestamp();
                    using (CF7Launcher.Guardian.PerfTrace.Scope("reveal.show_tray"))
                        form.ShowTrayIcon();
                    LogManager.Log("[RevealProbe] show_tray " + ((System.Diagnostics.Stopwatch.GetTimestamp() - t) * 1000.0 / System.Diagnostics.Stopwatch.Frequency).ToString("0.0") + "ms");
                }
                // 渲染合成层诊断: overlay 全部 ready 后再 dump 一次, 这一份才是稳态 baseline
                DiagnosticsBootstrap.ReadySnapshot();
                LogManager.Log("[RevealProbe] readyWiring.total " + ((System.Diagnostics.Stopwatch.GetTimestamp() - tOverall) * 1000.0 / System.Diagnostics.Stopwatch.Frequency).ToString("0.0") + "ms");
            },
            null,
            saveCtx,
            CF7Launcher.Guardian.GameLaunchFlow
                .FLASH_REVEAL_WATCHDOG_DEFAULT_MS,
            /* persistLastPlayedSlot */ delegate(string slotKey)
            {
                if (userPrefs == null || workerPolicy != null || harnessPolicy != null) return;
                userPrefs.RecordPlayed(slotKey);
                userPrefs.Save();
            },
            frontdoorBgmLease);

        // Phase A Step A2: wire launchFlow 到 GuardianForm（OnFormClosing 状态分流 + 热键 state-aware guard）

        // 角色快照和设置共享同一次提交，启动及书架切换均以已获准的角色身份绑定。
        launchFlow.SettingsSourceBound += (admission, supported) =>
        {
            if (admission == null) return;
            settingsTask.BindAuthoritySource(admission, supported);
            shopTask.BindSaveAuthority(admission.Context?.Slot, admission.Owner);
        };
        bookshelfTask.SetSettingsSourceApplied(admission =>
        {
            settingsTask.BindAuthoritySource(admission, launchFlow.SettingsBackendV2);
            shopTask.BindSaveAuthority(admission?.Context?.Slot, admission?.Owner);
        });
        var bookshelfContextTimer = new System.Windows.Forms.Timer { Interval = 500 };
        bookshelfContextTimer.Tick += (_, _) => bookshelfTask.ObservePendingContext();
        bookshelfContextTimer.Start();
        form.FormClosed += (_, _) => bookshelfContextTimer.Dispose();
        form.InitializeLaunchFlow(launchFlow);
        agentControlTask.SetLaunchFlow(launchFlow, useBootstrapLoad: workerPolicy != null || harnessPolicy != null);
        if (workerPolicy != null)
        {
            var windowObserver = new ArenaWorkerWindowObserver(form.Handle,
                () => windowManager.FlashHwnd, () => processManager.FlashProcess,
                () => frameTask.FpsBuffer.Performance);
            var controller = new ArenaWorkerController(workerPolicy, agentControlTask, arenaCalibrationTask,
                () => processManager.FlashProcess, () => form.ForceExit(),
                windowObservation: windowObserver.Capture, performanceObservation: windowObserver.CapturePerformance,
                projection: workerProjection);
            httpServer.SetArenaWorkerControl(controller.Handle, controller.ResponseWritten);
        }

        // Standard-mode XMLSocket admission is a game-process invariant, not
        // an Agent Runtime availability feature. Bind it directly to
        // GameLaunchFlow so Flash can still connect if optional Agent host
        // composition fails closed later in startup.
        if (exactXmlSocketPeerAuthority != null)
        {
            int exactXmlSocketIngressDetached = 0;
            object exactXmlSocketLifecycleGate = new object();
            Action synchronizeExactXmlSocketPeer = null;
            Action<string, string, bool>
                exactXmlSocketLaunchStateChanged = null;
            synchronizeExactXmlSocketPeer = delegate
            {
                if (Volatile.Read(
                        ref exactXmlSocketIngressDetached) != 0)
                {
                    return;
                }
                try
                {
                    GameLaunchFlow.AgentRuntimeLaunchSnapshot
                        snapshot =
                            launchFlow
                                .CaptureAgentRuntimeLaunchSnapshot();
                    // Capture the launch snapshot before entering this gate.
                    // SetState may invoke this callback while holding
                    // GameLaunchFlow._stateLock on the UI thread, so the gate
                    // must never acquire that lock in the opposite direction.
                    lock (exactXmlSocketLifecycleGate)
                    {
                        // Detach may have won after the optimistic check above.
                        // Recheck under the drain gate so an in-flight callback
                        // cannot re-arm the expected process after teardown.
                        if (Volatile.Read(
                                ref exactXmlSocketIngressDetached) != 0)
                        {
                            return;
                        }
                        bool exactFlashLifecycle =
                            snapshot != null
                            && snapshot.FlashProcess != null
                            && IsXmlSocketFlashLifecycleAuthorized(
                                snapshot.LaunchState);
                        string xmlPeerReason = null;
                        if (!exactFlashLifecycle
                            || !exactXmlSocketPeerAuthority
                                .TrySetExpectedProcess(
                                    snapshot.FlashProcess,
                                    out xmlPeerReason))
                        {
                            exactXmlSocketPeerAuthority
                                .ClearExpectedProcess();
                            arenaCalibrationTask.ObserveOwnedFlashIdentity(null);
                            if (exactFlashLifecycle)
                            {
                                LogManager.Log(
                                    "[XmlSocket] exact Flash peer "
                                    + "binding failed: "
                                    + (string.IsNullOrWhiteSpace(
                                            xmlPeerReason)
                                        ? "xml_socket_expected_process_unavailable"
                                        : xmlPeerReason));
                            }
                        }
                        else
                        {
                            arenaCalibrationTask.ObserveOwnedFlashIdentity(
                                exactXmlSocketPeerAuthority.CaptureExpectedIdentity());
                        }
                    }
                }
                catch (Exception ex)
                {
                    lock (exactXmlSocketLifecycleGate)
                    {
                        if (Volatile.Read(
                                ref exactXmlSocketIngressDetached) == 0)
                        {
                            exactXmlSocketPeerAuthority
                                .ClearExpectedProcess();
                            arenaCalibrationTask.ObserveOwnedFlashIdentity(null);
                            LogManager.Log(
                                "[XmlSocket] lifecycle sync failed: "
                                + ex.Message);
                        }
                    }
                }
            };
            exactXmlSocketLaunchStateChanged =
                delegate(string state, string message, bool silent)
                {
                    synchronizeExactXmlSocketPeer();
                };
            exactXmlSocketDetachIngress = delegate
            {
                if (Interlocked.Exchange(
                        ref exactXmlSocketIngressDetached,
                        1) != 0)
                {
                    return;
                }
                launchFlow.OnStateChanged -=
                    exactXmlSocketLaunchStateChanged;
                lock (exactXmlSocketLifecycleGate)
                {
                    exactXmlSocketPeerAuthority
                        .ClearExpectedProcess();
                    arenaCalibrationTask.ObserveOwnedFlashIdentity(null);
                }
            };
            launchFlow.OnStateChanged +=
                exactXmlSocketLaunchStateChanged;
            synchronizeExactXmlSocketPeer();
        }

        // Phase D Step D11: silent prewarm 状态不广播给 bootstrap UI,
        // 避免 archive-editor 进只读 / bootstrap.html 闪 running badge / BMH RequireIdle 挡 save.
        // silentAtEmit 在 SetState 锁内快照, 不受 BeginInvoke 排队延迟影响.
        launchFlow.OnStateChanged += delegate(string state, string smsg, bool silentAtEmit)
        {
            StartupDiagnostics.Mark("launch.state", state + " silent=" + silentAtEmit
                + (string.IsNullOrEmpty(smsg) ? "" : " msg=" + smsg));
            if (silentAtEmit) return;   // prewarm 活跃 + _pendingSlot==null 的 teardown 窗口 → 过滤
            // 「启动游戏时自动启动终端」：每次游戏进入可玩态尝试一次，进程内只拉起一次。
            if (string.Equals(state, "Ready", StringComparison.Ordinal))
                ragTerminalService?.TryAutoStartOnLaunch();
            Newtonsoft.Json.Linq.JObject obj = new Newtonsoft.Json.Linq.JObject();
            obj["type"] = "bootstrap";
            obj["cmd"] = "state";
            obj["state"] = state;
            obj["msg"] = smsg ?? "";
            // 列车 C-C2：捎带通信读数；值只在 state 变迁时刷新，web 侧已知可陈旧。
            obj["socketPort"] = socketPort;
            obj["httpPort"] = httpPort;
            obj["flashConnected"] =
                socketServer != null && socketServer.IsClientReady;
            if (form.BootstrapPanel != null)
                form.BootstrapPanel.PostToWeb(obj.ToString(Newtonsoft.Json.Formatting.None));
        };
        if (form.BootstrapPanel != null)
        {
            if (DevSwfBackend.CanChoose)
                _ = new CF7Launcher.Guardian.DevBackendSwitch(projectRoot, config.FlashPlayerPath, form, launchFlow);
            Action<string> routeBootstrap = delegate(string json)
            {
                CF7Launcher.Guardian.BootstrapMessageHandler.Handle(
                    json,
                    form.BootstrapPanel,
                    archiveTask,
                    launchFlow,
                    saveCtx,
                    userPrefs,
                    fontPackTask);
            };
            form.BootstrapPanel.OnJsMessage += delegate(string json)
            {
                if (workerPolicy == null && harnessPolicy == null) routeBootstrap(json);
                else ArenaWorkerPolicy.RouteBootstrapMessage(json, routeBootstrap);
            };
            // FontPackTask 进度推送 → bootstrap fontpack_progress 消息
            CF7Launcher.Guardian.Handlers.FontPackCommandHandler.RegisterProgressSink(
                form.BootstrapPanel, fontPackTask);
        }

        // Agent Runtime production composition belongs to the normal Guardian
        // lifetime only. Surface discovery is deliberately absent: UI-owned
        // callbacks refresh this exact HWND/process cache and the timer only
        // reads the frozen cache.
        if (!legacyHttpAutomation && workerPolicy == null && harnessPolicy == null)
        {
        int agentRuntimeIngressDetached = 0;
        AgentRuntimeSurfaceCache agentSurfaceCache = null;
        Action synchronizeAgentRuntime = null;
        Func<bool> isCombatTelemetrySlotAllowed = null;
        Action<string, string, bool> agentLaunchStateChanged = null;
        Action agentDocumentAdvanced = null;
        Action<string, string> agentPanelChanged = null;
        EventHandler agentWindowHandleChanged = null;
        LauncherAgentRuntimeHost hostCandidate = null;
        try
        {
            SessionProcessIdentity launcherIdentity =
                SessionRegistryHostOwner
                    .CaptureCurrentLauncher()
                    .LauncherProcess;
            agentSurfaceCache =
                new AgentRuntimeSurfaceCache(launcherIdentity);

            synchronizeAgentRuntime = delegate
            {
                if (Volatile.Read(
                        ref agentRuntimeIngressDetached) != 0)
                {
                    return;
                }
                try
                {
                    if (form.IsDisposed
                        || !form.IsHandleCreated)
                    {
                        return;
                    }
                    if (form.InvokeRequired)
                    {
                        form.BeginInvoke(
                            synchronizeAgentRuntime);
                        return;
                    }

                    GameLaunchFlow.AgentRuntimeLaunchSnapshot
                        snapshot =
                            launchFlow
                                .CaptureAgentRuntimeLaunchSnapshot();
                    SessionProcessIdentity flashIdentity = null;
                    long flashHwnd = 0;
                    if (snapshot != null
                        && TryCaptureProcessIdentity(
                            snapshot.FlashProcess,
                            out flashIdentity))
                    {
                        try
                        {
                            flashHwnd =
                                form.GetFlashHwnd().ToInt64();
                        }
                        catch
                        {
                            flashHwnd = 0;
                        }
                    }
                    agentSurfaceCache.Update(
                        ReadExistingWindowHandle(form),
                        flashHwnd,
                        flashIdentity,
                        SelectAgentRuntimeWebHandle(agentRuntimeHost?.UnattendedSlot,
                            panelHost?.AnyCompositionPanelSelected == true,
                            panelHost?.UsesTransitionSettlement == true,
                            panelHost?.ExistingAgentRuntimeCompositionHandle ?? 0,
                            ReadExistingWindowHandle(webOverlay)),
                        ReadExistingWindowHandle(nativeHud));

                    LauncherAgentRuntimeHost current =
                        agentRuntimeHost;
                    if (current != null)
                    {
                        current.SynchronizeLaunchSnapshot(
                            snapshot);
                        current.RefreshSurfaces();
                    }
                }
                catch (Exception ex)
                {
                    LogManager.Log(
                        "[AgentRuntime] surface/lifecycle sync failed: "
                        + ex.Message);
                }
            };

            // Prime the cache on the UI thread without ever asking a Control
            // to create its Handle.
            synchronizeAgentRuntime();

            var trustedGameEntryGate =
                new TrustedUnattendedGameEntryGate(
                    delegate
                    {
                        GameLaunchFlow.AgentRuntimeLaunchSnapshot
                            snapshot =
                                launchFlow
                                    .CaptureAgentRuntimeLaunchSnapshot();
                        string attemptId =
                            snapshot?.AttemptId;
                        return snapshot == null
                            ? null
                            : new TrustedUnattendedGameEntrySnapshot(
                                snapshot.LaunchState.ToString(),
                                snapshot.Slot,
                                attemptId,
                                launchFlow
                                    .HasAcceptedTitleReceipt(attemptId)
                                        ? attemptId
                                        : null);
                    },
                    delegate(string slot, string attemptId)
                    {
                        return agentControlTask
                            .IsExactRuntimeReady(
                                slot,
                                attemptId);
                    },
                    delegate(string attemptId)
                    {
                        return launchFlow
                            .TrySendTrustedResolvedSaveEntry(
                                launchFlow.CaptureAgentRuntimeLaunchSnapshot()?.Slot,
                                attemptId,
                                delegate
                                {
                                    return form
                                        .IsShutdownAdmissionClosed;
                                });
                    });

            hostCandidate =
                LauncherAgentRuntimeHost.CreateProduction(
                    new LauncherAgentRuntimeHostOptions
                    {
                        ProjectRoot = projectRoot,
                        Owner = form,
                        IsolatedRuntimeCandidate =
                            isolatedRuntimeCandidate,
                        UnattendedBootstrapRequestPath =
                            unattendedBootstrapRequest,
                        CanPublishUnattendedCredential =
                            delegate(string slot)
                            {
                                GameLaunchFlow.AgentRuntimeLaunchSnapshot
                                    snapshot =
                                        launchFlow
                                            .CaptureAgentRuntimeLaunchSnapshot();
                                return trustedGameEntryGate
                                    .TryAllowCredential(
                                        slot,
                                        snapshot?.AttemptId);
                            },
                        HairdresserTask = hairdresserTask,
                        SurfaceSource = delegate(
                            LauncherAgentRuntimeTargetIds targets)
                        {
                            return agentSurfaceCache
                                .CreateSpecs(targets);
                        },
                        StructuredActions =
                            new LauncherAgentStructuredActionBindings
                            {
                                MarshalToUi = delegate(
                                    Action callback,
                                    CancellationToken cancellation)
                                {
                                    return MarshalAgentRuntimeToUi(
                                        form,
                                        callback,
                                        cancellation);
                                },
                                CreateTargetActivators = delegate(
                                    LauncherAgentRuntimeTargetIds targets)
                                {
                                    return
                                        CreateProductionAgentRuntimeTargetActivators(
                                            targets);
                                },
                                PrepareSafeExit =
                                    form.TryPrepareAgentRuntimeExit,
                                CompleteSafeExit =
                                    form.CompleteAgentRuntimeExit,
                                AbortSafeExit =
                                    form.AbortAgentRuntimeExit,
                                RevealLifecycle =
                                    delegate
                                    {
                                        launchFlow.OnJsRevealOk();
                                    },
                                CancelLifecycle =
                                    delegate
                                    {
                                        if (launchFlow.CurrentState
                                                != "Idle")
                                        {
                                            launchFlow.Reset(
                                                null,
                                                "agent_cancel");
                                        }
                                    },
                                TryOpenPanel =
                                    commandRouter.TryOpenAgentPanel
                            }
                    });
            agentRuntimeHost = hostCandidate;
            if (form.BootstrapPanel != null)
            {
                form.BootstrapPanel
                    .SetHumanOnlySecurityScopeFactory(
                        hostCandidate
                            .EnterHumanOnlySecuritySurface);
            }

            agentLaunchStateChanged =
                delegate(string state, string message, bool silent)
                {
                    // GameLaunchFlow emits this callback while its state lock
                    // may still be held.  Always queue the Agent Runtime sync
                    // so the callback cannot invert that lock against the
                    // periodic unattended-binding refresh on a worker thread.
                    // The queued sync captures the fresh full snapshot again.
                    try
                    {
                        // Record slot changes even when no telemetry request is in flight.
                        if (combatTelemetry?.Enabled == true)
                            isCombatTelemetrySlotAllowed();
                        if (!form.IsDisposed
                            && form.IsHandleCreated)
                        {
                            form.BeginInvoke(
                                synchronizeAgentRuntime);
                        }
                    }
                    catch (ObjectDisposedException)
                    {
                    }
                    catch (InvalidOperationException)
                    {
                    }
                };
            agentDocumentAdvanced =
                delegate
                {
                    LauncherAgentRuntimeHost current =
                        agentRuntimeHost;
                    if (current != null
                        && Volatile.Read(
                            ref agentRuntimeIngressDetached) == 0)
                    {
                        current.AdvanceWebDocument();
                    }
                };
            agentPanelChanged =
                delegate(string name, string instanceId)
                {
                    // Help/intelligence can own a separate composition HWND.
                    // Rebind that exact endpoint before publishing its instance;
                    // the synchronizer invalidates observations of the old HWND.
                    synchronizeAgentRuntime();
                    LauncherAgentRuntimeHost current =
                        agentRuntimeHost;
                    if (current != null
                        && Volatile.Read(
                            ref agentRuntimeIngressDetached) == 0)
                    {
                        current.SetActivePanel(
                            name,
                            instanceId);
                    }
                };
            agentWindowHandleChanged =
                delegate(object sender, EventArgs eventArgs)
                {
                    synchronizeAgentRuntime();
                };

            Action detachAgentRuntime = delegate
            {
                if (Interlocked.Exchange(
                        ref agentRuntimeIngressDetached,
                        1) != 0)
                {
                    return;
                }
                if (form.BootstrapPanel != null)
                {
                    form.BootstrapPanel
                        .SetHumanOnlySecurityScopeFactory(
                            null);
                }
                launchFlow.OnStateChanged -=
                    agentLaunchStateChanged;
                webOverlay.DocumentAdvanced -=
                    agentDocumentAdvanced;
                panelHost.PanelChanged -=
                    agentPanelChanged;
                form.HandleCreated -=
                    agentWindowHandleChanged;
                form.HandleDestroyed -=
                    agentWindowHandleChanged;
                webOverlay.HandleCreated -=
                    agentWindowHandleChanged;
                webOverlay.HandleDestroyed -=
                    agentWindowHandleChanged;
                if (nativeHud != null)
                {
                    nativeHud.HandleCreated -=
                        agentWindowHandleChanged;
                    nativeHud.HandleDestroyed -=
                        agentWindowHandleChanged;
                }
            };
            agentRuntimeDetachIngress = detachAgentRuntime;

            launchFlow.OnStateChanged +=
                agentLaunchStateChanged;
            webOverlay.DocumentAdvanced +=
                agentDocumentAdvanced;
            panelHost.PanelChanged +=
                agentPanelChanged;
            form.HandleCreated +=
                agentWindowHandleChanged;
            form.HandleDestroyed +=
                agentWindowHandleChanged;
            webOverlay.HandleCreated +=
                agentWindowHandleChanged;
            webOverlay.HandleDestroyed +=
                agentWindowHandleChanged;
            if (nativeHud != null)
            {
                nativeHud.HandleCreated +=
                    agentWindowHandleChanged;
                nativeHud.HandleDestroyed +=
                    agentWindowHandleChanged;
            }

            synchronizeAgentRuntime();
            agentRuntimeHost.SetActivePanel(
                panelHost.ActivePanelName,
                panelHost.ActivePanelInstanceId);
            string unattendedSlot =
                agentRuntimeHost.UnattendedSlot;
            if (TrustedRegressionSlots.Contains(unattendedSlot))
            {
                agentSurfaceCache.EnableRegressionWorldInput();
                synchronizeAgentRuntime();
                bookshelfTask.SetAutomationSlotAdmission(TrustedRegressionSlots.Contains);
                commandRouter.EnableRegressionAutomation();
            }
            if (TrustedRegressionSlots.IsQualification(unattendedSlot))
            {
                httpServer.EnableQualificationConsole(unattendedSlot);
                bool launchSlotObserved = false;
                bool otherSlotObserved = false;
                isCombatTelemetrySlotAllowed = () =>
                {
                    var launch = launchFlow.CaptureAgentRuntimeLaunchSnapshot();
                    if (launch.Slot != null)
                    {
                        if (launch.Slot != unattendedSlot)
                            Volatile.Write(ref otherSlotObserved, true);
                        Volatile.Write(ref launchSlotObserved, true);
                    }
                    if (Volatile.Read(ref otherSlotObserved))
                        return false;
                    if (launch.Slot == unattendedSlot)
                        return launch.LaunchState is not (GameLaunchFlow.State.Idle
                            or GameLaunchFlow.State.Error or GameLaunchFlow.State.Resetting);
                    return launch.LaunchState == GameLaunchFlow.State.Idle
                        && !Volatile.Read(ref launchSlotObserved)
                        && agentRuntimeHost?.UnattendedSlot == unattendedSlot;
                };
                combatTelemetry = CombatTelemetryStore.Start(agentRuntimeHost.QualificationRuntimeMode,
                    unattendedSlot, r1 == null ? null : () => JObject.FromObject(r1.ProbeSnapshot()),
                    isCombatTelemetrySlotAllowed);
            }
            if (unattendedSlot == "cf7_agent_i2051110")
                Issue205Probe.Start(projectRoot, frameTask.CaptureIssue205State);
            if (!string.IsNullOrWhiteSpace(
                    unattendedSlot))
            {
                if (launchFlow.CurrentState != "Idle")
                {
                    throw new InvalidOperationException(
                        "Unattended launch requires an idle Host-observed launch flow.");
                }
                launchFlow.StartGame(
                    unattendedSlot,
                    false,
                    true);
                synchronizeAgentRuntime();
            }

            form.SetAgentRuntimeTrayActions(
                delegate
                {
                    LauncherAgentRuntimeHost current =
                        agentRuntimeHost;
                    string reasonCode = null;
                    if (current == null
                        || !current.TryShowWings(
                            out reasonCode))
                    {
                        using (IDisposable securityScope =
                            current
                                ?.EnterHumanOnlySecuritySurface())
                        {
                            MessageBox.Show(
                                form,
                                "Wings 当前不可用。请先进入一个有效的游戏存档。"
                                    + (string.IsNullOrEmpty(reasonCode)
                                        ? string.Empty
                                        : "\n状态：" + reasonCode),
                                "Wings",
                                MessageBoxButtons.OK,
                                MessageBoxIcon.Information);
                        }
                    }
                },
                delegate
                {
                    LauncherAgentRuntimeHost current =
                        agentRuntimeHost;
                    string credentialPath =
                        current
                            ?.ShowDeveloperEnrollmentDialog();
                    if (!string.IsNullOrWhiteSpace(
                            credentialPath))
                    {
                        using (IDisposable securityScope =
                            current
                                ?.EnterHumanOnlySecuritySurface())
                        {
                            MessageBox.Show(
                                form,
                                "开发者凭据已写入受保护文件：\n"
                                    + credentialPath
                                    + "\n\n请由 cf7-agent 从该文件加载；"
                                    + "凭据内容不会在界面或日志中显示。",
                                "Agent 开发者授权",
                                MessageBoxButtons.OK,
                                MessageBoxIcon.Information);
                        }
                    }
                });
            LogManager.Log(
                "[AgentRuntime] production composition started; "
                + "qualification and capabilities are host-derived");
            StartupDiagnostics.Mark(
                "agent_runtime.started",
                "controlPlane=agent_runtime");
        }
        catch (Exception ex)
        {
            combatTelemetry?.Dispose();
            try { form.SetAgentRuntimeTrayActions(null, null); }
            catch { }
            try { agentRuntimeDetachIngress(); }
            catch { }
            try
            {
                if (hostCandidate != null)
                {
                    hostCandidate.StopAdmission();
                    hostCandidate.DisposeAsync()
                        .AsTask()
                        .GetAwaiter()
                        .GetResult();
                }
            }
            catch (Exception cleanupEx)
            {
                LogManager.Log(
                    "[AgentRuntime] startup rollback failed: "
                    + cleanupEx.Message);
            }
            agentRuntimeHost = null;
            LogManager.Log(
                "[AgentRuntime] disabled after fail-closed startup: "
                + ex.GetType().Name
                + ": "
                + ex.Message);
            StartupDiagnostics.Warn(
                "agent_runtime.startup_failed",
                ex.GetType().Name);
        }
        }
        else
        {
            LogManager.Log(
                "[AgentRuntime] not started; legacy HTTP automation "
                + "is the exclusive control plane");
            StartupDiagnostics.Mark(
                "agent_runtime.disabled",
                "controlPlane=legacy_http_automation");
        }

        if (harnessPolicy != null)
        {
            var webBridge = new AgentHarnessWebBridge(
                form, webOverlay, panelHost, modifierOverlay, sceneTransition, launchFlow, harnessPolicy);
            var panelOpener = new AgentHarnessPanelOpener(
                form, commandRouter, panelHost, modifierOverlay, equipmentTuningTask, characterBuildTask,
                harnessEvents, (cmdPayload, ms) => harnessController.SendAs2CommandAsync(cmdPayload, ms),
                webBridge.WaitForInteractiveSurfaceAsync);
            harnessController = new AgentHarnessController(
                harnessPolicy, form, launchFlow, agentControlTask, socketServer, harnessEvents,
                webBridge, panelOpener, panelHost, modifierOverlay, frameTask, () => processManager.FlashProcess,
                nativeDialogueTask.CaptureKeyboardAction,
                stageHubWidget != null ? (Func<bool>)stageHubWidget.TryClickVictoryReturnForAgent : rightContext.TryClickVictoryReturnForAgent);

            harnessController.IsCurrentManualCommit = archiveTask.IsCurrentManualCommit;
            harnessController.IsActiveBookRun = archiveTask.IsActiveBookRun;
            harnessController.ObservePause = ObservePause;
            harnessController.RequestPause = () => commandRouter.Dispatch("PAUSE");
            harnessController.GrabWorldFrame = (composite, buffer) => composite
                ? worldCompositor.GrabCompositeFrameBgra(buffer)
                : worldCompositor.GrabLatestFrameBgra(buffer);
            harnessController.ObserveVisualState = worldCompositor.SnapshotVisualState;
            bookshelfTask.SetAutomationSlotAdmission(AgentHarnessPolicy.IsValidAgentSlot);
            commandRouter.EnableRegressionAutomation();
            panelHost.EnableHeadlessHarnessGeometryFallback();
            form.BeginInvoke(new Action(form.EnsureNonActivatingBackgroundVisible));
            TaskRegistry.RegisterAgentHarness(
                router,
                resp => harnessEvents.CompleteAs2Response(resp),
                ev => harnessEvents.ObserveAs2Event(ev));

            launchFlow.OnStateChanged += (st, smsg, silentAtEmit) =>
            {
                harnessEvents.RecordEvent(
                    "launch_state",
                    st + (string.IsNullOrEmpty(smsg) ? "" : ": " + smsg),
                    new JObject { ["state"] = st ?? "", ["msg"] = smsg ?? "", ["silent"] = silentAtEmit });
            };
            panelHost.PanelChanged += (pName, pInst) =>
            {
                harnessEvents.RecordEvent(
                    "panel_changed",
                    (pName ?? "") + " " + (pInst ?? ""),
                    new JObject { ["panel"] = pName ?? "", ["panelInstanceId"] = pInst ?? "" });
            };
            panelHost.PanelClosed += (pName, pInst) =>
            {
                harnessEvents.RecordEvent(
                    "panel_closed",
                    (pName ?? "") + " " + (pInst ?? ""),
                    new JObject { ["panel"] = pName ?? "", ["panelInstanceId"] = pInst ?? "" });
            };
            panelHost.PanelOpenRejected += (pName, reason) =>
            {
                harnessEvents.RecordEvent(
                    "panel_open_rejected",
                    (pName ?? "") + ": " + (reason ?? ""),
                    new JObject { ["panel"] = pName ?? "", ["reason"] = reason ?? "" });
            };

            harnessPipe = new AgentHarnessPipeServer(
                harnessPolicy.PipeName,
                harnessPolicy.SessionEpoch,
                harnessController.HandleRpcAsync);
            harnessPipe.Start();
            harnessPolicy.PublishStateFile(httpPort, socketPort);
            LogManager.Log("[AgentHarness] ready pipe=" + harnessPolicy.PipeName
                + " stateFile=" + harnessPolicy.StateFilePath
                + " autoSlot=" + (harnessPolicy.AutoStartSlot ?? ""));

            if (!string.IsNullOrEmpty(harnessPolicy.AutoStartSlot))
            {
                string autoSlot = harnessPolicy.AutoStartSlot;
                form.Shown += delegate
                {
                    _ = Task.Run(async () =>
                    {
                        try
                        {
                            await harnessController.EnterSlotInternalAsync(autoSlot, false, 45000, CancellationToken.None)
                                .ConfigureAwait(false);
                        }
                        catch (Exception ex)
                        {
                            LogManager.Log("[AgentHarness] AutoStartSlot failed: " + ex.Message);
                        }
                    });
                };
            }
        }

        // Phase A Step A3: GuardianContext 单 Form 模型（原 boot.FormClosed → guard.ForceExit 桥已删除）
        CF7Launcher.Guardian.GuardianContext ctx = new CF7Launcher.Guardian.GuardianContext(form);

        LogManager.Log("[Guardian] Bootstrap ready. Waiting for user to select slot...");
        StartupDiagnostics.Mark("bootstrap.ready");
        PerfTrace.Mark("guardian.bootstrap_ready");
        PerfTrace.FlushCounters("bootstrap_ready");

        // Descriptor is published only after the exact-process authority and control graph exist.
        workerPolicy?.PublishOwner(httpPort, socketPort);
        // 消息循环: ctx (GuardianForm MainForm, BootstrapPanel 作为其子控件，Ready 时 panel swap)
        Application.Run(ctx);
        combatTelemetry?.Dispose();
        StartupDiagnostics.Mark("application.run_returned");

        // Agent Runtime owns ingress/capture/input/UI resources that depend on
        // the live task and window graph below. Drain it before any of those
        // dependencies are disposed.
        try { form.SetAgentRuntimeTrayActions(null, null); }
        catch { }
        try
        {
            if (agentRuntimeHost != null)
                agentRuntimeHost.StopAdmission();
        }
        catch (Exception ex)
        {
            LogManager.Log(
                "[AgentRuntime] post-run StopAdmission failed: "
                + ex.Message);
        }
        try { exactXmlSocketDetachIngress(); }
        catch (Exception ex)
        {
            LogManager.Log(
                "[XmlSocket] post-run lifecycle detach failed: "
                + ex.Message);
        }
        try
        {
            exactXmlSocketPeerAuthority
                ?.ClearExpectedProcess();
        }
        catch { }
        try { agentRuntimeDetachIngress(); }
        catch (Exception ex)
        {
            LogManager.Log(
                "[AgentRuntime] post-run ingress detach failed: "
                + ex.Message);
        }
        try
        {
            if (agentRuntimeHost != null)
            {
                agentRuntimeHost.DisposeAsync()
                    .AsTask()
                    .GetAwaiter()
                    .GetResult();
            }
        }
        catch (Exception ex)
        {
            LogManager.Log(
                "[AgentRuntime] DisposeAsync failed: "
                + ex.Message);
        }
        agentRuntimeHost = null;

        // 清理：每步 try-catch 保护，防止单点异常跳过后续步骤
        GuardianLifecycle.MarkShuttingDown();
        LogManager.Log("[Guardian] Shutting down...");
        StartupDiagnostics.Mark("guardian.shutdown_start");
        PerfTrace.Mark("guardian.shutdown_start");
        PerfTrace.FlushCounters("shutdown_start");
        try { DiagnosticsBootstrap.Shutdown(); } catch { }
        try { frameTask.Stop(); } catch { }
        try { socketServer.SetFrameHandler(null); } catch { }
        try { socketServer.SetNotchHandler(null); } catch { }
        try { audioSocketPublisher.Dispose(); } catch { }
        try { if (audioQualificationStimulusHost != null) audioQualificationStimulusHost.Dispose(); } catch { }
        try { if (audioQualificationHost != null) audioQualificationHost.Dispose(); } catch { }
        try { if (frontdoorBgmLease != null) frontdoorBgmLease.Dispose(); } catch { }
        try { ProcessTreeResourceSampler.Stop(200); } catch { }
        try { CF7Launcher.Audio.AudioEngine.Shutdown(); } catch { }
        try { musicCatalog.Dispose(); } catch { }
        try { processManager.Dispose(); } catch { }
        try { gomokuTask.Dispose(); } catch { }
        try { dialoguePortraits.Dispose(); } catch { }
        try { shopTask.Dispose(); } catch { }
        try { lootTask.Dispose(); } catch { }
        try { materialShopNavigationCoordinator.Dispose(); } catch { }
        try { materialShopAccessTask.Dispose(); } catch { }
        try { npcShopTask.Dispose(); } catch { }
        try { craftingTask.Dispose(); } catch { }
        try { hairdresserTask.Dispose(); plasticSurgeryTask.Dispose(); garagePurchaseTask.Dispose(); subwaySelectTask.Dispose(); eggStageSelectTask.Dispose(); sleepTask.Dispose(); modifierOverlay.Dispose(); modifierTask.Dispose();
            bookshelfTask.Dispose(); gymTrainingTask.Dispose(); } catch { }
        try { worldCompositor.Dispose(); } catch { }
        try { stageOutcomeTask.Dispose(); } catch { }
        try { petTask.Dispose(); } catch { }
        try { mercTask.Dispose(); } catch { }
        try { lootPanelCoordinator.Dispose(); } catch { }
        try { equipmentTuningTask.Dispose(); } catch { }
        try { itemUseTask.Dispose(); } catch { }
        try { characterBuildTask.Dispose(); } catch { }
        try { mapTask.Dispose(); } catch { }
        try { mapDomainTask.Dispose(); } catch { }
        try { stageSelectTask.Dispose(); } catch { }
        try { intelligenceTask.Dispose(); } catch { }
        try { meridiansTask.Dispose(); } catch { }
        try { blackMarketTask.Dispose(); } catch { }
        void StopSaveServices()
        {
            // No panel can acknowledge a write after the archive is closed.
            try
            {
                if (!archiveTask.CloseJsonStore(10000))
                    throw new InvalidOperationException("archive_drain_timeout");
            }
            finally
            {
                try { settingsTask.Dispose(); } catch { }
            }
        }
        try { StopSaveServices(); }
        catch (Exception ex) { try { LogManager.Log("[Guardian] StopSaveServices failed: " + ex.Message); } catch { } }
        try { socketServer.Dispose(); } catch { }
        try { httpServer.Dispose(); } catch { }
        try { if (panelHost != null) panelHost.Dispose(); } catch { }
        if (playerHudRuntime != null) playerHudRuntime.Dispose();
        else playerHudController?.Dispose();
        DrainAndDisposePlayerInfoSurface(playerInfoSurface);
        try { if (inputShield != null) inputShield.Dispose(); } catch { }
        try { if (webOverlay != null) webOverlay.Dispose(); } catch { }
        try { if (backdrop != null) backdrop.Dispose(); } catch { }
        try { if (nativeHud != null) nativeHud.Dispose(); } catch { }
        try { hnOverlay.Dispose(); } catch { }
        try { tooltipResponses.Dispose(); tooltipService.Dispose(); } catch { }
        try { v8Runtime.Dispose(); } catch { }
        try { harnessPipe?.Dispose(); } catch { }
        try { harnessController?.Dispose(); } catch { }
        try { harnessEvents?.Dispose(); } catch { }
        try { if ((workerPolicy == null && harnessPolicy == null) || File.ReadAllText(portsFile) == portsJson) File.Delete(portsFile); } catch { }
        try { ProfileSession.ShutdownDiagnostics(1000); } catch { }
        LogManager.Shutdown();
        StartupDiagnostics.Mark("guardian.shutdown_complete");

        return 0;

        } // end try
        finally
        {
            try
            {
                if (audioQualificationStimulusHost != null)
                    audioQualificationStimulusHost.Dispose();
                if (audioQualificationHost != null)
                    audioQualificationHost.Dispose();
            }
            catch { }
            // 统一出口：无论正常退出还是早退（Flash/SWF 缺失、端口失败等），
            // 都确保清理本次写入的信任条目，不留残留
            if (trustAcquired && workerPolicy == null && !DevSwfBackend.Enabled)
                FlashTrustManager.RevokeTrust();

            // UserGpuPreferences 注册表条目一律在退出时清理，避免玩家卸载后残留。
            GraphicsLaunch.Stop();
            try { ProfileSession.ShutdownDiagnostics(1000); } catch { }
            try { PerfTrace.Shutdown(); } catch { }
            StartupDiagnostics.Mark("core.run_finally_complete");
        }
    }
}
