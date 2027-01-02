using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

// Only this interface is exported to the trusted player document. No filesystem paths cross it.
[ComVisible(true), Guid("BA26E522-2CEB-461B-9475-FAD2D496F28F"), InterfaceType(ComInterfaceType.InterfaceIsIDispatch)]
public interface IDevStorage
{
    [DispId(1)] string Read(string key);
    [DispId(2)] bool Write(string key, string base64);
    [DispId(3)] bool Remove(string key);
}

[ComVisible(true), ClassInterface(ClassInterfaceType.None), ComDefaultInterface(typeof(IDevStorage))]
public sealed class DevStorage : IDevStorage
{
    const int Limit = 16 * 1024 * 1024;
    const double SlowReadThresholdMs = 8.0;
    const string MoviePrefix = "/C:/resources/CRAZYFLASHER7MercenaryEmpire.swf/";
    readonly string sol, auxiliary;
    readonly object gate = new();
    readonly Dictionary<string, string> observed = new(StringComparer.OrdinalIgnoreCase);
    readonly HashSet<string> blocked = new(StringComparer.OrdinalIgnoreCase);
    readonly Action<string>? log;
    readonly Action<string>? slowReadLog;
    int attempts, verified, errors;
    internal int Errors => errors;
    internal bool Untouched { get { lock (gate) return attempts == 0 && errors == 0 && observed.Count == 0; } }
    internal string Summary => $"attempts={attempts} verified={verified} storageErrors={errors}";
#if CF7_HOST_TESTS
    internal Action<string, string>? Probe;
#endif

    internal DevStorage(string state, string swf, Action<string>? log = null, Action<string>? slowReadLog = null)
    {
        this.log = log;
        this.slowReadLog = slowReadLog;
        // Match the Core's SolFileLocator SwfDropDrive probe only inside this profile.
        var path = Path.GetFullPath(swf);
        sol = Path.Combine(state, "SharedObjects", "SWF2ES71", "localhost", path[Path.GetPathRoot(path)!.Length..]);
        auxiliary = Path.Combine(state, "other-objects");
        Disk.EnsureDirectory(state, sol);
        Disk.EnsureDirectory(state, auxiliary);
    }

    internal string Resolve(string key)
    {
        if (string.IsNullOrEmpty(key) || key.Length > 1024) throw new ArgumentException("Invalid shared object key.");
        string leaf = key.StartsWith(MoviePrefix, StringComparison.Ordinal) ? key[MoviePrefix.Length..] : "";
        // Do not conflate library-local objects, migration markers and the main movie's slot.
        string path = Regex.IsMatch(leaf, @"\A[A-Za-z0-9_-]{1,128}\z", RegexOptions.CultureInvariant)
            && !Regex.IsMatch(leaf, @"\A(?:AUX|PRN|NUL|CON|COM\d|LPT\d)\z", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)
            ? Path.Combine(sol, leaf + ".sol")
            : Path.Combine(auxiliary, Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(key))) + ".bin");
        Disk.CheckPath(path);
        return path;
    }

    static byte[]? Load(string path)
    {
        try
        {
            using var input = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
            if (input.Length > Limit) throw new IOException("Oversized object");
            var bytes = new byte[checked((int)input.Length)];
            input.ReadExactly(bytes);
            return bytes;
        }
        catch (FileNotFoundException) { return null; }
    }

    static string Digest(byte[]? bytes) => bytes == null ? "absent" : Convert.ToHexString(SHA256.HashData(bytes));

    void CheckAvailable(string path)
    {
        if (blocked.Contains(path)) throw new IOException("Storage requires inspection");
        // A previous process could have died between installing the bytes and
        // verifying them. Leave both files alone; never replay or auto-resolve.
        try { File.GetAttributes(path + ".intent"); }
        catch (FileNotFoundException) { return; }
        throw new IOException("Unresolved storage intent");
    }

    public string Read(string key)
    {
        long startTicks = Stopwatch.GetTimestamp();
        int byteCount = 0;
        string result;
        lock (gate)
        {
            string path = Resolve(key);
            try
            {
                CheckAvailable(path);
                var bytes = Load(path);
                observed[path] = Digest(bytes);
                byteCount = bytes?.Length ?? 0;
                result = bytes == null ? "" : bytes.Length == 0 ? "-" : Convert.ToBase64String(bytes);
            }
            catch
            {
                errors++;
                blocked.Add(path);
                log?.Invoke("event=dev_storage op=read result=unconfirmed");
                throw;
            }
        }
        if (slowReadLog != null)
        {
            double elapsedMs = Stopwatch.GetElapsedTime(startTicks).TotalMilliseconds;
            if (elapsedMs >= SlowReadThresholdMs)
            {
                try
                {
                    slowReadLog(string.Create(CultureInfo.InvariantCulture,
                        $"event=dev_storage_read result=ok bytes={byteCount} elapsed={elapsedMs:0.###}"));
                }
                catch { /* Optional telemetry must never fail a verified read. */ }
            }
        }
        return result;
    }

    public bool Write(string key, string base64)
    {
        lock (gate)
        {
            string path = Resolve(key);
            if (base64.Length > (Limit + 2) / 3 * 4) { errors++; return false; }
            byte[] bytes = Convert.FromBase64String(base64);
            if (bytes.Length > Limit) { errors++; return false; }
            return Apply(path, bytes);
        }
    }

    public bool Remove(string key)
    {
        lock (gate) return Apply(Resolve(key), null);
    }

    static void Create(string path, byte[] bytes)
    {
        using var output = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None);
        output.Write(bytes);
        output.Flush(true);
    }

    bool Apply(string path, byte[]? next)
    {
        long startTicks = Stopwatch.GetTimestamp();
        string op = next == null ? "remove" : "write";
        string intent = path + ".intent", temp = path + "." + Guid.NewGuid().ToString("N") + ".pending";
        string desired = Digest(next), result = "refused";
        bool owned = false, dispatched = false;
        int id = ++attempts;
        try
        {
            CheckAvailable(path);
            var before = Digest(Load(path));
            if (observed.TryGetValue(path, out var previous) && previous != before)
            {
                result = "conflict";
                throw new IOException("Storage changed since read");
            }
            if (before != desired)
            {
                if (next != null) Create(temp, next);
                // CreateNew serializes cooperating writers. Recheck after potentially
                // slow staging. No changes to SOL/JSON selection or business receipts.
                Create(intent, Encoding.ASCII.GetBytes($"v1 {op} {before} {desired}\n"));
                owned = true;
                if (Digest(Load(path)) != before)
                {
                    result = "conflict";
                    throw new IOException("Storage changed during staging");
                }
                dispatched = true;
                if (next == null) File.Delete(path);
                else File.Move(temp, path, before != "absent");
#if CF7_HOST_TESTS
                Probe?.Invoke("installed", path);
#endif
                var after = Load(path);
                if (next == null ? after != null : after == null || !after.AsSpan().SequenceEqual(next))
                    throw new IOException("Storage readback mismatch");
                File.Delete(intent);
            }
            observed[path] = desired;
            verified++;
            result = before == desired ? "unchanged" : "verified";
            return true;
        }
        catch
        {
            errors++;
            blocked.Add(path);
            if (dispatched) result = "unknown";
            else if (owned) File.Delete(intent);
            throw;
        }
        finally
        {
            if (next != null && !dispatched) try { File.Delete(temp); } catch (IOException) { }
            double elapsedMs = Stopwatch.GetElapsedTime(startTicks).TotalMilliseconds;
            int byteCount = next?.Length ?? 0;
            log?.Invoke(string.Create(CultureInfo.InvariantCulture,
                $"event=dev_storage id={id} op={op} result={result} sha256={desired} bytes={byteCount} elapsed={elapsedMs:0.###}"));
        }
    }
}

internal static class Disk
{
    public static void CheckPath(string path)
    {
        for (string? p = Path.GetFullPath(path); p != null; p = Path.GetDirectoryName(p))
        {
            if ((Directory.Exists(p) || File.Exists(p)) && (File.GetAttributes(p) & FileAttributes.ReparsePoint) != 0)
                throw new IOException("Linked development path refused");
        }
    }
    public static void EnsureDirectory(string home, string path)
    {
        if (!Path.GetFullPath(path).StartsWith(Path.GetFullPath(home) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
            throw new IOException("Outside profile");
        CheckPath(path);
        Directory.CreateDirectory(path);
    }
}
