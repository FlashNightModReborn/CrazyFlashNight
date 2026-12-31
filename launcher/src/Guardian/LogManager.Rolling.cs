using System;
using System.IO;
using CF7Launcher.Diagnostic;

namespace CF7Launcher.Guardian
{
    public static partial class LogManager
    {
        private const string RollPrefix = ".cf7-perf-roll-";

        // Keep the newest third. The production 12 MiB limit leaves a 4 MiB tail,
        // including the identity prefix and an exact cumulative omission marker.
        // Tiny quotas cannot accommodate the protected header and terminal reserve.
        private static long PerfRollBudget(long limit) =>
            limit < 3 * DiagnosticPackager.MaxPerfSessionHeaderBytes ? 0 :
            Math.Min(DiagnosticPackager.MaxPerfSessionTailBytes, limit / 3);

        private static void PruneAbandonedRolls(string directory, string root)
        {
            foreach (string file in Directory.GetFiles(directory, RollPrefix + "*.tmp"))
            {
                string stem = Path.GetFileNameWithoutExtension(file);
                if (!stem.StartsWith(RollPrefix, StringComparison.Ordinal) ||
                    !Guid.TryParseExact(stem.Substring(RollPrefix.Length), "N", out _) ||
                    !PathGuard.IsSafeNonReparseUnderRoot(file, root))
                    continue;
                try
                {
                    // Avoid the short close/rename window of another live session.
                    if (File.GetLastWriteTimeUtc(file) < DateTime.UtcNow.AddHours(-1))
                        File.Delete(file);
                }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
            }
        }

        // Caller holds only this session's FileLock. Prepare the complete new file
        // before replacing the old path: a crash must not leave a half-rewritten log.
        private static bool TryRollPerfSessionLocked(PerfSessionState session, long softLimit, int lineBytes)
        {
            long keep = PerfRollBudget(softLimit + TerminalHeadroomBytes);
            if (keep == 0 || lineBytes > softLimit - keep ||
                Environment.TickCount64 < session.NextRollAttemptMs || session.Abandoned)
                return false;

            string path = session.LogPath;
            string root = session.TrustedRoot;
            if (!PathGuard.IsSafeNonReparseUnderRoot(path, root)) return false;
            string temp = Path.Combine(Path.GetDirectoryName(path), RollPrefix + Guid.NewGuid().ToString("N") + ".tmp");
            bool created = false;
            try
            {
                session.Writer.Flush();
                byte[] retained = DiagnosticPackager.ReadSessionJsonlWithPreservedHead(
                    path, keep, out bool truncated, out string error);
                if (!truncated || error != null || retained == null || retained.Length == 0 ||
                    retained.Length > keep || retained[^1] != (byte)'\n' ||
                    !PathGuard.IsSafeNonReparsePathAllowMissingLeaf(temp, root))
                    throw new IOException("perf_roll_snapshot_invalid");

                using (var staging = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                {
                    created = true;
                    staging.Write(retained);
                    staging.Flush(flushToDisk: true);
                }
                if (session.Abandoned ||
                    !PathGuard.IsSafeNonReparseUnderRoot(temp, root) ||
                    !PathGuard.IsSafeNonReparseUnderRoot(path, root))
                    return false;

                // An active writer normally denies delete sharing (including pruning
                // by a concurrent process). Release it only around the atomic swap.
                session.Writer.Dispose();
                session.Writer = null;
                try
                {
                    File.Replace(temp, path, null);
                    created = false;
                    session.BytesWritten = retained.Length;
                    session.RollCount++;
                }
                finally
                {
                    if (!session.Abandoned)
                    {
                        if (!PathGuard.IsSafeNonReparseUnderRoot(path, root))
                            throw new IOException("perf_roll_unsafe_path");
                        var file = new FileStream(path, FileMode.Open, FileAccess.Write, FileShare.Read);
                        try
                        {
                            if (file.Length != session.BytesWritten)
                                throw new IOException("perf_roll_size_changed");
                            file.Seek(0, SeekOrigin.End);
                            session.Writer = new StreamWriter(file, Utf8NoBom) { NewLine = "\n", AutoFlush = true };
                        }
                        catch { file.Dispose(); throw; }
                    }
                }
                return session.Writer != null && !session.Abandoned;
            }
            catch (Exception ex) when (ex is IOException || ex is UnauthorizedAccessException)
            {
                // A reader may temporarily deny replacement. Keep the previous
                // complete file and retry without a tight loop on slow storage.
                session.NextRollAttemptMs = Environment.TickCount64 + 1000;
                if (session.Writer == null && !session.Abandoned) throw;
                return false;
            }
            finally
            {
                if (created && PathGuard.IsSafeNonReparseUnderRoot(temp, root))
                {
                    try { File.Delete(temp); }
                    catch (IOException) { }
                    catch (UnauthorizedAccessException) { }
                }
            }
        }
    }
}
