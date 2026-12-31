using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using CF7Launcher.Audio;
using CF7Launcher.Guardian;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Diagnostic
{
    /// <summary>
    /// 低频后台资源与音频计数采样器（默认 5 s 非重叠周期）：
    /// 1) process_resources：系统内存、CLR GC/ThreadPool 与 Core 进程树（含 player/webview2/child）资源画像，
    ///    以 (pid, creationFileTimeUtc) 为键消除 PID 复用伪增量（M11），所有进程句柄均在 finally 中及时释放。
    /// 2) audio_counters：严格只读无锁快照 AudioEngine.SnapshotV2（B01），绝不调用
    ///    CaptureQualificationSnapshot() 或 ReadBgmPlayback()，避免阻塞 owner 线程或触发 BGM 自然结束副作用。
    /// 3) 生命周期隔离（A-008）：跟踪退场工作线程直到 finally 退出，拒绝重叠 Start()，并在进程枚举后与
    ///    音频快照读取前复检取消信号与会话世代，绝不向后续新会话写入过时采样。
    /// </summary>
    internal static class ProcessTreeResourceSampler
    {
        private const uint TH32CS_SNAPPROCESS = 0x00000002;
        private const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
        private const uint GR_GDIOBJECTS = 0;
        private const uint GR_USEROBJECTS = 1;
        private const ushort IMAGE_FILE_MACHINE_UNKNOWN = 0;
        private const ushort IMAGE_FILE_MACHINE_AMD64 = 0x8664;
        private const ushort IMAGE_FILE_MACHINE_ARM64 = 0xAA64;
        private const double BytesPerMiB = 1024.0 * 1024.0;
        private const int MaxLineageDepth = 64;
        private static readonly IntPtr INVALID_HANDLE_VALUE = new IntPtr(-1);

        [StructLayout(LayoutKind.Sequential)]
        private struct MEMORYSTATUSEX
        {
            public uint dwLength;
            public uint dwMemoryLoad;
            public ulong ullTotalPhys;
            public ulong ullAvailPhys;
            public ulong ullTotalPageFile;
            public ulong ullAvailPageFile;
            public ulong ullTotalVirtual;
            public ulong ullAvailVirtual;
            public ulong ullAvailExtendedVirtual;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct PROCESSENTRY32W
        {
            public uint dwSize;
            public uint cntUsage;
            public uint th32ProcessID;
            public IntPtr th32DefaultHeapID;
            public uint th32ModuleID;
            public uint cntThreads;
            public uint th32ParentProcessID;
            public int pcPriClassBase;
            public uint dwFlags;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)]
            public string szExeFile;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct PROCESS_MEMORY_COUNTERS_EX
        {
            public uint cb;
            public uint PageFaultCount;
            public UIntPtr PeakWorkingSetSize;
            public UIntPtr WorkingSetSize;
            public UIntPtr QuotaPeakPagedPoolUsage;
            public UIntPtr QuotaPagedPoolUsage;
            public UIntPtr QuotaPeakNonPagedPoolUsage;
            public UIntPtr QuotaNonPagedPoolUsage;
            public UIntPtr PagefileUsage;
            public UIntPtr PeakPagefileUsage;
            public UIntPtr PrivateUsage;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct FILETIME
        {
            public uint dwLowDateTime;
            public uint dwHighDateTime;
            public long ToInt64() => ((long)dwHighDateTime << 32) | dwLowDateTime;
        }

        [DllImport("kernel32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool GlobalMemoryStatusEx(ref MEMORYSTATUSEX lpBuffer);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr CreateToolhelp32Snapshot(uint dwFlags, uint th32ProcessID);

        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool Process32FirstW(IntPtr hSnapshot, ref PROCESSENTRY32W lppe);

        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool Process32NextW(IntPtr hSnapshot, ref PROCESSENTRY32W lppe);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr OpenProcess(uint dwDesiredAccess, [MarshalAs(UnmanagedType.Bool)] bool bInheritHandle, uint dwProcessId);

        [DllImport("kernel32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool ProcessIdToSessionId(uint processId, out uint sessionId);

        [DllImport("kernel32.dll")]
        private static extern IntPtr GetCurrentProcess();

        [DllImport("kernel32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool CloseHandle(IntPtr hObject);

        [DllImport("kernel32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool GetProcessTimes(
            IntPtr hProcess,
            out FILETIME lpCreationTime,
            out FILETIME lpExitTime,
            out FILETIME lpKernelTime,
            out FILETIME lpUserTime);

        [DllImport("kernel32.dll", EntryPoint = "K32GetProcessMemoryInfo", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool K32GetProcessMemoryInfo(
            IntPtr hProcess,
            out PROCESS_MEMORY_COUNTERS_EX ppsmemCounters,
            uint cb);

        [DllImport("kernel32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool GetProcessHandleCount(IntPtr hProcess, out uint pdwHandleCount);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern uint GetGuiResources(IntPtr hProcess, uint uiFlags);

        [DllImport("kernel32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool IsWow64Process2(IntPtr hProcess, out ushort pProcessMachine, out ushort pNativeMachine);

        [DllImport("kernel32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool IsWow64Process(IntPtr hProcess, [MarshalAs(UnmanagedType.Bool)] out bool wow64Process);

        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool QueryFullProcessImageNameW(
            IntPtr hProcess,
            uint dwFlags,
            [Out] char[] lpExeName,
            ref uint lpdwSize);

        internal readonly record struct ProcessKey(int Pid, long CreationFileTimeUtc);

        internal readonly record struct ProcessPrevSample(long CpuTicks, ulong? PageFaultsTotal, long SampleQpcTicks);

        internal readonly record struct WebView2LineageResult(string Owner, string Status);

        private struct WebView2OwnerBucket
        {
            public int Count;
            public long PrivateBytes;
            public bool HasPrivate;
            public int IncompletePrivateCount;
            public long WsBytes;
            public bool HasWs;
            public int IncompleteWsCount;

            public void Add(long? privateBytes, long? wsBytes)
            {
                Count++;
                if (privateBytes.HasValue)
                {
                    PrivateBytes += privateBytes.Value;
                    HasPrivate = true;
                }
                else
                {
                    IncompletePrivateCount++;
                }

                if (wsBytes.HasValue)
                {
                    WsBytes += wsBytes.Value;
                    HasWs = true;
                }
                else
                {
                    IncompleteWsCount++;
                }
            }

            public JToken ToPrivateBytesToken() =>
                Count == 0 ? new JValue(0L) : (HasPrivate ? new JValue(PrivateBytes) : JValue.CreateNull());

            public JToken ToWsBytesToken() =>
                Count == 0 ? new JValue(0L) : (HasWs ? new JValue(WsBytes) : JValue.CreateNull());

            public JToken ToPrivMiBToken() =>
                Count == 0 ? new JValue(0.0) : (HasPrivate ? new JValue(BytesToMiB(PrivateBytes)) : JValue.CreateNull());

            public JToken ToWsMiBToken() =>
                Count == 0 ? new JValue(0.0) : (HasWs ? new JValue(BytesToMiB(WsBytes)) : JValue.CreateNull());
        }

        internal readonly record struct RawProcessObservation(
            int Pid,
            int Ppid,
            string Role,
            string ImageLeaf,
            long CreationFileTimeUtc,
            bool? Is64Bit,
            long? WsBytes,
            long? PrivateBytes,
            uint? HandleCount,
            uint? GdiHandles,
            uint? UserHandles,
            ulong? PageFaultsTotal,
            long? CpuTicks,
            bool IdentityMismatch = false);

        internal readonly record struct AudioPrevState(
            bool HasValue,
            ulong AudioReadyGeneration,
            ulong DeviceGeneration,
            ulong PlayedCount);

        internal sealed class SamplerState
        {
            internal readonly Dictionary<ProcessKey, ProcessPrevSample> PrevProcesses = new Dictionary<ProcessKey, ProcessPrevSample>();
            internal AudioPrevState PrevAudio;
        }

        private sealed class SamplerRun
        {
            internal readonly long BoundSessionGeneration;
            internal readonly ManualResetEventSlim StopEvent = new ManualResetEventSlim(false);
            internal readonly ManualResetEventSlim ExitedEvent = new ManualResetEventSlim(false);
            internal volatile bool StopRequested;
            internal Thread WorkerThread;

            internal SamplerRun(long boundSessionGeneration)
            {
                BoundSessionGeneration = boundSessionGeneration;
            }
        }

        private static readonly object _lifecycleLock = new object();
        private static SamplerRun _activeRun;
        private static int _wow64Process2Unsupported;

        internal static Action BeforeProcessEnumerationForTests;

        internal static bool IsRunning
        {
            get
            {
                SamplerRun run = Volatile.Read(ref _activeRun);
                return run != null && !run.StopRequested && !run.ExitedEvent.IsSet;
            }
        }

        internal static bool HasLiveWorkerForTests
        {
            get
            {
                SamplerRun run = Volatile.Read(ref _activeRun);
                return run != null && !run.ExitedEvent.IsSet;
            }
        }

        internal static void Start(int intervalMs = 5000)
        {
            TryStart(intervalMs);
        }

        /// <summary>
        /// A-008: 若上一个工作线程尚未完成退场，拒绝启动重叠工作线程。
        /// </summary>
        internal static bool TryStart(int intervalMs = 5000, int? initialDelayMsOverride = null)
        {
            int clampedInterval = intervalMs < 100 ? 100 : intervalMs;
            int initialDelay = initialDelayMsOverride.HasValue
                ? Math.Max(0, initialDelayMsOverride.Value)
                : Math.Min(500, clampedInterval);

            lock (_lifecycleLock)
            {
                if (_activeRun != null)
                {
                    if (!_activeRun.ExitedEvent.IsSet)
                    {
                        // 正在运行（幂等返回 true）或正在退场（拒绝重叠返回 false）
                        return !_activeRun.StopRequested;
                    }
                    _activeRun = null;
                }

                long boundGen = LogManager.CurrentPerfSessionGeneration;
                var run = new SamplerRun(boundGen);
                var thread = new Thread(() => RunLoop(run, clampedInterval, initialDelay))
                {
                    Name = "CF7ResourceSampler",
                    IsBackground = true,
                    Priority = ThreadPriority.BelowNormal
                };
                run.WorkerThread = thread;
                Volatile.Write(ref _activeRun, run);
                try
                {
                    thread.Start();
                }
                catch
                {
                    run.ExitedEvent.Set();
                    Volatile.Write(ref _activeRun, null);
                    throw;
                }
                return true;
            }
        }

        internal static void Stop(int maxWaitMs = 200)
        {
            SamplerRun run;
            lock (_lifecycleLock)
            {
                run = _activeRun;
                if (run == null) return;
                run.StopRequested = true;
            }

            try { run.StopEvent.Set(); } catch { }

            if (run.WorkerThread != Thread.CurrentThread)
            {
                int wait = maxWaitMs < 0 ? 0 : maxWaitMs;
                try { run.ExitedEvent.Wait(wait); } catch { }
            }
        }

        private static void RunLoop(SamplerRun run, int intervalMs, int initialDelayMs)
        {
            var state = new SamplerState();
            try
            {
                if (initialDelayMs > 0 && run.StopEvent.Wait(initialDelayMs))
                    return;

                while (!run.StopRequested && !run.StopEvent.IsSet)
                {
                    try
                    {
                        EmitSampleOnce(state, run.StopEvent, run.BoundSessionGeneration);
                    }
                    catch
                    {
                        // 采样异常严禁影响游戏主进程或终止采样循环
                    }

                    if (run.StopRequested || run.StopEvent.Wait(intervalMs))
                        break;
                }
            }
            catch { }
            finally
            {
                // A-008: 先标记 ExitedEvent 再在锁内释放 _activeRun 所有权，防止新旧采样线程重叠
                run.ExitedEvent.Set();
                lock (_lifecycleLock)
                {
                    if (ReferenceEquals(_activeRun, run))
                        Volatile.Write(ref _activeRun, null);
                }
            }
        }

        internal static void EmitSampleOnce(SamplerState state)
        {
            EmitSampleOnce(state, null, LogManager.CurrentPerfSessionGeneration);
        }

        internal static void EmitSampleOnce(SamplerState state, ManualResetEventSlim stopSignal, long boundSessionGeneration)
        {
            if (stopSignal != null && stopSignal.IsSet) return;

            long targetGen = boundSessionGeneration > 0
                ? boundSessionGeneration
                : LogManager.CurrentPerfSessionGeneration;
            if (boundSessionGeneration > 0 && LogManager.CurrentPerfSessionGeneration != boundSessionGeneration)
                return;

            Action hook = BeforeProcessEnumerationForTests;
            if (hook != null) hook();

            if (stopSignal != null && stopSignal.IsSet) return;

            long qpc = Stopwatch.GetTimestamp();
            int tid = Thread.CurrentThread.ManagedThreadId;

            JObject procPayload = CollectLiveProcessResourcesPayload(state, qpc);

            // A-008: 进程树枚举后复检取消信号与会话世代，防止将旧样本写入新会话
            if (stopSignal != null && stopSignal.IsSet) return;
            if (targetGen > 0 && LogManager.CurrentPerfSessionGeneration != targetGen) return;

            if (procPayload != null)
            {
                if (targetGen > 0)
                    LogManager.EnqueuePerfEventForGeneration(targetGen, "process_resources", tier: 1, qpc, tid, () => procPayload, highPriority: false);
                else
                    LogManager.EnqueuePerfEvent("process_resources", tier: 1, qpc, tid, () => procPayload, highPriority: false);
            }

            // A-008: 读取音频快照前再次复检取消信号与会话世代
            if (stopSignal != null && stopSignal.IsSet) return;
            if (targetGen > 0 && LogManager.CurrentPerfSessionGeneration != targetGen) return;

            // B01: 严格只读无锁发布的 AudioEngine.SnapshotV2，绝不调用 CaptureQualificationSnapshot/ReadBgmPlayback
            AudioCoordinatorSnapshotV2 audioSnapshot = AudioEngine.SnapshotV2;
            if (audioSnapshot != null && (stopSignal == null || !stopSignal.IsSet))
            {
                if (targetGen > 0 && LogManager.CurrentPerfSessionGeneration != targetGen) return;
                JObject audioPayload = BuildAudioCountersPayload(audioSnapshot, ref state.PrevAudio);
                if (targetGen > 0)
                    LogManager.EnqueuePerfEventForGeneration(targetGen, "audio_counters", tier: 1, qpc, tid, () => audioPayload, highPriority: false);
                else
                    LogManager.EnqueuePerfEvent("audio_counters", tier: 1, qpc, tid, () => audioPayload, highPriority: false);
            }
        }

        internal static JObject CollectLiveProcessResourcesPayload(SamplerState state, long sampleQpcTicks)
        {
            List<RawProcessObservation> observations = CaptureProcessTreeObservations(Environment.ProcessId, out var coverage);
            JObject systemObj = CaptureSystemMemory();
            JObject clrObj = CaptureClrMetrics();
            JObject payload = BuildProcessResourcesPayload(
                observations,
                state.PrevProcesses,
                sampleQpcTicks,
                Stopwatch.Frequency,
                Environment.ProcessorCount,
                systemObj,
                clrObj);
            payload["treeCoverage"] = coverage.ToJson();
            return payload;
        }

        internal static JObject BuildProcessResourcesPayload(
            IReadOnlyList<RawProcessObservation> observations,
            Dictionary<ProcessKey, ProcessPrevSample> prevSamples,
            long sampleQpcTicks,
            long qpcFreq,
            int processorCount,
            JObject systemObj,
            JObject clrObj)
        {
            int cpuDivisor = Math.Max(1, processorCount);
            double freq = qpcFreq > 0 ? (double)qpcFreq : Stopwatch.Frequency;

            var aliveKeys = new HashSet<ProcessKey>();
            var processesArray = new JArray();
            WebView2LineageResult?[] lineages = ResolveWebView2Lineage(observations);

            long totalWs = 0;
            long totalPrivate = 0;
            ulong totalHandles = 0;
            ulong totalGdi = 0;
            ulong totalUser = 0;
            ulong totalPageFaultsDelta = 0;
            double totalCpuPct = 0.0;
            bool hasWs = false, hasPrivate = false, hasHandles = false, hasGdi = false, hasUser = false, hasPfDelta = false, hasCpu = false;

            WebView2OwnerBucket wv2Total = default;
            WebView2OwnerBucket wv2Core = default;
            WebView2OwnerBucket wv2Player = default;
            WebView2OwnerBucket wv2Unknown = default;

            for (int i = 0; i < observations.Count; i++)
            {
                RawProcessObservation obs = observations[i];
                double? cpuPct = null;
                ulong? pageFaultsDelta = null;

                if (obs.CreationFileTimeUtc != 0)
                {
                    var key = new ProcessKey(obs.Pid, obs.CreationFileTimeUtc);
                    aliveKeys.Add(key);

                    if (prevSamples.TryGetValue(key, out ProcessPrevSample prev) && sampleQpcTicks > prev.SampleQpcTicks)
                    {
                        double dtSeconds = (sampleQpcTicks - prev.SampleQpcTicks) / freq;
                        if (dtSeconds > 0.0 && obs.CpuTicks.HasValue && obs.CpuTicks.Value >= prev.CpuTicks)
                        {
                            double deltaCpuSec = (obs.CpuTicks.Value - prev.CpuTicks) / 10_000_000.0;
                            double pct = (deltaCpuSec / (dtSeconds * cpuDivisor)) * 100.0;
                            cpuPct = Math.Round(pct >= 0.0 ? pct : 0.0, 2);
                        }
                        if (obs.PageFaultsTotal.HasValue && prev.PageFaultsTotal.HasValue
                            && obs.PageFaultsTotal.Value >= prev.PageFaultsTotal.Value)
                        {
                            pageFaultsDelta = obs.PageFaultsTotal.Value - prev.PageFaultsTotal.Value;
                        }
                    }

                    prevSamples[key] = new ProcessPrevSample(
                        obs.CpuTicks ?? 0L,
                        obs.PageFaultsTotal,
                        sampleQpcTicks);
                }

                string role = obs.Role ?? "child";
                var procObj = new JObject
                {
                    ["role"] = role,
                    ["image"] = obs.ImageLeaf ?? "",
                    ["pid"] = obs.Pid,
                    ["ppid"] = obs.Ppid,
                    ["is64Bit"] = obs.Is64Bit.HasValue ? new JValue(obs.Is64Bit.Value) : JValue.CreateNull(),
                    ["wsBytes"] = obs.WsBytes.HasValue ? new JValue(obs.WsBytes.Value) : JValue.CreateNull(),
                    ["privateBytes"] = obs.PrivateBytes.HasValue ? new JValue(obs.PrivateBytes.Value) : JValue.CreateNull(),
                    ["handleCount"] = obs.HandleCount.HasValue ? new JValue(obs.HandleCount.Value) : JValue.CreateNull(),
                    ["gdiHandles"] = obs.GdiHandles.HasValue ? new JValue(obs.GdiHandles.Value) : JValue.CreateNull(),
                    ["userHandles"] = obs.UserHandles.HasValue ? new JValue(obs.UserHandles.Value) : JValue.CreateNull(),
                    ["pageFaultsTotal"] = obs.PageFaultsTotal.HasValue ? new JValue(obs.PageFaultsTotal.Value) : JValue.CreateNull(),
                    ["pageFaultsDelta"] = pageFaultsDelta.HasValue ? new JValue(pageFaultsDelta.Value) : JValue.CreateNull(),
                    ["cpuPct"] = cpuPct.HasValue ? new JValue(cpuPct.Value) : JValue.CreateNull()
                };

                if (lineages[i].HasValue)
                {
                    WebView2LineageResult lineage = lineages[i].Value;
                    procObj["webview2Owner"] = lineage.Owner;
                    procObj["lineageStatus"] = lineage.Status;

                    wv2Total.Add(obs.PrivateBytes, obs.WsBytes);
                    if (string.Equals(lineage.Owner, "core", StringComparison.Ordinal))
                        wv2Core.Add(obs.PrivateBytes, obs.WsBytes);
                    else if (string.Equals(lineage.Owner, "player", StringComparison.Ordinal))
                        wv2Player.Add(obs.PrivateBytes, obs.WsBytes);
                    else
                        wv2Unknown.Add(obs.PrivateBytes, obs.WsBytes);
                }

                processesArray.Add(procObj);

                if (obs.WsBytes.HasValue) { totalWs += obs.WsBytes.Value; hasWs = true; }
                if (obs.PrivateBytes.HasValue) { totalPrivate += obs.PrivateBytes.Value; hasPrivate = true; }
                if (obs.HandleCount.HasValue) { totalHandles += obs.HandleCount.Value; hasHandles = true; }
                if (obs.GdiHandles.HasValue) { totalGdi += obs.GdiHandles.Value; hasGdi = true; }
                if (obs.UserHandles.HasValue) { totalUser += obs.UserHandles.Value; hasUser = true; }
                if (pageFaultsDelta.HasValue) { totalPageFaultsDelta += pageFaultsDelta.Value; hasPfDelta = true; }
                if (cpuPct.HasValue) { totalCpuPct += cpuPct.Value; hasCpu = true; }
            }

            if (prevSamples.Count > aliveKeys.Count)
            {
                var staleKeys = new List<ProcessKey>();
                foreach (ProcessKey k in prevSamples.Keys)
                {
                    if (!aliveKeys.Contains(k))
                        staleKeys.Add(k);
                }
                for (int i = 0; i < staleKeys.Count; i++)
                    prevSamples.Remove(staleKeys[i]);
            }

            var totalsObj = new JObject
            {
                ["count"] = observations.Count,
                ["wsBytes"] = hasWs ? new JValue(totalWs) : JValue.CreateNull(),
                ["privateBytes"] = hasPrivate ? new JValue(totalPrivate) : JValue.CreateNull(),
                ["totalWsMiB"] = hasWs ? new JValue(BytesToMiB(totalWs)) : JValue.CreateNull(),
                ["totalPrivMiB"] = hasPrivate ? new JValue(BytesToMiB(totalPrivate)) : JValue.CreateNull(),
                ["handleCount"] = hasHandles ? new JValue(totalHandles) : JValue.CreateNull(),
                ["gdiHandles"] = hasGdi ? new JValue(totalGdi) : JValue.CreateNull(),
                ["userHandles"] = hasUser ? new JValue(totalUser) : JValue.CreateNull(),
                ["pageFaultsDelta"] = hasPfDelta ? new JValue(totalPageFaultsDelta) : JValue.CreateNull(),
                ["cpuPct"] = hasCpu ? new JValue(Math.Round(totalCpuPct, 2)) : JValue.CreateNull(),
                ["webview2Count"] = wv2Total.Count,
                ["webview2CoreCount"] = wv2Core.Count,
                ["webview2PlayerCount"] = wv2Player.Count,
                ["webview2UnknownCount"] = wv2Unknown.Count,
                ["webview2PrivateBytes"] = wv2Total.ToPrivateBytesToken(),
                ["webview2CorePrivateBytes"] = wv2Core.ToPrivateBytesToken(),
                ["webview2PlayerPrivateBytes"] = wv2Player.ToPrivateBytesToken(),
                ["webview2UnknownPrivateBytes"] = wv2Unknown.ToPrivateBytesToken(),
                ["webview2WsBytes"] = wv2Total.ToWsBytesToken(),
                ["webview2CoreWsBytes"] = wv2Core.ToWsBytesToken(),
                ["webview2PlayerWsBytes"] = wv2Player.ToWsBytesToken(),
                ["webview2UnknownWsBytes"] = wv2Unknown.ToWsBytesToken(),
                ["webview2PrivMiB"] = wv2Total.ToPrivMiBToken(),
                ["webview2CorePrivMiB"] = wv2Core.ToPrivMiBToken(),
                ["webview2PlayerPrivMiB"] = wv2Player.ToPrivMiBToken(),
                ["webview2UnknownPrivMiB"] = wv2Unknown.ToPrivMiBToken(),
                ["webview2WsMiB"] = wv2Total.ToWsMiBToken(),
                ["webview2CoreWsMiB"] = wv2Core.ToWsMiBToken(),
                ["webview2PlayerWsMiB"] = wv2Player.ToWsMiBToken(),
                ["webview2UnknownWsMiB"] = wv2Unknown.ToWsMiBToken(),
                ["webview2IncompletePrivateCount"] = wv2Total.IncompletePrivateCount,
                ["webview2IncompleteWsCount"] = wv2Total.IncompleteWsCount
            };

            return new JObject
            {
                ["system"] = systemObj ?? new JObject(),
                ["clr"] = clrObj ?? new JObject(),
                ["processes"] = processesArray,
                ["totals"] = totalsObj
            };
        }

        private static double BytesToMiB(long bytes)
        {
            return Math.Round(bytes / BytesPerMiB, 2, MidpointRounding.AwayFromZero);
        }

        internal static bool IsPlayerImage(string imageLeaf)
        {
            if (string.IsNullOrEmpty(imageLeaf)) return false;
            return string.Equals(imageLeaf, "CF7.Swf2Es.Dev.exe", StringComparison.OrdinalIgnoreCase)
                || imageLeaf.IndexOf("flash player", StringComparison.OrdinalIgnoreCase) >= 0
                || imageLeaf.IndexOf("flashplayer", StringComparison.OrdinalIgnoreCase) >= 0;
        }

        /// <summary>
        /// 基于单次 Toolhelp32 进程树快照解析每个 WebView2 进程的归属（W3-1）：
        /// 1) 保留既有 role="webview2"，仅补充 webview2Owner / lineageStatus；
        /// 2) 沿父进程链回溯并带环检测与深度上限（MaxLineageDepth）；
        /// 3) 优先检查播放器祖先（CF7.Swf2Es.Dev.exe / Flash Player）再检查 Core（因为 Core 是 Projector 的祖父）；
        /// 4) 校验 PID+创建时间单调性（child.CreationFileTimeUtc >= parent.CreationFileTimeUtc），违背则判 pid_reused -> unknown；
        /// 5) 缺失父进程、环、重复 PID 或多 Core 根一律保守归入 unknown，绝不静默归给 Core。
        /// </summary>
        internal static WebView2LineageResult?[] ResolveWebView2Lineage(IReadOnlyList<RawProcessObservation> observations)
        {
            var results = new WebView2LineageResult?[observations.Count];
            if (observations.Count == 0) return results;

            var byPid = new Dictionary<int, RawProcessObservation>(observations.Count);
            var duplicatePids = new HashSet<int>();
            int coreCount = 0;

            for (int i = 0; i < observations.Count; i++)
            {
                RawProcessObservation obs = observations[i];
                if (byPid.ContainsKey(obs.Pid))
                    duplicatePids.Add(obs.Pid);
                else
                    byPid[obs.Pid] = obs;

                if (string.Equals(obs.Role, "core", StringComparison.OrdinalIgnoreCase))
                    coreCount++;
            }

            for (int i = 0; i < observations.Count; i++)
            {
                RawProcessObservation obs = observations[i];
                if (!string.Equals(obs.Role, "webview2", StringComparison.OrdinalIgnoreCase))
                    continue;

                if (obs.IdentityMismatch)
                {
                    results[i] = new WebView2LineageResult("unknown", "pid_reused");
                    continue;
                }

                if (duplicatePids.Contains(obs.Pid) || coreCount > 1 || IsPlayerImage(obs.ImageLeaf))
                {
                    results[i] = new WebView2LineageResult("unknown", "ambiguous");
                    continue;
                }

                var visited = new HashSet<int> { obs.Pid };
                bool sawPlayerAncestor = false;
                bool missingCreationTime = obs.CreationFileTimeUtc <= 0;
                long minDescendantCreationFt = obs.CreationFileTimeUtc > 0 ? obs.CreationFileTimeUtc : 0L;
                int depth = 0;
                RawProcessObservation cur = obs;

                while (true)
                {
                    int parentPid = cur.Ppid;
                    if (parentPid <= 0)
                    {
                        results[i] = new WebView2LineageResult("unknown", "missing_parent");
                        break;
                    }

                    if (!visited.Add(parentPid))
                    {
                        results[i] = new WebView2LineageResult("unknown", "cycle_guard");
                        break;
                    }

                    depth++;
                    if (depth > MaxLineageDepth)
                    {
                        results[i] = new WebView2LineageResult("unknown", "cycle_guard");
                        break;
                    }

                    if (duplicatePids.Contains(parentPid))
                    {
                        results[i] = new WebView2LineageResult("unknown", "ambiguous");
                        break;
                    }

                    if (!byPid.TryGetValue(parentPid, out RawProcessObservation parent))
                    {
                        results[i] = new WebView2LineageResult("unknown", "missing_parent");
                        break;
                    }

                    if (parent.IdentityMismatch)
                    {
                        results[i] = new WebView2LineageResult("unknown", "pid_reused");
                        break;
                    }

                    if (parent.CreationFileTimeUtc > 0)
                    {
                        if (minDescendantCreationFt > 0 && minDescendantCreationFt < parent.CreationFileTimeUtc)
                        {
                            results[i] = new WebView2LineageResult("unknown", "pid_reused");
                            break;
                        }
                        if (minDescendantCreationFt == 0 || parent.CreationFileTimeUtc < minDescendantCreationFt)
                        {
                            minDescendantCreationFt = parent.CreationFileTimeUtc;
                        }
                    }
                    else
                    {
                        missingCreationTime = true;
                    }

                    bool parentIsCore = string.Equals(parent.Role, "core", StringComparison.OrdinalIgnoreCase);
                    bool parentIsPlayer = string.Equals(parent.Role, "player", StringComparison.OrdinalIgnoreCase)
                        || IsPlayerImage(parent.ImageLeaf);

                    if (parentIsCore)
                    {
                        if (parentIsPlayer || missingCreationTime)
                        {
                            results[i] = new WebView2LineageResult("unknown", "ambiguous");
                        }
                        else
                        {
                            results[i] = new WebView2LineageResult(sawPlayerAncestor ? "player" : "core", "resolved");
                        }
                        break;
                    }

                    if (parentIsPlayer)
                    {
                        sawPlayerAncestor = true;
                    }

                    cur = parent;
                }
            }

            return results;
        }

        /// <summary>
        /// 构建 audio_counters 事件负载（B01 + M11）。
        /// 仅消费只读快照 AudioCoordinatorSnapshotV2；当 audioReadyGeneration 或 deviceGeneration 变更时重置 sfxPlayedDelta。
        /// </summary>
        internal static JObject BuildAudioCountersPayload(AudioCoordinatorSnapshotV2 snap, ref AudioPrevState prev)
        {
            ulong? sfxPlayedDelta = null;
            if (prev.HasValue
                && prev.AudioReadyGeneration == snap.AudioReadyGeneration
                && prev.DeviceGeneration == snap.DeviceGeneration
                && snap.PlayedCount >= prev.PlayedCount)
            {
                sfxPlayedDelta = snap.PlayedCount - prev.PlayedCount;
            }
            prev = new AudioPrevState(true, snap.AudioReadyGeneration, snap.DeviceGeneration, snap.PlayedCount);

            AudioNativeMeterObservationV2 bgm = snap.BgmMeter;
            AudioNativeMeterObservationV2 sfx = snap.SfxMeter;
            bool bgmMeterPopulated = bgm != null && (bgm.FrameCount > 0 || bgm.ClipCount > 0 || bgm.UnderrunCount > 0);
            bool sfxMeterPopulated = sfx != null && (sfx.FrameCount > 0 || sfx.ClipCount > 0 || sfx.UnderrunCount > 0);

            return new JObject
            {
                ["ready"] = snap.IsReady,
                ["audioReadyGeneration"] = snap.AudioReadyGeneration,
                ["deviceGeneration"] = snap.DeviceGeneration,
                ["loadedSfx"] = snap.Loaded,
                ["failedSfx"] = snap.Failed,
                ["overrides"] = snap.Overrides,
                ["bgmPlaying"] = snap.BgmPlaying,
                ["sfxPlayed"] = snap.PlayedCount,
                ["sfxPlayedDelta"] = sfxPlayedDelta.HasValue ? new JValue(sfxPlayedDelta.Value) : JValue.CreateNull(),
                ["sfxThrottled"] = snap.ThrottledCount,
                ["sfxStartFailure"] = snap.StartFailureCount,
                ["sfxRecoveryDrops"] = snap.RecoveryDrops,
                ["sfxPreReadyDrops"] = snap.PreReadyDrops,
                ["sfxStaleGenDrops"] = snap.StaleGenerationDrops,
                ["sfxUnknownId"] = snap.UnknownIdCount,
                ["bgmClipCount"] = bgmMeterPopulated ? new JValue(bgm.ClipCount) : JValue.CreateNull(),
                ["sfxClipCount"] = sfxMeterPopulated ? new JValue(sfx.ClipCount) : JValue.CreateNull(),
                ["bgmDeviceInterruptCount"] = bgmMeterPopulated ? new JValue(bgm.UnderrunCount) : JValue.CreateNull(),
                ["sfxDeviceInterruptCount"] = sfxMeterPopulated ? new JValue(sfx.UnderrunCount) : JValue.CreateNull(),
                ["bgmFrameCount"] = bgmMeterPopulated ? new JValue(bgm.FrameCount) : JValue.CreateNull(),
                ["sfxFrameCount"] = sfxMeterPopulated ? new JValue(sfx.FrameCount) : JValue.CreateNull(),
                ["meterSemantics"] = "passive_snapshot_only"
            };
        }

        internal static string ClassifyRole(int pid, int corePid, string imageLeaf)
        {
            if (pid == corePid) return "core";
            if (!string.IsNullOrEmpty(imageLeaf))
            {
                if (string.Equals(imageLeaf, "msedgewebview2.exe", StringComparison.OrdinalIgnoreCase))
                    return "webview2";
                if (IsPlayerImage(imageLeaf))
                    return "player";
            }
            return "child";
        }

        private static JObject CaptureSystemMemory()
        {
            var status = new MEMORYSTATUSEX { dwLength = (uint)Marshal.SizeOf<MEMORYSTATUSEX>() };
            if (!GlobalMemoryStatusEx(ref status))
            {
                return new JObject
                {
                    ["availPhysBytes"] = JValue.CreateNull(),
                    ["totalPhysBytes"] = JValue.CreateNull(),
                    ["commitTotalBytes"] = JValue.CreateNull(),
                    ["commitLimitBytes"] = JValue.CreateNull()
                };
            }

            ulong commitTotal = status.ullTotalPageFile >= status.ullAvailPageFile
                ? status.ullTotalPageFile - status.ullAvailPageFile
                : 0uL;

            return new JObject
            {
                ["availPhysBytes"] = (long)status.ullAvailPhys,
                ["totalPhysBytes"] = (long)status.ullTotalPhys,
                ["commitTotalBytes"] = (long)commitTotal,
                ["commitLimitBytes"] = (long)status.ullTotalPageFile
            };
        }

        private static JObject CaptureClrMetrics()
        {
            return new JObject
            {
                ["gcGen0"] = GC.CollectionCount(0),
                ["gcGen1"] = GC.CollectionCount(1),
                ["gcGen2"] = GC.CollectionCount(2),
                ["gcHeapBytes"] = GC.GetTotalMemory(forceFullCollection: false),
                ["gcPauseMs"] = Math.Round(GC.GetTotalPauseDuration().TotalMilliseconds, 3),
                ["threadPoolThreads"] = ThreadPool.ThreadCount,
                ["threadPoolPending"] = ThreadPool.PendingWorkItemCount
            };
        }

        internal readonly record struct SnapshotEntry(int Pid, int Ppid, string ImageLeaf);

        // 只统计被切断的分支根数，不记录未证实归属的进程名、PID 或资源数据。
        internal sealed class TreeCoverage
        {
            internal bool SnapshotComplete;
            internal int SystemRoots, SessionMismatch, IdentityMismatch, TimeMismatch, Unverified;

            internal JObject ToJson() => new JObject
            {
                ["snapshotComplete"] = SnapshotComplete,
                ["prunedSystem"] = SystemRoots,
                ["prunedSessionMismatch"] = SessionMismatch,
                ["prunedIdentityMismatch"] = IdentityMismatch,
                ["prunedTimeMismatch"] = TimeMismatch,
                ["prunedUnverified"] = Unverified
            };
        }

        private static readonly HashSet<string> SystemRoots = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "System", "Registry", "smss.exe", "csrss.exe", "wininit.exe", "winlogon.exe",
            "services.exe", "lsass.exe", "lsm.exe", "svchost.exe"
        };

        private static uint? QuerySession(int pid) =>
            ProcessIdToSessionId(unchecked((uint)pid), out uint id) ? id : null;

        private static List<RawProcessObservation> CaptureProcessTreeObservations(int corePid, out TreeCoverage coverage)
        {
            var entries = new List<SnapshotEntry>();
            // 快照之后新建的同名进程也可能复用 PID。宁可本轮少计，下一轮再确认。
            long snapshotStart = DateTime.UtcNow.ToFileTimeUtc();
            IntPtr snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            bool complete = false;
            if (snap != INVALID_HANDLE_VALUE && snap != IntPtr.Zero)
            {
                try
                {
                    var entry = new PROCESSENTRY32W { dwSize = (uint)Marshal.SizeOf<PROCESSENTRY32W>() };
                    if (Process32FirstW(snap, ref entry))
                    {
                        do
                        {
                            entries.Add(new SnapshotEntry(unchecked((int)entry.th32ProcessID),
                                unchecked((int)entry.th32ParentProcessID), entry.szExeFile ?? ""));
                        } while (Process32NextW(snap, ref entry));
                        const int ErrorNoMoreFiles = 18;
                        complete = Marshal.GetLastPInvokeError() == ErrorNoMoreFiles;
                    }
                }
                finally { CloseHandle(snap); }
            }

            return TraverseVerifiedTree(corePid, entries, snapshotStart, complete, QuerySession,
                (entry, parentCreation) => ObserveSingleProcess(entry.Pid, entry.Ppid, corePid, entry.ImageLeaf,
                    parentCreation, snapshotStart), out coverage);
        }

        // Toolhelp 的 PPID 只代表创建时的父 PID。父进程退出后 Windows 能把该 PID 分配给游戏。
        // 每条边均须证实：同一 Windows 会话、打开的映像一致、子进程出生于父进程与快照之间。
        internal static List<RawProcessObservation> TraverseVerifiedTree(
            int corePid, IReadOnlyList<SnapshotEntry> entries, long snapshotStart, bool complete,
            Func<int, uint?> querySession, Func<SnapshotEntry, long, RawProcessObservation> observe,
            out TreeCoverage coverage)
        {
            var children = new Dictionary<int, List<SnapshotEntry>>();
            var seen = new HashSet<int>();
            var duplicates = new HashSet<int>();
            var root = new SnapshotEntry(corePid, 0, GetSelfImageLeaf());
            foreach (SnapshotEntry entry in entries)
            {
                if (!seen.Add(entry.Pid)) duplicates.Add(entry.Pid);
                if (entry.Pid == corePid)
                {
                    root = root with { Ppid = entry.Ppid };
                    continue;
                }
                if (!children.TryGetValue(entry.Ppid, out var list))
                    children[entry.Ppid] = list = new List<SnapshotEntry>();
                list.Add(entry);
            }

            coverage = new TreeCoverage { SnapshotComplete = complete && seen.Contains(corePid) && !duplicates.Contains(corePid) };
            var core = observe(root, 0);
            var result = new List<RawProcessObservation> { core };
            if (!coverage.SnapshotComplete) return result;
            uint? session = querySession(corePid);
            // 结果列表本身是 BFS 队列。未证实的节点既不输出，也不能成为下一层的采样入口。
            for (int i = 0; i < result.Count; i++)
            {
                RawProcessObservation parent = result[i];
                if (!children.TryGetValue(parent.Pid, out var list)) continue;
                foreach (SnapshotEntry entry in list)
                {
                    if (entry.Pid is 0 or 4 || SystemRoots.Contains(entry.ImageLeaf))
                    { coverage.SystemRoots++; continue; }
                    if (duplicates.Contains(entry.Pid) || !session.HasValue || parent.CreationFileTimeUtc <= 0
                        || string.IsNullOrWhiteSpace(entry.ImageLeaf) || Path.GetFileName(entry.ImageLeaf) != entry.ImageLeaf)
                    { coverage.Unverified++; continue; }
                    uint? childSession = querySession(entry.Pid);
                    if (!childSession.HasValue) { coverage.Unverified++; continue; }
                    if (childSession != session) { coverage.SessionMismatch++; continue; }

                    RawProcessObservation child = observe(entry, parent.CreationFileTimeUtc);
                    if (child.IdentityMismatch) { coverage.IdentityMismatch++; continue; }
                    if (child.CreationFileTimeUtc <= 0) { coverage.Unverified++; continue; }
                    if (!ValidChildTime(parent.CreationFileTimeUtc, child.CreationFileTimeUtc, snapshotStart))
                    { coverage.TimeMismatch++; continue; }
                    result.Add(child);
                }
            }
            return result;
        }

        private static bool ValidChildTime(long parent, long child, long snapshotStart) =>
            parent > 0 && child >= parent && child <= snapshotStart;

        private static string GetSelfImageLeaf()
        {
            try
            {
                string procPath = Environment.ProcessPath;
                return string.IsNullOrEmpty(procPath) ? "" : Path.GetFileName(procPath);
            }
            catch
            {
                return "";
            }
        }

        internal static bool IsOpenedImageMatch(string snapshotImageLeaf, string openedImageLeaf)
        {
            if (string.IsNullOrEmpty(snapshotImageLeaf) || string.IsNullOrEmpty(openedImageLeaf))
                return false;
            return string.Equals(snapshotImageLeaf, openedImageLeaf, StringComparison.OrdinalIgnoreCase);
        }

        internal static RawProcessObservation CreateIdentityMismatchObservation(int pid, int ppid, string role, string snapshotImageLeaf)
        {
            return new RawProcessObservation(
                pid, ppid, role, snapshotImageLeaf,
                CreationFileTimeUtc: 0,
                Is64Bit: null,
                WsBytes: null, PrivateBytes: null, HandleCount: null,
                GdiHandles: null, UserHandles: null, PageFaultsTotal: null, CpuTicks: null,
                IdentityMismatch: true);
        }

        private static string QueryProcessImageLeaf(IntPtr hProcess)
        {
            try
            {
                var buf = new char[1024];
                uint len = (uint)buf.Length;
                if (!QueryFullProcessImageNameW(hProcess, 0, buf, ref len))
                {
                    const int ERROR_INSUFFICIENT_BUFFER = 122;
                    if (Marshal.GetLastPInvokeError() != ERROR_INSUFFICIENT_BUFFER)
                        return null;
                    buf = new char[4096];
                    len = (uint)buf.Length;
                    if (!QueryFullProcessImageNameW(hProcess, 0, buf, ref len))
                        return null;
                }
                if (len == 0) return null;
                string fullPath = new string(buf, 0, (int)len);
                return Path.GetFileName(fullPath);
            }
            catch
            {
                return null;
            }
        }

        private static RawProcessObservation ObserveSingleProcess(int pid, int ppid, int corePid, string imageLeaf,
            long parentCreation, long snapshotStart)
        {
            string role = ClassifyRole(pid, corePid, imageLeaf);
            bool isSelf = pid == corePid;
            IntPtr handle = isSelf ? GetCurrentProcess() : OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, unchecked((uint)pid));

            if (handle == IntPtr.Zero)
            {
                return new RawProcessObservation(
                    pid, ppid, role, imageLeaf,
                    CreationFileTimeUtc: 0,
                    Is64Bit: isSelf ? Environment.Is64BitProcess : null,
                    WsBytes: null, PrivateBytes: null, HandleCount: null,
                    GdiHandles: null, UserHandles: null, PageFaultsTotal: null, CpuTicks: null);
            }

            try
            {
                long creationFt = 0;
                long? cpuTicks = null;
                if (GetProcessTimes(handle, out FILETIME cTime, out _, out FILETIME kTime, out FILETIME uTime))
                {
                    creationFt = cTime.ToInt64();
                    cpuTicks = kTime.ToInt64() + uTime.ToInt64();
                }

                // 先确认身份，再在同一句柄上读取内存、GUI、位数等。失败节点只用于剪枝计数。
                if (!isSelf)
                {
                    if (!ValidChildTime(parentCreation, creationFt, snapshotStart))
                        return new RawProcessObservation(pid, ppid, role, imageLeaf, creationFt,
                            null, null, null, null, null, null, null, null);
                    string openedLeaf = QueryProcessImageLeaf(handle);
                    if (string.IsNullOrEmpty(openedLeaf)) return default;
                    if (!IsOpenedImageMatch(imageLeaf, openedLeaf))
                        return CreateIdentityMismatchObservation(pid, ppid, role, imageLeaf);
                }

                long? wsBytes = null;
                long? privateBytes = null;
                ulong? pageFaults = null;
                if (K32GetProcessMemoryInfo(handle, out PROCESS_MEMORY_COUNTERS_EX pmc, (uint)Marshal.SizeOf<PROCESS_MEMORY_COUNTERS_EX>()))
                {
                    wsBytes = (long)pmc.WorkingSetSize.ToUInt64();
                    privateBytes = (long)pmc.PrivateUsage.ToUInt64();
                    pageFaults = pmc.PageFaultCount;
                }

                uint? handleCount = GetProcessHandleCount(handle, out uint hc) ? hc : null;
                uint? gdiHandles = QueryGuiResourceCount(handle, GR_GDIOBJECTS);
                uint? userHandles = QueryGuiResourceCount(handle, GR_USEROBJECTS);
                bool? is64Bit = isSelf ? Environment.Is64BitProcess : QueryProcessIs64Bit(handle);

                return new RawProcessObservation(
                    pid, ppid, role, imageLeaf,
                    creationFt, is64Bit, wsBytes, privateBytes,
                    handleCount, gdiHandles, userHandles, pageFaults, cpuTicks);
            }
            finally
            {
                if (!isSelf)
                    CloseHandle(handle);
            }
        }

        private static uint? QueryGuiResourceCount(IntPtr hProcess, uint flag)
        {
            Marshal.SetLastPInvokeError(0);
            uint count = GetGuiResources(hProcess, flag);
            if (count == 0 && Marshal.GetLastPInvokeError() != 0)
                return null;
            return count;
        }

        private static bool? QueryProcessIs64Bit(IntPtr hProcess)
        {
            if (Volatile.Read(ref _wow64Process2Unsupported) == 0)
            {
                try
                {
                    if (IsWow64Process2(hProcess, out ushort processMachine, out ushort nativeMachine))
                    {
                        if (processMachine == IMAGE_FILE_MACHINE_UNKNOWN)
                            return nativeMachine == IMAGE_FILE_MACHINE_AMD64 || nativeMachine == IMAGE_FILE_MACHINE_ARM64;
                        return false;
                    }
                    return null;
                }
                catch (EntryPointNotFoundException)
                {
                    Interlocked.Exchange(ref _wow64Process2Unsupported, 1);
                }
                catch
                {
                    return null;
                }
            }

            try
            {
                if (IsWow64Process(hProcess, out bool isWow64))
                    return Environment.Is64BitOperatingSystem ? !isWow64 : false;
            }
            catch { }

            return null;
        }
    }
}
