using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Text.Json;
using System.Threading;
using System.Threading.Channels;
using System.Threading.Tasks;

// STA-only. Before a start grant the document cannot open the movie, VM,
// storage or TCP link. After the grant, even a failed delivery requires the
// usual shutdown acknowledgement. A failure can never become a cancellation.
internal sealed class MovieAdmission
{
    private enum Phase { Waiting, Granted, Cancelled, Failed }
    private Phase phase;
    internal bool Cancelled => phase == Phase.Cancelled;
    internal bool TryGrant()
    {
        if (phase != Phase.Waiting) return false;
        phase = Phase.Granted;
        return true;
    }
    internal bool TryCancel(bool stopSignalled, bool parentAlive, bool untouched)
    {
        if (phase != Phase.Waiting || !stopSignalled || !parentAlive || !untouched) return false;
        phase = Phase.Cancelled;
        return true;
    }
    internal void Fail() => phase = Phase.Failed;
}

internal sealed class ProjectorSession
{
    internal const string PlayerVersion = "0.1.78";
    internal const string Backend = "swf2es-" + PlayerVersion;
    internal static bool MatchesPlayer(JsonElement row) =>
        row.TryGetProperty("playerVersion", out var version) &&
        version.ValueKind == JsonValueKind.String && version.GetString() == PlayerVersion;

    internal const string Origin = "https://cf7-dev.local/";
    internal const string Page = Origin + "index.html";
    internal const string Movie = "CRAZYFLASHER7MercenaryEmpire.swf";
    internal string Root { get; }
    internal string State { get; }
    internal string Browser { get; }
    internal Process Parent { get; }
    internal int Port { get; }
    readonly byte[] ports;
    readonly string player = Path.Combine(AppContext.BaseDirectory, "player");

    internal ProjectorSession(string[] args)
    {
        static string Env(string key) => Environment.GetEnvironmentVariable("CF7_DEV_" + key) ?? throw new ArgumentException(key);
        static int Number(string key) => int.TryParse(Env(key), out int num) && num > 0 ? num : throw new ArgumentException(key);
        Root = Path.GetFullPath(Env("PROJECT"));
        State = Path.Combine(Root, "tmp", "swf2es-dev", "profile");
        Browser = Env("BROWSER");
        Parent = Process.GetProcessById(Number("PARENT"));
        Port = Number("SOCKET");
        int http = Number("HTTP");
        if (args.Length != 1 || Env("MAIN_BACKEND") != Backend || Port > 65535 || http > 65535
            || Parent.HasExited || Parent.SessionId != Process.GetCurrentProcess().SessionId
            || Parent.MainModule?.FileName is not string parentPath
            || !string.Equals(Path.GetFileName(parentPath), "CRAZYFLASHER7MercenaryEmpire.Core.exe", StringComparison.OrdinalIgnoreCase)
            || !string.Equals(Path.TrimEndingDirectorySeparator(AppContext.BaseDirectory),
                    Path.Combine(Path.GetDirectoryName(parentPath)!, "swf2es"), StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("Not a development launch.");
        var url = new Uri(args[0],UriKind.Absolute);
        if (!url.IsFile || !string.Equals(url.LocalPath,Path.Combine(Root,Movie),StringComparison.OrdinalIgnoreCase)
            || url.Query != "?cf7R1PassiveInput=1") throw new ArgumentException("Unexpected movie");
        ports = JsonSerializer.SerializeToUtf8Bytes(new {socketPort=Port, httpPort=http, pid=Parent.Id});
        Disk.CheckPath(State);
        Disk.CheckPath(player);
        Disk.EnsureDirectory(State, Path.Combine(State, "webview"));
    }

    internal static bool IsAsset(string relative)
    {
        if (string.IsNullOrWhiteSpace(relative) || relative.Length > 512 || relative.Contains('\\') ||
            relative.Split('/').Any(s => s.Length == 0 || s[0] == '.' || s.EndsWith(' ') || s.EndsWith('.') ||
                                        s.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 ||
                                        System.Text.RegularExpressions.Regex.IsMatch(s, @"\A(?:AUX|PRN|NUL|CON|COM\d|LPT\d)(?:\.|\z)",
                                            System.Text.RegularExpressions.RegexOptions.IgnoreCase | System.Text.RegularExpressions.RegexOptions.CultureInvariant))) return false;
        if (relative.Equals(Movie, StringComparison.Ordinal) || relative == "config/WeatherSystemConfig.xml") return true;
        var prefix = relative.Split('/')[0].ToLowerInvariant();
        if (prefix is not ("data" or "xml" or "flashswf" or "sounds" or "music" or "scripts")) return false;
        if (relative.StartsWith("data/rag/", StringComparison.OrdinalIgnoreCase)) return false;
        return Path.GetExtension(relative).ToLowerInvariant() switch {
            ".swf" or ".xml" or ".txt" or ".csv" or ".png" or ".gif" or ".jpg" or ".jpeg" or ".mp3" => true,
            ".json" => prefix == "data",
            _ => false
        };
    }

    internal (Stream stream,string mime) Open(Uri uri)
    {
        if (uri.Scheme != Uri.UriSchemeHttps || uri.Host != "cf7-dev.local" || !uri.IsDefaultPort || uri.UserInfo.Length > 0)
            throw new UnauthorizedAccessException();
        var path = uri.AbsolutePath;
        if (path == "/res/launcher_ports.json") return (new MemoryStream(ports,false),"application/json");
        string file, type;
        if (path.StartsWith("/res/",StringComparison.Ordinal))
        {
            var parts = path[5..].Split('/').Select(Uri.UnescapeDataString).ToArray();
            if (parts.Any(p => p.Contains('/') || p.Contains('\\'))) throw new UnauthorizedAccessException();
            var relative = string.Join('/', parts);
            if (!IsAsset(relative)) throw new UnauthorizedAccessException();
            file = Path.Combine(Root, relative);
            type = "application/octet-stream";
        }
        else
        {
            type = path switch {
                "/index.html" => "text/html; charset=utf-8",
                "/player.js" => "application/javascript; charset=utf-8",
                "/codegen.wasm" => "application/wasm",
                _ => throw new UnauthorizedAccessException()
            };
            file = Path.Combine(player, path[1..]);
        }
        Disk.CheckPath(file);
        var info = new FileInfo(file);
        if (!info.Exists || info.Length > 128 * 1024 * 1024) throw new FileNotFoundException();
        return (new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.Read),type);
    }
}

// Exactly one TCP peer and one ordered writer. The Core checks the process owning this TCP connection.
internal sealed class SocketLink : IDisposable
{
    public int Id { get; }
    readonly TcpClient client = new(AddressFamily.InterNetwork) { NoDelay = true };
    readonly Channel<byte[]> outgoing = Channel.CreateBounded<byte[]>(256);
    readonly CancellationTokenSource stopped = new();
    bool disposed;
    int queuedBytes;
    internal SocketLink(int id) => Id = id;
    internal void Send(byte[] bytes)
    {
        if (disposed || Interlocked.Add(ref queuedBytes,bytes.Length) > 16 * 1024 * 1024 || !outgoing.Writer.TryWrite(bytes))
            throw new IOException("Socket stream backpressure");
    }
    async Task WriteAll(NetworkStream stream,CancellationToken cancel)
    {
        try
        {
            await foreach (var bytes in outgoing.Reader.ReadAllAsync(cancel))
            {
                await stream.WriteAsync(bytes,cancel);
                Interlocked.Add(ref queuedBytes,-bytes.Length);
            }
        }
        catch { client.Dispose(); throw; }
    }
    internal async Task Run(int port, Action<object> post, Action<string> log)
    {
        var cancel=stopped.Token;
        Task? writing=null;
        try
        {
            await client.ConnectAsync(IPAddress.Loopback,port,cancel);
            var stream = client.GetStream();
            writing = WriteAll(stream,cancel);
            log("TCP connected");
            post(new {type="socket-open",id=Id});
            var buffer=new byte[65536];
            int n;
            while ((n=await stream.ReadAsync(buffer,cancel))!=0 && !disposed)
                post(new {type="socket-data",id=Id,data=Convert.ToBase64String(buffer,0,n)});
            if (!disposed) post(new {type="socket-close",id=Id});
        }
        catch (Exception error) when (error is IOException or SocketException or ObjectDisposedException or OperationCanceledException)
        {
            if (!disposed) {log("TCP loss " + error.GetType().Name);post(new {type="socket-error",id=Id});}
        }
        finally
        {
            Dispose();
            if (writing != null) try { await writing; } catch (Exception e) { log("TCP ended " + e.GetType().Name); }
        }
    }
    public void Dispose()
    {
        if (disposed) return;
        disposed=true;
        outgoing.Writer.TryComplete();
        stopped.Cancel();
        client.Dispose();
        stopped.Dispose();
    }
}
