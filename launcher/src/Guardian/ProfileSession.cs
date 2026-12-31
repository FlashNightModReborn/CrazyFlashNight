using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Text;
using System.Threading;
using CF7Launcher.Diagnostic;

namespace CF7Launcher.Guardian
{
    /// <summary>
    /// 进程级性能剖析会话锚点（RunId、单调时钟原点、跨进程环境注入、路径脱敏与统一收尾入口）。
    /// Core 进程启动时永远生成全新 RunId，不继承欢迎页重启前的旧值。
    /// </summary>
    internal static class ProfileSession
    {
        private static readonly string _runId = Guid.NewGuid().ToString("N");
        private static readonly long _qpcFreq = Stopwatch.Frequency;
        private static long _qpcOrigin = Stopwatch.GetTimestamp();
        private static long _utcOriginTicks = DateTime.UtcNow.Ticks;

        internal static string RunId => _runId;
        internal static long QpcOrigin => Volatile.Read(ref _qpcOrigin);
        internal static long QpcFreq => _qpcFreq;
        internal static DateTime UtcOrigin => new DateTime(Volatile.Read(ref _utcOriginTicks), DateTimeKind.Utc);

        internal static bool IsDeepProfileRequested =>
            string.Equals(Environment.GetEnvironmentVariable("CF7_PROFILE_DEEP"), "1", StringComparison.Ordinal);

        internal static bool IsPerfTriggerEnabled =>
            IsTriggerValueEnabled(Environment.GetEnvironmentVariable("CF7_PERF_TRIGGER"));

        internal static bool IsTriggerValueEnabled(string rawValue)
        {
            if (string.IsNullOrWhiteSpace(rawValue)) return true;
            string trimmed = rawValue.Trim();
            return !string.Equals(trimmed, "0", StringComparison.OrdinalIgnoreCase)
                && !string.Equals(trimmed, "false", StringComparison.OrdinalIgnoreCase)
                && !string.Equals(trimmed, "off", StringComparison.OrdinalIgnoreCase)
                && !string.Equals(trimmed, "no", StringComparison.OrdinalIgnoreCase);
        }

        internal static void SetProcessStart(long qpcTicks, DateTime utcNow)
        {
            if (qpcTicks > 0)
                Interlocked.Exchange(ref _qpcOrigin, qpcTicks);
            if (utcNow != default)
                Interlocked.Exchange(ref _utcOriginTicks, utcNow.ToUniversalTime().Ticks);
        }

        internal static double ElapsedFromOriginMs(long qpcTicks)
        {
            long ticks = qpcTicks > 0 ? qpcTicks : Stopwatch.GetTimestamp();
            long origin = Volatile.Read(ref _qpcOrigin);
            double ms = (ticks - origin) * 1000.0 / _qpcFreq;
            return ms > 0.0 ? ms : 0.0;
        }

        internal static void InjectChildEnvironment(ProcessStartInfo startInfo)
        {
            if (startInfo == null) return;
            startInfo.Environment["CF7_PROFILE_RUN_ID"] = _runId;
            startInfo.Environment["CF7_PROFILE_PARENT_PID"] =
                Environment.ProcessId.ToString(CultureInfo.InvariantCulture);
            startInfo.Environment["CF7_PROFILE_QPC_ORIGIN"] =
                QpcOrigin.ToString(CultureInfo.InvariantCulture);
            startInfo.Environment["CF7_PROFILE_QPC_FREQ"] =
                _qpcFreq.ToString(CultureInfo.InvariantCulture);
            startInfo.Environment["CF7_PROFILE_UTC_ORIGIN"] =
                UtcOrigin.ToString("O", CultureInfo.InvariantCulture);
        }

        /// <summary>
        /// 路径脱敏（Contract A）：依次替换 projectRoot → &lt;PROJECT&gt;、%LOCALAPPDATA% → &lt;LOCALAPPDATA&gt;、
        /// %USERPROFILE% → &lt;USERPROFILE&gt;，其余绝对路径折叠为 &lt;ABS&gt;/&lt;leaf&gt;。
        /// </summary>
        internal static string RedactPath(string path, string projectRoot = null)
        {
            if (path == null) return null;
            string trimmed = path.Trim();
            if (trimmed.Length == 0) return "";

            string normalized = TryNormalizePath(trimmed);
            if (normalized != null)
            {
                if (TryReplacePrefix(normalized, projectRoot, "<PROJECT>", out string projRel))
                    return projRel;

                string localAppData = GetEnvOrFolderPath("LOCALAPPDATA", Environment.SpecialFolder.LocalApplicationData);
                if (TryReplacePrefix(normalized, localAppData, "<LOCALAPPDATA>", out string localRel))
                    return localRel;

                string userProfile = GetEnvOrFolderPath("USERPROFILE", Environment.SpecialFolder.UserProfile);
                if (TryReplacePrefix(normalized, userProfile, "<USERPROFILE>", out string userRel))
                    return userRel;

                if (Path.IsPathRooted(normalized))
                {
                    string leaf = Path.GetFileName(normalized.TrimEnd('\\', '/'));
                    return string.IsNullOrEmpty(leaf) ? "<ABS>" : "<ABS>/" + leaf;
                }
                return normalized.Replace('\\', '/');
            }

            if (IsRootedLike(trimmed))
            {
                int sep = trimmed.LastIndexOfAny(new[] { '\\', '/' });
                string leaf = sep >= 0 && sep + 1 < trimmed.Length ? trimmed.Substring(sep + 1) : "";
                return string.IsNullOrEmpty(leaf) ? "<ABS>" : "<ABS>/" + leaf;
            }
            return trimmed.Replace('\\', '/');
        }

        /// <summary>
        /// 对自由文本 detail 做已知根目录前缀脱敏（兼容混用 /、\ 与 JSON 转义 \\ 分隔符，A-014），
        /// 并在脱敏后截断至 &lt;= maxChars 字符。
        /// </summary>
        internal static string RedactDetail(string detail, string projectRoot = null, int maxChars = 512)
        {
            if (detail == null) return null;
            if (detail.Length == 0) return "";

            string result = detail;
            result = ReplacePathTokenFlexible(result, projectRoot, "<PROJECT>");

            string localAppData = GetEnvOrFolderPath("LOCALAPPDATA", Environment.SpecialFolder.LocalApplicationData);
            result = ReplacePathTokenFlexible(result, localAppData, "<LOCALAPPDATA>");

            string userProfile = GetEnvOrFolderPath("USERPROFILE", Environment.SpecialFolder.UserProfile);
            result = ReplacePathTokenFlexible(result, userProfile, "<USERPROFILE>");

            if (maxChars > 0 && result.Length > maxChars)
                result = result.Substring(0, maxChars);
            return result;
        }

        internal static void ShutdownDiagnostics(int budgetMs = 1000)
        {
            DiagnosticsShutdown.ShutdownAll(budgetMs);
        }

        /// <summary>
        /// 读取 cf7-runtime-manifest.tsv 中的 payloadClosureHash 与 Core.dll SHA-256（A-015：
        /// 对重复或格式畸形的匹配记录 fail-closed 返回 null，与 ReadRuntimeBuildIdentity 严格一致）。
        /// </summary>
        internal static void ReadRuntimeManifestHashes(
            string assemblyLocation,
            out string payloadClosureHash,
            out string coreSha256)
        {
            payloadClosureHash = null;
            coreSha256 = null;
            try
            {
                if (string.IsNullOrEmpty(assemblyLocation)) return;
                string directory = Path.GetDirectoryName(assemblyLocation);
                if (string.IsNullOrEmpty(directory)) return;
                string manifestPath = Path.Combine(directory, "cf7-runtime-manifest.tsv");
                if (!File.Exists(manifestPath)) return;

                bool closureInvalid = false;
                bool coreInvalid = false;

                foreach (string line in File.ReadLines(manifestPath))
                {
                    if (string.IsNullOrEmpty(line)) continue;
                    string[] fields = line.Split('\t');
                    if (fields.Length >= 1 && fields[0] == "payloadClosureHash")
                    {
                        if (fields.Length != 2 || payloadClosureHash != null || !IsSha256Hex(fields[1]))
                        {
                            closureInvalid = true;
                            payloadClosureHash = null;
                        }
                        else if (!closureInvalid)
                        {
                            payloadClosureHash = fields[1];
                        }
                    }
                    else if (fields.Length >= 2
                        && fields[0] == "file"
                        && string.Equals(fields[1], "runtime/CRAZYFLASHER7MercenaryEmpire.Core.dll", StringComparison.OrdinalIgnoreCase))
                    {
                        if (fields.Length != 4 || coreSha256 != null || !IsSha256Hex(fields[3]))
                        {
                            coreInvalid = true;
                            coreSha256 = null;
                        }
                        else if (!coreInvalid)
                        {
                            coreSha256 = fields[3];
                        }
                    }
                }
            }
            catch
            {
                payloadClosureHash = null;
                coreSha256 = null;
            }
        }

        /// <summary>
        /// 读取 PE 头 Machine 字段判断可执行文件是否为 64 位（不启动子进程，失败返回 null）。
        /// </summary>
        internal static bool? TryDetectExecutableIs64Bit(string executablePath)
        {
            try
            {
                if (string.IsNullOrEmpty(executablePath) || !File.Exists(executablePath))
                    return null;
                using (var fs = new FileStream(executablePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
                using (var br = new BinaryReader(fs, Encoding.ASCII, leaveOpen: true))
                {
                    if (fs.Length < 64) return null;
                    if (br.ReadUInt16() != 0x5A4D) return null; // "MZ"
                    fs.Seek(60, SeekOrigin.Begin);
                    int peOffset = br.ReadInt32();
                    if (peOffset < 0 || peOffset + 6 > fs.Length) return null;
                    fs.Seek(peOffset, SeekOrigin.Begin);
                    if (br.ReadUInt32() != 0x00004550) return null; // "PE\0\0"
                    ushort machine = br.ReadUInt16();
                    if (machine == 0x8664 || machine == 0xAA64) return true;  // AMD64 / ARM64
                    if (machine == 0x014C || machine == 0x01C4) return false; // x86 / ARM
                    return null;
                }
            }
            catch
            {
                return null;
            }
        }

        private static bool IsSha256Hex(string value)
        {
            if (value == null || value.Length != 64) return false;
            for (int i = 0; i < value.Length; i++)
            {
                char c = value[i];
                if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')))
                    return false;
            }
            return true;
        }

        private static string GetEnvOrFolderPath(string envName, Environment.SpecialFolder folder)
        {
            string val = Environment.GetEnvironmentVariable(envName);
            if (!string.IsNullOrWhiteSpace(val)) return val;
            try { return Environment.GetFolderPath(folder); }
            catch { return null; }
        }

        private static string TryNormalizePath(string path)
        {
            try
            {
                if (Path.IsPathRooted(path))
                    return Path.TrimEndingDirectorySeparator(Path.GetFullPath(path));
                return path;
            }
            catch
            {
                return null;
            }
        }

        private static bool TryReplacePrefix(string normalizedPath, string root, string token, out string redacted)
        {
            redacted = null;
            if (string.IsNullOrWhiteSpace(root)) return false;
            string normalizedRoot = TryNormalizePath(root.Trim());
            if (string.IsNullOrEmpty(normalizedRoot)) return false;

            if (string.Equals(normalizedPath, normalizedRoot, StringComparison.OrdinalIgnoreCase))
            {
                redacted = token;
                return true;
            }

            if (normalizedPath.Length > normalizedRoot.Length
                && normalizedPath.StartsWith(normalizedRoot, StringComparison.OrdinalIgnoreCase)
                && (normalizedPath[normalizedRoot.Length] == '\\' || normalizedPath[normalizedRoot.Length] == '/'))
            {
                string suffix = normalizedPath.Substring(normalizedRoot.Length).Replace('\\', '/');
                redacted = token + suffix;
                return true;
            }
            return false;
        }

        /// <summary>
        /// 替换文本中出现的根目录路径（大小写不敏感，且等价匹配 `/`、`\`、`\\` 分隔符，A-014）。
        /// </summary>
        private static string ReplacePathTokenFlexible(string text, string root, string token)
        {
            if (string.IsNullOrEmpty(text) || string.IsNullOrWhiteSpace(root)) return text;
            string normalizedRoot = TryNormalizePath(root.Trim());
            if (string.IsNullOrEmpty(normalizedRoot) || normalizedRoot.Length < 3) return text;

            StringBuilder sb = null;
            int pos = 0;
            int textLen = text.Length;

            while (pos < textLen)
            {
                if (TryMatchPathPrefixAt(text, pos, normalizedRoot, out int matchEnd))
                {
                    if (sb == null)
                    {
                        sb = new StringBuilder(textLen);
                        if (pos > 0) sb.Append(text, 0, pos);
                    }
                    sb.Append(token);
                    pos = matchEnd;
                }
                else
                {
                    sb?.Append(text[pos]);
                    pos++;
                }
            }

            return sb != null ? sb.ToString() : text;
        }

        private static bool TryMatchPathPrefixAt(string text, int startIndex, string normalizedRoot, out int matchEnd)
        {
            matchEnd = startIndex;
            int ti = startIndex;
            int ri = 0;
            int tLen = text.Length;
            int rLen = normalizedRoot.Length;

            while (ri < rLen)
            {
                if (ti >= tLen) return false;
                char rc = normalizedRoot[ri];
                if (rc == '\\' || rc == '/')
                {
                    char tc = text[ti];
                    if (tc == '/')
                    {
                        ti++;
                    }
                    else if (tc == '\\')
                    {
                        ti++;
                        // 兼容 JSON 转义双反斜杠 \\
                        if (ti < tLen && text[ti] == '\\')
                            ti++;
                    }
                    else
                    {
                        return false;
                    }
                    ri++;
                }
                else
                {
                    if (char.ToUpperInvariant(text[ti]) != char.ToUpperInvariant(rc))
                        return false;
                    ti++;
                    ri++;
                }
            }

            // 边界检查：防止 C:\Users\iuo 误命中 C:\Users\iuo2
            if (ti < tLen)
            {
                char next = text[ti];
                if (char.IsLetterOrDigit(next) || next == '_' || next == '-' || next == '.')
                    return false;
            }

            matchEnd = ti;
            return true;
        }

        private static bool IsRootedLike(string value)
        {
            return (value.Length >= 3 && char.IsLetter(value[0]) && value[1] == ':' && (value[2] == '\\' || value[2] == '/'))
                || value.StartsWith(@"\\", StringComparison.Ordinal)
                || value.StartsWith("//", StringComparison.Ordinal);
        }
    }

    /// <summary>
    /// Fail-closed 路径与重解析点守卫（H12 + A-002）：校验目标位于 rootFull 下，且目标与从目标到 rootFull（含 rootFull）
    /// 之间所有祖先均无 ReparsePoint 属性；任何异常或未抵达 rootFull 一律返回 false。
    /// </summary>
    internal static class PathGuard
    {
        internal static bool IsSafeNonReparseUnderRoot(string fullPath, string rootFull)
        {
            return CheckPathUnderRoot(fullPath, rootFull, allowMissingLeaf: false);
        }

        /// <summary>
        /// 校验尚未创建的目标文件或子目录路径：要求 rootFull 存在且非重解析点，
        /// 仅允许目标末尾尚未创建的路径段抛出 FileNotFoundException/DirectoryNotFoundException，
        /// 其余任意已存在祖先与不可访问路径均严格 fail-closed（A-002）。
        /// </summary>
        internal static bool IsSafeNonReparsePathAllowMissingLeaf(string targetPath, string rootFull)
        {
            return CheckPathUnderRoot(targetPath, rootFull, allowMissingLeaf: true);
        }

        private static bool CheckPathUnderRoot(string fullPath, string rootFull, bool allowMissingLeaf)
        {
            try
            {
                if (string.IsNullOrWhiteSpace(fullPath) || string.IsNullOrWhiteSpace(rootFull))
                    return false;

                string normalizedRoot = Path.TrimEndingDirectorySeparator(Path.GetFullPath(rootFull));
                string normalizedFull = Path.TrimEndingDirectorySeparator(Path.GetFullPath(fullPath));

                bool isRoot = string.Equals(normalizedFull, normalizedRoot, StringComparison.OrdinalIgnoreCase);
                if (!isRoot)
                {
                    string rootPrefix = normalizedRoot.EndsWith(Path.DirectorySeparatorChar.ToString(), StringComparison.Ordinal)
                        ? normalizedRoot
                        : normalizedRoot + Path.DirectorySeparatorChar;
                    if (!normalizedFull.StartsWith(rootPrefix, StringComparison.OrdinalIgnoreCase))
                        return false;
                }

                // 首先核验信任根自身必须存在且非重解析点
                FileAttributes rootAttrs = File.GetAttributes(normalizedRoot);
                if ((rootAttrs & FileAttributes.ReparsePoint) != 0)
                    return false;

                if (isRoot)
                    return true;

                // 从目标沿父目录逐级向上遍历直至正向抵达 normalizedRoot（无固定步数上限）
                bool seenExisting = false;
                string current = normalizedFull;
                while (!string.IsNullOrEmpty(current))
                {
                    string normalizedCurrent = Path.TrimEndingDirectorySeparator(current);
                    if (string.Equals(normalizedCurrent, normalizedRoot, StringComparison.OrdinalIgnoreCase))
                    {
                        FileAttributes finalRootAttrs = File.GetAttributes(normalizedRoot);
                        return (finalRootAttrs & FileAttributes.ReparsePoint) == 0;
                    }

                    try
                    {
                        FileAttributes attrs = File.GetAttributes(normalizedCurrent);
                        if ((attrs & FileAttributes.ReparsePoint) != 0)
                            return false;
                        seenExisting = true;
                    }
                    catch (FileNotFoundException)
                    {
                        if (!allowMissingLeaf || seenExisting)
                            return false;
                    }
                    catch (DirectoryNotFoundException)
                    {
                        if (!allowMissingLeaf || seenExisting)
                            return false;
                    }
                    catch
                    {
                        return false;
                    }

                    string parent = Path.GetDirectoryName(normalizedCurrent);
                    if (string.Equals(parent, normalizedCurrent, StringComparison.OrdinalIgnoreCase))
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
    }

    /// <summary>
    /// 统一幂等有界诊断收尾协调器（B06 + A-003 + A-005）：
    /// 区分活跃 epoch、进行中收尾 epoch 与已完成收尾 epoch；完成标记仅在 finally 发布，
    /// 避免并发重启的新会话被旧收尾超时分支误伤。
    /// </summary>
    internal static class DiagnosticsShutdown
    {
        private static readonly object _epochLock = new object();
        private static long _activeEpoch;
        private static long _inFlightShutdownEpoch;
        private static long _completedShutdownEpoch;
        private static ManualResetEventSlim _inFlightDone;

        /// <summary>
        /// 保证当前存在一个未被收尾认领的活跃生命周期 epoch 并返回该 epoch ID。
        /// 若当前无活跃 epoch，或当前 epoch 已完成收尾/正在收尾中，则分配全新 epoch 实现隔离（A-005）。
        /// </summary>
        internal static long EnsureLifecycleActive()
        {
            lock (_epochLock)
            {
                if (_activeEpoch == 0
                    || _activeEpoch <= _completedShutdownEpoch
                    || _activeEpoch == _inFlightShutdownEpoch)
                {
                    _activeEpoch++;
                }
                return _activeEpoch;
            }
        }

        internal static long CurrentActiveEpoch
        {
            get { lock (_epochLock) return _activeEpoch; }
        }

        internal static long ComputeDeadlineQpc(int budgetMs)
        {
            int clamped = budgetMs < 1 ? 1 : budgetMs;
            double ticks = clamped * (Stopwatch.Frequency / 1000.0);
            return Stopwatch.GetTimestamp() + (long)Math.Ceiling(ticks);
        }

        internal static int RemainingMs(long deadlineQpc)
        {
            long diff = deadlineQpc - Stopwatch.GetTimestamp();
            if (diff <= 0) return 0;
            double ms = diff * 1000.0 / Stopwatch.Frequency;
            return ms >= int.MaxValue ? int.MaxValue : (int)Math.Ceiling(ms);
        }

        internal static void ShutdownAll(int budgetMs = 1000)
        {
            long deadlineQpc = ComputeDeadlineQpc(budgetMs);
            ExecuteOnceForActiveEpoch(deadlineQpc, budgetMs);
        }

        internal static void DrainAndClosePerfSession(long deadlineQpc)
        {
            int budgetMs = Math.Max(1, RemainingMs(deadlineQpc));
            ExecuteOnceForActiveEpoch(deadlineQpc, budgetMs);
        }

        internal static void CompleteIfPending(long deadlineQpc)
        {
            int budgetMs = Math.Max(1, RemainingMs(deadlineQpc));
            ExecuteOnceForActiveEpoch(deadlineQpc, budgetMs);
        }

        private static void ExecuteOnceForActiveEpoch(long deadlineQpc, int originalBudgetMs)
        {
            long closingEpoch = 0;
            ManualResetEventSlim waitEvent = null;
            ManualResetEventSlim ownedDone = null;

            lock (_epochLock)
            {
                if (_activeEpoch == 0 || _activeEpoch <= _completedShutdownEpoch)
                {
                    waitEvent = _inFlightDone;
                }
                else if (_inFlightShutdownEpoch == _activeEpoch)
                {
                    // 同一 epoch 已有线程在收尾中：等待其完成（受本调用方截止时间约束）
                    waitEvent = _inFlightDone;
                }
                else
                {
                    closingEpoch = _activeEpoch;
                    _inFlightShutdownEpoch = closingEpoch;
                    ownedDone = new ManualResetEventSlim(false);
                    _inFlightDone = ownedDone;
                }
            }

            if (ownedDone == null)
            {
                if (waitEvent != null && !waitEvent.IsSet)
                {
                    int waitMs = RemainingMs(deadlineQpc);
                    if (waitMs > 0)
                    {
                        try { waitEvent.Wait(waitMs); } catch { }
                    }
                }
                else
                {
                    try { ProcessTreeResourceSampler.Stop(Math.Min(200, RemainingMs(deadlineQpc))); } catch { }
                }
                return;
            }

            try
            {
                // 1. 停止资源采样器（有界 <= 200ms，绝不阻塞）
                int samplerWait = Math.Min(200, RemainingMs(deadlineQpc));
                try { ProcessTreeResourceSampler.Stop(samplerWait); } catch { }

                // 2. 通过专用终态槽位注入 PerfTrace 末次计数与 legacy session/end（绕开可能饱和的有界通道，A-011）
                try { PerfTrace.EnqueueShutdownItems(closingEpoch); } catch { }

                // 3. 仅针对 closingEpoch 关闭并排空异步写通道 + 写入 session_end + 关闭双流（A-005/A-006/B06）
                bool drainedCleanly = LogManager.CompleteAndDrainPerfWriter(closingEpoch, deadlineQpc, originalBudgetMs);

                // 4. 仅在 PerfTrace 仍属于 closingEpoch 时复位 PerfTrace 状态（A-005）
                PerfTrace.MarkShutdownComplete(closingEpoch, drainedCleanly);
            }
            finally
            {
                lock (_epochLock)
                {
                    if (_completedShutdownEpoch < closingEpoch)
                        _completedShutdownEpoch = closingEpoch;
                    if (_inFlightShutdownEpoch == closingEpoch)
                        _inFlightShutdownEpoch = 0;
                }
                ownedDone.Set();
            }
        }
    }
}
